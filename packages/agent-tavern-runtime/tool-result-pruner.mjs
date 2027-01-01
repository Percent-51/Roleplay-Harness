// 参考/复用自：Claude Code microcompact 边界缓存策略与 OpenAI Codex CLI 入前截断思路（Apache-2.0 概念参考，零外部代码拷贝）；自写理由：适配 AT/LW 回合内工具循环、存档快照与句柄恢复契约。
// 设计同时参考 ElecKoi contributors（AGPL-3.0）的
// packages/client/features/dsh-client-roleplay/src/host/roleplay-tool-result-pruner.mjs
// 与 tool-result-access.mjs；本实现接入 AT 原有 JSON 存档，不复制上游源码。

import { randomUUID } from 'node:crypto';
import { clone, failure, freeze, object } from './protocol.mjs';
import { MEMORY_DIRECTORY_TOOL, MEMORY_READ_TOOL, memoryDirectoryPrefix } from './memory-tools.mjs';
import { createHistoryReceiptCheck, SEARCH_HISTORY_TOOL } from './history-search-tool.mjs';
import { staticReceiptEntry } from './prompt-material.mjs';
import { estimateWorldBookTokens } from './vendor/dsh-worldbook-budget.mjs';
import { bindDirectoryRead, embeddedImageMarker, writerImageRanges } from './writer-image-projection.mjs';

export const READ_TOOL_RESULT_TOOL = 'agent_tavern_read_tool_result';
export const TOOL_RESULT_PRUNING_MODES = Object.freeze(['off', 'balanced', 'aggressive']);
export const DEFAULT_SINGLE_RESULT_MAX_CHARS = 900;
export const DEFAULT_BATCH_RESULT_MAX_CHARS = 2800;
export const DEFAULT_IN_TURN_EMERGENCY_FOLD_CHARS = 24000;
export const DEFAULT_BOUNDARY_HIGH_WATER_CHARS = 12000;

const SETTING_TOOLS = new Set([
  'agent_tavern_read_setting',
  'agent_tavern_search_settings',
  'agent_tavern_list_settings',
  'agent_tavern_grep_settings',
]);

const DEDUPABLE_READ_TOOLS = new Set([
  ...SETTING_TOOLS,
  SEARCH_HISTORY_TOOL,
  MEMORY_READ_TOOL,
  MEMORY_DIRECTORY_TOOL,
]);
const PRUNABLE_TOOL_NAMES = new Set([...DEDUPABLE_READ_TOOLS, READ_TOOL_RESULT_TOOL]);

// The save validator already visits every original. Lookups use the validated revision, not mutable UI copies.
const savedToolIndexes = new WeakMap();
export function registerToolResultIndex(session, byId, byCall, originOf) {
  savedToolIndexes.set(session.turns, { byId, byCall, ...(originOf && { owner: session, originOf }) });
}
export function inheritToolResultIndex(source, detached) {
  const index = savedToolIndexes.get(source.turns);
  if (index) registerToolResultIndex(detached, index.byId, index.byCall);
}

// A current lookup can identify one side of an exchange. Standalone
// commands and detached copies have no such binding, even for identical text.
export function indexedHistoryTurn(session, hit) {
  const index = savedToolIndexes.get(session.turns);
  if (index?.owner !== session) return;
  const player = hit.role === 'user' && hit.messageId.startsWith('user-');
  if (!player && hit.role !== 'assistant') return;
  const origin = index.originOf(player ? hit.messageId.slice(5) : hit.messageId);
  if (!origin || origin.floor !== hit.floor + Number(player) || (player && origin.turn.triggerOnly)) return;
  if (hit.text === (player ? origin.turn.input : origin.turn.text)) return origin;
}

/** Capture and check exactly the same set of entries, including linked directory cards. */
export function settingResultIds(row) {
  return referencedIds(row, false);
}

function referencedIds(row, live) {
  if (!SETTING_TOOLS.has(row.name)) return [];
  const ids = new Set(), value = JSON.parse(row.content);
  const missing = new Set();
  for (const item of [value, ...(value?.items ?? [])]) {
    // A live negative lookup only echoes the requested ID. Never exempt a
    // payload, related reference, or an old receipt from the resolver.
    if (live && row.name === 'agent_tavern_read_setting' && item !== value && item?.notFound === true &&
        item.source === 'author-setting' && Object.keys(item).length === 3 &&
        Array.isArray(row.input?.ids) && row.input.ids.includes(item.id)) {
      missing.add(item.id);
      continue;
    }
    if (item?.id) ids.add(item.id);
    for (const link of item?.relatedCatalog ?? []) ids.add(link.id);
  }
  if (row.name === 'agent_tavern_read_setting') {
    if (row.input?.id) ids.add(row.input.id);
    if (Array.isArray(row.input?.ids)) for (const id of row.input.ids) if (!missing.has(id)) ids.add(id);
  }
  return [...ids];
}

