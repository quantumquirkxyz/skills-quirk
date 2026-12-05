import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeSkillPlan, invocationHandoff, loopVerdict } from '../scripts/qslp-autopilot.mjs';

const fixedPoint = { workingTreeDigest: `sha256:${'a'.repeat(64)}`, policyDigest: `sha256:${'b'.repeat(64)}` };
const inventory = { payload: { scope: { kind: 'all-skills', skillIds: ['alpha', 'beta'], scopeDigest: `sha256:${'c'.repeat(64)}` }, skills: [{ skillId: 'alpha' }, { skillId: 'beta' }] } };
const campaign = { campaignId: 'qslp-test-composition', fixedPoint };

test('composition is typed, handoff-only, and runtime agnostic', () => {
  const plan = composeSkillPlan({ campaign, inventory, capabilities: [{ skillId: 'alpha', capability: 'review', adapterId: 'adapter-a' }], adapters: [{ adapterId: 'adapter-a', runtime: null }], limits: { maxDepth: 3, maxRetries: 1 } });
  assert.equal(plan.status, 'READY');
  assert.equal(plan.plan.execution, 'handoff-only');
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

test('unknown attempt outcome cannot be retried implicitly', () => {
  const plan = composeSkillPlan({ campaign, inventory, capabilities: [{ skillId: 'alpha', capability: 'review', adapterId: 'adapter-a' }] });
  const verdict = loopVerdict(plan, [{ attemptId: 'attempt-1', status: 'unknown' }]);
  assert.equal(verdict.status, 'OUTCOME_UNKNOWN');
  assert.equal(verdict.termination, 'reconcile-before-retry');
});
