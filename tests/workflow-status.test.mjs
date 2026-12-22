import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWorkflowStatus, WORKFLOW_STATUSES } from '../.agents/skills/platform/workflow-status.mjs';

test('normative workflow statuses and legacy imports', () => {
  assert.ok(WORKFLOW_STATUSES.includes('awaiting-approval'));
  assert.equal(normalizeWorkflowStatus('completed'), 'succeeded');
  assert.equal(normalizeWorkflowStatus('needs_approval'), 'awaiting-approval');
  assert.equal(normalizeWorkflowStatus('unknown'), 'audit-incomplete');
  assert.throws(() => normalizeWorkflowStatus('unknown', { strict: true }), /unknown workflow status/);
});
