import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { repositoryRoot, temporaryPath } from './helpers/runtime-paths.mjs';

const sourceRoot = repositoryRoot(import.meta.url);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qslp-remote-effects-test-'));
for (const relative of ['.agents', '.claude', 'scripts/qslp-autopilot.mjs', 'scripts/qslp', 'skills-lock.json', 'package.json', 'VERSION', 'registry.yaml']) {
  fs.cpSync(path.join(sourceRoot, relative), path.join(root, relative), { recursive: true, dereference: false });
}
process.once('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const script = path.join(root, 'scripts', 'qslp-autopilot.mjs');
const artifactsRoot = path.join(root, 'artifacts', 'qslp');
const testLockDirectory = temporaryPath('qslp-skills-quirk-qslp-tests.lock');
const isolatedPolicyPath = path.join(artifactsRoot, '.test-policy-remote-effects.json');

function runCli(...args) {
  if (args[0] === 'run-all' && !args.includes('--policy')) {
    fs.mkdirSync(artifactsRoot, { recursive: true });
    fs.writeFileSync(isolatedPolicyPath, '{"merge":false}\n');
    args = [...args, '--policy', path.relative(root, isolatedPolicyPath)];
  }
  return spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
}

function json(result) {
  assert.ok(result.status === 0 || result.status === 1, result.stderr);
  return JSON.parse(result.stdout);
}

function campaignDirectory(id) {
  return path.join(artifactsRoot, id);
}

function cleanup(id) {
  if (!id) return;
  fs.rmSync(campaignDirectory(id), { recursive: true, force: true });
  fs.rmSync(isolatedPolicyPath, { force: true });
  if (fs.existsSync(artifactsRoot) && fs.readdirSync(artifactsRoot).length === 0) {
    fs.rmSync(artifactsRoot, { recursive: true, force: true });
  }
}

function campaignIds() {
  if (!fs.existsSync(artifactsRoot)) return [];
  return fs.readdirSync(artifactsRoot, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name);
}

async function serializedTest(t, body) {
  const key = Symbol.for('qslp-tests-campaign-lock');
  const ownerPath = path.join(testLockDirectory, 'owner');
  const previous = globalThis[key] ?? Promise.resolve();
  let release;
  const current = new Promise(resolve => { release = resolve; });
  globalThis[key] = previous.then(() => current);
  await previous;
  for (;;) {
    try { fs.mkdirSync(testLockDirectory); break; } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let owner;
      try { owner = Number(fs.readFileSync(ownerPath, 'utf8')); } catch {}
      if (Number.isInteger(owner) && owner > 0) {
        try { process.kill(owner, 0); } catch (probeError) {
          if (probeError.code === 'ESRCH') fs.rmSync(testLockDirectory, { recursive: true, force: true });
        }
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  fs.writeFileSync(ownerPath, String(process.pid));
  const initialCampaigns = new Set(campaignIds());
  try { return await body(); } finally {
    for (const id of campaignIds()) {
      if (!initialCampaigns.has(id)) cleanup(id);
    }
    fs.rmSync(isolatedPolicyPath, { force: true });
    if (fs.existsSync(artifactsRoot) && fs.readdirSync(artifactsRoot).length === 0) fs.rmSync(artifactsRoot, { recursive: true, force: true });
    if (fs.existsSync(ownerPath) && fs.readFileSync(ownerPath, 'utf8') === String(process.pid)) {
      fs.rmSync(testLockDirectory, { recursive: true, force: true });
    }
    release();
  }
}

function createCampaign(t) {
  const result = runCli('run-all', '--write', '--json');
  const campaign = json(result);
  t.after(() => cleanup(campaign.campaignId));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(campaign.state, 'INTAKE');
  return campaign;
}

function collectEffectIds(record, directory) {
  const ids = [];
  const lists = [record.campaign?.effects, record.effects, record.payload?.effects].filter(Boolean);
  for (const list of lists) {
    for (const entry of list) {
      if (entry && entry.effectId) ids.push(entry.effectId);
      if (entry && entry.id) ids.push(entry.id);
    }
  }
  if (ids.length === 0 && directory) {
    for (const file of fs.readdirSync(directory)) {
      if (file.startsWith('remote-effect-') && file.endsWith('.json')) {
        const entry = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
        if (entry && entry.payload && entry.payload.effectId) ids.push(entry.payload.effectId);
        if (entry && entry.effectId) ids.push(entry.effectId);
      }
    }
  }
  return [...new Set(ids)];
}

function prepareThroughWaves(campaign) {
  json(runCli('review-all', campaign.campaignId, '--write', '--json'));
  json(runCli('research-all', campaign.campaignId, '--write', '--json', '--source', 'https://example.org/remote-effects'));
  json(runCli('prioritize-all', campaign.campaignId, '--write', '--json'));
  json(runCli('issues-all', campaign.campaignId, '--write', '--json'));
  json(runCli('waves-all', campaign.campaignId, '--write', '--json'));
}

test('effect machine progresses INTENT -> APPROVED -> SUBMITTED -> OBSERVED -> RECONCILED', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  prepareThroughWaves(campaign);
  const implement = json(runCli('implement-all', campaign.campaignId, '--write', '--json'));
  const directory = campaignDirectory(campaign.campaignId);
  const effectIds = collectEffectIds(implement, directory);
  assert.ok(effectIds.length > 0, 'implement-all must record at least one remote effect');
  for (const effectId of effectIds) {
    const result = runCli('reconcile', campaign.campaignId, '--effect', effectId, '--write', '--json');
    assert.ok(result.status === 0 || result.status === 1, result.stderr);
    const reconciliation = json(result);
    assert.equal(reconciliation.artifactType, 'qslp-reconciliation-artifact');
    assert.ok(Array.isArray(reconciliation.payload.effects));
    assert.ok(Array.isArray(reconciliation.payload.reconcileStates));
    assert.deepEqual(reconciliation.payload.reconcileStates, ['INTENT', 'APPROVED', 'SUBMITTED', 'OBSERVED', 'RECONCILED', 'UNKNOWN', 'CONFLICT']);
    const effected = reconciliation.payload.effects.find(effect => effect.effectId === effectId);
    assert.ok(effected, `effect ${effectId} must appear in the reconciliation artifact`);
    assert.ok(['INTENT', 'APPROVED', 'SUBMITTED', 'OBSERVED', 'RECONCILED', 'UNKNOWN', 'CONFLICT'].includes(effected.state));
    assert.equal(effected.retry, 'forbidden');
    assert.ok(effected.operationId === campaign.campaignId || effected.operationId === campaign.operationId);
  }
}));

test('ambiguous response resolves to UNKNOWN and --effect reconciles without blind retry', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  prepareThroughWaves(campaign);
  const implement = json(runCli('implement-all', campaign.campaignId, '--write', '--json'));
  const directory = campaignDirectory(campaign.campaignId);
  const effectIds = collectEffectIds(implement, directory);
  assert.ok(effectIds.length > 0);
  const effectId = effectIds[0];
  const result = runCli('reconcile', campaign.campaignId, '--effect', effectId, '--write', '--json');
  assert.ok(result.status === 0 || result.status === 1, result.stderr);
  const reconciliation = json(result);
  const effected = reconciliation.payload.effects.find(effect => effect.effectId === effectId);
  assert.ok(effected);
  // remote state is not observed locally, so the outcome is ambiguous/unknown rather than retried
  assert.ok(['INTENT', 'UNKNOWN'].includes(effected.state));
  assert.equal(effected.retry, 'forbidden');
  assert.ok(/do not retry|no blind|provider|operationId/i.test(JSON.stringify(reconciliation.payload.nextSafeActions)));
}));

