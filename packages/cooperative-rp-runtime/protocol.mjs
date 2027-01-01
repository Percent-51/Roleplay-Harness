// 宿主校验协作消息；作品内容和模型输出不能扩展权限。
import { cloneJson } from '../../harness-v1/execution-coordinator.mjs';
import {validateUiEventInput} from './turn-resonance.mjs';
export class CooperativeError extends Error {
  constructor(code, message, details, cause) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'CooperativeError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export const fail = (code, message, details) => { throw new CooperativeError(code, message, details); };
export const copy = value => cloneJson(value, 'MESSAGE_INVALID');
export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export function keys(value, allowed, where) {
  if (!object(value)) fail('MESSAGE_INVALID', `${where} 必须是对象`);
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail('MESSAGE_INVALID',
    `${where}输出了不允许的字段${key}；这不是缺少字段。只可输出：${allowed.join('、')}`,
    {kind:'unknown_field',where,field:key,allowedFields:[...allowed]});
}
export function text(value, where) {
  if (typeof value !== 'string' || !value.trim()) fail('MESSAGE_INVALID', `${where} 必须是非空字符串`);
  return value;
}
export function list(value, where) {
  if (!Array.isArray(value)) fail('MESSAGE_INVALID', `${where} 必须是数组`);
  return value;
}
export function ids(value, where) {
  const result = list(value, where);
  for (const id of result) text(id, where);
  if (new Set(result).size !== result.length) fail('MESSAGE_INVALID', `${where} 不允许重复引用`);
  return result;
}
export function parseMessage(raw) {
  try {
    if(typeof raw!=='string'||!raw.trim())throw new SyntaxError('模型消息必须是非空文本');
    const value=raw.trim(),fence=/^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/iu.exec(value);
    return JSON.parse(fence?fence[1].trim():value);
  }
  catch (cause) { throw new CooperativeError('MODEL_JSON_INVALID', '模型未返回完整 JSON 协作消息', undefined, cause); }
}
// 岗位绑定由调用者决定；结构化损坏不伪装成自然正文。
function parseNaturalMessage(raw,kind,where) {
  text(raw, where);
  if (/^\s*(?:[\[{]|```)/u.test(raw)) return parseMessage(raw);
  try { return parseMessage(raw); }
  catch { return { kind, text: raw }; }
}
export const parseNarrativeMessage=raw=>parseNaturalMessage(raw,'narrate','narrative.text');
export function parseActorMessage(raw) {
  try {
    text(raw,'actor.text');
    if(/\{\s*(?:"(?:kind|text)"|kind|text)\s*:/u.test(raw))return parseMessage(raw);
    return parseNaturalMessage(raw,'actor','actor.text');
  }
  catch(error) {
    if(error.code!=='MODEL_JSON_INVALID')throw error;
    // 只恢复完整双字段对象的裸键；字符串交给JSON解析，不eval、不补截断或混杂片段。
    const match=/^\{\s*("kind"|"text"|kind|text)\s*:\s*("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*")\s*,\s*("kind"|"text"|kind|text)\s*:\s*("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*")\s*\}$/u.exec(raw.trim());
    if(!match)throw error;
    const first=match[1].replace(/"/gu,''),second=match[3].replace(/"/gu,'');
    if(first===second)throw error;
    const value={[first]:JSON.parse(match[2]),[second]:JSON.parse(match[4])};
    if(!value.kind.trim()||!value.text.trim())throw error;
    return {kind:'actor',text:value.text,formatRecovered:'actor-unquoted-keys'};
  }
}
export function checkAbort(signal) {
  if (signal?.aborted) throw new CooperativeError('TURN_CANCELLED', '本轮已取消', undefined, signal.reason);
}

export function validateInput(value, work, { validateOperation } = {}) {
  if(work.turnResonance!==undefined&&object(value)&&Object.hasOwn(value,'actionId'))return validateUiEventInput(value,work);
  keys(value, ['text', 'communications', ...(validateOperation ? ['operation'] : [])], 'input');
  text(value.text, 'input.text');
  const communications = list(value.communications ?? [], 'input.communications');
  const entityIds = new Set(work.entities.map(entity => entity.id));
  for (const row of communications) {
    keys(row, ['text', 'recipients'], 'communication');
    text(row.text, 'communication.text');
    ids(row.recipients, 'communication.recipients');
    if (!row.recipients.length || row.recipients.some(id => !entityIds.has(id) || work.entities.find(e => e.id === id).kind !== 'person')) {
      fail('RECIPIENT_INVALID', '发言接收者须为本作品人物实体');
    }
  }
  return copy({ text: value.text, communications,
    ...(value.operation !== undefined ? { operation: validateOperation(value.operation) } : {}) });
}

export const DEFAULT_LIMITS = Object.freeze({ concurrency: 2, maxCalls: 64, maxHostSteps: 20, maxQueries: 4, maxRepairs: 1, timeoutMs: 180000 });
export function validateLimits(value = {}) {
  keys(value, Object.keys(DEFAULT_LIMITS), 'limits');
  const limits = { ...DEFAULT_LIMITS, ...value };
  for (const [key, number] of Object.entries(limits)) {
    if (!Number.isSafeInteger(number) || number < (key === 'maxRepairs' ? 0 : 1)) fail('LIMIT_INVALID', `${key} 须为${key === 'maxRepairs' ? '非负' : '正'}安全整数`);
  }
  if (limits.concurrency > 2) fail('LIMIT_INVALID', '本批共享模型窗口最多两个在途请求');
  return limits;
}
