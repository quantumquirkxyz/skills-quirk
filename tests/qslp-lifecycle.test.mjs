import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { discover, runLifecycle } from '../scripts/qslp-lifecycle.mjs';

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function fixture(size, runnable = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'qslp-lifecycle-'));
  for (let index = 0; index < size; index += 1) {
    const domain = index % 2 ? 'testing' : 'foundation';
    const name = `synthetic-${index}`;
    const dir = path.join(root, '.agents', 'skills', domain, name);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: fixture\nstopCondition: complete\n---\n\n# ${name}\n`);
  }
  await fs.writeFile(path.join(root, 'skills-lock.json'), JSON.stringify({ skills: {} }));
  if (runnable) {
    await fs.mkdir(path.join(root, 'scripts/lib'), { recursive: true });
    await fs.mkdir(path.join(root, '.claude-plugin'), { recursive: true });
    await fs.mkdir(path.join(root, '.claude/skills'), { recursive: true });
    await fs.mkdir(path.join(root, '.agents/skills/platform/scripts'), { recursive: true });
    await fs.mkdir(path.join(root, '.agents/skills/platform/manifests'), { recursive: true });
    await fs.copyFile(path.join(sourceRoot, 'scripts/sync-registry.mjs'), path.join(root, 'scripts/sync-registry.mjs'));
    await fs.copyFile(path.join(sourceRoot, 'scripts/sync-lockfile.mjs'), path.join(root, 'scripts/sync-lockfile.mjs'));
    await fs.copyFile(path.join(sourceRoot, 'scripts/lib/config-parser.mjs'), path.join(root, 'scripts/lib/config-parser.mjs'));
    await fs.writeFile(path.join(root, 'registry.yaml'), '{\n  "name": "fixture",\n  "version": "1.0.0",\n  "bundleVersion": "1.0.0",\n  "author": "fixture",\n  "repository": "https://example.invalid",\n  "license": "MIT",\n  "skillsDir": ".agents/skills"\n}\n');
    await fs.writeFile(path.join(root, '.agents/skills/platform/scripts/build-runtime-manifests.mjs'), `import fs from 'node:fs/promises';\nawait fs.writeFile('.agents/skills/platform/manifests/synthetic.runtime.json', JSON.stringify({ generated: true }) + '\\n');\n`);
    await fs.writeFile(path.join(root, 'scripts/bounded-gate.mjs'), 'console.log(JSON.stringify({ passed: true }));\n');
  }
  return root;
}

test('QSLP inventory is scale agnostic and deterministically sorted', async t => {
  for (const size of [1, 7, 53]) {
    const root = await fixture(size);
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const inventory = await discover(root);
    assert.equal(inventory.skills.length, size);
    assert.deepEqual(inventory.skills.map(item => item.path), [...inventory.skills.map(item => item.path)].sort());
    const report = await runLifecycle({ root, mode: 'audit', retryLimit: 0, skipGates: false, noResearch: true });
    assert.equal(report.status, 'complete');
    assert.equal(report.summary.discovered, size);
    assert.equal(report.phases.find(item => item.phase === 'transformation').status, 'skipped');
  }
});

test('apply synchronizes safe generated drift and is a no-op on the second run', async t => {
  const root = await fixture(3, true);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const before = await fs.readFile(path.join(root, '.agents/skills/foundation/synthetic-0/SKILL.md'), 'utf8');
  const first = await runLifecycle({ root, mode: 'apply', retryLimit: 0, skipGates: true, noResearch: true });
  assert.equal(first.status, 'complete');
  assert.ok(first.summary.projectionSync.changedPaths.includes('skills-lock.json'));
  assert.ok(first.summary.projectionSync.attempted >= 3);
  const second = await runLifecycle({ root, mode: 'apply', retryLimit: 0, skipGates: true, noResearch: true });
  assert.equal(second.status, 'complete');
  assert.deepEqual(second.summary.projectionSync.changedPaths, []);
  assert.equal(second.summary.idempotent, true);
  assert.equal(before, await fs.readFile(path.join(root, '.agents/skills/foundation/synthetic-0/SKILL.md'), 'utf8'));
});

