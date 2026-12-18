import test from 'node:test';
import assert from 'node:assert/strict';
import { validateArtifact } from '../scripts/qslp-artifact-validator.mjs';
import { validateAgainstQslpSchema } from '../scripts/qslp-artifact-validator.mjs';
import { validatePersistedArtifacts } from '../scripts/qslp-validate-artifacts.mjs';

test('legacy artifact aliases are readable but never writable', () => {
  const base = { schemaVersion:'1.0', protocol:'QSLP', artifactType:'qslp-campaign', artifactId:'a', campaignId:'c', operationId:'o', status:'BLOCKED', state:'BLOCKED', fixedPoint:{workingTreeDigest:`sha256:${'a'.repeat(64)}`, policyDigest:`sha256:${'b'.repeat(64)}`, capturedAt:'2026-12-07T00:00:00.000Z'}, provenance:{}, approvals:[], checks:[], evidence:[], limitations:[], blockers:[], noFalsePass:{missingIsNonPass:true,unknownIsNonPass:true}, producer:'p', owner:'o', nextConsumer:null, sourceArtifacts:[], sourceDigests:{}, createdAt:'2026-12-07T00:00:00.000Z', updatedAt:'2026-12-07T00:00:00.000Z', payload:{} };
  assert.equal(validateArtifact(base, { readOnly: true }).valid, true);
  assert.equal(validateArtifact(base, { readOnly: false }).valid, false);
});

test('persisted artifact validation is strict by default', async () => {
  const findings = await validatePersistedArtifacts(new URL('../artifacts', import.meta.url).pathname);
  assert.deepEqual(findings, []);
});

test('strict QSLP validation resolves external schema references', () => {
  const errors = validateAgainstQslpSchema({
    schemaVersion: '1.0', protocol: 'QSLP', artifactType: 'skill-review-artifact',
    artifactId: 'review', traceId: 'trace', campaignId: 'campaign', operationId: 'operation',
    attemptId: null, effectId: null, status: 'BLOCKED', state: 'REVIEWING',
    fixedPoint: {}, provenance: {}, policy: {}, approvals: [], checks: [], evidence: [],
    limitations: [], blockers: [], noFalsePass: {}, producer: 'test', owner: 'test',
    nextConsumer: null, sourceArtifacts: [], sourceDigests: {},
    createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:00:00.000Z', expiresAt: null,
    payload: { reviews: [] }
  });
  assert.ok(errors.some(error => error.includes('missing required "repository"')));
  assert.ok(errors.some(error => error.includes('missing required "parentIds"')));
});
