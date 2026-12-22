import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { repositoryRoot, temporaryPath } from './helpers/runtime-paths.mjs';

const sourceRoot = repositoryRoot(import.meta.url);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qslp-planning-test-'));
for (const relative of ['.agents', '.claude', 'scripts/qslp-autopilot.mjs', 'scripts/qslp', 'skills-lock.json', 'VERSION', 'package.json', 'registry.yaml']) {
  fs.cpSync(path.join(sourceRoot, relative), path.join(root, relative), { recursive: true, dereference: false });
}
// Planning semantics are exercised repeatedly below; use a deterministic
// miniature canonical bundle so each case tests state transitions rather than
// paying the full-bundle inventory cost. The platform implementation remains
// intact and one real canonical skill keeps the contract realistic.
const fixtureSkillsRoot = path.join(root, '.agents', 'skills');
for (const entry of fs.readdirSync(fixtureSkillsRoot, { withFileTypes: true })) {
  if (!entry.isDirectory() || entry.name === 'platform' || entry.name === 'delivery') continue;
  fs.rmSync(path.join(fixtureSkillsRoot, entry.name), { recursive: true, force: true });
}
for (const entry of fs.readdirSync(path.join(fixtureSkillsRoot, 'delivery'), { withFileTypes: true })) {
  if (entry.isDirectory() && entry.name !== 'implement') {
    fs.rmSync(path.join(fixtureSkillsRoot, 'delivery', entry.name), { recursive: true, force: true });
  }
}
process.once('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const script = path.join(root, 'scripts', 'qslp-autopilot.mjs');
const artifactsRoot = path.join(root, 'artifacts', 'qslp');
const baselineCampaignRoot = path.join(root, '.baseline-qslp-campaign');
let baselineCampaign = null;
// Each test worker owns an independent fixture root. A process-shared lock
// deadlocks when the root test runner executes QSLP files concurrently.
const testLockDirectory = temporaryPath(`qslp-skills-quirk-qslp-tests-${process.pid}.lock`);
const isolatedPolicyPath = path.join(artifactsRoot, '.test-policy-planning.json');
const perspectives = [
  'purpose', 'inputs-outputs', 'state-transitions', 'evidence', 'safety',
  'side-effects', 'dependencies', 'failure-modes', 'operability',
  'maintainability', 'accessibility', 'metadata',
];

function runCli(...args) {
  if (args[0] === 'run-all' && !args.includes('--policy')) {
    fs.mkdirSync(artifactsRoot, { recursive: true });
    fs.writeFileSync(isolatedPolicyPath, '{"merge":false}\n');
    args = [...args, '--policy', path.relative(root, isolatedPolicyPath)];
  }
  return spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
}

function json(result) {
  assert.ok(result.stdout, result.stderr);
  return JSON.parse(result.stdout);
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

function filesUnder(directory, prefix = '') {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const relative = path.join(prefix, entry.name);
    return entry.isDirectory()
      ? filesUnder(path.join(directory, entry.name), relative)
      : [relative];
  });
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
  if (!baselineCampaign) {
    const result = runCli('run-all', '--write', '--json');
    baselineCampaign = json(result);
    assert.equal(result.status, 0, result.stderr);
    fs.cpSync(campaignDirectory(baselineCampaign.campaignId), baselineCampaignRoot, { recursive: true });
  } else {
    fs.rmSync(campaignDirectory(baselineCampaign.campaignId), { recursive: true, force: true });
    fs.cpSync(baselineCampaignRoot, campaignDirectory(baselineCampaign.campaignId), { recursive: true });
  }
  const campaign = baselineCampaign;
  t.after(() => cleanup(campaign.campaignId));
  assert.equal(campaign.state, 'INTAKE');
  return campaign;
}

function assertBlocked(result) {
  assert.equal(result.status, 1, result.stderr);
  const blocked = json(result);
  assert.ok(['BLOCKED', 'STALE'].includes(blocked.state));
  const blockers = assertTypedBlockers(blocked.blockers);
  if (blocked.state === 'BLOCKED') {
    assert.ok(Array.isArray(blocked.prerequisiteEvidence));
  } else {
    assert.ok(blockers.every(blocker => blocker.blockerId === 'STALE_FIXED_POINT'));
    assert.ok(blockers.some(blocker => /inventory[- ]digest|fixed[- ]point/i.test(blocker.reason)));
    assert.equal(blocked.nextAction.type, 'reinventory');
  }
  return blocked;
}

