#!/usr/bin/env node
// ABOUTME: 实际执行 DeepSeek Agent 站下载地址同步步骤，验证更新内容、缓存重试和失败退出。
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const workflow = fs.readFileSync(path.join(__dirname, '..', 'workflows', 'release.yml'), 'utf8');
const marker = '      - name: Sync DeepSeek Agent website installer URLs\n';
assert.ok(workflow.includes(marker), 'workflow 必须同步 DeepSeek Agent 站的下载地址');
const step = workflow.slice(workflow.indexOf(marker)).split(/\n  (?:#|[a-z][a-z0-9-]*:\n)/)[0] + '\n';
const shell = step.match(/        run: \|\n((?:          [^\n]*\n|\n)+)/)[1].replace(/^          /gm, '');
const api = 'https://deepseek-agent.com/api/ops/installer-urls';
const version = '1.2.4-deepseek';
const names = [
  `Floatboat-DeepSeek-Agent-Setup-${version}-x64.exe`,
  `Floatboat-DeepSeek-Agent-${version}-arm64.dmg`,
  `Floatboat-DeepSeek-Agent-${version}-x64.dmg`,
];
const expected = {
  DOWNLOAD_WINDOWS_BASE_INSTALLER_URL: `https://downloads.example.invalid/deepseek-agent/${names[0]}`,
  DOWNLOAD_MAC_ARM_INSTALLER_URL: `https://downloads.example.invalid/deepseek-agent/${names[1]}`,
  DOWNLOAD_MAC_X86_INSTALLER_URL: `https://downloads.example.invalid/deepseek-agent/${names[2]}`,
};

function executeSync(t, { staleReads = 0, failedReads = 0, code = 0, artifacts = names } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'deepseek-installer-urls-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, 'bin');
  const calls = path.join(root, 'calls.jsonl');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(root, 'out', 'make'), { recursive: true });
  for (const name of artifacts) fs.writeFileSync(path.join(root, 'out', 'make', name), '');
  fs.writeFileSync(calls, '');
  fs.writeFileSync(path.join(bin, 'curl'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const option = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const method = option('-X') || 'GET';
const previous = fs.readFileSync(process.env.MOCK_CALLS, 'utf8').split('\\n').filter(Boolean).map(JSON.parse);
const reads = previous.filter((call) => call.method === 'GET').length;
const call = { method, url: args.find((arg) => arg.startsWith('https://')), auth: args.includes('Authorization: Bearer fake-test-token'), payload: option('-d') ? JSON.parse(option('-d')) : null };
fs.appendFileSync(process.env.MOCK_CALLS, JSON.stringify(call) + '\\n');
if (method === 'GET' && reads < Number(process.env.MOCK_FAILED_READS)) process.exit(22);
const data = JSON.parse(process.env.MOCK_EXPECTED);
if (method === 'GET' && reads < Number(process.env.MOCK_STALE_READS)) data.DOWNLOAD_MAC_X86_INSTALLER_URL = 'https://downloads.example.invalid/old.dmg';
fs.writeFileSync(option('-o'), JSON.stringify({ code: Number(process.env.MOCK_CODE), data }));
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const result = spawnSync('bash', ['-c', shell.replaceAll('/tmp/deepseek-installer-urls-', `${root}/deepseek-installer-urls-`)], {
    cwd: root, encoding: 'utf8', env: {
      ...process.env, PATH: `${bin}:${process.env.PATH}`, MOCK_CALLS: calls, MOCK_EXPECTED: JSON.stringify(expected),
      MOCK_STALE_READS: String(staleReads), MOCK_FAILED_READS: String(failedReads), MOCK_CODE: String(code),
      INSTALLER_URLS_API_TOKEN: 'fake-test-token', INSTALLER_URLS_API_URL: api,
      INSTALLER_DOWNLOAD_BASE_URL: 'https://downloads.example.invalid/', VERSION: version,
      GITHUB_RUN_ID: '1234', GITHUB_RUN_ATTEMPT: '2',
    },
  });
  return { ...result, calls: fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).map(JSON.parse) };
}

test('把三个 DeepSeek Agent 安装包地址写到该站，回读一致才算成功', (t) => {
  const result = executeSync(t);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(result.calls.map((call) => call.method), ['PATCH', 'GET']);
  assert.equal(result.calls[0].url, api);
  assert.deepEqual(result.calls[0].payload, expected);
  assert.ok(result.calls.every((call) => call.auth));
});

test('网站缓存返回旧值时重试，一直是旧值则失败', (t) => {
  const recovered = executeSync(t, { staleReads: 2 });
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.equal(recovered.calls.length, 4);

  const stale = executeSync(t, { staleReads: 9 });
  assert.notEqual(stale.status, 0);
  assert.equal(stale.calls.length, 6);
});

test('回读请求偶发失败时重试，一直失败则退出', (t) => {
  const recovered = executeSync(t, { failedReads: 1 });
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.equal(recovered.calls.length, 3);
  assert.notEqual(executeSync(t, { failedReads: 9 }).status, 0);
});

test('接口拒绝或缺少安装包时失败，缺包时不写网站', (t) => {
  assert.notEqual(executeSync(t, { code: -1 }).status, 0);
  const missing = executeSync(t, { artifacts: names.slice(0, 2) });
  assert.notEqual(missing.status, 0);
  assert.equal(missing.calls.length, 0);
});

test('只在正式发布且包含 DeepSeek Agent 时同步', () => {
  assert.match(step, /if: inputs\.is_rc == false && inputs\.build_profile == 'release' && needs\.prepare\.outputs\.is_test != 'true' && needs\.prepare\.outputs\.package_set != 'launcher' && needs\.prepare\.outputs\.desktop_variant != 'floatboat'\n/);
  assert.match(step, /INSTALLER_URLS_API_URL: https:\/\/deepseek-agent\.com\/api\/ops\/installer-urls\n/);
  assert.match(step, /VERSION: \$\{\{ needs\.prepare\.outputs\.deepseek_version \}\}/);
});
