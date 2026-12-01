import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const sourceRoot = path.resolve(new URL('..', import.meta.url).pathname);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qslp-e2e-test-'));
for (const relative of ['.agents', '.claude', 'scripts/qslp-autopilot.mjs', 'skills-lock.json', 'package.json']) {
  fs.cpSync(path.join(sourceRoot, relative), path.join(root, relative), { recursive: true, dereference: false });
}
process.once('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const script = path.join(root, 'scripts', 'qslp-autopilot.mjs');
const artifactsRoot = path.join(root, 'artifacts', 'qslp');
const policyPath = path.join(artifactsRoot, '.qslp-e2e-policy.json');
const testLockDirectory = '/tmp/qslp-skills-quirk-qslp-e2e-lock';

function ensureIsolatedPolicy() {
  fs.mkdirSync(artifactsRoot, { recursive: true });
  fs.writeFileSync(policyPath, '{"push":false}\n');
}

function runCli(...args) {
  const argv = [...args];
  if (argv[0] === 'run-all' && !argv.includes('--policy')) {
    ensureIsolatedPolicy();
    argv.push('--policy', path.relative(root, policyPath));
  }
  return spawnSync(process.execPath, [script, ...argv], { cwd: root, encoding: 'utf8' });
}

function runArtifact(...args) {
  const result = runCli(...args);
  assert.ok(result.status === 0 || result.status === 1, `${args.join(' ')} exited ${result.status}: ${result.stderr}`);
  assert.ok(result.stdout.trim().length > 0, `${args.join(' ')} produced no stdout`);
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
function repositoryFiles() { return new Set(filesUnder(root)); }
function campaignDirectory(campaignId) { return path.join(artifactsRoot, campaignId); }
function removeCampaign(campaignId) {
  fs.rmSync(campaignDirectory(campaignId), { recursive: true, force: true });
  fs.rmSync(policyPath, { force: true });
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
  assert.ok(Array.isArray(blockers) && blockers.length > 0, 'expected typed blockers');
  for (const blocker of blockers) {
    assert.equal(typeof blocker.code, 'string');
    assert.ok(blocker.code.length > 0);
    assert.equal(typeof blocker.message, 'string');
    assert.ok(blocker.message.length > 0);
    assert.ok(Array.isArray(blocker.evidence));
    assert.ok(blocker.nextAction && typeof blocker.nextAction === 'object');
    assert.equal(typeof blocker.nextAction.type, 'string');
    assert.equal(typeof blocker.nextAction.instruction, 'string');
  }
  return blockers;
}

const STATES = new Set(['RECEIVED','INVENTORYING','REVIEWING','RESEARCHING','PRIORITIZING','ISSUE_SLICING','DEPENDENCY_WAVES','IMPLEMENTING','VALIDATING','VERSIONING','RELEASE_READY','PUBLISHING','POST_RELEASE_VERIFYING','COMPLETED','BLOCKED','STALE','VALIDATION_FAILED','OUTCOME_UNKNOWN','ROLLED_BACK','ABORTED']);
const STATUSES = new Set(['DRAFT','IN_PROGRESS','READY','APPROVED','BLOCKED','FAILED','STALE','ABORTED','COMPLETE','SUPERSEDED','EXPIRED','ROLLED_BACK','OUTCOME_UNKNOWN','VALIDATION_FAILED']);

function assertEnvelope(artifact) {
  assert.equal(artifact.schemaVersion, '1.0');
  assert.equal(artifact.protocol, 'QSLP');
  assert.equal(typeof artifact.artifactType, 'string');
  assert.ok(artifact.artifactType.length > 0);
  for (const field of ['artifactId','traceId','campaignId','operationId','attemptId','effectId','status','state','fixedPoint','provenance','policy','approvals','checks','evidence','limitations','blockers','nextAction','noFalsePass','producer','owner','nextConsumer','sourceArtifacts','sourceDigests','createdAt','updatedAt','expiresAt','payload']) {
    assert.ok(Object.prototype.hasOwnProperty.call(artifact, field), `missing envelope field ${field} on ${artifact.artifactType}`);
  }
  assert.match(artifact.campaignId, /^qslp-[a-z0-9-]{10,127}$/);
  assert.ok(artifact.attemptId === null || typeof artifact.attemptId === 'string');
  assert.ok(artifact.effectId === null || typeof artifact.effectId === 'string');
  assert.ok(STATUSES.has(artifact.status), `invalid status ${artifact.status}`);
  assert.ok(STATES.has(artifact.state), `invalid state ${artifact.state}`);
  assert.ok(artifact.fixedPoint && typeof artifact.fixedPoint === 'object');
  assert.equal(typeof artifact.fixedPoint.workingTreeDigest, 'string');
  assert.equal(typeof artifact.fixedPoint.policyDigest, 'string');
  assert.equal(typeof artifact.fixedPoint.capturedAt, 'string');
  assert.ok(artifact.provenance && typeof artifact.provenance === 'object');
  assert.ok(Array.isArray(artifact.provenance.parentIds));
  assert.ok(Array.isArray(artifact.provenance.sourceRefs));
  assert.ok(Array.isArray(artifact.provenance.generatedFrom));
  assert.ok(Array.isArray(artifact.provenance.evidenceIds));
  assert.ok(typeof artifact.policy === 'object' && artifact.policy !== null);
  assert.ok(Array.isArray(artifact.approvals));
  assert.ok(Array.isArray(artifact.checks));
  assert.ok(Array.isArray(artifact.evidence));
  assert.ok(Array.isArray(artifact.limitations));
  assert.ok(Array.isArray(artifact.blockers));
  assert.ok(artifact.nextAction === null || typeof artifact.nextAction === 'object');
  const nfp = artifact.noFalsePass;
  assert.equal(nfp.missingIsNonPass, true);
  assert.equal(nfp.unknownIsNonPass, true);
  assert.equal(nfp.independentVerificationRequired, true);
  assert.equal(nfp.remoteEffectsRequireObservation, true);
  assert.equal(typeof artifact.producer, 'string');
  assert.equal(typeof artifact.owner, 'string');
  assert.ok(artifact.nextConsumer === null || typeof artifact.nextConsumer === 'string');
  assert.ok(Array.isArray(artifact.sourceArtifacts));
  assert.ok(typeof artifact.sourceDigests === 'object' && artifact.sourceDigests !== null);
  assert.equal(typeof artifact.payload, 'object');
}

async function serializedTest(t, body) {
  const key = Symbol.for('qslp-e2e-tests-campaign-lock');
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
  try {
    return await body();
  } finally {
    for (const id of campaignIds()) {
      if (!initialCampaigns.has(id)) removeCampaign(id);
    }
    fs.rmSync(policyPath, { force: true });
    if (fs.existsSync(artifactsRoot) && fs.readdirSync(artifactsRoot).length === 0) {
      fs.rmSync(artifactsRoot, { recursive: true, force: true });
    }
    if (fs.existsSync(ownerPath) && fs.readFileSync(ownerPath, 'utf8') === String(process.pid)) {
      fs.rmSync(testLockDirectory, { recursive: true, force: true });
    }
    release();
  }
}

test('help describes the vendor-neutral all-skills campaign boundaries', () => {
  const result = runCli('--help');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /QSLP vendor-neutral all-skills campaign runner/i);
  assert.match(result.stdout, /run-all/i);
  assert.match(result.stdout, /post-release/i);
  assert.match(result.stdout, /--tag/);
  assert.match(result.stdout, /Preview is read-only/i);
});

test('inventory inventories 282+ canonical skills with explicit decisions', () => {
  const inventory = runArtifact('inventory', '--json');
  assert.equal(inventory.protocol, 'QSLP');
  assert.equal(inventory.state, 'INVENTORYING');
  assert.equal(inventory.artifactType, 'bundle-inventory-artifact');
  assert.ok(inventory.payload.counts.canonical >= 282, `expected >= 282 canonical skills, got ${inventory.payload.counts.canonical}`);
  assert.equal(inventory.payload.counts.unknown, 0);
  const skills = inventory.payload.skills;
  assert.equal(skills.length, inventory.payload.counts.canonical);
  assert.equal(new Set(skills.map(skill => skill.canonicalPath)).size, skills.length);
  for (const skill of skills) {
    assert.match(skill.sha256, /^sha256:[0-9a-f]{64}$/);
    assert.match(skill.canonical.hash, /^[0-9a-f]{64}$/);
    assert.equal(typeof skill.decision, 'string');
    assert.ok(skill.decision.length > 0, `skill ${skill.skillId} has no explicit decision`);
    assert.equal(typeof skill.reviewState, 'string');
    assert.equal(typeof skill.category, 'string');
  }
});

test('deterministic campaignId for identical input', t => serializedTest(t, () => {
  const first = runArtifact('run-all', '--json');
  const second = runArtifact('run-all', '--json');
  assert.equal(first.campaignId, second.campaignId);
  assert.equal(first.operationId, first.campaignId);
  assert.match(first.campaignId, /^qslp-[a-z0-9-]{10,127}$/);
  t.after(() => removeCampaign(first.campaignId));
}));

function runPhaseChain(chain, campaignId, writeFlags) {
  const artifacts = {};
  const exitCodes = {};
  for (const args of chain) {
    const result = runCli(...args, campaignId, ...writeFlags);
    artifacts[args[0]] = JSON.parse(result.stdout);
    exitCodes[args[0]] = result.status;
  }
  return { artifacts, exitCodes };
}

test('full end-to-end campaign produces schema-valid artifacts at each phase', t => serializedTest(t, () => {
  const writeFlags = ['--write', '--json'];
  const phases = [
    ['review-all'],
    ['research-all', '--source', 'https://example.com/quirk-skills-method'],
    ['prioritize-all'],
    ['issues-all'],
    ['waves-all'],
    ['implement-all'],
    ['validate-all'],
    ['version-all'],
    ['release-all'],
    ['publish-all'],
    ['post-release', '--tag', 'v1.0.0-e2e'],
  ];
  let campaignId = null;
  const artifacts = {};
  const exitCodes = {};
  ensureIsolatedPolicy();
  const before = repositoryFiles();
  const first = runCli('run-all', '--write', '--json');
  exitCodes['run-all'] = first.status;
  const runAllArtifact = JSON.parse(first.stdout);
  assertEnvelope(runAllArtifact);
  artifacts['run-all'] = runAllArtifact;
  campaignId = runAllArtifact.campaignId;
  const { artifacts: phaseArtifacts, exitCodes: phaseExitCodes } = runPhaseChain(phases, campaignId, writeFlags);
  Object.assign(artifacts, phaseArtifacts);
  Object.assign(exitCodes, phaseExitCodes);
  t.after(() => removeCampaign(campaignId));

  for (const [cmd, artifact] of Object.entries(artifacts)) {
    assert.equal(artifact.campaignId, campaignId, `${cmd} campaignId mismatch`);
  }

  const observedStates = Object.values(artifacts).map(artifact => artifact.state);
  for (const state of observedStates) assert.ok(STATES.has(state), `unrecognized state ${state}`);
  assert.equal(artifacts['run-all'].state, 'INVENTORYING');
  assert.equal(artifacts['review-all'].state, 'REVIEWING');
  assert.equal(artifacts['research-all'].state, 'RESEARCHING');
  assert.equal(artifacts['prioritize-all'].state, 'PRIORITIZING');
  assert.equal(artifacts['issues-all'].state, 'ISSUE_SLICING');
  assert.equal(artifacts['waves-all'].state, 'DEPENDENCY_WAVES');
  assert.equal(artifacts['implement-all'].state, 'BLOCKED');
  assert.equal(artifacts['validate-all'].state, 'BLOCKED');
  assert.equal(artifacts['version-all'].state, 'BLOCKED');
  assert.equal(artifacts['release-all'].state, 'BLOCKED');
  assert.equal(artifacts['publish-all'].state, 'BLOCKED');
  assert.equal(artifacts['post-release'].state, 'BLOCKED');

  assert.equal(exitCodes['run-all'], 0);
  assert.equal(exitCodes['review-all'], 0);
  assert.equal(exitCodes['research-all'], 0);
  assert.equal(exitCodes['prioritize-all'], 0);
  assert.equal(exitCodes['issues-all'], 0);
  assert.equal(exitCodes['waves-all'], 0);
  assert.equal(exitCodes['implement-all'], 1);
  assert.equal(exitCodes['validate-all'], 1);
  assert.equal(exitCodes['version-all'], 1);
  assert.equal(exitCodes['release-all'], 1);
  assert.equal(exitCodes['publish-all'], 1);
  assert.equal(exitCodes['post-release'], 1);

  const added = [...repositoryFiles()].filter(file => !before.has(file));
  assert.ok(added.every(file => file.startsWith('artifacts/qslp/')), `unexpected non-artifact files: ${added.join(', ')}`);
}));

test('fail-closed gates: validate, version, release, publish, post-release', t => serializedTest(t, () => {
  const writeFlags = ['--write', '--json'];
  const chain = [
    ['review-all'],
    ['research-all', '--source', 'https://example.com/quirk-skills-method'],
    ['prioritize-all'],
    ['issues-all'],
    ['waves-all'],
    ['implement-all'],
    ['validate-all'],
    ['version-all'],
    ['release-all'],
    ['publish-all'],
  ];
  let campaignId;
  const arts = {};
  ensureIsolatedPolicy();
  const before = repositoryFiles();
  const first = runCli('run-all', '--write', '--json');
  arts['run-all'] = JSON.parse(first.stdout);
  assertEnvelope(arts['run-all']);
  campaignId = arts['run-all'].campaignId;
  const { artifacts: phaseArtifacts } = runPhaseChain(chain, campaignId, writeFlags);
  Object.assign(arts, phaseArtifacts);
  t.after(() => removeCampaign(campaignId));

  const va = arts['validate-all'];
  assert.equal(va.state, 'BLOCKED');
  assert.equal(va.status, 'BLOCKED');
  const researchCheck = va.payload.checks.find(check => check.commandOrCapability === 'research evidence');
  assert.ok(researchCheck, 'validate-all has a research evidence check');
  assert.ok(['unknown','failed'].includes(researchCheck.status));
  assertTypedBlockers(va.blockers);

  const v = arts['version-all'];
  assert.equal(v.state, 'BLOCKED');
  const versionValidation = v.payload.checks.find(check => check.commandOrCapability === 'verification-artifact');
  assert.ok(versionValidation, 'version-all checks the verification artifact');
  assert.equal(versionValidation.status, 'failed');

  const rel = arts['release-all'];
  assert.equal(rel.state, 'BLOCKED');
  const releaseVersion = rel.payload.gates.find(gate => gate.commandOrCapability === 'version-ledger');
  assert.ok(releaseVersion, 'release-all gates the version ledger');
  assert.equal(releaseVersion.status, 'failed');

  const pub = arts['publish-all'];
  assert.equal(pub.state, 'BLOCKED');
  const publishRelease = pub.payload.checks.find(check => check.commandOrCapability === 'release-candidate');
  assert.ok(publishRelease, 'publish-all gates the release candidate');
  assert.equal(publishRelease.status, 'failed');

  const post = runArtifact('post-release', campaignId, '--write', '--json');
  assertEnvelope(post);
  assert.equal(post.state, 'BLOCKED');
  const tagCheck = post.payload.checks.find(check => check.commandOrCapability === 'tag:missing');
  assert.ok(tagCheck, 'post-release has a tag check when no tag is supplied');
  assert.equal(tagCheck.status, 'unknown');
  assert.ok(/tag is required|missing/i.test(tagCheck.reason ?? ''));
}));

test('no remote effects: implement-all outcome-unknown retry forbidden; publish/release do not mutate remotely', t => serializedTest(t, () => {
  const writeFlags = ['--write', '--json'];
  const chain = [
    ['review-all'],
    ['research-all', '--source', 'https://example.com/quirk-skills-method'],
    ['prioritize-all'],
    ['issues-all'],
    ['waves-all'],
    ['implement-all'],
  ];
  let campaignId;
  ensureIsolatedPolicy();
  const before = repositoryFiles();
  const first = runCli('run-all', '--write', '--json');
  const runAll = JSON.parse(first.stdout);
  assertEnvelope(runAll);
  campaignId = runAll.campaignId;
  runPhaseChain(chain, campaignId, writeFlags);
  t.after(() => removeCampaign(campaignId));

  const directory = campaignDirectory(campaignId);
  const files = fs.readdirSync(directory);
  const remoteEffects = files.filter(file => file.startsWith('remote-effect-'));
  assert.ok(remoteEffects.length > 0, 'implement-all should emit remote-effect artifacts');
  for (const name of remoteEffects) {
    const effect = JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'));
    assertEnvelope(effect);
    assert.equal(typeof effect.effectId, 'string');
    assert.ok(typeof effect.artifactType === 'string' && effect.artifactType.length > 0);
    assert.equal(effect.payload.state, 'outcome-unknown');
    assert.equal(effect.payload.retry, 'forbidden');
    assert.ok(['createIssue','commit','push','createPR','merge','release','closeIssue'].includes(effect.payload.effectType));
    assert.equal(effect.payload.approval, null);
  }
  const attempts = files.filter(file => file.startsWith('attempt-') && file.endsWith('.json'));
  assert.ok(attempts.length > 0);
  const attempt = JSON.parse(fs.readFileSync(path.join(directory, attempts[0]), 'utf8'));
  assertEnvelope(attempt);
  assert.equal(attempt.payload.state, 'BLOCKED');
  assert.equal(attempt.payload.status, 'BLOCKED');

  const publish = runArtifact('publish-all', campaignId, '--write', '--json');
  assertEnvelope(publish);
  assert.equal(publish.state, 'BLOCKED');
  assert.equal(publish.payload.issueRequirements.status, 'unknown');
  assert.equal(publish.payload.pullRequestRequirements.status, 'unknown');
  assert.equal(publish.payload.approvalRequirements.status, 'unknown');

  const release = runArtifact('release-all', campaignId, '--write', '--json');
  assertEnvelope(release);
  assert.equal(release.state, 'BLOCKED');
  assert.equal(release.payload.rollback.verified, false);
  assert.equal(typeof release.payload.provenance.commitSha, 'string');

  const added = [...repositoryFiles()].filter(file => !before.has(file));
  assert.ok(added.every(file => file.startsWith('artifacts/qslp/')), `unexpected non-artifact files: ${added.join(', ')}`);
}));

test('stale fixed point: resume returns STALE with typed blockers', t => serializedTest(t, () => {
  const campaign = runArtifact('run-all', '--write', '--json');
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
  t.after(() => { removeCampaign(campaign.campaignId); removeCampaign(staleId); });

  const result = runCli('resume', staleId, '--json');
  assert.notEqual(result.status, 0);
  const response = JSON.parse(result.stdout);
  assert.equal(response.state, 'STALE');
  assert.equal(response.status, 'STALE');
  const blockers = assertTypedBlockers(response.blockers);
  assert.ok(blockers.every(blocker => blocker.code === 'STALE_FIXED_POINT'));
  assert.ok(blockers.some(blocker => /inventory[- ]digest/i.test(blocker.message)));
  assert.ok(blockers.some(blocker => /fixed[- ]point/i.test(blocker.message)));
  assert.equal(response.nextAction.instruction, 'Re-run run-all to create a new fixed-point inventory.');
  assert.deepEqual([...repositoryFiles()].filter(file => !before.has(file)), []);
}));

test('resume is non-stale when the fixed point still matches', t => serializedTest(t, () => {
  const campaign = runArtifact('run-all', '--write', '--json');
  t.after(() => removeCampaign(campaign.campaignId));
  const resumed = runArtifact('resume', campaign.campaignId, '--json');
  assert.notEqual(resumed.state, 'STALE');
  assert.equal(resumed.campaignId, campaign.campaignId);
  assert.equal(resumed.persistence.mode, 'preview');
}));
