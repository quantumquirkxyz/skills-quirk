import { ARTIFACT_TYPES, SCHEMA_VERSION, PROTOCOL, canonicalArtifactType } from './qslp-contract.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { validateJson } from '../.agents/skills/platform/json-schema-validator.mjs';

const statuses = new Set(['DRAFT','IN_PROGRESS','READY','APPROVED','BLOCKED','FAILED','STALE','ABORTED','COMPLETE','SUPERSEDED','EXPIRED','ROLLED_BACK','OUTCOME_UNKNOWN','VALIDATION_FAILED','PLANNED','UNKNOWN']);
const states = new Set(['INTAKE','PREFLIGHT','PREFLIGHTED','RECEIVED','INVENTORYING','REVIEWING','RESEARCHING','PRIORITIZING','ISSUE_SLICING','DEPENDENCY_WAVES','CAPABILITY_ROUTING','IMPLEMENTING','VALIDATING','VERSIONING','RELEASE_READY','PUBLISHING','POST_RELEASE_VERIFYING','COMPLETED','BLOCKED','STALE','VALIDATION_FAILED','OUTCOME_UNKNOWN','ROLLED_BACK','ABORTED']);
const digest = /^sha256:[a-f0-9]{64}$/;
const required = ['schemaVersion','protocol','artifactType','artifactId','campaignId','operationId','status','state','fixedPoint','provenance','approvals','checks','evidence','limitations','blockers','noFalsePass','producer','owner','nextConsumer','sourceArtifacts','sourceDigests','createdAt','updatedAt','payload'];
const schemaNames = new Map([
  ['campaign', 'qslp-campaign.schema.json'], ['bundle-inventory-artifact', 'bundle-inventory-artifact.schema.json'], ['skill-review-artifact', 'skill-review-artifact.schema.json'], ['research-dossier', 'research-dossier.schema.json'], ['improvement-backlog', 'improvement-backlog.schema.json'], ['issue-plan', 'issue-plan.schema.json'], ['wave-plan', 'wave-plan.schema.json'], ['implementation-artifact', 'implementation-artifact.schema.json'], ['verification-artifact', 'verification-artifact.schema.json'], ['release-candidate', 'release-candidate.schema.json'], ['post-release-verification', 'post-release-verification.schema.json'], ['preflight-artifact', 'preflight-artifact.schema.json'], ['prioritization-artifact', 'prioritization-artifact.schema.json'], ['publication-plan', 'publication-plan.schema.json'], ['reconciliation', 'reconciliation-artifact.schema.json'], ['remote-effect', 'remote-effect-artifact.schema.json'], ['adapter-conformance', 'adapter-conformance-artifact.schema.json'], ['attempt', 'attempt-artifact.schema.json'], ['blocker', 'blocker-artifact.schema.json'], ['cadence', 'cadence-artifact.schema.json'], ['metrics', 'metrics-artifact.schema.json'], ['version-ledger', 'version-ledger.schema.json'], ['routing', 'routing.schema.json'], ['composition', 'composition.schema.json'], ['invocation-handoff', 'invocation-handoff.schema.json'], ['loop-verdict', 'loop-verdict.schema.json']
]);
export function validateAgainstQslpSchema(record, root = process.cwd()) {
  const filename = schemaNames.get(canonicalArtifactType(record?.artifactType));
  if (!filename) return [];
  try {
    const schema = JSON.parse(fs.readFileSync(path.join(root, 'schemas', 'qslp', filename), 'utf8'));
    // Runtime records may carry diagnostic extensions; the normative envelope
    // validates only its declared fields and payload.
    const envelopeFields = new Set(['schemaVersion','protocol','artifactType','artifactId','traceId','campaignId','operationId','attemptId','effectId','status','state','fixedPoint','provenance','policy','approvals','checks','evidence','limitations','blockers','nextAction','noFalsePass','producer','owner','nextConsumer','sourceArtifacts','sourceDigests','createdAt','updatedAt','expiresAt','payload']);
    const normalized = Object.fromEntries(Object.entries(record).filter(([key]) => envelopeFields.has(key)));
    const cache = new Map([[filename, schema]]);
    const resolveRef = (reference) => {
      const [relativeFile, fragment = ''] = reference.split('#');
      const targetFile = relativeFile ? path.normalize(path.join('schemas', 'qslp', relativeFile)) : filename;
      const targetName = path.basename(targetFile);
      let target = cache.get(targetName);
      if (!target) {
        target = JSON.parse(fs.readFileSync(path.join(root, targetFile), 'utf8'));
        cache.set(targetName, target);
      }
      return { schema: target, fragment: fragment ? `#${fragment}` : '' };
    };
    return validateJson(schema, normalized, { resolveRef });
  } catch (error) { return [`schema-unavailable:${filename}:${error.message}`]; }
}
export function assertPersistableArtifact(record, root = process.cwd()) {
  assertValidArtifact(record);
  const errors = validateAgainstQslpSchema(record, root);
  if (errors.length) throw new Error(`QSLP_SCHEMA_INVALID: ${errors.join(',')}`);
  return record;
}

export function validateArtifact(record, { allowPlanningTypes = true, readOnly = true } = {}) {
  const errors = [];
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { valid: false, errors: ['artifact must be an object'] };
  for (const field of required) if (!Object.prototype.hasOwnProperty.call(record, field)) errors.push(`missing:${field}`);
  if (record.schemaVersion !== SCHEMA_VERSION) errors.push('schemaVersion');
  if (record.protocol !== PROTOCOL) errors.push('protocol');
  const canonical = canonicalArtifactType(record.artifactType);
  const legacy = canonical !== record.artifactType;
  if (!ARTIFACT_TYPES.has(canonical) && !(allowPlanningTypes && ['skill-evolution-campaign','preflight-artifact','skill-analysis','skill-evolution-proposal','implementation-plan'].includes(record.artifactType))) errors.push(`artifactType:${record.artifactType}`);
  if (legacy && !readOnly) errors.push(`legacy-artifactType:${record.artifactType}`);
  if (record.status && !statuses.has(record.status)) errors.push(`status:${record.status}`);
  if (record.state && !states.has(record.state)) errors.push(`state:${record.state}`);
  if (!digest.test(record.fixedPoint?.workingTreeDigest ?? '')) errors.push('fixedPoint.workingTreeDigest');
  if (!digest.test(record.fixedPoint?.policyDigest ?? '')) errors.push('fixedPoint.policyDigest');
  if (!record.fixedPoint?.capturedAt) errors.push('fixedPoint.capturedAt');
  if (!record.noFalsePass || record.noFalsePass.missingIsNonPass !== true || record.noFalsePass.unknownIsNonPass !== true) errors.push('noFalsePass');
  if (record?.__strictSchema === true) errors.push(...validateAgainstQslpSchema(record));
  return { valid: errors.length === 0, errors };
}

export function assertValidArtifact(record, options) {
  const result = validateArtifact(record, options);
  if (!result.valid) throw new Error(`QSLP_SCHEMA_INVALID: ${result.errors.join(',')}`);
  return record;
}
