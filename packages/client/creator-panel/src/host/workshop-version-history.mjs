import { isDeepStrictEqual } from 'node:util';

const label = path => path.map((key, index) => typeof key === 'number' ? `[${key}]` : `${index ? '.' : ''}${key}`).join('');
const container = value => value !== null && typeof value === 'object';

/** Compare actual published content. Version identity is shown separately. */
export function publishedCardDifference(before, after) {
  const fields = [];
  const walk = (left, right, path = [], hadLeft = true, hasRight = true) => {
    if (path.length === 1 && path[0] === 'version') return;
    if (hadLeft && hasRight && isDeepStrictEqual(left, right)) return;
    if (hadLeft && hasRight && container(left) && container(right) && Array.isArray(left) === Array.isArray(right)) {
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)]))
        walk(left[key], right[key], [...path, Array.isArray(left) ? Number(key) : key], Object.hasOwn(left, key), Object.hasOwn(right, key));
      return;
    }
    fields.push({ fieldId: label(path), operation: !hadLeft ? 'added' : !hasRight ? 'removed' : 'changed',
      ...(hadLeft ? { before: structuredClone(left) } : {}), ...(hasRight ? { after: structuredClone(right) } : {}) });
  };
  walk(before, after); return { fieldCount: fields.length, fields };
}

/** Ordered original-registry rows, not draft history or inferred dates. */
export function publishedVersionHistory(rows) {
  const previous = new Map();
  return rows.map(row => {
    const card = JSON.parse(row.exportText), prior = previous.get(row.workId);
    const history = { publishedAt: row.publishedAt ?? null, comparedToVersion: prior?.version ?? null,
      difference: prior ? publishedCardDifference(prior.card, card) : { fieldCount: 0, fields: [] } };
    previous.set(row.workId, { version: row.version, card }); return history;
  });
}
