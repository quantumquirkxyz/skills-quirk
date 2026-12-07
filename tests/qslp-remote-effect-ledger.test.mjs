import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileObservation, transitionEffect } from '../scripts/qslp-remote-effect-ledger.mjs';
const effect = { effectId: 'e1', campaignId: 'c1', operationId: 'o1', fixedPointDigest: `sha256:${'a'.repeat(64)}`, state: 'INTENT', updatedAt: new Date().toISOString() };
test('remote effect transitions fail closed and reconcile exact matches', () => { const approved = transitionEffect(effect, 'APPROVED'); const submitted = transitionEffect(approved, 'SUBMITTED'); const observed = transitionEffect(submitted, 'OBSERVED', { providerOperationId: 'p1' }); assert.equal(reconcileObservation(observed, { status: 'matching' }).state, 'RECONCILED'); assert.throws(() => transitionEffect(effect, 'RECONCILED'), /INVALID_TRANSITION/); });
test('ambiguous and divergent observations remain non-success', () => { const submitted = transitionEffect(transitionEffect(effect, 'APPROVED'), 'SUBMITTED'); const observed = transitionEffect(submitted, 'OBSERVED'); assert.equal(reconcileObservation(observed, {}).state, 'UNKNOWN'); assert.equal(reconcileObservation(observed, { status: 'divergent' }).state, 'CONFLICT'); });
