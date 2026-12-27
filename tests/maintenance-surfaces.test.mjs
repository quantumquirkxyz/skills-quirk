import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

test('security policy lists the current release line as supported', () => {
  const version = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
  const [major, minor] = version.split('.');
  const security = fs.readFileSync(path.join(root, 'SECURITY.md'), 'utf8');
  const row = security.match(new RegExp(`^\\|\\s*${major}\\.${minor}\\.x\\s*\\|\\s*([^|]+?)\\s*\\|$`, 'm'));
  assert.ok(row, `SECURITY.md must list the current ${major}.${minor}.x release line`);
  assert.match(row[1], /:white_check_mark:/, 'current release line must be marked supported');
});

test('validation workflow uses distinct, truthful step names', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/validate.yml'), 'utf8');
  const names = [...workflow.matchAll(/^\s*- name: (.+)$/gm)].map((match) => match[1].trim());
  assert.equal(new Set(names).size, names.length, 'workflow step names should be unique for readable CI output');
  assert.match(workflow, /- name: Prepare validation sandbox/);
  assert.match(workflow, /- name: Install discovery site dependencies/);
});
