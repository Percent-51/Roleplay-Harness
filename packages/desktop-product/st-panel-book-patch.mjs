import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { safeBoundBookEntries, safeJson } from '../client/runtime-shell/custom-ui/protocol.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';

export const panelBookActions = ['st-preview-panel-book', 'st-adopt-panel-book', 'st-discard-panel-book'];

const stale = () => hostError('PLAY_ACTION_STALE', '本档资料、面板或授权已变化，请重新读取。');

// The author can request a review. Only the host selects the current book and
// the public before-image. Neither is supplied again on approval.
export function createPanelBookPatches({ grantVersion, approve, isActive }) {
  const pending = new WeakMap();

  function check(row, input, ticket, operation) {
    const { scope, session, cardIdentity: card } = row;
    const { source, grant, generation, revision } = ticket;
    const panel = row.panelSources?.get('opening')?.[source.panelIndex];
    operation.controller.signal.throwIfAborted();
    if (!isActive(row) || row.editor || row.confirmation || row.scriptTask?.pending ||
        input.runtimeId !== scope.runtimeId || input.sessionId !== scope.sessionId ||
        input.workId !== scope.workId || input.branchId !== scope.branchId ||
        !card || source.cardRevision !== card.cardRevision || generation !== row.displayGeneration ||
        !panel?.localOpening || panel.sourceEntryId !== source.sourceEntryId || panel.localOpening !== ticket.html ||
        !session.compiled.cardUi.iframe || !session.compiled.authorScripts?.enabled ||
        grant === undefined || grantVersion(card) !== grant || revision < 1 || session.revision !== revision ||
        input.payload.expectedRevision !== String(revision)) throw stale();
  }

  async function verify(row, input, ticket, operation) {
    check(row, input, ticket, operation);
    if (!await row.useOpenedSource() || !isDeepStrictEqual(row.cardIdentity, await row.identityFor({ workId: row.scope.workId })))
      throw stale();
    check(row, input, ticket, operation);
  }

  async function action(row, input, operation) {
    if (!approve || !row.identityFor || !row.bookSource || !row.cardIdentity || !grantVersion) throw stale();
    const { session } = row;
    const payload = input.payload;
    if (input.actionId === 'st-preview-panel-book') {
      fields(payload, ['source', 'expectedRevision', 'name', 'entries']);
      const { source, name, entries } = payload;
      fields(source, ['cardRevision', 'sourceEntryId', 'panelIndex']);
      if (!Number.isSafeInteger(source.panelIndex) || source.panelIndex < 0 || !Array.isArray(entries)) throw stale();
      const ticket = { source, revision: session.revision, generation: row.displayGeneration,
        html: row.panelSources?.get('opening')?.[source.panelIndex]?.localOpening, grant: grantVersion(row.cardIdentity) };
      await verify(row, input, ticket, operation);
      const update = safeJson({ name, entries }, true);
      const targets = new Set(entries.map(item => item?.uid));
      const visible = safeBoundBookEntries(session.readWorldbook(name).entries.filter(item => targets.has(item.uid)));
      const binding = { scope: row.scope, bookSource: row.bookSource, revision: payload.expectedRevision, name, entries: visible };
      const { changes } = session.prepareBookContentPatch({ binding, input: update });
      if (!changes.length) return { panelBook: { changes } };
      safeJson(changes, true);
      const proposalId = randomUUID();
      pending.set(row, { ...ticket, proposalId, binding, update, changes });
      return { panelBook: { proposalId, changes } };
    }

    const adopt = input.actionId === 'st-adopt-panel-book';
    fields(payload, ['proposalId', 'expectedRevision', ...(adopt ? ['confirmation'] : [])]);
    const ticket = pending.get(row);
    if (!ticket || ticket.proposalId !== payload.proposalId) throw stale();
    pending.delete(row);
    const { proposalId, binding, update, changes, revision } = ticket;
    if (!adopt) return { discardedPanelBook: proposalId };
    const fence = () => verify(row, input, ticket, operation);
    await fence();
    if (!approve({ kind: 'st-panel-book-patch', proposalId, confirmation: payload.confirmation }))
      throw hostError('ST_CAPABILITY_DENIED', '请单独确认本次资料笔记。');
    operation.checkPanelBook = expected => {
      check(row, input, ticket, operation);
      return revision === expected;
    };
    const saved = await session.commitBookContentPatch({ binding, input: update, expectedRevision: revision,
      expectedChanges: changes }, fence);
    const actual = new Map(session.readWorldbook(binding.name).entries.map(item => [item.uid, item]));
    if (saved.status !== 'applied' || saved.revision !== revision + 1 ||
        !changes.every(({ uid, after }) => actual.get(uid)?.enabled === false && actual.get(uid).content === after))
      throw hostError('ST_COMMIT_UNCONFIRMED', '请重新打开本档核对资料笔记。');
    return { adoptedPanelBook: proposalId };
  }

  return { action, retire(row) { pending.delete(row); } };
}
