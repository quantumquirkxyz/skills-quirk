#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { assertValidArtifact } from './qslp-artifact-validator.mjs';

const PROTOCOL = 'QSLP';
const VERSION = '1.0';
const ARTIFACT = 'research-dossier';
const MAX_OUTPUT = 12 * 1024 * 1024;

const STATUS = ['DRAFT','IN_PROGRESS','READY','APPROVED','BLOCKED','FAILED','STALE','ABORTED','COMPLETE','SUPERSEDED','EXPIRED','ROLLED_BACK','OUTCOME_UNKNOWN','VALIDATION_FAILED'];
const STATES = ['RECEIVED','INVENTORYING','REVIEWING','RESEARCHING','PRIORITIZING','ISSUE_SLICING','DEPENDENCY_WAVES','IMPLEMENTING','VALIDATING','VERSIONING','RELEASE_READY','PUBLISHING','POST_RELEASE_VERIFYING','COMPLETED','BLOCKED','STALE','VALIDATION_FAILED','OUTCOME_UNKNOWN','ROLLED_BACK','ABORTED'];
const DECISIONS = ['adopt','improve','defer','reject','investigate','no-change','blocked'];
const GRADES = ['primary','secondary','tertiary','rejected'];

const SOCIAL = ['twitter.com','x.com','reddit.com','instagram.com','linkedin.com'];
const ARTICLE = ['medium.com','substack.com','dev.to','hashnode.com'];

const ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;

const fail = (message, code = 2) => { const error = new Error(message); error.code = code; throw error; };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha = value => createHash('sha256').update(value).digest('hex');
const digest = value => `sha256:${sha(value)}`;
const outJson = value => `${JSON.stringify(value, null, 2)}\n`;
const now = () => new Date().toISOString();

const endsWithHost = (host, target) => host === target || host.endsWith(`.${target}`);

// Validate a URL: http/https only, no userinfo credentials.
function parseUrl(raw) {
  if (typeof raw !== 'string' || raw.trim().length === 0) fail(`invalid URL: ${String(raw)}`);
  let url;
  try { url = new URL(raw.trim()); } catch { fail(`invalid URL: ${raw}`); }
  if (!['http:','https:'].includes(url.protocol)) fail(`URL must use http or https: ${raw}`);
  if (url.username || url.password) fail(`URL must not contain credentials: ${raw}`);
  return url;
}

// Strip query string and fragment (privacy): keep scheme + host + port + path.
function stripUrl(url) {
  const pathname = url.pathname === '' ? '/' : url.pathname;
  return `${url.origin}${pathname}`;
}

function classify(url) {
  const host = url.hostname.toLowerCase();
  const pathname = url.pathname;
  const pr = /(^|\/)(issues|pull|merge_requests)(\/|$)/.test(pathname);

  if (SOCIAL.some(target => endsWithHost(host, target))) return { family: 'social', grade: 'tertiary' };
  if (endsWithHost(host, 'w3.org')) return { family: 'official', grade: 'tertiary' };
  if (host.startsWith('rfc-') && host.endsWith('.org')) return { family: 'official', grade: 'tertiary' };
  if (host.endsWith('.dev') || host.endsWith('.io')) return { family: 'official', grade: 'tertiary' };
  if (host.startsWith('docs.') && host.endsWith('.com')) return { family: 'official', grade: 'tertiary' };
  if (endsWithHost(host, 'github.com') || endsWithHost(host, 'gitlab.com')) {
    return { family: pr ? 'issue/pr' : 'repository', grade: 'tertiary' };
  }
  if (ARTICLE.some(target => endsWithHost(host, target))) return { family: 'article', grade: 'tertiary' };
  return { family: 'other', grade: 'tertiary' };
}

