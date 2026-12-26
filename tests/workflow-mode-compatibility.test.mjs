import test from 'node:test';
import assert from 'node:assert/strict';
import { workflowModePolicy, workflowMode } from '../scripts/workflow-mode.mjs';
import { runGraph } from '../scripts/qslp-graph-runner.mjs';

test('conventional workflow is the default and experimental modes require explicit opt-in', () => {
  assert.equal(workflowMode(''), 'conventional');
  assert.equal(workflowModePolicy.defaultMode, 'conventional');
  assert.equal(workflowModePolicy.portfolioRequiresExplicitOptIn, true);
  assert.equal(workflowModePolicy.fleetRequiresExplicitOptIn, true);
});

test('experimental graphs are blocked unless explicitly opted in', async () => {
  const graph = { graphId: 'experimental', executionMode: 'experimental-opt-in', nodes: [{ nodeId: 'a', capability: 'a' }] };
  const blocked = await runGraph(graph, { a: async () => 'ok' });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.results[0].reason, 'EXPERIMENTAL_WORKFLOW_REQUIRES_OPT_IN');
  const previous = process.env.QUIRK_WORKFLOW_MODE;
  process.env.QUIRK_WORKFLOW_MODE = 'graph';
  const enabled = await runGraph(graph, { a: async () => 'ok' }, { optIn: true });
  if (previous === undefined) delete process.env.QUIRK_WORKFLOW_MODE;
  else process.env.QUIRK_WORKFLOW_MODE = previous;
  assert.equal(enabled.status, 'succeeded');
});

test('graph runner accepts workflowNode for explicit experimental graphs', async () => {
  const graph = { graphId: 'workflow-node', executionMode: 'experimental-opt-in', nodes: [{ nodeId: 'a', workflowNode: 'implement' }] };
  const previous = process.env.QUIRK_WORKFLOW_MODE;
  process.env.QUIRK_WORKFLOW_MODE = 'graph';
  const result = await runGraph(graph, { implement: async () => 'ok' }, { optIn: true });
  if (previous === undefined) delete process.env.QUIRK_WORKFLOW_MODE;
  else process.env.QUIRK_WORKFLOW_MODE = previous;
  assert.equal(result.status, 'succeeded');
});
