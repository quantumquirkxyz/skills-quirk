#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendLedgerEvent } from './qslp-ledger.mjs';
import { retrieveSource, verifyRetrievedSource } from './qslp-research-adapter.mjs';
import { assertValidArtifact, assertPersistableArtifact } from './qslp-artifact-validator.mjs';
import { runGraph } from './qslp-graph-runner.mjs';

const root = process.cwd();
const protocol = 'QSLP';
const schemaVersion = '1.0';
const perspectives = ['technical/contract','security/authority','agentic routing','compatibility/integration','documentation/UX','performance/cost/reliability','maintainability/evolution','community/adoption','integrity/generated-view','accessibility','operational/release','test/evaluation quality'];
const hash = value => createHash('sha256').update(value).digest('hex');
const digest = value => `sha256:${hash(typeof value === 'string' ? value : JSON.stringify(value))}`;
const git = (...args) => { try { return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
const now = () => new Date().toISOString();
const json = value => `${JSON.stringify(value, null, 2)}\n`;
async function writeJsonAtomically(file, value) {
  const temporary = `${file}.tmp-${process.pid}`;
  await fs.writeFile(temporary, json(value), { flag: 'wx' });
  await fs.rename(temporary, file);
}
const safeRead = async rel => fs.readFile(path.join(root, rel), 'utf8');

async function canonicalSkills() {
  const base = path.join(root, '.agents', 'skills');
  const domains = await fs.readdir(base, { withFileTypes: true });
  const rows = [];
  for (const domain of domains.filter(item => item.isDirectory() && !item.isSymbolicLink())) {
    const skills = await fs.readdir(path.join(base, domain.name), { withFileTypes: true });
    for (const skill of skills.filter(item => item.isDirectory() && !item.isSymbolicLink())) {
      const rel = `.agents/skills/${domain.name}/${skill.name}/SKILL.md`;
      try {
        const stat = await fs.stat(path.join(root, rel));
        if (!stat.isFile()) continue;
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        rows.push({ skillId: skill.name, canonicalPath: rel, status: 'unavailable', error: error.message });
        continue;
      }
      try {
        const bytes = await fs.readFile(path.join(root, rel));
        const text = bytes.toString('utf8');
        const name = text.match(/^name:\s*["']?([^"'\n]+)["']?/m)?.[1]?.trim() ?? skill.name;
        const fields = field => text.match(new RegExp(`^${field}:\\s*(.+)$`, 'm'))?.[1]?.trim() ?? null;
        rows.push({ skillId: name, canonicalPath: rel, digest: digest(bytes), bytes: bytes.byteLength, domain: domain.name, status: 'present', contract: { description: Boolean(fields('description')), inputs: text.includes('inputs:'), outputs: text.includes('outputs:'), stopCondition: Boolean(fields('stopCondition')), capabilities: text.includes('capabilities:') }, risk: fields('risk'), trustTier: fields('trustTier'), fixturesPath: fields('fixturesPath') });
      } catch (error) { rows.push({ skillId: skill.name, canonicalPath: rel, status: 'unavailable', error: error.message }); }
    }
  }
  return rows.sort((a, b) => a.canonicalPath.localeCompare(b.canonicalPath));
}

function analyzeSkill(skill) {
  const checks = Object.entries(skill.contract ?? {}).map(([id, present]) => ({ checkId: `contract-${id}`, status: present ? 'passed' : 'unknown', evidenceRefs: [skill.canonicalPath], reason: present ? `${id} declared` : `${id} is not declared` }));
  const unknowns = checks.filter(check => check.status !== 'passed');
  return { artifactType: 'skill-analysis', analysisId: `analysis-${hash(skill.skillId).slice(0, 20)}`, skillId: skill.skillId, fixedPointDigest: null, status: unknowns.length ? 'unknown' : 'verified', checks, findings: unknowns.map(check => ({ severity: 'medium', code: 'CONTRACT_FIELD_MISSING', message: check.reason, evidenceRefs: check.evidenceRefs })), nextAction: unknowns.length ? 'review-contract' : 'research-improvements' };
}
function synthesize(skill, analysis, research) {
  const blocked = analysis.status !== 'verified' || research.status !== 'verified';
  return { itemId: `backlog-${hash(skill.skillId).slice(0, 20)}`, skillId: skill.skillId, decision: blocked ? 'investigate' : 'improve', priority: blocked ? 'medium' : 'low', confidence: blocked ? 'low' : 'medium', rationale: blocked ? 'Contract or research evidence is incomplete.' : 'Evidence supports a bounded improvement candidate.', evidenceRefs: [analysis.analysisId, research.researchId], affectedPaths: [skill.canonicalPath], estimatedCost: 'bounded', status: blocked ? 'blocked' : 'planned', nextAction: blocked ? 'retrieve and corroborate research; complete contract review' : 'create issue-sized implementation proposal' };
}
function implementationPlan(item, campaign) {
  return { nodeId: `implementation-${item.skillId}`, itemId: item.itemId, skillId: item.skillId, campaignId: campaign.campaignId, fixedPointDigest: campaign.fixedPoint.workingTreeDigest, scope: { paths: item.affectedPaths, forbidden: ['.claude/skills', 'remote-effects'] }, prerequisites: [item.itemId], approvalRequired: true, status: 'blocked', candidateDigest: null, validation: ['skill-contract', 'security', 'routing', 'behavioral', 'generated-projections', 'lockfile'], rollback: { required: true, baselineFixedPoint: campaign.fixedPoint.workingTreeDigest, verified: false }, nextAction: 'obtain independent review and explicit implementation approval' };
}
function backlogPayload(campaign) {
  return { scope: campaign.scope, items: campaign.backlog.map(item => ({ itemId: item.itemId, skillId: item.skillId, title: `Improve ${item.skillId}`, problem: item.rationale, decision: item.decision, priority: item.priority, acceptanceCriteria: ['Complete evidence-backed review', 'Validate canonical and generated projections'], dependencies: [], evidenceRefs: item.evidenceRefs })), prioritizationMethod: 'fail-closed evidence completeness and bounded risk ordering', evidence: [], limitations: ['Items remain blocked until review and research evidence are independently verified.'] };
}
export function reviewPayload(campaign) {
  return {
    campaignId: campaign.campaignId,
    scope: campaign.scope,
    reviews: campaign.reviews.map(review => ({
      reviewId: review.reviewId,
      skillId: review.skillId,
      reviewer: 'qslp-pending-reviewer',
      reviewedAt: campaign.createdAt,
      verdict: 'not-reviewed',
      findings: ['Independent review evidence has not been supplied.'],
      evidenceRefs: []
    })),
    skillDecisions: campaign.backlog.map(item => ({ skillId: item.skillId, decision: item.decision, rationale: item.rationale, evidenceRefs: item.evidenceRefs })),
    checks: [],
    evidence: [],
    approvals: [],
    limitations: ['Review perspectives are unassessed scaffolds and cannot satisfy review gates.']
  };
}
function researchPayload(campaign) {
  const timestamp = campaign.createdAt;
  return { question: 'How can each canonical skill be improved safely and compatibly?', decisionFrame: 'Determine whether repository and external evidence supports an actionable change.', scope: campaign.scope, timeWindow: { from: timestamp, to: timestamp }, researcher: 'qslp-evolve', searchLog: [{ query: 'canonical skill contract and lifecycle improvements', searchedAt: timestamp, sourceFamilies: ['repository-primary'], retrieved: false, mode: 'lead-only' }], sources: campaign.research.flatMap(item => item.sources.map(source => ({ sourceId: source.url, locator: source.url, family: source.classification, grade: 'unassessed', retrievedAt: null, digest: digest(source.url), evidenceRefs: [], status: source.status }))), synthesis: 'Research remains lead-only until sources are retrieved and corroborated.', contradictions: [], adoptionDecision: 'investigate', acceptanceImpact: ['Verified research is required before research-dependent implementation.'], evidence: [], limitations: ['No external source was retrieved or independently corroborated in this local run.'] };
}
function preflightPayload(campaign) {
  const unknown = detail => ({ status: 'unknown', detail });
  return { scope: campaign.scope, repository: campaign.fixedPoint.repository, fixedPoint: campaign.fixedPoint, toolProfile: campaign.fixedPoint.toolProfile, policyDigest: campaign.fixedPoint.policyDigest, capabilities: { inventory: { status: 'passed', detail: 'Canonical inventory captured.' }, review: unknown('Independent review is pending.'), research: unknown('Verified research is pending.'), implementation: unknown('Approved implementation is pending.'), validation: unknown('Independent validation is pending.'), versioning: unknown('Version synchronization is pending.'), release: unknown('Release is not authorized.'), publication: unknown('Publication is not authorized.'), postRelease: unknown('Post-release verification is pending.') }, drift: { skillsLock: unknown('Lockfile integrity adapter is pending.'), projections: unknown('Projection integrity adapter is pending.'), generatedViews: unknown('Generated view verification is pending.'), versionSurfaces: unknown('Version surface verification is pending.') }, blocks: campaign.blockers, evidence: [], limitations: ['Preflight captures repository facts only; generated plans are not execution evidence.'] };
}
function verificationPayload(campaign) {
  const checks = [{ id: 'qslp-verification-plan', kind: 'verification-plan', commandOrCapability: 'qslp:independent-verification', authority: 'qslp-coordinator', status: 'unknown', startedAt: campaign.createdAt, endedAt: campaign.createdAt, fixedPoint: campaign.fixedPoint, evidenceRefs: [], limitations: [`${campaign.verifications.length} per-skill verification records remain planned and require independent execution.`] }];
  return { implementationId: campaign.campaignId, scope: campaign.scope, checks, independentReviews: [], verdict: 'blocked', evidence: [], limitations: ['Verification is planned only; no independent execution is claimed.'] };
}
export function reviewVerdict(review) {
  if (!review || !review.reviewer || !review.rationale || !Array.isArray(review.evidenceRefs) || review.evidenceRefs.length === 0) return 'unassessed';
  if (!['passed', 'failed', 'not_applicable'].includes(review.verdict)) return 'unassessed';
  if (review.verdict === 'not_applicable' && !review.signoff) return 'unassessed';
  return review.verdict;
}
export function researchStatus(item) {
  const sources = item?.sources ?? [];
  const verified = sources.filter(source => source.observation?.status === 'verified' && source.observation?.digest);
  const corroborated = Array.isArray(item?.corroboration) && item.corroboration.length > 0;
  return verified.length >= 2 && corroborated ? 'verified' : 'lead-only';
}

async function fixedPoint(skills) {
  const inputs = [];
  const tracked = (git('ls-files', '-co', '--exclude-standard') ?? '').split('\n').filter(Boolean).sort();
  for (const rel of tracked) {
    if (rel.startsWith('artifacts/qslp-evolution/')) continue;
    try { inputs.push({ path: rel, digest: digest(await fs.readFile(path.join(root, rel))) }); } catch { /* unavailable files remain represented by status */ }
  }
  const repositoryRevision = git('rev-parse', 'HEAD');
  const manifest = { repository: path.basename(root), repositoryRevision, inputs };
  return { repository: path.basename(root), branch: git('branch', '--show-current'), repositoryRevision, workingTreeDigest: digest(JSON.stringify(manifest)), inputs, toolProfile: `qslp-evolve-node-${process.versions.node}`, policyDigest: digest('default-safe-local-policy'), capturedAt: now(), scopeDigest: digest(skills.map(skill => skill.canonicalPath)) };
}

function node(id, capability, dependencies = []) {
  return { nodeId: id, capability, owner: 'qslp-coordinator', adapter: 'local-readonly', dependencies, authority: { effects: ['read-local', 'write-qslp-artifacts'] }, limits: { maxAttempts: 1, timeoutMs: 300000 }, retryPolicy: 'no-implicit-retry', stopCondition: 'success-or-explicit-blocker' };
}
export function validateGraphs(graphs) {
  const errors = [];
  const allNodes = new Set(graphs.flatMap(graph => graph.nodes.map(item => item.nodeId)));
  for (const graph of graphs) {
    const nodes = new Map(graph.nodes.map(item => [item.nodeId, item]));
    for (const item of graph.nodes) for (const dependency of item.dependencies) if (!nodes.has(dependency) && !allNodes.has(dependency)) errors.push(`${graph.graphId}:missing:${dependency}`);
    const visiting = new Set(); const visited = new Set();
    const visit = id => { if (visiting.has(id)) { errors.push(`${graph.graphId}:cycle:${id}`); return; } if (visited.has(id) || !nodes.has(id)) return; visiting.add(id); for (const dependency of nodes.get(id).dependencies) visit(dependency); visiting.delete(id); visited.add(id); };
    for (const item of graph.nodes) visit(item.nodeId);
  }
  return { valid: errors.length === 0, errors };
}

export async function buildEvolutionCampaign({ mode = 'audit_only', write = false, fixedPoint: parentFixedPoint = null } = {}) {
  const createdAt = now();
  const skills = await canonicalSkills();
  const fixed = parentFixedPoint ?? await fixedPoint(skills);
  const scopeDigest = digest(skills.map(skill => skill.canonicalPath));
  const campaignId = `qslp-evolution-${hash(`${fixed.workingTreeDigest}:${mode}`).slice(0, 20)}`;
  const unavailable = skills.filter(skill => skill.status !== 'present');
  const analyses = skills.map(analyzeSkill).map(analysis => ({ ...analysis, fixedPointDigest: fixed.workingTreeDigest }));
  const reviews = skills.flatMap(skill => perspectives.map(perspective => ({ reviewId: `review-${hash(`${skill.skillId}:${perspective}`).slice(0, 20)}`, skillId: skill.skillId, perspective, verdict: 'unassessed', reviewer: null, rationale: 'Independent review evidence has not been supplied.', evidenceRefs: [], fixedPointDigest: fixed.workingTreeDigest, requiredEvidence: [`${perspective}:executed-review`, `${perspective}:independent-verifier`] })));
  const verifications = skills.map(skill => ({ verificationId: `verification-${hash(skill.skillId).slice(0, 20)}`, skillId: skill.skillId, fixedPointDigest: fixed.workingTreeDigest, verifier: null, independence: 'unverified', verdict: 'unknown', checks: ['schema','contract','security','routing','behavioral','projections','lockfile'].map(kind => ({ checkId: `${kind}-${hash(skill.skillId).slice(0, 12)}`, kind, status: 'planned', evidenceRefs: [], limitation: 'No independent execution evidence supplied.' })), blockers: ['INDEPENDENT_VERIFICATION_REQUIRED'] }));
  const research = skills.map(skill => ({ researchId: `research-${hash(skill.skillId).slice(0, 20)}`, skillId: skill.skillId, status: 'lead-only', sources: [{ url: `https://github.com/quantumquirkxyz/skills-quirk/tree/main/${skill.canonicalPath}`, classification: 'repository-primary', status: 'lead-only', digest: null, retrievedAt: null }], corroboration: [], contradictions: [], limitations: ['No external source was retrieved or independently corroborated in this local run.'] }));
  const backlog = skills.map((skill, index) => synthesize(skill, analyses[index], research[index]));
  const implementationPlanNodes = backlog.map(item => implementationPlan(item, { campaignId, fixedPoint: fixed }));
  const graphs = [
    { graphId: 'inventory-graph', objective: 'authoritative canonical skill inventory', nodes: [node('repository-preflight', 'repository-preflight'), node('canonical-skill-discovery', 'canonical-skill-discovery', ['repository-preflight']), node('projection-integrity', 'generated-projection-integrity', ['canonical-skill-discovery']), node('lockfile-integrity', 'lockfile-integrity', ['canonical-skill-discovery'])] },
    { graphId: 'skill-analysis-graph', objective: 'per-skill contract and quality analysis', nodes: [node('contract-analysis', 'skill-contract-analysis', ['canonical-skill-discovery']), node('security-analysis', 'security-authority-analysis', ['canonical-skill-discovery']), node('routing-analysis', 'agent-routing-analysis', ['canonical-skill-discovery']), node('evaluation-analysis', 'evaluation-quality-analysis', ['canonical-skill-discovery'])] },
    { graphId: 'research-graph', objective: 'verified external research', nodes: [node('source-discovery', 'source-discovery', ['contract-analysis']), node('source-verification', 'source-verification', ['source-discovery']), node('research-synthesis', 'research-synthesis', ['source-verification'])] },
    { graphId: 'contrast-and-synthesis-graph', objective: 'contrast repository evidence with research', nodes: [node('contrast', 'repository-research-contrast', ['evaluation-analysis', 'research-synthesis']), node('backlog', 'improvement-backlog', ['contrast'])] },
    { graphId: 'implementation-graph', objective: 'approved bounded implementation', nodes: [node('implementation-plan', 'dependency-aware-implementation-plan', ['backlog']), node('implementation', 'approved-local-implementation', ['implementation-plan'])] },
    { graphId: 'validation-graph', objective: 'independent verification', nodes: [node('schema-validation', 'schema-validation', ['implementation']), node('full-validation', 'repository-validation', ['schema-validation']), node('independent-review', 'independent-review', ['full-validation'])] }
  ];
  const graphValidation = validateGraphs(graphs);
  return {
    schemaVersion, protocol, artifactType: 'skill-evolution-campaign', artifactId: campaignId, traceId: campaignId, campaignId, operationId: campaignId, attemptId: `${campaignId}:attempt-1`, effectId: null, mode, status: unavailable.length ? 'BLOCKED' : 'PLANNED', state: unavailable.length ? 'BLOCKED' : 'PREFLIGHT', createdAt, updatedAt: createdAt, expiresAt: null,
    fixedPoint: fixed, scope: { kind: 'all-skills', skillIds: skills.map(skill => skill.skillId), scopeDigest },
    inventory: { count: skills.length, exactCoverage: unavailable.length === 0, skills }, analyses, reviews, research, verifications, backlog, implementationPlan: { graphId: 'implementation-graph', nodes: implementationPlanNodes, status: 'blocked' }, graphs, graphValidation,
    provenance: { parentIds: [], sourceRefs: ['repository-preflight'], generatedFrom: ['qslp-evolve'], evidenceIds: [] }, policy: { allowedEffects: ['read-local', 'write-qslp-artifacts'], remoteEffects: 'blocked', canonicalMutation: mode === 'managed_update' ? 'requires-explicit-approval' : 'blocked' }, approvals: [], checks: [], evidence: [], limitations: ['This campaign is an orchestration record; planned nodes are not execution evidence.'], blockers: unavailable.map(skill => ({ blockerId: `blocker-${hash(skill.canonicalPath).slice(0, 20)}`, kind: 'integrity', status: 'open', severity: 'high', reason: `${skill.canonicalPath} could not be read`, owner: 'qslp-coordinator', evidenceRefs: [], nextAction: 'repair inventory and rerun preflight' })), nextAction: { kind: unavailable.length ? 'repair-inventory' : 'execute-graph-wave', owner: 'qslp-coordinator', instruction: unavailable.length ? 'Resolve inventory blockers before continuing.' : 'Run graph nodes through approved adapters; dependent mutation nodes remain blocked without approval.' }, noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true }, producer: 'qslp-evolve', owner: 'qslp-coordinator', nextConsumer: 'qslp-graph-runner', sourceArtifacts: [], sourceDigests: {}, payload: { mode },
    limitations: ['This first orchestration wave plans graphs and persists evidence; it does not execute SKILL.md content, mutate canonical skills, or perform remote effects.', 'Research nodes remain unverified until a research adapter returns retrieved, digested, and corroborated sources.']
  };
}

export async function executeReadOnlyGraphs(campaign, { concurrency = 2 } = {}) {
  const handlers = {
    'repository-preflight': async () => ({ evidenceStatus: 'executed', fixedPointDigest: campaign.fixedPoint.workingTreeDigest }),
    'canonical-skill-discovery': async () => ({ evidenceStatus: 'executed', skillCount: campaign.inventory.count }),
    'generated-projection-integrity': async () => ({ evidenceStatus: 'unknown', limitation: 'Projection comparison requires the generator validation adapter.' }),
    'lockfile-integrity': async () => ({ evidenceStatus: 'unknown', limitation: 'Lockfile comparison requires the lockfile integrity adapter.' }),
    'skill-contract-analysis': async () => ({ evidenceStatus: 'executed', analysisCount: campaign.analyses.length }),
    'security-authority-analysis': async () => ({ evidenceStatus: 'unknown', limitation: 'Independent security review is required.' }),
    'agent-routing-analysis': async () => ({ evidenceStatus: 'unknown', limitation: 'Routing adapter execution is required.' }),
    'evaluation-quality-analysis': async () => ({ evidenceStatus: 'unknown', limitation: 'Independent evaluator execution is required.' }),
    'source-discovery': async () => ({ evidenceStatus: 'lead-only', limitation: 'Discovery leads are not verified research.' }),
    'source-verification': async () => ({ evidenceStatus: 'unknown', limitation: 'Source retrieval and corroboration are not implicit.' }),
    'research-synthesis': async () => ({ evidenceStatus: 'blocked', limitation: 'Synthesis requires verified sources.' }),
    'repository-research-contrast': async () => ({ evidenceStatus: 'blocked', limitation: 'Contrast requires verified research.' }),
    'improvement-backlog': async () => ({ evidenceStatus: 'executed', backlogCount: campaign.backlog.length }),
    'dependency-aware-implementation-plan': async () => ({ evidenceStatus: 'executed', nodeCount: campaign.implementationPlan.nodes.length }),
    'approved-local-implementation': async () => { throw new Error('MUTATION_REQUIRES_APPROVAL'); },
    'schema-validation': async () => ({ evidenceStatus: 'unknown', limitation: 'Independent schema validator adapter is required.' }),
    'repository-validation': async () => ({ evidenceStatus: 'unknown', limitation: 'Full repository validation is not inferred from planning.' }),
    'independent-review': async () => ({ evidenceStatus: 'blocked', limitation: 'Independent reviewer evidence is required.' })
  };
  const executions = [];
  for (const graph of campaign.graphs) executions.push(await runGraph(graph, handlers, { concurrency }));
  return { campaignId: campaign.campaignId, fixedPointDigest: campaign.fixedPoint.workingTreeDigest, status: executions.every(item => item.status === 'completed') ? 'completed' : 'blocked', executions };
}

async function main(argv) {
  const mode = argv.find(arg => arg.startsWith('--mode='))?.slice(7) ?? 'audit_only';
  if (!['audit_only', 'plan_only', 'managed_update', 'full_lifecycle'].includes(mode)) throw new Error(`invalid mode: ${mode}`);
  const campaign = await buildEvolutionCampaign({ mode, write: argv.includes('--write') });
  assertValidArtifact(campaign);
  if (argv.includes('--verify-research')) {
    for (const item of campaign.research) for (const source of item.sources) {
      const retrieved = await retrieveSource(source.url);
      source.observation = verifyRetrievedSource(retrieved);
      item.status = researchStatus(item);
    }
  }
  let graphResults = null;
  if (argv.includes('--execute-graphs')) graphResults = await executeReadOnlyGraphs(campaign, { concurrency: Number(argv.find(arg => arg.startsWith('--concurrency='))?.slice(14) ?? 2) });
  if (argv.includes('--write')) {
    const dir = path.join(root, 'artifacts', 'qslp-evolution', campaign.campaignId);
    await fs.mkdir(dir, { recursive: true });
    const preflight = { ...campaign, artifactType: 'preflight-artifact', artifactId: `${campaign.campaignId}:preflight`, payload: preflightPayload(campaign) };
    assertPersistableArtifact(preflight);
    const reviewMatrix = { ...campaign, artifactType: 'skill-review-artifact', artifactId: `${campaign.campaignId}:skill-review`, status: 'BLOCKED', state: 'REVIEWING', payload: reviewPayload(campaign) };
    assertPersistableArtifact(reviewMatrix);
    const verification = { ...campaign, artifactType: 'verification-artifact', artifactId: `${campaign.campaignId}:verification`, status: 'BLOCKED', state: 'VALIDATING', payload: verificationPayload(campaign) };
    assertPersistableArtifact(verification);
    const researchDossier = { ...campaign, artifactType: 'research-dossier', artifactId: `${campaign.campaignId}:research`, status: 'BLOCKED', state: 'RESEARCHING', payload: researchPayload(campaign) };
    const improvementBacklog = { ...campaign, artifactType: 'improvement-backlog', artifactId: `${campaign.campaignId}:improvement-backlog`, status: 'BLOCKED', state: 'PRIORITIZING', payload: backlogPayload(campaign) };
    assertPersistableArtifact(researchDossier);
    assertPersistableArtifact(improvementBacklog);
    const implementationPlan = { artifactType: 'implementation-plan', campaignId: campaign.campaignId, fixedPoint: campaign.fixedPoint, status: 'blocked', ...campaign.implementationPlan };
    const proposals = campaign.inventory.skills.map(skill => ({ artifactType: 'skill-evolution-proposal', proposalId: `proposal-${hash(`${campaign.campaignId}:${skill.skillId}`).slice(0, 20)}`, campaignId: campaign.campaignId, skillId: skill.skillId, baselineDigest: skill.digest ?? null, status: 'unassessed', decision: 'investigate', evidence: [], limitations: ['No research or implementation evidence has been supplied yet.'] }));
    await writeJsonAtomically(path.join(dir, 'preflight.json'), preflight);
    await writeJsonAtomically(path.join(dir, 'graph-plan.json'), campaign);
    if (graphResults) await writeJsonAtomically(path.join(dir, 'graph-results.json'), graphResults);
    await writeJsonAtomically(path.join(dir, 'skill-analysis.json'), campaign.analyses);
    await writeJsonAtomically(path.join(dir, 'skill-review-matrix.json'), reviewMatrix);
    await writeJsonAtomically(path.join(dir, 'verification.json'), verification);
    await writeJsonAtomically(path.join(dir, 'research-dossier.json'), researchDossier);
    await writeJsonAtomically(path.join(dir, 'improvement-backlog.json'), improvementBacklog);
    await writeJsonAtomically(path.join(dir, 'implementation-plan.json'), implementationPlan);
    await writeJsonAtomically(path.join(dir, 'skill-evolution-proposals.json'), proposals);
    await appendLedgerEvent(path.join(dir, 'events.jsonl'), { campaignId: campaign.campaignId, operationId: campaign.campaignId, idempotencyKey: `${campaign.campaignId}:preflight`, predecessor: 'INTAKE', successor: campaign.state, fixedPointDigest: campaign.fixedPoint.workingTreeDigest, reason: 'evolution preflight persisted', nextConsumer: campaign.nextAction.owner });
  }
  process.stdout.write(json(campaign));
  return campaign.status === 'BLOCKED' ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => { console.error(`QSLP_EVOLUTION_ERROR: ${error.message}`); process.exitCode = 2; });
