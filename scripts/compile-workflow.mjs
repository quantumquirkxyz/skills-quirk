#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseYaml } from './lib/config-parser.mjs';
import { graphWaves } from './qslp-graph-runner.mjs';
import { validateJson } from '../.agents/skills/platform/json-schema-validator.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputPath = path.join(root, 'orchestration/generated/software-delivery.manifest.json');
const fail = message => { throw new Error(message); };
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const canonical = value => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
};
const sha256 = text => createHash('sha256').update(text).digest('hex');

export function validateTypedArtifactContracts(workflow) {
  if (!Array.isArray(workflow.inputArtifacts) || workflow.inputArtifacts.length === 0) fail('workflow must declare inputArtifacts');
  if (!Array.isArray(workflow.outputArtifacts) || workflow.outputArtifacts.length === 0) fail('workflow must declare outputArtifacts');
  const nodeById = new Map(workflow.nodes.map(node => [node.nodeId, node]));
  const workflowInputs = new Set(workflow.inputArtifacts);
  for (const node of workflow.nodes) {
    if (!Array.isArray(node.inputArtifacts) || node.inputArtifacts.length === 0) fail(`node ${node.nodeId} must declare typed inputArtifacts`);
    if (!Array.isArray(node.outputArtifacts) || node.outputArtifacts.length === 0) fail(`node ${node.nodeId} must declare typed outputArtifacts`);
    if (new Set(node.inputArtifacts).size !== node.inputArtifacts.length) fail(`duplicate input artifact on ${node.nodeId}`);
    if (new Set(node.outputArtifacts).size !== node.outputArtifacts.length) fail(`duplicate output artifact on ${node.nodeId}`);
    const available = new Set([...workflowInputs, ...(node.dependencies ?? []).flatMap(id => nodeById.get(id)?.outputArtifacts ?? [])]);
    for (const artifact of node.inputArtifacts) if (!available.has(artifact)) fail(`node ${node.nodeId} input artifact is not produced by its handoff frontier: ${artifact}`);
  }
}

