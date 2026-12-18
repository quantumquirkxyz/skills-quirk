import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { buildEvolutionCampaign, validateGraphs, reviewVerdict, researchStatus, reviewPayload } from '../scripts/qslp-evolve.mjs';

test('review scaffolds cannot become pass without reviewer evidence and signoff', () => {
  assert.equal(reviewVerdict({ verdict: 'passed', reviewer: null, rationale: 'x', evidenceRefs: ['e'] }), 'unassessed');
  assert.equal(reviewVerdict({ verdict: 'not_applicable', reviewer: 'r', rationale: 'x', evidenceRefs: ['e'] }), 'unassessed');
  assert.equal(reviewVerdict({ verdict: 'passed', reviewer: 'r', rationale: 'x', evidenceRefs: ['e'] }), 'passed');
});
test('research remains lead-only until two verified sources are corroborated', () => {
  const source = { observation: { status: 'verified', digest: 'sha256:x' } };
  assert.equal(researchStatus({ sources: [source, source], corroboration: [] }), 'lead-only');
  assert.equal(researchStatus({ sources: [source, source], corroboration: ['c'] }), 'verified');
});

test('persisted review rows match the normative QSLP review schema', async () => {
  const campaign = await buildEvolutionCampaign({ mode: 'audit_only' });
  const payload = reviewPayload(campaign);
  assert.equal(payload.reviews.length, campaign.reviews.length);
  assert.ok(payload.reviews.every(review => review.verdict === 'not-reviewed'));
  assert.ok(payload.reviews.every(review => review.reviewedAt === campaign.createdAt));
  assert.ok(payload.reviews.every(review => Array.isArray(review.findings) && Array.isArray(review.evidenceRefs)));
  assert.ok(payload.reviews.every(review => !Object.hasOwn(review, 'perspective')));
});

test('evolution campaign builds bounded dynamic graphs from the canonical inventory', async () => {
  const campaign = await buildEvolutionCampaign({ mode: 'audit_only' });
  const inventoryResult = spawnSync(process.execPath, ['scripts/qslp-autopilot.mjs', 'inventory', '--json'], { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  assert.equal(inventoryResult.status, 0, inventoryResult.stderr);
  const canonicalInventory = JSON.parse(inventoryResult.stdout);
  assert.equal(campaign.protocol, 'QSLP');
  assert.equal(campaign.mode, 'audit_only');
  assert.ok(campaign.inventory.count > 250);
  assert.equal(campaign.inventory.exactCoverage, true);
  assert.deepEqual(campaign.blockers, []);
  assert.ok(campaign.inventory.skills.every(skill => skill.status === 'present'));
  assert.deepEqual(
    campaign.inventory.skills.map(skill => skill.canonicalPath).sort(),
    canonicalInventory.payload.skills.map(skill => skill.canonicalPath).sort(),
  );
  assert.equal(campaign.inventory.skills.length, campaign.inventory.count);
  assert.equal(campaign.analyses.length, campaign.inventory.count);
  assert.ok(campaign.analyses.every(analysis => analysis.fixedPointDigest === campaign.fixedPoint.workingTreeDigest));
  assert.ok(campaign.analyses.some(analysis => analysis.status === 'unknown' || analysis.status === 'verified'));
  assert.equal(campaign.reviews.length, campaign.inventory.count * 12);
  assert.ok(campaign.reviews.every(review => review.verdict === 'unassessed' && review.reviewer === null));
  assert.equal(campaign.verifications.length, campaign.inventory.count);
  assert.ok(campaign.verifications.every(item => item.verdict === 'unknown' && item.independence === 'unverified'));
  assert.equal(campaign.research.length, campaign.inventory.count);
  assert.ok(campaign.research.every(item => item.status === 'lead-only'));
  assert.equal(campaign.backlog.length, campaign.inventory.count);
  assert.ok(campaign.backlog.every(item => item.decision === 'investigate' && item.status === 'blocked'));
  assert.equal(campaign.implementationPlan.nodes.length, campaign.inventory.count);
  assert.ok(campaign.implementationPlan.nodes.every(node => node.status === 'blocked' && node.approvalRequired === true && node.rollback.required === true));
  assert.ok(campaign.implementationPlan.nodes.every(node => node.fixedPointDigest === campaign.fixedPoint.workingTreeDigest));
  assert.ok(campaign.fixedPoint.inputs.length > campaign.inventory.count);
  assert.deepEqual(campaign.graphs.map(graph => graph.graphId), ['inventory-graph', 'skill-analysis-graph', 'research-graph', 'contrast-and-synthesis-graph', 'implementation-graph', 'validation-graph']);
  assert.ok(campaign.graphs.flatMap(graph => graph.nodes).every(node => node.limits.maxAttempts === 1));
  assert.equal(campaign.graphValidation.valid, true);
  assert.equal(campaign.policy.remoteEffects, 'blocked');
});

test('run-all hands the evolution plan the same fixed point as the parent campaign', () => {
  const result = spawnSync(process.execPath, ['scripts/qslp-autopilot.mjs', 'run-all', '--json'], { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  const campaign = JSON.parse(result.stdout);
  assert.equal(campaign.state, 'INTAKE');
  assert.equal(campaign.payload.evolution.status, 'PLANNED');
  assert.equal(campaign.payload.evolution.fixedPointDigest, campaign.fixedPoint.workingTreeDigest);
});

test('graph validation rejects missing dependencies and cycles', () => {
  const result = validateGraphs([{ graphId: 'bad', nodes: [{ nodeId: 'a', dependencies: ['missing'] }, { nodeId: 'b', dependencies: ['b'] }] }]);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes('missing')));
  assert.ok(result.errors.some(error => error.includes('cycle')));
});

test('managed update mode still blocks remote effects until explicit approval', async () => {
  const campaign = await buildEvolutionCampaign({ mode: 'managed_update' });
  assert.equal(campaign.policy.remoteEffects, 'blocked');
  assert.equal(campaign.policy.canonicalMutation, 'requires-explicit-approval');
  assert.ok(['execute-graph-wave', 'repair-inventory'].includes(campaign.nextAction.kind));
});
