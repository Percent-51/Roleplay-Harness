import { clone, failure, object } from './protocol.mjs';
import { authorSettlementProposal, settlementBlockOwner } from './author-settlement.mjs';
import { savedObjectTemplate } from './author-object-rule.mjs';

export const STATE_UPDATE_FAILURE_MESSAGE = '这轮的状态更新没记上 · 正文已保存，本轮状态仍为更新前的值';
export const REJECTED_STATE_UPDATE_INSTRUCTION = 'recentStateChanges.rejectedUpdates中的楼层状态更新被拒收，所列字段在该楼没有生效；历史原文里的更新块只是未执行提案。上一轮若在此列表中，上一轮的状态更新没有记上。请以authoritativeState的当前权威状态为准，不要假设已记账，不自动重放或补扣失败增量。';

/** 错层提案只给声明路径诊断，不猜作者意图或把根键偷偷搬入嵌套对象。 */
export function assertDeclaredSettlementFields(pack, delta) {
  if (!object(delta)) return; // 增量结构仍由原 reducer 校验。
  const rejectedFields = Object.keys(delta).filter(key => !Object.hasOwn(pack.stateSchema, key));
  if (!rejectedFields.length) return;
  const paths = new Map();
  const visit = (schema, path) => {
    for (const [key, child] of Object.entries(schema?.properties ?? {})) {
      const nested = [...path, key];
      const candidates = paths.get(key) ?? [];
      candidates.push(nested); paths.set(key, candidates);
      visit(child, nested);
    }
  };
  for (const [key, rule] of Object.entries(pack.stateSchema)) visit(rule.schema, [key]);
  const fieldRejections = rejectedFields.map(field => ({ field,
    reason: paths.has(field) ? 'misplaced-nested-field' : 'undeclared-field',
    candidatePaths: paths.get(field) ?? [] }));
  throw failure('STATE_DELTA_REJECTED', `状态更新整笔未提交：${rejectedFields.join('、')} 不是已声明根键；嵌套字段须放在所属根键下。`,
    { fields: Object.keys(delta), rejectedFields, fieldRejections, reason: 'undeclared-root-fields' });
}

function rejectedTemplateSpan(pack, turn, error, stage) {
  if (stage !== 'stateDelta' || !error.templateSpan || !['merge', 'mainModel'].includes(settlementBlockOwner(pack))) return;
  const { start, end } = error.templateSpan;
  if (Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(end) && start < end &&
      end <= turn.text.length && turn.text.slice(start, end) === error.rawBlock) return error.templateSpan;
}

// Reparse the saved turn, never the diagnostic excerpt. The template block is
// consumed before the model's remaining fields, so guidance cannot repair it.
export function unchangedTemplateRefusal(pack, turn, state, session) {
  const prior = turn.settlement, source = prior?.source;
  if (turn.settled || prior?.status !== 'failed' || !['merge', 'mainModel'].includes(prior.protocol) ||
      source?.field !== 'text' || source.block !== 'ui_template_updates' ||
      settlementBlockOwner(pack) !== prior.protocol || turn.text.slice(source.start, source.end) !== source.excerpt) return;
  try {
    authorSettlementProposal(pack, turn.text, { stateDelta: {} }, state, undefined, savedObjectTemplate(pack, turn, session));
  } catch (error) {
    const span = rejectedTemplateSpan(pack, turn, error, 'stateDelta');
    if (span && span.start === source.start && span.end === source.end && error.code === prior.code)
      return { status: 'failed', code: prior.code, message: prior.message, stateCommitted: false, settlement: clone(prior) };
  }
}

