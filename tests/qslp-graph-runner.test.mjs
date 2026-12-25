import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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

test('real software-delivery graph resolves workflowNode capabilities', async () => {
  const graph = JSON.parse(fs.readFileSync(path.resolve('orchestration/graphs/software-delivery.graph.json'), 'utf8'));
  const capabilities = new Set(graph.nodes.map(node => node.workflowNode));
  const handlers = Object.fromEntries([...capabilities].map(capability => [capability, async node => node.nodeId]));
  const result = await runGraph(graph, handlers, {
    conditions: { 'security-sensitive-change': false, 'review has findings': false, 'review clean': true },
    executionBudget: 30,
  });
  assert.equal(result.status, 'succeeded');
  assert.ok(result.results.some(item => item.status === 'skipped'));
});

test('executable graph nodes must declare capability or workflowNode', () => {
  assert.throws(() => graphWaves({ graphId:'missing-capability', nodes:[{ nodeId:'a', dependencies:[] }] }), /INVALID_CAPABILITY/);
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

test('graph runner stops before exceeding its execution budget', async () => {
  const calls = [];
  const graph = { graphId:'budget', nodes:[
    { nodeId:'a', capability:'run' },
    { nodeId:'b', capability:'run' },
  ] };
  const result = await runGraph(graph, { run: async node => { calls.push(node.nodeId); } }, { executionBudget:1 });
  assert.equal(result.status, 'blocked');
  assert.deepEqual(calls, ['a']);
  assert.equal(result.results.at(-1).status, 'budget-exhausted');
  assert.equal(result.results.at(-1).nodeId, 'b');
});

test('graph runner times out a node and does not start dependents', async () => {
  const calls = [];
  const graph = { graphId:'timeout', nodes:[
    { nodeId:'a', capability:'slow' },
    { nodeId:'b', capability:'next', dependencies:['a'] },
  ] };
  const result = await runGraph(graph, {
    slow: async () => new Promise(() => {}),
    next: async () => { calls.push('next'); },
  }, { nodeTimeoutMs:5 });
  assert.equal(result.status, 'blocked');
  assert.equal(result.results[0].status, 'timeout');
  assert.deepEqual(calls, []);
});

test('timeout aborts cooperative handlers before they can continue side effects', async () => {
  let sideEffectAfterTimeout = false;
  const graph = { graphId:'cooperative-timeout', nodes:[{ nodeId:'a', capability:'slow' }] };
  const result = await runGraph(graph, {
    slow: async (_node, { signal }) => {
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 50);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve();
        }, { once:true });
      });
      if (!signal.aborted) sideEffectAfterTimeout = true;
    },
  }, { nodeTimeoutMs:5 });
  assert.equal(result.results[0].status, 'timeout');
  assert.equal(sideEffectAfterTimeout, false);
});

test('graph runner propagates cancellation and does not start dependents', async () => {
  const controller = new AbortController();
  controller.abort();
  const calls = [];
  const graph = { graphId:'cancel', nodes:[
    { nodeId:'a', capability:'run' },
    { nodeId:'b', capability:'run', dependencies:['a'] },
  ] };
  const result = await runGraph(graph, { run: async node => { calls.push(node.nodeId); } }, { signal:controller.signal });
  assert.equal(result.status, 'cancelled');
  assert.deepEqual(calls, []);
});
