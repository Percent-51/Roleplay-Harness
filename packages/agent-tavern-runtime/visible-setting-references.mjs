import { expandHostMacros } from '../compatibility/st-compat/display-host-macros.mjs';
import { staticWorldbookEntry } from './prompt-material.mjs';

// Receipt tracking wraps execute, but preserves the frozen schema by identity.
// A serialized tool declaration cannot supply the reader or its revision fence.
const readers = new WeakMap();
export function bindSettingReferenceReader(schema, reader) {
  readers.set(schema, reader);
}

// The title must already be present verbatim. A fragment of an identifier or
// a longer Latin word is not a reference. Do not segment or translate CJK.
const word = /[\p{Script=Latin}\p{N}_]/u;
function mentions(text, title) {
  let at = text.indexOf(title);
  while (at >= 0) {
    if (!(word.test(title[0]) && word.test(text[at - 1] ?? '')) &&
        !(word.test(title.at(-1)) && word.test(text[at + title.length] ?? ''))) return true;
    at = text.indexOf(title, at + 1);
  }
  return false;
}

const plain = text => typeof text === 'string' && text.trim() && !/[<>]|\{\{|\}\}|\x60{3}/u.test(text);
// A title is an address, not a request to render a character. Classify with
// the host's identity grammar, then return the same source as an ID lookup.
function plainForLookup(source) {
  return plain(source) || typeof source === 'string' &&
    plain(expandHostMacros(source, { user: '·', char: '·', persona: '·' }));
}

function eligible(row, readableEntry, accepts = plain) {
  const source = row.content ?? row.text;
  if (row.hidden || row.is_hidden || row.extensions?.hidden || row.extensions?.is_hidden || row.contextRole === 'actor' ||
      !staticWorldbookEntry(row) || !accepts(source)) return false;
  const visible = readableEntry(row.id);
  return visible && visible.text === source && visible.contextRole !== 'actor';
}

// Index the full author's book, never a permission-filtered subset. An inaccessible
// twin still makes a name ambiguous. Only the immutable source index is reusable.
const indices = new WeakMap();
const titleKey = title => title.trim().normalize('NFKC').toLowerCase();
function originalTitles(entries, field) {
  const cached = indices.get(entries);
  if (cached?.field === field) return cached.titles;
  const titles = new Map();
  for (const row of entries) {
    const name = row[field];
    if (typeof name !== 'string' || !name.trim()) continue;
    const key = titleKey(name);
    titles.set(key, titles.has(key) ? null : row);
  }
  if (Object.isFrozen(entries) && entries.every(Object.isFrozen)) indices.set(entries, { field, titles });
  return titles;
}

export function resolveSettingTitle(pack, title, readableEntry) {
  if (!plain(title)) return;
  const originals = pack.stCompatibility?.worldbook.entries;
  const field = originals ? 'comment' : 'title';
  const row = originalTitles(originals ?? pack.worldbook, field).get(titleKey(title));
  // Normalization only detects collisions. It never selects a near match.
  if (row?.[field] === title && eligible(row, readableEntry, plainForLookup) && readableEntry(row.id).title === title) return row.id;
}

export function actionReadHint(schema, packet, recent) {
  const reader = readers.get(schema);
  const hint = reader?.actionReference?.(packet, recent);
  if (!hint || reader.supplied(hint.id)) return;
  const entry = reader.readableEntry(hint.id);
  if (resolveSettingTitle(reader.pack, entry.title, reader.readableEntry) !== hint.id) return;
  reader.check();
  return '本支旧话可对照：' + JSON.stringify(hint) +
    '。若影响眼前决定，可按 id 用 agent_tavern_read_setting 核原文。按本支时点和更正核实条件，不把人言或预案当成已发生。';
}

function references(messages, reader) {
  const delivered = new Map();
  for (const m of messages) {
    if (m.kind === 'worldbook' && m.source === 'author-rule' && m.role === 'system' && m.worldbookEntryId && !m.worldbookEntryIds)
      delivered.set(m.worldbookEntryId, m.content);
  }
  if (!delivered.size) return [];
  const sources = [], titles = originalTitles(reader.book.entries, 'comment');
  for (const row of reader.book.entries) {
    if (delivered.get(row.id) === row.content && reader.supplied(row.id) && eligible(row, reader.readableEntry)) sources.push(row.content);
  }
  const result = [];
  for (const row of titles.values()) {
    if (!row || reader.supplied(row.id) || delivered.has(row.id)) continue;
    const title = row.comment;
    if (!plain(title) || !sources.some(text => mentions(text, title))) continue;
    if (!eligible(row, reader.readableEntry) || reader.readableEntry(row.id).title !== title) continue;
    result.push({ id: row.id, title });
  }
  return result;
}

/** Optional first-frame experiment, after normal projection and before transport. */
export async function withVisibleSettingReferences(packet, handlers, writerCapacity) {
  if (packet.callContext.toolRound !== 0 || packet.continuation || packet.toolChoice === 'none' || !writerCapacity ||
      !packet.tools?.length) return packet;
  let reader;
  for (const tool of packet.tools) {
    reader = readers.get(handlers?.[tool.function?.name]?.parameters);
    if (reader) break;
  }
  if (!reader?.titleReferences) return packet;
  reader.check();
  const items = references(packet.messages, reader);
  if (!items.length) return packet;
  const capacity = await writerCapacity(packet);
  packet.signal?.throwIfAborted();
  reader.check();
  const reserve = capacity?.outputTokens ?? capacity?.maxAutoOutputTokens;
  if (!Number.isSafeInteger(capacity?.contextWindow) || !Number.isSafeInteger(reserve) || reserve <= 0) return packet;
  const content = JSON.stringify({ settingReferences: items });
  const messages = [...packet.messages, { role: 'system', content }];
  if (!(capacity.inputTokens(messages) + reserve <= capacity.contextWindow)) return packet;
  if (!packet.cache) return { ...packet, messages };
  const { staticPrefixBytes, dynamicBytes } = packet.cache;
  const updatedBytes = dynamicBytes + Buffer.byteLength(content);
  return { ...packet, messages, cache: { ...packet.cache, dynamicBytes: updatedBytes,
    staticShare: staticPrefixBytes / (staticPrefixBytes + updatedBytes) } };
}
