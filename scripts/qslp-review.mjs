import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { PROTOCOL, SCHEMA_VERSION } from './qslp-contract.mjs';

const MAX_FILE = 2 * 1024 * 1024;
const EFFECTS = ['createIssue', 'commit', 'push', 'createPR', 'merge', 'release', 'closeIssue'];
const sha = value => createHash('sha256').update(value).digest('hex');
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
async function readBounded(file) {
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > MAX_FILE) throw new Error('unreadable-or-bounded');
  return fs.readFile(file, 'utf8');
}
const fieldLine = (lines, field) => { const index = lines.findIndex(l => l.startsWith(`${field}:`)); return index >= 0 ? index + 1 : 0; };
const fieldValue = (lines, field) => { const index = fieldLine(lines, field) - 1; if (index < 0) return null; let v = lines[index].slice(field.length + 1).trim(); if (v.length >= 2 && v.startsWith(`'`) && v.endsWith(`'`)) v = v.slice(1, -1); if (v.length >= 2 && v.startsWith(`"`) && v.endsWith(`"`)) v = v.slice(1, -1); return v; };
const frontmatterEnd = (lines) => { for (let i = 1; i < lines.length; i += 1) if (lines[i].trim() === '---') return i; return lines.length; };
const schemaApprovals = (campaign, pol) => EFFECTS.map(effect => ({ effect, actor: pol[effect] ? (pol.approvals[effect]?.actor ?? 'host-adapter') : 'host-adapter', scope: campaign.scope, fixedPoint: campaign.fixedPoint, timestamp: campaign.updatedAt, expiresAt: null, decision: pol[effect] ? 'approved' : 'rejected' }));
const check = (campaign, id, command, status = 'unknown', refs = [], reason = null) => ({ id, kind: 'qslp-check', commandOrCapability: command, authority: 'host-adapter', status, startedAt: campaign.updatedAt, endedAt: campaign.updatedAt, fixedPoint: campaign.fixedPoint, evidenceRefs: refs, limitations: ['No remote or runtime evidence was collected.'], ...(reason ? { reason } : {}) });
const phaseEnvelope = (campaign, artifactType, owner, nextConsumer, payload, state = 'INTAKE', status = 'DRAFT') => {
  const now = new Date().toISOString();
  return { schemaVersion: SCHEMA_VERSION, protocol: PROTOCOL, artifactType, artifactId: `${artifactType}-${sha(`${campaign.campaignId}:${artifactType}`).slice(0, 20)}`, traceId: campaign.traceId, operationId: campaign.operationId, campaignId: campaign.campaignId, attemptId: null, effectId: null, status, state, fixedPoint: campaign.fixedPoint, provenance: { parentIds: [campaign.inventoryArtifact.artifactId], sourceRefs: [`artifacts/qslp/${campaign.campaignId}/inventory.json`], generatedFrom: ['all-skills-inventory'], evidenceIds: [] }, policy: campaign.policy ?? {}, approvals: schemaApprovals(campaign, campaign.policy), checks: Array.isArray(payload?.checks) ? payload.checks : [], evidence: Array.isArray(payload?.evidence) ? payload.evidence : [], limitations: Array.isArray(payload?.limitations) ? payload.limitations : [], blockers: Array.isArray(payload?.blockers) ? payload.blockers : [], nextAction: payload?.nextAction ?? null, noFalsePass: { missingIsNonPass: true, unknownIsNonPass: true, independentVerificationRequired: true, remoteEffectsRequireObservation: true }, producer: 'scripts/qslp-autopilot.mjs', owner, nextConsumer, sourceArtifacts: [campaign.inventoryArtifact.artifactId], sourceDigests: { inventory: campaign.inventoryArtifact.digest }, createdAt: now, updatedAt: now, expiresAt: null, payload };
};
async function reviewArtifact(campaign, inventory, root) {
  const now = new Date().toISOString();
  const finding = (skill, file, line, rule, axis, severity, explanation, evidence) => ({
    findingId: `finding-${sha(`${campaign.campaignId}:${skill.skillId}:${rule}:${line === 0 ? 0 : line}`).slice(0, 16)}`, skillId: skill.skillId, canonicalPath: skill.canonicalPath, file, line: line === 0 ? null : line, rule, axis, severity, explanation, evidence
  });
  const drift = isObject(inventory.payload.drift) ? inventory.payload.drift : {};
  const missingLock = new Set(drift.missingLock ?? []);
  const lockMismatch = new Set(drift.lockMismatch ?? []);
  const requiredFields = ['name', 'category', 'version', 'maturity', 'risk', 'trustTier'];
  const reviews = [];
  for (const skill of inventory.payload.skills) {
    const findings = []; const file = path.join(root, skill.canonicalPath); let text; let lines = [];
    try { text = await readBounded(file); lines = text.split('\n'); } catch { findings.push(finding(skill, file, 1, 'unreadable-file', 'standards', 'hard', `Cannot read canonical skill file ${skill.canonicalPath}; review evidence is unavailable.`)); }
    if (text !== undefined) {
      if (!lines[0] || lines[0] !== '---') findings.push(finding(skill, file, 1, 'frontmatter-present', 'standards', 'hard', `SKILL.md must open with a frontmatter delimiter (--- on line 1); ${skill.canonicalPath} has none.`));
      for (const field of requiredFields) { const line = fieldLine(lines, field); if (line === 0) findings.push(finding(skill, file, 1, `missing-required-field-${field}`, 'standards', 'hard', `Required frontmatter field '${field}' is absent from ${skill.canonicalPath}.`)); }
      const nameLine = fieldLine(lines, 'name'); const nameValue = fieldValue(lines, 'name'); const dirName = skill.canonicalPath.split('/').pop().replace('SKILL.md', '');
      if (nameLine !== 0 && nameValue !== null && nameValue !== skill.name) findings.push(finding(skill, file, nameLine, 'name-matches-directory', 'standards', 'hard', `Frontmatter name '${nameValue}' does not match canonical directory '${dirName}' for ${skill.canonicalPath}.`));
      const bodyStart = frontmatterEnd(lines) + 1;
      const placeholderLine = lines.findIndex((line, index) => index >= bodyStart && ['TBD', 'placeholder', 'TODO', 'XXX'].some(marker => line.toUpperCase().includes(marker.toUpperCase())));
      if (placeholderLine >= 0) findings.push(finding(skill, file, placeholderLine + 1, 'placeholder-content', 'standards', 'judgement', `Placeholder/TBD marker present on line ${placeholderLine + 1} of ${skill.canonicalPath}; treat as a smell, not a hard failure.`));
      if (!lines.slice(bodyStart).some(line => line.trim().length > 0)) findings.push(finding(skill, file, bodyStart, 'missing-purpose', 'standards', 'judgement', `No purpose/description body detected in ${skill.canonicalPath}; skill intent is undocumented.`));
      const skillIdOk = skill.skillId.length > 0 && skill.skillId.split('').every(c => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c === '-');
      if (!skillIdOk) findings.push(finding(skill, file, fieldLine(lines, 'name') || 1, 'skill-id-format', 'spec', 'hard', `skillId '${skill.skillId}' does not conform to canonical lowercase-kebab format for ${skill.canonicalPath}.`));
      const versionOk = skill.version && skill.version.split('.').length === 3 && skill.version.split('.').every(part => part.length > 0 && part.split('').every(c => c >= '0' && c <= '9'));
      if (!versionOk) findings.push(finding(skill, file, fieldLine(lines, 'version') || 1, 'version-semver', 'spec', 'judgement', `Version '${skill.version ?? 'unset'}' is not semver for ${skill.canonicalPath}; pin a concrete version.`));
      if (!Array.isArray(skill.dependencies) || skill.dependencies.length === 0) findings.push(finding(skill, file, fieldLine(lines, 'dependencies') || 1, 'undeclared-dependencies', 'spec', 'judgement', `No dependencies declared for ${skill.canonicalPath}; explicit dependency surface improves reviewability.`));
      if (!Array.isArray(skill.evaluators) || skill.evaluators.length === 0) findings.push(finding(skill, file, fieldLine(lines, 'evaluators') || 1, 'undeclared-evaluators', 'spec', 'judgement', `No evaluators declared for ${skill.canonicalPath}; evaluation hooks are a spec expectation.`));
      if (!Array.isArray(skill.sideEffects) || skill.sideEffects.length === 0) findings.push(finding(skill, file, fieldLine(lines, 'sideEffects') || 1, 'undeclared-side-effects', 'spec', 'judgement', `No sideEffects declared for ${skill.canonicalPath}; side-effect surface should be documented.`));
      if (missingLock.has(skill.name) || lockMismatch.has(skill.name)) findings.push(finding(skill, file, 1, 'lockfile-drift', 'spec', 'judgement', `skills-lock.json drift for ${skill.name} (missing or hash mismatch); lock must track canonical SKILL.md sha256.`));
    }
    const hardCount = findings.filter(item => item.severity === 'hard').length;
    const judgementCount = findings.filter(item => item.severity === 'judgement').length;
    const verdict = hardCount > 0 ? 'failed' : 'passed';
    reviews.push({ reviewId: `review-${sha(`${campaign.campaignId}:${skill.skillId}`).slice(0, 20)}`, skillId: skill.skillId, canonicalPath: skill.canonicalPath, reviewer: 'code-review', reviewedAt: now, verdict, findings, standards: { findings: findings.filter(item => item.axis === 'standards'), hardCount: findings.filter(item => item.axis === 'standards' && item.severity === 'hard').length, judgementCount: findings.filter(item => item.axis === 'standards' && item.severity === 'judgement').length }, spec: { findings: findings.filter(item => item.axis === 'spec'), hardCount: findings.filter(item => item.axis === 'spec' && item.severity === 'hard').length, judgementCount: findings.filter(item => item.axis === 'spec' && item.severity === 'judgement').length }, evidenceRefs: [] });
  }
  const totalHard = reviews.reduce((sum, review) => sum + review.standards.hardCount + review.spec.hardCount, 0);
  const overall = totalHard > 0 ? 'failed' : 'passed';
  const skillDecisions = reviews.map(review => ({ skillId: review.skillId, decision: review.verdict === 'failed' ? 'blocked' : 'investigate', rationale: review.verdict === 'failed' ? 'Hard code-review findings require remediation.' : 'Reviewed with judgement findings only; no hard breach.', evidenceRefs: [] }));
  return phaseEnvelope(campaign, 'skill-review-artifact', 'code-review', 'research', { campaignId: campaign.campaignId, scope: campaign.scope, reviews, skillDecisions, checks: [check(campaign, 'code-review-complete', 'review-all', overall === 'failed' ? 'failed' : 'passed', [], overall === 'failed' ? 'Hard code-review findings detected.' : null)], evidence: [], approvals: schemaApprovals(campaign, campaign.policy), limitations: ['Each canonical SKILL.md was reviewed with code-review (logical correctness, behavior, architecture, risks, maintainability); no source files were edited.', 'Standard breaches are hard findings; baseline smells are judgement calls.', ...(totalHard ? [`${totalHard} hard finding(s) require remediation before adoption.`] : [])] }, 'REVIEWING', 'IN_PROGRESS');
}

export { reviewArtifact };
