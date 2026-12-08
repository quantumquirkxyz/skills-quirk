#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { assertValidArtifact } from './qslp-artifact-validator.mjs';
import { PROTOCOL, SCHEMA_VERSION } from './qslp-contract.mjs';

const MAX_FILE = 2 * 1024 * 1024;
const ARTIFACTS_DIR = path.join('artifacts', 'qslp');
const ARTIFACT_FILE = 'implementation.json';
const CANONICAL_ROOT = '.agents/skills';

// TODO: Import STATUS and STATES from the contract once they are exported there.
const STATUS = ['DRAFT', 'IN_PROGRESS', 'READY', 'APPROVED', 'BLOCKED', 'FAILED', 'STALE', 'ABORTED', 'COMPLETE', 'SUPERSEDED', 'EXPIRED', 'ROLLED_BACK', 'OUTCOME_UNKNOWN', 'VALIDATION_FAILED'];
const STATES = ['RECEIVED', 'INVENTORYING', 'REVIEWING', 'RESEARCHING', 'PRIORITIZING', 'ISSUE_SLICING', 'DEPENDENCY_WAVES', 'IMPLEMENTING', 'VALIDATING', 'VERSIONING', 'RELEASE_READY', 'PUBLISHING', 'POST_RELEASE_VERIFYING', 'COMPLETED', 'BLOCKED', 'STALE', 'VALIDATION_FAILED', 'OUTCOME_UNKNOWN', 'ROLLED_BACK', 'ABORTED'];

const SAFE_FIELD_DEFAULTS = {
  name: (skillName) => skillName,
  category: (domain) => domain,
  version: () => '1.0.0',
  maturity: () => 'experimental',
  risk: () => 'low',
  trustTier: () => 'low',
  capabilities: () => [],
  outputs: () => 'No outputs declared.',
  dependencies: () => [],
  sideEffects: () => [],
  evaluators: () => [],
};
const SAFE_FIELDS = Object.keys(SAFE_FIELD_DEFAULTS);

const TYPO_MAP = {
  versoin: 'version', verison: 'version', versiion: 'version',
  catergory: 'category', catagory: 'category', categorie: 'category',
  matirity: 'maturity', maturty: 'maturity',
  trusttear: 'trustTier',
  dependancies: 'dependencies', dependecies: 'dependencies',
  capabilites: 'capabilities', capabilitys: 'capabilities',
  sideeffects: 'sideEffects',
  evulators: 'evaluators', evaluator: 'evaluators',
  output: 'outputs',
};

const HIGH_RISK_RULES = new Set([
  'version-semver',
  'placeholder-content',
  'removed-capability',
  'changed-capabilities',
  'changed-sideEffects',
  'changed-risk',
  'changed-trustTier',
  'changed-maturity',
  'removed-field',
  'removed-dependency',
]);

const SAFE_RULE_FIELD = {
  'undeclared-dependencies': 'dependencies',
  'undeclared-evaluators': 'evaluators',
  'undeclared-side-effects': 'sideEffects',
  'undeclared-capabilities': 'capabilities',
  'undeclared-outputs': 'outputs',
};

const usage = `QSLP implementation module

Usage:
  node scripts/qslp-implement.mjs <campaignId> [--json] [--write]

Reads the skill-review-artifact for a campaign and applies safe, low-risk
frontmatter changes to canonical SKILL.md files. High-risk findings are
recorded as limitations requiring manual intervention.

--json  emit the implementation artifact as JSON on stdout
  --write persist the implementation artifact and modified SKILL.md files (requires --approve)
  --approve authorize the local managed-update effect for this campaign

Preview is read-only; --write only mutates canonical SKILL.md files under
.agents/skills and writes artifacts/qslp/<campaignId>/implementation.json.
`;

const fail = (message, code = 2) => { const error = new Error(message); error.code = code; throw error; };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha = value => createHash('sha256').update(value).digest('hex');
const digest = value => `sha256:${sha(value)}`;
const outJson = value => `${JSON.stringify(value, null, 2)}\n`;
const now = () => new Date().toISOString();

function parseArgs(argv) {
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) { console.log(usage); process.exit(0); }
  const campaignId = argv.shift();
  if (!campaignId || campaignId.startsWith('--')) fail('campaignId is required');
  const result = { campaignId, json: false, write: false, approve: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--json') result.json = true;
    else if (token === '--write') result.write = true;
    else if (token === '--approve') result.approve = true;
    else fail(`unknown option "${token}"`);
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(result.campaignId)) fail('invalid campaignId', 1);
  return result;
}

