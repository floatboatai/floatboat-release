#!/usr/bin/env node
// ABOUTME: 用本地 AWS/CDN 替身验证国内包 RC 安装包的上传范围与失败边界。
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const scriptPath = path.join(__dirname, 'publish-cn-rc-installers.sh');
const version = '1.2.4-cn-rc.3';
const names = [
  `Floatboat-CN-${version}-arm64.dmg`, `Floatboat-CN-Setup-${version}-x64.exe`,
  `Floatboat-CN-${version}-amd64.deb`, `Floatboat-CN-${version}-arm64.deb`,
];
const prefix = 'internal/rc/floatboat-cn';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cn-rc-installers-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const f = { root, make: path.join(root, 'out/make'), bin: path.join(root, 'bin'), store: path.join(root, 's3'), log: path.join(root, 'calls') };
  for (const directory of [f.make, f.bin, f.store]) fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(f.log, '');
  for (const name of names) fs.writeFileSync(path.join(f.make, name), `content of ${name}`);
  fs.writeFileSync(path.join(f.bin, 'aws'), `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
fs.appendFileSync(process.env.MOCK_LOG, args.join(' ') + '\\n');
if (args[0] === 'cloudfront') { process.stdout.write('INV'); process.exit(0); }
const file = path.join(process.env.MOCK_STORE, option('--key'));
if (args[1] === 'head-object') {
  if (process.env.MOCK_HEAD_DENIED) { console.error('An error occurred (403)'); process.exit(254); }
  if (!fs.existsSync(file)) { console.error('An error occurred (404) when calling HeadObject'); process.exit(254); }
  process.stdout.write(JSON.stringify({ CacheControl: 'public,max-age=31536000,immutable',
    ChecksumSHA256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('base64') }));
} else if (args[1] === 'put-object') {
  if (fs.existsSync(file)) process.exit(254);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(option('--body'), file);
} else throw new Error('Unexpected AWS command');
`, { mode: 0o755 });
  fs.writeFileSync(path.join(f.bin, 'curl'), `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path');
const args = process.argv.slice(2);
const bytes = fs.readFileSync(path.join(process.env.MOCK_STORE, new URL(args.at(-1)).pathname));
if (process.env.MOCK_BAD_CDN) bytes[0] ^= 1;
fs.writeFileSync(args[args.indexOf('--output') + 1], bytes);
`, { mode: 0o755 });
  return f;
}

function run(f, extra = {}) {
  return spawnSync('bash', [scriptPath], {
    cwd: f.root, encoding: 'utf8',
    env: { ...process.env, PATH: `${f.bin}:${process.env.PATH}`, GITHUB_WORKSPACE: f.root, GITHUB_STEP_SUMMARY: path.join(f.root, 'summary'),
      MOCK_STORE: f.store, MOCK_LOG: f.log, CN_VERSION: version, LINUX_DEB_ENABLED: 'true', ...extra },
  });
}
const calls = (f) => fs.readFileSync(f.log, 'utf8');
const stored = (f) => fs.readdirSync(f.store, { recursive: true }).filter((file) => fs.statSync(path.join(f.store, file)).isFile()).sort();

test('只上传安装包到 internal/rc/floatboat-cn，相同内容可重跑', (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.make, `Floatboat-CN-${version}-arm64.zip`), 'updater zip');
  const first = run(f);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(stored(f), names.map((name) => `${prefix}/${name}`).sort());
  assert.doesNotMatch(calls(f), /channel\.yml|latest|\.zip/);
  for (const name of names) assert.ok(fs.readFileSync(path.join(f.root, 'summary'), 'utf8').includes(`https://release.aoe.chat/${prefix}/${name}`));
  fs.writeFileSync(f.log, '');
  assert.equal(run(f).status, 0);
  assert.doesNotMatch(calls(f), /put-object/);
});

test('未构建 Linux 时只上传 macOS 和 Windows', (t) => {
  const f = fixture(t);
  assert.equal(run(f, { LINUX_DEB_ENABLED: 'false' }).status, 0);
  assert.deepEqual(stored(f), names.slice(0, 2).map((name) => `${prefix}/${name}`).sort());
});

test('临时上线时传到 floatboat-cn/，并要求 macOS x64', (t) => {
  const f = fixture(t);
  assert.match(run(f, { CN_RC_LIVE: 'true' }).stderr, /Missing Floatboat CN RC installer: .*-x64\.dmg/);
  assert.equal(calls(f), '');
  const x64 = `Floatboat-CN-${version}-x64.dmg`;
  fs.writeFileSync(path.join(f.make, x64), 'x64');
  const result = run(f, { CN_RC_LIVE: 'true' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(stored(f), [...names, x64].map((name) => `floatboat-cn/${name}`).sort());
  assert.doesNotMatch(calls(f), /internal\/|\.yml/);
});

test('版本不符、缺包、同版本内容不同或无法查询 S3 时不上传', (t) => {
  for (const CN_VERSION of ['1.2.4', '1.2.4-rc.3', '1.2.4-cn', '1.2.4-cn-test.3', '']) {
    const f = fixture(t);
    assert.notEqual(run(f, { CN_VERSION }).status, 0, CN_VERSION);
    assert.equal(calls(f), '');
  }
  const missing = fixture(t);
  fs.rmSync(path.join(missing.make, names[3]));
  assert.notEqual(run(missing).status, 0);
  assert.equal(calls(missing), '');

  const conflict = fixture(t);
  const existing = path.join(conflict.store, prefix, names[3]);
  fs.mkdirSync(path.dirname(existing), { recursive: true });
  fs.writeFileSync(existing, 'other build');
  assert.match(run(conflict).stderr, /S3 SHA256 mismatch/);
  assert.doesNotMatch(calls(conflict), /put-object/);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'other build');

  const denied = fixture(t);
  assert.match(run(denied, { MOCK_HEAD_DENIED: '1' }).stderr, /Unable to check existing S3 object/);
  assert.doesNotMatch(calls(denied), /put-object/);
});

test('CDN 回读内容不一致时失败', (t) => {
  assert.match(run(fixture(t), { MOCK_BAD_CDN: '1' }).stderr, /CDN SHA256 mismatch/);
});
