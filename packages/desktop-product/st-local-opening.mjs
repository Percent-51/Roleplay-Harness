import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { localOpeningText } from '../compatibility/st-compat/bridge/local-opening-text.mjs';
import { safeJson } from '../client/runtime-shell/custom-ui/protocol.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';

export const localOpeningActions = ['st-preview-local-opening', 'st-adopt-local-opening', 'st-discard-local-opening'];
const stale = () => hostError('ST_OPENING_STALE', '原开场、表单或授权已变化，请回原档核对。');

// The guest supplies neither the panel binding nor the text on adoption. Only
// the immediately preceding chat write can create a reviewable local form.
export function createLocalOpening({ grantVersion, approve }) {
  const forms = new WeakMap();
  function check(row, input, form, revision) {
    const { cardIdentity: card, scope, session } = row;
    const panel = row.panelSources?.get('opening')?.[form.panelIndex];
    if (input.runtimeId !== scope.runtimeId || input.branchId !== scope.branchId || input.workId !== scope.workId ||
        input.sessionId !== scope.sessionId || !card || form.cardRevision !== card.cardRevision ||
        row.editor || row.confirmation || !session.compiled.cardUi.iframe || !session.compiled.authorScripts?.enabled ||
        session.revision !== revision || form.grant === undefined || grantVersion?.(card) !== form.grant ||
        !form.adopted && (panel?.localOpening !== form.html || panel?.sourceEntryId !== form.sourceEntryId)) throw stale();
  }
  async function verify(row, input, form, revision) {
    if (!await row.useOpenedSource() || !isDeepStrictEqual(row.cardIdentity, await row.identityFor({ workId: row.scope.workId }))) throw stale();
    check(row, input, form, revision);
  }
  async function prepareWrite(row, input, operation) {
    const { domain, messageId, mode, expectedRevision, openingSource: source, openingContinuation: next } = input.payload;
    const prior = forms.get(row);
    forms.delete(row);
    if (source === undefined && next === undefined) return;
    if (!approve || !row.identityFor || mode !== 'replace') throw stale();
    if (next !== undefined) {
      if (source !== undefined || !prior?.adopted || prior.adopted !== next || domain !== 'message' ||
          messageId !== 0 || !Object.hasOwn(input.payload.value ?? {}, 'stat_data') || expectedRevision !== prior.revision + 1) throw stale();
      await verify(row, input, prior, expectedRevision);
      operation.checkLocalOpening = () => check(row, input, prior, expectedRevision);
      return;
    }
    fields(source, ['cardRevision', 'sourceEntryId', 'panelIndex']);
    const panel = row.panelSources?.get('opening')?.[source.panelIndex];
    if (domain !== 'chat' || !Number.isSafeInteger(source.panelIndex) || source.panelIndex < 0 ||
        !panel?.localOpening || !source.sourceEntryId || source.sourceEntryId !== panel.sourceEntryId) throw stale();
    const form = { ...source, setupId: input.requestId, revision: expectedRevision + 1,
      grant: grantVersion?.(row.cardIdentity), html: panel.localOpening };
    await verify(row, input, form, expectedRevision);
    operation.checkLocalOpening = () => check(row, input, form, expectedRevision);
    return () => {
      check(row, input, form, form.revision);
      forms.set(row, form);
      return form.setupId;
    };
  }
  async function action(row, input, operation) {
    const preview = input.actionId === 'st-preview-local-opening';
    const adopt = input.actionId === 'st-adopt-local-opening';
    const form = forms.get(row), payload = input.payload;
    fields(payload, ['setupId', 'expectedRevision', preview ? 'args' : 'proposalId', ...(adopt ? ['confirmation'] : [])]);
    if (!form || form.adopted || form.setupId !== payload.setupId || String(form.revision) !== payload.expectedRevision) throw stale();
    await verify(row, input, form, form.revision);
    operation.controller.signal.throwIfAborted();
    if (forms.get(row) !== form) throw stale();
    if (preview) {
      const text = localOpeningText(payload.args);
      if (form.offer || !text || safeJson(text, true) !== text) throw hostError('ST_OPENING_INPUT', '请核对本次建档的完整正文。');
      form.offer = { proposalId: randomUUID(), text };
      return { localOpening: { ...form.offer, changes: [] } };
    }
    const { proposalId, text } = form.offer ?? {};
    if (!proposalId || proposalId !== payload.proposalId) throw stale();
    forms.delete(row);
    if (!adopt) return { discardedLocalOpening: proposalId };
    if (!approve({ kind: 'st-panel-opening', proposalId, confirmation: payload.confirmation }))
      throw hostError('ST_OPENING_DENIED', '请单独确认这份本地开场。');
    operation.checkLocalOpening = () => check(row, input, form, form.revision);
    await row.session.setChatMessages([{ message_id: 0, message: text }], { refresh: 'all' });
    if (row.session.revision !== form.revision + 1) throw stale();
    // The new text can remove the form. Its original grant, not a newly
    // rendered panel, guards the one remaining message snapshot.
    forms.set(row, { ...form, adopted: proposalId, offer: undefined, html: undefined });
    return { adoptedLocalOpening: proposalId };
  }
  return { prepareWrite, action, retire(row) { forms.delete(row); } };
}
