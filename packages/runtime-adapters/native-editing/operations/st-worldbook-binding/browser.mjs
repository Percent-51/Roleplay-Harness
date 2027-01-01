const fail = (code, message) => Object.assign(new Error(message), { code });
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const selectionPath = native => native?.world_info_settings?.world_info?.globalSelect;
const withoutSelection = native => {
  const copy = structuredClone(native);
  if (!Array.isArray(selectionPath(copy))) throw fail('ST_OPERATION_BINDING_SHAPE', '原现代全局选择数组未就绪');
  delete copy.world_info_settings.world_info.globalSelect; return copy;
};

/** Uses only original fixed world-info action/getter plus existing settings collector. */
export function createStWorldbookBindingBrowser({ deps, run, check, save, appliedFailures, committedFailures, unknownFailures, carry }) {
  const supported = ['readWorldbookBindingState', 'setGlobalWorldbookBinding'].every(key => typeof deps[key] === 'function')
    && typeof deps.settingsContext?.begin === 'function' && typeof deps.saveAndReadBack === 'function';
  const read = scope => { check(scope, 'setWorldbookEnabled'); return deps.readWorldbookBindingState(); };
  return Object.freeze({
    supported,
    readState: read,
    assertCurrent({ scope, descriptor, selection = true }) {
      const state = read(scope);
      if (!equal(state.names, descriptor.names) || state.pending === true
        || selection && (!equal(state.selected, descriptor.selected) || !equal(state.persisted, descriptor.persisted)))
        throw fail('NATIVE_OPERATION_CONFLICT', '原全局世界书文档选择或书身份已变化');
      return true;
    },
    execute({ target, scope, expectedRevision, enabled }) {
      return run(scope, 'setWorldbookEnabled', async () => {
        if (!supported || scope?.kind !== 'settings' || scope.workId !== null || scope.sessionId !== null
          || target?.kind !== 'worldbook-global-binding' || typeof target.name !== 'string' || typeof enabled !== 'boolean'
          || !Array.isArray(target.expectedSelection)) throw fail('NATIVE_EDIT_INPUT', '原全局世界书绑定身份或能力无效');
        const before = read(scope);
        if (before.pending === true || !equal(before.selected, target.expectedSelection) || !equal(before.persisted, target.expectedSelection))
          throw fail('NATIVE_OPERATION_CONFLICT', '原全局选择未与本笔已保存状态一致');
        const next = enabled ? before.selected.includes(target.name) ? [...before.selected] : [...before.selected, target.name]
          : before.selected.filter(name => name !== target.name);
        if (equal(next, before.selected)) return { committed: false, applied: false, requiresReopen: false };
        const transaction = deps.settingsContext.begin({ assertCurrent: () => check(scope, 'setWorldbookEnabled'), assertExclusive: () => deps.assertExclusive(scope) });
        let committed = false, actionCompleted = false;
        try {
          const baseline = transaction.capture().native;
          await deps.setGlobalWorldbookBinding({ name: target.name, enabled, expectedSelection: target.expectedSelection });
          actionCompleted = true;
          check(scope, 'setWorldbookEnabled');
          const adopted = read(scope);
          if (!equal(adopted.names, before.names) || !equal(adopted.selected, next) || !equal(adopted.persisted, next))
            throw fail('ST_OPERATION_BINDING_READBACK', '原全局世界书选择未准确采用');
          const after = transaction.capture().native;
          if (!equal(selectionPath(after), next) || !equal(withoutSelection(baseline), withoutSelection(after)))
            throw fail('ST_OPERATION_BINDING_PAYLOAD', '原事件改变了本笔绑定以外的设置，未提交');
          const result = await save(scope, expectedRevision, transaction); committed = result.committed === true;
          const final = read(scope);
          if (!equal(final.names, before.names) || !equal(final.selected, next) || !equal(final.persisted, next))
            throw fail('ST_OPERATION_BINDING_READBACK', '原全局世界书提交后文档选择变化');
          return { committed, applied: true, requiresReopen: false, current: result.current };
        } catch (error) {
          if (error !== null && ['object', 'function'].includes(typeof error)) {
            if (actionCompleted) appliedFailures.add(error);
            try {
              const final = deps.readWorldbookBindingState();
              if (!equal(final.selected, before.selected) || !equal(final.persisted, before.persisted)) appliedFailures.add(error);
            } catch { if (!actionCompleted) unknownFailures.add(error); }
            if (committed) committedFailures.add(error);
          }
          carry(error); throw error;
        } finally { transaction.close(); }
      });
    },
  });
}
