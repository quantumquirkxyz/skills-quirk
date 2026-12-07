import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { runEvolutionLoop } from '../scripts/qslp-evolution-loop.mjs';

test('evolution loop returns a typed bounded verdict and ledger', async () => {
  const result = await runEvolutionLoop({ loopId: 'test-loop', ledgerPath: path.join(os.tmpdir(), `qslp-loop-${Date.now()}.jsonl`), steps: (async function* () { yield { action: 'inspect', args: { skill: 'x' }, result: { status: 'ok' } }; })() });
  assert.equal(result.exitStatus, 'completed');
  assert.equal(typeof result.budgetSpent.steps, 'number');
  assert.ok(Array.isArray(result.nudges));
});

test('evolution loop blocks repeated unchanged work', async () => {
  const result = await runEvolutionLoop({ loopId: 'repeat-loop', ledgerPath: path.join(os.tmpdir(), `qslp-loop-${Date.now()}-repeat.jsonl`), budget: { repeatThreshold: 2, stepLimit: 5 }, steps: (async function* () { while (true) yield { action: 'same', args: {}, result: { status: 'same' } }; })() });
  assert.equal(result.exitStatus, 'repeated-action');
});
