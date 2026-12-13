#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = process.cwd();
const strict = process.argv.includes('--strict');
const skillsRoot = path.join(root, '.agents', 'skills');
const highRisk = new Set(['high', 'critical', 'extreme']);

function parseScalar(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (text === '[]') return [];
  if ((text.startsWith('[') && text.endsWith(']')) || (text.startsWith('{') && text.endsWith('}'))) {
    try { return JSON.parse(text.replaceAll("'", '"')); } catch { return text; }
  }
  return text.replace(/^['"]|['"]$/g, '');
}

function parseFrontmatter(text) {
  const match = text.match(/^---\s*\n([\s\S]*?)\n---/);
  const result = {};
  for (const line of (match?.[1] ?? '').split('\n')) {
    const item = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (item) result[item[1]] = parseScalar(item[2]);
  }
  return result;
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name === 'SKILL.md') out.push(full);
  }
  return out;
}

function asArray(value) { return Array.isArray(value) ? value : value ? [value] : []; }

function normalize(file) {
  const text = fs.readFileSync(file, 'utf8');
  const fm = parseFrontmatter(text);
  const relative = path.relative(skillsRoot, file).split(path.sep).join('/');
  const segments = relative.split('/');
  const category = String(fm.category || segments[0] || 'unknown');
  const name = String(fm.name || segments.at(-2) || 'unknown');
  const sideEffects = asArray(fm.sideEffects);
  const risk = String(fm.risk_level || fm.risk || 'medium');
  const allowedTools = asArray(fm.allowed_tools || fm.allowedTools || ['Read', 'Grep', 'Glob']);
  const fixtures = asArray(fm.fixtures || fm.fixturesPath);
  const scope = sideEffects.length === 0 ? 'none' : sideEffects.some((item) => /push|merge|issue|comment|github|external|publish|release/i.test(String(item)) ? true : false) ? 'external-gated' : 'local-write';
  const contentHash = `sha256:${crypto.createHash('sha256').update(text).digest('hex')}`;
  return {
    contractVersion: 1,
    id: String(fm.id || `${category}/${name}`),
    version: Number.parseInt(fm.version, 10) || 1,
    category,
    workflow_profile: String(fm.workflow_profile || `category:${category}`),
    spectral_band: String(fm.spectral_band || 'spectral:standard'),
    risk_level: risk,
    inputs: Array.isArray(fm.inputs) ? fm.inputs : [],
    outputs: fm.outputs || [],
    preconditions: asArray(fm.preconditions),
    refusal_conditions: asArray(fm.refusal_conditions),
    allowed_tools: [...new Set(allowedTools.map(String))],
    side_effect_scope: String(fm.side_effect_scope || scope),
    provenance: { source: 'canonical-frontmatter', sourcePath: path.relative(root, file).split(path.sep).join('/'), contentHash },
    fixtures: fixtures.map(String),
    legacy: !fm.workflow_profile || !fm.spectral_band || !fm.refusal_conditions,
  };
}

function validate(contract) {
  const errors = [];
  const warnings = [];
  if (!/^[-a-z0-9]+\/[a-z0-9-]+$/.test(contract.id)) errors.push('id must be category/name');
  if (!['spectral:fast', 'spectral:standard', 'spectral:strict'].includes(contract.spectral_band)) errors.push('invalid spectral_band');
  if (!['none', 'local-read', 'local-write', 'external-gated'].includes(contract.side_effect_scope)) errors.push('invalid side_effect_scope');
  if (highRisk.has(contract.risk_level) && contract.refusal_conditions.length === 0) {
    (strict ? errors : warnings).push('high-risk skill has no refusal_conditions');
  }
  if (contract.side_effect_scope === 'external-gated' && contract.allowed_tools.every((tool) => !/github|mcp|web|bash|powershell/i.test(tool))) warnings.push('external-gated scope has no visibly external tool');
  if (contract.legacy) warnings.push('normalized from legacy frontmatter');
  return { errors, warnings };
}

function run() {
  const files = walk(skillsRoot).sort();
  const results = files.map((file) => { const contract = normalize(file); return { path: path.relative(root, file).split(path.sep).join('/'), ...validate(contract) }; });
  const errors = results.flatMap((item) => item.errors.map((message) => ({ path: item.path, message })));
  const warnings = results.flatMap((item) => item.warnings.map((message) => ({ path: item.path, message })));
  const report = { status: errors.length ? 'fail' : 'pass', mode: strict ? 'strict' : 'legacy-compatible', skills: results.length, errors, warnings, summary: { errors: errors.length, warnings: warnings.length } };
  console.log(JSON.stringify(report, null, 2));
  if (errors.length) process.exitCode = 1;
  return report;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) run();

export { normalize, validate };
