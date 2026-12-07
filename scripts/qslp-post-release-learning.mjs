import { createHash } from 'node:crypto';

const digest = value => `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;

export function buildLearningRecord({ campaignId, fixedPointDigest, observations = [], nextCampaign = null } = {}) {
  const unknown = observations.filter(item => !['verified', 'passed', 'failed'].includes(item.status));
  return {
    schemaVersion: '1.0', protocol: 'QSLP', artifactType: 'post-release-learning',
    artifactId: `learning-${digest({ campaignId, fixedPointDigest }).slice(7, 27)}`,
    campaignId, operationId: `${campaignId}:post-release-learning`, attemptId: null, effectId: null,
    status: unknown.length ? 'OUTCOME_UNKNOWN' : 'BLOCKED', state: 'POST_RELEASE_VERIFYING',
    fixedPoint: { workingTreeDigest: fixedPointDigest, policyDigest: digest('post-release-learning-policy'), capturedAt: new Date().toISOString() },
    provenance: { producer: 'qslp-post-release-learning', sourceArtifacts: [], observationDigests: observations.map(digest) },
    observations, findings: observations.filter(item => item.status === 'failed'), nextCampaign,
    limitations: unknown.length ? ['Adoption or incident observations remain unresolved.'] : ['Learning records do not authorize release completion.'],
    blockers: unknown.map(item => ({ code: 'POST_RELEASE_OBSERVATION_UNKNOWN', message: item.name ?? 'observation unresolved', nextAction: 'observe and reconcile before next campaign' })),
    noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true }, nextConsumer: 'qslp-autopilot'
  };
}
