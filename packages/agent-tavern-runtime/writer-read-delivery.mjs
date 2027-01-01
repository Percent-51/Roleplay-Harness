// Allocate only after the entire next writer frame, including sibling calls, exists.
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { failure, object, fenceOf, sameFence } from './protocol.mjs';
import { estimateWorldBookTokens } from './vendor/dsh-worldbook-budget.mjs';
import { estimateToolCallTokens } from './tool-call-tokens.mjs';
import { readFollowupRules } from './tool-round-contract.mjs';
import { assertSettingContext, compactDirectoryItem, dropSettingRead, omitSettingHint, trimSettingDirectory,
  previousSettingReads, recentReadMessage } from './setting-injection.mjs';
import { bindReadProjection, canonicalToolReadKey, cheaperIndex, completeHistoryPage, consumedToolContent, duplicateReadContent, foldConsumedToolResults,
  READ_TOOL_RESULT_TOOL, settingReceiptSlots, deliveredPageLength, projectedToolPage } from './tool-result-pruner.mjs';
import { READ_SETTING_TOOL, LIST_SETTINGS_TOOL, SEARCH_SETTINGS_TOOL, GREP_SETTINGS_TOOL } from './setting-tools.mjs';
import { MEMORY_DIRECTORY_TOOL, MEMORY_READ_TOOL, memoryContextExceeded } from './memory-tools.mjs';
import { SEARCH_HISTORY_TOOL } from './history-search-tool.mjs';
import { compactMemoryContent, suppliedMemoryRecords, writerDirectoryNotes } from './writer-memory-projection.mjs';
import { historyActivityViews, historyStateActivity } from './writer-state-projection.mjs';
import { pointReadActivity, revisedDiaryPage } from './writer-history-review.mjs';
import { currentDiaryGuard, recalledDiaryTurn } from './memory.mjs';
import { narrativeSearchText } from './memory-source-labels.mjs';
import { changesHistoricalPrompt, writerTurnProjection } from './legacy-card-compat.mjs';
import { projectWriterImageText } from './writer-image-projection.mjs';
import { continuedReading, followsLookup } from './native-directory.mjs';
import { actionReadHint } from './visible-setting-references.mjs';
import { projectMachineHistory } from '../compatibility/play-display-regex.mjs';
import { insertWorkshopWorldbook } from '../compatibility/workshop-semantics.mjs';
import { writerTemplateGuide } from './author-settlement.mjs';

const directoryTools = new Set([LIST_SETTINGS_TOOL, SEARCH_SETTINGS_TOOL, GREP_SETTINGS_TOOL]);

// Scope to the continuation object assembled for this attempt. No receipt,
// callback or raw source is added to the serializable continuation request.
const carriedReads = new WeakMap();

// This is a transport-only view. In particular, the next search must be sized
// against the original pages, and read_tool_result must keep its JSON offsets.
const writerFrames = new WeakMap();
const retryReadPages = new WeakMap();
const frameCosts = new WeakMap();
const templateGuides = new WeakMap();
const hudQuestions = new WeakMap();
const sceneComparisons = new WeakMap();
const displayReferences = new WeakMap();

export function writerReadFrame(packet) {
  return writerFrames.get(packet) ?? packet;
}

// The retry clones the transcript. Match only the pages of the packet whose
// finish triggered this retry, by physical tool slot (aliases can repeat).
export function checkRetryReads(original, frame) {
  const pages = retryReadPages.get(original);
  if (!pages) return;
  // Repricing can keep the admitted annotations or fall back to the raw page.
  const admitted = writerFrames.get(original)?.messages.filter(row => row.role === 'tool');
  let slot = 0;
  for (const row of frame.messages) {
    if (row.role !== 'tool') continue;
    const page = pages.get(slot), annotated = admitted?.[slot];
    slot++;
    if (!page || row.tool_call_id !== page.id) continue;
    if (row.content === page.content || (annotated?.tool_call_id === page.id && row.content === annotated.content))
      page.validate();
  }
}

// A protocol correction starts a fresh loop, not a replay of the tool loop.
// Keep only whole, already delivered setting batches, in physical slot order.
export async function writerCorrectionReadFrame(packet, { packet: original, delivered }, writerCapacity) {
  const base = writerReadFrame(packet), pages = retryReadPages.get(original);
  if (!pages || base.messages.some(row => row.role === 'tool' || row.tool_calls?.length)) return base;
  const draft = base.messages.findLastIndex(row => row.role === 'user' && row.kind === 'writer-control') - 1;
  if (base.messages[draft]?.role !== 'assistant') return base;
  const group = [];
  let slot = 0;
  for (let i = 0; i < delivered.messages.length; i++) {
    const row = delivered.messages[i];
    if (row.role === 'tool') return base;
    if (!row.tool_calls?.length) continue;
    if (row.role !== 'assistant' || row.content?.trim()) return base;
    group.push(row);
    for (const call of row.tool_calls) {
      const reply = delivered.messages[++i], page = pages.get(slot++);
      if (call.function.name !== READ_SETTING_TOOL || !page?.settingText || reply?.role !== 'tool' ||
          call.id !== page.id || reply.tool_call_id !== page.id || reply.content !== page.content) return base;
      group.push(reply);
    }
  }
  if (!group.length || slot !== pages.size) return base;
  const frame = { ...base, messages: [...base.messages.slice(0, draft), ...structuredClone(group), ...base.messages.slice(draft)] };
  const plan = writerCapacity ? await writerCapacity(frame) : localCapacity(frame);
  packet.signal?.throwIfAborted();
  if (!plan || !admitWriterFrame(packet, plan, frame)) return base;
  if (frame.cache) {
    const bytes = frame.messages.reduce((n, row) => n + Buffer.byteLength(row.content ?? ''), 0);
    const { staticPrefixBytes } = frame.cache;
    frame.cache = { ...frame.cache, dynamicBytes: bytes - staticPrefixBytes, staticShare: staticPrefixBytes / bytes };
  }
  // Recheck after the last optional projection. A later empty-stop retry
  // must revalidate these same slots, without spending a cursor twice.
  retryReadPages.set(packet, pages);
  return frame;
}

// The empty-reply driver appends one instruction to a copy of the raw pages.
// Reprice the already admitted view with that instruction; neither reread the
// sources nor carry later, optional history-review prompts into the retry.
export async function writerRetryReadFrame(packet, original, writerCapacity) {
  const admitted = writerFrames.get(original);
  if (!admitted) return packet;
  const plan = writerCapacity ? await writerCapacity(packet) : localCapacity(packet);
  packet.signal?.throwIfAborted();
  if (!plan) return packet;
  const instruction = packet.messages.at(-1);
  const frame = { ...packet, messages: [...admitted.messages, instruction] };
  if (admitted.cache) {
    const suffix = { ...instruction, content: '' };
    frame.messages[frame.messages.length - 1] = suffix;
    frame.cache = admitted.cache;
    replaceProjection(frame, suffix, instruction.content);
  }
  return admitWriterFrame(packet, plan, frame) ? frame : packet;
}

// Bind only after opening selection and EJS evaluation. A card's update
// instructions are data, not a second script or a tool result to persist.
export function bindWriterTemplate(request, pack, state) {
  const guide = writerTemplateGuide(pack, state);
  if (guide) templateGuides.set(request.contextSelection, projectWriterImageText(guide).text);
}

// A question names the displayed label, not a guessed state key. Even an
// unlisted declaration can make the same label ambiguous in this opening.
export function bindHudQuestion(request, pack, state, input, assertCurrent) {
  const fields = pack.ui.hud?.fields;
  if (!fields?.length || pack.stCompatibility || (pack.cardOrigin?.family ?? 'native') !== 'native' ||
      pack.authorState?.enabled) return;
  const schema = pack.stateSchema, named = new Map();
  for (const key of fields) {
    const label = schema[key]?.label;
    if (!label || Object.hasOwn(schema, label) || !input.includes(label) || !Object.hasOwn(state, key)) continue;
    if (key === 'timeDisplay' && typeof state.hourDisplay === 'string' && typeof state[key] === 'string') continue;
    if (['number', 'boolean', 'string'].includes(typeof state[key])) named.set(label, key);
  }
  if (!named.size) return;
  for (const [key, { label }] of Object.entries(schema)) {
    if (named.has(label) && named.get(label) !== key) named.delete(label);
  }
  if (named.size) hudQuestions.set(request.contextSelection, { named, state, input, assertCurrent, fence: fenceOf(request) });
}

// Optional material is priced against the final wire frame, not the page
// kept for tool offsets, recovery and the next request.
function admitWriterFrame(packet, plan, frame) {
  const reserve = plan.outputTokens ?? plan.maxAutoOutputTokens;
  if (!Number.isSafeInteger(reserve) || reserve <= 0) return false;
  const inputTokens = plan.inputTokens(frame.messages);
  if (!(inputTokens + reserve <= plan.contextWindow)) return false;
  const context = frame.settingContext;
  if (context?.contextKnown) {
    frame.settingContext = { ...context, inputTokens, nonSettingTokens: inputTokens - context.worldbookTokens };
    frameCosts.set(frame.messages, plan);
  }
  writerFrames.set(packet, frame);
  return true;
}

// This is the last optional annotation. Keep every earlier message, including
// the closing guard, at its original trace slot. An author's last slot wins.
export async function withWriterHistoryReview(packet, review, writerCapacity) {
  const last = packet.messages.at(-1);
  if (last?.role !== 'system' || last.kind === 'worldbook' || packet.toolChoice === 'none' ||
      !packet.tools?.some(tool => tool.function.name === SEARCH_HISTORY_TOOL)) return packet;
  const plan = await writerCapacity(packet);
  packet.signal?.throwIfAborted();
  if (!plan) return packet;
  const content = review(packet, recentExchange(packet));
  if (!content) return packet;
  const message = { role: 'system', content: '' };
  const frame = { ...packet, messages: [...packet.messages.slice(0, -1), message, last] };
  if (packet.cache) replaceProjection(frame, message, content);
  else message.content = content;
  return admitWriterFrame(packet, plan, frame) ? frame : packet;
}

function offerWireContent(packet, plan, base, message, content) {
  const copy = { ...message };
  const messages = base.messages.map(row => row === message ? copy : row);
  const frame = { ...base, messages };
  if (base.cache) replaceProjection(frame, copy, content);
  else copy.content = content;
  return admitWriterFrame(packet, plan, frame);
}

function offerTemplateGuide(packet, plan) {
  const guide = templateGuides.get(packet.contextSelection);
  if (!guide) return;
  const base = writerReadFrame(packet);
  const scene = base.messages.find(m => m.kind === 'writer-context' && m.role === 'system');
  if (scene) offerWireContent(packet, plan, base, scene, scene.content + '\n' + guide);
}

function offerHudLabels(packet, plan) {
  const source = hudQuestions.get(packet.contextSelection);
  if (!source || !sameFence(packet, source.fence)) return;
  const base = writerReadFrame(packet);
  const tail = base.messages.find(row => row.role === 'user' && row.nativeWriterTail);
  if (!tail) return;
  const page = JSON.parse(tail.content);
  if (page.input !== source.input || !object(page.authoritativeState)) return;
  const labels = [];
  for (const [label, key] of source.named) {
    if (Object.hasOwn(page.authoritativeState, key) && page.authoritativeState[key] === source.state[key]) labels.push([key, label]);
  }
  if (!labels.length) return;
  source.assertCurrent();
  offerWireContent(packet, plan, base, tail, JSON.stringify({ ...page, hudLabels: Object.fromEntries(labels) }));
}

export function bindDisplayReference(request, reminder, { reference, received, assertCurrent }) {
  if (!request.messages.includes(reminder)) return;
  displayReferences.set(request.contextSelection, { reference, received, reminder: reminder.content, assertCurrent, fence: fenceOf(request) });
}