function runPhase(id, command, ...args) {
  const result = runCli(command, id, ...args, '--write', '--json');
  assert.equal(result.status, 0, result.stderr);
  return json(result);
}

function prepareThroughResearch(campaign) {
  runPhase(campaign.campaignId, 'review-all');
  return runPhase(campaign.campaignId, 'research-all', '--source', 'https://docs.example.gov/guide');
}

function prepareThroughPriority(campaign) {
  prepareThroughResearch(campaign);
  return runPhase(campaign.campaignId, 'prioritize-all');
}

function prepareThroughIssues(campaign) {
  prepareThroughPriority(campaign);
  return runPhase(campaign.campaignId, 'issues-all');
}

function prepareThroughWaves(campaign) {
  prepareThroughIssues(campaign);
  return runPhase(campaign.campaignId, 'waves-all');
}

function assertWave3Envelope(record, artifactType) {
  assert.equal(record.protocol, 'QSLP');
  assert.equal(record.artifactType, artifactType);
  assert.match(record.artifactId, new RegExp(`^${artifactType}-`));
  assert.ok(record.fixedPoint?.workingTreeDigest);
  assert.ok(record.provenance?.parentIds);
  assert.ok(Array.isArray(record.payload?.evidence));
  assert.ok(Array.isArray(record.payload?.limitations));
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

test('run-all writes an inventoried all-skills campaign with complete coverage', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  const inventory = JSON.parse(fs.readFileSync(path.join(campaignDirectory(campaign.campaignId), 'inventory.json')));
  const discovered = json(runCli('inventory', '--json'));
  assert.equal(inventory.state, 'INVENTORYING');
  assert.equal(inventory.payload.skills.length, discovered.payload.skills.length);
  assert.equal(inventory.payload.unknowns.length, 0);
  assert.equal(inventory.payload.counts.canonical, inventory.payload.skills.length);
  assert.equal(inventory.payload.scope.kind, 'all-skills');
  const inventoryIds = new Set(inventory.payload.skills.map(skill => skill.skillId));
  assert.equal(inventoryIds.size, inventory.payload.skills.length);
  assert.deepEqual(new Set(inventory.payload.scope.skillIds), inventoryIds);
}));

test('review-all creates one unassessed twelve-perspective scaffold per skill', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  const result = runCli('review-all', campaign.campaignId, '--write', '--json');
  assert.equal(result.status, 0, result.stderr);
  const review = json(result);
  const reviews = review.payload.reviews;
  assert.equal(reviews.length, campaign.scope.skillIds.length * 12);
  assert.deepEqual(new Set(reviews.map(row => row.skillId)), new Set(campaign.scope.skillIds));
  assert.equal(review.payload.skillDecisions.length, campaign.scope.skillIds.length);
  assert.ok(review.payload.skillDecisions.every(row => row.decision === 'investigate'));
  assert.ok(reviews.every(row => row.verdict === 'not-reviewed' || row.verdict === 'NOT_APPLICABLE'));
  for (const row of reviews) {
    assert.ok(row.skillId);
    assert.ok(row.perspective);
    assert.ok(Array.isArray(row.evidenceRefs));
  }
}));

test('research-all normalizes source leads without fetching or assessing quality', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  assertBlocked(runCli('research-all', campaign.campaignId, '--source', 'https://example.com/one', '--write', '--json'));
  runPhase(campaign.campaignId, 'review-all');

  const result = runCli(
    'research-all', campaign.campaignId, '--write', '--json',
    '--source', 'https://Docs.Example.GOV/guide',
    '--source', 'https://github.com/example/project/releases',
  );
  assert.equal(result.status, 0, result.stderr);
  const research = json(result);
  assert.equal(research.payload.sources.length, 2);
  assert.equal(research.payload.synthesis, 'lead-only; unassessed; remoteAccess=not-performed');
  for (const source of research.payload.sources) {
    const url = new URL(source.locator);
    assert.equal(url.username, '');
    assert.equal(url.password, '');
    assert.equal(url.search, '');
    assert.equal(url.hash, '');
    assert.equal(source.grade, 'unassessed');
    assert.equal(source.fetched, false);
    assert.equal(source.remoteAccess, 'not-performed');
  }
  assert.equal(research.payload.adoptionDecision, 'investigate');
}));

