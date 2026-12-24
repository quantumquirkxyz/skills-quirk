import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { validateJson } from '../.agents/skills/platform/json-schema-validator.mjs';

const workflowPaths = [
  '.github/workflows/fleet-worker.yml',
  '.agents/skills/routing/parallel-issue-fleet/assets/github-actions/fleet-worker.yml',
];
const read = file => fs.readFileSync(path.resolve(file), 'utf8');

test('fleet workflow gives repository write authority only to isolated publication', () => {
  for (const file of workflowPaths) {
    const source = read(file);
    const implement = source.slice(source.indexOf('  implement:'), source.indexOf('\n  publish:'));
    const publish = source.slice(source.indexOf('\n  publish:'));

    assert.match(source, /^permissions:\n  contents: read$/m, file);
    assert.match(implement, /permissions:\n      contents: read/, file);
    assert.doesNotMatch(implement, /GITHUB_TOKEN|contents: write|git push/, file);
    assert.match(implement, /FLEET_BASE_SHA: \$\{\{ inputs\.base_sha \}\}/, file);
    assert.match(implement, /--base-revision "\$FLEET_BASE_SHA"/, file);
    assert.match(implement, /\[\[ ! "\$FLEET_BASE_SHA" =~ \^\[0-9a-fA-F\]\{40\}\$ \]\]/, file);
    assert.match(implement, /git add -N -- \./, file);
    assert.match(implement, /:!\.github\/workflows\/\*\*/, file);
    assert.match(implement, /:!\.github\/fleet\/\*\*/, file);
    assert.match(implement, /realpath -e "\$FLEET_IMPLEMENT_ARTIFACT"/, file);

    assert.match(publish, /needs: implement/, file);
    assert.match(publish, /contents: write/, file);
    assert.match(publish, /GITHUB_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/, file);
    assert.match(publish, /git apply --check --index/, file);
    assert.match(publish, /implementation-artifact\.json/, file);
    assert.match(publish, /\.github\/fleet\/implement-artifact\.schema\.json/, file);
    assert.doesNotMatch(publish, /npm test|npm run lint|bash \.github\/fleet\/quality\.sh/, file);
  }
});

test('fleet ImplementArtifact schema rejects incomplete or false-completion handoffs', () => {
  const schema = JSON.parse(read('.github/fleet/implement-artifact.schema.json'));
  const valid = {
    status:'partial',
    nextConsumer:'publish-open-pr',
    validation:{ acceptanceCriteriaMet:true },
    qualityGateResults:{ gateIde:'skipped', gatePreCommit:'pass', gateCi:'skipped' },
    commitSha:'a'.repeat(40),
    branch:'fleet/issue-1',
  };
  assert.deepEqual(validateJson(schema, valid), []);
  assert.ok(validateJson(schema, { ...valid, branch:undefined }).length > 0);
  assert.ok(validateJson(schema, { ...valid, status:'completed' }).length > 0);
});

test('fleet workflow third-party actions are pinned to full commit SHAs', () => {
  for (const file of workflowPaths) {
    const refs = [...read(file).matchAll(/uses:\s*([^\s]+)/g)].map(match => match[1]).filter(ref => !ref.startsWith('./'));
    assert.ok(refs.length > 0, file);
    for (const ref of refs) assert.match(ref, /@[a-f0-9]{40}$/, `${file}: ${ref}`);
  }
});

test('OpenCode worker profile pins its package version in canonical and installed copies', () => {
  for (const file of [
    '.github/fleet/worker.json',
    '.agents/skills/routing/parallel-issue-fleet/assets/workers/opencode.json',
  ]) {
    const profile = JSON.parse(read(file));
    assert.deepEqual(profile.setup[0].slice(0, 3), ['npm', 'install', '-g'], file);
    assert.match(profile.setup[0][3], /^opencode-ai@\d+\.\d+\.\d+$/, file);
  }
});

test('fleet publisher schema validator is bundled with the template', () => {
  const installed = read('.github/fleet/json-schema-validator.mjs');
  const asset = read('.agents/skills/routing/parallel-issue-fleet/assets/github-actions/json-schema-validator.mjs');
  assert.equal(installed, asset);
  for (const file of workflowPaths) assert.match(read(file), /from '\.\/\.github\/fleet\/json-schema-validator\.mjs'/, file);
});
