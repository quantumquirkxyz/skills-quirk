import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLearningRecord } from '../scripts/qslp-post-release-learning.mjs';

test('post-release learning remains unknown when observations are unresolved', () => {
  const record = buildLearningRecord({ campaignId: 'c', fixedPointDigest: 'sha256:' + 'a'.repeat(64), observations: [{ name: 'adoption', status: 'unknown' }] });
  assert.equal(record.status, 'OUTCOME_UNKNOWN');
  assert.equal(record.blockers[0].code, 'POST_RELEASE_OBSERVATION_UNKNOWN');
});
