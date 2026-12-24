import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function filesBelow(directory) {
  return fs.readdirSync(directory, { withFileTypes:true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return filesBelow(file);
    return /\.(?:yml|yaml)$/.test(entry.name) ? [file] : [];
  });
}

test('all third-party actions in repository workflows use full commit SHA pins', () => {
  const files = [...filesBelow('.github'), '.agents/skills/routing/parallel-issue-fleet/assets/github-actions/fleet-worker.yml'];
  let actionCount = 0;
  for (const file of files) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*-?\s*uses:\s*([^\s#]+)/);
      if (!match || match[1].startsWith('./')) continue;
      actionCount += 1;
      assert.match(match[1], /@[a-f0-9]{40}$/, `${file}: ${match[1]}`);
    }
  }
  assert.ok(actionCount > 0);
});
