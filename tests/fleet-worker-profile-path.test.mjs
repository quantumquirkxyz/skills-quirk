import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAllowedWorkerProfilePath } from '../.github/fleet/worker-runner.mjs';
import { mkdtemp, mkdir, symlink, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('worker profile paths stay inside the allowlisted directory', () => {
  const base = process.cwd();
  assert.match(resolveAllowedWorkerProfilePath('.github/fleet/worker.json', base), /\/\.github\/fleet\/worker\.json$/);
  for (const value of ['/tmp/profile.json', '../worker.json', '.github/fleet/../worker.json', '.github/fleet/worker.txt']) {
    assert.throws(() => resolveAllowedWorkerProfilePath(value, base), /worker profile/);
  }
});

test('worker profile symlinks cannot escape the allowlisted directory', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'fleet-profile-'));
  try {
    await mkdir(path.join(base, '.github', 'fleet'), { recursive: true });
    await writeFile(path.join(base, 'outside.json'), '{}');
    await symlink(path.join(base, 'outside.json'), path.join(base, '.github', 'fleet', 'escape.json'));
    assert.throws(
      () => resolveAllowedWorkerProfilePath('.github/fleet/escape.json', base),
      /symlink escapes|escapes/,
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
