import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { repositoryRoot } from './helpers/runtime-paths.mjs';

const sourceRoot = repositoryRoot(import.meta.url);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qslp-risk-perspectives-test-'));
for (const relative of ['.agents', '.claude', 'scripts/qslp-autopilot.mjs', 'scripts/qslp', 'skills-lock.json', 'package.json']) {
  fs.cpSync(path.join(sourceRoot, relative), path.join(root, relative), { recursive: true, dereference: false });
}
process.once('exit', () => fs.rmSync(root, { recursive: true, force: true }));

const script = path.join(root, 'scripts', 'qslp-autopilot.mjs');
const allPerspectives = [
  'technical/contract',
  'security/authority',
  'agentic routing',
  'compatibility/integration',
  'documentation/UX',
  'performance/cost/reliability',
  'maintainability/evolution',
  'community/adoption',
  'integrity/generated-view',
  'accessibility',
  'operational/release',
  'test/evaluation quality',
];
const notApplicable = new Set(['accessibility', 'test/evaluation quality']);
const applicable = allPerspectives.filter(perspective => !notApplicable.has(perspective));

function run(...args) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  });
  assert.ok(result.stdout.trim(), `${args.join(' ')} produced no JSON output: ${result.stderr}`);
  return { result, artifact: JSON.parse(result.stdout) };
}

test('review perspective selection follows the skill risk tier', () => {
  const campaign = run('run-all', '--write', '--json').artifact;
  const review = run('review-all', campaign.campaignId, '--json').artifact;
  const inventory = run('inventory', '--json').artifact;
  const riskBySkill = new Map(inventory.payload.skills.map(skill => [skill.skillId, skill.risk]));
  const reviewsBySkill = new Map();
  for (const row of review.payload.reviews) {
    const rows = reviewsBySkill.get(row.skillId) ?? [];
    rows.push(row);
    reviewsBySkill.set(row.skillId, rows);
  }

  for (const [skillId, rows] of reviewsBySkill) {
    const applicableRows = rows.filter(row => row.applicable);
    const risk = String(rows[0].riskLevel ?? riskBySkill.get(skillId)).toLowerCase();
    const expected = risk === 'critical' || risk === 'high'
      ? allPerspectives
      : risk === 'medium'
        ? applicable
        : ['technical/contract', 'compatibility/integration', 'integrity/generated-view'];
    assert.deepEqual(
      applicableRows.map(row => row.perspective).sort(),
      [...expected].sort(),
      `${skillId} (${risk}) has the wrong review perspectives`,
    );
  }
});
