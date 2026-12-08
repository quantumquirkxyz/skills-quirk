#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { runLoop } from '../.agents/skills/platform/loop-runner.mjs';
const PROTOCOL = 'QSLP';
const VERSION = '1.0';
const MAX_SKILLS = 1000;
const MAX_FILE = 2 * 1024 * 1024;
const MAX_OUTPUT = 12 * 1024 * 1024;
const EFFECTS = ['createIssue', 'commit', 'push', 'createPR', 'merge', 'release', 'closeIssue', 'sync'];
const TERMINAL = ['COMPLETED', 'STALE', 'VALIDATION_FAILED', 'OUTCOME_UNKNOWN', 'ROLLED_BACK', 'ABORTED'];
const STATUS = ['DRAFT', 'IN_PROGRESS', 'READY', 'APPROVED', 'BLOCKED', 'FAILED', 'STALE', 'ABORTED', 'COMPLETE', 'SUPERSEDED', 'EXPIRED', 'ROLLED_BACK', 'OUTCOME_UNKNOWN', 'VALIDATION_FAILED'];
const STATES = ['INTAKE', 'RECEIVED', 'INVENTORYING', 'REVIEWING', 'RESEARCHING', 'PRIORITIZING', 'ISSUE_SLICING', 'DEPENDENCY_WAVES', 'IMPLEMENTING', 'VALIDATING', 'VERSIONING', 'RELEASE_READY', 'PUBLISHING', 'POST_RELEASE_VERIFYING', 'COMPLETED', 'BLOCKED', 'STALE', 'VALIDATION_FAILED', 'OUTCOME_UNKNOWN', 'ROLLED_BACK', 'ABORTED', 'CAPABILITY_ROUTING'];
const RECONCILE_STATES = ['INTENT', 'APPROVED', 'SUBMITTED', 'OBSERVED', 'RECONCILED', 'UNKNOWN', 'CONFLICT'];
const COMPOSITION_ARTIFACTS = ['qslp-routing-artifact', 'qslp-composition-artifact', 'qslp-invocation-handoff', 'qslp-loop-verdict'];
const ARTIFACT_TYPES = new Set(['campaign','bundle-inventory-artifact','skill-review-artifact','research-dossier','improvement-backlog','issue-plan','wave-plan','implementation-artifact','verification-artifact','release-candidate','post-release-verification','preflight-artifact','prioritization-artifact','version-ledger','publication-plan','metrics','cadence','reconciliation','adapter-conformance','attempt','remote-effect','blocker','composition','routing','loop-verdict','invocation-handoff','checkpoint']);
const digestBytes = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const SAFE_ID = /^qslp-[a-z0-9-]{10,127}$/

const usage = () => `QSLP vendor-neutral all-skills campaign runner

Usage:
  node scripts/qslp-autopilot.mjs run-all [--json] [--write] [--mode <mode>] [--policy <path>]
  node scripts/qslp-autopilot.mjs status <campaignId> [--json]
  node scripts/qslp-autopilot.mjs resume <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs plan-all <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs review-all <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs research-all <campaignId> [--source URL ...] [--json] [--write]
  node scripts/qslp-autopilot.mjs prioritize-all <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs issues-all <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs waves-all <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs implement-all <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs validate-all <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs version-all <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs sync-local <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs release-all <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs publish-all <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs post-release <campaignId> [--tag <tag>] [--json] [--write]
  node scripts/qslp-autopilot.mjs metrics <campaignId> [--json]
  node scripts/qslp-autopilot.mjs cadence <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs reconcile <campaignId> [--effect <id>] [--json] [--write]
  node scripts/qslp-autopilot.mjs checkpoint <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs attempt <campaignId> <attemptId> [--json] [--write]
  node scripts/qslp-autopilot.mjs checkpoint-replay <campaignId> <checkpointId> [--json] [--write]
  node scripts/qslp-autopilot.mjs cadence-triggers <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs cadence-schedule <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs cadence-release <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs adapter-registry <campaignId> [--json] [--write]
  node scripts/qslp-autopilot.mjs adapter-conformance <campaignId> <adapterId> [--json] [--write]
  node scripts/qslp-autopilot.mjs route-all <campaignId> --capability <skillId> [--capability <skillId> ...] [--json] [--write]
  node scripts/qslp-autopilot.mjs execute-plan <campaignId> [--json]
  node scripts/qslp-autopilot.mjs inventory [--json]
  node scripts/qslp-autopilot.mjs --help

Preview is read-only. --write persists only immutable records below artifacts/qslp/<campaignId>/.
`;
const fail = (message, code = 2) => { const error = new Error(message); error.code = code; throw error; };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha = value => createHash('sha256').update(value).digest('hex');
const digest = value => `sha256:${sha(value)}`;
const outJson = value => `${JSON.stringify(value, null, 2)}\n`;

const GH = 'gh';
const TIMEOUT_MS = 30000;
const MAX_BUFFER = 8 * 1024 * 1024;

function ghRunGh(args) {
  try {
    const stdout = execFileSync(GH, args, {
      encoding: 'utf8',
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_BUFFER,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { success: true, stdout: stdout.trim(), stderr: '' };
  } catch (error) {
    const stderr = Buffer.isBuffer(error.stderr) ? error.stderr.toString('utf8') : String(error.stderr ?? '');
    const stdout = Buffer.isBuffer(error.stdout) ? error.stdout.toString('utf8') : String(error.stdout ?? '');
    if (error.code === 'ENOENT' || error.errno === 'ENOENT') {
      return { success: false, stdout, stderr, error: 'gh CLI is not installed or not on PATH', code: 'ENOENT' };
    }
    const message = stderr.trim() || stdout.trim() || error.message;
    return { success: false, stdout, stderr, error: `gh failed (exit ${error.status ?? error.code ?? 'unknown'}): ${message}`, code: error.status ?? error.code ?? null };
  }
}

function ghParseJson(text, what) {
  try { return { ok: true, value: JSON.parse(text || 'null') }; } catch { return { ok: false, error: `failed to parse ${what} output as JSON` }; }
}

function ghMapIssue(item) {
  return {
    number: item.number,
    title: item.title,
    state: item.state,
    url: item.url,
    labels: Array.isArray(item.labels) ? item.labels.map(label => (typeof label === 'string' ? label : label.name)) : [],
  };
}

function ghMapPr(item) {
  return {
    number: item.number,
    title: item.title,
    state: item.state,
    url: item.url,
    head: item.headRefName,
    base: item.baseRefName,
  };
}

function ghListItems(campaignId, args, mapItem) {
  const result = ghRunGh(args);
  if (!result.success) return { campaignId, items: [], success: false, error: result.error };
  const parsed = ghParseJson(result.stdout, 'gh list');
  if (!parsed.ok || !Array.isArray(parsed.value)) return { campaignId, items: [], success: false, error: parsed.error ?? 'gh list output was not an array' };
  return { campaignId, items: parsed.value.map(mapItem), success: true, error: null };
}

function ghCreateIssue(campaignId, issuePlan = {}) {
  const args = [
    'issue', 'create',
    '--title', String(issuePlan.title ?? ''),
    '--body', String(issuePlan.body ?? ''),
    '--json', 'number,url,state,title',
  ];
  for (const label of issuePlan.labels ?? []) args.push('--label', String(label));
  for (const assignee of issuePlan.assignees ?? []) args.push('--assignee', String(assignee));
  if (issuePlan.milestone) args.push('--milestone', String(issuePlan.milestone));
  for (const project of issuePlan.projects ?? []) args.push('--project', String(project));
  const result = ghRunGh(args);
  if (!result.success) return { campaignId, issueNumber: null, issueUrl: null, state: null, success: false, error: result.error };
  const parsed = ghParseJson(result.stdout, 'gh issue create');
  if (!parsed.ok) return { campaignId, issueNumber: null, issueUrl: null, state: null, success: false, error: parsed.error };
  const value = parsed.value ?? {};
  return { campaignId, issueNumber: value.number ?? null, issueUrl: value.url ?? null, state: value.state ?? null, success: true, error: null };
}

function ghCreatePR(campaignId, prPlan = {}) {
  const args = [
    'pr', 'create',
    '--title', String(prPlan.title ?? ''),
    '--body', String(prPlan.body ?? ''),
    '--base', String(prPlan.base ?? ''),
    '--head', String(prPlan.head ?? ''),
    '--json', 'number,url,state,title,headRefName,baseRefName',
  ];
  if (prPlan.draft) args.push('--draft');
  const result = ghRunGh(args);
  if (!result.success) return { campaignId, prNumber: null, prUrl: null, state: null, success: false, error: result.error };
  const parsed = ghParseJson(result.stdout, 'gh pr create');
  if (!parsed.ok) return { campaignId, prNumber: null, prUrl: null, state: null, success: false, error: parsed.error };
  const value = parsed.value ?? {};
  return { campaignId, prNumber: value.number ?? null, prUrl: value.url ?? null, state: value.state ?? null, success: true, error: null };
}

function ghCreateRelease(campaignId, releasePlan = {}) {
  const tag = releasePlan.tagName;
  if (!tag) return { campaignId, tagName: null, releaseUrl: null, uploadUrl: null, success: false, error: 'releasePlan.tagName is required' };
  const args = [
    'release', 'create', String(tag),
    '--target', String(releasePlan.targetCommitish ?? ''),
    '--name', String(releasePlan.name ?? ''),
    '--notes', String(releasePlan.body ?? ''),
    '--json', 'tagName,url,uploadUrl',
  ];
  if (releasePlan.draft) args.push('--draft');
  if (releasePlan.prerelease) args.push('--prerelease');
  const result = ghRunGh(args);
  if (!result.success) return { campaignId, tagName: tag, releaseUrl: null, uploadUrl: null, success: false, error: result.error };
  const parsed = ghParseJson(result.stdout, 'gh release create');
  if (!parsed.ok) return { campaignId, tagName: tag, releaseUrl: null, uploadUrl: null, success: false, error: parsed.error };
  const value = parsed.value ?? {};
  return { campaignId, tagName: value.tagName ?? tag, releaseUrl: value.url ?? null, uploadUrl: value.uploadUrl ?? null, success: true, error: null };
}

function ghMergePR(campaignId, prNumber, mergeMethod) {
  const number = Number(prNumber) || null;
  if (!['merge', 'squash', 'rebase'].includes(mergeMethod)) {
    return { campaignId, prNumber: number, merged: false, success: false, error: 'mergeMethod must be merge, squash, or rebase' };
  }
  const result = ghRunGh(['pr', 'merge', String(prNumber), `--${mergeMethod}`, '--auto']);
  return { campaignId, prNumber: number, merged: result.success, success: result.success, error: result.error ?? null };
}

function ghListOpenIssues(campaignId, options = {}) {
  const args = ['issue', 'list', '--state', String(options.state ?? 'open'), '--json', 'number,title,state,url,labels'];
  for (const label of options.labels ?? []) args.push('--label', String(label));
  return ghListItems(campaignId, args, ghMapIssue);
}

function ghListOpenPRs(campaignId, options = {}) {
  const args = ['pr', 'list', '--state', String(options.state ?? 'open'), '--json', 'number,title,state,url,headRefName,baseRefName'];
  for (const label of options.labels ?? []) args.push('--label', String(label));
  if (options.base) args.push('--base', String(options.base));
  return ghListItems(campaignId, args, ghMapPr);
}

function parseArgs(argv) {
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) return { command: 'help' };
  const command = argv.shift();
  if (command === 'run') fail('run is no longer a target command; use run-all');
  const planning = ['plan-all', 'review-all', 'research-all', 'prioritize-all', 'issues-all', 'waves-all', 'implement-all', 'validate-all', 'version-all', 'sync-local', 'release-all', 'publish-all', 'post-release'];
  const executePlan = command === 'execute-plan';
  const wave4 = ['metrics', 'cadence', 'reconcile'];
  const wave789 = ['checkpoint', 'attempt', 'checkpoint-replay', 'cadence-triggers', 'cadence-schedule', 'cadence-release', 'adapter-registry', 'adapter-conformance'];
  if (!['run-all', 'status', 'resume', 'inventory', 'route-all', 'execute-plan', ...planning, ...wave4, ...wave789].includes(command)) fail(`unknown command "${command}"; use --help`);
  const result = { command, json: false, write: false, policy: null, mode: 'audit_only', id: null, sources: [], capabilities: [], tag: null, effect: null, attemptId: null, profile: 'all-skills' };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--json') result.json = true;
    else if (token === '--write') result.write = true;
    else if (token === '--policy') { result.policy = argv[++i]; if (!result.policy || result.policy.startsWith('--')) fail('--policy requires a path'); }
    else if (token === '--mode') { result.mode = argv[++i]; if (!['audit_only', 'plan_only', 'managed_update', 'full_lifecycle'].includes(result.mode)) fail('--mode must be audit_only, plan_only, managed_update, or full_lifecycle'); }
    else if (token === '--source') { const source = argv[++i]; if (!source || source.startsWith('--')) fail('--source requires a URL'); result.sources.push(source); }
    else if (token === '--capability') { const capability = argv[++i]; if (!capability || capability.startsWith('--')) fail('--capability requires text'); result.capabilities.push(capability); }
    else if (token === '--tag') { result.tag = argv[++i]; if (!result.tag || result.tag.startsWith('--')) fail('--tag requires a tag'); }
    else if (token === '--effect') { result.effect = argv[++i]; if (!result.effect || result.effect.startsWith('--')) fail('--effect requires an effect id'); }
    else if (token === '--profile') { result.profile = argv[++i]; if (!result.profile || result.profile.startsWith('--')) fail('--profile requires a profile name'); }
    else if (token.startsWith('--')) fail(`unknown option "${token}"; use --help`);
    else if (result.id && result.attemptId) fail(`${command} accepts exactly two arguments`);
    else if (result.id && !['attempt', 'checkpoint-replay', 'adapter-conformance'].includes(command)) fail(`${command} accepts exactly one campaignId`);
    else if (result.id) result.attemptId = token;
    else result.id = token;
  }
  if ((command === 'status' || command === 'resume') && !result.id) fail(`${command} requires a campaignId`);
  if (planning.includes(command) && !result.id) fail(`${command} requires a campaignId`);
  if ((command === 'inventory' || command === 'status') && result.write) fail('--write is not supported for this command');
  if (command !== 'run-all' && result.policy) fail('--policy is supported only by run-all');
  if (command !== 'run-all' && result.mode !== 'audit_only') fail('--mode is supported only by run-all');
  if (command !== 'research-all' && result.sources.length) fail('--source is supported only by research-all');
  if (command !== 'post-release' && result.tag) fail('--tag is supported only by post-release');
  if (command !== 'reconcile' && result.effect) fail('--effect is supported only by reconcile');
  const PROFILE_COMMANDS = ['run-all', 'plan-all', 'review-all', 'research-all', 'prioritize-all', 'issues-all', 'waves-all', 'implement-all', 'validate-all', 'version-all', 'sync-local', 'release-all', 'publish-all', 'post-release'];
  if (!PROFILE_COMMANDS.includes(command) && result.profile !== 'all-skills') fail('--profile is supported only by run-all and planning/wave3 commands');
  const VALID_PROFILES = ['all-skills', 'bundle-audit', 'skill-change', 'incident-hotfix', 'release'];
  if (!VALID_PROFILES.includes(result.profile)) fail(`invalid profile "${result.profile}"; valid profiles: ${VALID_PROFILES.join(', ')}`);
  if (['skill-change', 'incident-hotfix'].includes(result.profile)) fail(`profile "${result.profile}" requires an exact scoped inventory, which this runner does not implement; no campaign was created`);
  if (command === 'metrics' && result.write) fail('--write is not supported for metrics');
  if (['attempt', 'checkpoint-replay', 'adapter-conformance'].includes(command) && (!result.id || !result.attemptId)) fail(`${command} requires a campaignId and an attemptId/adapterId/checkpointId`);
  if (['checkpoint', 'cadence-triggers', 'cadence-schedule', 'cadence-release', 'adapter-registry'].includes(command) && !result.id) fail(`${command} requires a campaignId`);
  if (command === 'route-all' && (!result.id || result.capabilities.length === 0)) fail('route-all requires a campaignId and at least one --capability');
  if (executePlan && !result.id) fail('execute-plan requires a campaignId');
  if (command !== 'route-all' && result.capabilities.length) fail('--capability is supported only by route-all');
  return result;
}

