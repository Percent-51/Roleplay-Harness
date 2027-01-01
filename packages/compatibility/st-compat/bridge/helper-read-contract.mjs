/**
 * 会话面板读取合同：世界书只读当前作品绑定书的副本，不提供书目录或跨作品选择。
 * getWorldbook 使用 TavernHelper 的条目字段；不改变原书、选择器或注入语义。
 * 行为参考 TavernHelper 4.12.1 src/function/worldbook.ts（PolyForm-NC）及
 * CicaTavern web/compat.js（AGPL-3.0-only）；这里独立适配本工程的数据载体。
 */
export function projectHelperWorldbook(book = {}, fallbackName = '') {
  const positions = { 0: 'before_character_definition', 1: 'after_character_definition',
    2: 'before_author_note', 3: 'after_author_note', 4: 'at_depth',
    5: 'before_example_messages', 6: 'after_example_messages', 7: 'outlet' };
  const positive = value => typeof value === 'number' && value > 0 ? value : null;
  const entries = (Array.isArray(book.entries) ? book.entries : Object.values(book.entries ?? {})).map((row, index) => {
    if (row.strategy && row.position && typeof row.position === 'object') return structuredClone(row);
    const ext = row.extensions ?? {};
    const field = (name, aliases, fallback) => {
      if (Object.hasOwn(ext, name)) return ext[name] ?? fallback;
      for (const alias of aliases) if (Object.hasOwn(row, alias)) return row[alias] ?? fallback;
      return fallback;
    };
    const position = field('position', ['position'], 0);
    const secondaryLogic = field('selectiveLogic', ['selectiveLogic', 'selective_logic'], 0);
    return {
      uid: row.uid ?? row.id ?? index, name: row.comment ?? row.name ?? '',
      enabled: !(row.enabled === false || row.disable || row.disabled),
      strategy: { type: row.constant ? 'constant' : field('vectorized', ['vectorized'], false) ? 'vectorized' : 'selective',
        keys: row.key ?? row.keys ?? [],
        keys_secondary: { logic: { 0: 'and_any', 1: 'not_all', 2: 'not_any', 3: 'and_all' }[secondaryLogic] ?? secondaryLogic,
          keys: row.keysecondary ?? row.secondary_keys ?? [] },
        scan_depth: field('scan_depth', ['scanDepth', 'scan_depth'], 'same_as_global') },
      position: { type: positions[position] ?? position, role: { 0: 'system', 1: 'user', 2: 'assistant' }[field('role', ['role'], 0)] ?? field('role', ['role'], 'system'),
        depth: field('depth', ['depth'], 4), order: field('order', ['order', 'insertion_order'], 100) },
      content: row.content ?? '',
      probability: field('useProbability', ['useProbability', 'use_probability'], true) ? field('probability', ['probability'], 100) : 100,
      recursion: { prevent_incoming: field('exclude_recursion', ['excludeRecursion', 'exclude_recursion'], false),
        prevent_outgoing: field('prevent_recursion', ['preventRecursion', 'prevent_recursion'], false),
        delay_until: positive(field('delay_until_recursion', ['delayUntilRecursion', 'delay_until_recursion'], null)) },
      effect: { sticky: positive(field('sticky', ['sticky'], null)), cooldown: positive(field('cooldown', ['cooldown'], null)),
        delay: positive(field('delay', ['delay'], null)) },
      ...(row.extra === undefined ? {} : { extra: structuredClone(row.extra) }),
    };
  });
  return structuredClone({ name: book.name ?? fallbackName, entries });
}

/** Serialized into the guest; receives only an already scoped, public-data book. */
export function installBoundWorldbookReadApi(book = { name: '', entries: [] }, readEntries) {
  const copy = value => JSON.parse(JSON.stringify(value));
  // Legacy public view (TavernHelper 4.13.2 @types/function/lorebook_entry.d.ts).
  // Project only the fields that survived the existing bound-book read; a
  // disabled entry is readable data, not an instruction to activate it.
  function legacyEntry(row) {
    const { position, strategy, recursion, effect } = row;
    const entry = { uid: row.uid, enabled: row.enabled, probability: row.probability };
    if (Object.hasOwn(row, 'name')) entry.comment = row.name;
    if (Object.hasOwn(row, 'content')) entry.content = row.content;
    if (position) {
      const atDepth = position.type === 'at_depth';
      entry.position = atDepth ? 'at_depth_as_' + position.role : position.type;
      entry.depth = atDepth ? position.depth : null;
      entry.order = position.order;
    }
    if (strategy) {
      entry.type = strategy.type;
      entry.scan_depth = strategy.scan_depth;
      entry.logic = strategy.keys_secondary?.logic;
      if (strategy.keys) entry.key = entry.keys = [...strategy.keys];
      if (strategy.keys_secondary?.keys) entry.filter = entry.filters = [...strategy.keys_secondary.keys];
    }
    if (recursion) {
      entry.exclude_recursion = recursion.prevent_incoming;
      entry.prevent_recursion = recursion.prevent_outgoing;
      entry.delay_until_recursion = recursion.delay_until ?? false;
    }
    if (effect) Object.assign(entry, { sticky: effect.sticky, cooldown: effect.cooldown, delay: effect.delay });
    return entry;
  }
  const api = {
    getWorldbookNames: () => book.name ? [book.name] : [],
    getCharWorldbookNames(selector = 'current') {
      if (selector !== 'current') throw Object.assign(new Error('只可读取当前作品绑定的世界书'), { code: 'ST_API_SCOPE' });
      return { primary: book.name || null, additional: [] };
    },
    async getWorldbook(name) {
      if (!book.name || name !== book.name) throw Object.assign(new Error('世界书未绑定到当前作品'), { code: 'ST_API_SCOPE' });
      if (book.entries === undefined) return readEntries(name);
      return copy(book.entries);
    },
    async getLorebookEntries(name, { filter = 'none' } = {}) {
      const binding = book;
      const rows = await api.getWorldbook(name);
      if (book !== binding) throw Object.assign(new Error('读取期间已切换世界书'), { code: 'ST_API_SCOPE' });
      const entries = rows.map(legacyEntry);
      if (filter === 'none') return entries;
      const fields = Object.entries(filter);
      return entries.filter(entry => fields.every(([field, value]) => {
        if (!Object.hasOwn(entry, field)) return false;
        const actual = entry[field];
        if (typeof actual === 'string') return actual.includes(value);
        if (Array.isArray(actual)) return Array.isArray(value) && value.every(item => actual.includes(item));
        return actual === value;
      }));
    },
  };
  Object.assign(window, api);
  window.TavernHelper = Object.freeze({ ...window.TavernHelper, ...api });
  return next => { book = next ?? { name: '', entries: [] }; };
}