test('verify runs validation without mutating canonical or generated files', async t => {
  const root = await fixture(2, true);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const before = await discover(root);
  const report = await runLifecycle({ root, mode: 'verify', retryLimit: 0, skipGates: false, noResearch: true });
  assert.equal(report.status, 'complete');
  assert.equal(report.phases.find(item => item.phase === 'validation').status, 'passed');
  assert.equal(report.phases.find(item => item.phase === 'projection-sync').status, 'skipped');
  assert.deepEqual((await discover(root)).skills.map(item => item.digest), before.skills.map(item => item.digest));
});

test('repair handles safe runtime-manifest drift but never rewrites canonical semantics', async t => {
  const root = await fixture(2, true);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, '.agents/skills/platform/manifests/synthetic.runtime.json'), '{"generated":false}\n');
  const before = await fs.readFile(path.join(root, '.agents/skills/foundation/synthetic-0/SKILL.md'), 'utf8');
  const report = await runLifecycle({ root, mode: 'repair', retryLimit: 1, skipGates: true, noResearch: true });
  assert.equal(report.status, 'complete');
  assert.ok(report.summary.projectionSync.changedPaths.includes('.agents/skills/platform/manifests/synthetic.runtime.json'));
  assert.equal(before, await fs.readFile(path.join(root, '.agents/skills/foundation/synthetic-0/SKILL.md'), 'utf8'));
});

test('unsafe or ambiguous metadata findings are reported and not transformed', async t => {
  const root = await fixture(1, true);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const skillPath = path.join(root, '.agents/skills/foundation/synthetic-0/SKILL.md');
  const before = await fs.readFile(skillPath, 'utf8');
  await fs.writeFile(skillPath, before.replace('description: fixture', 'description:'));
  const report = await runLifecycle({ root, mode: 'apply', retryLimit: 0, skipGates: true, noResearch: true });
  assert.equal(report.status, 'complete');
  assert.equal(report.summary.skipped, 1);
  assert.equal(await fs.readFile(skillPath, 'utf8'), before.replace('description: fixture', 'description:'));
  assert.equal(report.phases.find(item => item.phase === 'transformation').changed, 0);
});

test('plan/apply support sourced safe semantic edits and reject breaking edits by default', async t => {
  const root = await fixture(1, true);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, '.qslp'), { recursive: true });
  const now = new Date().toISOString();
  const skillPath = '.agents/skills/foundation/synthetic-0/SKILL.md';
  await fs.writeFile(path.join(root, '.qslp/research.json'), JSON.stringify({
    sources: [{ url: 'https://example.test/fresh', publishedAt: now, takeaway: 'fixture evidence' }],
    transformations: [{ path: skillPath, find: '# synthetic-0', replace: '# synthetic-0\n\n## Evidence\nFixture-backed improvement.', class: 'body-add', source: { url: 'https://example.test/fresh', publishedAt: now } }, { path: skillPath, find: 'description: fixture', replace: 'description: breaking', class: 'contract-breaking', source: { url: 'https://example.test/fresh', publishedAt: now } }]
  }));
  const planned = await runLifecycle({ root, mode: 'plan', retryLimit: 0, skipGates: true, noResearch: true });
  assert.equal(planned.phases.find(p => p.phase === 'research').details, undefined);
  assert.equal(planned.summary.canonicalChanges, 0);
  const applied = await runLifecycle({ root, mode: 'apply', retryLimit: 0, skipGates: true, noResearch: true });
  assert.equal(applied.status, 'complete');
  assert.equal(applied.summary.canonicalChanges, 1);
  assert.match(await fs.readFile(path.join(root, skillPath), 'utf8'), /Evidence/);
  assert.match(await fs.readFile(path.join(root, skillPath), 'utf8'), /description: fixture/);
  const second = await runLifecycle({ root, mode: 'apply', retryLimit: 0, skipGates: true, noResearch: true });
  assert.equal(second.summary.canonicalChanges, 0);
});
