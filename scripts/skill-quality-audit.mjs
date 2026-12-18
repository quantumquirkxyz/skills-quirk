#!/usr/bin/env node
/**
 * Deterministic, read-only quality audit for canonical SKILL.md files.
 * It complements the semantic validator by measuring discoverability,
 * procedural completeness, and evidence readiness without judging prose.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const REQUIRED = ['name', 'category', 'description', 'capabilities', 'outputs', 'sideEffects', 'dependencies', 'stopCondition', 'risk', 'trustTier', 'evaluators', 'fixturesPath'];
const SECTIONS = [
  ['contract', /^##\s+Contract\b/im],
  // Accept the bundle's established procedural headings as observable process.
  ['process', /^##\s+(Process|Steps|Workflow|Procedure|Invocation|Phase(?:\s+\d+)?|Rules)\b/im],
  ['completion', /^##\s+Completion\b/im],
];

function scalar(value) {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) return trimmed.slice(1, -1);
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try { return JSON.parse(trimmed); } catch { return trimmed.slice(1, -1).split(',').map((item) => item.trim()).filter(Boolean); }
  }
  return trimmed;
}

export function parseFrontmatter(text) {
  if (!text.startsWith('---')) return { fields: {}, body: text };
  const end = text.indexOf('\n---', 3);
  if (end < 0) return { fields: {}, body: text };
  const fields = {};
  let active;
  for (const line of text.slice(4, end).split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z][A-Za-z0-9-]*):\s*(.*)$/);
    if (match) { active = match[1]; fields[active] = scalar(match[2]); continue; }
    const item = line.match(/^\s+-\s+(.+)$/);
    if (item && active) { if (!Array.isArray(fields[active])) fields[active] = []; fields[active].push(scalar(item[1])); }
  }
  return { fields, body: text.slice(end + 4) };
}

export function auditSkillText(text, relativePath = 'SKILL.md') {
  const { fields, body } = parseFrontmatter(text);
  const findings = [];
  for (const key of REQUIRED) {
    const value = fields[key];
    const emptyArrayIsValid = key === 'sideEffects' || key === 'dependencies' || key === 'compatibility';
    const emptyFixtureDeclaration = key === 'fixturesPath' && value === '';
    if (!(key in fields) || (value === '' && !emptyFixtureDeclaration) || (!emptyArrayIsValid && Array.isArray(value) && value.length === 0)) findings.push({ severity: 'error', code: 'missing-field', field: key, message: `Missing required field: ${key}` });
    if (emptyFixtureDeclaration) findings.push({ severity: 'warning', code: 'no-fixture-evidence', field: key, message: 'Skill explicitly declares no fixture path; record why it is not applicable or add behavioral evidence.' });
  }
  if (fields.name && path.basename(path.dirname(relativePath)) !== fields.name) findings.push({ severity: 'error', code: 'name-path-mismatch', message: 'Frontmatter name does not match the skill directory.' });
  if (typeof fields.description === 'string' && fields.description.length > 1024) findings.push({ severity: 'warning', code: 'description-budget', message: 'Description exceeds the 1024-character routing budget.' });
  for (const [name, pattern] of SECTIONS) if (!pattern.test(body)) findings.push({ severity: 'warning', code: `missing-${name}`, message: `Missing observable ${name} section.` });
  if (!/\b(evidence|verify|validation|validated|test|fixture)\b/i.test(body)) findings.push({ severity: 'warning', code: 'missing-evidence-language', message: 'No evidence or verification language was found in the body.' });
  // Technical discussion is safe; flag only imperative requests to expose private reasoning.
  if (/\b(show|reveal|provide|output|return|expose)\s+(?:the\s+)?(?:full\s+|hidden\s+|private\s+)?(?:chain[- ]of[- ]thought|reasoning steps)\b/i.test(body)) findings.push({ severity: 'warning', code: 'unsafe-reasoning-request', message: 'Skill asks for hidden reasoning; prefer concise rationale and verifiable evidence.' });
  if (!Array.isArray(fields.evaluators) || fields.evaluators.length === 0) findings.push({ severity: 'error', code: 'missing-evaluator', message: 'At least one evaluator is required for regression visibility.' });
  return { path: relativePath, name: fields.name ?? path.basename(path.dirname(relativePath)), findings, score: Math.max(0, 100 - findings.reduce((total, finding) => total + (finding.severity === 'error' ? 12 : 4), 0)) };
}

async function collect(root, dir = path.join(root, '.agents', 'skills'), result = []) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await collect(root, full, result);
    else if (entry.isFile() && entry.name === 'SKILL.md') result.push(full);
  }
  return result;
}

export async function auditRepository(root = process.cwd()) {
  const files = (await collect(root)).sort();
  const platform = files.filter((file) => file.includes(`${path.sep}.agents${path.sep}skills${path.sep}platform${path.sep}`));
  const results = [];
  for (const file of files.filter((candidate) => !candidate.includes(`${path.sep}.agents${path.sep}skills${path.sep}platform${path.sep}`))) results.push(auditSkillText(await fs.readFile(file, 'utf8'), path.relative(root, file).split(path.sep).join('/')));
  const duplicateNames = new Map();
  for (const result of results) duplicateNames.set(result.name, (duplicateNames.get(result.name) ?? 0) + 1);
  for (const result of results) if ((duplicateNames.get(result.name) ?? 0) > 1) result.findings.push({ severity: 'error', code: 'duplicate-name', message: `Skill name appears ${duplicateNames.get(result.name)} times.` });
  return { schema_version: 1, generatedAt: new Date().toISOString(), scope: { canonicalBundleSkills: results.length, platformInfrastructureSkills: platform.length }, summary: { skills: results.length, errors: results.reduce((n, item) => n + item.findings.filter((f) => f.severity === 'error').length, 0), warnings: results.reduce((n, item) => n + item.findings.filter((f) => f.severity === 'warning').length, 0), meanScore: results.length ? Number((results.reduce((n, item) => n + item.score, 0) / results.length).toFixed(2)) : 0 }, skills: results };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = path.resolve(process.argv.includes('--root') ? process.argv[process.argv.indexOf('--root') + 1] : process.cwd());
  const report = await auditRepository(root);
  const out = process.argv.includes('--json') ? JSON.stringify(report, null, 2) : JSON.stringify(report.summary, null, 2);
  process.stdout.write(`${out}\n`);
}
