import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const policy = JSON.parse(fs.readFileSync(path.join(root, 'orchestration/workflow-mode.json'), 'utf8'));

export function workflowMode(value = process.env.QUIRK_WORKFLOW_MODE) {
  const mode = String(value || policy.defaultMode).trim().toLowerCase();
  if (!policy.availableModes.includes(mode)) throw new Error(`unsupported workflow mode: ${mode}`);
  return mode;
}

export function requireWorkflowMode(mode, expected, operation) {
  const actual = workflowMode(mode);
  if (actual !== expected) throw new Error(`${operation} is disabled in conventional mode; set QUIRK_WORKFLOW_MODE=${expected} explicitly`);
  return actual;
}

export const workflowModePolicy = policy;
