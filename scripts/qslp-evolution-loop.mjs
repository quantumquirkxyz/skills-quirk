import path from 'node:path';
import { runLoop } from '../.agents/skills/platform/loop-runner.mjs';

export async function runEvolutionLoop({ loopId, steps, ledgerPath, budget = {} } = {}) {
  const declared = { stepLimit: 8, costLimit: 8, wallTimeLimitMs: 300000, maxConsecutiveFormatErrors: 3, repeatThreshold: 3, repeatWindow: 12, pingPongWindow: 12, ...budget };
  return runLoop({ loopId, steps, ledgerPath: ledgerPath ?? path.join('.scratch', `qslp-${loopId}-loop.jsonl`), budget: declared });
}