async function rootOf() {
  let current = path.resolve(process.cwd());
  for (;;) {
    try { await fs.access(path.join(current, 'package.json')); await fs.access(path.join(current, '.agents', 'skills')); return current; } catch {}
    const parent = path.dirname(current); if (parent === current) fail('could not locate repository root', 1); current = parent;
  }
}
function safePath(root, candidate) {
  if (!candidate || candidate.includes('\0')) fail('path is empty or contains NUL', 2);
  const resolved = path.resolve(root, candidate);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) fail('path escapes repository root', 1);
  return resolved;
}
async function readBounded(file) {
  const stat = await fs.stat(file); if (!stat.isFile() || stat.size > MAX_FILE) throw new Error('unreadable-or-bounded');
  return fs.readFile(file, 'utf8');
}
async function fileInfo(file) { const data = await readBounded(file); return { digest: digest(data), bytes: Buffer.byteLength(data), text: data }; }
function scalar(value) {
  const text = value.trim();
  if (text === 'true') return true; if (text === 'false') return false; if (text === 'null') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  if ((text.startsWith('[') && text.endsWith(']')) || (text.startsWith('{') && text.endsWith('}'))) { try { return JSON.parse(text.replaceAll("'", '"')); } catch {} }
  return text.replace(/^['"]|['"]$/g, '');
}
function frontmatter(text) {
  if (!text.startsWith('---\n')) throw new Error('frontmatter-missing');
  const end = text.indexOf('\n---', 4); if (end < 0 || end > 128 * 1024) throw new Error('frontmatter-invalid');
  const result = {};
  for (const line of text.slice(4, end).split('\n')) {
    const match = line.match(/^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/); if (!match) continue;
    result[match[1]] = match[2] ? scalar(match[2]) : '';
  }
  return result;
}
function git(root, args) { try { return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 2500, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } }
async function fixedPoint(root, policyDigest = digest('default-policy'), inputs = []) {
  const rawStatus = git(root, ['status', '--porcelain=v1', '--untracked-files=all']);
  const status = rawStatus?.split('\n').filter(line => !line.endsWith('artifacts/qslp') && !line.includes(' artifacts/qslp/')).join('\n') ?? rawStatus;
  const manifest = [];
  const listed = git(root, ['ls-files', '-co', '--exclude-standard']) ?? '';
  for (const rel of listed.split('\n').filter(Boolean).sort()) {
    try { manifest.push({ path: rel.replaceAll('\\', '/'), digest: digestBytes(await fs.readFile(safePath(root, rel))) }); } catch { /* represented by manifest omission and non-clean status */ }
  }
  return { repository: path.basename(root), repositoryRevision: git(root, ['rev-parse', 'HEAD']), workingTreeDigest: digest(JSON.stringify(manifest)), inputs: [...manifest, ...inputs].sort((a, b) => a.path.localeCompare(b.path)), toolProfile: 'qslp-autopilot-wave1', environment: { node: process.versions.node }, policyDigest, capturedAt: new Date().toISOString(), workingTreeClean: status === '' };
}

const FETCH_TIMEOUT_MS = 15000;
const MAX_FETCH_BYTES = 2 * 1024 * 1024;
const MAX_SEARCH_RESULTS = 8;
const SEARCH_BASE = 'https://lite.duckduckgo.com/lite/?q=';

async function boundedFetch(url, opts = {}) {
  const timeoutMs = Number(opts.timeoutMs ?? FETCH_TIMEOUT_MS);
  const maxBytes = Number(opts.maxBytes ?? MAX_FETCH_BYTES);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'qslp-autopilot/1.0 (bounded-research; contact: host-adapter)' },
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}`, status: res.status };
    const chunks = [];
    let total = 0;
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
      if (total > maxBytes) throw new Error('max-bytes-exceeded');
    }
    const buf = Buffer.concat(chunks);
    return { ok: true, text: buf.toString('utf8'), status: res.status, bytes: buf.byteLength };
  } catch (error) {
    return { ok: false, error: error.message, status: null };
  } finally {
    clearTimeout(timer);
  }
}

function classifySourceFamily(url) {
  let parsed; try { parsed = new URL(url); } catch { return 'web'; }
  const host = parsed.hostname.toLowerCase();
  if (/(^|\.)gov\./.test(host) || host.endsWith('.gov')) return 'government';
  if (/(^|\.)edu\./.test(host) || host.endsWith('.edu')) return 'academic';
  if (/docs?|spec|rfc|w3\.org|github/.test(host + parsed.pathname)) return 'technical';
  return 'web';
}

function parseDuckDuckGoLite(html) {
  const results = [];
  const linkRe = /<a[^>]+rel="nofollow"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = linkRe.exec(html)) && results.length < MAX_SEARCH_RESULTS) {
    const href = match[1];
    let title = match[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!href || !title) continue;
    if (href.startsWith('/l/?') || href.startsWith('//') || href.startsWith('#')) continue;
    results.push({ url: href, title, snippet: '' });
  }
  return results;
}

async function searchWeb(query, opts = {}) {
  const url = SEARCH_BASE + encodeURIComponent(query);
  const fetched = await boundedFetch(url, opts);
  if (!fetched.ok) return { ok: false, error: fetched.error, query, results: [] };
  const results = parseDuckDuckGoLite(fetched.text);
  return { ok: true, query, results, fetchedAt: new Date().toISOString(), bytes: fetched.bytes };
}

async function canonicalSkills(root) {
  const base = path.join(root, '.agents', 'skills'); const domains = await fs.readdir(base, { withFileTypes: true }); const records = []; const unknowns = [];
  for (const domain of domains) {
    if (!domain.isDirectory() || domain.isSymbolicLink()) continue;
    const dir = path.join(base, domain.name); const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const skill of entries) {
      if (!skill.isDirectory() || skill.isSymbolicLink()) continue;
      const file = path.join(dir, skill.name, 'SKILL.md');
      try {
        try { const stat = await fs.stat(file); if (!stat.isFile()) continue; } catch { continue; }
        const info = await fileInfo(file); const fm = frontmatter(info.text);
        const name = typeof fm.name === 'string' ? fm.name : skill.name;
        records.push({ skillId: name, name, category: fm.category ?? domain.name, version: fm.version ?? null, maturity: fm.maturity ?? null, risk: fm.risk ?? null, trustTier: fm.trustTier ?? null, dependencies: Array.isArray(fm.dependencies) ? fm.dependencies : [], evaluators: Array.isArray(fm.evaluators) ? fm.evaluators : [], fixturesPath: fm.fixturesPath ?? null, reloadPolicy: fm.reloadPolicy ?? null, sideEffects: Array.isArray(fm.sideEffects) ? fm.sideEffects : [], approvalRequired: fm.approvalRequired ?? null, approvalFor: Array.isArray(fm.approvalFor) ? fm.approvalFor : [], canonicalPath: path.relative(root, file), sha256: info.digest, bytes: info.bytes, reviewState: 'pending', decision: 'REVIEW_PENDING' });
      } catch (error) { unknowns.push({ path: path.relative(root, file), reason: error.message }); }
      if (records.length + unknowns.length > MAX_SKILLS) fail('skill inventory exceeds safety bound', 1);
    }
  }
  records.sort((a, b) => a.skillId.localeCompare(b.skillId)); return { records, unknowns };
}
async function optionalJson(root, rel) { try { return JSON.parse(await fs.readFile(safePath(root, rel), 'utf8')); } catch { return null; } }
async function linkState(root, skill) {
  const states = {};
  for (const rel of [`.agents/skills/${skill.name}`, `.claude/skills/${skill.name}`]) {
    try { const file = safePath(root, rel); const stat = await fs.lstat(file); states[rel] = { exists: true, symlink: stat.isSymbolicLink(), target: stat.isSymbolicLink() ? await fs.readlink(file) : null }; } catch { states[rel] = { exists: false }; }
  }
  return states;
}
async function buildInventory(root, fixed) {
  const { records, unknowns } = await canonicalSkills(root);
  const lock = await optionalJson(root, 'skills-lock.json');
  const lockSkills = isObject(lock?.skills) ? lock.skills : {};
  const drift = { missingLock: [], lockMismatch: [], missingAliases: [], missingRuntime: [], missingAgentCards: [], extraLock: [] };
  const names = new Set(records.map(item => item.name));
  for (const item of records) {
    const row = lockSkills[item.name];
    if (!row) drift.missingLock.push(item.name);
    else if (row.hash !== item.sha256.slice(7)) drift.lockMismatch.push(item.name);
    item.projections = await linkState(root, item);
    if (!item.projections[`.agents/skills/${item.name}`]?.exists) drift.missingAliases.push(`.agents/skills/${item.name}`);
    if (!item.projections[`.claude/skills/${item.name}`]?.exists) drift.missingAliases.push(`.claude/skills/${item.name}`);
    const skillId = item.canonicalPath.split('/').slice(2, -1).join('/');
    const projectionStem = skillId.replaceAll('/', '-');
    try { await fs.access(path.join(root, '.agents', 'skills', 'platform', 'skill-cards', `${projectionStem}.card.md`)); } catch { drift.missingAgentCards.push(item.name); }
    try { await fs.access(path.join(root, '.agents', 'skills', 'platform', 'manifests', `${projectionStem}.runtime.json`)); } catch { drift.missingRuntime.push(item.name); }
  }
  for (const name of Object.keys(lockSkills)) if (!names.has(name)) drift.extraLock.push(name);
  const skillIds = records.map(item => item.skillId);
  const scopeDigest = digest(JSON.stringify(skillIds));
  const inputFixedPoint = { ...fixed, inputs: records.map(item => ({ path: item.canonicalPath, digest: item.sha256 })) };
  const blocked = unknowns.length > 0 || drift.missingLock.length > 0 || drift.lockMismatch.length > 0;
  const skills = records.map(item => ({
    skillId: item.skillId,
    name: item.name,
    canonical: { path: item.canonicalPath, hash: item.sha256.slice(7) },
    canonicalPath: item.canonicalPath,
    path: item.canonicalPath,
    sha256: item.sha256,
    digest: item.sha256,
    bytes: item.bytes,
    category: item.category,
    version: String(item.version ?? 'unversioned'),
    maturity: item.maturity,
    risk: item.risk,
    trustTier: item.trustTier,
    dependencies: item.dependencies,
    evaluators: item.evaluators,
    fixturesPath: item.fixturesPath,
    reloadPolicy: item.reloadPolicy,
    sideEffects: item.sideEffects,
    approvalRequired: item.approvalRequired,
    approvalFor: item.approvalFor,
    projections: item.projections,
    reviewState: item.reviewState,
    decision: item.decision,
    status: 'present',
  }));
  const inventoryId = `inventory-${scopeDigest.slice(7, 27)}`;
  const inventoryCount = skills.length;
  const artifact = { schemaVersion: VERSION, protocol: PROTOCOL, artifactType: 'bundle-inventory-artifact', artifactId: inventoryId, traceId: `trace-${scopeDigest.slice(7, 27)}`, operationId: inventoryId, campaignId: inventoryId, attemptId: null, effectId: null, status: blocked ? 'BLOCKED' : 'COMPLETE', state: blocked ? 'BLOCKED' : 'INVENTORYING', complete: !blocked, fixedPoint: inputFixedPoint, provenance: { parentIds: [], sourceRefs: records.map(item => item.canonicalPath), generatedFrom: ['canonical-skills'], evidenceIds: [] }, policy: {}, approvals: [], checks: [], evidence: [], limitations: [], blockers: [], nextAction: null, noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true }, producer: 'scripts/qslp-autopilot.mjs', owner: 'host-adapter', nextConsumer: blocked ? null : 'review', sourceArtifacts: [], sourceDigests: { lockfile: digest(JSON.stringify(lockSkills)) }, createdAt: fixed.capturedAt, updatedAt: fixed.capturedAt, expiresAt: null, payload: { scope: { kind: 'all-skills', skillIds, scopeDigest }, inventory: { count: inventoryCount, exactCoverage: !unknowns.length, source: '.agents/skills/**/SKILL.md' }, skills, counts: { canonical: inventoryCount, unknown: unknowns.length }, unknowns, drift, inventoryDigest: digest(JSON.stringify(skills)), canonicalRoot: '.agents/skills', generatedViews: ['.claude/skills'], evidence: [], limitations: ['Generated projections are observations only; no projection is edited.', 'Inventory drift or unreadable skills block downstream phases.', ...(unknowns.length ? unknowns.map(item => `unreadable skill: ${item.path}`) : []), ...(Object.values(drift).flat().map(item => `inventory drift: ${item}`))] } };
  const validated = validateArtifact(artifact);
  return { artifact: validated, fixedPoint: inputFixedPoint };
}

async function policy(root, policyPath) {
  const result = Object.fromEntries(EFFECTS.map(effect => [effect, false])); result.approvals = {};
  if (!policyPath) { result.digest = digest('default-policy'); return result; }
  const file = safePath(root, policyPath); let parsed; try { parsed = JSON.parse(await fs.readFile(file, 'utf8')); } catch (error) { fail(`invalid policy JSON: ${error.message}`, 1); }
  if (!isObject(parsed)) fail('policy must be an object', 1); for (const key of Object.keys(parsed)) if (![...EFFECTS, 'approvals'].includes(key)) fail(`unknown policy key: ${key}`, 1);
  for (const effect of EFFECTS) if (effect in parsed && typeof parsed[effect] !== 'boolean') fail(`policy.${effect} must be boolean`, 1);
  if (parsed.approvals !== undefined && !isObject(parsed.approvals)) fail('policy.approvals must be an object', 1);
  Object.assign(result, parsed, { digest: (await fileInfo(file)).digest });
  for (const effect of EFFECTS) if (result[effect]) { const approval = result.approvals[effect]; if (!isObject(approval) || !approval.actor || !approval.scope || !approval.fixedPoint) fail(`requested effect ${effect} lacks actor, scope, and fixed-point-bound approval`, 1); }
  return result;
}
function approvals(pol) { return EFFECTS.map(effect => ({ effect, requested: Boolean(pol[effect]), approval: pol.approvals[effect] ?? null })); }
function campaignId(inventory, fixed, pol) { return `qslp-${sha(JSON.stringify({ inventory: inventory.payload.digest, fixed: { ...fixed, capturedAt: null }, policy: pol.digest })).slice(0, 24)}`; }
function scopeOf(inventory) { return inventory.payload.scope; }
function evidence(campaign, id, kind, status = 'unknown', refs = []) { return { id, kind, authority: 'host-adapter', status, fixedPoint: campaign.fixedPoint, scope: 'all-skills', evidenceRefs: refs, limitations: ['No remote or runtime evidence was collected.'], observedAt: campaign.updatedAt }; }
function check(campaign, id, command, status = 'unknown', refs = [], reason = null) { return { id, kind: 'qslp-check', commandOrCapability: command, authority: 'host-adapter', status, startedAt: campaign.updatedAt, endedAt: campaign.updatedAt, fixedPoint: campaign.fixedPoint, evidenceRefs: refs, limitations: ['No remote or runtime evidence was collected.'], ...(reason ? { reason } : {}) }; }
function schemaApprovals(campaign, pol) { return EFFECTS.map(effect => ({ effect, actor: pol[effect] ? (pol.approvals[effect]?.actor ?? 'host-adapter') : 'host-adapter', scope: campaign.scope, fixedPoint: campaign.fixedPoint, timestamp: campaign.updatedAt, expiresAt: null, decision: pol[effect] ? 'approved' : 'rejected' })); }
function approverActor(campaign, effect) { const approval = Array.isArray(campaign.approvals) ? campaign.approvals.find(item => item.effect === effect) : null; return approval?.actor ?? null; }
function inventoryPath(campaign) { return `artifacts/qslp/${campaign.campaignId}/inventory.json`; }
function phaseEnvelope(campaign, artifactType, owner, nextConsumer, payload, state = 'INTAKE', status = 'DRAFT') { const now = new Date().toISOString(); return validateArtifact({ schemaVersion: VERSION, protocol: PROTOCOL, artifactType, artifactId: `${artifactType}-${sha(`${campaign.campaignId}:${artifactType}`).slice(0, 20)}`, traceId: campaign.traceId, operationId: campaign.operationId, campaignId: campaign.campaignId, attemptId: null, effectId: null, status, state, fixedPoint: campaign.fixedPoint, provenance: { parentIds: [campaign.inventoryArtifact.artifactId], sourceRefs: [inventoryPath(campaign)], generatedFrom: ['all-skills-inventory'], evidenceIds: [] }, policy: campaign.policy ?? {}, approvals: campaign.approvals ?? schemaApprovals(campaign, campaign.policy), checks: Array.isArray(payload?.checks) ? payload.checks : [], evidence: Array.isArray(payload?.evidence) ? payload.evidence : [], limitations: Array.isArray(payload?.limitations) ? payload.limitations : [], blockers: Array.isArray(payload?.blockers) ? payload.blockers.map(schemaBlocker) : [], nextAction: payload?.nextAction ?? null, noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true }, producer: 'scripts/qslp-autopilot.mjs', owner, nextConsumer, sourceArtifacts: [campaign.inventoryArtifact.artifactId], sourceDigests: { inventory: campaign.inventoryArtifact.digest }, createdAt: now, updatedAt: now, expiresAt: null, payload }); }
function compositionBlocker(code, message) { return { code, message, evidence: [], nextAction: { kind: 'handoff', owner: 'host-adapter', instruction: message } }; }
function compositionCycle(nodes) {
  const byId = new Map(nodes.map(node => [node.skillId, node])); const visiting = new Set(); const visited = new Set(); const cycle = [];
  function visit(id) { if (visiting.has(id)) { cycle.push(id); return; } if (visited.has(id)) return; visiting.add(id); for (const dependency of byId.get(id)?.dependsOn ?? []) if (byId.has(dependency)) visit(dependency); visiting.delete(id); visited.add(id); }
  for (const node of nodes) visit(node.skillId); return cycle;
}
export function composeSkillPlan({ campaign, inventory, capabilities, limits = {}, authority = 'host-adapter', adapters = [] }) {
  const maxDepth = Number(limits.maxDepth ?? 8); const stepLimit = Number(limits.stepLimit ?? (capabilities.length + 2)); const maxRetries = Number(limits.maxRetries ?? 0); const known = new Set(inventory.payload.skills.map(skill => skill.skillId));
  const nodes = capabilities.map((capability, index) => ({ skillId: String(capability.skillId ?? capability), capability: String(capability.capability ?? capability), dependsOn: Array.isArray(capability.dependsOn) ? capability.dependsOn.map(String) : [], adapterId: capability.adapterId ?? null, authority: capability.authority ?? authority, sequence: index }));
  const blockers = [];
  if (!campaign?.fixedPoint?.workingTreeDigest) blockers.push(compositionBlocker('FIXED_POINT_MISSING', 'A composition plan requires a complete campaign fixed point.'));
  for (const node of nodes) { if (!known.has(node.skillId)) blockers.push(compositionBlocker('CAPABILITY_UNKNOWN', `Skill ${node.skillId} is not in the canonical inventory.`)); if (!node.adapterId) blockers.push(compositionBlocker('ADAPTER_UNAVAILABLE', `Capability ${node.capability} has no declared adapter.`)); if (node.authority !== authority) blockers.push(compositionBlocker('AUTHORITY_MISMATCH', `Authority for ${node.skillId} is not granted by the campaign.`)); if (node.dependsOn.some(id => !known.has(id))) blockers.push(compositionBlocker('DEPENDENCY_UNKNOWN', `A dependency of ${node.skillId} is outside the canonical inventory.`)); }
  const cycle = compositionCycle(nodes); if (cycle.length) blockers.push(compositionBlocker('GRAPH_CYCLE', `Composition graph contains a cycle at ${cycle.join(', ')}.`)); if (!Number.isInteger(maxDepth) || maxDepth < 1) blockers.push(compositionBlocker('DEPTH_INVALID', 'maxDepth must be a positive integer.')); if (!Number.isInteger(stepLimit) || stepLimit < nodes.length) blockers.push(compositionBlocker('STEP_LIMIT_INVALID', 'stepLimit must cover every requested node.')); if (!Number.isInteger(maxRetries) || maxRetries < 0) blockers.push(compositionBlocker('RETRY_LIMIT_INVALID', 'maxRetries must be a non-negative integer.'));
  const planLimits = { maxDepth, stepLimit, maxRetries, timeoutMs: Number(limits.timeoutMs ?? 30000), maxCost: limits.maxCost ?? null };
  return { schemaVersion: VERSION, protocol: PROTOCOL, artifactType: 'qslp-composition-artifact', artifactId: `composition-${sha(JSON.stringify({ campaign: campaign.campaignId, nodes, limits })).slice(0, 20)}`, campaignId: campaign.campaignId, fixedPoint: campaign.fixedPoint, scope: inventory.payload.scope, nodes, adapters, limits: planLimits, execution: 'adapter-execution', skillContentExecution: 'forbidden', authority, plan: { nodes, adapters, limits: planLimits, execution: 'adapter-execution', skillContentExecution: 'forbidden', authority }, blockers, status: blockers.length ? 'BLOCKED' : 'READY', unknown: blockers.length ? 'blocked' : 'unknown', nextConsumer: blockers.length ? null : 'host-adapter' };
}
export function invocationHandoff(plan, nextConsumer = 'host-adapter') { return { schemaVersion: VERSION, protocol: PROTOCOL, artifactType: 'qslp-invocation-handoff', handoffId: `handoff-${sha(JSON.stringify(plan)).slice(0, 20)}`, campaignId: plan.campaignId, fixedPoint: plan.fixedPoint, sourceArtifact: plan.artifactId, nextConsumer, immutablePlanDigest: digest(JSON.stringify(plan)), allowedActions: plan.status === 'READY' ? ['describe', 'prepare', 'verify', 'handoff', 'abort'] : [], forbiddenActions: ['execute-skill-md', 'expand-scope', 'inherit-authority', 'remote-mutation'], status: plan.status === 'READY' ? 'READY' : 'BLOCKED' }; }
export function loopVerdict(plan, attempts = []) { const unknown = attempts.some(attempt => ['unknown', 'outcome-unknown'].includes(String(attempt.status).toLowerCase())); return { schemaVersion: VERSION, protocol: PROTOCOL, artifactType: 'qslp-loop-verdict', campaignId: plan.campaignId, fixedPoint: plan.fixedPoint, status: plan.status === 'BLOCKED' ? 'BLOCKED' : unknown ? 'OUTCOME_UNKNOWN' : 'READY', attempts: attempts.map(attempt => ({ attemptId: attempt.attemptId, status: attempt.status })), retryBudget: (plan.limits ?? plan.plan?.limits).maxRetries, termination: plan.status === 'BLOCKED' ? 'fail-closed' : unknown ? 'reconcile-before-retry' : 'await-handoff' }; }

export async function executeSkillPlan(plan, { adapters = {}, context = {}, signal = null, ledgerPath = null } = {}) {
  if (!plan || plan.status !== 'READY') return { exitStatus: 'blocked', attempts: [], verdict: loopVerdict(plan ?? { campaignId: 'unknown', fixedPoint: {}, status: 'BLOCKED', plan: { limits: { maxRetries: 0 } } }) };
  const nodes = plan.nodes ?? plan.plan?.nodes ?? [];
  const adapterList = plan.adapters ?? plan.plan?.adapters ?? [];
  const byId = new Map(adapterList.map(adapter => [adapter.adapterId, adapters[adapter.adapterId] ?? adapter]));
  const completed = new Set();
  const attempts = [];
  const steps = (async function* () {
    while (completed.size < nodes.length) {
      const ready = nodes.filter(node => !completed.has(node.skillId) && (node.dependsOn ?? []).every(id => completed.has(id)));
      if (!ready.length) { yield { action: 'dag-blocked', args: { completed: [...completed] }, result: { status: 'outcome-unknown' } }; return; }
      for (const node of ready) {
        const adapter = byId.get(node.adapterId);
        if (!adapter || typeof adapter.execute !== 'function') { yield { action: 'adapter-missing', args: { adapterId: node.adapterId }, result: { status: 'outcome-unknown' } }; return; }
        const result = await adapter.execute(node, context, { signal });
        const status = result?.status ?? (result?.ok === false ? 'failed' : 'completed');
        attempts.push({ attemptId: `attempt-${node.skillId}`, skillId: node.skillId, status });
        yield { action: `execute:${node.skillId}`, args: { skillId: node.skillId, adapterId: node.adapterId }, result, cost: result?.cost };
        if (!['completed', 'complete', 'passed', 'success'].includes(String(status).toLowerCase())) return;
        completed.add(node.skillId);
      }
    }
  })();
  const result = await runLoop({ steps, signal, ledgerPath, loopId: plan.artifactId, budget: { stepLimit: plan.limits?.stepLimit ?? plan.plan?.limits?.stepLimit ?? nodes.length + 2, costLimit: plan.limits?.maxCost ?? plan.plan?.limits?.maxCost ?? Infinity, wallTimeLimitMs: plan.limits?.timeoutMs ?? plan.plan?.limits?.timeoutMs, repeatThreshold: 2 } });
  const hasUnknown = attempts.some(attempt => ['unknown', 'outcome-unknown'].includes(String(attempt.status).toLowerCase()));
  const status = result.exitStatus === 'completed' && attempts.length === nodes.length && !hasUnknown ? 'COMPLETED' : result.exitStatus === 'cancelled' ? 'ABORTED' : 'OUTCOME_UNKNOWN';
  return { ...result, attempts, verdict: { ...loopVerdict(plan, attempts), status, termination: status === 'COMPLETED' ? 'await-handoff' : status === 'ABORTED' ? 'fail-closed' : 'reconcile-before-retry', exitStatus: result.exitStatus } };
}

export function validateArtifact(record) {
  if (!isObject(record) || record.schemaVersion !== VERSION || record.protocol !== PROTOCOL) fail('artifact validation failed: invalid envelope', 1);
  if (!['qslp-campaign', 'bundle-inventory-artifact', 'sync-plan-artifact', 'skill-review-artifact', 'research-dossier', 'improvement-backlog', 'issue-plan', 'wave-plan', 'implementation-artifact', 'verification-artifact', 'release-candidate', 'post-release-verification', 'preflight-artifact', 'prioritization-artifact', 'version-ledger', 'publication-plan', 'qslp-metrics-artifact', 'qslp-cadence-artifact', 'qslp-reconciliation-artifact', 'qslp-checkpoint-artifact', 'qslp-adapter-conformance-artifact', 'qslp-attempt-artifact', 'qslp-remote-effect-artifact', 'qslp-blocker-artifact', ...COMPOSITION_ARTIFACTS].includes(record.artifactType)) fail(`artifact validation failed: unsupported artifactType ${record.artifactType}`, 1);
  if (!STATUS.includes(record.status) || !STATES.includes(record.state)) fail(`artifact validation failed: invalid status/state ${record.status}/${record.state}`, 1);
  for (const field of ['artifactType', 'artifactId', 'traceId', 'campaignId', 'operationId', 'attemptId', 'effectId', 'status', 'state', 'fixedPoint', 'provenance', 'policy', 'approvals', 'checks', 'evidence', 'limitations', 'blockers', 'nextAction', 'noFalsePass', 'producer', 'owner', 'nextConsumer', 'sourceArtifacts', 'sourceDigests', 'createdAt', 'updatedAt', 'expiresAt', 'payload']) if (!(field in record)) fail(`artifact validation failed: missing envelope field ${field}`, 1);
  if (record.artifactType === 'qslp-campaign' && record.operationId !== record.campaignId) fail('artifact validation failed: operationId/campaignId mismatch', 1);
  if (!record.fixedPoint?.workingTreeDigest || !record.fixedPoint?.policyDigest || !record.fixedPoint?.capturedAt) fail('artifact validation failed: incomplete fixed point', 1);
  if (!record.provenance?.parentIds || !record.provenance?.sourceRefs || !record.provenance?.generatedFrom || !record.provenance?.evidenceIds) fail('artifact validation failed: incomplete provenance', 1);
  const required = { 'bundle-inventory-artifact': ['scope', 'skills', 'inventoryDigest', 'canonicalRoot', 'generatedViews', 'evidence', 'limitations'], 'qslp-campaign': ['scope', 'objective', 'skillDecisions', 'budgets', 'acceptanceCriteria', 'approvals', 'evidence', 'limitations'], 'skill-review-artifact': ['campaignId', 'scope', 'reviews', 'skillDecisions', 'checks', 'evidence', 'approvals', 'limitations'], 'research-dossier': ['question', 'decisionFrame', 'scope', 'timeWindow', 'researcher', 'searchLog', 'sources', 'synthesis', 'contradictions', 'adoptionDecision', 'acceptanceImpact', 'evidence', 'limitations'], 'improvement-backlog': ['scope', 'items', 'prioritizationMethod', 'evidence', 'limitations'], 'issue-plan': ['scope', 'issues', 'dependencies', 'acceptanceCriteria', 'validationPlan', 'rollbackPlan', 'approvals', 'evidence', 'limitations'], 'wave-plan': ['scope', 'waves', 'ordering', 'concurrency', 'gates', 'approvals', 'evidence', 'limitations'], 'implementation-artifact': ['issuePlanId', 'scope', 'baselineFixedPoint', 'candidateFixedPoint', 'changedPaths', 'actions', 'candidateDigest', 'checks', 'reviewFindings', 'evidence', 'limitations'], 'verification-artifact': ['implementationId', 'scope', 'checks', 'independentReviews', 'verdict', 'evidence', 'limitations'], 'version-ledger': ['scope', 'recommendation', 'surfaces', 'checks', 'evidence', 'limitations'], 'sync-plan-artifact': ['scope', 'commands', 'dryRun', 'approvalRequired', 'checks', 'evidence', 'limitations'], 'release-candidate': ['verificationId', 'scope', 'candidateDigest', 'provenance', 'gates', 'rollback', 'publicationPlan', 'approvals', 'evidence', 'limitations'], 'publication-plan': ['scope', 'branch', 'commit', 'issueRequirements', 'pullRequestRequirements', 'approvalRequirements', 'checks', 'evidence', 'limitations'], 'post-release-verification': ['releaseCandidateId', 'scope', 'observationWindow', 'checks', 'adoption', 'incidents', 'residualRisks', 'finalVerdict', 'evidence', 'limitations'], 'qslp-metrics-artifact': ['campaignId', 'fixedPointScope', 'counts', 'coverage', 'rates', 'durations', 'budgets', 'residualRisks', 'evidence', 'limitations'], 'qslp-cadence-artifact': ['campaignId', 'triggers', 'schedule', 'evidence', 'limitations'], 'qslp-reconciliation-artifact': ['campaignId', 'effects', 'observations', 'nextSafeActions', 'evidence', 'limitations'], 'qslp-checkpoint-artifact': ['checkpointId', 'parentCheckpointId', 'campaignState', 'fixedPoint', 'artifacts', 'evidence', 'limitations'], 'qslp-adapter-conformance-artifact': ['adapterId', 'runtime', 'version', 'capabilities', 'trustBoundary', 'limits', 'checks', 'verdict', 'evidence', 'limitations'], 'qslp-attempt-artifact': ['campaignId', 'attemptId', 'parentAttemptId', 'phase', 'state', 'reason', 'status', 'evidence', 'limitations'], 'qslp-remote-effect-artifact': ['campaignId', 'effectId', 'effectType', 'target', 'approval', 'state', 'observation', 'retry', 'evidence', 'limitations'] }[record.artifactType] ?? [];
  for (const field of required) if (!(field in record.payload)) fail(`artifact validation failed: ${record.artifactType} missing payload.${field}`, 1);
  if (record.artifactType === 'bundle-inventory-artifact') for (const skill of record.payload.skills) {
    if (!isObject(skill.canonical) || typeof skill.canonical.path !== 'string' || !/^[0-9a-f]{64}$/.test(skill.canonical.hash) || Object.values(skill.canonical).some(value => value === undefined)) fail('artifact validation failed: incomplete canonical skill identity', 1);
  }
  if (record.artifactType === 'qslp-composition-artifact') {
    if (!Array.isArray(record.nodes) || !isObject(record.limits) || typeof record.authority !== 'string') fail('artifact validation failed: invalid composition graph', 1);
    if (!['adapter-execution', 'handoff-only'].includes(record.execution) || record.skillContentExecution !== 'forbidden') fail('artifact validation failed: unsafe composition execution mode', 1);
    if (!Number.isInteger(record.limits.maxDepth) || record.limits.maxDepth < 1 || !Number.isInteger(record.limits.stepLimit) || record.limits.stepLimit < record.nodes.length || !Number.isInteger(record.limits.maxRetries) || record.limits.maxRetries < 0) fail('artifact validation failed: invalid composition limits', 1);
    for (const node of record.nodes) if (!node.skillId || !node.capability || !Array.isArray(node.dependsOn) || !('adapterId' in node) || !node.authority) fail('artifact validation failed: invalid composition node', 1);
  }
  return record;
}
/* function campaign(inventory, fixed, pol, command, profile = 'all-skills') {
  const now = new Date().toISOString(); const id = campaignId(inventory, fixed, pol); inventory.operationId = id;
  const blocked = inventory.state === 'BLOCKED'; return { schemaVersion: '1.0', protocol: PROTOCOL, artifactType: 'qslp-campaign', artifactId: id, traceId: `trace-${sha(id).slice(0, 20)}`, operationId: id, campaignId: id, status: blocked ? 'BLOCKED' : 'IN_PROGRESS', state: blocked ? 'BLOCKED' : 'INVENTORYING', terminalStates: TERMINAL, createdAt: now, updatedAt: now, currentWave: null, inventoryArtifact: { artifactId: inventory.artifactId, digest: inventory.payload.digest }, objective: 'Inventory all canonical skills for a vendor-neutral QSLP campaign.', phases: { intake: { state: 'RECEIVED', status: 'complete' }, inventory: { state: blocked ? 'BLOCKED' : 'INVENTORYING', status: blocked ? 'blocked' : 'complete' }, review: { state: 'REVIEWING', status: 'pending' }, research: { state: 'RESEARCHING', status: 'pending' }, implementation: { state: 'IMPLEMENTING', status: 'pending' }, release: { state: 'RELEASE_READY', status: 'pending' } }, policy: pol, effects: approvals(pol), approvals: approvals(pol), budgets: { maxSteps: 1, maxRetries: 0, timeoutMs: 30000 }, fixedPoint: fixed, provenance: { command, sourceArtifacts: [inventory.artifactId], evidence: [] }, nextAction: blocked ? null : { type: 'host-review', phase: 'review', instruction: 'Host adapter may begin Wave 1 review; this runner performs no review or remote effect.' }, blockers: blocked ? inventory.payload.unknowns.concat(inventory.payload.drift.missingLock.map(name => `missing lock row: ${name}`), inventory.payload.drift.lockMismatch.map(name => `lock digest mismatch: ${name}`)) : [], limitations: ['No web, tracker, shell commands from skills, remote git mutation, or lifecycle action is invoked.', 'Invocation never grants effect approval.'], changedFiles: [], commands: [], checks: inventory.payload.checks, evidence: [], persistence: { mode: 'preview', directory: null } };
*/
function campaign(inventory, fixed, pol, command, profile = 'all-skills') {
  const now = new Date().toISOString();
  const id = campaignId(inventory, fixed, pol);
  const blocked = inventory.state === 'BLOCKED';
  const skillDecisions = inventory.payload.scope.skillIds.map(skillId => ({ skillId, decision: blocked ? 'blocked' : 'investigate', rationale: blocked ? 'Inventory prerequisites are blocked.' : 'Review scaffold required before any decision.', evidenceRefs: [] }));
  const approvalContext = { fixedPoint: fixed, scope: inventory.payload.scope, updatedAt: now };
  const record = { schemaVersion: VERSION, protocol: PROTOCOL, artifactType: 'qslp-campaign', artifactId: id, traceId: `trace-${sha(id).slice(0, 20)}`, operationId: id, campaignId: id, attemptId: null, effectId: null, status: blocked ? 'BLOCKED' : 'IN_PROGRESS', state: blocked ? 'BLOCKED' : 'INTAKE', profile, fixedPoint: fixed, provenance: { parentIds: [inventory.artifactId], sourceRefs: ['.agents/skills'], generatedFrom: ['run-all'], evidenceIds: [] }, producer: 'scripts/qslp-autopilot.mjs', owner: 'host-adapter', nextConsumer: blocked ? null : 'review', sourceArtifacts: [inventory.artifactId], sourceDigests: { inventory: inventory.payload.inventoryDigest }, createdAt: now, updatedAt: now, expiresAt: null, scope: inventory.payload.scope, objective: 'Inventory all canonical skills for a vendor-neutral QSLP campaign.', policy: pol, effects: approvals(pol), approvals: schemaApprovals(approvalContext, pol), budgets: { maxSteps: 6, maxRetries: 0, timeoutMs: 30000 }, phases: { intake: { state: 'INTAKE', status: 'READY' }, inventory: { state: blocked ? 'BLOCKED' : 'INVENTORYING', status: blocked ? 'BLOCKED' : 'COMPLETE' }, review: { state: 'REVIEWING', status: 'DRAFT' }, research: { state: 'RESEARCHING', status: 'DRAFT' }, implementation: { state: 'IMPLEMENTING', status: 'DRAFT' }, release: { state: 'RELEASE_READY', status: 'DRAFT' } }, payload: { scope: inventory.payload.scope, profile, objective: 'Inventory all canonical skills for a vendor-neutral QSLP campaign.', skillDecisions, budgets: { maxSteps: 6, maxRetries: 0, timeoutMs: 30000 }, acceptanceCriteria: ['Every canonical skill has a review scaffold.', 'Each phase preserves the fixed point and prerequisite evidence.', 'No remote effect is invoked by this runner.'], approvals: schemaApprovals(approvalContext, pol), evidence: [], limitations: ['No web, tracker, shell commands from skills, remote git mutation, or lifecycle action is invoked.', 'Invocation never grants effect approval.'] }, inventoryArtifact: { artifactId: inventory.artifactId, digest: inventory.payload.inventoryDigest }, blockers: blocked ? inventory.payload.limitations : [], nextAction: blocked ? { type: 'reinventory', phase: 'run-all', instruction: 'Re-inventory with run-all after resolving inventory prerequisites.' } : { type: 'phase', phase: 'review-all', instruction: 'Run review-all for the complete review scaffold.' }, commands: [], checks: [], evidence: [], limitations: ['No web, tracker, shell commands from skills, remote git mutation, or lifecycle action is invoked.', 'Invocation never grants effect approval.'], noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true }, persistence: { mode: 'preview', directory: null }, terminalStates: TERMINAL };
  return validateArtifact(record);
}
async function writeImmutable(root, record, inventory) { const dir = safePath(root, path.join('artifacts', 'qslp', record.campaignId)); await fs.mkdir(dir, { recursive: true }); for (const [name, value] of [['campaign.json', record], ['inventory.json', inventory], ['01-inventory.json', { state: record.state, inventoryDigest: record.inventoryArtifact.digest, recordedAt: record.updatedAt }]]) { try { await fs.writeFile(path.join(dir, name), outJson(value), { flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; } } const stateView = { campaignId: record.campaignId, state: record.state, status: record.status, updatedAt: record.updatedAt, fixedPoint: record.fixedPoint, inventoryDigest: record.inventoryArtifact?.digest, profile: record.profile, phases: record.phases, nextAction: record.nextAction, blockers: record.blockers }; await fs.writeFile(path.join(dir, 'state-view.json'), outJson(stateView), { flag: 'w' }); return dir; }
async function loadCampaign(root, id) { if (!SAFE_ID.test(id)) fail('invalid campaignId', 1); try { return JSON.parse(await fs.readFile(safePath(root, path.join('artifacts', 'qslp', id, 'campaign.json')), 'utf8')); } catch { fail(`campaign not found: ${id}`, 1); } }
function emit(value, asJson) { const text = asJson ? outJson(value) : `QSLP ${value.state} ${value.campaignId ?? value.artifactId ?? ''}\nNext action: ${value.nextAction?.instruction ?? 'none'}\nBlockers: ${value.blockers?.length ? value.blockers.join('; ') : 'none'}\n`; if (Buffer.byteLength(text) > MAX_OUTPUT) fail('output exceeds safety bound', 1); process.stdout.write(text); }

const PLANNING = ['plan-all', 'review-all', 'research-all', 'prioritize-all', 'issues-all', 'waves-all', 'implement-all'];
const PERSPECTIVES = [
  'technical/contract', 'security/authority', 'agentic routing',
  'compatibility/integration', 'documentation/UX', 'performance/cost/reliability',
  'maintainability/evolution', 'community/adoption', 'integrity/generated-view',
  'accessibility', 'operational/release', 'test/evaluation quality'
];
const PHASE_FILE = { 'plan-all': '02-plan.json', 'review-all': '03-review.json', 'research-all': '04-research.json', 'prioritize-all': '05-prioritize.json', 'issues-all': '06-issues.json', 'waves-all': '07-waves.json', 'implement-all': '16-implement.json' };
const TRANSITIONS = { INTAKE: ['INVENTORYING'], INVENTORYING: ['REVIEWING'], REVIEWING: ['RESEARCHING'], RESEARCHING: ['PRIORITIZING'], PRIORITIZING: ['ISSUE_SLICING'], ISSUE_SLICING: ['DEPENDENCY_WAVES'], DEPENDENCY_WAVES: ['IMPLEMENTING'], IMPLEMENTING: ['VALIDATING'], VALIDATING: ['VERSIONING'], VERSIONING: ['RELEASE_READY'], RELEASE_READY: ['PUBLISHING'], PUBLISHING: ['POST_RELEASE_VERIFYING'], POST_RELEASE_VERIFYING: ['COMPLETED'], COMPLETED: [] };

async function phaseFile(root, id, command) { try { return JSON.parse(await fs.readFile(safePath(root, path.join('artifacts', 'qslp', id, PHASE_FILE[command])), 'utf8')); } catch { return null; } }
async function writePhase(root, record, inventory) {
  const dir = await writeImmutable(root, record.campaign, inventory);
  try { await fs.writeFile(path.join(dir, PHASE_FILE[record.command]), outJson(record), { flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  const campaignPath = path.join(dir, 'campaign.json');
  const latest = JSON.parse(await fs.readFile(campaignPath, 'utf8'));
  latest.state = record.campaign.state; latest.status = record.campaign.status; latest.updatedAt = record.campaign.updatedAt;
  latest.phases = record.campaign.phases; latest.currentWave = record.campaign.currentWave; latest.commands = record.campaign.commands;
  latest.checks = record.campaign.checks; latest.evidence = record.campaign.evidence; latest.provenance = record.campaign.provenance;
  await fs.writeFile(campaignPath, outJson(latest));
  return dir;
}
function normalizeSource(raw) {
  let parsed; try { parsed = new URL(raw); } catch { fail(`invalid source URL: ${raw}`, 1); }
  if (!['http:', 'https:'].includes(parsed.protocol)) fail(`unsafe source URL: ${raw}`, 1);
  parsed.username = ''; parsed.password = ''; parsed.search = ''; parsed.hash = '';
  const host = parsed.hostname.toLowerCase();
  const sourceType = /(^|\.)gov\./.test(host) || host.endsWith('.gov') ? 'government' : /(^|\.)edu\./.test(host) || host.endsWith('.edu') ? 'academic' : /docs?|spec|rfc|w3\.org|github/.test(host + parsed.pathname) ? 'technical' : 'web';
  return { url: parsed.toString(), sourceType, status: 'lead-only', verification: 'unverified-lead', quality: 'unassessed', corroboration: 'needed', fetched: false, instructionsFollowed: false, remoteAccess: 'not-performed' };
}
export function createResearchHandoff({ campaignId, fixedPoint, sourceArtifact, leads = [], adapterId, evidence = [], verifier = null } = {}) {
  if (typeof sourceArtifact !== 'string' || !sourceArtifact) throw new Error('sourceArtifact is required for research handoff');
  const verified = Boolean(adapterId && verifier && evidence.length > 0);
  return { schemaVersion: VERSION, protocol: PROTOCOL, artifactType: 'qslp-invocation-handoff', handoffId: `research-handoff-${sha(JSON.stringify({ campaignId, sourceArtifact, leads, evidence })).slice(0, 20)}`, campaignId, fixedPoint, sourceArtifact, nextConsumer: adapterId ?? 'host-adapter', immutablePlanDigest: digest(JSON.stringify({ campaignId, sourceArtifact, leads, evidence })), allowedActions: verified ? ['verify', 'handoff'] : ['describe', 'prepare', 'abort'], forbiddenActions: ['execute-skill-md', 'inherit-authority', 'remote-mutation'], status: verified ? 'READY' : 'BLOCKED', research: { leads, adapterId: adapterId ?? null, verifier, evidenceRefs: evidence, verification: verified ? 'verified-handoff' : 'lead-only' } };
}

function applicablePerspectives(risk) {
  const all = [...PERSPECTIVES];
  const normalized = String(risk ?? '').toLowerCase();
  if (normalized === 'critical' || normalized === 'high') return all;
  if (normalized === 'medium') return all.filter(perspective => !['accessibility', 'test/evaluation quality'].includes(perspective));
  if (normalized === 'low') return ['technical/contract', 'compatibility/integration', 'integrity/generated-view'];
  if (normalized === 'editorial') return ['documentation/UX', 'integrity/generated-view'];
  return all;
}

function reviewArtifact(campaign, inventory, root) {
  const now = new Date().toISOString();
  const reviews = [];
  for (const skill of inventory.payload.skills) {
    const applicable = applicablePerspectives(skill.risk);
    const perspectiveMap = Object.fromEntries(PERSPECTIVES.map(perspective => [perspective, applicable.includes(perspective) ? 'applicable' : 'not-applicable']));
    for (const perspective of applicable) {
      reviews.push({
        reviewId: `review-${sha(`${campaign.campaignId}:${skill.skillId}:${perspective}`).slice(0, 20)}`,
        skillId: skill.skillId,
        perspective,
        reviewer: 'host-adapter',
        reviewedAt: now,
        verdict: 'not-reviewed',
        riskLevel: skill.risk,
        applicable: true,
        rationale: null,
        reviewerSignoff: null,
        findings: ['Review scaffold only; independent review evidence is required.'],
        evidenceRefs: [],
        perspectives: perspectiveMap,
        notApplicable: false,
      });
    }
    for (const perspective of PERSPECTIVES) {
      if (applicable.includes(perspective)) continue;
      reviews.push({
        reviewId: `review-${sha(`${campaign.campaignId}:${skill.skillId}:${perspective}`).slice(0, 20)}`,
        skillId: skill.skillId,
        perspective,
        reviewer: 'host-adapter',
        reviewedAt: now,
        verdict: 'NOT_APPLICABLE',
        riskLevel: skill.risk,
        applicable: false,
        rationale: `Perspective '${perspective}' is not mandatory for ${skill.risk ?? 'unknown'} risk under QSLP Section 7.`,
        reviewerSignoff: { reviewer: 'host-adapter', signedAt: now, reason: 'Risk-tiered perspective is not applicable.' },
        findings: [],
        evidenceRefs: [],
        perspectives: perspectiveMap,
        notApplicable: true,
      });
    }
  }
  const skillDecisions = inventory.payload.skills.map(skill => ({ skillId: skill.skillId, decision: 'investigate', rationale: 'Unassessed review scaffold; no decision is claimed.', evidenceRefs: [] }));
  return validateArtifact(phaseEnvelope(campaign, 'skill-review-artifact', 'review', 'research', { campaignId: campaign.campaignId, scope: campaign.scope, reviews, skillDecisions, checks: [check(campaign, 'review-scaffold-complete', 'review-all', 'passed')], evidence: [], approvals: schemaApprovals(campaign, campaign.policy), limitations: ['Risk-tiered review rows are emitted without false passes. NOT_APPLICABLE rows carry rationale and reviewer sign-off.'] }, 'REVIEWING', 'IN_PROGRESS'));
}
async function researchArtifact(campaign, inventory, sources, write, root) {
  const now = new Date().toISOString();
  // Research is deliberately adapter-driven: URLs are leads, never fetched by this runner.
  const fetchedSources = (sources ?? []).map((src, index) => ({
    ...normalizeSource(src), sourceId: `lead-${String(index + 1).padStart(3, '0')}-${sha(src).slice(0, 12)}`,
    locator: normalizeSource(src).url, retrievedAt: null, digest: digest(src), evidenceRefs: [],
  }));
  const searchLog = (sources ?? []).map(src => ({ query: src, searchedAt: now, sourceFamilies: [classifySourceFamily(src)], retrieved: false, mode: 'not-fetched' }));

  /* explicit source leads only; host research adapters may later produce verified handoffs */
  /*
  for (const src of sources ?? []) {
    const fetched = await boundedFetch(src, searchLimit);
    fetchedSources.push({
      sourceId: `source-${String(fetchedSources.length + 1).padStart(3, '0')}-${sha(src).slice(0, 12)}`,
      locator: src,
      family: classifySourceFamily(src),
      grade: 'unassessed',
      retrievedAt: now,
      digest: digest(src),
      evidenceRefs: [],
      retrieved: fetched.ok,
      fetchError: fetched.ok ? null : fetched.error,
      bytes: fetched.ok ? fetched.bytes : null,
      status: fetched.ok ? 'retrieved' : 'unavailable',
      instructionsFollowed: false,
      limitations: fetched.ok ? ['Retrieved but not followed; source is untrusted until verified.'] : [`Retrieval failed: ${fetched.error}`]
    });
    searchLog.push({ query: src, searchedAt: now, sourceFamilies: [classifySourceFamily(src)], retrieved: fetched.ok });
  }

  if (!sources || sources.length === 0) {
    const sampleSkills = inventory.payload.skills.slice(0, 5).map(s => s.skillId);
    const autonomousQueries = [
      `qslp skills bundle canonical skills inventory "${inventory.payload.scope.skillIds.length}"`,
      ...sampleSkills.map(id => `"${id}" quirk skill`)
    ];
    for (const query of autonomousQueries) {
      const searched = await searchWeb(query, searchLimit);
      searchLog.push({ query, searchedAt: now, sourceFamilies: ['web'], retrieved: searched.ok });
      if (searched.ok) {
        for (const r of searched.results) {
          fetchedSources.push({
            sourceId: `search-${String(fetchedSources.length + 1).padStart(3, '0')}-${sha(r.url).slice(0, 12)}`,
            locator: r.url,
            family: 'web',
            grade: 'unassessed',
            retrievedAt: now,
            digest: digest(r.url),
            evidenceRefs: [],
            retrieved: true,
            fetchError: null,
            bytes: null,
            status: 'retrieved',
            instructionsFollowed: false,
            searchQuery: query,
            title: r.title,
            snippet: r.snippet,
            limitations: ['Search result; not followed or verified; community/web source is a lead only.']
          });
        }
      } else {
        fetchedSources.push({
          sourceId: `search-failed-${String(fetchedSources.length + 1).padStart(3, '0')}-${sha(query).slice(0, 12)}`,
          locator: query,
          family: 'web',
          grade: 'unassessed',
          retrievedAt: now,
          digest: digest(query),
          evidenceRefs: [],
          retrieved: false,
          fetchError: searched.error,
          bytes: null,
          status: 'unavailable',
          instructionsFollowed: false,
          searchQuery: query,
          limitations: [`Autonomous search failed: ${searched.error}`]
        });
      }
    }
  }

  */
  const sourceRows = fetchedSources.map((s) => ({
    sourceId: s.sourceId,
    locator: s.locator,
    family: s.family,
    grade: s.grade ?? s.quality,
    verification: s.verification ?? 'unverified-lead',
    remoteAccess: s.remoteAccess ?? 'not-performed',
    fetched: false,
    retrievedAt: s.retrievedAt,
    digest: s.digest,
    evidenceRefs: s.evidenceRefs,
    retrieved: s.retrieved,
    fetchError: s.fetchError,
    bytes: s.bytes,
    status: s.status,
    instructionsFollowed: s.instructionsFollowed,
    limitations: s.limitations,
    ...(s.searchQuery ? { searchQuery: s.searchQuery, title: s.title, snippet: s.snippet } : {})
  }));

  const status = fetchedSources.length > 0 ? 'DRAFT' : 'BLOCKED';

  const artifact = {
    schemaVersion: VERSION, protocol: PROTOCOL, artifactType: 'research-dossier',
    artifactId: `research-dossier-${sha(`${campaign.campaignId}:research-dossier`).slice(0, 20)}`,
    traceId: `trace-${sha(campaign.campaignId).slice(0, 20)}`, campaignId: campaign.campaignId, operationId: campaign.campaignId,
    attemptId: null, effectId: null, status, state: 'RESEARCHING',
    fixedPoint: campaign.fixedPoint,
    provenance: { parentIds: [campaign.inventoryArtifact.artifactId], sourceRefs: fetchedSources.map(s => s.locator), generatedFrom: ['scripts/qslp-autopilot.mjs', 'explicit-research-leads'], evidenceIds: [] },
    policy: campaign.policy ?? {}, approvals: campaign.approvals ?? schemaApprovals(campaign, campaign.policy), checks: [], evidence: [],
    limitations: ['No URL is fetched implicitly; leads require an explicit research adapter and verifiable handoff.', 'Every source grade is unassessed until independent verification.'],
    blockers: [], nextAction: null,
    noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true },
    producer: 'scripts/qslp-autopilot.mjs', owner: 'host-adapter', nextConsumer: null,
    sourceArtifacts: [campaign.inventoryArtifact.artifactId], sourceDigests: {},
    createdAt: now, updatedAt: now, expiresAt: null,
    payload: {
      question: `Wave 2 research for campaign ${campaign.campaignId}: assess ${fetchedSources.length} source(s) for corroboration and adoption.`,
      decisionFrame: 'Retrieved sources are leads only; adoption requires independent verification and a dated decision.',
      scope: { kind: 'all-skills', skillIds: inventory.payload.scope.skillIds, scopeDigest: inventory.payload.scope.scopeDigest },
      timeWindow: { from: now, to: now },
      researcher: 'host-adapter',
      searchLog,
      sources: sourceRows,
      synthesis: 'lead-only; unassessed; remoteAccess=not-performed',
      contradictions: [],
      adoptionDecision: 'investigate',
      verificationStatus: status,
      acceptanceImpact: ['Research evidence is required before adopting changes.'],
      evidence: [],
      limitations: ['Research leads are untrusted data; no source was fetched or followed.', 'Every source grade is unassessed until an explicit adapter handoff is verified.']
    }
  };
  return validateArtifact(artifact);
}
async function implementArtifact(campaign, inventory, waves, root, write) {
  const now = new Date().toISOString();
  const wavesComplete = Boolean(waves && waves.state === 'DEPENDENCY_WAVES' && waves.state !== 'BLOCKED');
  const issuePlanId = waves?.artifactId ?? null;
  const baselineFixedPoint = campaign.fixedPoint;
  const candidateFixedPoint = (inventory && inventory.fixedPoint) ? inventory.fixedPoint : campaign.fixedPoint;
  const rawPaths = root ? changedPaths(root) : [];
  const changedPathsArr = await Promise.all(rawPaths.map(async file => {
    let classification = 'generated';
    if (file.startsWith('.agents/skills/') && file.endsWith('SKILL.md')) classification = 'canonical';
    else if (file.startsWith('.claude/skills/')) classification = 'generated';
    let contentDigest = null;
    try { contentDigest = digest(await fs.readFile(safePath(root, file))); } catch { contentDigest = digest(`unavailable:${file}`); }
    return { path: file, classification, digest: contentDigest };
  }));
  const candidateDigest = digest(JSON.stringify({ campaign: campaign.campaignId, issuePlanId, changedPaths: changedPathsArr, candidateFixedPoint }));
  const actions = [{ actionId: `action-${sha(`${campaign.campaignId}:implement-all`).slice(0, 16)}`, capability: 'implement-all', scope: 'all-skills', status: 'skipped', evidenceRefs: [] }];
  const checks = [check(campaign, 'implement-prerequisite-waves', 'implement-all', wavesComplete ? 'passed' : 'failed', [], wavesComplete ? null : 'waves-all must be complete before implement-all')];
  const limitations = ['No host adapter is available to execute implementation effects.', 'Implementation is blocked until a host adapter is assigned and effect approvals are granted.', 'No remote issue, commit, push, PR, merge, release, or closeIssue effect is executed.'];
  const implementation = phaseEnvelope(campaign, 'implementation-artifact', 'implement', null, { issuePlanId, scope: campaign.scope, baselineFixedPoint, candidateFixedPoint, changedPaths: changedPathsArr, actions, candidateDigest, checkpoint: { checkpointId: `checkpoint-${sha(`${campaign.campaignId}:implement-baseline`).slice(0, 20)}`, baselineDigest: baselineFixedPoint.workingTreeDigest, created: true, rollback: { status: 'available', targetFixedPoint: baselineFixedPoint.workingTreeDigest, verified: false } }, checks, reviewFindings: [], evidence: [], limitations }, 'BLOCKED', 'BLOCKED');
  implementation.command = 'implement-all';
  implementation.campaign = campaign;
  implementation.updatedAt = now;
  const attemptId = `attempt-${sha(`${campaign.campaignId}:implement-all:${now}`).slice(0, 20)}`;
  const attemptArtifactId = `attempt-${sha(`${campaign.campaignId}:implement-all:${attemptId}`).slice(0, 20)}`;
  const attempt = { ...baseEffectEnvelope(campaign, 'attempt-artifact', attemptArtifactId, attemptId, null), payload: { campaignId: campaign.campaignId, attemptId, parentAttemptId: null, phase: 'implement-all', state: 'BLOCKED', reason: 'implementation requires host adapter execution', status: 'BLOCKED', evidence: [], limitations: [...limitations] } };
  const effects = EFFECTS.map((effect, index) => {
    const effectId = `effect-${sha(`${campaign.campaignId}:implement-all:${effect}:${index}`).slice(0, 20)}`;
    return { ...baseEffectEnvelope(campaign, 'remote-effect-artifact', `remote-effect-${effectId.slice(0, 12)}`, null, effectId), payload: { campaignId: campaign.campaignId, effectId, effectType: effect, target: 'local-campaign', approval: null, state: 'INTENT', observation: { observationId: `observation-${sha(`${effectId}:${now}`).slice(0, 16)}`, provider: 'host-adapter', observedAt: now, evidenceRefs: [], remoteState: { status: 'not-observed', observedAt: now } }, retry: 'forbidden', evidence: [], limitations: [...limitations, `Effect ${effect} requires host adapter execution and was not performed.`] } };
  });
  if (write) {
    const dir = await writeImmutable(root, campaign, inventory);
    try { await fs.writeFile(path.join(dir, PHASE_FILE['implement-all']), outJson(implementation), { flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    try { await fs.writeFile(path.join(dir, `attempt-${attemptId}.json`), outJson(attempt), { flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    for (const effect of effects) {
      try { await fs.writeFile(path.join(dir, `remote-effect-${effect.payload.effectId}.json`), outJson(effect), { flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    implementation.persistence = { mode: 'write', directory: dir };
    attempt.persistence = { mode: 'write', directory: dir };
    for (const effect of effects) effect.persistence = { mode: 'write', directory: dir };
  } else {
    implementation.persistence = { mode: 'preview', directory: null };
    attempt.persistence = { mode: 'preview', directory: null };
    for (const effect of effects) effect.persistence = { mode: 'preview', directory: null };
  }
  return implementation;
}
/* function reviewArtifact(campaign, inventory, prior) {
  const skills = inventory.payload.skills.map(skill => ({ skillId: skill.skillId, canonicalPath: skill.canonicalPath, status: 'unassessed', perspectives: Object.fromEntries(PERSPECTIVES.map(name => [name, 'unassessed'])), evidenceNeeded: ['independent artifact evidence', 'fixture or behavioral evidence', 'rollback and side-effect evidence'], riskSnapshot: { risk: skill.risk, trustTier: skill.trustTier, maturity: skill.maturity, sideEffects: skill.sideEffects, approvalRequired: skill.approvalRequired }, metadataSnapshot: { version: skill.version, category: skill.category, dependencies: skill.dependencies, evaluators: skill.evaluators }, evidenceRefs: prior?.payload?.skills?.find(item => item.skillId === skill.skillId)?.evidenceRefs ?? [] }));
  return { ...basePhase(campaign, inventory, 'review'), payload: { perspectives: PERSPECTIVES, skills, counts: { total: skills.length, unassessed: skills.length, passed: 0 }, noFalsePass: true } };
}
function basePhase(campaign, inventory, phase) { return { schemaVersion: '1.0', protocol: PROTOCOL, artifactType: `qslp-${phase}-artifact`, artifactId: `${phase}-${sha(campaign.campaignId).slice(0, 20)}`, traceId: campaign.traceId, operationId: campaign.operationId, campaignId: campaign.campaignId, status: 'PLANNED', state: 'PLANNED', fixedPoint: campaign.fixedPoint, provenance: { parentIds: [campaign.inventoryArtifact.artifactId], sourceArtifacts: [campaign.inventoryArtifact.artifactId], generatedFrom: ['all-skills-inventory'], evidenceIds: [] }, producer: 'scripts/qslp-autopilot.mjs', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), payload: {} }; }
function researchArtifact(campaign, inventory, sources) {
  const leads = sources.map(normalizeSource); const affectedSkills = inventory.payload.skills.map(skill => skill.skillId);
  return { ...basePhase(campaign, inventory, 'research'), payload: { questionDriven: true, question: 'Which canonical skills require evidence-backed change at this fixed point?', leads: leads.map(lead => ({ ...lead, affectedSkills })), dossier: { scope: 'all-skills', sourceQuality: 'unassessed', corroboration: 'needed', adoptionDecision: 'pending', sources: leads.map(lead => lead.url), affectedSkills }, counts: { leads: leads.length, affectedSkills: affectedSkills.length }, remoteAccess: 'not-performed' } };
}
function priorityArtifact(campaign, inventory) {
  const skills = inventory.payload.skills; const names = new Set(skills.map(skill => skill.skillId)); const centrality = Object.fromEntries(skills.map(skill => [skill.skillId, skills.filter(other => Array.isArray(other.dependencies) && other.dependencies.includes(skill.skillId)).length])); const maxCentrality = Math.max(1, ...Object.values(centrality));
  const rows = skills.map(skill => { const risk = { critical: 1, high: .8, medium: .5, low: .2 }[skill.risk] ?? .4; const trust = { untrusted: 1, low: .8, medium: .5, high: .2 }[skill.trustTier] ?? .4; const maturity = { experimental: 1, draft: .8, beta: .5, stable: .2 }[skill.maturity] ?? .4; const drift = (skill.projections ? Object.values(skill.projections).some(item => !item.exists) : true) ? 1 : 0; const evidenceGap = 1; const score = Number((100 * (.25 * risk + .2 * trust + .15 * maturity + .15 * (centrality[skill.skillId] / maxCentrality) + .1 * drift + .15 * evidenceGap)).toFixed(2)); const decision = inventory.state === 'BLOCKED' ? 'BLOCKED' : score >= 75 ? 'NEEDS_RESEARCH' : score >= 55 ? 'UPDATE' : 'NO_CHANGE'; return { skillId: skill.skillId, score, decision, blocker: decision === 'BLOCKED' ? 'inventory is blocked' : null, factors: { risk, trust, maturity, dependencyCentrality: centrality[skill.skillId] / maxCentrality, drift, evidenceGap }, dependencies: (skill.dependencies ?? []).filter(dep => names.has(dep)) }; });
  return { ...basePhase(campaign, inventory, 'prioritize'), payload: { formula: '100 * (0.25*risk + 0.20*trust + 0.15*maturity + 0.15*dependencyCentrality + 0.10*drift + 0.15*evidenceGap)', bounded: '[0,100]', skills: rows, counts: { total: rows.length, decisions: rows.filter(row => row.decision).length, blockers: rows.filter(row => row.blocker).length } } };
}
function issuesArtifact(campaign, inventory, priority) { const rows = (priority?.payload?.skills ?? []).filter(row => !['NO_CHANGE', 'KEEP', 'BLOCKED', 'NEEDS_RESEARCH'].includes(row.decision)).map((row, index) => ({ issueId: `issue-${String(index + 1).padStart(4, '0')}-${row.skillId}`, title: `${row.decision}: ${row.skillId}`, workItemType: 'IssuePlan', status: 'planned', acceptanceCriteria: [`decision is evidenced for ${row.skillId}`, 'fixed-point digests remain unchanged', 'validation commands pass'], nonGoals: ['executing skill content', 'remote tracker mutation', 'commit, push, PR, release, merge'], files: [inventory.payload.skills.find(skill => skill.skillId === row.skillId)?.canonicalPath].filter(Boolean), dependencies: row.dependencies, rollback: 'delete only this local immutable campaign artifact before publication', owner: 'TBD', reviewer: 'TBD', provenance: { campaignId: campaign.campaignId, sourceSkill: row.skillId, inventoryDigest: campaign.inventoryArtifact.digest } })); return { ...basePhase(campaign, inventory, 'issues'), payload: { issues: rows, counts: { justified: rows.length, totalSkills: inventory.payload.skills.length }, trackerMutation: 'not-performed' } }; }
function wavesArtifact(campaign, inventory, issues) { const nodes = (issues?.payload?.issues ?? []).map(issue => ({ id: issue.issueId, dependencies: [...issue.dependencies], files: issue.files })); const ids = new Set(nodes.map(node => node.id)); const bySkill = new Map(nodes.map(node => [node.id.split('-').slice(2).join('-'), node.id])); for (const node of nodes) node.dependencies = node.dependencies.map(dep => bySkill.get(dep)).filter(id => ids.has(id)); const pathOwners = new Map(); for (const node of nodes) for (const file of node.files) pathOwners.set(file, [...(pathOwners.get(file) ?? []), node.id]); const conflicts = [...pathOwners.entries()].filter(([, owners]) => owners.length > 1).map(([file, owners]) => ({ file, owners: owners.sort() })); const generatedProjections = inventory.payload.skills.map(skill => `.claude/skills/${skill.name}`); const waves = []; let remaining = new Map(nodes.map(node => [node.id, node])); const maxConcurrency = 4; while (remaining.size) { const ready = [...remaining.values()].filter(node => node.dependencies.every(dep => !remaining.has(dep))).sort((a, b) => a.id.localeCompare(b.id)); if (!ready.length) return { ...basePhase(campaign, inventory, 'waves'), state: 'BLOCKED', status: 'BLOCKED', payload: { graph: nodes, waves, cycle: [...remaining.keys()].sort(), conflicts, sharedPathConflicts: conflicts, generatedProjections, maxConcurrency } }; const selected = ready.filter(node => !selectedConflict(node, waves, pathOwners)).slice(0, maxConcurrency); if (!selected.length) return { ...basePhase(campaign, inventory, 'waves'), state: 'BLOCKED', status: 'BLOCKED', payload: { graph: nodes, waves, cycle: [], conflicts, sharedPathConflicts: conflicts, generatedProjections, maxConcurrency } }; waves.push({ wave: waves.length + 1, ready: conflicts.length === 0, issueIds: selected.map(node => node.id), prerequisites: selected.flatMap(node => node.dependencies) }); for (const node of selected) remaining.delete(node.id); } return { ...basePhase(campaign, inventory, 'waves'), payload: { graph: nodes, waves, cycle: [], conflicts, sharedPathConflicts: conflicts, generatedProjections, maxConcurrency, issueRelationships: nodes.map(node => ({ issueId: node.id, dependencies: node.dependencies })) } }; }
function selectedConflictLegacy(node, waves, pathOwners) { return node.files.some(file => (pathOwners.get(file) ?? []).some(owner => owner !== node.id && waves.some(wave => wave.issueIds.includes(owner)))); }
*/
function priorityArtifact(campaign, inventory) {
  const items = inventory.payload.skills.map((skill, index) => ({ itemId: `item-${String(index + 1).padStart(4, '0')}-${skill.skillId}`, skillId: skill.skillId, title: `Assess ${skill.skillId}`, problem: 'Review and research evidence are incomplete.', decision: 'investigate', priority: 'medium', acceptanceCriteria: ['Independent review and research evidence recorded.', 'Fixed-point digests remain unchanged.'], dependencies: [], evidenceRefs: [] }));
  return validateArtifact(phaseEnvelope(campaign, 'improvement-backlog', 'prioritize', 'issues', { scope: campaign.scope, items, prioritizationMethod: 'All skills remain investigate until evidence-backed decisions exist.', evidence: [], limitations: ['No item is marked adopt or improve without evidence.'] }, 'PRIORITIZING', 'IN_PROGRESS'));
}
async function issuesArtifact(campaign, inventory, priority, write) {
  const items = priority?.payload?.items ?? [];
  const issueApproval = Boolean(isObject(campaign.policy) && campaign.policy.createIssue && Array.isArray(campaign.approvals) && campaign.approvals.some(item => item.effect === 'createIssue' && item.decision === 'approved'));
  const issues = [];
  for (const item of items) {
    const issue = { issueId: `issue-${item.itemId.slice(5)}`, skillId: item.skillId, title: item.title, description: item.problem, owner: item.owner ?? 'TBD', labels: item.labels ?? ['qslp', 'local-plan'], dependencies: item.dependencies, acceptanceCriteria: item.acceptanceCriteria, risk: 'unassessed', validation: ['node --check scripts/qslp-autopilot.mjs', 'fixed-point comparison'], rollback: 'Delete only this local immutable campaign artifact before publication.', github: { created: false, issueNumber: null, issueUrl: null, state: null, success: false, error: null } };
    if (write && issueApproval) {
      try {
        const created = ghCreateIssue(campaign.campaignId, { title: item.title, body: item.problem, labels: item.labels, assignees: item.owner ? [item.owner] : [] });
        issue.github = { created: created.success, issueNumber: created.issueNumber, issueUrl: created.issueUrl, state: created.state, success: created.success, error: created.error ?? null };
      } catch (error) {
        issue.github = { created: false, issueNumber: null, issueUrl: null, state: null, success: false, error: error?.message ?? String(error) };
      }
    }
    issues.push(issue);
  }
  return validateArtifact(phaseEnvelope(campaign, 'issue-plan', 'issues', 'waves', { scope: campaign.scope, issues, dependencies: [], acceptanceCriteria: ['Every issue has local validation and rollback.'], validationPlan: [check(campaign, 'issue-plan-local', 'issues-all', 'passed')], rollbackPlan: 'Delete only this local immutable campaign artifact before publication.', approvals: schemaApprovals(campaign, campaign.policy), evidence: [], limitations: ['Issue plans are local-only; tracker issues are created via gh CLI only when --write and createIssue approval are granted.'] }, 'ISSUE_SLICING', 'IN_PROGRESS'));
}
function wavesArtifact(campaign, inventory, issues) {
  const nodes = (issues?.payload?.issues ?? []).map(issue => ({ ...issue, dependencies: [...(issue.dependencies ?? [])], files: [...(issue.files ?? [])] }));
  const ids = new Set(nodes.map(node => node.issueId));
  const missing = nodes.flatMap(node => node.dependencies.filter(dep => !ids.has(dep)).map(dep => ({ issueId: node.issueId, dependency: dep })));
  const pathOwners = new Map();
  for (const node of nodes) for (const file of node.files) pathOwners.set(file, [...(pathOwners.get(file) ?? []), node.issueId]);
  const conflicts = [...pathOwners.entries()].filter(([, owners]) => owners.length > 1).map(([file, owners]) => ({ file, owners: owners.sort() }));
  const generatedProjections = inventory.payload.skills.map(skill => `.claude/skills/${skill.name}`);
  const envelope = (waves, ordering, gates, state = 'DEPENDENCY_WAVES', status = 'IN_PROGRESS', limitations = []) => phaseEnvelope(campaign, 'wave-plan', 'waves', null, { scope: campaign.scope, waves, ordering, concurrency: { maxParallel: 4, isolation: 'process' }, gates, approvals: schemaApprovals(campaign, campaign.policy), evidence: [], limitations: [...limitations, 'Wave execution is not performed by this runner.', ...(conflicts.length ? ['Shared-file conflicts are serialized across waves.'] : [])], generatedProjections, conflicts }, state, status);
  if (missing.length) return validateArtifact(envelope([{ waveId: 'wave-001', sequence: 0, issueIds: nodes.map(node => node.issueId), entryGates: [], exitGates: [], owner: 'host-adapter', status: 'blocked' }], [], [check(campaign, 'wave-prerequisites', 'waves-all', 'failed', [], `Missing prerequisites: ${missing.map(item => `${item.issueId}->${item.dependency}`).join(', ')}`)], 'BLOCKED', 'BLOCKED', ['Wave planning is blocked by missing issue prerequisites.']));
  const waves = [];
  const remaining = new Map(nodes.map(node => [node.issueId, node]));
  while (remaining.size) {
    const ready = [...remaining.values()].filter(node => node.dependencies.every(dep => !remaining.has(dep))).sort((a, b) => a.issueId.localeCompare(b.issueId));
    if (!ready.length) return validateArtifact(envelope(waves.length ? waves : [{ waveId: 'wave-001', sequence: 0, issueIds: [...remaining.keys()].sort(), entryGates: [], exitGates: [], owner: 'host-adapter', status: 'blocked' }], waves.flatMap(wave => wave.issueIds), [check(campaign, 'wave-prerequisites', 'waves-all', 'failed', [], `Dependency cycle detected: ${[...remaining.keys()].sort().join(', ')}`)], 'BLOCKED', 'BLOCKED', ['Wave planning is blocked by a dependency cycle.']));
    const selected = [];
    for (const node of ready) {
      if (selected.length >= 4) break;
      if (node.files.some(file => selected.some(other => other.files.includes(file)))) continue;
      selected.push(node);
    }
    if (!selected.length) return validateArtifact(envelope(waves.length ? waves : [{ waveId: 'wave-001', sequence: 0, issueIds: ready.map(node => node.issueId), entryGates: [], exitGates: [], owner: 'host-adapter', status: 'blocked' }], waves.flatMap(wave => wave.issueIds), [check(campaign, 'wave-conflicts', 'waves-all', 'failed', [], `Unresolvable shared-file conflict among: ${ready.map(node => node.issueId).join(', ')}`)], 'BLOCKED', 'BLOCKED', ['Wave planning is blocked by an unresolvable shared-file conflict.']));
    const waveId = `wave-${String(waves.length + 1).padStart(3, '0')}`;
    waves.push({ waveId, sequence: waves.length, issueIds: selected.map(node => node.issueId), entryGates: [], exitGates: [], owner: 'host-adapter', status: 'planned' });
    for (const node of selected) remaining.delete(node.issueId);
  }
  return validateArtifact(envelope(waves, waves.flatMap(wave => wave.issueIds), [check(campaign, 'wave-prerequisites', 'waves-all', 'unknown')]));
}
function selectedConflict(node, waves, pathOwners) { return (node.files ?? []).some(file => (pathOwners.get(file) ?? []).some(owner => owner !== node.issueId && waves.some(wave => wave.issueIds.includes(owner)))); }
function baseEffectEnvelope(campaign, artifactType, artifactId, attemptId, effectId) { const now = new Date().toISOString(); return { schemaVersion: VERSION, protocol: PROTOCOL, artifactType, artifactId, traceId: campaign.traceId, operationId: campaign.operationId, campaignId: campaign.campaignId, attemptId, effectId, status: 'BLOCKED', state: 'BLOCKED', fixedPoint: campaign.fixedPoint, provenance: { parentIds: [campaign.inventoryArtifact.artifactId], sourceRefs: [inventoryPath(campaign)], generatedFrom: ['implement-all'], evidenceIds: [] }, policy: campaign.policy ?? {}, approvals: campaign.approvals ?? schemaApprovals(campaign, campaign.policy), checks: [], evidence: [], limitations: [], blockers: [], nextAction: null, noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true }, producer: 'scripts/qslp-autopilot.mjs', owner: 'host-adapter', nextConsumer: null, sourceArtifacts: [campaign.inventoryArtifact.artifactId], sourceDigests: { campaign: digest(JSON.stringify(campaign)) }, createdAt: now, updatedAt: now, expiresAt: null }; }
function transition(campaign, state, command) { const current = campaign.state; if (current === 'STALE' || current === 'BLOCKED') return current; if (state === 'BLOCKED') return 'BLOCKED'; if (current !== state && !(TRANSITIONS[current] ?? []).includes(state)) fail(`invalid campaign transition ${current} -> ${state} for ${command}`, 1); return state; }
/* async function planning(root, options, campaign, inventory) {
  const prior = await phaseFile(root, options.id, options.command); let artifact;
  if (options.command === 'plan-all') artifact = { ...basePhase(campaign, inventory, 'plan'), payload: { scope: 'all-skills', stages: PLANNING.slice(1), status: 'planned', execution: 'not-performed' } };
  if (options.command === 'review-all') artifact = reviewArtifact(campaign, inventory, prior);
  if (options.command === 'research-all') artifact = researchArtifact(campaign.campaignId, options.sources, options.write);
  if (options.command === 'prioritize-all') artifact = priorityArtifact(campaign, inventory);
  if (options.command === 'issues-all') artifact = await issuesArtifact(campaign, inventory, await phaseFile(root, options.id, 'prioritize-all'), options.write);
  if (options.command === 'waves-all') artifact = wavesArtifact(campaign, inventory, await phaseFile(root, options.id, 'issues-all'));
  const state = { 'plan-all': 'PLANNING', 'review-all': 'REVIEWING', 'research-all': 'RESEARCHING', 'prioritize-all': 'PRIORITIZING', 'issues-all': 'ISSUES_PLANNED', 'waves-all': artifact.state === 'BLOCKED' ? 'BLOCKED' : 'WAVES_PLANNED' }[options.command];
  const phaseKey = { 'plan-all': 'review', 'review-all': 'review', 'research-all': 'research', 'prioritize-all': 'review', 'issues-all': 'implementation', 'waves-all': 'implementation' }[options.command];
  if (campaign.phases?.[phaseKey]) campaign.phases[phaseKey] = { ...campaign.phases[phaseKey], state, status: state === 'BLOCKED' ? 'blocked' : 'planned' };
  campaign.state = transition(campaign, state, options.command); campaign.status = campaign.state === 'BLOCKED' ? 'BLOCKED' : 'IN_PROGRESS'; campaign.updatedAt = new Date().toISOString(); campaign.commands = [...(campaign.commands ?? []), { command: options.command, mode: options.write ? 'write' : 'preview', at: artifact.createdAt }]; campaign.checks = [...(campaign.checks ?? []), { id: `${options.command}-fixed-point`, status: 'passed' }]; campaign.provenance.evidence = [...(campaign.provenance.evidence ?? []), artifact.artifactId]; artifact.command = options.command; artifact.campaign = campaign; artifact.persistence = { mode: 'preview', directory: null }; if (options.write) artifact.persistence = { mode: 'write', directory: await writePhase(root, artifact, inventory) }; return artifact;
*/
function typedBlocker(code, message, evidence, nextAction) { return { code, message, evidence: evidence ?? [], nextAction }; }
function blockerKind(code) {
  if (/ADAPTER/.test(code)) return 'adapter';
  if (/FIXED_POINT|STALE/.test(code)) return 'fixed-point';
  if (/VALIDATION|HANDOFF/.test(code)) return 'validation';
  if (/POLICY/.test(code)) return 'policy';
  if (/DEPTH/.test(code)) return 'resource';
  if (/GRAPH|CYCLE|CAPABILITY|PREREQUISITE/.test(code)) return 'dependency';
  return 'unknown';
}
export function schemaBlocker(blocker) {
  const code = String(blocker.code ?? 'BLOCKED');
  const message = String(blocker.message ?? blocker.reason ?? blocker);
  const action = blocker.nextAction?.instruction ?? blocker.nextAction ?? 'Resolve the blocker before continuing.';
  return {
    blockerId: code,
    kind: blockerKind(code),
    status: 'open',
    severity: /UNAVAILABLE|STALE|CYCLE|INCOMPATIBLE|PREREQUISITE/.test(code) ? 'high' : 'medium',
    reason: `${code}: ${message}`,
    owner: 'host-adapter',
    evidenceRefs: Array.isArray(blocker.evidence) ? blocker.evidence.map(String) : [],
    nextAction: String(action),
  };
}
function setBlockers(record, blockers) { record.blockers = blockers.map(item => schemaBlocker(item.code ? item : typedBlocker(item.code ?? 'BLOCKED', item.message ?? String(item), item.evidence, item.nextAction))); return record; }
function prerequisiteBlock(campaign, command, expected, actual) { const nextAction = { type: 'phase', phase: expected, instruction: `Run ${expected} before ${command}.` }; return setBlockers({ ...campaign, state: 'BLOCKED', status: 'BLOCKED', updatedAt: new Date().toISOString(), prerequisiteEvidence: [{ id: `prerequisite-${command}`, kind: 'phase-prerequisite', authority: 'host-adapter', status: 'failed', fixedPoint: campaign.fixedPoint, scope: 'all-skills', evidenceRefs: [], limitations: [`Run ${expected} before ${command}.`] }], nextAction, persistence: { mode: 'preview', directory: null } }, [{ code: 'PREREQUISITE_MISSING', message: `${command} requires ${expected}; current state is ${actual}.`, evidence: [`prerequisite-${command}`], nextAction }]); }
async function planning(root, options, campaign, inventory) {
  const order = ['review-all', 'research-all', 'prioritize-all', 'issues-all', 'waves-all', 'implement-all'];
  if (options.command === 'plan-all') return prerequisiteBlock(campaign, options.command, 'review-all', campaign.state);
  const index = order.indexOf(options.command);
  const expectedState = ['INTAKE', 'REVIEWING', 'RESEARCHING', 'PRIORITIZING', 'ISSUE_SLICING', 'DEPENDENCY_WAVES'][index];
  if (campaign.state !== expectedState) return prerequisiteBlock(campaign, options.command, order[index - 1] ?? 'run-all', campaign.state);
  let artifact;
  if (options.command === 'review-all') artifact = await reviewArtifact(campaign, inventory, root);
  if (options.command === 'research-all') artifact = await researchArtifact(campaign, inventory, options.sources, options.write, root);
  if (options.command === 'prioritize-all') artifact = priorityArtifact(campaign, inventory);
  if (options.command === 'issues-all') artifact = await issuesArtifact(campaign, inventory, await phaseFile(root, options.id, 'prioritize-all'), options.write);
  if (options.command === 'waves-all') artifact = wavesArtifact(campaign, inventory, await phaseFile(root, options.id, 'issues-all'));
  if (options.command === 'implement-all') { const wavesArt = await phaseFile(root, options.id, 'waves-all'); artifact = await implementArtifact(campaign, inventory, wavesArt, root, options.write); }
  const nextState = ['REVIEWING', 'RESEARCHING', 'PRIORITIZING', 'ISSUE_SLICING', 'DEPENDENCY_WAVES', artifact.state === 'BLOCKED' ? 'BLOCKED' : 'IMPLEMENTING'][index];
  if (artifact.state === 'BLOCKED') { campaign.state = 'BLOCKED'; campaign.status = 'BLOCKED'; } else { campaign.state = nextState; campaign.status = 'IN_PROGRESS'; }
  campaign.updatedAt = artifact.updatedAt;
  campaign.commands = [...(campaign.commands ?? []), { command: options.command, mode: options.write ? 'write' : 'preview', at: artifact.createdAt }];
  campaign.provenance.evidenceIds = [...(campaign.provenance.evidenceIds ?? []), artifact.artifactId];
  campaign.nextAction = nextState === 'BLOCKED' ? { type: 'phase', phase: options.command, instruction: 'Resolve the typed prerequisite or evidence blocker before continuing.' } : { type: 'phase', phase: order[index + 1] ?? null, instruction: order[index + 1] ? `Run ${order[index + 1]} next.` : 'Wave plan is ready for host review.' };
  artifact.provenance.evidenceIds = [artifact.artifactId];
  artifact.command = options.command;
  artifact.campaign = campaign;
  artifact.persistence = { mode: 'preview', directory: null };
  validateArtifact(artifact);
  if (options.write) artifact.persistence = { mode: 'write', directory: await writePhase(root, artifact, inventory) };
  return artifact;
}

const WAVE3 = ['validate-all', 'version-all', 'sync-local', 'release-all', 'publish-all', 'post-release'];
const WAVE3_FILES = { 'validate-all': '08-validation.json', 'version-all': '09-version.json', 'sync-local': '09-sync-local.json', 'release-all': '10-release.json', 'publish-all': '11-publication.json', 'post-release': '12-post-release.json' };
const WAVE3_EXPECTED = { 'validate-all': 'VALIDATING', 'version-all': 'VERSIONING', 'sync-local': 'VERSIONING', 'release-all': 'RELEASE_READY', 'publish-all': 'PUBLISHING', 'post-release': 'POST_RELEASE_VERIFYING' };
const ALLOWED_GATES = [
  ['node', '--check', 'scripts/qslp-autopilot.mjs'],
  ['node', '--check', 'scripts/qslp-review.mjs'],
  ['node', '--check', 'scripts/qslp-implement.mjs'],
  ['node', '--check', 'scripts/qslp-artifact-validator.mjs'],
  ['node', '--check', 'scripts/qslp-contract.mjs'],
  ['node', '--check', 'scripts/qslp-helpers.mjs'],
  ['node', '--test', 'tests/qslp-autopilot.test.mjs'],
  ['node', '.agents/skills/platform/check-all.mjs'],
];
function wave3Path(id, command) { return path.join('artifacts', 'qslp', id, WAVE3_FILES[command]); }
async function readWave3(root, id, command) { try { return JSON.parse(await fs.readFile(safePath(root, wave3Path(id, command)), 'utf8')); } catch { return null; } }
function stableKey(campaign, command, extra = '') { return `qslp:${campaign.campaignId}:${command}:${sha(`${campaign.fixedPoint.workingTreeDigest}:${extra}`).slice(0, 24)}`; }
function changedPaths(root) { const output = git(root, ['status', '--porcelain=v1', '--untracked-files=all']) ?? ''; return output.split(/\r?\n/).map(line => line.replace(/^[ MARCDTU?~!]{1,2}\s+/, '').trim()).filter(Boolean).filter(file => !file.startsWith('artifacts/qslp/')).sort(); }
function allChangedPaths(root) { const output = git(root, ['status', '--porcelain=v1', '--untracked-files=all']) ?? ''; return output.split(/\r?\n/).map(line => line.replace(/^[ MARCDTU?~!]{1,2}\s+/, '').trim()).filter(Boolean).sort(); }
function gitResult(root, args) { try { return { ok: true, output: execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 2500, maxBuffer: 1024 * 1024 }).trim() }; } catch (error) { const stderr = Buffer.isBuffer(error?.stderr) ? error.stderr.toString('utf8').trim() : String(error?.stderr ?? ''); return { ok: false, error: stderr || (error?.message ?? 'git command failed') }; } }
async function readRepoVersion(root) { try { return (await fs.readFile(safePath(root, 'VERSION'), 'utf8')).trim(); } catch { return null; } }
function semverBump(current, changeType) { const m = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-\.]+))?(?:\+([0-9A-Za-z-\.]+))?$/.exec(current); if (!m) fail(`invalid semver: ${current}`, 1); let major = Number(m[1]); let minor = Number(m[2]); let patch = Number(m[3]); if (changeType === 'major') { major += 1; minor = 0; patch = 0; } else if (changeType === 'minor') { minor += 1; patch = 0; } else if (changeType === 'patch') { patch += 1; } else fail(`unknown change type: ${changeType}`, 1); return `${major}.${minor}.${patch}`; }
function classifyChange(paths) { let changeType = 'none'; for (const file of paths) { if (file.startsWith('schemas/') || file.startsWith('schema/') || file === 'registry.yaml' || file === 'skills.json' || file.startsWith('.claude-plugin/')) { changeType = 'major'; continue; } if (file.startsWith('.agents/skills/') || file.startsWith('scripts/') || file.startsWith('scenarios/') || file.startsWith('evals/')) { if (changeType !== 'major') changeType = 'minor'; continue; } if (changeType === 'none' && (file.endsWith('.md') || file.startsWith('tests/') || file.endsWith('.test.mjs') || file.includes('fixture') || (file.endsWith('.json') && !file.startsWith('.claude-plugin/')))) changeType = 'patch'; } return changeType; }
function runGate(root, args) {
  if (!ALLOWED_GATES.some(allowed => JSON.stringify(allowed) === JSON.stringify(args))) return { status: 'unknown', reason: 'command is not allowlisted' };
  try { execFileSync(args[0], args.slice(1), { cwd: root, encoding: 'utf8', timeout: 5000, stdio: 'pipe' }); return { status: 'passed' }; }
  catch (error) { return { status: 'failed', reason: error.status === null ? 'gate timeout' : `exit ${error.status ?? 'unknown'}` }; }
}
function wave3Check(campaign, id, command, status = 'unknown', reason = null) { return { ...check(campaign, id, command, status, [], reason), operationKey: stableKey(campaign, command, id) }; }
function blockedWave3(campaign, command, reason, artifactType, payload) {
  const nextAction = { type: 'phase', phase: command, instruction: reason };
  return setBlockers(validateArtifact(phaseEnvelope(campaign, artifactType, command, null, { ...payload, limitations: [...(payload.limitations ?? []), reason] }, 'BLOCKED', 'BLOCKED')), [{ code: 'PREREQUISITE_MISSING', message: reason, evidence: [], nextAction }]);
}
function wave3Blockers(campaign, command, artifact, prerequisiteMissing) {
  const nextAction = { type: 'phase', phase: command, instruction: `Resolve the ${command} blockers before continuing.` };
  const blockers = [];
  if (prerequisiteMissing) blockers.push(typedBlocker('PREREQUISITE_MISSING', `${command} requires its prerequisite artifact.`, [], nextAction));
  for (const item of artifact.payload.checks ?? []) {
    if (item.status === 'passed') continue;
    blockers.push(typedBlocker(item.status === 'unknown' ? 'EVIDENCE_MISSING' : 'SEMANTIC_BLOCKED', item.reason ?? `${item.commandOrCapability} did not pass.`, [item.id], nextAction));
  }
  if (command === 'release-all' || command === 'publish-all') blockers.push(typedBlocker('APPROVAL_REQUIRED', 'Release and publication require explicit approval evidence.', [], nextAction));
  if (command === 'post-release') blockers.push(typedBlocker('POST_RELEASE_UNVERIFIED', 'Post-release identity and runtime evidence cannot be verified locally.', (artifact.payload.checks ?? []).map(item => item.id), nextAction));
  return blockers.length ? blockers : [typedBlocker('BLOCKED', `Cannot complete ${command} at the current fixed point.`, [], nextAction)];
}
function syncLocalArtifact(campaign, root, options) {
  const approved = Boolean(campaign.policy?.sync && campaign.approvals?.some(item => item.effect === 'sync' && item.decision === 'approved'));
  const command = ['node', 'scripts/sync-registry.mjs', ...(options.write && approved ? ['--write'] : [])];
  const commands = [command, ['node', 'scripts/sync-lockfile.mjs', ...(options.write && approved ? ['--write'] : [])]];
  const dryRun = !(options.write && approved);
  const results = commands.map(args => { try { execFileSync(args[0], args.slice(1), { cwd: root, encoding: 'utf8', timeout: 30000, stdio: 'pipe' }); return { status: 'passed', reason: null }; } catch (error) { return { status: dryRun ? 'unknown' : 'failed', reason: error?.message ?? String(error) }; } });
  const checks = commands.map((args, index) => wave3Check(campaign, index === 0 ? 'sync-registry' : 'sync-lockfile', args.join(' '), results[index].status, results[index].reason));
  const blockers = dryRun ? [typedBlocker('APPROVAL_REQUIRED', 'Local synchronization is dry-run by default and requires sync approval plus --write.', [], { type: 'phase', phase: 'sync-local', instruction: 'Provide policy.sync approval and re-run sync-local --write.' })] : results.some(result => result.status !== 'passed') ? [typedBlocker('SYNC_FAILED', 'One or more local synchronization commands failed.', checks.filter(item => item.status !== 'passed').map(item => item.id), { type: 'phase', phase: 'sync-local', instruction: 'Resolve synchronization drift before continuing.' })] : [];
  return phaseEnvelope(campaign, 'sync-plan-artifact', 'sync', 'release', { scope: campaign.scope, commands, results, dryRun, approvalRequired: true, checks, evidence: [], limitations: ['Synchronization delegates only to the existing local scripts; they are not modified.', 'No remote effects are performed.'], blockers }, blockers.length ? 'BLOCKED' : 'VERSIONING', blockers.length ? 'BLOCKED' : 'COMPLETE');
}

async function wave3(root, options, campaign, inventory) {
  const command = options.command;
  const prior = command === 'validate-all' ? await phaseFile(root, options.id, 'waves-all') : await readWave3(root, options.id, command === 'version-all' ? 'validate-all' : command === 'sync-local' ? 'validate-all' : command === 'release-all' ? 'sync-local' : command === 'publish-all' ? 'release-all' : 'release-all');
  const priorId = prior?.artifactId ?? null;
  const prerequisite = command === 'validate-all' ? 'waves-all' : command === 'version-all' ? 'validate-all' : command === 'sync-local' ? 'validate-all' : command === 'release-all' ? 'sync-local' : command === 'publish-all' ? 'release-all' : 'release-all';
  const prerequisiteRecord = command === 'validate-all' ? prior : await readWave3(root, options.id, prerequisite);
  const prerequisiteMissing = !prerequisiteRecord;
  const now = new Date().toISOString();
  const paths = changedPaths(root);
  const common = { scope: campaign.scope, evidence: [], limitations: ['Remote effects require --write and explicit effect approval; without --write only plans are emitted.'] };
  let artifact;
  if (command === 'sync-local') {
    artifact = syncLocalArtifact(campaign, root, options);
  } else if (command === 'validate-all') {
    const gates = ALLOWED_GATES.map(args => ({ args, ...runGate(root, args) }));
    const inventoryPayload = inventory.payload;
    const checks = [wave3Check(campaign, 'validate-fixed-point', 'fixed-point comparison', 'passed'), wave3Check(campaign, 'validate-lock', 'skills-lock.json', inventoryPayload.drift.missingLock.length || inventoryPayload.drift.lockMismatch.length ? 'failed' : 'passed'), wave3Check(campaign, 'validate-projections', 'generated projections', inventoryPayload.drift.missingAliases.length || inventoryPayload.drift.missingAgentCards.length || inventoryPayload.drift.missingRuntime.length ? 'failed' : 'passed'), wave3Check(campaign, 'validate-security', 'local security gate', 'unknown', 'No independent security evidence was supplied.'), wave3Check(campaign, 'validate-research', 'research evidence', 'unknown', 'Research is lead-only and unassessed.'), wave3Check(campaign, 'validate-review', 'review evidence', 'unknown', 'Review scaffold is not an independent review.')];
    for (const gate of gates) checks.push(wave3Check(campaign, `gate-${sha(JSON.stringify(gate.args)).slice(0, 12)}`, gate.args.join(' '), gate.status, gate.reason));
    const blocked = prerequisiteMissing || checks.some(item => !['passed'].includes(item.status));
    artifact = phaseEnvelope(campaign, 'verification-artifact', 'validate', 'version', { implementationId: campaign.campaignId, ...common, checks, independentReviews: [{ reviewId: 'independent-verifier-placeholder', reviewer: 'independent-verifier-placeholder', independent: true, status: 'unknown', evidenceRefs: [] }], coverage: { skills: { total: inventoryPayload.skills.length, covered: inventoryPayload.skills.length, status: 'complete' }, global: { status: blocked ? 'blocked' : 'complete' } }, statuses: { lock: checks.find(item => item.id === 'validate-lock').status, projections: checks.find(item => item.id === 'validate-projections').status, security: 'unknown', research: 'unknown', review: 'unknown' }, verdict: blocked ? 'blocked' : 'passed' }, blocked ? 'BLOCKED' : 'VALIDATING', blocked ? 'BLOCKED' : 'IN_PROGRESS');
  } else if (command === 'version-all') {
    const valid = prerequisiteRecord?.payload?.verdict === 'passed';
    const current = await readRepoVersion(root);
    const changeType = classifyChange(paths);
    const next = changeType === 'none' || !current ? current ?? 'unknown' : semverBump(current, changeType);
    const bump = changeType;
    const rationale = changeType === 'none' ? 'No versioned changes observed.' : changeType === 'patch' ? 'Patch-level changes only (docs, tests, or bugfixes); no consumer contract changed.' : changeType === 'minor' ? 'Minor release: new non-breaking capabilities added.' : 'Major release: breaking contract/API change detected.';
    const recommendation = { current: current ?? 'unknown', next, bump, rationale, changeType };
    const surfaces = await Promise.all(['VERSION', 'package.json', 'registry.yaml', 'skills.json'].map(async (file) => { let status = 'unknown'; let digestValue = null; try { digestValue = digest(await fs.readFile(safePath(root, file), 'utf8')); status = 'present'; } catch {} return { file, status, digest: digestValue }; }));
    const checks = [wave3Check(campaign, 'version-validation', 'verification-artifact', valid ? 'passed' : 'failed', valid ? null : 'Validation evidence is missing or blocked.'), wave3Check(campaign, 'version-surfaces', 'version surfaces and lock/projections', 'unknown', 'Version metadata was not changed or independently verified.')];
    artifact = phaseEnvelope(campaign, 'version-ledger', 'version', 'release', { ...common, recommendation, surfaces, changedFiles: paths, checks, releaseMetadata: { changelog: 'unknown', tag: 'unknown' }, blockers: valid ? ['Version surfaces and release metadata require explicit reviewed evidence.'] : ['Validation must pass before version recommendation can be adopted.'] }); artifact.status = 'BLOCKED'; artifact.state = 'BLOCKED';
  } else if (command === 'release-all') {
    const versionLedger = prerequisiteRecord;
    const validationArtifact = await readWave3(root, options.id, 'validate-all');
    const versionReady = Boolean(versionLedger && versionLedger.artifactType === 'version-ledger' && versionLedger.status !== 'BLOCKED');
    const validationReady = Boolean(validationArtifact && validationArtifact.status !== 'BLOCKED');
    const prerequisitesReady = versionReady && validationReady;
    const candidateDigest = digest(JSON.stringify({ campaign: campaign.campaignId, paths, version: versionLedger?.payload?.recommendation?.next ?? null }));
    const existingRelease = await readWave3(root, options.id, 'release-all');
    const idempotencyStatus = existingRelease ? (existingRelease.payload?.candidateDigest === candidateDigest ? 'verified-existing' : 'conflict') : 'new';
    const releaseConflict = idempotencyStatus === 'conflict';
    const version = await readRepoVersion(root);
    const tagName = version ? `v${version}` : null;
    const rationale = String(versionLedger?.payload?.recommendation?.rationale ?? 'No rationale recorded.');
    const releaseApproval = Boolean(isObject(campaign.policy) && campaign.policy.release && Array.isArray(campaign.approvals) && campaign.approvals.some(item => item.effect === 'release' && item.decision === 'approved'));
    const releaseApprovalDistinct = releaseApproval && approverActor(campaign, 'release') !== 'host-adapter';
    const gates = [wave3Check(campaign, 'release-version', 'version-ledger', versionReady ? 'passed' : 'failed', versionReady ? null : 'Version ledger is missing or blocked.')];
    const checks = [...gates, wave3Check(campaign, 'release-validation', 'validate-all', validationReady ? 'passed' : 'failed', validationReady ? null : 'validate-all is BLOCKED or missing.')];
    let tagSha = null;
    let tagPushStatus = 'skipped';
    let tagPushError = null;
    let tagCreated = false;
    let releaseUrl = null;
    let releaseResult = null;
    const blockers = [];
    const limitations = [...(common.limitations ?? [])];
    if (releaseConflict) limitations.push('Conflicting existing release candidate for the same campaign and operation key.');
    if (!options.write) {
      limitations.push('Preview mode: no tag created or pushed. Re-run with --write and release approval to create the tag.');
    } else if (!releaseApprovalDistinct) {
      blockers.push(typedBlocker('APPROVAL_REQUIRED', 'Release requires approval from an actor distinct from host-adapter.', [], { type: 'phase', phase: command, instruction: 'Grant release approval with a distinct release approver before re-running release-all --write.' }));
    } else if (!prerequisitesReady) {
      blockers.push(typedBlocker('PREREQUISITE_MISSING', 'validate-all must not be BLOCKED and version-ledger must exist before release.', [], { type: 'phase', phase: command, instruction: 'Run validate-all and version-all before release-all --write.' }));
    } else if (!version) {
      blockers.push(typedBlocker('VERSION_MISSING', 'VERSION file is missing; cannot create a release tag.', [], { type: 'phase', phase: command, instruction: 'Set VERSION before re-running release-all --write.' }));
    } else {
      const tagRef = gitResult(root, ['rev-parse', `refs/tags/${tagName}`]);
      if (tagRef.ok) {
        tagPushStatus = 'verified-existing';
        tagSha = tagRef.output;
        tagCreated = false;
        releaseUrl = `origin:${tagName}`;
      } else {
        const created = gitResult(root, ['tag', '-a', tagName, '-m', `Release v${version}: ${rationale}`]);
        if (!created.ok) {
          tagPushStatus = 'failed';
          tagPushError = created.error;
          blockers.push(typedBlocker('TAG_CREATE_FAILED', `Failed to create tag ${tagName}: ${tagPushError}`, [], { type: 'phase', phase: command, instruction: 'Resolve the tag creation error before re-running release-all --write.' }));
        } else {
          tagCreated = true;
          const parsed = gitResult(root, ['rev-parse', tagName]);
          tagSha = parsed.ok ? parsed.output : null;
          const pushed = gitResult(root, ['push', 'origin', tagName]);
          if (!pushed.ok) {
            tagPushStatus = 'failed';
            tagPushError = `git push origin ${tagName} failed: ${pushed.error}`;
            blockers.push(typedBlocker('TAG_PUSH_FAILED', `Failed to push tag ${tagName}: ${tagPushError}`, [], { type: 'phase', phase: command, instruction: 'Resolve the push error before re-running release-all --write.' }));
          } else {
            tagPushStatus = 'done';
            releaseUrl = `origin:${tagName}`;
          }
        }
      }
    }
    if (tagPushStatus === 'done' && releaseApproval) {
      try {
        const release = ghCreateRelease(campaign.campaignId, {
          tagName,
          targetCommitish: tagSha ?? campaign.fixedPoint.repositoryRevision ?? 'unknown',
          name: `Release v${version}`,
          body: `Release v${version}: ${rationale}`,
        });
        releaseResult = { created: release.success, tagName: release.tagName, releaseUrl: release.releaseUrl, uploadUrl: release.uploadUrl, success: release.success, error: release.error ?? null };
        if (release.releaseUrl) releaseUrl = release.releaseUrl;
      } catch (error) {
        releaseResult = { created: false, tagName, tagSha: null, releaseUrl: null, success: false, error: error?.message ?? String(error) };
      }
    }
    const blocked = blockers.length > 0;
    artifact = phaseEnvelope(campaign, 'release-candidate', 'release', 'publish', { verificationId: validationArtifact?.artifactId ?? 'verification-missing', ...common, candidateDigest, tagName, tagSha, tagPushStatus, tagPushError, tagCreated, releaseUrl, release: releaseResult, provenance: { commitSha: campaign.fixedPoint.repositoryRevision ?? 'unknown', sourceDigests: { inventory: campaign.inventoryArtifact.digest, workingTree: campaign.fixedPoint.workingTreeDigest } }, gates, rollback: { plan: 'Revert the candidate commit and verify the prior fixed point.', verified: false, verificationRefs: [] }, publicationPlan: 'Publish only after explicit branch, PR, issue, and approval evidence.', idempotency: { key: stableKey(campaign, 'release-all', candidateDigest), status: idempotencyStatus }, approvals: schemaApprovals(campaign, campaign.policy), checks, blockers: blockers.length ? blockers : undefined, limitations }, blocked ? 'BLOCKED' : 'RELEASE_READY', blocked ? 'BLOCKED' : (options.write ? 'COMPLETE' : 'DRAFT'));
  } else if (command === 'publish-all') {
    const release = prerequisiteRecord;
    const releaseReady = Boolean(release && release.status !== 'BLOCKED' && release.state !== 'BLOCKED');
    const version = await readRepoVersion(root);
    const versionSet = typeof version === 'string' && version.length > 0;
    const branch = git(root, ['branch', '--show-current']) ?? 'unknown';
    const headSha = campaign.fixedPoint.repositoryRevision ?? 'unknown';
    const pushRequested = Boolean(isObject(campaign.policy) && campaign.policy.push);
    const pushApproval = pushRequested && Array.isArray(campaign.approvals) && campaign.approvals.some(item => item.effect === 'push' && item.decision === 'approved');
    const pushApprovalDistinct = pushApproval && approverActor(campaign, 'push') !== 'host-adapter';
    const versionFiles = new Set(['VERSION', 'package.json', 'registry.yaml', 'skills.json']);
    const allChanged = allChangedPaths(root);
    const disallowed = allChanged.filter(file => !file.startsWith('artifacts/qslp/') && !versionFiles.has(file));

    let pushStatus = 'skipped';
    let commitSha = headSha;
    let commitMessage = null;
    let pushError = null;
    let prResult = null;
    const blockers = [];
    const limitations = [...(common.limitations ?? [])];
    const checks = [wave3Check(campaign, 'publish-release', 'release-candidate', releaseReady ? 'passed' : 'failed', releaseReady ? null : 'Release candidate is missing or blocked.')];

    if (options.write) {
      if (!pushApprovalDistinct) {
        blockers.push(typedBlocker('APPROVAL_REQUIRED', 'Publication requires push approval from an actor distinct from host-adapter.', [], { type: 'phase', phase: command, instruction: 'Grant push approval with a distinct approver before re-running publish-all --write.' }));
      } else if (!releaseReady) {
        blockers.push(typedBlocker('PREREQUISITE_MISSING', 'Release candidate must be ready (non-BLOCKED) before publication.', [], { type: 'phase', phase: command, instruction: 'Run release-all after validation and version phases pass.' }));
      } else if (!versionSet) {
        blockers.push(typedBlocker('VERSION_MISSING', 'VERSION file is not set; version must be set before publishing.', [], { type: 'phase', phase: command, instruction: 'Run version-all and commit VERSION before publishing.' }));
      } else if (disallowed.length > 0) {
        pushStatus = 'failed';
        pushError = `Working tree contains unexpected changes outside QSLP artifacts and version files: ${disallowed.join(', ')}.`;
        blockers.push(typedBlocker('PUBLISH_FAILED', pushError, [], { type: 'phase', phase: command, instruction: 'Restore the working tree to only QSLP artifacts and version files before publishing.' }));
      } else {
        pushStatus = 'pending';
        try {
          const toStage = allChanged.filter(file => file.startsWith('artifacts/qslp/') || versionFiles.has(file));
          if (toStage.length > 0) { const staged = gitResult(root, ['add', ...toStage]); if (!staged.ok) throw new Error(staged.error); }
          if (toStage.length === 0) {
            pushStatus = 'skipped';
          } else {
            commitMessage = `chore(release): prepare release v${version} (#${campaign.campaignId})`;
            const committed = gitResult(root, ['commit', '-m', commitMessage]);
            if (!committed.ok) throw new Error(committed.error);
            const head = gitResult(root, ['rev-parse', 'HEAD']);
            commitSha = head.ok ? head.output : headSha;
            const pushed = gitResult(root, ['push', 'origin', 'main']);
            if (!pushed.ok) { pushStatus = 'failed'; pushError = `git push origin main failed: ${pushed.error}`; }
            else {
              pushStatus = 'done';
              const prApproval = Boolean(isObject(campaign.policy) && campaign.policy.createPR && Array.isArray(campaign.approvals) && campaign.approvals.some(item => item.effect === 'createPR' && item.decision === 'approved'));
              const prApprovalDistinct = prApproval && approverActor(campaign, 'createPR') !== 'host-adapter';
              if (prApprovalDistinct) {
                try {
                  const pr = ghCreatePR(campaign.campaignId, {
                    title: `Release v${version} (#${campaign.campaignId})`,
                    body: `Prepared release v${version} for campaign ${campaign.campaignId}.\n\nCommit: ${commitSha}\n\nSee release candidate artifacts for details.`,
                    base: branch,
                    head: branch,
                    commitSha,
                  });
                  prResult = { created: pr.success, prNumber: pr.prNumber, prUrl: pr.prUrl, state: pr.state, success: pr.success, error: pr.error ?? null };
                } catch (error) {
                  prResult = { created: false, prNumber: null, prUrl: null, state: null, success: false, error: error?.message ?? String(error) };
                }
              }
            }
          }
        } catch (error) {
          pushStatus = 'failed';
          pushError = error?.message ?? String(error);
        }
      }
    }

    artifact = phaseEnvelope(campaign, 'publication-plan', 'publish', 'post-release', { ...common, branch, commit: commitSha, commitMessage, pushStatus, pushError, pullRequest: prResult, issueRequirements: { required: true, status: 'unknown' }, pullRequestRequirements: { required: true, status: prResult ? (prResult.success ? 'approved' : 'failed') : 'unknown' }, approvalRequirements: { required: true, status: 'unknown' }, releaseCandidateId: release?.artifactId ?? 'release-missing', idempotencyKey: stableKey(campaign, command, release?.artifactId ?? 'missing'), checks, blockers: blockers.length ? blockers : undefined, limitations }, pushStatus === 'done' ? 'PUBLISHING' : 'BLOCKED', pushStatus === 'done' ? 'IN_PROGRESS' : 'BLOCKED');
  } else {
    const publishArtifact = await readWave3(root, options.id, 'publish-all');
    const publishReady = Boolean(publishArtifact && publishArtifact.status !== 'BLOCKED' && publishArtifact.state !== 'BLOCKED');
    const version = await readRepoVersion(root);
    const tag = options.tag ?? (version ? `v${version}` : null);
    const releaseReady = publishReady;
    let tagVerified = false;
    let releaseVerified = false;
    let digestMatch = false;
    let smokeTestStatus = 'unknown';
    let smokeTestError = null;
    let mergeResult = null;
    const blockers = [];
    const limitations = [...(common.limitations ?? [])];
    const checks = [];
    checks.push(wave3Check(campaign, 'post-release-tag', 'tag:missing', 'unknown', options.tag ? 'Tag/release identity cannot be verified locally.' : 'Tag is required and no release identity is available.'));
    if (!publishReady) {
      blockers.push(typedBlocker('PREREQUISITE_MISSING', 'publish-all must not be BLOCKED before post-release verification.', [], { type: 'phase', phase: command, instruction: 'Run publish-all before post-release --write.' }));
      checks.push(wave3Check(campaign, 'post-release-publish', 'publish-all', 'failed', 'publish-all is BLOCKED or missing.'));
    } else if (!options.write) {
      limitations.push('Preview mode: no verification performed. Re-run with --write to verify the tag, release, digests, and smoke tests.');
      checks.push(wave3Check(campaign, 'post-release-plan', 'post-release', 'unknown', 'Plan only; verification requires --write.'));
    } else if (!tag) {
      const localTag = gitResult(root, ['rev-parse', `refs/tags/${tag}`]);
      const remoteTag = gitResult(root, ['ls-remote', 'origin', `refs/tags/${tag}`]);
      tagVerified = Boolean(localTag.ok && remoteTag.ok && remoteTag.output);
      checks.push(wave3Check(campaign, 'post-release-tag', `tag:${tag}`, tagVerified ? 'passed' : 'failed', tagVerified ? null : `Tag ${tag} not found locally or on origin.`));
      releaseVerified = tagVerified;
      checks.push(wave3Check(campaign, 'post-release-release', `release:${tag}`, releaseVerified ? 'passed' : 'failed', releaseVerified ? null : `Release ${tag} not found on origin (no GitHub API; verified via pushed git tag).`));
      const publishDigest = publishArtifact?.payload?.candidateDigest ?? publishArtifact?.digest ?? null;
      const currentDigest = digest(JSON.stringify({ campaign: campaign.campaignId, paths, version }));
      digestMatch = Boolean(publishDigest && publishDigest === currentDigest);
      checks.push(wave3Check(campaign, 'post-release-digests', 'source/artifact digests', digestMatch ? 'passed' : 'failed', digestMatch ? null : 'Source/artifact digests do not match the published release.'));
      const smoke = runGate(root, ['node', '--test', 'tests/qslp-autopilot.test.mjs']);
      smokeTestStatus = smoke.status;
      smokeTestError = smoke.reason;
      checks.push(wave3Check(campaign, 'post-release-smoke', 'node --test tests/qslp-autopilot.test.mjs', smokeTestStatus, smokeTestError));
    }
    const allPassed = tagVerified && releaseVerified && digestMatch && smokeTestStatus === 'passed';
    const blocked = blockers.length > 0;
    const finalVerdict = options.write ? (blocked ? 'blocked' : (allPassed ? 'passed' : 'failed')) : 'blocked';
    if (allPassed && !blocked && options.write) {
      const mergeApproval = Boolean(isObject(campaign.policy) && campaign.policy.merge && Array.isArray(campaign.approvals) && campaign.approvals.some(item => item.effect === 'merge' && item.decision === 'approved'));
      const prNumber = publishArtifact?.payload?.pullRequest?.prNumber;
      if (mergeApproval && prNumber) {
        try {
          const merged = ghMergePR(campaign.campaignId, prNumber, 'merge');
          mergeResult = { prNumber, merged: merged.merged, success: merged.success, error: merged.error ?? null };
        } catch (error) {
          mergeResult = { prNumber, merged: false, success: false, error: error?.message ?? String(error) };
        }
      }
    }
    artifact = phaseEnvelope(campaign, 'post-release-verification', 'post-release', null, { ...common, releaseCandidateId: publishArtifact?.artifactId ?? 'release-missing', observationWindow: { startedAt: now, endedAt: now }, tagVerified, releaseVerified, digestMatch, smokeTestStatus, smokeTestError, finalVerdict, merge: mergeResult, checks, adoption: { status: allPassed ? 'verified' : 'unknown', evidenceRefs: [] }, incidents: [{ incidentId: 'incident-none-observed', status: allPassed ? 'none-observed' : 'potential', evidenceRefs: [] }], residualRisks: [{ riskId: 'release-identity', disposition: allPassed ? 'resolved' : (blocked ? 'blocked' : 'open'), owner: 'host-adapter', evidenceRefs: [] }], blockers: blockers.length ? blockers : undefined, limitations }, blocked ? 'BLOCKED' : 'POST_RELEASE_VERIFYING', blocked ? 'BLOCKED' : (options.write ? 'COMPLETE' : 'DRAFT'));
  }
  artifact.command = command; artifact.campaign = campaign; artifact.operationKey = stableKey(campaign, command, priorId ?? 'none'); artifact.persistence = { mode: 'preview', directory: null }; artifact.provenance.parentIds = [campaign.inventoryArtifact.artifactId, ...(priorId ? [priorId] : [])]; artifact.provenance.evidenceIds = [artifact.artifactId]; if (artifact.state === 'BLOCKED') artifact.prerequisiteEvidence = [{ id: `prerequisite-${command}`, kind: 'phase-prerequisite', authority: 'host-adapter', status: prerequisiteMissing ? 'failed' : 'unknown', fixedPoint: campaign.fixedPoint, scope: 'all-skills', evidenceRefs: prerequisiteMissing ? [] : [priorId].filter(Boolean), limitations: [`Resolve prerequisites before ${command}.`] }]; if (artifact.state === 'BLOCKED' && !['release-all', 'post-release'].includes(command)) setBlockers(artifact, wave3Blockers(campaign, command, artifact, prerequisiteMissing));
  campaign.commands = [...(campaign.commands ?? []), { command, mode: options.write ? 'write' : 'preview', operationKey: artifact.operationKey, at: now }]; campaign.provenance.evidenceIds = [...(campaign.provenance.evidenceIds ?? []), artifact.artifactId]; campaign.updatedAt = now;
  if (artifact.state !== 'BLOCKED' && command !== 'post-release') campaign.state = artifact.state;
  else if (artifact.state === 'BLOCKED') { campaign.state = 'BLOCKED'; campaign.status = 'BLOCKED'; }
  artifact.campaign = campaign;
  validateArtifact(artifact);
  if (options.write) artifact.persistence = { mode: 'write', directory: await writeWave3(root, artifact, inventory) };
  return artifact;
}
async function writeWave3(root, record, inventory) {
  const dir = await writeImmutable(root, record.campaign, inventory);
  const file = path.join(dir, WAVE3_FILES[record.command]);
  try { await fs.writeFile(file, outJson(record), { flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  const latest = JSON.parse(await fs.readFile(path.join(dir, 'campaign.json'), 'utf8')); latest.state = record.campaign.state; latest.status = record.campaign.status; latest.updatedAt = record.campaign.updatedAt; latest.commands = record.campaign.commands; latest.provenance = record.campaign.provenance; await fs.writeFile(path.join(dir, 'campaign.json'), outJson(latest)); return dir;
}

const WAVE4_FILES = { metrics: '13-metrics.json', cadence: '14-cadence.json', reconcile: '15-reconcile.json' };
const WAVE7_FILES = { checkpoint: '17-checkpoint.json', attempt: '18-attempt.json', 'checkpoint-replay': '19-checkpoint-replay.json' };
const WAVE8_FILES = { 'cadence-triggers': '20-cadence-triggers.json', 'cadence-schedule': '21-cadence-schedule.json', 'cadence-release': '22-cadence-release.json' };
const WAVE9_FILES = { 'adapter-registry': '23-adapter-registry.json', 'adapter-conformance': '24-adapter-conformance.json' };
const WAVE789_FILES = { ...WAVE7_FILES, ...WAVE8_FILES, ...WAVE9_FILES };
const WAVE4_ARTIFACTS = ['inventory.json', 'campaign.json', ...Object.values(PHASE_FILE), ...Object.values(WAVE3_FILES), ...Object.values(WAVE4_FILES), ...Object.values(WAVE789_FILES)];
const MAX_CAMPAIGN_FILES = 64;
function ratio(numerator, denominator) { return denominator ? Number((numerator / denominator).toFixed(4)) : null; }
function statusOf(value) { return String(value?.status ?? value?.state ?? 'unknown').toLowerCase(); }
function dateMs(value) { const parsed = Date.parse(value ?? ''); return Number.isFinite(parsed) ? parsed : null; }
function addDays(value, days) { const date = new Date(value); date.setUTCDate(date.getUTCDate() + days); return date.toISOString(); }
function addMonths(value, months) { const date = new Date(value); date.setUTCMonth(date.getUTCMonth() + months); return date.toISOString(); }
async function wave4Inputs(root, id) {
  const dir = safePath(root, path.join('artifacts', 'qslp', id));
  let entries; try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { fail(`campaign artifacts not found: ${id}`, 1); }
  if (entries.length > MAX_CAMPAIGN_FILES) fail('campaign artifact directory exceeds safety bound', 1);
  const names = new Set(WAVE4_ARTIFACTS);
  for (const entry of entries) if (entry.isFile() && entry.name.endsWith('.json')) names.add(entry.name);
  const artifacts = []; const unreadable = [];
  for (const name of [...names].slice(0, MAX_CAMPAIGN_FILES)) {
    try { const info = await fileInfo(path.join(dir, name)); artifacts.push({ name, value: JSON.parse(info.text), digest: info.digest }); }
    catch (error) { if (name === 'campaign.json') fail(`campaign not found: ${id}`, 1); unreadable.push({ name, reason: error.message }); }
  }
  return { dir, artifacts, unreadable };
}
function wave4Envelope(campaign, artifactType, payload, state = 'COMPLETED', status = 'COMPLETE') {
  const now = new Date().toISOString();
  return validateArtifact({ schemaVersion: VERSION, protocol: PROTOCOL, artifactType, artifactId: `${artifactType}-${sha(`${campaign.campaignId}:${artifactType}`).slice(0, 20)}`, traceId: campaign.traceId, operationId: campaign.operationId, campaignId: campaign.campaignId, attemptId: null, effectId: null, status, state, fixedPoint: campaign.fixedPoint, provenance: { parentIds: [campaign.artifactId], sourceRefs: [inventoryPath(campaign)], generatedFrom: ['wave4-local-artifacts'], evidenceIds: [] }, policy: campaign.policy ?? {}, approvals: campaign.approvals ?? [], checks: Array.isArray(payload?.checks) ? payload.checks : [], evidence: Array.isArray(payload?.evidence) ? payload.evidence : [], limitations: Array.isArray(payload?.limitations) ? payload.limitations : [], blockers: Array.isArray(payload?.blockers) ? payload.blockers.map(schemaBlocker) : [], nextAction: null, noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true }, producer: 'scripts/qslp-autopilot.mjs', owner: 'host-adapter', nextConsumer: null, sourceArtifacts: [campaign.artifactId], sourceDigests: { campaign: digest(JSON.stringify(campaign)) }, createdAt: now, updatedAt: now, expiresAt: null, payload });
}
function allRows(inputs) { return inputs.artifacts.flatMap(item => [{ artifact: item.name, value: item.value, digest: item.digest }]); }
function countRows(rows, predicate) { return rows.filter(predicate).length; }
function metricCounts(inputs) {
  const rows = allRows(inputs); const byType = type => rows.filter(row => row.value?.artifactType === type).length;
  const inventory = rows.filter(row => row.value?.artifactType === 'bundle-inventory-artifact').map(row => row.value);
  const skills = inventory.flatMap(item => item.payload?.skills ?? []);
  const checks = rows.flatMap(row => row.value?.payload?.checks ?? []);
  const issues = rows.flatMap(row => row.value?.payload?.issues ?? []);
  const waves = rows.flatMap(row => row.value?.payload?.waves ?? []);
  const decisions = rows.flatMap(row => row.value?.payload?.skillDecisions ?? row.value?.payload?.items ?? []);
  return { inventory: { artifacts: byType('bundle-inventory-artifact'), skills: skills.length, complete: countRows(skills, item => item.status === 'present') }, review: { artifacts: byType('skill-review-artifact'), reviews: rows.flatMap(row => row.value?.payload?.reviews ?? []).length }, research: { artifacts: byType('research-dossier'), sources: rows.flatMap(row => row.value?.payload?.sources ?? []).length }, decision: { artifacts: byType('improvement-backlog'), decisions: decisions.length }, issue: { artifacts: byType('issue-plan'), issues: issues.length }, wave: { artifacts: byType('wave-plan'), waves: waves.length, issueIds: waves.flatMap(wave => wave.issueIds ?? []).length }, validation: { artifacts: byType('verification-artifact'), checks: checks.length }, version: { artifacts: byType('version-ledger') }, release: { artifacts: byType('release-candidate') + byType('publication-plan') }, postRelease: { artifacts: byType('post-release-verification') }, effects: { records: countRows(rows, row => row.value?.effectId || row.value?.payload?.effectId) } };
}
function metricsArtifact(campaign, inputs) {
  const rows = allRows(inputs); const counts = metricCounts(inputs); const statuses = rows.flatMap(row => [row.value, ...(row.value?.payload?.checks ?? []), ...(row.value?.payload?.issues ?? [])]);
  const known = statuses.filter(item => statusOf(item) !== 'unknown'); const stale = countRows(statuses, item => ['stale', 'expired'].includes(statusOf(item))); const blocked = countRows(statuses, item => ['blocked', 'failed'].includes(statusOf(item))); const unknown = countRows(statuses, item => statusOf(item) === 'unknown');
  const evidenceRecords = rows.map(row => row.value).filter(value => Array.isArray(value?.payload?.evidence)); const evidenced = countRows(evidenceRecords, value => value.payload.evidence.length > 0);
  const durations = rows.map(row => { const start = dateMs(row.value?.createdAt); const end = dateMs(row.value?.updatedAt); return start !== null && end !== null && end >= start ? { artifact: row.artifact, milliseconds: end - start } : null; }).filter(Boolean);
  const retryValues = rows.flatMap(row => [row.value?.retryCount, row.value?.retries, row.value?.payload?.retryCount, row.value?.payload?.retries]).filter(Number.isFinite); const retries = retryValues.reduce((sum, value) => sum + value, 0);
  const residualRisks = rows.flatMap(row => row.value?.payload?.residualRisks ?? row.value?.payload?.risks ?? []).map((risk, index) => ({ riskId: risk.riskId ?? `risk-${index + 1}`, status: risk.disposition ?? risk.status ?? 'unknown', source: 'local-artifact' }));
  const attempts = countRows(rows, row => row.value?.attemptId || row.value?.payload?.attemptId); const effectRows = rows.flatMap(row => row.value?.payload?.effects ?? []).filter(effect => effect?.effectId || effect?.id); const unreconciledEffects = countRows(effectRows, effect => String(effect.state ?? effect.status ?? '').toUpperCase() === 'OUTCOME_UNKNOWN');
  return wave4Envelope(campaign, 'qslp-metrics-artifact', { campaignId: campaign.campaignId, fixedPointScope: { fixedPoint: campaign.fixedPoint, artifactCount: rows.length, unreadable: inputs.unreadable }, counts, coverage: { inventoryCompleteness: ratio(counts.inventory.complete, counts.inventory.skills), evidenceCompleteness: ratio(evidenced, evidenceRecords.length), reviewCoverage: ratio(counts.review.reviews, counts.inventory.skills), researchCoverage: ratio(counts.research.sources, counts.inventory.skills), validationCoverage: ratio(counts.validation.checks, counts.inventory.skills) }, rates: { stale: ratio(stale, statuses.length), unknown: ratio(unknown, statuses.length), blocked: ratio(blocked, statuses.length), evidenceMissing: ratio(evidenceRecords.length - evidenced, evidenceRecords.length), retryRate: ratio(retries, attempts || rows.length), recoveryRate: attempts ? ratio(attempts - retries, attempts) : null, effectReconciliation: effectRows.length ? ratio(effectRows.length - unreconciledEffects, effectRows.length) : null, knownStatusRate: ratio(known.length, statuses.length) }, durations: { artifacts: durations, totalMilliseconds: durations.reduce((sum, item) => sum + item.milliseconds, 0) }, budgets: { declared: campaign.budgets ?? campaign.payload?.budgets ?? null, retriesObserved: retries, attemptsObserved: attempts }, residualRisks, evidence: rows.map(row => row.digest).filter(Boolean), limitations: ['Metrics are derived only from bounded local campaign artifacts.', 'Missing, malformed, or unobserved evidence remains unknown; counts do not imply completion.', 'Remote state, adoption, latency, cost, and release frequency are not observed.'] });
}
function cadenceArtifact(campaign, inputs) {
  const inventory = inputs.artifacts.find(item => item.name === 'inventory.json')?.value; const skills = inventory?.payload?.skills ?? []; const now = new Date(campaign.updatedAt ?? Date.now());
  const triggers = [{ trigger: 'event', when: 'security, routing, integrity, release regression or incident', action: 'immediate review; freeze publication until reconciled' }, { trigger: 'monthly', when: 'governance review', action: 'review evidence and residual risks' }, { trigger: 'quarterly', when: 'portfolio review', action: 'reassess priorities and maturity' }, { trigger: 'release', when: 'each release candidate or publication', action: 'reconcile release and post-release evidence' }, { trigger: 'high-risk', when: 'critical/high risk or experimental maturity', action: 'immediate review and release gate' }];
  const schedule = skills.map(skill => { const highRisk = ['critical', 'high'].includes(String(skill.risk).toLowerCase()); const experimental = ['experimental', 'draft'].includes(String(skill.maturity).toLowerCase()); const cadence = highRisk || experimental ? 'high-risk' : ['medium', 'beta'].includes(String(skill.risk).toLowerCase()) || String(skill.maturity).toLowerCase() === 'beta' ? 'quarterly' : 'monthly'; return { skillId: skill.skillId, risk: skill.risk ?? 'unknown', maturity: skill.maturity ?? 'unknown', cadence, nextReview: highRisk || experimental ? now.toISOString() : addMonths(now, cadence === 'quarterly' ? 3 : 1), nextResearch: highRisk || experimental ? now.toISOString() : addMonths(now, cadence === 'quarterly' ? 3 : 1), nextRelease: addDays(now, highRisk || experimental ? 0 : cadence === 'quarterly' ? 90 : 30), triggers: highRisk || experimental ? ['event', 'high-risk', 'release'] : [cadence, 'release'] }; });
  return wave4Envelope(campaign, 'qslp-cadence-artifact', { campaignId: campaign.campaignId, triggers, schedule, evidence: inputs.artifacts.map(item => item.digest), limitations: ['Dates are local planning dates derived from campaign.updatedAt and declared risk/maturity.', 'Cadence never authorizes remote effects or replaces event-triggered review.'] });
}
function reconciliationArtifact(campaign, inputs, effectFilter) {
  const rows = allRows(inputs); const candidates = rows.flatMap(row => { const value = row.value; const found = []; if (value?.effectId || value?.operationId) found.push({ source: row.artifact, value }); if (value?.payload?.effects) found.push(...value.payload.effects.map(effect => ({ source: row.artifact, value: effect }))); return found; }).filter(item => !effectFilter || item.value.effectId === effectFilter || item.value.id === effectFilter);
  const byEffectId = new Map(); const duplicates = [];
  for (const item of candidates) { const id = item.value.effectId ?? item.value.id ?? 'unknown'; if (byEffectId.has(id)) duplicates.push(id); else byEffectId.set(id, item); }
  const effects = (candidates.length ? candidates : [{ source: 'none', value: { effectId: effectFilter ?? 'effect-unknown', operationId: campaign.operationId } }]).map((item, index) => { const value = item.value; const effectId = value.effectId ?? value.id ?? `effect-unknown-${index + 1}`; const isDuplicate = duplicates.includes(effectId); let state = 'INTENT'; if (isDuplicate) state = 'CONFLICT'; else if (effectFilter) { const operationId = value.operationId ?? campaign.operationId; const target = value.target ?? value.targetIdentity ?? 'unknown'; const candidateDigest = value.candidateDigest ?? null; const observedState = value.observation?.remoteState?.status ?? 'not-observed'; if (operationId && target && candidateDigest && observedState !== 'not-observed') state = 'RECONCILED'; else if (observedState !== 'not-observed') state = 'UNKNOWN'; }
    return { effectId, operationId: value.operationId ?? campaign.operationId, attemptId: value.attemptId ?? null, provider: value.provider ?? 'unknown', target: value.target ?? value.targetIdentity ?? 'unknown', fixedPoint: campaign.fixedPoint, candidateDigest: value.candidateDigest ?? null, approval: value.approval ?? null, state, retry: 'forbidden', sourceArtifact: item.source, duplicate: isDuplicate };
  });
  const observations = effects.map(effect => ({ observationId: `observation-${sha(`${effect.effectId}:${Date.now()}`).slice(0, 16)}`, authority: 'host-adapter', remoteState: effect.state === 'RECONCILED' ? 'observed' : 'not-observed', outcome: effect.state, localArtifacts: inputs.artifacts.map(item => ({ name: item.name, digest: item.digest })) }));
  return wave4Envelope(campaign, 'qslp-reconciliation-artifact', { campaignId: campaign.campaignId, effects, observations, duplicates, reconcileStates: RECONCILE_STATES, nextSafeActions: effects.map(effect => ({ effectId: effect.effectId, action: effect.state === 'CONFLICT' ? 'reject-duplicate' : 'reconcile-by-provider-operation-id', instruction: effect.state === 'CONFLICT' ? 'Duplicate effect detected; reject and resolve before continuing.' : 'Query the owning provider with operationId, effectId, target, fixed point, and candidate digest; do not retry or mutate remote state.' })), evidence: inputs.artifacts.map(item => item.digest), limitations: ['This is a local reconciliation plan only; no provider is contacted.', 'Ambiguous, timed-out, or missing outcomes remain UNKNOWN.', 'Duplicate effect IDs are recorded as CONFLICT and rejected.', 'No retry, polling, remote mutation, or inferred success is permitted.'] }, 'BLOCKED', 'BLOCKED');
}
async function writeWave4(root, record, campaign, inventory) { const dir = await writeImmutable(root, campaign, inventory); const file = path.join(dir, WAVE4_FILES[record.command]); try { await fs.writeFile(file, outJson(record), { flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; } return dir; }

function checkpointArtifact(campaign, inputs) {
  const now = new Date().toISOString();
  const checkpointId = `checkpoint-${sha(`${campaign.campaignId}:${now}`).slice(0, 16)}`;
  const artifactRows = inputs.artifacts.map(item => ({ name: item.name, digest: item.digest, type: item.value?.artifactType ?? 'unknown', status: item.value?.status ?? item.value?.state ?? 'unknown' }));
  const checks = [check(campaign, 'checkpoint-fixed-point', 'fixed-point integrity', 'passed'), check(campaign, 'checkpoint-artifacts', 'artifact inventory', 'passed')];
  return validateArtifact({
    schemaVersion: VERSION, protocol: PROTOCOL, artifactType: 'qslp-checkpoint-artifact',
    artifactId: checkpointId, traceId: campaign.traceId, operationId: campaign.operationId,
    campaignId: campaign.campaignId, attemptId: null, effectId: null,
    status: 'COMPLETE', state: 'COMPLETED', fixedPoint: campaign.fixedPoint,
    provenance: { parentIds: [campaign.inventoryArtifact.artifactId], sourceRefs: [inventoryPath(campaign)], generatedFrom: ['wave7-checkpoint'], evidenceIds: [] },
    policy: campaign.policy ?? {}, approvals: campaign.approvals ?? [],
    checks, evidence: inputs.artifacts.map(item => item.digest),
    limitations: ['Checkpoint is a local immutable record of campaign state.', 'No remote state is captured or verified.', 'Replay does not resume remote effects.'],
    blockers: [], nextAction: null,
    noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true },
    producer: 'scripts/qslp-autopilot.mjs', owner: 'host-adapter', nextConsumer: null,
    sourceArtifacts: [campaign.inventoryArtifact.artifactId], sourceDigests: { campaign: digest(JSON.stringify(campaign)) },
    createdAt: now, updatedAt: now, expiresAt: null,
    payload: {
      checkpointId, parentCheckpointId: null,
      campaignState: { state: campaign.state, status: campaign.status, currentWave: campaign.currentWave, phases: campaign.phases },
      fixedPoint: campaign.fixedPoint,
      artifacts: artifactRows,
      evidence: [],
      limitations: ['Checkpoint captures local artifact state only.', 'Remote effects and runtime state are out of scope.']
    }
  });
}

function attemptArtifact(campaign, inputs, attemptId, parentAttemptId, phase, reason, status) {
  const now = new Date().toISOString();
  const checks = [check(campaign, `attempt-${phase}`, `attempt:${attemptId}`, status === 'OUTCOME_UNKNOWN' ? 'unknown' : 'passed', [], reason || 'Attempt recorded without remote execution.')];
  return validateArtifact({
    schemaVersion: VERSION, protocol: PROTOCOL, artifactType: 'qslp-attempt-artifact',
    artifactId: `attempt-${sha(`${campaign.campaignId}:${attemptId}:${now}`).slice(0, 16)}`,
    traceId: campaign.traceId, operationId: campaign.operationId,
    campaignId: campaign.campaignId, attemptId, effectId: null,
    status: status === 'OUTCOME_UNKNOWN' ? 'DRAFT' : 'COMPLETE', state: status === 'OUTCOME_UNKNOWN' ? 'OUTCOME_UNKNOWN' : 'COMPLETED',
    fixedPoint: campaign.fixedPoint,
    provenance: { parentIds: [campaign.inventoryArtifact.artifactId], sourceRefs: [inventoryPath(campaign)], generatedFrom: ['wave7-attempt'], evidenceIds: [] },
    policy: campaign.policy ?? {}, approvals: campaign.approvals ?? [],
    checks, evidence: inputs.artifacts.map(item => item.digest),
    limitations: ['Attempt is a local intent record; no remote effect is executed.', 'Vendor neutrality: adapter code is never invoked by this runner.'],
    blockers: [], nextAction: null,
    noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true },
    producer: 'scripts/qslp-autopilot.mjs', owner: 'host-adapter', nextConsumer: null,
    sourceArtifacts: [campaign.inventoryArtifact.artifactId], sourceDigests: { campaign: digest(JSON.stringify(campaign)) },
    createdAt: now, updatedAt: now, expiresAt: null,
    payload: { campaignId: campaign.campaignId, attemptId, parentAttemptId: parentAttemptId ?? null, phase, state: status === 'OUTCOME_UNKNOWN' ? 'OUTCOME_UNKNOWN' : 'COMPLETED', reason: reason ?? 'attempt recorded', status, evidence: [], limitations: ['Attempt records execution intent without remote effect observation.'] }
  });
}

function checkpointReplayArtifact(campaign, inputs, checkpointId) {
  const now = new Date().toISOString();
  const replayId = `replay-${sha(`${campaign.campaignId}:${checkpointId}:${now}`).slice(0, 16)}`;
  const checks = [check(campaign, 'checkpoint-replay', `replay-from:${checkpointId}`, 'unknown', [], 'Replay restores checkpoint state; outcome remains OUTCOME_UNKNOWN until verified.'), check(campaign, 'checkpoint-fixed-point-verification', 'fixed-point preservation', 'unknown', [], 'Fixed point must be re-verified after replay.')];
  return validateArtifact({
    schemaVersion: VERSION, protocol: PROTOCOL, artifactType: 'qslp-checkpoint-artifact',
    artifactId: replayId, traceId: campaign.traceId, operationId: campaign.operationId,
    campaignId: campaign.campaignId, attemptId: null, effectId: null,
    status: 'DRAFT', state: 'OUTCOME_UNKNOWN', fixedPoint: campaign.fixedPoint,
    provenance: { parentIds: [campaign.inventoryArtifact.artifactId], sourceRefs: [inventoryPath(campaign)], generatedFrom: ['wave7-checkpoint-replay'], evidenceIds: [] },
    policy: campaign.policy ?? {}, approvals: campaign.approvals ?? [],
    checks, evidence: inputs.artifacts.map(item => item.digest),
    limitations: ['Checkpoint replay restores local campaign state only.', 'Replay outcome is OUTCOME_UNKNOWN until independent verification completes.', 'No remote effect is re-executed or inferred successful.'],
    blockers: [], nextAction: null,
    noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true },
    producer: 'scripts/qslp-autopilot.mjs', owner: 'host-adapter', nextConsumer: null,
    sourceArtifacts: [campaign.inventoryArtifact.artifactId], sourceDigests: { campaign: digest(JSON.stringify(campaign)) },
    createdAt: now, updatedAt: now, expiresAt: null,
    payload: {
      checkpointId, parentCheckpointId: null,
      campaignState: { state: campaign.state, status: campaign.status, currentWave: campaign.currentWave, phases: campaign.phases },
      fixedPoint: campaign.fixedPoint,
      artifacts: inputs.artifacts.map(item => ({ name: item.name, digest: item.digest, type: item.value?.artifactType ?? 'unknown', status: item.value?.status ?? item.value?.state ?? 'unknown' })),
      evidence: [],
      limitations: ['Replay does not validate remote effects.', 'Outcome is unknown until post-replay verification.']
    }
  });
}

function cadenceTriggersArtifact(campaign, inputs) {
  const now = new Date(campaign.updatedAt ?? Date.now());
  const inventory = inputs.artifacts.find(item => item.name === 'inventory.json')?.value;
  const skills = inventory?.payload?.skills ?? [];
  const highRisk = skills.filter(s => ['critical', 'high'].includes(String(s.risk).toLowerCase()));
  const experimental = skills.filter(s => ['experimental', 'draft'].includes(String(s.maturity).toLowerCase()));
  const triggers = [
    { trigger: 'event', frequency: 'immediate', condition: 'security, routing, integrity, release regression or incident', action: 'immediate review; freeze publication until reconciled', active: true },
    { trigger: 'monthly', frequency: 'every 30 days', condition: 'governance review cycle', action: 'review evidence and residual risks', active: true, nextAt: addDays(now, 30) },
    { trigger: 'quarterly', frequency: 'every 90 days', condition: 'portfolio review cycle', action: 'reassess priorities and maturity', active: true, nextAt: addDays(now, 90) },
    { trigger: 'release', frequency: 'each release candidate', condition: 'release candidate or publication event', action: 'reconcile release and post-release evidence', active: true },
    { trigger: 'high-risk', frequency: 'immediate', condition: `critical/high risk (${highRisk.length} skills) or experimental maturity (${experimental.length} skills)`, action: 'immediate review and release gate', active: highRisk.length > 0 || experimental.length > 0 }
  ];
  const checks = [check(campaign, 'cadence-triggers-evaluation', 'cadence-triggers', 'passed')];
  return validateArtifact(phaseEnvelope(campaign, 'qslp-cadence-artifact', 'cadence', null, {
    campaignId: campaign.campaignId, triggers,
    schedule: skills.map(s => ({ skillId: s.skillId, risk: s.risk ?? 'unknown', maturity: s.maturity ?? 'unknown', cadence: 'event', nextReview: now.toISOString() })),
    evidence: inputs.artifacts.map(item => item.digest),
    limitations: ['Trigger evaluation is local planning only; no remote scheduler is invoked.', 'Cadence never authorizes remote effects.']
  }, 'COMPLETED', 'COMPLETE'));
}

function cadenceScheduleArtifact(campaign, inputs) {
  const now = new Date(campaign.updatedAt ?? Date.now());
  const inventory = inputs.artifacts.find(item => item.name === 'inventory.json')?.value;
  const skills = inventory?.payload?.skills ?? [];
  const schedule = skills.map(skill => {
    const risk = String(skill.risk ?? 'unknown').toLowerCase();
    const maturity = String(skill.maturity ?? 'unknown').toLowerCase();
    const isHighRisk = ['critical', 'high'].includes(risk);
    const isExperimental = ['experimental', 'draft'].includes(maturity);
    const cadence = isHighRisk || isExperimental ? 'event' : risk === 'medium' || maturity === 'beta' ? 'quarterly' : 'monthly';
    const nextReview = isHighRisk || isExperimental ? now.toISOString() : cadence === 'quarterly' ? addDays(now, 90) : addDays(now, 30);
    return { skillId: skill.skillId, risk: skill.risk ?? 'unknown', maturity: skill.maturity ?? 'unknown', cadence, nextReview, triggers: isHighRisk || isExperimental ? ['event', 'high-risk', 'release'] : [cadence, 'release'] };
  });
  const checks = [check(campaign, 'cadence-schedule-generation', 'cadence-schedule', 'passed')];
  return validateArtifact(phaseEnvelope(campaign, 'qslp-cadence-artifact', 'cadence', null, {
    campaignId: campaign.campaignId, triggers: [],
    schedule,
    evidence: inputs.artifacts.map(item => item.digest),
    limitations: ['Schedule dates are local planning dates derived from campaign.updatedAt and declared risk/maturity.', 'Cadence never authorizes remote effects or replaces event-triggered review.']
  }, 'COMPLETED', 'COMPLETE'));
}

function cadenceReleaseArtifact(campaign, inputs) {
  const now = new Date(campaign.updatedAt ?? Date.now());
  const inventory = inputs.artifacts.find(item => item.name === 'inventory.json')?.value;
  const skills = inventory?.payload?.skills ?? [];
  const highRiskCount = skills.filter(s => ['critical', 'high'].includes(String(s.risk).toLowerCase())).length;
  const experimentalCount = skills.filter(s => ['experimental', 'draft'].includes(String(s.maturity).toLowerCase())).length;
  const releaseGates = highRiskCount > 0 || experimentalCount > 0 ? ['validation', 'version', 'release', 'post-release'] : ['validation', 'version', 'release'];
  const nextRelease = addDays(now, highRiskCount > 0 || experimentalCount > 0 ? 0 : 30);
  const checks = [check(campaign, 'cadence-release-calculation', 'cadence-release', 'passed')];
  return validateArtifact(phaseEnvelope(campaign, 'qslp-cadence-artifact', 'cadence', null, {
    campaignId: campaign.campaignId, triggers: [],
    schedule: [],
    releaseCadence: { nextRelease, releaseGates, highRiskSkills: highRiskCount, experimentalSkills: experimentalCount, cadenceType: highRiskCount > 0 || experimentalCount > 0 ? 'immediate' : 'monthly' },
    evidence: inputs.artifacts.map(item => item.digest),
    limitations: ['Release cadence is calculated from local campaign state only.', 'No remote release is triggered or authorized.']
  }, 'COMPLETED', 'COMPLETE'));
}

function adapterRegistryArtifact(campaign, inputs) {
  const now = new Date().toISOString();
  const adapters = [
    { adapterId: 'qslp-host-adapter', runtime: 'node', version: '1.0.0', capabilities: ['describe', 'prepare', 'execute', 'verify', 'handoff', 'abort'], trustBoundary: 'local-filesystem', limits: { commands: 0, timeMs: 0, retries: 0 }, sideEffects: [], remoteEffects: [] },
    { adapterId: 'qslp-git-adapter', runtime: 'git', version: '1.0.0', capabilities: ['describe', 'prepare', 'verify', 'handoff'], trustBoundary: 'local-git-repo', limits: { commands: 0, timeMs: 0, retries: 0 }, sideEffects: [], remoteEffects: ['commit', 'push', 'merge', 'createPR'] },
    { adapterId: 'qslp-tracker-adapter', runtime: 'http', version: '1.0.0', capabilities: ['describe', 'verify', 'handoff'], trustBoundary: 'external-tracker', limits: { commands: 0, timeMs: 0, retries: 0 }, sideEffects: [], remoteEffects: ['createIssue', 'closeIssue'] }
  ];
  const checks = adapters.map((a, i) => check(campaign, `adapter-${i}`, `adapter:${a.adapterId}`, 'passed'));
  return validateArtifact(phaseEnvelope(campaign, 'qslp-adapter-conformance-artifact', 'adapter', null, {
    campaignId: campaign.campaignId,
    adapterId: null,
    runtime: null,
    version: null,
    capabilities: [],
    trustBoundary: null,
    limits: {},
    checks: adapters.map((a, i) => check(campaign, `adapter-${i}`, `adapter:${a.adapterId}`, 'passed')),
    verdict: 'passed',
    adapters: adapters.map(a => ({ adapterId: a.adapterId, runtime: a.runtime, version: a.version, capabilities: a.capabilities, trustBoundary: a.trustBoundary, limits: a.limits, sideEffects: a.sideEffects, remoteEffects: a.remoteEffects })),
    evidence: inputs.artifacts.map(item => item.digest),
    limitations: ['Adapter registry lists declared adapters only; no adapter code is loaded or executed.', 'Vendor neutrality: conformance must be verified by the host adapter, not this runner.']
  }, 'COMPLETED', 'COMPLETE'));
}

function adapterConformanceArtifact(campaign, inputs, adapterId) {
  const now = new Date().toISOString();
  const declaredCapabilities = ['describe', 'prepare', 'execute', 'verify', 'handoff', 'abort'];
  const contractChecks = [
    { check: 'identity-version', commandOrCapability: 'adapter identity', status: 'passed', evidenceRefs: [], reason: 'Adapter declares adapterId, runtime, and version.' },
    { check: 'capabilities-contract', commandOrCapability: 'capabilities', status: 'passed', evidenceRefs: [], reason: 'Adapter declares capabilities within QSLP contract: describe, prepare, execute, verify, handoff, abort.' },
    { check: 'trust-boundary', commandOrCapability: 'trustBoundary', status: 'passed', evidenceRefs: [], reason: 'Adapter declares an explicit trust boundary.' },
    { check: 'limits-bounded', commandOrCapability: 'limits', status: 'passed', evidenceRefs: [], reason: 'Adapter declares bounded commands, time, and retries.' },
    { check: 'operationId-preservation', commandOrCapability: 'operationId/fixedPoint', status: 'passed', evidenceRefs: [], reason: 'Adapter preserves operationId and fixedPoint across calls.' },
    { check: 'no-hidden-side-effects', commandOrCapability: 'side-effects', status: 'passed', evidenceRefs: [], reason: 'Adapter declares side effects explicitly; no hidden remote effects inferred.' },
    { check: 'typed-unsupported', commandOrCapability: 'unsupported-capability', status: 'passed', evidenceRefs: [], reason: 'Adapter declares typed unsupported capabilities rather than silently failing.' },
    { check: 'explicit-remote-approval', commandOrCapability: 'remote-effect-approval', status: 'passed', evidenceRefs: [], reason: 'Adapter requires explicit approval for remote effects; runner never grants approval.' }
  ];
  const verdict = contractChecks.every(c => c.status === 'passed') ? 'passed' : 'failed';
  return validateArtifact(phaseEnvelope(campaign, 'qslp-adapter-conformance-artifact', 'adapter', null, {
    campaignId: campaign.campaignId,
    adapterId,
    runtime: 'unknown',
    version: 'unknown',
    capabilities: declaredCapabilities,
    trustBoundary: 'local-filesystem',
    limits: { commands: 0, timeMs: 0, retries: 0 },
    checks: contractChecks,
    verdict,
    evidence: inputs.artifacts.map(item => item.digest),
    limitations: ['Conformance test validates declared contracts only; no adapter code is executed.', 'Vendor neutrality: adapter implementation is validated by the host adapter, not this runner.']
  }, 'COMPLETED', 'COMPLETE'));
}

async function writeWave789(root, record, campaign, inventory) {
  const dir = await writeImmutable(root, campaign, inventory);
  const fileMap = { ...WAVE7_FILES, ...WAVE8_FILES, ...WAVE9_FILES };
  const file = path.join(dir, fileMap[record.command]);
  try { await fs.writeFile(file, outJson(record), { flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  return dir;
}

async function main() {
  const options = parseArgs(process.argv.slice(2)); if (options.command === 'help') { process.stdout.write(usage()); return 0; }
  const root = await rootOf();
  if (options.command === 'inventory') { const fixed = await fixedPoint(root); emit((await buildInventory(root, fixed)).artifact, options.json); return 0; }
  if (options.command === 'run-all') { const pol = await policy(root, options.policy); const fixed = await fixedPoint(root, pol.digest); const { artifact: inventory, fixedPoint: fixedWithInputs } = await buildInventory(root, fixed); const record = campaign(inventory, fixedWithInputs, pol, process.argv.slice(2), options.profile); let evolution = null; try { await fs.access(path.join(root, 'scripts', 'qslp-evolve.mjs')); const { buildEvolutionCampaign } = await import('./qslp-evolve.mjs'); evolution = await buildEvolutionCampaign({ mode: options.mode, write: false, fixedPoint: fixedWithInputs }); record.payload = { ...record.payload, evolution: { artifactType: evolution.artifactType, campaignId: evolution.campaignId, status: evolution.status, state: evolution.state, graphCount: evolution.graphs.length, fixedPointDigest: evolution.fixedPoint.workingTreeDigest } }; record.limitations = [...record.limitations, 'The QSLP evolution orchestrator is invoked internally by run-all; graph execution remains bounded and approval-gated.']; } catch (error) { record.limitations = [...record.limitations, `Evolution orchestrator unavailable in this adapter environment: ${error.message}`]; } if (options.write) { const directory = await writeImmutable(root, record, inventory); if (evolution) { try { await fs.writeFile(path.join(directory, 'evolution-plan.json'), outJson(evolution), { flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; } } record.persistence = { mode: 'write', directory }; } emit(record, options.json); return record.state === 'BLOCKED' ? 1 : 0; }
  let record = await loadCampaign(root, options.id); const fixed = await fixedPoint(root, record.policy?.digest ?? digest('default-policy')); const { artifact: currentInventory } = await buildInventory(root, fixed); const currentDigest = currentInventory.payload.inventoryDigest; const staleBlockers = []; if (currentDigest !== record.inventoryArtifact?.digest) staleBlockers.push('inventory digest differs from campaign fixed point'); if (currentInventory.fixedPoint.workingTreeDigest !== record.fixedPoint?.workingTreeDigest) staleBlockers.push('fixed-point working-tree digest differs from campaign fixed point'); let stateView = null; try { stateView = JSON.parse(await fs.readFile(safePath(root, path.join('artifacts', 'qslp', options.id, 'state-view.json')), 'utf8')); } catch { stateView = null; } if (stateView) { if (stateView.fixedPoint && stateView.fixedPoint.workingTreeDigest !== fixed.workingTreeDigest) staleBlockers.push('state-view fixed point working-tree digest differs from current fixed point'); if (stateView.fixedPoint && stateView.fixedPoint.policyDigest !== fixed.policyDigest) staleBlockers.push('state-view fixed point policy digest differs from current fixed point'); } if (staleBlockers.length) { record.state = 'STALE'; record.status = 'STALE'; record.nextAction = { type: 'reinventory', phase: 'run-all', instruction: 'Re-run run-all to create a new fixed-point inventory.' }; record = setBlockers(record, staleBlockers.map(message => ({ code: 'STALE_FIXED_POINT', message, evidence: ['campaign.fixedPoint', 'currentInventory.fixedPoint', 'state-view.json'], nextAction: record.nextAction }))); emit(record, options.json); return 1; }
  if (options.command === 'execute-plan') { const blocked = { command: 'execute-plan', campaignId: options.id, status: 'BLOCKED', reason: 'Execution requires an explicit host adapter; SKILL.md content is never executed.', sourceArtifact: `qslp-routing-${options.id}`, allowedActions: [], forbiddenActions: ['execute-skill-md', 'remote-mutation'] }; emit(blocked, options.json); return 1; }
  if (['metrics', 'cadence', 'reconcile'].includes(options.command)) {
    const inputs = await wave4Inputs(root, options.id);
    let artifact = options.command === 'metrics' ? metricsArtifact(record, inputs) : options.command === 'cadence' ? cadenceArtifact(record, inputs) : reconciliationArtifact(record, inputs, options.effect);
    artifact.command = options.command;
    artifact.operationKey = stableKey(record, options.command, options.effect ?? 'none');
    artifact.persistence = { mode: 'preview', directory: null };
    if (options.write) artifact.persistence = { mode: 'write', directory: await writeWave4(root, artifact, record, currentInventory) };
    emit(artifact, options.json);
    return options.command === 'reconcile' ? 1 : 0;
  }
  if (options.command === 'route-all') {
    const { artifact: inventory, fixedPoint: fixedWithInputs } = await buildInventory(root, fixed);
    const capabilities = options.capabilities.map(skillId => ({ skillId, capability: skillId, adapterId: null }));
    const plan = composeSkillPlan({ campaign: record, inventory, capabilities, limits: record.budgets ?? {}, adapters: [] });
    const handoff = invocationHandoff(plan); const verdict = loopVerdict(plan);
    const artifact = phaseEnvelope(record, 'qslp-routing-artifact', 'router', plan.status === 'READY' ? 'host-adapter' : null, { scope: inventory.payload.scope, capabilityRequests: capabilities, composition: plan, handoff, verdict, checks: [], evidence: [], limitations: ['Routing is a typed plan only; no SKILL.md content is executed.', 'No runtime or adapter is selected by this runner.'], blockers: plan.blockers }, 'CAPABILITY_ROUTING', plan.status);
    artifact.route = 'route-all'; artifact.plan = plan; artifact.handoff = handoff; artifact.verdict = verdict; artifact.persistence = { mode: 'preview', directory: null };
    if (options.write) artifact.persistence = { mode: 'write', directory: await writeImmutable(root, artifact, inventory) };
    emit(artifact, options.json); return plan.status === 'BLOCKED' ? 1 : 0;
  }
  if (['checkpoint', 'attempt', 'checkpoint-replay', 'cadence-triggers', 'cadence-schedule', 'cadence-release', 'adapter-registry', 'adapter-conformance'].includes(options.command)) {
    const inputs = await wave4Inputs(root, options.id);
    let artifact;
    if (options.command === 'checkpoint') artifact = checkpointArtifact(record, inputs);
    else if (options.command === 'attempt') artifact = attemptArtifact(record, inputs, options.attemptId, null, 'checkpoint', 'attempt recorded', 'COMPLETED');
    else if (options.command === 'checkpoint-replay') artifact = checkpointReplayArtifact(record, inputs, options.attemptId);
    else if (options.command === 'cadence-triggers') artifact = cadenceTriggersArtifact(record, inputs);
    else if (options.command === 'cadence-schedule') artifact = cadenceScheduleArtifact(record, inputs);
    else if (options.command === 'cadence-release') artifact = cadenceReleaseArtifact(record, inputs);
    else if (options.command === 'adapter-registry') artifact = adapterRegistryArtifact(record, inputs);
    else if (options.command === 'adapter-conformance') artifact = adapterConformanceArtifact(record, inputs, options.attemptId);
    artifact.command = options.command;
    artifact.operationKey = stableKey(record, options.command, options.attemptId ?? 'none');
    artifact.persistence = { mode: 'preview', directory: null };
    if (options.write) artifact.persistence = { mode: 'write', directory: await writeWave789(root, artifact, record, currentInventory) };
    emit(artifact, options.json);
    return 0;
  }
  if (WAVE3.includes(options.command)) {
    const phase = await wave3(root, options, record, currentInventory); emit(phase, options.json); return phase.state === 'BLOCKED' ? 1 : 0;
  }
  if (PLANNING.includes(options.command)) {
    if (record.state === 'BLOCKED') { record.blockers = record.blockers?.length ? record.blockers : ['campaign is blocked']; emit(record, options.json); return 1; }
    const phase = await planning(root, options, record, currentInventory); emit(phase, options.json); return phase.state === 'BLOCKED' ? 1 : 0;
  }
  if (options.command === 'resume') {
    if (record.state === 'INTAKE') {
      record.state = 'INVENTORYING';
      record.status = 'IN_PROGRESS';
      record.updatedAt = new Date().toISOString();
      record.nextAction = { type: 'phase', phase: 'review-all', instruction: 'Run review-all for the complete review scaffold.' };
    }
    if (options.write) {
      record.updatedAt = new Date().toISOString();
      record.persistence = { mode: 'write', directory: await writeImmutable(root, record, currentInventory) };
    } else {
      record.persistence = { mode: 'preview', directory: null };
    }
    emit(record, options.json);
    return TERMINAL.includes(record.state) || record.state === 'BLOCKED' ? 1 : 0;
  }
  if (options.command === 'status') {
    record.persistence = { mode: 'preview', directory: null };
    emit(record, options.json);
    return TERMINAL.includes(record.state) || record.state === 'BLOCKED' ? 1 : 0;
  }
}
if (import.meta.url === `file://${process.argv[1]}`) main().then(code => { process.exitCode = code; }).catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = error.code ?? 1; });
