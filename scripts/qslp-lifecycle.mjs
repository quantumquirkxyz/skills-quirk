#!/usr/bin/env node
/**
 * QSLP lifecycle engine.
 *
 * This is deliberately a local, deterministic orchestrator. It never edits a
 * SKILL.md by inference and never performs remote effects. Canonical skill
 * content is the authority; the only automatic repairs are the repository's
 * existing lock/projection generators and a bounded validation retry.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';

const execFileAsync = promisify(execFile);
const DEFAULT_RETRY_LIMIT = 1;
const MODES = new Set(['audit', 'apply', 'verify', 'repair']);
const PHASES = ['discovery', 'analysis', 'planning', 'transformation', 'projection-sync', 'validation', 'reporting'];

const digest = value => `sha256:${createHash('sha256').update(value).digest('hex')}`;
const rel = (root, file) => path.relative(root, file).split(path.sep).join('/');
const exists = async file => { try { await fs.access(file); return true; } catch { return false; } };

function parseArgs(argv) {
  const options = { mode: 'audit', root: process.cwd(), json: false, retryLimit: DEFAULT_RETRY_LIMIT, skipGates: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--mode') options.mode = argv[++i];
    else if (token.startsWith('--mode=')) options.mode = token.slice(7);
    else if (token === '--root') options.root = argv[++i];
    else if (token === '--json') options.json = true;
    else if (token === '--skip-gates') options.skipGates = true;
    else if (token === '--retry-limit') options.retryLimit = Number(argv[++i]);
    else if (token === '--help' || token === '-h') options.help = true;
    else throw new Error(`unknown option ${token}`);
  }
  if (!MODES.has(options.mode)) throw new Error(`--mode must be one of ${[...MODES].join(', ')}`);
  if (!Number.isInteger(options.retryLimit) || options.retryLimit < 0 || options.retryLimit > 3) throw new Error('--retry-limit must be an integer from 0 to 3');
  options.root = path.resolve(options.root);
  return options;
}

async function walkSkills(root) {
  const base = path.join(root, '.agents', 'skills');
  const files = [];
  async function visit(dir) {
    if (!await exists(dir)) return;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(file);
      else if (entry.isFile() && entry.name === 'SKILL.md') files.push(file);
    }
  }
  await visit(base);
  return files.sort((a, b) => rel(root, a).localeCompare(rel(root, b), 'en'));
}

function frontmatter(text) {
  const match = text.match(/^(?:\uFEFF)?---\s*\r?\n([\s\S]*?)\r?\n---/);
  const result = {};
  if (!match) return result;
  for (const line of match[1].split(/\r?\n/)) {
    const item = line.match(/^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/);
    if (item) result[item[1]] = item[2].replace(/^['"]|['"]$/g, '');
  }
  return result;
}

async function discover(root) {
  const skillFiles = await walkSkills(root);
  const skills = [];
  const unknown = [];
  for (const file of skillFiles) {
    try {
      const text = await fs.readFile(file, 'utf8');
      const metadata = frontmatter(text);
      skills.push({ path: rel(root, file), name: metadata.name || path.basename(path.dirname(file)), bytes: Buffer.byteLength(text), digest: digest(text), metadata });
    } catch (error) { unknown.push({ path: rel(root, file), reason: error.message }); }
  }
  const projectionCandidates = ['registry.yaml', 'skills.json', 'CATALOG.md', 'README.md', 'llms.txt', 'CHANGELOG.md', 'VERSION', 'package.json', 'skills-lock.json', '.claude-plugin/marketplace.json'];
  const projections = [];
  for (const candidate of projectionCandidates) if (await exists(path.join(root, candidate))) projections.push(candidate);
  const claude = path.join(root, '.claude', 'skills');
  if (await exists(claude)) projections.push('.claude/skills');
  const manifests = [];
  async function findManifests(dir) {
    if (!await exists(dir)) return;
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory() && !entry.isSymbolicLink()) await findManifests(file);
      else if (entry.isFile() && /manifest|runtime/i.test(entry.name)) manifests.push(rel(root, file));
    }
  }
  await findManifests(path.join(root, '.agents'));
  return { skills, unknown, projections: [...new Set([...projections, ...manifests])].sort(), source: '.agents/skills/**/SKILL.md' };
}

