import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discover, runLifecycle } from '../scripts/qslp-lifecycle.mjs';

async function fixture(size) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'qslp-lifecycle-'));
  for (let index = 0; index < size; index += 1) {
    const domain = index % 2 ? 'testing' : 'foundation';
    const name = `synthetic-${index}`;
    const dir = path.join(root, '.agents', 'skills', domain, name);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: fixture\nstopCondition: complete\n---\n\n# ${name}\n`);
  }
  await fs.writeFile(path.join(root, 'skills-lock.json'), JSON.stringify({ skills: {} }));
  return root;
}

test('QSLP inventory is scale agnostic and deterministically sorted', async t => {
  for (const size of [1, 7, 53]) {
    const root = await fixture(size);
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const inventory = await discover(root);
    assert.equal(inventory.skills.length, size);
    assert.deepEqual(inventory.skills.map(item => item.path), [...inventory.skills.map(item => item.path)].sort());
    const report = await runLifecycle({ root, mode: 'audit', retryLimit: 0, skipGates: false });
    assert.equal(report.status, 'complete');
    assert.equal(report.summary.discovered, size);
    assert.equal(report.phases.find(item => item.phase === 'transformation').status, 'skipped');
  }
});

test('audit produces a plan without mutating canonical files', async t => {
  const root = await fixture(3);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const before = await fs.readFile(path.join(root, '.agents/skills/foundation/synthetic-0/SKILL.md'), 'utf8');
  const report = await runLifecycle({ root, mode: 'audit', retryLimit: 0, skipGates: false });
  const after = await fs.readFile(path.join(root, '.agents/skills/foundation/synthetic-0/SKILL.md'), 'utf8');
  assert.equal(before, after);
  assert.ok(report.phases.some(item => item.phase === 'planning' && item.actionCount >= 1));
  assert.equal(report.summary.canonicalChanges, 0);
});
