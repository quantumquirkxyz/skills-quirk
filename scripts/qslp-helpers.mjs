import { createHash } from 'node:crypto';
import { PROTOCOL, SCHEMA_VERSION } from './qslp-contract.mjs';

const VERSION = SCHEMA_VERSION;
const EFFECTS = ['createIssue', 'commit', 'push', 'createPR', 'merge', 'release', 'closeIssue', 'sync'];

export const sha = value => createHash('sha256').update(value).digest('hex');
export const digest = value => `sha256:${sha(value)}`;
export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function schemaApprovals(campaign, pol) {
  return EFFECTS.map(effect => ({
    effect,
    actor: pol[effect] ? (pol.approvals[effect]?.actor ?? 'host-adapter') : 'host-adapter',
    scope: campaign.scope,
    fixedPoint: campaign.fixedPoint,
    timestamp: campaign.updatedAt,
    expiresAt: null,
    decision: pol[effect] ? 'approved' : 'rejected',
  }));
}

export function check(campaign, id, command, status = 'unknown', refs = [], reason = null) {
  return {
    id,
    kind: 'qslp-check',
    commandOrCapability: command,
    authority: 'host-adapter',
    status,
    startedAt: campaign.updatedAt,
    endedAt: campaign.updatedAt,
    fixedPoint: campaign.fixedPoint,
    evidenceRefs: refs,
    limitations: ['No remote or runtime evidence was collected.'],
    ...(reason ? { reason } : {}),
  };
}

function schemaBlocker(blocker) {
  const code = String(blocker.code ?? 'BLOCKED');
  const message = String(blocker.message ?? blocker.reason ?? blocker);
  const action = blocker.nextAction?.instruction ?? blocker.nextAction ?? 'Resolve the blocker before continuing.';
  const kind = /ADAPTER/.test(code)
    ? 'adapter'
    : /FIXED_POINT|STALE/.test(code)
      ? 'fixed-point'
      : /VALIDATION|HANDOFF/.test(code)
        ? 'validation'
        : /POLICY/.test(code)
          ? 'policy'
          : /DEPTH/.test(code)
            ? 'resource'
            : /GRAPH|CYCLE|CAPABILITY|PREREQUISITE/.test(code)
              ? 'dependency'
              : 'unknown';

  return {
    blockerId: code,
    kind,
    status: 'open',
    severity: /UNAVAILABLE|STALE|CYCLE|INCOMPATIBLE|PREREQUISITE/.test(code) ? 'high' : 'medium',
    reason: `${code}: ${message}`,
    owner: 'host-adapter',
    evidenceRefs: Array.isArray(blocker.evidence) ? blocker.evidence.map(String) : [],
    nextAction: String(action),
  };
}

export function phaseEnvelope(campaign, artifactType, owner, nextConsumer, payload, state = 'INTAKE', status = 'DRAFT') {
  const now = new Date().toISOString();
  return {
    schemaVersion: VERSION,
    protocol: PROTOCOL,
    artifactType,
    artifactId: `${artifactType}-${sha(`${campaign.campaignId}:${artifactType}`).slice(0, 20)}`,
    traceId: campaign.traceId,
    operationId: campaign.operationId,
    campaignId: campaign.campaignId,
    attemptId: null,
    effectId: null,
    status,
    state,
    fixedPoint: campaign.fixedPoint,
    provenance: {
      parentIds: [campaign.inventoryArtifact.artifactId],
      sourceRefs: [`artifacts/qslp/${campaign.campaignId}/inventory.json`],
      generatedFrom: ['all-skills-inventory'],
      evidenceIds: [],
    },
    policy: campaign.policy ?? {},
    approvals: campaign.approvals ?? schemaApprovals(campaign, campaign.policy),
    checks: Array.isArray(payload?.checks) ? payload.checks : [],
    evidence: Array.isArray(payload?.evidence) ? payload.evidence : [],
    limitations: Array.isArray(payload?.limitations) ? payload.limitations : [],
    blockers: Array.isArray(payload?.blockers) ? payload.blockers.map(schemaBlocker) : [],
    nextAction: payload?.nextAction ?? null,
    noFalsePass: {
      missingIsNonPass: true,
      unknownIsNonPass: true,
      independentVerificationRequired: true,
      remoteEffectsRequireObservation: true,
    },
    producer: 'scripts/qslp-autopilot.mjs',
    owner,
    nextConsumer,
    sourceArtifacts: [campaign.inventoryArtifact.artifactId],
    sourceDigests: { inventory: campaign.inventoryArtifact.digest },
    createdAt: now,
    updatedAt: now,
    expiresAt: null,
    payload,
  };
}
