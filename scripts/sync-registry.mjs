#!/usr/bin/env node
// sync-bundle.mjs improved - generates registry projections from registry.yaml
// Usage: node scripts/sync-registry.mjs [--write]

import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFrontmatter, parseYaml } from './lib/config-parser.mjs';
import { buildLockfilePlan, writeLockfilePlan } from './sync-lockfile.mjs';

const repoRoot = process.cwd();
const registryPath = path.join(repoRoot, 'registry.yaml');
const claudePluginDir = path.join(repoRoot, '.claude-plugin');
const claudeSkillsDir = path.join(repoRoot, '.claude', 'skills');
const docsDir = path.join(repoRoot, 'docs');
const agentsSkillsDir = path.join(repoRoot, '.agents', 'skills');

const write = process.argv.includes('--write');
const dryRun = !write;

async function exists(p) { try { await fs.access(p); return true; } catch { return false; } }

async function createAgentStandardAliases(skills) {
  const names = new Set();
  let changed = 0;
  for (const skill of skills) {
    if (names.has(skill.name)) throw new Error(`duplicate flat skill name cannot be exposed to generic agents: ${skill.name}`);
    names.add(skill.name);
    const domain = skill.path.split(path.sep)[2];
    const directPath = path.join(agentsSkillsDir, skill.name);
    let direct;
    try { direct = await fs.lstat(directPath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const aliasName = direct && !direct.isSymbolicLink() ? `${domain}-${skill.name}` : skill.name;
    const linkPath = path.join(agentsSkillsDir, aliasName);
    const target = path.relative(path.dirname(linkPath), path.join(repoRoot, skill.path));
    let current;
    try { current = await fs.lstat(linkPath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!current) {
      if (write) await fs.symlink(target, linkPath);
      changed++;
      continue;
    }
    if (!current.isSymbolicLink()) throw new Error(`refusing to replace non-symlink generic-agent alias: .agents/skills/${aliasName}`);
    if (await fs.readlink(linkPath) !== target) {
      if (write) { await fs.unlink(linkPath); await fs.symlink(target, linkPath); }
      changed++;
    }
  }
  return changed;
}

const categoryMismatches = [];

async function collectSkills(dir, out = [], domain = null) {
  if (!(await exists(dir))) return out;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'platform') continue;
    const child = path.join(dir, entry.name);
    const skillMd = path.join(child, 'SKILL.md');
    if (await exists(skillMd)) {
      const text = await fs.readFile(skillMd, 'utf8');
      const fm = parseFrontmatter(text);
      // Category is the real domain folder the skill lives in; frontmatter
      // category is advisory (quoted, "skill-dev/sandbox", or absent) and is
      // reported when it disagrees instead of silently regrouping skills.
      const category = domain ?? entry.name;
      if (fm.category && fm.category !== category) {
        categoryMismatches.push(`${entry.name}: frontmatter says "${fm.category}", lives in "${category}"`);
      }
      out.push({
        name: entry.name,
        category,
        description: fm.description || '',
        capabilities: Array.isArray(fm.capabilities) ? fm.capabilities : [],
        maturity: fm.maturity || 'stable',
        version: fm.version || '1.0.0',
        risk: fm.risk || 'low',
        trustTier: fm.trustTier || '1',
        sideEffects: Array.isArray(fm.sideEffects) ? fm.sideEffects : [],
        path: path.relative(repoRoot, child),
      });
    } else {
      await collectSkills(child, out, domain ?? entry.name);
    }
  }
  return out;
}

export function createMarketplace(registry, byCategory) {
  return {
    name: registry.name,
    owner: {
      name: registry.author,
      url: registry.repository,
    },
    metadata: {
      description: registry.description,
      version: registry.bundleVersion || registry.version,
      license: registry.license,
      repository: registry.repository,
    },
    plugins: Object.entries(byCategory).map(([category, categorySkills]) => ({
      name: `quirk-${category}`,
      description: `Quirk ${category} skills`,
      version: registry.bundleVersion || registry.version,
      skillsDir: `.agents/skills/${category}`,
      skills: categorySkills.map(s => ({
        name: s.name,
        description: s.description,
        category: s.category,
        version: s.version,
        maturity: s.maturity,
        risk: s.risk,
        trustTier: s.trustTier,
        capabilities: s.capabilities,
        sideEffects: s.sideEffects,
        path: s.path,
      })),
    })),
    skillsDir: registry.skillsDir,
  };
}

export function serializeJson(value, label) {
  let serialized;
  try {
    serialized = JSON.stringify(value, null, 2);
  } catch (error) {
    throw new Error(`Unable to serialize ${label}: ${error.message}`, { cause: error });
  }
  if (typeof serialized !== 'string') {
    throw new Error(`Unable to serialize ${label}: JSON.stringify returned no document`);
  }

  const document = `${serialized}\n`;
  try {
    JSON.parse(document);
  } catch (error) {
    throw new Error(`Generated ${label} is not valid JSON: ${error.message}`, { cause: error });
  }
  return document;
}

export async function writeJsonAtomically(filePath, value, label) {
  const document = serializeJson(value, label);
  const temporaryDirectory = await fs.mkdtemp(path.join(path.dirname(filePath), '.sync-registry-'));
  const temporaryPath = path.join(temporaryDirectory, path.basename(filePath));
  try {
    await fs.writeFile(temporaryPath, document, 'utf8');
    await fs.rename(temporaryPath, filePath);
  } finally {
    await fs.rm(temporaryDirectory, { recursive: true, force: true });
  }
}

async function main() {
  console.log(`[sync-registry] Mode: ${dryRun ? 'DRY-RUN' : 'WRITE'}`);

  const registryText = await fs.readFile(registryPath, 'utf8');
  const registry = parseYaml(registryText);

  const skills = await collectSkills(agentsSkillsDir);
  const lockPlan = await buildLockfilePlan(repoRoot);
  console.log(`[sync-registry] Discovered ${skills.length} skills`);
  if (categoryMismatches.length) {
    console.log(`[sync-registry] Category mismatches (frontmatter vs domain folder): ${categoryMismatches.length}`);
    for (const mismatch of categoryMismatches.slice(0, 5)) {
      console.log(`[sync-registry]   ${mismatch}`);
    }
  }

  const genericAgentAliases = await createAgentStandardAliases(skills);
  console.log(`[sync-registry] Generic-agent aliases changed: ${genericAgentAliases}`);

  // Group by category
  const byCategory = {};
  for (const skill of skills) {
    const cat = skill.category;
    if (!byCategory[cat]) byCategory[cat] = [];
    byCategory[cat].push(skill);
  }

  // Generate Claude Code marketplace.json.
  const marketplace = createMarketplace(registry, byCategory);
  const marketplaceDocument = serializeJson(marketplace, 'Claude marketplace manifest');

  const marketplacePath = path.join(claudePluginDir, 'marketplace.json');
  if (write) {
    await writeJsonAtomically(marketplacePath, marketplace, 'Claude marketplace manifest');
    console.log(`[sync-registry] Wrote ${marketplacePath}`);
  } else {
    console.log(`[sync-registry] Would write ${marketplacePath}`);
  }

  const projectionPlan = [];
  const planFile = (filePath, content) => projectionPlan.push({ path: path.relative(repoRoot, filePath), changed: true, before: null, after: content });
  planFile(marketplacePath, marketplaceDocument);

  // Generate CATALOG.md
  const catalogLines = [
    '# Quirk Skills Catalog',
    '',
    `> Generated from ${registry.name} v${registry.bundleVersion || registry.version}`,
    `> Skill count is generated dynamically from .agents/skills/**/SKILL.md across ${Object.keys(byCategory).length} categories`,
    '',
    '## Skills by Category',
    '',
  ];

  for (const [category, categorySkills] of Object.entries(byCategory).sort((a, b) => a[0].localeCompare(b[0]))) {
    catalogLines.push(`### ${category}`);
    catalogLines.push('');
    catalogLines.push('| Skill | Version | Maturity | Risk | Trust Tier | Description |');
    catalogLines.push('|-------|---------|----------|------|------------|-------------|');
    for (const s of categorySkills.sort((a, b) => a.name.localeCompare(b.name))) {
      const desc = s.description.length > 80 ? s.description.slice(0, 77) + '...' : s.description;
      catalogLines.push(`| [${s.name}](${s.path}) | ${s.version} | ${s.maturity} | ${s.risk} | ${s.trustTier} | ${desc} |`);
    }
    catalogLines.push('');
  }

  const catalogPath = path.join(repoRoot, 'CATALOG.md');
  if (write) {
    await fs.writeFile(catalogPath, catalogLines.join('\n') + '\n');
    console.log(`[sync-registry] Wrote ${catalogPath}`);
  } else {
    console.log(`[sync-registry] Would write ${catalogPath}`);
  }

  projectionPlan.push({ path: 'CATALOG.md', changed: true, before: null, after: catalogLines.join('\n') + '\n' });

  // Regenerate .claude/skills/ symlinks and repair drift safely.
  let symlinksCreated = 0;
  for (const skill of skills) {
    const linkPath = path.join(claudeSkillsDir, skill.name);
    const target = path.relative(claudeSkillsDir, path.join(repoRoot, skill.path));
    let current;
    try { current = await fs.lstat(linkPath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!current) {
      if (write) await fs.symlink(target, linkPath);
      console.log(`[sync-registry] ${write ? 'Created' : 'Would create'} symlink .claude/skills/${skill.name} -> ${skill.path}`);
      symlinksCreated++;
    } else if (!current.isSymbolicLink()) {
      throw new Error(`refusing to replace non-symlink projection: .claude/skills/${skill.name}`);
    } else if (await fs.readlink(linkPath) !== target) {
      if (write) { await fs.unlink(linkPath); await fs.symlink(target, linkPath); }
      console.log(`[sync-registry] ${write ? 'Repaired' : 'Would repair'} symlink .claude/skills/${skill.name} -> ${skill.path}`);
      symlinksCreated++;
    }
  }
  console.log(`[sync-registry] Symlinks: ${symlinksCreated} would be created`);

  // Generate llms.txt
  const llmsLines = [
    '# Quirk Skills - Agent Discovery Entrypoint',
    '',
    `> ${skills.length} skills for AI coding agents. Source: ${registry.repository}`,
    '',
    '## Quick Install',
    '',
    'Install the bundle into a target repository with the prompt-based flow documented in the README:',
    '',
    '```text',
    'Ask your AI coding agent to install the quirk Skills bundle from',
    'https://github.com/quantumquirkxyz/skills-quirk using the prompts in README.md',
    '(Installation & Sync), then run node .agents/skills/platform/check-all.mjs.',
    '```',
    '',
    '## Skills Index',
    '',
  ];
  for (const skill of skills.sort((a, b) => a.name.localeCompare(b.name))) {
    llmsLines.push(`- [${skill.name}](./${skill.path}/SKILL.md) — ${skill.description}`);
  }
  llmsLines.push('');
  llmsLines.push('## Categories');
  llmsLines.push('');
  for (const cat of Object.keys(byCategory).sort((a, b) => a.localeCompare(b))) {
    llmsLines.push(`- ${cat}: ${byCategory[cat].length} skills`);
  }

  const llmsPath = path.join(repoRoot, 'llms.txt');
  projectionPlan.push({ path: 'llms.txt', changed: true, before: null, after: llmsLines.join('\n') + '\n' });
  if (write) {
    await fs.writeFile(llmsPath, llmsLines.join('\n') + '\n');
    console.log(`[sync-registry] Wrote ${llmsPath}`);
  } else {
    console.log(`[sync-registry] Would write ${llmsPath}`);
  }

  if (write) await writeLockfilePlan(repoRoot, lockPlan);
  const plan = { mode: write ? 'write' : 'dry-run', lockfile: { path: lockPlan.path, changed: lockPlan.changedFile, added: lockPlan.added, updated: lockPlan.updated, removed: lockPlan.removed }, symlinks: symlinksCreated, projections: projectionPlan.map(item => item.path), remoteEffects: false };
  console.log(`[sync-registry] PLAN ${JSON.stringify(plan)}`);
  if (dryRun) console.log('\n[sync-registry] Dry-run complete. Re-run with --write to apply changes.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch(err => {
    console.error('[sync-registry] Error:', err);
    process.exit(1);
  });
}
