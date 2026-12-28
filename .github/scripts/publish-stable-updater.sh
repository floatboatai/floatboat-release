#!/usr/bin/env bash
# ABOUTME: 按选定发行范围以“制品先行、元数据后发”顺序发布 stable updater，并回读 S3 与 CDN。

set -euo pipefail

require_env() {
  local name="$1"
  if [ -z "${!name:-}" ]; then
    echo "::error::${name} is required"
    exit 1
  fi
}

require_file() {
  local file_path="$1"
  if [ ! -f "$file_path" ]; then
    echo "::error::Required updater release file is missing: ${file_path}"
    exit 1
  fi
}

DESKTOP_VARIANT="${DESKTOP_VARIANT:-all}"
case "$DESKTOP_VARIANT" in
  all)
    require_env FLOATBOAT_VERSION
    require_env DEEPSEEK_VERSION
    ;;
  floatboat-cn)
    require_env CN_VERSION
    ;;
  deepseek-agent)
    require_env DEEPSEEK_VERSION
    ;;
  *)
    echo "::error::Unsupported DESKTOP_VARIANT: ${DESKTOP_VARIANT}"
    exit 1
    ;;
esac

# all 且 CN_VERSION 为空：Desktop 源码还没有国内包，准备阶段已跳过它，国内包 feed 保持原样。
CN_VERSION="${CN_VERSION:-}"
publishes_variant() {
  if [ "$1" = "floatboat-cn" ] && [ -z "$CN_VERSION" ]; then return 1; fi
  [ "$DESKTOP_VARIANT" = "all" ] || [ "$DESKTOP_VARIANT" = "$1" ]
}

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
WORKSPACE_ROOT="${GITHUB_WORKSPACE:-$(pwd)}"
ARTIFACT_DIR="${ARTIFACT_DIR:-${WORKSPACE_ROOT}/out/make}"
METADATA_ROOT="${METADATA_ROOT:-${WORKSPACE_ROOT}/dist}"
RELEASE_BUCKET="${RELEASE_BUCKET:-aoe-desktop-releases}"
RELEASE_BASE_URL="${RELEASE_BASE_URL:-https://release.aoe.chat}"
CLOUDFRONT_DISTRIBUTION_ID="${CLOUDFRONT_DISTRIBUTION_ID:-EOFLQQ0A8KCX1}"
METADATA_VERIFIER="${METADATA_VERIFIER:-${SCRIPT_DIR}/verify-update-metadata.cjs}"
RELEASE_NOTES_ENABLED="${RELEASE_NOTES_ENABLED:-true}"
LINUX_DEB_ENABLED="${LINUX_DEB_ENABLED:-false}"
case "$LINUX_DEB_ENABLED" in
  true | false) ;;
  *)
    echo "::error::LINUX_DEB_ENABLED must be true or false"
    exit 1
    ;;
esac
case "$RELEASE_NOTES_ENABLED" in
  true)
    require_env RELEASE_NOTES_PAYLOAD
    require_env RELEASE_NOTES_SHA256
    require_env RELEASE_NOTES_BASE_VERSION
    RELEASE_NOTES_PAYLOAD="$(cd "$(dirname "$RELEASE_NOTES_PAYLOAD")" && pwd)/$(basename "$RELEASE_NOTES_PAYLOAD")"
    ;;
  false) ;;
  *)
    echo "::error::RELEASE_NOTES_ENABLED must be true or false"
    exit 1
    ;;
esac

artifact_files=()
artifact_keys=()
metadata_files=()
metadata_keys=()

