import { FIXED_RUNTIME } from '../layout.mjs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectDesktopMainSource, projectDesktopQuitSource, projectDesktopHostProcessSource } from '../shell-projection.mjs';
import { projectDesktopProfileRecoverySource } from '../profile-recovery-projection.mjs';
import { projectBrowserStorageGuestBranch } from './supply.mjs';
const fail=message=>Object.assign(new Error('browser storage integration: '+message),{code:'BROWSER_STORAGE_INTEGRATION_SOURCE_CHANGED'});
function projection(source,changes,ts,name){
  const before=source;const edits=[];
  for(const {anchor,replacement,kind} of changes){if(source.split(anchor).length!==2)throw fail(kind+' anchor changed');source=source.replace(anchor,replacement);edits.push({before:anchor,after:replacement,kind});}
  const file=ts.createSourceFile(name,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);if(file.parseDiagnostics.length)throw fail(name+' parse diagnostics');
  let inverse=source;for(const edit of [...edits].reverse())inverse=inverse.replace(edit.after,edit.before);if(inverse!==before)throw fail('inverse differs');
  return {source,before,edits};
}
/** 严锚叠加在当前147/159/174算法之后；无写现源。 */
export function projectStorageIntegratedMain(source,{typescript:ts}={}){
  return projection(source,[
    {kind:'imports',anchor:"import { DesktopBackgroundNotice } from './background-notice.ts'",replacement:"import { DesktopBackgroundNotice } from './background-notice.ts'\nimport { mkdirSync } from 'node:fs'\nimport { configureEarlyBrowserStorageRoot, createDesktopBrowserStorageIntegration } from './browser-storage/integration-runtime.mjs'\nconst browserStorageRoots = configureEarlyBrowserStorageRoot(app, process.env, { mkdirSync })"},
    {kind:'primary-manager',anchor:'  const browserGuests = new DesktopBrowserGuests(() => hostUrl)',replacement:"  const browserGuests = new DesktopBrowserGuests(() => hostUrl)\n  const browserStorage = await createDesktopBrowserStorageIntegration({ roots: browserStorageRoots, app, session, ipcMain,\n    primaryOwner: () => mainWindow?.webContents, assertProductSender: (event: IpcMainInvokeEvent) => { assertProductSender(event) },\n    guestPreload: fileURLToPath(new URL('./preload-storage-guest.cjs', import.meta.url)) })"},
    {kind:'child-owner-observe',anchor:'    productStopHost = host',replacement:"    productStopHost = host\n    host.observeStorageChild((child) => browserStorage?.observeHost(host, child))"},
    {kind:'authenticated-host',anchor:'        hostCookie = cookie',replacement:'        await browserStorage?.authenticatedHost(host, host.storageOwnedChild)\n        hostCookie = cookie'},
    {kind:'stop-drain-before-host',anchor:'        try { await host.stop(requireCleanStop) }',replacement:'        await browserStorage?.beforeHostStop(host)\n        try { await host.stop(requireCleanStop) }'},
    {kind:'bind-real-keyboard',anchor:'    browserGuests.bind(window, (guest, name) => shortcuts.attachGuest(window, guest, name))',replacement:'    browserGuests.bind(window, (guest, name) => shortcuts.attachGuest(window, guest, name), browserStorage?.realm)'},
    {kind:'pre-product-stop',anchor:'        const observedHost = productStopHost',replacement:'        await browserStorage?.beforeProductStop()\n        const observedHost = productStopHost'},
  ],ts,'main.ts');
}
export function projectStorageIntegratedHost(source,{typescript:ts}={}){
  return projection(source,[
    {kind:'real-child-owner-hook',anchor:'  private child: ChildProcess | undefined',replacement:`  private child: ChildProcess | undefined
  private storageChildObserver: ((child: ChildProcess) => ((child: ChildProcess, message: unknown) => boolean) | undefined) | undefined
  private storageMessageReceiver: ((child: ChildProcess, message: unknown) => boolean) | undefined
  get storageOwnedChild(): ChildProcess | undefined { return this.child }
  observeStorageChild(observer: (child: ChildProcess) => ((child: ChildProcess, message: unknown) => boolean) | undefined): void {
    if (this.storageChildObserver !== undefined) throw new Error('browser storage: Host observer already supplied')
    this.storageChildObserver = observer
    if (this.child !== undefined) this.storageMessageReceiver = observer(this.child)
  }`},
    {kind:'real-ipc-spawn-hook',anchor:'    this.child = child',replacement:'    this.child = child\n    this.storageMessageReceiver = this.storageChildObserver?.(child)'
    },
    {kind:'authenticated-storage-ipc-before-reject',anchor:'      if (!isDesktopHostEvent(message)) {',replacement:'      if (this.child === child && this.storageMessageReceiver?.(child, message) === true) return\n      if (!isDesktopHostEvent(message)) {'},
  ],ts,'host-process.ts');
}
export function projectStoragePreload(source,{typescript:ts}={}){
  return projection(source,[
    {kind:'shell-import',anchor:"import type { FileDragHandle } from '@deepseek-ai/dsh-util-file-drag'",replacement:"import type { FileDragHandle } from '@deepseek-ai/dsh-util-file-drag'\nimport { createBrowserStorageShellBridge } from './browser-storage/ipc.mjs'"},
    {kind:'shell-api',anchor:'    browser: createDesktopBrowserBridge(),',replacement:'    browser: createDesktopBrowserBridge(),\n    browserStorage: createBrowserStorageShellBridge({ ipcRenderer }),'},
  ],ts,'preload-app.ts');
}
export function projectStorageIpc(source,{typescript:ts}={}){
  return projection(source,[{kind:'typed-shell-api',anchor:'  readonly browser: DesktopBrowserBridge',replacement:`  readonly browser: DesktopBrowserBridge
  readonly browserStorage?: {
    acquire(grantId: string): Promise<unknown>
    ready(leaseId: string): Promise<unknown>
    release(leaseId: string): Promise<void>
    subscribe(listener: (witness: unknown) => void): () => void
  }`}],ts,'ipc.ts');
}

