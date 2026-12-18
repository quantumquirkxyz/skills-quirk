import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const packageJson = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const action = fs.readFileSync('.github/actions/setup-node-runtime/action.yml', 'utf8');
const workflow = fs.readFileSync('.github/workflows/distribution-matrix.yml', 'utf8');

test('runtime support metadata stays aligned across package, action, and CI', () => {
  assert.equal(packageJson.engines.node, '>=22.14.0');
  assert.match(action, /default:\s*['"]?24\.24\.0/);
  for (const runtime of ['22.23.4', '24.24.0', '26.x']) {
    assert.match(workflow, new RegExp(runtime.replace('.', '\\.'), 'u'));
  }
});
