import { compileLegacyWorkshopVariables, legacyWorkshopError } from './legacy-workshop-card/variables.mjs';
import { applyTemplatePatch, consumeUiTemplateUpdates, uiTemplateUpdateDialect } from './legacy-workshop-card/ui-template-updates.mjs';
import { findUpdateMarkupBlocks } from './mvu-update-markup.mjs';
import { mergeStVariables } from '../st-shell-semantics.mjs';
import { protectedSpans } from '../workshop-semantics.mjs';
import { hasVisibleAuthorContent, visibleAuthorText } from '../html-author-panels.mjs';
import { dictionaryValidator, sessionDictionaries } from './session-update-dictionaries.mjs';
import { objectPathExpander, sessionObjectPaths, uniqueMembers } from './session-update-object-paths.mjs';
import { directObjectTail } from './session-object-updates.mjs';

// A display binding such as {{person.name}} is not a write declaration.
export function declaresLeafPaths({ variableSchema }) {
  if (typeof variableSchema !== 'string') return false;
  const [heading, ...lines] = variableSchema.trim().split(/\r?\n/).map(line => line.trim());
  if (heading !== '【更新规则】') return false;
  const rules = [];
  for (const line of lines) {
    if (line.startsWith('【')) break;
    rules.push(line.replace(/^\d+\.\s*/, ''));
  }
  return rules.some(rule => rule.startsWith('只写本轮变化的叶子路径，禁止整数组或整对象重写')) &&
    rules.some(rule => rule.startsWith('路径用点号：'));
}

export function sessionUpdatePrompt(template, state) {
  if (!template?.updateDialect?.leafPaths) return template?.prompt;
  const arrays = template.fields.filter(({ field }) => Array.isArray(state[field]));
  if (!arrays.length) return template.prompt;
  const lengths = Object.fromEntries(arrays.map(({ field }) => [field, state[field].length]));
  return template.prompt + '\n仅在原卡允许追加时使用；本轮各数组首个可追加下标：' + JSON.stringify(lengths);
}

function containsArray(value) {
  return Array.isArray(value) || (value !== null && typeof value === 'object' && Object.values(value).some(containsArray));
}

export function compileSessionUpdates(template, updateInstructions, explicitDirect = false, objectRule) {
  const { id, variableSchema } = template;
  let fields;
  try {
    fields = compileLegacyWorkshopVariables(template, 0).fields;
  } catch (error) {
    // An unsupported author schema must not prevent the player from opening the card.
    if (!error.code?.startsWith('LEGACY_WORKSHOP_')) throw error;
    return { id, unsupported: true };
  }
  if (explicitDirect) return { id, fields, explicitDirect, updateDialect: { directOnly: true } };
  const updateDialect = objectRule ? { directOnly: true } : uiTemplateUpdateDialect(template);
  // The book already provides the entire instruction. Schema defaults are not the current state.
  if (objectRule?.single === 'fields') return { id, fields, updateDialect, objectRule };
  if (declaresLeafPaths(template)) updateDialect.leafPaths = true;
  const dictionaries = updateDialect.leafPaths ? [] : sessionDictionaries(template);
  const typed = dictionaries.filter(row => row.type), sampled = dictionaries.filter(row => row.sample);
  const indexed = dictionaries.filter(row => row.index);
  const objectPaths = !objectRule && !updateDialect.leafPaths && !dictionaries.length && sessionObjectPaths(template, updateInstructions);
  const wholeArrays = !updateDialect.directOnly && !updateDialect.leafPaths && !objectPaths && !dictionaries.length &&
    fields.some(field => !field.readonly && containsArray(field.initial));
  const format = updateDialect.directOnly ? '直接写变化的字段对象，不加外层包装' :
    `原卡指定直接提交时只写变化的字段对象；否则格式为 {"updates":[{"id":${JSON.stringify(id)},"variables":{}}]}，没有变化则用 {"updates":[]}`;
  const declaration = JSON.stringify({
    ...(typeof updateInstructions === 'string' && updateInstructions.trim() && { updateInstructions }), variableSchema,
  });
  const prompt = ['原卡角色面板：以下作者声明仅用于回复末尾的面板记录。记录员的职责、取值依据与返回格式只在这一步生效。',
    declaration,
    '声明中的目标回复，指这一次正在生成的本轮回复，不是历史中的上一楼。',
    '在末尾用一对 <ui_template_updates> 和 </ui_template_updates> 包住合法 JSON。',
    '字符串内引用原话时用中文引号，或转义英文双引号，例如 ' + JSON.stringify('他回答"好"') + '。',
    updateDialect.leafPaths ? format + '。按原卡点号路径写入叶子字段，追加数组从当前长度开始，不重复已有下标。' :
      objectPaths && Object.values(objectPaths).some(Boolean) ? format +
        '。用原卡字段表中无同名歧义的点路径作键，只写变化的对象叶子，不与同一对象整块混写。数组有变化时用原字段名提交完整数组，不写下标。' :
      `${format}。按 stat_data 中实际对象层级提交增量；只写变化的声明字段，合并时保留未写的同级字段。点路径指明字段位置，不把点路径当键名。`,
    wholeArrays && '数组（包括对象内的数组）会整体替换。未变就省略该字段；哪怕只改一项，也要按作者规则提交变化后的完整数组，保留所有仍应存在的条目。[] 会清空该数组，只有作者规则允许清空时才能使用。',
    objectRule && '单一模板只交一份直接 JSON 对象。数组变化时提交完整数组，不填模板 ID，不使用代码围栏。',
    sampled.length && '只允许在以下字典新增记录，新增时 id 必须与键相同，沿用 _schema 字段和类型：' +
      sampled.map(row => row.path.join('.')).join('、') + (typed.length ? '。' : '。其他字段须已存在。'),
    typed.length && '以下字典按原字段表允许新增键，值为声明的字符串或完整对象；已有对象可以只改变化的字段：' +
      typed.map(row => row.path.join('.')).join('、') + '。字典以外的字段须已存在。',
    indexed.length && '下列字段可按原声明新增文字记录，键只取箭头右侧的原有键；清除旧记录写空串，未提及的保留：' +
      indexed.map(row => row.path[0] + '→' + row.index).join('、') + '。',
    fields.length > 0 && fields.every(field => field.type === 'string') &&
      '本面板所有变量的值都是字符串。即使是进度或数量，也写成 "5"，不能写成数字 5。',
    '先回应玩家，按作品要求完成本轮回复，包括原作规定的正文、交互或状态栏，然后记录变化。历史中的面板数据不是正文示范，无变化时也不能用空更新代替本轮回复。',
  ].filter(Boolean).join('\n');
  return { id, fields, updateDialect, prompt, ...(objectRule && { objectRule }),
    ...(objectPaths && { objectPaths }), ...(dictionaries.length && { dictionaries }) };
}

