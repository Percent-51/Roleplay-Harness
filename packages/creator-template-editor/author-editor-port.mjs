// Author-scoped facade over an already-owned session; no project/store lifecycle here.
const clone = value => JSON.parse(JSON.stringify(value));
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
export function createAuthorEditorPort({ session, authorize }) {
  if (typeof authorize !== 'function') fail('EDITOR_AUTH_REQUIRED', '需要宿主提供作者权限检查');
  const methods = ['getState', 'describeTemplateEditor', 'readAuthorModules', 'propose', 'revise', 'confirm', 'reject', 'reconcile'];
  if (!session || methods.some(name => typeof session[name] !== 'function')) fail('EDITOR_PORT_INVALID', '作者工程接口不完整');
  const captured = Object.fromEntries(methods.map(name => [name, session[name].bind(session)]));
  const allowed = () => { if (authorize() !== true) fail('EDITOR_FORBIDDEN', '当前会话没有作品编辑权限'); };
  const safeState = () => {
    const value = captured.getState();
    return clone(Object.fromEntries(['projectId', 'checkpoint', 'editorIdentity', 'version', 'status', 'proposal', 'uncertainty', 'lastFailure']
      .map(key => [key, value[key]])));
  };
  const wrap = fn => async (...args) => { allowed(); return clone(await fn(...args)); };
  return Object.freeze({
    getState: wrap(safeState), describe: wrap(captured.describeTemplateEditor), read: wrap(captured.readAuthorModules),
    propose: wrap(captured.propose), revise: wrap(captured.revise),
    reject: wrap(async (...args) => { await captured.reject(...args); return safeState(); }),
    confirm: wrap(async binding => { const result = await captured.confirm(binding); return { status: result.status, state: safeState() }; }),
    reconcile: wrap(async () => { const result = await captured.reconcile(); return { status: result.status, state: safeState() }; })
  });
}
