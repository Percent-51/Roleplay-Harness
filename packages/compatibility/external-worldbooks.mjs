// 参考/复用自：SillyTavern world-info.js:getCharacterLore/getSortedEntries
// （AGPL-3.0，只读行为参考）；文件解析与合并为本项目独立实现。
import { collectCardWorldbook, assertCardCredentialFree } from './clean-room-card-mapper.mjs';
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (code, message, details = {}) => Object.assign(new Error(message), { code, ...details });

function fileId(reference, worldName = false) {
  if (typeof reference !== 'string' || !reference.trim())
    throw fail('CARD_WORLDBOOK_REFERENCE', '外置世界书声明需要非空文件名');
  let id = reference.replace(/^embeded:\/\//, '');
  if (worldName && !id.endsWith('.json')) id += '.json';
  // 卡中的路径来自不受信任的内容；不允许它读取包根以外的本机文件。
  if (id.startsWith('/') || /[\\:\x00-\x1f]/.test(id) || id.split('/').some(part => !part || part === '.' || part === '..'))
    throw fail('CARD_WORLDBOOK_REFERENCE', `外置世界书引用不是包内相对路径：${reference}`);
  return id;
}

export function declaredExternalWorldbooks(original, sourceMetadata) {
  const source = original.data ?? original.character ?? original;
  const metadata = sourceMetadata ?? original.source_metadata ?? source.source_metadata;
  const declarations = [];
  // `required` marks a delivered file that must exist. ST's `extensions.world` is a book
  // name pointing at ST's own world library, so it is a soft reference: load it when the
  // caller delivers a matching file; otherwise keep inline content and report the missing book.
  const add = (value, origin, { worldName = false, required = true } = {}) => {
    if (value === undefined || value === '') return;
    if (!Array.isArray(value) && typeof value !== 'string')
      throw fail('CARD_WORLDBOOK_REFERENCE', `${origin}需要文件名或文件名数组`);
    for (const reference of Array.isArray(value) ? value : [value]) {
      const file = fileId(reference, worldName);
      const existing = declarations.find(row => row.file === file);
      if (existing) existing.required ||= required;
      else declarations.push({ file, source: origin, required });
    }
  };
  if (metadata && Object.hasOwn(metadata, 'worldbook_files')) {
    add(metadata.worldbook_files, 'source_metadata.worldbook_files');
  } else {
    add(source.extensions?.worldbook_files, 'extensions.worldbook_files');
    add(source.extensions?.world, 'extensions.world', { worldName: true, required: false });
  }
  return declarations;
}

/** Merge declared attachments before the existing mapper and original rule executor. */
export function resolveExternalWorldbooks({ original, sourceMetadata, files = [], readWorldbook } = {}) {
  const declarations = declaredExternalWorldbooks(original, sourceMetadata);
  const mode = sourceMetadata?.worldbook_mode ?? 'append';
  if (!['append', 'replace'].includes(mode) || (mode === 'replace' &&
    (declarations.length !== 1 || declarations[0].source !== 'source_metadata.worldbook_files' || !sourceMetadata.worldbook_files)))
    throw fail('CARD_WORLDBOOK_REFERENCE', '替代内嵌书时请明确指定一本配套世界书');
  if (!declarations.length) return { original, externalWorldbooks: [], importWarnings: [] };
  const worldbook = mode === 'replace' ? { entries: [] } : collectCardWorldbook(original), entries = worldbook.entries;
  // Preserve provenance beside the mapped book: an explicit zero is indistinguishable
  // from an assigned index once the first row has been merged.
  const worldbookIdSupplied = entries.map(entry => entry.id != null);
  const externalWorldbooks = [], importWarnings = [];
  for (const declaration of declarations) {
    const matches = files.filter(row => row.id === declaration.file);
    if (matches.length > 1) throw fail('CARD_WORLDBOOK_REFERENCE', `${declaration.file} 文件引用对应多个附件`, { file: declaration.file });
    const attachment = matches[0];
    let bytes = attachment?.bytes;
    if (bytes === undefined && readWorldbook) {
      try { bytes = readWorldbook(declaration.file); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    if (bytes === undefined && !declaration.required) {
      const warning = { code: 'CARD_WORLDBOOK_MISSING', message: `缺 ${declaration.file} 文件`, ...declaration };
      importWarnings.push(warning);
      console.warn(warning.message);
      continue;
    }
    if (bytes === undefined) throw fail('CARD_WORLDBOOK_MISSING', `缺 ${declaration.file} 文件`, { file: declaration.file });
    let book;
    try { book = typeof bytes === 'string' ? JSON.parse(bytes.replace(/^\uFEFF/, ''))
      : JSON.parse(Buffer.from(bytes).toString('utf8').replace(/^\uFEFF/, '')); }
    catch (cause) { throw fail('CARD_WORLDBOOK_INVALID', `${declaration.file} 世界书 JSON 无法解析`, { file: declaration.file, cause }); }
    if (!object(book) || !Array.isArray(book.entries) && !object(book.entries))
      throw fail('CARD_WORLDBOOK_INVALID', `${declaration.file} 世界书缺少 entries`, { file: declaration.file });
    assertCardCredentialFree(book);
    const rows = Array.isArray(book.entries) ? book.entries : Object.values(book.entries);
    const start = entries.length;
    for (const [index, entry] of rows.entries()) {
      if (!object(entry)) throw fail('CARD_WORLDBOOK_INVALID', `${declaration.file} 世界书条目无效`, { file: declaration.file, index });
      const extensions = { ...entry.extensions };
      for (const [key, aliases] of Object.entries({ scan_depth: ['scan_depth', 'scanDepth'],
        case_sensitive: ['case_sensitive', 'caseSensitive'], match_whole_words: ['match_whole_words', 'matchWholeWords'],
        use_group_scoring: ['use_group_scoring', 'useGroupScoring'] })) {
        if (aliases.some(alias => entry[alias] != null || extensions[alias] != null)) continue;
        const inherited = aliases.find(alias => book[alias] !== undefined);
        if (inherited) extensions[key] = book[inherited];
      }
      worldbookIdSupplied.push(entry.id != null || entry.uid != null);
      entries.push({ ...structuredClone(entry), id: entry.id ?? entry.uid ?? index,
        sourceBook: declaration.file, extensions });
    }
    if (book.recursive_scanning || book.recursiveScanning) worldbook.recursive_scanning = true;
    const metadata = Object.fromEntries(Object.entries(book).filter(([key]) => key !== 'entries'));
    if (mode === 'replace') {
      for (const key of ['name', 'description', 'scan_depth', 'token_budget', 'recursive_scanning', 'extensions'])
        if (Object.hasOwn(metadata, key)) worldbook[key] = metadata[key];
    }
    externalWorldbooks.push({ ...declaration, ...(mode === 'replace' ? { mode } : {}), name: book.name ?? declaration.file, metadata,
      entryIds: rows.map((_, index) => `lore-${start + index}`) });
  }
  return { original, worldbook, worldbookIdSupplied, externalWorldbooks, importWarnings };
}
