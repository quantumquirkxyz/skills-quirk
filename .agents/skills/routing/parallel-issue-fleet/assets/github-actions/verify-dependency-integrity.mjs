import fs from 'node:fs';
import crypto from 'node:crypto';

const [manifestPath, packageSpec, tarballPath] = process.argv.slice(2);
if (!manifestPath || !packageSpec || !tarballPath) throw new Error('usage: verify-dependency-integrity.mjs manifest package@version tarball');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const expected = manifest.packages?.[packageSpec]?.integrity;
if (typeof expected !== 'string' || !expected.startsWith('sha512-')) throw new Error(`missing trusted integrity for ${packageSpec}`);
const actual = `sha512-${crypto.createHash('sha512').update(fs.readFileSync(tarballPath)).digest('base64')}`;
if (actual !== expected) throw new Error(`integrity mismatch for ${packageSpec}`);
process.stdout.write(`${packageSpec} integrity verified\n`);
