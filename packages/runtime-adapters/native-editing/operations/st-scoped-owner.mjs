import { isDeepStrictEqual } from 'node:util';
import { editingError } from '../fields.mjs';
const list = native => native?.extension_settings?.character_allowed_regex;
const allowedList = value => value === undefined || Array.isArray(value) && value.every(item => typeof item === 'string');
const fail = message => editingError('NATIVE_OPERATION_SCOPED_STATE', message);

/** Captures settings and the original card, never turns a field DTO into a grant. */
export function createStScopedActionController({ account, current, outcomes, editorFor }) {
  const known = new WeakSet();
  return Object.freeze({
    async capture({ scope, context, settings, savedScope, browser }) {
      if (scope.kind !== 'card' || typeof browser?.readScopedActionState !== 'function' || typeof browser.assertScopedActionCurrent !== 'function'
        || browser.capabilities?.grantScopedRegex !== true || account.supportsResource?.('card') !== true) return null;
      const nativeList = list(settings.native);
      if (!allowedList(nativeList)) throw fail('原settings许可名单形状无效');
      const card = await account.captureResource(context.request, { scope, resource: { kind: 'card', workId: scope.workId } });
      const descriptor = await browser.readScopedActionState(scope);
      if (!descriptor || descriptor.avatar !== scope.workId || descriptor.sessionId !== scope.sessionId || descriptor.group !== false
        || descriptor.allowed !== (nativeList?.includes(scope.workId) === true) || !isDeepStrictEqual(descriptor.allowlist, nativeList))
        throw fail('原单卡许可与当前持久settings/会话不一致');
      const verify = (nextContext = context, selection = true) => {
        current(scope, nextContext, 'grantScopedRegex', 'scoped-action-witness');
        current(scope, nextContext, 'settings', 'scoped-settings-witness');
        current(scope, nextContext, 'card', 'scoped-card-witness');
        account.assertResourceCurrent(nextContext.request, { scope, capture: card });
        account.assertResourceCurrent(nextContext.request, { scope: savedScope, capture: settings });
        if (browser.assertScopedActionCurrent({ scope, descriptor, selection }) !== true) throw fail('原单卡动作资格已变化');
        return true;
      };
      verify();
      const capture = { descriptor, card, settings, verify };
      known.add(capture); return capture;
    },
    prepare({ scope, context, capture, enabled, savedScope }) {
      if (!known.has(capture) || typeof enabled !== 'boolean') throw fail('原单卡动作未捕获');
      capture.verify(context);
      const before = list(capture.settings.native), wasAllowed = before?.includes(scope.workId) === true;
      const next = enabled ? wasAllowed ? before : [...(before ?? []), scope.workId]
        : wasAllowed ? before.filter(item => item !== scope.workId) : before;
      let committed = false, attempted = false;
      return {
        noOp: wasAllowed === enabled, readCommitted: () => committed,
        async saveAndReadBack(input) {
          if (attempted) throw editingError('NATIVE_OPERATION_COMMIT_REUSE', '本原单卡许可不可二提交');
          if (!isDeepStrictEqual(list(input.native), next)) throw fail('原单卡提交不是准确许可名单差额');
          // Only the permit slot is accepted from the browser. Preserve the
          // authoritative full native capture, including private/unknown data.
          const native = structuredClone(capture.settings.native);
          if (!native.extension_settings) native.extension_settings = {};
          if (next === undefined) delete native.extension_settings.character_allowed_regex;
          else native.extension_settings.character_allowed_regex = structuredClone(next);
          capture.verify(context, false); attempted = true;
          try {
            const receipt = await account.commitResource(context.request, { scope: savedScope, capture: capture.settings, native,
              assertBeforeWrite: () => capture.verify(context, false) });
            committed = receipt.committed === true;
            if (!committed || !isDeepStrictEqual(list(receipt.native), next)) throw editingError('NATIVE_EDIT_READBACK', '原单卡许可提交回执或重读不符');
            return { committed, current: await editorFor(context).read(scope) };
          } catch (error) { outcomes.inherit(error, account); if (committed) outcomes.markCommitted(error); throw error; }
        },
      };
    },
  });
}