/** Both prompt projection and page reads use the same decision for each original receipt. */
export function createToolResultAccess(session, resolveLoreId, allowsMemory, currentResults = [], rejectedEntries) {
  let index = savedToolIndexes.get(session.turns);
  // Even a shallow copy with identical turns can have different standalone messages.
  const allowsHistory = createHistoryReceiptCheck(session, index?.owner === session ? index.originOf : undefined);
  const lookup = (id, active) => {
    if (!index) {
      // Direct callers can also pass plain, non-store snapshots. Index only when asked to follow an ID.
      index = { byId: new Map(), byCall: new Map() };
      for (const turn of session.turns ?? []) for (const row of turn.toolResults ?? []) {
        const receipt = { row, cardVersion: turn.cardVersion };
        index.byId.set(row.id, receipt);
        if (!index.byCall.has(row.toolCallId)) index.byCall.set(row.toolCallId, receipt);
      }
    }
    // Receipt IDs are durable. A provider's call ID is only an alias and can recur on the next floor.
    const saved = index.byId.get(id);
    if (saved) return saved;
    if (active) {
      const matches = value => value.id === id || value.toolCallId === id;
      const row = currentResults.find(matches) ?? active.find(matches);
      if (row) return { row, active };
    }
    return index.byCall.get(id);
  };
  const project = ({ row, cardVersion, active, history, images } = {}, visiting = new Set()) => {
    if (!row) return;
    if (row.name === SEARCH_HISTORY_TOOL) return allowsHistory(row, history?.checkHits) ? row : undefined;
    if (row.name === MEMORY_READ_TOOL) return allowsMemory?.(row, history?.onRewrite) ? row : undefined;
    if (row.name === MEMORY_DIRECTORY_TOOL) {
      let located = true;
      const onDirectory = (page, fields) => {
        if (!images) return history?.onRewrite();
        if (JSON.stringify(page) !== row.content) { located = false; return; }
        images.literals = directoryLiteralRanges(page, fields);
        images.ranges = directoryImageRanges(page, fields, row.content, images.literals);
      };
      return allowsMemory?.(row, history?.onRewrite, onDirectory) && located ? row : undefined;
    }
    if (row.name !== READ_TOOL_RESULT_TOOL && (!resolveLoreId || !SETTING_TOOLS.has(row.name))) return row;
    // A page can contain arbitrary JSON fragments, even of another page. Recheck the
    // original: a source floor can change and a memory overlay can be withdrawn.
    // A saved page still belongs to its own original, never a new same-numbered call.
    if (active === undefined && cardVersion === undefined && currentResults.includes(row)) active = currentResults;
    let projected = row;
    if (row.name === READ_TOOL_RESULT_TOOL) {
      if (visiting.has(row)) return;
      visiting.add(row);
      const value = JSON.parse(row.content);
      if (value?.isError !== true) {
        const source = lookup(value?.id ?? row.input?.id, active);
        const original = source && project({ ...source, history, images }, visiting);
        if (!original) return;
        if (images) {
          if (original.name !== READ_TOOL_RESULT_TOOL && !images.ranges) {
            const ranges = writerImageRanges(original.content);
            if (ranges.length) images.ranges = ranges;
          }
          // Empty ranges still mean an image-bearing source: this parent may
          // have been shortened after a child in the same batch ran.
          if (images.ranges) {
            images.ranges = mapPageImages(images.ranges, original, value, row.content);
            if (!images.ranges) return;
            if (images.literals?.length) images.literals = quotedRanges(value, 'content',
              imageIntersections(images.literals, value.offset, value.offset + characterCount(value.content)));
          }
        }
        if (original.currentLoreIds) projected = { ...row, sourceCardVersion: original.sourceCardVersion, currentLoreIds: original.currentLoreIds };
      }
    } else {
      // A live lookup belongs to this writer snapshot. Never infer the version
      // of an unversioned saved receipt from the current book after a sync.
      const live = active !== undefined;
      const version = live ? session.packVersion : cardVersion;
      const ids = referencedIds(row, live).map(id => [id, resolveLoreId(id, version)]);
      if (ids.some(([, current]) => current === undefined)) projected = undefined;
      else if (ids.length && cardVersion !== undefined && cardVersion !== session.packVersion)
        projected = { ...row, sourceCardVersion: cardVersion, currentLoreIds: Object.fromEntries(ids) };
      else if (history && rejectedEntries?.size && ids.some(([, id]) => rejectedEntries.has(id))) {
        // Recheck the original even for a page of a page. A related title
        // alone is not a body, and a live request may still read the source.
        const value = JSON.parse(row.content);
        const parts = value.items ?? [value];
        const single = !value.items && row.name === 'agent_tavern_read_setting' ? row.input?.id : undefined;
        const keep = parts.filter(item => !rejectedEntries.has(item.id ?? single) || !(item.text || item.snippet));
        if (keep.length !== parts.length) {
          if (visiting.size || !keep.length) history.onRewrite();
          else {
            // Offsets refer to the saved batch, never to the smaller view.
            const { id, toolCallId, name } = row;
            projected = readIndex({ id, toolCallId, name }, characterCount(row.content), { status: 'ok', items: keep });
          }
        }
      }
    }
    return projected;
  };
  return { project, get(id, transient, batch, images) {
    const source = lookup(id, batch ?? (transient ? [transient] : []));
    return source && project({ ...source, images });
  } };
}

function characterCount(text) {
  let length = 0;
  for (const char of text) length++;
  return length;
}

// Half-open code-point intervals in the child, not positions in the model's
// replacement text. Only the original data URI establishes these intervals.
function imageIntersections(ranges, offset, end) {
  const result = [];
  if (end <= offset) return result;
  for (const [start, stop] of ranges) {
    if (start >= end) break;
    if (stop > offset) result.push([Math.max(start, offset) - offset, Math.min(stop, end) - offset]);
  }
  return result;
}

// Map the original field's code points to its own JSON slot, including any
// escapes before the URI. An equal string in another item is not that slot.
function* directoryFields(page, images) {
  const slots = settingReceiptSlots(page);
  for (const { index, fields } of images) {
    const item = page.items[index];
    if (!item) continue; // whole rows may have been removed by the page budget
    let position = slots[index].offset + 1;
    for (const [key, value] of Object.entries(item)) {
      position += characterCount(JSON.stringify(key)) + 1;
      const field = fields.find(row => row.key === key);
      const length = characterCount(JSON.stringify(value));
      if (field) yield { field, value, position, length };
      position += length + 1;
    }
  }
}

// Only the end of this exact JSON field was truncated. Its last ASCII
// token has the same length after other images on the page are replaced.
export function directoryLiteralRanges(page, images) {
  const spans = [];
  if (!images?.some(row => row.fields.some(field => field.literal))) return spans;
  for (const { field, position, length } of directoryFields(page, images)) {
    if (!field.literal) continue;
    const end = position + length - 1;
    spans.push([end - field.literal, end]);
  }
  return spans;
}

