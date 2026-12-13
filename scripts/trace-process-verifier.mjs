#!/usr/bin/env node
/** Verify declared process requirements from an execution trace. */
import fs from 'node:fs/promises';

export function verifyProcess(trace, contract) {
  const events = Array.isArray(trace?.events) ? trace.events : [];
  const names = events.map((event) => event?.name ?? event?.event ?? event?.type).filter(Boolean);
  const positions = new Map();
  names.forEach((name, index) => { if (!positions.has(name)) positions.set(name, index); });
  const findings = [];
  for (const requirement of contract?.required ?? []) {
    if (!positions.has(requirement.event)) findings.push({ id: requirement.id, status: 'missing', event: requirement.event });
    else findings.push({ id: requirement.id, status: 'satisfied', event: requirement.event, index: positions.get(requirement.event) });
  }
  for (const order of contract?.ordered ?? []) {
    const before = positions.get(order.before);
    const after = positions.get(order.after);
    if (before === undefined || after === undefined) findings.push({ id: order.id, status: 'unverifiable', before: order.before, after: order.after });
    else if (before >= after) findings.push({ id: order.id, status: 'violated', before: order.before, after: order.after });
    else findings.push({ id: order.id, status: 'satisfied', before: order.before, after: order.after });
  }
  for (const forbidden of contract?.forbidden ?? []) if (positions.has(forbidden.event)) findings.push({ id: forbidden.id, status: 'violated', event: forbidden.event, index: positions.get(forbidden.event) });
  const violated = findings.filter((finding) => finding.status === 'violated' || finding.status === 'missing');
  const unverifiable = findings.filter((finding) => finding.status === 'unverifiable');
  return { schema_version: 1, taskSuccess: trace?.outcome === 'passed' || trace?.status === 'passed', processAdherence: violated.length === 0 && unverifiable.length === 0 ? 'passed' : violated.length ? 'failed' : 'unknown', findings, eventCount: events.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [tracePath, contractPath] = process.argv.slice(2);
  if (!tracePath || !contractPath) { console.error('Usage: node scripts/trace-process-verifier.mjs TRACE.json CONTRACT.json'); process.exit(2); }
  const [trace, contract] = await Promise.all([fs.readFile(tracePath, 'utf8').then(JSON.parse), fs.readFile(contractPath, 'utf8').then(JSON.parse)]);
  process.stdout.write(`${JSON.stringify(verifyProcess(trace, contract), null, 2)}\n`);
}
