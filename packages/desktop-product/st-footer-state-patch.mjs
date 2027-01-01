import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { safeJson } from '../client/runtime-shell/custom-ui/protocol.mjs';
import { publishStTemplate } from './author-template-roots.mjs';
import { fields, hostError, required } from './batch1-02-host-support.mjs';

export const footerStateActions = ['st-preview-footer-state', 'st-adopt-footer-state', 'st-discard-footer-state'];
const stale = () => hostError('PLAY_ACTION_STALE', '底栏、存档或授权已变化，请重新读取后核对。');

// The proposal belongs to a single live session. Only the host retains the
// complete assignment; approval cannot provide a different set of edits.
export function createFooterStatePatches({ isActive, grantVersion, approve }) {
  const pending = new WeakMap();

  function check(row, input, ticket, operation) {
    operation.controller.signal.throwIfAborted();
    const { scope, cardIdentity, displayGeneration, session } = row;
    const { mountId, cardRevision, generation, grant, expectedRevision } = ticket;
    if (!isActive(row) || row.editor || row.confirmation || row.scriptTask?.pending ||
        scope.runtimeId !== 'sillytavern' || input.runtimeId !== scope.runtimeId || input.workId !== scope.workId ||
        input.sessionId !== scope.sessionId || input.branchId !== scope.branchId ||
        !cardIdentity || cardIdentity.cardRevision !== cardRevision || generation !== displayGeneration ||
        grant === undefined || grantVersion(cardIdentity) !== grant || session.revision !== expectedRevision ||
        input.payload.expectedRevision !== String(expectedRevision) || input.payload.mountId !== mountId) throw stale();
  }

  async function verify(row, input, ticket, operation) {
    check(row, input, ticket, operation);
    if (!await row.useOpenedSource() || !isDeepStrictEqual(row.cardIdentity, await row.identityFor({ workId: row.scope.workId })))
      throw stale();
    check(row, input, ticket, operation);
  }

  async function action(row, input, operation) {
    if (!approve || !row.identityFor || !row.cardIdentity) throw stale();
    const { session } = row, { payload } = input;
    if (input.actionId === 'st-preview-footer-state') {
      fields(payload, ['mountId', 'cardRevision', 'slot', 'templateId', 'expectedRevision', 'field', 'before', 'value']);
      const { mountId, cardRevision, templateId, slot, field } = payload;
      required(mountId, '底栏页面');
      const compiled = session.compiled;
      const binding = compiled.sessionTemplate && publishStTemplate(compiled).characterBinding;
      if (!binding || binding.slot !== slot || !binding.fields.includes(field) || compiled.sessionTemplate.id !== templateId) throw stale();
      const ticket = { mountId, cardRevision, generation: row.displayGeneration, grant: grantVersion(row.cardIdentity),
        expectedRevision: session.revision, templateId, field };
      await verify(row, input, ticket, operation);
      // A public projection that omitted even a single member is not a writable root.
      const { before, value } = safeJson({ before: payload.before, value: payload.value }, true);
      if (!isDeepStrictEqual(session.readSnapshot().state[field], before)) throw stale();
      const update = { field, templateId, value, expectedRevision: ticket.expectedRevision };
      const { changes, omitted } = session.prepareTemplateStatePatch(update);
      pending.delete(row);
      if (!changes.length) return { footerState: { changes, omitted } };
      const proposalId = randomUUID();
      pending.set(row, { ...ticket, proposalId, update, changes, omitted });
      return { footerState: { proposalId, changes, omitted } };
    }

    const adopt = input.actionId === 'st-adopt-footer-state';
    fields(payload, ['mountId', 'proposalId', 'expectedRevision', ...(adopt ? ['confirmation'] : [])]);
    const ticket = pending.get(row);
    if (!ticket || ticket.proposalId !== payload.proposalId || ticket.mountId !== payload.mountId) throw stale();
    pending.delete(row);
    const { proposalId, update, changes, omitted, expectedRevision } = ticket;
    if (!adopt) return { discardedFooterState: proposalId };
    const fence = () => verify(row, input, ticket, operation);
    await fence();
    if (approve({ kind: 'st-footer-state-patch', proposalId, confirmation: payload.confirmation }) !== true)
      throw hostError('ST_CAPABILITY_DENIED', '请先核对并确认这次底栏调整。');
    operation.checkFooterEdit = binding => {
      check(row, input, ticket, operation);
      return binding.expectedRevision === expectedRevision && binding.templateId === update.templateId &&
        changes.some(({ path }) => isDeepStrictEqual(path.slice(1), binding.path));
    };
    const saved = await session.commitTemplateStatePatch({ ...update, expectedChanges: changes, expectedOmitted: omitted }, fence);
    const state = session.readPublicSnapshot().state;
    const readBack = path => path.slice(1).reduce((value, key) => value?.[key], state);
    if (saved.status !== 'applied' || saved.revision !== expectedRevision + 1 ||
        !changes.every(({ path, after }) => readBack(path) === after) || omitted.some(path => readBack(path) !== undefined))
      throw hostError('ST_COMMIT_UNCONFIRMED', '请重新打开本档核对底栏，勿重复保存。');
    return { adoptedFooterState: proposalId };
  }
  return { action, retire(row) { pending.delete(row); } };
}
