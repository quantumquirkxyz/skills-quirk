import { createHash } from 'node:crypto';

const digest = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
export async function retrieveSource(url, { timeoutMs = 10000, maxBytes = 512 * 1024, fetchImpl = fetch } = {}) {
  let parsed;
  try { parsed = new URL(url); } catch { return { url, status: 'unavailable', reason: 'invalid-url' }; }
  if (!['http:', 'https:', 'data:'].includes(parsed.protocol)) return { url, status: 'unavailable', reason: 'unsupported-protocol' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, redirect: 'error' });
    if (!response.ok) return { url, status: 'unavailable', httpStatus: response.status };
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) return { url, status: 'unavailable', reason: 'max-bytes-exceeded', bytes: bytes.byteLength };
    return { url, status: 'retrieved', httpStatus: response.status, bytes: bytes.byteLength, digest: digest(bytes), retrievedAt: new Date().toISOString(), contentType: response.headers.get('content-type') };
  } catch (error) { return { url, status: 'unknown', reason: error.name === 'AbortError' ? 'timeout' : error.message }; }
  finally { clearTimeout(timer); }
}

export function verifyRetrievedSource(source, { corroborated = false } = {}) {
  if (!source || source.status !== 'retrieved' || !source.digest || !source.retrievedAt) return { ...source, status: 'unverified', reason: 'retrieval-evidence-incomplete' };
  return { ...source, status: corroborated ? 'verified' : 'retrieved', corroborated };
}