/** 仅作失败诊断；片段和字段名不进入提案解析或状态提交。 */
export function settlementFailure({ pack, turn, error, stage, result, correction }) {
  // DOMException 的旧式 code 是数字（TimeoutError 为 23），存档诊断使用稳定的字符串名。
  const code = typeof error.code === 'string' && error.code ? error.code : error.name;
  const authorProtocol = /^(?:ST_VARIABLE|AUTHOR_STATE)/u.test(code);
  const template = rejectedTemplateSpan(pack, turn, error, stage);
  const protocol = template ? settlementBlockOwner(pack) : authorProtocol ? pack.authorSettlement?.stateProtocol ?? pack.authorState?.protocol ?? 'MVU'
    : stage === 'model' ? 'settlement-json' : 'stateDelta';
  let text, field, block, start = 0, end;
  if (template) {
    text = turn.text; field = 'text'; block = 'ui_template_updates';
    ({ start, end } = template);
  } else if (authorProtocol) {
    text = turn.text; field = 'text';
    const patches = [...text.matchAll(/<JSON_?Patch\b[^>]*>/giu)];
    const marker = patches.find(row => {
      const tail = text.slice(row.index + row[0].length);
      const closing = tail.search(/<\/JSON_?Patch\s*>/iu), boundary = tail.search(/<\/Update(?:Variable)?\s*>/iu);
      return closing < 0 || boundary >= 0 && boundary < closing;
    }) ?? patches[0] ?? text.match(/<<<XB_STATE|<Update(?:Variable)?\b[^>]*>/iu);
    start = marker?.index ?? 0;
    block = marker?.[0].startsWith('<<<') ? 'XB_STATE'
      : /JSON_?Patch/iu.test(marker?.[0] ?? '') ? 'JSONPatch' : 'UpdateVariable';
    const close = block === 'JSONPatch' ? /<\/JSON_?Patch\s*>|<\/Update(?:Variable)?\s*>/iu
      : block === 'XB_STATE' ? />>>/u : /<\/Update(?:Variable)?\s*>/iu;
    const ending = text.slice(start + (marker?.[0].length ?? 0)).match(close);
    end = ending ? start + (marker?.[0].length ?? 0) + ending.index + ending[0].length : text.length;
  } else if (typeof error.settlementResponse === 'string') {
    text = error.settlementResponse; field = 'settlementResponse'; block = 'response';
    const position = error.message.match(/position (\d+)/u)?.[1];
    start = position === undefined ? 0 : Math.max(0, Number(position) - 60);
    end = position === undefined ? text.length : Math.min(text.length, Number(position) + 60);
  } else if (stage === 'model') {
    text = ''; field = 'settlementResponse'; block = 'response'; end = 0;
  } else {
    text = JSON.stringify(result?.stateDelta ?? result ?? null); field = 'stateDelta'; block = 'stateDelta'; end = text.length;
  }
  const excerpt = text.slice(start, end);
  let fields = Array.isArray(error.fields) ? error.fields
    : typeof error.field === 'string' && Object.hasOwn(pack.stateSchema, error.field) ? [error.field] : [];
  if (field === 'text' && block === 'JSONPatch') {
    // 协议外壳不完整时，合法数组仍能定位被拒收的字段；不修复外壳，也不交给状态 reducer。
    try {
      const commands = JSON.parse(excerpt.slice(excerpt.indexOf('['), excerpt.lastIndexOf(']') + 1));
      if (Array.isArray(commands)) fields = commands.filter(row => typeof row?.path === 'string' && row.path.startsWith('/'))
        .map(row => row.path.split('/')[1].replaceAll('~1', '/').replaceAll('~0', '~'));
    } catch { /* 诊断无法读出字段时列出声明字段，不推断或执行更新。 */ }
  }
  if (!fields.length && object(result?.stateDelta)) fields = Object.keys(result.stateDelta);
  if (!fields.length) fields = Object.keys(pack.stateSchema);
  return { status: 'failed', code, message: error.message, stateCommitted: false, affectsStateDelta: true, protocol,
    ...(error.finishReason === undefined ? {} : { finishReason: error.finishReason }),
    ...(error.completionTokens === undefined ? {} : { completionTokens: error.completionTokens }),
    fields: [...new Set(fields)], source: { field, block, start, end, excerpt },
    ...(error.path === undefined ? {} : { path: error.path }),
    ...(error.rejectedFields === undefined ? {} : { rejectedFields: clone(error.rejectedFields), fieldRejections: clone(error.fieldRejections) }),
    ...(correction ? { correction: clone(correction) } : {}),
    ...(error.reason === undefined ? {} : { reason: error.reason }) };
}

export function validateSettlementFailure(value) {
  const source = value?.source;
  if (!object(value) || value.status !== 'failed' || value.stateCommitted !== false || value.affectsStateDelta !== true ||
    !['code', 'message', 'protocol'].every(key => typeof value[key] === 'string' && value[key].length > 0) ||
    !Array.isArray(value.fields) || value.fields.some(key => typeof key !== 'string') ||
    !object(source) || !['text', 'settlementResponse', 'stateDelta'].includes(source.field) || typeof source.block !== 'string' ||
    !Number.isSafeInteger(source.start) || source.start < 0 || !Number.isSafeInteger(source.end) || source.end < source.start ||
    typeof source.excerpt !== 'string' || source.excerpt.length !== source.end - source.start ||
    value.rejectedFields !== undefined && (!Array.isArray(value.rejectedFields) || value.rejectedFields.some(key => typeof key !== 'string') ||
      !Array.isArray(value.fieldRejections) || value.fieldRejections.some(row => !object(row) || typeof row.field !== 'string' ||
        !['misplaced-nested-field', 'undeclared-field'].includes(row.reason) || !Array.isArray(row.candidatePaths) ||
        row.candidatePaths.some(path => !Array.isArray(path) || path.some(key => typeof key !== 'string')))))
    throw failure('SAVE_INVALID', '楼层结算失败记录无效');
}

/** 公开消息投影不包含后台原文、内部路径或堆栈。 */
export function publicSettlementFailure(value, turnId, saveError) {
  const message = value.protocol === 'mainModel' && value.source?.block === 'ui_template_updates'
    ? '正文已保存，状态未更新。主笔的更新块未通过校验。改写正文或仅重算状态都不会补记这笔变化。'
    : value.protocol === 'merge' && value.source?.block === 'ui_template_updates'
    ? '正文已保存，状态未更新。本楼的面板更新块未通过校验，请先编辑该楼修正更新块，再仅重算状态。'
    : value.code === 'DECLARED_OWNER_REJECTED'
    ? '无法确认这次变化属于哪位角色。正文已保存，状态保持不变。请在本楼选择「仅重算状态」。'
    : STATE_UPDATE_FAILURE_MESSAGE + (value.rejectedFields?.length ? `；${value.rejectedFields.join('、')} 不在声明根层，整笔未提交` : '');
  return { turnId, status: value.status, code: value.code, stateCommitted: false, affectsStateDelta: true,
    protocol: value.protocol, fields: clone(value.fields),
    ...(value.rejectedFields ? { rejectedFields: clone(value.rejectedFields), fieldRejections: clone(value.fieldRejections) } : {}),
    ...(value.correction ? { correction: { attempts: value.correction.attempts, status: value.correction.status } } : {}),
    message: saveError ? message.replace(/。$/u, '') + '。失败说明未能保存，请检查存档目录是否可写。' : message };
}