function buildArtifact(campaignId, prepared) {
  const stamp = now();
  const sources = prepared.map(({ locator, url }) => {
    const { family, grade } = classify(url);
    return {
      sourceId: `source-${sha(locator).slice(0, 12)}`,
      locator,
      family,
      grade,
      retrievedAt: stamp,
      digest: digest(locator),
      evidenceRefs: []
    };
  });

  const limitations = [
    'All sources are lead-only; quality unassessed (web research requires independent verification).',
    'Corroboration needed; corroboration table is empty until multiple sources agree.',
    'Adoption decision is pending (investigate) pending evidence.',
    'Non-adoption rationale is empty.',
    'No remote content was fetched; classification is hostname-based only.',
    'Query strings and fragments were stripped from persisted locators for privacy.'
  ];

  const payload = {
    question: `Web research for campaign ${campaignId}: assess ${sources.length} lead-only source(s) for corroboration and adoption.`,
    decisionFrame: 'Lead-only sources; quality unassessed; corroboration needed; adoption pending pending independent evidence.',
    scope: { kind: 'all-skills', skillIds: [campaignId], scopeDigest: digest(JSON.stringify({ kind: 'all-skills', skillIds: [campaignId] })) },
    timeWindow: { from: stamp, to: stamp },
    researcher: 'host-adapter',
    searchLog: sources.map(source => ({ query: source.locator, searchedAt: source.retrievedAt, sourceFamilies: [source.family] })),
    sources,
    synthesis: 'Corroboration table: empty (requires multiple sources). Trend candidates: none identified from lead-only hostnames alone. Non-adoption rationale: empty. Adoption pending pending evidence.',
    contradictions: [],
    adoptionDecision: 'investigate',
    acceptanceImpact: [],
    evidence: [],
    limitations
  };

  const fixedPoint = {
    repository: 'skills-quirk',
    repositoryRevision: null,
    workingTreeDigest: digest(campaignId),
    inputs: [],
    toolProfile: 'scripts/qslp-research.mjs',
    policyDigest: digest('default'),
    capturedAt: stamp,
    environment: {},
    adapter: null
  };

  const artifactId = `${ARTIFACT}-${sha(`${campaignId}:${ARTIFACT}:${stamp}`).slice(0, 20)}`;
  return {
    schemaVersion: VERSION,
    protocol: PROTOCOL,
    artifactType: ARTIFACT,
    artifactId,
    traceId: `trace-${sha(campaignId).slice(0, 20)}`,
    campaignId,
    operationId: campaignId,
    attemptId: null,
    effectId: null,
    status: 'DRAFT',
    state: 'RESEARCHING',
    complete: false,
    fixedPoint,
    provenance: {
      parentIds: [],
      sourceRefs: sources.map(source => source.locator),
      generatedFrom: ['scripts/qslp-research.mjs'],
      evidenceIds: []
    },
    policy: {},
    approvals: [],
    checks: [],
    evidence: [],
    limitations,
    blockers: [],
    nextAction: null,
    noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true },
    producer: 'scripts/qslp-research.mjs',
    owner: 'host-adapter',
    nextConsumer: null,
    sourceArtifacts: [],
    sourceDigests: {},
    createdAt: stamp,
    updatedAt: stamp,
    expiresAt: null,
    payload
  };
}

export function researchArtifact(campaignId, sources, write) {
  if (!ID.test(campaignId)) fail(`invalid campaignId: ${campaignId}`);
  const prepared = sources.map(raw => {
    const url = parseUrl(raw);
    return { url, locator: stripUrl(url) };
  });
  const artifact = validateArtifact(buildArtifact(campaignId, prepared));
  return assertValidArtifact(artifact, { readOnly: false });
}

function validateArtifact(record) {
  if (!isObject(record) || record.schemaVersion !== VERSION || record.protocol !== PROTOCOL) fail('artifact validation failed: invalid envelope', 1);
  if (!STATUS.includes(record.status) || !STATES.includes(record.state)) fail(`artifact validation failed: invalid status/state ${record.status}/${record.state}`, 1);
  if (record.artifactType !== ARTIFACT) fail(`artifact validation failed: unsupported artifactType ${record.artifactType}`, 1);
  const envelopeFields = ['schemaVersion','protocol','artifactType','artifactId','traceId','campaignId','operationId','attemptId','effectId','status','state','complete','fixedPoint','provenance','policy','approvals','checks','evidence','limitations','blockers','nextAction','noFalsePass','producer','owner','nextConsumer','sourceArtifacts','sourceDigests','createdAt','updatedAt','expiresAt','payload'];
  for (const field of envelopeFields) if (!(field in record)) fail(`artifact validation failed: missing envelope field ${field}`, 1);
  if (!record.fixedPoint?.workingTreeDigest || !record.fixedPoint?.policyDigest || !record.fixedPoint?.capturedAt) fail('artifact validation failed: incomplete fixed point', 1);
  if (!record.provenance?.parentIds || !record.provenance?.sourceRefs || !record.provenance?.generatedFrom || !record.provenance?.evidenceIds) fail('artifact validation failed: incomplete provenance', 1);
  const required = ['question','decisionFrame','scope','timeWindow','researcher','searchLog','sources','synthesis','contradictions','adoptionDecision','acceptanceImpact','evidence','limitations'];
  for (const field of required) if (!(field in record.payload)) fail(`artifact validation failed: ${ARTIFACT} missing payload.${field}`, 1);
  if (!ID.test(record.payload.researcher)) fail('artifact validation failed: invalid researcher id', 1);
  if (!DECISIONS.includes(record.payload.adoptionDecision)) fail(`artifact validation failed: invalid adoptionDecision ${record.payload.adoptionDecision}`, 1);
  if (!isObject(record.payload.scope) || !Array.isArray(record.payload.scope.skillIds) || record.payload.scope.skillIds.length === 0) fail('artifact validation failed: invalid scope', 1);
  for (const skillId of record.payload.scope.skillIds) if (!ID.test(skillId)) fail(`artifact validation failed: invalid scope skillId ${skillId}`, 1);
  if (!isObject(record.payload.timeWindow) || typeof record.payload.timeWindow.from !== 'string' || typeof record.payload.timeWindow.to !== 'string') fail('artifact validation failed: invalid timeWindow', 1);
  if (!Array.isArray(record.payload.searchLog)) fail('artifact validation failed: searchLog must be an array', 1);
  for (const entry of record.payload.searchLog) {
    if (typeof entry.query !== 'string' || entry.query.length === 0) fail('artifact validation failed: invalid searchLog query', 1);
    if (typeof entry.searchedAt !== 'string') fail('artifact validation failed: invalid searchLog searchedAt', 1);
    if (!Array.isArray(entry.sourceFamilies) || entry.sourceFamilies.some(family => typeof family !== 'string' || family.length === 0)) fail('artifact validation failed: invalid searchLog sourceFamilies', 1);
  }
  if (!Array.isArray(record.payload.sources)) fail('artifact validation failed: sources must be an array', 1);
  const sourceFields = ['sourceId','locator','family','grade','retrievedAt','digest','evidenceRefs'];
  for (const source of record.payload.sources) {
    for (const field of sourceFields) if (!(field in source)) fail(`artifact validation failed: missing source field ${field}`, 1);
    if (typeof source.locator !== 'string' || source.locator.length === 0) fail('artifact validation failed: invalid source locator', 1);
    if (!GRADES.includes(source.grade)) fail(`artifact validation failed: invalid source grade ${source.grade}`, 1);
    if (!Array.isArray(source.evidenceRefs)) fail('artifact validation failed: invalid source evidenceRefs', 1);
  }
  if (!Array.isArray(record.payload.contradictions) || !Array.isArray(record.payload.acceptanceImpact) || !Array.isArray(record.payload.evidence) || !Array.isArray(record.payload.limitations)) fail('artifact validation failed: invalid payload arrays', 1);
  if (typeof record.payload.synthesis !== 'string' || record.payload.synthesis.length === 0) fail('artifact validation failed: invalid synthesis', 1);
  if (typeof record.payload.question !== 'string' || record.payload.question.length === 0) fail('artifact validation failed: invalid question', 1);
  if (typeof record.payload.decisionFrame !== 'string' || record.payload.decisionFrame.length === 0) fail('artifact validation failed: invalid decisionFrame', 1);
  return record;
}

