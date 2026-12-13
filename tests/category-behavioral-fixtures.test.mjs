import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { validateCategoryFixtures } from '../scripts/validate-category-behavioral-fixtures.mjs';

test('category behavioral manifest is complete and fail-closed', async () => {
  const report = await validateCategoryFixtures();
  assert.deepEqual(report.errors, []);
  assert.equal(report.summary.categories, 5);
  assert.equal(report.summary.total, 10);
  assert.equal(report.summary.positive, 5);
  assert.equal(report.summary.negative, 5);
});

test('category behavioral validator passes through the CLI gate', () => {
  const result = spawnSync(process.execPath, ['scripts/validate-category-behavioral-fixtures.mjs', '--check', '--json'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.summary.total, 10);
});

test('category fixture schema declares the fail-closed contract', () => {
  const schema = JSON.parse(readFileSync('schemas/category-behavioral-fixture.schema.json', 'utf8'));
  assert.equal(schema.properties.schemaVersion.const, '1.0');
  assert.deepEqual(schema.properties.polarity.enum, ['positive', 'negative']);
  assert.ok(schema.required.includes('expected'));
  assert.ok(schema.required.includes('grounding'));
});
