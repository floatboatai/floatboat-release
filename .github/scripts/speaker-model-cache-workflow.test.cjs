// ABOUTME: 约束声纹模型缓存只按源码固定的模型哈希复用，并在应用打包前校验和保存；旧源码与缓存故障不影响打包。
'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');

const targets = ['build-macos-arm64', 'build-macos-x64', 'build-windows'];
const names = [
  'Resolve speaker model cache key',
  'Restore speaker model cache',
  'Prepare speaker model',
  'Save speaker model cache',
];

function workflowSource(filename) {
  return readFileSync(path.join(__dirname, '../workflows', filename), 'utf8');
}

function jobSource(workflow, jobName) {
  const marker = `  ${jobName}:\n`;
  const start = workflow.indexOf(marker);
  assert.notEqual(start, -1, `缺少 job：${jobName}`);
  const next = /\n  [a-z0-9-]+:\n/.exec(workflow.slice(start + marker.length));
  return workflow.slice(start, next ? start + marker.length + next.index : undefined);
}

function step(job, name) {
  const marker = `      - name: ${name}\n`;
  const start = job.indexOf(marker);
  assert.notEqual(start, -1, `缺少步骤：${name}`);
  const next = job.indexOf('\n      - name:', start + marker.length);
  return { start, source: job.slice(start, next < 0 ? undefined : next) };
}

function field(source, name) {
  return new RegExp(`^        ${name}: (.+)$`, 'm').exec(source)?.[1];
}

for (const filename of ['release.yml', 'nightly.yml']) {
  for (const jobName of targets) {
    test(`${filename} ${jobName} 在应用打包前恢复、校验并保存声纹模型`, () => {
      const job = jobSource(workflowSource(filename), jobName);
      const indices = ['Install dependencies', ...names].map((name) => step(job, name).start);
      assert.deepEqual(indices, [...indices].sort((left, right) => left - right));
      assert.ok(indices.at(-1) < job.indexOf('pnpm run forge:make'));

      const [resolve, restore, prepare, save] = names.map((name) => step(job, name).source);
      assert.equal(field(resolve, 'id'), 'speaker_model_key');
      assert.equal(field(resolve, 'shell'), 'bash');
      assert.doesNotMatch(resolve, /[0-9a-f]{64}/, '模型哈希不得手写在流水线里');

      assert.equal(field(restore, 'id'), 'speaker_model_restore');
      assert.equal(field(restore, 'uses'), 'actions/cache/restore@v4');
      assert.equal(field(restore, 'if'), "steps.speaker_model_key.outputs.key != ''");
      assert.equal(field(save, 'uses'), 'actions/cache/save@v4');
      assert.equal(
        field(save, 'if'),
        "steps.speaker_model_restore.outputs.cache-hit != 'true' && steps.speaker_model_prepare.outcome == 'success'",
      );
      for (const cached of [restore, save]) {
        assert.equal(field(cached, 'continue-on-error'), 'true');
        assert.match(cached, /^          path: resources\/speaker-models$/m);
        assert.match(cached, /^          key: \$\{\{ steps\.speaker_model_key\.outputs\.key \}\}$/m);
        assert.match(cached, /^          enableCrossOsArchive: true$/m);
        assert.doesNotMatch(cached, /restore-keys/);
      }

      // 不看 cache-hit：命中的文件也必须重新校验。下载失败不能在这里终止，否则绕过了应用打包自带的重试；
      // 应用打包会再次执行同一脚本，仍失败才终止，因此不会打出缺模型的安装包。
      assert.equal(field(prepare, 'id'), 'speaker_model_prepare');
      assert.equal(field(prepare, 'if'), "steps.speaker_model_key.outputs.key != ''");
      assert.equal(field(prepare, 'run'), 'node scripts/bundle-speaker-model.mjs');
      assert.equal(field(prepare, 'continue-on-error'), 'true');
      // 下载源连上却不返回数据时，不能让整个打包陪着等。
      assert.equal(field(prepare, 'timeout-minutes'), '5');
      // 改平台变量会让脚本跳过并清空模型，改工作目录会让缓存路径落空。
      assert.doesNotMatch(prepare, /^        (?:env|working-directory):/m);
      for (const cached of [restore, save]) assert.doesNotMatch(cached, /fail-on-cache-miss/);
    });
  }

  test(`${filename} 声纹模型缓存只接入 macOS/Windows 应用 job`, () => {
    const workflow = workflowSource(filename);
    const jobs = [...workflow.matchAll(/^  ([a-z0-9-]+):$/gm)].map((match) => match[1]);
    assert.deepEqual(jobs.filter((name) => jobSource(workflow, name).includes('speaker-models')), targets);
  });
}

test('Release 与 Nightly 的全部目标使用完全相同的步骤，共用同一份缓存', () => {
  const jobs = ['release.yml', 'nightly.yml'].flatMap((file) => targets.map((job) => jobSource(workflowSource(file), job)));
  for (const name of names) {
    assert.equal(new Set(jobs.map((job) => step(job, name).source.trimEnd())).size, 1, name);
  }
});

test('按源码脚本导出的哈希生成键；旧源码没有脚本或读不到哈希时跳过缓存而不失败', () => {
  const source = step(jobSource(workflowSource('release.yml'), targets[0]), names[0]).source;
  const lines = source.split('        run: |\n')[1].split('\n').filter((line) => line.startsWith('          '));
  const command = lines.map((line) => line.slice(10)).join('\n');
  const sha = 'a'.repeat(64);
  for (const [script, expected] of [
    [undefined, ''],
    [`export const CAMPPLUS_BUNDLE = { sha256: '${sha}' };`, `key=speaker-model-v1-campplus-${sha}\n`],
    [`export const CAMPPLUS_BUNDLE = { sha256: 'bad' };`, ''],
    ['export const other = 1;', ''],
  ]) {
    const directory = mkdtempSync(path.join(tmpdir(), 'speaker-model-key-'));
    try {
      const output = path.join(directory, 'output');
      writeFileSync(output, '');
      if (script) {
        mkdirSync(path.join(directory, 'scripts'));
        writeFileSync(path.join(directory, 'scripts/bundle-speaker-model.mjs'), script);
      }
      const result = spawnSync('bash', ['-c', command], {
        cwd: directory,
        encoding: 'utf8',
        env: { ...process.env, GITHUB_OUTPUT: output },
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(readFileSync(output, 'utf8'), expected);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});
