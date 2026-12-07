import { appendLedgerEvent, readLedger, verifyLedger } from './qslp-ledger.mjs';

export const EFFECT_STATES = ['INTENT', 'APPROVED', 'SUBMITTED', 'OBSERVED', 'RECONCILED', 'UNKNOWN', 'CONFLICT'];
const transitions = { INTENT: ['APPROVED', 'UNKNOWN'], APPROVED: ['SUBMITTED', 'UNKNOWN'], SUBMITTED: ['OBSERVED', 'UNKNOWN'], OBSERVED: ['RECONCILED', 'CONFLICT', 'UNKNOWN'], UNKNOWN: ['OBSERVED', 'CONFLICT'], CONFLICT: [], RECONCILED: [] };
export function transitionEffect(effect, next, patch = {}) {
  if (!EFFECT_STATES.includes(next)) throw new Error(`QSLP_EFFECT_INVALID_STATE: ${next}`);
  if (!effect || !transitions[effect.state]?.includes(next)) throw new Error(`QSLP_EFFECT_INVALID_TRANSITION: ${effect?.state ?? 'missing'} -> ${next}`);
  return { ...effect, ...patch, state: next, updatedAt: new Date().toISOString() };
}
export function reconcileObservation(effect, observation) {
  if (!effect || !observation || !observation.status) return transitionEffect(effect, 'UNKNOWN', { limitation: 'Provider observation was unavailable or ambiguous.' });
  if (observation.status === 'matching') return transitionEffect(effect, 'RECONCILED', { observation });
  if (observation.status === 'divergent') return transitionEffect(effect, 'CONFLICT', { observation, blocker: 'REMOTE_STATE_DIVERGED' });
  return transitionEffect(effect, 'UNKNOWN', { observation, limitation: 'Provider observation did not establish an exact match.' });
}
export async function appendEffectTransition(file, effect, next, patch = {}) {
  const updated = transitionEffect(effect, next, patch);
  const event = await appendLedgerEvent(file, { campaignId: effect.campaignId, operationId: effect.operationId, effectId: effect.effectId, predecessor: effect.state, successor: next, fixedPointDigest: effect.fixedPointDigest, reason: patch.reason ?? `effect transitioned to ${next}`, nextConsumer: patch.nextConsumer ?? null });
  return { effect: updated, event };
}
export async function readEffectLedger(file) { const events = await readLedger(file); const integrity = verifyLedger(events); if (!integrity.valid) throw new Error(`QSLP_EFFECT_LEDGER_INVALID: ${integrity.reason}`); return events; }
