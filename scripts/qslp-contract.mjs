import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const CONTRACT = JSON.parse(await fs.readFile(path.join(root, 'schemas/qslp/artifact-registry.json'), 'utf8'));
export const PROTOCOL = CONTRACT.protocol;
export const SCHEMA_VERSION = CONTRACT.schemaVersion;
export const ARTIFACT_TYPES = new Set(CONTRACT.artifactTypes);
export const canonicalArtifactType = type => CONTRACT.legacyAliases[type] ?? type;
export const isCanonicalArtifactType = type => ARTIFACT_TYPES.has(type);
export const digestBytes = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
export const digest = value => digestBytes(Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)));
export function assertCanonicalArtifactType(type) {
  if (!isCanonicalArtifactType(type)) throw new Error(`QSLP_CONTRACT_ARTIFACT_TYPE: unsupported artifactType ${type}`);
  if (CONTRACT.legacyAliases[type]) throw new Error(`QSLP_CONTRACT_ARTIFACT_TYPE: legacy artifactType ${type} must not be emitted`);
  return type;
}
export function assertEnvelope(record) {
  if (!record || typeof record !== 'object') throw new Error('QSLP_SCHEMA_INVALID: artifact must be an object');
  if (record.schemaVersion !== SCHEMA_VERSION || record.protocol !== PROTOCOL) throw new Error('QSLP_SCHEMA_INVALID: protocol or schemaVersion mismatch');
  assertCanonicalArtifactType(record.artifactType);
  for (const field of ['artifactId','traceId','campaignId','operationId','status','state','fixedPoint','provenance','approvals','checks','evidence','limitations','blockers','noFalsePass','producer','owner','sourceArtifacts','sourceDigests','createdAt','updatedAt','payload']) if (!(field in record)) throw new Error(`QSLP_SCHEMA_INVALID: missing envelope field ${field}`);
  if (!record.fixedPoint?.workingTreeDigest || !record.fixedPoint?.policyDigest || !record.fixedPoint?.capturedAt) throw new Error('QSLP_SCHEMA_INVALID: incomplete fixedPoint');
  return record;
}
