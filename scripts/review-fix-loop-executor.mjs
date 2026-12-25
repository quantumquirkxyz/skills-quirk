import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_BUDGET = {
  maxRounds: 3,
  maxConsecutiveFailures: 2,
  stepLimit: 9,
  costLimit: 9,
  wallTimeLimitMs: 7_200_000,
  repeatThreshold: 2,
};

function failure(reason, ledger, state) {
  return { status: 'human-escalation', reason, ledger, state };
}

function appendLedger(file, entry) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ ...entry, recordedAt: new Date().toISOString() })}\n`);
}

function validReview(value) {
  return value && typeof value === 'object' &&
    ['clean', 'findings'].includes(value.status) &&
    Array.isArray(value.findings) && typeof value.fixedPoint === 'string' && value.fixedPoint.length > 0;
}

function validateStep(value, name) {
  if (!value || typeof value !== 'object') throw new Error(`${name} returned an invalid handoff`);
  if (value.status === 'outcome-unknown') return value;
  if (value.status === 'failed') throw new Error(`${name} failed`);
  if (value.status === 'stale') throw new Error(`${name} returned a stale fixed point`);
  return value;
}

/** Execute the review/fix state machine, including durable evidence and budgets. */
export async function executeReviewFixLoop({
  review,
  planReviewFixes,
  implementReviewFixes,
  publishFix,
  reReview,
  ledgerPath = '.scratch/review-fix-loop.jsonl',
  budget = {},
  signal,
  now = () => Date.now(),
} = {}) {
  for (const [name, handler] of Object.entries({ review, planReviewFixes, implementReviewFixes, publishFix, reReview })) {
    if (typeof handler !== 'function') throw new Error(`missing review/fix handler: ${name}`);
  }
  const limits = { ...DEFAULT_BUDGET, ...budget };
  const started = now();
  const ledger = [];
  const state = { phase: 'review', round: 0, consecutiveFailures: 0, steps: 0, cost: 0, fixedPoint: null, findings: [] };
  const record = (event, payload = {}) => {
    const entry = { event, round: state.round, ...payload };
    ledger.push(entry); appendLedger(ledgerPath, entry);
  };
  const runStep = async (name, handler, input) => {
    if (signal?.aborted) return { status: 'human-escalation', reason: 'cancelled' };
    if (state.steps >= limits.stepLimit) return { status: 'human-escalation', reason: 'step budget exhausted' };
    if (state.cost >= limits.costLimit) return { status: 'human-escalation', reason: 'cost budget exhausted' };
    if (now() - started > limits.wallTimeLimitMs) return { status: 'human-escalation', reason: 'wall-time budget exhausted' };
    state.steps += 1; state.cost += Number(input?.cost ?? 1);
    try {
      const output = validateStep(await handler(input), name);
      record(name, { status: output.status, fixedPoint: output.fixedPoint ?? null });
      if (output.status === 'outcome-unknown') return failure('unknown remote outcome; reconcile before retry', ledger, state);
      state.consecutiveFailures = 0;
      return output;
    } catch (error) {
      state.consecutiveFailures += 1;
      record(name, { status: 'failed', reason: error.message });
      if (state.consecutiveFailures >= limits.maxConsecutiveFailures) return failure('maximum consecutive failures exhausted', ledger, state);
      return { status: 'failed', reason: error.message };
    }
  };

  let current = await runStep('review', review, { round: 0, phase: 'review' });
  if (current.status === 'human-escalation') return current;
  if (!validReview(current)) return failure('invalid review handoff', ledger, state);
  state.fixedPoint = current.fixedPoint; state.findings = current.findings;
  if (current.status === 'clean') {
    state.phase = 'approval'; record('approval', { status: 'ready' });
    return { status: 'approval', reason: 'review clean', ledger, state };
  }

  const seenFindings = new Set();
  while (current.status === 'findings') {
    const findingKey = JSON.stringify(current.findings);
    if (seenFindings.has(findingKey)) return failure('repeated unchanged findings', ledger, state);
    seenFindings.add(findingKey);
    if (state.round >= limits.maxRounds) return failure('maximum review/fix rounds exhausted', ledger, state);
    state.round += 1;
    const plan = await runStep('plan-review-fixes', planReviewFixes, { round: state.round, review: current });
    if (plan.status === 'human-escalation') return plan;
    if (plan.status !== 'planned' && plan.status !== 'completed') return failure('invalid plan-review-fixes handoff', ledger, state);
    const implementation = await runStep('implement-review-fixes', implementReviewFixes, { round: state.round, plan, fixedPoint: state.fixedPoint });
    if (implementation.status === 'human-escalation') return implementation;
    if (!implementation.fixedPoint || implementation.fixedPoint === state.fixedPoint) return failure('stale fixed point after implement-review-fixes', ledger, state);
    state.fixedPoint = implementation.fixedPoint;
    const publication = await runStep('publish-fix', publishFix, { round: state.round, implementation, fixedPoint: state.fixedPoint });
    if (publication.status === 'human-escalation') return publication;
    if (publication.status !== 'published' && publication.status !== 'completed') return failure('invalid publish-fix handoff', ledger, state);
    current = await runStep('re-review', reReview, { round: state.round, publication, fixedPoint: state.fixedPoint });
    if (current.status === 'human-escalation') return current;
    if (!validReview(current)) return failure('invalid re-review handoff', ledger, state);
    if (current.fixedPoint !== state.fixedPoint) return failure('re-review fixed point mismatch', ledger, state);
    state.findings = current.findings;
    if (current.status === 'clean') {
      state.phase = 'approval'; record('approval', { status: 'ready', round: state.round });
      return { status: 'approval', reason: 're-review clean', ledger, state };
    }
  }
  return failure('review/fix loop terminated without approval', ledger, state);
}

export const runReviewFixLoop = executeReviewFixLoop;
