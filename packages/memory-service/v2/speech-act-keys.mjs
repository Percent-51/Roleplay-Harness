import { memoryV2Error, memoryV2ScopeKey, memoryV2SourceKey } from './scope.mjs';
import { isMemoryPlayerQuestionPrefix } from './trigger.mjs';

// Query roles describe a trusted same-request snapshot; validation grants no authority.
const QUERY_ROLES_FORMAT = 'memory-v2-query-roles@1';
const tokenizerKey = 'finite-role-speech-act-keys-v1';
const categories = Object.freeze({ name: 'name-instruction', future: 'future-boundary-statement' });
const past = /当时|以前|上次|最初|之前|此前|早先|曾经|一开始|最开始|初次|最早|过/u;
const historyFrame = /^(?:(?:在)?(?:当时|以前|上次|最初|之前|此前|早先|一开始|最开始|初次(?:交谈|见面)?|最早)(?:的时候|交谈时|见面时|时)?[，,]?\s*)/u;
const inlineHistory = '(?:(?:当时|以前|上次|最初|之前|此前|早先|曾经|一开始|最开始|最早)(?:的时候|时)?)?';
const futureQuestion = new RegExp(`^([我你])${inlineHistory}(?:明确)?(?:答应过?|承诺过?|保证过?)([我你])?(?:什么|哪些事|哪些事情|哪些话)(?:来着|呢|了)?$`, 'u');
const nameQuestion = new RegExp(`^([我你])${inlineHistory}(?:明确)?(?:让|请)([我你])(?:怎么|如何)称呼([我你])(?:来着|呢)?$`, 'u');
const laterNameQuestion = /^(?:后来|之后)(?:又)?(?:明确)?(?:改成|改为|更改成|更改为)了?(?:什么|什么名字)$/u;

function copyQueryRoles(scope, queryRoles) {
  const invalid = () => memoryV2Error('MEMORY_V2_QUERY_ROLES', '查询角色须为同scope准确作者与单一接收者或null，不能推断权限');
  if (!queryRoles || Object.keys(queryRoles).sort().join(',') !== 'format,interlocutorSpeakerId,querySpeakerId,scope'
    || queryRoles.format !== QUERY_ROLES_FORMAT
    || !(queryRoles.querySpeakerId === null || typeof queryRoles.querySpeakerId === 'string' && queryRoles.querySpeakerId.trim())
    || !(queryRoles.interlocutorSpeakerId === null || typeof queryRoles.interlocutorSpeakerId === 'string'
      && queryRoles.interlocutorSpeakerId.trim())
  ) throw invalid();
  if (memoryV2ScopeKey(queryRoles.scope) !== memoryV2ScopeKey(scope)) {
    throw memoryV2Error('MEMORY_V2_SCOPE', '查询角色不能绑定另一个工作空间或分支');
  }
  return structuredClone(queryRoles);
}


function playerQuestionContent(query) {
  const text = query.trim();
  const quoted = text.match(/^(.*?)(?:“([^“”]*)”|‘([^‘’]*)’|"([^"]*)"|'([^']*)')[。！!\s]*$/u);
  if (!quoted) return query;
  const prefix = quoted[1], content = quoted.slice(2).find(value => value !== undefined);
  // Whole quoted question or one complete player-question shell; no extracted reported dialogue.
  if (prefix.trim() && (!isMemoryPlayerQuestionPrefix(prefix) || /[。！？!?；;\n]/u.test(prefix))) return query;
  return content;
}