async function rootOf() {
  let current = path.resolve(process.cwd());
  for (;;) {
    try { await fs.access(path.join(current, 'package.json')); await fs.access(path.join(current, CANONICAL_ROOT)); return current; } catch {}
    const parent = path.dirname(current); if (parent === current) fail('could not locate repository root', 1); current = parent;
  }
}
function safePath(root, candidate) {
  if (!candidate || candidate.includes('\0')) fail('path is empty or contains NUL', 2);
  const resolved = path.resolve(root, candidate);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) fail('path escapes repository root', 1);
  return resolved;
}
async function readBounded(file) {
  const stat = await fs.stat(file); if (!stat.isFile() || stat.size > MAX_FILE) throw new Error('unreadable-or-bounded');
  return fs.readFile(file, 'utf8');
}
function contentDigestOf(parts) { return digest(parts.join('\n')); }

function frontmatterEnd(text) {
  if (!text.startsWith('---\n')) return -1;
  const end = text.indexOf('\n---', 4);
  if (end < 0 || end > 128 * 1024) return -1;
  return end;
}
function parseFmLines(lines) {
  const entries = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/);
    if (m) entries.push({ index: i, key: m[1], value: m[2] });
  }
  return entries;
}
function serializeField(field, value) {
  if (Array.isArray(value)) return `${field}: []`;
  const text = String(value).replace(/'/g, "''");
  return `${field}: '${text}'`;
}
function fieldOfFinding(finding) {
  const r = finding.rule;
  if (SAFE_RULE_FIELD[r]) return SAFE_RULE_FIELD[r];
  const m = /^missing-required-field-(.+)$/.exec(r);
  if (m) return m[1];
  return null;
}
function splitPathParts(canonicalPath) {
  const segments = canonicalPath.split('/');
  return { domain: segments[1] ?? '', skillName: segments[2] ?? '' };
}

async function loadCampaignArtifacts(root, campaignId) {
  const dir = safePath(root, path.join(ARTIFACTS_DIR, campaignId));
  let entries;
  try { entries = await fs.readdir(dir); } catch { fail(`campaign artifacts directory not found: ${dir}`, 1); }
  let campaign = null; let review = null; let reviewFile = null; let prioritization = null;
  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(dir, name);
    let parsed;
    try { parsed = JSON.parse(await fs.readFile(file, 'utf8')); } catch { continue; }
    if (!isObject(parsed)) continue;
    if (parsed.artifactType === 'qslp-campaign' && parsed.campaignId === campaignId) campaign = parsed;
    else if (parsed.artifactType === 'skill-review-artifact' && parsed.campaignId === campaignId && !review) { review = parsed; reviewFile = name; }
    else if (parsed.artifactType === 'prioritization-artifact' && parsed.campaignId === campaignId && !prioritization) prioritization = parsed;
  }
  if (!campaign) fail(`qslp-campaign not found for campaign ${campaignId}`, 1);
  if (!review) fail(`skill-review-artifact not found for campaign ${campaignId}`, 1);
  return { dir, campaign, review, reviewFile, prioritization };
}

function checkArtifact(campaign, id, command, status, refs = [], reason = null) {
  return {
    id, kind: 'qslp-check', commandOrCapability: command, authority: 'host-adapter', status,
    startedAt: campaign.updatedAt, endedAt: campaign.updatedAt, fixedPoint: campaign.fixedPoint,
    evidenceRefs: refs, limitations: ['No remote or runtime evidence was collected.'],
    ...(reason ? { reason } : {}),
  };
}
function evidenceArtifact(campaign, id, status, refs = []) {
  return {
    id, kind: 'qslp-implement-evidence', authority: 'host-adapter', status,
    fixedPoint: campaign.fixedPoint, scope: 'all-skills', toolIdentity: 'scripts/qslp-implement.mjs',
    evidenceRefs: refs, limitations: ['No remote or runtime evidence was collected.'], observedAt: campaign.updatedAt,
  };
}

