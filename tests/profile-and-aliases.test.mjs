import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const root = path.resolve('.');

test('installation profiles are explicit and keep core discovery lean', () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, '.agents/profiles.json'), 'utf8'));
  assert.equal(config.default, 'core-delivery');
  assert.ok(config.profiles['core-delivery'].length <= 18);
  for (const name of config.profiles['core-delivery']) {
    assert.ok(fs.existsSync(path.join(root, '.agents/skills', name, 'SKILL.md')), `missing profile skill: ${name}`);
  }
});

test('profile sync installs only selected public skills and records the profile', () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'quirk-profile-test-'));
  const output = execFileSync(process.execPath, [
    '.agents/skills/platform/sync-bundle.mjs', target, '--profile=core-delivery', '--write',
  ], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const result = JSON.parse(output);
  assert.equal(result.status, 'pass');
  const install = JSON.parse(fs.readFileSync(path.join(target, '.agents/quirk-install.json'), 'utf8'));
  assert.equal(install.installationProfile, 'core-delivery');
  const links = fs.readdirSync(path.join(target, '.claude/skills'));
  assert.equal(links.length, 15);
  assert.ok(links.includes('implement'));
  assert.ok(!links.includes('physics-astro'));
});

test('full profile installs routing and setup skills into a portable target', () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'quirk-all-profile-test-'));
  const output = execFileSync(process.execPath, [
    '.agents/skills/platform/sync-bundle.mjs', target, '--profile=all', '--write',
  ], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const result = JSON.parse(output);
  assert.equal(result.status, 'pass');
  const install = JSON.parse(fs.readFileSync(path.join(target, '.agents/quirk-install.json'), 'utf8'));
  assert.equal(install.installationProfile, 'all');
  for (const name of ['ask-to', 'setup-quirk-skills']) {
    const link = path.join(target, '.claude', 'skills', name);
    assert.ok(fs.lstatSync(link).isSymbolicLink(), `missing compatibility link: ${name}`);
  }
});

test('incremental sync keeps a modified managed platform script protected', () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'quirk-managed-update-test-'));
  execFileSync(process.execPath, [
    '.agents/skills/platform/sync-bundle.mjs', target, '--profile=all', '--write',
  ], { cwd: root, encoding: 'utf8' });
  const script = path.join(target, '.agents/skills/platform/sync-bundle.mjs');
  fs.appendFileSync(script, '\n');
  const preview = spawnSync(process.execPath, [
    '.agents/skills/platform/sync-bundle.mjs', target, '--profile=all', '--incremental',
  ], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  assert.equal(preview.status, 1);
  assert.match(preview.stdout, /"status":\s*"blocked"/, 'a locally modified managed script must remain protected');
});

test('deprecated aliases resolve to one canonical target', () => {
  const aliases = JSON.parse(fs.readFileSync(path.join(root, 'aliases.json'), 'utf8')).aliases;
  const canonicalFiles = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory() && fs.existsSync(path.join(full, 'SKILL.md'))) canonicalFiles.push(entry.name);
      else if (entry.isDirectory()) walk(full);
    }
  };
  walk(path.join(root, '.agents/skills'));
  for (const [alias, entry] of Object.entries(aliases)) {
    assert.equal(entry.status, 'deprecated');
    assert.notEqual(alias, entry.target);
    assert.ok(canonicalFiles.includes(entry.target), `missing alias target: ${entry.target}`);
  }
});
