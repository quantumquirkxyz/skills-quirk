import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCommandOptions } from '../scripts/qslp/command-options.mjs';

function parse(...argv) {
  return parseCommandOptions([...argv]);
}

function failsWith(message, ...argv) {
  assert.throws(() => parse(...argv), error => {
    assert.equal(error.message, message);
    assert.equal(error.code, 2);
    return true;
  });
}

test('normalizes run-all options without losing repeated or ordered values', () => {
  assert.deepEqual(parse(
    'run-all',
    '--write',
    '--json',
    '--mode', 'full_lifecycle',
    '--policy', 'policy.json',
    '--profile', 'release',
  ), {
    command: 'run-all',
    json: true,
    write: true,
    policy: 'policy.json',
    mode: 'full_lifecycle',
    id: null,
    sources: [],
    capabilities: [],
    tag: null,
    effect: null,
    attemptId: null,
    profile: 'release',
  });
});

test('normalizes command-specific repeated values and positional identifiers', () => {
  assert.deepEqual(parse(
    'research-all',
    'qslp-campaign-123456',
    '--source', 'https://example.test/one',
    '--source', 'https://example.test/two',
  ).sources, ['https://example.test/one', 'https://example.test/two']);

  assert.deepEqual(parse(
    'route-all',
    'qslp-campaign-123456',
    '--capability', 'skill-a',
    '--capability', 'skill-b',
  ).capabilities, ['skill-a', 'skill-b']);

  assert.equal(parse('checkpoint-replay', 'qslp-campaign-123456', 'checkpoint-1').attemptId, 'checkpoint-1');
});

test('fails closed for unsupported commands, options, and missing values', () => {
  failsWith('run is no longer a target command; use run-all', 'run');
  failsWith('unknown command "not-a-command"; use --help', 'not-a-command');
  failsWith('--policy requires a path', 'run-all', '--policy');
  failsWith('--source requires a URL', 'research-all', 'qslp-campaign-123456', '--source', '--json');
  failsWith('unknown option "--unknown"; use --help', 'run-all', '--unknown');
  failsWith('status requires a campaignId', 'status');
  failsWith('route-all requires a campaignId and at least one --capability', 'route-all', 'qslp-campaign-123456');
});

test('returns help for empty or explicit help input', () => {
  assert.deepEqual(parse(), { command: 'help' });
  assert.deepEqual(parse('--help'), { command: 'help' });
  assert.deepEqual(parse('run-all', '--help'), { command: 'help' });
});
