import { describeOriginalWorldbooks, describeWorldbookEntry, describeOriginalRegexes, describeRegexEntry }
  from '../../desktop-product/workshop-card-source-model.mjs';

export const CARD_BROWSER_PAGE_SIZE = 25;
export const cardBrowserBlocks = [
  ['basic', '基本信息'], ['persona', '人设'], ['greetings', '开场'], ['worldbook', '世界书'],
  ['variables', '变量'], ['regex', '正则'], ['templates', 'UI 模板'], ['prompts', '系统提示 / 后置指令'],
];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const readCardPath = (card, path) => path.reduce((node, key) => node?.[key], card);
export const cardFieldPath = path => path.reduce((text, key) => typeof key === 'number' ? `${text}[${key}]`
  : /^[A-Za-z_$][\w$]*$/.test(key) ? `${text}${text ? '.' : ''}${key}` : `${text}[${JSON.stringify(key)}]`, '');
const field = (card, path, label, fallback = '', readonly = false, encoded) => {
  const value = encoded ? readCardPath(JSON.parse(readCardPath(card, path)), encoded) : readCardPath(card, path);
  return { path, label, value, fallback, readonly, ...(encoded ? { encoded } : {}),
    address: cardFieldPath(path) + (encoded ? ` → JSON ${cardFieldPath(encoded)}` : '') };
};
const alias = (card, path, names) => [...path, names.find(name => readCardPath(card, [...path, name]) !== undefined) ?? names[0]];
const row = (block, path, title, fields, extra = {}) => ({ block, path, id: cardFieldPath(path), title, fields, ...extra });

