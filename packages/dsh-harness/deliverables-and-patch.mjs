// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE.
// Adapted delivery and UTF-8 retention contracts from deepseek-harness
// packages/deliverables/tool-present and packages/util/output-retention.
// The exact-substring patcher is original: fs/fs-patch's Codex-derived
// Apache-2.0 line normalization/matching implementation is not copied here.
import { stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { createFsSandbox } from './fs-sandbox.mjs';

const fail = (code, message, details = {}) => {
  throw Object.assign(new Error(message), { code, recoverableTool: true, ...details });
};

/** resolveFile maps a host-owned reference to a path, still checked against root. */
export function createDeliverablesTool({ root, resolveFile } = {}) {
  const sandbox = createFsSandbox({ root });
  if (resolveFile !== undefined && typeof resolveFile !== 'function') throw new TypeError('resolveFile 须为函数');
  const presented = [];
  const present = Object.assign(async input => {
    if (!input || !Array.isArray(input.files) || !input.files.length)
      fail('DELIVERABLE_INPUT_INVALID', 'files 须为非空文件数组');
    if (input.summary !== undefined && typeof input.summary !== 'string')
      fail('DELIVERABLE_INPUT_INVALID', 'summary 须为字符串');
    const files = [];
    for (const file of input.files) {
      if (!file || typeof file.path !== 'string' || !file.path.trim()
        || (file.label !== undefined && typeof file.label !== 'string')
        || (file.kind !== undefined && typeof file.kind !== 'string'))
        fail('DELIVERABLE_INPUT_INVALID', '每个交付物须提供 path，label 和 kind 须为字符串');
      const mapped = resolveFile ? await resolveFile(file.path) : file.path;
      const path = await sandbox.resolve(mapped);
      const info = await stat(path);
      if (!info.isFile()) fail('DELIVERABLE_NOT_FILE', `交付物不是普通文件：${file.path}`);
      files.push({ path, label: file.label ?? basename(path), kind: file.kind ?? (extname(path).slice(1) || 'file'), size: info.size });
    }
    const record = { files: structuredClone(files), ...(input.summary === undefined ? {} : { summary: input.summary }), presentedAt: Date.now() };
    presented.push(record);
    while (presented.length > 50) presented.shift();
    return { status: 'presented', files, ...(input.summary === undefined ? {} : { summary: input.summary }) };
  }, {
    description: '把当前允许目录内已完成的文件交付给用户，返回可供宿主展示的文件卡片。文件须已存在。',
    parameters: { type: 'object', required: ['files'], additionalProperties: false, properties: {
      files: { type: 'array', minItems: 1, items: { type: 'object', required: ['path'], additionalProperties: false,
        properties: { path: { type: 'string' }, label: { type: 'string' }, kind: { type: 'string' } } } }, summary: { type: 'string' },
    } },
  });
  return Object.freeze({ root: sandbox.root, list: () => structuredClone(presented), tools: Object.freeze({ present_deliverables: present }) });
}

function uniqueMatch(text, target, start, end, index, stage) {
  const found = text.indexOf(target, start);
  if (found < 0 || found + target.length > end)
    fail('TEXT_PATCH_NOT_FOUND', `第 ${index + 1} 块补丁的 ${stage} 未找到`, { hunkIndex: index, stage, target });
  const another = text.indexOf(target, found + 1);
  if (another >= 0 && another + target.length <= end)
    fail('TEXT_PATCH_AMBIGUOUS', `第 ${index + 1} 块补丁的 ${stage} 不唯一；请补充上下文锚点`, { hunkIndex: index, stage, target });
  return found;
}

/**
 * All hunks match the original text, never a preceding replacement.
 * {target,replacement,before?,after?} replaces one exact target between optional
 * unique anchors. Omit target (or use '') with both anchors to replace the
 * complete interval between them. Overlapping hunks fail without partial output.
 * No whitespace, punctuation, or newline normalization changes author text.
 */
export function applyTextPatch(originalText, hunks) {
  if (typeof originalText !== 'string' || !Array.isArray(hunks))
    fail('TEXT_PATCH_INPUT_INVALID', '补丁须提供原始字符串和 hunks 数组');
  const edits = hunks.map((hunk, index) => {
    if (!hunk || typeof hunk.replacement !== 'string'
      || (hunk.target !== undefined && typeof hunk.target !== 'string')
      || (hunk.before !== undefined && (typeof hunk.before !== 'string' || !hunk.before))
      || (hunk.after !== undefined && (typeof hunk.after !== 'string' || !hunk.after)))
      fail('TEXT_PATCH_INPUT_INVALID', `第 ${index + 1} 块补丁参数无效`, { hunkIndex: index });
    let start = 0, end = originalText.length;
    if (hunk.before !== undefined) start = uniqueMatch(originalText, hunk.before, 0, end, index, 'before') + hunk.before.length;
    if (hunk.after !== undefined) end = uniqueMatch(originalText, hunk.after, start, end, index, 'after');
    if (hunk.target) {
      start = uniqueMatch(originalText, hunk.target, start, end, index, 'target');
      end = start + hunk.target.length;
    } else if (hunk.before === undefined || hunk.after === undefined)
      fail('TEXT_PATCH_INPUT_INVALID', `第 ${index + 1} 块空 target 须提供 before 和 after`, { hunkIndex: index });
    return { start, end, replacement: hunk.replacement, index };
  }).sort((left, right) => left.start - right.start);
  for (let index = 1; index < edits.length; index++) {
    const previous = edits[index - 1], current = edits[index];
    if (current.start < previous.end || current.start === previous.start)
      fail('TEXT_PATCH_OVERLAP', `第 ${current.index + 1} 块与第 ${previous.index + 1} 块补丁重叠`, { hunkIndex: current.index });
  }
  let result = '', cursor = 0;
  for (const edit of edits) { result += originalText.slice(cursor, edit.start) + edit.replacement; cursor = edit.end; }
  return result + originalText.slice(cursor);
}

/**
 * maxBytes budgets retained source bytes; the exact omission notice is extra.
 * omittedLines counts omitted newline-delimited fragments (CRLF is one break).
 * Returns structured metrics as well as display text, without changing input.
 */
export function retainHeadTailUtf8(text, { maxBytes, headRatio = 0.6 } = {}) {
  if (typeof text !== 'string' || !Number.isSafeInteger(maxBytes) || maxBytes < 0
    || typeof headRatio !== 'number' || !Number.isFinite(headRatio) || headRatio < 0 || headRatio > 1)
    fail('RETENTION_INPUT_INVALID', 'maxBytes 须为非负整数，headRatio 须在 0–1 之间');
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= maxBytes) return { text, truncated: false, omittedBytes: 0, omittedLines: 0, headBytes: bytes.length, tailBytes: 0 };
  let headEnd = Math.floor(maxBytes * headRatio), tailStart = bytes.length - (maxBytes - headEnd);
  while (headEnd > 0 && (bytes[headEnd] & 0xc0) === 0x80) headEnd--;
  while (tailStart < bytes.length && (bytes[tailStart] & 0xc0) === 0x80) tailStart++;
  const omitted = bytes.subarray(headEnd, tailStart).toString('utf8');
  const omittedBytes = tailStart - headEnd;
  const breaks = omitted.match(/\r\n|\r|\n/gu)?.length ?? 0;
  const omittedLines = breaks + (omitted && !/[\r\n]$/u.test(omitted) ? 1 : 0);
  const notice = `\n[省略 ${omittedBytes} 字节，${omittedLines} 行]\n`;
  return { text: bytes.subarray(0, headEnd).toString('utf8') + notice + bytes.subarray(tailStart).toString('utf8'),
    truncated: true, omittedBytes, omittedLines, headBytes: headEnd, tailBytes: bytes.length - tailStart };
}