async function processSkill(root, reviewItem, domain, skillName) {
  const file = path.join(root, reviewItem.canonicalPath);
  let text;
  try { text = await readBounded(file); } catch {
    return { changed: false, fixed: [], open: reviewItem.findings.map(f => f.findingId), newText: null, originalText: null };
  }
  const end = frontmatterEnd(text);
  if (end === -1) {
    return { changed: false, fixed: [], open: reviewItem.findings.map(f => f.findingId), newText: null, originalText: text };
  }
  const fmLines = text.slice(4, end).split('\n');
  const entries = parseFmLines(fmLines);

  const findings = reviewItem.findings ?? [];
  const findingsByField = new Map();
  for (const f of findings) {
    const field = fieldOfFinding(f);
    if (field) {
      const list = findingsByField.get(field) ?? [];
      list.push(f.findingId);
      findingsByField.set(field, list);
    }
  }

  const changes = [];
  const fixedIds = new Set();
  const present = new Set();
  for (const entry of entries) present.add(entry.key.toLowerCase());

  for (const entry of entries) {
    const canon = TYPO_MAP[entry.key.toLowerCase()];
    if (canon && canon !== entry.key) {
      const valueText = entry.value;
      const fids = findingsByField.get(canon) ?? [];
      changes.push({ type: 'typo', key: entry.key, canonicalKey: canon, valueText, index: entry.index, findingIds: fids });
      for (const id of fids) fixedIds.add(id);
      present.add(canon.toLowerCase());
    }
  }

  for (const field of SAFE_FIELDS) {
    if (present.has(field.toLowerCase())) continue;
    const fids = findingsByField.get(field) ?? [];
    changes.push({ type: 'add', key: field, value: SAFE_FIELD_DEFAULTS[field](skillName, domain), findingIds: fids });
    for (const id of fids) fixedIds.add(id);
    present.add(field.toLowerCase());
  }

  const newFmLines = fmLines.slice();
  for (const ch of changes) {
    if (ch.type === 'typo') {
      newFmLines[ch.index] = `${ch.canonicalKey}: ${ch.valueText}`;
    }
  }
  for (const ch of changes) {
    if (ch.type === 'add') newFmLines.push(serializeField(ch.key, ch.value));
  }
  const body = text.slice(end + 4);
  const bodyClean = body.startsWith('\n') ? body.slice(1) : body;
  const newText = `---\n${newFmLines.join('\n')}\n---\n${bodyClean}`;
  return { changed: changes.length > 0, fixed: [...fixedIds], open: [], newText, originalText: text };
}

