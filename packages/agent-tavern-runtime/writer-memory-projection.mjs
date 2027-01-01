// SPDX-License-Identifier: AGPL-3.0
import { estimateWorldBookTokens as estimate } from './vendor/dsh-worldbook-budget.mjs';
import { assertSettingContext } from './setting-injection.mjs';
import { MEMORY_READ_TOOL } from './memory-tools.mjs';
import { SEARCH_HISTORY_TOOL } from './history-search-tool.mjs';
import { hasNarrativeQuote, quotedHistoryRange, recalledDiaryHit } from './memory.mjs';
import { historyActivityViews, historyStateActivity } from './writer-state-projection.mjs';
import { directoryLiteralRanges } from './tool-result-pruner.mjs';
import { bindDirectoryPreview, rebindDirectoryPreview, moveDirectoryPreview } from './writer-image-projection.mjs';

const labels = new Set(['fact', 'heard', 'guess', 'plan', 'context']);
const bindings = new WeakMap();
const directoryNotes = new WeakMap();

function compactRow(row) {
  const parts = row?.sourceLabels;
  if (typeof row?.text !== 'string' || !row.text || !Array.isArray(parts) || !parts.length) return row;
  let offset = 0;
  for (const part of parts) {
    if (!labels.has(part?.label) || typeof part.text !== 'string' || !row.text.startsWith(part.text, offset)) return row;
    offset += part.text.length;
  }
  if (offset !== row.text.length) return row;
  const { text, ...rest } = row;
  return rest;
}

// Both native layouts keep the fields before memory; only opening and recentTurns move out.
function nativePrefix(tail, field) {
  const fields = {};
  for (const key of Object.keys(tail)) {
    if (key === field) break;
    fields[key] = tail[key];
  }
  return JSON.stringify(fields).slice(0, -1) + ',"' + field + '":';
}

// Only shorten the automatic preview. The original page remains authoritative
// for pagination, receipts, explicit reads and access checks.
function directoryChange(request, message, { prefix, page, clips, visibleExchange }) {
  if (!prefix || !message.content.startsWith(prefix)) return;
  const original = JSON.stringify(page);
  if (!message.content.startsWith(original, prefix.length)) return;
  const { recent } = visibleExchange(request);
  const summaries = new Map(), notes = [];
  let embedded;
  for (const { item, sourceId, index, quote, complete, playerPair } of clips) {
    let { player, reply } = recent(sourceId);
    const inline = reply === undefined && !!message.nativeWriterTail;
    if (inline) {
      // Without prefix caching the host keeps the same pairs inside its JSON tail.
      embedded ??= JSON.parse(message.content).recentTurns ?? [];
      if (embedded.length === request.contextSelection.historyRetained) {
        const turn = embedded[index - request.contextSelection.historyOmitted];
        player = turn?.input;
        reply = turn?.text;
      }
    }
    if (playerPair ? !playerPair(player, reply) : !hasNarrativeQuote(reply, quote)) continue;
    if (complete) {
      notes.push({ sourceId, reply, inline, source: { id: item.id, answer: index + 1, quote } });
      continue;
    }
    const answer = '第' + (index + 1) + (playerPair ? '轮玩家' : '答');
    const value = JSON.stringify(item.summary), bytes = Buffer.byteLength(value);
    // The provider receives this JSON inside a message string, escaped again.
    // A strict estimate decrease also covers rounding across neighbouring rows.
    const wire = JSON.stringify(value), tokens = estimate(wire);
    const citation = answer + '原话：' + quote;
    const source = answer + (playerPair ? '输入可查。' : '解读，原话可查。');
    for (const summary of [citation, source]) {
      if (summary.length > bytes) continue;
      const encoded = JSON.stringify(summary);
      if (Buffer.byteLength(encoded) > bytes || estimate(JSON.stringify(encoded)) >= tokens) continue;
      summaries.set(item, summary);
      break;
    }
  }
  if (!summaries.size && !notes.length) return;
  const items = page.items.map(item => summaries.has(item) ? { ...item, summary: summaries.get(item) } : item);
  const projected = { ...page, items };
  return { prefix, original, replacement: JSON.stringify(projected), projected, notes };
}

// The final transport may no longer show the answer that qualified a note.
// Bind to the actual host slot, never to a matching string on a different page.
export function writerDirectoryNotes(request, recent) {
  const basis = directoryNotes.get(request.contextSelection);
  if (!basis) return;
  const { slot, role, content, start, end, page, notes } = basis;
  const message = request.messages[slot];
  if (message?.role !== role || !message.content.startsWith(content)) return;
  const sources = [];
  for (const { sourceId, reply, inline, source } of notes) {
    if (inline || recent(sourceId).reply === reply) sources.push(source);
  }
  if (!sources.length) return;
  return { message, sources, render: interpretations => message.content.slice(0, start)
    + JSON.stringify({ ...page, interpretations }) + message.content.slice(end) };
}

