import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AsyncLocalStorage } from 'node:async_hooks';

const fail = (code,message) => Object.assign(new Error(message),{code});
const reference = value => value !== null && ['object','function'].includes(typeof value);
const exactName = (value,suffix='.json') => {
  if (typeof value !== 'string' || !value || path.basename(value) !== value || /[\\/\x00-\x1f\x80-\x9f<>:"|?*]/.test(value)
    || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(value) || /[. ]$/.test(value) || Buffer.byteLength(value+suffix) > 255 || ['.','..'].includes(value)) {
    throw fail('NATIVE_OPERATION_RESOURCE','原资源名须为准确单文件身份');
  }
  return value;
};
const presetDirectories = Object.freeze({kobold:'koboldAI_Settings',koboldhorde:'koboldAI_Settings',novel:'novelAI_Settings',
  textgenerationwebui:'textGen_Settings',openai:'openAI_Settings',instruct:'instruct',context:'context',sysprompt:'sysprompt',reasoning:'reasoning'});
function resourceIdentity(request, input, editingAuthority) {
  if (!input || !['settings','card','worldbook','preset'].includes(input.kind)) throw fail('NATIVE_OPERATION_RESOURCE','原操作资源类型无效');
  if (input.kind === 'settings') {
    if (Object.keys(input).length !== 1) throw fail('NATIVE_OPERATION_RESOURCE','settings不接受文件身份');
    return Object.freeze({kind:'settings'});
  }
  const required = input.kind === 'preset' ? ['kind','name','apiId'] : input.kind === 'card' ? ['kind','workId'] : ['kind','name'];
  if (Object.keys(input).length !== required.length || required.some(key => !Object.hasOwn(input,key))) throw fail('NATIVE_OPERATION_RESOURCE','原资源身份字段无效');
  const card = input.kind === 'card', name = exactName(card ? input.workId : input.name,card ? '' : '.json'), directories = request?.user?.directories;
  if (card && (!name.endsWith('.png') || name.length <= 4)) throw fail('NATIVE_OPERATION_RESOURCE','原卡须准确PNG头像身份');
  const field = card ? 'characters' : input.kind === 'worldbook' ? 'worlds' : presetDirectories[input.apiId];
  if (!field || !path.isAbsolute(directories?.[field] ?? '')) throw fail('NATIVE_OPERATION_RESOURCE','原认证资源目录缺失');
  const root = editingAuthority.accountRoot(request), file = path.resolve(directories[field],card ? name : name+'.json');
  const relative = path.relative(root,file);
  if (!relative || relative === '..' || relative.startsWith('..'+path.sep) || path.isAbsolute(relative)) throw fail('NATIVE_OPERATION_RESOURCE','原操作资源不属于认证账号');
  return Object.freeze({kind:input.kind,...(card ? {workId:name} : {name}),...(input.kind === 'preset' ? {apiId:input.apiId} : {}),file});
}
const principal = request => {
  const profile = request?.user?.profile;
  if (typeof profile?.handle !== 'string' || !profile.handle || profile.enabled !== true) throw fail('NATIVE_OPERATION_PERMISSION','原认证用户身份缺失');
  return profile.handle;
};

/** Same-child resource extension: one original account queue, original path witnesses and writers. */
export function createStNativeOperationAuthority({editingAuthority,instanceId,generation,assertAuthorized,readers,writers} = {}) {
  const required = ['runAccount','validateScope','accountRoot','capturePathWitness','invalidatePathWitness','recordPathCommitted',
    'readAccountCommitOutcome','readNative','commitNative','inspectRevision','currentAccountOperation'];
  if (required.some(key => typeof editingAuthority?.[key] !== 'function') || editingAuthority.instanceId !== instanceId
    || editingAuthority.generation !== generation || typeof assertAuthorized !== 'function' || !readers || !writers) {
    throw new TypeError('same-child editingAuthority, instance/generation and trusted resource readers/writers required');
  }
  const captures = new WeakMap(), pending = new Set(), committedFailures = new WeakSet(), committedFailureResources = new WeakMap(), failures = [];
  const drainContext = new AsyncLocalStorage(), drainLeases = new Set();
  let state = 'open';
  const admission = () => {
    const lease = drainContext.getStore();
    if (state !== 'open' && !(state === 'retiring' && lease?.live === true && drainLeases.has(lease))) {
      throw fail('NATIVE_OPERATION_RETIRED','原操作owner已关闭新准入');
    }
  };
  const current = (request,scope,resource,phase) => {
    editingAuthority.validateScope(request,scope);
    if (resource.kind === 'card' ? scope.kind !== 'card' || scope.workId !== resource.workId
      : scope.kind !== 'settings' || scope.workId !== null || scope.sessionId !== null) throw fail('NATIVE_OPERATION_SCOPE','原资源须准确card或settings范围');
    if (assertAuthorized({request,scope,resource,phase}) !== true) throw fail('NATIVE_OPERATION_PERMISSION','原操作资源权限未批准');
  };
  const track = callback => {
    admission();
    const operation = Promise.resolve().then(callback);
    pending.add(operation);
    operation.then(() => pending.delete(operation),error => { pending.delete(operation); failures.push(error); });
    return operation;
  };
  const assertCapture = (request,scope,capture,phase) => {
    const saved = captures.get(capture);
    if (!saved || !isDeepStrictEqual(saved.scope,scope) || editingAuthority.accountRoot(request) !== saved.root || principal(request) !== saved.principal) throw fail('NATIVE_OPERATION_CONFLICT','原操作capture不属于当前认证范围');
    current(request,scope,saved.resource,phase);
    if (!isDeepStrictEqual(saved.resource,resourceIdentity(request,saved.input,editingAuthority))) throw fail('NATIVE_OPERATION_CONFLICT','原资源目录或身份已变化');
    saved.witness.assertCurrent(request);
    return saved;
  };
  const take = async (request,scope,input) => {
    const resource = resourceIdentity(request,input,editingAuthority);
    current(request,scope,resource,'before-read');
    const reader = readers[resource.kind];
    if (typeof reader !== 'function') throw fail('NATIVE_OPERATION_UNSUPPORTED','原资源reader未供应');
    let native,witness;
    if (['settings','card'].includes(resource.kind)) {
      const snapshot = await editingAuthority.readNative(request,scope,() => reader(request,resource));
      native = snapshot.native;
      witness = Object.freeze({revision:snapshot.revision,assertCurrent(currentRequest) {
        if (editingAuthority.inspectRevision(currentRequest,resource.kind,resource.workId ?? null) !== snapshot.revision) throw fail('NATIVE_OPERATION_CONFLICT','原资源已变化');
        return true;
      }});
    } else {
      witness = editingAuthority.capturePathWitness(request,resource.file);
      native = await reader(request,resource);
    }
    current(request,scope,resource,'after-read'); witness.assertCurrent(request);
    const saved = {scope:Object.freeze({...scope}),input:Object.freeze({...input}),resource,root:editingAuthority.accountRoot(request),principal:principal(request),witness};
    let capture;
    capture = Object.freeze({native:structuredClone(native),witness:Object.freeze({assertCurrent(currentRequest) {
      if (!currentRequest) throw fail('NATIVE_OPERATION_CONTEXT','witness须本次真实认证request');
      assertCapture(currentRequest,saved.scope,capture,'witness'); return true;
    }})});
    captures.set(capture,saved); return capture;
  };
  const committedSince = (request,before,resource) => editingAuthority.readAccountCommitOutcome(request).slice(before).some(value =>
    ['settings','card'].includes(resource.kind) ? value.kind === resource.kind && value.workId === (resource.workId ?? null) : value.path === resource.file);
  const publicResource = resource => Object.freeze(resource.kind === 'settings' ? {kind:'settings'} : resource.kind === 'card'
    ? {kind:'card',workId:resource.workId} : {kind:resource.kind,name:resource.name,...(resource.kind === 'preset' ? {apiId:resource.apiId} : {})});
  const rememberCommitted = (error,resources) => {
    if (!reference(error) || !resources.length) return;
    committedFailures.add(error); committedFailureResources.set(error,Object.freeze(resources.map(publicResource)));
  };
  const checkWriter = resource => {
    if (typeof writers[resource.kind] !== 'function' || typeof readers[resource.kind] !== 'function') throw fail('NATIVE_OPERATION_UNSUPPORTED','原资源writer/reader未供应');
  };
  const commitOne = async (request,{scope,capture,native,assertBeforeWrite}) => {
    const saved = assertCapture(request,scope,capture,'before-commit'), resource = saved.resource;
    checkWriter(resource);
    const writer = writers[resource.kind], reader = readers[resource.kind], before = editingAuthority.readAccountCommitOutcome(request).length;
    const beforeWrite = () => {
      if (assertBeforeWrite !== undefined) {
        if (typeof assertBeforeWrite !== 'function') throw fail('NATIVE_OPERATION_WRITE_GUARD','原写入guard须可信同步函数');
        const value = assertBeforeWrite();
        if (value?.then) { void Promise.resolve(value).catch(()=>{}); throw fail('NATIVE_OPERATION_WRITE_GUARD','原写入guard不得异步'); }
        if (value !== true) throw fail('NATIVE_OPERATION_PERMISSION','本笔原写入资格已撤销');
      }
    };
    try {
      if (['settings','card'].includes(resource.kind)) {
        // commitNative nests a separate original ALS context; its precise dtoScope
        // is not copied back onto the account context used by the next file writer.
        await editingAuthority.commitNative(request,{scope,expectedRevision:saved.witness.revision,native},
          value => { beforeWrite(); return writer(request,value,resource); },() => reader(request,resource));
      } else {
        beforeWrite();
        await writer(request,native,resource);
        if (!committedSince(request,before,resource)) throw fail('NATIVE_OPERATION_UNCOMMITTED','原文件writer没有真实提交回执');
      }
      current(request,scope,resource,'after-commit');
      const after = await take(request,scope,saved.input);
      return Object.freeze({committed:true,native:after.native,witness:after.witness,capture:after});
    } catch (error) {
      if (committedSince(request,before,resource)) rememberCommitted(error,[resource]);
      if (reference(error) && editingAuthority.isCommittedFailure?.(error) === true) committedFailures.add(error);
      throw error;
    }
  };
  return Object.freeze({
    contract:'st-native-operation-account@1',instanceId,generation,
    supportsResource:kind => typeof readers[kind] === 'function' && typeof writers[kind] === 'function',
    createDrainLease() {
      // A drain lease is proof of already accepted work, never a new retiring grant.
      if (state !== 'open') throw fail('NATIVE_OPERATION_RETIRED','原操作owner已关闭新准入');
      let resolveCompletion;
      const lease = {live:true,started:false,running:false,completion:new Promise(resolve => { resolveCompletion = resolve; })};
      drainLeases.add(lease);
      const finish = () => { lease.live = false; drainLeases.delete(lease); resolveCompletion(); };
      return Object.freeze({
        run(callback) {
          if (typeof callback !== 'function') throw new TypeError('accepted native operation callback required');
          if (!lease.live || lease.started) throw fail('NATIVE_OPERATION_LEASE','原操作lease已关闭或已使用');
          lease.started = true;
          const operation = Promise.resolve().then(() => {
            if (!lease.live) throw fail('NATIVE_OPERATION_LEASE','原操作lease在执行前已关闭');
            lease.running = true;
            return drainContext.run(lease,callback);
          });
          pending.add(operation);
          operation.then(() => { pending.delete(operation); finish(); },error => {
            pending.delete(operation); if (!failures.includes(error)) failures.push(error); finish();
          });
          return operation;
        },
        close() { lease.live = false; if (!lease.running) finish(); },
      });
    },
    captureResource(request,{scope,resource}) {
      return track(() => editingAuthority.runAccount(request,() => take(request,scope,resource)));
    },
    assertResourceCurrent(request,{scope,capture}) { assertCapture(request,scope,capture,'witness'); return true; },
    commitResource(request,{scope,capture,native,assertBeforeWrite}) {
      return track(() => editingAuthority.runAccount(request,() => commitOne(request,{scope,capture,native,assertBeforeWrite})));
    },
    commitCapturedResourcesInOrder(request,{scope,resources}) {
      return track(() => editingAuthority.runAccount(request,async () => {
        editingAuthority.validateScope(request,scope);
        if (!Array.isArray(resources) || !resources.length) throw fail('NATIVE_OPERATION_RESOURCE','有序原提交资源不能为空');
        const seen = new Set(), checked = resources.map(item => {
          if (!item || !item.scope) throw fail('NATIVE_OPERATION_SCOPE','每条资源须准确原scope');
          const saved = assertCapture(request,item.scope,item.capture,'before-commit');
          checkWriter(saved.resource);
          const identity = saved.resource.file ?? 'settings';
          if (seen.has(identity)) throw fail('NATIVE_OPERATION_RESOURCE','有序原提交不能重复资源');
          seen.add(identity); return saved.resource;
        });
        const before = editingAuthority.readAccountCommitOutcome(request).length, results = [];
        try {
          for (const item of resources) results.push(await commitOne(request,item));
          return Object.freeze({committed:true,resources:Object.freeze(results)});
        } catch (error) {
          rememberCommitted(error,checked.filter(resource => committedSince(request,before,resource)));
          throw error;
        }
      }));
    },
    recordFileCommitted(request,file) {
      const active = editingAuthority.currentAccountOperation();
      if (!active || active.request !== request) throw fail('NATIVE_OPERATION_CONTEXT','原文件提交未在同account owner');
      const target = path.resolve(file);
      editingAuthority.invalidatePathWitness(request,target);
      editingAuthority.recordPathCommitted(request,target);
    },
    runOriginalRoute(request,handler) { return track(() => editingAuthority.runAccount(request,handler)); },
    beginRetire() { if (state === 'open') state = 'retiring'; },
    async flush() {
      let first;
      await Promise.all([...pending].map(operation => operation.catch(error => { first ??= {error}; }))
        .concat([...drainLeases].map(lease => lease.completion)));
      if (first) throw first.error;
      if (failures.length) throw failures[0];
    },
    async retire() { if (state === 'closed') return; state = 'retiring'; await this.flush(); state = 'closed'; },
    isCommittedFailure:error => reference(error) && (committedFailures.has(error) || editingAuthority.isCommittedFailure?.(error) === true),
    readCommittedFailureResources:error => reference(error) ? committedFailureResources.get(error) ?? Object.freeze([]) : Object.freeze([]),
    isAppliedFailure:() => false,
    isUnknownFailure:() => false,
    hasFailure:error => failures.includes(error),
    acknowledgeFailure(error,assertResolved) {
      if (state !== 'retiring' || pending.size || drainLeases.size || typeof assertResolved !== 'function' || assertResolved(error) !== true) throw fail('NATIVE_OPERATION_RECOVERY','原失败尚未完成明确核证');
      const index = failures.indexOf(error);
      if (index < 0) throw fail('NATIVE_OPERATION_RECOVERY','不是本owner记录的失败');
      failures.splice(index,1);
    },
    inspect:() => Object.freeze({state,pending:pending.size,failures:failures.length,drainLeases:drainLeases.size}),
  });
}
