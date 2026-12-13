import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

test('category invocation audit covers every canonical skill', () => {
  const result = spawnSync(process.execPath, ['scripts/category-invocation-audit.mjs', '--check', '--json'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.totalSkills, 288);
  assert.equal(report.summary.skillsWithInvocation, report.totalSkills);
  assert.equal(report.summary.categories, 38);
  assert.ok(report.summary.categoriesWithSpecializedProfiles >= 15);
});

test('category invocation profiles keep the bounded contract fields', () => {
  const profiles = JSON.parse(readFileSync('category-invocation-profiles.json', 'utf8'));
  for (const [name, profile] of Object.entries({ default: profiles.default, ...profiles.categories })) {
    for (const field of ['useWhen', 'doNotUseWhen', 'firstAction', 'delegation']) {
      assert.equal(typeof profile[field], 'string', `${name}.${field} must be a string`);
      assert.ok(profile[field].length > 20, `${name}.${field} must be actionable`);
    }
  }
});
