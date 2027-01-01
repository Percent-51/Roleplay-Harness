import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { runtimeError } from '../adapter.mjs';

const valid = value => typeof value === 'string' && value.length > 0;
const keys = (value, expected) => value && !Array.isArray(value) && typeof value === 'object'
  && Object.keys(value).sort().join(',') === [...expected].sort().join(',');
const wire = value => JSON.parse(JSON.stringify(value));
const viewState = state => ({ ready: state.ready, draft: state.draft,
  execution: state.execution ?? null, cardStagePreference: state.cardStagePreference ?? null });

/** One latest publication per original render ticket; stores witnesses only.
 * Session, Chat, authorization and all durable writes retain their owners. */
export function createNativePlayerMemoryPublications({ render, sessions, getHost }) {
  const publications = new Map();
  function host() {
    const value = getHost();
    if (value?.nativeMemoryPublishedViewVersion !== 1 || typeof value.withMemoryControl !== 'function')
      throw runtimeError('MEMORY_CONTROL_BINDING', '原native host尚未接已发布玩家修订');
    return value;
  }
  function scope(value, identity, branchId) {
    if (!value || value.runtimeId !== 'dsh-tavern' || value.workId !== identity.workId || value.sessionId !== identity.sessionId
      || !valid(value.branchId) || branchId !== undefined && value.branchId !== branchId)
      throw runtimeError('MEMORY_SCOPE_MISMATCH', '原记忆结果与当前作品/Session/分支不符');
  }
  return {
    async publish(input) {
      if (!keys(input, ['ticket', 'workId', 'sessionId', 'revision', 'renderRevision', 'renderState', 'events', 'chatRevision'])
        || !['ticket', 'workId', 'sessionId', 'revision', 'renderRevision'].every(key => valid(input[key]))
        || !keys(input.renderState, ['ready', 'draft', 'execution', 'cardStagePreference']) || input.renderState.ready !== true
        || !Array.isArray(input.events) || !Number.isSafeInteger(input.chatRevision) || input.chatRevision < 0)
        throw runtimeError('DSHT_INPUT', '发布记忆见证需要准确原快照与Chat提交修订');
      const nativeHost = host(), session = sessions.get(input.sessionId);
      if (!session || !isDeepStrictEqual(wire(session.snapshotEvents()), input.events))
        throw runtimeError('MEMORY_CONTROL_CHANGED', '原Session事件已在玩家快照读取期间改变');
      const witness = render.captureMemoryView({ ticket: input.ticket, workId: input.workId, sessionId: input.sessionId, renderRevision: input.renderRevision });
      if (!isDeepStrictEqual(wire(viewState(render.status({ ticket: input.ticket }))), input.renderState))
        throw runtimeError('MEMORY_CONTROL_CHANGED', '原文档状态已在玩家快照读取期间改变');
      const events = session.snapshotEvents(), evidence = { session, events, chatRevision: input.chatRevision };
      const assertCurrent = () => {
        witness.assertCurrent();
        if (getHost() !== nativeHost || sessions.get(input.sessionId) !== session || !isDeepStrictEqual(session.snapshotEvents(), events))
          throw runtimeError('MEMORY_CONTROL_CHANGED', '原host或已发布Session事件见证已改变');
      };
      // Validation follows the same scope→Chat order, without consent IO,
      // flush, writes or a lease held across the next HTTP request.
      await nativeHost.withMemoryControl(witness.identity, assertCurrent, () => true, evidence);
      assertCurrent();
      const previous = publications.get(input.ticket);
      if (previous && previous.originalRevision === input.revision && previous.evidence.chatRevision === input.chatRevision
        && previous.nativeHost === nativeHost && previous.evidence.session === session && isDeepStrictEqual(previous.evidence.events, events)) {
        try { previous.assertCurrent(); return { revision: previous.revision }; }
        catch { /* Actual old Document epoch changed; publish a new witness. */ }
      }
      const revision = JSON.stringify([input.revision, randomUUID()]);
      publications.set(input.ticket, { identity: witness.identity, nativeHost, evidence, assertCurrent,
        originalRevision: input.revision, revision });
      return { revision };
    },
    async operate(input) {
      if (!keys(input, ['ticket', 'workId', 'sessionId', 'revision', 'operation', 'change'])
        || !['ticket', 'workId', 'sessionId', 'revision'].every(key => valid(input[key]))
        || !['status', 'sources', 'setEnabled'].includes(input.operation)
        || !keys(input.change, input.operation === 'setEnabled' ? ['enabled', 'audience', 'expectedConsentRevision'] : []))
        throw runtimeError('DSHT_INPUT', '记忆只接受当前作品的有限控制操作');
      if (input.operation === 'setEnabled' && (typeof input.change.enabled !== 'boolean'
        || input.change.audience !== (input.change.enabled ? 'public-narrative' : null)
        || !Number.isSafeInteger(input.change.expectedConsentRevision) || input.change.expectedConsentRevision < 0))
        throw runtimeError('DSHT_INPUT', '记忆开关需要明确受众和准确授权修订');
      const published = publications.get(input.ticket);
      if (!published || published.revision !== input.revision)
        throw runtimeError('MEMORY_CONTROL_CHANGED', '玩家快照已失效，请重新读取后选择');
      if (published.identity.workId !== input.workId || published.identity.sessionId !== input.sessionId)
        throw runtimeError('DSHT_VIEW_IDENTITY', '记忆操作与原作品/Session不符');
      const assertCurrent = () => {
        if (publications.get(input.ticket) !== published) throw runtimeError('MEMORY_CONTROL_CHANGED', '玩家视图已被新的原快照替代');
        published.assertCurrent();
      };
      const change = structuredClone(input.change), operation = input.operation;
      return published.nativeHost.withMemoryControl(published.identity, assertCurrent, async control => {
        const status = await control.status(); scope(status.scope, published.identity);
        if (operation === 'status') return status;
        if (operation === 'setEnabled' && status.revision !== change.expectedConsentRevision)
          throw runtimeError('MEMORY_CONTROL_CHANGED', '授权已改变，请读取当前状态后再选择');
        const result = await (operation === 'sources' ? control.sources() : control.setEnabled(change));
        scope(result.scope, published.identity, status.scope.branchId);
        if (operation === 'sources') {
          if (!Array.isArray(result.items)) throw runtimeError('MEMORY_SCOPE_MISMATCH', '原记忆来源缺少完整列表');
          for (const item of result.items) {
            scope(item?.ref, published.identity, status.scope.branchId);
            if (item.active !== true || item.audience !== 'public-narrative') throw runtimeError('MEMORY_SCOPE_MISMATCH', '来源不是当前有效公开叙事');
          }
        }
        return result;
      }, published.evidence);
    },
    release(ticket) { publications.delete(ticket); },
  };
}
