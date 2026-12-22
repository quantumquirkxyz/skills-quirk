import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalizeWorkflowStatus, WORKFLOW_STATUSES } from '../.agents/skills/platform/workflow-status.mjs';

test('normative workflow statuses and legacy imports', () => {
  assert.ok(WORKFLOW_STATUSES.includes('awaiting-approval'));
  assert.equal(normalizeWorkflowStatus('completed'), 'succeeded');
  assert.equal(normalizeWorkflowStatus('needs_approval'), 'awaiting-approval');
  assert.equal(normalizeWorkflowStatus('unknown'), 'audit-incomplete');
  assert.throws(() => normalizeWorkflowStatus('unknown', { strict: true }), /unknown workflow status/);
});

test('workflow-status schema matches the normative producer enum', () => {
  const schema = JSON.parse(fs.readFileSync(new URL('../schemas/software-engineering/workflow-status.schema.json', import.meta.url)));
  assert.deepEqual(schema.$defs.status.enum, WORKFLOW_STATUSES);
  for (const legacy of ['discovered', 'authorized', 'needs_approval', 'validating', 'review', 'completed', 'retryable_failed']) {
    assert.ok(!WORKFLOW_STATUSES.includes(legacy), `${legacy} must remain import-only`);
  }
});