append_floatboat_release() {
  artifact_files+=(
    "${ARTIFACT_DIR}/Floatboat-${FLOATBOAT_VERSION}-arm64.dmg"
    "${ARTIFACT_DIR}/Floatboat-${FLOATBOAT_VERSION}-x64.dmg"
    "${ARTIFACT_DIR}/Floatboat-Setup-${FLOATBOAT_VERSION}-x64.exe"
    "${ARTIFACT_DIR}/Floatboat-${FLOATBOAT_VERSION}-arm64.zip"
    "${ARTIFACT_DIR}/Floatboat-${FLOATBOAT_VERSION}-x64.zip"
  )
  artifact_keys+=(
    "Floatboat-${FLOATBOAT_VERSION}-arm64.dmg"
    "Floatboat-${FLOATBOAT_VERSION}-x64.dmg"
    "Floatboat-Setup-${FLOATBOAT_VERSION}-x64.exe"
    "Floatboat-${FLOATBOAT_VERSION}-arm64.zip"
    "Floatboat-${FLOATBOAT_VERSION}-x64.zip"
  )
  if [ "$LINUX_DEB_ENABLED" = "true" ]; then
    artifact_files+=(
      "${ARTIFACT_DIR}/Floatboat-${FLOATBOAT_VERSION}-amd64.deb"
      "${ARTIFACT_DIR}/Floatboat-${FLOATBOAT_VERSION}-arm64.deb"
    )
    artifact_keys+=(
      "Floatboat-${FLOATBOAT_VERSION}-amd64.deb"
      "Floatboat-${FLOATBOAT_VERSION}-arm64.deb"
    )
  fi
  metadata_files+=(
    "${METADATA_ROOT}/latest-mac.yml"
    "${METADATA_ROOT}/latest.yml"
  )
  metadata_keys+=(
    "latest-mac.yml"
    "latest.yml"
  )
}

append_cn_release() {
  artifact_files+=(
    "${ARTIFACT_DIR}/Floatboat-CN-${CN_VERSION}-arm64.dmg"
    "${ARTIFACT_DIR}/Floatboat-CN-${CN_VERSION}-x64.dmg"
    "${ARTIFACT_DIR}/Floatboat-CN-Setup-${CN_VERSION}-x64.exe"
    "${ARTIFACT_DIR}/Floatboat-CN-${CN_VERSION}-arm64.zip"
    "${ARTIFACT_DIR}/Floatboat-CN-${CN_VERSION}-x64.zip"
  )
  artifact_keys+=(
    "floatboat-cn/Floatboat-CN-${CN_VERSION}-arm64.dmg"
    "floatboat-cn/Floatboat-CN-${CN_VERSION}-x64.dmg"
    "floatboat-cn/Floatboat-CN-Setup-${CN_VERSION}-x64.exe"
    "floatboat-cn/Floatboat-CN-${CN_VERSION}-arm64.zip"
    "floatboat-cn/Floatboat-CN-${CN_VERSION}-x64.zip"
  )
  if [ "$LINUX_DEB_ENABLED" = "true" ]; then
    artifact_files+=(
      "${ARTIFACT_DIR}/Floatboat-CN-${CN_VERSION}-amd64.deb"
      "${ARTIFACT_DIR}/Floatboat-CN-${CN_VERSION}-arm64.deb"
    )
    artifact_keys+=(
      "floatboat-cn/Floatboat-CN-${CN_VERSION}-amd64.deb"
      "floatboat-cn/Floatboat-CN-${CN_VERSION}-arm64.deb"
    )
  fi
  metadata_files+=(
    "${METADATA_ROOT}/floatboat-cn/floatboat-cn-mac.yml"
    "${METADATA_ROOT}/floatboat-cn/floatboat-cn.yml"
  )
  metadata_keys+=(
    "floatboat-cn/floatboat-cn-mac.yml"
    "floatboat-cn/floatboat-cn.yml"
  )
}

append_deepseek_release() {
  artifact_files+=(
    "${ARTIFACT_DIR}/Floatboat-DeepSeek-Agent-${DEEPSEEK_VERSION}-arm64.dmg"
    "${ARTIFACT_DIR}/Floatboat-DeepSeek-Agent-${DEEPSEEK_VERSION}-x64.dmg"
    "${ARTIFACT_DIR}/Floatboat-DeepSeek-Agent-Setup-${DEEPSEEK_VERSION}-x64.exe"
    "${ARTIFACT_DIR}/Floatboat-DeepSeek-Agent-${DEEPSEEK_VERSION}-arm64.zip"
    "${ARTIFACT_DIR}/Floatboat-DeepSeek-Agent-${DEEPSEEK_VERSION}-x64.zip"
  )
  artifact_keys+=(
    "deepseek-agent/Floatboat-DeepSeek-Agent-${DEEPSEEK_VERSION}-arm64.dmg"
    "deepseek-agent/Floatboat-DeepSeek-Agent-${DEEPSEEK_VERSION}-x64.dmg"
    "deepseek-agent/Floatboat-DeepSeek-Agent-Setup-${DEEPSEEK_VERSION}-x64.exe"
    "deepseek-agent/Floatboat-DeepSeek-Agent-${DEEPSEEK_VERSION}-arm64.zip"
    "deepseek-agent/Floatboat-DeepSeek-Agent-${DEEPSEEK_VERSION}-x64.zip"
  )
  metadata_files+=(
    "${METADATA_ROOT}/deepseek-agent/deepseek-agent-mac.yml"
    "${METADATA_ROOT}/deepseek-agent/deepseek-agent.yml"
  )
  metadata_keys+=(
    "deepseek-agent/deepseek-agent-mac.yml"
    "deepseek-agent/deepseek-agent.yml"
  )
}

