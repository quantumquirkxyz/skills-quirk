import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeSkillPlan, createResearchHandoff, executeSkillPlan, invocationHandoff, loopVerdict } from '../scripts/qslp-autopilot.mjs';

const fixedPoint = { workingTreeDigest: `sha256:${'a'.repeat(64)}`, policyDigest: `sha256:${'b'.repeat(64)}` };
const inventory = { payload: { scope: { kind: 'all-skills', skillIds: ['alpha', 'beta'], scopeDigest: `sha256:${'c'.repeat(64)}` }, skills: [{ skillId: 'alpha' }, { skillId: 'beta' }] } };
const campaign = { campaignId: 'qslp-test-composition', fixedPoint };

test('composition is typed, adapter-bound, and runtime agnostic', () => {
  const plan = composeSkillPlan({ campaign, inventory, capabilities: [{ skillId: 'alpha', capability: 'review', adapterId: 'adapter-a' }], adapters: [{ adapterId: 'adapter-a', runtime: null }], limits: { maxDepth: 3, maxRetries: 1 } });
  assert.equal(plan.status, 'READY');
  assert.equal(plan.plan.execution, 'adapter-execution');
  assert.equal(plan.plan.skillContentExecution, 'forbidden');
  assert.equal(plan.plan.adapters[0].runtime, null);
  const handoff = invocationHandoff(plan);
  assert.ok(handoff.forbiddenActions.includes('execute-skill-md'));
  assert.equal(handoff.immutablePlanDigest.startsWith('sha256:'), true);
  assert.equal(loopVerdict(plan).termination, 'await-handoff');
});

test('missing adapter and unknown skill fail closed', () => {
  const plan = composeSkillPlan({ campaign, inventory, capabilities: [{ skillId: 'missing', capability: 'x' }], limits: { maxDepth: 3, maxRetries: 0 } });
  assert.equal(plan.status, 'BLOCKED');
  assert.ok(plan.blockers.some(blocker => blocker.code === 'CAPABILITY_UNKNOWN'));
  assert.ok(plan.blockers.some(blocker => blocker.code === 'ADAPTER_UNAVAILABLE'));
  assert.equal(invocationHandoff(plan).status, 'BLOCKED');
  assert.equal(loopVerdict(plan).termination, 'fail-closed');
});

test('cycles are rejected before handoff', () => {
  const plan = composeSkillPlan({ campaign, inventory, capabilities: [{ skillId: 'alpha', capability: 'a', adapterId: 'a', dependsOn: ['beta'] }, { skillId: 'beta', capability: 'b', adapterId: 'b', dependsOn: ['alpha'] }] });
  assert.equal(plan.status, 'BLOCKED');
  assert.ok(plan.blockers.some(blocker => blocker.code === 'GRAPH_CYCLE'));
});

test('adapter execution follows DAG order without reading skill content', async () => {
  const calls = [];
  const plan = composeSkillPlan({ campaign, inventory, capabilities: [
    { skillId: 'beta', capability: 'b', adapterId: 'adapter-b', dependsOn: ['alpha'] },
    { skillId: 'alpha', capability: 'a', adapterId: 'adapter-a' },
  ], adapters: [{ adapterId: 'adapter-a' }, { adapterId: 'adapter-b' }], limits: { maxDepth: 4, timeoutMs: 1000 } });
  const result = await executeSkillPlan(plan, { adapters: {
    'adapter-a': { execute: async node => { calls.push(node.skillId); return { status: 'completed' }; } },
    'adapter-b': { execute: async node => { calls.push(node.skillId); return { status: 'completed' }; } },
  } });
  assert.equal(result.verdict.status, 'COMPLETED');
  assert.deepEqual(calls, ['alpha', 'beta']);
});

test('adapter failure yields outcome-unknown and cancellation is bounded', async () => {
  const plan = composeSkillPlan({ campaign, inventory, capabilities: [{ skillId: 'alpha', capability: 'review', adapterId: 'adapter-a' }], adapters: [{ adapterId: 'adapter-a' }] });
  const failed = await executeSkillPlan(plan, { adapters: { 'adapter-a': { execute: async () => ({ status: 'unknown' }) } } });
  assert.equal(failed.verdict.status, 'OUTCOME_UNKNOWN');
  const controller = new AbortController(); controller.abort();
  const cancelled = await executeSkillPlan(plan, { signal: controller.signal, adapters: { 'adapter-a': { execute: async () => ({ status: 'completed' }) } } });
  assert.equal(cancelled.exitStatus, 'cancelled');
  assert.equal(cancelled.verdict.status, 'ABORTED');
});

test('stepLimit is separate from maxDepth and research handoffs require a source artifact', () => {
  const plan = composeSkillPlan({ campaign, inventory, capabilities: [{ skillId: 'alpha', capability: 'review', adapterId: 'adapter-a' }], limits: { maxDepth: 1, stepLimit: 1, maxRetries: 0 } });
  assert.equal(plan.limits.maxDepth, 1);
  assert.equal(plan.limits.stepLimit, 1);
  assert.throws(() => createResearchHandoff({ campaignId: campaign.campaignId, fixedPoint }), /sourceArtifact is required/);
  const handoff = createResearchHandoff({ campaignId: campaign.campaignId, fixedPoint, sourceArtifact: 'research-dossier-test', leads: ['https://example.test'] });
  assert.equal(handoff.sourceArtifact, 'research-dossier-test');
  assert.equal(handoff.status, 'BLOCKED');
});

test('unknown attempt outcome cannot be retried implicitly', () => {
  const plan = composeSkillPlan({ campaign, inventory, capabilities: [{ skillId: 'alpha', capability: 'review', adapterId: 'adapter-a' }] });
  const verdict = loopVerdict(plan, [{ attemptId: 'attempt-1', status: 'unknown' }]);
  assert.equal(verdict.status, 'OUTCOME_UNKNOWN');
  assert.equal(verdict.termination, 'reconcile-before-retry');
});
