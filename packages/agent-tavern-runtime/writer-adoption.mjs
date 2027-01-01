// SPDX-License-Identifier: AGPL-3.0
import { fenceOf, sameFence } from './protocol.mjs';
import { writerNarrativeStream } from './writer-output-contract.mjs';
import { sameEdition } from './native-directory.mjs';
import { hasBranchActionSubmission } from './store.mjs';
import { nonNarrativeRanges } from './memory-source-labels.mjs';
import { suggestionPublicScene } from './suggestion-public-scene.mjs';

// The isolated trial and the live settlement can observe the same selection.
// Neither can identify a draft by comparing output text.
const watching = new WeakMap();
const implicitStops = new WeakSet();
const source = Symbol('writer frame');

function watch(request) {
  const key = request.contextSelection;
  const trial = { key, fence: fenceOf(request), token: Symbol(), combined: !!request.continuation };
  if (key && !trial.combined) watching.set(key, trial);
  return trial;
}

export function createWriterAdoptionObserver() {
  let current;
  return {
    prepare(request) {
      if (current) {
        current.combined = true;
        return;
      }
      const live = watching.get(request.contextSelection);
      current = live?.previous && sameFence(request, live.fence) ? live : watch(request);
    },
    take(requests) {
      const trial = current;
      current = undefined;
      if (trial?.key && watching.get(trial.key) === trial) watching.delete(trial.key);
      const selected = trial?.selected;
      if (!selected || trial.combined) return { kind: 'unknown' };
      const frames = requests.filter(row => row.requestId === selected.requestId);
      if (frames.length !== 1 || frames[0].phase !== 'writer') return { kind: 'unknown' };
      return selected;
    },
  };
}

// Reference only a native dialogue slot, not a quotation in a book, tool,
// summary or memory. Both cache layouts preserve the host's current tail.
function containsPrevious(messages, { turn, input, retained }) {
  const tails = messages.filter(row => row.role === 'user' && ['directory', 'plain'].includes(row.nativeWriterTail));
  if (tails.length !== 1) return false;
  const [tail] = tails;
  const text = tail.text ?? tail.content;
  if (typeof text !== 'string') return false;
  let page;
  try { page = JSON.parse(text); } catch { return false; }
  if (page?.input !== input) return false;
  if (!retained) {
    const facts = page.currentFacts;
    return facts?.sourceMessageId === turn.id && facts.revision === turn.revision &&
      facts.input === turn.input && facts.text === turn.text;
  }
  if (Array.isArray(page.recentTurns)) {
    const pair = page.recentTurns.at(-1);
    return page.recentTurns.length === retained && pair?.input === turn.input && pair.text === turn.text;
  }
  const player = messages.findIndex(row => row.role === 'user' && row.id === turn.id + ':player');
  const reply = messages.findIndex(row => row.role === 'assistant' && row.historyTurnId === turn.id);
  return player >= 0 && player < reply && reply < messages.indexOf(tail) &&
    (messages[player].text ?? messages[player].content) === turn.input &&
    (messages[reply].text ?? messages[reply].content) === turn.text;
}

// Record only the yes/no result for each real dispatch. A later lookup or a
// successful empty stop cannot grant the selected earlier frame new material.
export function notePreviousReplyFrame(request, input) {
  const trial = watching.get(request.contextSelection);
  if (!trial?.previous || trial.combined || !sameFence(request, trial.fence)) return;
  const { scene, role, phase, requestId } = input.callContext;
  if (scene !== 'at' || role !== 'writer' || phase !== 'writer' || !requestId || requestId !== request.callContext?.requestId) return;
  const { frames } = trial.previous;
  frames.set(requestId, !frames.has(requestId) && containsPrevious(input.messages, trial.previous));
}

const settlementReferences = new WeakMap();
export const previousReplyForSettlement = request => settlementReferences.get(request);

// A fork at a player message can reuse the parent's turn id. Inside the
// inherited prefix, rely on the submission recorded by this branch itself.
function authoredHere(session, turn) {
  if (!session.parent || session.turns.length > session.forkTurn) return true;
  if (!turn.submitRequestId) return false;
  const receipt = session.hostRequests?.[turn.submitRequestId];
  const binding = receipt?.binding;
  if (binding?.method === 'action') return hasBranchActionSubmission(session, turn);
  return binding?.method === 'send' && receipt.turnId === turn.id &&
    binding.workId === session.packId && binding.sessionId === session.sessionId &&
    (binding.branchId === undefined || binding.branchId === session.branchId) &&
    (binding.workspaceId === undefined || binding.workspaceId === session.workspaceId) && binding.text === turn.input;
}