// Template fields describe the roots. Existing leaves give the shape of nested data.
function checkTypes(current, patch, strict = false) {
  for (const [key, value] of Object.entries(patch)) {
    if (strict && !Object.hasOwn(current, key))
      throw legacyWorkshopError('LEGACY_WORKSHOP_PATH', '直写路径不在原模板或当前状态中');
    const before = current[key];
    if (!strict && before == null) continue;
    if (before === null && value === null) continue;
    if (before === null || value == null || typeof before !== typeof value || Array.isArray(before) !== Array.isArray(value))
      throw legacyWorkshopError('LEGACY_WORKSHOP_VALUE', '变量值与原有类型不符');
    if (typeof value === 'object' && !Array.isArray(value)) checkTypes(before, value, strict);
  }
}

function mergeExisting(current, patch, template) {
  // Only the dictionary validator above this merge can admit a removal. Keep
  // the original null in the receipt, not in the resulting player state.
  let changes = patch;
  const removals = [];
  for (const rule of template.dictionaries ?? []) {
    const [field] = rule.path;
    if (!rule.record || !patch[field] || typeof patch[field] !== 'object' || Array.isArray(patch[field])) continue;
    for (const [id, value] of Object.entries(patch[field])) {
      if (value !== null) continue;
      if (changes === patch) changes = { ...patch };
      if (changes[field] === patch[field]) changes[field] = { ...patch[field] };
      delete changes[field][id];
      removals.push([field, id]);
    }
  }
  checkTypes(current, changes);
  const next = mergeStVariables(current, changes);
  for (const [field, id] of removals) delete next[field][id];
  return next;
}

function validDirectBlock(template, blocks, state) {
  if (blocks.length !== 1) return false;
  const [{ protocolId, values }] = blocks;
  if (protocolId !== 'json:ui_template_updates' || !values || typeof values !== 'object' || Array.isArray(values) ||
      Object.hasOwn(values, 'updates') || (Object.hasOwn(values, 'id') && Object.hasOwn(values, 'variables'))) return false;
  const initial = Object.fromEntries(template.fields.map(field => [field.field, field.initial]));
  checkTypes(initial, values, true);
  checkTypes(state, values, true);
  return true;
}

export function replayTemplatePatch(template, state, value) {
  if (template.explicitDirect || template.objectRule) checkTypes(state, value, true);
  return applyTemplatePatch(template, state, value, {}, mergeExisting, undefined, dictionaryValidator(template, state), objectPathExpander(template));
}

