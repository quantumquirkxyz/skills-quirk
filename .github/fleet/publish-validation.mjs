import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

function validPath(value) {
  return typeof value === 'string'
    && value.length > 0
    && !value.startsWith('/')
    && !value.includes('\\')
    && value.split('/').every(part => part && part !== '.' && part !== '..');
}

function protectedPath(value) {
  return value === '.github/workflows'
    || value.startsWith('.github/workflows/')
    || value === '.github/fleet'
    || value.startsWith('.github/fleet/')
    || value === '.git'
    || value.startsWith('.git/');
}

export function getPatchPaths(patchPath) {
  const records = execFileSync('git', ['apply', '--numstat', '-z', patchPath]).toString().split('\0');
  const paths = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!record) continue;
    const firstTab = record.indexOf('\t');
    const secondTab = record.indexOf('\t', firstTab + 1);
    if (firstTab < 0 || secondTab < 0) throw new Error('cannot parse patch path metadata');
    const file = record.slice(secondTab + 1);
    if (file) paths.push(file);
    else {
      const oldPath = records[++index];
      const newPath = records[++index];
      if (!oldPath || !newPath) throw new Error('cannot parse renamed patch paths');
      paths.push(oldPath, newPath);
    }
  }
  return paths;
}

export function validatePatchPaths(patchPaths, allowedPaths) {
  const errors = [];
  if (!Array.isArray(allowedPaths) || allowedPaths.length === 0 || !allowedPaths.every(validPath)) {
    return ['allowedPaths must be a non-empty list of safe repository-relative paths'];
  }
  if (allowedPaths.some(protectedPath)) errors.push('allowedPaths must not include publisher-protected paths');
  const allowed = new Set(allowedPaths);
  for (const file of patchPaths) {
    if (!validPath(file) || protectedPath(file) || !allowed.has(file)) {
      errors.push(`patch path is not allowed: ${file}`);
    }
  }
  return errors;
}

export function validatePublication({ artifact, patch, actualPaths, allowedPaths, expected }) {
  const errors = validatePatchPaths(actualPaths, allowedPaths)
    .map(error => error.replace(/^patch path/, 'changed path'));
  const declared = artifact?.changedPaths;
  if (!Array.isArray(declared) || declared.some(file => !validPath(file))) {
    errors.push('artifact changedPaths must be a list of safe repository-relative paths');
  } else {
    const actual = [...actualPaths].sort();
    if (JSON.stringify([...declared].sort()) !== JSON.stringify(actual)) {
      errors.push('artifact changedPaths do not match the resulting diff');
    }
  }
  const patchDigest = createHash('sha256').update(patch).digest('hex');
  if (artifact?.patchDigest !== patchDigest) errors.push('artifact patchDigest does not match the downloaded patch');
  for (const key of ['runId', 'issueId', 'baseSha']) {
    if (artifact?.[key] !== expected[key]) errors.push(`artifact ${key} does not match trusted dispatch input`);
  }
  return errors;
}
