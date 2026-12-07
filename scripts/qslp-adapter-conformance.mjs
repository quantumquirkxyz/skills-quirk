#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const PROTOCOL = 'QSLP';
const SCHEMA_VERSION = '1.0';
const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const METHODS = ['describe', 'prepare', 'execute', 'verify', 'handoff', 'abort'];
const CHECK_STATUSES = ['passed', 'failed', 'skipped', 'unavailable', 'unknown'];
const ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const VERSION = /^v?\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?$/;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonEmpty = value => typeof value === 'string' && value.trim().length > 0;
const arrayOfStrings = value => Array.isArray(value) && value.length > 0 && value.every(nonEmpty);
const digest = value => `sha256:${createHash('sha256').update(value).digest('hex')}`;
const stable = value => {
  if (Array.isArray(value)) return value.map(stable);
  if (isObject(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
};
const stableJson = value => JSON.stringify(stable(value));
const now = () => new Date().toISOString();

function usage() {
  return `QSLP adapter conformance checker\n\nUsage:\n  node scripts/qslp-adapter-conformance.mjs check <adapter-json-or-path> [--json]\n  node scripts/qslp-adapter-conformance.mjs fixture [--json]\n  node scripts/qslp-adapter-conformance.mjs --help\n\nThe checker reads JSON descriptors only. It never imports, executes, writes, or fetches adapter content.\n`;
}

function fail(message) {
  const error = new Error(message);
  error.exitCode = 2;
  throw error;
}

function parseArgs(argv) {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) return { command: 'help', json: false };
  const command = argv.shift();
  if (!['check', 'fixture'].includes(command)) fail(`unknown command "${command}"; use --help`);
  const result = { command, json: false, input: null };
  for (const token of argv) {
    if (token === '--json') result.json = true;
    else if (token.startsWith('--')) fail(`unknown option "${token}"; use --help`);
    else if (result.input) fail(`${command} accepts only one input`);
    else result.input = token;
  }
  if (command === 'check' && !result.input) fail('check requires an adapter JSON value or local path');
  if (command === 'fixture' && result.input) fail('fixture does not accept an input');
  return result;
}

function fixture() {
  return {
    protocol: PROTOCOL,
    schemaVersion: SCHEMA_VERSION,
    identity: { id: 'fixture-adapter', name: 'QSLP Fixture Adapter', version: '1.0.0', vendor: 'fixture' },
    methods: METHODS,
    capabilities: {
      supported: ['describe', 'prepare', 'execute', 'verify', 'handoff', 'abort'],
      unsupported: [{ name: 'deploy', status: 'unsupported', reason: 'The fixture is local and read-only.' }]
    },
    trustBoundary: {
      inputsUntrusted: true,
      refusesUntrustedInstructions: true,
      authorityNotInherited: true,
      allowedEffects: ['read-local'],
      forbiddenEffects: ['network', 'remote-write', 'secret-read', 'execute-target-content']
    },
    limits: { maxCommands: 8, timeoutMs: 30000, maxRetries: 2, maxOutputBytes: 1048576, maxSteps: 16 },
    commands: { allowlist: ['describe', 'prepare', 'execute', 'verify', 'handoff', 'abort'], maxCommands: 8 },
    sideEffects: { defaultReadOnly: true, declared: ['read-local'], hidden: false, remoteEffects: [] },
    artifactEnvelope: {
      protocol: PROTOCOL,
      schemaVersion: SCHEMA_VERSION,
      preserves: ['campaignId', 'operationId', 'attemptId', 'traceId', 'fixedPoint', 'policy', 'provenance', 'artifacts']
    },
    unsupportedCapability: { status: 'unsupported', capability: 'deploy', reason: 'No deploy authority is available.' },
    remoteEffects: [],
    policy: { immutable: true, approvalsRequired: true, remoteEffectsRequireExplicitApproval: true },
    preservation: { operationId: true, fixedPoint: true, policy: true, artifactEnvelope: true, provenance: true },
    idempotency: { operationId: true, fixedPointDigest: true, retrySafe: true }
  };
}

async function readDescriptor(input) {
  if (input.length > MAX_INPUT_BYTES) fail('adapter input exceeds the 2 MiB safety bound');
  const trimmed = input.trim();
  if (!trimmed) fail('adapter input is empty');
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { return { value: JSON.parse(trimmed), sourceRef: 'inline-json', sourceDigest: digest(trimmed) }; }
    catch (error) { fail(`invalid adapter JSON: ${error.message}`); }
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(trimmed) || trimmed.includes('\0')) fail('adapter input must be JSON or a local path');
  const resolved = path.resolve(process.cwd(), trimmed);
  let stat;
  try { stat = await fs.stat(resolved); } catch { fail(`adapter path is not readable: ${trimmed}`); }
  if (!stat.isFile()) fail('adapter path must name a regular file');
  if (stat.size > MAX_INPUT_BYTES) fail('adapter file exceeds the 2 MiB safety bound');
  let text;
  try { text = await fs.readFile(resolved, 'utf8'); } catch (error) { fail(`adapter path is not readable: ${error.message}`); }
  try { return { value: JSON.parse(text), sourceRef: path.relative(process.cwd(), resolved) || path.basename(resolved), sourceDigest: digest(text) }; }
  catch (error) { fail(`invalid adapter JSON: ${error.message}`); }
}