function offerDisplayReference(packet, plan, pages, rawAnswerVisible) {
  const source = displayReferences.get(packet.contextSelection);
  if (!source || !sameFence(packet, source.fence)) return;
  const base = writerReadFrame(packet);
  const reminders = base.messages.filter(row => row.role === 'system' && !row.kind && row.content === source.reminder);
  if (reminders.length !== 1) return;
  // The history receipt and the author rule prove different things. A whole
  // answer resolves the lookup even if no format declaration was supplied.
  const received = rawAnswerVisible || pages.some(({ msg, prior }) =>
    prior.history?.readLatest && !prior.view.folded && prior.view.content === msg.content);
  const { reference } = source;
  let note;
  if (reference) {
    const entries = base.messages.filter(row => row.worldbookEntryId === reference.id || row.worldbookEntryIds?.includes(reference.id));
    const [entry] = entries;
    if (entries.length === 1 && entry.kind === 'worldbook' && entry.role === 'system' && entry.source === 'author-rule' &&
        !entry.worldbookEntryIds && entry.content === reference.text) note = reference.note;
  }
  if (!received && !note) return;
  source.assertCurrent();
  const content = received ? source.received : source.reminder;
  if (note && offerWireContent(packet, plan, base, reminders[0], content + note)) return;
  if (received) offerWireContent(packet, plan, base, reminders[0], content);
}

function offerInterpretations(packet, plan, base, { message, sources, render }) {
  const fit = rows => offerWireContent(packet, plan, base, message, render(rows));
  // Price the complete set once. If a long quote will not fit, another
  // shorter one still can. Never shrink an admitted directory or read.
  if (fit(sources) || sources.length === 1) return;
  const kept = [];
  for (const source of sources) if (fit([...kept, source])) kept.push(source);
}

function offerMemoryNotes(packet, plan, reads) {
  const base = writerReadFrame(packet);
  const directory = writerDirectoryNotes(base, recentExchange(base));
  if (directory) offerInterpretations(packet, plan, base, directory);
  // Prefer the last read. The same provider alias may have been used by a
  // different call; only the message validated in this frame owns the note.
  for (const { message, sources, view } of reads.reverse()) {
    const frame = writerReadFrame(packet);
    const index = frame.messages.indexOf(message);
    if (index < 0) continue;
    if (sources?.length) {
      const page = JSON.parse(message.content);
      offerInterpretations(packet, plan, frame, { message, sources,
        render: interpretations => JSON.stringify({ ...page, interpretations }) });
    }
    if (!view) continue;
    const proof = pointReadActivity(packet, view, message);
    if (!proof) continue;
    // Keep any quotation already admitted for another item on this page.
    const current = writerReadFrame(packet), row = current.messages[index];
    const [summary] = historyActivityViews(proof.activity, historyStateNote);
    if (summary && offerWireContent(packet, plan, current, row, JSON.stringify({ ...JSON.parse(row.content), ...summary })))
      proof.admitted(writerReadFrame(packet).messages[index], row.content);
  }
}

// Shared dispatch boundary, including a text-only retry. Use this frame's
// original price function; a second async route lookup would reopen the gap.
export function checkedWriterFrame(packet, assertMemoryAccess) {
  const eligible = currentDiaryGuard(assertMemoryAccess);
  if (!eligible) return packet;
  let frame;
  for (const [index, message] of packet.messages.entries()) {
    const content = revisedDiaryPage(message, eligible, packet.contextSelection);
    if (content === undefined) continue;
    frame ??= { ...packet, messages: packet.messages.slice() };
    const row = { ...message };
    if (frame.cache) replaceProjection(frame, row, content);
    else row.content = content;
    frame.messages[index] = row;
  }
  if (!frame) return packet;
  const plan = frameCosts.get(packet.messages);
  if (plan) {
    const inputTokens = plan.inputTokens(frame.messages);
    frame.settingContext = { ...frame.settingContext, inputTokens,
      nonSettingTokens: inputTokens - frame.settingContext.worldbookTokens };
  }
  return frame;
}

const historyStateNote = 'changedByFloor按答复楼号列本支当楼变动键，[]仅指状态未变，未列楼未知。numericShiftByFloor只标当时同键数值升降。不推断身份、原因或知情，不补做；现状看authoritativeState。';

function showHistoryActivity(packet, plan, pages) {
  const reserve = plan.outputTokens ?? plan.maxAutoOutputTokens;
  if (!Number.isSafeInteger(reserve) || reserve <= 0) return;
  const room = plan.contextWindow - reserve - plan.inputTokens(packet.messages);
  const replacements = new Map();
  let levels = 0;
  for (const { msg, prior, project, wire, origin } of pages) {
    if (prior.view.folded || prior.view.content !== msg.content) continue;
    if (project) prior.history = project(packet, wire.results, room);
    if (origin) origin.activity = room > 0 ? prior.history?.activity : project(packet, wire.results, plan.contextWindow)?.activity;
    if (room <= 0) continue;
    const views = historyActivityViews(prior.history?.activity, historyStateNote);
    if (!views.length) continue;
    levels = Math.max(levels, views.length);
    replacements.set(msg, { page: wire ?? JSON.parse(msg.content), views });
  }
  for (let level = 0; level < levels; level++) {
    const frame = { ...packet };
    frame.messages = packet.messages.map(msg => {
      if (!replacements.has(msg)) return msg;
      const { page, views } = replacements.get(msg);
      const content = JSON.stringify({ ...page, ...(views[level] ?? views[0]) });
      const copy = { ...msg };
      if (packet.cache) replaceProjection(frame, copy, content);
      else copy.content = content;
      return copy;
    });
    if (admitWriterFrame(packet, plan, frame)) return;
  }
}

// A reread can recover the original search in this frame only. Price its
// annotation last, without changing the JSON inside any receipt or cursor.
function offerRestoredActivity(packet, plan, restored) {
  for (const { msg, activity } of restored) {
    const frame = writerReadFrame(packet);
    const page = frame.messages[packet.messages.indexOf(msg)];
    const wire = JSON.parse(page.content);
    for (const view of historyActivityViews(activity, historyStateNote)) {
      if (offerWireContent(packet, plan, frame, page, JSON.stringify({ ...wire, ...view }))) break;
    }
  }
}

// Only decorate the corresponding complete page. The transport may already
// have attached state evidence to its copy, so keep that copy and its cost.
function offerHistoryTails(packet, plan, pages, restoredPrevious) {
  let earlier, later;
  for (const { msg, prior, project } of pages.toReversed()) {
    const starts = prior.history?.promptTailFromByFloor;
    if (!starts || prior.view.folded || prior.view.content !== msg.content) continue;
    const frame = writerReadFrame(packet);
    const slot = packet.messages.indexOf(msg), page = frame.messages[slot];
    const content = JSON.stringify({ ...JSON.parse(page.content), promptTailFromByFloor: starts,
      promptTailNote: '按答复楼号标出平时送模收起的末段在原答 text 中的起点（从零数码点）。分辨当面原话、转述和后来改口，勿把耳闻或意向当成已经发生的事。' });
    if (!offerWireContent(packet, plan, frame, page, content)) continue;
    if (prior.history.previousPromptTail) earlier ??= { slot, link: prior.history.previousPromptTail };
    if (project && prior.history.laterPromptTail) later ??= { slot, link: prior.history.laterPromptTail };
  }
  // Keep the original offsets on every admitted page ahead of a second
  // lookup address. No other answer is read or copied into the request.
  if (!earlier) return later;
  // Another query may already show the whole answer, even without room for
  // offsets. Unlike the latest-answer check, a folded page no longer helps.
  if (restoredPrevious === earlier.link.previousFloor || pages.some(({ msg, prior }) => !prior.view.folded && prior.view.content === msg.content &&
      prior.history?.readPreviousFloor === earlier.link.previousFloor)) return;
  const frame = writerReadFrame(packet), page = frame.messages[earlier.slot];
  const data = JSON.parse(page.content);
  data.previousPromptTail = earlier.link;
  data.promptTailNote += 'previousFloor 指向本支前一次省尾的答复楼。需要时另查原话，两处未必是同一事，承诺不等于已经履行。';
  offerWireContent(packet, plan, frame, page, JSON.stringify(data));
}

function offerLaterHistoryTail(packet, plan, later, sent) {
  // A previous complete read still counts if its page has since been folded.
  for (const prior of sent.values()) if (prior.history?.readLatest) return;
  const frame = writerReadFrame(packet), page = frame.messages[later.slot];
  const data = JSON.parse(page.content);
  data.laterPromptTail = later.link;
  data.promptTailNote += '本次检索上界 throughFloor 未覆盖本支较近的省尾答楼 latestFloor。两楼未必是同一事，承诺未必履行，清点现况须核对后续变化。';
  offerWireContent(packet, plan, frame, page, JSON.stringify(data));
}

// A page can start halfway through a quote after the page with its byline
// has folded away. Only pages of this same receipt can supply the byline.
function offerHistorySources(packet, plan, pages) {
  if (!pages.some(page => page.slice.source)) return;
  const ranges = new Map();
  for (const { slice } of pages) {
    if (!ranges.has(slice.id)) ranges.set(slice.id, []);
    ranges.get(slice.id).push(slice);
  }
  for (const spans of ranges.values()) spans.sort((a, b) => a.start - b.start);
  for (const { msg, slice } of pages.toReversed()) {
    if (!slice.source) continue;
    const { floor, role, headerStart, textStart } = slice.source;
    let through = headerStart;
    for (const { start, end } of ranges.get(slice.id)) {
      if (start > through) break;
      through = Math.max(through, end);
    }
    if (through >= textStart) continue;
    const frame = writerReadFrame(packet);
    if (!frame.messages.includes(msg)) continue;
    const content = JSON.stringify({ ...JSON.parse(msg.content), historySource: { floor, role } });
    offerWireContent(packet, plan, frame, msg, content);
  }
}

function continuationContent(row, view) {
  if (row.name !== READ_SETTING_TOOL || view.folded) return view.content;
  const result = JSON.parse(view.content);
  let expired = false;
  for (const item of result.items ?? result.byRequest ?? [result]) {
    if (!item?.handle && !item?.relatedCursor) continue;
    // These two cursors belong to the previous tool instance. Keep the text
    // that actually reached the writer, but address the source by receipt.
    expired ||= Boolean(item.relatedCursor || item.truncated);
    delete item.handle;
    delete item.nextOffset;
    delete item.relatedCursor;
  }
  if (expired) Object.assign(result, { bounded: true, read_tool: READ_TOOL_RESULT_TOOL,
    read_input: { id: view.address ?? row.toolCallId, offset: 0 }, next_offset: 0, total_length: view.sourceLength ?? size(row.content) });
  return JSON.stringify(result);
}

export function continuationReads(continuation, rows, views, overflow) {
  if (!continuation || !views) return rows;
  const carried = new Map();
  const savings = (content, smaller) => estimateWorldBookTokens(JSON.stringify(content)) - estimateWorldBookTokens(JSON.stringify(smaller));
  // Losing a bonus passage must not displace a requested page or older dialogue.
  const revert = new Set();
  if (overflow > 0) for (const row of rows) {
    const view = views.get(row);
    if (!view?.snippet) continue;
    const saved = savings(view.content, view.snippet);
    if (saved <= 0) continue;
    revert.add(row);
    overflow -= saved;
    if (overflow <= 0) break;
  }
  const results = rows.map((row, slot) => {
    const source = views.get(row);
    if (!source?.content) {
      const content = projectedToolPage(row);
      return content === undefined ? row : { ...row, content };
    }
    const view = revert.has(row) ? { ...source, content: source.snippet, snippet: undefined }
      : { ...source, content: continuationContent(row, source) };
    const id = row.toolCallId;
    if (view.content !== source.content) view.sourceLength ??= size(row.content);
    // Trial assemblies are disposable. Price the changed JSON strings once,
    // oldest first; the complete request is checked again before dispatch.
    if (overflow > 0 && !view.folded) {
      const index = consumedToolContent(row.name, view.address ?? id, view.content, view.sourceLength);
      if (index !== view.content) {
        const saved = savings(view.content, index);
        if (saved > 0) {
          overflow -= saved;
          Object.assign(view, { content: index, folded: true, snippet: undefined });
        }
      }
    }
    carried.set(slot, { id, name: row.name, view, source });
    return { ...row, content: view.content, folded: view.folded };
  });
  if (carried.size) carriedReads.set(continuation, carried);
  return results;
}

// Store the reversible projection with this exact frame, outside persisted
// receipts and model input. Both ordinary and DSH adapters clone messages.
const expansions = new WeakMap();
const lookupCopies = new WeakMap();
const bookFrames = new WeakMap();
const workshopSelections = new WeakMap();
const trialSettingPages = new WeakMap();

