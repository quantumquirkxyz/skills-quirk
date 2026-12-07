import { appendEffectTransition } from './qslp-remote-effect-ledger.mjs';

export async function submitAndReconcile({ effect, ledgerFile, provider, approval }) {
  if (!effect || effect.state !== 'APPROVED') return { effect, status: 'blocked', reason: 'EFFECT_NOT_APPROVED' };
  if (!approval || approval.effectId !== effect.effectId || approval.fixedPointDigest !== effect.fixedPointDigest || Date.parse(approval.expiresAt ?? '') <= Date.now()) return { effect, status: 'blocked', reason: 'APPROVAL_INVALID' };
  if (!provider || typeof provider.submit !== 'function' || typeof provider.observe !== 'function') return { effect, status: 'blocked', reason: 'PROVIDER_CAPABILITY_UNAVAILABLE' };
  let submitted;
  try { submitted = await provider.submit({ effect, idempotencyKey: effect.idempotencyKey }); } catch { const unknown = await appendEffectTransition(ledgerFile, effect, 'UNKNOWN', { reason: 'provider submission outcome unknown' }); return { ...unknown, status: 'unknown' }; }
  const submittedState = await appendEffectTransition(ledgerFile, effect, 'SUBMITTED', { providerOperationId: submitted?.providerOperationId ?? null });
  if (!submitted?.providerOperationId) return { ...submittedState, status: 'unknown', reason: 'PROVIDER_OPERATION_ID_MISSING' };
  let observation;
  try { observation = await provider.observe({ providerOperationId: submitted.providerOperationId, effect }); } catch { const unknown = await appendEffectTransition(ledgerFile, submittedState.effect, 'UNKNOWN', { reason: 'provider observation unavailable' }); return { ...unknown, status: 'unknown' }; }
  const outcome = observation?.status === 'matching' ? 'RECONCILED' : observation?.status === 'divergent' ? 'CONFLICT' : 'UNKNOWN';
  const observed = await appendEffectTransition(ledgerFile, submittedState.effect, 'OBSERVED', { observation });
  const final = await appendEffectTransition(ledgerFile, observed.effect, outcome, { observation });
  return { ...final, status: outcome === 'RECONCILED' ? 'reconciled' : outcome === 'CONFLICT' ? 'conflict' : 'unknown' };
}