async function buildArtifact(root, campaign, review, reviewFile, prioritization) {
  const nowTs = now();
  let eligible = null;
  let prioritizationFallback = false;
  if (prioritization) {
    eligible = new Set((prioritization.payload.items ?? []).filter(i => i.decision === 'UPDATE').map(i => i.skillId));
  } else {
    prioritizationFallback = true;
    eligible = new Set(review.payload.reviews.flatMap(r => r.findings.map(f => f.skillId)));
  }

  const changedPaths = [];
  const actions = [];
  const reviewFindings = [];
  const baselineParts = [];
  const candidateParts = [];
  const limitations = [];
  const riskyDetails = [];

  const changedSkills = [];
  for (const reviewItem of review.payload.reviews) {
    const skillId = reviewItem.skillId;
    if (!eligible.has(skillId)) {
      for (const f of reviewItem.findings ?? []) reviewFindings.push({ findingId: f.findingId, status: 'not-applicable', evidenceRefs: [f.findingId] });
      continue;
    }
    const findings = reviewItem.findings ?? [];
    const { domain, skillName } = splitPathParts(reviewItem.canonicalPath);
    const result = await processSkill(root, reviewItem, domain, skillName);
    baselineParts.push(reviewItem.canonicalPath, result.originalText ?? '');
    const candidateText = result.newText ?? (result.originalText ?? '');
    candidateParts.push(reviewItem.canonicalPath, candidateText);

    const fixedSet = new Set(result.fixed);
    const manualIds = [];
    for (const f of findings) {
      const status = fixedSet.has(f.findingId) ? 'fixed' : 'open';
      reviewFindings.push({ findingId: f.findingId, status, evidenceRefs: [f.findingId] });
      if (status === 'open') manualIds.push(f);
    }
    for (const f of manualIds) {
      const isHighRisk = HIGH_RISK_RULES.has(f.rule) || fieldOfFinding(f) === null;
      riskyDetails.push(`${skillId}: ${f.explanation} (${f.findingId}, rule=${f.rule})${isHighRisk ? ' [high-risk, manual intervention]' : ''}`);
    }

    if (result.changed) {
      changedSkills.push({ canonicalPath: reviewItem.canonicalPath, newText: result.newText });
      changedPaths.push({ path: reviewItem.canonicalPath, classification: 'canonical', digest: digest(result.newText) });
      actions.push({
        actionId: `action-${sha(`${campaign.campaignId}:${skillId}`).slice(0, 16)}`,
        capability: skillId,
        scope: reviewItem.canonicalPath,
        status: 'passed',
        evidenceRefs: [...result.fixed],
      });
    }
  }

  const baselineDigest = contentDigestOf(baselineParts);
  const candidateDigest = contentDigestOf(candidateParts);
  const candidateFixedPoint = {
    ...campaign.fixedPoint,
    workingTreeDigest: candidateDigest,
    inputs: changedPaths.map(p => ({ path: p.path, digest: p.digest })),
    capturedAt: nowTs,
    toolProfile: 'qslp-implement',
  };

  const eligibleIds = [...eligible].sort();
  const scope = {
    kind: 'all-skills',
    skillIds: eligibleIds.length ? eligibleIds : review.payload.reviews.map(r => r.skillId).sort(),
    scopeDigest: digest((eligibleIds.length ? eligibleIds : review.payload.reviews.map(r => r.skillId)).sort().join('\n')),
  };

  if (riskyDetails.length) limitations.push('High-risk or non-addressable findings were not changed and require manual intervention: ' + riskyDetails.join('; '));
  limitations.push('Only missing frontmatter fields and field-name typos were changed; existing field values, capabilities, sideEffects, and body content were not altered.');
  limitations.push(`baselineDigest=${baselineDigest} candidateDigest=${candidateDigest}`);
  if (prioritizationFallback) limitations.push('No prioritization artifact was found; all skills with review findings were treated as eligible for safe updates.');
  limitations.push('No remote or runtime evidence was collected; generated projections under .claude/skills were not regenerated.');

  const issuePlanId = `issue-plan-${sha(campaign.campaignId).slice(0, 12)}`;

  const status = changedPaths.length > 0 ? 'passed' : 'skipped';
  const checks = [checkArtifact(campaign, 'safe-implementation', 'qslp-implement', status, [], status === 'skipped' ? 'No eligible skills required safe frontmatter changes.' : null)];
  const evidence = [evidenceArtifact(campaign, 'implementation-evidence', status, actions.flatMap(a => a.evidenceRefs))];
  if (actions.length === 0) {
    actions.push({ actionId: `action-${sha(`${campaign.campaignId}:none`).slice(0, 16)}`, capability: 'qslp-implement', scope: 'all-skills', status: 'skipped', evidenceRefs: [] });
  }

  const artifact = {
    schemaVersion: SCHEMA_VERSION, protocol: PROTOCOL, artifactType: 'implementation-artifact',
    artifactId: `implementation-${sha(`${campaign.campaignId}:${nowTs}`).slice(0, 16)}`,
    traceId: campaign.traceId, operationId: campaign.operationId, campaignId: campaign.campaignId,
    attemptId: null, effectId: null, status: 'COMPLETE', state: 'IMPLEMENTING',
    fixedPoint: campaign.fixedPoint,
    provenance: { parentIds: [review.artifactId], sourceRefs: [`${ARTIFACTS_DIR}/${campaign.campaignId}/${reviewFile ?? 'skill-review'}`], generatedFrom: ['skill-review-artifact'], evidenceIds: [] },
    policy: campaign.policy ?? {}, approvals: [], checks, evidence, limitations, blockers: [], nextAction: null,
    noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true },
    producer: 'scripts/qslp-implement.mjs', owner: 'host-adapter', nextConsumer: 'validate',
    sourceArtifacts: [review.artifactId, ...(prioritization ? [prioritization.artifactId] : [])].filter(Boolean),
    sourceDigests: { review: digest(JSON.stringify(review)), ...(prioritization ? { prioritization: digest(JSON.stringify(prioritization)) } : {}), campaign: digest(JSON.stringify(campaign)) },
    createdAt: nowTs, updatedAt: nowTs, expiresAt: null,
    payload: {
      issuePlanId,
      scope,
      baselineFixedPoint: campaign.fixedPoint,
      candidateFixedPoint,
      changedPaths,
      actions,
      candidateDigest,
      checks,
      reviewFindings,
      evidence,
      limitations,
    },
  };
  validateArtifact(artifact);
  assertValidArtifact(artifact, { readOnly: false });
  return { artifact, changedSkills, baselineDigest, candidateDigest };
}

