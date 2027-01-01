import * as fs from 'node:fs/promises';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installedStReceipt } from './fixed-text-runtime-layout.mjs';
import { createPublicNativeAdapter } from '../runtime-adapters/sillytavern/fixed-native-adapter.mjs';
import { checkStFixedRuntimeDependency } from '../runtime-adapters/sillytavern/fixed-runtime-dependency.mjs';
import { ManagedService } from '../runtime-adapters/sillytavern/managed-service.mjs';
import { createDshTavernAdapter } from '../runtime-adapters/dsh-tavern/index.mjs';
import { createManagedDshTavernService, isolatedEnvironment } from '../runtime-adapters/dsh-tavern/managed-service.mjs';
import { checkedPath } from './rph-0.2-real-host-files.mjs';
import { createAtomicJsonFile, fields, hostError } from './batch1-02-host-support.mjs';
import { startTrustedRph02Bootstrap } from './rph-0.2-trusted-bootstrap.mjs';
import { createUnifiedSameOriginGateway } from './unified-same-origin-gateway.mjs';
import { validateStNativeRegistration02 } from './rph-0.2-native-restore-registry.mjs';
import { assertDesktop02NormalLifecycle, selectDesktop02NormalLifecycle } from '../desktop-release/desktop02-normal-lifecycle.mjs';
import { desktop02DataRoot } from '../desktop-release/installer02/data-root.mjs';

const protectedPorts = new Set([4680, 59410, 64720, 3080, 3181, 3280]);
export async function allocateDesktop02NativePort() {
  const server = net.createServer();
  await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes); });
  const port = server.address().port; await new Promise(yes => server.close(yes));
  if (protectedPorts.has(port)) return allocateDesktop02NativePort();
  return port;
}
const unsupported = () => { throw hostError('UNIFIED_PLAY_UNSUPPORTED', '当前托管底座使用原生界面，未供应统一play'); };
const runtimeId = { st: 'sillytavern', dsh: 'dsh-tavern' };

