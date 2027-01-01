const fail = (code, message) => Object.assign(new Error(message), { code });
const sameScope = (a, b) => ['instanceId', 'runtimeId', 'kind', 'workId', 'sessionId'].every(key => a?.[key] === b?.[key]);
const sameJson = (a, b) => {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameJson(a[key], b[key]));
};

/** Trusted same-process binding only. Private captures never enter native-browser payloads. */
export function createStBrowserOperationOwner({ initialize, trusted }) {
  if (typeof initialize !== 'function' || !trusted || ['assertCurrent', 'assertExclusive', 'assertAuthorized'].some(key => typeof trusted[key] !== 'function')) throw new TypeError('fixed initializer and trusted original document owner required');
  let active = null, state = 'open';
  const current = scope => {
    if (!active || !sameScope(active.scope, scope)) throw fail('ST_OPERATION_COMMIT_OWNER', '本笔原文档提交owner未绑定');
    trusted.assertCurrent(scope); trusted.assertExclusive(scope);
    return active;
  };
  const invokeCommit = (name, input) => {
    const context = current(input.scope);
    const { expectedRevision, ...publicInput } = input;
    // The Node closure owns the actual capture/revision. Browser input may not select it.
    if (typeof context[name] !== 'function') throw fail('ST_OPERATION_WRITER_MISSING', '本笔原生提交接口未接');
    return context[name](publicInput);
  };
  const runtime = initialize({ ...trusted,
    saveAndReadBack: input => invokeCommit('saveAndReadBack', input),
    commitWorldbookAndReadBack: input => invokeCommit('commitWorldbookAndReadBack', input),
    commitCardAndReadBack: input => invokeCommit('commitCardAndReadBack', input),
    commitPresetAndReadBack: input => invokeCommit('commitPresetAndReadBack', input),
  });
  const cleanInput = input => { const { expectedRevision, ...publicInput } = input; return publicInput; };
  const publicRuntime = Object.freeze({
    executePreset: input => runtime.executePreset(cleanInput(input)),
    grantScopedRegex: input => runtime.grantScopedRegex(cleanInput(input)),
    setWorldbookEnabled: input => runtime.setWorldbookEnabled(cleanInput(input)),
    reloadPreview: input => runtime.reloadPreview(cleanInput(input)),
    setRegexEnabled: input => runtime.setRegexEnabled(cleanInput(input)),
  });
  return Object.freeze({
    contract: 'st-trusted-browser-operation-owner@1', capabilities: runtime.capabilities,
    assertCurrent: scope => trusted.assertCurrent(scope),
    readScopedActionState: scope => { trusted.assertCurrent(scope); return runtime.readScopedActionState(scope); },
    assertScopedActionCurrent({ scope, descriptor, selection = true }) {
      trusted.assertCurrent(scope);
      const live = runtime.readScopedActionState(scope);
      if (['avatar','sessionId','group'].some(key => live[key] !== descriptor[key])
        || selection && (live.allowed !== descriptor.allowed || !sameJson(live.allowlist, descriptor.allowlist)))
        throw fail('NATIVE_OPERATION_CONFLICT', '原单卡许可名单或会话已变化');
      return true;
    },
    readWorldbookBindingState: scope => { trusted.assertCurrent(scope); return runtime.readWorldbookBindingState(scope); },
    assertWorldbookBindingCurrent: input => runtime.assertWorldbookBindingCurrent(input),
    readRegexContext: scope => { trusted.assertCurrent(scope); return runtime.readRegexContext(scope); },
    assertRegexCurrent({ scope, descriptor }) {
      trusted.assertCurrent(scope);
      const current = runtime.readRegexContext(scope);
      if (descriptor.pluginEnabled !== current.pluginEnabled || ['character', 'preset'].some(kind => descriptor[kind] && Object.entries(descriptor[kind]).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(current[kind]?.[key])))) throw fail('NATIVE_OPERATION_CONFLICT', '原 Regex 目录身份/许可已变化');
      if (descriptor.scripts && Object.entries(descriptor.scripts).some(([type, expected]) => !sameJson(expected, current.scripts?.[type]))) throw fail('NATIVE_OPERATION_CONFLICT', '原 Regex 目录完整脚本已变化');
      return true;
    },
    async withCommitOwner(context, callback) {
      if (state !== 'open') throw fail('ST_OPERATION_RETIRED', '原文档提交owner已停止新准入');
      if (active) throw fail('ST_OPERATION_BUSY', '同原文档已有提交owner');
      if (typeof context?.operationId !== 'string' || !context.operationId || typeof callback !== 'function'
        || ['saveAndReadBack', 'commitWorldbookAndReadBack'].some(key => typeof context[key] !== 'function')) throw new TypeError('one trusted operation and both same-child commit closures required');
      trusted.assertCurrent(context.scope); trusted.assertExclusive(context.scope);
      const marker = { ...context }; active = marker;
      try { return await callback(publicRuntime); }
      finally { if (active === marker) active = null; }
    },
    beginRetire() { state = 'retiring'; runtime.beginRetire?.(); },
    inspect: () => Object.freeze({ state, active: active !== null }),
    isCommittedFailure: error => runtime.isCommittedFailure(error),
    isAppliedFailure: error => runtime.isAppliedFailure(error),
    isUnknownFailure: error => runtime.isUnknownFailure(error),
  });
}
