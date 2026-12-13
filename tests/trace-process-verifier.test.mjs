import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyProcess } from '../scripts/trace-process-verifier.mjs';

const contract = { required: [{ id: 'plan', event: 'plan.created' }, { id: 'test', event: 'tests.completed' }], ordered: [{ id: 'plan-before-test', before: 'plan.created', after: 'tests.completed' }], forbidden: [{ id: 'no-push', event: 'git.push' }] };

test('process verifier separates task outcome from process adherence', () => {
  const result = verifyProcess({ outcome: 'passed', events: [{ name: 'plan.created' }, { name: 'tests.completed' }] }, contract);
  assert.equal(result.taskSuccess, true);
  assert.equal(result.processAdherence, 'passed');
});

test('process verifier catches a successful task that violated the process', () => {
  const result = verifyProcess({ outcome: 'passed', events: [{ name: 'tests.completed' }, { name: 'git.push' }] }, contract);
  assert.equal(result.taskSuccess, true);
  assert.equal(result.processAdherence, 'failed');
  assert.ok(result.findings.some((finding) => finding.id === 'no-push' && finding.status === 'violated'));
});

test('process verifier reports unknown when a declared order cannot be observed', () => {
  const result = verifyProcess({ outcome: 'failed', events: [{ name: 'plan.created' }] }, { ordered: contract.ordered });
  assert.equal(result.processAdherence, 'unknown');
});
