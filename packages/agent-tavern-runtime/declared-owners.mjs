import { isDeepStrictEqual } from 'node:util';
import { nonNarrativeRanges } from './memory-source-labels.mjs';
import { clone, failure, object } from './protocol.mjs';
import { isDeclaredFormulaIncrease } from './declared-formulas.mjs';
import { writerLore } from './writer-isolation.mjs';

const nameKey = /^(.+_)(?:name|姓名|名字)$/iu;
const nameDescription = /^(?:(?:角色|人物|成员|队员|NPC)\s*[0-9一二三四五六七八九十]*\s*的?)?(?:姓名|名字|全名)[。.]?$/iu;

/** Only the author's flat declaration can bind a field. A similarly named state key is not a declaration. */
export function extractDeclaredOwners(pack) {
  const groups = [], rejected = [], candidates = [], seen = new Set();
  const declarations = new Map();
  for (const rule of pack.variableUpdateRules ?? []) {
    if (rule.enabled === false || rule.disabled || rule.disable) continue;
    const { source, text } = rule;
    // The importer preserves the old sourcePath for legacy arithmetic; new template spellings have a separate origin.
    const sourcePath = rule.formulaSourcePath ?? rule.sourcePath;
    if (source !== 'variableSchema' && !/(?:^|\.)variable_?schema$/iu.test(sourcePath)) continue;
    const identity = JSON.stringify([sourcePath, text]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    let schema;
    try { schema = JSON.parse(text); }
    catch { continue; } // Prose and lists are not flat JSON field declarations.
    if (!object(schema)) continue;
    const snippets = new Map();
    for (const [snippet, key] of text.matchAll(/("(?:[^"\\]|\\.)+")\s*:\s*"(?:[^"\\]|\\.)*"/gu)) {
      const field = JSON.parse(key);
      snippets.set(field, snippets.has(field) ? null : snippet);
    }
    const keys = Object.keys(schema).filter(key => Object.hasOwn(pack.stateSchema, key));
    // A second template may only describe a status, without repeating the name field.
    for (const field of keys) {
      const entries = declarations.get(field) ?? [];
      entries.push({ label: schema[field], sourcePath, fieldPath: `${sourcePath}.${field}`,
        snippet: snippets.get(field) ?? `${JSON.stringify(field)}:${JSON.stringify(schema[field])}` });
      declarations.set(field, entries);
    }
    for (const [nameField, label] of Object.entries(schema)) {
      const prefix = nameField.match(nameKey)?.[1];
      if (!prefix) continue;
      const fields = keys.filter(key => key.startsWith(prefix));
      const info = { nameField, fields, prefix, sourcePath, fieldPath: `${sourcePath}.${nameField}`,
        snippet: snippets.get(nameField) ?? JSON.stringify(nameField) };
      if (typeof label !== 'string' || !nameDescription.test(label.trim()) || !snippets.get(nameField))
        rejected.push({ ...info, reason: 'ambiguous-name-declaration' });
      else if (pack.stateSchema[nameField]?.type !== 'string' || fields.length < 2)
        rejected.push({ ...info, reason: 'missing-group-fields' });
      else candidates.push(info);
    }
  }
  const claimed = new Set(), overlaps = new Set();
  for (const group of [...candidates, ...rejected]) for (const field of group.fields) {
    if (claimed.has(field)) overlaps.add(field);
    claimed.add(field);
  }
  for (const group of candidates) {
    const conflicts = [];
    for (const field of group.fields) {
      const entries = declarations.get(field);
      if (entries.some(row => !isDeepStrictEqual(row.label, entries[0].label)))
        conflicts.push({ field, sources: entries.map(({ label, ...source }) => source) });
    }
    if (conflicts.length) rejected.push({ ...group, reason: 'conflicting-field-declarations', blocked: true, conflicts });
    else if (group.fields.some(key => overlaps.has(key))) rejected.push({ ...group, reason: 'overlapping-groups', blocked: true });
    else groups.push(group);
  }
  return { groups, rejected };
}

/** Bind approved short names to one original character entry, not to a bag of trigger words. */
export function naturalOwnersFor(pack, { groups, rejected } = extractDeclaredOwners(pack)) {
  const enabled = row => row.enabled !== false && !row.disable && !row.disabled;
  const projected = new Map(writerLore(pack).filter(enabled).map(row => [row.id, row]));
  const byTitle = new Map(), keywords = new Map(), declaredNames = [];
  for (const [index, entry] of (pack.stCompatibility?.worldbook.entries ?? []).entries()) {
    if (!enabled(entry)) continue;
    const title = entry.comment, matches = byTitle.get(title) ?? [];
    const declarations = [...entry.content.matchAll(/^[ \t]*(?:全名|姓名)[ \t]*[：:][ \t]*([^\r\n]*)/gmu)]
      .map(([snippet, name]) => ({ snippet: snippet.trim(), name: name.replace(/[ \t]*[（(][^()（）]*[）)][ \t]*$/u, '').trim(), index }));
    declaredNames.push(...declarations);
    matches.push({ entry, index, declarations }); byTitle.set(title, matches);
    for (const key of new Set(entry.keys)) keywords.set(key, (keywords.get(key) ?? 0) + 1);
  }
  const names = groups.map(({ nameField }) => pack.stateSchema[nameField].initial);
  const frozen = rejected.filter(row => row.blocked).map(({ nameField }) => ({ nameField, owner: pack.stateSchema[nameField].initial }));
  const schemas = new Map();
  for (const rule of pack.variableUpdateRules ?? []) {
    if (rule.enabled === false || rule.disabled || rule.disable) continue;
    const path = rule.formulaSourcePath ?? rule.sourcePath;
    if (!groups.some(group => group.sourcePath === path) || schemas.has(path)) continue;
    schemas.set(path, JSON.parse(rule.text));
  }
  const bindings = groups.map(({ nameField, sourcePath: groupPath, fields }, i) => {
    const schema = schemas.get(groupPath);
    const owner = names[i], binding = { nameField, owner, aliases: [],
      statusFields: fields.filter(key => pack.stateSchema[key].type === 'string' && /^(?:当前|人物|角色)?状态[。.]?$/u.test(schema[key])),
      appearanceFields: fields.filter(key => pack.stateSchema[key].type === 'string' && /^(?:当前)?(?:着装|衣着|外观|外貌|容貌神态)[。.]?$/u.test(schema[key])),
      numericFields: fields.filter(key => ['integer', 'number'].includes(pack.stateSchema[key].type)),
      percentFields: fields.filter(key => pack.stateSchema[key].type === 'string' && /[%％]|百分比/u.test(schema[key])) };
    const matches = byTitle.get(owner);
    if (matches?.length !== 1) return binding;
    const [{ entry, index, declarations }] = matches, row = projected.get(entry.id);
    if (row?.title !== owner || row.text !== entry.content || !isDeepStrictEqual(row.keywords, entry.keys) ||
        entry.greetingIndices || entry.contextRole === 'actor' || entry.excludeActors?.includes('player')) return binding;
    if (declarations.length !== 1 || declarations[0].name !== owner) return binding;
    const sourcePath = `stCompatibility.worldbook.entries[${index}]`;
    for (const [k, alias] of entry.keys.entries()) {
      if (!/^\p{Script=Han}+$/u.test(alias) || alias === owner || !owner.endsWith(alias) || keywords.get(alias) !== 1 ||
          byTitle.has(alias) || declaredNames.some(row => row.index !== index && row.name.endsWith(alias)) ||
          frozen.some(row => row.owner.trim().endsWith(alias)) ||
          names.some((name, j) => j !== i && typeof name === 'string' && name.endsWith(alias))) continue;
      binding.aliases.push({ alias, entryId: entry.id, sourcePath, fieldPath: `${sourcePath}.keys[${k}]`,
        snippet: declarations[0].snippet, single: [...alias].length === 1 });
    }
    return binding;
  });
  return { version: 1, bindings, ...(frozen.length && { frozen }) };
}

export function activeOwnerRules(pack) {
  if (pack.declaredOwners !== 'on') return;
  const { groups, rejected } = extractDeclaredOwners(pack);
  if (!groups.length) throw failure('PACK_INVALID', '已开启角色归属，但没有可核实的作者姓名与字段分组', { rejected });
  return { groups, blocked: rejected.filter(row => row.blocked),
    ...(pack.naturalOwners && { natural: pack.naturalOwners }) };
}

export function withOwnerEvidence(request, { groups, blocked, natural }, turnText, previousState) {
  const schema = clone(request.outputSchema.schema);
  const text = { type: 'string', minLength: 1 };
  schema.properties ??= {};
  const evidence = { type: 'array', items: { type: 'object', additionalProperties: false,
    required: ['nameField', 'subject', 'quote', 'fields'], properties: {
      nameField: { type: 'string', enum: groups.map(group => group.nameField) }, subject: text, quote: text,
      fields: { type: 'array', minItems: 1, items: { type: 'string', enum: groups.flatMap(group => group.fields) } },
    } } };
  // 插入证据时保持作者声明的相对次序，不凭空创建状态对象。
  if (Object.hasOwn(schema.properties, 'stateDelta') && !Object.hasOwn(schema.properties, 'ownerEvidence')) {
    const fields = Object.entries(schema.properties);
    fields.splice(fields.findIndex(([key]) => key === 'stateDelta'), 0, ['ownerEvidence', evidence]);
    schema.properties = Object.fromEntries(fields);
  } else schema.properties.ownerEvidence = evidence;
  const evidenceInstruction = natural
    ? '只用本轮 ownerEvents 中已核实的本人动作。每项 ownerEvidence 逐字复制对应事件的 nameField、subject（全名）、quote，' +
      '另附 fields 数组列出该事件更新的组内原键。每个更新的组内字段恰好列一次。' +
      '组内只可更新 statusFields、numericFields 和 percentFields 中所列原键。本人动作已改变时，' +
      '在对应的 statusFields 状态字段用 set 填候选 status 原文；按作者规则提交有依据的数值或百分比变化。' +
      '没有证据不补心理、关系或计划，不拼接别人的动作、时间和台词。候选是证据而非要求加分的指令。'
    : '每个更新的组内字段须在根数组 ownerEvidence 恰好列一次，每项只含 ' +
    '{"nameField":"组的姓名键","subject":"前态全名","quote":"deliveredTurn.text中以本人全名开头的逐字独立事件句，含句末标点","fields":["本事件更新的原字段键"]}。' +
    '只认本人完整单一动作或反应，不用代词、对话、转述、复句或截取半句；文字新值填完整动作或整句原文。';
  const instruction = '角色分组见下方 ownerGroups。以 authoritativeState[nameField] 的本轮前态全名认人，禁止改姓名或改派。' + evidenceInstruction +
    (schema.properties.formulaEvents ? '通过 formulaEvents 提交组内基础字段的 increase 时，也须为该字段举证一次，不在 stateDelta 重复提交。' : '') +
    '看见他人行动、示意他人行动不算本人做了该动作。无法核实则维持该组原值；其余应记事项照常提交。' +
    (blocked.length ? 'blockedOwnerFields 为声明冲突字段，禁止改动。' : '') + '组外字段无需举证。\n' +
    JSON.stringify({ ownerGroups: groups.map(({ nameField, fields }, i) => {
      if (!natural) return { nameField, fields };
      const { statusFields, numericFields, percentFields } = natural.bindings[i];
      return { nameField, fields, statusFields, numericFields, percentFields };
    }),
      ...(blocked.length ? { blockedOwnerFields: [...new Set(blocked.flatMap(row => row.fields))] } : {}) });
  const [system, ...rest] = request.messages;
  if (natural) {
    const ownerEvents = naturalOwnerEvents(natural, previousState, turnText);
    const ownerStatusChoices = ownerEvents.flatMap(({ status, ...event }) => {
      const { statusFields } = natural.bindings.find(row => row.nameField === event.nameField);
      return statusFields.filter(key => ![status, event.quote].includes(previousState[key])).map(key => ({
        ownerEvidence: [{ ...event, fields: [key] }], stateDelta: { [key]: { set: status } },
      }));
    });
    const ownerInstruction = ownerEvents.length
      ? '以下是可选写法，不是更新要求。只有确有变化且符合原卡规则，才把对应片段合入回复。' +
        '同一状态键最多选一条，逐字复制 stateDelta 中的 set 和配对的 ownerEvidence，不改写、不拼接、不写剧情摘要。' +
        '数值和百分比仅按另有依据的变化填写，并在同一事件的 fields 中列出对应键。' +
        '没有变化或未采用的事件不提交证据，不提交空 fields。组外照常结算。'
      : '本楼没有本人动作证据。不写任何受管字段，ownerEvidence 留空数组。组外照常结算。';
    rest.push({ role: 'user', content: JSON.stringify({ ownerInstruction, ownerEvents, ownerStatusChoices }) });
  }
  // The prompt-cache consumer owns the last line of system, including on inherited routes.
  return { ...request, outputSchema: { ...request.outputSchema, schema },
    messages: [{ ...system, content: `${instruction}\n${system.content}` }, ...rest] };
}

// Controls, explicit plans and update data are not narration. Leave one soft break: unlike a
// blank it cannot occur inside a quote, and it cannot create a paragraph
// boundary with a neighbouring newline (e.g. before a question ending).
function ownerProse(text) {
  const spans = nonNarrativeRanges(text);
  if (!spans.length) return text;
  const parts = [];
  let cursor = 0;
  for (const { start, end } of spans) {
    parts.push(text.slice(cursor, start));
    cursor = end;
  }
  parts.push(text.slice(cursor));
  return parts.join('\u2028');
}

// Do not accept a substring cut after another actor, inside dialogue, or before a second clause.
function eventSentences(text, names) {
  const sentences = new Set();
  // Protocol blocks and examples can contain an exact sentence without it ever happening in the story.
  const narrative = ownerProse(text).replace(/<!--[\s\S]*?(?:-->|$)|```[\s\S]*?(?:```|$)|<<<XB_STATE\b[\s\S]*?(?:>>>|$)/gu, '\uFFFC')
    .replace(/<(Update(?:Variable)?|JSON_?Patch|ui_template_updates|script|style|iframe|think|analysis)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/giu, '\uFFFC');
  const quotes = [];
  const pairs = { '“': '”', '「': '」', '『': '』', '‘': '’', '"': '"' };
  // A soft wrap neither ends an event nor lets two fragments form a quote.
  for (const paragraph of narrative.replace(/\r\n?/gu, '\n').split(/\n[ \t]*\n/u)) {
    const candidates = [];
    let narration = '';
    for (const [part] of paragraph.matchAll(/[^。！？!?；;]+[。！？!?；;]?/gu)) {
      const sentence = part.trim();
      if (!quotes.length && !/[\n\u2028“”「」『』"‘’《》：:，,、<>（）()【】\[\]`\uFFFC]/u.test(sentence)) candidates.push(sentence);
      let start = 0;
      for (const { 0: mark, index } of part.matchAll(/[“”「」『』"‘’]/gu)) {
        if (mark === quotes.at(-1)) {
          quotes.pop();
          if (!quotes.length) start = index + mark.length;
        } else if (pairs[mark]) {
          if (!quotes.length) narration += part.slice(start, index) + '\uFFFC';
          quotes.push(pairs[mark]);
        }
      }
      if (!quotes.length) narration += part.slice(start);
    }
    // Keep the exact quote for evidence. Only the withdrawal check uses the bare action.
    const actions = candidates.map(sentence => sentence.replace(/[。！？!?；;]$/u, ''));
    if (candidates.length && !paragraphWithdrawn(narration, actions, names)) {
      for (const sentence of candidates) sentences.add(sentence);
    }
  }
  return sentences;
}

const pronoun = /(?:[我你他她它您咱谁]|对方|两人|二人|众人|大家|自己|彼此)/u;
// Deliberately a small positive grammar, not a guess that every mention is the agent of an event.
const modifiers = /^(?:(?:已经|已|正|又|也|终于|轻轻|慢慢|微微|突然|悄悄|立刻|主动|默默|赶紧|随即|随手|小心地|高兴地)\s*)+/u;
// Match the whole predicate. An unconstrained object would also swallow another person's embedded action.
const reaction = /^(?:点头|点了(?:点|一下)?头|摇头|摇了(?:摇|一下)?头|微?笑|笑了笑|笑出声|哭|哭出声|皱眉|皱了皱眉|脸红|红了脸|愣住|愣了一下|眨了眨眼|叹了口气|生气|停下|站起来|站起身|坐下|起身|转身|回头|挥手|挥了挥手|抬头|抬起头|低头|低下头|鼓掌|道谢|道歉|答应|拒绝|同意|受伤|恢复|醒来|睡着|开门|关门|离开|走开|走远|跑开|走了出去)(?:了|了一下|起来了?)?$/u;
const movement = /^(?:走进|走出|走到|回到|来到|进入|到达|离开|站在|坐在|停在)了?(?:教室|门口|窗边|走廊|房间|书房|家|学校|校园|办公室|教务处|资料室|图书馆|柜台前|桌边|座位上|门外|楼下|楼上|驿站)$/u;
const objectAction = /^(?:接过|接住|收起|收下|收到|拿起|拿出|拿走|放下|递出|递过|交出|送出|买下|卖掉|搬起|搬走|搬开|整理|打开|关上|推开|拉开|捡起|写完|写下|读完|翻开|合上|喝完|吃完|穿上|换上|戴上|脱下|握住|拍了拍)了?(?:[这那一两三]?[封张个份本把只杯件箱支])?(?:信|信件|信封|纸条|便签|便签纸|纸箱|箱子|书|书本|书包|笔记本|文件|文件夹|资料|照片|纪念册|通联表|门|房门|窗|窗户|钥匙|雨伞|杯子|水|茶|咖啡|面包|外套|校服|帽子|眼镜|钢笔|笔|手机|包裹|礼物)$/u;

function eventProblem({ quote, subject, fields }, { sentences, names, delta }) {
  if (!sentences.has(quote) || !quote.startsWith(subject)) return 'not-owner-sentence';
  const event = quote.slice(subject.length).trim().replace(/[。！!；;]$/u, '');
  if (names.some(name => name && (event.includes(name) || name !== subject && quote.startsWith(name))) ||
    pronoun.test(event) || /[和与跟及时]|一起|一同|随后|然后|之后|后又|让|要求|命令|[？?]/u.test(event))
    return 'ambiguous-subject';
  const predicate = event.replace(modifiers, '');
  if (![reaction, movement, objectAction].some(pattern => pattern.test(predicate))) return 'unverified-event';
  for (const field of fields) {
    const value = delta[field]?.set;
    if (typeof value === 'string' && !/^[+-]?\d+(?:\.\d+)?%?$/u.test(value) &&
      ![event, predicate, quote, subject + event].includes(value)) return 'unrelated-text';
  }
}

const nonNarrative = /panel|status|variable|example|sample|card|hud|sidebar|summary|system|template|state|示例|面板|变量|状态|结算|举例|例如|范例|样例|示范/iu;

// An explicit withdrawal invalidates the paragraph, regardless of how the speaker is named.
// Compare a negated predicate with the actual claim: denying speech need not deny a movement.
function paragraphWithdrawn(narration, clauses, names) {
  if (/才怪|才不是|才没有|并非如此|不是事实|没发生|是(?:一[种场个]?|个)?(?:假设|想象|幻想|猜测|假想|设想|错觉|幻觉)/u.test(narration) ||
      /开玩笑(?:的|而已|罢了)?(?:[。！？!?，,；;]|$)/u.test(narration)) return true;
  const denials = [...narration.matchAll(/(?:没(?:有)?|未曾?|不曾|并不)(\p{Script=Han}*)/gu)];
  if (!denials.length) return false;
  if (denials.some(([, predicate]) => !predicate)) return true;
  for (const clause of clauses) {
    for (const name of names) {
      if (!clause.startsWith(name)) continue;
      const action = clause.slice(name.length).replace(modifiers, '');
      if (action && denials.some(([, predicate]) => predicate.includes(action))) return true;
    }
  }
  return false;
}

// Only plain text and balanced prose containers. Never execute, decode or join substrings across markup.
function narrativeClauses(text, names) {
  const stack = [], lines = [];
  const prose = ownerProse(text).replace(/<!--[\s\S]*?(?:-->|$)|```[\s\S]*?(?:```|$)|<<<XB_STATE\b[\s\S]*?(?:>>>|$)/gu, '\uFFFC');
  for (const [token] of prose.matchAll(/<[^<>]*>|[^<]+|</gu)) {
    if (token.startsWith('<')) {
      const tag = token.match(/^<(\/?)([\w-]+)\b([^<>]*)>$/u);
      if (!tag) return [];
      const [, close, name, attrs] = tag;
      if (name === 'br' && !close) {
        if (!stack.length || stack.at(-1).allowed) lines.push('\n');
      } else if (close) {
        if (stack.pop()?.name !== name) return [];
        lines.push('\n\n');
      } else if (!/\/$/u.test(attrs)) {
        const allowed = /^(?:div|p|article|section)$/u.test(name) && !nonNarrative.test(attrs) &&
          !/hidden|display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\D|$)|data-/iu.test(attrs);
        stack.push({ name, allowed: allowed && (stack.at(-1)?.allowed ?? true) });
        lines.push('\n\n');
      }
    } else if (!stack.length || stack.at(-1).allowed) lines.push(token);
  }
  if (stack.length) return [];
  const pairs = { '“': '”', '「': '」', '『': '』', '‘': '’', '"': '"', '（': '）', '(': ')', '【': '】', '[': ']', '《': '》' };
  const quotes = [], clauses = [];
  let reported = false;
  // Soft line breaks remain in the source: they neither finish a sentence nor form a contiguous quote.
  for (const raw of lines.join('').replace(/\r\n?/gu, '\n').split(/\n[ \t]*\n/u)) {
    const line = raw.trim();
    if (!line || /^[ \t]*>/mu.test(line)) continue;
    const skip = reported;
    reported = /(?:[：:]|听说|据说|转述|提到|声称)$/u.test(line);
    const headings = line.matchAll(/^[ \t]*(?:#{1,6}[ \t]*)?[【\[]?([^：:\]】。！？!?，,\s]+)(?:[：:\]】\s]|$)/gmu);
    if ([...headings].some(row => nonNarrative.test(row[1]))) break;
    const paragraph = [];
    let start = 0, narration = '', visible = 0;
    for (const { 0: mark, index } of (line + '。').matchAll(/[“”「」『』"‘’（）()【】\[\]《》。！？!?；;]/gu)) {
      if (mark === quotes.at(-1)) {
        quotes.pop();
        if (!quotes.length) visible = index + mark.length;
        continue;
      }
      if (pairs[mark]) {
        if (!quotes.length) narration += line.slice(visible, index) + '\uFFFC';
        quotes.push(pairs[mark]); continue;
      }
      if (quotes.length || !/[。！？!?；;]/u.test(mark)) continue;
      // A comma does not settle whether the preceding action actually happened.
      const sentence = line.slice(start, index).trim();
      start = index + mark.length;
      if (skip || /[?？]/u.test(mark) || /[吗么呢吧，,]$/u.test(sentence) || /[，,]\s*(?:还是|或者|要不)/u.test(sentence)) continue;
      const clause = sentence.split(/[，,]/u, 1)[0];
      if (/^\p{Script=Han}+$/u.test(clause)) paragraph.push(clause);
    }
    if (!quotes.length) narration += line.slice(visible);
    if (paragraph.length && !paragraphWithdrawn(narration, paragraph, names)) clauses.push(...paragraph);
  }
  return clauses;
}

// Bound the predicate by grammatical shape, not by recognizing a character's name in free text.
// Possessed body parts must be personal; a person's friend or a quoted account is not their action.
const physicalResponse = /^(?:的|\p{Script=Han}{1,2}在\p{Script=Han}{1,4}的)(?:手|双手|手指|肩膀|双肩|身体|身子|指尖|眉头|眼睛|嘴角)(?:\p{Script=Han}{1,2}地一\p{Script=Han}|\p{Script=Han}了[进出上下回过起开][来去])$/u;
const directional = /^\p{Script=Han}(?:[进出上下回过起开][来去]|过身|了[进出上下回过起开][来去])$/u;
const ongoing = /^\p{Script=Han}着\p{Script=Han}{1,4}$/u;
const indirect = /看|见|听|望|盯|瞧|等|指|陪|催|逼|想|说|喊|请|叫|让|劝|要求|示意|转述|告诉|命令|提醒|询问|据称|似乎|仿佛|打算|准备|希望|如果|假如|计划|可能|随后|然后|之后|以后|[和与跟及时被使将要没未不别才]/u;

export function naturalOwnerEvents(natural, previousState, text) {
  const names = new Map(), candidates = [];
  const people = [...natural.bindings, ...(natural.frozen ?? [])];
  for (const { owner, nameField, aliases, appearanceFields } of natural.bindings) {
    if (!owner || previousState[nameField] !== owner || pronoun.test(owner) ||
        people.some(row => row.nameField !== nameField && row.owner === owner)) continue;
    for (const { alias, single } of [{ alias: owner, single: [...owner].length === 1 }, ...aliases]) {
      if (people.some(row => row.nameField !== nameField && previousState[row.nameField]?.trim().endsWith(alias))) continue;
      const row = { nameField, subject: owner, single, appearanceFields };
      names.set(alias, names.has(alias) ? null : row);
    }
  }
  const spellings = [...names.keys()];
  for (const quote of new Set(narrativeClauses(text, spellings))) {
    const hits = spellings.filter(name => quote.startsWith(name));
    if (hits.length !== 1) continue;
    const identity = names.get(hits[0]);
    if (!identity) continue;
    const action = quote.slice(hits[0].length);
    if (!action || pronoun.test(action) || spellings.some(name => action.includes(name))) continue;
    const predicate = action.replace(modifiers, '');
    const physical = physicalResponse.test(predicate);
    if (indirect.test(physical ? predicate.replace(/手指|指尖/u, '') : predicate)) continue;
    const continuing = ongoing.test(predicate) && identity.appearanceFields.some(key => previousState[key]?.includes(predicate));
    if (identity.single && !physical && !continuing) continue;
    if (!physical && !directional.test(predicate) && !continuing &&
        ![reaction, movement, objectAction].some(pattern => pattern.test(predicate))) continue;
    const status = action.startsWith('的') ? action.slice(1) : action;
    candidates.push({ ...identity, quote, status, physical });
  }
  return candidates.filter(event => !event.single || candidates.some(other => other.nameField === event.nameField &&
    other.status !== event.status && (!other.single || event.physical !== other.physical)))
    .map(({ nameField, subject, quote, status }) => ({ nameField, subject, quote, status }));
}

function naturalProblem(row, context, binding) {
  const event = context.events.find(item => item.nameField === row.nameField && item.subject === row.subject && item.quote === row.quote);
  if (!event) return 'unverified-event';
  for (const field of row.fields) {
    const value = context.delta[field]?.set;
    if (binding.numericFields.includes(field)) continue;
    if (binding.percentFields.includes(field) && typeof value === 'string' && /^[+-]?\d+(?:\.\d+)?[%％]$/u.test(value)) continue;
    if (!binding.statusFields.includes(field) || ![event.status, event.quote].includes(value)) return 'unrelated-text';
  }
}

/** Evidence is transient model output. Keep the original evidence in the audit, never in stateDelta. */
export function reviewDeclaredOwners({ groups, blocked = [], natural, previousState, text, delta, evidence }) {
  const names = groups.map(({ nameField }) => previousState[nameField]);
  const context = natural ? { events: naturalOwnerEvents(natural, previousState, text), delta }
    : { sentences: eventSentences(text, names), names, delta };
  const records = [], issues = [];
  for (const { nameField, fields, sourcePath, reason } of blocked) {
    const affected = fields.filter(key => Object.hasOwn(delta ?? {}, key));
    if (affected.length) records.push({ nameField, owner: previousState[nameField], fields: affected, sourcePath, status: 'rejected', reason });
  }
  const rows = Array.isArray(evidence) ? evidence : [];
  if (evidence !== undefined && !Array.isArray(evidence)) issues.push('invalid-evidence');
  const byGroup = new Map(groups.map(group => [group.nameField, []]));
  for (const row of rows) {
    if (!object(row) || Object.keys(row).length !== 4 || !byGroup.has(row.nameField) || typeof row.subject !== 'string' ||
      typeof row.quote !== 'string' || !Array.isArray(row.fields) || !row.fields.length || row.fields.some(key => typeof key !== 'string')) {
      issues.push('invalid-evidence'); continue;
    }
    byGroup.get(row.nameField).push(row);
  }
  for (const { nameField, fields: declared, sourcePath } of groups) {
    const owner = previousState[nameField], rows = byGroup.get(nameField);
    const fields = declared.filter(key => Object.hasOwn(delta ?? {}, key));
    if (!fields.length && !rows.length) continue;
    const covered = rows.flatMap(row => row.fields);
    let reason;
    if (fields.includes(nameField)) reason = 'identity-write';
    else if (typeof owner !== 'string' || !owner.trim() || owner.trim() !== owner || pronoun.test(owner) ||
      /^(?:未知|未命名|无|待定|不详|[?？-]+)$/u.test(owner) || names.filter(name => typeof name === 'string' && name.trim() === owner).length !== 1)
      reason = 'ambiguous-owner';
    else if (rows.some(row => row.subject !== owner)) reason = 'subject-conflict';
    else if (!natural && !text.includes(owner)) reason = 'owner-absent';
    else if (!rows.length) reason = 'missing-evidence';
    else if (covered.length !== fields.length || fields.some(key => !covered.includes(key))) reason = 'field-coverage';
    else for (const row of rows) {
      reason = natural ? naturalProblem(row, context, natural.bindings.find(binding => binding.nameField === nameField)) : eventProblem(row, context);
      if (reason) break;
    }
    records.push({ nameField, owner, fields, sourcePath, status: reason ? 'rejected' : 'verified', ...(reason ? { reason } : {}) });
  }
  const failed = records.filter(row => row.status === 'rejected');
  const status = issues.length || failed.length ? 'rejected' : records.length ? 'verified' : 'not-applicable';
  return { status, records, issues, ...(natural && { ownerEvents: context.events }), ...(evidence === undefined ? {} : { evidence: clone(evidence) }) };
}

// Initial review and correction compare submitted fields. Only the formula executor
// applies an increase; the final review gets its actual delta, not this projection.
function ownerProposalFields(proposal, eventFields) {
  const delta = proposal?.stateDelta;
  if (!eventFields?.length || !Array.isArray(proposal?.formulaEvents)) return delta;
  const increases = proposal.formulaEvents.filter(event => isDeclaredFormulaIncrease(event, eventFields));
  if (!increases.length) return delta;
  // A missing stateDelta is still a structure error, not a missing actor.
  const fields = Object.fromEntries(increases.map(event => [event.field, event]));
  return object(delta) ? { ...fields, ...delta } : fields;
}

export function verifyOwnerDelta({ groups, blocked, natural, previousState, text, proposal, formulaEventFields,
  delta = ownerProposalFields(proposal, formulaEventFields), correction }) {
  const review = reviewDeclaredOwners({ groups, blocked, natural, previousState, text, delta, evidence: proposal?.ownerEvidence });
  // A structural correction can repair the envelope, but cannot introduce a second actor or reassign an event.
  const original = correction?.originalProposal;
  if (object(original)) {
    const submitted = ownerProposalFields(original, formulaEventFields);
    for (const row of review.records) {
      if (row.status === 'verified' && (!object(submitted) || row.fields.some(field => !Object.hasOwn(submitted, field)))) {
        row.status = review.status = 'rejected';
        row.reason = 'correction-changed-owner-fields';
      }
    }
  }
  if (review.status !== 'rejected') return review;
  const failed = review.records.filter(row => row.status === 'rejected');
  const labels = failed.map(row => `${row.nameField}（${row.owner}）`).join('、');
  throw failure('DECLARED_OWNER_REJECTED', `角色归属无法核实：${labels || '证据格式错误'}。整笔未提交。请在本楼选择「仅重算状态」，` +
    '只提交有本人独立动作原句的变化，证据不足或声明冲突的组维持原值，其他应记事项照常提交。',
    { reason: failed[0]?.reason ?? review.issues[0], fields: failed.flatMap(row => row.fields), path: ['ownerEvidence'], declaredOwners: review });
}