function parseArgs(argv) {
  const campaignId = argv[0];
  if (!campaignId || campaignId.startsWith('--')) fail('missing campaignId');
  if (!ID.test(campaignId)) fail(`invalid campaignId: ${campaignId}`);
  const sources = [];
  let inputFile = null;
  let asJson = false;
  let write = false;
  let i = 1;
  while (i < argv.length) {
    const a = argv[i];
    if (a === '--source') sources.push(argv[++i]);
    else if (a === '--input-file') inputFile = argv[++i];
    else if (a === '--json') asJson = true;
    else if (a === '--write') write = true;
    else fail(`unknown argument: ${a}`);
    i += 1;
  }
  return { campaignId, sources, inputFile, asJson, write };
}

async function readInputFile(inputFile) {
  const text = await fs.readFile(inputFile, 'utf8');
  let parsed;
  try { parsed = JSON.parse(text); } catch { fail(`invalid input file JSON: ${inputFile}`); }
  const urls = [];
  if (Array.isArray(parsed)) urls.push(...parsed);
  else if (isObject(parsed) && Array.isArray(parsed.sources)) urls.push(...parsed.sources);
  else if (isObject(parsed) && Array.isArray(parsed.urls)) urls.push(...parsed.urls);
  else fail('input file must contain a JSON array of URLs or an object with sources/urls');
  return urls;
}

async function main(argv) {
  const { campaignId, sources: raw, inputFile, asJson, write } = parseArgs(argv);
  let urls = [...raw];
  if (inputFile) urls.push(...await readInputFile(inputFile));
  if (urls.length === 0) fail('no sources provided; pass --source URL or --input-file path.json');

  const prepared = urls.map(raw => {
    const url = parseUrl(raw);
    return { url, locator: stripUrl(url) };
  });

  const artifact = validateArtifact(buildArtifact(campaignId, prepared));
  assertValidArtifact(artifact, { readOnly: false });

  if (asJson) process.stdout.write(outJson(artifact));
  else process.stdout.write(`QSLP research-dossier ${campaignId}\n${prepared.length} source(s), adoption: ${artifact.payload.adoptionDecision}\n`);

  if (write) {
    const dir = path.join('artifacts', 'qslp', campaignId);
    await fs.mkdir(dir, { recursive: true });
    try { await fs.writeFile(path.join(dir, 'research-dossier.json'), outJson(artifact), { flag: 'wx' }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
}

if (process.argv[1] && process.argv[1].endsWith('qslp-research.mjs')) {
  main(process.argv.slice(2)).catch(error => { console.error(String(error.message ?? error)); process.exit(error.code ?? 1); });
}
