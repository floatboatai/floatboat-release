#!/usr/bin/env node
// ABOUTME: 实际执行 DeepSeek Agent 站与官网国内包的下载地址同步步骤，验证更新内容、缓存重试和失败退出。
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const workflow = fs.readFileSync(path.join(__dirname, '..', 'workflows', 'release.yml'), 'utf8');
const formal = "inputs.is_rc == false && inputs.build_profile == 'release' && needs.prepare.outputs.is_test != 'true' && needs.prepare.outputs.package_set != 'launcher'";
const sites = [
  {
    label: 'DeepSeek Agent', base: 'Floatboat-DeepSeek-Agent', folder: 'deepseek-agent', version: '1.2.4-deepseek', prefix: 'DOWNLOAD',
    api: 'https://deepseek-agent.com/api/ops/installer-urls', temporary: '/tmp/deepseek-installer-urls-', output: 'deepseek_version',
    environment: { INSTALLER_URLS_API_URL: 'https://deepseek-agent.com/api/ops/installer-urls' },
    condition: `${formal} && needs.prepare.outputs.desktop_variant != 'floatboat' && needs.prepare.outputs.desktop_variant != 'floatboat-cn'`,
    extraData: {},
  },
  {
    label: 'Floatboat CN', base: 'Floatboat-CN', folder: 'floatboat-cn', version: '1.2.4-cn', prefix: 'DOWNLOAD_CN',
    api: 'https://website.example.invalid/api/ops/installer-urls', temporary: '/tmp/cn-installer-urls-', output: 'cn_version',
    environment: { INSTALLER_URLS_API_BASE_URL: 'https://website.example.invalid/' },
    condition: `${formal.replace('inputs.is_rc == false', '(inputs.is_rc == false || (inputs.cn_rc_live == true && inputs.cn_rc_sync_site == true))')} && needs.prepare.outputs.cn_version != '' && (needs.prepare.outputs.desktop_variant == 'all' || needs.prepare.outputs.desktop_variant == 'floatboat-cn')`,
    // 官网接口会同时返回全球包地址，国内包同步不得改写或误判它们。
    extraData: { DOWNLOAD_WINDOWS_BASE_INSTALLER_URL: 'https://downloads.example.invalid/Floatboat-Setup-1.2.4-x64.exe' },
  },
];

test('国内包官网同步排在最后，失败时不会跳过其他变体的同步', () => {
  const position = (label) => workflow.indexOf(`- name: Sync ${label} website installer URLs\n`);
  assert.ok(position('Floatboat') < position('Floatboat CN') && position('DeepSeek Agent') < position('Floatboat CN'));
});

