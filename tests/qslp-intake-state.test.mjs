import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { repositoryRoot } from './helpers/runtime-paths.mjs';

const sourceRoot = repositoryRoot(import.meta.url);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qslp-intake-state-test-'));
for (const relative of ['.agents', '.claude', 'scripts/qslp-autopilot.mjs', 'scripts/qslp', 'skills-lock.json', 'package.json']) {
  fs.cpSync(path.join(sourceRoot, relative), path.join(root, relative), { recursive: true, dereference: false });
}
process.once('exit', () => fs.rmSync(root, { recursive: true, force: true }));

const script = path.join(root, 'scripts', 'qslp-autopilot.mjs');

function run(...args) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  });
  assert.ok(result.stdout.trim(), `${args.join(' ')} produced no JSON output: ${result.stderr}`);
  return { result, artifact: JSON.parse(result.stdout) };
}

test('campaigns start in INTAKE and transition to INVENTORYING', () => {
  const started = run('run-all', '--write', '--json');
  assert.equal(started.result.status, 0, started.result.stderr);
  assert.equal(started.artifact.protocol, 'QSLP');
  assert.equal(started.artifact.state, 'INTAKE');
  assert.equal(started.artifact.phases.intake.state, 'INTAKE');

  const inventorying = run('resume', started.artifact.campaignId, '--write', '--json');
  assert.equal(inventorying.result.status, 0, inventorying.result.stderr);
  assert.equal(inventorying.artifact.campaignId, started.artifact.campaignId);
  assert.equal(inventorying.artifact.state, 'INVENTORYING');
  assert.equal(inventorying.artifact.phases.intake.state, 'INTAKE');
});
