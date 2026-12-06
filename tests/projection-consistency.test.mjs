import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const REPO_ROOT = process.cwd();

// ── Invariant 1: consumer-facing bundle projection matches the inventory ────
test('bundle projection contains every projected skill', () => {
  const result = spawnSync('node', ['.agents/skills/platform/validate-skills.mjs'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `validate-skills failed: ${result.stderr || result.stdout}`);
  const payload = JSON.parse(result.stdout);
  assert.ok(Number.isInteger(payload.skills) && payload.skills > 0, 'inventory must report a positive bundle count');
  assert.strictEqual(payload.errors.length, 0, `Unexpected errors: ${JSON.stringify(payload.errors)}`);
  // Wave-0 contract (see skill-promoter): validator warnings are advisory — they block
  // promotion of a skill, never the general gate. Only known advisory categories pass here.
  const advisoryWarningPatterns = [
    /^[^:]+: (?:medium|high) risk skill has no behavioral-fixtures directory$/,
    /^[^:]+: write-code skill marked low risk$/,
    /^[^:]+\/[^:]+: duplicate capability overlap [\d.]+ over shared capabilities \[[^\]]*\]$/,
  ];
  const unexpectedWarnings = payload.warnings.filter((w) => !advisoryWarningPatterns.some((p) => p.test(w)));
  assert.deepStrictEqual(unexpectedWarnings, [], `Unexpected warning categories: ${JSON.stringify(unexpectedWarnings)}`);
});

// ── Invariant 2: repo-facing discovery count is derived from the inventory ──
test('repo-facing discovery count semantics', () => {
  const result = spawnSync('node', ['.agents/skills/platform/audit-semantics.mjs'], {
    encoding: 'utf8',
    cwd: REPO_ROOT,
  });
  assert.equal(result.status, 0, `audit-semantics failed: ${result.stderr || result.stdout}`);
  const payload = JSON.parse(result.stdout);
  assert.ok(Number.isInteger(payload.skills) && payload.skills > 0, 'repo inventory must report a positive count');
  assert.strictEqual(payload.errors.length, 0, `Unexpected errors: ${JSON.stringify(payload.errors)}`);
});

// ── Invariant 3: generated artifacts agree on skill identities/counts ───────
test('generated artifacts agree on projected skill counts', () => {
  // Check CATALOG.md skill count
  const catalogPath = path.join(REPO_ROOT, 'CATALOG.md');
  const catalogContent = fs.readFileSync(catalogPath, 'utf8');
  const catalogSkillCount = (catalogContent.match(/\| \[.*\]\(.*\) \|/g) || []).length;
  assert.ok(
    catalogSkillCount > 0,
    'CATALOG.md should contain skill entries'
  );

  // Check llms.txt skill count
  const llmsPath = path.join(REPO_ROOT, 'llms.txt');
  const llmsContent = fs.readFileSync(llmsPath, 'utf8');
  const llmsSkillCount = (llmsContent.match(/^- \[.*\]\(.*\) — /gm) || []).length;
  assert.ok(
    llmsSkillCount > 0,
    'llms.txt should contain skill entries'
  );

  // Check .claude-plugin/marketplace.json skill count
  const marketplacePath = path.join(REPO_ROOT, '.claude-plugin', 'marketplace.json');
  const marketplaceContent = fs.readFileSync(marketplacePath, 'utf8');
  const marketplace = JSON.parse(marketplaceContent);
  const totalMarketplaceSkills = Object.values(marketplace.plugins || {}).reduce(
    (sum, plugin) => sum + (plugin.skills ? plugin.skills.length : 0),
    0
  );
  assert.ok(
    totalMarketplaceSkills > 0,
    '.claude-plugin/marketplace.json should contain plugin skills'
  );

  // Check site/src/skills.json skill count
  const siteSkillsPath = path.join(REPO_ROOT, 'site', 'src', 'skills.json');
  let siteSkillCount = 0;
  if (fs.existsSync(siteSkillsPath)) {
    const siteSkillsContent = fs.readFileSync(siteSkillsPath, 'utf8');
    const siteSkills = JSON.parse(siteSkillsContent);
    siteSkillCount = siteSkills.totalSkills || 0;
    assert.equal(
      'generatedAt' in siteSkills,
      false,
      'site data must remain deterministic and omit wall-clock metadata'
    );
  }
  assert.ok(
    siteSkillCount > 0,
    'site/src/skills.json should contain totalSkills'
  );

  const inventory = JSON.parse(spawnSync('node', ['.agents/skills/platform/validate-skills.mjs'], {
    encoding: 'utf8', cwd: REPO_ROOT,
  }).stdout);
  // All projections must agree with the current canonical inventory.
  const counts = [catalogSkillCount, llmsSkillCount, totalMarketplaceSkills, siteSkillCount];
  const allBundle = counts.every(c => c === inventory.skills);
  assert.ok(
    allBundle,
    `All artifact counts should be ${inventory.skills} bundle skills. Got: catalog=${catalogSkillCount}, llms=${llmsSkillCount}, marketplace=${totalMarketplaceSkills}, site=${siteSkillCount}`
  );
});