/** 当前compile-shell的main/host/manager原投影保持，由parent把此第二层供应接原onLoad。 */
export async function supplyStorageIntegratedSources({upstreamRoot,typescript}){
  const dir=join(upstreamRoot,'apps/desktop/src');
  const paths=['main.ts','host-process.ts','project-manager.ts','browser-guests.ts','preload-app.ts','ipc.ts'];
  const original={};for(const name of paths)original[name]=await readFile(join(dir,name),'utf8');
  const mainBase=projectDesktopQuitSource(projectDesktopMainSource(original['main.ts'],{typescript}).source,{typescript}).source;
  const hostBase=projectDesktopHostProcessSource(original['host-process.ts'],{typescript}).source;
  const candidate={
    'main.ts':projectStorageIntegratedMain(mainBase,{typescript}),
    'host-process.ts':projectStorageIntegratedHost(hostBase,{typescript}),
    'project-manager.ts':projectDesktopProfileRecoverySource(original['project-manager.ts'],{typescript}),
    'browser-guests.ts':projectBrowserStorageGuestBranch(original['browser-guests.ts']),
    'preload-app.ts':projectStoragePreload(original['preload-app.ts'],{typescript}),
    'ipc.ts':projectStorageIpc(original['ipc.ts'],{typescript}),
  };
  const modules={};for(const name of ['main.mjs','instance.mjs','protocol.mjs','ipc.mjs','integration-runtime.mjs','integration-host.mjs'])modules[name]=await readFile(new URL(name,import.meta.url),'utf8');
  const dependencies={};
  for(const name of ['source-adapter.mjs','contract.mjs']) dependencies['runtime-adapters/rph/browser-storage-presentation/'+name]=await readFile(new URL('../../runtime-adapters/rph/browser-storage-presentation/'+name,import.meta.url),'utf8');
  const preload=await readFile(new URL('guest-preload.cjs',import.meta.url),'utf8');
  return {contract:'browser-storage-integrated-source@1',original,candidate,modules,dependencies,guestPreload:preload,
    connectedInCandidate:true,actualConnected:false,
    compileInputs:{mainEntry:join(dir,'main.ts'),preloadEntry:join(dir,'preload-app.ts'),guestPreloadOutput:'preload-storage-guest.cjs',
      tsconfigRaw:{compilerOptions:{paths:{}}},external:['electron'],platform:'node',guestFormat:'cjs'}};
}
/** 同父原esbuild plugin可实际调用的严格source loader，无fallback浮动源。 */
export function storageIntegrationLoader(supply,upstreamRoot){
  const dir=resolve(upstreamRoot,'apps/desktop/src');
  return args=>{
    const path=resolve(args.path);
    for(const [name,row] of Object.entries(supply.candidate))if(path===resolve(dir,name))return {contents:row.source,loader:'ts',resolveDir:dir};
    for(const [name,source] of Object.entries(supply.modules))if(path===resolve(dir,'browser-storage',name))return {contents:source,loader:'js',resolveDir:resolve(dir,'browser-storage')};
    for(const [name,source] of Object.entries(supply.dependencies))if(path===resolve(dir,'..',name))return {contents:source,loader:'js',resolveDir:resolve(dir,'..',name,'..')};
    return undefined;
  };
}

