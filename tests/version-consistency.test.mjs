import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createMarketplace, serializeJson, writeJsonAtomically } from '../scripts/sync-registry.mjs';

const REPO_ROOT = process.cwd();

function readVersionFile() {
  return fs.readFileSync(path.join(REPO_ROOT, 'VERSION'), 'utf8').trim();
}

function readPackageVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  return pkg.version;
}

function readSkillsJsonVersions() {
  const skills = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'skills.json'), 'utf8'));
  return { version: skills.version, bundleVersion: skills.bundleVersion };
}

function readRegistryBundleVersion() {
  const text = fs.readFileSync(path.join(REPO_ROOT, 'registry.yaml'), 'utf8');
  try {
    return JSON.parse(text).bundleVersion;
  } catch {
    const match = text.match(/^bundleVersion:\s*(.+)$/m);
    return match ? match[1].trim().replace(/^["']|["']$/g, '') : undefined;
  }
}

function readRegistryVersion() {
  const text = fs.readFileSync(path.join(REPO_ROOT, 'registry.yaml'), 'utf8');
  try {
    return JSON.parse(text).version;
  } catch {
    const match = text.match(/^version:\s*(.+)$/m);
    return match ? match[1].trim().replace(/^["']|["']$/g, '') : undefined;
  }
}

function readReadmeBadgeVersion() {
  const text = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
  const match = text.match(/badge\/version-(\d+\.\d+\.\d+)-/);
  return match ? match[1] : undefined;
}

function readClaudePluginVersion() {
  const plugin = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  return plugin.metadata?.version;
}

function readMarketplaceVersion() {
  const marketplace = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  return marketplace.metadata?.version;
}

test('marketplace generation keeps diagnostic-looking descriptions inside valid JSON', () => {
  const diagnosticText = 'Warning: truncated output was observed while inspecting a generated artifact.';
  const marketplace = createMarketplace(
    {
      name: 'fixture-bundle',
      author: 'fixture-owner',
      repository: 'https://example.test/fixture-bundle',
      description: 'Fixture bundle',
      bundleVersion: '1.2.3',
      license: 'MIT',
      skillsDir: '.agents/skills',
    },
    {
      testing: [{
        name: 'fixture-skill',
        description: diagnosticText,
        category: 'testing',
        version: '1.0.0',
        maturity: 'stable',
        risk: 'low',
        trustTier: '1',
        capabilities: ['testing'],
        sideEffects: [],
        path: '.agents/skills/testing/fixture-skill',
      }],
    },
  );

  const document = serializeJson(marketplace, 'Claude marketplace manifest');
  const parsed = JSON.parse(document);
  assert.equal(parsed.metadata.version, '1.2.3');
  assert.equal(parsed.plugins[0].skills[0].description, diagnosticText);
  assert.match(document, /^\{\n/);
});

test('package scripts do not contain duplicate keys', () => {
  const source = fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8');
  const scriptsBlock = source.match(/"scripts"\s*:\s*\{([\s\S]*?)\n\s*\},\n\s*"/);
  assert.ok(scriptsBlock, 'package.json must contain a scripts object');
  const names = [...scriptsBlock[1].matchAll(/^\s+"([^"\n]+)":/gm)].map((match) => match[1]);
  assert.equal(new Set(names).size, names.length);
});

test('atomic marketplace writes preserve the previous document when serialization fails', async () => {
  const directory = await mkdtemp(path.join(REPO_ROOT, '.tmp-version-consistency-'));
  const marketplacePath = path.join(directory, 'marketplace.json');
  const previousDocument = '{"metadata":{"version":"1.0.0"}}\n';
  await writeFile(marketplacePath, previousDocument, 'utf8');

  const circular = {};
  circular.self = circular;
  try {
    await assert.rejects(
      writeJsonAtomically(marketplacePath, circular, 'Claude marketplace manifest'),
      /Unable to serialize Claude marketplace manifest/,
    );
    assert.equal(await readFile(marketplacePath, 'utf8'), previousDocument);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

// scripts/sync-registry.mjs falls back to the inner `version` field when
// `bundleVersion` is absent (registry.bundleVersion || registry.version), so
// both fields are load-bearing and both are pinned to VERSION here. The root
// skills.json projection carries the same pair for external bundle consumers.
// The two Claude plugin manifests are hand-maintained release surfaces, so
// they are pinned here as well; marketplace.json used to be regenerated but
// plugin.json was not.
test('VERSION, package.json, registry.yaml, skills.json, Claude manifests and the README badge agree on one version', () => {
  const versionFile = readVersionFile();
  const packageVersion = readPackageVersion();
  const registryVersion = readRegistryBundleVersion();
  const registryInnerVersion = readRegistryVersion();
  const skillsJsonVersions = readSkillsJsonVersions();
  const badgeVersion = readReadmeBadgeVersion();
  const pluginVersion = readClaudePluginVersion();
  const marketplaceVersion = readMarketplaceVersion();

  assert.match(versionFile, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/, `VERSION must be valid semver, got "${versionFile}"`);
  assert.equal(packageVersion, versionFile, `package.json version (${packageVersion}) must match VERSION (${versionFile})`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')).name, '@quantumquirkxyz/skills-quirk', 'package.json name must remain canonical');
  assert.equal(registryVersion, versionFile, `registry.yaml bundleVersion (${registryVersion}) must match VERSION (${versionFile})`);
  assert.equal(registryInnerVersion, versionFile, `registry.yaml inner version (${registryInnerVersion}) must match VERSION (${versionFile})`);
  assert.equal(skillsJsonVersions.version, versionFile, `skills.json version (${skillsJsonVersions.version}) must match VERSION (${versionFile})`);
  assert.equal(skillsJsonVersions.bundleVersion, versionFile, `skills.json bundleVersion (${skillsJsonVersions.bundleVersion}) must match VERSION (${versionFile})`);
  assert.equal(badgeVersion, versionFile, `README.md version badge (${badgeVersion}) must match VERSION (${versionFile})`);
  assert.equal(pluginVersion, versionFile, `.claude-plugin/plugin.json metadata.version (${pluginVersion}) must match VERSION (${versionFile})`);
  assert.equal(marketplaceVersion, versionFile, `.claude-plugin/marketplace.json metadata.version (${marketplaceVersion}) must match VERSION (${versionFile})`);
});
