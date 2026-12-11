import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { repositoryRoot } from './helpers/runtime-paths.mjs';

const sourceRoot = repositoryRoot(import.meta.url);
const CURRENT_VERSION = fs.readFileSync(path.join(sourceRoot, 'VERSION'), 'utf8').trim();
const NEXT_PATCH = CURRENT_VERSION.replace(/(\d+)$/, (match) => String(Number(match) + 1));
const BASE_COPIES = ['.agents', '.claude', 'scripts/qslp-autopilot.mjs', 'scripts/qslp', 'skills-lock.json', 'package.json', 'VERSION'];
const PROTOCOL = 'QSLP';
const SCHEMA_VERSION = '1.0';
const ARTIFACT_TYPES = new Set([
  'qslp-campaign', 'bundle-inventory-artifact', 'skill-review-artifact', 'research-dossier',
  'improvement-backlog', 'issue-plan', 'wave-plan', 'implementation-artifact', 'verification-artifact',
  'release-candidate', 'post-release-verification', 'preflight-artifact', 'prioritization-artifact',
  'version-ledger', 'publication-plan', 'qslp-metrics-artifact', 'qslp-cadence-artifact',
  'qslp-reconciliation-artifact', 'qslp-checkpoint-artifact', 'qslp-adapter-conformance-artifact',
  'qslp-attempt-artifact', 'qslp-remote-effect-artifact', 'qslp-blocker-artifact'
]);
const STATUSES = new Set(['DRAFT', 'IN_PROGRESS', 'READY', 'APPROVED', 'BLOCKED', 'FAILED', 'STALE', 'ABORTED', 'COMPLETE', 'SUPERSEDED', 'EXPIRED', 'ROLLED_BACK', 'OUTCOME_UNKNOWN', 'VALIDATION_FAILED']);
const STATES = new Set(['INTAKE', 'RECEIVED', 'INVENTORYING', 'REVIEWING', 'RESEARCHING', 'PRIORITIZING', 'ISSUE_SLICING', 'DEPENDENCY_WAVES', 'IMPLEMENTING', 'VALIDATING', 'VERSIONING', 'RELEASE_READY', 'PUBLISHING', 'POST_RELEASE_VERIFYING', 'COMPLETED', 'BLOCKED', 'STALE', 'VALIDATION_FAILED', 'OUTCOME_UNKNOWN', 'ROLLED_BACK', 'ABORTED']);
const PAYLOAD_REQUIRED = {
  'qslp-checkpoint-artifact': ['checkpointId', 'parentCheckpointId', 'campaignState', 'fixedPoint', 'artifacts', 'evidence', 'limitations'],
  'qslp-attempt-artifact': ['campaignId', 'attemptId', 'parentAttemptId', 'phase', 'state', 'reason', 'status', 'evidence', 'limitations'],
  'qslp-cadence-artifact': ['campaignId', 'triggers', 'schedule', 'evidence', 'limitations'],
  'qslp-adapter-conformance-artifact': ['adapterId', 'runtime', 'version', 'capabilities', 'trustBoundary', 'limits', 'checks', 'verdict', 'evidence', 'limitations'],
  'version-ledger': ['scope', 'recommendation', 'surfaces', 'checks', 'evidence', 'limitations'],
};
const roots = [];
process.once('exit', () => { for (const root of roots) { try { fs.rmSync(root, { recursive: true, force: true }); } catch {} } });