function memoryMessage({ messages, continuation }, legacy) {
  return legacy ? messages.find(row => row.kind === 'writer-context' && row.role === 'system')
    : messages.findLast((row, i) => row.role === 'user' && !row.worldbookEntryId && !row.worldbookEntryIds &&
      (!continuation || i < messages.length - 2));
}

// Before image projection, locate only the host's own serialized directory.
export function bindWriterDirectoryPreview(request, tail, legacy, images) {
  const message = memoryMessage(request, legacy);
  const prefix = legacy ? legacy.directoryPrefix : nativePrefix(tail, 'memoryDirectory');
  const page = tail.memoryDirectory;
  if (prefix && message?.content.startsWith(prefix + JSON.stringify(page)))
    bindDirectoryPreview(request.contextSelection, message, prefix, page, updated => directoryLiteralRanges(updated, images));
}

// Keep provenance outside the public request. Bind before plugins or live tool messages can add user rows.
export function bindWriterMemory(request, tail, legacy, lookupContext, previews) {
  const { memory } = tail;
  const records = memory?.items?.length || memory?.truncated && tail.memoryDirectory;
  if (!records && !previews) return;
  const message = memoryMessage(request, legacy);
  if (!message) return;
  const prefix = records && (legacy ? legacy.prefix : nativePrefix(tail, 'memory'));
  const directory = previews && { ...previews, page: tail.memoryDirectory,
    prefix: legacy ? legacy.directoryPrefix : nativePrefix(tail, 'memoryDirectory') };
  // Earlier image or template transformations can move the boundary. Never search for another occurrence.
  const valid = prefix && message.content.startsWith(prefix);
  if (valid || directory) bindings.set(request, { message, memory: valid ? memory : undefined, prefix, lookupContext, directory });
}

// The interrupted packet is cloned before plugin insertion. Rebind by position, never by text.
export function copyWriterMemory(source, target, fresh = source) {
  rebindDirectoryPreview(source, target, fresh);
  const binding = bindings.get(source);
  if (!binding) return;
  const message = target.messages[source.messages.indexOf(binding.message)];
  bindings.set(target, { ...binding, message, lookupContext: bindings.get(fresh)?.lookupContext });
}

// Point reads keep their full receipt on disk. Only an exact, bound memory
// projection can stand in for it, never a title, directory or equal prose.
export function suppliedMemoryRecords(request) {
  const binding = bindings.get(request);
  if (!binding?.memory) return;
  const { message, memory, prefix } = binding;
  if (request.messages.includes(message) && message.content.startsWith(prefix) &&
      message.content.startsWith(JSON.stringify(memory), prefix.length))
    return new Map(memory.items.map(row => [row.id, row]));
}

// Compute once for the final selection, not for every window trial. Keep only
// the verified changes in the private binding, never a session on a replay.
export function bindRecalledActivity(request, { session, pack, memoryCycle, memory }) {
  const records = suppliedMemoryRecords(request);
  if (!records?.size) return;
  // Preview reconstructs a scoped archive instead of opening a live writer.
  const cycle = memoryCycle === undefined ? memory?.archiveFor?.(session.sessionId).perspective?.().cycle : memoryCycle;
  const compare = historyStateActivity(session, pack, cycle);
  if (!compare) return;
  const hits = [];
  let room = 0;
  for (const item of records.values()) {
    const hit = recalledDiaryHit(item, session, request.contextSelection.historyOmitted, cycle);
    if (!hit) continue;
    hits.push(hit);
    room += estimate(item.text);
  }
  if (!hits.length) return;
  bindings.get(request).activity = compare(hits, room);
}

