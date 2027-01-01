import { isDeepStrictEqual } from 'node:util';
import { prepareInstalledNativeModel } from './installed-native-model.mjs';

const ORIGINAL = Symbol.for('cordis.original');
const raw = value => value?.[ORIGINAL] ?? value;
const fail = (code, message) => Object.assign(new Error(message), { code });
const plainSelection = value => ({ provider: value?.provider, model: value?.model,
  ...(value?.reasoningEffort === undefined ? {} : { reasoningEffort: value.reasoningEffort }) });
// Public state is detached data; original Error objects remain in the private ledger/throws.
function stateView(state) {
  const { selection, error, ...scalars } = state;
  return { ...scalars,
    ...(selection === undefined ? {} : { selection: plainSelection(selection) }),
    ...(error === undefined ? {} : { error: {
      message: typeof error?.message === 'string' ? error.message : String(error),
      ...(typeof error?.code === 'string' ? { code: error.code } : {}),
    } }),
  };
}
const validSelection = value => value && ['provider', 'model'].every(key => typeof value[key] === 'string' && value[key].length)
  && (value.reasoningEffort === undefined || typeof value.reasoningEffort === 'string' && value.reasoningEffort.length);
function syncCheck(check) {
  const value = check();
  if (value && typeof value.then === 'function') throw fail('NORMAL_MODEL_ASYNC_PROOF', '模型来源当前性证明必须同步。');
}

