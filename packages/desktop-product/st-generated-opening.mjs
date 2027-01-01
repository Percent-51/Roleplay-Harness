import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { safeJson } from '../client/runtime-shell/custom-ui/protocol.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';

export const generatedOpeningActions = ['st-preview-generated-opening', 'st-adopt-generated-opening', 'st-discard-generated-opening',
  'st-preview-panel-turn', 'st-adopt-panel-turn', 'st-discard-panel-turn'];
const stale = () => hostError('ST_OPENING_STALE', '开场或存档已变化，请在原档核对');

function changes(before, after, generated) {
  const result = [];
  const same = (a, b, key) => Object.hasOwn(a, key) === Object.hasOwn(b, key) && equal(a[key], b[key]);
  for (const key of new Set([...Object.keys(before), ...Object.keys(after), ...Object.keys(generated ?? {})])) {
    if (same(before, after, key) && (!generated || same(before, generated, key))) continue;
    result.push({ key, ...(Object.hasOwn(before, key) && { before: before[key] }),
      ...(generated && Object.hasOwn(generated, key) && { generated: generated[key] }),
      ...(Object.hasOwn(after, key) && { after: after[key] }) });
  }
  // Never ask for approval of a filtered or incomplete state change.
  return safeJson(result, true);
}

// Reconstruct the public helper row, not the private evidence stored in the
// selected swipe. A preliminary write may only keep the entire current text.
function panelTurnRequest(session, source, { args, stageId }) {
  const unsupported = () => { throw hostError('ST_PANEL_TURN_UNSUPPORTED', '无法核对本次完整正文和变量，请回原档查看。'); };
  const { staged, text } = source;
  if (!source.identity.localOpening || !source.sourceEntryId || !Array.isArray(args) || args.length !== 2 ||
      !Array.isArray(args[0]) || args[0].length !== 1 || !equal(args[1], { refresh: 'none' })) unsupported();
  const [line] = args[0];
  const current = session.readSnapshot().messages[0];
  if (!line?.data || !equal(line, { message_id: 0, name: session.compiled.card.data.name, role: 'assistant',
    is_hidden: false, message: line.message, data: line.data, extra: {} })) unsupported();
  const phase = line.message === text ? 'commit' : 'stage';
  if (staged ? phase !== 'commit' || stageId !== staged.proposalId || !equal(line.data, staged.data)
    : stageId !== undefined || phase === 'stage' && line.message !== current.content) unsupported();
  return { phase, data: safeJson(line.data, true) };
}

// The receipt belongs to the live archive, not to a card-supplied message.
// A second generation, closure or revocation retires both the draft and its offer.
export function createGeneratedOpening({ inspect, approve }) {
  let draft;
  function retire(sessionId) {
    if (!sessionId || draft?.scope.sessionId === sessionId) draft = undefined;
  }
  function remember(task, text) {
    if (!task.plan || task.messageId !== 'opening') return;
    const { card, scope, identity, expectedRevision, checkBinding } = task;
    draft = { ...card, scope, identity, expectedRevision, checkBinding, text };
  }
  async function action(row, input, operation) {
    const source = draft, payload = input.payload ?? {};
    const turn = input.actionId.endsWith('-panel-turn');
    const preview = input.actionId.startsWith('st-preview-');
    const adopt = input.actionId.startsWith('st-adopt-');
    fields(payload, ['generationId', 'expectedRevision', ...(turn && preview ? ['args', 'stageId'] : []),
      ...(!preview ? ['proposalId'] : []), ...(adopt ? ['confirmation'] : [])]);
    if (!source || source.requestId !== payload.generationId || !equal(source.scope, row.scope) ||
        input.runtimeId !== source.scope.runtimeId || input.workId !== source.scope.workId ||
        input.branchId !== source.scope.branchId || input.sessionId !== source.scope.sessionId ||
        source.expectedRevision !== payload.expectedRevision) throw stale();
    const { controller } = operation;
    const { signal } = controller;
    const check = async () => {
      const identity = await inspect(source, controller);
      signal.throwIfAborted();
      source.checkBinding();
      if (draft !== source || !equal(identity, source.identity)) throw stale();
    };
    const { text, expectedRevision } = source;
    if (preview) {
      if (source.offer || !turn && source.staged) throw stale();
      await check();
      if (turn) {
        const { phase, data } = panelTurnRequest(row.session, source, payload);
        const { state, generatedState } = await row.session.preparePanelTurn({ text, data, expectedRevision, signal });
        await check();
        const proposalId = randomUUID();
        const proposed = changes(row.session.readSnapshot().state, state, generatedState);
        const panelTurn = { proposalId, phase, text: safeJson(text, true), changes: proposed };
        source.offer = { proposalId, phase, data, state, generatedState };
        return { panelTurn };
      }
      const { state } = await row.session.prepareGeneratedOpening({ text, expectedRevision, signal });
      await check();
      const proposalId = randomUUID();
      const proposed = changes(row.session.readSnapshot().state, state);
      source.offer = { proposalId, state };
      return { generatedOpening: { proposalId, text, changes: proposed } };
    }
    const offer = source.offer;
    if (!offer || offer.proposalId !== payload.proposalId || turn !== Boolean(offer.phase)) throw stale();
    if (!adopt) {
      draft = undefined;
      return turn ? { discardedPanelTurn: offer.proposalId } : { discardedGeneratedOpening: offer.proposalId };
    }
    await check();
    const kind = !turn ? 'st-panel-opening' : offer.phase === 'stage' ? 'st-panel-turn-stage' : 'st-panel-turn';
    if (!approve({ kind, proposalId: offer.proposalId, confirmation: payload.confirmation }))
      throw hostError('ST_OPENING_DENIED', '请单独确认是否使用这份开场');
    if (offer.phase === 'stage') {
      source.staged = { proposalId: offer.proposalId, data: offer.data };
      delete source.offer;
      return { stagedPanelTurn: offer.proposalId };
    }
    // Revalidate the exact binding and grant when the session checks write access.
    const permission = turn ? 'panelTurnAccess' : 'openingAccess';
    operation[permission] = async revision => {
      if (String(revision) !== expectedRevision) return false;
      await check();
      return true;
    };
    try {
      if (turn) {
        await row.session.commitPanelTurn({ text, data: offer.data, expectedRevision,
          expectedState: offer.state, expectedGeneratedState: offer.generatedState, signal });
        return { adoptedPanelTurn: offer.proposalId };
      }
      await row.session.commitGeneratedOpening({ text, expectedRevision, expectedState: offer.state, signal });
      return { adoptedGeneratedOpening: offer.proposalId };
    } finally {
      delete operation[permission];
      if (draft === source) draft = undefined;
    }
  }
  return { retire, remember, action };
}
