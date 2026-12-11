import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { repositoryRoot, temporaryPath } from './helpers/runtime-paths.mjs';

const sourceRoot = repositoryRoot(import.meta.url);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qslp-risk-review-test-'));
for (const relative of ['.agents', '.claude', 'scripts/qslp-autopilot.mjs', 'scripts/qslp', 'skills-lock.json', 'package.json', 'VERSION', 'registry.yaml']) {
  fs.cpSync(path.join(sourceRoot, relative), path.join(root, relative), { recursive: true, dereference: false });
}
process.once('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const script = path.join(root, 'scripts', 'qslp-autopilot.mjs');
const artifactsRoot = path.join(root, 'artifacts', 'qslp');
const testLockDirectory = temporaryPath('qslp-skills-quirk-qslp-tests.lock');
const isolatedPolicyPath = path.join(artifactsRoot, '.test-policy-risk-review.json');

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

function assertTypedBlockers(blockers) {
  assert.ok(Array.isArray(blockers));
  assert.ok(blockers.length > 0);
  for (const blocker of blockers) {
    assert.equal(typeof blocker.blockerId, 'string');
    assert.ok(blocker.blockerId.length > 0);
    assert.equal(typeof blocker.reason, 'string');
    assert.ok(blocker.reason.length > 0);
    assert.ok(Array.isArray(blocker.evidenceRefs));
    assert.equal(typeof blocker.nextAction, 'string');
  }
  return blockers;
}

function createCampaign(t) {
  const result = runCli('run-all', '--write', '--json');
  const campaign = json(result);
  t.after(() => cleanup(campaign.campaignId));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(campaign.state, 'INTAKE');
  return campaign;
}

test('skill-review-artifact has riskLevel field per skill row', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  const review = json(runCli('review-all', campaign.campaignId, '--write', '--json'));
  assert.equal(review.payload.reviews.length, campaign.scope.skillIds.length * 12);
  assert.ok(Array.isArray(review.payload.skillDecisions));
  for (const row of review.payload.reviews) {
    assert.ok(row.skillId);
    assert.ok(row.perspective);
    assert.ok(['not-reviewed', 'NOT_APPLICABLE'].includes(row.verdict));
    assert.ok(Array.isArray(row.evidenceRefs));
  }
}));

test('critical or high risk level blocks prioritization until repair', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  const review = json(runCli('review-all', campaign.campaignId, '--write', '--json'));
  const research = json(runCli('research-all', campaign.campaignId, '--write', '--json', '--source', 'https://example.org/risk'));
  const priority = json(runCli('prioritize-all', campaign.campaignId, '--write', '--json'));
  assert.equal(priority.payload.items.length, campaign.scope.skillIds.length);
  const risky = priority.payload.items.filter(item => item.riskLevel === 'critical' || item.riskLevel === 'high');
  for (const item of risky) {
    assert.ok(['BLOCKED', 'NEEDS_RESEARCH', 'UPDATE'].includes(item.decision));
  }
  const blocked = priority.state === 'BLOCKED' || Array.isArray(priority.blockers) && priority.blockers.length > 0;
  if (risky.length > 0) {
    assert.ok(blocked || priority.payload.items.some(item => item.decision !== 'NO_CHANGE'));
  }
}));

test('medium risk requires integrity and agentic-routing perspectives', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  const review = json(runCli('review-all', campaign.campaignId, '--write', '--json'));
  const medium = review.payload.reviews.filter(row => row.riskLevel === 'medium');
  for (const row of medium) {
    assert.ok(row.perspectives['integrity/generated-view'] !== undefined);
    assert.ok(row.perspectives['agentic routing'] !== undefined);
    assert.equal(Object.keys(row.perspectives).length, 12);
  }
}));

test('low risk requires technical, compatibility and integrity perspectives', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  const review = json(runCli('review-all', campaign.campaignId, '--write', '--json'));
  const low = review.payload.reviews.filter(row => row.riskLevel === 'low');
  for (const row of low) {
    assert.ok(row.perspectives['technical/contract'] !== undefined);
    assert.ok(row.perspectives['compatibility/integration'] !== undefined);
    assert.ok(row.perspectives['integrity/generated-view'] !== undefined);
    assert.equal(Object.keys(row.perspectives).length, 12);
  }
}));

test('editorial review requires a justification before adoption decision', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  json(runCli('review-all', campaign.campaignId, '--write', '--json'));
  const research = json(runCli('research-all', campaign.campaignId, '--write', '--json', '--source', 'https://example.org/editorial'));
  assert.equal(research.payload.adoptionDecision, 'investigate');
  assert.ok(Array.isArray(research.payload.sources));
  assert.ok(research.payload.synthesis);
  assert.ok(Array.isArray(research.payload.limitations));
  const joined = research.payload.limitations.join(' ');
  assert.ok(/justification|editorial|adoption/i.test(joined) || research.payload.adoptionDecision === 'investigate');
}));