async function snapshotProjections(root, projectionPaths) {
  const snapshot = {};
  for (const projection of projectionPaths) {
    const target = path.join(root, projection);
    try {
      const stat = await fs.lstat(target);
      if (stat.isDirectory()) {
        const rows = [];
        async function visit(dir) {
          const entries = await fs.readdir(dir, { withFileTypes: true });
          entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
          for (const entry of entries) {
            const file = path.join(dir, entry.name);
            const relative = rel(root, file);
            if (entry.isDirectory() && !entry.isSymbolicLink()) await visit(file);
            else if (entry.isSymbolicLink()) rows.push([relative, `symlink:${await fs.readlink(file)}`]);
            else if (entry.isFile()) rows.push([relative, `file:${digest(await fs.readFile(file))}`]);
          }
        }
        await visit(target);
        snapshot[projection] = digest(JSON.stringify(rows));
      } else if (stat.isSymbolicLink()) snapshot[projection] = `symlink:${await fs.readlink(target)}`;
      else snapshot[projection] = `file:${digest(await fs.readFile(target))}`;
    } catch { snapshot[projection] = null; }
  }
  return snapshot;
}

async function command(root, argv, timeout = 120000) {
  const started = Date.now();
  try {
    const result = await execFileAsync(argv[0], argv.slice(1), { cwd: root, timeout, maxBuffer: 12 * 1024 * 1024, shell: false, env: { ...process.env, CI: 'true' } });
    return { command: argv, status: 'passed', exitCode: 0, durationMs: Date.now() - started, outputDigest: digest(`${result.stdout}\n${result.stderr}`), output: `${result.stdout}${result.stderr}`.slice(-4000) };
  } catch (error) {
    return { command: argv, status: error.killed ? 'timeout' : 'failed', exitCode: error.code ?? error.status ?? 1, durationMs: Date.now() - started, outputDigest: digest(`${error.stdout ?? ''}\n${error.stderr ?? ''}`), output: `${error.stdout ?? ''}${error.stderr ?? error.message ?? ''}`.slice(-4000) };
  }
}

async function plan(root, inventory, mode) {
  const lock = inventory.projections.includes('skills-lock.json') ? JSON.parse(await fs.readFile(path.join(root, 'skills-lock.json'), 'utf8')) : { skills: {} };
  const lockRows = lock.skills && typeof lock.skills === 'object' ? lock.skills : {};
  const lockDrift = inventory.skills.filter(skill => lockRows[skill.name]?.hash !== skill.digest.replace('sha256:', ''));
  const orphanLock = Object.keys(lockRows).filter(name => !inventory.skills.some(skill => skill.name === name)).sort();
  const missingMetadata = inventory.skills.filter(skill => !skill.metadata.description || !skill.metadata.stopCondition).map(skill => ({ path: skill.path, reason: 'missing bounded skill contract metadata', safe: false }));
  const actions = [];
  if (lockDrift.length || orphanLock.length) actions.push({ id: 'sync-lockfile', kind: 'generated', safe: true, reason: 'skills-lock.json does not match canonical skill digests' });
  actions.push({ id: 'sync-projections', kind: 'generated', safe: true, reason: 'regenerate repository projections from canonical skills' });
  if (await exists(path.join(root, '.agents/skills/platform/scripts/build-runtime-manifests.mjs')) && await exists(path.join(root, '.agents/skills/platform/manifests'))) {
    actions.push({ id: 'sync-runtime-manifests', kind: 'generated', safe: true, reason: 'regenerate runtime manifests from canonical frontmatter' });
  }
  return { mode, actions, lockDrift: lockDrift.map(item => item.name), orphanLock, unsafeFindings: missingMetadata, noSkillContentFabrication: true };
}

async function syncGeneratedSurfaces(root, inventory) {
  const commands = [await command(root, ['node', 'scripts/sync-registry.mjs', '--write']), await command(root, ['node', 'scripts/sync-lockfile.mjs', '--write'])];
  if (await exists(path.join(root, '.agents/skills/platform/scripts/build-runtime-manifests.mjs')) && await exists(path.join(root, '.agents/skills/platform/manifests'))) {
    commands.push(await command(root, ['node', '.agents/skills/platform/scripts/build-runtime-manifests.mjs', '--write']));
  }
  return commands;
}

