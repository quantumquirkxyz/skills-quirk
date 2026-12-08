#!/usr/bin/env node
import fs from 'node:fs';

const artifact = process.env.QUIRK_IMPLEMENT_ARTIFACT;
if (!artifact) process.exit(0);
if (!fs.existsSync(artifact)) {
  console.error(`[quirk-hook] required implementation artifact is missing: ${artifact}`);
  process.exit(1);
}
try {
  const parsed = JSON.parse(fs.readFileSync(artifact, 'utf8'));
  if (!parsed.operationId || !parsed.status) throw new Error('operationId and status are required');
} catch (error) {
  console.error(`[quirk-hook] invalid implementation artifact: ${error.message}`);
  process.exit(1);
}
