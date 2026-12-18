import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';

const digest = value => `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
export async function readLedger(file) {
  try { return (await fs.readFile(file, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
export function verifyLedger(events) {
  let previous = null;
  for (const event of events) {
    if (event.previousDigest !== previous) return { valid: false, reason: `previous digest mismatch at sequence ${event.sequence}` };
    const { digest: recorded, ...unsigned } = event;
    if (digest(unsigned) !== recorded) return { valid: false, reason: `event digest mismatch at sequence ${event.sequence}` };
    previous = recorded;
  }
  return { valid: true, length: events.length, digest: previous };
}
export async function appendLedgerEvent(file, event) {
  const lock = `${file}.lock`;
  await fs.mkdir(new URL('.', `file://${file}`).pathname, { recursive: true });
  try { await fs.mkdir(lock); } catch { throw new Error('QSLP_LEDGER_LOCKED: concurrent mutation rejected'); }
  try {
    const events = await readLedger(file);
    const integrity = verifyLedger(events);
    if (!integrity.valid) throw new Error(`QSLP_LEDGER_INVALID: ${integrity.reason}`);
    if (event.idempotencyKey) {
      const previous = events.find(item => item.idempotencyKey === event.idempotencyKey);
      if (previous) return previous;
    }
    const unsigned = { sequence: events.length + 1, previousDigest: integrity.digest ?? null, ...event };
    const record = { ...unsigned, digest: digest(unsigned) };
    await fs.appendFile(file, `${JSON.stringify(record)}\n`, { flag: 'a' });
    return record;
  } finally { await fs.rm(lock, { recursive: true, force: true }); }
}
export function foldLedger(events) {
  const state = { state: 'INTAKE', transitions: [] };
  for (const event of events) { if (event.predecessor && event.predecessor !== state.state) throw new Error(`QSLP_LEDGER_FORK: expected ${state.state}, got ${event.predecessor}`); state.state = event.successor ?? state.state; state.transitions.push(event); }
  return state;
}
export function replayLedger(events, initialState = { state: 'INTAKE', transitions: [] }) {
  const integrity = verifyLedger(events);
  if (!integrity.valid) throw new Error(`QSLP_LEDGER_INVALID: ${integrity.reason}`);
  const state = { ...initialState, transitions: [...(initialState.transitions ?? [])] };
  for (const event of events) {
    if (event.predecessor && event.predecessor !== state.state) throw new Error(`QSLP_LEDGER_FORK: expected ${state.state}, got ${event.predecessor}`);
    state.state = event.successor ?? state.state;
    state.lastEvent = event;
    state.transitions.push(event);
  }
  return state;
}