/** Author-facing references to raw source fields; values never become a replacement card format. */
export function describeCardBrowser(card) {
  const base = object(card.data) ? ['data'] : [], scopes = [base, [...base, 'extensions'], [], ['extensions']];
  const unique = paths => paths.filter((path, index) => paths.findIndex(other => cardFieldPath(other) === cardFieldPath(path)) === index);
  const containers = names => unique(scopes.flatMap(path => names.map(name => [...path, name])))
    .filter(path => readCardPath(card, path) !== undefined);
  const blocks = Object.fromEntries(cardBrowserBlocks.map(([key, label]) => [key, { key, label, rows: [], errors: [] }]));
  blocks.basic.rows.push(row('basic', base, '基本信息', [
    field(card, [...base, 'name'], '名称'), field(card, [...base, 'description'], '描述'),
    field(card, alias(card, base, ['creator', 'author']), '作者'),
    field(card, alias(card, base, ['character_version', 'version']), '版本'), field(card, [...base, 'tags'], '标签', []),
  ]));
  const characters = unique([[...base, 'characters'], ['characters']]).filter(path => Array.isArray(readCardPath(card, path)));
  const personaPaths = characters.length ? characters.flatMap(path => readCardPath(card, path).map((_, index) => [...path, index])) : [base];
  for (const [index, path] of personaPaths.entries()) {
    if (!object(readCardPath(card, path))) { blocks.persona.errors.push(`${cardFieldPath(path)} 不是角色对象，无法逐字段编辑。`); continue; }
    blocks.persona.rows.push(row('persona', path, readCardPath(card, [...path, 'name']) || `角色 ${index + 1}`,
      [['name', '名称'], ['description', '描述'], ['personality', '性格'], ['scenario', '场景'], ['first_mes', '首条消息'], ['mes_example', '示例对话']]
        .map(([key, label]) => field(card, [...path, key], label))));
  }
  for (const path of unique([...containers(['alternate_greetings', 'alternateGreetings']),
    ...personaPaths.flatMap(path => ['alternate_greetings', 'alternateGreetings'].filter(key => readCardPath(card, [...path, key]) !== undefined).map(key => [...path, key]))])) {
    const greetings = readCardPath(card, path);
    if (!Array.isArray(greetings)) { blocks.greetings.errors.push(`${cardFieldPath(path)} 不是开场数组。`); continue; }
    greetings.forEach((text, index) => blocks.greetings.rows.push(row('greetings', [...path, index], `备选开场 ${index + 1}`,
      [field(card, [...path, index], '开场原文')])));
  }
  blocks.worldbook.containers = describeOriginalWorldbooks(card).filter(book => !book.error).map(book => ({ path: book.path, label: cardFieldPath(book.path) }));
  for (const book of describeOriginalWorldbooks(card)) {
    if (book.error) { blocks.worldbook.errors.push(`${cardFieldPath(book.path)}：${book.error}`); continue; }
    book.entries.forEach((entry, index) => {
      const path = [...book.path, ...(book.wrapped ? ['entries'] : []), index], model = describeWorldbookEntry(entry, index);
      const known = [['title', '标题'], ['keys', '关键词'], ['secondary', '副关键词'], ['content', '内容'],
        ['constant', '常驻'], ['enabled', '启用'], ['disabled', '禁用'], ['position', '位置'], ['depth', '深度']];
      const fields = known.map(([key, label]) => field(card, [...path, ...model.fields[key].path], label, model.fields[key].value));
      // Extensions and top-level spellings retain their own wire types and owning paths.
      for (const [names, label, fallback] of [
        [['probability'], '概率', 100], [['useProbability', 'use_probability'], '使用概率', false],
        [['excludeRecursion', 'exclude_recursion'], '排除递归扫描', false],
        [['preventRecursion', 'prevent_recursion'], '阻止后续递归', false],
        [['delayUntilRecursion', 'delay_until_recursion'], '仅递归时触发', false], [['recursive'], '递归', false], [['group'], '分组', ''],
      ]) {
        const owner = names.some(name => entry.extensions?.[name] !== undefined) ? [...path, 'extensions'] : path;
        fields.push(field(card, alias(card, owner, names), label, fallback));
      }
      const recursive = fields.filter(item => ['递归', '仅递归时触发'].includes(item.label)).some(item => Boolean(item.value))
        || fields.some(item => item.label === '排除递归扫描' && item.value === false);
      blocks.worldbook.rows.push(row('worldbook', path, model.title, fields, { constant: model.constant, recursive,
        search: `${model.title}\n${JSON.stringify(model.fields.keys.value)}\n${JSON.stringify(model.fields.secondary.value)}`.toLocaleLowerCase() }));
    });
  }
  for (const container of describeOriginalRegexes(card, 'sillytavern')) {
    if (container.error) { blocks.regex.errors.push(`${cardFieldPath(container.path)}：${container.error}`); continue; }
    container.entries.forEach((entry, index) => {
      const path = [...container.path, index], model = describeRegexEntry(entry, index, 'sillytavern');
      const fields = [['name', '名称'], ['find', '查找'], ['replacement', '替换'], ['flags', 'flags']]
        .map(([key, label]) => field(card, [...path, model.fields[key].key], label));
      fields.push(...[['placement', '作用域 placement', []], ['scope', '作用域 scope', ''], ['markdownOnly', '仅显示', false], ['promptOnly', '仅提示词', false]]
        .map(([key, label, fallback]) => field(card, [...path, key], label, fallback)));
      blocks.regex.rows.push(row('regex', path, model.title, fields));
    });
  }
  const templatePaths = containers(['uiTemplates', 'ui_templates']).filter(path => Array.isArray(readCardPath(card, path)));
  for (const path of templatePaths) readCardPath(card, path).forEach((template, index) => {
    const prefix = [...path, index];
    if (!object(template)) { blocks.templates.errors.push(`${cardFieldPath(prefix)} 不是模板对象。`); return; }
    blocks.templates.rows.push(row('templates', prefix, template.name || template.id || `模板 ${index + 1}`, [
      field(card, [...prefix, 'id'], 'id', '', true), field(card, alias(card, prefix, ['htmlTemplate', 'html', 'template', 'content']), 'HTML'),
      ...['bindings', 'binding', 'bind', 'variables', 'initialVariableState', 'variableState'].filter(key => Object.hasOwn(template, key))
        .map(key => field(card, [...prefix, key], `绑定 / ${key}`, '', true)),
    ]));
  });
  const schemaPaths = unique([...containers(['variableSchema', 'variable_schema']),
    ...templatePaths.flatMap(path => readCardPath(card, path).flatMap((template, index) =>
      ['variableSchema', 'variable_schema'].filter(key => template?.[key] !== undefined).map(key => [...path, index, key])))]);
  for (const path of schemaPaths) {
    const raw = readCardPath(card, path); let schema = raw, encoded = false;
    if (typeof raw === 'string') { try { schema = JSON.parse(raw); encoded = true; } catch { schema = null; } }
    if (!object(schema)) { blocks.variables.rows.push(row('variables', path, '变量声明原文', [field(card, path, '声明原文')])); continue; }
    const properties = object(schema.properties) ? ['properties'] : [];
    const declarations = readCardPath(schema, properties);
    if (!properties.length && ['$schema', '$ref', 'type', 'required', 'items'].some(key => Object.hasOwn(schema, key))) {
      blocks.variables.rows.push(row('variables', path, '变量 Schema', [field(card, path, 'Schema') ])); continue;
    }
    for (const [name, declaration] of Object.entries(declarations)) {
      const inner = [...properties, name], actual = encoded ? path : [...path, ...inner];
      const at = (suffix, label, fallback = '') => field(card, encoded ? path : [...actual, ...suffix], label, fallback, false, encoded ? [...inner, ...suffix] : undefined);
      const ownerPath = path.slice(0, -1), owner = readCardPath(card, ownerPath);
      const stateKey = ['initialVariableState', 'variableState', 'variables'].find(key => object(owner?.[key]) && Object.hasOwn(owner[key], name));
      const initial = stateKey ? field(card, [...ownerPath, stateKey, name], '初值', null)
        : at([['initialValue', 'initial', 'default', 'value'].find(key => object(declaration) && Object.hasOwn(declaration, key)) ?? 'default'], '初值', null);
      const fields = object(declaration) ? [
        at([Object.hasOwn(declaration, 'name') ? 'name' : 'title'], '名称', name), at(['type'], '类型'),
        initial,
        at(['description'], '描述'), at([['updateRule', 'updateRules', 'update_rule', 'rules'].find(key => Object.hasOwn(declaration, key)) ?? 'updateRule'], '更新规则'),
      ] : [at([], '声明 / 描述')];
      blocks.variables.rows.push(row('variables', [...path, ...inner], name, fields));
    }
  }
  blocks.prompts.rows.push(row('prompts', base, '系统提示与后置指令', [
    field(card, [...base, 'system_prompt'], '系统提示原文'), field(card, [...base, 'post_history_instructions'], '后置指令原文'),
  ]));
  return blocks;
}

export function selectCardBrowserRows(block, { query = '', filter = 'all', page = 0 } = {}) {
  const text = query.trim().toLocaleLowerCase();
  const rows = block.rows.filter(item => (!text || (item.search ?? item.title.toLocaleLowerCase()).includes(text))
    && (filter === 'all' || filter === 'constant' && item.constant || filter === 'keyword' && !item.constant || filter === 'recursive' && item.recursive));
  const pages = Math.max(1, Math.ceil(rows.length / CARD_BROWSER_PAGE_SIZE)), current = Math.min(Math.max(0, page), pages - 1);
  return { total: rows.length, pages, page: current, rows: rows.slice(current * CARD_BROWSER_PAGE_SIZE, (current + 1) * CARD_BROWSER_PAGE_SIZE) };
}