/** Same-instance private owner. It neither stops an instance nor writes credentials. */
export function createNormalModelApplicationOwner({ readBinding }, { prepareNativeModel = prepareInstalledNativeModel } = {}) {
  if (typeof readBinding !== 'function') throw fail('NORMAL_MODEL_BINDING', '需要原同实例模型来源读口。');
  let lifecycle = 'active', active, retirement, retirementFailures = [], native = { state: 'pending-application' };
  let defaultState = { state: 'unread' }, preparedReceipt;
  function source() {
    const binding = readBinding();
    if (!binding || typeof binding.assertCurrent !== 'function') throw fail('NORMAL_MODEL_BINDING', '缺少原模型来源身份。');
    syncCheck(binding.assertCurrent);
    const settings = raw(binding.ctx?.get('settings')), editor = raw(binding.ctx?.get('configEditor'));
    const defaults = raw(binding.ctx?.get('agentDefaultModel'));
    const entry = binding.entry;
    if (!entry || entry.moduleNamespace !== binding.defaultModelModule
      || !binding.defaultModelModule?.AgentDefaultModelConfig
      || !(defaults instanceof binding.defaultModelModule.AgentDefaultModelConfig)
      || raw(defaults?.ctx)?.fiber?.entry !== entry
      || raw(entry.fiber?.ctx?.get('agentDefaultModel')) !== defaults
      || typeof editor?.edit !== 'function' || typeof editor?.configuration !== 'function'
      || typeof defaults?.currentSelection !== 'function' || typeof settings?.describe !== 'function'
      || !editor.entries().includes(entry)) throw fail('NORMAL_MODEL_BINDING', '默认模型表必须来自原模块、entry和同一活体owner。');
    const rows = settings.describe({ redactSecrets: true }).filter(row => row.ns === entry.options.id);
    const configs = editor.configuration().filter(row => row.entry === entry);
    if (rows.length !== 1 || configs.length !== 1 || !Number.isSafeInteger(rows[0].revision)
      || !validSelection(rows[0].value)) throw fail('NORMAL_MODEL_SOURCE', '当前默认模型表未供应可编辑完整选择。');
    const selection = plainSelection(defaults.currentSelection());
    if (!isDeepStrictEqual(selection, plainSelection(rows[0].value))) throw fail('NORMAL_MODEL_READBACK', '默认模型活体与配置表不一致。');
    return { binding, ctx: binding.ctx, instanceRoot: binding.instanceRoot, settings, editor, defaults, entry, revision: rows[0].revision, selection,
      stored: plainSelection(configs[0].override), schema: rows[0].schema };
  }
  function assertSource(original, revision = original.revision) {
    const now = source();
    if (now.binding !== original.binding || now.ctx !== original.ctx || now.instanceRoot !== original.instanceRoot
      || now.settings !== original.settings || now.editor !== original.editor
      || now.defaults !== original.defaults || now.entry !== original.entry) throw fail('NORMAL_MODEL_SOURCE_RETIRED', '模型来源已换代。');
    if (revision !== null && now.revision !== revision) throw fail('NORMAL_MODEL_CONFLICT', '默认模型配置已改变，请重读再应用。');
    return now;
  }
  const checkSignal = signal => { if (signal?.aborted) throw signal.reason ?? fail('NORMAL_MODEL_CANCELLED', '模型操作已取消。'); };
  function admit(run) {
    if (lifecycle !== 'active') return Promise.reject(fail('NORMAL_MODEL_RETIRED', '模型应用接口已关新。'));
    if (active) return Promise.reject(fail('NORMAL_MODEL_BUSY', '上一笔模型操作尚未结束。'));
    const row = { failure: undefined, promise: undefined };
    active = row;
    row.promise = Promise.resolve().then(run).catch(error => {
      row.failure = error;
      if (lifecycle === 'retiring') retirementFailures.push(error);
      throw error;
    }).finally(() => { if (active === row) active = undefined; });
    return row.promise;
  }
  const publicRead = value => {
    const saved=isDeepStrictEqual(value.selection,value.stored);
    let canApply;
    if(typeof value.binding.readNativeState==='function' && typeof value.binding.withStoppedNative==='function') {
      assertSource(value);
      const state=value.binding.readNativeState();
      if(state && typeof state.then==='function' || !state || typeof state.stopped!=='boolean') throw fail('NORMAL_MODEL_NATIVE_OWNER','停止态读取必须同步返回原明确状态。');
      assertSource(value);
      canApply=saved && state.stopped===true;
    }
    return {selection:{...value.selection},revision:value.revision,
      default:{state:saved?'saved':'composition',selection:{...value.selection}},
      native:stateView(native),lifecycle,...(canApply===undefined?{}:{canApply})};
  };
  const owner = {
    status() { return { lifecycle, default: stateView(defaultState), native: stateView(native), busy: Boolean(active) }; },
    read() { return admit(async () => {
      const value = source();
      if (native.selection && !isDeepStrictEqual(native.selection, value.selection)) {
        native = { state: 'pending-application' }; preparedReceipt = undefined;
      }
      if (native.state === 'prepared' && preparedReceipt) {
        try { await preparedReceipt.assertCurrent(); assertSource(value); }
        catch (error) { native = { state: 'application-failed', selection: { ...value.selection }, error }; throw error; }
      }
      const result = publicRead(value);
      defaultState = { state: result.default.state, selection: plainSelection(value.selection) };
      return result;
    }); },
    saveDefault({ selection: input, expectedRevision } = {}, { signal } = {}) {
      const selection = plainSelection(input);
      return admit(async () => {
        checkSignal(signal);
        if (!validSelection(selection) || !Number.isSafeInteger(expectedRevision)) throw fail('NORMAL_MODEL_SELECTION', '需要目录选择和已读取的默认配置revision。');
        const original = source();
        if (original.revision !== expectedRevision) throw fail('NORMAL_MODEL_CONFLICT', '默认配置已改变，请重新读取。');
        if (typeof original.binding.readCatalog !== 'function') throw fail('NORMAL_MODEL_CATALOG', '缺少原模型目录。');
        const catalog = await original.binding.readCatalog();
        checkSignal(signal); assertSource(original);
        const groups = catalog?.groups?.filter(row => row.id === selection.provider) ?? [];
        const models = groups.length === 1 ? groups[0].models?.filter(row => row.id === selection.model) ?? [] : [];
        if (models.length !== 1 || selection.reasoningEffort !== undefined
          && !models[0].reasoning?.efforts?.some(row => row.id === selection.reasoningEffort)) throw fail('NORMAL_MODEL_CATALOG', '选择不在当前原模型目录中。');
        let entered = false, committed = false, confirmed = false;
        try {
          await original.editor.edit(original.entry, current => {
            checkSignal(signal); assertSource(original);
            entered = true;
            const next = { ...current, ...selection };
            if (selection.reasoningEffort === undefined) delete next.reasoningEffort;
            return next;
          });
          committed = true;
          // Revision may legitimately advance after the original writer reconciles.
          const now = assertSource(original, null);
          if (!isDeepStrictEqual(now.selection, selection) || !isDeepStrictEqual(now.stored, selection)) throw fail('NORMAL_MODEL_READBACK', '原持久override或活体读回与提交选择不相等。');
          confirmed = true;
          defaultState = { state: 'saved', selection: { ...selection }, revision: now.revision };
          preparedReceipt = undefined;
          native = { state: 'pending-application', selection: { ...selection } };
          checkSignal(signal);
          return { ...publicRead(now), defaultCommitted: true };
        } catch (error) {
          if (!confirmed) {
            defaultState = { state: entered ? 'unknown' : 'unchanged', selection: { ...selection }, error,
              ...(committed ? { writeCompleted: true } : {}) };
          }
          throw error;
        }
      });
    },
    applyDefault({ expectedRevision } = {}, { signal } = {}) {
      return admit(async () => {
        checkSignal(signal);
        const original = source();
        if (!Number.isSafeInteger(expectedRevision) || original.revision !== expectedRevision) throw fail('NORMAL_MODEL_CONFLICT', '请重新读取已保存默认选择再应用。');
        if (!isDeepStrictEqual(original.selection, original.stored)) throw fail('NORMAL_MODEL_DEFAULT_NOT_SAVED', '默认选择尚未持久保存。');
        defaultState = { state: 'saved', selection: { ...original.selection }, revision: original.revision };
        if (typeof original.binding.readNativeState !== 'function' || typeof original.binding.withStoppedNative !== 'function') throw fail('NORMAL_MODEL_NATIVE_OWNER', '缺少同实例停止态应用owner。');
        const state = original.binding.readNativeState();
        if (state?.stopped !== true) {
          native = { state: 'pending-application', reason: 'native-running', selection: { ...original.selection } };
          return publicRead(original);
        }
        native = { state: 'applying', selection: { ...original.selection } };
        try {
          const prepared = await original.binding.withStoppedNative(async input => {
            checkSignal(signal); assertSource(original);
            if (input?.ctx !== original.ctx || input?.instanceRoot !== original.instanceRoot
              || typeof input?.assertStopped !== 'function') throw fail('NORMAL_MODEL_NATIVE_OWNER', '停止态输入不是原同实例layout和context。');
            const assertStopped = async () => {
              checkSignal(signal); assertSource(original);
              await input.assertStopped();
              checkSignal(signal); assertSource(original);
            };
            await assertStopped();
            const result = await prepareNativeModel({ ...input, explicit: { ...original.selection }, assertStopped });
            await assertStopped();
            if (result.status === 'ready-for-composition') {
              if (!isDeepStrictEqual(result.selection, original.selection) || typeof result.assertCurrent !== 'function') throw fail('NORMAL_MODEL_NATIVE_READBACK', '原准备回执缺少同选择当前性证明。');
              await result.assertCurrent();
              await assertStopped();
            }
            return result;
          });
          preparedReceipt = prepared.status === 'ready-for-composition' ? prepared : undefined;
          native = prepared.status === 'ready-for-composition'
            ? { state: 'prepared', selection: { ...original.selection }, reused: prepared.reused === true }
            : { state: 'pending-application', selection: { ...original.selection }, reason: prepared.reason ?? prepared.status };
          return publicRead(assertSource(original));
        } catch (error) {
          native = { state: 'application-failed', selection: { ...original.selection }, error };
          throw error;
        }
      });
    },
    retire() {
      if (retirement) return retirement;
      if (lifecycle === 'retired') return Promise.resolve();
      lifecycle = 'retiring'; retirementFailures = [];
      const accepted = active;
      retirement = (async () => {
        if (accepted) await accepted.promise.catch(() => {});
        if (retirementFailures.length) throw retirementFailures[0];
        lifecycle = 'retired';
      })().finally(() => { retirement = undefined; });
      return retirement;
    },
  };
  return owner;
}
