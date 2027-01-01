// SPDX-License-Identifier: AGPL-3.0
import { sameFence } from './protocol.mjs';
import { currentDiaryGuard, recalledDiaryHit, watchDiaryPage } from './memory.mjs';
import { MEMORY_READ_TOOL } from './memory-tools.mjs';
import { SEARCH_HISTORY_TOOL } from './history-search-tool.mjs';
import { completeHistoryPage, indexedHistoryTurn, READ_TOOL_RESULT_TOOL } from './tool-result-pruner.mjs';
import { isSceneContinuation } from './writer-output-contract.mjs';
import { projectWriterImageText } from './writer-image-projection.mjs';
import { historyStateActivity } from './writer-state-projection.mjs';

// A retry has fresh tools even when it reuses an interrupted packet. Its
// handler wrapper preserves the declaration, not the serialized wire copy.
const sources = new WeakMap();
const recalledPages = new WeakMap();
const reader = request => request.tools?.[SEARCH_HISTORY_TOOL]?.parameters;
const skill = '查阅旧约：若这一步取决于旧约或收付，核对原话和后来的变化。说法可能已换，查史可从旧依据的下一楼起填 from_floor，留空 query，按 next_offset 续读。没核清别把旧说当现状；闲聊不用翻查。';
const action = '查后核对：按楼号先后看原话和后来的改口。谁跟谁约了什么、谁知道、条件到了吗？分清问价、约定和实际履行。只付一部分或另付一笔，不能据此认定已结清。记现况时沿用有据的前值，只改实际发生的部分，不拿示例补账。'
  + '\npairs 是同轮的[玩家输入楼,答文楼]，inputs、replies 只核到一侧。';

export function bindHistoryReview(request, source) {
  sources.set(reader(request), source);
}

export function bindReviewDiary(request, message, memory, prefix, compact) {
  const source = sources.get(reader(request));
  const diary = { message, memory, prefix, compact };
  if (source) source.diary = diary;
  // The request's tool declarations are replaced on the wire. Both drivers
  // retain this selection and the host's tail marker, not the cloned row.
  if (compact) recalledPages.set(request.contextSelection, diary);
}

// The two drivers both retain the execution's view while rebuilding messages.
// Only that instance can connect a validated point read to its committed turn.
const diaryViews = new WeakMap(), annotatedPages = new WeakMap();
export function bindReviewRead(request, receipt, page, view) {
  const source = sources.get(reader(request));
  if (!source || page.status !== 'complete' || page.truncated !== false) return;
  const items = watchDiaryPage(page, receipt.content);
  source.points?.set(receipt, items);
  if (view && source.pack) diaryViews.set(view, { source, receipt, items,
    index: source.currentToolResults.length, context: request.contextSelection });
}

export function pointReadActivity(packet, view, message) {
  const record = diaryViews.get(view);
  if (!record || view.folded || record.context !== packet.contextSelection) return;
  const { source, receipt, items, index } = record;
  if (!sameFence(source.session, packet) || source.currentToolResults[index] !== receipt ||
      receipt.toolCallId !== message.tool_call_id || message.content !== view.content) return;
  const original = message.content;
  if (original !== receipt.content && projectWriterImageText(receipt.content).text !== original) return;
  const { session, pack, memoryCycle } = source;
  const eligible = currentDiaryGuard(packet.assertMemoryAccess);
  const hits = [], witnesses = [];
  for (const item of items() ?? []) {
    if (eligible && !eligible(item)) continue;
    if (original !== receipt.content && projectWriterImageText(JSON.stringify(item)).replaced) continue;
    const hit = recalledDiaryHit(item, session, session.turns.length, memoryCycle);
    if (hit) { hits.push(hit); witnesses.push(item); }
  }
  if (!hits.length) return;
  const activity = historyStateActivity(session, pack, memoryCycle)?.(hits, 0);
  if (activity) return { activity, admitted(row, prior) {
    annotatedPages.set(row, { receipt, original, witnesses, prior, content: row.content });
  } };
}

// Repricing can yield after this page was annotated. A pin removes a witness,
// not permission to read its text. Never edit the saved receipt or a lookalike.
function revisedActivity(content, witnesses, eligible) {
  let page;
  for (const item of witnesses) {
    if (eligible(item)) continue;
    if (!page) {
      page = JSON.parse(content);
      if (!page.changedByFloor) return;
    }
    for (const key of ['changedByFloor', 'numericShiftByFloor', 'changedPathsByFloor']) {
      if (!page[key]) continue;
      delete page[key][item.sourceFloor];
      if (!Object.keys(page[key]).length) delete page[key];
    }
  }
  return page;
}