// A page can be valid JSON without being a member of this batch. Check the
// original slot in code points after fitting, only for an observed trial.
function deliveredTrialPage(source, wire) {
  if (wire.id !== source.id || wire.toolCallId !== source.toolCallId ||
      wire.offset !== source.offset || wire.total_length !== source.length) return false;
  if (wire.offset === 0) return wire.next_offset === null && wire.content === source.content;
  const batch = JSON.parse(source.content);
  if (batch.source !== 'author-setting' || !Array.isArray(batch.items)) return false;
  const slots = settingReceiptSlots(batch);
  const index = slots.findIndex(slot => slot.offset === wire.offset);
  if (index < 0 || wire.next_offset !== wire.offset + slots[index].limit) return false;
  const item = batch.items[index];
  return item.source === 'author-setting' && typeof item.text === 'string' &&
    item.id === [...new Set(source.ids)][index] && wire.content === JSON.stringify(item);
}

// Only an explicit isolated observation keeps the delivered slots. A fresh
// attempt cannot inherit this table from a replayed first packet.
export function watchTrialSettingPages({ contextSelection }) {
  if (!contextSelection) return;
  const pages = new Map();
  trialSettingPages.set(contextSelection, pages);
  return (slot, row) => {
    const page = pages.get(slot);
    if (page && page.id === row.tool_call_id && page.wire === row.content) return JSON.parse(row.content).content;
  };
}

// Keep this invocation's selected rows, not a second selection over newer
// history. No author text or verifier is added to the packet or the save.
export function bindWorkshopSelection(request, entries) {
  workshopSelections.set(request.contextSelection, entries);
}

// Only a trial watching specific IDs needs to recompose a pure book slot.
// Dynamic entries split out of a group keep their own title and separator.
// Rebuild that exact wrapper rather than stripping arbitrary leading text.
export function workshopFrameVerifier({ contextSelection, messages }, watched) {
  const selected = workshopSelections.get(contextSelection);
  if (!selected?.length) return;
  const byId = new Map(selected.map(entry => [entry.id, entry]));
  if (byId.size !== selected.length) return;
  const frames = new Map();
  for (const [index, message] of messages.entries()) {
    const single = message.kind === 'worldbook-history' && !message.staticLore;
    const ids = single ? [message.worldbookEntryId] : message.worldbookEntryIds;
    if (!ids?.some(id => watched.has(id)) || new Set(ids).size !== ids.length) continue;
    const entries = ids.map(id => byId.get(id));
    if (entries.some(entry => !entry)) continue;
    const rows = entries.map(entry => ({ ...entry, placement: 'global_note',
      content: single ? entry.renderedContent ?? entry.content : entry.content }));
    const [frame] = insertWorkshopWorldbook(rows).messages;
    if (frame.content !== message.content || !isDeepStrictEqual(frame.worldbookEntryIds, ids)) continue;
    const bodies = new Map(rows.map(entry => [entry.id, entry.content]));
    frames.set(index, { role: message.role, frame, bodies, single });
  }
  return (index, row) => {
    const saved = frames.get(index);
    if (!saved || saved.role !== row.role || saved.frame.content !== row.content) return;
    if (saved.single ? row.kind === 'worldbook-history' && row.worldbookEntryId === saved.frame.worldbookEntryIds[0]
        : isDeepStrictEqual(saved.frame.worldbookEntryIds, row.worldbookEntryIds)) return saved.bodies;
  };
}

// A player, a plugin or a card can quote the same JSON. Only a slot bound
// by this writer build can identify a system frame after the loops clone it.
export function bindBookFrame(request, index, message, kind) {
  const key = request.contextSelection;
  if (!bookFrames.has(key)) bookFrames.set(key, new Map());
  bookFrames.get(key).set(index, { message, kind });
}

export function deliveredBookFrame(key, index, content) {
  const frame = bookFrames.get(key)?.get(index);
  if (!frame) return;
  const full = frame.message.content;
  const copy = lookupCopies.get(key);
  const compact = copy?.index === index && copy.content === full ? copy.compact
    : expansions.get(key)?.find(row => row.index === index && row.full === full)?.compact;
  if (content !== full && content !== compact) return;
  if (frame.kind === 'history') return { history: JSON.parse(content).historicalToolResults };
  const value = JSON.parse(content.slice(content.indexOf('\n') + 1));
  return { references: Array.isArray(value) ? value : [value] };
}

export function trackLookupCopy(request, message, withdraw, check, compact) {
  lookupCopies.set(request.contextSelection, { index: request.messages.indexOf(message), content: message.content, withdraw, check, compact });
}

// A replay has a fresh tool plan, even though its accepted messages are frozen.
export function rebindLookupCopy(current, replay) {
  const copy = lookupCopies.get(current.contextSelection);
  if (copy) lookupCopies.set(replay.contextSelection, copy);
  const comparison = sceneComparisons.get(current.contextSelection);
  if (comparison) sceneComparisons.set(replay.contextSelection, comparison);
  const reference = displayReferences.get(current.contextSelection);
  if (reference) displayReferences.set(replay.contextSelection, reference);
}

function bindExpansion(request, projection) {
  const key = request.contextSelection;
  expansions.set(key, [projection, ...(expansions.get(key) ?? [])]);
}

export function copyReadExpansions(source, target) {
  const binding = expansions.get(source.contextSelection);
  if (binding) expansions.set(target.contextSelection, binding);
  const frames = bookFrames.get(source.contextSelection);
  if (frames) bookFrames.set(target.contextSelection, frames);
  const selected = workshopSelections.get(source.contextSelection);
  if (selected) workshopSelections.set(target.contextSelection, selected);
  const guide = templateGuides.get(source.contextSelection);
  if (guide) templateGuides.set(target.contextSelection, guide);
}

function visibleHistory(messages) {
  const byId = new Map();
  for (const { historyTurnId, id, role, content } of messages) {
    if (role === 'assistant' && (historyTurnId || id)) byId.set('assistant:' + (historyTurnId ?? id), content);
    if (role === 'user' && (historyTurnId || id?.endsWith(':player')))
      byId.set('user:user-' + (historyTurnId ?? id.slice(0, -':player'.length)), content);
  }
  return byId;
}

// Search and follow-up reads must refer to the projected pair, including
// any author prompt edits, rather than recovering text from the save.
function recentExchange(request) {
  let visible;
  return id => {
    visible ??= visibleHistory(request.messages);
    return { player: visible.get('user:user-' + id), reply: visible.get('assistant:' + id) };
  };
}

// Both layouts have a host-owned tail. With caching disabled the projected
// pairs are inside it; the save supplies their IDs, never their text.
function nativeConversation(request, session, input) {
  const tail = request.messages.find(message => message.nativeWriterTail === 'directory' && message.role === 'user');
  if (!tail) return;
  const shown = JSON.parse(tail.content);
  if (shown.input !== input) return;
  let recent = recentExchange(request);
  if (shown.recentTurns) {
    const start = session.turns.length - shown.recentTurns.length;
    const pairs = new Map(shown.recentTurns.map(({ input, text }, i) => [session.turns[start + i].id, { player: input, reply: text }]));
    recent = id => pairs.get(id) ?? {};
  }
  return { items: shown.directory.items, recent, packed: !!shown.recentTurns };
}

export function nativeExchangeReading(request, session, input, memoryCycle, select) {
  const view = nativeConversation(request, session, input);
  if (!view?.items?.length) return;
  const row = select(view.items, view.recent, memoryCycle);
  if (!row) return;
  const content = '候选设定原文，仅供对照本支经历，不代表已触发：\n' + JSON.stringify(row);
  const projected = projectWriterImageText(content);
  if (projected.replaced || projected.diagnostics.length) return;
  return { row, message: { role: 'system', content } };
}

// Both deliberate reads and automatic background refer to actual reply
// floors, not turn counts. Comments and a pending player message take space.
function comparisonFloors(session, floorCount, { prior, dialogue, readIndices }) {
  const commands = Map.groupBy(session.commandMessages ?? [], item => item.afterTurns);
  const evidence = prior ? [prior, ...dialogue] : dialogue;
  const oldest = Math.min(evidence[0].index, ...readIndices), readFloors = [];
  let floor = floorCount - 1 - Number(!!session.pendingInput);
  for (let index = session.turns.length - 1; index >= oldest; index--) {
    floor -= commands.get(index + 1)?.length ?? 0;
    if (index >= evidence[0].index) evidence[index - evidence[0].index].floor = floor;
    if (readIndices.has(index)) readFloors.push(floor);
    floor -= 2;
  }
  return { evidence, readFloors };
}

export function bindSupplementComparison(request, lore, supplements, { session, input, memoryCycle, floorCount, assertCurrent }) {
  const view = nativeConversation(request, session, input);
  if (!view) return;
  const match = continuedReading(lore, session, input, memoryCycle, view.recent, supplements);
  if (!match?.prior) return;
  const { evidence } = comparisonFloors(session, floorCount, match);
  if (evidence.some(item => !item.turn.settled)) return;
  const { row, prior, dialogue } = match;
  const comparison = { id: row.id, supplementAt: dialogue[0].floor,
    priorReply: { replyFloor: prior.floor, text: prior.reply },
    dialogue: dialogue.map(({ player, floor }) => ({ player, replyFloor: floor })),
    check: 'supplementAt 是原条自动带入的答复楼，不是事件时间。相邻问答只供核对，先看是否同一人、同一物。分清原话、改口和实际履行；人物未必知情，谈妥不等于已做。' };
  sceneComparisons.set(request.contextSelection, { comparison, text: row.text, input, assertCurrent, fence: fenceOf(session),
    reader: request.tools[READ_SETTING_TOOL],
    pairs: evidence.map(({ turn, player, reply }) => ({ id: turn.id, player, reply })) });
}

// Unlike an older read, these originals already occupy one delivered page.
// Compare each source independently; two plausible rules must travel together.
export function bindRecentComparison(request, lore, frame, { session, input, memoryCycle, floorCount, reads, assertCurrent, requireCurrentRead }) {
  if (sceneComparisons.has(request.contextSelection)) return;
  const view = nativeConversation(request, session, input);
  if (!view) return;
  const originals = previousSettingReads(lore, reads.filter(read => read.distance <= 2));
  const shown = new Map(frame.rows.map(row => [row.id, row]));
  const matches = [];
  for (const group of Map.groupBy(originals, item => item.row.id).values()) {
    const match = continuedReading(lore, session, input, memoryCycle, view.recent, group);
    if (!match) continue;
    if (!isDeepStrictEqual(shown.get(match.row.id), match.row)) return;
    matches.push(match);
  }
  if (!matches.length) return;
  matches.sort((a, b) => a.dialogue[0].index - b.dialogue[0].index);
  const first = matches[0], start = first.dialogue[0].index;
  const { evidence } = comparisonFloors(session, floorCount, first);
  const comparison = {
    recentReads: matches.map(({ row, dialogue }) => ({ id: row.id, readAt: first.dialogue[dialogue[0].index - start].floor })),
    ...(first.prior && { priorReply: { replyFloor: first.prior.floor, text: first.prior.reply } }),
    dialogue: first.dialogue.map(({ player, floor }) => ({ player, replyFloor: floor })),
    check: 'readAt 是本支查阅所在的答复楼，不代表事件时间或人物知情。先接当前行动，分别核对原条适用的人、地点和事项。' +
      '有专门约定时勿直接套用通则。条件与后果逐项对应，不能把一项的凭据挪给另一项。区分当面原话、改口与转述；报价或答应不等于已经履行，收付以实际发生为准。',
  };
  sceneComparisons.set(request.contextSelection, { comparison, input, assertCurrent, requireCurrentRead, fence: fenceOf(session), packed: view.packed,
    reader: request.tools[READ_SETTING_TOOL],
    recent: { index: request.messages.indexOf(frame.message), content: frame.message.content },
    pairs: evidence.map(({ turn, player, reply }) => ({ id: turn.id, player, reply })) });
}