function directoryImageRanges(page, images, content, literals = directoryLiteralRanges(page, images)) {
  const ranges = writerImageRanges(content).filter(([start, stop]) =>
    !literals.some(([from, to]) => from === start && to === stop));
  for (const { field, value, position } of directoryFields(page, images)) {
    const points = Array.from(value);
    for (const [start, end] of field.ranges) {
      const offset = position + characterCount(JSON.stringify(points.slice(0, start).join(''))) - 1;
      if (!ranges.some(([from, to]) => from <= offset && to >= offset + end - start))
        ranges.push([offset, offset + end - start]);
    }
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}

// A page of a page addresses the entire serialized envelope. Map each
// authorized interval through the exact JSON quoting of its content field.
function mapPageImages(ranges, parent, page, json) {
  if (page.id !== parent.id || page.toolCallId !== parent.toolCallId || !Number.isSafeInteger(page.offset) ||
      page.offset < 0 || typeof page.content !== 'string' || JSON.stringify(page) !== json) return;
  if (parent.name === READ_TOOL_RESULT_TOOL && page.total_length !== characterCount(parent.content)) return;
  // The parent can hold a large image. Check its slice without making
  // a code-point array of the whole original for every saved child.
  let unit = 0, skip = page.offset;
  for (const point of parent.content) {
    if (!skip) break;
    unit += point.length;
    skip--;
  }
  if (skip || !parent.content.startsWith(page.content, unit)) return;
  const end = page.offset + characterCount(page.content);
  return quotedRanges(page, 'content', imageIntersections(ranges, page.offset, end));
}

function quotedRanges(page, field, parts) {
  if (!parts.length) return parts;
  const images = [];
  let position = field.length + 5;
  for (const key of Object.keys(page)) {
    if (key === field) break;
    position += characterCount(JSON.stringify({ [key]: page[key] })) - 1;
  }
  let previous = 0;
  const chars = Array.from(page[field]);
  for (const [start, stop] of parts) {
    position += characterCount(JSON.stringify(chars.slice(previous, start).join(''))) - 2;
    const next = position + stop - start; // base64 and the URI header need no escaping
    images.push([position, next]);
    position = next;
    previous = stop;
  }
  return images;
}

function historicalRows(session, afterTurnIndex, access, nativeSettingIds, changedHistory, nativeReads) {
  const startIndex = Number.isSafeInteger(afterTurnIndex) && afterTurnIndex >= 0 ? afterTurnIndex + 1 : 0;
  const rows = [];
  const turns = session.turns ?? [];
  // Only past receipts are subject to automatic projection. A read in the
  // current turn and its explicitly requested pages still use the original.
  let addressOnly;
  // A memory page can predate the current source labels even in a book
  // without any author substitutions. It still needs its own read check.
  const history = {
    checkHits(hits, replyIndices) {
      if (changedHistory && hits.some((hit, i) => changedHistory(hit, replyIndices[i]))) addressOnly = true;
    },
    onRewrite() { addressOnly = true; },
  };
  for (let i = startIndex; i < turns.length; i++) {
    const turn = turns[i];
    for (const row of turn.toolResults ?? []) {
      addressOnly = false;
      const images = row.name === READ_TOOL_RESULT_TOOL ? {} : undefined;
      const projected = access ? access.project({ row, cardVersion: turn.cardVersion, history, images }) : row;
      if (!projected) continue;
      if (addressOnly || images?.ranges?.length) {
        const { id, toolCallId, name, content } = projected;
        rows.push(readIndex({ turnId: turn.id, id, toolCallId, name }, characterCount(content), { status: 'ok' }));
        continue;
      }
      // These originals have a separate delivery path. A book that is not in
      // the tool log must not push unrelated pages over its high-water mark.
      if (nativeSettingIds && projected.name === 'agent_tavern_read_setting') {
        if (!projected.currentLoreIds) {
          nativeSettingIds.add(projected.id);
          nativeReads?.push({ turn, receipt: projected, distance: turns.length - i });
        }
      } else rows.push({ turnId: turn.id, ...clone(projected) });
    }
  }
  return rows;
}

export function normalizeToolResultPruningMode(mode = 'balanced') {
  if (mode === undefined || mode === null) return 'balanced';
  if (!TOOL_RESULT_PRUNING_MODES.includes(mode)) {
    throw failure('TOOL_RESULT_INPUT', 'toolResultPruning 须为 off、balanced 或 aggressive');
  }
  return mode;
}

export function canonicalToolReadKey(toolName, input) {
  if (!DEDUPABLE_READ_TOOLS.has(toolName)) return null;
  const sortValue = value => {
    if (Array.isArray(value)) return value.map(sortValue);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortValue(value[key])]));
    }
    return value;
  };
  return `${toolName}:${JSON.stringify(sortValue(input ?? {}))}`;
}

export function settingReadKey(name, input) {
  return SETTING_TOOLS.has(name) ? canonicalToolReadKey(name, input) : null;
}

export function activeTurnToolChars(messages = []) {
  let total = 0;
  for (const msg of messages) {
    if (msg?.role === 'tool' && typeof msg.content === 'string') {
      total += Array.from(msg.content).length;
    }
  }
  return total;
}

/**
 * 判定当前活跃回合内是否允许对旧 role:'tool' 执行折回：
 * - off：永不折回
 * - aggressive：沿用旧激进策略，下一轮调用前立即折回已消费旧回执
 * - balanced（默认）：活跃期严格 Append-Only，绝不中途改写旧 role:'tool'（保 KV 前缀缓存），
 *   仅在单回合累计工具体积突破紧急水位（默认 24,000 字）时才降级折回。
 */
export function shouldFoldActiveTurnTools(messages, {
  mode = 'balanced',
  emergencyThresholdChars = DEFAULT_IN_TURN_EMERGENCY_FOLD_CHARS,
} = {}) {
  const normalized = normalizeToolResultPruningMode(mode);
  if (normalized === 'off') return false;
  if (normalized === 'aggressive') return true;
  return activeTurnToolChars(messages) >= emergencyThresholdChars;
}

/**
 * 入上下文前控体积 + 同活跃窗口已读短路（不修改 currentToolResults 中的完整原文，始终可由 agent_tavern_read_tool_result 完整恢复）。
 */
// Both writer adapters pass the same call arguments to execute and projection.
// Keep transport accounting out of the model's arguments and the source page.
const readProjections = new WeakMap();
// Unknown-window continuations have no delivery view. Keep the exact wire
// copy with the in-turn receipt, never in the save or the next turn.
const pageViews = new WeakMap();
export function projectedToolPage(receipt) {
  return pageViews.get(receipt);
}
export function bindReadProjection(input, limit) {
  const projection = { limit };
  readProjections.set(input, projection);
  return projection;
}
export function trackReadProjection(input, receipt, session, addresses) {
  // Saved IDs always win lookup, even when the current model reuses one as
  // an alias. A saved alias alone does not reserve a new turn's call ID.
  const reused = addresses.has(receipt.toolCallId) || savedToolIndexes.get(session.turns)?.byId.has(receipt.toolCallId) === true;
  addresses.add(receipt.toolCallId);
  addresses.add(receipt.id);
  if (object(input)) {
    const projection = readProjections.get(input) ?? bindReadProjection(input);
    if (projection.imagePage) {
      pageViews.set(receipt, receipt.content);
      receipt.content = JSON.stringify(projection.imagePage.original);
    }
    projection.receipt = receipt;
    projection.reused = reused;
  }
  return reused;
}

