import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const repo = path.resolve('.');
const script = path.join(repo, 'scripts', 'setup-quirk-skills.sh');

function run(args) {
  return new Promise((resolve) => {
    const child = spawn('bash', [script, ...args], { cwd: repo });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code) => resolve({ code, stderr }));
  });
}

test('legacy setup refuses the repository root without modifying it', async () => {
  const marker = path.join(repo, '.setup-guard-test-marker');
  await import('node:fs/promises').then(({ writeFile }) => writeFile(marker, 'preserve'));
  try {
    const result = await run([repo]);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /target overlaps/i);
    assert.equal(await readFile(marker, 'utf8'), 'preserve');
  } finally {
    await rm(marker, { force: true });
  }
});
