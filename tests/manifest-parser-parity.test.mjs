import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from '../.agents/skills/platform/manifest-parser.mjs';

test('manifest parser preserves known drift cases', () => {
  const parsed = parseFrontmatter(`---
inline: ["one", "two"]
comma: one, two
hyphen-key: value
under_score: value
empty:
nullish: "null"
---`);
  assert.deepEqual(parsed.inline, ['one', 'two']);
  assert.equal(parsed.comma, 'one, two');
  assert.equal(parsed['hyphen-key'], 'value');
  assert.equal(parsed.under_score, 'value');
  assert.deepEqual(parsed.empty, []);
  assert.equal(parsed.nullish, 'null');
});

test('canonical parser normalizes every canonical skill frontmatter', () => {
  const root = path.join(process.cwd(), '.agents', 'skills');
  const files = [];
  for (const domain of fs.readdirSync(root, { withFileTypes: true })) {
    if (!domain.isDirectory() || domain.name === 'platform') continue;
    for (const skill of fs.readdirSync(path.join(root, domain.name), { withFileTypes: true })) {
      const file = path.join(root, domain.name, skill.name, 'SKILL.md');
      if (skill.isDirectory() && fs.existsSync(file)) files.push(file);
    }
  }
  assert.equal(files.length, 273);
  for (const file of files) {
    const parsed = parseFrontmatter(fs.readFileSync(file, 'utf8'));
    assert.equal(typeof parsed, 'object');
    assert.ok(parsed.name || parsed.description, file);
  }
});
