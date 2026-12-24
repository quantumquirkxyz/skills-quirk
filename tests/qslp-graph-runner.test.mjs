import test from 'node:test';
import assert from 'node:assert/strict';
import { graphWaves, runGraph } from '../scripts/qslp-graph-runner.mjs';

test('graph runner executes dependency waves with bounded concurrency', async () => {
  const graph = { graphId: 'g', nodes: [{ nodeId:'a', capability:'a', dependencies:[] }, { nodeId:'b', capability:'b', dependencies:['a'] }, { nodeId:'c', capability:'c', dependencies:['a'] }] };
  assert.deepEqual(graphWaves(graph), [['a'], ['b','c']]);
  let active = 0; let max = 0;
  const result = await runGraph(graph, Object.fromEntries(['a','b','c'].map(id => [id, async () => { active++; max = Math.max(max, active); await new Promise(resolve => setTimeout(resolve, 2)); active--; return id; }])), { concurrency: 1 });
  assert.equal(result.status, 'succeeded'); assert.equal(max, 1);
  assert.ok(result.results.every(item => item.status === 'succeeded'));
});

test('failed or unsupported nodes block dependent graph completion', async () => {
  const graph = { graphId: 'g', nodes: [{ nodeId:'a', capability:'missing', dependencies:[] }, { nodeId:'b', capability:'b', dependencies:['a'] }] };
  const result = await runGraph(graph, { b: async () => 'b' });
  assert.equal(result.status, 'blocked'); assert.equal(result.results[0].reason, 'UNSUPPORTED_CAPABILITY');
});

test('graph validation rejects duplicate nodes, missing references, and self dependencies', () => {
  assert.throws(() => graphWaves({ graphId:'g', nodes:[{ nodeId:'a' }, { nodeId:'a' }] }), /DUPLICATE_NODE/);
  assert.throws(() => graphWaves({ graphId:'g', nodes:[{ nodeId:'a', dependencies:['missing'] }] }), /MISSING_DEPENDENCY/);
  assert.throws(() => graphWaves({ graphId:'g', nodes:[{ nodeId:'a', dependencies:['a'] }] }), /SELF_DEPENDENCY/);
});

test('conditional nodes fail closed when unknown and are skipped explicitly when false', async () => {
  const graph = { graphId:'conditional', nodes:[
    { nodeId:'optional', capability:'optional', dependencies:[], condition:'enabled' },
    { nodeId:'next', capability:'next', dependencies:['optional'] },
  ] };
  const unknown = await runGraph(graph, { optional: async () => true, next: async () => true });
  assert.equal(unknown.status, 'blocked');
  assert.equal(unknown.results[0].reason, 'UNSUPPORTED_CONDITION');

  const calls = [];
  const skipped = await runGraph(graph, {
    optional: async () => { calls.push('optional'); },
    next: async () => { calls.push('next'); },
  }, { conditions:{ enabled:false } });
  assert.equal(skipped.status, 'succeeded');
  assert.equal(skipped.results.find(result => result.nodeId === 'optional').status, 'skipped');
  assert.deepEqual(calls, ['next']);
});

test('graph concurrency must be a positive integer', async () => {
  await assert.rejects(() => runGraph({ graphId:'g', nodes:[] }, {}, { concurrency:0 }), /INVALID_CONCURRENCY/);
});
