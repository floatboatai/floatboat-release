#!/usr/bin/env bash
# ABOUTME: 发布国内包 RC 安装包；CN_RC_LIVE=true 时传到正式目录并包含 macOS x64。不写更新 feed、channel.yml 或官网地址。
set -euo pipefail

fail() { echo "::error::$*" >&2; exit 1; }
[[ "${CN_VERSION:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+-cn-rc\.[0-9]+$ ]] || fail "CN_VERSION must be X.Y.Z-cn-rc.N: ${CN_VERSION:-}"
case "${LINUX_DEB_ENABLED:-}" in true | false) ;; *) fail 'LINUX_DEB_ENABLED must be true or false' ;; esac
case "${CN_RC_LIVE:=false}" in true | false) ;; *) fail 'CN_RC_LIVE must be true or false' ;; esac

ARTIFACT_DIR="${ARTIFACT_DIR:-${GITHUB_WORKSPACE:-$(pwd)}/out/make}"
RELEASE_BUCKET="${RELEASE_BUCKET:-aoe-desktop-releases}"
RELEASE_BASE_URL="${RELEASE_BASE_URL:-https://release.aoe.chat}"
CLOUDFRONT_DISTRIBUTION_ID="${CLOUDFRONT_DISTRIBUTION_ID:-EOFLQQ0A8KCX1}"
PREFIX='internal/rc/floatboat-cn'
CACHE_CONTROL='public,max-age=31536000,immutable'

names=("Floatboat-CN-${CN_VERSION}-arm64.dmg" "Floatboat-CN-Setup-${CN_VERSION}-x64.exe")
if [ "$CN_RC_LIVE" = true ]; then
  PREFIX='floatboat-cn'
  names+=("Floatboat-CN-${CN_VERSION}-x64.dmg")
fi
if [ "$LINUX_DEB_ENABLED" = true ]; then
  names+=("Floatboat-CN-${CN_VERSION}-amd64.deb" "Floatboat-CN-${CN_VERSION}-arm64.deb")
fi

temporary_dir=$(mktemp -d)
trap 'rm -rf "$temporary_dir"' EXIT
digest() {
  node - "$1" "$2" <<'NODE'
const fs = require('node:fs');
const crypto = require('node:crypto');
(async () => {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(process.argv[2])) hash.update(chunk);
  process.stdout.write(hash.digest(process.argv[3]));
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
NODE
}

# 全部安装包齐全后才开始远端写入，避免只发出一部分平台。
checksums=(); hashes=(); exists=()
for name in "${names[@]}"; do
  [ -s "$ARTIFACT_DIR/$name" ] || fail "Missing Floatboat CN RC installer: $name"
  checksums+=("$(digest "$ARTIFACT_DIR/$name" base64)")
  hashes+=("$(digest "$ARTIFACT_DIR/$name" hex)")
done

read_s3() {
  aws s3api head-object --bucket "$RELEASE_BUCKET" --key "$PREFIX/${names[$1]}" --checksum-mode ENABLED --output json
}
verify_s3() {
  [ "$(jq -r '.ChecksumSHA256 // empty' "$temporary_dir/head.json")" = "${checksums[$1]}" ] || fail "S3 SHA256 mismatch: ${names[$1]}"
  [ "$(jq -r '.CacheControl // empty' "$temporary_dir/head.json")" = "$CACHE_CONTROL" ] || fail "S3 cache policy mismatch: ${names[$1]}"
}

# 同一版本地址只能复用相同内容。先查完所有对象再上传，冲突时不产生任何写入。
for index in "${!names[@]}"; do
  if read_s3 "$index" > "$temporary_dir/head.json" 2> "$temporary_dir/head.error"; then
    verify_s3 "$index"
    exists+=(true)
  elif grep -Eq '\((404|NoSuchKey|NotFound)\)' "$temporary_dir/head.error"; then
    exists+=(false)
  else
    fail "Unable to check existing S3 object: ${names[$index]}"
  fi
done

paths=()
for index in "${!names[@]}"; do
  name="${names[$index]}"
  paths+=("/$PREFIX/$name")
  if [ "${exists[$index]}" = false ]; then
    case "$name" in
      *.dmg) content_type=application/x-apple-diskimage ;;
      *.exe) content_type=application/vnd.microsoft.portable-executable ;;
      *) content_type=application/vnd.debian.binary-package ;;
    esac
    aws s3api put-object --bucket "$RELEASE_BUCKET" --key "$PREFIX/$name" --body "$ARTIFACT_DIR/$name" \
      --if-none-match '*' --checksum-algorithm SHA256 --checksum-sha256 "${checksums[$index]}" \
      --content-type "$content_type" --cache-control "$CACHE_CONTROL" --output json > /dev/null || \
      echo '::warning::Upload returned an error; verifying the immutable object before continuing'
  fi
  read_s3 "$index" > "$temporary_dir/head.json"
  verify_s3 "$index"
done

invalidation_id=$(aws cloudfront create-invalidation --distribution-id "$CLOUDFRONT_DISTRIBUTION_ID" \
  --paths "${paths[@]}" --query 'Invalidation.Id' --output text)
aws cloudfront wait invalidation-completed --distribution-id "$CLOUDFRONT_DISTRIBUTION_ID" --id "$invalidation_id" || \
  echo '::warning::CloudFront waiter unavailable; CDN content verification remains required'

for index in "${!names[@]}"; do
  curl --fail --silent --show-error --location --retry 6 --retry-all-errors --connect-timeout 15 --max-time 1200 \
    --header 'Cache-Control: no-cache' --output "$temporary_dir/download" "$RELEASE_BASE_URL${paths[$index]}"
  [ "$(digest "$temporary_dir/download" hex)" = "${hashes[$index]}" ] || fail "CDN SHA256 mismatch: ${names[$index]}"
  rm -f "$temporary_dir/download"
done

{
  printf '\n### Floatboat CN RC\n\n'
  for index in "${!names[@]}"; do
    printf -- '- [%s](%s) — SHA-256: `%s`\n' "${names[$index]}" "$RELEASE_BASE_URL${paths[$index]}" "${hashes[$index]}"
  done
} | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