export async function implementArtifact(campaign, inventory, waves, root, write) {
  const now = new Date().toISOString();
  const wavesComplete = Boolean(waves && waves.state === 'DEPENDENCY_WAVES' && waves.state !== 'BLOCKED');
  const issuePlanId = waves?.artifactId ?? null;
  const baselineFixedPoint = campaign.fixedPoint;
  const candidateFixedPoint = (inventory && inventory.fixedPoint) ? inventory.fixedPoint : campaign.fixedPoint;
  const changedPathsArr = [];
  const candidateDigest = digest(JSON.stringify({ campaign: campaign.campaignId, issuePlanId, changedPaths: changedPathsArr, candidateFixedPoint }));
  const actions = [{ actionId: `action-${sha(`${campaign.campaignId}:implement-all`).slice(0, 16)}`, capability: 'implement-all', scope: 'all-skills', status: 'skipped', evidenceRefs: [] }];
  const checks = [checkArtifact(campaign, 'implement-prerequisite-waves', 'implement-all', wavesComplete ? 'passed' : 'failed', [], wavesComplete ? null : 'waves-all must be complete before implement-all')];
  const limitations = ['No host adapter is available to execute implementation effects.', 'Implementation is blocked until a host adapter is assigned and effect approvals are granted.', 'No remote issue, commit, push, PR, merge, release, or closeIssue effect is executed.'];
  const artifact = {
    schemaVersion: SCHEMA_VERSION, protocol: PROTOCOL, artifactType: 'implementation-artifact',
    artifactId: `implementation-artifact-${sha(`${campaign.campaignId}:implementation-artifact`).slice(0, 20)}`,
    traceId: campaign.traceId, operationId: campaign.operationId, campaignId: campaign.campaignId,
    attemptId: null, effectId: null, status: 'BLOCKED', state: 'BLOCKED', fixedPoint: campaign.fixedPoint,
    provenance: { parentIds: [campaign.inventoryArtifact.artifactId], sourceRefs: [`artifacts/qslp/${campaign.campaignId}/inventory.json`], generatedFrom: ['all-skills-inventory'], evidenceIds: [] },
    policy: campaign.policy ?? {}, approvals: [], checks, evidence: [], limitations, blockers: [], nextAction: null,
    noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true },
    producer: 'scripts/qslp-implement.mjs', owner: 'host-adapter', nextConsumer: null,
    sourceArtifacts: [campaign.inventoryArtifact.artifactId], sourceDigests: { inventory: campaign.inventoryArtifact.digest },
    createdAt: now, updatedAt: now, expiresAt: null,
    payload: { issuePlanId, scope: campaign.scope, baselineFixedPoint, candidateFixedPoint, changedPaths: changedPathsArr, actions, candidateDigest, reviewFindings: [], evidence: [], limitations },
  };
  validateArtifact(artifact);
  assertValidArtifact(artifact, { readOnly: false });
  return artifact;
}

