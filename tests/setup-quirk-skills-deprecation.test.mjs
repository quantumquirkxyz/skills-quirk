import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('legacy setup script is explicitly deprecated in favor of install script', async () => {
  const script = await fs.readFile(new URL('../scripts/setup-quirk-skills.sh', import.meta.url), 'utf8');
  assert.match(script, /Deprecated compatibility entrypoint/i);
  assert.match(script, /DEPRECATED: setup-quirk-skills\.sh/);
  assert.match(script, /scripts\/install-quirk-skills\.sh/);
});
