import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { repositoryRoot } from './helpers/runtime-paths.mjs';

const sourceRoot = repositoryRoot(import.meta.url);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qslp-wave4-'));
for (const relative of ['.agents', '.claude', 'scripts/qslp-autopilot.mjs', 'scripts/qslp', 'skills-lock.json', 'package.json']) {
  fs.cpSync(path.join(sourceRoot, relative), path.join(root, relative), { recursive: true, dereference: false });
}
const script = path.join(root, 'scripts/qslp-autopilot.mjs');
const artifactsRoot = path.join(root, 'artifacts', 'qslp');
process.once('exit', () => fs.rmSync(root, { recursive: true, force: true }));

function run(...args) {
  return spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
}

function json(result) {
  assert.ok(result.stdout, result.stderr);
  return JSON.parse(result.stdout);
}

function filesUnder(directory, prefix = '') {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const relative = path.join(prefix, entry.name);
    return entry.isDirectory() ? filesUnder(path.join(directory, entry.name), relative) : [relative];
  });
}

function campaign() {
  const result = run('run-all', '--write', '--json');
  assert.equal(result.status, 0, result.stderr);
  return json(result);
}

function campaignDir(id) { return path.join(artifactsRoot, id); }

function addFixture(id) {
  const directory = campaignDir(id);
  fs.writeFileSync(path.join(directory, 'wave4-fixture.json'), JSON.stringify({
    schemaVersion: '1.0', protocol: 'QSLP', artifactType: 'qslp-test-fixture', artifactId: 'fixture-wave4',
    status: 'STALE', state: 'BLOCKED', operationId: id, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:01.000Z',
    payload: {
      checks: [{ status: 'unknown' }, { status: 'failed' }], evidence: [], retryCount: 1,
      residualRisks: [{ riskId: 'risk-wave4', disposition: 'blocked' }],
      effects: [{ effectId: 'effect-wave4', operationId: id, attemptId: 'attempt-wave4', provider: 'fixture-provider', target: 'fixture-target', candidateDigest: 'sha256:fixture' }],
    },
  }, null, 2));
  fs.writeFileSync(path.join(directory, 'oversized.json'), 'x'.repeat(2 * 1024 * 1024 + 1));
}

test('metrics reports bounded counts, completeness, stale/blocked/unknown rates, budgets, and residual risk', () => {
  const record = campaign();
  addFixture(record.campaignId);
  const before = filesUnder(campaignDir(record.campaignId)).sort();
  const result = run('metrics', record.campaignId, '--json');
  assert.equal(result.status, 0, result.stderr);
  const metrics = json(result);
  assert.equal(metrics.artifactType, 'qslp-metrics-artifact');
  assert.ok(metrics.payload.counts.inventory.skills > 0);
  assert.equal(metrics.payload.budgets.declared.maxRetries, 0);
  assert.ok(metrics.payload.coverage.evidenceCompleteness >= 0);
  assert.ok(metrics.payload.rates.stale > 0);
  assert.ok(metrics.payload.rates.blocked > 0);
  assert.ok(metrics.payload.rates.unknown > 0);
  assert.equal(metrics.payload.residualRisks[0].riskId, 'risk-wave4');
  assert.ok(metrics.payload.fixedPointScope.unreadable.some(item => item.name === 'oversized.json'));
  assert.deepEqual(filesUnder(campaignDir(record.campaignId)).sort(), before);
});

test('cadence computes event, monthly, quarterly, release, and high-risk triggers and writes only local schedule', () => {
  const record = campaign();
  const previewResult = run('cadence', record.campaignId, '--json');
  assert.equal(previewResult.status, 0, previewResult.stderr);
  const preview = json(previewResult);
  assert.deepEqual(preview.payload.triggers.map(trigger => trigger.trigger), ['event', 'monthly', 'quarterly', 'release', 'high-risk']);
  assert.ok(preview.payload.schedule.some(item => item.cadence === 'monthly'));
  assert.ok(preview.payload.schedule.some(item => item.cadence === 'quarterly'));
  assert.ok(preview.payload.schedule.some(item => item.cadence === 'high-risk'));
  for (const item of preview.payload.schedule) {
    assert.match(item.nextReview, /^\d{4}-\d{2}-\d{2}T/);
    assert.match(item.nextResearch, /^\d{4}-\d{2}-\d{2}T/);
    assert.match(item.nextRelease, /^\d{4}-\d{2}-\d{2}T/);
  }
  const before = filesUnder(root).sort();
  const writeResult = run('cadence', record.campaignId, '--write', '--json');
  assert.equal(writeResult.status, 0, writeResult.stderr);
  const written = json(writeResult);
  assert.equal(written.persistence.mode, 'write');
  assert.deepEqual(written.payload.schedule, preview.payload.schedule);
  const added = filesUnder(root).filter(file => !before.includes(file));
  assert.deepEqual(added, [path.join('artifacts', 'qslp', record.campaignId, '14-cadence.json')]);
  assert.ok(fs.existsSync(path.join(campaignDir(record.campaignId), '14-cadence.json')));
});

test('reconcile creates an outcome-unknown plan, preserves identity, refuses retry/mutation, and records safe action', () => {
  const record = campaign();
  addFixture(record.campaignId);
  const before = filesUnder(root).sort();
  const result = run('reconcile', record.campaignId, '--effect', 'effect-wave4', '--write', '--json');
  assert.equal(result.status, 1, result.stderr);
  const reconciliation = json(result);
  assert.equal(reconciliation.state, 'BLOCKED');
  const effect = reconciliation.payload.effects[0];
  assert.equal(effect.effectId, 'effect-wave4');
  assert.equal(effect.operationId, record.campaignId);
  assert.equal(effect.attemptId, 'attempt-wave4');
  assert.equal(effect.state, 'INTENT');
  assert.equal(effect.retry, 'forbidden');
  assert.match(reconciliation.payload.nextSafeActions[0].instruction, /do not retry or mutate/i);
  assert.equal(reconciliation.payload.observations[0].outcome, 'INTENT');
  const added = filesUnder(root).filter(file => !before.includes(file));
  assert.deepEqual(added.filter(file => !file.startsWith(path.join('artifacts', 'qslp') + path.sep)), []);
  assert.ok(fs.existsSync(path.join(campaignDir(record.campaignId), '15-reconcile.json')));
});

test('Wave 4 previews are deterministic for the same fixed-point campaign', () => {
  const record = campaign();
  const first = json(run('metrics', record.campaignId, '--json'));
  const second = json(run('metrics', record.campaignId, '--json'));
  assert.deepEqual(first.operationKey, second.operationKey);
  assert.deepEqual(first.payload.counts, second.payload.counts);
  assert.deepEqual(first.payload.coverage, second.payload.coverage);
  assert.deepEqual(first.payload.rates, second.payload.rates);
  assert.deepEqual(first.payload.budgets, second.payload.budgets);
});
