import { createStWorldbookBindingBrowser } from '../st-worldbook-binding/browser.mjs';
const fail = (code, message) => Object.assign(new Error(message), { code });
const keyable = value => value !== null && ['object', 'function'].includes(typeof value);
const sameJson = (a, b) => {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every(key => Object.hasOwn(b, key) && sameJson(a[key], b[key]));
};

/** Fixed native-document owner, never a shell settings/name writer. */
export function createStOriginalOperationBrowser(deps = {}) {
  const { getPresetManager, settingsContext, assertCurrent, assertExclusive, assertAuthorized, saveAndReadBack } = deps;
  const appliedFailures = new WeakSet(), committedFailures = new WeakSet(), unknownFailures = new WeakSet();
  let state = 'open';
  let currentOperation = null;
  const check = (scope, id) => {
    if (typeof assertCurrent !== 'function' || typeof assertExclusive !== 'function' || typeof assertAuthorized !== 'function') throw fail('ST_OPERATION_OWNER_MISSING', '原文档/独占/权限owner未接');
    assertCurrent(scope); assertExclusive(scope);
    if (assertAuthorized(scope, id) !== true) throw fail('NATIVE_EDIT_PERMISSION', '本原生操作未批准');
  };
  const carry = error => {
    if (!keyable(error)) return;
    if (deps.isCommittedFailure?.(error) === true) committedFailures.add(error);
    if (deps.isUnknownFailure?.(error) === true) unknownFailures.add(error);
  };
  const run = async (scope, id, callback) => {
    if (state !== 'open') throw fail('ST_OPERATION_RETIRED', '本原生操作文档已停止新准入');
    check(scope, id);
    if (currentOperation) throw fail('ST_OPERATION_BUSY', '本原生文档已有操作');
    const marker = {}; currentOperation = marker;
    try { return await callback(); }
    catch (error) { carry(error); throw error; }
    finally { if (currentOperation === marker) currentOperation = null; }
  };
  const save = async (scope, expectedRevision, transaction) => {
    check(scope, 'saveSettings');
    if (typeof saveAndReadBack !== 'function') throw fail('ST_OPERATION_WRITER_MISSING', '同child原CAS保存/读回未接');
    const payload = transaction.capture();
    const result = await saveAndReadBack({ scope, expectedRevision, ...payload });
    try { check(scope, 'saveSettings'); }
    catch (error) { if (keyable(error) && result.committed === true) committedFailures.add(error); throw error; }
    return result;
  };
  const globalBinding = createStWorldbookBindingBrowser({ deps, run, check, save, appliedFailures, committedFailures, unknownFailures, carry });
  const scopedState = scope => {
    check(scope, 'readOperations');
    if (typeof deps.readScopedActionState !== 'function') throw fail('ST_OPERATION_SCOPED_STATE', '原单卡许可完整读取未接');
    const value = deps.readScopedActionState(scope);
    if (!value || value.group !== false || value.avatar !== scope.workId || value.sessionId !== scope.sessionId
      || typeof value.allowed !== 'boolean' || value.allowlist !== undefined && (!Array.isArray(value.allowlist) || value.allowlist.some(item => typeof item !== 'string')))
      throw fail('ST_OPERATION_CHARACTER_CHANGED', '原单卡许可或会话完整身份不符');
    return structuredClone(value);
  };
  const scopedIdentity = scope => {
    const selected = deps.readCurrentCharacter?.();
    if (!selected || selected.group !== false || selected.character?.avatar !== scope.workId || selected.sessionId !== scope.sessionId)
      throw fail('ST_OPERATION_CHARACTER_CHANGED', '原当前单卡或会话身份不符');
    return selected;
  };
  return Object.freeze({
    readScopedActionState: scopedState,
    readWorldbookBindingState: globalBinding.readState,
    assertWorldbookBindingCurrent: globalBinding.assertCurrent,
    capabilities: Object.freeze({
      worldbookGlobalBinding: globalBinding.supported,
      selectPreset: typeof getPresetManager === 'function' && typeof settingsContext?.begin === 'function' && typeof saveAndReadBack === 'function'
        && typeof deps.getChatCompletionPreset === 'function' && typeof deps.settingsToUpdate === 'object' && typeof deps.migrateChatCompletionSettings === 'function'
        && [assertCurrent, assertExclusive, assertAuthorized].every(fn => typeof fn === 'function'),
      grantScopedRegex: typeof deps.confirmScopedRegex === 'function' && typeof deps.allowScopedScripts === 'function'
        && typeof deps.disallowScopedScripts === 'function' && typeof deps.readCurrentCharacter === 'function' && typeof deps.reloadCurrentChat === 'function'
        && typeof deps.isScopedScriptsAllowed === 'function' && typeof settingsContext?.begin === 'function' && typeof saveAndReadBack === 'function'
        && [assertCurrent, assertExclusive, assertAuthorized].every(fn => typeof fn === 'function'),
      reloadPreview: typeof deps.reloadCurrentChat === 'function' && typeof deps.readCurrentCharacter === 'function'
        && [assertCurrent, assertExclusive, assertAuthorized].every(fn => typeof fn === 'function'),
      setWorldbookEnabled: typeof deps.loadWorldInfoData === 'function' && typeof deps.saveWorldInfo === 'function' && typeof deps.worldbookContext?.run === 'function'
        && [assertCurrent, assertExclusive, assertAuthorized].every(fn => typeof fn === 'function'),
      setRegexEnabled: typeof deps.getScriptsByType === 'function' && typeof deps.saveScriptsByType === 'function'
        && typeof deps.readRegexContext === 'function' && typeof deps.loadRegexScripts === 'function' && typeof deps.regexContext?.run === 'function'
        && typeof deps.reloadCurrentChat === 'function' && typeof settingsContext?.begin === 'function'
        && [saveAndReadBack, deps.commitCardAndReadBack, deps.commitPresetAndReadBack, assertCurrent, assertExclusive, assertAuthorized].every(fn => typeof fn === 'function'),
    }),
    executePreset({ target, scope, expectedRevision }) {
      return run(scope, 'selectPreset', async () => {
        if (target?.apiId !== 'openai' || typeof target.name !== 'string') throw fail('ST_OPERATION_PRESET_UNSUPPORTED', '本供件只接真实chat-completion预设');
        const manager = getPresetManager?.(target.apiId), value = manager?.findPreset(target.name);
        if (!manager || value === undefined || value === null || typeof manager.selectPreset !== 'function') throw fail('ST_NATIVE_PRESET_NOT_FOUND', '原预设不存在');
        const before = deps.getChatCompletionPreset();
        const list = manager.getPresetList(target.apiId);
        const raw = list.presets[list.preset_names[target.name]];
        if (raw === undefined) throw fail('ST_NATIVE_PRESET_NOT_FOUND', '原预设目录已变化');
        const preset = structuredClone(raw);
        deps.migrateChatCompletionSettings(preset);
        const current = list.settings;
        if (current.bind_preset_to_connection) {
          const changed = Object.entries(deps.settingsToUpdate).filter(([key, [, setting, , connection]]) => connection && preset[key] !== undefined && !sameJson(preset[key], current[setting]));
          if (changed.length && deps.assertPresetConnectionChange?.({ scope, target, changes: changed.map(([key, [, setting]]) => ({ key, setting, before: current[setting], after: preset[key] })) }) !== true)
            throw fail('ST_OPERATION_PRESET_CONNECTION', '原预设将改变未批准的受管连接设置');
        }
        check(scope, 'selectPreset');
        const transaction = settingsContext.begin({ assertCurrent: () => assertCurrent(scope), assertExclusive: () => assertExclusive(scope) });
        try {
          await manager.selectPreset(value);
          check(scope, 'selectPreset');
          if (manager.getSelectedPresetName() !== target.name) throw fail('ST_NATIVE_PRESET_APPLY', '原预设选择未采用');
          const applied = deps.getChatCompletionPreset();
          const altered = Object.entries(deps.settingsToUpdate).filter(([key, [, , , connection]]) => connection && current.bind_preset_to_connection
            && !sameJson(applied[key], before[key]) && !sameJson(applied[key], preset[key]));
          if (altered.length && deps.assertPresetConnectionChange?.({ scope, target, changes: altered.map(([key, [, setting]]) => ({ key, setting, before: before[key], after: applied[key] })) }) !== true)
            throw fail('ST_OPERATION_PRESET_CONNECTION', '原扩展改变了未批准的受管连接设置，未提交');
          const result = await save(scope, expectedRevision, transaction);
          return { committed: result.committed === true, applied: true, requiresReopen: false, current: result.current };
        } catch (error) {
          if (keyable(error) && (!sameJson(before, deps.getChatCompletionPreset()) || manager.getSelectedPresetName() === target.name)) appliedFailures.add(error);
          carry(error); throw error;
        } finally { transaction.close(); }
      });
    },
    beginRetire() { state = 'retiring'; },
    inspect() { return Object.freeze({ state, active: currentOperation !== null }); },
    readRegexContext(scope) { assertCurrent(scope); return deps.readRegexContext(scope); },
    setRegexEnabled({ target, scope, expectedRevision, enabled }) {
      return run(scope, 'setRegexEnabled', async () => {
        if (!target || ![0, 1, 2].includes(target.type) || !Number.isSafeInteger(target.index) || target.index < 0 || !Array.isArray(target.expectedScripts) || typeof enabled !== 'boolean') throw fail('NATIVE_EDIT_INPUT', '原单条 Regex 身份无效');
        const verify = () => {
          check(scope, 'setRegexEnabled');
          const current = deps.readRegexContext(scope);
          if (target.type === 1 && current.character?.group) throw fail('ST_OPERATION_CHARACTER_CHANGED', 'group 不支持单卡 Regex 操作');
          if (target.type === 1 && (scope.workId !== target.avatar || current.character?.avatar !== target.avatar || current.character?.sessionId !== scope.sessionId || current.character?.allowed !== true)) throw fail('ST_OPERATION_REGEX_PERMISSION', '当前单卡身份/会话或原 Regex 许可不符');
          if (target.type === 2 && (current.preset?.apiId !== target.apiId || current.preset?.name !== target.name || current.preset?.allowed !== true)) throw fail('ST_OPERATION_REGEX_PERMISSION', '当前预设身份或原 Regex 许可不符');
          return current;
        };
        const initial = verify();
        const scripts = deps.getScriptsByType(target.type);
        if (!sameJson(scripts, target.expectedScripts)) throw fail('NATIVE_OPERATION_CONFLICT', '原内存 Regex 与本笔已保存捕获不一致');
        const script = scripts[target.index];
        if (!script || (Object.hasOwn(target, 'scriptId') ? script.id !== target.scriptId : !!script.id)) throw fail('ST_OPERATION_REGEX_TARGET', '原 Regex index/ID 已变化');
        const contextEqual = current => current.pluginEnabled === initial.pluginEnabled && ['avatar', 'sessionId', 'group', 'allowed'].every(key => current.character?.[key] === initial.character?.[key])
          && ['apiId', 'name', 'allowed'].every(key => current.preset?.[key] === initial.preset?.[key]);
        if ((!script.disabled) === enabled) return { committed: false, applied: false, requiresReopen: false, storedEnabled: enabled, effectiveEnabled: enabled && initial.pluginEnabled === true };
        const next = structuredClone(scripts); next[target.index].disabled = !enabled;
        const transaction = settingsContext.begin({ assertCurrent: () => { if (!contextEqual(verify())) throw fail('ST_OPERATION_CHARACTER_CHANGED', '原 Regex 操作文档上下文已变化'); }, assertExclusive: () => assertExclusive(scope) });
        let committed = false, applied = false;
        try {
          return await deps.regexContext.run({ scope, target, transaction, assertCurrent: () => { if (!contextEqual(verify())) throw fail('ST_OPERATION_CHARACTER_CHANGED', '原 Regex 操作文档上下文已变化'); } }, async () => {
            await deps.saveScriptsByType(next, target.type); applied = true;
            const result = target.type === 0 ? await save(scope, expectedRevision, transaction) : deps.regexContext.readReceipt();
            if (!result) throw fail('ST_OPERATION_REGEX_UNCOMMITTED', '原 Regex CAS 回执缺失');
            committed = result.committed === true;
            if (!sameJson(deps.getScriptsByType(target.type), next)) throw fail('ST_OPERATION_REGEX_READBACK', '原 Regex 内存采用不符');
            await deps.loadRegexScripts();
            if (!contextEqual(verify())) throw fail('ST_OPERATION_CHARACTER_CHANGED', '原 Regex 显示期间上下文变化');
            await deps.reloadCurrentChat();
            const current = verify();
            if (!contextEqual(current) || !sameJson(deps.getScriptsByType(target.type), next)) throw fail('ST_OPERATION_REGEX_READBACK', '原 Regex 重载后身份或条目不符');
            return { committed, applied: true, requiresReopen: false, current: result.current, storedEnabled: enabled, effectiveEnabled: enabled && current.pluginEnabled === true };
          });
        } catch (error) { if (keyable(error)) { if (applied || !sameJson(deps.getScriptsByType(target.type), scripts)) appliedFailures.add(error); if (committed) committedFailures.add(error); } carry(error); throw error; }
        finally { transaction.close(); }
      });
    },
    grantScopedRegex({ scope, expectedRevision, enabled }) {
      return run(scope, 'grantScopedRegex', async () => {
        if (typeof enabled !== 'boolean') throw fail('NATIVE_EDIT_INPUT', '原单卡许可须明确boolean');
        if (assertAuthorized(scope, 'settings') !== true || assertAuthorized(scope, 'card') !== true) throw fail('NATIVE_EDIT_PERMISSION', '原卡和账号设置双权限未批准');
        const selected = scopedIdentity(scope);
        const before = deps.isScopedScriptsAllowed(selected.character);
        if (before === enabled) return { committed: false, applied: false, requiresReopen: false };
        if (enabled && await deps.confirmScopedRegex({ scope, character: selected.character }) !== true) return { cancelled: true, committed: false, applied: false, requiresReopen: false };
        check(scope, 'grantScopedRegex');
        scopedIdentity(scope);
        if (deps.isScopedScriptsAllowed(selected.character) !== before) throw fail('ST_OPERATION_GRANT_READBACK', '原确认期间许可已变化');
        const transaction = settingsContext.begin({ assertCurrent: () => { assertCurrent(scope); scopedIdentity(scope); }, assertExclusive: () => assertExclusive(scope) });
        let committed = false, applied = false;
        try {
          (enabled ? deps.allowScopedScripts : deps.disallowScopedScripts)(selected.character);
          applied = deps.isScopedScriptsAllowed(selected.character) !== before;
          const result = await save(scope, expectedRevision, transaction); committed = result.committed === true;
          if (deps.isScopedScriptsAllowed(selected.character) !== enabled) throw fail('ST_OPERATION_GRANT_READBACK', '原单卡许可未采用');
          await deps.reloadCurrentChat(); check(scope, 'grantScopedRegex'); scopedIdentity(scope);
          if (deps.isScopedScriptsAllowed(selected.character) !== enabled) throw fail('ST_OPERATION_GRANT_READBACK', '原重载后单卡许可未采用');
          return { committed, applied: true, requiresReopen: false, current: result.current };
        } catch (error) { if (keyable(error)) { if (applied || deps.isScopedScriptsAllowed(selected.character) !== before) appliedFailures.add(error); if (committed) committedFailures.add(error); } carry(error); throw error; }
        finally { transaction.close(); }
      });
    },
    reloadPreview({ scope }) {
      return run(scope, 'reloadPreview', async () => {
        const before = scopedIdentity(scope);
        await deps.reloadCurrentChat(); check(scope, 'reloadPreview');
        const after = deps.readCurrentCharacter();
        if (after.group !== false || after.character?.avatar !== scope.workId || after.sessionId !== scope.sessionId) throw fail('ST_OPERATION_CHARACTER_CHANGED', '原重载会话身份已变化');
        return { committed: false, applied: true, requiresReopen: false };
      });
    },
    setWorldbookEnabled({ target, scope, expectedRevision, enabled }) {
      if (target?.kind === 'worldbook-global-binding') return globalBinding.execute({ target, scope, expectedRevision, enabled });
      return run(scope, 'setWorldbookEnabled', async () => {
        if (target?.kind !== 'worldbook-entry' || typeof target.name !== 'string' || typeof enabled !== 'boolean') throw fail('NATIVE_EDIT_INPUT', '原独立世界书条目身份无效');
        const data = await deps.loadWorldInfoData(target.name); check(scope, 'setWorldbookEnabled');
        if (!data?.entries || !Object.hasOwn(data.entries, target.uid)) throw fail('NATIVE_EDIT_NOT_FOUND', '原世界书条目不存在');
        const next = structuredClone(data); next.entries[target.uid].disable = !enabled;
        try {
          return await deps.worldbookContext.run({ scope, target, expectedRevision, assertCurrent: () => check(scope, 'setWorldbookEnabled') }, async () => {
            await deps.saveWorldInfo(target.name, next, true);
            const result = deps.worldbookContext.readReceipt();
            if (!result) throw fail('ST_OPERATION_BOOK_UNCOMMITTED', '原世界书CAS回执缺失');
            return { committed: result.committed === true, applied: true, requiresReopen: false, current: result.current };
          });
        } catch (error) { if (keyable(error)) appliedFailures.add(error); carry(error); throw error; }
      });
    },
    isAppliedFailure: error => keyable(error) && appliedFailures.has(error),
    isCommittedFailure: error => keyable(error) && committedFailures.has(error),
    isUnknownFailure: error => keyable(error) && unknownFailures.has(error),
  });
}