test('prioritize-all assigns every skill an explainable bounded decision', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  assertBlocked(runCli('prioritize-all', campaign.campaignId, '--write', '--json'));
  prepareThroughResearch(campaign);
  const result = runCli('prioritize-all', campaign.campaignId, '--write', '--json');
  assert.equal(result.status, 0, result.stderr);
  const priority = json(result);
  assert.equal(priority.payload.items.length, campaign.scope.skillIds.length);
  assert.deepEqual(new Set(priority.payload.items.map(row => row.skillId)), new Set(campaign.scope.skillIds));
  assert.match(priority.payload.prioritizationMethod, /evidence-backed decisions/i);
  for (const row of priority.payload.items) {
    assert.equal(row.decision, 'investigate');
    assert.equal(row.priority, 'medium');
    assert.ok(Array.isArray(row.acceptanceCriteria), row.skillId);
  }
}));

test('issues-all emits local IssuePlan records without claiming tracker effects', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  assertBlocked(runCli('issues-all', campaign.campaignId, '--write', '--json'));
  prepareThroughPriority(campaign);
  const result = runCli('issues-all', campaign.campaignId, '--write', '--json');
  assert.equal(result.status, 0, result.stderr);
  const issues = json(result);
  assert.equal(issues.payload.issues.length, campaign.scope.skillIds.length);
  assert.deepEqual(new Set(issues.payload.issues.map(issue => issue.skillId)), new Set(campaign.scope.skillIds));
  for (const issue of issues.payload.issues) {
    assert.equal(issue.owner, 'TBD');
    assert.ok(Array.isArray(issue.acceptanceCriteria));
    assert.ok(Array.isArray(issue.validation));
    assert.match(issue.rollback, /local immutable campaign artifact/i);
  }
  assert.ok(issues.payload.limitations.some(item => /local-only|tracker/i.test(item)));
  assert.equal(issues.campaign.effects.find(effect => effect.effect === 'createIssue').requested, false);
}));

test('waves-all is deterministic and blocks conflicts, cycles, and unmet prerequisites', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  assertBlocked(runCli('waves-all', campaign.campaignId, '--write', '--json'));
  prepareThroughIssues(campaign);
  const directory = campaignDirectory(campaign.campaignId);
  const issuesFile = path.join(directory, '06-issues.json');
  const issues = JSON.parse(fs.readFileSync(issuesFile));
  issues.payload.issues = [
    { issueId: 'issue-0001-alpha', dependencies: ['missing-prerequisite'], files: ['shared.md'] },
    { issueId: 'issue-0002-beta', dependencies: ['alpha'], files: ['shared.md'] },
  ];
  writeJson(issuesFile, issues);
  const blocked = runCli('waves-all', campaign.campaignId, '--write', '--json');
  assert.notEqual(blocked.status, 0);
  const blockedWave = json(blocked);
  assert.equal(blockedWave.state, 'BLOCKED');
  assert.ok(blockedWave.payload.cycle || blockedWave.payload.conflicts || blockedWave.payload.blockers);

  cleanup(campaign.campaignId);
  const second = createCampaign(t);
  prepareThroughResearch(second);
  assert.equal(runCli('prioritize-all', second.campaignId, '--write', '--json').status, 0);
  assert.equal(runCli('issues-all', second.campaignId, '--write', '--json').status, 0);
  const firstWave = json(runCli('waves-all', second.campaignId, '--json'));
  const secondWave = json(runCli('waves-all', second.campaignId, '--write', '--json'));
  assert.deepEqual(firstWave.payload.waves, secondWave.payload.waves);
}));

