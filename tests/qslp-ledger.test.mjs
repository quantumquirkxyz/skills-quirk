import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { appendLedgerEvent, readLedger, verifyLedger, foldLedger } from '../scripts/qslp-ledger.mjs';

test('QSLP ledger is append-only, hash chained, and replayable', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qslp-ledger-'));
  const file = path.join(dir, 'events.jsonl');
  await appendLedgerEvent(file, { campaignId: 'c1', predecessor: 'INTAKE', successor: 'PREFLIGHT', operationId: 'op1' });
  await appendLedgerEvent(file, { campaignId: 'c1', predecessor: 'PREFLIGHT', successor: 'INVENTORYING', operationId: 'op2' });
  const events = await readLedger(file);
  assert.equal(verifyLedger(events).valid, true);
  assert.equal(foldLedger(events).state, 'INVENTORYING');
  events[0].successor = 'CORRUPTED';
  assert.equal(verifyLedger(events).valid, false);
});

test('ledger append is idempotent for the same operation intent', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qslp-ledger-idempotent-'));
  const file = path.join(dir, 'events.jsonl');
  const intent = { campaignId: 'c1', predecessor: 'INTAKE', successor: 'PREFLIGHT', operationId: 'op1', idempotencyKey: 'c1:preflight' };
  const first = await appendLedgerEvent(file, intent);
  const second = await appendLedgerEvent(file, intent);
  assert.equal(second.digest, first.digest);
  assert.equal((await readLedger(file)).length, 1);
});
