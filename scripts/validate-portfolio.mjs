#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYaml } from './lib/config-parser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const portfolio = path.join(root, 'orchestration/portfolio');
const schemasDir = path.join(portfolio, 'schemas');
const roleDir = path.join(root, 'orchestration/roles');
const failures = [];
const loadJson = file => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { failures.push(`${path.relative(root, file)}: ${error.message}`); return null; }
};
const loadConfig = file => {
  try { return parseYaml(fs.readFileSync(file, 'utf8')); }
  catch (error) { failures.push(`${path.relative(root, file)}: ${error.message}`); return null; }
};
for (const file of fs.readdirSync(schemasDir).filter(name => name.endsWith('.schema.json')).sort()) {
  const schema = loadJson(path.join(schemasDir, file));
  if (schema?.type !== 'object' || !Array.isArray(schema.required) || schema.additionalProperties !== false) failures.push(`${file}: must be a closed object JSON schema with required fields`);
}
const configNames = ['portfolio-workflow.yaml','work-inventory.yaml','prioritization-policy.yaml','dependency-policy.yaml','recovery-policy.yaml','escalation-policy.yaml','queue-policy.yaml'];
const configs = Object.fromEntries(configNames.map(name => [name, loadConfig(path.join(portfolio, name))]));
const workflow = configs['portfolio-workflow.yaml'];
if (workflow?.workflowId !== 'repository-work-portfolio') failures.push('portfolio workflow identity mismatch');
if (workflow?.recovery?.maxAttemptsPerItem !== 3 || workflow?.recovery?.maxAttemptsPerFailureClass !== 2 || workflow?.recovery?.maxReviewFixRounds !== 3) failures.push('portfolio recovery budget does not match contract');
if (configs['work-inventory.yaml']?.sources?.some(source => source.operational !== false)) failures.push('external inventory source must not claim operational collection');
if (configs['prioritization-policy.yaml']?.algorithm !== 'weighted-deterministic-score-v1') failures.push('unsupported prioritization algorithm');
const requiredRoles = ['portfolio-supervisor','work-inventory-agent','prioritization-agent','dependency-agent','code-repair-agent','test-diagnosis-agent','ci-repair-agent','merge-conflict-agent','failure-analysis-agent','replanning-agent'];
const roles = new Map();
for (const file of fs.readdirSync(roleDir).filter(name => requiredRoles.includes(path.basename(name, '.yaml')))) {
  const role = loadConfig(path.join(roleDir, file));
  if (!role || role.id !== path.basename(file, '.yaml')) failures.push(`${file}: role identity mismatch`);
  else roles.set(role.id, role);
  for (const key of ['allowedSkills','inputs','outputs','tools','forbiddenTools','effects','approvals','retryBudget','stopCondition','failureRoute','nextConsumers']) if (!role?.[key]) failures.push(`${file}: missing ${key}`);
  for (const skill of role?.allowedSkills ?? []) if (!fs.existsSync(path.join(root, '.agents/skills', skill, 'SKILL.md'))) failures.push(`${file}: unknown skill ${skill}`);
  if (role?.effects?.some(effect => role.forbiddenTools?.includes(effect))) failures.push(`${file}: allowed/forbidden effect overlap`);
}
for (const name of requiredRoles) if (!roles.has(name)) failures.push(`missing role: ${name}`);
const supervisor = roles.get('portfolio-supervisor');
if (supervisor?.forbiddenTools?.includes('spawn-agent') !== true || supervisor?.forbiddenTools?.includes('merge') !== true) failures.push('portfolio supervisor must not inherit execution or merge authority');
const output = { valid:failures.length === 0, checkedSchemas:fs.readdirSync(schemasDir).filter(name => name.endsWith('.schema.json')).length, checkedRoles:roles.size, failures, sourceCollection:'supplied-snapshots-only' };
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
if (failures.length) process.exitCode = 1;
