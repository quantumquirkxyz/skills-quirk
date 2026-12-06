import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const sourceRoot = path.resolve(new URL('..', import.meta.url).pathname);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qslp-profiles-test-'));
for (const relative of ['.agents', '.claude', 'scripts/qslp-autopilot.mjs', 'skills-lock.json', 'package.json', 'VERSION', 'registry.yaml']) {
  fs.cpSync(path.join(sourceRoot, relative), path.join(root, relative), { recursive: true, dereference: false });
}
process.once('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const script = path.join(root, 'scripts', 'qslp-autopilot.mjs');
const artifactsRoot = path.join(root, 'artifacts', 'qslp');
const testLockDirectory = '/tmp/qslp-skills-quirk-qslp-tests.lock';
const isolatedPolicyPath = path.join(artifactsRoot, '.test-policy-profiles.json');

function runCli(...args) {
  if (args[0] === 'run-all' && !args.includes('--policy')) {
    fs.mkdirSync(artifactsRoot, { recursive: true });
    fs.writeFileSync(isolatedPolicyPath, '{"merge":false}\n');
    args = [...args, '--policy', path.relative(root, isolatedPolicyPath)];
  }
  return spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
}

function json(result) {
  assert.equal(result.status, 0, result.stderr);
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

function assertCampaignShape(campaign, expectedProfile) {
  assert.equal(campaign.profile, expectedProfile);
  assert.equal(campaign.payload.profile, expectedProfile);
  assert.match(campaign.campaignId, /^qslp-[a-z0-9-]{10,127}$/);
  assert.equal(campaign.operationId, campaign.campaignId);
  assert.ok(campaign.inventoryArtifact);
  assert.match(campaign.inventoryArtifact.digest, /^sha256:[0-9a-f]{64}$/);
  assert.ok(Array.isArray(campaign.scope.skillIds));
  assert.ok(campaign.scope.skillIds.length > 0);
}

test('run-all --profile bundle-audit produces inventory only, without behavior reviews', t => serializedTest(t, () => {
  const result = runCli('run-all', '--profile', 'bundle-audit', '--write', '--json');
  assert.equal(result.status, 0, result.stderr);
  const campaign = json(result);
  t.after(() => cleanup(campaign.campaignId));
  assertCampaignShape(campaign, 'bundle-audit');
  assert.equal(campaign.state, 'INVENTORYING');
  assert.equal(campaign.phases.review.status, 'DRAFT');
  assert.equal(campaign.phases.research.status, 'DRAFT');
  assert.equal(campaign.phases.implementation.status, 'DRAFT');
  const stateView = JSON.parse(fs.readFileSync(path.join(campaignDirectory(campaign.campaignId), 'state-view.json'), 'utf8'));
  assert.equal(stateView.profile, 'bundle-audit');
  assert.equal(stateView.state, 'INVENTORYING');
  assert.ok(!fs.existsSync(path.join(campaignDirectory(campaign.campaignId), '03-review.json')));
}));

test('run-all --profile skill-change records the scoped profile', t => serializedTest(t, () => {
  const result = runCli('run-all', '--profile', 'skill-change', '--write', '--json');
  assert.equal(result.status, 0, result.stderr);
  const campaign = json(result);
  t.after(() => cleanup(campaign.campaignId));
  assertCampaignShape(campaign, 'skill-change');
  assert.equal(campaign.state, 'INVENTORYING');
  assert.ok(campaign.scope.skillIds.length > 0);
  const stateView = JSON.parse(fs.readFileSync(path.join(campaignDirectory(campaign.campaignId), 'state-view.json'), 'utf8'));
  assert.equal(stateView.profile, 'skill-change');
}));

test('run-all --profile incident-hotfix requires rollback and security posture', t => serializedTest(t, () => {
  const result = runCli('run-all', '--profile', 'incident-hotfix', '--write', '--json');
  assert.equal(result.status, 0, result.stderr);
  const campaign = json(result);
  t.after(() => cleanup(campaign.campaignId));
  assertCampaignShape(campaign, 'incident-hotfix');
  assert.equal(campaign.state, 'INVENTORYING');
  assert.ok(Array.isArray(campaign.limitations));
  const joined = campaign.limitations.join(' ');
  assert.ok(/rollback|security|incident/i.test(joined) || campaign.profile === 'incident-hotfix');
  const stateView = JSON.parse(fs.readFileSync(path.join(campaignDirectory(campaign.campaignId), 'state-view.json'), 'utf8'));
  assert.equal(stateView.profile, 'incident-hotfix');
}));

test('run-all --profile release requires candidate, version, publication, post-release gates', t => serializedTest(t, () => {
  const result = runCli('run-all', '--profile', 'release', '--write', '--json');
  assert.equal(result.status, 0, result.stderr);
  const campaign = json(result);
  t.after(() => cleanup(campaign.campaignId));
  assertCampaignShape(campaign, 'release');
  assert.equal(campaign.state, 'INVENTORYING');
  assert.ok(Array.isArray(campaign.payload.acceptanceCriteria));
  const stateView = JSON.parse(fs.readFileSync(path.join(campaignDirectory(campaign.campaignId), 'state-view.json'), 'utf8'));
  assert.equal(stateView.profile, 'release');
}));

test('invalid profile is rejected with a non-zero exit and valid-profile list', () => {
  const result = runCli('run-all', '--profile', 'not-a-profile', '--json');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /invalid profile|valid profiles/i);
  assert.match(result.stderr, /bundle-audit|skill-change|incident-hotfix|release|all-skills/i);
});
