import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const root = new URL('..', import.meta.url);

function frontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(match, 'skill must declare frontmatter');
  return match[1];
}

test('adapter-only routing skills declare their canonical routing relationship', async () => {
  const grill = frontmatter(await fs.readFile(new URL('.agents/skills/routing/grill-with-docs/SKILL.md', root), 'utf8'));
  const publish = frontmatter(await fs.readFile(new URL('.agents/skills/routing/publish-open-pr/SKILL.md', root), 'utf8'));
  assert.match(grill, /^role: ["']adapter["']$/m);
  assert.match(grill, /^canonicalSkill: ["']routing\/grilling["']$/m);
  assert.match(publish, /^role: ["']adapter["']$/m);
  assert.match(publish, /^canonicalSkill: null$/m);
  assert.match(publish, /publication boundary/i);
});
