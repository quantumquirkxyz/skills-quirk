import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const script = path.join(root, 'scripts/check-release-metadata.mjs');
const run = (cwd = root, env = {}) => {
  try { return { status: 0, output: execFileSync(process.execPath, [script], { cwd, env: { ...process.env, ...env }, encoding: 'utf8' }) }; }
  catch (error) { return { status: error.status ?? 1, output: `${error.stdout ?? ''}${error.stderr ?? ''}` }; }
};

function fixture({ release = true } = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'quirk-release-gate-'));
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });
  git('init', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Release Test');
  fs.mkdirSync(path.join(cwd, '.no-hooks'));
  git('config', 'core.hooksPath', path.join(cwd, '.no-hooks'));
  fs.writeFileSync(path.join(cwd, 'VERSION'), '1.0.0\n');
  fs.writeFileSync(path.join(cwd, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n- test\n');
  fs.writeFileSync(path.join(cwd, 'README.md'), 'initial\n');
  git('add', '.'); git('commit', '-m', 'test: initialize release fixture');
  if (release) {
    fs.writeFileSync(path.join(cwd, 'VERSION'), '1.0.1\n');
    fs.writeFileSync(path.join(cwd, 'CHANGELOG.md'), '# Changelog\n\n## [Unreleased]\n- shipping change\n\n## [1.0.0]\n\n## [1.0.1]\n');
    git('add', 'VERSION', 'CHANGELOG.md'); git('commit', '-m', 'test: add release metadata');
    fs.writeFileSync(path.join(cwd, 'README.md'), 'changed\n');
    fs.writeFileSync(path.join(cwd, 'app.js'), 'shipping change\n');
    git('add', 'README.md', 'app.js'); git('commit', '-m', 'test: add shipping change');
  } else {
    fs.writeFileSync(path.join(cwd, 'README.md'), 'changed\n');
    git('add', 'README.md'); git('commit', '-m', 'test: add shipping change');
  }
  return cwd;
}

const removeFixture = (cwd) => fs.rmSync(cwd, { recursive: true, force: true });

test('release metadata gate evaluates the current merge-base diff safely', () => {
  const cwd = fixture();
  const result = run(cwd, { RELEASE_METADATA_BASE: 'HEAD^^' });
  removeFixture(cwd);
  assert.equal(result.status, 0);
  assert.match(result.output, /required update present/);
});

test('push context evaluates the complete push range, not only the latest generated-output commit', () => {
  const cwd = fixture();
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
  const before = execFileSync('git', ['rev-parse', 'HEAD^^'], { cwd, encoding: 'utf8' }).trim();
  const result = run(cwd, { GITHUB_EVENT_BEFORE: before, RELEASE_METADATA_BASE: '' });
  removeFixture(cwd);
  assert.equal(result.status, 0);
  assert.match(result.output, /required update present/);
  assert.equal(head.length, 40);
});

test('pull request context evaluates the base-to-head range', () => {
  const cwd = fixture();
  const base = execFileSync('git', ['rev-parse', 'HEAD^^'], { cwd, encoding: 'utf8' }).trim();
  execFileSync('git', ['update-ref', 'refs/remotes/origin/main', base], { cwd });
  const result = run(cwd, { GITHUB_BASE_REF: 'main' });
  removeFixture(cwd);
  assert.equal(result.status, 0);
  assert.match(result.output, /required update present/);
});

test('documentation commits after a release metadata commit do not require another VERSION bump', () => {
  const cwd = fixture();
  fs.writeFileSync(path.join(cwd, 'README.md'), 'post-release documentation\n');
  execFileSync('git', ['add', 'README.md'], { cwd });
  execFileSync('git', ['commit', '-m', 'docs: clarify installation'], { cwd, stdio: 'ignore' });
  const result = run(cwd);
  removeFixture(cwd);
  assert.equal(result.status, 0);
  assert.match(result.output, /documentation-only changes accepted/);
});

test('shipping commits after an already recorded version do not require repeating release metadata', () => {
  const cwd = fixture();
  fs.writeFileSync(path.join(cwd, 'app.js'), 'follow-up implementation\n');
  execFileSync('git', ['add', 'app.js'], { cwd });
  execFileSync('git', ['commit', '-m', 'fix: follow up in current release'], { cwd, stdio: 'ignore' });
  const result = run(cwd);
  removeFixture(cwd);
  assert.equal(result.status, 0);
  assert.match(result.output, /covered by existing version 1\.0\.1/);
});

test('shipping changes without VERSION fail even after a documentation commit', () => {
  const cwd = fixture({ release: false });
  try {
    fs.writeFileSync(path.join(cwd, 'README.md'), 'post-release documentation\n');
    execFileSync('git', ['add', 'README.md'], { cwd });
    execFileSync('git', ['commit', '-m', 'docs: clarify installation'], { cwd, stdio: 'ignore' });
    fs.writeFileSync(path.join(cwd, 'app.js'), 'shipping change\n');
    execFileSync('git', ['add', 'app.js'], { cwd });
    execFileSync('git', ['config', 'core.hooksPath', path.join(cwd, '.no-hooks')], { cwd });
    execFileSync('git', ['commit', '-m', 'feat: shipping change'], { cwd, stdio: 'ignore' });
    const result = run(cwd, { RELEASE_METADATA_BASE: 'HEAD^^' });
    assert.equal(result.status, 1);
    assert.match(result.output, /shipping changes must update VERSION/);
  } finally {
    removeFixture(cwd);
  }
});

test('release metadata exemptions are explicit and bounded', () => {
  const cwd = fixture({ release: false });
  const env = { RELEASE_METADATA_BASE: 'HEAD^' };
  try {
    assert.equal(run(cwd, { ...env, RELEASE_METADATA_EXEMPTION: 'generated-only' }).status, 1);
    assert.equal(run(cwd, { ...env, RELEASE_METADATA_EXEMPTION: 'emergency-maintenance' }).status, 1);
    assert.equal(run(cwd, { ...env, RELEASE_METADATA_EXEMPTION: 'emergency-maintenance', RELEASE_METADATA_EXEMPTION_REASON: 'incident fix' }).status, 0);
    assert.equal(run(cwd, { ...env, RELEASE_METADATA_EXEMPTION: 'nope' }).status, 1);
  } finally {
    removeFixture(cwd);
  }
});
