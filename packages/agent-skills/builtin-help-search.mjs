import { lstat, readdir, realpath, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve, relative, isAbsolute, sep, extname, basename } from 'node:path';
import { redactText, immutable, skillError } from './log-diagnose-and-repair.mjs';

const contained = (root, path) => { const rel = relative(root, path); return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel); };
const forbiddenFile = name => /^(?:config|settings|credentials?|secrets?|auth|tokens?|save|archive)(?:\.|$)/i.test(name);
function documentId(input) {
  if (typeof input !== 'string' || !input || input.includes('\\') || isAbsolute(input) || /^[a-z]:/i.test(input)) throw skillError('HELP_PATH_FORBIDDEN', '帮助读取仅接受登记文档 ID');
  let decoded; try { decoded = decodeURIComponent(input); } catch { throw skillError('HELP_PATH_FORBIDDEN', '帮助文档 ID 编码无效'); }
  if (decoded !== input || input.split('/').some(part => !part || part === '.' || part === '..') || /[\0?#]/.test(input))
    throw skillError('HELP_PATH_FORBIDDEN', '帮助文档 ID 不接受路径穿越或编码路径');
  return input;
}
async function readWithinUnsafe(root, path, maxBytes) {
  const parts = relative(root, path).split(sep); let current = root;
  for (const part of parts) {
    current = resolve(current, part); const info = await lstat(current);
    if (info.isSymbolicLink()) throw skillError('HELP_PATH_FORBIDDEN', '帮助读取不跟随链接');
  }
  const actual = await realpath(path);
  if (!contained(root, actual)) throw skillError('HELP_PATH_FORBIDDEN', '帮助文档越出白名单');
  // Keep a validated file handle; reading does not reopen a replaced path.
  const file = await open(actual, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxBytes) throw skillError('HELP_BUDGET', '帮助文档超出读取预算');
    const currentPath = await realpath(path), current = await lstat(path);
    if (!contained(root, currentPath) || currentPath !== actual || current.isSymbolicLink() || current.dev !== info.dev || current.ino !== info.ino)
      throw skillError('HELP_PATH_FORBIDDEN', '帮助文件在核验期间被替换，请重建索引');
    return { text: redactText(await file.readFile('utf8')), bytes: info.size };
  } finally { await file.close(); }
}
const publicFileError = error => /^HELP_[A-Z_]+$/.test(error?.code ?? '') ? error : Object.assign(
  skillError('HELP_FILE_UNAVAILABLE', '帮助文件无法读取，请由宿主核对随包帮助目录'), /^[A-Z0-9_]+$/.test(error?.code ?? '') ? { fsCode: error.code } : {});
async function readWithin(root, path, maxBytes) {
  try { return await readWithinUnsafe(root, path, maxBytes); }
  catch (error) { throw publicFileError(error); }
}

const normalizeSearchText = text => text.normalize('NFKC').toLowerCase()
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/([a-z0-9])[-_]+(?=[a-z0-9])/g, '$1');
function queryTerms(text) {
  const terms = new Map();
  // Chinese questions have no word separators. Short overlapping phrases retain
  // “角色卡/导入/运行系统” even when the player writes one continuous sentence.
  const words = text.replace(/如何|怎样|怎么|是否|哪些|可以|需要|什么/g, ' ')
    .match(/[a-z0-9]+|[\u3400-\u9fff]+/g) ?? [];
  for (const word of words) {
    if (/^[a-z0-9]+$/.test(word)) { terms.set(word, 2); continue; }
    if (word.length === 1) { terms.set(word, 1); continue; }
    for (let size = 2; size <= Math.min(4, word.length); size++)
      for (let i = 0; i <= word.length - size; i++) terms.set(word.slice(i, i + size), size / 2);
    if (word.length > 4) terms.set(word, 3);
  }
  return terms;
}
function searchLines(lines) {
  return lines.map(line => {
    const heading = /^(#{1,6})\s/.exec(line);
    // Related-document links are navigation, not a document's primary answer.
    const navigation = /^(?:接下来|相关)[:：]/.test(line.trim()) ||
      /\[[^\]]+\]\([^)]*\)/.test(line) && !line.replace(/\[[^\]]+\]\([^)]*\)/g, '').match(/[a-z0-9\u3400-\u9fff]{3}/i);
    return { text: normalizeSearchText(line), weight: heading ? heading[1].length === 1 ? 4 : 2.5 : navigation ? 0.2 : 1 };
  });
}

