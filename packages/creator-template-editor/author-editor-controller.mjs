const clone = value => JSON.parse(JSON.stringify(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const errorInfo = error => ({ code: error?.code ?? 'EDITOR_ACTION_FAILED', message: error?.message ?? '编辑操作失败',
  ...(error?.detail ? { detail: clone(error.detail) } : {}) });
const failure = (code, message) => Object.assign(new Error(message), { code });

// Only an ephemeral form projection. Validation, reference repair, binding and saving stay server-side.
function draftModules(descriptor, base, operations) {
  const result = clone(base);
  for (const op of operations) {
    const module = descriptor.modules.find(row => row.moduleId === op.moduleId);
    const row = result.find(row => row.moduleId === op.moduleId);
    if (!module || !row) throw failure('EDITOR_MODULE', '找不到要编辑的模块');
    const value = row.value;
    const oldIds = module.typeId === 'ag.people' && module.typeVersion === '1' ? value.map(person => person[module.idField]) : null;
    const find = id => {
      const index = value.findIndex(item => item[module.idField] === id);
      if (index < 0) throw failure('EDITOR_ITEM_MISSING', '人物或成员已不在当前草稿中');
      return index;
    };
    if (['set-field', 'unset-field'].includes(op.op)) {
      const field = module.fields.find(field => field.fieldId === op.fieldId);
      if (!field) throw failure('EDITOR_FIELD', '找不到要编辑的字段');
      const object = module.kind === 'collection' ? value[find(op.itemId)] : value;
      if (op.op === 'unset-field') delete object[field.key]; else object[field.key] = clone(op.value);
    } else if (op.op === 'insert-item') value.splice(op.beforeId === null ? value.length : find(op.beforeId), 0, clone(op.item));
    else if (op.op === 'remove-item') value.splice(find(op.itemId), 1);
    else if (op.op === 'move-item') {
      const [item] = value.splice(find(op.itemId), 1);
      value.splice(op.beforeId === null ? value.length : find(op.beforeId), 0, item);
    } else throw failure('EDITOR_OPERATION', '不支持的编辑操作');
    if (oldIds) {
      const publicRow = result.find(candidate => descriptor.modules.find(spec => spec.moduleId === candidate.moduleId)?.typeId === 'ag.public-materials');
      for (const entry of publicRow?.value.entries ?? []) {
        const match = /^content\.json#\/people\/(0|[1-9][0-9]*)(\/.*)?$/.exec(entry.basisRef);
        if (!match) continue;
        const index = value.findIndex(person => person[module.idField] === oldIds[Number(match[1])]);
        // Never remove a dangling reference locally; the server must reject it.
        if (index >= 0) entry.basisRef = 'content.json#/people/' + index + (match[2] ?? '');
      }
    }
  }
  return result;
}

export function createAuthorEditorController({ port }) {
  let disposed = false; let epoch = 0; const listeners = new Set();
  let snapshot = { descriptor: null, state: null, modules: [], draftModules: [], operations: [], busy: false, error: null, notice: null, viewStale: false };
  const emit = patch => {
    if (disposed) return;
    snapshot = { ...snapshot, ...patch }; for (const listener of listeners) listener();
  };
  const requireReady = () => {
    if (disposed) throw failure('EDITOR_DISPOSED', '编辑面板已关闭');
    if (snapshot.busy) throw failure('EDITOR_BUSY', '上一步操作尚未结束');
    if (!snapshot.descriptor || !snapshot.state) throw failure('EDITOR_NOT_READY', '尚未读到作品内容');
    if (snapshot.viewStale) throw failure('EDITOR_VIEW_STALE', '工程已改变，请重新读取已确认内容');
    if (['commit_unknown', 'closed', 'closing', 'saving'].includes(snapshot.state.status)) throw failure('EDITOR_BUSY', '请先核对保存结果或重新打开工程');
  };
  const readView = async () => {
    const state = await port.getState(); const descriptor = await port.describe();
    if (state.status === 'commit_unknown') return { state, descriptor, modules: snapshot.modules };
    const view = await port.read({ projectId: state.projectId, checkpoint: state.checkpoint, editorIdentity: state.editorIdentity });
    return { state, descriptor, modules: view.modules };
  };
  const operation = async fn => {
    if (disposed) throw failure('EDITOR_DISPOSED', '编辑面板已关闭');
    if (snapshot.busy) throw failure('EDITOR_BUSY', '上一步操作尚未结束');
    const token = ++epoch; emit({ busy: true, error: null, notice: null });
    try { return await fn(token); }
    catch (error) {
      let state = snapshot.state;
      try { state = await port.getState(); } catch { /* Retain last successful author state; expose the original action error. */ }
      const viewStale = snapshot.viewStale || (state && snapshot.state &&
        (state.version !== snapshot.state.version || state.checkpoint.candidateSha256 !== snapshot.state.checkpoint.candidateSha256));
      if (!disposed && token === epoch) emit({ state, viewStale, error: errorInfo(error) });
      return null;
    } finally { if (!disposed && token === epoch) emit({ busy: false }); }
  };
  const adopt = (data, token, clear = true) => {
    if (disposed || token !== epoch) return;
    const operations = clear ? [] : snapshot.operations;
    emit({ ...data, operations, viewStale: false, draftModules: draftModules(data.descriptor, data.modules, operations) });
  };
  return Object.freeze({
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => snapshot,
    load() {
      if (snapshot.operations.length || snapshot.state?.proposal) throw failure('EDITOR_DRAFT_EXISTS', '请先确认或放弃当前草稿');
      return operation(async token => adopt(await readView(), token));
    },
    refreshConfirmed() {
      if (!snapshot.viewStale || snapshot.state?.proposal) throw failure('EDITOR_REFRESH_REFUSED', '当前草稿需先完成确认或放弃');
      return operation(async token => adopt(await readView(), token));
    },
    edit(input) {
      requireReady(); const operations = [...snapshot.operations, ...clone(input)];
      const values = draftModules(snapshot.descriptor, snapshot.modules, operations);
      emit({ operations, draftModules: values, error: null, notice: null });
    },
    setField(moduleId, fieldId, value, itemId) {
      this.edit([{ op: 'set-field', moduleId, ...(itemId === undefined ? {} : { itemId }), fieldId, value }]);
    },
    discard() {
      requireReady();
      if (snapshot.state.proposal) return this.reject();
      emit({ operations: [], draftModules: clone(snapshot.modules), error: null, notice: '未确认修改已放弃' });
    },
    preview() {
      requireReady();
      if (!snapshot.operations.length) return Promise.resolve(null);
      const input = clone(snapshot.operations); const state = snapshot.state;
      return operation(async token => {
        const proposal = state.proposal ? await port.revise(state.proposal.binding, input)
          : await port.propose({ mode: 'author', authorInput: '作者在模块表单中直接修改', operations: input,
            checkpoint: state.checkpoint, editorIdentity: state.editorIdentity });
        const current = await port.getState();
        if (!disposed && token === epoch) emit({ state: { ...current, proposal } });
        return proposal;
      });
    },
    confirm() {
      requireReady();
      const proposal = snapshot.state.proposal;
      if (!proposal || !same(proposal.operations, snapshot.operations)) throw failure('EDITOR_PREVIEW_REQUIRED', '内容已修改，请重新查看差异后确认');
      return operation(async token => {
        const result = await port.confirm(proposal.binding); adopt(await readView(), token);
        if (!disposed && token === epoch) emit({ notice: '工程修改已确认；运行作品版本尚未生成' });
        return result;
      });
    },
    reject() {
      requireReady(); const proposal = snapshot.state.proposal;
      if (!proposal) { this.discard(); return Promise.resolve(null); }
      return operation(async token => { await port.reject(proposal.binding, '作者放弃本次未确认修改'); adopt(await readView(), token); });
    },
    reconcile() {
      if (snapshot.state?.status !== 'commit_unknown') throw failure('EDITOR_NO_UNCERTAINTY', '当前没有待核对的保存结果');
      return operation(async token => {
        const result = await port.reconcile(); const data = await readView();
        const changedVersion = data.state.version !== snapshot.state.version || snapshot.viewStale;
        adopt(data, token, !data.state.proposal && (result.status === 'committed' || (result.status === 'no_uncertainty' && changedVersion)));
        if (!disposed && token === epoch) emit({ notice: result.status === 'not_committed' ? '上次操作未落盘，草稿保留，请检查后重试' : '已核对实际保存结果' });
        return result;
      });
    },
    reportError(error) { emit({ error: errorInfo(error) }); },
    dispose() { disposed = true; epoch++; listeners.clear(); }
  });
}
