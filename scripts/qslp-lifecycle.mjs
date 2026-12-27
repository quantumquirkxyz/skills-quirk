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
const MODES = new Set(['audit', 'plan', 'apply', 'verify', 'repair']);
const PHASES = ['discovery', 'swarm-analysis', 'research', 'synthesis', 'planning', 'transformation', 'semantic-transformation', 'version-release', 'projection-sync', 'validation', 'reporting'];

const digest = value => `sha256:${createHash('sha256').update(value).digest('hex')}`;
const rel = (root, file) => path.relative(root, file).split(path.sep).join('/');
const exists = async file => { try { await fs.access(file); return true; } catch { return false; } };

function parseArgs(argv) {
  const options = { mode: 'apply', root: process.cwd(), targetRepo: process.cwd(), json: false, retryLimit: DEFAULT_RETRY_LIMIT, skipGates: false, sinceDays: 30, allowBreaking: false, maxChanges: Infinity, concurrency: 4, noResearch: false, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--mode') options.mode = argv[++i];
    else if (token.startsWith('--mode=')) options.mode = token.slice(7);
    else if (token === '--root') options.root = argv[++i];
    else if (token === '--target-repo') options.targetRepo = argv[++i];
    else if (token.startsWith('--target-repo=')) options.targetRepo = token.slice(14);
    else if (token === '--since-days') options.sinceDays = Number(argv[++i]);
    else if (token.startsWith('--since-days=')) options.sinceDays = Number(token.slice(13));
    else if (token === '--allow-breaking') options.allowBreaking = true;
    else if (token === '--max-changes') options.maxChanges = Number(argv[++i]);
    else if (token.startsWith('--max-changes=')) options.maxChanges = Number(token.slice(14));
    else if (token === '--concurrency') options.concurrency = Number(argv[++i]);
    else if (token.startsWith('--concurrency=')) options.concurrency = Number(token.slice(14));
    else if (token === '--no-research') options.noResearch = true;
    else if (token === '--dry-run') options.dryRun = true;
    else if (token === '--json') options.json = true;
    else if (token === '--skip-gates') options.skipGates = true;
    else if (token === '--retry-limit') options.retryLimit = Number(argv[++i]);
    else if (token === '--help' || token === '-h') options.help = true;
    else throw new Error(`unknown option ${token}`);
  }
  if (!MODES.has(options.mode)) throw new Error(`--mode must be one of ${[...MODES].join(', ')}`);
  if (!Number.isInteger(options.retryLimit) || options.retryLimit < 0 || options.retryLimit > 3) throw new Error('--retry-limit must be an integer from 0 to 3');
  options.root = path.resolve(options.root);
  options.targetRepo = path.resolve(options.targetRepo || options.root);
  if (!Number.isInteger(options.sinceDays) || options.sinceDays < 1) throw new Error('--since-days must be a positive integer');
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1) throw new Error('--concurrency must be a positive integer');
  if (!(options.maxChanges === Infinity || (Number.isInteger(options.maxChanges) && options.maxChanges >= 0))) throw new Error('--max-changes must be a non-negative integer');
  return options;
}

async function readJsonIfPresent(file) { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; } }

function swarmFindings(inventory, concurrency) {
  const slices = [];
  const width = Math.max(1, Math.ceil(inventory.skills.length / Math.max(1, concurrency)));
  for (let i = 0; i < inventory.skills.length; i += width) slices.push(inventory.skills.slice(i, i + width));
  return slices.map((skills, index) => ({ worker: `skill-analyst-${index + 1}`, paths: skills.map(s => s.path), findings: skills.map(skill => ({ skill: skill.name, path: skill.path, finding: 'no-change', severity: 'info', confidence: 1, class: 'metadata', disposition: 'plan-only', reason: 'No explicit safe, sourced transformation rule matched.' })) }));
}

async function research(root, options) {
  if (options.noResearch) return { status: 'NOT_RUN', reason: 'explicit --no-research (offline/tests only)', sources: [], digest: digest('research-disabled') };
  const dossier = await readJsonIfPresent(path.join(root, '.qslp', 'research.json')) || await readJsonIfPresent(path.join(root, 'qslp-research.json'));
  const cutoff = Date.now() - options.sinceDays * 86400000;
  const sources = (dossier?.sources || []).filter(source => source.url && source.publishedAt && source.retrievedAt && source.takeaway && !Number.isNaN(Date.parse(source.publishedAt)) && !Number.isNaN(Date.parse(source.retrievedAt)) && Array.isArray(source.skills || source.topics) && Date.parse(source.publishedAt) >= cutoff).sort((a, b) => `${a.url}|${a.publishedAt}`.localeCompare(`${b.url}|${b.publishedAt}`));
  return { status: sources.length ? 'passed' : 'no-fresh-sources', sinceDays: options.sinceDays, sources, rejected: (dossier?.sources || []).length - sources.length, digest: digest(JSON.stringify(sources)) };
}