function makeRoot(suffix, gitInit = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), suffix));
  roots.push(root);
  for (const relative of BASE_COPIES) {
    fs.cpSync(path.join(sourceRoot, relative), path.join(root, relative), { recursive: true, dereference: false });
  }
  if (gitInit) {
    fs.writeFileSync(path.join(root, '.gitignore'), 'artifacts/qslp/\n');
    execSync('git init -q', { cwd: root, stdio: 'ignore' });
    execSync('git -c user.name="qslp test" -c user.email="qslp@test" add -A', { cwd: root, stdio: 'ignore' });
    execSync('git -c user.name="qslp test" -c user.email="qslp@test" commit -q -m base', { cwd: root, stdio: 'ignore' });
  }
  return root;
}
function scriptPath(root) { return path.join(root, 'scripts/qslp-autopilot.mjs'); }
function run(root, ...args) {
  return spawnSync(process.execPath, [scriptPath(root), ...args], { cwd: root, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
}
function runJson(root, ...args) {
  const result = run(root, ...args);
  assert.equal(result.status, 0, `${args.join(' ')} failed: ${result.stderr}`);
  return JSON.parse(result.stdout);
}
function out(result) {
  assert.ok(result.stdout, `command produced no stdout; status=${result.status} stderr=${result.stderr}`);
  return JSON.parse(result.stdout);
}
function assertEnvelope(artifact) {
  assert.ok(artifact && typeof artifact === 'object', 'artifact must be an object');
  assert.equal(artifact.schemaVersion, SCHEMA_VERSION, 'schemaVersion');
  assert.equal(artifact.protocol, PROTOCOL, 'protocol');
  assert.ok(ARTIFACT_TYPES.has(artifact.artifactType), `unsupported artifactType: ${artifact.artifactType}`);
  assert.ok(STATUSES.has(artifact.status), `invalid status: ${artifact.status}`);
  assert.ok(STATES.has(artifact.state), `invalid state: ${artifact.state}`);
  for (const field of ['artifactType', 'artifactId', 'traceId', 'campaignId', 'operationId', 'attemptId', 'effectId', 'status', 'state', 'fixedPoint', 'provenance', 'policy', 'approvals', 'checks', 'evidence', 'limitations', 'blockers', 'nextAction', 'noFalsePass', 'producer', 'owner', 'nextConsumer', 'sourceArtifacts', 'sourceDigests', 'createdAt', 'updatedAt', 'expiresAt', 'payload']) {
    assert.ok(field in artifact, `missing envelope field ${field}`);
  }
  assert.ok(artifact.fixedPoint && typeof artifact.fixedPoint.workingTreeDigest === 'string' && typeof artifact.fixedPoint.policyDigest === 'string' && typeof artifact.fixedPoint.capturedAt === 'string', 'incomplete fixedPoint');
  assert.ok(artifact.provenance && Array.isArray(artifact.provenance.parentIds) && Array.isArray(artifact.provenance.sourceRefs) && Array.isArray(artifact.provenance.generatedFrom) && Array.isArray(artifact.provenance.evidenceIds), 'incomplete provenance');
  assert.equal(artifact.producer, 'scripts/qslp-autopilot.mjs');
  const required = PAYLOAD_REQUIRED[artifact.artifactType];
  if (required) { for (const field of required) assert.ok(field in artifact.payload, `${artifact.artifactType} missing payload.${field}`); }
}

const wavesRoot = makeRoot('qslp-waves-789-');
const campaign = runJson(wavesRoot, 'run-all', '--write', '--json');
assert.equal(campaign.status, 'IN_PROGRESS');
const campaignId = campaign.campaignId;
assert.ok(/^qslp-[a-z0-9-]{10,127}$/.test(campaignId), `campaignId malformed: ${campaignId}`);

// Wave 7 — Persistencia y recuperación
test('Wave 7 checkpoint crea checkpoint con estado completo de campaña', () => {
  const artifact = runJson(wavesRoot, 'checkpoint', campaignId, '--json');
  assert.equal(artifact.artifactType, 'qslp-checkpoint-artifact');
  assert.equal(artifact.status, 'COMPLETE');
  assert.equal(artifact.state, 'COMPLETED');
  assert.equal(artifact.attemptId, null);
  assert.equal(artifact.effectId, null);
  assert.ok(typeof artifact.payload.checkpointId === 'string' && artifact.payload.checkpointId.startsWith('checkpoint-'));
  assert.equal(artifact.payload.parentCheckpointId, null);
  assert.ok(artifact.payload.campaignState);
  assert.ok(typeof artifact.payload.campaignState.state === 'string');
  assert.ok(typeof artifact.payload.campaignState.status === 'string');
  assert.ok(artifact.payload.campaignState.phases);
  assert.ok(artifact.payload.fixedPoint);
  assert.ok(Array.isArray(artifact.payload.artifacts) && artifact.payload.artifacts.length > 0);
  for (const row of artifact.payload.artifacts) {
    assert.ok(typeof row.name === 'string');
    assert.ok(typeof row.digest === 'string' && row.digest.startsWith('sha256:'));
  }
  assertEnvelope(artifact);
  return artifact.payload.checkpointId;
});

test('Wave 7 attempt registra intento con parentAttemptId, phase, reason y status', () => {
  const attemptId = `attempt-${Date.now()}`;
  const artifact = runJson(wavesRoot, 'attempt', campaignId, attemptId, '--json');
  assert.equal(artifact.artifactType, 'qslp-attempt-artifact');
  assert.equal(artifact.status, 'COMPLETE');
  assert.equal(artifact.state, 'COMPLETED');
  assert.equal(artifact.attemptId, attemptId);
  assert.equal(artifact.effectId, null);
  assert.equal(artifact.payload.attemptId, attemptId);
  assert.equal(artifact.payload.parentAttemptId, null);
  assert.equal(artifact.payload.phase, 'checkpoint');
  assert.equal(artifact.payload.reason, 'attempt recorded');
  assert.equal(artifact.payload.status, 'COMPLETED');
  assert.equal(artifact.payload.state, 'COMPLETED');
  assert.deepEqual(artifact.payload.evidence, []);
  assert.ok(Array.isArray(artifact.payload.limitations));
  assertEnvelope(artifact);
});

test('Wave 7 checkpoint-replay reintenta desde checkpoint con estado OUTCOME_UNKNOWN', () => {
  const checkpoint = runJson(wavesRoot, 'checkpoint', campaignId, '--json');
  const artifact = runJson(wavesRoot, 'checkpoint-replay', campaignId, checkpoint.payload.checkpointId, '--json');
  assert.equal(artifact.artifactType, 'qslp-checkpoint-artifact');
  assert.equal(artifact.status, 'DRAFT');
  assert.equal(artifact.state, 'OUTCOME_UNKNOWN');
  assert.equal(artifact.payload.checkpointId, checkpoint.payload.checkpointId);
  assert.equal(artifact.payload.parentCheckpointId, null);
  assert.ok(artifact.payload.campaignState);
  assert.ok(artifact.payload.fixedPoint);
  assert.ok(Array.isArray(artifact.checks) && artifact.checks.length === 2);
  assert.ok(artifact.checks.some(check => check.id === 'checkpoint-replay' && check.status === 'unknown'));
  assertEnvelope(artifact);
});

// Wave 8 — Cadencia automática
test('Wave 8 cadence-triggers evalúa los triggers event, monthly, quarterly, release y high-risk', () => {
  const artifact = runJson(wavesRoot, 'cadence-triggers', campaignId, '--json');
  assert.equal(artifact.artifactType, 'qslp-cadence-artifact');
  assert.equal(artifact.status, 'COMPLETE');
  assert.equal(artifact.payload.triggers.length, 5);
  assert.deepEqual(artifact.payload.triggers.map(trigger => trigger.trigger), ['event', 'monthly', 'quarterly', 'release', 'high-risk']);
  for (const trigger of artifact.payload.triggers) {
    assert.ok(['event', 'monthly', 'quarterly', 'release', 'high-risk'].includes(trigger.trigger));
    assert.ok(typeof trigger.frequency === 'string' && trigger.frequency.length > 0);
    assert.ok(typeof trigger.condition === 'string' && trigger.condition.length > 0);
    assert.ok(typeof trigger.action === 'string' && trigger.action.length > 0);
    assert.equal(trigger.active, true);
  }
  assert.ok(Array.isArray(artifact.payload.schedule) && artifact.payload.schedule.length > 0);
  assertEnvelope(artifact);
});

test('Wave 8 cadence-schedule genera calendario por skill basado en risk/maturity', () => {
  const artifact = runJson(wavesRoot, 'cadence-schedule', campaignId, '--json');
  assert.equal(artifact.artifactType, 'qslp-cadence-artifact');
  assert.equal(artifact.status, 'COMPLETE');
  assert.ok(Array.isArray(artifact.payload.schedule) && artifact.payload.schedule.length > 0);
  for (const item of artifact.payload.schedule) {
    assert.ok(typeof item.skillId === 'string' && item.skillId.length > 0);
    assert.ok(typeof item.risk === 'string');
    assert.ok(typeof item.maturity === 'string');
    assert.ok(['monthly', 'quarterly', 'event'].includes(item.cadence), `unexpected cadence: ${item.cadence}`);
    assert.match(item.nextReview, /^\d{4}-\d{2}-\d{2}T/);
    assert.ok(Array.isArray(item.triggers) && item.triggers.length > 0);
  }
  assertEnvelope(artifact);
});

test('Wave 8 cadence-release calcula la próxima fecha de release', () => {
  const artifact = runJson(wavesRoot, 'cadence-release', campaignId, '--json');
  assert.equal(artifact.artifactType, 'qslp-cadence-artifact');
  assert.equal(artifact.status, 'COMPLETE');
  const release = artifact.payload.releaseCadence;
  assert.ok(release);
  assert.match(release.nextRelease, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(Array.isArray(release.releaseGates) && release.releaseGates.length > 0);
  assert.ok(Number.isFinite(release.highRiskSkills));
  assert.ok(Number.isFinite(release.experimentalSkills));
  assert.ok(['immediate', 'monthly'].includes(release.cadenceType));
  assertEnvelope(artifact);
});

// Wave 9 — Conformance e interoperabilidad
test('Wave 9 adapter-registry lista adaptadores con capacidades, trustBoundary y limits', () => {
  const artifact = runJson(wavesRoot, 'adapter-registry', campaignId, '--json');
  assert.equal(artifact.artifactType, 'qslp-adapter-conformance-artifact');
  assert.equal(artifact.status, 'COMPLETE');
  assert.equal(artifact.payload.adapterId, null);
  assert.equal(artifact.payload.verdict, 'passed');
  assert.ok(Array.isArray(artifact.payload.adapters) && artifact.payload.adapters.length === 3);
  const ids = artifact.payload.adapters.map(adapter => adapter.adapterId);
  assert.ok(ids.includes('qslp-host-adapter'));
  assert.ok(ids.includes('qslp-git-adapter'));
  assert.ok(ids.includes('qslp-tracker-adapter'));
  for (const adapter of artifact.payload.adapters) {
    assert.ok(typeof adapter.adapterId === 'string' && adapter.adapterId.length > 0);
    assert.ok(typeof adapter.runtime === 'string' && adapter.runtime.length > 0);
    assert.ok(typeof adapter.version === 'string' && adapter.version.length > 0);
    assert.ok(Array.isArray(adapter.capabilities) && adapter.capabilities.length > 0);
    assert.ok(typeof adapter.trustBoundary === 'string' && adapter.trustBoundary.length > 0);
    assert.ok(adapter.limits && typeof adapter.limits.commands === 'number' && typeof adapter.limits.timeMs === 'number' && typeof adapter.limits.retries === 'number');
    assert.ok(Array.isArray(adapter.sideEffects));
    assert.ok(Array.isArray(adapter.remoteEffects));
  }
  assertEnvelope(artifact);
});

test('Wave 9 adapter-conformance ejecuta 8 checks de conformance y emite verdict', () => {
  const artifact = runJson(wavesRoot, 'adapter-conformance', campaignId, 'qslp-host-adapter', '--json');
  assert.equal(artifact.artifactType, 'qslp-adapter-conformance-artifact');
  assert.equal(artifact.status, 'COMPLETE');
  assert.equal(artifact.attemptId, null);
  assert.equal(artifact.effectId, null);
  assert.equal(artifact.payload.adapterId, 'qslp-host-adapter');
  assert.equal(artifact.payload.runtime, 'unknown');
  assert.equal(artifact.payload.version, 'unknown');
  assert.equal(artifact.payload.verdict, 'passed');
  assert.equal(artifact.payload.checks.length, 8);
  for (const checkRecord of artifact.payload.checks) {
    assert.ok(typeof checkRecord.check === 'string' && checkRecord.check.length > 0);
    assert.ok(typeof checkRecord.commandOrCapability === 'string');
    assert.equal(checkRecord.status, 'passed');
    assert.ok(Array.isArray(checkRecord.evidenceRefs));
  }
  assertEnvelope(artifact);
});

test('todos los artifacts de waves 7, 8 y 9 pasan validateArtifact', () => {
  const commands = [
    ['checkpoint', campaignId],
    ['attempt', campaignId, 'attempt-validation'],
    ['checkpoint-replay', campaignId, 'checkpoint-validation-id'],
    ['cadence-triggers', campaignId],
    ['cadence-schedule', campaignId],
    ['cadence-release', campaignId],
    ['adapter-registry', campaignId],
    ['adapter-conformance', campaignId, 'qslp-tracker-adapter'],
  ];
  for (const args of commands) {
    const artifact = runJson(wavesRoot, ...args, '--json');
    assertEnvelope(artifact);
  }
  const persisted = runJson(wavesRoot, 'checkpoint', campaignId, '--write', '--json');
  assertEnvelope(persisted);
  const campaignDir = path.join(wavesRoot, 'artifacts', 'qslp', campaignId);
  const checkpointFile = path.join(campaignDir, '17-checkpoint.json');
  assert.ok(fs.existsSync(checkpointFile), 'checkpoint artifact persisted to disk');
  const persistedFromDisk = JSON.parse(fs.readFileSync(checkpointFile, 'utf8'));
  assertEnvelope(persistedFromDisk);
  assert.equal(persistedFromDisk.artifactType, 'qslp-checkpoint-artifact');
  assert.equal(persistedFromDisk.payload.checkpointId, persisted.payload.checkpointId);
});

// Versionado semver (semverBump, classifyChange y version-ledger)
test('semverBump major via version-all (schemas/registry surface)', () => {
  const root = makeRoot('qslp-semver-major-', true);
  fs.appendFileSync(path.join(root, 'registry.yaml'), '\n# semver major surface check\n');
  execSync('git -c user.name="qslp test" -c user.email="qslp@test" add registry.yaml', { cwd: root, stdio: 'ignore' });
  const campaign = runJson(root, 'run-all', '--write', '--json');
  assert.equal(campaign.status, 'IN_PROGRESS');
  const result = run(root, 'version-all', campaign.campaignId, '--json');
  assert.equal(result.status, 1, `version-all expected BLOCKED exit: ${result.stderr}`);
  const ledger = out(result);
  assert.equal(ledger.artifactType, 'version-ledger');
  assert.equal(ledger.payload.recommendation.current, CURRENT_VERSION);
  assert.equal(ledger.payload.recommendation.next, '5.0.0');
  assert.equal(ledger.payload.recommendation.bump, 'major');
  assert.equal(ledger.payload.recommendation.changeType, 'major');
  assert.ok(typeof ledger.payload.recommendation.rationale === 'string' && ledger.payload.recommendation.rationale.length > 0);
  assertEnvelope(ledger);
});

test('semverBump minor via version-all (scripts/scenarios surface)', () => {
  const root = makeRoot('qslp-semver-minor-', true);
  fs.mkdirSync(path.join(root, 'scenarios'), { recursive: true });
  fs.writeFileSync(path.join(root, 'scenarios', 'ephemeral.md'), '# escenario efimero\n');
  execSync('git -c user.name="qslp test" -c user.email="qslp@test" add scenarios/ephemeral.md', { cwd: root, stdio: 'ignore' });
  const campaign = runJson(root, 'run-all', '--write', '--json');
  assert.equal(campaign.status, 'IN_PROGRESS');
  const result = run(root, 'version-all', campaign.campaignId, '--json');
  assert.equal(result.status, 1, `version-all expected BLOCKED exit: ${result.stderr}`);
  const ledger = out(result);
  assert.equal(ledger.artifactType, 'version-ledger');
  assert.equal(ledger.payload.recommendation.current, CURRENT_VERSION);
  const [major, minor] = CURRENT_VERSION.split('.').map(Number);
  assert.equal(ledger.payload.recommendation.next, `${major}.${minor + 1}.0`);
  assert.equal(ledger.payload.recommendation.bump, 'minor');
  assert.equal(ledger.payload.recommendation.changeType, 'minor');
  assert.ok(typeof ledger.payload.recommendation.rationale === 'string' && ledger.payload.recommendation.rationale.length > 0);
  assertEnvelope(ledger);
});

test('semverBump patch via version-all (docs/tests surface)', () => {
  const root = makeRoot('qslp-semver-patch-', true);
  fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tests', 'ephemeral.test.mjs'), 'import { test } from "node:test";\ntest("ephemeral", () => {});\n');
  execSync('git -c user.name="qslp test" -c user.email="qslp@test" add tests/ephemeral.test.mjs', { cwd: root, stdio: 'ignore' });
  const campaign = runJson(root, 'run-all', '--write', '--json');
  assert.equal(campaign.status, 'IN_PROGRESS');
  const result = run(root, 'version-all', campaign.campaignId, '--json');
  assert.equal(result.status, 1, `version-all expected BLOCKED exit: ${result.stderr}`);
  const ledger = out(result);
  assert.equal(ledger.artifactType, 'version-ledger');
  assert.equal(ledger.payload.recommendation.current, CURRENT_VERSION);
  assert.equal(ledger.payload.recommendation.next, NEXT_PATCH);
  assert.equal(ledger.payload.recommendation.bump, 'patch');
  assert.equal(ledger.payload.recommendation.changeType, 'patch');
  assert.ok(typeof ledger.payload.recommendation.rationale === 'string' && ledger.payload.recommendation.rationale.length > 0);
  assertEnvelope(ledger);
});

test('version-all produce version-ledger con current, next, bump y rationale', () => {
  const root = makeRoot('qslp-semver-ledger-', true);
  const campaign = runJson(root, 'run-all', '--write', '--json');
  const result = run(root, 'version-all', campaign.campaignId, '--json');
  assert.equal(result.status, 1);
  const ledger = out(result);
  assert.equal(ledger.artifactType, 'version-ledger');
  const recommendation = ledger.payload.recommendation;
  assert.equal(recommendation.current, CURRENT_VERSION);
  assert.ok(typeof recommendation.next === 'string');
  assert.ok(typeof recommendation.bump === 'string');
  assert.ok(typeof recommendation.rationale === 'string' && recommendation.rationale.length > 0);
  assert.ok(Array.isArray(ledger.payload.surfaces) && ledger.payload.surfaces.length > 0);
  assert.ok(Array.isArray(ledger.payload.checks));
  assert.ok(Array.isArray(ledger.payload.evidence));
  assert.ok(Array.isArray(ledger.payload.limitations));
  assertEnvelope(ledger);
});