test('stale fixed points block planning without advancing state', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  const directory = campaignDirectory(campaign.campaignId);
  const campaignFile = path.join(directory, 'campaign.json');
  const stored = JSON.parse(fs.readFileSync(campaignFile));
  stored.inventoryArtifact.digest = `sha256:${'0'.repeat(64)}`;
  writeJson(campaignFile, stored);
  const before = filesUnder(directory).sort();
  const result = runCli('review-all', campaign.campaignId, '--write', '--json');
  assert.notEqual(result.status, 0);
  const stale = json(result);
  assert.equal(stale.state, 'STALE');
  const blockers = assertTypedBlockers(stale.blockers);
  assert.ok(blockers.every(blocker => blocker.blockerId === 'STALE_FIXED_POINT'));
  assert.ok(blockers.some(blocker => /inventory[- ]digest/i.test(blocker.reason)));
  assert.ok(blockers.some(blocker => /fixed[- ]point/i.test(blocker.reason)));
  assert.equal(stale.nextAction.instruction, 'Re-run run-all to create a new fixed-point inventory.');
  assert.deepEqual(filesUnder(directory).sort(), before);
}));

test('planning writes stay under artifacts/qslp and invoke no remote effects', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  const before = new Set(filesUnder(root));
  const phases = [
    ['review-all', campaign.campaignId],
    ['research-all', campaign.campaignId, '--source', 'https://example.org/a', '--source', 'https://example.org/b'],
    ['prioritize-all', campaign.campaignId],
    ['issues-all', campaign.campaignId],
    ['waves-all', campaign.campaignId],
  ];
  for (const args of phases) {
    const result = runCli(...args, '--write', '--json');
    assert.ok(result.stdout, result.stderr);
    const record = json(result);
    for (const effect of record.campaign?.effects ?? record.effects ?? []) {
      assert.equal(effect.requested, false, effect.effect);
    }
  }
  const newFiles = filesUnder(root).filter(file => !before.has(file));
  assert.ok(newFiles.length > 0);
  assert.ok(newFiles.every(file => file.startsWith(path.join('artifacts', 'qslp') + path.sep)), newFiles.join('\n'));
  const campaignRecord = JSON.parse(fs.readFileSync(path.join(campaignDirectory(campaign.campaignId), 'campaign.json')));
  assert.match(campaignRecord.payload.limitations.join('\n'), /remote|tracker/i);
}));


test('validate-all emits a schema-shaped verification artifact and never passes unrun evidence', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  prepareThroughWaves(campaign);
  const result = runCli('validate-all', campaign.campaignId, '--write', '--json');
  assert.equal(result.status, 1, result.stderr);
  const verification = json(result);
  assertWave3Envelope(verification, 'verification-artifact');
  assert.equal(verification.state, 'BLOCKED');
  assert.equal(verification.status, 'BLOCKED');
  assert.equal(verification.payload.verdict, 'blocked');
  assertTypedBlockers(verification.blockers);
  assert.ok(verification.payload.checks.length >= 6);
  assert.ok(verification.payload.checks.every(check => ['passed', 'failed', 'unknown'].includes(check.status)));
  assert.ok(verification.payload.checks.some(check => check.status === 'unknown'));
  assert.ok(verification.payload.independentReviews.some(review => review.status === 'unknown'));
  assert.equal(verification.payload.coverage.global.status, 'blocked');
}));

test('version-all emits an explainable SemVer ledger and blocks absent or stale release metadata', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  prepareThroughWaves(campaign);
  assert.equal(runCli('validate-all', campaign.campaignId, '--write', '--json').status, 1);
  const before = new Map(['VERSION', 'package.json', 'registry.yaml'].map(file => {
    const target = path.join(root, file);
    return [file, fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null];
  }));
  const result = runCli('version-all', campaign.campaignId, '--write', '--json');
  assert.equal(result.status, 1, result.stderr);
  const ledger = json(result);
  assertWave3Envelope(ledger, 'version-ledger');
  assert.equal(ledger.state, 'BLOCKED');
  assert.equal(ledger.status, 'BLOCKED');
  assert.ok(['major', 'minor', 'patch', 'none'].includes(ledger.payload.recommendation.bump));
  assert.match(ledger.payload.recommendation.rationale, /version|change/i);
  assert.deepEqual(ledger.payload.surfaces.map(surface => surface.file), ['VERSION', 'package.json', 'registry.yaml', 'skills.json']);
  assert.ok(ledger.payload.surfaces.every(surface => ['unknown', 'verified', 'stale', 'failed', 'present'].includes(surface.status)));
  assert.ok(ledger.payload.checks.some(check => check.status === 'unknown'));
  assertTypedBlockers(ledger.blockers);
  assert.ok(ledger.payload.blockers.length > 0);
  for (const [file, contents] of before) assert.equal(fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), 'utf8') : null, contents);
}));

