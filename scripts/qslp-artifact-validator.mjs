import { ARTIFACT_TYPES, SCHEMA_VERSION, PROTOCOL, canonicalArtifactType } from './qslp-contract.mjs';

const statuses = new Set(['DRAFT','IN_PROGRESS','READY','APPROVED','BLOCKED','FAILED','STALE','ABORTED','COMPLETE','SUPERSEDED','EXPIRED','ROLLED_BACK','OUTCOME_UNKNOWN','VALIDATION_FAILED','PLANNED','UNKNOWN']);
const states = new Set(['INTAKE','PREFLIGHT','RECEIVED','INVENTORYING','REVIEWING','RESEARCHING','PRIORITIZING','ISSUE_SLICING','DEPENDENCY_WAVES','CAPABILITY_ROUTING','IMPLEMENTING','VALIDATING','VERSIONING','RELEASE_READY','PUBLISHING','POST_RELEASE_VERIFYING','COMPLETED','BLOCKED','STALE','VALIDATION_FAILED','OUTCOME_UNKNOWN','ROLLED_BACK','ABORTED']);
const digest = /^sha256:[a-f0-9]{64}$/;
const required = ['schemaVersion','protocol','artifactType','artifactId','campaignId','operationId','status','state','fixedPoint','provenance','approvals','checks','evidence','limitations','blockers','noFalsePass','producer','owner','nextConsumer','sourceArtifacts','sourceDigests','createdAt','updatedAt','payload'];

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
  return { valid: errors.length === 0, errors };
}

export function assertValidArtifact(record, options) {
  const result = validateArtifact(record, options);
  if (!result.valid) throw new Error(`QSLP_SCHEMA_INVALID: ${result.errors.join(',')}`);
  return record;
}
