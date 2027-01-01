import { stError } from '../st-shell-semantics.mjs';

export const MVU_DELIVERY_V2 = 'mvu_submit_update/v2';
export const MVU_DELIVERY_INSTRUCTION = `本次 mvu_submit_update 采用 v2 单通道，替代原规则的工具调用方式，保留原作的剧情和字段维护规则。只输出一个 JSON 对象，先写 narrative，再写 operations，不能有其他字段、代码围栏、工具调用或正文状态块。
格式：{"narrative":"本轮完整剧情正文，换行用\\n","operations":[]}。有变化必须在同一对象中提交；无变化才交空数组。路径为相对 stat_data 的 JSON Pointer，只允许已有顶层域。每项含 op 和 path；add、insert、replace、delta、test 还须 value，move 还须 from，remove 无其他字段。最多 128 项。`;

function invalid() {
  throw stError('ST_MVU_DELIVERY_INVALID', '本轮需要完整的剧情正文与变量操作，未提交本轮内容');
}

const prefixTokens = ['{', '"narrative"', ':', '"'];
const escapes = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

/** Per request, content deltas only. Never buffer the payload or publish operations. */
export function createMvuNarrativeStream() {
  let token = 0, offset = 0, escaped = false, unicode = '', high = '', done = false;
  return { push(chunk) {
    if (typeof chunk !== 'string') invalid();
    if (done) return '';
    let out = '';
    for (let i = 0; i < chunk.length; i++) {
      let ch = chunk[i];
      if (token < prefixTokens.length) {
        if (!offset && /[ \t\n\r]/.test(ch)) continue;
        if (ch !== prefixTokens[token][offset]) { done = true; invalid(); }
        if (++offset === prefixTokens[token].length) { token++; offset = 0; }
        continue;
      }
      if (unicode) {
        if (!/[0-9a-f]/i.test(ch)) invalid();
        unicode += ch;
        if (unicode.length < 5) continue;
        ch = String.fromCharCode(parseInt(unicode.slice(1), 16)); unicode = '';
      } else if (escaped) {
        escaped = false;
        if (ch === 'u') { unicode = 'u'; continue; }
        if (!Object.hasOwn(escapes, ch)) invalid();
        ch = escapes[ch];
      } else if (ch === '\\') { escaped = true; continue; }
      else if (ch === '"') { done = true; if (high) invalid(); break; }
      else if (ch < ' ') invalid();
      if (high) {
        if (!/[\uDC00-\uDFFF]/.test(ch)) invalid();
        out += high + ch; high = '';
      } else if (/[\uD800-\uDBFF]/.test(ch)) high = ch;
      else if (/[\uDC00-\uDFFF]/.test(ch)) invalid();
      else out += ch;
    }
    return out;
  } };
}

// JSON.parse accepts duplicate names. Check the already parsed wire tokens,
// including escaped aliases, before handing any value to the patch executor.
export function parseMvuDelivery(reply) {
  const raw = reply?.text, finish = reply?.finishReason ?? reply?.finish_reason;
  if (reply?.tool_calls != null && !(Array.isArray(reply.tool_calls) && !reply.tool_calls.length))
    throw stError('ST_VARIABLE_DIALECT_CONFLICT', '联合回复不能同时调用变量工具');
  if (typeof raw !== 'string' || (finish != null && finish !== 'stop') || !/^\s*\{\s*"narrative"\s*:\s*"/.test(raw)) invalid();
  let body;
  try { body = JSON.parse(raw); } catch { invalid(); }
  if (Object.keys(body).length !== 2 || !Object.hasOwn(body, 'operations') || typeof body.narrative !== 'string' || !body.narrative.trim() ||
      !body.narrative.isWellFormed() || !Array.isArray(body.operations) || body.operations.length > 128) invalid();
  const stack = [];
  for (const match of raw.matchAll(/[{}[\]]|"(?:[^"\\]|\\.)*"(\s*:)?/g)) {
    const token = match[0];
    if (token === '{' || token === '[') {
      if (stack.length >= 128) invalid();
      stack.push(token === '{' ? new Set() : null);
    } else if (token === '}' || token === ']') stack.pop();
    else if (match[1]) {
      const name = JSON.parse(token.slice(0, -match[1].length)), keys = stack.at(-1);
      if (keys.has(name)) invalid();
      if (stack.length === 1 && name === 'operations' && raw.length - match.index > 65536) invalid();
      keys.add(name);
    }
  }
  return body;
}
