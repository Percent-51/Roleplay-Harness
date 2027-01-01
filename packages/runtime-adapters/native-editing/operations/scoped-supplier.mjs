const fail = (code, target) => Object.assign(new Error('ST scoped-action source supply conflict: ' + target), { code, target });
const sourceOf = value => typeof value === 'string' ? value : value?.source;

/** Apply exact frozen build recipes to the caller's current graph; never scatter-read a base. */
export function supplyStScopedActions({ currentBodies, recipes } = {}) {
  if (!(currentBodies instanceof Map) || !Array.isArray(recipes)) throw new TypeError('complete target Map and explicit immutable scoped source recipes required');
  const seen = new Set(), staged = [];
  for (const row of recipes) {
    if (typeof row?.target !== 'string' || seen.has(row.target) || !row.target.startsWith('product/packages/runtime-adapters/native-editing/operations/')
      && !row.target.startsWith('product/runtime/sillytavern/src/native-editing/operations/')
      && !row.target.startsWith('product/runtime/sillytavern/public/scripts/native-operations/st-browser/')) throw fail('ST_SCOPED_SOURCE_TARGET', row?.target);
    seen.add(row.target);
    if (row.mode === 'add') {
      if (typeof row.source !== 'string') throw fail('ST_SCOPED_SOURCE_BODY', row.target);
      if (currentBodies.has(row.target) && sourceOf(currentBodies.get(row.target)) !== row.source) throw fail('ST_SCOPED_SOURCE_DRIFT', row.target);
      if (!currentBodies.has(row.target)) staged.push({ row, before: null, after: row.source });
      continue;
    }
    if (row.mode !== 'replace-section' || typeof row.before !== 'string' || !row.before || typeof row.after !== 'string' || !row.after)
      throw fail('ST_SCOPED_SOURCE_RECIPE', row.target);
    const current = sourceOf(currentBodies.get(row.target));
    if (typeof current !== 'string') throw fail('ST_SCOPED_SOURCE_MISSING', row.target);
    if (current.includes(row.after) && !current.includes(row.before)) continue;
    if (current.split(row.before).length !== 2) throw fail('ST_SCOPED_SOURCE_DRIFT', row.target);
    staged.push({ row, before: current, after: current.replace(row.before, () => row.after) });
  }
  const result = new Map(currentBodies);
  for (const { row, after } of staged) {
    const previous = currentBodies.get(row.target);
    result.set(row.target, typeof previous === 'object' && previous !== null ? { ...previous, source: after } : after);
  }
  return {
    contract: 'st-scoped-actions-complete-source@1', currentBodies: result,
    sourceDeltas: staged.map(({ row, before, after }) => ({ target: row.target, before, after })),
    inventory: [...result].map(([target, value]) => ({ target, bytes: Buffer.byteLength(sourceOf(value)) })),
    requiredConsumer: 'registered same-document ST original consumer, current authenticated child/account/card/settings authority',
    actions: ['grantScopedRegex', 'reloadPreview'], runtimeHooks: 0, writeMode: 'return-only',
    actualInstalled: false, actualBrowserConnected: false, userCapabilityGranted: false,
  };
}
