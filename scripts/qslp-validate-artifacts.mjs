#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { validateArtifact, validateAgainstQslpSchema } from './qslp-artifact-validator.mjs';

const root = process.cwd();
async function files(dir) { const out = []; try { for (const entry of await fs.readdir(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) out.push(...await files(file)); else if (entry.name.endsWith('.json')) out.push(file); } } catch {} return out; }
export async function validatePersistedArtifacts(base = path.join(root, 'artifacts'), { strictSchema = true, includeLocalArtifacts = false } = {}) {
  const findings = [];
  for (const file of await files(base)) {
    const relative = path.relative(root, file);
    if (!includeLocalArtifacts && relative.startsWith(`artifacts${path.sep}qslp`)) continue;
    try {
      const value = JSON.parse(await fs.readFile(file, 'utf8'));
      if (value?.protocol === 'QSLP') {
        const result = validateArtifact(value, { readOnly: true });
        const schemaErrors = strictSchema ? validateAgainstQslpSchema(value, root) : [];
        const errors = [...result.errors, ...schemaErrors.map(error => `json-schema:${error}`)];
        if (errors.length) findings.push({ file: relative, errors });
      }
    } catch (error) { findings.push({ file: relative, errors: [`parse:${error.message}`] }); }
  }
  return findings;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const strictSchema = !process.argv.includes('--lenient-schema');
  const includeLocalArtifacts = process.argv.includes('--include-local-artifacts');
  validatePersistedArtifacts(path.join(root, 'artifacts'), { strictSchema, includeLocalArtifacts }).then(findings => {
    console.log(JSON.stringify({ valid: findings.length === 0, strictSchema, includeLocalArtifacts, findings }, null, 2));
    process.exitCode = findings.length ? 1 : 0;
  });
}
