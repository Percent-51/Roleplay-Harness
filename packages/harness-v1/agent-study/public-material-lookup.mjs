/** 只查显式公开目录；固定结构与字面匹配，不承担角色权限或事实认证。 */
function invalid(code, at, message) {
  throw Object.assign(new Error(`${at}: ${message}`), { code, at });
}
function fields(value, required, optional, code, at) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    invalid(code, at, 'expected object');
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) invalid(code, at, `missing ${key}`);
  }
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) invalid(code, at, `unknown field ${key}`);
  }
}
function nonempty(value, code, at) {
  if (typeof value !== 'string' || value.trim() === '') invalid(code, at, 'expected non-empty string');
}

export function lookupPublicMaterials(catalog, args) {
  const queryCode = 'AG_PUBLIC_QUERY_INVALID';
  const catalogCode = 'AG_PUBLIC_CATALOG_INVALID';
  fields(args, ['query'], ['limit'], queryCode, 'query');
  nonempty(args.query, queryCode, 'query/query');
  const limit = Object.hasOwn(args, 'limit') ? args.limit : 5;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) {
    invalid(queryCode, 'query/limit', 'expected safe integer from 1 to 20');
  }
  fields(catalog, ['contract', 'public', 'entries'], [], catalogCode, 'catalog');
  if (catalog.contract !== 'ag-public-materials@1') {
    invalid(catalogCode, 'catalog/contract', 'expected ag-public-materials@1');
  }
  if (catalog.public !== true) invalid(catalogCode, 'catalog/public', 'explicit public:true required');
  if (!Array.isArray(catalog.entries)) invalid(catalogCode, 'catalog/entries', 'expected array');
  const ids = new Set();
  const entries = catalog.entries.map((entry, index) => {
    const at = `catalog/entries/${index}`;
    fields(entry, ['id', 'public', 'text', 'basisRef'], [], catalogCode, at);
    if (entry.public !== true) invalid(catalogCode, `${at}/public`, 'explicit public:true required');
    for (const key of ['id', 'text', 'basisRef']) nonempty(entry[key], catalogCode, `${at}/${key}`);
    if (ids.has(entry.id)) invalid(catalogCode, `${at}/id`, 'duplicate id');
    ids.add(entry.id);
    return { id: entry.id, public: true, text: entry.text, basisRef: entry.basisRef };
  });
  const terms = args.query.trim().toLowerCase().split(/\s+/u);
  const matched = entries.filter(entry => {
    const haystack = `${entry.id}\n${entry.text}`.toLowerCase();
    return terms.every(term => haystack.includes(term));
  });
  const results = matched.slice(0, limit);
  return {
    contract: 'ag-public-material-search-result@1', source: 'declared-public-catalog',
    status: matched.length ? 'hit' : 'no-match', query: args.query, limit,
    matchedCount: matched.length, returnedCount: results.length,
    truncated: results.length < matched.length, results
  };
}
