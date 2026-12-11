import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { repositoryRoot, temporaryPath } from './helpers/runtime-paths.mjs';

const sourceRoot = repositoryRoot(import.meta.url);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qslp-autopilot-test-'));
for (const relative of ['.agents', '.claude', 'scripts/qslp-autopilot.mjs', 'scripts/qslp', 'skills-lock.json', 'package.json']) {
  fs.cpSync(path.join(sourceRoot, relative), path.join(root, relative), { recursive: true, dereference: false });
}
process.once('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const script = path.join(root, 'scripts', 'qslp-autopilot.mjs');
const artifactsRoot = path.join(root, 'artifacts', 'qslp');
const policyPath = path.join(root, '.qslp-autopilot-test-policy.json');
const testLockDirectory = temporaryPath('qslp-skills-quirk-qslp-tests.lock');
const isolatedPolicyPath = path.join(artifactsRoot, '.test-policy-autopilot.json');

function ensureIsolatedPolicy() {
  fs.mkdirSync(artifactsRoot, { recursive: true });
  fs.writeFileSync(isolatedPolicyPath, '{"push":false}\n');
}

function runCli(...args) {
  if (args[0] === 'run-all' && !args.includes('--policy')) {
    ensureIsolatedPolicy();
    args = [...args, '--policy', path.relative(root, isolatedPolicyPath)];
  }
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  });
}

function readJson(result) {
  assert.ok(result.status === 0 || result.status === 1, result.stderr);
  return JSON.parse(result.stdout);
}

function filesUnder(directory, prefix = '') {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const relative = path.join(prefix, entry.name);
    return entry.isDirectory()
      ? filesUnder(path.join(directory, entry.name), relative)
      : [relative];
  });
}

function repositoryFiles() {
  return new Set(filesUnder(root));
}

function campaignDirectory(campaignId) {
  return path.join(artifactsRoot, campaignId);
}