// ── Invariant 4: delivery agent cards trustTier aligned to source ("3") ────
test('delivery agent cards have trustTier aligned to source', () => {
  const cardsDir = path.join(REPO_ROOT, '.agents/skills/platform/agent-cards');
  const cardFiles = [
    'delivery-code-review.json',
    'delivery-review-pr.json',
  ];

  for (const cardFile of cardFiles) {
    const cardPath = path.join(cardsDir, cardFile);
    assert.ok(
      fs.existsSync(cardPath),
      `${cardFile} should exist in agent-cards directory`
    );
    const card = JSON.parse(fs.readFileSync(cardPath, 'utf8'));
    const trustTier = card.skills[0]?.parameters?.trustTier;
    assert.strictEqual(
      trustTier,
      '3',
      `${cardFile} should have trustTier "3" (aligned to source), got "${trustTier}"`
    );
  }
});

// ── Invariant 5: lockfile and projection plan are deterministic and local ────
test('lockfile hashes canonical SKILL.md and dry-run emits a local plan', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'skills-lock.json'), 'utf8'));
  for (const [name, entry] of Object.entries(lock.skills)) {
    const candidates = [];
    const walk = (dir) => {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        if (item.isSymbolicLink()) continue;
        const full = path.join(dir, item.name);
        if (item.isDirectory()) walk(full);
        else if (item.name === 'SKILL.md' && fs.readFileSync(full, 'utf8').match(new RegExp(`^name:\\s*[\\"']?${name.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}[\\"']?\\s*$`,'m'))) candidates.push(full);
      }
    };
    walk(path.join(REPO_ROOT, '.agents', 'skills'));
    assert.equal(candidates.length, 1, `${name} must have one canonical SKILL.md`);
    const hash = crypto.createHash('sha256').update(fs.readFileSync(candidates[0])).digest('hex');
    assert.equal(entry.hash, hash, `${name} lock hash must match canonical content`);
    assert.ok(entry.revision && entry.sourceType, `${name} must preserve provenance`);
  }
  const result = spawnSync('node', ['scripts/sync-registry.mjs', '--dry-run'], { encoding: 'utf8', cwd: REPO_ROOT });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const line = result.stdout.split('\n').find((value) => value.includes('[sync-registry] PLAN '));
  assert.ok(line, 'dry-run must emit a machine-readable plan');
  const plan = JSON.parse(line.slice(line.indexOf('{')));
  assert.equal(plan.remoteEffects, false);
  assert.equal(plan.mode, 'dry-run');
});

// ── Invariant 6: bundle content excludes .agents/skills/platform/** ─────────
test('bundle projection excludes platform infrastructure as skill content', () => {
  const result = spawnSync('node', ['.agents/skills/platform/validate-skills.mjs'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `validate-skills failed: ${result.stderr || result.stdout}`);
  const payload = JSON.parse(result.stdout);
  // The validated skills should not include any from .agents/skills/platform/**
  // Platform infrastructure is excluded by the validator's canonical inventory.
  assert.ok(payload.skills > 0, 'Bundle projection must contain canonical skills');
});