function offerSceneComparison(packet, plan, sent, withdrawnHints) {
  const source = sceneComparisons.get(packet.contextSelection);
  if (!source || !sameFence(packet, source.fence)) return;
  const base = writerReadFrame(packet);
  const tail = base.messages.find(row => row.role === 'user' && row.nativeWriterTail === 'directory');
  if (!tail) return;
  const page = JSON.parse(tail.content);
  if (page.input !== source.input) return;
  if (source.recent) {
    const original = base.messages[source.recent.index];
    if (original?.role !== 'system' || original.content !== source.recent.content || source.packed !== !!page.recentTurns) return;
  }
  // Other material can move the absolute slots. Require the same ordered
  // dialogue, with this background still anchored just before its question.
  let cursor = 0;
  function take(matches) {
    while (cursor < base.messages.length && base.messages[cursor] !== tail)
      if (matches(base.messages[cursor++])) return true;
    return false;
  }
  for (const [i, { id, player, reply }] of source.pairs.entries()) {
    if (source.packed) {
      const pair = page.recentTurns.at(i - source.pairs.length);
      if (pair?.input !== player || pair.text !== reply) return;
      continue;
    }
    if (!source.recent && i === 1 && !take(row => row.role === 'system' && row.kind === 'worldbook-history' && row.staticLore &&
        row.worldbookEntryId === source.comparison.id && row.content === source.text)) return;
    if (!take(row => row.role === 'user' && row.id === id + ':player' && row.content === player) ||
        !take(row => row.role === 'assistant' && (row.historyTurnId ?? row.id) === id && row.content === reply)) return;
  }
  source.assertCurrent?.();
  const { comparison } = source;
  const offer = settingComparison => offerWireContent(packet, plan, base, tail, JSON.stringify({ ...page, settingComparison }));
  // Re-read the final slots, not a cumulative read log. A later tool step
  // may have evicted the original while reusing its provider call ID.
  if (sent.size && source.reader) {
    const previous = new Set(comparison.recentReads?.map(row => row.id) ?? [comparison.id]);
    const current = new Set();
    let slot = 0;
    for (const message of base.messages) {
      if (message.role !== 'tool') continue;
      const prior = sent.get(slot++);
      if (!prior?.originalIds || prior.view.folded || message.tool_call_id !== prior.id) continue;
      if (message.content !== (withdrawnHints?.get(prior) ?? prior.view.content)) continue;
      for (const id of prior.originalIds) if (!previous.has(id)) current.add(id);
    }
    if (current.size && offer({ ...comparison, currentReadIds: [...current],
      check: comparison.check + 'currentReadIds 是本次另查到的原条。核清各自适用范围，勿把通则或别处的条件直接套在眼前。' })) return;
  }
  // A repeated read already carries its own floor annotation. Only add a
  // comparison if another complete original is still visible beside it.
  if (!source.requireCurrentRead) offer(comparison);
}

// The saved text never replaces an author-edited projection. A player
// question locates its reply; only settled snapshots supply state movement.
export function readComparison(request, lore, { session, pack, input, memoryCycle, floorCount, reads, projectedTurns }) {
  const view = nativeConversation(request, session, input);
  if (!view) return;
  const match = continuedReading(lore, session, input, memoryCycle, view.recent,
    previousSettingReads(lore, reads));
  if (!match) return;
  const { row, dialogue, prior, readIndices } = match;
  const recentStart = session.turns.length - 2;
  if (![...readIndices].some(index => index < recentStart)) return;
  const { evidence, readFloors } = comparisonFloors(session, floorCount, match);
  // When this original is already in the two-reply frame, the exchanges
  // are visible. Only the addresses of the actual reads are missing.
  if (dialogue[0].index >= recentStart) return { row, recent: {
    readAt: dialogue[0].floor, readFloors: readFloors.reverse(),
    check: 'readFloors 是本支同条查阅的答复楼，readAt 是其中最近一楼。按原话核起算条件、改口和实际履行。重读不顺延，也不代表接手的人知情。',
  } };
  const locate = historyStateActivity(session, pack, memoryCycle);
  // Reuse the complete pair produced by writerTurnProjection before either
  // layout was built. Only the private snapshot join uses the saved text.
  const start = session.turns.length - projectedTurns.length;
  const hits = [];
  if (locate) for (const { turn, index, floor, player, reply } of evidence) {
    const shown = projectedTurns[index - start];
    if (shown?.input === player && shown.text === reply) hits.push({ messageId: turn.id, index, floor, text: turn.text });
  }
  const activity = locate?.(hits, 0);
  const comparison = {
    readAt: dialogue[0].floor,
    ...(readFloors.length > 1 && { readFloors: readFloors.reverse() }),
    ...(prior && { priorReply: { replyFloor: prior.floor, text: prior.reply } }),
    dialogue: dialogue.map(({ player, floor }) => ({ player, replyFloor: floor })),
    ...(activity && { changedByFloor: activity.changedByFloor, numericShiftByFloor: activity.numericShiftByFloor }),
    check: (readFloors.length > 1
      ? '先接现问。readFloors 是本支同条查阅答楼，readAt 是其中最近一楼。核早先原话、起算条件与实际经过，重读不顺延。改口不改规，报价、承诺不等于履行。'
      : '先接当前问题，无关不重提。若承接旧事，按原条核适用人、时点、条件和后果。readAt 是当时查阅所在答复楼，' +
        '按上文问答顺序核对处境与后来改口，人物说法不改原规，报价、答应与已经履行分开。replyFloor 是本支消息下标。') +
      (activity ? 'changedByFloor 仅列该楼实际变动键，[]仅指状态未变，缺楼不推断。' : ''),
  };
  const message = recentReadMessage([{ ...row, comparison }]);
  const projected = projectWriterImageText(message.content);
  if (projected.replaced || projected.diagnostics.length) return;
  // Price the existing rule + conversation first. Only an actual object
  // change can justify reading its member paths from the settled snapshots.
  if (!activity || !Object.values(activity.changedByFloor).some(keys => keys.some(key => object(session.state[key]))))
    return { row, message };
  return { row, message, expand(room) {
    const [view] = historyActivityViews(locate(hits, room), 'numericShiftByFloor只标当时同键数值升降，不重放。现状看authoritativeState。');
    if (!view || !view.changedPathsByFloor && isDeepStrictEqual(view.numericShiftByFloor, activity.numericShiftByFloor)) return;
    return recentReadMessage([{ ...row, comparison: { ...comparison, ...view } }]);
  } };
}

// Only decorate the actual full row admitted by fitRecentReads. Never
// restore a reduced source from the catalogue or claim a second injection.
export function annotateRecentRead(request, frame, { row, recent }, fits, check) {
  if (!frame) return;
  const { message, rows } = frame;
  const slot = rows.findIndex(item => isDeepStrictEqual(item, row));
  if (slot < 0) return;
  const compact = message.content;
  const full = recentReadMessage(rows.with(slot, { ...row, comparison: recent })).content;
  const projected = projectWriterImageText(full);
  if (projected.replaced || projected.diagnostics.length) return;
  replaceProjection(request, message, full);
  if (!fits()) { replaceProjection(request, message, compact); return; }
  trackLookupCopy(request, message, undefined, check, compact);
}

export function visibleExchange(request) {
  // Capture only bound, complete rows before lossless source-label folding.
  // Checking the original prompt projection is needed only on a search miss.
  const { historyOmitted, memoryRetained } = request.contextSelection;
  const records = historyOmitted && memoryRetained && suppliedMemoryRecords(request);
  return {
    recent: recentExchange(request),
    recalled(pack, session, cycle) {
      if (!records?.size || changesHistoricalPrompt(pack)) return;
      const turns = [];
      const project = writerTurnProjection(pack, session);
      for (const item of records.values()) {
        const turn = recalledDiaryTurn(item, session, historyOmitted, cycle);
        if (!turn) continue;
        const shown = project(turn);
        if (shown.input === turn.input && shown.text === turn.text) turns.push(turn);
      }
      return turns;
    },
  };
}

// The tool log remains the original snippet. Only an accepted full delivery
// can supply a matching revision, and the log must still be readable now.
export function recentLiteralRead(request, plan, { history, corpus, nativeExchange }, receipts, { input, state, memoryCycle }) {
  const recent = history.slice(-2), cycle = memoryCycle ?? recent.at(-1)?.memoryCycle ?? 1;
  const exchange = recentExchange(request);
  let result;
  function* exchanges() {
    for (const prior of history) {
      if (prior.pendingArchive || (prior.memoryCycle ?? 1) !== cycle ||
          (prior.cardVersion ?? prior.bookReferences?.version ?? corpus.packVersion) !== corpus.packVersion) continue;
      const { player, reply } = exchange(prior.id);
      if (player && reply) yield { player, reply: corpus.autonomous ? narrativeSearchText(reply, nativeExchange?.pairs.get(prior)) : reply };
    }
  }
  for (const row of receipts) {
    if (row.name !== GREP_SETTINGS_TOOL || row.folded || row.currentLoreIds || row.input?.regex ||
        typeof row.input?.query !== 'string' || !row.input.query.trim()) continue;
    const turn = recent.find(t => t.id === row.turnId);
    if (!turn || turn.pendingArchive || (turn.memoryCycle ?? 1) !== cycle ||
        turn.bookReferences?.version !== corpus.packVersion || (turn.cardVersion ?? corpus.packVersion) !== corpus.packVersion) continue;
    const proofs = turn.bookReferences.literalReads;
    const proof = Array.isArray(proofs) && proofs.find(item => item?.receiptId === row.id);
    if (!proof) continue;
    const page = JSON.parse(row.content);
    if (page?.source !== 'author-setting-snippets' || page.total !== 1 || page.offset !== 0 ||
        page.truncated || page.bounded || page.items?.length !== 1 || !page.items[0]?.snippet) continue;
    const match = plan.recentLiteral(page.items[0], proof.revision);
    if (!match || projectWriterImageText(match.text).replaced) continue;
    if (!followsLookup(input, row.input, exchanges, state)) continue;
    if (result && result.id !== match.id) return;
    result = match;
  }
  return result;
}

function visibleDiary(visible, item) {
  const id = item.sourceId;
  if (item.kind !== 'story_diary' || item.id !== 'turn:' + id || item.sourceMessageId !== id ||
      !Number.isSafeInteger(item.sourceFloor)) return false;
  const player = visible.get('user:user-' + id), reply = visible.get('assistant:' + id);
  return player !== undefined && reply !== undefined && item.text === `玩家：${player}\n正文：${reply}`;
}

function recentMemoryPage({ result, memory, index }, fallback, supplied, visible) {
  const covered = memory.items.every(item => isDeepStrictEqual(supplied.get(item.id), item) || visibleDiary(visible, item));
  if (covered) return fallback && cheaperIndex(index, fallback) ? index : fallback;
  // Explicit reads may include machine-only content which the automatic view does not expose.
  if (result !== fallback && (projectWriterImageText(result.content).replaced ||
      memory.items.some(item => projectMachineHistory(item.text) !== item.text))) return fallback;
  const compact = compactMemoryContent(memory, result.content);
  return compact ? { ...result, content: compact.replacement } : result;
}

function priceOfRow(row) {
  // The receipt is JSON inside a message string. Its inner quotes are escaped twice.
  return estimateWorldBookTokens(JSON.stringify(JSON.stringify(row)));
}

function replaceProjection(request, message, content, fixed = false) {
  const delta = Buffer.byteLength(content) - Buffer.byteLength(message.content);
  const staticPrefixBytes = request.cache.staticPrefixBytes + (fixed ? delta : 0);
  const dynamicBytes = request.cache.dynamicBytes + (fixed ? 0 : delta);
  request.cache = { ...request.cache, staticPrefixBytes, dynamicBytes, staticShare: staticPrefixBytes / (staticPrefixBytes + dynamicBytes) };
  message.content = content;
}

export function retainHistoryPages(request, message, history, pages, spare, omitted = 0) {
  const rows = [];
  let visible, supplied, compactRows, changed = false, releasable = false;
  for (let i = history.length - 1; i >= 0; i--) {
    const projected = history[i], page = pages.get(projected.id);
    const fallback = i >= omitted ? projected : undefined;
    if (fallback) rows.push(fallback);
    if (!page) continue;
    if (page.pressureIndex && fallback === page.result) {
      compactRows ??= history.slice(omitted);
      compactRows[i - omitted] = page.pressureIndex;
      releasable = true;
    }
    const { hits, memory } = page;
    let result = page.result;
    if (memory) {
      supplied ??= suppliedMemoryRecords(request) ?? new Map();
      visible ??= visibleHistory(request.messages);
      result = recentMemoryPage(page, fallback, supplied, visible);
      if (!result) continue;
    }
    if (result !== fallback) {
      if (hits) {
        visible ??= visibleHistory(request.messages);
        if (hits.every(hit => visible.get(hit.role + ':' + hit.messageId) === hit.text)) continue;
      }
      // Allow for independent rounding and a list separator. The compact
      // log limits pointers, not which already-authorized pages can fit.
      const extra = priceOfRow(result) - (fallback ? priceOfRow(fallback) : 0) + 1;
      if (extra > spare) continue;
      // Don't undo a saving on a diary already present in the base log.
      // A page brought back from an index or omission remains optional.
      if (memory && fallback === page.result && extra <= 0) {
        compactRows ??= history.slice(omitted);
        compactRows[i - omitted] = result;
      }
      if (fallback) rows.pop();
      rows.push(result);
      spare -= extra;
      changed = true;
      if (hits) for (const hit of hits) visible.set(hit.role + ':' + hit.messageId, hit.text);
    }
    if (memory && !result.folded) for (const item of memory.items) supplied.set(item.id, item);
  }
  if (!changed && !releasable) return;
  const compact = releasable ? JSON.stringify({
    historicalToolResults: compactRows,
    ...(omitted && { omittedHistoricalToolResults: omitted }),
  }) : message.content;
  if (changed) {
    const missing = history.length - rows.length;
    replaceProjection(request, message, JSON.stringify({ historicalToolResults: rows.reverse(), ...(missing && { omittedHistoricalToolResults: missing }) }));
  }
  const full = message.content;
  if (estimateWorldBookTokens(JSON.stringify(full)) > estimateWorldBookTokens(JSON.stringify(compact)))
    bindExpansion(request, { index: request.messages.indexOf(message), compact, full });
}