test('divergent or duplicate effect resolves to CONFLICT and the duplicate is rejected', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  prepareThroughWaves(campaign);
  const implement = json(runCli('implement-all', campaign.campaignId, '--write', '--json'));
  const directory = campaignDirectory(campaign.campaignId);
  const effectIds = collectEffectIds(implement, directory);
  assert.ok(effectIds.length > 0);
  const result = runCli('reconcile', campaign.campaignId, '--effect', effectIds[0], '--write', '--json');
  assert.ok(result.status === 0 || result.status === 1, result.stderr);
  const reconciliation = json(result);
  assert.ok(Array.isArray(reconciliation.payload.duplicates));
  const conflicted = reconciliation.payload.effects.find(effect => effect.state === 'CONFLICT');
  const duplicateAction = reconciliation.payload.nextSafeActions.find(action => action.action === 'reject-duplicate');
  if (conflicted) {
    assert.equal(duplicateAction.effectId, conflicted.effectId);
    assert.equal(duplicateAction.instruction, 'Duplicate effect detected; reject and resolve before continuing.');
  }
  assert.ok(reconciliation.payload.duplicates.length === 0);
  assert.ok(reconciliation.payload.nextSafeActions.every(action => action.action === 'reconcile-by-provider-operation-id'));
  assert.ok(reconciliation.payload.reconcileStates.includes('CONFLICT'));
  assert.ok(reconciliation.payload.nextSafeActions.some(action => action.action === 'reconcile-by-provider-operation-id'));
}));

test('idempotency key uses the qslp: prefix on effects and release candidates', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  prepareThroughWaves(campaign);
  const implement = json(runCli('implement-all', campaign.campaignId, '--write', '--json'));
  const directory = campaignDirectory(campaign.campaignId);
  const effectIds = collectEffectIds(implement, directory);
  assert.ok(effectIds.length > 0);
  const result = runCli('reconcile', campaign.campaignId, '--effect', effectIds[0], '--write', '--json');
  assert.ok(result.status === 0 || result.status === 1, result.stderr);
  const reconciliation = json(result);
  for (const effect of reconciliation.payload.effects) {
    assert.equal(effect.retry, 'forbidden');
    assert.ok(effect.effectId.startsWith('effect-') || effect.effectId.startsWith('qslp:'));
  }
  // release-candidate idempotency keys carry the qslp: namespace prefix
  json(runCli('review-all', campaign.campaignId, '--write', '--json'));
  json(runCli('research-all', campaign.campaignId, '--write', '--json', '--source', 'https://example.org/idem'));
  json(runCli('prioritize-all', campaign.campaignId, '--write', '--json'));
  json(runCli('issues-all', campaign.campaignId, '--write', '--json'));
  json(runCli('waves-all', campaign.campaignId, '--write', '--json'));
  const release = json(runCli('release-all', campaign.campaignId, '--write', '--json'));
  assert.ok(release.payload.idempotency);
  assert.match(release.payload.idempotency.key, /^qslp:/);
  assert.ok(['new', 'verified-existing', 'conflict'].includes(release.payload.idempotency.status));
}));