test('release-all emits a blocked ReleaseCandidate with provenance, rollback, approvals, and idempotency', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  prepareThroughWaves(campaign);
  assert.equal(runCli('validate-all', campaign.campaignId, '--write', '--json').status, 1);
  assert.equal(runCli('version-all', campaign.campaignId, '--write', '--json').status, 1);
  const result = runCli('release-all', campaign.campaignId, '--write', '--json');
  assert.equal(result.status, 1, result.stderr);
  const release = json(result);
  assertWave3Envelope(release, 'release-candidate');
  assert.equal(release.state, 'BLOCKED');
  assert.equal(release.status, 'BLOCKED');
  assert.match(release.payload.provenance.commitSha, /^(unknown|[0-9a-f]{7,40})$/);
  assert.ok(release.payload.candidateDigest);
  assert.ok(Array.isArray(release.campaign.scope.skillIds));
  assert.ok(Array.isArray(release.campaign.provenance.evidenceIds));
  assert.ok(Array.isArray(release.campaign.commands));
  assert.ok(Array.isArray(release.payload.gates));
  assertTypedBlockers(release.blockers);
  assert.equal(typeof release.payload.rollback.plan, 'string');
  assert.equal(release.payload.rollback.verified, false);
  assert.equal(typeof release.payload.publicationPlan, 'string');
  assert.ok(Array.isArray(release.payload.approvals));
  assert.match(release.payload.idempotency.key, /^qslp:/);
  assert.ok(['new', 'verified-existing', 'conflict'].includes(release.payload.idempotency.status));
  assert.ok(release.payload.gates.some(gate => gate.status !== 'passed'));
}));

test('publish-all emits a local plan requiring exact branch, commit, issue, PR, and approval evidence', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  prepareThroughWaves(campaign);
  const result = runCli('publish-all', campaign.campaignId, '--write', '--json');
  assert.equal(result.status, 1, result.stderr);
  const publication = json(result);
  assertWave3Envelope(publication, 'publication-plan');
  assert.equal(publication.state, 'BLOCKED');
  assert.equal(publication.status, 'BLOCKED');
  assert.equal(typeof publication.payload.branch, 'string');
  assert.equal(typeof publication.payload.commit, 'string');
  for (const requirement of ['issueRequirements', 'pullRequestRequirements', 'approvalRequirements']) {
    assert.equal(publication.payload[requirement].required, true);
    assert.equal(publication.payload[requirement].status, 'unknown');
  }
  assert.match(publication.payload.idempotencyKey, /^qslp:/);
  assertTypedBlockers(publication.blockers);
  assert.ok(publication.payload.checks.some(check => check.status === 'failed'));
  assert.ok(publication.payload.limitations.some(item => /no remote|remote/i.test(item)));
  assert.ok(publication.campaign.effects.every(effect => effect.requested === false));
}));

test('post-release without a tag blocks, and supplied tag identity remains unverified locally', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  prepareThroughWaves(campaign);
  const missing = runCli('post-release', campaign.campaignId, '--write', '--json');
  assert.equal(missing.status, 1, missing.stderr);
  const missingRecord = json(missing);
  assertWave3Envelope(missingRecord, 'post-release-verification');
  assert.equal(missingRecord.payload.finalVerdict, 'blocked');
  assert.equal(missingRecord.payload.checks.find(check => check.id === 'post-release-tag').status, 'unknown');
  assertTypedBlockers(missingRecord.blockers);
  const tagged = runCli('post-release', campaign.campaignId, '--tag', 'v9.9.9', '--json');
  assert.equal(tagged.status, 1, tagged.stderr);
  const taggedRecord = json(tagged);
  assertTypedBlockers(taggedRecord.blockers);
  assert.equal(taggedRecord.payload.checks.find(check => check.id === 'post-release-tag').status, 'unknown');
  assert.match(taggedRecord.payload.checks.find(check => check.id === 'post-release-tag').reason, /cannot be verified|identity/i);
}));