// After selection, an off-page neighbour can be worth looking up even when
// neither full record fitted. The hint must not count as a delivered record.
export function offerEpisodeRead(request, pair, directory, price, ceiling, fragments, { session, memoryCycle }) {
  const binding = bindings.get(request);
  if (!binding?.memory || !request.tools[MEMORY_READ_TOOL]) return;
  const { memory, message, prefix, lookupContext } = binding;
  const missing = pair.filter(item => !memory.items.includes(item));
  if (missing.every(item => directory.items.some(row => row.id === item.id))) return;
  const original = JSON.stringify(memory);
  if (!request.messages.includes(message) || !message.content.startsWith(prefix + original)) return;
  const relatedSources = { ids: missing.map(item => item.id),
    ...(missing.length === 1 && (pair[0] === missing[0] ? { before: pair[1].id } : { after: pair[0].id })),
    note: '相邻两答中未展开的原话，可按 ids 点读核对。' };
  const trial = updated => {
    const content = prefix + JSON.stringify(updated) + message.content.slice(prefix.length + original.length);
    const messages = request.messages.map(row => row === message ? { ...row, content } : row);
    const total = price({ ...request, messages });
    if (fragments?.length) messages.push(...fragments.map(({ role, content }) => ({ role, content })));
    const reserved = fragments?.length ? price({ ...request, messages }) : total;
    return { updated, content, total, reserved };
  };
  let candidate = trial({ ...memory, relatedSources });
  if (candidate.reserved > ceiling && missing.length === 2 && request.tools[SEARCH_HISTORY_TOOL]) {
    const relatedHistory = quotedHistoryRange(pair, memory.items, session, request.contextSelection.historyOmitted, memoryCycle);
    if (relatedHistory) candidate = trial({ ...memory, relatedHistory });
  }
  // Reject a known oversize batch. The tool still checks the full live packet.
  const { updated, content, total, reserved } = candidate;
  if (reserved > ceiling || reserved + estimate(JSON.stringify(missing)) > request.contextWindow) return;
  binding.memory = updated;
  replaceContent(request, message, content);
  assertSettingContext(request);
  if (lookupContext && !request.settingContext) lookupContext.inputTokens = total - (request.generation?.maxOutputTokens ?? 0);
  return missing;
}

function replaceContent(request, message, content, menu) {
  moveDirectoryPreview(request.contextSelection, message, content, menu);
  const cache = request.cache;
  cache.dynamicBytes += Buffer.byteLength(content) - Buffer.byteLength(message.content);
  cache.staticShare = cache.staticPrefixBytes / (cache.staticPrefixBytes + cache.dynamicBytes);
  message.content = content;
}

export function compactMemoryContent(memory, original, activity) {
  if (Object.hasOwn(memory, 'sourceGuide')) return;
  const items = memory.items.map(compactRow);
  if (items.every((row, i) => row === memory.items[i])) return;
  const compact = { ...memory, items, sourceGuide: '无 text 时按顺序拼接本条 sourceLabels[].text 读原文，保留各段来源与确定程度。' };
  original ??= JSON.stringify(memory);
  const note = '按日记的sourceFloor查本支该答结算。changedByFloor列变动键，[]仅指状态未变，未列未知。numericShiftByFloor只标当时同键数值升降。勿推断原因、身份或知情，不补做；现状看authoritativeState。';
  for (const view of historyActivityViews(activity, note)) {
    const annotated = JSON.stringify({ ...compact, ...view });
    // Charge both the JSON body and its escaped representation on the wire.
    if (Buffer.byteLength(annotated) < Buffer.byteLength(original) && estimate(annotated) < estimate(original)) {
      const wire = JSON.stringify(annotated), prior = JSON.stringify(original);
      if (Buffer.byteLength(wire) < Buffer.byteLength(prior) && estimate(wire) < estimate(prior))
        return { original, replacement: annotated };
    }
  }
  const replacement = JSON.stringify(compact);
  if (Buffer.byteLength(replacement) < Buffer.byteLength(original) && estimate(replacement) < estimate(original))
    return { original, replacement };
}

export function projectWriterMemory(request, bindReview) {
  const binding = bindings.get(request);
  if (!binding) return request;
  bindings.delete(request);
  const { message, memory, prefix, lookupContext, directory } = binding;
  if (!message || !request.messages.includes(message)) return request;
  // Apply the later field first: the memory projection can change its prefix.
  let { content } = message;
  const compact = memory && compactMemoryContent(memory, undefined, binding.activity);
  const menu = directory && directoryChange(request, message, directory);
  for (const change of [menu, compact && { prefix, ...compact }]) {
    if (!change || !content.startsWith(change.prefix) || !content.startsWith(change.original, change.prefix.length)) continue;
    content = change.prefix + change.replacement + content.slice(change.prefix.length + change.original.length);
  }
  if (menu && menu.notes.length) {
    // Compacting the preceding memory can move the directory, but its
    // original suffix is still intact. Retain the exact host-owned span.
    const suffix = message.content.length - menu.prefix.length - menu.original.length;
    const end = content.length - suffix;
    directoryNotes.set(request.contextSelection, { slot: request.messages.indexOf(message), role: message.role,
      content, start: end - menu.replacement.length, end, page: menu.projected, notes: menu.notes });
  }
  if (memory?.items.length) bindReview?.(request, message, memory, prefix, compact);
  if (message.content === content) return request;
  replaceContent(request, message, content, menu);
  assertSettingContext(request);
  if (lookupContext && !request.settingContext) {
    const tools = Object.entries(request.tools).map(([name, tool]) => ({ type: 'function',
      function: { name, description: tool.description, parameters: tool.parameters } }));
    lookupContext.inputTokens = estimate(JSON.stringify(request.messages)) + estimate(JSON.stringify(tools));
  }
  return request;
}