// The transport may add its tool instructions to the first system row. Keep
// that suffix intact; never search the transcript for matching authored text.
export function retainKnowledgePrefix(request, full, fits) {
  const row = request.messages[0], compact = row.content;
  if (!full || full === compact) return;
  replaceProjection(request, row, full, true);
  if (!fits()) { replaceProjection(request, row, compact, true); return; }
  if (estimateWorldBookTokens(JSON.stringify(full)) > estimateWorldBookTokens(JSON.stringify(compact)))
    bindExpansion(request, { index: 0, compact, full });
}

// Yield navigation before earlier original pages. A plugin that still wouldn't
// fit must not cost the writer either expansion.
export function releaseReadExpansions(request, fits, { optional = false } = {}) {
  const restored = [];
  for (const { index, compact, full } of expansions.get(request.contextSelection) ?? []) {
    const row = request.messages[index];
    if (row?.role !== 'system' || (index === 0 ? !row.content.startsWith(full) : row.content !== full)) continue;
    const content = row.content;
    if (optional) restored.push({ index, row, content });
    replaceProjection(request, row, compact + content.slice(full.length), index === 0);
    if (fits()) return true;
  }
  for (const { index, row, content } of restored) replaceProjection(request, row, content, index === 0);
  return false;
}

function localCapacity(request) {
  const contextWindow = request.contextWindow ?? request.settingContext?.contextWindow;
  if (!Number.isSafeInteger(contextWindow) || contextWindow <= 0) return null;
  return { contextWindow, outputTokens: request.generation?.maxOutputTokens,
    inputTokens: messages => estimateWorldBookTokens(JSON.stringify({ messages, tools: request.tools })) };
}

function size(text) {
  let length = 0;
  for (const point of text) length++;
  return length;
}

function noRoom(current, capacity, messages) {
  const records = current.filter(({ record, result, duplicate }) => record.name === MEMORY_READ_TOOL && !result.isError && !duplicate);
  if (records.length && Number.isFinite(capacity.outputTokens)) {
    const ids = records.flatMap(({ record }) => record.input.ids);
    const tokens = records.reduce((sum, row) => sum + estimateWorldBookTokens(row.original), 0);
    return memoryContextExceeded(ids, tokens, capacity.inputTokens(messages), capacity.outputTokens, capacity.contextWindow);
  }
  if (current.length === 1) {
    const { record, result } = current[0];
    if (record.name === READ_SETTING_TOOL && record.reads.size && record.input.handle &&
        result.offset > 0 && result.offset < result.totalCharacters) {
      return failure('SETTING_CONTEXT_EXCEEDED',
        `当前剩余模型上下文无法容纳续读回执。已送达 ${result.offset}/${result.totalCharacters} 个正文字符，请减少历史或更换更大窗口模型`,
        { contextWindow: capacity.contextWindow, offset: result.offset, totalCharacters: result.totalCharacters });
    }
  }
  return failure('SETTING_CONTEXT_EXCEEDED', '当前模型没有足够空间接收原文并继续查阅，请减少历史或更换更大窗口模型');
}

// Only delivery-owned rows can create a continuation. Never infer a tool or a
// cursor from an arbitrary message which happens to contain similar JSON.
function nextReadCost({ msg, record, result, original }, ceiling) {
  if (result.isError) return 0;
  const id = msg.tool_call_id, wire = msg.content === original ? result : JSON.parse(msg.content);
  const cost = (name, input, needsAction = false) => {
    const needed = estimateToolCallTokens({ id, name, input });
    if (needsAction && needed > ceiling) return Infinity;
    return Math.min(needed, ceiling);
  };
  if (wire.duplicateRead) return cost(READ_TOOL_RESULT_TOOL, { id: wire.id, offset: 0 });
  if (record.name === MEMORY_READ_TOOL) return cost(record.name, { ids: [record.input.ids[0]] });
  if (record.name === SEARCH_HISTORY_TOOL) {
    if (wire.bounded) return cost(READ_TOOL_RESULT_TOOL, { id: wire.id, offset: wire.next_offset }, true);
    if (wire.next_offset == null) return cost(record.name, {});
    return cost(record.name, { ...record.input, offset: wire.next_offset }, true);
  }
  if (record.directory) {
    if (wire.continuation) return cost(record.directoryTool, wire.continuation.input, true);
    if (wire.relatedCursor) return cost(READ_SETTING_TOOL, { relatedCursor: wire.relatedCursor }, true);
    if (wire.nextOffset == null) return cost(record.directoryTool, record.input);
    return cost(record.directoryTool, { ...record.input, offset: wire.nextOffset }, true);
  }
  if (record.name === READ_TOOL_RESULT_TOOL) {
    return cost(record.name, { ...record.input, offset: wire.next_offset ?? wire.offset }, wire.next_offset != null);
  }
  if (result.items) {
    const slots = wire.items ?? wire.byRequest;
    const omitted = slots.find(item => item?.omitted || (item?.offset != null && !item.id));
    const cursor = slots.find(item => item?.relatedCursor)?.relatedCursor;
    if (cursor && !omitted) return cost(READ_SETTING_TOOL, { relatedCursor: cursor }, true);
    const page = cost(READ_TOOL_RESULT_TOOL, { id: record.view.address ?? id, offset: omitted?.offset ?? 0,
      ...(omitted?.limit && { limit: omitted.limit }) }, !!omitted);
    return cursor ? Math.max(page, cost(READ_SETTING_TOOL, { relatedCursor: cursor }, true)) : page;
  }
  if (wire.truncated && wire.handle) return cost(record.name, { handle: wire.handle, offset: wire.nextOffset }, true);
  if (wire.relatedCursor) return cost(record.name, { relatedCursor: wire.relatedCursor }, true);
  return cost(record.name, { id: result.id });
}

function readCapacity(plan, current) {
  if (plan.outputTokens != null) return plan;
  // A complete reply need not reserve the model's entire output ceiling. A
  // partial one has to leave room for at least one actual follow-up action.
  return { ...plan, get outputTokens() {
    let tokens = 1;
    for (const receipt of current) tokens = Math.max(tokens, nextReadCost(receipt, plan.maxAutoOutputTokens ?? Infinity));
    return tokens;
  } };
}

// Point to exact JSON values in the original receipt, including escapes.
function reserveRead({ msg: message, result, record, projected = result }, candidates) {
  if (!Array.isArray(result.items)) return;
  const slots = settingReceiptSlots(result);
  const raw = message.content;
  const meta = { bounded: true, id: record.view.address ?? message.tool_call_id, read_tool: READ_TOOL_RESULT_TOOL,
    total_length: size(projected === result ? raw : JSON.stringify(result)), next_offset: 0 };
  let pending = 0, compact = false;
  const render = () => {
    if (!pending) message.content = raw;
    else if (!compact) message.content = JSON.stringify({ ...meta, items: slots });
    else message.content = JSON.stringify({ ...meta, byRequest: slots.map(slot =>
      slot.notFound ? 'notFound' : slot.alreadyInjected && !slot.relatedCursor ? 'alreadyInjected' : slot.omitted ? { offset: slot.offset } : slot) });
  };
  for (const [index, item] of projected.items.entries()) {
    const pointer = slots[index], length = projected === result ? pointer.limit : size(JSON.stringify(item));
    if (typeof item.text !== 'string' || length <= size(JSON.stringify(pointer))) {
      if (item.alreadyInjected && !item.relatedCursor && result.items[index].alreadyInjected)
        (record.statusSlots ??= []).push({ index, id: pointer.id, offset: pointer.offset });
      slots[index] = item;
      continue;
    }
    pending++;
    candidates.push({ length, fill(fits) {
      slots[index] = item;
      pending--;
      render();
      if (!fits()) {
        slots[index] = pointer;
        pending++;
        render();
      }
    } });
  }
  render();
  return () => { compact = true; render(); };
}

// The smallest prefix has already been reserved alongside the other replies.
function expandPrefix(low, high, render, fits) {
  while (low < high) {
    const n = Math.ceil((low + high) / 2);
    render(n);
    if (fits()) low = n;
    else high = n - 1;
  }
  render(low);
}

// Estimate a source page without serializing the rest of a large archive.
// Price the actual next frame again once the sibling results are available.
function historyPage(plan, messages, id, count, remaining, page) {
  let result;
  const render = n => { result = page(n); };
  const fits = () => {
    const row = { role: 'tool', tool_call_id: id, content: JSON.stringify(result) };
    return plan.inputTokens([...messages, row]) + (plan.outputTokens ?? 1) <= plan.contextWindow;
  };
  while (count < remaining) {
    const next = Math.min(remaining, 2 * count);
    render(next);
    if (!fits()) {
      expandPrefix(count, next - 1, render, fits);
      break;
    }
    count = next;
  }
  return result ?? page(count);
}

function showHistory({ msg, result, original }, count) {
  msg.content = count === result.results.length ? original : JSON.stringify({ ...result,
    results: result.results.slice(0, count), next_offset: result.offset + count });
}

// Extra matches only spend spare capacity. If even the ordinary page won't
// fit, put back the originals and use the usual shared pressure policy.
function fitExtraHistory(current, fits) {
  const extra = current.filter(({ record, result, duplicate }) =>
    !duplicate && record.historyBase && result.results?.length > record.historyBase);
  if (!extra.length || fits()) return;
  for (const row of extra) showHistory(row, row.record.historyBase);
  if (fits()) {
    for (const row of extra) expandPrefix(row.record.historyBase, row.result.results.length, n => showHistory(row, n), fits);
  } else {
    for (const row of extra) row.msg.content = row.original;
  }
}

// Search offsets count whole matches. Only an oversized first match needs
// the separate read_tool_result address space (code points of the original JSON).
function reserveHistory(receipt, candidates, frameCost) {
  const { msg, result, original } = receipt;
  if (!result.results.length) return;
  const length = size(original), id = receipt.record.view.address ?? msg.tool_call_id;
  let chars;
  const page = count => showHistory(receipt, count);
  const excerpt = n => {
    const text = n === 1 ? original[0] : (chars ??= Array.from(original)).slice(0, n).join('');
    msg.content = JSON.stringify({ bounded: true, id, toolCallId: msg.tool_call_id, total_length: length,
      next_offset: n, read_tool: READ_TOOL_RESULT_TOOL, excerpt: text });
  };
  page(1);
  const first = msg.content, firstCost = frameCost();
  excerpt(1);
  if (firstCost <= frameCost()) msg.content = first;
  candidates.push({ length, fill(fits, autoOutput) {
    msg.content = original;
    if (fits()) return;
    msg.content = first;
    if (fits()) return expandPrefix(1, result.results.length - 1, page, fits);
    excerpt(1);
    const preferred = autoOutput && fits(autoOutput) ? autoOutput : 0;
    expandPrefix(1, length - 1, excerpt, () => fits(preferred));
  } });
}

