import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('.');
const canonicalNames = new Set();
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (!entry.isDirectory()) continue;
    if (fs.existsSync(path.join(full, 'SKILL.md'))) canonicalNames.add(entry.name);
    else walk(full);
  }
};
walk(path.join(root, '.agents/skills'));

test('optional packs reference existing profile members without duplicating skill content', () => {
  const packs = JSON.parse(fs.readFileSync(path.join(root, 'packs/packs.json'), 'utf8')).packs;
  const profiles = JSON.parse(fs.readFileSync(path.join(root, '.agents/profiles.json'), 'utf8')).profiles;
  for (const [name, pack] of Object.entries(packs)) {
    assert.ok(profiles[pack.profile], `${name} references missing profile`);
    for (const skill of pack.skills) {
      assert.ok(profiles[pack.profile].includes(skill), `${name} skill is not in its profile: ${skill}`);
      assert.ok(canonicalNames.has(skill), `missing canonical skill: ${skill}`);
    }
  }
});
