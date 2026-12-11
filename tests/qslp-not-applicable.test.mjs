import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { repositoryRoot } from './helpers/runtime-paths.mjs';

const sourceRoot = repositoryRoot(import.meta.url);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qslp-not-applicable-test-'));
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
  return JSON.parse(result.stdout);
}

test('NOT_APPLICABLE review verdicts require rationale and reviewer sign-off', () => {
  const campaign = run('run-all', '--write', '--json');
  const review = run('review-all', campaign.campaignId, '--write', '--json');
  const notApplicable = review.payload.reviews.filter(row => row.verdict === 'NOT_APPLICABLE');

  assert.ok(notApplicable.length > 0, 'expected at least one NOT_APPLICABLE review row');
  for (const row of notApplicable) {
    assert.equal(typeof row.rationale, 'string', `${row.reviewId} is missing NOT_APPLICABLE rationale`);
    assert.ok(row.rationale.trim(), `${row.reviewId} has an empty NOT_APPLICABLE rationale`);
    assert.equal(typeof row.reviewerSignoff, 'object', `${row.reviewId} is missing reviewer sign-off`);
    assert.ok(row.reviewerSignoff, `${row.reviewId} has an empty reviewer sign-off`);
  }
});
