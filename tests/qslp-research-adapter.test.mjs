import test from 'node:test';
import assert from 'node:assert/strict';
import { retrieveSource, verifyRetrievedSource } from '../scripts/qslp-research-adapter.mjs';

test('research adapter records bounded retrieval evidence and does not infer verification', async () => {
  const source = await retrieveSource('data:text/plain,qslp-source');
  assert.equal(source.status, 'retrieved');
  assert.match(source.digest, /^sha256:/);
  assert.equal(verifyRetrievedSource(source).status, 'retrieved');
  assert.equal(verifyRetrievedSource(source, { corroborated: true }).status, 'verified');
});

test('research adapter fails closed for unsupported or oversized sources', async () => {
  assert.equal((await retrieveSource('file:///etc/passwd')).status, 'unavailable');
  assert.equal((await retrieveSource('data:text/plain,0123456789', { maxBytes: 2 })).status, 'unavailable');
});