test('Wave 3 command prerequisites and stale fixed points remain fail-closed', t => serializedTest(t, () => {
  for (const command of ['validate-all', 'version-all', 'release-all', 'publish-all', 'post-release']) {
    const campaign = createCampaign(t);
    const blocked = assertBlocked(runCli(command, campaign.campaignId, '--write', '--json'));
    assert.equal(blocked.state, 'BLOCKED');
  }
  const campaign = createCampaign(t);
  const campaignFile = path.join(campaignDirectory(campaign.campaignId), 'campaign.json');
  const stored = JSON.parse(fs.readFileSync(campaignFile));
  stored.fixedPoint.workingTreeDigest = `sha256:${'f'.repeat(64)}`;
  writeJson(campaignFile, stored);
  const before = filesUnder(campaignDirectory(campaign.campaignId)).sort();
  const result = runCli('validate-all', campaign.campaignId, '--write', '--json');
  assert.equal(result.status, 1);
  const stale = json(result);
  assert.equal(stale.state, 'STALE');
  const blockers = assertTypedBlockers(stale.blockers);
  assert.ok(blockers.every(blocker => blocker.blockerId === 'STALE_FIXED_POINT'));
  assert.ok(blockers.some(blocker => /fixed[- ]point/i.test(blocker.reason)));
  assert.deepEqual(filesUnder(campaignDirectory(campaign.campaignId)).sort(), before);
}));

test('Wave 3 temporary artifacts are cleaned and no repository files change', t => serializedTest(t, () => {
  const before = new Set(filesUnder(root));
  const campaign = createCampaign(t);
  prepareThroughWaves(campaign);
  for (const command of ['validate-all', 'version-all', 'release-all', 'publish-all', 'post-release']) {
    const result = runCli(command, campaign.campaignId, '--write', '--json');
    assert.ok(result.stdout, result.stderr);
  }
  const generated = filesUnder(root).filter(file => !before.has(file));
  assert.ok(generated.length > 0);
  assert.ok(generated.every(file => file.startsWith(path.join('artifacts', 'qslp') + path.sep)), generated.join('\n'));
  cleanup(campaign.campaignId);
  assert.deepEqual([...filesUnder(root)].filter(file => !before.has(file)), []);
}));

test('happy path partial advances run-all through waves-all without blocks', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  assert.ok(Array.isArray(campaign.fixedPoint.inputs) && campaign.fixedPoint.inputs.length > 0, 'fixedPoint.inputs must not be empty');
  const phases = [
    ['review-all', campaign.campaignId],
    ['research-all', campaign.campaignId, '--source', 'https://example.org/happy-path'],
    ['prioritize-all', campaign.campaignId],
    ['issues-all', campaign.campaignId],
    ['waves-all', campaign.campaignId],
  ];
  for (const args of phases) {
    const result = runCli(...args, '--write', '--json');
    assert.equal(result.status, 0, result.stderr);
    const record = json(result);
    for (const effect of record.campaign?.effects ?? record.effects ?? []) {
      assert.equal(effect.requested, false, effect.effect);
    }
  }
}));

test('at least one release-candidate is BLOCKED with provenance from envelope', t => serializedTest(t, () => {
  const campaign = createCampaign(t);
  prepareThroughWaves(campaign);
  const result = runCli('release-all', campaign.campaignId, '--write', '--json');
  assert.equal(result.status, 1, result.stderr);
  const release = json(result);
  assert.equal(release.state, 'BLOCKED');
  assert.equal(release.status, 'BLOCKED');
  assert.match(release.payload.provenance.commitSha, /^(unknown|[0-9a-f]{7,40})$/);
  assert.ok(release.payload.candidateDigest);
  assertTypedBlockers(release.blockers);
  assert.ok(Array.isArray(release.campaign.provenance.evidenceIds));
  assert.ok(Array.isArray(release.campaign.commands));
}));