function reservePage({ msg: message, result, projected, record }, candidates) {
  const setting = record.name === READ_SETTING_TOOL;
  if (setting && projected) result = projected;
  const imagePage = record.projection?.imagePage;
  const chars = imagePage ? undefined : Array.from(setting ? result.text : result.content);
  const length = imagePage ? deliveredPageLength(result, record.input) : chars.length;
  if (!length) return;
  const original = message.content;
  const handle = setting ? result.handle ?? randomUUID() : undefined;
  function render(n) {
    if (n === length) { message.content = original; return; }
    if (imagePage) { message.content = JSON.stringify(imagePage.render(n)); return; }
    const offset = result.offset ?? 0, end = offset + n;
    if (setting) {
      message.content = JSON.stringify({ id: result.id, title: result.title, source: result.source,
        text: chars.slice(0, n).join(''), handle, offset, nextOffset: end, truncated: true,
        ...(result.relatedCursor && { relatedCursor: result.relatedCursor }),
        totalCharacters: offset + chars.length, bounded: true, toolCallId: message.tool_call_id,
        read_tool: READ_TOOL_RESULT_TOOL, read_input: { id: record.view.address ?? message.tool_call_id, offset: 0 }, next_offset: 0 });
      return;
    }
    message.content = JSON.stringify({ ...result, content: chars.slice(0, n).join(''),
      next_offset: end < result.total_length ? end : null });
  }
  render(1);
  candidates.push({ length, fill(fits, autoOutput) {
    // The last page has no continuation envelope. Test it before searching
    // shorter prefixes: dropping the handle can make the full result cheaper.
    render(length);
    if (fits()) return;
    render(1);
    const preferred = autoOutput && fits(autoOutput) ? autoOutput : 0;
    expandPrefix(1, length - 1, render, () => fits(preferred));
  } });
}

// Keep full guides when a complete item fits. Only the mandatory first item
// can otherwise trap the reader on the same directory page indefinitely.
function reserveDirectory({ msg, record, result }, minimum) {
  const count = (result.items ?? result.relatedCatalog).length;
  const render = n => { msg.content = JSON.stringify(record.page(n)); };
  const first = record.page(minimum);
  const compact = minimum && !record.archive ? compactDirectoryItem(first) : first;
  const full = JSON.stringify(first), smaller = JSON.stringify(compact);
  msg.content = smaller.length < full.length ? smaller : full;
  return fits => {
    const reserved = msg.content;
    msg.content = full;
    if (!fits()) { msg.content = reserved; return; }
    expandPrefix(minimum, count, render, fits);
  };
}

function prioritizeSettingText(current) {
  for (const receipt of current) {
    if (!receipt.record.reads?.size) continue;
    const page = receipt.projected ?? receipt.result;
    const rows = page.items ?? [page];
    if (!rows.some(row => row.agentHint)) continue;
    const compact = page.items ? { ...page, items: rows.map(omitSettingHint) } : omitSettingHint(page);
    const content = JSON.stringify(compact);
    if (estimateWorldBookTokens(content) >= estimateWorldBookTokens(receipt.msg.content)) continue;
    receipt.projected = compact;
    receipt.msg.content = content;
  }
}

// Temporarily replace each optional directory by a continuation. Keep the raw
// receipt untouched: read_tool_result and progress use its original offsets.
function hasRelated({ record, result }) {
  return record.name === READ_SETTING_TOOL && !result.isError &&
    (result.items ?? [result]).some(item => item.relatedCatalog?.length);
}

function deferRelated(receipt) {
  const { msg } = receipt;
  const result = receipt.projected ?? receipt.result;
  const source = result.items ?? [result];
  const projected = JSON.parse(msg.content);
  receipt.projected = projected;
  for (const item of projected.items ?? [projected]) {
    if (!item.relatedCatalog?.length) continue;
    delete item.relatedCatalog;
    item.relatedCursor = randomUUID();
  }
  msg.content = JSON.stringify(projected);
  return fits => {
    const wire = JSON.parse(msg.content);
    for (const [i, item] of (wire.items ?? wire.byRequest ?? [wire]).entries()) {
      if (!item.relatedCursor) continue;
      const rows = source[i].relatedCatalog, cursor = item.relatedCursor;
      const render = count => {
        if (count === rows.length) delete item.relatedCursor;
        else item.relatedCursor = cursor;
        if (count) item.relatedCatalog = rows.slice(0, count);
        else delete item.relatedCatalog;
        msg.content = JSON.stringify(wire);
      };
      render(rows.length);
      if (fits()) continue;
      let low = 0, high = rows.length - 1;
      while (low < high) {
        const n = Math.ceil((low + high) / 2);
        render(n);
        if (fits()) low = n;
        else high = n - 1;
      }
      render(low);
    }
  };
}

// Separate per-entry costs from instructions shared by the entire next
// batch. Debit the latter only when a full text actually fits this request.
function completeMatch(msg, wire, entry, messages, capacity, shared) {
  const { id, title, text } = entry;
  const item = wire.items[0];
  if (item?.id !== id || item.alreadyInjected || !item.snippet) return;
  const call = msg.tool_call_id;
  const cost = content => estimateWorldBookTokens(JSON.stringify({ role: 'tool', tool_call_id: call, content }));
  const page = cost(msg.content);
  const overhead = page + estimateToolCallTokens({ id: call, name: READ_SETTING_TOOL, input: { id } }) +
    cost(JSON.stringify({ id, title, text: '', source: 'author-setting' }));
  if (estimateWorldBookTokens(text) > page + overhead + shared) return;
  // A replaced image is not a verbatim read. Keep the projected search
  // excerpt and leave the original available to an explicit read.
  if (projectWriterImageText(text).replaced) return;
  const { snippet, alreadyInjected, ...rest } = item;
  const full = JSON.stringify({ ...wire, items: [{ ...rest, text }] });
  const extra = Math.max(0, cost(full) - page - overhead);
  if (extra > shared) return;
  const original = msg.content;
  msg.content = full;
  if (capacity.inputTokens(messages) + capacity.outputTokens <= capacity.contextWindow)
    return { snippet: original, extra };
  msg.content = original;
}

// A previously delivered directory or a short repeat can outlive the text it
// referred to. Remove only claims about a chain that actually lost a page.
function currentSettingHints(content, folded, statusSlots) {
  if (!content.includes('"alreadyInjected"')) return content;
  const wire = JSON.parse(content);
  let changed = false;
  const check = item => {
    if (item?.alreadyInjected && folded(item.id)) {
      delete item.alreadyInjected;
      changed = true;
    }
  };
  // In compact form a status is only a string. Its slot refers to the
  // original status receipt, not to the full text provided by another call.
  for (const { index, id, offset } of statusSlots ?? []) {
    if (wire.byRequest?.[index] === 'alreadyInjected' && folded(id)) {
      wire.byRequest[index] = { offset };
      changed = true;
    }
  }
  for (const item of wire.items ?? wire.byRequest ?? [wire]) {
    check(item);
    for (const related of item?.relatedCatalog ?? []) check(related);
  }
  return changed ? JSON.stringify(wire) : content;
}

// A directory receipt is an addressable original. Show which texts the writer
// has in this packet without changing that receipt, its pagination or its cost
// of admission. A later fold invalidates the hint, not the directory itself.
function showSuppliedEntries(request, capacity, pages, folded) {
  const marked = [];
  for (const { msg, prior, wire, supplied } of pages) {
    if (prior.view.folded) continue;
    if (wire) {
      let added = false;
      for (const item of wire.items) {
        if (item.text || item.alreadyInjected || !supplied(item.id) || folded(item.id)) continue;
        item.alreadyInjected = true;
        added = true;
      }
      if (added) prior.presence = JSON.stringify(wire);
    }
    if (!prior.presence) continue;
    const content = currentSettingHints(prior.presence, folded);
    if (msg.content === content) continue;
    marked.push({ msg, original: msg.content });
    msg.content = content;
  }
  if (!marked.length) return;
  if (capacity.inputTokens(request.messages) + capacity.outputTokens > capacity.contextWindow) {
    for (const { msg, original } of marked) msg.content = original;
    return;
  }
  trimSettingDirectory(request, undefined, capacity);
}