/** Only a new explicitly isolated desktop lifecycle can own these native services. */
export async function createNativeRuntimeSupervisor02({ dataRoot, installedDataRoot, portableProgramRoot, runtimePaths = {}, nodeExecutable = process.execPath,
  portAllocator = allocateDesktop02NativePort, logger = () => {}, serviceFactories = {}, stExecution, workspaceId, normalLifecycle } = {}) {
  normalLifecycle = assertDesktop02NormalLifecycle(normalLifecycle);
  await normalLifecycle?.assertManagedAdmission();
  dataRoot = desktop02DataRoot(dataRoot, installedDataRoot, 'NATIVE_02_DATA_ROOT', undefined, portableProgramRoot);
  fields(runtimePaths, ['st', 'dsh']); fields(serviceFactories, ['st', 'dsh']);
  if (typeof portAllocator !== 'function' || typeof logger !== 'function') throw hostError('NATIVE_02_BINDING', '托管端口与日志绑定无效');
  dataRoot = await checkedPath(resolve(dataRoot)); nodeExecutable = await checkedPath(resolve(nodeExecutable));
  const root = join(dataRoot, 'native-supervisor'); await fs.mkdir(root, { recursive: true });
  const lockPath = join(root, 'owner.lock'), lock = await fs.open(lockPath, 'wx', 0o600);
  const rows = new Map(), ports = {}, allocated = new Set(), pending = new Set();
  let closing = false, closed = false, closure, hostOrigin, gateway;
  const restored = new Map();
  let bindingTail=Promise.resolve();
  const proxyTargets = new Map();
  const mapUrl = (key, value) => {
    if (typeof value !== 'string') return value;
    const url = new URL(value), target = proxyTargets.get(key);
    if (!target) {
      proxyTargets.set(key, url.origin);
      gateway?.registerRoute({id:key,target:url.origin,prefix:'/gw/'+key});
    }
    else if (target !== url.origin) throw hostError('NATIVE_02_PROXY_ORIGIN', '原生代理改变挂载来源');
    return hostOrigin ? hostOrigin + '/gw/' + key + url.pathname + url.search + url.hash : value;
  };
  const project = (row, value) => {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(item => project(row, item));
    if (value.nativeHomeUrl) value = { ...value, nativeHomeUrl: mapUrl(row.key, value.nativeHomeUrl) };
    for (const key of ['licenseUrl', 'coverUrl']) if (value[key]) value = { ...value, [key]: mapUrl(row.key, value[key]) };
    if (value.view?.url) value = { ...value, view: { ...value.view, url: mapUrl(row.key, value.view.url) } };
    for (const key of ['execution', 'surface']) if (value[key]?.kind === 'frame')
      value = { ...value, [key]: { ...value[key], url: mapUrl(row.key, value[key].url) } };
    if (value.messages) value = { ...value, messages: value.messages.map(message => project(row, message)) };
    if (value.layers) value = { ...value, layers: value.layers.map(layer => project(row, layer)) };
    return value;
  };
  const log = (event, key, code) => { try { logger({ event, runtimeId: runtimeId[key] ?? 'sillytavern', ...(code ? { code: /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : 'NATIVE_02_FAILED' } : {}) }); } catch { /* Logging cannot change native ownership. */ } };
  const allocate = async key => {
    const port = await portAllocator({ runtimeId: runtimeId[key], host: '127.0.0.1' });
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || protectedPorts.has(port) || allocated.has(port))
      throw hostError('NATIVE_02_PORT', '端口须独立、动态且不属于受保护集合');
    const probe = net.createServer();
    await new Promise((yes, no) => { probe.once('error', no); probe.listen(port, '127.0.0.1', yes); });
    await new Promise(yes => probe.close(yes)); allocated.add(port); return port;
  };
  const invoke = (row, method, input) => {
    if (closing) return Promise.reject(hostError('NATIVE_02_CLOSING', '原生底座正在排空'));
    const task = Promise.resolve().then(async () => {
      const fn = row.adapter[method]; if (typeof fn !== 'function') unsupported();
      const value = await fn.call(row.adapter, input);
      if (method === 'open') row.active = { workId: value.workId, sessionId: value.sessionId };
      if (method === 'playOpen') row.active = { workId: value.workId, sessionId: value.sessionId, unified: true };
      if (method === 'openManager') row.manager = true;
      if (method === 'close') row.active = null;
      if (method === 'playClose' && value.status === 'closed') row.active = null;
      if (method === 'closeManager') row.manager = false;
      return project(row, value);
    }).catch(error => { if (method === 'closeManager' && error.managementReleased === true) row.manager = false; throw error; });
    pending.add(task); void task.then(() => pending.delete(task), () => pending.delete(task)); return task;
  };
  const stopRow = async row => {
    if (row.stopped) return;
    if (!row.adapter) { row.stopped = true; return; }
    if (row.active) {
      const { unified, ...identity } = row.active;
      await row.adapter[unified ? 'playClose' : 'close'](identity); row.active = null;
    }
    if (row.manager) {
      try { await row.adapter.closeManager(); row.manager = false; }
      catch (error) { if (error.managementReleased !== true) throw error; row.manager = false; log('unsaved-management-release', row.key, error.code); }
    }
    // The stock proxy owns infinite page-lifetime SSE/WS; revoke those before stopping its child.
    await row.service.browserProxy?.close();
    if (row.key === 'dsh') {
      try { await fs.access(join(row.instanceRoot, 'control/native-owner.lock')); }
      catch (error) { if (error.code === 'ENOENT' && !row.started) { row.stopped = true; return; } throw error; }
    }
    await row.adapter.stop(); row.stopped = true; log('stopped', row.key);
  };
  const close = () => {
    if (closed) return Promise.resolve(); if (closure) return closure; closing = true;
    closure = (async () => {
      await normalLifecycle?.beginClose();
      await Promise.allSettled([...pending]);
      const results = await Promise.allSettled([...rows.values()].map(stopRow));
      const failure = results.find(row => row.status === 'rejected'); if (failure) throw failure.reason;
      await normalLifecycle?.drainRegistrations();
      await lock.close(); await fs.unlink(lockPath); closed = true;
    })().catch(async error => { closure = undefined; try { await normalLifecycle?.stopFailed(error); } catch (secondary) { if (Object.isExtensible(error)) error.lifecycleError = secondary; } throw error; }); return closure;
  };
  // Same original factory/lifecycle for ordinary and restored roots; never merge user files.
  const createStRow = async (row, distributionRoot, nativeRoot, port) => {
    const controlRoot = join(row.instanceRoot, 'control');
    const environment = isolatedEnvironment({ instanceRoot:row.instanceRoot, port });
    await fs.mkdir(environment.TEMP, { recursive: true });
    if (!stExecution?.fixedExecutionSource) throw hostError('ST_FIXED_EXECUTION_BINDING', '缺少公开版固定执行回执');
    fields(stExecution, ['fixedExecutionSource', 'memory', 'fetchImpl']);
    const executionOptions = { ...stExecution, nativeContent: { enabled: true }, unifiedPlayEnabled: true };
    const options = {...executionOptions,...(workspaceId && {workspaceId}),distributionRoot,dataRoot:nativeRoot,controlRoot,port,nativePort:await allocate('st'),
      desktopParentOrigin:'dsh-app://app',serviceFactory:options=>{
        row.service=serviceFactories.st?serviceFactories.st({...options,nodeExecutable,environment})
          :new ManagedService({...options,nodeExecutable,spawnImpl:(executable,args,config)=>
            spawn(executable,args,{...config,env:{...environment,NODE_ENV:'production'},windowsHide:true})});
        return row.service;
      }};
    row.adapter=await createPublicNativeAdapter(options);
    row.charactersRoot=join(nativeRoot,'default-user','characters');
  };
  const bindRestoredWork = async input => {
    if (closing) throw hostError('NATIVE_02_CLOSING','原生底座正在排空');
    const registration=await validateStNativeRegistration02(input,{dataRoot,workspaceId});
    if (restored.has(registration.dataRoot)) return restored.get(registration.dataRoot);
    for(const row of restored.values()) if(row.registration.workId===registration.workId &&
      registration.sessions.some(session=>row.sessionIds.has(session.scope.sessionId))) throw hostError('BACKUP_CONFLICT','原会话已绑定另一恢复根');
    const ordinaryWorks=await rows.get('st').adapter.listWorks();
    if(ordinaryWorks.some(work=>work.workId===registration.workId)){
      const ordinarySessions=await rows.get('st').adapter.listSessions({workId:registration.workId});
      if(ordinarySessions.some(saved=>registration.sessions.some(session=>session.scope.sessionId===saved.sessionId)))
        throw hostError('BACKUP_CONFLICT','现役原根已有同一会话，恢复不替换');
    }
    if (!stExecution?.fixedExecutionSource || !Array.isArray(registration.dependencies) || registration.dependencies.length ||
      registration.requiredRuntime && registration.requiredRuntime.status!=='satisfied') throw hostError('ST_FIXED_RUNTIME_REQUIRED','恢复会话的运行依赖尚未满足');
    const distributionRoot=await checkedPath(resolve(runtimePaths.st));
    if(registration.requiredRuntime?.descriptor){
      const checked=await checkStFixedRuntimeDependency({descriptor:registration.requiredRuntime.descriptor,
        fixedExecutionSource:stExecution.fixedExecutionSource,distributionRoot});
      if(checked.status!=='matched') throw hostError('ST_FIXED_RUNTIME_REQUIRED','恢复会话与当前固定运行环境不匹配');
    }
    const id='st-r-'+basename(registration.dataRoot), row={key:id,instanceRoot:join(root,'restored',basename(registration.dataRoot)),
      started:false,stopped:false,active:null,manager:false,registration};
    rows.set(id,row);
    try{
      await createStRow(row,distributionRoot,registration.dataRoot,await allocate('st'));
      await normalLifecycle?.assertManagedAdmission();
      await row.adapter.start();row.started=true;
      const status=await row.adapter.getStatus();
      if(status.state!=='ready'||status.unifiedPlay!==true)throw hostError('NATIVE_02_NOT_READY','恢复会话的原生端口尚未就绪');
      row.unifiedPlay=true;
      for(const session of registration.sessions){
        const saved=await row.adapter.readSavedChat({workId:registration.workId,sessionId:session.scope.sessionId});
        if(saved.runtimeId!=='sillytavern'||saved.workId!==registration.workId||saved.sessionId!==session.scope.sessionId)
          throw hostError('ST_RESTORE_REGISTRATION','原生读口未核回登记的会话');
      }
      row.sessionIds=new Set((await row.adapter.listSessions({workId:registration.workId})).map(session=>session.sessionId));
      project(row,status);
      restored.set(registration.dataRoot,row);return row;
    }catch(error){
      proxyTargets.delete(id);gateway?.unregisterRoute(id);
      try{await stopRow(row);rows.delete(id);}catch(cleanupError){error.cleanupError=cleanupError;}
      throw error;
    }
  };
  const restoredRowFor = input => {
    // New/edit still use the ordinary card root, never an arbitrary restored archive.
    if(input?.intent==='new'||input?.intent==='edit')return undefined;
    const candidates=[...restored.values()].filter(row=>row.registration.workId===input?.workId &&
      (!input.sessionId || row.sessionIds.has(input.sessionId)));
    if(candidates.length>1)throw hostError('ST_RESTORE_SESSION_REQUIRED','请选择要继续的原会话');
    const row=candidates[0];if(!row)return undefined;
    if(input.scope){
      const scope={workspaceId,runtimeId:'sillytavern',workId:row.registration.workId,sessionId:input.sessionId,branchId:input.sessionId};
      if(!row.sessionIds.has(input.sessionId)||Object.keys(input.scope).length!==5||Object.keys(scope).some(key=>scope[key]!==input.scope[key]))
        throw hostError('PLAY_SCOPE_INVALID','恢复会话请求与原五维作用域不一致');
    }
    return row;
  };
  try {
    for (const key of ['st', 'dsh']) {
      const path = runtimePaths[key]; if (path === undefined || path === false) continue;
      const bundled = portableProgramRoot && resolve(portableProgramRoot, 'resources/app/runtime', key);
      if (typeof path !== 'string' || (bundled ? !/^[a-z]:[\\/]/i.test(path) || resolve(path).toLowerCase() !== bundled.toLowerCase() : !/^[DE]:[\\/]/i.test(path)))
        throw hostError('NATIVE_02_PATH', '原生供件须位于对应的随包运行目录或已核准的开发目录');
      const distributionRoot = await checkedPath(resolve(path)), instanceRoot = join(root, key), port = await allocate(key);
      const row = { key, instanceRoot, started: false, stopped: false, active: null, manager: false }; rows.set(key, row);
      if (key === 'st') {
        await createStRow(row,distributionRoot,join(instanceRoot,'data'),port);
      } else {
        await fs.mkdir(join(instanceRoot, 'control'), { recursive: true });
        // The service's persisted identity includes its port. Rebind only cold metadata owned by this supervisor.
        const marker = join(instanceRoot, 'control/managed-instance.json');
        try {
          await fs.access(join(instanceRoot, 'control/native-owner.lock'));
          throw hostError('NATIVE_02_DATA_LOCKED', '原生数据仍有未退休owner');
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        const storage = createAtomicJsonFile({ file: marker }), old = await storage.read();
        if (old) {
          if (old.sourceRoot !== distributionRoot || old.instanceRoot !== instanceRoot || old.runtimeRoot !== distributionRoot)
            throw hostError('NATIVE_02_SOURCE_CHANGED', '原生供件或数据身份已改变');
          await storage.change(current => ({ value: { ...current, port }, result: true }));
        }
        const options = { sourceRoot: distributionRoot, runtimeRoot: distributionRoot, instanceRoot, port, nodeExecutable, desktopParentOrigin: 'dsh-app://app' };
        row.service = serviceFactories.dsh ? serviceFactories.dsh(options) : createManagedDshTavernService(options);
        row.adapter = createDshTavernAdapter({ service: row.service });
      }
      await normalLifecycle?.assertManagedAdmission();
      await row.adapter.start(); row.started = true;
      const observed = await row.adapter.getStatus(); if (observed.state !== 'ready') throw hostError('NATIVE_02_NOT_READY', '原生底座健康未就绪');
      row.unifiedPlay = observed.unifiedPlay === true;
      project(row, observed);
      const library = Object.fromEntries(['getStatus', 'listWorks', 'listSessions', 'open', 'confirmOpen', 'close', 'openManager', 'closeManager']
        .map(method => [method, input => invoke(row, method, method === 'getStatus' || method === 'listWorks' || method.endsWith('Manager') ? undefined : input)]));
      const play = { playStatus: row.unifiedPlay ? input => invoke(row, 'playStatus', input)
        : async () => ({ runtimeId: runtimeId[key], unifiedPlay: false, canCreate: false,
          ...(key === 'st' && { dependency: { code: 'ST_FIXED_EXECUTION_BINDING', message: '未供应supervised ST fixed source/profile' } }) }) };
      for (const method of ['playOpen', 'playRead', 'playSubmit', 'playCancel', 'playAction', 'playClose', 'playCloseOutcome', 'playFork', 'playExport'])
        play[method] = row.unifiedPlay && typeof row.adapter[method] === 'function' ? input => invoke(row, method, input) : async () => unsupported();
      ports[key] = Object.freeze({ library, play, close, reportNativeHealth: true,
        ...(key === 'st' && { readSavedChat: input => invoke(row, 'readSavedChat', input), readSavedWork: input => invoke(row, 'readSavedWork', input) }),
        ...(row.charactersRoot ? { charactersRoot: row.charactersRoot } : {}) });
      log('ready', key);
    }
    if(ports.st){
      const original=ports.st;
      const choose=(method,input)=>invoke(restoredRowFor(input)??rows.get('st'),method,
        method==='getStatus'||method==='listWorks'||method.endsWith('Manager')?undefined:input);
      const library={...original.library};
      for(const method of ['getStatus','open','confirmOpen','close','openManager','closeManager'])library[method]=input=>choose(method,input);
      library.listWorks=async input=>{
        const works=await original.library.listWorks(input);
        for(const row of restored.values())for(const work of await invoke(row,'listWorks'))if(!works.some(value=>value.workId===work.workId))works.push(work);
        return works;
      };
      library.listSessions=async input=>{
        const candidates=[...restored.values()].filter(row=>row.registration.workId===input.workId);
        if(!candidates.length)return original.library.listSessions(input);
        const sessions=[];
        const works=await original.library.listWorks();
        if(works.some(work=>work.workId===input.workId))sessions.push(...await original.library.listSessions(input));
        for(const row of candidates)for(const session of await invoke(row,'listSessions',input)){
          row.sessionIds.add(session.sessionId);sessions.push(session);
        }
        return sessions;
      };
      const play=Object.fromEntries(Object.keys(original.play).map(method=>[method,async input=>{
        const row=restoredRowFor(input);if(!row)return original.play[method](input);
        const value=await invoke(row,method,input);
        if(method==='playFork'&&typeof value.sessionId==='string')row.sessionIds.add(value.sessionId);
        return value;
      }]));
      ports.st=Object.freeze({...original,library,play,
        readSavedChat:input=>choose('readSavedChat',input),readSavedWork:input=>choose('readSavedWork',input),
        restoreRuntime:{fixedExecutionSource:stExecution?.fixedExecutionSource,distributionRoot:runtimePaths.st},
        bindRestoredWork(input){
          const task=bindingTail.then(async()=>{const row=await bindRestoredWork(input);return {runtimeId:'sillytavern',workId:row.registration.workId,
            sessions:row.registration.sessions.map(session=>({scope:{...session.scope}}))};});
          bindingTail=task.then(()=>undefined,()=>undefined);pending.add(task);
          void task.then(()=>pending.delete(task),()=>pending.delete(task));return task;
        },
        async unbindRestoredWork(dataRoot){
          const row=restored.get(dataRoot);if(!row)return;
          restored.delete(dataRoot);
          proxyTargets.delete(row.key);gateway?.unregisterRoute(row.key);
          await stopRow(row);rows.delete(row.key);
        }});
    }
    return Object.freeze({ ports: Object.freeze(ports), close,
      createGateway(mount) {
        hostOrigin = mount.origin;
        // The original stock adapters have already issued their authenticated home proxy at startup.
        const routes = [...proxyTargets].map(([id, target]) => ({ id, target, prefix: '/gw/' + id }));
        gateway=routes.length?createUnifiedSameOriginGateway({routes,mount}):undefined;return gateway;
      },
      async getStatus() {
        const result = {};
        for (const key of ['st', 'dsh']) {
          const row = rows.get(key);
          if (!row) result[key] = { runtimeId: runtimeId[key], state: runtimePaths[key] === false ? 'disabled' : 'external-port-required', unifiedPlay: false };
          else { const value = await row.adapter.getStatus(); result[key] = { runtimeId: runtimeId[key], state: row.stopped ? 'stopped' : value.state,
            unifiedPlay: value.unifiedPlay === true && !row.stopped, ...(value.version ? { version: value.version } : {}) }; }
        }
        return result;
      } });
  } catch (error) {
    try { await close(); } catch (cleanupError) { error.cleanupError = cleanupError; error.retryCleanup = close; }
    throw error;
  }
}