export function revisedDiaryPage(message, eligible, selection) {
  if (message.role === 'tool') {
    const note = annotatedPages.get(message);
    if (!note || message.content !== note.content) return;
    const page = revisedActivity(note.content, note.witnesses, eligible);
    if (page) return page.changedByFloor ? JSON.stringify(page) : note.prior;
    return;
  }
  const diary = recalledPages.get(selection);
  if (!diary || !sameDiarySlot(message, diary.message)) return;
  const { prefix, compact, memory } = diary;
  if (!message.content.startsWith(prefix) || !message.content.startsWith(compact.replacement, prefix.length)) return;
  const page = revisedActivity(compact.replacement, memory.items, eligible);
  if (!page) return;
  if (!page.changedByFloor) delete page.stateNote;
  return prefix + JSON.stringify(page) + message.content.slice(prefix.length + compact.replacement.length);
}

function sameDiarySlot(row, message) {
  return row.role === message.role && (message.nativeWriterTail
    ? row.nativeWriterTail === message.nativeWriterTail : row.kind === 'writer-context');
}

function currentTurn(turn, { session, memoryCycle }) {
  return turn.settled && !turn.pendingArchive && !turn.truncated && (turn.memoryCycle ?? 1) === (memoryCycle ?? 1) &&
    (turn.cardVersion === undefined ? !session.cardSync : turn.cardVersion === session.packVersion) &&
    (!turn.bookReferences || turn.bookReferences.version === session.packVersion);
}

// compactMemoryContent only removes a duplicated text whose labels assemble
// it verbatim. Compare the exact field at its host-owned position, not a
// substring in a directory, quoted example or another speaker's message.
function recalledFloors(frame, source, full, addDiary) {
  if (!source.diary) return;
  const { message, memory, prefix, compact } = source.diary;
  const row = frame.messages.find(m => sameDiarySlot(m, message));
  const text = row?.content;
  if (typeof text !== 'string' || !text.startsWith(prefix)) return;
  if (!(compact && text.startsWith(compact.replacement, prefix.length)) &&
      !text.startsWith(compact?.original ?? JSON.stringify(memory), prefix.length)) return;
  for (const item of memory.items) addDiary(full, item, frame.contextSelection.historyOmitted);
}

function nativeView(frame) {
  const tail = frame.messages.find(row => row.role === 'user' && row.nativeWriterTail);
  if (typeof tail?.content === 'string') return JSON.parse(tail.content);
}

// The writer sees conversation turns, not the positions of private comments.
// Only a delivered address on one side locates the other side of the same pair.
// Counting older dialogue without commands gives a lower bound for a query,
// independent of hidden rows. Never count backwards from the last saved ID.
function recentFloors(frame, source, recent, full, addresses, view = nativeView(frame)) {
  const { session, floorCount } = source;
  const retained = frame.contextSelection.historyRetained;
  const inline = view?.recentTurns;
  let older = floorCount - 1 - Number(!!session.pendingInput) - (session.commandMessages?.length ?? 0);
  for (let back = 1; back <= retained; back++) {
    const turn = session.turns.at(-back);
    older -= turn.triggerOnly ? 1 : 2;
    const playerFloor = addresses.get('user-' + turn.id);
    const floor = addresses.get(turn.id) ?? (!turn.triggerOnly && playerFloor !== undefined ? playerFloor + 1 : undefined);
    if (floor === undefined || !currentTurn(turn, source)) continue;
    const pair = inline?.length === retained ? inline.at(-back) : undefined;
    const visible = pair ? { player: pair.input, reply: pair.text } : recent(turn.id);
    if (visible.reply && visible.reply === turn.text) full.add(floor);
    if (!turn.triggerOnly && visible.player && visible.player === turn.input) full.add(floor - 1);
  }
  return older;
}

