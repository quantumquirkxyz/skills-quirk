import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('portable distribution matrix is complete and contains no duplicate targets', () => {
  const source = fs.readFileSync(path.resolve('.github/workflows/distribution-matrix.yml'), 'utf8');
  const matrixBlock = source.match(/matrix:\n([\s\S]*?)\n    timeout-minutes:/)?.[1];
  assert.ok(matrixBlock, 'matrix definition must be present');
  const os = matrixBlock.match(/^\s+os: \[([^\]]+)\]$/m)?.[1].split(',').map(item => item.trim());
  const nodeVersions = matrixBlock.match(/^\s+node-version: \[([^\]]+)\]$/m)?.[1].split(',').map(item => item.trim());
  assert.deepEqual(os, ['ubuntu-latest', 'macos-15-intel', 'windows-latest']);
  assert.deepEqual(nodeVersions, ['22.23.4', '24.24.0', '26.x']);
  assert.equal(new Set(os).size, os.length);
  assert.equal(new Set(nodeVersions).size, nodeVersions.length);
  assert.match(source, /fail-fast: false/);
  assert.match(source, /cancel-in-progress: false/);
  assert.match(source, /runs-on: \$\{\{ matrix\.os \}\}/);
});