// Translate the retained literal spans, not other occurrences of the same
// string, through the substitutions before them and the JSON page envelope.
function projectedLiterals(wire, field, literals, parts, end) {
  const ranges = imageIntersections(literals, 0, end).map(([start, stop]) => {
    let shift = 0;
    for (const [left, right] of parts) {
      if (right > start) break;
      shift += embeddedImageMarker.length - (right - left);
    }
    return [start + shift, stop + shift];
  });
  return quotedRanges(wire, field, ranges);
}

function locateDirectoryRead(projection, content) {
  const { imagePage: page, prior, slot, live } = projection;
  const wire = JSON.parse(content);
  let ranges = [];
  if (page.images && wire.items) ranges = directoryLiteralRanges(wire, page.images);
  else if (page.images && wire.excerpt) {
    const literals = directoryLiteralRanges(page.original, page.images);
    const parts = directoryImageRanges(page.original, page.images, live.content, literals);
    ranges = projectedLiterals(wire, 'excerpt', literals, parts, wire.next_offset);
  } else if (page.literals) {
    ranges = projectedLiterals(wire, 'content', page.literals, page.parts, characterCount(page.original.content));
  }
  bindDirectoryRead(page.selection, prior, slot, live, content, ranges);
}

// The call ID is the provider's label. Expose a different lookup address only
// when that label already belongs to another result in this turn. The engine
// owns durable IDs; standalone writers need only a turn-local address.
export function liveToolReceipt(name, input, toolCallId, content, prior, delivery) {
  const projection = readProjections.get(input);
  const reused = projection?.reused ?? prior.some(row => row.toolCallId === toolCallId || row.id === toolCallId);
  const id = projection?.receipt?.id ?? (reused ? randomUUID() : toolCallId);
  const address = reused ? id : toolCallId;
  if (reused && delivery) delivery.view.address = address;
  const receipt = { id, toolCallId, name, input, content };
  if (projection?.imagePage) {
    receipt.content = projection.receipt?.content ?? JSON.stringify(projection.imagePage.original);
    projection.live = receipt;
    if (projection.imagePage.selection) {
      projection.prior = prior;
      projection.slot = prior.length;
      locateDirectoryRead(projection, content);
    }
  }
  if (name === SEARCH_HISTORY_TOOL) delivery?.onHistoryReceipt?.(projection?.receipt ?? receipt);
  return { receipt, address };
}

export function boundToolResultForContext(options = {}) {
  const projection = readProjections.get(options.input);
  const directory = options.toolName === MEMORY_DIRECTORY_TOOL ? projection?.imagePage : undefined;
  const result = boundResult(options, projection?.limit, directory);
  if (result.bounded && directory?.selection && projection.live) locateDirectoryRead(projection, result.content);
  if (result.bounded && projection?.receipt) {
    const receipt = projection.receipt;
    receipt.content = JSON.stringify({ ...JSON.parse(receipt.content), projectionBounded: true });
    if (directory) pageViews.set(receipt, result.content);
  }
  readProjections.delete(options.input);
  return result;
}

// Offsets address the source tool's serialized JSON, not the compact
// projection or a UTF-16 substring of a setting.
function projectBatch(parsed, content, ids, meta, cap) {
  const { items, source } = parsed;
  const order = [...new Set(ids)];
  if (source !== 'author-setting' || items.length !== order.length ||
      !items.every((item, i) => item?.id === order[i]) || JSON.stringify(parsed) !== content) return;
  const size = text => Array.from(text).length;
  const slots = settingReceiptSlots(parsed);
  const encode = () => JSON.stringify({ ...meta, source, items: slots });
  let wire = encode();
  if (size(wire) > cap) {
    const byRequest = slots.map(slot => slot.notFound ? 'notFound' : { offset: slot.offset });
    wire = JSON.stringify({ bounded: true, id: meta.id, read_tool: meta.read_tool, next_offset: 0, byRequest });
    if (size(wire) > cap) throw failure('SETTING_CONTEXT_EXCEEDED', '当前额度不足以提供批读续页位置');
    return wire;
  }
  for (const [i, item] of items.entries()) {
    const slot = slots[i];
    if (!slot.omitted || slot.limit > cap) continue;
    slots[i] = item;
    const candidate = encode();
    if (size(candidate) <= cap) wire = candidate;
    else slots[i] = slot;
  }
  return wire;
}

export function settingReceiptSlots(result) {
  let offset = '{"items":['.length;
  for (const key of Object.keys(result)) {
    if (key === 'items') break;
    offset += Array.from(JSON.stringify({ [key]: result[key] })).length - 1;
  }
  return result.items.map(item => {
    const limit = Array.from(JSON.stringify(item)).length;
    const slot = item.notFound ? item : { id: item.id, omitted: true, offset, limit };
    offset += limit + 1;
    return slot;
  });
}

export function duplicateReadContent(id) {
  return JSON.stringify({ duplicateRead: true, next_offset: 0, id, read_tool: READ_TOOL_RESULT_TOOL,
    note: '相同查询已有回执，请参考前文；未显示的部分可按 id 续读原文。' });
}