export function compileWorkflow(workflowId = 'software-delivery') {
  if (workflowId !== 'software-delivery') fail(`unknown workflow: ${workflowId}`);
  const workflow = parseYaml(fs.readFileSync(path.join(root, 'orchestration/workflows/software-delivery.yaml'), 'utf8'));
  const graph = readJson(path.join(root, 'orchestration/graphs/software-delivery.graph.json'));
  const policy = parseYaml(fs.readFileSync(path.join(root, 'orchestration/policies/effects.yaml'), 'utf8'));
  const recovery = parseYaml(fs.readFileSync(path.join(root, 'orchestration/policies/recovery.yaml'), 'utf8'));
  if (workflow.workflowId !== workflowId || workflow.schemaVersion !== '1.0') fail('workflow identity or schemaVersion is invalid');
  if (!Array.isArray(workflow.nodes) || !Array.isArray(graph.nodes)) fail('workflow and graph nodes must be arrays');
  validateTypedArtifactContracts(workflow);
  const nodeIds = new Set(workflow.nodes.map(node => node.nodeId));
  if (nodeIds.size !== workflow.nodes.length) fail('duplicate workflow node id');
  const graphIds = new Set(graph.nodes.map(node => node.nodeId));
  if (graphIds.size !== graph.nodes.length) fail('duplicate graph node id');
  const roles = {};
  const requiredRoleIds = new Set(workflow.nodes.map(node => node.role));
  for (const roleFile of fs.readdirSync(path.join(root, 'orchestration/roles')).filter(name => name.endsWith('.yaml') && requiredRoleIds.has(path.basename(name, '.yaml'))).sort()) {
    const role = parseYaml(fs.readFileSync(path.join(root, 'orchestration/roles', roleFile), 'utf8'));
    if (!role.id || role.id !== path.basename(roleFile, '.yaml')) fail(`invalid role identity: ${roleFile}`);
    if (!Array.isArray(role.allowedSkills) || !Array.isArray(role.forbiddenTools) || !Array.isArray(role.effects)) fail(`incomplete role contract: ${role.id}`);
    if (role.effects.some(effect => role.forbiddenTools.includes(effect))) fail(`role permission overlap: ${role.id}`);
    for (const skill of role.allowedSkills) if (!fs.existsSync(path.join(root, '.agents/skills', skill, 'SKILL.md'))) fail(`unknown skill ${skill} in role ${role.id}`);
    roles[role.id] = role;
  }
  for (const roleId of requiredRoleIds) if (!roles[roleId]) fail(`missing workflow role: ${roleId}`);
  const knownEffects = new Set(Object.keys(policy.effects ?? {}));
  for (const role of Object.values(roles)) {
    for (const effect of [...role.effects, ...(role.approvals ?? [])]) if (!knownEffects.has(effect)) fail(`unknown effect ${effect} in role ${role.id}`);
  }
  for (const node of workflow.nodes) {
    if (!roles[node.role]) fail(`unknown role ${node.role} on ${node.nodeId}`);
    if (!fs.existsSync(path.join(root, '.agents/skills', node.skill, 'SKILL.md'))) fail(`unknown skill ${node.skill} on ${node.nodeId}`);
    for (const dependency of node.dependencies ?? []) if (dependency !== 'ticket-ready' && !nodeIds.has(dependency)) fail(`unknown workflow dependency ${dependency}`);
    for (const effect of [...(node.allowedEffects ?? []), ...(node.forbiddenEffects ?? []), ...(node.approval?.effects ?? [])]) if (!knownEffects.has(effect)) fail(`unknown effect ${effect} on ${node.nodeId}`);
    const role = roles[node.role];
    for (const effect of node.allowedEffects ?? []) if (!role.effects.includes(effect)) fail(`node ${node.nodeId} exceeds role ${role.id} effect authority: ${effect}`);
    for (const effect of node.approval?.effects ?? []) if (!(role.approvals ?? []).includes(effect)) fail(`node ${node.nodeId} lacks role approval declaration for ${effect}`);
    if (node.allowedEffects?.some(effect => node.forbiddenEffects?.includes(effect))) fail(`workflow node permission overlap: ${node.nodeId}`);
    if (!Number.isSafeInteger(node.timeoutMs) || node.timeoutMs <= 0 || !Number.isSafeInteger(node.retries?.maxAttempts) || node.retries.maxAttempts < 0) fail(`invalid bounded execution policy on ${node.nodeId}`);
  }
  for (const node of graph.nodes) {
    if (!workflow.nodes.some(item => item.nodeId === node.workflowNode)) fail(`graph node ${node.nodeId} does not map to a workflow node`);
    for (const dependency of node.dependencies ?? []) if (!graphIds.has(dependency)) fail(`unknown graph dependency ${dependency}`);
  }
  const workflowNodeIds = new Set(workflow.nodes.map(node => node.nodeId));
  const mappedWorkflowIds = graph.nodes.map(node => node.workflowNode);
  if (new Set(mappedWorkflowIds).size !== mappedWorkflowIds.length) fail('graph workflow-node mapping must be one-to-one');
  if (mappedWorkflowIds.length !== workflowNodeIds.size || mappedWorkflowIds.some(id => !workflowNodeIds.has(id))) {
    fail('graph and workflow node coverage differs');
  }
  const graphByWorkflowId = new Map(graph.nodes.map(node => [node.workflowNode, node]));
  for (const workflowNode of workflow.nodes) {
    const graphNode = graphByWorkflowId.get(workflowNode.nodeId);
    const graphDependencies = (graphNode.dependencies ?? [])
      .map(dependency => graph.nodes.find(node => node.nodeId === dependency).workflowNode)
      .sort();
    const workflowDependencies = (workflowNode.dependencies ?? [])
      .filter(dependency => dependency !== 'ticket-ready')
      .sort();
    if (canonical(graphDependencies) !== canonical(workflowDependencies)) {
      fail(`workflow/graph dependency mismatch on ${workflowNode.nodeId}`);
    }
    if (canonical(graphNode.inputArtifacts ?? []) !== canonical(workflowNode.inputArtifacts) || canonical(graphNode.outputArtifacts ?? []) !== canonical(workflowNode.outputArtifacts)) {
      fail(`workflow/graph artifact contract mismatch on ${workflowNode.nodeId}`);
    }
    if ((graphNode.condition ?? null) !== (workflowNode.condition ?? null)) {
      fail(`workflow/graph condition mismatch on ${workflowNode.nodeId}`);
    }
  }
  const waves = graphWaves(graph);
  for (const [name, effect] of Object.entries(policy.effects ?? {})) if (!effect) fail(`effect ${name} has no policy`);
  const schemaFiles = fs.readdirSync(path.join(root, 'schema')).filter(file => file.endsWith('.schema.json')).sort();
  const schemas = {};
  for (const file of schemaFiles) schemas[file] = readJson(path.join(root, 'schema', file));
  const adapterSchema = readJson(path.join(root, 'orchestration/adapters/adapter-contract.schema.json'));
  const adapters = fs.readdirSync(path.join(root, 'orchestration/adapters')).filter(file => file.endsWith('.adapter.yaml')).sort().map(file => parseYaml(fs.readFileSync(path.join(root, 'orchestration/adapters', file), 'utf8')));
  for (const adapter of adapters) {
    const errors = validateJson(adapterSchema, adapter);
    if (errors.length) fail(`invalid adapter ${adapter.adapterId}: ${errors.join('; ')}`);
    if (adapter.operational !== false) fail(`adapter ${adapter.adapterId} must remain non-operational`);
  }
  const body = { schemaVersion: '1.0', workflow, graph, waves, roles, policy, recovery, schemas, adapterSchema, adapters };
  const digest = sha256(canonical(body));
  return { ...body, digest: `sha256:${digest}` };
}

function main(args) {
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === '--workflow') {
      if (!args[index + 1] || args[index + 1].startsWith('--')) fail('--workflow requires a value');
      index += 1;
    } else if (!['--write', '--json', '--check', '--help'].includes(flag)) fail(`unknown option: ${flag}`);
  }
  const workflowAt = args.indexOf('--workflow');
  const workflowId = workflowAt >= 0 ? args[workflowAt + 1] : null;
  const mode = args.includes('--write') ? 'write' : args.includes('--json') ? 'json' : 'check';
  if (args.includes('--help') || args.length === 0) {
    process.stdout.write('Usage: node scripts/compile-workflow.mjs --workflow software-delivery [--check|--json|--write]\n');
    return;
  }
  if (!workflowId || args.filter(arg => ['--write', '--json', '--check'].includes(arg)).length !== 1) fail('provide --workflow and exactly one of --check, --json, or --write');
  const manifest = compileWorkflow(workflowId);
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  if (mode === 'write') {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, text);
    process.stdout.write(`${outputPath}\n${manifest.digest}\n`);
  } else if (mode === 'json') process.stdout.write(text);
  else {
    const exists = fs.existsSync(outputPath);
    const current = exists ? fs.readFileSync(outputPath, 'utf8') : '';
    process.stdout.write(`${JSON.stringify({ valid: true, digest: manifest.digest, generatedManifestCurrent: exists && current === text })}\n`);
    if (exists && current !== text) process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
