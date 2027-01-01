// 工作型部件：作者要求、逐字对照、显式决定；不持有会话或保存权限。
const mounted = new WeakSet();
const methods = ['getState', 'propose', 'revise', 'reject', 'confirm', 'reconcile'];
const statuses = {
  idle: '等待作者要求',
  model_pending: '正在生成提案；尚未保存',
  proposal_ready: '提案待确认；尚未保存',
  saving: '正在保存候选',
  commit_unknown: '提交结果未知；仅可只读核对',
  closing: '会话正在关闭',
  closed: '会话已关闭',
};
const hasText = value => typeof value === 'string' && value.trim() !== '';
const clone = value => structuredClone(value);
const panelError = (code, message) => Object.assign(new Error(message), { code, stage: 'panel' });

function safeMessage(error) {
  let message = typeof error?.message === 'string' ? error.message : String(error);
  for (const item of [error?.rawReply, error?.attemptPath, error?.path, error?.cause?.path]) {
    if (typeof item === 'string' && item !== '') {
      message = message.split(item).join(item === error?.rawReply ? '[私有内容]' : '[私有路径]');
    }
  }
  return message.replace(/[A-Za-z]:[\\/][^\s"'<>，；]+|\\\\[^\s"'<>，；]+|\/(?:Users|home|tmp|var|private|data|workspace|Workplace)\/[^\s"'<>，；]+/g, '[私有路径]');
}