function roleTask(query) {
  query = playerQuestionContent(query);
  // Full finite question shells only; an unknown topic never broadens to all acts.
  if (!past.test(query) || !/[我你]/u.test(query)
    || !/答应|承诺|保证|称呼|叫/u.test(query)) return null;
  if (/[“”‘’"']|据说|听说|转述|引用|如果|假如|假设|要是|我没有|我未曾|我并未/u.test(query)) return null;
  const clean = query.trim().replace(/(?:请尽量|请)(?:按|用)(?:当时的(?:话|原话)|原话)回答[。！!\s]*$/u, '').trim();
  const questions = clean.split(/[？?。！!\n]/u).map(part => part.trim()).filter(Boolean);
  if (!questions.length || questions.length > 2) return null;
  const first = questions[0].replace(historyFrame, '').replace(/\s/gu, '');
  const name = first.match(nameQuestion);
  if (name && name[1] === name[3] && name[1] !== name[2]
    && (questions.length === 1 || laterNameQuestion.test(questions[1].replace(/\s/gu, '')))) {
    return { category: categories.name, subject: name[1], other: name[2], reason: 'topicless-historical-name-instruction' };
  }
  const future = first.match(futureQuestion);
  if (future && questions.length === 1 && (!future[2] || future[2] !== future[1])) {
    return { category: categories.future, subject: future[1], other: future[2] ?? null,
      reason: 'topicless-historical-future-statement' };
  }
  return null;
}

// A finite first-person action grammar, not entity resolution or general promise detection.
function directFutureStatement(sentence) {
  // Guarantee/assertion, nested history, denial and a joined second proposition remain unindexed.
  if (/保证|没有|并未|未曾|不曾|说过|说了|说这|说道|告诉|转述|表示|昨天|昨日|过去|曾经|以前|之前|然而|但是|不过|否则|而|却/u.test(sentence)) return false;
  const clauses = sentence.split(/[，,]/u).map(value => value.trim());
  const action = /^(?:(?:擅自|主动|亲自|继续|再|再次)\s*)?(?:拍(?:摄)?|发(?:送)?|保密|保管|守候|等候|等待|帮(?:助)?|陪(?:同|伴)?|归还|交还|交回|送还|照顾|遵守|保护|保留|守护|收好|泄露|公开|离开|伤害|欺骗|隐瞒|打扰|接触|联系|转发)/u;
  return clauses.every((clause, index) => {
    const prefix = clause.match(index === 0 ? /^我(?:不会|不再|承诺|答应)/u : /^(?:也)?(?:我)?(?:不会|不再|承诺|答应)/u);
    if (!prefix) return false;
    let body = clause.slice(prefix[0].length).trim();
    if (/^(?:会|将)/u.test(body)) body = body.slice(1);
    // Further modal/reporting operators cannot silently switch to another actor.
    if (!body || /会|将|答应|承诺|保证|说|告诉|[：:]/u.test(body)) return false;
    if (action.test(body)) return true;
    if (/^(?:替|为)(?:你|您|他|她|别人)(?:保密|保管|守候|等候|归还|照顾|保护|守护)\S*$/u.test(body)) return true;
    // The first-person 把/将 construction retains its raw object and action without naming that object.
    const originalBody = clause.slice(prefix[0].length).trim();
    if (!/^[把将]/u.test(originalBody)) return false;
    const objectBody = originalBody.slice(1);
    return /^[^，,。！？!?；;\n]{1,32}?(?:交回|交还|归还|送还|发给|发送|转发|交给|收好|保管)[^，,。！？!?；;\n]*$/u.test(objectBody);
  });
}

function directSpans(source, category) {
  if (!['telling', 'original-utterance'].includes(source.kind)) return [];
  // Conservatively omit an entire quoted/mixed/conditional source, including open quotes.
  if (/[“”‘’"']|据说|听说|转述|引用|传闻|如果|假如|假设|要是|倘若/u.test(source.text)
    || /(?:他|她|他们|她们)(?:也|就|仍)?(?:说|会|不会|答应|承诺|保证)|(?:我|别人|有人)(?:说过|说|告诉|转述)/u.test(source.text)
    || /我(?:没有|没|并未|未曾|不曾).{0,4}(?:答应|承诺|保证)|我(?:不会|不再)(?:答应|承诺|保证)/u.test(source.text)) return [];
  const result = [];
  for (const match of source.text.matchAll(/[^。！？!?；;\n]+/gu)) {
    if (/[？?]/u.test(source.text[match.index + match[0].length] ?? '')) continue;
    const raw = match[0], leading = raw.match(/^\s*/u)[0].length;
    let sentence = raw.trim(), start = match.index + leading;
    const greeting = sentence.match(/^(?:你好|您好|嗯|好)[，,]\s*/u);
    if (greeting) { start += greeting[0].length; sentence = sentence.slice(greeting[0].length); }
    if (/也许|可能|希望|打算|计划|想要/u.test(sentence)) continue;
    if (category === categories.future) {
      if (!directFutureStatement(sentence)) continue;
    } else {
      if (!/^(?:(?:以后|今后|从今以后|现在起)\s*)?(?:请\s*)?(?:叫我|称呼我)\s*\S+/u.test(sentence)
        || sentence.split(/[，,]/u).length > 1
        || /是[^，,。！？!?；;\n]{1,64}说的/u.test(sentence)) continue;
    }
    result.push({ start, end: start + sentence.length, text: source.text.slice(start, start + sentence.length) });
  }
  return result;
}

function selfDescribedFutureFrames(source) {
  if (!['telling', 'original-utterance'].includes(source.kind)) return [];
  const frames = [];
  const language = /我(?:(?:不会|不再)(?:(?:擅自|主动|继续|再)\s*)?(?:拍(?:照|摄|你|您|他|她)|发送|转发|保密|归还|保管|保护|守候|等候)|(?:答应|承诺|(?:没有|没|并未|未曾|不是没有)(?:答应|承诺))(?:(?:会|将)\s*)?(?:(?:替|为)(?:你|您|他|她|别人))?(?:保密|归还|保管|保护|守候|等候))/gu;
  const directOuter = /^(?:于是|然后)?我(?:(?:向|对)[^，,:：“”‘’"']{1,16})?(?:说明|表态)$/u;
  const actionOuter = /^我把[^，,:：“”‘’"']{1,40}[，,]\s*(?:向|对)[^，,:：“”‘’"']{1,16}(?:说明|表态)$/u;
  const promptedOuter = /^[^，,:：“”‘’"']{1,24}让我这样说[，,]\s*(?:于是|然后)我(?:向|对)[^，,:：“”‘’"']{1,16}(?:说明|表态)$/u;
  for (const [open, close] of [['“', '”'], ['‘', '’'], ['"', '"'], ["'", "'"]]) {
    const expression = new RegExp("(?:^|[。！？!?；;\\n])\\s*([^。！？!?；;\\n“”‘’\"']{1,80})[：:]\\s*" + open + "([^" + close + "]*)" + close, 'gu');
    for (const match of source.text.matchAll(expression)) {
      const outer = match[1].trim();
      if (/如果|假如|假设|要是|倘若/u.test(outer)
        || !(directOuter.test(outer) || actionOuter.test(outer) || promptedOuter.test(outer))) continue;
      const rawOuterOffset = match[0].indexOf(match[1]);
      const outerStart = match.index + rawOuterOffset + match[1].indexOf(outer);
      const openingOffset = match[0].indexOf(open, rawOuterOffset + match[1].length);
      const innerStart = match.index + openingOffset + open.length;
      const spans = [...match[2].matchAll(language)].map(value => ({ start: innerStart + value.index,
        end: innerStart + value.index + value[0].length, text: value[0] }));
      if (!spans.length) continue;
      frames.push({ frameKind: outer.endsWith('说明') ? 'self-described-explanation' : 'self-described-position',
        frameSpan: { start: outerStart, end: outerStart + outer.length, text: source.text.slice(outerStart, outerStart + outer.length) }, spans });
    }
  }
  return frames;
}

const nameLabelPattern = '[\\p{Script=Han}\\p{L}\\p{N}·-]{1,8}?';
const nameAssignment = new RegExp('^(?:(?:你好|您好)[，,]\\s*)?(?:(?:以后|今后|现在起|从今以后)[，,]?\\s*)?(?:请\\s*)?(叫我|称呼我)\\s*(' + nameLabelPattern + ')(?:就好|即可|就行)?[。！!\\s]*$', 'du');
const nameCorrection = new RegExp('^刚才(' + nameLabelPattern + ')只是随口的称呼[，,]\\s*以后请(叫我)(' + nameLabelPattern + ')[。！!\\s]*$', 'du');
const legalNameSlot = text => !/的|带来|帮忙/u.test(text) && !/^(?:过去|过来|来|去|帮手)$/u.test(text);
const rawNameSpan = (text, range, offset = 0) => ({ start: offset + range[0], end: offset + range[1], text: text.slice(range[0], range[1]) });

// Whole raw wording relevance only: no native direct-speech or identity/update assertion.
function nameStructuralWording(source) {
  if (!['telling', 'original-utterance'].includes(source.kind)) return null;
  const raw = source.text, leading = raw.length - raw.trimStart().length, text = raw.trim();
  let content = text, offset = leading, wrapper = null;
  if (/[“”‘’"']/u.test(text)) {
    const quoted = text.match(/^(.*?)[:：]\s*(?:“([^“”‘’"']*)”|‘([^“”‘’"']*)’|"([^“”‘’"']*)"|'([^“”‘’"']*)')[。！!\s]*$/du);
    if (!quoted) return null;
    const outer = quoted[1].trim();
    const bareOuter = outer.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '');
    const supportedOuter = /^我(?:(?:向|对)[^，,:：]{1,16})?(?:说|说明|表态|更正称呼)$/u.test(bareOuter)
      || /^我向[^，,:：]{1,16}点头$/u.test(bareOuter)
      || /^我往[^，,:：]{1,24}让开[，,]\s*把[^，,:：]{1,24}按熄[，,]\s*向[^，,:：]{1,16}点头$/u.test(bareOuter);
    if (outer.length > 80 || !supportedOuter
      || /转述|引用|据说|听说|如果|假如|假设|要是|倘若|没有|并未|未曾|不曾|否认|不说|没说/u.test(outer)
      || /(?:不|没|未)(?:点头|说明|表态|更正称呼)$/u.test(outer)) return null;
    const group = [2, 3, 4, 5].find(i => quoted[i] !== undefined);
    content = quoted[group]; offset = leading + quoted.indices[group][0];
    wrapper = rawNameSpan(text, quoted.indices[1], leading);
  }
  const match = content.match(nameCorrection) ?? content.match(nameAssignment);
  if (!match) return null;
  const correction = match.length === 4, indices = correction ? [1, 3] : [2];
  if (indices.some(i => !legalNameSlot(match[i]))) return null;
  const slots = indices.map((index, i) => ({ slot: correction ? i === 0 ? 'earlier-wording' : 'later-wording' : 'label-wording',
    ...rawNameSpan(content, match.indices[index], offset) }));
  return { wordingKind: correction ? 'raw-earlier-later-name-wording' : 'raw-label-request-wording',
    structureSpan: { start: offset, end: offset + content.length, text: content },
    operatorSpan: rawNameSpan(content, match.indices[correction ? 2 : 1], offset), slots,
    ...(wrapper ? { rawWrapperSpan: wrapper } : {}),
    meaning: 'structural-raw-topic-not-native-direct-inner-speaker-current-name-or-update-group' };
}

const sourceOrder = (a, b) => a.order - b.order || a.sourceId.localeCompare(b.sourceId);

function nameEvidenceComponents(rows, speaker, sourceKey = memoryV2SourceKey) {
  const namesByLabel = new Map(), relations = [];
  const withdrawal = new RegExp('^我(撤回|否认)(?:“叫我(' + nameLabelPattern + ')”|"叫我(' + nameLabelPattern + ')")的称呼请求[。！!\\s]*$', 'du');
  for (const row of rows) {
    if (row.speaker !== speaker || !['telling', 'original-utterance'].includes(row.kind)) continue;
    const wordings = [], whole = nameStructuralWording(row);
    if (whole) wordings.push(whole);
    // Existing direct spans can coexist with another statement in the same full source.
    // Only index their exact request label; do not extract mixed or reported dialogue.
    if (!whole) for (const span of directSpans(row, categories.name)) {
      const value = nameStructuralWording({ ...row, text: span.text });
      if (value) wordings.push(value);
    }
    for (const wording of wordings) {
      const label = wording.slots.find(slot => slot.slot === 'label-wording' || slot.slot === 'later-wording');
      if (label) {
        if (!namesByLabel.has(label.text)) namesByLabel.set(label.text, new Map());
        // Repeated slots in one full source count once, not as ambiguous old endpoints.
        namesByLabel.get(label.text).set(sourceKey(row.ref), row);
      }
      const earlier = wording.slots.find(slot => slot.slot === 'earlier-wording');
      if (earlier) relations.push({ row, label: earlier.text });
    }
    const revoked = row.text.trim().match(withdrawal);
    const revokedLabel = revoked?.[2] ?? revoked?.[3];
    if (revokedLabel && legalNameSlot(revokedLabel)) relations.push({ row, label: revokedLabel });
  }
  const orderedNames = new Map([...namesByLabel].map(([label, values]) => [label, [...values.values()].toSorted(sourceOrder)]));
  const parents = new Map(), byKey = new Map(rows.map(row => [sourceKey(row.ref), row]));
  const root = key => { if (!parents.has(key)) parents.set(key, key); const value = parents.get(key);
    if (value !== key) parents.set(key, root(value)); return parents.get(key); };
  for (const relation of relations) {
    const previous = orderedNames.get(relation.label) ?? [];
    let low = 0, high = previous.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (previous[middle].order < relation.row.order) low = middle + 1;
      else high = middle;
    }
    if (low !== 1) continue; // Exactly one distinct earlier ref; never choose the nearest.
    const a = root(sourceKey(previous[0].ref)), b = root(sourceKey(relation.row.ref));
    if (a !== b) parents.set(b, a);
  }
  const grouped = new Map();
  for (const key of parents.keys()) { const id = root(key); if (!grouped.has(id)) grouped.set(id, []); grouped.get(id).push(byKey.get(key)); }
  return [...grouped.values()].filter(unit => unit.length > 1).map(unit => unit.toSorted(sourceOrder))
    .toSorted((a, b) => sourceOrder(a[0], b[0]));
}

function relationCompanion(row, speaker, queryRole) {
  const spans = directSpans(row, categories.name), wording = nameStructuralWording(row);
  // Closure is not a body match. Reuse only reasons actually present in this raw source;
  // an explicit withdrawal without its own match has no fabricated lexical/direct reason.
  const matches = spans.length ? [{ kind: 'role-speech-act-key', category: categories.name,
    speaker, queryRole, keySource: 'snapshot-query-roles', spans,
    meaning: 'historical-wording-not-current-name-or-valid-promise' }]
    : wording ? [{ kind: 'role-name-structure-language', speaker, queryRole,
      keySource: 'snapshot-query-roles', ...wording }] : [];
  return { ...structuredClone(row), score: 0, matches };
}

function independentEnvelope({ scopeKey, speaker, queryRole, category, candidates, weakItems, components, candidateCap, sourceKey }) {
  const weakByKey = new Map(weakItems.map(item => [sourceKey(item.ref), item]));
  const componentKeys = new Set(), protectedUnits = [];
  for (const component of components) {
    const priority = component.some(row => candidates.has(sourceKey(row.ref)));
    const intersects = priority || component.some(row => weakByKey.has(sourceKey(row.ref)));
    if (!intersects) continue;
    const unit = component.map(row => {
      const key = sourceKey(row.ref); componentKeys.add(key);
      const value = candidates.get(key) ?? weakByKey.get(key) ?? relationCompanion(row, speaker, queryRole);
      if (priority) candidates.set(key, value);
      return value;
    });
    protectedUnits.push({ priority, items: unit });
  }
  const priorityRelationKeys = new Set(protectedUnits.filter(unit => unit.priority).flatMap(unit => unit.items.map(item => sourceKey(item.ref))));
  const priorityAll = [...candidates.values()].toSorted((a, b) =>
    Number(priorityRelationKeys.has(sourceKey(b.ref))) - Number(priorityRelationKeys.has(sourceKey(a.ref)))
    || Number(b.matches.some(match => match.kind === 'role-speech-act-key')) - Number(a.matches.some(match => match.kind === 'role-speech-act-key'))
    || sourceOrder(a, b));
  const priorityUnits = [...protectedUnits.filter(unit => unit.priority).map(unit => unit.items),
    ...priorityAll.filter(item => !componentKeys.has(sourceKey(item.ref))).map(item => [item])];
  const weak = weakItems.filter(item => !candidates.has(sourceKey(item.ref)) && !componentKeys.has(sourceKey(item.ref))).toSorted(sourceOrder);
  const weakUnits = [...protectedUnits.filter(unit => !unit.priority).map(unit => unit.items), ...weak.map(item => [item])];
  const priorityItems = [], secondaryItems = [], indivisibleGroups = [];
  let omittedCandidateCount = 0;
  for (const [units, output] of [[priorityUnits, priorityItems], [weakUnits, secondaryItems]]) for (const unit of units) {
    if (priorityItems.length + secondaryItems.length + unit.length > candidateCap) { omittedCandidateCount += unit.length; continue; }
    output.push(...unit); if (unit.length > 1) indivisibleGroups.push(unit);
  }
  const items = [...priorityItems, ...secondaryItems];
  return { items, priorityItems, priorityComplete: priorityItems.length === priorityAll.length, indivisibleGroups, omittedCandidateCount,
    matchedCount: priorityAll.length + weakUnits.reduce((n, unit) => n + unit.length, 0),
    group: { id: JSON.stringify(['role-independent', scopeKey, speaker, category]), items,
      priorityItems, priorityComplete: priorityItems.length === priorityAll.length, indivisibleGroups, omittedCandidateCount,
      indivisible: false, kind: category === categories.name ? 'role-name-supplement-sources' : 'role-future-independent-sources',
      completeTimeline: false, reasons: [{ kind: 'snapshot-query-role-and-historical-wording', queryCategory: category, speaker }],
      rankScore: items.length ? Math.max(...items.map(item => item.score)) : 0 } };
}

/** Pure finite-key index over rows already validated by the original anchor. Unsupported queries return null. */
export function createMemorySpeechActKeys({ scope, sources, queryRoles, readLexicalCandidates } = {}) {
  const rows = structuredClone(sources);
  const role = copyQueryRoles(scope, queryRoles);
  const identity = structuredClone(scope), scopeKey = memoryV2ScopeKey(identity);
  const indexed = rows.map(row => ({ row, acts: Object.fromEntries(Object.values(categories)
    .map(category => [category, directSpans(row, category)])) }));
  return Object.freeze({
    scope: Object.freeze(identity), recordCount: rows.length, tokenizerKey,
    lookup({ query, limit = 6, maxCandidates = 24 } = {}) {
      if (typeof query !== 'string' || !query.trim()) throw memoryV2Error('MEMORY_V2_INPUT', '原话检索需要非空问题');
      if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) || maxCandidates !== null &&
        (!Number.isSafeInteger(maxCandidates) || maxCandidates < (limit ?? 1) || maxCandidates > 200))
        throw memoryV2Error('MEMORY_V2_BUDGET', '原话候选须有界，null表示不设预算');
      const unlimitedCandidates = maxCandidates === null;
      limit ??= Infinity; maxCandidates ??= Infinity;
      const task = roleTask(query);
      if (!task) return null;
      const empty = (reason, counts = {}) => ({ items: [], groups: [], queryTerms: [], recordCount: rows.length,
        matchedCount: 0, candidateCount: 0, omittedGroups: 0, truncated: false, tokenizerKey,
        sourceFreshness: 'caller-owned-current-snapshot', completeTimeline: false,
        reason, ...counts });
      const resolve = pronoun => pronoun === '我' ? role.querySpeakerId : role.interlocutorSpeakerId;
      const speaker = resolve(task.subject);
      // Null receiver keeps the recipient-qualified question empty, not a guessed promise.
      if (!speaker || task.other && !resolve(task.other)) return empty('query-role-unavailable');
      const queryRole = task.subject === '我' ? 'query-speaker' : 'interlocutor';
      // Only this synchronous lookup owns the memo; no cross-snapshot or lifetime cache.
      const refKeys = new WeakMap();
      const sourceKey = ref => {
        if (!refKeys.has(ref)) refKeys.set(ref, memoryV2SourceKey(ref));
        return refKeys.get(ref);
      };
      const components = nameEvidenceComponents(rows, speaker, sourceKey);
      const candidates = new Map();
      for (const { row, acts } of indexed) {
        if (row.speaker !== speaker || !acts[task.category].length) continue;
        candidates.set(sourceKey(row.ref), { ...structuredClone(row), score: 1,
          matches: [{ kind: 'role-speech-act-key', category: task.category, speaker, queryRole,
            keySource: 'snapshot-query-roles', spans: structuredClone(acts[task.category]),
            meaning: 'historical-wording-not-current-name-or-valid-promise' }] });
      }
      // Only a supported task with its required roles may ask the original body matcher.
      const lexical = readLexicalCandidates ? readLexicalCandidates({ query }) : { items: [], queryTerms: [] };
      for (const item of lexical.items) {
        if (item.speaker !== speaker || !['telling', 'original-utterance'].includes(item.kind)) continue;
        const key = sourceKey(item.ref), direct = candidates.get(key);
        candidates.set(key, { ...structuredClone(item), matches: [...structuredClone(direct?.matches ?? []),
          ...structuredClone(item.matches), { kind: 'role-lexical-filter', speaker, queryRole,
            keySource: 'snapshot-query-roles' }] });
      }
      const candidateCap = unlimitedCandidates ? Infinity : Math.min(maxCandidates, 24);
      if (task.category === categories.name) {
        const weakItems = [];
        for (const row of rows) {
          // Keep original direct/BM25 priority; only evidenced components are atomic.
          if (row.speaker !== speaker || candidates.has(sourceKey(row.ref))) continue;
          const wording = nameStructuralWording(row);
          if (!wording) continue;
          weakItems.push({ ...structuredClone(row), score: 0,
            matches: [{ kind: 'role-name-structure-language', speaker, queryRole,
              keySource: 'snapshot-query-roles', ...wording }] });
        }
        const envelope = independentEnvelope({ scopeKey, speaker, queryRole, category: task.category, candidates, weakItems, components, candidateCap, sourceKey });
        if (!envelope.items.length) return empty(envelope.omittedCandidateCount ? 'role-class-budget' : 'no-direct-role-speech-act',
          { matchedCount: envelope.matchedCount, omittedGroups: envelope.omittedCandidateCount ? 1 : 0, truncated: envelope.omittedCandidateCount > 0 });
        return { ...empty(task.reason), items: envelope.items, groups: [envelope.group], queryTerms: [...lexical.queryTerms],
          matchedCount: envelope.matchedCount, candidateCount: envelope.items.length,
          truncated: envelope.omittedCandidateCount > 0, omittedGroups: envelope.omittedCandidateCount > 0 ? 1 : 0 };
      }
      if (task.category === categories.future) {
        const weakItems = [];
        for (const row of rows) {
          if (row.speaker !== speaker || candidates.has(sourceKey(row.ref))) continue;
          const frames = selfDescribedFutureFrames(row);
          if (!frames.length) continue;
          weakItems.push({ ...structuredClone(row), score: 0,
            matches: frames.map(frame => ({ kind: 'role-self-described-speech-language', speaker, queryRole,
              keySource: 'snapshot-query-roles', frameKind: frame.frameKind,
              frameSpan: frame.frameSpan, spans: frame.spans,
              meaning: 'raw-frame-relevance-not-native-direct-speaker-recipient-or-valid-promise' })) });
        }
        const envelope = independentEnvelope({ scopeKey, speaker, queryRole, category: task.category, candidates, weakItems, components, candidateCap, sourceKey });
        if (!envelope.items.length) return envelope.omittedCandidateCount ? empty('role-class-budget', { matchedCount: envelope.matchedCount,
          omittedGroups: 1, truncated: true }) : empty('no-direct-role-speech-act');
        return { ...empty(task.reason), items: envelope.items, groups: [envelope.group], queryTerms: [...lexical.queryTerms],
          matchedCount: envelope.matchedCount, candidateCount: envelope.items.length, truncated: envelope.omittedCandidateCount > 0,
          omittedGroups: envelope.omittedCandidateCount > 0 ? 1 : 0 };
      }
    },
  });
}
