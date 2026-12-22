import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../.agents/skills/platform/sync-bundle.mjs', import.meta.url));

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'quirk-adopt-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  const target = path.join(root, 'target');
  await mkdir(path.join(source, '.agents', 'skills', 'domain', 'sample'), { recursive: true });
  await mkdir(target);
  await writeFile(path.join(source, '.agents', 'skills', 'domain', 'sample', 'SKILL.md'), '# Sample\n');
  await writeFile(path.join(source, 'CONTEXT.md'), 'source context\n');
  await writeFile(path.join(source, 'skills-lock.json'), '{"skills":{}}\n');
  return { root, source, target };
}

function run(source, target, ...flags) {
  return spawnSync(process.execPath, [script, target, ...flags], { cwd: source, encoding: 'utf8' });
}

test('dry-run leaves target unchanged', async t => {
  const { source, target } = await fixture(t);
  const result = run(source, target);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).mode, 'dry-run');
  await assert.rejects(readFile(path.join(target, 'skills-lock.json')));
});

test('changed skills report referenced external dependencies without copying them', async t => {
  const { source, target } = await fixture(t);
  const skillPath = path.join(source, '.agents', 'skills', 'domain', 'sample', 'SKILL.md');
  await writeFile(skillPath, '# Sample\nSee `evals/behavioral/sample.json`, `schemas/sample.schema.json`, and `tests/sample.test.mjs`.\n');
  await mkdir(path.join(source, 'evals', 'behavioral'), { recursive: true });
  await mkdir(path.join(source, 'schemas'), { recursive: true });
  await mkdir(path.join(source, 'tests'), { recursive: true });
  for (const file of ['evals/behavioral/sample.json', 'schemas/sample.schema.json', 'tests/sample.test.mjs']) {
    await writeFile(path.join(source, file), '{}\n');
  }
  const result = run(source, target);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const deps = JSON.parse(result.stdout).report.transitiveDependencies;
  assert.deepEqual(deps.map(({ path: dependency }) => dependency).sort(), [
    'evals/behavioral/sample.json', 'schemas/sample.schema.json', 'tests/sample.test.mjs',
  ]);
  assert.ok(deps.every(({ source: sourceState, target: targetState }) => sourceState === 'present' && targetState === 'missing'));
  await assert.rejects(readFile(path.join(target, 'evals', 'behavioral', 'sample.json')));
});

test('changed managed files block writes without force', async t => {
  const { source, target } = await fixture(t);
  await writeFile(path.join(target, 'skills-lock.json'), 'keep target lockfile\n');
  const result = run(source, target, '--write');
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).status, 'blocked');
  assert.equal(await readFile(path.join(target, 'skills-lock.json'), 'utf8'), 'keep target lockfile\n');
});

test('exclude-glob preserves a local file and does not block incremental sync', async t => {
  const { source, target } = await fixture(t);
  await writeFile(path.join(target, 'skills-lock.json'), 'consumer lockfile\n');
  const preview = run(source, target, '--incremental', '--exclude-glob', 'skills-lock.json');
  assert.equal(preview.status, 0, preview.stderr || preview.stdout);
  const previewReport = JSON.parse(preview.stdout);
  assert.deepEqual(previewReport.report.excluded, ['skills-lock.json']);
  const write = run(source, target, '--incremental', '--write', '--exclude-glob', 'skills-lock.json');
  assert.equal(write.status, 0, write.stderr || write.stdout);
  assert.equal(await readFile(path.join(target, 'skills-lock.json'), 'utf8'), 'consumer lockfile\n');
  assert.ok(JSON.parse(write.stdout).report.excluded.includes('skills-lock.json'));
});

test('consumer ignore file preserves excluded paths without changing default behavior', async t => {
  const { source, target } = await fixture(t);
  await mkdir(path.join(target, '.agents'), { recursive: true });
  await writeFile(path.join(target, '.agents', 'quirk-sync-ignore.json'), '[".agents/skills/**"]\n');
  await mkdir(path.join(target, '.agents', 'skills', 'domain', 'sample'), { recursive: true });
  await writeFile(path.join(target, '.agents', 'skills', 'domain', 'sample', 'SKILL.md'), 'consumer override\n');
  const result = run(source, target, '--incremental', '--write');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(await readFile(path.join(target, '.agents', 'skills', 'domain', 'sample', 'SKILL.md'), 'utf8'), 'consumer override\n');
  assert.ok(JSON.parse(result.stdout).report.excluded.includes('.agents/skills/domain/sample/SKILL.md'));
});

test('destination symlinks cannot escape project root', async t => {
  const { root, source, target } = await fixture(t);
  const external = path.join(root, 'external');
  await mkdir(external);
  await symlink(external, path.join(target, '.agents'));
  const result = run(source, target, '--write');
  assert.notEqual(result.status, 0);
  await assert.rejects(readFile(path.join(external, 'skills', 'domain', 'sample', 'SKILL.md')));
});

test('nested source or target paths are rejected', async t => {
  const { source } = await fixture(t);
  const nested = path.join(source, 'nested');
  const result = run(source, nested, '--write');
  assert.equal(result.status, 2);
});

test('repeat install keeps existing canonical compatibility symlink', async t => {
  const { source, target } = await fixture(t);
  const first = run(source, target, '--write');
  assert.equal(first.status, 0, first.stderr || first.stdout);
  const second = run(source, target, '--write');
  assert.equal(second.status, 0, second.stderr || second.stdout);
});


test('adoption preserves target README and CONTEXT even with write enabled', async t => {
  const { source, target } = await fixture(t);
  await writeFile(path.join(source, 'README.md'), 'source README\\n');
  await writeFile(path.join(target, 'README.md'), 'target README\\n');
  await writeFile(path.join(target, 'CONTEXT.md'), 'target domain\\n');
  const result = run(source, target, '--write');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(await readFile(path.join(target, 'README.md'), 'utf8'), 'target README\\n');
  assert.equal(await readFile(path.join(target, 'CONTEXT.md'), 'utf8'), 'target domain\\n');
});

test('native view conflict blocks before copying any managed files', async t => {
  const { source, target } = await fixture(t);
  const claude = path.join(target, '.claude', 'skills');
  await mkdir(claude, { recursive: true });
  await writeFile(path.join(claude, 'sample'), 'host-owned file\n');
  const preview = run(source, target);
  assert.equal(preview.status, 1);
  assert.ok(JSON.parse(preview.stdout).conflicts.some(x => x.includes('.claude/skills/sample')));
  const install = run(source, target, '--write');
  assert.equal(install.status, 1);
  await assert.rejects(readFile(path.join(target, '.agents', 'skills', 'domain', 'sample', 'SKILL.md')));
  assert.equal(await readFile(path.join(claude, 'sample'), 'utf8'), 'host-owned file\n');
});
