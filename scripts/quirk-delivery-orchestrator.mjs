#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { compileWorkflow } from './compile-workflow.mjs';
import { validateJson } from '../.agents/skills/platform/json-schema-validator.mjs';
import { graphWaves } from './qslp-graph-runner.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const schemaPath = path.join(root, 'schema/workflow-checkpoint.schema.json');
const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
const now = () => new Date().toISOString();
const digest = text => `sha256:${createHash('sha256').update(text).digest('hex')}`;
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const usage = 'Usage: quirk-delivery-orchestrator.mjs validate --workflow software-delivery | plan --ticket ticket.json | preview --ticket ticket.json | checkpoint --campaign ID [--fixed-point sha256:...] | status --campaign ID | resume --campaign ID --fixed-point sha256:...';
function parseOptions(args) {
  const command = args.shift();
  const options = {};
  while (args.length) {
    const key = args.shift();
    if (!['--workflow', '--ticket', '--campaign', '--fixed-point'].includes(key) || !args.length || options[key]) throw new Error(`invalid or duplicate option: ${key}`);
    options[key] = args.shift();
  }
  return { command, options };
}
function readTicket(file) {
  const absolute = path.resolve(file);
  const value = JSON.parse(fs.readFileSync(absolute, 'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('ticket must be a JSON object');
  const title = value.title ?? value.ticket?.title;
  const acceptance = value.acceptanceCriteria ?? value.acceptance ?? value.ticket?.acceptanceCriteria;
  if (typeof title !== 'string' || !title.trim() || !Array.isArray(acceptance) || !acceptance.length) throw new Error('ticket must contain a non-empty title and acceptanceCriteria array');
  return { file: path.relative(root, absolute), value, digest: digest(fs.readFileSync(absolute, 'utf8')) };
}
function project(manifest, ticket) {
  const waves = graphWaves(manifest.graph);
  const nodes = manifest.workflow.nodes.map(node => ({
    nodeId: node.nodeId, role: node.role, skill: node.skill,
    permissions: { allowed: node.allowedEffects, forbidden: node.forbiddenEffects },
    approval: node.approval, condition: node.condition ?? null,
    failureRoute: node.failureRoute, timeoutMs: node.timeoutMs
  }));
  return { workflowId: manifest.workflow.workflowId, version: manifest.workflow.version, ticket: { path: ticket.file, title: ticket.value.title ?? ticket.value.ticket?.title, fixedPoint: ticket.digest }, nodes, parallelWaves: waves, reviewFixLoop: manifest.workflow.reviewFixLoop, sideEffectsExecuted: false };
}
function campaignDir(id) {
  if (!idPattern.test(id) || id === '.' || id === '..') throw new Error('invalid campaign id');
  const target = path.resolve(root, 'artifacts/delivery', id);
  if (!target.startsWith(path.resolve(root, 'artifacts/delivery') + path.sep)) throw new Error('campaign path escapes artifact root');
  return target;
}
async function run(args) {
  const { command, options } = parseOptions(args);
  if (!command || command === '--help') { process.stdout.write(`${usage}\n`); return; }
  if (command === 'validate') {
    if (options['--workflow'] !== 'software-delivery' || Object.keys(options).length !== 1) throw new Error('validate requires --workflow software-delivery');
    const manifest = compileWorkflow(options['--workflow']);
    process.stdout.write(`${JSON.stringify({ valid: true, workflowId: manifest.workflow.workflowId, digest: manifest.digest, sideEffectsExecuted: false })}\n`);
    return;
  }
  if (command === 'plan' || command === 'preview') {
    if (!options['--ticket'] || Object.keys(options).length !== 1) throw new Error(`${command} requires --ticket ticket.json`);
    const manifest = compileWorkflow();
    const plan = project(manifest, readTicket(options['--ticket']));
    if (command === 'preview') process.stdout.write(`${JSON.stringify({ ...plan, preview: true, noExternalAgents: true, noRemoteMutation: true }, null, 2)}\n`);
    else process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    return;
  }
  if (command === 'checkpoint') {
    const id = options['--campaign'];
    if (!id || Object.keys(options).some(key => !['--campaign','--fixed-point'].includes(key))) throw new Error('checkpoint requires --campaign ID and accepts optional --fixed-point sha256:...');
    const suppliedFixedPoint = options['--fixed-point'];
    if (suppliedFixedPoint && !/^sha256:[a-f0-9]{64}$/.test(suppliedFixedPoint)) throw new Error('--fixed-point must be a sha256 digest');
    const dir = campaignDir(id);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'checkpoint.json');
    if (fs.existsSync(file)) throw new Error('checkpoint already exists; refusing to overwrite immutable checkpoint');
    const time = now();
    const record = { schemaVersion:'1.0', artifactType:'workflow-checkpoint', artifactId:`checkpoint-${id}`, campaignId:id, traceId:`trace-${id}`, workflowId:'software-delivery', status:suppliedFixedPoint ? 'in-progress' : 'blocked', currentNode:'implement', completedNodes:[], failedNodes:[], attempts:[], artifacts:[], fixedPoint:{digest:suppliedFixedPoint ?? digest('not-captured-preview-only'),capturedAt:time}, approvals:[], pendingEffects:[], unknownEffects:[], nextAction:suppliedFixedPoint ? 'checkpoint captured; no node execution is available in preview runner' : 'provide an exact fixed point before any resume; preview only', createdAt:time, updatedAt:time };
    const errors = validateJson(schema, record);
    if (errors.length) throw new Error(`checkpoint schema invalid: ${errors.join('; ')}`);
    fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, { flag:'wx' });
    process.stdout.write(`${JSON.stringify({ campaignId:id, checkpoint:file, status:record.status, sideEffectsExecuted:false })}\n`);
    return;
  }
  if (command === 'status') {
    const id = options['--campaign'];
    if (!id || Object.keys(options).length !== 1) throw new Error('status requires --campaign ID');
    const file = path.join(campaignDir(id), 'checkpoint.json');
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    const errors = validateJson(schema, record);
    if (errors.length) throw new Error(`checkpoint schema invalid: ${errors.join('; ')}`);
    process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
    return;
  }
  if (command === 'resume') {
    const id = options['--campaign'];
    const expected = options['--fixed-point'];
    if (!id || !expected || Object.keys(options).length !== 2 || !/^sha256:[a-f0-9]{64}$/.test(expected)) throw new Error('resume requires --campaign ID and exact --fixed-point sha256 digest');
    const record = JSON.parse(fs.readFileSync(path.join(campaignDir(id), 'checkpoint.json'), 'utf8'));
    const errors = validateJson(schema, record);
    if (errors.length) throw new Error(`checkpoint schema invalid: ${errors.join('; ')}`);
    const status = record.unknownEffects.length ? 'outcome-unknown' : record.fixedPoint.digest !== expected ? 'stale-input' : record.status;
    process.stdout.write(`${JSON.stringify({ campaignId:id, status, currentNode:record.currentNode, nextAction: status === 'outcome-unknown' ? 'reconcile each unknown operationId; never retry blindly' : status === 'stale-input' ? 'stop and replan against the current fixed point' : 'checkpoint is current; external runtime execution is not implemented', executionImplemented:false, sideEffectsExecuted:false })}\n`);
    return;
  }
  throw new Error(`unknown command: ${command}`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).catch(error => { process.stderr.write(`${error.message}\n${usage}\n`); process.exitCode = 1; });
}