function boundResult({
  id,
  toolCallId = id,
  toolName = '',
  input,
  rawContent,
  singleMaxChars,
  remainingBatchChars = DEFAULT_BATCH_RESULT_MAX_CHARS,
  seenReadKeys = null,
} = {}, projectionLimit, directoryImages) {
  const content = typeof rawContent === 'string' ? rawContent : JSON.stringify(rawContent ?? null);
  const original = directoryImages ? JSON.stringify(directoryImages.original) : content;
  const totalChars = characterCount(original);
  const displayed = directoryImages ? characterCount(content) : totalChars;
  const readKey = seenReadKeys ? canonicalToolReadKey(toolName, input) : null;

  if (readKey && seenReadKeys.has(readKey)) {
    const shortCircuit = duplicateReadContent(seenReadKeys.get(readKey));
    return {
      content: shortCircuit,
      bounded: true,
      duplicate: true,
      totalChars,
      consumedChars: Array.from(shortCircuit).length,
    };
  }
  if (readKey) seenReadKeys.set(readKey, id);

  // 模型显式调用续读工具按 offset/limit 翻页时不再二次截断
  if (toolName === READ_TOOL_RESULT_TOOL) {
    return { content, bounded: false, duplicate: false, totalChars, consumedChars: totalChars };
  }

  // Standalone or unknown-window fallback; live known-window reads use the complete next frame.
  const slots = toolName === 'agent_tavern_read_setting' && Array.isArray(input?.ids)
    ? Math.max(1, Math.min(4, new Set(input.ids).size)) : 1;
  // 只有完整短文或工具已核准的整组回执可借余量，不扩大摘录或显式上限。
  const shortRead = toolName === 'agent_tavern_read_setting' && totalChars <= 1200 &&
    (typeof input?.id === 'string' || typeof input?.title === 'string');
  const effectiveCap = projectionLimit == null || singleMaxChars != null
    ? Math.max(240, Math.min(singleMaxChars ?? (shortRead ? 1200 : DEFAULT_SINGLE_RESULT_MAX_CHARS * slots), remainingBatchChars))
    : projectionLimit;
  if (displayed <= effectiveCap) {
    return { content, bounded: false, duplicate: false, totalChars, consumedChars: displayed };
  }

  let parsed;
  try { parsed = JSON.parse(content); } catch { /* plain text uses the excerpt envelope */ }
  if (toolName === 'agent_tavern_read_setting' && Array.isArray(input?.ids) && Array.isArray(parsed?.items)) {
    const wire = projectBatch(parsed, content, input.ids, {
      bounded: true, id, toolCallId, total_length: totalChars, next_offset: 0, read_tool: READ_TOOL_RESULT_TOOL,
    }, effectiveCap);
    if (wire) return { content: wire, bounded: true, duplicate: false, totalChars, consumedChars: Array.from(wire).length };
  }

  // 若原回执是含 items 数组的结构化目录/搜索结果，按条目整项裁切，保持合法 items JSON 结构且严格 <= effectiveCap
  if (Array.isArray(parsed?.items) && parsed.items.length > 0) {
    const kept = [];
    const metaBase = { ...parsed, items: [], bounded: true, id, toolCallId,
      total_length: totalChars, next_offset: 0, read_tool: READ_TOOL_RESULT_TOOL };
    const directory = SETTING_TOOLS.has(toolName) && toolName !== 'agent_tavern_read_setting' &&
      Number.isSafeInteger(parsed.offset) && Number.isSafeInteger(parsed.total);
    const encode = items => {
      if (items.length === parsed.items.length) return JSON.stringify({ ...metaBase, items });
      if (toolName === MEMORY_DIRECTORY_TOOL)
        return JSON.stringify({ ...metaBase, ...memoryDirectoryPrefix(parsed, input, items.length) });
      if (toolName === MEMORY_READ_TOOL)
        return JSON.stringify({ ...metaBase, items, truncated: true, status: 'partial' });
      if (!directory) return JSON.stringify({ ...metaBase, items });
      return JSON.stringify({ ...metaBase, items, readHint: undefined, nextOffset: parsed.offset + items.length, truncated: true });
    };
    for (const item of parsed.items) {
      const candidate = encode([...kept, item]);
      if (Array.from(candidate).length > effectiveCap) break;
      kept.push(item);
    }
    if (kept.length > 0) {
      const wire = encode(kept);
      return { content: wire, bounded: true, duplicate: false, totalChars, consumedChars: Array.from(wire).length };
    }
  }

  const chars = Array.from(original);
  const buildEnvelope = (end, excerpt = chars.slice(0, end).join('')) => JSON.stringify({
    bounded: true,
    id,
    toolCallId,
    total_length: totalChars,
    next_offset: end,
    read_tool: READ_TOOL_RESULT_TOOL,
    excerpt,
  });
  const emptyLen = Array.from(buildEnvelope(0)).length;
  let targetExcerpt = Math.max(0, effectiveCap - emptyLen - 16);
  let wire = buildEnvelope(targetExcerpt);
  while (Array.from(wire).length > effectiveCap && targetExcerpt > 0) {
    const over = Array.from(wire).length - effectiveCap;
    targetExcerpt = Math.max(0, targetExcerpt - Math.max(1, over));
    wire = buildEnvelope(targetExcerpt);
  }
  // Price the original prefix first. A cut inside a valid image can look
  // like malformed input, or even just the first few letters of its URI.
  const ranges = directoryImages ? directoryImageRanges(directoryImages.original, directoryImages.images, original)
    : writerImageRanges(content);
  const parts = imageIntersections(ranges, 0, targetExcerpt);
  if (parts.length) {
    const prefix = imagePage({ offset: 0, total_length: totalChars, content: chars.slice(0, targetExcerpt).join('') }, parts);
    wire = buildEnvelope(targetExcerpt, prefix.render().content);
    // Only the final, partial URI can be shorter than its replacement.
    if (characterCount(wire) > effectiveCap) {
      const beforeImage = parts.at(-1)[0];
      wire = buildEnvelope(beforeImage, prefix.render(beforeImage).content);
    }
  }
  return {
    content: wire,
    bounded: true,
    duplicate: false,
    totalChars,
    consumedChars: Array.from(wire).length,
  };
}

/** A provider may restart its call numbering after a length continuation. */
export function consumedToolContent(name, id, content, sourceLength, minCharacters = 200) {
  if (!PRUNABLE_TOOL_NAMES.has(name) || content.startsWith('Previous tool result ')) return content;
  const wireLength = Array.from(content).length;
  if (wireLength < minCharacters) return content;
  const pointer = { id, total_length: sourceLength ?? wireLength, next_offset: 0, read_tool: READ_TOOL_RESULT_TOOL };
  if (name === READ_TOOL_RESULT_TOOL) {
    let page;
    try { page = JSON.parse(content); } catch { /* text-only receipt retains its own ID */ }
    if (page?.id && !page.isError && page.toolCallId && Number.isSafeInteger(page.offset)) {
      pointer.id = page.id;
      pointer.total_length = page.total_length;
      pointer.next_offset = page.next_offset;
    }
  }
  return `Previous tool result (consumed): ${JSON.stringify(pointer)}`;
}

/** The model has consumed these messages before requesting its next batch. */
export function foldConsumedToolResults(messages, { minCharacters, sourceLengths, sources } = {}) {
  const names = new Map();
  let slot = 0;
  for (const message of messages) {
    for (const call of message.tool_calls ?? []) names.set(call.id, call.function.name);
    if (message.role !== 'tool') continue;
    const id = message.tool_call_id, source = sources?.get(slot++);
    message.content = consumedToolContent(names.get(id), source?.address ?? id, message.content,
      source?.length ?? sourceLengths?.get(id), minCharacters);
  }
}

/**
 * 只投影已提交回合的工具结果，不修改存档，也不接收本轮尚未提交的工具返回。
 * 少于 minCharacters 个 Unicode 码点的原文完整保留；较长原文只在请求中
 * 折叠为一行状态摘要，保留条目 ID、toolCallId、原文长度和从 0 续读的指针。
 * 原文始终保存在 turns[].toolResults[].content 中，不处理世界书注入内容。
 */