export async function createBuiltinHelpSearch({ directories, maxFiles = 2000, maxDocumentBytes = 512_000, maxTotalBytes = 8_000_000 } = {}) {
  if (!Array.isArray(directories) || !directories.length || [maxFiles, maxDocumentBytes, maxTotalBytes].some(x => !Number.isSafeInteger(x) || x <= 0))
    throw skillError('HELP_BINDING', '须提供帮助专用目录白名单与有效索引预算');
  const registry = new Map(), ids = new Set(); let totalBytes = 0, retired = false;
  for (const directory of directories) {
    if (!directory || !/^[a-z][a-z0-9-]{0,47}$/.test(directory.id) || ids.has(directory.id) || typeof directory.directory !== 'string' || !isAbsolute(directory.directory))
      throw skillError('HELP_BINDING', '帮助目录须有唯一 ID 与绝对路径');
    ids.add(directory.id); let root;
    try {
      if ((await lstat(directory.directory)).isSymbolicLink()) throw skillError('HELP_PATH_FORBIDDEN', '帮助目录白名单不能使用链接根');
      root = await realpath(directory.directory);
    } catch (error) { throw publicFileError(error); }
    if (!(await lstat(root)).isDirectory()) throw skillError('HELP_BINDING', '白名单不是帮助目录');
    const scan = async path => {
      const entries = await readdir(path, { withFileTypes: true }); entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
      for (const entry of entries) {
        if (entry.name.startsWith('.') || ['node_modules', 'AppData'].includes(entry.name) || entry.isSymbolicLink()) continue;
        const child = resolve(path, entry.name);
        if (entry.isDirectory()) await scan(child);
        else if (entry.isFile() && ['.md', '.txt'].includes(extname(entry.name).toLowerCase()) && !forbiddenFile(entry.name)) {
          if (registry.size >= maxFiles) throw skillError('HELP_BUDGET', '帮助文件数量超出索引预算');
          const data = await readWithin(root, child, maxDocumentBytes); totalBytes += data.bytes;
          if (totalBytes > maxTotalBytes) throw skillError('HELP_BUDGET', '帮助文档总量超出索引预算');
          const id = `${directory.id}/${relative(root, child).split(sep).join('/')}`;
          documentId(id);
          const title = data.text.match(/^#\s+(.+)$/m)?.[1] ?? redactText(basename(child));
          const lines = data.text.split(/\r?\n/);
          registry.set(id, { root, path: child, title, lines, searchLines: searchLines(lines) });
        }
      }
    };
    try { await scan(root); } catch (error) { throw publicFileError(error); }
  }
  const active = () => { if (retired) throw skillError('HELP_CLOSED', '帮助索引已关闭'); };
  return Object.freeze({
    list() { active(); return immutable([...registry].map(([id, doc]) => ({ documentId: id, title: doc.title }))); },
    async search({ query, limit = 5 } = {}) {
      active();
      if (typeof query !== 'string' || !query.trim() || query.length > 512 || !Number.isInteger(limit) || limit < 1 || limit > 20)
        throw skillError('HELP_QUERY', '请输入关键词，结果上限为 1–20');
      const text = normalizeSearchText(redactText(query).trim()), terms = queryTerms(text);
      const weights = new Map([...terms].map(([term, weight]) => {
        const frequency = [...registry.values()].filter(doc => doc.searchLines.some(line => line.text.includes(term))).length;
        return [term, weight * (1 + Math.log((registry.size + 1) / (frequency + 1)))];
      }));
      const results = [];
      for (const [id, doc] of registry) {
        let best; const coverage = new Map();
        doc.searchLines.forEach((line, index) => {
          let localScore = line.text.includes(text) ? 4 * line.weight : 0;
          for (const [term, weight] of weights) if (line.text.includes(term)) {
            localScore += weight * line.weight;
            coverage.set(term, Math.max(coverage.get(term) ?? 0, weight * line.weight));
          }
          if (localScore && (!best || localScore > best.score))
            best = { documentId: id, title: doc.title, line: index + 1, score: localScore, snippet: doc.lines[index].slice(0, 500) };
        });
        // Combine relevant headings and body without rewarding repeated mentions
        // or long link lists. The snippet still points to one exact source line.
        if (best) results.push({ ...best, score: best.score + [...coverage.values()].reduce((sum, value) => sum + value, 0) / 2 });
      }
      results.sort((a, b) => b.score - a.score || a.documentId.localeCompare(b.documentId, 'en'));
      return immutable(results.slice(0, limit));
    },
    async read({ documentId: id, startLine = 1, lineCount = 12 } = {}) {
      active(); documentId(id); const doc = registry.get(id);
      if (!doc) throw skillError('HELP_DOCUMENT_UNKNOWN', '文档不在帮助索引白名单');
      if (!Number.isInteger(startLine) || startLine < 1 || !Number.isInteger(lineCount) || lineCount < 1 || lineCount > 100)
        throw skillError('HELP_QUERY', '帮助片段须使用有效行号，最多 100 行');
      const data = await readWithin(doc.root, doc.path, maxDocumentBytes); active();
      return immutable({ documentId: id, title: doc.title, startLine, text: data.text.split(/\r?\n/).slice(startLine - 1, startLine - 1 + lineCount).join('\n') });
    },
    close() { retired = true; registry.clear(); },
  });
}
