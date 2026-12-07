import test from 'node:test';
import assert from 'node:assert/strict';
import { validateArtifact, validateAgainstQslpSchema } from '../scripts/qslp-artifact-validator.mjs';

const valid = { schemaVersion:'1.0', protocol:'QSLP', artifactType:'skill-evolution-campaign', artifactId:'a', campaignId:'c', operationId:'o', status:'PLANNED', state:'PREFLIGHT', fixedPoint:{workingTreeDigest:`sha256:${'a'.repeat(64)}`, policyDigest:`sha256:${'b'.repeat(64)}`, capturedAt:'2026-12-07T00:00:00.000Z'}, provenance:{}, approvals:[], checks:[], evidence:[], limitations:[], blockers:[], noFalsePass:{missingIsNonPass:true,unknownIsNonPass:true}, producer:'p', owner:'o', nextConsumer:null, sourceArtifacts:[], sourceDigests:{}, createdAt:'2026-12-07T00:00:00.000Z', updatedAt:'2026-12-07T00:00:00.000Z', payload:{}};
test('central validator accepts a valid planning artifact', () => assert.equal(validateArtifact(valid).valid, true));
test('central validator fails closed on missing fields, bad digest, and invalid state', () => { const candidate = {...valid, state:'NOPE', fixedPoint:{...valid.fixedPoint, workingTreeDigest:'bad'}}; delete candidate.payload; const result = validateArtifact(candidate); assert.equal(result.valid, false); assert.ok(result.errors.includes('state:NOPE')); assert.ok(result.errors.includes('fixedPoint.workingTreeDigest')); assert.ok(result.errors.includes('missing:payload')); });
test('formal QSLP schema validation is available for strict gates', () => { const errors = validateAgainstQslpSchema({ artifactType: 'research-dossier' }); assert.ok(errors.length > 0); });