export function projectHistoricalToolResults(session, { minCharacters = 200, afterTurnIndex = -1, access } = {}) {
  if (!Number.isSafeInteger(minCharacters) || minCharacters < 1)
    throw failure('TOOL_RESULT_INPUT', '工具结果折叠门槛需要正整数');
  return foldLargeResults(historicalRows(session, afterTurnIndex, access), minCharacters);
}

function foldLargeResults(rows, minCharacters) {
  return rows.map(result => {
    const totalLength = characterCount(result.content);
    if (totalLength < minCharacters) return result;
    // A mixed view is already an index into the original, but can still
    // carry other entries. Compact it without replacing its source length.
    if (result.folded) return readIndex(result, result.total_length, { status: 'ok' });
    let status = 'ok';
    try { status = JSON.parse(result.content)?.isError === true ? 'error' : 'ok'; } catch { status = 'ok'; }
    const pointer = { id: result.id, toolCallId: result.toolCallId, total_length: totalLength,
      next_offset: 0, read_tool: READ_TOOL_RESULT_TOOL };
    return { ...result, folded: true, ...pointer,
      content: `Previous tool result (${status}): ${JSON.stringify(pointer)}` };
  });
}

function summarizeRawToolResult(rawContent) {
  try {
    const parsed = JSON.parse(rawContent);
    const title = typeof parsed?.title === 'string' ? parsed.title : '';
    const snippet = typeof parsed?.text === 'string'
      ? parsed.text
      : typeof parsed?.excerpt === 'string'
        ? parsed.excerpt
        : rawContent;
    const clean = `${title ? `${title}：` : ''}${snippet}`.replace(/\s+/g, ' ').trim();
    return Array.from(clean).slice(0, 72).join('');
  } catch {
    return Array.from(String(rawContent ?? '').replace(/\s+/g, ' ').trim()).slice(0, 72).join('');
  }
}

// Already-authorized receipts can also appear as a complete page of the original
// JSON. Never interpret a fragment or a same-numbered call as the original.
function singleSettingRead(result, saved, access) {
  if (result.name === READ_TOOL_RESULT_TOOL) {
    if (saved?.offset !== 0 || saved.next_offset !== null || !saved.content || !saved.id || !saved.toolCallId ||
        !Number.isSafeInteger(saved.total_length) || Object.keys(saved).length !== 6) return;
    const original = access.get(saved.id);
    if (!original || original.id !== saved.id || original.name !== 'agent_tavern_read_setting' || original.currentLoreIds ||
        original.content !== saved.content || original.toolCallId !== saved.toolCallId) return;
    saved = JSON.parse(original.content);
  }
  // A related catalogue or a continuation is material in its own right.
  if (saved?.source === 'author-setting' && saved.id && saved.title && saved.text && Object.keys(saved).length === 4) return saved;
}

export function cheaperIndex(index, result) {
  // The system message embeds a serialized log; measure both layers of quoting.
  const next = JSON.stringify(JSON.stringify(index));
  const bytes = Buffer.byteLength(next), cost = estimateWorldBookTokens(next);
  // The bare content is a lower bound. Avoid serializing a whole book twice.
  if (bytes < Buffer.byteLength(result.content) && cost < estimateWorldBookTokens(result.content)) return true;
  const prior = JSON.stringify(JSON.stringify(result));
  return bytes < Buffer.byteLength(prior) && cost < estimateWorldBookTokens(prior);
}

function readIndex(result, totalLength, fields) {
  return { ...result, folded: true, stubFormat: 'LoreStub/v1', total_length: totalLength,
    next_offset: 0, read_tool: READ_TOOL_RESULT_TOOL, content: 'LoreStub/v1: ' + JSON.stringify(fields) };
}

/**
 * 边界一次性折入稳定前缀 LoreStub/v1：
 * - off：获准历史结果不做容量折叠；作者送模规则已改写的原话仅保留回读地址；
 * - aggressive：保留旧 projectHistoricalToolResults 立即折回行为；
 * - balanced（默认）：读取过窗、historyCheckpoint、换幕或历史工具结果达到高水位时
 *   同版同条完整原件本轮已在场时，只带能节省空间的定位。其他材料未过边界前不改写。
 */