function consumeObjectTail(template, text, state, onPatch) {
  const block = directObjectTail(text);
  if (!block) return { matched: false };
  if (!validDirectBlock(template, [block], state))
    throw legacyWorkshopError('LEGACY_WORKSHOP_VALUE', '面板记录需要直接变量对象');
  const updates = [];
  const candidate = applyTemplatePatch(template, state, block.values, block, mergeExisting, updates);
  onPatch(block.values);
  return { matched: true, candidate, updates };
}

function hasAssignment(value) {
  return !value || typeof value !== 'object' || Array.isArray(value) || Object.values(value).some(hasAssignment);
}

export function applySessionUpdates(template, text, native, operations) {
  if (!template || !/<ui_template_updates\b/i.test(text)) return native;
  if (template.unsupported) return { ...native, templateIssue: 'schema' };
  try {
    const accepted = [];
    const onPatch = value => {
      if (hasAssignment(value)) accepted.push({ kind: 'template', value });
    };
    const result = template.objectRule ? consumeObjectTail(template, text, native.state, onPatch) :
      consumeUiTemplateUpdates([template], text, native.state, { namespaced: false, protectExamples: true, lineFences: true,
        mergeVariables: mergeExisting, validateDictionary: dictionaryValidator(template, native.state), expandObjectPaths: objectPathExpander(template), onPatch });
    if (!result.matched) return native;
    const records = template.dictionaries?.filter(rule => rule.record || rule.index);
    if (records?.length) for (const block of result.blocks) {
      if (!block.targets.some(target => records.some(({ path }) => target.fields.includes(path[0])))) continue;
      if (block.protocolId !== 'json:ui_template_updates' || !uniqueMembers(block.rawBody, block.values))
        return { ...native, templateIssue: 'invalid' };
    }
    if (template.explicitDirect && !validDirectBlock(template, result.blocks, native.state))
      return { ...native, templateIssue: 'invalid' };
    // A native same-value patch still owns this reply, even when it changed no fields.
    if (native.changes || /<UpdateVariable\b/i.test(text) && findUpdateMarkupBlocks(text, 'update').some(block =>
      !block.discarded && /^<UpdateVariable\b/i.test(text.slice(block.start, block.contentStart))))
      return { ...native, templateIssue: 'conflict' };
    // A confirmed assignment can matter after a later deletion even when it
    // did not change this turn's value. Do not turn an omitted field into one.
    for (const action of accepted) operations?.push(action);
    return { ...native, state: result.candidate, changes: result.updates.length,
      ...(template.explicitDirect && { evidence: [{ protocolId: 'rph_session_updates:direct:1', templateId: template.id }] }) };
  } catch (error) {
    if (!/^(?:UI_TEMPLATE_UPDATE_|LEGACY_WORKSHOP_)/.test(error.code)) throw error;
    return { ...native, templateIssue: 'invalid' };
  }
}

export function templateNotice(issue) {
  const reason = issue === 'conflict' ? '本楼已按原生变量协议结算' : issue === 'schema' ? '暂不支持这份变量声明' : '更新格式或字段与原卡不符';
  return `<p role="status">${reason}，未采用本楼的面板更新。</p>`;
}

function isGeneratedReply(message) {
  const receipt = message.variableUpdate;
  return message.role === 'assistant' && message.id !== 'opening' && !message.is_hidden &&
    message.settlementCheckpoint && (receipt?.status === 'missing' || receipt?.status === 'applied') &&
    !receipt.repair && !message.templateIssue &&
    !message.revisions?.some(edit => edit.operation === 'edit' || edit.operation === 'continue');
}

// A bare envelope is evidence for an explanation, never a state mutation.
function onlyTemplateData(template, message) {
  if (!template?.prompt || !isGeneratedReply(message)) return;
  const receipt = message.variableUpdate;
  const raw = message.content.trim();
  if (/^<ui_template_updates\b/i.test(raw)) {
    const blocks = historyBlocks(raw);
    if (!blocks.length || withoutBlocks(raw, blocks).trim()) return;
    if (receipt.status === 'applied') return receipt.changes === 0 ? 'unchanged' : 'applied';
    if (receipt.status === 'missing') return 'unchanged';
    return;
  }
  if (receipt.status !== 'missing' || template.updateDialect.directOnly || !raw.startsWith('{') ||
      template.fields.some(row => row.field === 'updates')) return;
  let value;
  try { value = JSON.parse(raw); } catch { return; }
  if (Object.keys(value).length !== 1 || !Array.isArray(value.updates) || !value.updates.every(item =>
    item?.id === template.id && Object.keys(item).length === 2 && item.variables && typeof item.variables === 'object' &&
    !Array.isArray(item.variables) && Object.keys(item.variables).every(key => template.fields.some(row => row.field === key)))) return;
  return value.updates.length ? 'unwrapped' : 'empty';
}