export function createCreatorPanel(root, { client, mode = 'motive' } = {}) {
  const documentMode = mode === 'document';
  const errorFor = (code, message) => {
    const error = panelError(code, message);
    if (documentMode || !['motive', 'document'].includes(mode)) {
      delete error.stack;
      Object.assign(error, { contract: 'creator-document-public-view@1', ok: false, action: 'stop', unknown: true, retryable: false, autoRetry: false });
    }
    return error;
  };
  if (!['motive', 'document'].includes(mode)) throw errorFor('MODE_INVALID', '制作面板模式无效。');
  if (!root?.ownerDocument?.createElement || typeof root.append !== 'function') {
    throw errorFor('ROOT_REQUIRED', 'root must be a DOM element with ownerDocument');
  }
  if (mounted.has(root)) throw errorFor('PANEL_ALREADY_MOUNTED', 'root already has a creator panel');
  const api = {};
  for (const name of methods) {
    if (typeof client?.[name] !== 'function') throw errorFor('CLIENT_REQUIRED', `client.${name} is required`);
    api[name] = client[name].bind(client);
  }
  const doc = root.ownerDocument;
  const listeners = [];
  function element(tag, key, text) {
    const node = doc.createElement(tag);
    if (key) node.setAttribute('data-creator', key);
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function section(parent, key, title) {
    const node = element('section', key);
    node.append(element('h3', null, title));
    parent.append(node);
    return node;
  }
  function field(parent, key, title) {
    const label = element('label', null, title);
    const input = element('textarea', key);
    input.rows = 3;
    label.append(input);
    parent.append(label);
    return input;
  }
  function button(parent, key, title) {
    const node = element('button', key, title);
    node.type = 'button';
    parent.append(node);
    return node;
  }
  function listen(node, type, fn) {
    listeners.push(() => node.removeEventListener(type, fn));
    node.addEventListener(type, fn);
  }
  let shell;
  try {
  shell = element('section', 'panel');
  shell.className = 'creator-motive-panel';
  shell.setAttribute('aria-label', documentMode ? '通用字段制作' : '人物动机制作');
  if (documentMode) shell.setAttribute('data-mode', 'document');
  const header = element('header');
  header.append(element('h2', null, documentMode ? '字段制作' : '人物动机'));
  const readButton = button(header, 'refresh', '读取当前状态');
  shell.append(header);
  const status = element('p', 'status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  const saveState = element('p', 'save-state');
  const errorBox = element('p', 'error');
  errorBox.setAttribute('role', 'alert');
  shell.append(status, saveState, errorBox);
  const intentSection = section(shell, 'intent-section', '本轮作者要求');
  const modeLabel = documentMode ? element('label', null, '提案模式') : null;
  const modeSelect = documentMode ? element('select', 'mode') : null;
  if (documentMode) {
    for (const [value, title] of [['author', '编辑字段'], ['preserve', '保留原文']]) {
      const option = element('option', null, title); option.value = value; modeSelect.append(option);
    }
    modeSelect.value = 'author';
    modeLabel.append(modeSelect); intentSection.append(modeLabel);
  }
  const intent = field(intentSection, 'intent', '作者要求');
  const proposeButton = button(intentSection, 'propose', documentMode ? '提交作者提案' : '生成提案');
  const comparison = section(shell, 'comparison', documentMode ? '字段与差异' : '动机对照');
  const capabilityText = documentMode ? element('pre', 'compatibility') : null;
  const fieldHost = documentMode ? element('div', 'fields') : null;
  if (documentMode) comparison.append(capabilityText, fieldHost);
  const columns = element('div', 'comparison-columns');
  comparison.append(columns);
  const savedSection = section(columns, 'saved', documentMode ? '已保存值证据' : '当前已保存文本');
  const savedText = element('pre', 'saved-text');
  savedSection.append(savedText);
  const proposedSection = section(columns, 'proposed', '待确认提案');
  const proposedText = element('pre', 'proposed-text');
  proposedSection.append(proposedText);
  const revision = field(comparison, 'revision', '修订提案');
  if (documentMode) revision.parentNode.hidden = true;
  const draftState = element('p', 'draft-state');
  comparison.append(draftState);
  const reviseButton = button(comparison, 'revise', '更新提案');
  const reason = field(comparison, 'reason', '拒绝理由');
  const decisions = element('div', 'decisions');
  const rejectButton = button(decisions, 'reject', '拒绝提案');
  const confirmButton = button(decisions, 'confirm', '确认并保存候选');
  comparison.append(decisions);
  const reconcileButton = button(shell, 'reconcile', '只读核对提交');
  const records = section(shell, 'records', '作者记录');
  const recordColumns = element('div', 'record-columns');
  records.append(recordColumns);
  const explicitList = element('ol', 'explicit-list');
  const suggestionList = element('ol', 'suggestion-list');
  const rejectedList = element('ol', 'rejected-list');
  const confirmedList = element('ol', 'confirmed-list');
  section(recordColumns, 'explicit', '明确要求').append(explicitList);
  const suggestions = section(recordColumns, 'suggestions', '建议与拒绝');
  suggestions.append(suggestionList, element('h4', null, '拒绝记录'), rejectedList);
  section(recordColumns, 'confirmed', '已确认决定').append(confirmedList);
  mounted.add(root);
  root.append(shell);

  let state = null;
  let identity = null;
  let terminal = null;
  let invalid = false;
  let disposed = false;
  let busy = null;
  let reading = false;
  let readFailed = false;
  let unknown = false;
  let stopped = false;
  let stopAction = null;
  let epoch = 0;
  let readEpoch = 0;
  let lastError = null;
  let errorStage = null;
  let notice = '';
  let editorDigest = null;
  let knownSaved = null;
  let confirmedReceipt = null;
  const documentRows = new Map();
  const formatValue = value => typeof value === 'string' ? value : JSON.stringify(value);
  const formatChanges = changes => changes.map(item => `${item.fieldId} = ${formatValue(item.value)}`).join('\n');
  const ordered = changes => [...changes].sort((a, b) => a.fieldId < b.fieldId ? -1 : a.fieldId > b.fieldId ? 1 : 0)
    .map(item => ({ op: item.op, fieldId: item.fieldId, value: item.value }));
  function documentDraft() {
    if (modeSelect.value === 'preserve') return { valid: true, selection: [], changes: [] };
    const changes = [];
    let valid = modeSelect.value === 'author';
    for (const [fieldId, row] of documentRows) {
      if (!row.select.checked) continue;
      let value;
      if (row.field.type === 'string') value = row.input.value;
      else if (row.field.type === 'number') {
        value = Number(row.input.value);
        if (row.input.value.trim() === '' || !Number.isFinite(value)) valid = false;
      } else if (row.field.type === 'boolean') value = row.input.checked;
      else value = null;
      if (row.field.consumer.status !== 'verified' || !row.field.operations.includes('set-value')) valid = false;
      changes.push({ op: 'set-value', fieldId, value });
    }
    return { valid: valid && changes.length > 0, selection: changes.map(item => item.fieldId), changes: ordered(changes) };
  }
  function documentDirty(proposal) {
    const draft = documentDraft();
    return !!proposal && (!draft.valid || JSON.stringify(draft.changes) !== JSON.stringify(ordered(proposal.changes)));
  }
  function ensureDocumentRows() {
    if (documentRows.size || !state.registry.length) return;
    const start = listeners.length;
    const pendingRows = [];
    try {
      for (const field of state.registry) {
        const row = element('div', 'field-row');
        row.setAttribute('data-field-id', field.fieldId);
        const selectLabel = element('label');
        const select = element('input', 'field-select'); select.type = 'checkbox';
        selectLabel.append(select, element('span', null, `${field.fieldId} · ${field.pointer}`));
        const metadata = element('pre', 'field-metadata', `${field.type} · ${field.consumer.status}\n${field.consumer.evidence}\n${field.impact}`);
        const saved = element('pre', 'field-before', '当前值未提供');
        const inputLabel = element('label', null, '新值');
        const input = field.type === 'string' ? element('textarea', 'field-value')
          : field.type === 'null' ? element('output', 'field-value', 'null') : element('input', 'field-value');
        if (field.type === 'string') input.rows = 3;
        if (field.type === 'number') { input.type = 'number'; input.step = 'any'; }
        if (field.type === 'boolean') input.type = 'checkbox';
        inputLabel.append(input); row.append(selectLabel, metadata, saved, inputLabel);
        listen(select, 'change', render); listen(input, 'input', render); listen(input, 'change', render);
        pendingRows.push([field.fieldId, { field, node: row, select, input, saved }]);
      }
      fieldHost.append(...pendingRows.map(([, row]) => row.node));
      for (const [fieldId, row] of pendingRows) documentRows.set(fieldId, row);
    } catch (error) {
      for (const remove of listeners.splice(start).reverse()) { try { remove(); } catch { /* Preserve the setup failure. */ } }
      for (const [, row] of pendingRows) row.node.remove();
      throw errorFor('PANEL_SETUP_FAILED', '字段控件未能建立；请重新读取或重建面板。');
    }
  }
  function normalizeError(error) {
    if (!documentMode || error?.contract === 'creator-document-public-view@1') return error;
    return errorFor('VIEW_INVALID', '公开错误回执无效；请停止当前面板并由宿主核对。');
  }

  function list(node, values, renderItem) {
    const items = values.map(value => {
      const item = element('li');
      for (const text of renderItem(value)) item.append(element('pre', null, text));
      return item;
    });
    node.replaceChildren(...items);
    if (!items.length) node.append(element('li', null, '暂无记录'));
  }
  function currentProposal() {
    return !terminal && !invalid && state?.status === 'proposal_ready' ? state.proposal : null;
  }
  function writable() {
    return !!state && !disposed && !invalid && !terminal && !busy && !reading && !readFailed && !unknown && !stopped
      && ['idle', 'proposal_ready'].includes(state.status);
  }
  function applyErrorLock(error, source = 'command') {
    if (error?.action === 'stop' || error?.action === 'close_and_reopen') {
      stopped = true;
      stopAction = error.action;
      unknown = false;
      return true;
    }
    if (source === 'read') return false;
    if (error?.unknown === true || error?.commitStatus === 'unknown') {
      unknown = true;
      return true;
    }
    return false;
  }
  function render() {
    if (disposed) return;
    const proposal = currentProposal();
    const dirty = documentMode ? documentDirty(proposal) : !!proposal && revision.value !== proposal.motive;
    shell.setAttribute('aria-busy', String(!!busy || reading));
    status.textContent = invalid ? '会话身份或状态不一致；部件已锁定'
      : terminal ? statuses[terminal]
        : stopped ? (stopAction === 'close_and_reopen' ? '会话已关闭或需要重开；当前面板已停止写入' : '项目所有权或恢复状态已停止写入；请正常关闭后由宿主重开面板')
          : unknown ? statuses.commit_unknown
            : busy ? ({ propose: statuses.model_pending, confirm: statuses.saving, revise: '正在更新提案', reject: '正在记录拒绝', reconcile: '正在只读核对提交' })[busy]
              : reading ? '正在读取状态'
                : readFailed ? '状态读取失败；写入已锁定'
                  : notice || statuses[state?.status] || '尚未读取状态';
    const confirmed = state?.authorRecords?.confirmed ?? [];
    saveState.textContent = confirmed.length
      ? `候选已保存（版本 ${state.version}）；未应用、未试玩`
      : '尚无已确认候选；未应用、未试玩';
    if (documentMode && confirmedReceipt && readFailed) status.textContent = `已收到候选版本 ${confirmedReceipt.version} 确认回执，状态尚待核对`;
    savedText.textContent = documentMode
      ? proposal?.differences?.length ? proposal.differences.map(item => `${item.fieldId} = ${formatValue(item.before)}`).join('\n')
        : confirmed.at(-1)?.changes?.length ? formatChanges(confirmed.at(-1).changes) : '尚未提供字段当前值'
      : knownSaved?.text ?? '尚无可读的已保存文本';
    proposedText.textContent = documentMode
      ? proposal ? proposal.changes.length ? formatChanges(proposal.changes) : '无字段变化' : '暂无待确认提案'
      : proposal?.after ?? '暂无待确认提案';
    draftState.textContent = !proposal ? '无可修订提案' : dirty ? '本地改字未写入提案；尚未保存' : '当前提案待确认；尚未保存';
    errorBox.hidden = !lastError;
    errorBox.textContent = lastError
      ? `${lastError?.code ?? 'ERROR'}\n${documentMode ? lastError.message : safeMessage(lastError)}\n阶段：${lastError?.stage ?? errorStage ?? 'unknown'}`
      : '';
    readButton.disabled = disposed || !!busy || reading;
    intent.disabled = !writable();
    proposeButton.disabled = !writable() || !hasText(intent.value) || (documentMode && (!!proposal || !documentDraft().valid));
    const canEdit = writable() && !!proposal;
    revision.disabled = !canEdit;
    reviseButton.disabled = !canEdit || !dirty || (documentMode ? !documentDraft().valid : !hasText(revision.value));
    reason.disabled = !canEdit;
    rejectButton.disabled = !canEdit || dirty || !hasText(reason.value);
    confirmButton.disabled = !canEdit || dirty;
    reconcileButton.hidden = !unknown || stopped;
    reconcileButton.disabled = !state || !!busy || reading || !!terminal || invalid || stopped;
    if (documentMode) {
      modeSelect.disabled = !writable() || !!proposal;
      capabilityText.textContent = state ? `已支持：${state.compatibility.supported.join('、') || '无'}\n未支持：${state.compatibility.unsupported.join('、') || '无'}` : '尚未读取字段声明';
      for (const [fieldId, row] of documentRows) {
        const allowed = row.field.consumer.status === 'verified' && row.field.operations.includes('set-value');
        row.select.disabled = !writable() || !!proposal || modeSelect.value === 'preserve' || !allowed;
        row.input.disabled = !writable() || modeSelect.value === 'preserve' || !allowed || !row.select.checked;
        const difference = proposal?.differences.find(item => item.fieldId === fieldId);
        row.saved.textContent = difference ? `当前值：${formatValue(difference.before)}` : '当前值未提供';
      }
    }
    list(explicitList, state?.authorRecords?.explicit ?? [], item => documentMode ? [item.mode, item.text] : [item.text]);
    list(suggestionList, state?.authorRecords?.suggestions ?? [], item => [
      `${item.origin === 'author' ? documentMode && item.phase === 'initial' ? '作者提案' : '作者修订' : '模型建议'} · ${item.status === 'confirmed' ? '已确认' : item.status === 'rejected' ? '已拒绝' : item.status === 'pending' ? '待确认' : '历史建议'}`,
      documentMode ? formatChanges(item.changes) || '无字段变化' : item.motive,
    ]);
    list(rejectedList, state?.authorRecords?.rejected ?? [], item => [documentMode ? formatChanges(item.changes) : item.motive, item.reason]);
    list(confirmedList, confirmed, item => [`版本 ${item.version}`, item.authorInput, documentMode ? formatChanges(item.changes) || '无字段变化' : item.motive]);
  }
  function accept(next) {
    if (!next || !Object.hasOwn(statuses, next.status) || !next.projectId || !next.sessionId
      || !Number.isSafeInteger(next.version) || !Number.isSafeInteger(next.checkpoint?.sequence)) {
      invalid = true;
      throw errorFor('STATE_INVALID', 'client.getState returned an invalid session state');
    }
    const nextIdentity = JSON.stringify([next.projectId, next.sessionId]);
    if (identity !== null && identity !== nextIdentity) {
      invalid = true;
      throw errorFor('CLIENT_SESSION_CHANGED', 'client session identity changed; recreate this panel');
    }
    if (state && (next.version < state.version || next.checkpoint.sequence < state.checkpoint.sequence)) {
      throw errorFor('STATE_STALE', 'client state cannot move backward');
    }
    if (documentMode) {
      const cp = next.checkpoint;
      const hashes = [cp.headSha256, cp.candidateSha256, next.candidate?.sha256, next.profileSha256, next.sourceArchiveDigest, next.sourceManifestDigest];
      const immutable = value => JSON.stringify([value.sourceId, value.profileId, value.profileSha256, value.sourceArchiveDigest,
        value.sourceManifestDigest, value.registry, value.compatibility]);
      if (cp.projectId !== next.projectId || cp.version !== next.version || cp.candidateSha256 !== next.candidate?.sha256
        || hashes.some(value => typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value))
        || !Array.isArray(next.registry) || !next.compatibility || !Array.isArray(next.compatibility.supported) || !Array.isArray(next.compatibility.unsupported)
        || (state && immutable(state) !== immutable(next))
        || (state && cp.sequence === state.checkpoint.sequence && (cp.headSha256 !== state.checkpoint.headSha256
          || cp.candidateSha256 !== state.checkpoint.candidateSha256 || next.version !== state.version))) {
        invalid = true;
        throw errorFor('STATE_INVALID', '字段状态、来源或检查点不一致；请重建面板。');
      }
    }
    identity = nextIdentity;
    state = clone(next);
    if (documentMode) {
      ensureDocumentRows();
      if (state.lastFailure) applyErrorLock(state.lastFailure, 'read');
    }
    const saved = state.proposal?.before ?? state.authorRecords?.confirmed?.at(-1)?.motive;
    if (typeof saved === 'string') knownSaved = { version: state.version, text: saved };
    else if (knownSaved?.version !== state.version) knownSaved = null;
    if (['closing', 'closed'].includes(next.status)) {
      terminal = terminal === 'closed' ? 'closed' : next.status;
      epoch += 1;
      busy = null;
    }
    if (next.status === 'commit_unknown' && !stopped) unknown = true;
    const digest = state.proposal?.binding?.digest ?? null;
    if (digest !== editorDigest) {
      editorDigest = digest;
      revision.value = state.proposal?.motive ?? '';
      if (documentMode && state.proposal) {
        const request = state.authorRecords.explicit.find(item => item.requestId === state.proposal.binding.requestId);
        modeSelect.value = request?.mode === 'preserve' ? 'preserve' : 'author';
        for (const [fieldId, row] of documentRows) {
          row.select.checked = state.proposal.targetSelection.includes(fieldId);
          const change = state.proposal.changes.find(item => item.fieldId === fieldId);
          if (change && row.field.type === 'boolean') row.input.checked = change.value;
          else if (change && row.field.type !== 'null') row.input.value = String(change.value);
        }
      }
      reason.value = '';
    }
  }
  async function read({ clearError = false, reconciled = false } = {}) {
    if (disposed) return;
    const token = ++readEpoch;
    reading = true;
    render();
    try {
      const next = await api.getState();
      if (disposed || token !== readEpoch) return;
      accept(next);
      readFailed = false;
      confirmedReceipt = null;
      if (reconciled && next.status !== 'commit_unknown' && !stopped) unknown = false;
      if (clearError) { lastError = null; errorStage = null; }
      return clone(state);
    } catch (caught) {
      const error = normalizeError(caught);
      if (!disposed && token === readEpoch) {
        readFailed = true;
        applyErrorLock(error, 'read');
        if (!lastError || clearError) { lastError = error; errorStage = 'getState'; }
      }
      throw error;
    } finally {
      if (!disposed && token === readEpoch) { reading = false; render(); }
    }
  }
  async function perform(name, args) {
    if (name === 'reconcile') {
      if (!unknown || stopped || !state || busy || reading || terminal || invalid || disposed) return;
    } else if (!writable()) return;
    const token = ++epoch;
    busy = name;
    lastError = null;
    notice = '';
    confirmedReceipt = null;
    render();
    let commandCompleted = false;
    try {
      const result = await api[name](...args);
      if (disposed || token !== epoch) return;
      commandCompleted = true;
      if (documentMode && name === 'confirm') confirmedReceipt = result;
      const reconciled = name === 'reconcile' && ['committed', 'not_committed', 'no_uncertainty'].includes(result?.status);
      if (name === 'reconcile' && !reconciled) throw errorFor('RECONCILE_INVALID', 'client.reconcile returned an unknown result');
      await read({ reconciled });
      if (disposed || token !== epoch) return;
      if (name === 'reconcile') {
        notice = result.status === 'not_committed' ? '核对结果：尚未提交；未自动重试' : '只读核对完成';
      }
    } catch (caught) {
      const error = normalizeError(caught);
      if (disposed || token !== epoch) return;
      lastError = error;
      errorStage = name;
      applyErrorLock(error, documentMode && commandCompleted ? 'read' : 'command');
      if (!commandCompleted) {
        try { await read(); } catch { /* 原命令错误保留，读取失败另行锁住写入。 */ }
      }
    } finally {
      if (!disposed && token === epoch) { busy = null; render(); }
    }
  }
  listen(intent, 'input', render);
  listen(revision, 'input', render);
  listen(reason, 'input', render);
  if (documentMode) listen(modeSelect, 'change', render);
  listen(proposeButton, 'click', () => {
    if (!proposeButton.disabled) {
      const draft = documentMode ? documentDraft() : null;
      void perform('propose', [documentMode
        ? { mode: modeSelect.value, authorInput: intent.value, targetSelection: draft.selection, changes: draft.changes }
        : intent.value]);
    }
  });
  listen(reviseButton, 'click', () => {
    if (!reviseButton.disabled) void perform('revise', [clone(state.proposal.binding), documentMode ? documentDraft().changes : revision.value]);
  });
  listen(rejectButton, 'click', () => {
    if (!rejectButton.disabled) void perform('reject', [clone(state.proposal.binding), reason.value]);
  });
  listen(confirmButton, 'click', () => {
    if (!confirmButton.disabled && currentProposal() && (documentMode ? !documentDirty(state.proposal) : revision.value === state.proposal.motive)) {
      void perform('confirm', [clone(state.proposal.binding)]);
    }
  });
  listen(reconcileButton, 'click', () => {
    if (!reconcileButton.disabled) void perform('reconcile', []);
  });
  listen(readButton, 'click', () => {
    if (!readButton.disabled) void read({ clearError: true }).catch(() => {});
  });
  const ready = read();
  // 首次失败已在DOM呈现，拥有者仍可await同一个ready取得原错误。
  void ready.catch(() => {});
  return {
    ready,
    refresh: () => read({ clearError: true }),
    getLastError: () => lastError,
    dispose() {
      if (disposed) return;
      disposed = true;
      epoch += 1;
      readEpoch += 1;
      for (const remove of listeners) remove();
      shell.remove();
      mounted.delete(root);
    },
  };
  } catch (error) {
    for (const remove of listeners.reverse()) { try { remove(); } catch { /* Preserve the setup error. */ } }
    try { shell?.remove(); } finally { mounted.delete(root); }
    throw documentMode ? normalizeSetupError(error) : error;
  }
  function normalizeSetupError(error) {
    return error?.contract === 'creator-document-public-view@1' ? error
      : errorFor('PANEL_SETUP_FAILED', '制作面板未能建立；请由宿主重新挂载。');
  }
}