for (const site of sites) {
  const marker = `      - name: Sync ${site.label} website installer URLs\n`;
  assert.ok(workflow.includes(marker), `workflow 必须同步 ${site.label} 的下载地址`);
  const step = workflow.slice(workflow.indexOf(marker)).split(/\n(?=      - name: )|\n  (?:#|[a-z][a-z0-9-]*:\n)/)[0] + '\n';
  const shell = step.match(/        run: \|\n((?:          [^\n]*\n|\n)+)/)[1].replace(/^          /gm, '');
  const { api, version } = site;
  const names = [
    `${site.base}-Setup-${version}-x64.exe`,
    `${site.base}-${version}-arm64.dmg`,
    `${site.base}-${version}-x64.dmg`,
  ];
  const macX64Key = `${site.prefix}_MAC_X86_INSTALLER_URL`;
  const expected = {
    [`${site.prefix}_WINDOWS_BASE_INSTALLER_URL`]: `https://downloads.example.invalid/${site.folder}/${names[0]}`,
    [`${site.prefix}_MAC_ARM_INSTALLER_URL`]: `https://downloads.example.invalid/${site.folder}/${names[1]}`,
    [macX64Key]: `https://downloads.example.invalid/${site.folder}/${names[2]}`,
  };

  function executeSync(t, { staleReads = 0, failedReads = 0, code = 0, artifacts = names, linux = false, expectedUrls = expected } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'installer-urls-'));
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
if (method === 'GET' && reads < Number(process.env.MOCK_STALE_READS)) data[process.env.MOCK_STALE_KEY] = 'https://downloads.example.invalid/old.dmg';
fs.writeFileSync(option('-o'), JSON.stringify({ code: Number(process.env.MOCK_CODE), data }));
`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const result = spawnSync('bash', ['-c', shell.replaceAll(site.temporary, `${root}/installer-urls-`)], {
      cwd: root, encoding: 'utf8', env: {
        ...process.env, PATH: `${bin}:${process.env.PATH}`, MOCK_CALLS: calls, MOCK_EXPECTED: JSON.stringify({ ...expectedUrls, ...site.extraData }), MOCK_STALE_KEY: macX64Key,
        MOCK_STALE_READS: String(staleReads), MOCK_FAILED_READS: String(failedReads), MOCK_CODE: String(code),
        INSTALLER_URLS_API_TOKEN: 'fake-test-token', LINUX_DEB_ENABLED: String(linux), ...site.environment,
        INSTALLER_DOWNLOAD_BASE_URL: 'https://downloads.example.invalid/', VERSION: version,
        GITHUB_RUN_ID: '1234', GITHUB_RUN_ATTEMPT: '2',
      },
    });
    return { ...result, calls: fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).map(JSON.parse) };
  }

  test(`${site.label}：把三个安装包地址写到该站，回读一致才算成功`, (t) => {
    const result = executeSync(t);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.deepEqual(result.calls.map((call) => call.method), ['PATCH', 'GET']);
    assert.equal(result.calls[0].url, api);
    assert.deepEqual(result.calls[0].payload, expected);
    assert.ok(result.calls.every((call) => call.auth));
  });

  if (site.prefix === 'DOWNLOAD_CN') {
    test('国内包构建了 Linux 时一并写入两个 deb 地址，缺一个都不写网站', (t) => {
      const debs = ['amd64', 'arm64'].map((arch) => `${site.base}-${version}-${arch}.deb`);
      const expectedUrls = {
        ...expected,
        DOWNLOAD_CN_LINUX_AMD64_INSTALLER_URL: `https://downloads.example.invalid/${site.folder}/${debs[0]}`,
        DOWNLOAD_CN_LINUX_ARM64_INSTALLER_URL: `https://downloads.example.invalid/${site.folder}/${debs[1]}`,
      };
      const result = executeSync(t, { linux: true, artifacts: [...names, ...debs], expectedUrls });
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
      assert.deepEqual(result.calls[0].payload, expectedUrls);
      const missing = executeSync(t, { linux: true, artifacts: [...names, debs[0]] });
      assert.notEqual(missing.status, 0);
      assert.equal(missing.calls.length, 0);
    });
  }

  test(`${site.label}：网站缓存返回旧值时重试，一直是旧值则失败`, (t) => {
    const recovered = executeSync(t, { staleReads: 2 });
    assert.equal(recovered.status, 0, recovered.stderr);
    assert.equal(recovered.calls.length, 4);

    const stale = executeSync(t, { staleReads: 9 });
    assert.notEqual(stale.status, 0);
    assert.equal(stale.calls.length, 6);
  });

  test(`${site.label}：回读请求偶发失败时重试，一直失败则退出`, (t) => {
    const recovered = executeSync(t, { failedReads: 1 });
    assert.equal(recovered.status, 0, recovered.stderr);
    assert.equal(recovered.calls.length, 3);
    assert.notEqual(executeSync(t, { failedReads: 9 }).status, 0);
  });

  test(`${site.label}：接口拒绝或缺少安装包时失败，缺包时不写网站`, (t) => {
    assert.notEqual(executeSync(t, { code: -1 }).status, 0);
    const missing = executeSync(t, { artifacts: names.slice(0, 2) });
    assert.notEqual(missing.status, 0);
    assert.equal(missing.calls.length, 0);
  });

  test(`${site.label}：只在正式发布（或国内包 RC 临时上线）且包含该变体时同步`, () => {
    assert.ok(step.includes(`        if: ${site.condition}\n`));
    assert.ok(step.includes(`VERSION: \${{ needs.prepare.outputs.${site.output} }}`));
  });
}