// Only the final play view gets feedback. No submitted operation, raw text,
// authored panel, stage material or continuation comparison is changed here.
export function sessionUpdateFeedback(template, message, view, canRegenerate, templateDecoration = false) {
  if (view.authorPanel || view.displayError) return view;
  const kind = onlyTemplateData(template, message);
  let feedback, original = '';
  if (!kind) {
    // A display rule may intentionally remove the only content. Do not
    // infer an update from that fact or offer the hidden source for display.
    if (view.html.trim() || !view.appliedRuleIds?.length || view.authorScripts?.enabled ||
        !isGeneratedReply(message) || !message.content.trim()) return view;
    feedback = '按作品的显示规则处理后，这次回复没有可显示的正文。';
  } else if (kind === 'applied' || kind === 'unchanged') {
    if (hasVisibleAuthorContent(view.html) && (!templateDecoration || view.authorScripts?.enabled)) return view;
    feedback = kind === 'applied' ? '本楼只有面板更新，没有新正文。' : '本楼只有面板记录，状态未变化，没有新正文。';
  } else {
    if (visibleAuthorText(view.html) !== message.content.trim().replace(/\s+/g, ' ') ||
        /<(?:button|a|input|select|textarea|iframe|canvas|img|audio|video|svg|details)\b|\son\w+\s*=/i.test(view.html)) return view;
    feedback = '这次回复只有面板数据，缺少更新标签，未提交。';
    original = `<details><summary>查看原回复</summary>${view.html}</details>`;
  }
  const action = canRegenerate ? '可以在消息操作中重新生成，这会再次调用模型。' : '';
  return { ...view, html: `<p role="status">${feedback}${action}</p>${original || view.html}` };
}

function historyBlocks(text) {
  const blocks = [];
  for (const { start, end } of protectedSpans(text, { protectExamples: true, lineFences: true })) {
    const block = text.slice(start, end);
    if (!/^<ui_template_updates\b/i.test(block)) continue;
    // The opaque scanner can span a nonstandard close or another opening. Never erase the prose in between.
    if (!/<\/ui_template_updates>$/i.test(block) || /<\/?ui_template_updates\b/i.test(block.slice(1, -'</ui_template_updates>'.length))) return [];
    blocks.push({ start, end });
  }
  return blocks;
}

function withoutBlocks(text, blocks) {
  let result = '', offset = 0;
  for (const { start, end } of blocks) {
    result += text.slice(offset, start);
    offset = end;
  }
  return result + text.slice(offset);
}

// Matches in one rule share its input coordinates. Only after the rule ends
// are the shifted positions valid for the next rule (including prompt-only).
function transferBlocks(blocks, trace) {
  for (const { matches } of trace) {
    let shift = 0, index = 0;
    for (const block of blocks) {
      while (index < matches.length && matches[index].end <= block.start) {
        const match = matches[index++];
        shift += match.replacementLength - match.inputLength;
      }
      const hit = matches[index];
      if (hit && hit.start < block.end && hit.inputOffset === undefined) return false;
      const move = shift + (hit?.inputOffset ?? 0);
      block.start += move;
      block.end += move;
    }
  }
  return true;
}

/** Distinguish panel-only records and omit rejected examples in model history only. */
export function templateHistoryContent(row, text, trace, template) {
  if (text === row.content) {
    const kind = onlyTemplateData(template, row);
    if (kind === 'empty') return '[本楼仅有未提交的空面板记录。]';
    if (kind) {
      const status = kind === 'unwrapped' ? '未提交' : kind === 'applied' ? '已结算' : '无变化';
      return `[本楼仅有面板记录（${status}），不作正文示例。原记录：${JSON.stringify(text)}]`;
    }
  }
  const direct = Array.isArray(row.variableEvidence) && row.variableEvidence.some(item => item?.protocolId === 'rph_session_updates:direct:1');
  if (row.role !== 'assistant' || (!direct && row.templateIssue !== 'invalid') || !row.settlementCheckpoint ||
      row.revisions?.some(edit => edit.operation === 'edit' || edit.operation === 'continue')) return text;
  const changed = text !== row.content;
  if (changed && (direct || !trace?.length)) return text;
  const blocks = historyBlocks(row.content);
  if (!blocks.length) return text;
  const prose = withoutBlocks(row.content, blocks);
  if (!prose.trim()) return text;
  if (!changed && !trace?.length) return prose;
  const projected = historyBlocks(text);
  if (projected.length !== blocks.length || projected.some(({ start, end }, i) =>
    text.slice(start, end) !== row.content.slice(blocks[i].start, blocks[i].end))) return text;
  if (!transferBlocks(blocks, trace) || blocks.some(({ start, end }, i) =>
    start !== projected[i].start || end !== projected[i].end)) return text;
  const result = withoutBlocks(text, projected);
  return result.trim() ? result : text;
}
