#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export function hashSkill(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

async function skillFiles(dir, root, out = []) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const filePath = path.join(dir, entry.name);
    if (entry.isDirectory()) await skillFiles(filePath, root, out);
    else if (entry.name === 'SKILL.md') out.push({ filePath, relativePath: path.relative(root, filePath) });
  }
  return out;
}

function frontmatterValue(text, key) {
  const match = text.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
  return match ? match[1].trim().replace(/^['"]|['"]$/g, '') : '';
}

export async function buildLockfilePlan(repoRoot) {
  const lockPath = path.join(repoRoot, 'skills-lock.json');
  const lock = JSON.parse(await fs.readFile(lockPath, 'utf8'));
  if (!lock.skills || typeof lock.skills !== 'object' || Array.isArray(lock.skills)) {
    throw new Error('skills-lock.json must contain an object at .skills');
  }
  const canonical = {};
  for (const { filePath, relativePath } of await skillFiles(path.join(repoRoot, '.agents', 'skills'), repoRoot)) {
    const text = await fs.readFile(filePath, 'utf8');
    const name = frontmatterValue(text, 'name');
    if (!name) throw new Error(`${relativePath} is missing frontmatter name`);
    if (canonical[name]) throw new Error(`duplicate skill name: ${name}`);
    const previous = lock.skills[name] || {};
    canonical[name] = {
      hash: hashSkill(text),
      revision: previous.revision || 'working-tree',
      sourceType: previous.sourceType || 'local',
    };
  }
  const next = { skills: Object.fromEntries(Object.entries(canonical).sort(([a], [b]) => a.localeCompare(b))) };
  const before = JSON.stringify(lock, null, 2) + '\n';
  const after = JSON.stringify(next, null, 2) + '\n';
  const added = Object.keys(canonical).filter(name => !lock.skills[name]);
  const updated = Object.keys(canonical).filter(name => lock.skills[name] && JSON.stringify(lock.skills[name]) !== JSON.stringify(canonical[name]));
  const removed = Object.keys(lock.skills).filter(name => !canonical[name]);
  return { path: 'skills-lock.json', before, after, next, added, updated, removed, changed: added.length + updated.length + removed.length, changedFile: before !== after };
}

export async function writeLockfilePlan(repoRoot, plan) {
  if (plan.changedFile) await fs.writeFile(path.join(repoRoot, plan.path), plan.after);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const repoRoot = process.cwd();
  const write = process.argv.includes('--write');
  const plan = await buildLockfilePlan(repoRoot);
  if (write) await writeLockfilePlan(repoRoot, plan);
  console.log(JSON.stringify({ mode: write ? 'write' : 'dry-run', status: plan.changedFile ? 'drift' : 'clean', skills: Object.keys(plan.next.skills).length, added: plan.added, updated: plan.updated, removed: plan.removed, changed: plan.changed, lockfileWritten: write && plan.changedFile }, null, 2));
  if (!write && plan.changedFile) process.exitCode = 1;
}
