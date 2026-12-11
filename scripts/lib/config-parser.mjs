/**
 * Parse the small YAML subset used by registry.yaml and skill frontmatter.
 *
 * This is intentionally not a general YAML parser. The repository stores the
 * registry as JSON-compatible YAML and skill metadata as scalar values,
 * inline arrays, or block sequences. Keeping the supported grammar explicit
 * makes callers predictable without adding a runtime dependency.
 */

function unquote(value) {
  return value.replace(/^(['"])([\s\S]*)\1$/, '$2');
}

export function parseScalar(value) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (value.startsWith('[') && value.endsWith(']')) {
    const inner = value.slice(1, -1).trim();
    return inner === '' ? [] : inner.split(',').map((item) => unquote(item.trim()));
  }
  return unquote(value);
}

/**
 * Parse JSON or the line-based YAML subset used by this repository.
 *
 * @param {string} text
 * @returns {Record<string, unknown>}
 */
export function parseYaml(text) {
  try {
    return JSON.parse(text);
  } catch {
    // Fall through to the line-based YAML subset parser.
  }

  const data = {};
  let active = null;
  for (const line of text.split(/\r?\n/)) {
    const keyValue = line.match(/^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/);
    if (keyValue) {
      active = keyValue[1];
      const value = keyValue[2].trim();
      data[active] = value === '' ? null : parseScalar(value);
      continue;
    }

    const item = line.match(/^\s+-\s*(.*)$/);
    if (item && active) {
      if (!Array.isArray(data[active])) data[active] = [];
      const value = item[1].trim();
      if (value !== '') data[active].push(parseScalar(value));
    }
  }
  return data;
}

/**
 * Parse the first frontmatter block in a skill document.
 *
 * @param {string} text
 * @returns {Record<string, unknown>}
 */
export function parseFrontmatter(text) {
  const match = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n/);
  return match ? parseYaml(match[1]) : {};
}