if publishes_variant floatboat; then append_floatboat_release; fi
if publishes_variant floatboat-cn; then append_cn_release; fi
if publishes_variant deepseek-agent; then append_deepseek_release; fi

required_files=("${artifact_files[@]}" "${metadata_files[@]}" "$METADATA_VERIFIER")
if [ "$RELEASE_NOTES_ENABLED" = "true" ]; then
  required_files+=("$RELEASE_NOTES_PAYLOAD")
fi
for file_path in "${required_files[@]}"; do
  require_file "$file_path"
done

verify_metadata_set() {
  local metadata_root="$1"
  local release_note_args
  if [ "$RELEASE_NOTES_ENABLED" = "true" ]; then
    release_note_args=(
      --release-notes-payload "$RELEASE_NOTES_PAYLOAD"
      --release-notes-sha256 "$RELEASE_NOTES_SHA256"
      --base-version "$RELEASE_NOTES_BASE_VERSION"
    )
  else
    release_note_args=(--forbid-release-notes)
  fi
  if publishes_variant floatboat; then
    node "$METADATA_VERIFIER" \
      --metadata "${metadata_root}/latest-mac.yml" \
      --artifact-dir "$ARTIFACT_DIR" \
      --release-version "$FLOATBOAT_VERSION" \
      --expected-artifact "Floatboat-${FLOATBOAT_VERSION}-arm64.dmg" \
      --expected-artifact "Floatboat-${FLOATBOAT_VERSION}-x64.dmg" \
      --expected-artifact "Floatboat-${FLOATBOAT_VERSION}-arm64.zip" \
      --expected-artifact "Floatboat-${FLOATBOAT_VERSION}-x64.zip" \
      "${release_note_args[@]}"
    node "$METADATA_VERIFIER" \
      --metadata "${metadata_root}/latest.yml" \
      --artifact-dir "$ARTIFACT_DIR" \
      --release-version "$FLOATBOAT_VERSION" \
      --expected-artifact "Floatboat-Setup-${FLOATBOAT_VERSION}-x64.exe" \
      "${release_note_args[@]}"
  fi
  if publishes_variant floatboat-cn; then
    node "$METADATA_VERIFIER" \
      --metadata "${metadata_root}/floatboat-cn/floatboat-cn-mac.yml" \
      --artifact-dir "$ARTIFACT_DIR" \
      --release-version "$CN_VERSION" \
      --expected-artifact "Floatboat-CN-${CN_VERSION}-arm64.dmg" \
      --expected-artifact "Floatboat-CN-${CN_VERSION}-x64.dmg" \
      --expected-artifact "Floatboat-CN-${CN_VERSION}-arm64.zip" \
      --expected-artifact "Floatboat-CN-${CN_VERSION}-x64.zip" \
      "${release_note_args[@]}"
    node "$METADATA_VERIFIER" \
      --metadata "${metadata_root}/floatboat-cn/floatboat-cn.yml" \
      --artifact-dir "$ARTIFACT_DIR" \
      --release-version "$CN_VERSION" \
      --expected-artifact "Floatboat-CN-Setup-${CN_VERSION}-x64.exe" \
      "${release_note_args[@]}"
  fi
  if publishes_variant deepseek-agent; then
    node "$METADATA_VERIFIER" \
      --metadata "${metadata_root}/deepseek-agent/deepseek-agent-mac.yml" \
      --artifact-dir "$ARTIFACT_DIR" \
      --release-version "$DEEPSEEK_VERSION" \
      --expected-artifact "Floatboat-DeepSeek-Agent-${DEEPSEEK_VERSION}-arm64.dmg" \
      --expected-artifact "Floatboat-DeepSeek-Agent-${DEEPSEEK_VERSION}-x64.dmg" \
      --expected-artifact "Floatboat-DeepSeek-Agent-${DEEPSEEK_VERSION}-arm64.zip" \
      --expected-artifact "Floatboat-DeepSeek-Agent-${DEEPSEEK_VERSION}-x64.zip" \
      "${release_note_args[@]}"
    node "$METADATA_VERIFIER" \
      --metadata "${metadata_root}/deepseek-agent/deepseek-agent.yml" \
      --artifact-dir "$ARTIFACT_DIR" \
      --release-version "$DEEPSEEK_VERSION" \
      --expected-artifact "Floatboat-DeepSeek-Agent-Setup-${DEEPSEEK_VERSION}-x64.exe" \
      "${release_note_args[@]}"
  fi
}

