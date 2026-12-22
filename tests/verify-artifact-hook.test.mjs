import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const hook = path.join(process.cwd(), '.agents/skills/platform/hooks/verify-artifact.mjs');

function run(artifact) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'artifact-hook-')), 'artifact.json');
  fs.writeFileSync(file, JSON.stringify(artifact));
  return spawnSync(process.execPath, [hook], { env: { ...process.env, QUIRK_IMPLEMENT_ARTIFACT: file }, encoding: 'utf8' });
}

test('artifact hook rejects incomplete and stale evidence', () => {
  assert.notEqual(run({ operationId: 'op-1', status: 'succeeded' }).status, 0);
  assert.notEqual(run({
    operationId: 'op-2',
    status: 'completed',
    fixedPoint: { validated: false },
    gates: [{ name: 'validate', status: 'fail' }],
  }).status, 0);
});

test('artifact hook accepts complete success evidence', () => {
  const result = run({
    operationId: 'op-3',
    status: 'succeeded',
    fixedPoint: { validated: true },
    gates: [{ name: 'validate', status: 'pass' }],
  });
  assert.equal(result.status, 0, result.stderr);
});
