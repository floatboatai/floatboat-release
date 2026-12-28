// ABOUTME: 校验 CloudFront 国内拦截规则：只拦中国大陆 IP 新下载海外版安装包，更新、国内包和海外用户不受影响。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../cloudfront/china-installer-gate.js'), 'utf8');
const context = vm.createContext({});
vm.runInContext(source, context);

const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140 Safari/537.36';
const UPDATER = 'electron-builder';

function send(uri, { country = 'CN', agent = BROWSER } = {}) {
  const headers = {};
  if (country) headers['cloudfront-viewer-country'] = { value: country };
  if (agent) headers['user-agent'] = { value: agent };
  const result = context.handler({ request: { uri, headers } });
  return result.statusCode ?? 'pass';
}

const INSTALLERS = [
  '/Floatboat-Setup-0.8.2-x64.exe',
  '/Floatboat-0.8.2-arm64.dmg',
  '/Floatboat-0.8.2-x64.zip',
  '/Floatboat-0.8.2-amd64.deb',
  '/installer/channels/demo/Floatboat-Installer.exe',
  '/Floatboat-0.8.2-arm64%2Edmg',
];

test('大陆浏览器下载海外版安装包时跳到官网下载页', () => {
  for (const uri of INSTALLERS) assert.equal(send(uri), 302, uri);
});

test('大陆的非浏览器下载直接拒绝，不返回网页', () => {
  for (const agent of ['curl/8.7.1', 'Floatboat/1 CFNetwork/1568', '']) {
    assert.equal(send(INSTALLERS[0], { agent }), 403, agent);
  }
});

test('大陆已安装的海外版仍能检查和下载更新', () => {
  for (const uri of [...INSTALLERS, '/latest.yml', '/latest-mac.yml', '/Floatboat-Setup-0.8.2-x64.exe.blockmap']) {
    assert.equal(send(uri, { agent: UPDATER }), 'pass', uri);
  }
});

test('海外、港澳台和未知地区的访客不受影响', () => {
  for (const country of ['US', 'SG', 'HK', 'MO', 'TW', '']) {
    for (const uri of INSTALLERS) assert.equal(send(uri, { country }), 'pass', `${country} ${uri}`);
  }
});

test('国内包、DeepSeek 版、UOS、内部轨道和其他文件不拦', () => {
  for (const uri of [
    '/floatboat-cn/Floatboat-CN-Setup-0.8.3-cn-x64.exe',
    '/deepseek-agent/DeepSeek-Agent-0.8.3.dmg',
    '/uos/Floatboat-0.8.2-amd64.deb',
    '/internal/nightly/Floatboat-0.8.3-n.1-arm64.dmg',
    '/user-docs/guides/browser/open.zh.mp4',
    '/latest.yml',
    '/%E0%A4%A',
  ]) {
    assert.equal(send(uri), 'pass', uri);
  }
});