export function watchPreviousReply(request, session, pack, { input, cycle = 1, userName, playerPersona }) {
  const turn = session.turns.at(-1), key = request.contextSelection;
  if (!turn?.settled || !turn.text || turn.truncated || turn.triggerOnly || turn.memorySourceRevisions?.length ||
      !['stop', 'end_turn', 'complete'].includes(turn.finishReason) || !sameFence(request, session) ||
      pack.stCompatibility || pack.cardOrigin && pack.cardOrigin.family !== 'native' ||
      pack.id !== session.packId || pack.version !== session.packVersion ||
      !sameEdition(turn, session, session, cycle) || !authoredHere(session, turn) ||
      key?.historyTotal !== session.turns.length || nonNarrativeRanges(turn.text, { includeContextBlocks: true }).length) return;
  const last = turn.revisions?.at(-1);
  if (last && (last.operation !== 'regenerate' || last.field !== 'text' || !turn.submitRequestId ||
      last.requestId !== turn.submitRequestId)) return;
  const trial = watch(request);
  const frames = new Map();
  trial.previous = { turn, input, retained: key.historyRetained, frames };
  return committed => {
    if (trial.combined || !frames.get(trial.selected?.requestId) || committed.workspaceId !== session.workspaceId ||
        committed.sessionId !== session.sessionId || committed.branchId !== session.branchId ||
        committed.packId !== pack.id || committed.packVersion !== pack.version ||
        committed.turns.length !== session.turns.length + 1) return;
    const previous = committed.turns.at(-2);
    if (previous.id !== turn.id || previous.revision !== turn.revision || previous.text !== turn.text ||
        previous.input !== turn.input || !previous.settled || !sameEdition(previous, committed, session, cycle)) return;
    const current = committed.turns.at(-1);
    if (current.truncated || current.triggerOnly || (current.memoryCycle ?? 1) !== cycle) return;
    // A writer can receive text hidden on the player's side. Verify the
    // original last-turn view, not the new depth after this turn was saved.
    try {
      if (suggestionPublicScene({ pack, session, turn, userName, playerPersona }) !== turn.text) return;
    } catch (error) {
      if (error.code === 'OPTIONS_SCENE_EMPTY' || error.code === 'OPTIONS_SCENE_UNVERIFIED') return;
      throw error;
    }
    const prior = { sourceMessageId: turn.id, revision: turn.revision, text: turn.text };
    const fence = fenceOf(committed);
    // This binding is private to the actual request, not serialized in a
    // turn or forwarded with a caller's explicit recalculation.
    return packet => {
      if (sameFence(packet, fence) && !packet.nativeExcerptTask) settlementReferences.set(packet, prior);
    };
  };
}

// Compatibility transports can omit a finish reason. The host still emits
// its usual stop, but that event cannot attest to completion of a frame.
export function noteImplicitWriterStop(request, finish) {
  if (watching.has(request.contextSelection)) implicitStops.add(finish);
}

// The provider can report a verified empty stop as MODEL_EMPTY_RESPONSE.
// It identifies a generation for fallback, never a final answer of its own.
export function writerFrameFinish(request, finish) {
  const trial = watching.get(request.contextSelection);
  if (!trial || trial.combined || !sameFence(request, trial.fence) || implicitStops.has(finish)) return finish;
  const { scene, role, phase, requestId, recoveryId } = request.callContext;
  if (scene !== 'at' || role !== 'writer' || phase !== 'writer' || !requestId || !recoveryId) return finish;
  const kind = finish.emptyError ? 'empty' : 'final';
  return { ...finish, [source]: { token: trial.token, requestId, recoveryId, kind } };
}

// A blank tool turn keeps the previous candidate. A nonblank preamble clears
// it. Keep exactly the same selection rule in the ordinary and DSH drivers.
export function toolDraft(previous, text, finish) {
  const trimmed = text.trim();
  if (!trimmed) return previous;
  if (/^\s*<tool calls skipped\b[^>]*>(?:\s*let me load the skills\.?\s*)?$/iu.test(trimmed)) return;
  if (/^(?:let me (?:check|load|read|search|look up)\b[^\n]{0,120}|我(?:先)?(?:查|看|读|检索|调用)一下[^\n]{0,80})$/iu.test(trimmed)) return;
  return { text, [source]: finish[source] };
}

export function useToolDraft(finish, draft) {
  const last = finish[source], kept = draft[source];
  if (!last) return finish;
  const matched = kept && last.token === kept.token && last.recoveryId === kept.recoveryId;
  return { ...finish, [source]: matched ? { ...kept, kind: 'tool-fallback' } : undefined };
}

// A rejected protocol-only answer may be followed by a fresh generation.
// Credit the correction alone only if no earlier text reached the engine.
export function observeWriterAdoption(request, generate) {
  const trial = watching.get(request.contextSelection);
  if (!trial || trial.combined || !sameFence(request, trial.fence)) return writerNarrativeStream(generate, request);
  return observe();

  async function* observe() {
    let hasText = false;
    const stream = writerNarrativeStream(candidate => {
      if (hasText) trial.combined = true;
      return generate(candidate);
    }, request);
    for await (const event of stream) {
      if (event.type !== 'finish') {
        if (event.type === 'delta' && event.text.trim()) hasText = true;
        yield event;
        continue;
      }
      const { [source]: frame, ...result } = event;
      if (hasText && frame?.token === trial.token && frame.kind !== 'empty' && ['stop', 'end_turn', 'complete'].includes(result.finishReason))
        trial.selected = { kind: frame.kind, requestId: frame.requestId };
      yield result;
    }
  }
}