echo "🔎 Rechecking ${#metadata_files[@]} local updater metadata files before S3 mutation"
verify_metadata_set "$METADATA_ROOT"

verify_s3_object() {
  local file_path="$1"
  local key="$2"
  local expected_cache_control="$3"
  local expected_content_type="${4:-}"
  local expected_size remote_size etag cache_control content_type response

  expected_size=$(wc -c < "$file_path" | tr -d ' ')
  response=$(aws s3api head-object \
    --bucket "$RELEASE_BUCKET" \
    --key "$key" \
    --output json)
  remote_size=$(jq -r '.ContentLength' <<<"$response")
  etag=$(jq -r '.ETag // empty' <<<"$response")
  cache_control=$(jq -r '.CacheControl // empty' <<<"$response")
  content_type=$(jq -r '.ContentType // empty' <<<"$response")

  if [ "$remote_size" != "$expected_size" ]; then
    echo "::error::S3 object size mismatch for ${key}: local=${expected_size}, remote=${remote_size}"
    exit 1
  fi
  if [ -z "$etag" ]; then
    echo "::error::S3 object ETag is missing for ${key}"
    exit 1
  fi
  if [ "$cache_control" != "$expected_cache_control" ]; then
    echo "::error::S3 object cache policy mismatch for ${key}: ${cache_control}"
    exit 1
  fi
  if [ -n "$expected_content_type" ] && [ "$content_type" != "$expected_content_type" ]; then
    echo "::error::S3 object content type mismatch for ${key}: ${content_type}"
    exit 1
  fi
  echo "  ✅ S3 ${key}: ${remote_size} bytes, ETag ${etag}"
}

echo "📤 Uploading ${#artifact_files[@]} immutable updater artifacts before publishing any live metadata"
for index in "${!artifact_files[@]}"; do
  aws s3 cp "${artifact_files[$index]}" "s3://${RELEASE_BUCKET}/${artifact_keys[$index]}" \
    --no-progress \
    --checksum-algorithm SHA256 \
    --cache-control "public,max-age=31536000,immutable"
done

echo "🔎 Verifying ${#artifact_files[@]} updater artifacts in S3"
for index in "${!artifact_files[@]}"; do
  verify_s3_object \
    "${artifact_files[$index]}" \
    "${artifact_keys[$index]}" \
    "public,max-age=31536000,immutable"
done

echo "📤 Publishing ${#metadata_files[@]} live updater metadata files"
for index in "${!metadata_files[@]}"; do
  aws s3 cp "${metadata_files[$index]}" "s3://${RELEASE_BUCKET}/${metadata_keys[$index]}" \
    --no-progress \
    --checksum-algorithm SHA256 \
    --content-type "application/yaml" \
    --cache-control "no-cache,no-store,must-revalidate"
done

echo "🔎 Verifying ${#metadata_files[@]} updater metadata objects in S3"
for index in "${!metadata_files[@]}"; do
  verify_s3_object \
    "${metadata_files[$index]}" \
    "${metadata_keys[$index]}" \
    "no-cache,no-store,must-revalidate" \
    "application/yaml"