export function foldHistoricalToolResultsAtBoundary(session, {
  mode = 'balanced',
  access,
  minCharacters = 200,
  afterTurnIndex = -1,
  historyCheckpoint = null,
  sceneChanged = false,
  highWaterChars,
  nativeSettingIds, recentPages, nativeBook: book, changedHistory,
} = {}) {
  const normalized = normalizeToolResultPruningMode(mode);
  if (!Number.isSafeInteger(minCharacters) || minCharacters < 1)
    throw failure('TOOL_RESULT_INPUT', '工具结果折叠门槛需要正整数');
  // 默认仅保留近期工作集。旧回执仍可按 ID 回读，不逐轮搬运整本工具日志。
  const start = normalized === 'balanced' ? Math.max(afterTurnIndex, session.turns.length - 1 - 6) : afterTurnIndex;
  const rows = historicalRows(session, start, access, nativeSettingIds, changedHistory, book?.reads);
  if (!rows.length || normalized === 'off') return rows;
  if (normalized === 'aggressive') return foldLargeResults(rows, minCharacters);

  const lengths = rows.map(row => characterCount(row.content));
  const atBoundary = Boolean(historyCheckpoint) || Boolean(sceneChanged) ||
    lengths.reduce((a, b) => a + b, 0) >= (highWaterChars ?? DEFAULT_BOUNDARY_HIGH_WATER_CHARS);
  const fresh = new Map(session.turns.slice(-2).map(turn => [turn.id, turn]));
  const named = new Set();
  const supplied = book && new Map(book.messages.filter(row => row.kind === 'worldbook' && row.worldbookEntryId)
    .map(row => [row.worldbookEntryId, row.content]));

  return rows.map((result, index) => {
    const totalLength = lengths[index], turn = fresh.get(result.turnId);
    const expired = !turn && PRUNABLE_TOOL_NAMES.has(result.name);
    const fold = expired || (atBoundary && totalLength >= minCharacters);
    if (result.folded) return fold ? readIndex(result, result.total_length, { status: 'ok' }) : result;
    const current = turn?.settled && !result.currentLoreIds &&
      (turn.cardVersion === undefined || turn.cardVersion === session.packVersion);
    const eligible = recentPages && current && (result.name === SEARCH_HISTORY_TOOL ||
      result.name === READ_TOOL_RESULT_TOOL || result.name === MEMORY_READ_TOOL);
    const checkRead = supplied?.size && current &&
      (result.name === 'agent_tavern_read_setting' || result.name === READ_TOOL_RESULT_TOOL);
    if (!fold && !eligible && !checkRead) return result;
    let saved;
    try { saved = JSON.parse(result.content); } catch { /* text-only receipt */ }
    const status = saved?.isError === true ? 'error' : 'ok';
    if (book && !book.corpus.raw && expired && SETTING_TOOLS.has(result.name)) {
      const entryIds = settingResultIds(result).slice(0, 8);
      const index = readIndex(result, totalLength, { status, entryIds });
      // A directory hit can tell the writer where to look, not what the entry says.
      const item = saved?.items?.length === 1 ? saved.items[0] : saved;
      if (status === 'ok' && !result.currentLoreIds && entryIds.length === 1 && entryIds[0] === item?.id &&
          !named.has(item.id) && staticReceiptEntry(book.corpus, item)) {
        const titled = readIndex(result, totalLength, { status, entryIds, title: item.title });
        if (cheaperIndex(titled, result)) {
          named.add(item.id);
          return titled;
        }
      }
      return index;
    }
    if (checkRead && status === 'ok') {
      const item = singleSettingRead(result, saved, access);
      if (item && staticReceiptEntry(book.corpus, item)?.text === item.text && supplied.get(item.id) === item.text) {
        const index = readIndex(result, totalLength, { status, deliveredEntry: item.id });
        if (cheaperIndex(index, result)) return index;
      }
    }
    const hits = result.name === SEARCH_HISTORY_TOOL && Array.isArray(saved?.results) ? saved.results : [];
    if (eligible && status === 'ok' && !saved?.projectionBounded) {
      if (hits.length || result.name === READ_TOOL_RESULT_TOOL && saved?.content) {
        const page = hits.length ? { result, hits } : { result };
        // The bounded cold log already owns its compact view. In a regular
        // log a page below the watermark can still crowd out a later lookup.
        if (!fold && highWaterChars === undefined && totalLength >= minCharacters && access) {
          const original = !hits.length && saved.id && access.get(saved.id);
          if (hits.length || original?.name === SEARCH_HISTORY_TOOL && original.id === saved.id &&
              original.toolCallId === saved.toolCallId) {
            const fields = hits.length ? { status } : { status, id: original.id, offset: saved.offset, next_offset: saved.next_offset };
            const pointer = readIndex(result, totalLength, fields);
            if (cheaperIndex(pointer, result)) page.pressureIndex = pointer;
          }
        }
        recentPages.set(result.id, page);
      } else if (result.name === MEMORY_READ_TOOL && (!session.cardSync || turn.cardVersion !== undefined) &&
          saved?.status === 'complete' && saved.truncated === false && !saved.bounded &&
          Array.isArray(result.input?.ids) && Array.isArray(saved.items) && saved.items.length &&
          saved.items.length === result.input.ids.length && saved.items.every((item, i) => item.id === result.input.ids[i])) {
        recentPages.set(result.id, { result, memory: saved, index: readIndex(result, totalLength, { status }) });
      }
    }
    if (!fold) return result;
    const multiple = status === 'ok' && hits.length > 1;
    const stub = {
      format: 'LoreStub/v1',
      id: result.id,
      toolCallId: result.toolCallId,
      ...(result.name ? { toolName: result.name } : {}),
      status,
      total_length: totalLength,
      next_offset: 0,
      read_tool: READ_TOOL_RESULT_TOOL,
      // Never give the first number alone when the same page can contain a correction.
      summary: expired ? '已查阅，按编号回读' : multiple ? `本页 ${hits.length} 条，按编号回读整页核对` : summarizeRawToolResult(result.content),
      ...(SETTING_TOOLS.has(result.name) && { entryIds: settingResultIds(result).slice(0, 8) }),
    };
    if (status === 'ok' && result.name === SEARCH_HISTORY_TOOL) {
      stub.sources = hits.slice(0, 3).map(({ messageId, floor }) => ({ messageId, floor }));
      if (!expired && !multiple && hits[0]?.text)
        stub.passage = { text: hits[0].text.slice(0, 800), partial: hits[0].text.length > 800 };
    }
    return {
      ...result,
      folded: true,
      stubFormat: 'LoreStub/v1',
      id: result.id,
      toolCallId: result.toolCallId,
      total_length: totalLength,
      next_offset: 0,
      read_tool: READ_TOOL_RESULT_TOOL,
      content: `LoreStub/v1: ${JSON.stringify(stub)}`,
    };
  });
}

// The caller groups parts by original receipt and by actual writer frame.
export function completeHistoryPage(content, parts) {
  if (!parts.length) return false;
  if (parts.length === 1) return parts[0][0] === 0 && parts[0][1] === content;
  // An incomplete read of a large original needs no code-point array.
  if (parts.reduce((sum, [, text]) => sum + text.length, 0) < content.length) return false;
  const raw = Array.from(content);
  let through = 0;
  for (const [start, text] of parts.sort(([a], [b]) => a - b)) {
    const end = start + characterCount(text);
    if (start > through || raw.slice(start, end).join('') !== text) return false;
    through = Math.max(through, end);
  }
  return through === raw.length;
}

// Access has already matched every hit to the saved conversation. Rebuild
// the native JSON layout, not a substring search: two speakers can quote
// exactly the same text, and escapes count towards the original cursor.
function historyPageSource(result, characters, offset, end, wire, onPart) {
  if (wire.id !== result.id || wire.toolCallId !== result.toolCallId || wire.offset !== offset ||
      wire.total_length !== characters.length || typeof wire.content !== 'string' || !wire.content) return;
  const stop = offset + characterCount(wire.content);
  if (stop > end || wire.next_offset !== (stop === characters.length ? null : stop) ||
      characters.slice(offset, stop).join('') !== wire.content) return;
  // The original receipt identifies the execution even when two aliases or texts match.
  onPart?.(result);
  const prefix = '{"results":[';
  if (offset < prefix.length || !result.content.startsWith(prefix)) return;
  const original = JSON.parse(result.content);
  if (!Array.isArray(original.results) || original.isError || JSON.stringify(original) !== result.content) return;
  let headerStart = prefix.length;
  for (const hit of original.results) {
    if (Object.keys(hit).join(',') !== 'floor,messageId,role,text' || typeof hit.text !== 'string') return;
    const { floor, messageId, role } = hit;
    const header = JSON.stringify({ floor, messageId, role, text: '' });
    const textStart = headerStart + characterCount(header) - 2; // exclude closing quote and brace
    const textEnd = textStart + characterCount(JSON.stringify(hit.text)) - 2;
    if (offset < textStart) return;
    if (stop <= textEnd) return { floor, role, headerStart, textStart };
    headerStart = textEnd + 3; // closing quote, brace and comma
  }
}