export function createWriterReadDelivery(writerCapacity, mode) {
  const owner = Symbol('writer-read');
  const pending = new Map(), sent = new Map(), delivered = new Map();
  const foldedOnCarry = new Set();
  // A saved result and a new search can have the same label and identical
  // text. Only the object returned by this execution can identify a reread.
  const historyOrigins = new WeakMap();
  const completed = new Set();
  // Both adapters can rebuild legacy messages. Index exceptional addresses
  // and original lengths by transcript slot, not by a batch-local call ID.
  const sources = new Map(), batchSources = new Map();
  const foldConsumed = messages => foldConsumedToolResults(messages, { sources });
  // Only a new first page can establish a chain. A tail cannot restore a folded prefix.
  function notePage(item, id) {
    if (!item.truncated) completed.add(item.id);
    const offset = item.offset ?? 0;
    const chain = offset === 0 ? { ids: new Set(), next: 0 } : delivered.get(item.id);
    if (chain?.next !== offset) {
      delivered.set(item.id, null);
      return;
    }
    chain.ids.add(id);
    chain.next = item.truncated ? item.nextOffset : null;
    delivered.set(item.id, chain);
  }
  function folded(key) {
    const chain = delivered.get(key);
    return chain === null || (chain !== undefined && chain.next !== null);
  }
  function invalidate(id) {
    for (const [key, chain] of delivered) if (chain?.ids.has(id)) delivered.set(key, null);
  }
  // All calls validate before any page commits. Reserve each cursor at execution
  // time, separately from advancing it by the number of rows actually delivered.
  const relatedClaims = new Set(), readClaims = new Map();
  function projectRead(receipt) {
    const { result, msg } = receipt;
    const refresh = item => {
      // A sibling may have advanced this cursor after the status query ran.
      const sameBatchAs = item.alreadyRead && readClaims.get(item.id);
      if (sameBatchAs) return { id: item.id, source: item.source, sameBatchAs };
      if (!item.relatedCatalog) return item;
      return { ...item, relatedCatalog: item.relatedCatalog.map(row =>
        row.alreadyInjected && folded(row.id) ? { ...row, alreadyInjected: false } : row) };
    };
    receipt.projected = result.items ? { ...result, items: result.items.map(refresh) } : refresh(result);
    msg.content = JSON.stringify(receipt.projected);
  }
  let lastPlan, omittedLookup, compactLookup, rawAnswers;
  return {
    get known() { return !!lastPlan; },
    folded,
    foldConsumed,
    legacyRead(name, id, result, projection, address = id) {
      if (!lastPlan && (address !== id || projection?.bounded))
        batchSources.set(id, { address, length: projection?.totalChars });
      if (lastPlan || name !== READ_SETTING_TOOL || !id || result?.source !== 'author-setting') return;
      const wire = projection?.bounded ? JSON.parse(projection.content) : result;
      const displayed = wire.items ?? [wire];
      for (const [i, item] of (result.items ?? [result]).entries()) {
        if (typeof item.text !== 'string') continue;
        if (displayed[i]?.id === item.id && displayed[i].text === item.text) notePage(item, address);
        else delivered.set(item.id, null);
      }
    },
    foldLegacy(messages) {
      const before = messages.filter(m => m.role === 'tool').map(m => [m, m.content]);
      foldConsumed(messages);
      for (const [slot, [msg, content]] of before.entries()) {
        if (msg.content !== content) invalidate(sources.get(slot)?.address ?? msg.tool_call_id);
      }
    },
    begin(name, input, id) {
      if (!lastPlan || !id || !input || typeof input !== 'object') return;
      // One view per execution, not per provider alias. The engine keeps the
      // view only until this turn ends; the durable receipt stays separate.
      const view = {};
      const watch = record => {
        pending.set(id, record);
        return { view, onRepeat() { record.repeated = true; }, check(validate) { record.validate = validate; } };
      };
      // Standalone balanced callers retain the original addressable excerpt contract.
      if (writerCapacity && (name === MEMORY_READ_TOOL || name === MEMORY_DIRECTORY_TOOL ||
          (name === SEARCH_HISTORY_TOOL && (mode === 'balanced' || rawAnswers)))) {
        const record = { name, input, view, archive: true, directory: name === MEMORY_DIRECTORY_TOOL, directoryTool: name };
        return {
          ...watch(record),
          onDirectory(page) { if (mode !== 'off') record.page = page; },
          onHistory(project) { record.history = project; },
          onHistoryReceipt(receipt) { record.historyReceipt = receipt; },
          ...(name === SEARCH_HISTORY_TOOL && mode === 'balanced' && {
            onHistoryContinuation(locate) { record.historyContinuation = locate; },
            historyPage(messages, count, remaining, page) {
              record.historyBase = count;
              return historyPage(lastPlan, messages, id, count, remaining, page);
            },
          }),
        };
      }
      if ((directoryTools.has(name) && (mode === 'balanced' || (mode === 'aggressive' && delivered.size))) ||
          (name === READ_SETTING_TOOL && Object.hasOwn(input, 'relatedCursor'))) {
        const record = { view, directory: true, directoryTool: name, input };
        return { ...watch(record), owner, folded,
          ...(name === GREP_SETTINGS_TOOL && mode === 'balanced' && {
            offerMatch(entry, commit) { record.match = { entry, commit }; },
          }),
          claimRelated(key) {
            if (relatedClaims.has(key)) return false;
            relatedClaims.add(key);
            return true;
          },
          onDirectory(page, commit, refresh, supplied, order) { Object.assign(record, { page, commit, refresh, supplied, order }); },
          deferDirectory(result, repeated, known) {
            // Only this execution's original can defer the stop until the priced prefix is known.
            if (!record.order || record.order.full !== result || !record.validate) return false;
            record.directoryCheck = { repeated, known };
            return true;
          } };
      }
      // Off and the first aggressive search are priced by the tool itself.
      // Keep their final authority check without opting into managed paging,
      // folding, read progress or an extra follow-up token reservation.
      if (directoryTools.has(name)) return watch({ view, checkOnly: true });
      if (![READ_SETTING_TOOL, READ_TOOL_RESULT_TOOL].includes(name)) return;
      const record = { name, input, view, reads: new Map(), projection: bindReadProjection(input) };
      return {
        ...watch(record), owner,
        folded,
        pendingRead: key => readClaims.get(key),
        onRead(key, commit) {
          readClaims.set(key, id);
          if (completed.has(key) && folded(key)) record.recovery = true;
          record.reads.set(key, commit);
        },
        onRelated(key, commit) { (record.related ??= new Map()).set(key, commit); },
        onPage(commit, locateHistory, setting) {
          record.commitPage = commit;
          record.locateHistory = locateHistory;
          record.setting = setting;
        },
        onRange(range) { record.range = range; },
      };
    },
    async prepare(request, finalize, firstReader) {
      const plan = writerCapacity ? await writerCapacity(request) : localCapacity(request);
      request.signal?.throwIfAborted();
      if (!Number.isSafeInteger(plan?.contextWindow) || plan.contextWindow <= 0) {
        lastPlan = undefined;
        if (pending.size || sent.size) throw failure('SETTING_CONTEXT_EXCEEDED', '查阅期间模型窗口失效');
        if (batchSources.size) {
          const start = request.messages.findLastIndex(row => row.tool_calls?.length);
          let slot = 0;
          for (const [i, msg] of request.messages.entries()) {
            if (msg.role !== 'tool') continue;
            const source = i > start && batchSources.get(msg.tool_call_id);
            if (source) sources.set(slot, source);
            slot++;
          }
          batchSources.clear();
        }
        finalize?.([]);
        assertSettingContext(request);
        return;
      }
      const messages = request.messages, previous = [], current = [], liveArchive = new Map();
      const directoryChecks = [];
      if (!lastPlan) for (const [slot, prior] of carriedReads.get(request.continuation) ?? []) {
        // Only the selected attempt reaches the adapter. Let any later folds
        // advance this same execution's view for the next length continuation.
        const { source, view, name, id } = prior;
        Object.assign(source, view);
        sent.set(slot, { id, name, view: source });
        if (source.folded || name !== READ_SETTING_TOOL && !source.snippet) {
          // A new length continuation starts without the old delivery map.
          // Keep only the IDs that lost real text, never reconstruct a page.
          for (const key of source.settingTextIds ?? []) foldedOnCarry.add(key);
          continue;
        }
        const visible = JSON.parse(source.content);
        for (const item of visible.items ?? visible.byRequest ?? [visible]) if (item.text) notePage(item, source.address ?? id);
      }
      // Both adapters rebuild tool messages in transcript order. A call alias
      // is unique within a batch, not across successive model responses.
      let slot = 0, rawAnswerVisible = false;
      const batch = messages.findLastIndex(msg => msg.tool_calls?.length);
      for (const [i, msg] of messages.entries()) {
        if (msg.role !== 'tool') continue;
        const id = msg.tool_call_id, prior = sent.get(slot);
        if (prior?.checkOnly && prior.id === id) {
          if (msg.content === prior.original) directoryChecks.push(prior);
        } else if (prior && prior.id === id) {
          msg.content = prior.view.content;
          if (prior.archiveKey) liveArchive.set(prior.archiveKey, { address: prior.view.address ?? id, content: msg.content });
          if (!prior.view.folded) previous.push({ msg, prior, slot });
        } else if (i > batch && pending.has(id)) {
          const record = pending.get(id), original = msg.content;
          if (record.finalPage !== undefined) msg.content = record.finalPage;
          const result = JSON.parse(msg.content);
          const receipt = record.historyReceipt;
          const tails = record.history && result.results?.length && displayReferences.has(request.contextSelection)
            ? record.history(request, result.results, 0) : undefined;
          if (receipt?.content === msg.content && (tails || mode === 'balanced' && record.history && result.results?.length))
            historyOrigins.set(receipt, { ...tails, content: receipt.content });
          if (record.checkOnly) {
            if (!result.isError && record.validate)
              directoryChecks.push({ slot, id, original, checkOnly: true, validate: record.validate,
                hasPage: Boolean(result.items?.length) });
          } else if (rawAnswers && record.name === SEARCH_HISTORY_TOOL) {
            // Observe the unmodified receipt without enrolling it in paging,
            // folding or state annotations. Call IDs can repeat across batches.
            if (tails?.readLatest) rawAnswers.set(slot, { id, content: msg.content });
          } else current.push({ slot, msg, record, result, original });
        }
        const answer = rawAnswers?.get(slot);
        if (answer && answer.id === id && answer.content === msg.content) rawAnswerVisible = true;
        slot++;
      }
      for (const receipt of current) {
        const { record, result, msg } = receipt;
        // Reuse only an identical, still visible result. The same IDs can have new overlays.
        if (mode === 'balanced' && record.archive && !result.isError && record.finalPage === undefined) {
          const key = canonicalToolReadKey(record.name, record.input);
          const live = liveArchive.get(key);
          if (live?.content === msg.content) {
            receipt.duplicate = live.address;
            msg.content = duplicateReadContent(receipt.duplicate);
          } else {
            receipt.archiveKey = key;
            liveArchive.set(key, { address: record.view.address ?? msg.tool_call_id, content: msg.content });
          }
        }
        if (record.name === READ_SETTING_TOOL && !result.isError &&
            (result.items ?? [result]).some(item => item.alreadyRead && readClaims.has(item.id))) projectRead(receipt);
      }
      const capacity = readCapacity(plan, current);
      const frameCost = (preferred = 0) => {
        request.signal?.throwIfAborted();
        return capacity.inputTokens(messages) + Math.max(preferred, capacity.outputTokens);
      };
      const fits = preferred => frameCost(preferred) <= capacity.contextWindow;
      // Both adapters rebuild each tool frame from the initial messages. If the
      // route can't carry this optional source, retire it for this attempt.
      const copy = lookupCopies.get(request.contextSelection);
      // Both loops reconstruct the initial messages on tool follow-ups.
      // Keep a constrained copy constrained, without withdrawing its source.
      if (copy?.compact && !omittedLookup && (compactLookup || !fits())) {
        const message = messages[copy.index];
        if (message?.role === 'system' && message.content === copy.content) {
          replaceProjection(request, message, copy.compact);
          compactLookup = true;
        }
      }
      // An annotation can be removed, its already admitted original cannot.
      if (copy?.withdraw && (omittedLookup || !lastPlan && !fits())) {
        const message = messages[copy.index];
        if (message?.role === 'system' && (message.content === copy.content || compactLookup && message.content === copy.compact)) {
          replaceProjection(request, message, '');
          messages.splice(copy.index, 1);
          if (!omittedLookup) {
            copy.withdraw(request);
            for (const row of new Set([...(request.worldbookTrace ?? []), ...(request.settingInjectionTrace ?? [])])) {
              if (row.messageIndex > copy.index) row.messageIndex--;
              if (row.historyMessageIndex > copy.index) row.historyMessageIndex--;
            }
            omittedLookup = true;
          }
        }
      }
      const reading = current.some(({ record, result }) => !result.isError &&
        (record.reads?.size || record.commitPage || record.name === MEMORY_READ_TOOL || record.name === SEARCH_HISTORY_TOOL));
      // An optional one-hop continuation can wait for the next call. It must
      // not displace a live catalogue or a page the writer has already read.
      const linked = current.filter(hasRelated);
      const continuations = reading ? current.filter(({ record, result }) =>
        record.directory && record.page && result.relatedCatalog?.length) : [];
      const deferLinks = () => {
        if ((!linked.length && !continuations.length) || fits()) return [];
        return [...continuations.map(row => reserveDirectory(row, 0)), ...linked.map(deferRelated)];
      };
      fitExtraHistory(current, fits);
      let related = deferLinks();
      const canFold = previous.length && mode !== 'off';
      const pressure = canFold && ((lastPlan && mode === 'aggressive') || !fits());
      const pinned = new Set();
      let releasedMatch = false;
      if (pressure) {
        // A reference is valid only while its source stays in this packet.
        for (const { record, result, duplicate } of current) {
          if (duplicate) pinned.add(duplicate);
          if (record.name !== READ_SETTING_TOOL) continue;
          for (const item of result.items ?? [result]) {
            if (item.alreadyInjected) for (const id of delivered.get(item.id)?.ids ?? []) pinned.add(id);
          }
        }
        for (const { msg, prior: { view, id } } of previous) {
          if (!view.snippet || pinned.has(view.address ?? id)) continue;
          const before = frameCost();
          msg.content = view.snippet;
          if (frameCost() >= before) { msg.content = view.content; continue; }
          dropSettingRead(request.settingContext, view.content);
          view.content = msg.content;
          delete view.snippet;
          releasedMatch = true;
          invalidate(view.address ?? id);
          if (fits()) break;
        }
      }
      if (expansions.has(request.contextSelection) && !fits()) releaseReadExpansions(request, fits);
      if (current.length && !fits()) prioritizeSettingText(current);
      const foldPages = pressure && ((lastPlan && mode === 'aggressive') || !fits());
      if (foldPages) for (const { msg, prior } of previous) {
        const { view, name, id } = prior;
        if (pinned.has(view.address ?? id)) continue;
        const index = consumedToolContent(name, view.address ?? id, msg.content, view.sourceLength);
        if (index === msg.content) continue;
        if (name === READ_SETTING_TOOL || view.snippet) dropSettingRead(request.settingContext, msg.content);
        msg.content = index;
        Object.assign(view, { content: index, folded: true });
        delete view.snippet;
        prior.archiveKey = prior.validate = undefined;
        invalidate(view.address ?? id);
        if (!lastPlan && fits()) break;
      }
      // Always start from the original view. If a later read restores the
      // chain, its surviving short receipts can again describe this frame.
      if (!lastPlan && foldedOnCarry.size) {
        // An independently injected original in the new frame remains valid.
        for (const row of request.settingInjectionTrace ?? []) {
          if (row.source !== 'tool-read' && (row.disposition === 'injected' || row.disposition === 'static-cooldown'))
            foldedOnCarry.delete(row.entryId);
        }
      }
      const missing = key => delivered.has(key) ? folded(key) : foldedOnCarry.has(key);
      let withdrawnHints;
      if (delivered.size || foldedOnCarry.size) for (const { msg, prior } of previous) {
        if (prior.view.folded || prior.name !== READ_SETTING_TOOL && !directoryTools.has(prior.name)) continue;
        const content = currentSettingHints(msg.content, missing, prior.view.statusSlots);
        // A sibling lost its short hint, not this slot's full original. Bind
        // only this frame's exact projection; keep the receipt for later frames.
        if (prior.originalIds && msg.content === prior.view.content && content !== msg.content)
          (withdrawnHints ??= new Map()).set(prior, content);
        msg.content = content;
      }
      if (foldPages || releasedMatch) {
        // Only refresh the projection. Original receipts remain addressable
        // by their original JSON offsets, including in a mixed batch.
        for (const receipt of current) {
          if (!receipt.record.refresh || receipt.record.finalPage !== undefined || receipt.result.isError) continue;
          receipt.result = receipt.record.refresh();
          receipt.msg.content = JSON.stringify(receipt.result);
        }
        for (const receipt of linked) projectRead(receipt);
        related = deferLinks();
        if (linked.length && !fits()) prioritizeSettingText(linked);
      }
      if (current.length && !fits()) {
        trimSettingDirectory(request, undefined, capacity);
        if (!fits()) {
          const candidates = [], compact = [], directories = [];
          for (const receipt of current) {
            const { record, result, duplicate } = receipt;
            if (result.isError || duplicate || record.name === MEMORY_READ_TOOL) continue;
            if (record.name === SEARCH_HISTORY_TOOL) reserveHistory(receipt, candidates, frameCost);
            else if (record.directory) {
              if (record.page && record.finalPage === undefined && !(reading && result.relatedCatalog) && (result.items ?? result.relatedCatalog).length)
                directories.push(reserveDirectory(receipt, 1));
            } else if (record.name === READ_TOOL_RESULT_TOOL || typeof result.text === 'string') reservePage(receipt, candidates);
            else {
              const reduce = reserveRead(receipt, candidates);
              if (reduce) compact.push(reduce);
            }
          }
          if (!fits()) {
            for (const reduce of compact) reduce();
            if (!fits()) throw noRoom(current, capacity, messages);
          }
          const autoOutput = plan.outputTokens == null ? plan.maxAutoOutputTokens : undefined;
          for (const candidate of candidates.sort((a, b) => a.length - b.length)) candidate.fill(fits, autoOutput);
          for (const expand of directories) expand(fits);
        }
      }
      for (const expand of related) expand(fits);
      // Record progress for real reads in mixed batches. Directories do not
      // count towards the number of calls that delivered new source text.
      const changedTools = finalize?.(current.filter(({ record }) => !record.directory && !record.archive), current);
      // No cursor, read, or progress has committed. Repack from the originals
      // if the stop decision needs to include the cost of tool declarations.
      if (changedTools === 'reproject') return changedTools;
      const finalPlan = changedTools && writerCapacity ? await writerCapacity(request) : plan;
      request.signal?.throwIfAborted();
      if (!finalPlan) throw failure('SETTING_CONTEXT_EXCEEDED', '查阅期间模型窗口失效');
      const finalCapacity = readCapacity(finalPlan, current);
      // A locator can use only spare space in the actual first frame. It is
      // neither an injected entry nor part of later tool or continuation turns.
      if (firstReader && writerCapacity && mode === 'balanced' && !request.continuation &&
          request.toolChoice !== 'none' && request.tools.some(tool => tool.function.name === READ_SETTING_TOOL)) {
        const scene = messages.find(m => m.kind === 'writer-context' && m.role === 'system');
        const reserve = finalPlan.outputTokens ?? finalPlan.maxAutoOutputTokens;
        if (scene && Number.isSafeInteger(reserve) && reserve > 0) {
          const hint = actionReadHint(firstReader, request, recentExchange(request));
          if (hint) {
            const content = scene.content + '\n' + hint;
            const trial = messages.map(m => m === scene ? { ...scene, content } : m);
            if (finalPlan.inputTokens(trial) + reserve <= finalPlan.contextWindow) replaceProjection(request, scene, content);
          }
        }
      }
      // Without a host route, report the same message and tool arrays as the
      // preview. Admission still checks the whole envelope, including its keys.
      if (!writerCapacity && !fits()) trimSettingDirectory(request, undefined, finalCapacity);
      assertSettingContext(request, writerCapacity ? finalCapacity : undefined);
      if (!omittedLookup) copy?.check?.();
      if ((current.length || previous.length || (!writerCapacity && request.settingContext?.contextKnown)) &&
          finalCapacity.inputTokens(messages) + finalCapacity.outputTokens > finalCapacity.contextWindow)
        throw noRoom(current, finalCapacity, messages);
      const memoryReads = [];
      function validatePage(message, record) {
        const sources = record.validate?.(message.content);
        if (record.name === MEMORY_READ_TOOL && record.validate) {
          const view = mode === 'balanced' ? record.view : undefined;
          if (view || sources?.length) memoryReads.push({ message, sources, view });
        }
      }
      const retryPages = new Map();
      for (const page of directoryChecks) {
        page.validate();
        sent.set(page.slot, page);
        if (page.hasPage) retryPages.set(page.slot, { id: page.id, content: page.original, validate: page.validate });
      }
      for (const { msg, prior } of previous) {
        if (prior.name === READ_SETTING_TOOL && prior.view.folded) continue;
        validatePage(msg, prior);
      }
      for (const { record, result, msg, duplicate } of current) if (!result.isError && !duplicate) validatePage(msg, record);
      const directories = previous.filter(({ prior }) => prior.presence);
      const history = previous.filter(({ prior }) => prior.history && !prior.view.folded);
      const pages = [];
      const historyParts = new Map();
      function includePart({ origin, start, text }, msg) {
        if (!historyParts.has(origin)) historyParts.set(origin, { parts: [] });
        const page = historyParts.get(origin);
        page.parts.push([start, text]);
        if (msg) page.last = msg;
      }
      for (const { msg, prior } of previous) {
        if (prior.view.folded || msg.content !== prior.view.content) continue;
        if (prior.historySlice) pages.push({ msg, slice: prior.historySlice });
        if (prior.historyPart) includePart(prior.historyPart, prior.historySlice && msg);
      }
      let shared;
      for (const { slot, msg, record, result, archiveKey, duplicate, original } of current) {
        const id = msg.tool_call_id, wire = JSON.parse(msg.content);
        if (msg.content !== original) record.view.sourceLength = size(original);
        // A retained page can still contain old source text after the original has been folded.
        const recheck = record.archive || record.name === READ_TOOL_RESULT_TOOL || directoryTools.has(record.directoryTool);
        const validate = recheck && !wire.isError && !duplicate ? record.validate : undefined;
        record.view.content = msg.content;
        const prior = { id, name: record.name ?? record.directoryTool, view: record.view, validate, archiveKey };
        // A relatedCursor is spent on commit. Do not replay its one-use check
        // when validating the generation behind a directory or a direct read.
        const hasSetting = directoryTools.has(record.directoryTool) ? wire.items?.length
          : record.name === READ_SETTING_TOOL && (wire.items ?? wire.byRequest ?? [wire])
            .some(item => item.text || item.relatedCatalog?.length);
        const hasHistory = record.name === SEARCH_HISTORY_TOOL && (wire.results?.length || wire.excerpt);
        const hasSlice = record.name === READ_TOOL_RESULT_TOOL && wire.content?.length;
        if ((hasSetting || hasHistory || hasSlice) && !wire.isError && !duplicate) {
          prior.retryCheck = record.validate;
          if (record.name === READ_SETTING_TOOL) prior.validate = record.validate;
        }
        sent.set(slot, prior);
        if (record.history && !duplicate && !wire.isError) {
          const origin = historyOrigins.get(record.historyReceipt);
          if (origin && mode === 'balanced') {
            // Retain only the verified comparison, never the search callback
            // with its unpaged match list. A prefix alone cannot show it.
            origin.view = record.view;
            origin.fence = fenceOf(request);
            if (msg.content !== origin.content)
              origin.activity = record.history(request, result.results, finalPlan.contextWindow)?.activity;
          }
          if (wire.results?.length) history.push({ msg, prior, wire, project: record.history,
            origin: origin?.view && msg.content === origin.content ? origin : undefined });
          if (wire.excerpt && origin) {
            prior.historyPart = { origin, start: 0, text: wire.excerpt };
            includePart(prior.historyPart);
          }
        }
        if (wire.isError || record.archive) continue;
        if (record.directory) {
          const checkRelated = record.commit?.(wire);
          if (record.directoryTool === READ_SETTING_TOOL && checkRelated) {
            prior.validate = checkRelated;
            prior.retryCheck = checkRelated;
          }
          const match = record.match;
          if (match && !readClaims.has(match.entry.id) && !delivered.has(match.entry.id)) {
            shared ??= estimateWorldBookTokens(readFollowupRules(request));
            const full = completeMatch(msg, wire, match.entry, messages, finalCapacity, shared);
            if (full) {
              shared -= full.extra;
              Object.assign(record.view, { snippet: full.snippet, content: msg.content, sourceLength: size(original) });
              record.view.literalRevision = match.commit();
              record.view.settingTextIds = [match.entry.id];
              notePage(match.entry, record.view.address ?? id);
              trimSettingDirectory(request, undefined, finalCapacity);
              continue;
            }
          }
          if (record.supplied && wire.items?.length) directories.push({ msg, prior, wire, supplied: record.supplied });
          continue;
        }
        if (record.name === READ_TOOL_RESULT_TOOL) {
          record.commitPage?.(msg.content);
          record.range?.commit?.(deliveredPageLength(wire, record.input));
          const source = record.setting;
          const observed = trialSettingPages.get(request.contextSelection);
          if (observed && source && deliveredTrialPage(source, wire))
            observed.set(slot, { id, wire: msg.content });
          if (record.locateHistory && writerCapacity) {
            const end = wire.next_offset ?? wire.total_length;
            const source = record.locateHistory(wire, receipt => {
              const origin = historyOrigins.get(receipt);
              if (!origin) return;
              prior.historyPart = { origin, start: wire.offset, text: wire.content };
              includePart(prior.historyPart, msg);
            });
            prior.historySlice = { id: wire.id, start: wire.offset, end, source };
            pages.push({ msg, slice: prior.historySlice });
          }
          continue;
        }
        if (record.statusSlots && wire.byRequest?.includes('alreadyInjected')) record.view.statusSlots = record.statusSlots;
        const items = wire.items ?? wire.byRequest ?? [wire];
        // A single ids call can have a missing member without being an error.
        prior.settingText = record.name === READ_SETTING_TOOL && items.length > 0 &&
          items.every(item => record.reads.has(item.id) && typeof item.text === 'string' && item.text.length);
        for (const item of items) {
          if (item.alreadyInjected && item.relatedCursor) record.related?.get(item.id)?.(item);
          if (typeof item.text !== 'string') continue;
          const reader = record.reads.get(item.id)?.(item);
          if (reader && reader === sceneComparisons.get(request.contextSelection)?.reader)
            (prior.originalIds ??= []).push(item.id);
          (record.view.settingTextIds ??= []).push(item.id);
          notePage(item, record.view.address ?? id);
        }
        const receipt = record.projection.receipt;
        if (wire.bounded && receipt) receipt.content = JSON.stringify({ ...JSON.parse(receipt.content), projectionBounded: true });
      }
      // The same batch can contain both a directory and a read, in either order.
      if (directories.length) showSuppliedEntries(request, finalCapacity, directories, folded);
      for (const { msg, slot } of [...previous, ...current]) {
        const page = sent.get(slot);
        if (page.retryCheck && !page.view.folded)
          retryPages.set(slot, { id: page.id, content: msg.content, validate: page.retryCheck,
            settingText: page.settingText });
      }
      if (retryPages.size) retryReadPages.set(request, retryPages);
      if (history.length) showHistoryActivity(request, finalPlan, history);
      offerTemplateGuide(request, finalPlan);
      if (writerCapacity) {
        offerMemoryNotes(request, finalPlan, memoryReads);
        offerSceneComparison(request, finalPlan, sent, withdrawnHints);
        const restored = [];
        let restoredPrevious;
        for (const [origin, { parts, last }] of historyParts) {
          if (!completeHistoryPage(origin.content, parts)) continue;
          if (origin.readLatest) rawAnswerVisible = true;
          restoredPrevious ??= origin.readPreviousFloor;
          if (last && origin.activity && sameFence(request, origin.fence) && (origin.view.folded || origin.view.content !== origin.content))
            restored.push({ msg: last, activity: origin.activity });
        }
        const later = history.length && offerHistoryTails(request, finalPlan, history, restoredPrevious);
        offerDisplayReference(request, finalPlan, history, rawAnswerVisible);
        if (mode !== 'balanced' && displayReferences.has(request.contextSelection)) rawAnswers ??= new Map();
        if (later && !rawAnswerVisible) offerLaterHistoryTail(request, finalPlan, later, sent);
        if (pages.length) offerHistorySources(request, finalPlan, pages);
        if (restored.length) offerRestoredActivity(request, finalPlan, restored);
        offerHudLabels(request, finalPlan);
      }
      lastPlan = finalPlan;
      pending.clear();
      relatedClaims.clear();
      readClaims.clear();
    },
  };
}