async function runLifecycle(options) {
  const root = options.root;
  const started = new Date().toISOString();
  const report = { schemaVersion: 1, protocol: 'QSLP', mode: options.mode, phases: [], status: 'running', startedAt: started, root: rel(process.cwd(), root) || '.', retryLimit: options.retryLimit };
  const phase = (name, status, details = {}) => { const item = { phase: name, status, ...details }; report.phases.push(item); return item; };
  const inventory = await discover(root);
  const projectionBefore = await snapshotProjections(root, inventory.projections);
  phase('discovery', inventory.unknown.length ? 'blocked' : 'passed', { source: inventory.source, discovered: inventory.skills.length, projections: inventory.projections, unknown: inventory.unknown });
  const analysis = await plan(root, inventory, options.mode);
  phase('analysis', 'passed', { lockDrift: analysis.lockDrift.length, orphanLock: analysis.orphanLock.length, unsafeFindings: analysis.unsafeFindings.length });
  phase('planning', 'passed', { actionCount: analysis.actions.length, actions: analysis.actions, deterministicKey: digest(JSON.stringify(analysis)) });
  if (inventory.unknown.length) { report.status = 'blocked'; report.nextAction = 'Repair unreadable canonical skills and rerun QSLP'; phase('reporting', 'passed'); return report; }
  if (options.mode === 'audit') {
    phase('transformation', 'skipped', { reason: 'audit mode is read-only' });
    phase('projection-sync', 'skipped', { reason: 'audit mode is read-only' });
  } else if (options.mode === 'verify') {
    phase('transformation', 'skipped', { reason: 'verify mode never mutates' });
    phase('projection-sync', 'skipped', { reason: 'verify mode never mutates' });
  } else {
    phase('transformation', 'passed', { changed: 0, skipped: analysis.unsafeFindings.length, reason: 'canonical skill text is never fabricated or rewritten' });
    const commands = await syncGeneratedSurfaces(root, inventory);
    phase('projection-sync', commands.every(item => item.status === 'passed') ? 'passed' : 'failed', { commands });
    if (!commands.every(item => item.status === 'passed')) { report.status = 'failed'; report.nextAction = 'Inspect generated-surface synchronization command output'; phase('reporting', 'passed'); return report; }
  }
  if (options.skipGates || options.mode === 'audit') {
    phase('validation', 'skipped', { reason: options.skipGates ? 'gates disabled by explicit flag' : 'audit mode is read-only' });
  } else {
    const gates = [];
    const gate = await command(root, ['node', 'scripts/bounded-gate.mjs']); gates.push(gate);
    let repaired = 0;
    while (gates.some(item => item.status !== 'passed') && repaired < options.retryLimit && options.mode === 'repair') {
      const repairs = await syncGeneratedSurfaces(root, inventory);
      repaired += 1;
      gates.push({ repairAttempt: repaired, commands: repairs });
      if (repairs.some(item => item.status !== 'passed')) break;
      gates.push(await command(root, ['node', 'scripts/bounded-gate.mjs']));
    }
    phase('validation', gates.at(-1)?.status === 'passed' ? 'passed' : 'failed', { gates, repaired });
    if (gates.at(-1)?.status !== 'passed') report.status = 'failed';
  }
  const after = await discover(root);
  const projectionAfter = await snapshotProjections(root, after.projections);
  const projectionPaths = [...new Set([...Object.keys(projectionBefore), ...Object.keys(projectionAfter)])].sort();
  const changedProjectionPaths = projectionPaths.filter(item => projectionBefore[item] !== projectionAfter[item]);
  const syncPhase = report.phases.find(item => item.phase === 'projection-sync');
  report.summary = { discovered: inventory.skills.length, planned: analysis.actions.length, canonicalChanges: 0, projectionsDiscovered: inventory.projections.length, projectionSync: { attempted: syncPhase?.commands?.length ?? 0, status: syncPhase?.status ?? 'not-run', changedPaths: changedProjectionPaths }, skipped: analysis.unsafeFindings.length, residualRisks: analysis.unsafeFindings, idempotent: digest(JSON.stringify(inventory.skills.map(item => [item.path, item.digest]))) === digest(JSON.stringify(after.skills.map(item => [item.path, item.digest]))) && changedProjectionPaths.length === 0 };
  if (report.status === 'running') report.status = 'complete';
  report.finishedAt = new Date().toISOString();
  phase('reporting', 'passed', { status: report.status, summary: report.summary });
  return report;
}

function help() { return 'QSLP lifecycle: node scripts/qslp-lifecycle.mjs [--mode audit|apply|verify|repair] [--json] [--root PATH] [--skip-gates]'; }

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) { console.log(help()); process.exit(0); }
    const report = await runLifecycle(options);
    console.log(options.json ? JSON.stringify(report, null, 2) : `QSLP ${report.status}: ${report.summary?.discovered ?? 0} skills, ${report.summary?.planned ?? 0} planned actions`);
    if (report.status !== 'complete' && options.mode !== 'audit' && options.mode !== 'verify') process.exitCode = 1;
  } catch (error) { console.error(`QSLP lifecycle failed: ${error.message}`); process.exitCode = 1; }
}

export { discover, parseArgs, plan, runLifecycle, PHASES };
