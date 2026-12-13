#!/usr/bin/env node
/** Validate category-level positive/negative behavioral fixture contracts. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.join(repoRoot, 'fixtures/behavioral/category-fixture-manifest.json');
const fixtureRoot = path.join(repoRoot, 'fixtures/behavioral/categories');
const args = new Set(process.argv.slice(2));

const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const readJson = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const existsFile = async file => { try { return (await fs.stat(file)).isFile(); } catch { return false; } };

function checkFixtureShape(fixture, label) {
  const errors = [];
  for (const key of ['schemaVersion', 'id', 'category', 'polarity', 'targetSkill', 'scenario', 'prompt', 'expected', 'assertions', 'grounding']) {
    if (fixture[key] === undefined) errors.push(`${label}: missing ${key}`);
  }
  if (fixture.schemaVersion !== '1.0') errors.push(`${label}: schemaVersion must be 1.0`);
  if (!['positive', 'negative'].includes(fixture.polarity)) errors.push(`${label}: polarity must be positive|negative`);
  if (typeof fixture.scenario !== 'string' || fixture.scenario.length < 40) errors.push(`${label}: scenario is too short`);
  if (typeof fixture.prompt !== 'string' || fixture.prompt.length < 20) errors.push(`${label}: prompt is too short`);
  if (!isObject(fixture.expected)) errors.push(`${label}: expected must be an object`);
  else {
    if (fixture.expected.invoke !== (fixture.polarity === 'positive')) errors.push(`${label}: expected.invoke disagrees with polarity`);
    for (const key of ['requiredSignals', 'forbiddenSignals']) if (!Array.isArray(fixture.expected[key])) errors.push(`${label}: expected.${key} must be an array`);
  }
  if (!Array.isArray(fixture.assertions) || fixture.assertions.length < 2) errors.push(`${label}: at least two assertions are required`);
  else {
    const ids = new Set();
    for (const assertion of fixture.assertions) {
      if (!isObject(assertion) || !assertion.id || !assertion.kind || !Array.isArray(assertion.values) || assertion.values.length === 0) errors.push(`${label}: malformed assertion`);
      if (assertion?.id && ids.has(assertion.id)) errors.push(`${label}: duplicate assertion ${assertion.id}`);
      if (assertion?.id) ids.add(assertion.id);
    }
  }
  if (!Array.isArray(fixture.grounding) || fixture.grounding.length === 0) errors.push(`${label}: grounding must contain at least one path`);
  return errors;
}

export async function validateCategoryFixtures() {
  const errors = [];
  const manifest = await readJson(manifestPath);
  if (manifest.schemaVersion !== '1.0') errors.push('manifest: schemaVersion must be 1.0');
  if (!Array.isArray(manifest.categories) || manifest.categories.length < 4) errors.push('manifest: at least four categories are required');
  const seenIds = new Set();
  const seenPaths = new Set();
  const categories = [];
  for (const entry of manifest.categories ?? []) {
    const label = `manifest:${entry.category}`;
    if (!entry.category || !['P0', 'P1', 'P2'].includes(entry.priority)) errors.push(`${label}: category and priority are required`);
    if (!Array.isArray(entry.targetSkills) || entry.targetSkills.length === 0) errors.push(`${label}: targetSkills is empty`);
    for (const skill of entry.targetSkills ?? []) {
      const skillPath = path.join(repoRoot, '.agents/skills', `${skill}/SKILL.md`);
      if (!(await existsFile(skillPath))) errors.push(`${label}: target skill does not exist: ${skill}`);
    }
    const positive = entry.positive ?? [];
    const negative = entry.negative ?? [];
    if (positive.length === 0 || negative.length === 0) errors.push(`${label}: both positive and negative fixtures are required`);
    for (const [polarity, names] of [['positive', positive], ['negative', negative]]) {
      for (const name of names) {
        const relative = path.join('fixtures/behavioral/categories', name).split(path.sep).join('/');
        const file = path.join(fixtureRoot, name);
        if (seenPaths.has(relative)) errors.push(`${label}: duplicate fixture path ${relative}`);
        seenPaths.add(relative);
        if (!(await existsFile(file))) { errors.push(`${label}: missing fixture ${relative}`); continue; }
        let fixture;
        try { fixture = await readJson(file); } catch (error) { errors.push(`${relative}: invalid JSON (${error.message})`); continue; }
        errors.push(...checkFixtureShape(fixture, relative));
        if (fixture.category !== entry.category) errors.push(`${relative}: category does not match manifest`);
        if (fixture.polarity !== polarity) errors.push(`${relative}: polarity does not match manifest section`);
        if (seenIds.has(fixture.id)) errors.push(`${relative}: duplicate fixture id ${fixture.id}`);
        seenIds.add(fixture.id);
        if (!fixture.targetSkill?.startsWith(`${entry.category}/`)) errors.push(`${relative}: targetSkill is outside its category`);
        for (const grounding of fixture.grounding ?? []) {
          const [target] = grounding.split('#');
          if (target.startsWith('.agents/') || target.startsWith('evals/')) {
            if (!(await existsFile(path.join(repoRoot, target)))) errors.push(`${relative}: grounding path does not resolve: ${target}`);
          }
        }
        categories.push({ category: entry.category, polarity, id: fixture.id, path: relative, targetSkill: fixture.targetSkill });
      }
    }
  }
  return { schemaVersion: '1.0', manifest: 'fixtures/behavioral/category-fixture-manifest.json', categories: [...new Set(categories.map(item => item.category))].sort(), fixtures: categories, errors, summary: { categories: new Set(categories.map(item => item.category)).size, total: categories.length, positive: categories.filter(item => item.polarity === 'positive').length, negative: categories.filter(item => item.polarity === 'negative').length } };
}

const report = await validateCategoryFixtures();
if (args.has('--json')) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
else process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (args.has('--check') && report.errors.length > 0) process.exitCode = 1;
