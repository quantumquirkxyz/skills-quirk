import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Resolve a repository-relative path without relying on import.meta.dirname. */
export function repositoryRoot(metaUrl) {
  return fileURLToPath(new URL('../', metaUrl));
}

/** Create a disposable directory below the platform-selected temporary root. */
export function temporaryDirectory(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Return a disposable path below the platform-selected temporary root. */
export function temporaryPath(name) {
  return join(tmpdir(), name);
}
