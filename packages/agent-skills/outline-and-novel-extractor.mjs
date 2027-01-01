import { immutable, sanitizeSkillData, skillError } from './log-diagnose-and-repair.mjs';

export const NOVEL_EXTRACTION_DEFAULTS = Object.freeze({ concurrency: 3, maxOutputTokens: 4096 });
const extractionInstructions = '独立收录登记硬账、货币/物品数量和收费规则；保留原文数字、单位、时间、否定及所有准入/通行凭条条件，不把必要条件写成充分条件，不猜算数值。优先使用原文必收规则名；同一人物/地点/规则请声明 aliases，相关但不同的对象不得合并。四类数组必须完整；输出截断应报错而非提交半截草稿。';
const integer = (value, min, max, name) => {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw skillError('SKILL_LIMIT', `${name} 超出允许范围`); return value;
};
function safeBoundary(text, index) {
  return index > 0 && index < text.length && /[\uD800-\uDBFF]/.test(text[index - 1]) && /[\uDC00-\uDFFF]/.test(text[index]) ? index - 1 : index;
}
/** Lazy chunks retain exact source offsets; context overlap never counts as a second event. */
export function* sliceNovelText(text, { maxChars = 6000, overlap = 240 } = {}) {
  if (typeof text !== 'string') throw skillError('SKILL_TEXT', '小说正文须为文本');
  integer(maxChars, 64, 1_000_000, 'maxChars'); integer(overlap, 0, Math.floor(maxChars / 4), 'overlap');
  let start = 0, index = 0;
  while (start < text.length) {
    let end = safeBoundary(text, Math.min(start + maxChars, text.length));
    if (end < text.length) {
      const region = text.slice(start, end); let boundary = 0;
      for (const match of region.matchAll(/(?:\r?\n)(?=(?:第[^\n]{1,24}[章节幕]|Chapter\s+\w+|#{1,6}\s))|\r?\n\s*\r?\n|[。！？][”’」』]*|[.!?](?=\s)/gi)) {
        const candidate = match.index + match[0].length;
        if (candidate >= maxChars / 2) boundary = candidate;
      }
      if (boundary) end = safeBoundary(text, start + boundary);
    }
    yield Object.freeze({ id: `chunk-${index + 1}`, index, start, end, text: text.slice(start, end) });
    if (end === text.length) break;
    start = safeBoundary(text, end - overlap); index++;
  }
}
const nameKey = name => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
function text(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw skillError('SKILL_EXTRACTION_SCHEMA', `${name} 须为非空文本`); return value.trim();
}
function validateExtraction(input) {
  const clean = sanitizeSkillData(input);
  if (!clean || Object.keys(clean).some(key => !['characters', 'locations', 'worldbook', 'relationships'].includes(key)))
    throw skillError('SKILL_EXTRACTION_SCHEMA', '提取结果仅接受四类声明条目');
  for (const kind of ['characters', 'locations', 'worldbook', 'relationships']) {
    if (!Array.isArray(clean?.[kind]) || clean[kind].length > 2000) throw skillError('SKILL_EXTRACTION_SCHEMA', '提取器须返回四类数组，每类单片最多 2000 条');
    for (const row of clean[kind]) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw skillError('SKILL_EXTRACTION_SCHEMA', '提取条目须为对象');
      const allowed = kind === 'relationships' ? ['from', 'to', 'description'] : ['name', 'aliases', 'description', 'keywords'];
      if (Object.keys(row).some(key => !allowed.includes(key))) throw skillError('SKILL_EXTRACTION_SCHEMA', '提取条目包含未声明字段，请先明确映射');
      if (kind === 'relationships') { text(row.from, 'from'); text(row.to, 'to'); text(row.description, 'description'); }
      else {
        text(row.name, 'name');
        for (const key of ['aliases', 'keywords']) if (row[key] !== undefined && (!Array.isArray(row[key]) || row[key].some(x => typeof x !== 'string' || !x.trim())))
          throw skillError('SKILL_EXTRACTION_SCHEMA', '别名/关键词须为文本数组');
        if (row.description !== undefined && typeof row.description !== 'string') throw skillError('SKILL_EXTRACTION_SCHEMA', 'description 须为文本');
      }
    }
  }
  return clean;
}

const kinds = ['characters', 'locations', 'worldbook'];
function synonymGroups(input) {
  const clean = sanitizeSkillData(input);
  if (!clean || typeof clean !== 'object' || Array.isArray(clean) || Object.keys(clean).some(key => !kinds.includes(key)))
    throw skillError('SKILL_SYNONYMS', '同义组仅接受人物、地点与世界书');
  for (const groups of Object.values(clean)) {
    if (!Array.isArray(groups) || groups.length > 2000 || groups.some(group => !Array.isArray(group) || group.length < 2 || group.length > 32 || group.some(name => typeof name !== 'string' || !name.trim())))
      throw skillError('SKILL_SYNONYMS', '同义组须为至少两个非空名称的数组');
  }
  return clean;
}
const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function declaredAliases(extractions, kind, source, groups) {
  const found = [...groups];
  for (const result of extractions) for (const row of result[kind]) {
    for (const match of source.matchAll(new RegExp(`${escapePattern(row.name.trim())}[（(](?:又称|也称|别名为|别名[:：])\\s*([^）)\\n]+)[）)]`, 'g'))) {
      const aliases = match[1].split(/[、，,]/).map(name => name.trim()).filter(Boolean);
      if (aliases.length) found.push([row.name, ...aliases]);
    }
  }
  return found;
}

/** Select normative source sentences, not incidental inventory events or guessed quantities. */
function sourceRuleEvidence(source) {
  const required = [];
  for (const match of source.matchAll(/必须收录的世界书规则(?:是|为|包括)\s*([^。\n]+)/g))
    required.push(...match[1].split(/[、，,和及]/).map(name => name.trim()).filter(Boolean));
  const rules = [];
  for (const match of source.matchAll(/[^\n。！？]+[。！？]?/g)) {
    const sentence = match[0].trim();
    if (!sentence || /必须收录的世界书规则/.test(sentence)) continue;
    const normative = /必须|须|仅|才|不得|不许|禁止|不接受|不由|不能|任何.*要|按.*(?:收|登记|记账|变化)|每.*(?:收|扣|限|减|增|支付|消耗)/.test(sentence);
    const ledger = /金钱|货币|金币|银币|铜币|金额|余额|价格|费用|收费|税|库存|存量|货物|物品|道具|数量|硬账|债务/.test(sentence);
    const access = /通行|准入|入场|入城|放货|过桥|桥门|开门|放行|通关|门禁|登记凭条/.test(sentence);
    const names = required.filter(name => {
      const stem = name.replace(/(?:通行|准入|规则|钟声)$/, '');
      return sentence.includes(name) || stem.length >= 2 && sentence.includes(stem) ||
        /硬账|记账/.test(name) && ledger && /按登记|按.*记账|数量.*登记|登记.*变化/.test(sentence);
    });
    const namedConstraint = names.length > 0 && /只|不|每日|每次/.test(sentence);
    if ((!normative || !ledger && !access) && !namedConstraint) continue;
    const start = match.index + match[0].indexOf(sentence);
    for (const name of names.length ? names : [null]) rules.push({ name, kind: access ? 'access' : ledger ? 'ledger' : 'rule', text: sentence, start, end: start + sentence.length });
  }
  return { required: [...new Set(required)], rules };
}

function addSourceRules(results, chunks, evidence) {
  const modelRows = results.flatMap(result => result.worldbook), summaries = [];
  evidence.rules.forEach((rule, index) => {
    if (!rule.name) {
      const matching = modelRows.filter(row => rule.text.includes(row.name.trim())).sort((a, b) => b.name.length - a.name.length);
      rule.name = matching[0]?.name.trim() ?? `${rule.kind === 'access' ? '准入条件' : '硬账规则'} ${index + 1}`;
    }
    const stem = rule.name.replace(/(?:通行|准入|规则|钟声)$/, '');
    const aliases = stem !== rule.name && stem.length >= 2 && rule.text.includes(stem) ? [stem] : [];
    chunks.forEach((chunk, chunkIndex) => {
      if (rule.start < chunk.end && rule.end > chunk.start) results[chunkIndex].worldbook.push({ name: rule.name, aliases, description: rule.text, keywords: [rule.name], sourceRule: true });
    });
  });
  return summaries;
}

function mergeEntities(extractions, kind, prefix, groups = [], overriddenSummaries = []) {
  const rows = extractions.flatMap((chunk, index) => chunk[kind].map(row => ({ row, index }))), parents = rows.map((_, index) => index), identities = new Map();
  const root = index => { while (parents[index] !== index) { parents[index] = parents[parents[index]]; index = parents[index]; } return index; };
  for (let index = 0; index < rows.length; index++) {
    for (const name of [rows[index].row.name, ...(rows[index].row.aliases ?? [])]) {
      const key = nameKey(name);
      if (identities.has(key)) { const a = root(index), b = root(identities.get(key)); parents[Math.max(a, b)] = Math.min(a, b); }
      else identities.set(key, index);
    }
  }
  for (const group of groups) {
    const indices = group.map(name => identities.get(nameKey(name))).filter(index => index !== undefined);
    // Register virtual aliases too: a later group may connect them to a real entity.
    const first = indices.length ? indices[0] : parents.length;
    if (!indices.length) parents.push(first);
    for (const index of indices.slice(1)) { const a = root(first), b = root(index); parents[Math.max(a, b)] = Math.min(a, b); }
    for (const name of group) identities.set(nameKey(name), first);
  }
  const groupedRows = new Map();
  rows.forEach((entry, index) => { const id = root(index); if (!groupedRows.has(id)) groupedRows.set(id, []); groupedRows.get(id).push(entry); });
  const output = [], lookup = new Map();
  for (const [groupRoot, entries] of groupedRows) {
    const sourceRows = entries.filter(x => x.row.sourceRule), name = (sourceRows[0] ?? entries[0]).row.name.trim();
    const descriptions = [...new Set((sourceRows.length ? sourceRows : entries).map(x => x.row.description?.trim()).filter(Boolean))];
    const groupAliases = groups.filter(group => group.some(alias => identities.has(nameKey(alias)) && root(identities.get(nameKey(alias))) === groupRoot)).flat();
    const aliases = [...new Set([...entries.flatMap(x => [x.row.name, ...(x.row.aliases ?? [])]), ...groupAliases].map(x => x.trim()))].filter(x => nameKey(x) !== nameKey(name));
    const entity = { id: `${prefix}-${output.length + 1}`, name, aliases, description: descriptions.join('\n'),
      keywords: [...new Set(entries.flatMap(x => x.row.keywords ?? []))], sourceChunks: [...new Set(entries.map(x => x.index))] };
    output.push(entity);
    for (const alias of [name, ...aliases]) lookup.set(nameKey(alias), entity.id);
    if (sourceRows.length) for (const entry of entries.filter(x => !x.row.sourceRule && x.row.description && !descriptions.includes(x.row.description)))
      overriddenSummaries.push({ name, description: entry.row.description, sourceChunk: entry.index });
  }
  return { output, lookup };
}

function friendship(description) {
  const match = description.normalize('NFKC').trim().match(/^(?:(?:相识|认识)?(\d+|[零一二两三四五六七八九十百千]+)年(?:的)?)?(老友|朋友|挚友)$/);
  if (!match) return null;
  const raw = match[1]; let duration = raw ?? '';
  if (raw && /^\d+$/.test(raw)) duration = String(Number(raw));
  else if (raw) {
    let total = 0, digit = 0;
    for (const char of raw) {
      if ('十百千'.includes(char)) { total += (digit || 1) * ({ 十: 10, 百: 100, 千: 1000 }[char]); digit = 0; }
      else digit = ({ 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }[char]);
    }
    duration = String(total + digit);
  }
  return { predicate: match[2], duration };
}
function mergeRelationships(results, characters) {
  const pairs = new Map();
  results.forEach((result, index) => result.relationships.forEach(row => {
    const from = characters.lookup.get(nameKey(row.from)), to = characters.lookup.get(nameKey(row.to));
    if (!from || !to) throw skillError('SKILL_RELATIONSHIP_REFERENCE', '关系端点未出现在提取人物中；不自动臆造人物');
    const key = JSON.stringify([from, to]), list = pairs.get(key) ?? [];
    let existing = list.find(item => item.description === row.description.trim());
    if (!existing) { existing = { from, to, description: row.description.trim(), sourceChunks: [] }; list.push(existing); }
    existing.sourceChunks.push(index); pairs.set(key, list);
  }));
  return [...pairs.values()].flatMap(list => {
    const remove = new Set();
    list.forEach((item, index) => {
      const detail = friendship(item.description); if (!detail) return;
      const equal = list.findIndex((other, otherIndex) => otherIndex < index && friendship(other.description)?.predicate === detail.predicate && friendship(other.description)?.duration === detail.duration);
      if (equal >= 0) { list[equal].sourceChunks.push(...item.sourceChunks); remove.add(index); return; }
      if (detail.duration) return;
      const specific = list.map((other, i) => ({ i, detail: friendship(other.description) })).filter(other => other.detail?.predicate === detail.predicate && other.detail.duration);
      // Unqualified summary is redundant only when the observed duration is unambiguous.
      if (new Set(specific.map(other => other.detail.duration)).size === 1) {
        list[specific[0].i].sourceChunks.push(...item.sourceChunks); remove.add(index);
      }
    });
    return list.filter((_, index) => !remove.has(index)).map(row => ({ ...row, sourceChunks: [...new Set(row.sourceChunks)].sort((a, b) => a - b) }));
  });
}

export async function extractNovelDraft({ text: source, extractor, concurrency = NOVEL_EXTRACTION_DEFAULTS.concurrency, chunkOptions,
  maxOutputTokens = NOVEL_EXTRACTION_DEFAULTS.maxOutputTokens, synonyms = {}, signal, onDiagnostic = () => {} } = {}) {
  integer(concurrency, 1, 3, 'concurrency');
  integer(maxOutputTokens, 1, 1_000_000, 'maxOutputTokens');
  const groups = synonymGroups(synonyms);
  if (typeof extractor !== 'function') throw skillError('SKILL_EXTRACTOR', '须连接受控模型提取器');
  if (typeof source !== 'string') throw skillError('SKILL_TEXT', '小说正文须为文本');
  const publicSource = sanitizeSkillData(source), evidence = sourceRuleEvidence(publicSource);
  const chunks = sliceNovelText(publicSource, chunkOptions), results = [], chunkMetadata = [], abort = new AbortController(); let failure;
  const forward = () => abort.abort(signal.reason); signal?.addEventListener('abort', forward, { once: true }); if (signal?.aborted) forward();
  const worker = async () => {
    while (!failure && !abort.signal.aborted) {
      const next = chunks.next(); if (next.done) return;
      const chunk = next.value; chunkMetadata[chunk.index] = { id: chunk.id, start: chunk.start, end: chunk.end };
      try {
        const sourceRules = evidence.rules.filter(rule => rule.start < chunk.end && rule.end > chunk.start);
        const output = await extractor(immutable(sanitizeSkillData(chunk)), { signal: abort.signal, maxOutputTokens,
          instructions: extractionInstructions, sourceRules: immutable(structuredClone(sourceRules)) });
        abort.signal.throwIfAborted(); results[chunk.index] = validateExtraction(output);
      } catch (error) {
        if (!failure) { failure = skillError('SKILL_EXTRACTION_FAILED', `第 ${chunk.index + 1} 片提取未完成；草稿未提交`); failure.chunkIndex = chunk.index; }
        try { onDiagnostic(error); } catch { /* Diagnostics cannot admit another model call. */ }
        abort.abort(); return;
      }
    }
  };
  try {
    abort.signal.throwIfAborted();
    const settled = await Promise.allSettled(Array.from({ length: concurrency }, worker));
    signal?.throwIfAborted(); if (failure) throw failure;
    const rejected = settled.find(row => row.status === 'rejected'); if (rejected) throw rejected.reason;
    abort.signal.throwIfAborted();
  } finally { signal?.removeEventListener('abort', forward); chunks.return(); }
  const overriddenSummaries = addSourceRules(results, chunkMetadata, evidence);
  const characters = mergeEntities(results, 'characters', 'character', declaredAliases(results, 'characters', publicSource, groups.characters ?? []));
  const locations = mergeEntities(results, 'locations', 'location', declaredAliases(results, 'locations', publicSource, groups.locations ?? []));
  const worldbook = mergeEntities(results, 'worldbook', 'entry', declaredAliases(results, 'worldbook', publicSource, groups.worldbook ?? []), overriddenSummaries);
  return immutable({ draftOnly: true, coordinateSpace: 'sanitized-text', chunks: chunkMetadata,
    quality: { sourceRules: evidence.rules, overriddenSummaries, unresolvedRequiredRules: evidence.required.filter(name => !evidence.rules.some(rule => rule.name === name)) },
    draft: { format: 'agent-draft@1', characters: characters.output, locations: locations.output, worldbook: worldbook.output,
      relationships: mergeRelationships(results, characters) } });
}

export function createOutlineProgress({ nodes, completedWindow = 3, maxSummaryChars = 1200 } = {}) {
  integer(completedWindow, 0, 20, 'completedWindow'); integer(maxSummaryChars, 1, 10_000, 'maxSummaryChars');
  if (!Array.isArray(nodes) || !nodes.length) throw skillError('SKILL_OUTLINE', '大纲须有至少一个节点');
  const clean = sanitizeSkillData(nodes), ids = new Set();
  for (const node of clean) {
    if (!node || Object.keys(node).some(key => !['id', 'title', 'goal'].includes(key))) throw skillError('SKILL_OUTLINE', '大纲节点仅接受 ID、标题与当前目标');
    for (const key of ['id', 'title', 'goal']) text(node[key], key);
    if (ids.has(node.id) || node.goal.length > 2000 || node.title.length > 200 || node.id.length > 96)
      throw skillError('SKILL_OUTLINE', '节点 ID 重复或目标超出上下文预算');
    ids.add(node.id);
  }
  let index = 0, completed = [];
  const context = () => immutable({ completed: structuredClone(completed.slice(Math.max(0, completed.length - completedWindow))),
    current: clean[index] ? structuredClone(clean[index]) : null, next: clean[index + 1] ? { id: clean[index + 1].id, title: clean[index + 1].title } : null,
    done: index === clean.length, completedCount: index });
  return Object.freeze({
    context,
    completeCurrent({ nodeId, summary } = {}) {
      if (!clean[index] || clean[index].id !== nodeId) throw skillError('SKILL_OUTLINE_SEQUENCE', '只能完成当前节点，不能跳章或重放');
      text(summary, 'summary'); if (summary.length > maxSummaryChars) throw skillError('SKILL_OUTLINE_BUDGET', '完成摘要超出预算，请压缩后提交');
      completed.push({ id: nodeId, summary: sanitizeSkillData(summary) }); index++; return context();
    },
    checkpoint: () => immutable({ version: 1, completed: structuredClone(completed), currentIndex: index, nodeIds: clean.map(node => node.id) }),
    restore(input) {
      if (input?.version !== 1 || JSON.stringify(input.nodeIds) !== JSON.stringify(clean.map(node => node.id)) ||
        !Number.isSafeInteger(input.currentIndex) || input.currentIndex < 0 || input.currentIndex > clean.length ||
        !Array.isArray(input.completed) || input.completed.length !== input.currentIndex || input.completed.some((row, i) => !row || Object.keys(row).some(key => !['id', 'summary'].includes(key)) || row.id !== clean[i].id ||
          typeof row.summary !== 'string' || !row.summary.trim() || row.summary.length > maxSummaryChars))
        throw skillError('SKILL_OUTLINE_CHECKPOINT', '大纲 checkpoint 不属于本节点序列或内容无效');
      completed = sanitizeSkillData(input.completed); index = input.currentIndex; return context();
    },
  });
}