// Match actual tool slots to executions from this generation. A provider can
// reuse an alias; a folded page, directory or requested upper limit proves no hit.
function readFloors(frame, source, offset, onHit, onDiary, mode) {
  let latest;
  const pages = new Map();
  const readDiary = receipt => {
    // Unlike auto-recall, an explicit read can also address recent turns.
    for (const item of source.points.get(receipt)() ?? []) onDiary(item);
  };
  const received = (page, { results, offset, next_offset }) => {
    if (!results?.length) return;
    for (const hit of results) onHit(hit);
    // The search cursor counts hits, never the Unicode offset of a JSON fragment.
    page.nextOffset = !page.receipt.input?.query && next_offset === offset + results.length ? next_offset : undefined;
  };
  const calls = frame.messages.flatMap(msg => msg.role === 'assistant' && msg.tool_calls ? msg.tool_calls : []);
  if (calls.length !== source.currentToolResults.length - offset) return;
  let slot = 0;
  for (const msg of frame.messages) {
    if (msg.role !== 'tool') continue;
    const call = calls[slot++], receipt = source.currentToolResults[offset++];
    if (!receipt || call?.id !== msg.tool_call_id || receipt.toolCallId !== call.id || receipt.name !== call.function.name ||
        call.function.arguments !== JSON.stringify(receipt.input)) return;
    const diary = onDiary && receipt.name === MEMORY_READ_TOOL && source.points?.has(receipt);
    // Only undo an annotation admitted on this exact message. A similarly
    // named field in the source or a later rewrite is not a receipt.
    const note = diary && annotatedPages.get(msg);
    const body = note && note.receipt === receipt && note.content === msg.content ? note.original : msg.content;
    if (diary && body === receipt.content) {
      readDiary(receipt);
    } else if (diary || receipt.name === SEARCH_HISTORY_TOOL) {
      const page = { receipt, parts: [] };
      if (!diary) latest = page;
      pages.set(receipt.id, page);
      if (!body.startsWith('{')) continue;
      const wire = JSON.parse(body);
      if (wire.excerpt && receipt.content.startsWith(wire.excerpt)) page.parts.push([0, wire.excerpt]);
      if (diary) {
        // Only the host's quotation note may accompany the original page.
        const { interpretations, ...original } = wire;
        if (interpretations !== undefined && !Array.isArray(interpretations)) continue;
        const content = interpretations ? JSON.stringify(original) : body;
        if (content === receipt.content) readDiary(receipt);
        else if (wire.items && projectWriterImageText(receipt.content).text === content) {
          // The ticket identifies the original items, not the projected copies.
          for (const item of source.points.get(receipt)() ?? []) {
            if (!projectWriterImageText(JSON.stringify(item)).replaced) onDiary(item);
          }
        }
        continue;
      }
      if (!wire.results?.length) continue;
      const original = JSON.parse(receipt.content);
      let projected = false;
      if (wire.offset !== original.offset || !wire.results.every((hit, i) => {
        const row = original.results[i];
        if (!row || hit.messageId !== row.messageId || hit.floor !== row.floor || hit.role !== row.role) return false;
        if (hit.text === row.text) return true;
        if (mode !== 'action') return false;
        // The host projects the serialized tool message, including JSON escapes.
        const image = projectWriterImageText(JSON.stringify(row.text));
        projected = true;
        return image.replaced > 0 && image.text === JSON.stringify(hit.text);
      })) continue;
      if (!projected) received(page, wire);
      else for (const [i, hit] of wire.results.entries()) {
        if (hit.text === original.results[i].text) onHit(hit);
      }
    } else if (receipt.name === READ_TOOL_RESULT_TOOL && msg.content.startsWith('{')) {
      const wire = JSON.parse(msg.content), page = pages.get(wire.id);
      if (page && wire.content && wire.toolCallId === page.receipt.toolCallId) page.parts.push([wire.offset, wire.content]);
    }
  }
  // A complete original can also be visible across consecutive Unicode pages.
  // Never carry progress over from a previous model frame.
  for (const page of pages.values()) {
    const { receipt, parts } = page;
    if (!completeHistoryPage(receipt.content, parts)) continue;
    if (receipt.name === MEMORY_READ_TOOL) readDiary(receipt);
    else received(page, JSON.parse(receipt.content));
  }
  return { nextOffset: latest?.nextOffset, complete: slot === calls.length };
}

