import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

function readVersion() {
  return fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
}

function readSupportRows() {
  const text = fs.readFileSync(path.join(root, 'SECURITY.md'), 'utf8');
  const section = text.match(/## Supported Versions\s*([\s\S]*?)(?=\n## |$)/)?.[1] ?? '';
  return [...section.matchAll(/^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*$/gm)]
    .map((match) => [match[1].trim(), match[2].trim()]);
}

test('SECURITY.md support policy tracks current and previous minor releases', () => {
  const [majorText, minorText] = readVersion().split('.');
  const major = Number(majorText);
  const minor = Number(minorText);
  assert.ok(Number.isInteger(major) && Number.isInteger(minor) && minor > 0, 'VERSION must expose a usable major/minor release');

  const rows = new Map(readSupportRows());
  assert.equal(rows.get(`${major}.${minor}.x`), ':white_check_mark:', 'current minor must be supported');
  assert.equal(rows.get(`${major}.${minor - 1}.x`), ':white_check_mark:', 'previous minor must be supported');
  assert.equal(rows.get(`< ${major}.${minor - 1}`), ':x:', 'older minor releases must be unsupported');
});