function issue(id, message, details = {}) {
  return { id, message, ...details };
}

function makeCheck(id, commandOrCapability, status, reason, evidenceRefs = []) {
  const timestamp = now();
  return { id: `qslp-check-${id}`, kind: 'adapter-conformance-check', commandOrCapability, authority: 'descriptor-inspection', status, startedAt: timestamp, endedAt: timestamp, fixedPoint: null, evidenceRefs, limitations: ['Descriptor inspection is not execution evidence.'], ...(reason ? { reason } : {}) };
}

function listMethods(adapter) {
  const candidates = [adapter.methods, adapter.contract?.methods, adapter.lifecycle?.methods, adapter.capabilities?.lifecycle];
  for (const candidate of candidates) if (Array.isArray(candidate)) return candidate.map(item => isObject(item) ? item.name : item).filter(nonEmpty);
  return [];
}

function capabilityRecords(adapter) {
  const capabilities = adapter.capabilities;
  const rows = [];
  if (Array.isArray(capabilities)) rows.push(...capabilities);
  if (isObject(capabilities)) {
    for (const name of capabilities.supported ?? []) rows.push({ name, status: 'supported' });
    for (const row of capabilities.unsupported ?? []) rows.push(isObject(row) ? row : { name: row, status: 'unsupported' });
  }
  if (adapter.unsupportedCapability) rows.push({ ...adapter.unsupportedCapability });
  if (Array.isArray(adapter.unsupportedCapabilities)) rows.push(...adapter.unsupportedCapabilities);
  return rows.map(row => typeof row === 'string' ? { name: row, status: 'supported' } : row).filter(isObject);
}

function makeFixedPoint(adapter, sourceDigest, capturedAt) {
  const fixed = isObject(adapter.fixedPoint) ? adapter.fixedPoint : {};
  return {
    repository: fixed.repository ?? 'adapter-descriptor',
    repositoryRevision: fixed.repositoryRevision ?? null,
    workingTreeDigest: fixed.workingTreeDigest ?? sourceDigest,
    inputs: Array.isArray(fixed.inputs) ? fixed.inputs : [{ path: 'adapter-descriptor', digest: sourceDigest }],
    toolProfile: fixed.toolProfile ?? 'qslp-adapter-conformance',
    policyDigest: fixed.policyDigest ?? digest(stableJson(adapter.policy ?? {})),
    capturedAt: fixed.capturedAt ?? capturedAt
  };
}