async function bumpVersionSurfaces(root, kind) {
  const changed = [];
  for (const file of ['VERSION', 'package.json']) {
    const target = path.join(root, file); if (!await exists(target)) continue;
    const original = await fs.readFile(target, 'utf8');
    const current = file === 'VERSION' ? original.trim() : JSON.parse(original).version;
    const next = semverBump(current, kind); if (!next || next === current) continue;
    const updated = file === 'VERSION' ? `${next}\n` : `${JSON.stringify({ ...JSON.parse(original), version: next }, null, 2)}\n`;
    if (updated !== original) { await fs.writeFile(target, updated); changed.push({ path: file, from: current, to: next }); }
  }
  return changed;
}

async function emitSlices(root, inventory, concurrency) {
  const dir = path.join(root, '.qslp', 'slices'); await fs.mkdir(dir, { recursive: true });
  const width = Math.max(1, Math.ceil(inventory.skills.length / Math.max(1, concurrency)));
  const slices = [];
  for (let i = 0, n = 0; i < inventory.skills.length; i += width, n += 1) {
    const skills = inventory.skills.slice(i, i + width);
    const slice = { schemaVersion: 1, sliceId: `slice-${String(n + 1).padStart(4, '0')}`, coveredSkillPaths: skills.map(s => s.path), writeScope: skills.map(s => s.path), status: 'awaiting-agent-plane', createdAt: new Date().toISOString() };
    await fs.writeFile(path.join(dir, `${slice.sliceId}.json`), `${JSON.stringify(slice, null, 2)}\n`); slices.push(slice);
  }
  return slices;
}

async function readAnalysisManifests(root, inventory, slices, noResearch) {
  const dir = path.join(root, '.qslp', 'analysis');
  if (noResearch) return { status: 'NOT_RUN', manifests: [], missing: [], uncovered: [], duplicate: [] };
  if (!await exists(dir)) return { status: 'missing', manifests: [], missing: slices.map(s => s.sliceId), uncovered: inventory.skills.map(s => s.path), duplicate: [] };
  const files = (await fs.readdir(dir)).filter(f => f.endsWith('.json')).sort();
  const manifests = []; for (const file of files) { const item = await readJsonIfPresent(path.join(dir, file)); if (item) manifests.push(item); }
  const expected = new Set(slices.map(s => s.sliceId));
  const seen = new Map(); const duplicate = []; const invalid = [];
  for (const manifest of manifests) {
    if (!expected.has(manifest.sliceId) || !Array.isArray(manifest.coveredSkillPaths) || !Array.isArray(manifest.findings)) { invalid.push(manifest.sliceId || 'unknown'); continue; }
    for (const finding of manifest.findings) { if (!finding.path || !['error', 'improvement', 'expansion'].includes(finding.finding) || !finding.provenance) invalid.push(`${manifest.sliceId}:${finding.path || 'unknown'}`); else { if (seen.has(finding.path)) duplicate.push(finding.path); seen.set(finding.path, finding); } }
  }
  const uncovered = inventory.skills.map(s => s.path).filter(p => !seen.has(p));
  return { status: invalid.length || duplicate.length || uncovered.length ? 'invalid' : 'passed', manifests, missing: [...expected].filter(id => !manifests.some(m => m.sliceId === id)), uncovered, duplicate, invalid };
}

