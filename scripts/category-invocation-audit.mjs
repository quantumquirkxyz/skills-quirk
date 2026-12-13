#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const profiles = JSON.parse(await fs.readFile(path.join(root, 'category-invocation-profiles.json'), 'utf8'));

async function collect(dir, result = []) {
  for (const entry of await fs.readdir(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await collect(full, result);
    else if (entry.name === 'SKILL.md') result.push(full);
  }
  return result;
}

function categoryOf(file) {
  const parts = file.split(path.sep);
  return parts[parts.indexOf('skills') + 1];
}

function hasHeading(text, names) {
  return names.some((name) => new RegExp('^##\\s+' + name + '\\b', 'im').test(text));
}

const files = (await collect(path.join(root, '.agents', 'skills'))).sort();
const categories = {};
for (const file of files) {
  const category = categoryOf(file);
  const text = await fs.readFile(file, 'utf8');
  const entry = categories[category] ??= {skills: 0, invocationSections: 0, doNotUseRules: 0, delegationRules: 0, specializedProfile: Boolean(profiles.categories[category]), paths: []};
  entry.skills++;
  entry.invocationSections += hasHeading(text, ['Invocation']) ? 1 : 0;
  entry.doNotUseRules += /do not use|don't use|not applicable|out of scope/i.test(text) ? 1 : 0;
  entry.delegationRules += /subagent|delegate|delegation|parallel agent/i.test(text) ? 1 : 0;
  if (!profiles.categories[category]) entry.paths.push(path.relative(root, file).replaceAll(path.sep, '/'));
}

const report = {
  schema_version: 1,
  profiles: Object.keys(profiles.categories).length,
  totalSkills: files.length,
  categories,
  summary: {
    categories: Object.keys(categories).length,
    skillsWithInvocation: Object.values(categories).reduce((n, value) => n + value.invocationSections, 0),
    categoriesWithSpecializedProfiles: Object.values(categories).filter((value) => value.specializedProfile).length,
    categoriesUsingDefaultProfile: Object.values(categories).filter((value) => !value.specializedProfile).length
  }
};
if (process.argv.includes('--check') && report.summary.skillsWithInvocation !== report.totalSkills) {
  console.error(`Invocation coverage failed: ${report.summary.skillsWithInvocation}/${report.totalSkills} skills contain an Invocation section.`);
  process.exitCode = 1;
}
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
