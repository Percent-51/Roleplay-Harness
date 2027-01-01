const projectionError = (message, cause) => Object.assign(Error(message, { cause }), {
  code: 'ST_MEMORY_PUBLIC_PROJECTION_UNAVAILABLE', statusCode: 409,
});

// Canonical *arguments* to the original display/prompt rules, never a source
// text, hash, replacement execution, or raw profile dump.
function aiRuleArguments(scripts) {
  if (!Array.isArray(scripts)) throw projectionError('ST 原文档没有返回有效规则列表。');
  return scripts.flatMap(rule => {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) throw projectionError('ST 原规则格式无法核实。');
    if (rule.disabled || !rule.findRegex || (!rule.markdownOnly && !rule.promptOnly)) return [];
    if (!Array.isArray(rule.placement)) throw projectionError('ST 原规则没有可核实的 placement。');
    if (!rule.placement.includes(2)) return [];
    if (typeof rule.findRegex !== 'string' || typeof rule.replaceString !== 'string' ||
        !Array.isArray(rule.trimStrings) || rule.trimStrings.some(value => typeof value !== 'string')) {
      throw projectionError('ST 原规则内容无法核实。');
    }
    return [[rule.findRegex, rule.replaceString, [...rule.trimStrings], rule.substituteRegex ?? null,
      rule.minDepth ?? null, rule.maxDepth ?? null, !!rule.markdownOnly, !!rule.promptOnly]];
  });
}

export function takeStNativeRegexState({ st, extensionSettings, getRegexScripts, scope }) {
  const active = st.characters?.[st.this_chid];
  if (st.settingsReady !== true || active?.avatar !== scope.workId || st.getCurrentChatId() !== scope.sessionId ||
      st.chat_metadata?.integrity !== scope.branchId || !Array.isArray(extensionSettings.disabledExtensions)) {
    throw projectionError('ST 原执行文档不在已就绪的准确会话。');
  }
  const disabled = extensionSettings.disabledExtensions.includes('regex');
  return { disabled, rules: disabled ? [] : aiRuleArguments(getRegexScripts({ allowedOnly: true })) };
}

export function persistedStNativeRegexState(state) {
  if (!state || !Array.isArray(state.disabledExtensions)) throw projectionError('ST 持久规则无法核实。');
  const disabled = state.disabledExtensions.includes('regex');
  if (disabled) return { disabled, rules: [] };
  if (state.presetAllowed) throw projectionError('已许可预设 Regex 未取得可信实时来源。');
  return { disabled, rules: aiRuleArguments([...state.global, ...state.scoped]) };
}

/** Same in-process ST owner supplies both closures; no version or source is
 * accepted from a public request body. Page output is a veto, not projection. */
export function createStNativeRegexStateAssertion({ getDocument, assertDocument, readLive, readPersistedRules }) {
  if ([getDocument, assertDocument, readLive, readPersistedRules].some(value => typeof value !== 'function')) {
    throw projectionError('ST 实时规则核对缺原 owner 回读或租约。');
  }
  return async (scope, state) => {
    const expected = JSON.stringify(persistedStNativeRegexState(state));
    const doc = getDocument();
    if (!doc?.documentId || doc.workId !== scope.workId || doc.sessionId !== scope.sessionId) {
      throw projectionError('ST 规则核对不属当前原文档。');
    }
    assertDocument(doc);
    let live;
    try { live = await readLive(doc, scope); }
    catch (error) { throw projectionError('未收到本次原文档规则回读。', error); }
    assertDocument(doc);
    const after = JSON.stringify(persistedStNativeRegexState(await readPersistedRules(scope)));
    assertDocument(doc);
    if (after !== expected || JSON.stringify(live) !== expected) {
      throw projectionError('ST 正在使用的公开正文规则与当前原盘不一致。');
    }
  };
}
