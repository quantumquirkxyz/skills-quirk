#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { validateArtifact } from './qslp-artifact-validator.mjs';

const root = process.cwd();
async function files(dir) { const out = []; try { for (const entry of await fs.readdir(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) out.push(...await files(file)); else if (entry.name.endsWith('.json')) out.push(file); } } catch {} return out; }
export async function validatePersistedArtifacts(base = path.join(root, 'artifacts')) {
  const findings = [];
  for (const file of await files(base)) { try { const value = JSON.parse(await fs.readFile(file, 'utf8')); if (value?.protocol === 'QSLP') { const result = validateArtifact(value, { readOnly: true }); if (!result.valid) findings.push({ file: path.relative(root, file), errors: result.errors }); } } catch (error) { findings.push({ file: path.relative(root, file), errors: [`parse:${error.message}`] }); } }
  return findings;
}
if (import.meta.url === `file://${process.argv[1]}`) validatePersistedArtifacts().then(findings => { console.log(JSON.stringify({ valid: findings.length === 0, findings }, null, 2)); process.exitCode = findings.length ? 1 : 0; });
