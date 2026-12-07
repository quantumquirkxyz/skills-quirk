import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { submitAndReconcile } from '../scripts/qslp-provider-adapter.mjs';
const base = state => ({ effectId: 'effect-1', campaignId: 'campaign-1', operationId: 'operation-1', fixedPointDigest: `sha256:${'a'.repeat(64)}`, idempotencyKey: 'idem-1', state });
async function run(status) { const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qslp-provider-')); const file = path.join(dir, 'ledger.jsonl'); return submitAndReconcile({ effect: base('APPROVED'), ledgerFile: file, approval: { effectId: 'effect-1', fixedPointDigest: `sha256:${'a'.repeat(64)}`, expiresAt: new Date(Date.now()+60000).toISOString() }, provider: { submit: async () => ({ providerOperationId: 'provider-1' }), observe: async () => ({ status }) } }); }
test('matching provider observation reconciles exactly', async () => assert.equal((await run('matching')).status, 'reconciled'));
test('divergent provider observation becomes conflict', async () => assert.equal((await run('divergent')).status, 'conflict'));
test('ambiguous provider observation remains unknown', async () => assert.equal((await run('pending')).status, 'unknown'));
