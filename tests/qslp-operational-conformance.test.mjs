import test from 'node:test';
import assert from 'node:assert/strict';
import { runOperationalConformance } from '../scripts/qslp-adapter-conformance.mjs';
test('operational conformance executes only bounded dry-run methods', async () => { const result = await runOperationalConformance({ describe: async () => ({ capabilities: [] }), prepare: async () => ({ prepared: true }), verify: async () => ({ verified: false }) }); assert.equal(result.status, 'verified'); assert.equal(result.executed, true); });
test('missing adapter methods remain blocked', async () => { const result = await runOperationalConformance({ describe: async () => ({}) }); assert.equal(result.status, 'blocked'); assert.ok(result.checks.some(check => check.status === 'unavailable')); });
