import { isUtf8 } from 'node:buffer';
import { object } from '../../agent-tavern-runtime/protocol.mjs';

export function fail(code, message, line) {
  const prefix = line ? `第 ${line} 行：` : '';
  throw Object.assign(new Error(prefix + message), { code, ...(line ? { line } : {}) });
}

export const text = value => typeof value === 'string' && value.trim().length > 0;

export function diagnostics() {
  const groups = new Map();
  return {
    add(code, message, at) {
      if (!groups.has(code)) groups.set(code, { code, message, at, count: 0 });
      groups.get(code).count++;
    },
    list: () => [...groups.values()],
  };
}

const credential = key => typeof key === 'string' &&
  /(?:apikey|apitoken|accesskey|accesstoken|refreshtoken|authtoken|authorization|bearertoken|sessiontoken|idtoken|privatekey|password|passwd|secret|cookie|credentials?|^token$|^auth$|^bearer$)$/i
    .test(key.normalize('NFKC').replace(/[\s_.-]/g, ''));
const reserved = new Set(['__proto__', 'prototype', 'constructor']);

// 仅接受解析器生成的数据。即使是只读附件也必须先过同一道检查。
export function check(value, line, unsupported, depth = 0) {
  if (depth > 128) fail('DEPTH', 'JSON 嵌套超过 128 层', line);
  if (typeof value === 'number' && (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value)))
    fail('NUMBER', '数值超出安全范围，长编号请使用字符串', line);
  if (typeof value === 'string') {
    if (!value.isWellFormed()) fail('ENCODING', '字符串含无效 Unicode 代理项', line);
    if (/^\s*(?:Bearer\s+\S+|sk-[a-z\d_-]{16,}|-----BEGIN (?:\w+ )?PRIVATE KEY-----)|[?&](?:api[_-]?key|access[_-]?token|token)=\S|^https?:\/\/[^/\s@]+:[^/\s@]+@/i.test(value))
      fail('CREDENTIAL', '含疑似凭据，请先移除再导入', line);
  }
  if (value === null || typeof value !== 'object') return;
  if (object(value) && [value.key, value.id, value.name, value.header].some(credential) &&
      ['value', 'default', 'defaultValue', 'initial', 'initialValue'].some(k => Object.hasOwn(value, k)))
    fail('CREDENTIAL', '含凭据配置项，请先移除再导入', line);
  for (const [key, child] of Object.entries(value)) {
    if (!key.isWellFormed()) fail('ENCODING', '字段名编码无效', line);
    if (reserved.has(key)) fail('UNSAFE_KEY', '含原型链保留字段', line);
    if (credential(key)) fail('CREDENTIAL', '含凭据字段，请先移除再导入', line);
    if (/(?:ui[_-]?templates?|custom[_-]?ui|html[_-]?template|variableState|scripts?)$/i.test(key))
      unsupported?.add('CUSTOM_UI_SCRIPT', '自定义界面、模板或脚本只读封存，不执行', { line, key });
    check(child, line, unsupported, depth + 1);
  }
}

function decode(input) {
  if (input instanceof Uint8Array) {
    if (!isUtf8(input)) {
      let start = 0, line = 1;
      for (let i = 0; i <= input.length; i++) if (i === input.length || input[i] === 10) {
        if (!isUtf8(input.subarray(start, i))) fail('ENCODING', '不是有效的 UTF-8 数据', line);
        start = i + 1; line++;
      }
    }
    return new TextDecoder().decode(input);
  }
  if (typeof input !== 'string') fail('INPUT', '需要 UTF-8 字节或文本');
  return input.replace(/^\uFEFF/, '');
}

// JSON.parse 已经校验语法，但会静默覆盖同名键。只遍历结构符及完整字符串，
// 不把正文里的冒号、花括号当作字段，也能识别 Unicode 转义后的同名键。
function checked(json, value, line, unsupported) {
  const objects = [];
  for (const match of json.matchAll(/\{|\}|"(?:[^"\\]|\\.)*"(\s*:)?/g)) {
    if (match[0] === '{') objects.push(new Set());
    else if (match[0] === '}') objects.pop();
    else if (match[1]) {
      const key = JSON.parse(match[0].slice(0, -match[1].length));
      const keys = objects.at(-1);
      if (keys.has(key)) fail('DUPLICATE_KEY', '同一对象包含重复字段，不能无损读取', line + json.slice(0, match.index).split('\n').length - 1);
      keys.add(key);
    }
  }
  check(value, line, unsupported);
  return value;
}

function parse(json, line, unsupported) {
  let value;
  try { value = JSON.parse(json); }
  catch (error) {
    const offset = Number(/\(line (\d+) column/.exec(error.message)?.[1] ?? 1) - 1;
    fail('JSON', 'JSON 语法错误，请检查引号、逗号或截断的记录', line + offset);
  }
  return checked(json, value, line, unsupported);
}

export function readInput(input, unsupported) {
  const source = decode(input);
  const lines = source.split(/\r?\n/);
  const first = lines.findIndex(row => row.trim());
  if (first < 0) fail('EMPTY', '文件没有有效记录', 1);
  // JSON 资产可以跨行排版；一旦首行是完整对象，后续行必须逐行独立解析。
  let one;
  try { one = JSON.parse(lines[first]); }
  catch { return [{ line: first + 1, value: parse(source, 1, unsupported) }]; }
  checked(lines[first], one, first + 1, unsupported);
  const rows = [{ line: first + 1, value: one }];
  for (let i = first + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    rows.push({ line: i + 1, value: parse(lines[i], i + 1, unsupported) });
  }
  return rows;
}
