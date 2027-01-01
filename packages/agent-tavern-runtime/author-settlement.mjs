import { clone, failure, object } from './protocol.mjs';
import { originalStateProposal } from './author-state.mjs';
import { boundMemberTemplate } from './author-template-updates.mjs';
import { compileSessionUpdates, sessionUpdatePrompt } from '../compatibility/st-compat/session-template-updates.mjs';

const protocolError = message => failure('AUTHOR_STATE_PROTOCOL_INVALID', message);
const enabled = row => row.enabled !== false && !row.disabled && !row.disable;

// Same precedence as authorSettlementProposal: rule references alone never enable a block consumer.
export function settlementBlockOwner(pack) {
  return pack.authorSettlement?.stateProtocol ?? (pack.authorState?.enabled ? pack.authorState.protocol : null);
}

// The selected opening proves the declaration. This save supplies the next index.
export function templateMemberPrompt(pack, state) {
  if (settlementBlockOwner(pack) !== 'merge') return;
  const original = boundMemberTemplate(pack);
  if (!original) return;
  return sessionUpdatePrompt(compileSessionUpdates(original, original.updateInstructions), state);
}

export function writerTemplateGuide(pack, state) {
  const templates = pack.authorState?.uiTemplates;
  if (templates?.length !== 1 || pack.authorState.namespaced || settlementBlockOwner(pack) !== 'merge') return;
  const prompt = templateMemberPrompt(pack, state);
  if (prompt) return '仅当原作要求随正文提交面板记录时使用以下说明；要求纯叙事时不加记录。当前值看本档 authoritativeState。\n' + prompt;
  const [template] = templates;
  if (!template.leafPaths && !template.dictionaries && !template.objectPaths &&
      template.fields.some(row => !row.readonly && Array.isArray(state[row.field])))
    return '仅当原作要求随正文更新面板数组时，按字段整体替换的数组未变就省略，改一项也要交变化后的完整数组，保留其余仍在的项。明确清空才交 []。原作规定下标或补丁就按原格式；要求纯叙事时不加更新块。';
}

/** Explicit per-work authorization; no heuristic rule creation or default opt-in. */
export function authorSettlementRules(pack) {
  const declaration = pack.authorSettlement;
  if (declaration === undefined || declaration === false) return null;
  if (!object(declaration) || Object.keys(declaration).some(key => !['ruleEntryIds', 'stateProtocol'].includes(key)) ||
    !Array.isArray(declaration.ruleEntryIds) || !declaration.ruleEntryIds.length ||
    declaration.ruleEntryIds.some(id => typeof id !== 'string' || !id.trim()) ||
    new Set(declaration.ruleEntryIds).size !== declaration.ruleEntryIds.length ||
    declaration.stateProtocol !== undefined && declaration.stateProtocol !== 'XB_STATE')
    throw failure('AUTHOR_SETTLEMENT_INVALID', '原更新结算需逐卡指定 ruleEntryIds 与可选 XB_STATE 协议');
  const rows = pack.stCompatibility?.worldbook.entries ?? pack.worldbook;
  const rules = declaration.ruleEntryIds.map(entryId => {
    const row = rows.find(item => item.id === entryId && enabled(item));
    if (!row || typeof (row.content ?? row.text) !== 'string' || !(row.content ?? row.text).trim())
      throw failure('AUTHOR_SETTLEMENT_INVALID', `原更新规则 ${entryId} 不存在或未启用`);
    return { entryId, sourceId: row.sourceId ?? row.id, title: row.comment ?? row.title ?? entryId, text: row.content ?? row.text };
  });
  if (declaration.stateProtocol === undefined) return { rules };
  const source = rules.find(row => /<<<XB_STATE\s*\r?\n[\s\S]*?>>>/u.test(row.text));
  if (!source) throw failure('AUTHOR_SETTLEMENT_INVALID', '所授权原规则没有 XB_STATE 格式样例');
  const template = source.text.match(/<<<XB_STATE\s*\r?\n([\s\S]*?)>>>/u)[1];
  const fields = fieldLines(template).map(([key]) => key);
  if (!fields.includes('delta') || fields.some(key => !Object.hasOwn(pack.stateSchema, key)))
    throw failure('AUTHOR_SETTLEMENT_INVALID', 'XB_STATE 原字段尚未进入本作品 stateSchema');
  return { rules, protocol: { kind: 'XB_STATE', entryId: source.entryId, fields,
    numericFields: fields.filter(key => ['number', 'integer'].includes(pack.stateSchema[key].type)) } };
}

function fieldLines(body) {
  const fields = [], seen = new Set();
  for (const line of body.trim().split(/\r?\n/u)) {
    const match = line.trim().match(/^([^=\s]+)=(.*)$/u);
    if (!match || seen.has(match[1])) throw protocolError('XB_STATE 需要一行一个不同的 字段=值');
    seen.add(match[1]); fields.push([match[1], match[2]]);
  }
  return fields;
}

/** Read original pre-display text, never infer values from narrative. */
export function parseAuthorStateBlock(text, protocol, schema) {
  if (!protocol) return { status: 'disabled' };
  const starts = [...text.matchAll(/<<<XB_STATE/gu)];
  if (!starts.length) return { status: 'missing' };
  const match = text.match(/<<<XB_STATE[\t ]*\r?\n([\s\S]*?)>>>[\t \r\n]*$/u);
  if (starts.length !== 1 || !match) throw protocolError('原 XB_STATE 须为回复末尾唯一完整块');
  const fields = fieldLines(match[1]);
  if (fields.length !== protocol.fields.length || fields.some(([key]) => !protocol.fields.includes(key)))
    throw protocolError('XB_STATE 字段与原规则声明不一致');
  const stateDelta = {};
  for (const [key, value] of fields) {
    if (key === 'delta') continue; // It is a receipt, not another arithmetic command.
    let parsed = value;
    if (protocol.numericFields.includes(key)) {
      if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(value)) throw protocolError(`XB_STATE 数值字段 ${key} 不是数字`);
      parsed = Number(value);
      if (!Number.isFinite(parsed)) throw protocolError(`XB_STATE 数值字段 ${key} 不是有限数字`);
    } else if (schema[key].type === 'boolean') {
      if (!['true', 'false'].includes(value)) throw protocolError(`XB_STATE 布尔字段 ${key} 格式不正确`);
      parsed = value === 'true';
    }
    stateDelta[key] = { set: parsed };
  }
  return { status: 'parsed', stateDelta };
}

/** Same-store proposals: block-owned fields override redundant model operations once. */
export function authorSettlementProposal(pack, text, result, before, onTemplateBlocks, objectTemplate) {
  const contract = authorSettlementRules(pack);
  if (!contract?.protocol) return { result: originalStateProposal(pack, text, result, before, onTemplateBlocks, objectTemplate), contract };
  const parsed = parseAuthorStateBlock(text, contract.protocol, pack.stateSchema);
  const stateDelta = clone(result.stateDelta ?? {});
  if (!object(stateDelta)) throw failure('STATE_DELTA_INVALID', '状态增量需要对象');
  if (parsed.status === 'parsed') Object.assign(stateDelta, parsed.stateDelta);
  delete stateDelta.delta; // The committed net values own the author's receipt.
  return { result: { ...result, stateDelta }, contract };
}

export function authorNetDelta(protocol, before, after) {
  return protocol.numericFields.flatMap(key => {
    const change = after[key] - before[key];
    return change === 0 ? [] : [`${key}${change > 0 ? '+' : ''}${change}`];
  }).join(',');
}
