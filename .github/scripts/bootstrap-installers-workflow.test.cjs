#!/usr/bin/env node
// ABOUTME: 实际执行引导安装器 workflow 的渠道码解析步骤，并锁定官网包不会被自动发布、签名配置不进 artifact。
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const workflow = fs.readFileSync(path.join(__dirname, '..', 'workflows', 'bootstrap-installers.yml'), 'utf8');

function readStep(name) {
  const marker = `      - name: ${name}\n`;
  const start = workflow.indexOf(marker);
  assert.notEqual(start, -1, `workflow 缺少步骤：${name}`);
  const next = workflow.indexOf('\n      - ', start + marker.length);
  return workflow.slice(start, next === -1 ? workflow.length : next);
}

function runParse(rawChannels) {
  const step = readStep('Parse channel codes');
  const script = step.match(/        run: \|\n((?:          [^\n]*\n|\n)+)/)[1].replace(/^          /gm, '');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bootstrap-channels-'));
  const output = path.join(root, 'output');
  fs.writeFileSync(output, '');
  const result = spawnSync('bash', ['-c', script], {
    env: { ...process.env, RAW_CHANNELS: rawChannels, GITHUB_OUTPUT: output },
    encoding: 'utf8',
  });
  const outputs = Object.fromEntries(
    fs
      .readFileSync(output, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
  fs.rmSync(root, { recursive: true, force: true });
  return { status: result.status, stdout: result.stdout, outputs };
}

test('逗号或空格分隔的渠道码去重排序，mac 额外加一个官网包', () => {
  const { status, outputs } = runParse('agg_b, agg_a agg_b');
  assert.equal(status, 0);
  assert.deepEqual(JSON.parse(outputs.channels_json), ['agg_a', 'agg_b']);
  assert.deepEqual(JSON.parse(outputs.mac_targets_json), ['', 'agg_a', 'agg_b']);
});

test('不填渠道码时只构建官网包', () => {
  const { status, outputs } = runParse('');
  assert.equal(status, 0);
  assert.deepEqual(JSON.parse(outputs.channels_json), []);
  assert.deepEqual(JSON.parse(outputs.mac_targets_json), ['']);
});

test('不合法的渠道码直接失败', () => {
  for (const raw of ['Agg_A', 'agg.a', 'agg_a;rm', 'a'.repeat(65)]) {
    const { status, stdout } = runParse(raw);
    assert.notEqual(status, 0, raw);
    assert.match(stdout, /渠道码只能包含/);
  }
});

test('发布只上传渠道包，不覆盖官网安装器', () => {
  const step = readStep('Upload to S3 and invalidate CDN');
  assert.match(step, /key="installer\/channels\/\$\{code\}\/\$\(basename "\$file"\)"/);
  // 只上传 deliver/<渠道码>/ 下的渠道包，官网包（out/ 根目录）不在上传列表里
  assert.doesNotMatch(step, /"artifacts\/Floatboat-Installer\.(exe|dmg|zip)"/);
  assert.match(step, /"artifacts\/deliver\/\$\{code\}\/Floatboat-Installer\.exe"/);
});

test('签名配置写在 runner 上用完即删，artifact 只收 dmg 和 zip', () => {
  const build = readStep('Build, sign and notarize');
  assert.match(build, /rm -f "\$env_file"/);
  assert.match(workflow, /path: \|\n            out\/\*\.dmg\n            out\/\*\.zip\n            out\/deliver\/\n/);
});

test('mac 渠道包对外发布 dmg，并校验公证票据', () => {
  assert.match(readStep('Upload to S3 and invalidate CDN'), /deliver\/\$\{code\}\/Floatboat-Installer\.dmg/);
  assert.match(readStep('Verify package'), /stapler validate "\$dmg"/);
});

test('Windows 构建检出安装器图标所在的 resources 目录', () => {
  const job = workflow.slice(workflow.indexOf('  build-windows:'), workflow.indexOf('  build-macos:'));
  assert.match(job, /sparse-checkout: \|[\s\S]*?\n            resources\n/);
});

test('交付给渠道的文件不带渠道码后缀', () => {
  assert.match(readStep('Collect deliverables'), /out\/deliver\/\$\{code\}\/Floatboat-Installer\.exe/);
  assert.match(readStep('Verify package'), /out\/deliver\/\$\{CHANNEL\}\/Floatboat-Installer\.dmg/);
  assert.doesNotMatch(readStep('Upload to S3 and invalidate CDN'), /Floatboat-Installer-\$\{code\}/);
});

test('umask 只作用在写签名配置的子 shell，并校验安装器文件权限', () => {
  const build = readStep('Build, sign and notarize');
  assert.match(build, /\(\n\s+umask 077/);
  assert.doesNotMatch(build, /\n          umask 077/);
  assert.match(readStep('Verify package'), /安装器文件权限过严/);
});

test('Windows 渠道包先写渠道码再签名，缺凭据直接失败', () => {
  const build = workflow.slice(workflow.indexOf('  build-windows:'), workflow.indexOf('  sign-windows-channels:'));
  const sign = workflow.slice(workflow.indexOf('  sign-windows-channels:'), workflow.indexOf('  build-macos:'));
  assert.match(build, /stamp-channel-installer\.mjs/);
  assert.match(sign, /needs: \[prepare, build-windows\]/);
  assert.match(sign, /runs-on: windows-latest/);
  // 签名之后不能再往文件里追加内容
  assert.doesNotMatch(sign, /stamp-channel-installer/);
  assert.ok(sign.indexOf('name: Sign channel installers') < sign.indexOf('name: Verify signature and channel code'));
  assert.ok(sign.indexOf('name: Verify signature and channel code') < sign.indexOf('name: Collect deliverables'));

  const step = readStep('Sign channel installers');
  const script = step.match(/        run: \|\n((?:          [^\n]*\n|\n)+)/)[1].replace(/^          /gm, '');
  const result = spawnSync('bash', ['-c', script], {
    env: { PATH: process.env.PATH, CHANNELS_JSON: '["agg_a"]', SIGNTOOL_ACCESS_KEY: 'k', SIGNTOOL_ACCESS_SECRET: 's', SIGNTOOL_CERT_CODE: '' },
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /缺少签名配置 SIGNTOOL_CERT_CODE/);
});

test('签名步骤对每个渠道包各签一次', () => {
  const step = readStep('Sign channel installers');
  const script = step.match(/        run: \|\n((?:          [^\n]*\n|\n)+)/)[1].replace(/^          /gm, '');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bootstrap-sign-')));
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.writeFileSync(
    path.join(root, 'scripts', 'signWithRacent.cjs'),
    'exports.signFileWithRacent = (args) => console.log(JSON.stringify(args));\n',
  );
  const result = spawnSync('bash', ['-c', script], {
    cwd: root,
    env: { PATH: process.env.PATH, CHANNELS_JSON: '["agg_a","yh"]', SIGNTOOL_ACCESS_KEY: 'k', SIGNTOOL_ACCESS_SECRET: 's', SIGNTOOL_CERT_CODE: 'c' },
    encoding: 'utf8',
  });
  fs.rmSync(root, { recursive: true, force: true });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    result.stdout.trim().split('\n').map((line) => JSON.parse(line)),
    ['agg_a', 'yh'].map((code) => ({
      projectDir: root,
      filePath: path.join(root, 'out', 'channels', `Floatboat-Installer-${code}.exe`),
    })),
  );
});

test('签名后校验签名状态、时间戳，并用安装器脚本读回渠道码且不联网', () => {
  const step = readStep('Verify signature and channel code');
  assert.match(step, /Status -ne 'Valid'/);
  assert.match(step, /TimeStamperCertificate/);
  assert.match(step, /\$publisher -cne 'AOE Tech Labs Limited'/);
  assert.doesNotMatch(step, /continue-on-error/);
  assert.match(step, /powershell\.exe .*extract-installer-token\.ps1 \$installer \(Join-Path \$contextDir 'install-context\.json'\)\n/);
  assert.match(step, /\$got -cne \$code/);
});

test('未签名的渠道包不会被发布，签名失败时不发布', () => {
  const publish = workflow.slice(workflow.indexOf('  publish-channels:'));
  const unsigned = readStep('Upload unsigned channel installers').match(/name: (unsigned-\S+)/)[1];
  assert.match(publish, /pattern: bootstrap-installers-\*/);
  assert.ok(!unsigned.startsWith('bootstrap-installers-'));
  assert.match(publish, /needs: \[prepare, build-windows, sign-windows-channels, build-macos\]/);
  assert.match(publish, /needs\.sign-windows-channels\.result == 'success' \|\| needs\.sign-windows-channels\.result == 'skipped'/);
});
