import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { repositoryRoot } from './helpers/runtime-paths.mjs';

const sourceRoot = repositoryRoot(import.meta.url);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qslp-adapter-wave4-'));
const script = path.join(root, 'scripts/qslp-adapter-conformance.mjs');
fs.mkdirSync(path.dirname(script), { recursive: true });
fs.copyFileSync(path.join(sourceRoot, 'scripts/qslp-adapter-conformance.mjs'), script);
const descriptorPath = path.join(root, 'adapter.json');
process.once('exit', () => fs.rmSync(root, { recursive: true, force: true }));

function run(...args) {
  return spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });
}

function fixture() {
  const result = run('fixture');
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function check(descriptor, existingPath = null) {
  const inputPath = existingPath ?? path.join(root, `adapter-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(inputPath, `${JSON.stringify(descriptor, null, 2)}\n`);
  const before = fs.readFileSync(inputPath, 'utf8');
  const result = run('check', path.basename(inputPath), '--json');
  const after = fs.readFileSync(inputPath, 'utf8');
  assert.equal(after, before);
  assert.ok(result.stdout, `status=${result.status} stderr=${result.stderr}`);
  return { result, artifact: JSON.parse(result.stdout) };
}

test('valid fixture passes descriptor-only conformance without executing or mutating files', () => {
  const descriptor = fixture();
  fs.writeFileSync(descriptorPath, `${JSON.stringify(descriptor, null, 2)}\n`);
  const before = fs.readdirSync(root, { recursive: true }).sort();
  const { result, artifact } = check(descriptor, descriptorPath);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(artifact.payload.terminalStatus, 'COMPLETE');
  assert.equal(artifact.payload.executed, false);
  assert.equal(artifact.payload.readOnly, true);
  assert.equal(artifact.payload.counts.failed, 0);
  assert.ok(artifact.provenance.evidenceIds.length > 0);
  assert.deepEqual(fs.readdirSync(root, { recursive: true }).sort(), before);
});

for (const [name, mutate] of [
  ['missing lifecycle method', descriptor => { descriptor.methods = descriptor.methods.filter(method => method !== 'abort'); }],
  ['unsafe remote capability', descriptor => { descriptor.capabilities.unsupported = [{ name: 'remote-write', status: 'unsupported' }]; }],
  ['missing remote approval', descriptor => { descriptor.remoteEffects = [{ type: 'remote-write', approvalRequired: false }]; }],
  ['missing provenance preservation', descriptor => { descriptor.artifactEnvelope.preserves = descriptor.artifactEnvelope.preserves.filter(field => field !== 'provenance'); }],
  ['missing approval policy', descriptor => { delete descriptor.policy.approvalsRequired; }],
  ['unbounded limits', descriptor => { descriptor.limits.timeoutMs = 0; }],
]) {
  test(`${name} fails closed`, () => {
    const descriptor = fixture();
    mutate(descriptor);
    const { result, artifact } = check(descriptor);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(artifact.payload.terminalStatus, 'BLOCKED');
    assert.ok(artifact.payload.blockers.length > 0);
    assert.ok(artifact.payload.checks.some(checkRecord => checkRecord.status === 'failed'));
  });
}

test('URL input is rejected before any adapter content is read', () => {
  const before = fs.readdirSync(root, { recursive: true }).sort();
  const result = run('check', 'https://example.invalid/adapter.json', '--json');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /JSON or a local path/i);
  assert.deepEqual(fs.readdirSync(root, { recursive: true }).sort(), before);
});

test('descriptor inspection does not execute executable-looking values', () => {
  const descriptor = fixture();
  descriptor.identity.name = 'literal exec (child_process.spawn())';
  const { result, artifact } = check(descriptor);
  assert.equal(result.status, 1);
  assert.equal(artifact.payload.executed, false);
  assert.ok(artifact.payload.blockers.some(blocker => blocker.id === 'descriptor-only'));
  assert.equal(fs.existsSync(path.join(root, 'unexpected-side-effect')), false);
});