/** 给原esbuild setup消费：严格synthetic module resolver，无磁盘副本/浮动canonical fallback。 */
export function createStorageIntegrationBuildPlugin(supply,upstreamRoot){
  const dir=resolve(upstreamRoot,'apps/desktop/src');const loader=storageIntegrationLoader(supply,upstreamRoot);
  return {name:'rph-browser-storage-source',setup(build){
    build.onResolve({filter:/^\.\.?\//},args=>{
      const importer=resolve(args.importer||dir);const path=resolve(importer.endsWith('.mjs')||importer.endsWith('.ts')?join(importer,'..'):importer,args.path);
      if(Object.keys(supply.modules).some(name=>path===resolve(dir,'browser-storage',name))||Object.keys(supply.dependencies).some(name=>path===resolve(dir,'..',name)))return {path};
      return undefined;
    });
    build.onLoad({filter:/[\\/](src|runtime-adapters)[\\]/},loader);
  }};
}

/** 由原compile owner选择后运行；本函数只构造原五依赖+准确candidate plugin的三编译输入。 */
export async function createStorageIntegrationCompilePlan({upstreamRoot,typescript}){
  const supply=await supplyStorageIntegratedSources({upstreamRoot,typescript});
  const dir=join(upstreamRoot,'apps/desktop');
  const manifest=JSON.parse(await readFile(join(dir,'package.json'),'utf8'));
  if(manifest.name!=='@deepseek-ai/dsh-desktop'||manifest.version!==FIXED_RUNTIME.dsh)throw fail('fixed Desktop manifest differs');
  const shared={define:{'process.env.DSH_CLIENT_VERSION':JSON.stringify(FIXED_RUNTIME.dsh)},absWorkingDir:dir,bundle:true,write:false,platform:'node',target:'es2024',tsconfigRaw:{compilerOptions:{paths:{}}},
    external:['electron',...Object.keys(manifest.dependencies)],plugins:[createStorageIntegrationBuildPlugin(supply,upstreamRoot)]};
  return {supply,main:{...shared,entryPoints:[join(dir,'src/main.ts')],outfile:'main.js',format:'esm'},
    shellPreload:{...shared,entryPoints:[join(dir,'src/preload-app.ts')],outfile:'preload-app.cjs',format:'cjs'},
    guestPreload:{write:false,platform:'node',target:'es2024',format:'cjs',bundle:true,external:['electron'],stdin:{contents:supply.guestPreload,sourcefile:'preload-storage-guest.cjs',loader:'js'}},
    actualCompileExecuted:false};
}