function removeCampaign(campaignId) {
  fs.rmSync(campaignDirectory(campaignId), { recursive: true, force: true });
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

function assertTypedBlockers(blockers) {
  assert.ok(Array.isArray(blockers));
  assert.ok(blockers.length > 0);
  for (const blocker of blockers) {
    assert.equal(typeof blocker.blockerId, 'string');
    assert.ok(blocker.blockerId.length > 0);
    assert.ok(['missing-evidence', 'approval', 'fixed-point', 'validation', 'dependency', 'policy', 'adapter', 'remote-effect', 'resource', 'integrity', 'unknown'].includes(blocker.kind));
    assert.equal(blocker.status, 'open');
    assert.ok(['low', 'medium', 'high', 'critical'].includes(blocker.severity));
    assert.equal(typeof blocker.reason, 'string');
    assert.ok(blocker.reason.length > 0);
    assert.equal(typeof blocker.owner, 'string');
    assert.ok(Array.isArray(blocker.evidenceRefs));
    assert.equal(typeof blocker.nextAction, 'string');
  }
  return blockers;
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
    try {
      fs.mkdirSync(testLockDirectory);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let owner;
      try { owner = Number(fs.readFileSync(ownerPath, 'utf8')); } catch {}
      if (Number.isInteger(owner) && owner > 0) {
        try {
          process.kill(owner, 0);
        } catch (probeError) {
          if (probeError.code === 'ESRCH') fs.rmSync(testLockDirectory, { recursive: true, force: true });
        }
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  fs.writeFileSync(ownerPath, String(process.pid));
  const initialCampaigns = new Set(campaignIds());
  const hadPolicy = fs.existsSync(policyPath);
  const initialPolicy = hadPolicy ? fs.readFileSync(policyPath, 'utf8') : null;
  try {
    return await body();
  } finally {
    for (const id of campaignIds()) {
      if (!initialCampaigns.has(id)) removeCampaign(id);
    }
    if (hadPolicy) fs.writeFileSync(policyPath, initialPolicy);
    else fs.rmSync(policyPath, { force: true });
    fs.rmSync(isolatedPolicyPath, { force: true });
    if (fs.existsSync(artifactsRoot) && fs.readdirSync(artifactsRoot).length === 0) fs.rmSync(artifactsRoot, { recursive: true, force: true });
    if (fs.existsSync(ownerPath) && fs.readFileSync(ownerPath, 'utf8') === String(process.pid)) {
      fs.rmSync(testLockDirectory, { recursive: true, force: true });
    }
    release();
  }
}

test('help describes the vendor-neutral all-skills, read-only and approval boundaries', () => {
  const result = runCli('--help');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /QSLP vendor-neutral all-skills campaign runner/i);
  assert.match(result.stdout, /run-all/);
  assert.match(result.stdout, /Preview is read-only/);
  assert.match(result.stdout, /--write\s+persists only immutable records below artifacts\/qslp/i);
  assert.match(result.stdout, /--policy <path>/i);
});

test('inventory --json inventories all canonical skills with unique identities', () => {
  const inventory = readJson(runCli('inventory', '--json'));
  assert.equal(inventory.protocol, 'QSLP');
  assert.equal(inventory.state, 'INVENTORYING');
  assert.equal(inventory.payload.scope.kind, 'all-skills');

  const skills = inventory.payload.skills;
  assert.ok(skills.length > 0);
  assert.equal(inventory.payload.inventory.count, skills.length);
  assert.equal(inventory.payload.inventory.source, '.agents/skills/**/SKILL.md');
  assert.equal(inventory.payload.counts.canonical, inventory.payload.inventory.count);
  assert.equal(new Set(skills.map(skill => skill.canonicalPath)).size, skills.length);
  for (const skill of skills) {
    assert.equal(typeof skill.canonicalPath, 'string');
    assert.match(skill.canonicalPath, /^\.agents\/skills\/.*\/SKILL\.md$/);
    assert.equal(typeof skill.name, 'string');
    assert.match(skill.sha256, /^sha256:[0-9a-f]{64}$/);
    assert.equal(typeof skill.reviewState, 'string');
    assert.equal(typeof skill.decision, 'string');
  }
});

test('run-all preview emits an inventoried campaign without writing artifacts', t => serializedTest(t, () => {
  ensureIsolatedPolicy();
  const before = repositoryFiles();
  const campaign = readJson(runCli('run-all', '--json'));
  const after = repositoryFiles();

  assert.equal(campaign.state, 'INTAKE');
  assert.match(campaign.campaignId, /^qslp-[a-z0-9-]{10,127}$/);
  assert.equal(campaign.operationId, campaign.campaignId);
  assert.match(campaign.inventoryArtifact.artifactId, /^inventory-/);
  assert.match(campaign.inventoryArtifact.digest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(campaign.phases), [
    'intake', 'inventory', 'review', 'research', 'implementation', 'release',
  ]);
  assert.equal(campaign.fixedPoint.toolProfile, 'qslp-autopilot-wave1');
  assert.equal(campaign.sourceArtifacts[0], campaign.inventoryArtifact.artifactId);
  assert.ok(Array.isArray(campaign.commands));
  assert.equal(campaign.policy.push, false);
  assert.equal(campaign.policy.merge, false);
  assert.equal(campaign.policy.release, false);
  for (const effect of campaign.effects) {
    assert.equal(effect.requested, false);
    assert.equal(effect.approval, null);
  }
  assert.deepEqual(campaign.blockers, []);
  assert.equal(campaign.persistence.mode, 'preview');
  assert.equal(campaign.persistence.directory, null);
  assert.deepEqual([...after].filter(file => !before.has(file)), []);
}));

test('run-all --write persists campaign, inventory and phase records; status and resume remain non-stale', t => serializedTest(t, () => {
  const preview = readJson(runCli('run-all', '--json'));
  removeCampaign(preview.campaignId);

  const campaign = readJson(runCli('run-all', '--write', '--json'));
  const directory = campaignDirectory(campaign.campaignId);
  t.after(() => removeCampaign(campaign.campaignId));

  assert.equal(campaign.persistence.mode, 'write');
  assert.equal(campaign.persistence.directory, directory);
  assert.deepEqual(fs.readdirSync(directory).sort(), [
    '01-inventory.json', 'campaign.json', 'inventory.json', 'state-view.json',
  ]);
  assert.deepEqual(filesUnder(directory).sort(), [
    '01-inventory.json', 'campaign.json', 'inventory.json', 'state-view.json',
  ]);

  const status = readJson(runCli('status', campaign.campaignId, '--json'));
  assert.equal(status.campaignId, campaign.campaignId);
  assert.equal(status.inventoryArtifact.digest, campaign.inventoryArtifact.digest);
  assert.notEqual(status.state, 'STALE');

  const resumed = readJson(runCli('resume', campaign.campaignId, '--json'));
  assert.equal(resumed.campaignId, campaign.campaignId);
  assert.notEqual(resumed.state, 'STALE');
  assert.equal(resumed.persistence.mode, 'preview');
}));

test('resume rejects a stale artifact copy without mutating tracked or canonical files', t => serializedTest(t, () => {
  const campaign = readJson(runCli('run-all', '--write', '--json'));
  const sourceDirectory = campaignDirectory(campaign.campaignId);
  const staleId = `qslp-stale-${Date.now().toString(36)}`;
  const staleDirectory = campaignDirectory(staleId);
  fs.mkdirSync(staleDirectory, { recursive: true });
  for (const name of ['campaign.json', 'inventory.json', '01-inventory.json']) {
    fs.copyFileSync(path.join(sourceDirectory, name), path.join(staleDirectory, name));
  }
  const staleCampaignPath = path.join(staleDirectory, 'campaign.json');
  const staleCampaign = JSON.parse(fs.readFileSync(staleCampaignPath, 'utf8'));
  staleCampaign.inventoryArtifact.digest = 'sha256:' + '0'.repeat(64);
  fs.writeFileSync(staleCampaignPath, `${JSON.stringify(staleCampaign, null, 2)}\n`);
  const before = repositoryFiles();
  t.after(() => {
    removeCampaign(campaign.campaignId);
    removeCampaign(staleId);
  });

  const result = runCli('resume', staleId, '--json');
  assert.notEqual(result.status, 0);
  const response = JSON.parse(result.stdout);
  assert.equal(response.state, 'STALE');
  const blockers = assertTypedBlockers(response.blockers);
  assert.ok(blockers.every(blocker => blocker.blockerId === 'STALE_FIXED_POINT'));
  assert.ok(blockers.some(blocker => /inventory[- ]digest/i.test(blocker.reason)));
  assert.ok(blockers.some(blocker => /fixed[- ]point/i.test(blocker.reason)));
  assert.equal(response.nextAction.instruction, 'Re-run run-all to create a new fixed-point inventory.');
  assert.deepEqual([...repositoryFiles()].filter(file => !before.has(file)), []);
}));

test('targeted and arbitrary path commands fail with the all-skills-only boundary', () => {
  for (const args of [
    ['run', 'react', 'improve', 'routing', '--json'],
    ['run', '../outside', 'improve', 'routing', '--json'],
  ]) {
    const result = runCli(...args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /all-skills|run-all|target command/i);
  }
});

test('unsafe policy effects fail closed and defaults keep every effect false', t => serializedTest(t, () => {
  fs.writeFileSync(policyPath, JSON.stringify({ push: true, merge: true, release: true, approvals: {} }));
  t.after(() => fs.rmSync(policyPath, { force: true }));

  const denied = runCli('run-all', '--policy', path.basename(policyPath), '--json');
  assert.notEqual(denied.status, 0);
  assert.match(denied.stderr, /lacks actor, scope, and fixed-point-bound approval/i);

  const safe = readJson(runCli('run-all', '--json'));
  for (const effect of ['createIssue', 'commit', 'push', 'createPR', 'merge', 'release', 'closeIssue']) {
    assert.equal(safe.policy[effect], false);
    assert.equal(safe.effects.find(row => row.effect === effect).requested, false);
  }
}));

test('path traversal and unknown options fail non-zero', () => {
  const traversal = runCli('run-all', '--policy', '../outside-policy.json', '--json');
  assert.notEqual(traversal.status, 0);
  assert.match(traversal.stderr, /escapes repository root/i);

  const unknown = runCli('run-all', '--unknown-option', '--json');
  assert.notEqual(unknown.status, 0);
  assert.match(unknown.stderr, /unknown option/i);
});

test('run-all --profile bundle-audit produces inventory only, without behavior reviews', t => serializedTest(t, () => {
  const result = runCli('run-all', '--profile', 'bundle-audit', '--write', '--json');
  assert.equal(result.status, 0, result.stderr);
  const campaign = readJson(result);
  t.after(() => removeCampaign(campaign.campaignId));
  assert.equal(campaign.profile, 'bundle-audit');
  assert.equal(campaign.payload.profile, 'bundle-audit');
  assert.equal(campaign.state, 'INTAKE');
  assert.equal(campaign.phases.review.status, 'DRAFT');
  assert.match(campaign.inventoryArtifact.digest, /^sha256:[0-9a-f]{64}$/);
  const stateView = JSON.parse(fs.readFileSync(path.join(campaignDirectory(campaign.campaignId), 'state-view.json'), 'utf8'));
  assert.equal(stateView.profile, 'bundle-audit');
  assert.equal(stateView.state, 'INTAKE');
  assert.ok(!fs.existsSync(path.join(campaignDirectory(campaign.campaignId), '03-review.json')));
}));

test('fixedPoint.inputs is not empty after run-all --write', t => serializedTest(t, () => {
  const campaign = readJson(runCli('run-all', '--write', '--json'));
  t.after(() => removeCampaign(campaign.campaignId));
  assert.ok(Array.isArray(campaign.fixedPoint.inputs));
  assert.ok(campaign.fixedPoint.inputs.length > 0, 'fixedPoint.inputs must not be empty');
  for (const input of campaign.fixedPoint.inputs) {
    assert.equal(typeof input.path, 'string');
    assert.match(input.path, /^\.agents\/skills\/.*\/SKILL\.md$/);
    assert.match(input.digest, /^sha256:[0-9a-f]{64}$/);
  }
}));

test('state-view.json exists in campaign directory after run-all --write', t => serializedTest(t, () => {
  const campaign = readJson(runCli('run-all', '--write', '--json'));
  t.after(() => removeCampaign(campaign.campaignId));
  const directory = campaignDirectory(campaign.campaignId);
  assert.ok(fs.existsSync(path.join(directory, 'state-view.json')));
  const stateView = JSON.parse(fs.readFileSync(path.join(directory, 'state-view.json'), 'utf8'));
  assert.equal(stateView.campaignId, campaign.campaignId);
  assert.equal(stateView.state, campaign.state);
  assert.equal(stateView.status, campaign.status);
  assert.equal(stateView.profile, campaign.profile);
  assert.ok(stateView.fixedPoint && typeof stateView.fixedPoint.workingTreeDigest === 'string');
  assert.ok(stateView.phases && typeof stateView.phases.inventory === 'object');
  assert.ok(stateView.nextAction);
}));

test('status returns IN_PROGRESS (not STALE) when fixed point matches', t => serializedTest(t, () => {
  const campaign = readJson(runCli('run-all', '--write', '--json'));
  t.after(() => removeCampaign(campaign.campaignId));
  const status = readJson(runCli('status', campaign.campaignId, '--json'));
  assert.equal(status.campaignId, campaign.campaignId);
  assert.equal(status.inventoryArtifact.digest, campaign.inventoryArtifact.digest);
  assert.equal(status.state, 'INTAKE');
  assert.notEqual(status.state, 'STALE');
  assert.notEqual(status.status, 'STALE');
}));

test('campaign artifact has profile field set to all-skills by default', t => serializedTest(t, () => {
  const campaign = readJson(runCli('run-all', '--write', '--json'));
  t.after(() => removeCampaign(campaign.campaignId));
  assert.equal(campaign.profile, 'all-skills');
  assert.equal(campaign.payload.profile, 'all-skills');
  const stateView = JSON.parse(fs.readFileSync(path.join(campaignDirectory(campaign.campaignId), 'state-view.json'), 'utf8'));
  assert.equal(stateView.profile, 'all-skills');
}));

test('review artifact has 12 perspectives per skill', t => serializedTest(t, () => {
  const campaign = readJson(runCli('run-all', '--write', '--json'));
  t.after(() => removeCampaign(campaign.campaignId));
  const review = readJson(runCli('review-all', campaign.campaignId, '--write', '--json'));
  assert.equal(review.artifactType, 'skill-review-artifact');
  assert.ok(Array.isArray(review.payload.reviews));
  assert.equal(review.payload.reviews.length, campaign.scope.skillIds.length * 12);
  assert.ok(Array.isArray(review.payload.skillDecisions));
  assert.equal(review.payload.skillDecisions.length, campaign.scope.skillIds.length);
  const reviewsBySkill = {};
  for (const row of review.payload.reviews) {
    assert.ok(row.skillId);
    assert.ok(row.perspective);
    assert.ok(['not-reviewed', 'NOT_APPLICABLE'].includes(row.verdict));
    assert.ok(Array.isArray(row.evidenceRefs));
    if (!reviewsBySkill[row.skillId]) reviewsBySkill[row.skillId] = new Set();
    reviewsBySkill[row.skillId].add(row.perspective);
  }
  for (const skillId of campaign.scope.skillIds) {
    assert.equal(reviewsBySkill[skillId]?.size, 12);
  }
  assert.ok(review.payload.skillDecisions.every(decision => decision.decision === 'investigate'));
}));