function semverBump(version, kind) {
  const m = String(version || '0.0.0').match(/^(\d+)\.(\d+)\.(\d+)/); if (!m) return null;
  const [major, minor, patch] = m.slice(1).map(Number);
  return kind === 'major' ? `${major + 1}.0.0` : kind === 'minor' ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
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
  options = { mode: 'apply', retryLimit: DEFAULT_RETRY_LIMIT, skipGates: false, sinceDays: 30, concurrency: 4, allowBreaking: false, maxChanges: Infinity, noResearch: false, dryRun: false, ...options };
  const root = options.root;
  const started = new Date().toISOString();
  const report = { schemaVersion: 1, protocol: 'QSLP', mode: options.mode, phases: [], status: 'running', startedAt: started, root: rel(process.cwd(), root) || '.', retryLimit: options.retryLimit };
  const phase = (name, status, details = {}) => { const item = { phase: name, status, ...details }; report.phases.push(item); return item; };
  const inventory = await discover(root);
  const projectionBefore = await snapshotProjections(root, inventory.projections);
  phase('discovery', inventory.unknown.length ? 'blocked' : 'passed', { source: inventory.source, discovered: inventory.skills.length, projections: inventory.projections, unknown: inventory.unknown });
  const swarm = swarmFindings(inventory, options.concurrency);
  const slices = await emitSlices(root, inventory, options.concurrency);
  const analysisManifests = await readAnalysisManifests(root, inventory, slices, options.noResearch);
  phase('swarm-analysis', analysisManifests.status === 'passed' || analysisManifests.status === 'NOT_RUN' ? 'passed' : 'blocked', { workers: swarm.length, findings: swarm.reduce((n, w) => n + w.findings.length, 0), concurrency: options.concurrency, slices: slices.map(s => ({ sliceId: s.sliceId, paths: s.coveredSkillPaths })), manifests: analysisManifests });
  const researchResult = await research(root, options);
  const researchRequired = ['audit', 'plan', 'apply'].includes(options.mode) && !options.noResearch;
  const researchOk = researchResult.status === 'passed';
  phase('research', options.noResearch ? 'not-run' : (researchOk ? 'passed' : 'blocked'), researchResult);
  if (researchRequired && !researchOk) {
    report.status = 'blocked'; report.errorCode = 'QSLP_AGENT_PLANE_RESEARCH_REQUIRED'; report.nextAction = 'Agent plane must perform web research within the freshness window and write .qslp/research.json, then rerun QSLP.';
    phase('reporting', 'blocked', { status: report.status, errorCode: report.errorCode, nextAction: report.nextAction }); return report;
  }
  if (!options.noResearch && analysisManifests.status !== 'passed') {
    report.status = 'blocked'; report.errorCode = 'QSLP_AGENT_PLANE_SWARM_REQUIRED'; report.nextAction = 'Agent plane must execute every emitted .qslp/slices/*.json with subagents and write complete .qslp/analysis/*.json manifests.';
    phase('reporting', 'blocked', { status: report.status, errorCode: report.errorCode, nextAction: report.nextAction }); return report;
  }
  const analysis = await plan(root, inventory, options.mode);
  const dossier = await readJsonIfPresent(path.join(root, '.qslp', 'research.json')) || await readJsonIfPresent(path.join(root, 'qslp-research.json'));
  const manifestTransformations = analysisManifests.manifests.flatMap(m => m.findings || []).filter(f => f.proposedMinimalDiff?.find).map(f => ({ ...f.proposedMinimalDiff, path: f.path, class: f.class, disposition: f.disposition || 'apply', source: f.provenance }));
  const proposals = [...(dossier?.transformations || []), ...manifestTransformations].map(item => ({ ...item, class: item.class || 'body-fix', disposition: item.disposition || 'apply' })).sort((a, b) => `${a.path}|${a.find}|${a.replace}`.localeCompare(`${b.path}|${b.find}|${b.replace}`));
  analysis.semanticFindings = proposals.map(item => ({ ...item, safe: item.class !== 'contract-breaking' || options.allowBreaking }));
  phase('synthesis', 'passed', { findings: analysis.semanticFindings.length, researchDigest: researchResult.digest });
  phase('analysis', 'passed', { lockDrift: analysis.lockDrift.length, orphanLock: analysis.orphanLock.length, unsafeFindings: analysis.unsafeFindings.length });
  phase('planning', 'passed', { actionCount: analysis.actions.length + analysis.semanticFindings.length, actions: analysis.actions, semanticFindings: analysis.semanticFindings, deterministicKey: digest(JSON.stringify(analysis)) });
  if (inventory.unknown.length) { report.status = 'blocked'; report.nextAction = 'Repair unreadable canonical skills and rerun QSLP'; phase('reporting', 'passed'); return report; }
  if (options.mode === 'audit' || options.mode === 'plan' || options.dryRun) {
    phase('transformation', 'skipped', { reason: 'audit mode is read-only' });
    phase('projection-sync', 'skipped', { reason: 'audit mode is read-only' });
  } else if (options.mode === 'verify') {
    phase('transformation', 'skipped', { reason: 'verify mode never mutates' });
    phase('projection-sync', 'skipped', { reason: 'verify mode never mutates' });
  } else {
    const semantic = [];
    for (const item of analysis.semanticFindings.slice(0, options.maxChanges)) {
      const target = path.resolve(root, item.path || '');
      const sourceFresh = item.source?.publishedAt && Date.parse(item.source.publishedAt) >= Date.now() - options.sinceDays * 86400000;
      if (!target.startsWith(`${root}${path.sep}`) || item.disposition !== 'apply' || !item.source?.url || !sourceFresh || (item.class === 'contract-breaking' && !options.allowBreaking)) { semantic.push({ ...item, status: 'skipped', reason: 'missing, stale, or incomplete provenance; unsafe scope; non-apply disposition; or breaking change not allowed' }); continue; }
      const text = await fs.readFile(target, 'utf8');
      if (text.includes(item.replace)) { semantic.push({ ...item, status: 'skipped', reason: 'replacement already present (idempotent no-op)' }); continue; }
      const matches = text.split(item.find).length - 1;
      if (matches !== 1 || typeof item.replace !== 'string') { semantic.push({ ...item, status: 'skipped', reason: 'replacement is not an exact single-match minimal diff' }); continue; }
      await fs.writeFile(target, text.replace(item.find, item.replace));
      semantic.push({ ...item, status: 'applied', reversible: true });
    }
    phase('semantic-transformation', 'passed', { changed: semantic.filter(i => i.status === 'applied').length, skipped: semantic.filter(i => i.status === 'skipped').length, decisions: semantic });
    phase('transformation', 'passed', { changed: semantic.filter(i => i.status === 'applied').length, skipped: analysis.unsafeFindings.length + semantic.filter(i => i.status === 'skipped').length });
    const changedSemantic = semantic.some(i => i.status === 'applied');
    const bump = changedSemantic ? (semantic.some(i => i.class === 'contract-breaking') && options.allowBreaking ? 'major' : semantic.some(i => i.class === 'body-add' || i.class === 'body-fix') ? 'minor' : 'patch') : 'none';
    const versionChanges = bump === 'none' ? [] : await bumpVersionSurfaces(root, bump);
    phase('version-release', 'passed', { bump, changed: versionChanges.length > 0, surfaces: versionChanges });
    const commands = await syncGeneratedSurfaces(root, inventory);
    phase('projection-sync', commands.every(item => item.status === 'passed') ? 'passed' : 'failed', { commands });
    if (!commands.every(item => item.status === 'passed')) { report.status = 'failed'; report.nextAction = 'Inspect generated-surface synchronization command output'; phase('reporting', 'passed'); return report; }
  }
  if (options.skipGates || options.mode === 'audit' || options.mode === 'plan') {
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
  report.summary = { discovered: inventory.skills.length, planned: analysis.actions.length + analysis.semanticFindings.length, canonicalChanges: report.phases.find(p => p.phase === 'semantic-transformation')?.changed ?? 0, projectionsDiscovered: inventory.projections.length, projectionSync: { attempted: syncPhase?.commands?.length ?? 0, status: syncPhase?.status ?? 'not-run', changedPaths: changedProjectionPaths }, skipped: analysis.unsafeFindings.length + (report.phases.find(p => p.phase === 'semantic-transformation')?.skipped ?? 0), residualRisks: analysis.unsafeFindings, research: { status: researchResult.status, sources: researchResult.sources?.length ?? 0, digest: researchResult.digest }, idempotent: digest(JSON.stringify(inventory.skills.map(item => [item.path, item.digest]))) === digest(JSON.stringify(after.skills.map(item => [item.path, item.digest]))) && changedProjectionPaths.length === 0 };
  if (report.status === 'running') report.status = 'complete';
  report.finishedAt = new Date().toISOString();
  phase('reporting', 'passed', { status: report.status, summary: report.summary });
  return report;
}

function help() { return 'QSLP lifecycle: node scripts/qslp-lifecycle.mjs [--mode audit|plan|apply|verify|repair] [--since-days N] [--target-repo PATH] [--allow-breaking] [--max-changes N] [--concurrency N] [--no-research] [--dry-run] [--json] [--root PATH] [--skip-gates]'; }

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) { console.log(help()); process.exit(0); }
    const report = await runLifecycle(options);
    console.log(options.json ? JSON.stringify(report, null, 2) : `QSLP ${report.status}: ${report.summary?.discovered ?? 0} skills, ${report.summary?.planned ?? 0} planned actions`);
    if (report.status !== 'complete' || report.errorCode) process.exitCode = report.errorCode ? 42 : 1;
  } catch (error) { console.error(`QSLP lifecycle failed: ${error.message}`); process.exitCode = 1; }
}

export { discover, parseArgs, plan, runLifecycle, PHASES };
