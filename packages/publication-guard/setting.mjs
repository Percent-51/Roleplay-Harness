const normalize = value => String(value).normalize('NFKC').replace(/[\s，,。！？!?；;：“”「」『』"'《》]/gu, '');
const place = '[\\p{Script=Han}A-Za-z0-9]{0,16}(?:保健室|校医室|管理员室|茶堂|客栈|道观|中学|学校|宿舍楼|太玄观|寺|阁|宫|城|镇|山门|北门|南门|东门|西门|渡口)';
const organization = '[\\p{Script=Han}]{2,12}(?:宗|观|教|派|帮|协会|公会|联盟|王庭|王朝)';
export const SETTING_BOUNDARY_INSTRUCTION = '设定边界：语气、动作、天气和无名路人可即兴；普通临时人物和临时地点可出现，但仍是provisional，复用不变成正式设定。组织、历史、门规、世界规则、专名功法与固定地理须有原卡或世界书的同一命题出处；没有出处就省略，不借传闻编新背景。聊天和临时层不是卡内来源。';

export const settingEnabled = pack => pack?.publicationGuard?.checks?.includes('setting') === true;
const scopeKey = scope => JSON.stringify(['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].map(key => scope?.[key]));

/** 全原件，不取本轮入选条目；只保留作者文本及可回指的字段。 */
export function buildSettingSources({ original, pack, book, revision } = {}) {
  const rows = [], card = original?.data ?? original?.character ?? original;
  const add = (fieldOrEntryId, originalText, subject = '') => {
    if (typeof originalText === 'string' && originalText.trim()) rows.push({ sourceId: fieldOrEntryId,
      fieldOrEntryId, originalText, subject, cardRevision: String(revision ?? pack?.version ?? card?.character_version ?? 'unversioned') });
  };
  if (card) {
    for (const field of ['description', 'personality', 'scenario', 'first_mes', 'mes_example', 'system_prompt', 'post_history_instructions'])
      add(`card.${field}`, card[field], card.name ?? '');
    for (const [index, text] of (card.alternate_greetings ?? []).entries()) add(`card.alternate_greetings.${index}`, text, card.name ?? '');
    for (const [field, value] of Object.entries({ 'card.initialVariableState': card.initialVariableState,
      'card.initial_variable_state': card.initial_variable_state, 'card.extensions.variables': card.extensions?.variables,
      'card.extensions.initialVariableState': card.extensions?.initialVariableState, 'card.extensions.initial_variable_state': card.extensions?.initial_variable_state,
      'card.extensions.baseline_ai_update.initialState': card.extensions?.baseline_ai_update?.initialState }))
      if (value !== undefined) add(field, JSON.stringify(value));
    for (const [index, row] of (book ?? card.character_book ?? { entries: [] }).entries.entries())
      add(`worldbook.${row.id ?? index}`, row.content, row.comment ?? row.name ?? '');
  } else if (pack) {
    add('pack.premise', pack.premise, pack.title);
    for (const row of pack.characters ?? []) { add(`character.${row.id}.profile`, row.profile, row.name); add(`character.${row.id}.publicProfile`, JSON.stringify(row.publicProfile ?? {}), row.name); }
    for (const [index, text] of (pack.rules ?? []).entries()) add(`pack.rules.${index}`, text);
    for (const [index, text] of (pack.openings ?? []).entries()) add(`pack.openings.${index}`, text);
    for (const row of pack.worldbook ?? []) add(`worldbook.${row.id}`, row.text, row.title);
    for (const [key, rule] of Object.entries(pack.stateSchema ?? {})) add(`pack.stateSchema.${key}.initial`, JSON.stringify(rule.initial));
    for (const row of pack.stCompatibility?.worldbook?.entries ?? []) add(`st.worldbook.${row.id}`, row.content ?? row.text, row.comment ?? row.title);
  } else throw new Error('SETTING_SOURCE_INPUT：缺少原卡或作品原件');
  return { status: 'ready', rows };
}

/** 有限、可核对的命题抽取，不以实体名命中代替属性支持。 */
export function settingClaims(text) {
  const claims = [], add = (category, subject, predicate, value, quote) => {
    subject = subject.replace(/^(?:我们|咱们|听说|据说|所谓|一个|那个|这个|这家|那家|一家)/u, '');
    claims.push({ category, subject, predicate, value: predicate === 'organization_exists' ? subject : value, quote });
  };
  for (const match of text.matchAll(/《([^》\n]{1,30})》/gu)) {
    const prefix = text.slice(Math.max(0, match.index - 30), match.index);
    if (/(?:诀|功|剑式|剑法|步法|术)$/u.test(match[1]) || /(?:所会内功|所会外功|所会轻功|已掌握|修习|功法)[^。\n]{0,24}$/u.test(prefix))
      add('technique', match[1], 'named_technique', match[1], match[0]);
  }
  const geography = new RegExp(`(${place})(?:就|便|则|是|本来|一直|原来|正)?(?:在|位于|坐落在|通往|是唯一)([^，,。！？!?；;\n]{1,40})`, 'gu');
  for (const match of text.matchAll(geography)) {
    if (/(?:不确定|不知道|是否|问问|找找)/u.test(match[1]) ||
      /(?:不确定|不知道|是否|问问|找找)[^，,。！？!?；;\n]{0,20}$/u.test(text.slice(0, match.index)) || /(?:吗|么)[”」]?$/u.test(match[2])) continue;
    add('geography', match[1], 'fixed_location', match[2].replace(/(?:嘛|呢|哦|的)[”」]?$/u, ''), match[0]);
  }
  for (const match of text.matchAll(/(山上|后山|校内|观内|[一二三四五六七八九十\d]+楼)(?:设有|有)([\p{Script=Han}]{2,12}(?:殿|宫|保健室|校医室|祖师陵|出口))/gu))
    add('geography', match[2], 'fixed_location', match[1], match[0]);
  for (const match of text.matchAll(/每(?:月|年|逢)[^。！？\n]{0,12}(?:本门|观里|学校|门派|宗门)[^。！？\n]{0,20}(?:设|举行|收徒|收人|禁止|规定)[^，,。！？\n]*/gu))
    add('institution', '', 'organization_schedule', normalize(match[0]), match[0]);
  for (const clause of text.split(/[，,。！？!?；;\n]/u)) {
    if (/(?:祖师|创始人|开派|创立|建立)/u.test(clause) && /(?:活了|活到|岁|年|羽化|死|手迹|创立|建立|创始人|开派)/u.test(clause) ||
      /(?:前朝|历史上|曾经)/u.test(clause) && /(?:皇帝|王朝|门派|组织|战役|建国|创立|灭亡|\d+年|[一二三四五六七八九十百千]+年|方士)/u.test(clause)) {
      const subject = clause.match(new RegExp(organization, 'u'))?.[0] ?? clause.match(/(?:祖师(?:爷)?|创始人|前朝(?:[^，。]{0,8}皇帝)?)/u)?.[0] ?? '';
      add('history', subject.replace(/^(?:我们|本门)/u, ''), 'historical_fact', normalize(clause), clause);
    }
    if (/(?:拜师|入门|本门|门规|挂单|观里.{0,8}规矩|罚抄)/u.test(clause) &&
      /(?:必须|需要|得先|先练|挂单|罚抄|禁止|不许|才(?:给|能|轮)|规定)/u.test(clause))
      add('institution', clause.match(new RegExp(organization, 'u'))?.[0] ?? '', 'entry_rule', normalize(clause), clause);
    const membership = clause.match(new RegExp(`(?:属于|隶属|由.{0,6}建立|加入|是.{0,6}旗下)(?:了)?(${organization})`, 'u'));
    if (membership) {
      const namedSubject = clause.slice(0, membership.index).match(new RegExp(`(${organization})$`, 'u'))?.[1];
      if (namedSubject) add('organization_relation', namedSubject, 'organization_relation', normalize(clause), clause);
      else add('organization', membership[1], 'organization_exists', membership[1], membership[0]);
    }
    const namedOrganization = clause.match(new RegExp(`(?:名为|叫做|成立|创建|来自)(${organization})|(${organization})(?:的(?:弟子|成员)|创立|成立|负责|规定)`, 'u'));
    if (namedOrganization) add('organization', namedOrganization[1] ?? namedOrganization[2], 'organization_exists', namedOrganization[1] ?? namedOrganization[2], namedOrganization[0]);
    const world = clause.match(/((?:这|此|本)(?:个)?世界(?:的[^，。]{0,12})?)(?:能|能够|可以|必须|禁止|会|只要)([^，。]{1,30})/u);
    if (world) add('world_rule', world[1], 'world_rule', normalize(clause), clause);
  }
  return claims;
}

function supports(row, claim) {
  const source = normalize(row.originalText), subject = normalize(claim.subject);
  if (claim.category === 'technique' || claim.category === 'organization') return source.includes(subject);
  if (claim.category === 'geography') {
    if (source.includes(normalize(claim.quote))) return true;
    if (/^[一二三四五六七八九十\d]+楼$/u.test(claim.value) && new RegExp(`${escapeRegex(claim.value)}是[^。\\n]{0,20}${escapeRegex(claim.subject)}`, 'u').test(row.originalText)) return true;
    return settingClaims(row.originalText).some(fact => fact.category === 'geography' && normalize(fact.subject) === subject && normalize(fact.value) === normalize(claim.value)) ||
      // 作者常用 YAML：同主体的“位置: …”，不借另一条目的一楼。
      row.originalText.split(/\n(?=\S)/u).some(section => section.includes(claim.subject) &&
        new RegExp(`(?:位置|位于|地点|坐落)[：:]?\\s*${escapeRegex(claim.value)}`, 'u').test(section));
  }
  return source.includes(claim.value);
}
const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

export function localSettingConflict({ authority, sentence }) {
  const index = authority.settingSources;
  if (!index || index.status !== 'ready' || !Array.isArray(index.rows)) throw new Error(`SETTING_SOURCE_UNAVAILABLE：卡内来源表未就绪${index?.message ? '；' + index.message : ''}`);
  const unsupported = settingClaims(sentence.text).filter(claim => !index.rows.some(row => supports(row, claim)));
  if (unsupported.length) return { ruleId: 'unsupported_setting', reason: 'unsupported_setting', sourceStatus: 'ready',
    sourceIds: [], propositions: unsupported };
}

/** 只识别能从已发表文本回指的临时发现；不要求额外模型回合。 */
export function provisionalDiscoveries(text, index) {
  const found = [], add = (kind, name, detail) => {
    if (!name || index.rows.some(row => row.originalText.includes(name)) || found.some(row => row.kind === kind && row.name === name)) return;
    found.push({ kind, name, detail });
  };
  for (const match of text.matchAll(/(?:自称|名叫|叫作|我叫|名字是)[\s“「"']*([\p{Script=Han}]{2,6})(?=[，,。！？!?；;”」"'\s]|$)/gu)) add('person', match[1], match[0]);
  for (const match of text.matchAll(/(?:贫道|在下)([\p{Script=Han}]{2,3})[，,]\s*(?:是|见过|向)/gu)) add('person', match[1], match[0]);
  for (const match of text.matchAll(/(?:路边|街边|门旁|眼前)[^。！？\n]{0,16}?(?:临时[^。！？\n]{0,10})?(小?茶棚|小?茶摊|帐篷|摊位)/gu)) add('place', match[1], match[0]);
  return found;
}

export function updateProvisionalEntities({ previous = [], text, input = '', sources, scope, cycle = 1, parentId = null, turn, sourceMessageId, continuedFrom }) {
  const key = scopeKey(scope);
  const rows = previous.filter(row => row.status === 'provisional' && row.cycle === cycle && scopeKey(row.scope) === key).map(row => structuredClone(row));
  // A continuation can complete a name across the join or change the whole
  // display. Compare discoveries before allocating ids, not raw suffixes.
  const alreadyVisible = continuedFrom === undefined ? [] : provisionalDiscoveries(continuedFrom, sources);
  const mentioned = name => text.includes(name) && (continuedFrom === undefined || !continuedFrom.includes(name) ||
    text.split(name).length > continuedFrom.split(name).length);
  for (const row of rows) {
    if (turn > row.firstSeenTurn && (mentioned(row.name) || input.includes(row.name))) {
      row.retained = true; row.lastSeenTurn = turn;
    }
  }
  // Deleting an earlier discovery can leave a sparse suffix in this reply.
  let next = rows.length + 1, occupied;
  for (const item of provisionalDiscoveries(text, sources)) {
    if (alreadyVisible.some(row => row.kind === item.kind && row.name === item.name)) continue;
    if (rows.some(row => row.kind === item.kind && row.name === item.name && row.parentId === parentId)) continue;
    occupied ??= new Set(rows.map(row => row.id));
    while (occupied.has(`provisional:${sourceMessageId}:${next}`)) next++;
    rows.push({ ...item, id: `provisional:${sourceMessageId}:${next++}`, status: 'provisional', scope: structuredClone(scope), cycle, parentId,
      origin: 'improvised', sourceMessageId, firstSeenTurn: turn, lastSeenTurn: turn, retained: false });
  }
  return rows;
}

export function rebuildAgentProvisional(pack, session, publishedText) {
  const scope = { workspaceId: session.workspaceId, runtimeId: 'agent-tavern', workId: pack.id, sessionId: session.sessionId, branchId: session.branchId };
  const sources = buildSettingSources({ pack }), byCycle = new Map(), ordinals = new Map();
  const ordinal = ({ kind, name }) => {
    const key = kind + ':' + name;
    if (!ordinals.has(key)) ordinals.set(key, ordinals.size + 1);
    return ordinals.get(key);
  };
  for (const [index, turn] of session.turns.entries()) {
    const cycle = turn.memoryCycle ?? turn.pendingArchive?.cycle ?? turn.settlementInput?.cycle ?? session.cycle ?? 1;
    const previous = byCycle.get(cycle) ?? [];
    const text = publishedText ? publishedText(turn.text) : turn.text;
    // Old AT receipts numbered all discoveries, including suggestions. Reserve
    // those suffixes without treating the hidden text as a sighting or mention.
    if (text !== turn.text) for (const item of provisionalDiscoveries(turn.text, sources)) ordinal(item);
    const rows = updateProvisionalEntities({ previous, text, input: turn.input,
      sources, scope, cycle, turn: index + 1, sourceMessageId: turn.id });
    // Keep v1's first-discovery suffix for existing IDs. A namesake in
    // another cycle has its own source turn and never inherits retention.
    for (let i = previous.length; i < rows.length; i++) {
      rows[i].id = `provisional:${turn.id}:${ordinal(rows[i])}`;
    }
    byCycle.set(cycle, rows);
  }
  return [...byCycle.values()].flat();
}

export function provisionalForPrompt(rows = [], scope, cycle = 1) {
  return rows.filter(row => row.status === 'provisional' && row.cycle === cycle && scopeKey(row.scope) === scopeKey(scope))
    .map(({ id, kind, name, detail, status, retained }) => ({ id, kind, name, detail, status, retained }));
}