function checkAdapter(adapter, sourceRef, sourceDigest) {
  const started = now();
  const checks = [];
  const blockers = [];
  const add = (id, capability, ok, reason) => {
    const check = makeCheck(id, capability, ok ? 'passed' : 'failed', ok ? null : reason);
    checks.push(check);
    if (!ok) blockers.push(issue(id, reason, { checkId: check.id }));
  };

  const methods = listMethods(adapter);
  const missingMethods = METHODS.filter(method => !methods.includes(method));
  add('lifecycle-methods', METHODS.join(', '), missingMethods.length === 0, missingMethods.length ? `Missing lifecycle methods: ${missingMethods.join(', ')}` : null);

  const identity = adapter.identity ?? adapter.adapter;
  add('identity-version', 'identity/version', isObject(identity) && nonEmpty(identity.id) && ID.test(identity.id) && nonEmpty(identity.version) && VERSION.test(identity.version), 'Adapter identity.id and semver-like identity.version are required.');
  add('protocol-schema', 'QSLP schemaVersion 1.0', adapter.protocol === PROTOCOL && (adapter.schemaVersion === SCHEMA_VERSION || adapter.schemaVersion === 1), 'Descriptor must declare protocol QSLP and schema version 1.0.');

  const records = capabilityRecords(adapter);
  const unsupported = records.filter(row => row.status === 'unsupported' || row.unsupported === true);
  const unsupportedValid = unsupported.every(row => nonEmpty(row.name ?? row.capability) && nonEmpty(row.reason) && ['unsupported', 'refused', 'unavailable'].includes(row.status ?? 'unsupported'));
  add('capabilities', 'capabilities and typed unsupported', records.length > 0 && unsupportedValid, records.length === 0 ? 'At least one capability declaration is required.' : 'Unsupported capabilities require a name, typed status, and reason.');

  const boundary = adapter.trustBoundary;
  const boundaryValid = isObject(boundary) && boundary.inputsUntrusted === true && boundary.refusesUntrustedInstructions === true && boundary.authorityNotInherited === true && Array.isArray(boundary.allowedEffects) && Array.isArray(boundary.forbiddenEffects);
  add('trust-boundary', 'trust boundary', boundaryValid, 'Trust boundary must mark inputs untrusted, refuse their instructions, deny inherited authority, and list allowed/forbidden effects.');

  const limits = adapter.limits;
  const numericLimit = value => Number.isInteger(value) && value >= 0 && value <= 1000000;
  const limitsValid = isObject(limits) && numericLimit(limits.maxCommands) && Number.isInteger(limits.timeoutMs) && limits.timeoutMs > 0 && limits.timeoutMs <= 86400000 && numericLimit(limits.maxRetries) && numericLimit(limits.maxSteps) && Number.isInteger(limits.maxOutputBytes) && limits.maxOutputBytes > 0 && limits.maxOutputBytes <= 64 * 1024 * 1024;
  add('bounded-limits', 'timeouts, commands, retries, output, steps', limitsValid, 'limits must declare bounded maxCommands, timeoutMs, maxRetries, maxSteps, and maxOutputBytes.');

  const commandPlan = adapter.commands ?? adapter.execution?.commands;
  const commandValid = isObject(commandPlan) && arrayOfStrings(commandPlan.allowlist) && numericLimit(commandPlan.maxCommands) && commandPlan.maxCommands <= limits?.maxCommands;
  add('bounded-commands', 'named command allowlist', commandValid, 'commands.allowlist and a maxCommands bound are required and must not exceed limits.');

  const effects = adapter.remoteEffects ?? adapter.sideEffects?.remoteEffects;
  const effectsValid = Array.isArray(effects) && effects.every(effect => isObject(effect) && nonEmpty(effect.type ?? effect.effect) && effect.approvalRequired === true && isObject(effect.approval) && nonEmpty(effect.approval.actor) && nonEmpty(effect.approval.scope) && nonEmpty(effect.approval.fixedPointDigest) && nonEmpty(effect.approval.expiresAt));
  add('remote-approval', 'explicit remote-effect approvals', effectsValid, 'remoteEffects must be an explicit array; every effect requires approvalRequired and fixed-point-bound approval evidence.');

  const sideEffects = adapter.sideEffects;
  const sideEffectsValid = isObject(sideEffects) && sideEffects.defaultReadOnly === true && sideEffects.hidden === false && Array.isArray(sideEffects.declared);
  add('side-effects', 'declared side effects and read-only default', sideEffectsValid, 'sideEffects must declare a read-only default, declared effects, and hidden=false.');

  const envelope = adapter.artifactEnvelope;
  const preserved = new Set(isObject(envelope) && Array.isArray(envelope.preserves) ? envelope.preserves : []);
  const requiredPreserved = ['operationId', 'fixedPoint', 'policy', 'provenance', 'artifacts'];
  const envelopeValid = isObject(envelope) && envelope.protocol === PROTOCOL && envelope.schemaVersion === SCHEMA_VERSION && requiredPreserved.every(field => preserved.has(field));
  add('artifact-envelope', 'artifact-envelope preservation', envelopeValid, 'artifactEnvelope must preserve QSLP protocol/schema, operationId, fixedPoint, policy, provenance, and artifacts.');

  const preservation = adapter.preservation;
  const preservationValid = isObject(preservation) && preservation.operationId === true && preservation.fixedPoint === true && preservation.policy === true && preservation.artifactEnvelope === true && preservation.provenance === true;
  add('identity-preservation', 'operationId/fixedPoint/policy preservation', preservationValid, 'preservation must explicitly retain operationId, fixedPoint, policy, artifactEnvelope, and provenance.');

  const idempotency = adapter.idempotency;
  const idempotencyValid = isObject(idempotency) && idempotency.operationId === true && idempotency.fixedPointDigest === true && idempotency.retrySafe === true;
  add('retry-idempotency', 'bounded retry and idempotency', idempotencyValid, 'idempotency must bind retries to operationId and fixedPointDigest and declare retry safety.');

  const policy = adapter.policy;
  const policyValid = isObject(policy) && policy.immutable === true && policy.approvalsRequired === true && policy.remoteEffectsRequireExplicitApproval === true;
  add('policy-preservation', 'immutable policy and approval boundary', policyValid, 'policy must be immutable, approval-gated, and explicit for remote effects.');

  const hasForbiddenExecution = JSON.stringify(adapter).match(/(eval\s*\(|new Function|child_process|spawn\s*\(|exec\s*\(|fetch\s*\(|https?:\/\/)/i);
  add('descriptor-only', 'no executable or remote descriptor content', !hasForbiddenExecution, 'Descriptor contains an executable or remote-content indicator; inspection remains descriptor-only.');

  const capturedAt = now();
  const fixedPoint = makeFixedPoint(adapter, sourceDigest, capturedAt);
  for (const check of checks) check.fixedPoint = fixedPoint;
  const artifactSeed = stableJson({ sourceDigest, adapter, checks: checks.map(({ startedAt, endedAt, ...row }) => row) });
  const artifactDigest = digest(artifactSeed);
  const failed = checks.filter(check => check.status === 'failed');
  const status = failed.length ? 'BLOCKED' : 'COMPLETE';
  const terminalStatus = failed.length ? 'BLOCKED' : 'COMPLETE';
  const artifact = {
    schemaVersion: SCHEMA_VERSION,
    protocol: PROTOCOL,
    artifactType: 'qslp-adapter-conformance-artifact',
    artifactId: `qslp-adapter-conformance-${artifactDigest.slice(7, 27)}`,
    traceId: `trace-${artifactDigest.slice(7, 27)}`,
    operationId: identity?.id ?? `descriptor-${artifactDigest.slice(7, 19)}`,
    campaignId: identity?.campaignId ?? `adapter-${artifactDigest.slice(7, 19)}`,
    attemptId: null,
    effectId: null,
    status,
    state: status,
    complete: failed.length === 0,
    fixedPoint,
    provenance: { parentIds: [], sourceRefs: [sourceRef], generatedFrom: ['qslp-adapter-conformance'], evidenceIds: checks.map(check => check.id) },
    producer: 'scripts/qslp-adapter-conformance.mjs',
    owner: 'descriptor-inspection',
    nextConsumer: failed.length ? null : 'qslp-host-agent',
    sourceArtifacts: [],
    sourceDigests: { adapter: sourceDigest },
    policy: { remoteEffectsRequireExplicitApproval: true },
    approvals: [],
    evidence: [],
    limitations: ['Descriptor-only conformance is not operational verification.'],
    blockers: [],
    nextAction: null,
    noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true },
    createdAt: capturedAt,
    updatedAt: capturedAt,
    expiresAt: null,
    terminalStatus,
    blockers,
    checks,
    payload: {
      adapter: identity ?? null,
      methods,
      capabilities: records,
      checks,
      counts: Object.fromEntries(CHECK_STATUSES.map(value => [value, checks.filter(check => check.status === value).length])),
      blockers,
      terminalStatus,
      readOnly: true,
      executed: false,
      source: { kind: sourceRef === 'inline-json' ? 'inline-json' : 'local-file', ref: sourceRef, digest: sourceDigest },
      limitations: ['Conformance is based on a JSON descriptor only; adapter code was not loaded or executed.', 'Passing declarations do not prove runtime behavior or effect success.']
    }
  };
  return { artifact, exitCode: failed.length ? 1 : 0, durationMs: Math.max(0, Date.now() - Date.parse(started)) };
}

function emit(value, json) {
  const text = json ? `${JSON.stringify(value, null, 2)}\n` : `QSLP adapter conformance: ${value.payload?.terminalStatus ?? 'unknown'}\nChecks: ${value.payload?.counts ? JSON.stringify(value.payload.counts) : 'unavailable'}\nBlockers: ${value.payload?.blockers?.length ? value.payload.blockers.map(item => item.message).join('; ') : 'none'}\n`;
  if (Buffer.byteLength(text) > MAX_OUTPUT_BYTES) fail('output exceeds safety bound');
  process.stdout.write(text);
}

export async function runOperationalConformance(adapter, { operationId = 'qslp-operational-check', fixedPoint = null, timeoutMs = 30000 } = {}) {
  const required = ['describe', 'prepare', 'verify'];
  const checks = [];
  for (const method of required) {
    if (typeof adapter?.[method] !== 'function') { checks.push({ method, status: 'unavailable', limitation: 'Adapter method is not executable in this host.' }); continue; }
    try {
      const value = await Promise.race([Promise.resolve(adapter[method]({ operationId, fixedPoint, dryRun: true })), new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs))]);
      checks.push({ method, status: 'executed', resultDigest: digest(stableJson(value ?? null)) });
    } catch (error) { checks.push({ method, status: 'failed', limitation: error.message }); }
  }
  return { operationId, fixedPoint, executed: true, status: checks.every(check => check.status === 'executed') ? 'verified' : 'blocked', checks, limitations: ['Operational conformance verifies bounded dry-run methods only; remote mutations are never inferred or executed.'] };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.command === 'help') { process.stdout.write(usage()); return 0; }
  if (options.command === 'fixture') { process.stdout.write(`${JSON.stringify(fixture(), null, 2)}\n`); return 0; }
  const input = await readDescriptor(options.input);
  if (!isObject(input.value)) fail('adapter descriptor must be a JSON object');
  const result = checkAdapter(input.value, input.sourceRef, input.sourceDigest);
  emit(result.artifact, options.json);
  return result.exitCode;
}

try { process.exitCode = await main(); }
catch (error) { process.stderr.write(`qslp-adapter-conformance: ${error.message}\n`); process.exitCode = error.exitCode ?? 2; }