function validateArtifact(record) {
  if (!isObject(record) || record.schemaVersion !== SCHEMA_VERSION || record.protocol !== PROTOCOL) fail('artifact validation failed: invalid envelope', 1);
  if (!['qslp-campaign', 'bundle-inventory-artifact', 'skill-review-artifact', 'research-dossier', 'improvement-backlog', 'issue-plan', 'wave-plan', 'implementation-artifact', 'verification-artifact', 'release-candidate', 'post-release-verification', 'preflight-artifact', 'prioritization-artifact', 'version-ledger', 'publication-plan', 'qslp-metrics-artifact', 'qslp-cadence-artifact', 'qslp-reconciliation-artifact', 'qslp-checkpoint-artifact', 'qslp-adapter-conformance-artifact', 'qslp-attempt-artifact', 'qslp-remote-effect-artifact', 'qslp-blocker-artifact'].includes(record.artifactType)) fail(`artifact validation failed: unsupported artifactType ${record.artifactType}`, 1);
  if (!STATUS.includes(record.status) || !STATES.includes(record.state)) fail(`artifact validation failed: invalid status/state ${record.status}/${record.state}`, 1);
  for (const field of ['artifactType', 'artifactId', 'traceId', 'campaignId', 'operationId', 'attemptId', 'effectId', 'status', 'state', 'fixedPoint', 'provenance', 'policy', 'approvals', 'checks', 'evidence', 'limitations', 'blockers', 'nextAction', 'noFalsePass', 'producer', 'owner', 'nextConsumer', 'sourceArtifacts', 'sourceDigests', 'createdAt', 'updatedAt', 'expiresAt', 'payload']) if (!(field in record)) fail(`artifact validation failed: missing envelope field ${field}`, 1);
  if (!record.fixedPoint?.workingTreeDigest || !record.fixedPoint?.policyDigest || !record.fixedPoint?.capturedAt) fail('artifact validation failed: incomplete fixed point', 1);
  if (!record.provenance?.parentIds || !record.provenance?.sourceRefs || !record.provenance?.generatedFrom || !record.provenance?.evidenceIds) fail('artifact validation failed: incomplete provenance', 1);
  const required = { 'implementation-artifact': ['issuePlanId', 'scope', 'baselineFixedPoint', 'candidateFixedPoint', 'changedPaths', 'actions', 'candidateDigest', 'checks', 'reviewFindings', 'evidence', 'limitations'] }[record.artifactType] ?? [];
  for (const field of required) if (!(field in record.payload)) fail(`artifact validation failed: ${record.artifactType} missing payload.${field}`, 1);
  for (const p of record.payload.changedPaths ?? []) {
    if (typeof p.path !== 'string' || !['canonical', 'generated', 'deleted'].includes(p.classification) || typeof p.digest !== 'string') fail('artifact validation failed: invalid changedPaths entry', 1);
  }
  for (const a of record.payload.actions ?? []) {
    if (typeof a.actionId !== 'string' || typeof a.capability !== 'string' || typeof a.scope !== 'string' || !['passed', 'failed', 'skipped', 'unavailable', 'unknown'].includes(a.status) || !Array.isArray(a.evidenceRefs)) fail('artifact validation failed: invalid actions entry', 1);
  }
  for (const r of record.payload.reviewFindings ?? []) {
    if (typeof r.findingId !== 'string' || !['open', 'fixed', 'accepted', 'not-applicable'].includes(r.status) || !Array.isArray(r.evidenceRefs)) fail('artifact validation failed: invalid reviewFindings entry', 1);
  }
  return record;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = await rootOf();
  const { dir, campaign, review, reviewFile, prioritization } = await loadCampaignArtifacts(root, args.campaignId);
  const { artifact, changedSkills, baselineDigest, candidateDigest } = await buildArtifact(root, campaign, review, reviewFile, prioritization);

  if (args.write && !args.approve) fail('managed update requires explicit --approve; preview remains read-only', 1);

  if (args.json) process.stdout.write(outJson(artifact));
  else {
    const fixedCount = artifact.payload.reviewFindings.filter(r => r.status === 'fixed').length;
    const openCount = artifact.payload.reviewFindings.filter(r => r.status === 'open').length;
    const summary = [
      'QSLP IMPLEMENT',
      `campaign: ${campaign.campaignId}`,
      `artifact: ${artifact.artifactId}`,
      `state: ${artifact.state} (${artifact.status})`,
      `eligible skills: ${artifact.payload.scope.skillIds.length}`,
      `review findings processed: ${artifact.payload.reviewFindings.length}`,
      `safe changes applied: ${artifact.payload.changedPaths.length}`,
      `findings fixed: ${fixedCount}`,
      `findings open (manual intervention): ${openCount}`,
      `baselineDigest: ${baselineDigest}`,
      `candidateDigest: ${candidateDigest}`,
      args.write ? `persisted: ${path.join(ARTIFACTS_DIR, campaign.campaignId, ARTIFACT_FILE)}` : 'preview: no files written',
    ].join('\n');
    process.stdout.write(`${summary}\n`);
  }

  if (args.write) {
    const checkpoint = { artifactType: 'checkpoint', checkpointId: `checkpoint-${sha(`${campaign.campaignId}:${baselineDigest}`).slice(0, 20)}`, campaignId: campaign.campaignId, baselineDigest, candidateDigest, fixedPoint: campaign.fixedPoint, changedPaths: artifact.payload.changedPaths, rollback: { targetDigest: baselineDigest, verified: false }, createdAt: now(), limitations: ['Checkpoint metadata is persisted before canonical mutation; rollback verification remains required.'] };
    await fs.writeFile(path.join(dir, `checkpoint-${checkpoint.checkpointId}.json`), outJson(checkpoint), { flag: 'wx' });
    for (const { canonicalPath, newText } of changedSkills) {
      await fs.writeFile(safePath(root, canonicalPath), newText, 'utf8');
    }
    await fs.writeFile(path.join(dir, ARTIFACT_FILE), outJson(artifact), 'utf8');
  }
}

if (process.argv[1] && process.argv[1].endsWith('qslp-implement.mjs')) {
  main().catch(error => { console.error(error.message); process.exit(error.code ?? 1); });
}