// Only our own image projection changes the length of a delivered fragment.
// Other tools still earn credit for the characters present, not a claimed cursor.
export function deliveredPageLength(wire, input) {
  if (!readProjections.get(input)?.imagePage) return characterCount(wire.content);
  return (wire.next_offset ?? wire.total_length) - wire.offset;
}

function imagePage(original, parts) {
  const chars = Array.from(original.content);
  function render(length = chars.length) {
    let content = '', cursor = 0;
    for (const [start, stop] of parts) {
      if (start >= length) break;
      content += chars.slice(cursor, start).join('') + embeddedImageMarker;
      cursor = stop;
    }
    content += chars.slice(cursor, length).join('');
    const end = original.offset + length;
    return { ...original, content, next_offset: end < original.total_length ? end : null };
  }
  return { original, render };
}

/**
 * 按本局条目 ID 续读已提交工具结果。offset/limit 均为 Unicode 码点数，
 * next_offset 为下一页起点，null 表示读完；不截断或重写保存的完整 JSON 原文。
 * 工具绑定当前生成的 session 和 revision，由 assertCurrent 维护失效合同。
 */
export function createToolResultPrunerTools({ session, currentResults = [], assertCurrent, signal, contextSelection,
  access = createToolResultAccess(session, undefined, undefined, currentResults) }) {
  return freeze({ [READ_TOOL_RESULT_TOOL]: {
    description: '只补读当前缺少的原文片段。沿用最初摘要的 id，offset/limit 按 Unicode 字符计；需要下一页才用 next_offset，null 即已读完。不要把翻页回执当作新原件再读。',
    parameters: { type: 'object', properties: {
      id: { type: 'string', description: '旧工具结果摘要中的准确条目 ID' },
      offset: { type: 'integer', minimum: 0, description: 'Unicode 码点偏移，默认 0' },
      limit: { type: 'integer', minimum: 1, description: '本页最多读取的 Unicode 码点数；未指定时按可用空间读取' },
    }, required: ['id'], additionalProperties: false },
    execute(input, execution = {}) {
      const batch = execution.currentToolResults;
      // A rejected retry of the same input must not inherit a prior image page.
      const projection = execution.settingDelivery ? readProjections.get(input) : batch && object(input) && bindReadProjection(input);
      signal?.throwIfAborted(); assertCurrent();
      if (!object(input) || Object.keys(input).some(key => !['id', 'offset', 'limit'].includes(key)) ||
        typeof input.id !== 'string' || !input.id.trim())
        throw failure('TOOL_RESULT_INPUT', '续读工具结果需要准确的 id，可选 offset 和 limit');
      const offset = input.offset ?? 0, limit = input.limit ?? (execution.settingDelivery ? Number.MAX_SAFE_INTEGER : 6000);
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1)
        throw failure('TOOL_RESULT_INPUT', 'offset 需要非负整数，limit 需要正整数');
      const matches = row => row.id === input.id || row.toolCallId === input.id;
      const resolve = images => access.get(input.id, currentResults.find(matches) ?? batch?.find(matches), batch, images);
      const inherited = projection && {};
      const result = resolve(inherited);
      if (!result) throw failure('TOOL_RESULT_NOT_FOUND', '本局没有此工具结果：' + input.id);
      execution.settingDelivery?.check(() => {
        signal?.throwIfAborted(); assertCurrent();
        if (resolve()?.id !== result.id)
          throw failure('TOOL_RESULT_NOT_FOUND', '此工具结果已不可读');
      });
      // Live indexes address the JSON before the delivery marker, even without a
      // declared model window. Historical indexes address the stored JSON as-is.
      let content = result.content;
      const liveSetting = result.name === 'agent_tavern_read_setting' && currentResults.includes(result);
      if (liveSetting || (result.name === MEMORY_DIRECTORY_TOOL && currentResults.includes(result))) {
        const { projectionBounded, ...source } = JSON.parse(content);
        if (projectionBounded === true) content = JSON.stringify(source);
      }
      const characters = Array.from(content);
      if (offset > characters.length)
        throw failure('TOOL_RESULT_INPUT', 'offset 超过工具结果原文长度', { offset, total_length: characters.length });
      const end = Math.min(characters.length, offset + limit);
      // Only this resolver can distinguish a current setting lookup from a
      // saved receipt with the same alias, or a page of a page.
      const ids = result.input?.ids;
      const setting = liveSetting && (offset === 0 ? end === characters.length : Array.isArray(ids))
        ? { id: result.id, toolCallId: result.toolCallId, length: characters.length, content, offset, ids } : undefined;
      execution.settingDelivery?.onPage(content => {
        // Bind to this execution, not an earlier receipt with the same call alias.
        const receipt = projection ? projection.receipt : currentResults.find(row => row.toolCallId === execution.toolCallId);
        if (projection?.imagePage) {
          const wire = JSON.parse(content);
          const stop = wire.next_offset ?? wire.total_length;
          content = JSON.stringify({ ...wire, content: characters.slice(offset, stop).join('') });
          if (projection.live) projection.live.content = content;
          if (receipt) pageViews.delete(receipt);
        }
        if (receipt) receipt.content = content;
      }, result.name === SEARCH_HISTORY_TOOL ? (wire, onPart) => historyPageSource(result, characters, offset, end, wire, onPart) : undefined, setting);
      const page = { id: result.id, toolCallId: result.toolCallId, offset, total_length: characters.length,
        ...(result.currentLoreIds ? { sourceCardVersion: result.sourceCardVersion, currentLoreIds: result.currentLoreIds } : {}),
        next_offset: end < characters.length ? end : null, content: characters.slice(offset, end).join('') };
      if (projection && end > offset) {
        const ranges = inherited.ranges ?? (result.name === READ_TOOL_RESULT_TOOL ? [] : writerImageRanges(content));
        const parts = imageIntersections(ranges, offset, end);
        const literals = inherited.literals?.length && imageIntersections(inherited.literals, offset, end);
        if (parts.length || literals?.length) {
          projection.imagePage = imagePage(page, parts);
          if (literals?.length) Object.assign(projection.imagePage, { selection: contextSelection, literals, parts });
          return projection.imagePage.render();
        }
      }
      return page;
    },
  } });
}
