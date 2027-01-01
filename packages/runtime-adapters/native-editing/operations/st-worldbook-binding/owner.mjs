import { isDeepStrictEqual } from 'node:util';
import { editingError } from '../../fields.mjs';

const failure = message => editingError('NATIVE_OPERATION_WORLDBOOK_BINDING_STATE',message);
const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
const selection = native => native?.world_info_settings?.world_info?.globalSelect;
const settingsScope = scope => scope?.runtimeId === 'sillytavern' && scope.kind === 'settings' && scope.workId === null && scope.sessionId === null;

/** Node-only global binding authority. File edit permission never grants document selection. */
export function createStWorldbookBindingController({account,editorFor,current,outcomes} = {}) {
  if (typeof account?.assertResourceCurrent !== 'function' || typeof account?.commitResource !== 'function'
      || typeof editorFor !== 'function' || typeof current !== 'function' || typeof outcomes?.markCommitted !== 'function'
      || typeof outcomes?.inherit !== 'function') throw new TypeError('原account/editor/同期权限/outcomes必需');
  const bindings = new WeakSet();
  const captureOperations = async ({scope,context,settings,savedScope,resources,browser,bindingAuthorized} = {}) => {
    if (!settingsScope(scope) || bindingAuthorized !== true || browser?.capabilities?.worldbookGlobalBinding !== true
        || typeof browser.readWorldbookBindingState !== 'function' || typeof browser.assertWorldbookBindingCurrent !== 'function') return null;
    const persisted = selection(settings?.native);
    // Missing/legacy formats are not an empty modern selection.
    if (!strings(persisted) || new Set(persisted).size !== persisted.length) return null;
    if (!Array.isArray(resources)) throw failure('原批准资源目录缺失');
    current(scope,context,'setWorldbookEnabled','worldbook-binding-capture');
    const live = await browser.readWorldbookBindingState(scope);
    if (!live || !strings(live.selected) || !strings(live.persisted) || !strings(live.names) || typeof live.pending !== 'boolean') throw failure('原文档没有完整全局绑定状态');
    if (live.pending) throw failure('原文档已有未完成选择或保存');
    if (!isDeepStrictEqual(live.persisted,persisted) || !isDeepStrictEqual(live.selected,persisted)) throw failure('当前全局选择未与原持久状态一致');
    const descriptor = Object.freeze({selected:structuredClone(live.selected),persisted:structuredClone(live.persisted),names:structuredClone(live.names),pending:false});
    const expectedSelection = structuredClone(persisted);
    const approved = resources.filter(row=>row.resource?.kind === 'worldbook' && live.names.includes(row.resource.name));
    const seen = new Set(),targets = [];
    for (const row of approved) {
      const name = row.resource.name;
      if (typeof name !== 'string' || seen.has(name) || !row.capture) throw failure('原批准世界书身份重复或缺失');
      seen.add(name);
      targets.push({kind:'worldbook-global-binding',label:name,storedEnabled:persisted.includes(name),effectiveEnabled:live.selected.includes(name),
        key:{worldbookBinding:true,name,resource:row.resource,capture:row.capture,expectedSelection:structuredClone(expectedSelection)}});
    }
    const nativeWitness = nextContext => {
      account.assertResourceCurrent(nextContext.request,{scope:savedScope,capture:settings});
      for (const row of approved) account.assertResourceCurrent(nextContext.request,{scope:savedScope,capture:row.capture});
    };
    const assertCurrent = (nextContext=context) => {
      current(scope,nextContext,'setWorldbookEnabled','worldbook-binding-witness');nativeWitness(nextContext);
      if (browser.assertWorldbookBindingCurrent({scope,descriptor}) !== true) throw failure('原全局选择或文档身份已变化');
      return true;
    };
    const assertCommitCurrent = (nextContext=context) => {
      current(scope,nextContext,'setWorldbookEnabled','worldbook-binding-commit-witness');nativeWitness(nextContext);
      // This explicit mode checks names/document only. The operation has changed
      // live selection itself; Node payload/CAS check the precise permitted delta.
      if (browser.assertWorldbookBindingCurrent({scope,descriptor,selection:false}) !== true) throw failure('原世界书目录或文档身份已变化');
      return true;
    };
    assertCurrent();
    const binding = {targets,descriptor,assertCurrent,assertCommitCurrent,settings};bindings.add(binding);return binding;
  };
  const prepareOperation = ({scope,context,operation,targets,binding,savedScope,assertCurrent} = {}) => {
    if (!settingsScope(scope) || !bindings.has(binding) || operation?.id !== 'setWorldbookEnabled' || typeof operation.enabled !== 'boolean'
        || !Array.isArray(targets) || targets.length !== 1 || !binding.targets.includes(targets[0]) || targets[0].key?.worldbookBinding !== true
        || typeof assertCurrent !== 'function') throw editingError('NATIVE_OPERATION_TARGET','本全局绑定没有准确当前目录目标');
    binding.assertCurrent(context);assertCurrent(context);
    const key = targets[0].key, before = key.expectedSelection;
    const next = operation.enabled ? before.includes(key.name) ? [...before] : [...before,key.name] : before.filter(name=>name!==key.name);
    const native = structuredClone(binding.settings.native);
    native.world_info_settings.world_info.globalSelect = structuredClone(next);
    let attempted = false,committed = false;
    return {
      noOp:isDeepStrictEqual(before,next),
      target:{kind:'worldbook-global-binding',name:key.name,expectedSelection:structuredClone(before)},
      readCommitted:()=>committed,
      async saveAndReadBack(input) {
        if (attempted) throw editingError('NATIVE_OPERATION_COMMIT_REUSE','同全局绑定不可重复提交');
        if (!isDeepStrictEqual(selection(input?.native),next)) throw failure('原提交只能采用准确世界书选择差额');
        binding.assertCommitCurrent(context);
        account.assertResourceCurrent(context.request,{scope:savedScope,capture:key.capture});
        attempted = true;
        try {
          // The browser supplies only proof of this slot; all actual persisted
          // fields come from Node's original capture, never its other payload.
          const receipt = await account.commitResource(context.request,{scope:savedScope,capture:binding.settings,native,
            assertBeforeWrite:()=>binding.assertCommitCurrent(context)});
          committed = receipt.committed === true;
          if (!committed) throw editingError('NATIVE_OPERATION_UNCOMMITTED','原全局选择writer没有真实提交回执');
          if (!isDeepStrictEqual(selection(receipt.native),next)) throw editingError('NATIVE_EDIT_READBACK','原全局选择已提交，但原重读未采用准确选择');
          try { return {committed,current:await editorFor(context).read(scope)}; }
          catch(error) { if(committed)outcomes.markCommitted(error);throw error; }
        } catch(error) { outcomes.inherit(error,account);if(committed)outcomes.markCommitted(error);throw error; }
      },
    };
  };
  return Object.freeze({captureOperations,prepareOperation});
}
