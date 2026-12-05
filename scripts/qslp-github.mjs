#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const GH = 'gh';
const TIMEOUT_MS = 30000;
const MAX_BUFFER = 8 * 1024 * 1024;

const fail = (message, code = 1) => { const error = new Error(message); error.code = code; throw error; };
const readText = file => { try { return readFileSync(file, 'utf8'); } catch (error) { fail(`cannot read "${file}": ${error.message}`); } };

function runGh(args) {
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

function parseJson(text, what) {
  try { return { ok: true, value: JSON.parse(text || 'null') }; } catch { return { ok: false, error: `failed to parse ${what} output as JSON` }; }
}

function mapIssue(item) {
  return {
    number: item.number,
    title: item.title,
    state: item.state,
    url: item.url,
    labels: Array.isArray(item.labels) ? item.labels.map(label => (typeof label === 'string' ? label : label.name)) : [],
  };
}

function mapPr(item) {
  return {
    number: item.number,
    title: item.title,
    state: item.state,
    url: item.url,
    head: item.headRefName,
    base: item.baseRefName,
  };
}

function listItems(campaignId, args, mapItem) {
  const result = runGh(args);
  if (!result.success) return { campaignId, items: [], success: false, error: result.error };
  const parsed = parseJson(result.stdout, 'gh list');
  if (!parsed.ok || !Array.isArray(parsed.value)) return { campaignId, items: [], success: false, error: parsed.error ?? 'gh list output was not an array' };
  return { campaignId, items: parsed.value.map(mapItem), success: true, error: null };
}

export function createIssue(campaignId, issuePlan = {}) {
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
  const result = runGh(args);
  if (!result.success) return { campaignId, issueNumber: null, issueUrl: null, state: null, success: false, error: result.error };
  const parsed = parseJson(result.stdout, 'gh issue create');
  if (!parsed.ok) return { campaignId, issueNumber: null, issueUrl: null, state: null, success: false, error: parsed.error };
  const value = parsed.value ?? {};
  return { campaignId, issueNumber: value.number ?? null, issueUrl: value.url ?? null, state: value.state ?? null, success: true, error: null };
}

export function createPR(campaignId, prPlan = {}) {
  const args = [
    'pr', 'create',
    '--title', String(prPlan.title ?? ''),
    '--body', String(prPlan.body ?? ''),
    '--base', String(prPlan.base ?? ''),
    '--head', String(prPlan.head ?? ''),
    '--json', 'number,url,state,title,headRefName,baseRefName',
  ];
  if (prPlan.draft) args.push('--draft');
  const result = runGh(args);
  if (!result.success) return { campaignId, prNumber: null, prUrl: null, state: null, success: false, error: result.error };
  const parsed = parseJson(result.stdout, 'gh pr create');
  if (!parsed.ok) return { campaignId, prNumber: null, prUrl: null, state: null, success: false, error: parsed.error };
  const value = parsed.value ?? {};
  return { campaignId, prNumber: value.number ?? null, prUrl: value.url ?? null, state: value.state ?? null, success: true, error: null };
}

export function createRelease(campaignId, releasePlan = {}) {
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
  const result = runGh(args);
  if (!result.success) return { campaignId, tagName: tag, releaseUrl: null, uploadUrl: null, success: false, error: result.error };
  const parsed = parseJson(result.stdout, 'gh release create');
  if (!parsed.ok) return { campaignId, tagName: tag, releaseUrl: null, uploadUrl: null, success: false, error: parsed.error };
  const value = parsed.value ?? {};
  return { campaignId, tagName: value.tagName ?? tag, releaseUrl: value.url ?? null, uploadUrl: value.uploadUrl ?? null, success: true, error: null };
}

export function mergePR(campaignId, prNumber, mergeMethod) {
  const number = Number(prNumber) || null;
  if (!['merge', 'squash', 'rebase'].includes(mergeMethod)) {
    return { campaignId, prNumber: number, merged: false, success: false, error: 'mergeMethod must be merge, squash, or rebase' };
  }
  const result = runGh(['pr', 'merge', String(prNumber), `--${mergeMethod}`, '--auto']);
  return { campaignId, prNumber: number, merged: result.success, success: result.success, error: result.error ?? null };
}

export function listOpenIssues(campaignId, options = {}) {
  const args = ['issue', 'list', '--state', String(options.state ?? 'open'), '--json', 'number,title,state,url,labels'];
  for (const label of options.labels ?? []) args.push('--label', String(label));
  return listItems(campaignId, args, mapIssue);
}

export function listOpenPRs(campaignId, options = {}) {
  const args = ['pr', 'list', '--state', String(options.state ?? 'open'), '--json', 'number,title,state,url,headRefName,baseRefName'];
  for (const label of options.labels ?? []) args.push('--label', String(label));
  if (options.base) args.push('--base', String(options.base));
  return listItems(campaignId, args, mapPr);
}

function parseCli(argv) {
  const command = argv[0];
  const rest = argv.slice(1);
  const result = { command };
  let i = 0;
  while (i < rest.length) {
    const token = rest[i];
    const take = () => { const next = rest[++i]; if (next === undefined) fail(`option "${token}" requires a value`); return next; };
    switch (token) {
      case '--body': result.bodyFile = take(); break;
      case '--notes': result.notesFile = take(); break;
      case '--label': (result.labels ??= []).push(take()); break;
      case '--assignee': (result.assignees ??= []).push(take()); break;
      case '--project': (result.projects ??= []).push(take()); break;
      case '--milestone': result.milestone = take(); break;
      case '--base': result.base = take(); break;
      case '--head': result.head = take(); break;
      case '--target': result.target = take(); break;
      case '--name': result.name = take(); break;
      case '--method': result.method = take(); break;
      case '--state': result.state = take(); break;
      case '--draft': result.draft = true; break;
      case '--prerelease': result.prerelease = true; break;
      case '--auto': result.auto = true; break;
      default:
        if (token.startsWith('--')) fail(`unknown option "${token}"`);
        if (result.positional === undefined) result.positional = token;
        else fail(`unexpected argument "${token}"`);
    }
    i += 1;
  }
  return result;
}

function main(argv) {
  const parsed = parseCli(argv);
  let result;
  switch (parsed.command) {
    case 'issue':
      result = createIssue('cli', {
        title: parsed.positional,
        body: readText(parsed.bodyFile),
        labels: parsed.labels,
        assignees: parsed.assignees,
        milestone: parsed.milestone,
        projects: parsed.projects,
      });
      break;
    case 'pr':
      result = createPR('cli', {
        title: parsed.positional,
        body: readText(parsed.bodyFile),
        base: parsed.base,
        head: parsed.head,
        draft: Boolean(parsed.draft),
      });
      break;
    case 'release':
      result = createRelease('cli', {
        tagName: parsed.positional,
        targetCommitish: parsed.target,
        name: parsed.name,
        body: readText(parsed.notesFile),
        draft: Boolean(parsed.draft),
        prerelease: Boolean(parsed.prerelease),
      });
      break;
    case 'merge':
      result = mergePR('cli', parsed.positional, parsed.method);
      break;
    case 'list-issues':
      result = listOpenIssues('cli', { state: parsed.state, labels: parsed.labels });
      break;
    case 'list-prs':
      result = listOpenPRs('cli', { state: parsed.state, labels: parsed.labels, base: parsed.base });
      break;
    default:
      fail(`unknown command "${parsed.command}"`);
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

const CLI_ENTRY = path.resolve(new URL(import.meta.url).pathname);
if (process.argv[1] && path.resolve(process.argv[1]) === CLI_ENTRY) {
  try { main(process.argv.slice(2)); } catch (error) { process.stderr.write(`${error.message}\n`); process.exit(error.code ?? 1); }
}
