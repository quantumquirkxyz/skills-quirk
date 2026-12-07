import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEvolutionCampaign } from '../scripts/qslp-evolve.mjs';

test('evolution campaign builds bounded dynamic graphs from the canonical inventory', async () => {
  const campaign = await buildEvolutionCampaign({ mode: 'audit_only' });
  assert.equal(campaign.protocol, 'QSLP');
  assert.equal(campaign.mode, 'audit_only');
  assert.ok(campaign.inventory.count > 250);
  assert.equal(campaign.inventory.skills.length, campaign.inventory.count);
  assert.equal(campaign.analyses.length, campaign.inventory.count);
  assert.ok(campaign.analyses.every(analysis => analysis.fixedPointDigest === campaign.fixedPoint.workingTreeDigest));
  assert.ok(campaign.analyses.some(analysis => analysis.status === 'unknown' || analysis.status === 'verified'));
  assert.equal(campaign.research.length, campaign.inventory.count);
  assert.ok(campaign.research.every(item => item.status === 'lead-only'));
  assert.equal(campaign.backlog.length, campaign.inventory.count);
  assert.ok(campaign.backlog.every(item => item.decision === 'investigate' && item.status === 'blocked'));
  assert.equal(campaign.implementationPlan.nodes.length, campaign.inventory.count);
  assert.ok(campaign.implementationPlan.nodes.every(node => node.status === 'blocked' && node.approvalRequired === true && node.rollback.required === true));
  assert.ok(campaign.fixedPoint.inputs.length > campaign.inventory.count);
  assert.deepEqual(campaign.graphs.map(graph => graph.graphId), ['inventory-graph', 'skill-analysis-graph', 'research-graph', 'contrast-and-synthesis-graph', 'implementation-graph', 'validation-graph']);
  assert.ok(campaign.graphs.flatMap(graph => graph.nodes).every(node => node.limits.maxAttempts === 1));
  assert.equal(campaign.policy.remoteEffects, 'blocked');
});

test('managed update mode still blocks remote effects until explicit approval', async () => {
  const campaign = await buildEvolutionCampaign({ mode: 'managed_update' });
  assert.equal(campaign.policy.remoteEffects, 'blocked');
  assert.equal(campaign.policy.canonicalMutation, 'requires-explicit-approval');
  assert.ok(['execute-graph-wave', 'repair-inventory'].includes(campaign.nextAction.kind));
});