/** Explicit opt-in desktop startup; ordinary HTTP bootstrap never starts a native child implicitly. */
export async function startSupervisedRph02Bootstrap({ runtimePaths, supervisorOptions = {}, ...options } = {}) {
  const normalLifecycle = selectDesktop02NormalLifecycle(options.normalLifecycle, supervisorOptions.normalLifecycle);
  if (runtimePaths?.st && !supervisorOptions.stExecution) {
    const product = resolve(fileURLToPath(import.meta.url), '../../..');
    const fixedExecutionSource = await installedStReceipt(resolve(product)).catch(cause => {
      throw Object.assign(hostError('ST_FIXED_EXECUTION_BINDING', '公开版执行回执缺失或校验失败'), { cause });
    });
    supervisorOptions = { ...supervisorOptions, stExecution: { fixedExecutionSource } };
  }
  const supervisor = await createNativeRuntimeSupervisor02({ ...supervisorOptions, normalLifecycle, workspaceId: options.workspaceId ?? supervisorOptions.workspaceId, dataRoot: options.dataRoot, installedDataRoot: options.installedDataRoot, portableProgramRoot: options.portableProgramRoot, runtimePaths, nodeExecutable: options.nodeExecutable });
  try {
    const app = await startTrustedRph02Bootstrap({ ...options, normalLifecycle, runtimeRoots: { ports: supervisor.ports, paths: runtimePaths },
      nativeGatewayFactory: mount => supervisor.createGateway(mount) });
    return Object.freeze({ ...app, supervisor, async close() { await app.close(); await supervisor.close(); } });
  } catch (error) { try { await supervisor.close(); } catch (cleanupError) { error.cleanupError = cleanupError; error.retryCleanup = supervisor.close; } throw error; }
}
