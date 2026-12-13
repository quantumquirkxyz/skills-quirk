import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSkillIoIndex,
  loadSkillIoIndex,
  validateSkillIoIndex,
} from '../.agents/skills/platform/validate-skill-io.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('portable I/O index covers every canonical distributable skill', () => {
  const index = loadSkillIoIndex(ROOT);
  const generated = buildSkillIoIndex(ROOT);
  assert.deepEqual(index, generated);
  assert.equal(Object.keys(index.skills).length, 273);
  assert.ok(Object.values(index.skills).every((entry) => entry.input.schemaRef && entry.output.schemaRef));
  assert.ok(Object.values(index.skills).every((entry) => entry.artifactType));
});

test('I/O index validation fails closed for missing schema references', () => {
  const index = loadSkillIoIndex(ROOT);
  const invalid = structuredClone(index);
  invalid.skills['delivery/code-review'].output.schemaRef = 'schema/does-not-exist.schema.json';
  const errors = validateSkillIoIndex(invalid, ROOT);
  assert.ok(errors.some((error) => error.includes('missing schema reference')));
});

test('I/O index validation fails closed for malformed declaration shape', () => {
  const index = loadSkillIoIndex(ROOT);
  const invalid = structuredClone(index);
  delete invalid.skills['delivery/code-review'].input.schemaRef;
  const errors = validateSkillIoIndex(invalid, ROOT);
  assert.ok(errors.some((error) => error.includes('missing required "schemaRef"')));
});

test('I/O index validation fails closed for a JSON document that is not a schema', () => {
  const index = loadSkillIoIndex(ROOT);
  const invalid = structuredClone(index);
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'quirk-skill-io-schema-'));
  fs.mkdirSync(path.join(temporaryRoot, 'schema'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'schema/skill-io-contract.schema.json'), path.join(temporaryRoot, 'schema/skill-io-contract.schema.json'));
  fs.writeFileSync(path.join(temporaryRoot, 'schema/skill-io-value.schema.json'), JSON.stringify(['not', 'a', 'schema']));
  invalid.skills['delivery/code-review'].input.schemaRef = invalid.genericSchemaRef;
  const errors = validateSkillIoIndex(invalid, temporaryRoot);
  assert.ok(errors.some((error) => error.includes('malformed schema reference schema/skill-io-value.schema.json')));
});

test('generic and domain schema references are readable JSON schemas', () => {
  const index = loadSkillIoIndex(ROOT);
  const refs = new Set([index.genericSchemaRef]);
  for (const entry of Object.values(index.skills)) {
    refs.add(entry.input.schemaRef);
    refs.add(entry.output.schemaRef);
  }
  for (const ref of refs) {
    const schema = JSON.parse(fs.readFileSync(path.join(ROOT, ref), 'utf8'));
    assert.equal(typeof schema, 'object', ref);
    assert.ok(schema.$schema || schema.$id || schema.type, ref);
  }
});
