import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CONTRACT, ARTIFACT_TYPES, canonicalArtifactType } from '../scripts/qslp-contract.mjs';

const root = path.resolve('.');
test('QSLP registry is the schema artifact vocabulary', () => {
  const index = JSON.parse(fs.readFileSync(path.join(root, 'schemas/qslp/schema-index.json'), 'utf8'));
  const schemas = new Set(['bundle-inventory-artifact','skill-review-artifact','research-dossier','improvement-backlog','issue-plan','wave-plan','implementation-artifact','verification-artifact','release-candidate','post-release-verification','preflight-artifact','prioritization-artifact','version-ledger','publication-plan','routing','composition','invocation-handoff','loop-verdict'].map(type => `${type}.schema.json`));
  const declared = new Set(['bundle-inventory-artifact','skill-review-artifact','research-dossier','improvement-backlog','issue-plan','wave-plan','implementation-artifact','verification-artifact','release-candidate','post-release-verification','preflight-artifact','prioritization-artifact','version-ledger','publication-plan','routing','composition','invocation-handoff','loop-verdict']);
  for (const type of declared) assert.ok(index.properties.schemas.items.enum.includes(`${type}.schema.json`), `${type} missing from schema index`);
  assert.equal(canonicalArtifactType('qslp-campaign'), 'campaign');
  assert.ok(ARTIFACT_TYPES.has('campaign'));
  assert.deepEqual(CONTRACT.campaignStates, ["INTAKE", "INVENTORYING", "REVIEWING", "RESEARCHING", "PRIORITIZING", "ISSUE_SLICING", "DEPENDENCY_WAVES", "CAPABILITY_ROUTING", "IMPLEMENTING", "VALIDATING", "VERSIONING", "RELEASE_READY", "PUBLISHING", "POST_RELEASE_VERIFYING", "COMPLETED", "BLOCKED", "VALIDATION_FAILED", "OUTCOME_UNKNOWN", "STALE", "ABORTED", "ROLLED_BACK"]);
});