done

echo "♻️ Invalidating CloudFront and waiting for completion"
if [ "$DESKTOP_VARIANT" = "all" ]; then
  invalidation_paths=("/*")
else
  invalidation_paths=("/${DESKTOP_VARIANT}/*")
fi
invalidation=$(aws cloudfront create-invalidation \
  --distribution-id "$CLOUDFRONT_DISTRIBUTION_ID" \
  --paths "${invalidation_paths[@]}" \
  --output json)
echo "$invalidation" | jq '{Id: .Invalidation.Id, Status: .Invalidation.Status, CreateTime: .Invalidation.CreateTime}'
invalidation_id=$(jq -r '.Invalidation.Id' <<<"$invalidation")
if aws cloudfront wait invalidation-completed \
  --distribution-id "$CLOUDFRONT_DISTRIBUTION_ID" \
  --id "$invalidation_id"; then
  echo "  ✅ CloudFront invalidation completed: ${invalidation_id}"
else
  echo "::warning::CloudFront invalidation waiter is unavailable; falling back to CDN content polling for ${invalidation_id}"
fi

curl_common=(
  --fail
  --silent
  --show-error
  --location
  --retry 6
  --retry-all-errors
  --retry-delay 5
  --connect-timeout 15
  --max-time 120
  --header "Cache-Control: no-cache"
)

published_metadata_root=$(mktemp -d)
mkdir -p "${published_metadata_root}/floatboat-cn" "${published_metadata_root}/deepseek-agent"

download_published_metadata() {
  local index
  for index in "${!metadata_keys[@]}"; do
    curl "${curl_common[@]}" \
      --output "${published_metadata_root}/${metadata_keys[$index]}" \
      "${RELEASE_BASE_URL}/${metadata_keys[$index]}"
  done
}

echo "🔎 Verifying CDN metadata contents against local artifacts"
metadata_verified=false
for attempt in 1 2 3 4 5 6; do
  if download_published_metadata && verify_metadata_set "$published_metadata_root"; then
    metadata_verified=true
    echo "  ✅ CDN metadata matched on attempt ${attempt}"
    break
  fi
  if [ "$attempt" -lt 6 ]; then
    delay=$((attempt * 5))
    echo "::warning::CDN metadata is not current yet; retrying in ${delay}s (${attempt}/6)"
    sleep "$delay"
  fi
done
if [ "$metadata_verified" != "true" ]; then
  echo "::error::CDN metadata did not converge to the published release"
  exit 1
fi

verify_cdn_artifact() {
  local file_path="$1"
  local key="$2"
  local expected_size remote_size headers

  expected_size=$(wc -c < "$file_path" | tr -d ' ')
  headers=$(mktemp)
  curl "${curl_common[@]}" \
    --head \
    --dump-header "$headers" \
    --output /dev/null \
    "${RELEASE_BASE_URL}/${key}"
  remote_size=$(awk 'BEGIN { IGNORECASE=1 } /^content-length:/ { value=$2; gsub("\r", "", value) } END { print value }' "$headers")
  if [ -z "$remote_size" ] || [ "$remote_size" != "$expected_size" ]; then
    echo "::error::CDN artifact size mismatch for ${key}: local=${expected_size}, remote=${remote_size:-missing}"
    exit 1
  fi
  echo "  ✅ CDN ${key}: ${remote_size} bytes"
}

echo "🔎 Verifying all ${#artifact_files[@]} updater artifacts through CloudFront"
for index in "${!artifact_files[@]}"; do
  verify_cdn_artifact "${artifact_files[$index]}" "${artifact_keys[$index]}"
done

case "$DESKTOP_VARIANT" in
  all)
    if [ -z "$CN_VERSION" ]; then echo "ℹ️ Floatboat CN was not built from this source; its feed was untouched"; fi
    echo "✅ Floatboat${CN_VERSION:+, Floatboat CN} and DeepSeek stable updater feeds are published and externally readable"
    ;;
  floatboat-cn) echo "✅ Floatboat CN stable updater feed is published and externally readable; Floatboat and DeepSeek feeds were untouched" ;;
  *) echo "✅ DeepSeek stable updater feed is published and externally readable; Floatboat feed was untouched" ;;
esac