// An actual hit anchors its exchange. Recent dialogue may complete that
// exchange, but a diary, a nearby floor or the last saved turn cannot start one.
function actionReview(frame, source, offset, recent, tailFloor) {
  const { session } = source;
  if (source.currentToolResults.length === offset) return;
  const view = nativeView(frame);
  if (!view?.input || isSceneContinuation(view.input)) return;
  const turns = new Map(), full = new Set(), addresses = new Map();
  const verified = readFloors(frame, source, offset, hit => {
    const origin = indexedHistoryTurn(session, hit);
    if (!origin || !currentTurn(origin.turn, source)) return;
    turns.set(origin.floor, origin.turn);
    full.add(hit.floor);
    addresses.set(hit.messageId, hit.floor);
  }, undefined, 'action');
  if (!verified?.complete || !turns.size) return;
  recentFloors(frame, source, recent, full, addresses, view);
  const latest = view.currentFacts;
  const pairs = [], inputs = [], replies = [];
  for (const floor of [...turns.keys()].sort((a, b) => a - b)) {
    const turn = turns.get(floor);
    if (latest?.sourceMessageId === turn.id && latest.revision === turn.revision) {
      if (latest.text === turn.text) full.add(floor);
      if (!turn.triggerOnly && latest.input === turn.input) full.add(floor - 1);
    }
    if (!full.has(floor)) inputs.push(floor - 1);
    else if (turn.triggerOnly || !full.has(floor - 1)) replies.push(floor);
    else pairs.push([floor - 1, floor]);
  }
  const evidence = { ...(pairs.length && { pairs }), ...(inputs.length && { inputs }), ...(replies.length && { replies }) };
  if (tailFloor !== undefined && !full.has(tailFloor)) evidence.tailToCheck = tailFloor;
  const check = evidence.tailToCheck ? 'tailToCheck 只给出省尾答楼地址，涉及此事再查原文。' : '';
  return action + check + '\n本帧查史：' + JSON.stringify(evidence);
}

function ranges(floors, tailFloor, older, nextOffset) {
  const full = [], gaps = [];
  let last;
  for (const floor of [...floors].sort((a, b) => a - b)) {
    if (floor === last + 1) full.at(-1)[1] = floor;
    else {
      if (last !== undefined) gaps.push([last + 1, floor - 1]);
      full.push([floor, floor]);
    }
    last = floor;
  }
  const through = Math.max(older, tailFloor ?? 0);
  if (last === undefined && tailFloor !== undefined) gaps.push([tailFloor, tailFloor]);
  else if (through > last) gaps.push([last + 1, through]);
  return { full, gaps, nextOffset };
}

export function writerHistoryReview(request, mode) {
  const source = sources.get(reader(request));
  if (!source || request.continuation || request.toolChoice === 'none') return;
  const offset = source.currentToolResults.length;
  if (mode === 'coverage') source.points = new WeakMap();
  return (frame, recent) => {
    if (frame.callContext?.emptyResponseRetry || !sameFence(source.session, frame) || frame.contextSelection !== request.contextSelection) return;
    source.assertCurrent();
    const { tail } = source;
    const tailFloor = tail && frame.messages.some(row => row.role === 'system' && !row.kind &&
      (row.content.startsWith(tail.reminder) || row.content.startsWith(tail.received))) ? tail.floor : undefined;
    if (mode === 'action') return actionReview(frame, source, offset, recent, tailFloor);
    const full = new Set(), addresses = new Map(), diaries = new Set();
    // Capacity can be asynchronous. A previously issued page may still be
    // readable but no longer be an unedited original at this point.
    const canSign = mode === 'coverage' ? currentDiaryGuard(request.assertMemoryAccess) : undefined;
    function addDiary(floors, item, limit) {
      const hit = recalledDiaryHit(item, source.session, limit, source.memoryCycle ?? 1);
      if (!hit || !currentTurn(source.session.turns[hit.index], source) || canSign && !canSign(item)) return;
      floors.add(hit.floor - 1);
      floors.add(hit.floor);
    }
    recalledFloors(frame, source, full, addDiary);
    const nextOffset = readFloors(frame, source, offset, hit => {
      full.add(hit.floor);
      addresses.set(hit.messageId, hit.floor);
    }, item => addDiary(diaries, item, source.session.turns.length))?.nextOffset;
    if (!full.size && tailFloor === undefined) return;
    if (mode === 'skill') return skill;
    for (const floor of diaries) full.add(floor);
    if (tailFloor !== undefined) addresses.set(tail.messageId, tailFloor);
    const older = recentFloors(frame, source, recent, full, addresses);
    const coverage = ranges(full, tailFloor, older, nextOffset);
    return skill + '\nfull 是本帧有楼号可核的完整原话，gaps 是其后未核的范围，含两端。近文未标号的另看原话；缺口不说明有无经历。nextOffset 只续同条件的无词查楼。'
      + '\n本帧原楼：' + JSON.stringify(coverage);
  };
}
