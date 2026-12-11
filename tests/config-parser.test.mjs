import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontmatter, parseScalar, parseYaml } from '../scripts/lib/config-parser.mjs';

test('parseScalar preserves supported booleans, arrays, and quoted values', () => {
  assert.equal(parseScalar('true'), true);
  assert.equal(parseScalar('false'), false);
  assert.deepEqual(parseScalar('["alpha", beta]'), ['alpha', 'beta']);
  assert.equal(parseScalar('"quoted value"'), 'quoted value');
});

test('parseYaml parses JSON-formatted registry configuration', () => {
  assert.deepEqual(parseYaml('{"name":"quirk-skills","version":"4.4.0"}'), {
    name: 'quirk-skills',
    version: '4.4.0',
  });
});

test('parseYaml parses the registry subset with block sequences', () => {
  assert.deepEqual(parseYaml([
    'name: quirk-skills',
    'enabled: true',
    'capabilities:',
    '  - "read-files"',
    '  - write-files',
  ].join('\n')), {
    name: 'quirk-skills',
    enabled: true,
    capabilities: ['read-files', 'write-files'],
  });
});

test('parseFrontmatter returns metadata and ignores the document body', () => {
  const document = [
    '---',
    'name: example-skill',
    'capabilities: ["read-files", "write-files"]',
    '---',
    'name: body text must not be parsed as metadata',
  ].join('\n');

  assert.deepEqual(parseFrontmatter(document), {
    name: 'example-skill',
    capabilities: ['read-files', 'write-files'],
  });
});

test('parseFrontmatter returns an empty object when delimiters are absent', () => {
  assert.deepEqual(parseFrontmatter('# No metadata'), {});
});
