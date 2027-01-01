import { crc32, inflateSync } from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
import { isWorkshopSource } from './clean-room-runtime-family.mjs';
import { compileDisplayTemplate, createDisplayBindingScript } from './play-display-regex.mjs';
import { expandLocalWorldbook, localWorldbookReader } from './local-worldbook.mjs';
import { readEmbeddedCharacter } from './embedded-character.mjs';
import { helperCharacterSettings, helperScriptEntries } from './st-compat/helper-character-settings.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });
const clone = value => structuredClone(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const first = (value, names, fallback) => {
  for (const name of names) if (Object.hasOwn(value, name)) return value[name];
  return fallback;
};
const text = value => typeof value === 'string' ? value : value == null ? '' : String(value);
const list = value => value == null ? [] : Array.isArray(value) ? value : [value];
const packed = value => ({ encoding: 'base64-json', data: Buffer.from(JSON.stringify(value)).toString('base64') });
export const retainOriginalCard = (card, extraPngPayloads) => packed({ card, extraPngPayloads });
const credentials = /(?:api[_-]?key|api[_-]?token|access[_-]?token|refresh[_-]?token|auth[_-]?token|authorization|password|passwd|secret|client[_-]?secret|private[_-]?key|cookie|credentials)$/i;
const credentialFormat = /^(?:sk-[a-zA-Z0-9_-]{16,}|Bearer\s+[a-zA-Z0-9._~+/-]{16,})$|^-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i;
const credentialValueFields = ['value', 'defaultValue', 'initialValue', 'default', 'initial'];
function credentialPlaceholder(value) {
  return value === null || value === '' || typeof value === 'string' &&
    /^(?:YOUR[_ -](?:API[_ -]?KEY|API[_ -]?TOKEN|ACCESS[_ -]?TOKEN|PASSWORD|SECRET)|REPLACE[_ -]ME|<(?:API[_ -]?KEY|PASSWORD|TOKEN|SECRET)>|\{\{(?:API[_ -]?KEY|PASSWORD|TOKEN|SECRET)\}\})$/i.test(value.trim());
}
function highEntropyCredential(value) {
  if (typeof value !== 'string' || credentialPlaceholder(value)) return false;
  const candidate = value.trim();
  if (credentialFormat.test(candidate)) return true;
  if (candidate.length < 16 || !/^[a-zA-Z0-9._~+/-]+={0,2}$/.test(candidate)) return false;
  const counts = new Map();
  for (const character of candidate) counts.set(character, (counts.get(character) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const probability = count / candidate.length;
    entropy -= probability * Math.log2(probability);
  }
  return entropy >= 3.5;
}

function assertCredentialFree(value, credentialField = false) {
  if (credentialField && highEntropyCredential(value))
    throw fail('CARD_CREDENTIAL', '角色卡包含凭据字段，请先移除凭据');
  if (value !== null && typeof value === 'object') {
    if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw fail('CARD_STRUCTURE', '角色卡对象只能包含 JSON 数据');
    const declaredName = object(value) ? first(value, ['key', 'name', 'id'], null) : null;
    const namedCredential = typeof declaredName === 'string' && credentials.test(declaredName);
    for (const [key, item] of Object.entries(value)) {
      assertCredentialFree(item, credentialField || credentials.test(key) || namedCredential && credentialValueFields.includes(key));
    }
  } else if ((!['string', 'number', 'boolean'].includes(typeof value) && value !== null) || (typeof value === 'number' && !Number.isFinite(value))) {
    throw fail('CARD_STRUCTURE', '角色卡对象只能包含 JSON 数据');
  }
}
export { assertCredentialFree as assertCardCredentialFree };

// Local import and disclosure have different contracts. Do not scan script or
// story text for key-like phrases, or treat a character's "secret" as an API key.
const externalKey = /(?:^|[-_ ])(?:api[-_ ]?keys?|api[-_ ]?token|access[-_ ]?token|refresh[-_ ]?token|auth[-_ ]?token|authorization|client[-_ ]?secret|private[-_ ]?key|credentials?)$/i;
export function hasCardConnectionValue(value, insideKey = false) {
  if (value === null || typeof value !== 'object')
    return insideKey && (typeof value === 'string' && !!value.trim() && !credentialPlaceholder(value) || typeof value === 'number');
  if (Array.isArray(value)) return value.some(item => hasCardConnectionValue(item, insideKey));
  const named = [value.key, value.name, value.id].some(name => typeof name === 'string' && externalKey.test(name));
  for (const [key, item] of Object.entries(value)) {
    const credential = insideKey || externalKey.test(key) || named && credentialValueFields.includes(key);
    if (hasCardConnectionValue(item, credential)) return true;
  }
  return false;
}

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function decodeJson(value) {
  const plain = value.trim().replace(/^\uFEFF/, '');
  if (/^[{[]/.test(plain)) return JSON.parse(plain);
  if (!plain || /[^A-Za-z0-9+/=\r\n]/.test(plain)) throw fail('CARD_PAYLOAD', '角色卡载荷不是 JSON 或 Base64 JSON');
  return JSON.parse(Buffer.from(plain, 'base64').toString('utf8'));
}
function pngText(type, data, nativeKeyword) {
  const separator = data.indexOf(0);
  if (separator < 1) throw fail('CARD_PNG_TEXT', 'PNG 文本块结构不完整');
  const keyword = data.subarray(0, separator).toString('latin1');
  if (keyword === nativeKeyword) return { keyword };
  let rest = data.subarray(separator + 1);
  const legacyText = bytes => {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { return bytes.toString('latin1'); }
  };
  if (type === 'tEXt') return { keyword, value: legacyText(rest) };
  if (type === 'zTXt') {
    if (rest[0] !== 0) throw fail('CARD_PNG_TEXT', 'PNG 文本压缩方式不支持');
    return { keyword, value: legacyText(inflateSync(rest.subarray(1), { maxOutputLength: 32 * 1024 * 1024 })) };
  }
  const flag = rest[0], method = rest[1];
  if (![0, 1].includes(flag) || method !== 0) throw fail('CARD_PNG_TEXT', 'PNG 国际文本压缩方式不支持');
  rest = rest.subarray(2);
  for (let field = 0; field < 2; field++) {
    const end = rest.indexOf(0);
    if (end < 0) throw fail('CARD_PNG_TEXT', 'PNG 国际文本块结构不完整');
    rest = rest.subarray(end + 1);
  }
  return { keyword, value: (flag ? inflateSync(rest, { maxOutputLength: 32 * 1024 * 1024 }) : rest).toString('utf8') };
}
function cardLike(value) {
  const data = value?.data ?? value?.character ?? value;
  return object(data) && typeof first(data, ['name', 'char_name', '角色名'], null) === 'string';
}
function legacyPngCardShape(card) {
  const wrapped = Object.hasOwn(card, 'data');
  if (wrapped && (!object(card.data) || !object(card.extensions) || Object.keys(card).length !== 2)) return;
  const body = wrapped ? card.data : card;
  if (['spec', 'spec_version', 'format', 'character'].some(key => Object.hasOwn(body, key))) return;
  if (!object(body.extensions) || !Array.isArray(body.character_book?.entries)) return;
  if (!['name', 'description', 'personality', 'first_mes'].every(key => typeof body[key] === 'string')) return;
  if (wrapped) return 'wrapped';
  if (typeof body.scenario === 'string' && typeof body.mes_example === 'string') return 'flat';
}

const ambiguousPngText = () => fail('CARD_PNG_PAYLOAD_AMBIGUOUS',
  '无法区分原图中的角色稿与图片元数据，请先核对原图或另存当前稿 JSON。');
function pngCardText(type, data) {
  const { keyword, value } = pngText(type, data);
  if (keyword === 'eleckoi-card' || keyword === 'eleckoi-bundle') return;
  const standard = /^(?:chara|ccv3)$/i.test(keyword);
  let decoded;
  try { decoded = decodeJson(value); }
  catch (error) {
    if (!(error instanceof SyntaxError) && error.code !== 'CARD_PAYLOAD') throw error;
    if (standard || /^(?:character|card)$/i.test(keyword)) throw ambiguousPngText();
    return;
  }
  if (!cardLike(decoded)) {
    if (standard) throw ambiguousPngText();
    return;
  }
  const legacy = legacyPngCardShape(decoded);
  if (standard || legacy || (['chara_card_v2', 'chara_card_v3'].includes(decoded.spec) && object(decoded.data)))
    return { standard, legacy };
  throw ambiguousPngText();
}

// A private, unversioned draft needs a matching standard carrier. Check after
// reading every slot: the matching carrier may come later in the PNG.
export function replaceablePngCardTextIndexes(texts) {
  const indexes = new Set(), standardShapes = new Set(), privateShapes = new Set();
  for (const { type, data, index } of texts) {
    const slot = pngCardText(type, data);
    if (!slot) continue;
    if (slot.legacy) (slot.standard ? standardShapes : privateShapes).add(slot.legacy);
    indexes.add(index);
  }
  for (const shape of privateShapes) if (!standardShapes.has(shape)) throw ambiguousPngText();
  return indexes;
}
const conflictingCards = () => fail('CARD_PAYLOAD_CONFLICT', '文件同时声明了多份作品正文，请分别导出后导入');
function parsePng(bytes, importCover, alternate) {
  const images = [signature], candidates = [], parts = [];
  const textChunks = [];
  const other = [];
  let marker;
  let offset = 8, ended = false, header = false, image = false;
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) throw fail('CARD_PNG', 'PNG 数据块被截断');
    const length = bytes.readUInt32BE(offset), end = offset + 12 + length;
    if (importCover && end > bytes.length && bytes.toString('latin1', offset + 4, offset + 8) === 'IDAT' &&
        !other.length && !marker && !parts.length && candidates.some(row => /^(chara|ccv3)$/i.test(row.keyword))) {
      // Carry only complete CRC-checked text chunks into a new, strictly validated container.
      const cover = importCover();
      const recovered = Buffer.concat([cover.subarray(0, -12), ...textChunks, cover.subarray(-12)]);
      return { ...parsePng(recovered, undefined, alternate), importBytes: recovered, coverTruncated: true };
    }
    if (end > bytes.length) throw fail('CARD_PNG', 'PNG 数据块被截断');
    const type = bytes.toString('latin1', offset + 4, offset + 8), data = bytes.subarray(offset + 8, end - 4);
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) throw fail('CARD_PNG_CRC', 'PNG 数据块校验失败');
    if (!header && (type !== 'IHDR' || length !== 13)) throw fail('CARD_PNG', 'PNG 缺少有效图像头');
    header = true;
    if (type === 'IDAT') image = true;
    if (type === 'IEND' && length !== 0) throw fail('CARD_PNG', 'PNG 结束块无效');
    if (type === 'ekZa') parts.push(data);
    else if (['tEXt', 'iTXt', 'zTXt'].includes(type)) {
      const item = pngText(type, data, alternate?.keyword);
      if (importCover) textChunks.push(bytes.subarray(offset, end));
      if (item.keyword === alternate?.keyword) {
        // The native codec, not a generic character mapper, owns the entire carrier.
        other.push({ alternate: bytes });
      } else if (item.keyword === 'eleckoi-card' || item.keyword === 'eleckoi-bundle') {
        if (marker) throw fail('CARD_EMBEDDED', '重复的内嵌角色声明');
        marker = item;
      } else {
        try {
          const decoded = decodeJson(item.value);
          if (item.keyword === 'chara' && alternate?.accepts(decoded)) {
            other.push({ alternate: decoded, start: offset, end });
          }
          if (cardLike(decoded)) candidates.push({ keyword: item.keyword, decoded });
          else assertCredentialFree(decoded);
        } catch (error) {
          if (error.code === 'CARD_CREDENTIAL') throw error;
          if (/^(?:chara|ccv3|character|card)$/i.test(item.keyword)) throw fail('CARD_PAYLOAD', 'PNG 角色卡数据无法解析');
          assertCredentialFree(item.value);
        }
      }
    } else if (['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'sRGB', 'sBIT', 'bKGD', 'pHYs'].includes(type)) images.push(bytes.subarray(offset, end));
    offset = end;
    if (type === 'IEND') { ended = true; break; }
  }
  if (importCover && !other.length && ended && offset < bytes.length) {
    const importBytes = bytes.subarray(0, offset);
    return { ...parsePng(importBytes, undefined, alternate), importBytes };
  }
  if (!ended || !image || offset !== bytes.length) throw fail('CARD_PNG', 'PNG 图像数据缺失、结束块缺失或存在尾随数据');
  if (other.length) {
    if (other.length !== 1 || candidates.length || marker || parts.length) throw conflictingCards();
    const [body] = other;
    if (body.start === undefined) return body;
    return { alternate: body.alternate,
      cover: { mimeType: 'image/png', bytes: Buffer.concat([bytes.subarray(0, body.start), bytes.subarray(body.end)]) } };
  }
  if (marker && !candidates.length) {
    const embedded = readEmbeddedCharacter(marker, parts, assertCredentialFree);
    return { ...embedded, cover: { mimeType: 'image/png', bytes: Buffer.concat(images) }, extraPayloads: [] };
  }
  if (!candidates.length) throw fail('CARD_NOT_FOUND', 'PNG 中未找到通用角色卡数据');
  for (const item of candidates) assertCredentialFree(item.decoded);
  // Prefer the richest standard payload when a PNG carries both versions.
  const chosen = candidates.find(item => item.decoded.spec === 'chara_card_v3' || item.keyword === 'ccv3') ?? candidates[0];
  const key = chosen.keyword.toLowerCase();
  const carrier = key === 'ccv3' || key === 'chara' ? key : 'other';
  return { original: chosen.decoded, cover: { mimeType: 'image/png', bytes: Buffer.concat(images) },
    ...((candidates.length > 1 || carrier === 'other') && {
      pngSelection: { selectedIndex: candidates.indexOf(chosen), carrier },
    }),
    extraPayloads: candidates.filter(item => item !== chosen).map(item => item.decoded) };
}

export function parseCleanRoomCard(input, { importCover, alternate } = {}) {
  try {
    if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
      const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
      if (bytes.subarray(0, 8).equals(signature)) return parsePng(bytes, importCover, alternate);
      input = bytes.toString('utf8');
    }
    const original = typeof input === 'string' ? JSON.parse(input.replace(/^\uFEFF/, '')) : clone(input);
    if (alternate?.accepts(original)) {
      if (cardLike(original)) throw conflictingCards();
      return { alternate: original, cover: null };
    }
    if (!cardLike(original)) throw fail('CARD_STRUCTURE', '输入不是有效通用角色卡（JSON / PNG）');
    assertCredentialFree(original);
    return { original, cover: null, extraPayloads: [] };
  } catch (error) {
    if (error.code?.startsWith('CARD_') || error.code?.startsWith('ZIP_')) throw error;
    throw fail('CARD_PARSE', '通用角色卡数据无法解析');
  }
}

function extensionValues(source, names, onMatch) {
  const result = [];
  for (const container of [source, source.extensions]) {
    if (!object(container)) continue;
    for (const [key, value] of Object.entries(container)) {
      // This is a package declaration, not another book with a matching suffix.
      if (key === 'local_worldbook' && container === source.extensions) continue;
      const normalized = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
      if (names.some(name => normalized === name || name !== 'scripts' && normalized.endsWith('_' + name))) {
        result.push(value);
        onMatch?.(value, key, container !== source, result.length - 1);
      }
    }
  }
  return result;
}
const strings = value => list(value).flatMap(item => typeof item === 'string' ? [item] : []);
const macroText = value => text(value).replace(/\{\{(?:player|玩家)\}\}/g, '{{user}}').replace(/\{\{(?:character|角色)\}\}/g, '{{char}}')
  .replace(/\{\{(?:dice|骰子)\s*:\s*(\d*d\d+(?:\s*[+-]\s*\d+)?)\s*\}\}/gi, '{{roll:$1}}');
function addressedRows(value) {
  if (Array.isArray(value)) return value.map((item, i) => [[String(i)], item]);
  if (!object(value)) return [];
  const wrapper = ['entries', 'items', 'scripts', 'templates'].find(name => Object.hasOwn(value, name));
  if (wrapper) {
    const items = value[wrapper];
    if (!Array.isArray(items) && !object(items)) return [];
    return Object.entries(items).map(([id, item]) => [[wrapper, id], item]);
  }
  if (['content', 'htmlTemplate', 'html', 'findRegex', 'find_regex', 'pattern', 'formula'].some(key => Object.hasOwn(value, key)))
    return [[[], value]];
  return Object.entries(value).filter(([, item]) => object(item)).map(([id, item]) => [[id], item]);
}

function rows(value) {
  return Array.isArray(value) ? value : addressedRows(value).map(([, item]) => item);
}

// The mapper and the backup reader need the same source addresses, including
// the original extension key and a possible named collection inside it.
export function cardTemplateSources(original) {
  const primary = original.data ?? original.character ?? original;
  const result = [];
  const append = (source, base) => {
    extensionValues(source, ['ui_templates', 'ui_template', 'status_templates'], (list, key, extension) => {
      const path = extension ? [...base, 'extensions', key] : [...base, key];
      for (const [suffix, template] of addressedRows(list)) {
        const slot = { template, path: [...path, ...suffix] };
        if (source === primary && Array.isArray(list))
          slot.direct = { extension, key, index: Number(suffix[0]) };
        result.push(slot);
      }
    });
  };
  if (primary !== original) append(primary, [original.data == null ? 'character' : 'data']);
  append(original, []);
  return result;
}

const nativeFields = ['name', 'description', 'personality', 'scenario', 'first_mes', 'alternate_greetings', 'mes_example',
  'system_prompt', 'post_history_instructions', 'creator_notes', 'tags', 'creator', 'character_version', 'group_only_greetings',
  'nickname', 'source', 'creation_date', 'modification_date'];
const aliases = { name: ['name', 'char_name', '角色名'], description: ['description', 'desc', '描述'],
  personality: ['personality', '性格'], scenario: ['scenario', '场景'], first_mes: ['first_mes', 'firstMessage', 'greeting', '开场白'],
  alternate_greetings: ['alternate_greetings', 'alternateGreetings', '备用开场'], mes_example: ['mes_example', 'example_dialogue', '示例对话'],
  system_prompt: ['system_prompt', 'systemPrompt'], post_history_instructions: ['post_history_instructions', 'postHistoryInstructions'],
  creator_notes: ['creator_notes', 'creatorNotes', '作者备注'], tags: ['tags', '标签'] };

export const readLocalWorldbook = source => expandLocalWorldbook(source, assertCredentialFree);

const worldbookNames = ['character_book', 'worldbook', 'world_book', 'lorebook'];

// A partial restore must have one address, even when a second book is empty
// or would disappear while the importer flattens its entries.
export function hasSingleCharacterBook(card) {
  const body = card.data ?? card;
  if (!object(body.character_book) || !Array.isArray(body.character_book.entries)) return false;
  const names = [...worldbookNames, 'world_info', 'worldinfo', 'worldbook_files', 'world_book_files', 'lore_book'];
  for (const source of body === card ? [card] : [body, card]) {
    if (source.extensions?.local_worldbook !== undefined || source.extensions?.world !== undefined ||
        source.source_metadata?.worldbook_files !== undefined || source.extensions?.source_metadata?.worldbook_files !== undefined) return false;
    const books = extensionValues(source, names);
    if (source === body ? books.length !== 1 || books[0] !== body.character_book : books.length !== 0) return false;
  }
  return true;
}

// Unlike the play projection, a full export also carries disabled rows and
// native entries hidden by a local book. Never echo author-defined keys.
export function visitCardWorldbookEntries(original, visit) {
  const primary = original.data ?? original.character ?? original;
  const base = primary === original ? '' : original.data == null ? 'character.' : 'data.';
  function scan(source, prefix) {
    const book = (value, key, extension, index) => {
      const name = worldbookNames.includes(key) || key === 'worldInfo' ? key : 'book[' + index + ']';
      const path = prefix + (extension ? 'extensions.' : '') + name;
      let position = 0;
      for (const [suffix, entry] of addressedRows(value)) {
        const container = suffix.length === 2 ? '.' + suffix[0] : '';
        visit(entry, path + container + (suffix.length ? '[' + position + ']' : ''));
        position++;
      }
    };
    extensionValues(source, worldbookNames, book);
    if (source.worldInfo !== undefined) book(source.worldInfo, 'worldInfo', false);
  }
  scan(primary, base);
  if (primary !== original) scan(original, '');
  const packedBook = localWorldbookReader(primary, assertCredentialFree);
  if (packedBook) {
    for (let i = 0; i < packedBook.layout.packedEntryCount; i += 128)
      for (const { entry, index } of packedBook.page(i, 128).items)
        visit(entry, base + 'extensions.local_worldbook.entries[' + index + ']');
  }
}

function worldbookValues(original, local) {
  const source = original.data ?? original.character ?? original;
  const values = extensionValues(source, worldbookNames);
  if (local) {
    const nativeIndex = values.indexOf(source.character_book);
    if (nativeIndex >= 0) values.splice(nativeIndex, 1);
    values.unshift(local);
  }
  return [...values, ...(source !== original ? extensionValues(original, worldbookNames) : [])];
}

export function collectCardWorldbook(original) {
  const values = worldbookValues(original, readLocalWorldbook(original.data ?? original.character ?? original));
  const metadata = values.find(value => object(value) && value.entries) ?? {};
  const { entries, ...settings } = metadata;
  return { ...clone(settings), entries: values.flatMap(rows).map(clone) };
}

function mapBook(values, adapt, localCount) {
  if (!values.length) return undefined;
  const metadata = values.find(value => object(value) && value.entries) ?? {};
  const entries = values.flatMap(rows).map((entry, index) => {
    // Local packages are already author rules. In particular, a native position may
    // have no V2 spelling; replacing it with a disabled before_char loses the rule.
    if (index < localCount) return clone(entry);
    // ST stores its numeric position in extensions.position and reads it first; card-level
    // position is the V2 string form. at_depth (4) carries depth and role beside it.
    const extensions = clone(entry.extensions ?? {});
    const rawPosition = extensions.position ?? first(entry, ['position', 'insertion_position'], 'before_char');
    const knownPosition = ['before_char', 'before', 0, 'after_char', 'after', 1, 'at_depth', 'atDepth', 4].includes(rawPosition);
    const position = ['before_char', 'before', 0].includes(rawPosition) ? 'before_char'
      : ['after_char', 'after', 1].includes(rawPosition) ? 'after_char'
        : ['at_depth', 'atDepth', 4].includes(rawPosition) ? 'at_depth' : 'before_char';
    if (!knownPosition) adapt('worldbook-position', entry, '非标准插入位置需要确认目标深度/角色；条目暂不启用');
    if (Object.hasOwn(entry, 'weight')) adapt('worldbook-weight', entry, '独立权重已保留；需确认源权重是排序、概率还是竞争选择');
    const secondary = strings(first(entry, ['secondary_keys', 'secondaryKeywords', 'secondary_keys_list', 'keysecondary'], []));
    if (position === 'at_depth') {
      extensions.position = 4;
      if (!Object.hasOwn(extensions, 'depth') && Object.hasOwn(entry, 'depth')) extensions.depth = entry.depth;
      if (!Object.hasOwn(extensions, 'role') && Object.hasOwn(entry, 'role')) extensions.role = entry.role;
    }
    return { ...clone(entry), id: entry.id ?? index, keys: strings(first(entry, ['keys', 'keywords', 'key'], [])),
      secondary_keys: secondary,
      content: macroText(first(entry, ['content', 'text'], '')), enabled: knownPosition && first(entry, ['enabled'], !first(entry, ['disabled', 'disable'], false)),
      constant: first(entry, ['constant', 'alwaysActive'], false), selective: first(entry, ['selective'], secondary.length > 0),
      insertion_order: first(entry, ['insertion_order', 'order', 'priority'], 100), position,
      extensions: { ...extensions, ...(Object.hasOwn(entry, 'weight') ? { weight: entry.weight } : {}) } };
  });
  const { entries: ignored, ...settings } = metadata;
  return { ...clone(settings), entries };
}
export function describeWorkshopRegexMirror(card) {
  const direct = card.data?.regex_scripts, extension = card.data?.extensions?.regex_scripts;
  if (!Array.isArray(direct) || !direct.length || !Array.isArray(extension) ||
      !isWorkshopSource(card) || !isDeepStrictEqual(direct, extension)) return;
  return { directPath: ['data', 'regex_scripts'], extensionPath: ['data', 'extensions', 'regex_scripts'], count: direct.length };
}

function mapRegexTables(original, collect, adapt, audit) {
  const mirror = describeWorkshopRegexMirror(original);
  let mirrorIndex;
  // Track the precise source slot, not array identity: aliases may refer to the same array.
  const tables = collect(['regex_scripts', 'regex', 'regexes'], (_value, key, extension, index) => {
    if (mirror && extension && key === 'regex_scripts') mirrorIndex = index;
  });
  let index = 0;
  return tables.flatMap((table, slot) => {
    if (slot === mirrorIndex) {
      audit.push({ code: 'CARD_REGEX', action: 'mirrored', regexIndex: index, count: table.length,
        sourcePath: mirror.extensionPath.join('.'), targetPath: mirror.directPath.join('.'),
        message: '扩展中的整表与作品正则表相同，按作品原顺序执行一次' });
      index += table.length; // Preserve the original flattened numbering of later declarations.
      return [];
    }
    return rows(table).map(entry => mapRegex(entry, index++, adapt, audit)).filter(Boolean);
  });
}

function mapRegex(entry, index, adapt, audit) {
  const findRegex = first(entry, ['findRegex', 'find_regex', 'pattern', 'regex'].filter(key => typeof entry[key] === 'string' && entry[key].trim()), '');
  if (!findRegex) {
    const message = '正则条目缺少非空查找表达式（findRegex / find_regex / pattern / regex），已跳过该条';
    audit.push({ code: 'CARD_REGEX', action: 'skipped', regexIndex: index, ruleId: entry.id ?? `import-regex-${index}`, message });
    adapt('regex-missing-find', entry, message);
    return null;
  }
  const placement = first(entry, ['placement'], undefined), scope = first(entry, ['scope', 'target'], 'output');
  const allowed = { input: [1], user: [1], user_input: [1], 用户输入: [1], output: [2], assistant: [2], ai_output: [2], AI输出: [2],
    display: [2], display_only: [2], 仅显示: [2], prompt: [2], prompt_only: [2], both: [1, 2] };
  const knownScope = placement !== undefined || Object.hasOwn(allowed, scope);
  if (!knownScope) adapt('regex-scope', entry, '正则作用范围需要人工确认；规则暂不启用');
  if (entry.trimStrings !== undefined && !Array.isArray(entry.trimStrings))
    audit.push({ code: 'CARD_REGEX', action: 'normalized', regexIndex: index, ruleId: entry.id ?? `import-regex-${index}`,
      sourcePath: `regex_scripts[${index}].trimStrings`, originalValue: entry.trimStrings, normalizedValue: [],
      message: 'trimStrings 非字符串数组（布尔等合法写法表示不修剪），按空表处理' });
  if (typeof entry.substituteRegex === 'boolean')
    audit.push({ code: 'CARD_REGEX', action: 'normalized', regexIndex: index, ruleId: entry.id ?? `import-regex-${index}`,
      sourcePath: `regex_scripts[${index}].substituteRegex`, originalValue: entry.substituteRegex, normalizedValue: Number(entry.substituteRegex),
      message: 'substituteRegex 布尔模式按原执行器的 Number 语义映射为数字模式' });
  return { ...clone(entry), id: entry.id ?? `import-regex-${index}`, scriptName: first(entry, ['scriptName', 'name'], `导入正则 ${index + 1}`),
    findRegex, replaceString: macroText(first(entry, ['replaceString', 'replace_string', 'replacement', 'replace'], '')),
    placement: placement ?? allowed[scope] ?? [2], disabled: !knownScope || first(entry, ['disabled'], entry.enabled === false),
    markdownOnly: first(entry, ['markdownOnly', 'displayOnly'], ['display', 'display_only', '仅显示'].includes(scope)), promptOnly: entry.promptOnly ?? ['prompt', 'prompt_only'].includes(scope),
    runOnEdit: entry.runOnEdit ?? true, substituteRegex: typeof entry.substituteRegex === 'boolean' ? Number(entry.substituteRegex) : entry.substituteRegex ?? 0,
    trimStrings: Array.isArray(entry.trimStrings) ? entry.trimStrings : [] };
}

const staticUiHtml = compiled => `${compiled.css ? `<style>${compiled.css}</style>` : ''}${compiled.html}`;

// The ordinal in the flattened template list is not a source address. Keep
// this relation outside the portable card, including when CHARX clones its input.
const topRuleSources = new WeakMap();
export function mappedTopTemplate(rule, source) {
  const ref = topRuleSources.get(rule);
  if (!ref) return;
  const container = ref.extension ? source.extensions : source;
  return container?.[ref.key]?.[ref.index];
}

// One template can produce two views. Only the objects from this mapping
// carry that relationship; a portable declaration is never proof of origin.
const surfaceTemplates = new WeakMap();
export function mappedSurfaceTemplate(surface) {
  return surfaceTemplates.get(surface);
}

const surfaceFields = ['id', 'kind', 'title', 'html', 'css', 'script', 'actions', 'height', 'enabled', 'disabled'];
const surfaceKinds = ['inline_card', 'hud', 'panel_stage'];
const templateEnabled = template => template.enabled !== false && template.disabled !== true;
function surfaceBinding(surfaceId, compiled) {
  return { surfaceId, bindings: clone(compiled.bindings), staticHtml: staticUiHtml(compiled), css: compiled.css,
    channel: 'public-state/values', compatibility: { tavern_helper: { optional: true, variableRoot: 'stat_data',
      read: { type: 'message', message_id: 'latest' } } },
    ...(compiled.bindings.length ? { renderMode: 'dynamic-public-state', preferDynamicSurface: true, staticFallbackOnlyWhenUnbound: true } : {}) };
}
const staticFallbackMetadata = surfaceId => ({ surfaceId, renderMode: 'passive-static-fallback',
  preferDynamicSurface: true, staticFallbackOnlyWhenUnbound: true });
function diceScript(rule, index) {
  const formula = text(rule.formula).replace(/\s/g, ''), match = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(formula);
  if (!match) return null;
  const count = Number(match[1] || 1), faces = Number(match[2]), offset = Number(match[3] || 0);
  if (!Number.isSafeInteger(count) || count < 1 || count > 1000 || !Number.isSafeInteger(faces) || faces < 1 || !Number.isSafeInteger(offset)) return null;
  const name = text(rule.name || `骰子 ${index + 1}`), variable = text(rule.variable || 'dice_result');
  const content = `eventOn(getButtonEvent(${JSON.stringify(name)}),()=>{let result=${offset};for(let i=0;i<${count};i++)result+=Math.floor(Math.random()*${faces})+1;const current=getVariables({type:'message',message_id:'latest'});const stat_data={...(current.stat_data??{}),[${JSON.stringify(variable)}]:result};insertOrAssignVariables({stat_data},{type:'message',message_id:'latest'});});`;
  return { type: 'script', value: { id: `import-dice-${index}`, name, enabled: rule.enabled !== false, content, info: '声明式骰子规则',
    button: { enabled: true, buttons: [{ name, visible: true }] }, data: {} } };
}

/** Pure import mapping; opaque originals remain available to the draft/Agent consumer. */
export function mapCleanRoomCard({ input, targetVersion = 'v3', worldbook, replaceWorldbook } = {}) {
  return mapParsedCleanRoomCard(parseCleanRoomCard(input), { targetVersion, worldbook, replaceWorldbook });
}

/** Share a single validated PNG parse between attachment resolution and mapping. */
export function mapParsedCleanRoomCard(parsed, {
  targetVersion = 'v3', worldbook, replaceWorldbook = false, includeUnmappedOriginal = true,
} = {}) {
  if (!['v2', 'v3'].includes(targetVersion)) throw fail('CARD_VERSION', '目标角色卡版本必须为 v2 或 v3');
  if (worldbook !== undefined) assertCredentialFree(worldbook);
  const original = parsed.original, source = original.data ?? original.character ?? original;
  const agentAdaptationItems = [];
  const adapt = (kind, value, reason) => agentAdaptationItems.push({ id: `adapt-${agentAdaptationItems.length + 1}`, kind, reason, original: packed(value),
    target: kind.startsWith('custom-ui') || kind.startsWith('ui-') ? 'custom-ui / 专属 Agent / 逐卡能力门' : 'SillyTavern / 酒馆助手 / MVU' });
  const data = {};
  for (const field of nativeFields) {
    if (['nickname', 'source', 'creation_date', 'modification_date'].includes(field) && !Object.hasOwn(source, field)) continue;
    const value = first(source, aliases[field] ?? [field], ['alternate_greetings', 'tags', 'group_only_greetings', 'source'].includes(field) ? [] : '');
    data[field] = ['creation_date', 'modification_date'].includes(field) ? clone(value)
      : Array.isArray(value) ? value.map(macroText) : macroText(value);
  }
  if (!data.name.trim()) throw fail('CARD_STRUCTURE', '角色卡缺少角色名称');
  data.alternate_greetings = strings(data.alternate_greetings); data.tags = strings(data.tags);
  const collect = (names, onMatch) => [...extensionValues(source, names, onMatch), ...(source !== original ? extensionValues(original, names) : [])];
  const local = worldbook === undefined ? readLocalWorldbook(source) : undefined;
  const bookValues = worldbook === undefined ? worldbookValues(original, local) : [worldbook];
  const localCount = replaceWorldbook ? 0 : source.extensions?.local_worldbook?.entryCount ?? 0;
  const book = mapBook(bookValues, adapt, localCount);
  if (book) data.character_book = book;
  const prior = source.extensions?.clean_room_mapping?.contract === 'clean-room-card-mapping/v1' ? source.extensions.clean_room_mapping : null;
  const audit = clone(prior?.audit ?? []);
  const regex = mapRegexTables(original, collect, adapt, audit);
  const topSources = new Map();
  const templates = cardTemplateSources(original).map(({ template, direct }) => {
    if (direct && template?.placement === 'top') topSources.set(template, direct);
    return template;
  });
  if (parsed.sourceCard) {
    const profile = source.extensions.embedded_character;
    adapt('embedded-character', profile, '仅转换开场、常驻纯文本设定、输入输出正则和变量初值。专属工具、脚本及独立前端须另行接入。');
  }
  // Upgrade only our exact generated fallback; an author's similarly named regex remains ordinary display.
  for (const binding of prior?.uiBindings ?? []) {
    if (!binding.bindings?.length) continue;
    const rule = regex.find(row => row.id === (binding.staticFallbackRuleId ?? binding.surfaceId) && row.replaceString === binding.staticHtml);
    if (rule) rule.cleanRoomUi = staticFallbackMetadata(binding.surfaceId);
  }
  const mappedCustomUiSurfaces = [], uiBindings = [], surfaceIds = new Set();
  const variables = Object.assign(Object.create(null), prior?.mvu?.stat_data);
  const definitions = [...(prior?.mvu?.definitions ?? []), ...collect(['variable_definitions', 'variable_descriptions', 'variable_schema'])];
  const addVariables = value => {
    if (Array.isArray(value)) {
      definitions.push(clone(value));
      for (const field of value) {
        if (!object(field)) continue;
        const key = first(field, ['key', 'name', 'id'], undefined), initial = first(field, ['initialValue', 'defaultValue', 'initial', 'default', 'value'], undefined);
        if (typeof key === 'string' && initial !== undefined) variables[key] = clone(initial);
      }
    } else if (object(value)) Object.assign(variables, value);
  };
  for (const value of collect(['variables', 'variable_state', 'initial_variables', 'initial_variable_state', 'stat_data'])) addVariables(value);
  for (const template of templates) {
    if (!templateEnabled(template)) continue;
    for (const value of extensionValues(template, ['variable_definitions', 'variable_descriptions', 'variable_schema'])) definitions.push(clone(value));
    addVariables(first(template, ['initialVariableState', 'variableState', 'variables'], {}));
  }
  const addSurface = (entry, compiled, id, title, kind, metadata) => {
    if (surfaceIds.has(id)) { adapt('custom-ui-id', entry, '界面 ID 重复，需确认独立身份'); return; }
    surfaceIds.add(id);
    const declaration = { id, kind, title, html: compiled.html, css: compiled.css, actions: [],
      ...(entry.height !== undefined ? { height: entry.height } : {}),
      ...(compiled.bindings.length ? { script: createDisplayBindingScript(compiled.bindings) } : {}) };
    mappedCustomUiSurfaces.push(declaration);
    uiBindings.push(metadata ? { ...clone(metadata), ...(compiled.bindings.length ? {
      renderMode: 'dynamic-public-state', preferDynamicSurface: true, staticFallbackOnlyWhenUnbound: true,
      ...(regex.some(rule => rule.id === id && rule.cleanRoomUi?.surfaceId === id) ? { staticFallbackRuleId: id } : {}),
    } : {}) } : surfaceBinding(id, compiled));
    return declaration;
  };
  for (const [index, template] of templates.entries()) {
    const raw = text(first(template, ['htmlTemplate', 'html', 'content'], ''));
    if (/<script\b|\bon\w+\s*=|javascript:/i.test(raw + text(template.css)) || text(template.script || template.javascript).trim()) {
      adapt('ui-script', template, 'UI 含作者执行逻辑，需要专属 Agent 迁移和逐卡授权；不自动执行'); continue;
    }
    const placement = template.placement ?? 'bottom';
    if (!['top', 'bottom'].includes(placement)) { adapt('ui-placement', template, 'UI 挂载位置需要确认'); continue; }
    if (template.height !== undefined && (!Number.isSafeInteger(template.height) || template.height < 80 || template.height > 2048)) {
      adapt('ui-height', template, 'UI 高度不在宿主开放范围内，需要适配'); continue;
    }
    let compiled;
    try { compiled = compileDisplayTemplate({ html: raw, css: text(first(template, ['css', 'styles'], '')), initialState: variables }); }
    catch { adapt('ui-binding', template, 'UI 含不安全样式、非文本绑定或未支持结构，需要适配'); continue; }
    regex.push({ id: `import-ui-${index}`, scriptName: text(template.name || '角色状态面板'), findRegex: placement === 'top' ? '/^/' : '/$/',
      replaceString: staticUiHtml(compiled), placement: [2], markdownOnly: true, promptOnly: false, disabled: !templateEnabled(template),
      runOnEdit: true, substituteRegex: 0, trimStrings: [],
      ...(compiled.bindings.length ? { cleanRoomUi: staticFallbackMetadata(`import-ui-${index}`) } : {}) });
    const rule = regex.at(-1);
    if (!compiled.bindings.length && topSources.has(template)) topRuleSources.set(rule, topSources.get(template));
    if (templateEnabled(template)) {
      const metadata = surfaceBinding(`import-ui-${index}`, compiled);
      if (compiled.bindings.length) metadata.staticFallbackRuleId = `import-ui-${index}`;
      const surface = addSurface(template, compiled, rule.id, rule.scriptName, 'inline_card', metadata);
      if (surface) surfaceTemplates.set(surface, Object.freeze({ template, rule }));
    }
  }
  for (const [index, entry] of collect(['custom_ui', 'custom_ui_surfaces']).flatMap(rows).entries()) {
    if (!object(entry)) { adapt('custom-ui-structure', entry, '界面声明需要对象结构'); continue; }
    if (entry.enabled === false || entry.disabled === true) continue;
    const id = entry.id ?? `import-custom-ui-${index}`, kind = entry.kind;
    if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id) || !surfaceKinds.includes(kind) ||
      entry.height !== undefined && (!Number.isSafeInteger(entry.height) || entry.height < 80 || entry.height > 2048)) {
      adapt('custom-ui-structure', entry, '界面类型、ID 或高度无法直接映射'); continue;
    }
    if (Object.keys(entry).some(key => !surfaceFields.includes(key))) {
      adapt('custom-ui-fields', entry, '界面含未开放字段或能力声明，需专属 Agent / 逐卡授权确认'); continue;
    }
    if (entry.actions !== undefined && (!Array.isArray(entry.actions) || entry.actions.length)) {
      adapt('custom-ui-capability', entry, '界面引用动作能力，需要宿主声明和逐卡授权；不自动注册'); continue;
    }
    const metadata = prior?.uiBindings?.find(binding => binding.surfaceId === id);
    let generated = false;
    try { generated = !!metadata && entry.script === createDisplayBindingScript(metadata.bindings); } catch { /* Invalid imported metadata is never authority. */ }
    if (text(entry.script).trim() && !generated) {
      adapt('custom-ui-script', entry, '作者脚本需专属 Agent 审核与能力门确认；不自动执行'); continue;
    }
    if (['html', 'css', 'script', 'title'].some(key => entry[key] !== undefined && typeof entry[key] !== 'string')) {
      adapt('custom-ui-structure', entry, '界面文本字段类型无效'); continue;
    }
    try {
      const compiled = compileDisplayTemplate({ html: entry.html ?? '', css: entry.css ?? '', initialState: variables });
      if (generated) compiled.bindings = clone(metadata.bindings);
      addSurface(entry, compiled, id, entry.title?.trim() || '角色界面', kind, generated ? clone(metadata) : undefined);
    } catch { adapt('custom-ui-unsafe', entry, '界面含执行标记、危险资源或非法绑定，需安全适配'); }
  }
  const scripts = [];
  // Only the canonical setting on this character supersedes its old fields.
  // A separate package extension or a field on the envelope is another source.
  const settings = collect(['tavern_helper']).map(value => {
    if (Array.isArray(value) && value.some(pair => !Array.isArray(pair))) {
      adapt('custom-script', value, '角色设置列表中有非键值对的条目，已保留原声明');
      value = value.filter(Array.isArray);
    }
    return helperCharacterSettings({ tavern_helper: value });
  });
  const extensions = source.extensions ?? {};
  const legacy = !Object.hasOwn(extensions, 'tavern_helper') && helperCharacterSettings(extensions);
  if (legacy?.scripts) settings.push(legacy);
  for (const group of settings) {
    for (const { entry, script, enabled, folder } of helperScriptEntries(rows(group.scripts))) {
      const implicit = entry?.type === undefined && (folder || group === legacy);
      if (!object(script) || typeof script.content !== 'string' || !implicit && entry.type !== 'script') {
        adapt('custom-script', entry, '原脚本条目不是目标脚本结构，需要确认执行格式');
        continue;
      }
      const wrapper = entry === script ? { type: 'script', value: clone(script) } : { ...clone(entry), type: 'script' };
      if (!enabled) wrapper.enabled = false;
      scripts.push(wrapper);
    }
  }
  const scriptRows = value => typeof value === 'string' ? [{ content: value }] : rows(value);
  for (const [index, rule] of collect(['dice_rules', 'macros', 'scripts', 'macro_scripts']).flatMap(scriptRows).entries()) {
    const script = [undefined, 'dice', 'roll'].includes(rule.type ?? rule.kind) && !rule.content && !rule.script ? diceScript(rule, index) : null;
    if (script) scripts.push(script);
    else adapt('custom-script', rule, '自定义脚本或宏需要确认事件、作用域和变量 API；原片段已保留');
  }
  if (Object.keys(variables).length && !data.character_book?.entries.some(entry => entry.comment === '[InitVar]变量初始化')) {
    data.character_book ??= { entries: [] };
    const id = 1 + data.character_book.entries.reduce((maximum, entry) => Math.max(maximum, Number.isSafeInteger(entry.id) ? entry.id : -1), -1);
    data.character_book.entries.push({ id, keys: [], secondary_keys: [], content: JSON.stringify(variables, null, 2),
      comment: '[InitVar]变量初始化', enabled: false, constant: false, selective: false, insertion_order: 0, position: 'before_char', extensions: {} });
  }
  data.extensions = { regex_scripts: regex, tavern_helper: { scripts }, custom_ui: clone(mappedCustomUiSurfaces), clean_room_mapping: {
    contract: 'clean-room-card-mapping/v1', mvu: { stat_data: clone(variables), definitions: clone(definitions) },
    uiBindings, audit: clone(audit),
    runtimeRequirements: [...new Set([...(prior?.runtimeRequirements ?? []).filter(value => value !== 'tavern_helper'),
      ...(scripts.length ? ['tavern_helper'] : []), ...(uiBindings.some(item => item.bindings.length) ? ['public_state_channel'] : []), ...(Object.keys(variables).length ? ['mvu'] : [])])].sort(),
  } };
  if (parsed.sourceCard) {
    data.extensions.embedded_character = clone(source.extensions.embedded_character);
    data.extensions.initialVariableState = clone(source.extensions.initialVariableState);
    if (source.extensions.embedded_opening_states)
      data.extensions.embedded_opening_states = clone(source.extensions.embedded_opening_states);
  }
  assertCredentialFree(data);
  return { card: { spec: `chara_card_${targetVersion}`, spec_version: targetVersion === 'v3' ? '3.0' : '2.0', data },
    ...(local ? { originalWorldbook: local, worldbookIdSupplied: local.entries.map(row => row.id != null) } : {}),
    ...(parsed.assets && { assets: parsed.assets }),
    cover: parsed.cover,
    ...(includeUnmappedOriginal !== false && { unmappedOriginal: retainOriginalCard(parsed.sourceCard ?? original, parsed.extraPayloads) }),
    agentAdaptationItems, audit, mappedCustomUiSurfaces };
}
