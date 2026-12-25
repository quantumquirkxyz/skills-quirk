import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executeReviewFixLoop } from '../scripts/review-fix-loop-executor.mjs';

const scratch = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'review-loop-')), 'ledger.jsonl');
const clean = fixedPoint => ({ status:'clean', findings:[], fixedPoint });
const findings = (fixedPoint, id = 'finding-1') => ({ status:'findings', findings:[{ id, severity:'high' }], fixedPoint });
const common = (ledgerPath, overrides = {}) => ({
  ledgerPath, planReviewFixes: async () => ({ status:'planned' }),
  implementReviewFixes: async ({ round }) => ({ status:'completed', fixedPoint:`fp-${round}` }),
  publishFix: async () => ({ status:'published' }), reReview: async ({ round }) => clean(`fp-${round}`),
  ...overrides,
});

test('clean first review transitions directly to approval', async () => {
  const ledgerPath = scratch();
  const result = await executeReviewFixLoop({ ...common(ledgerPath), review:async () => clean('fp-0') });
  assert.equal(result.status, 'approval');
  assert.match(fs.readFileSync(ledgerPath, 'utf8'), /"event":"approval"/);
});

test('findings execute plan, implement, publish-fix, and re-review', async () => {
  const calls = [];
  const result = await executeReviewFixLoop({ ...common(scratch(), {
    planReviewFixes:async () => { calls.push('plan'); return { status:'planned' }; },
    implementReviewFixes:async () => { calls.push('implement'); return { status:'completed', fixedPoint:'fp-1' }; },
    publishFix:async () => { calls.push('publish'); return { status:'published' }; },
    reReview:async () => { calls.push('re-review'); return clean('fp-1'); },
  }), review:async () => { calls.push('review'); return findings('fp-0'); } });
  assert.equal(result.status, 'approval');
  assert.deepEqual(calls, ['review','plan','implement','publish','re-review']);
});

test('clean re-review reaches approval and findings after re-review re-enter the loop', async () => {
  let reviews = 0; let rounds = 0;
  const result = await executeReviewFixLoop({ ...common(scratch(), {
    implementReviewFixes:async () => ({ status:'completed', fixedPoint:`fp-${++rounds}` }),
    reReview:async () => reviews++ === 0 ? findings('fp-1', 'finding-2') : clean('fp-2'),
  }), review:async () => findings('fp-0') });
  assert.equal(result.status, 'approval');
  assert.equal(result.state.round, 2);
});

test('maximum rounds, repeated findings, and stale fixed points escalate', async () => {
  const exhausted = await executeReviewFixLoop({ ...common(scratch(), { reReview:async () => findings('fp-1') }), review:async () => findings('fp-0'), budget:{ maxRounds:1 } });
  assert.equal(exhausted.status, 'human-escalation');
  assert.match(exhausted.reason, /repeated unchanged|exhausted/);
  const stale = await executeReviewFixLoop({ ...common(scratch(), { implementReviewFixes:async () => ({ status:'completed', fixedPoint:'fp-0' }) }), review:async () => findings('fp-0') });
  assert.match(stale.reason, /stale fixed point/);
});

test('invalid handoff, unknown remote outcome, and consecutive failures escalate', async () => {
  const invalid = await executeReviewFixLoop({ ...common(scratch()), review:async () => ({ status:'clean' }) });
  assert.match(invalid.reason, /invalid review handoff/);
  const unknown = await executeReviewFixLoop({ ...common(scratch(), { publishFix:async () => ({ status:'outcome-unknown' }) }), review:async () => findings('fp-0') });
  assert.match(unknown.reason, /unknown remote outcome/);
  const failed = await executeReviewFixLoop({ ...common(scratch(), { planReviewFixes:async () => { throw new Error('nope'); } }), review:async () => findings('fp-0'), budget:{ maxConsecutiveFailures:1 } });
  assert.match(failed.reason, /consecutive failures/);
});
