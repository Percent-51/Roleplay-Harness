import * as fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyRelease02 } from './verify-02-release-compliance.mjs';
import { createDesktop02Installation } from '../packages/desktop-release/desktop02-installation.mjs';
import { maintenanceWorker, handoffMaintenance, installMaintenanceMenu, desktopMaintenance } from '../packages/desktop-release/desktop02-maintenance.mjs';
import { watchDesktop02Startup, startDesktopOpening } from '../packages/desktop-release/desktop02-startup.mjs';
import { createTrialWindows } from '../packages/desktop-release/desktop02-trial.mjs';
import { attachCandidateMain, createCandidateWorker } from '../packages/desktop-release/desktop02-candidate.mjs';
import { portableRoots } from '../packages/desktop-release/installer02/data-root.mjs';
import desktopDiagnostics from '../packages/desktop-release/installer02/diagnostics.cjs';
import { refreshRph02CandidateResources, refreshedDependencyInventory, verifyPreviewPayload, LWN_RELEASE_WORKS } from '../packages/desktop-product/stage-rph-0.2-candidate.mjs';
import { compileReleaseClient } from '../packages/desktop-product/build-rph-0.2-client.mjs';

const fail = (code, message, verification) => Object.assign(new Error(message), { code, ...(verification ? { verification } : {}) });
const inside = (root, file) => { const rel = path.relative(root, file); return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const safeRelative = value => typeof value === 'string' && value.length > 0 && !/[:\\\x00-\x1f*?\[\]]/.test(value) && !path.isAbsolute(value) && value.split('/').every(part => part && part !== '.' && part !== '..');
const forbiddenName = /rp[-_ ]?hub|(?:^|\/)(?:rph-runtime|runtime-adapters\/rph|start-rph|launch-rph|rph-child-bootstrap)(?:\/|\.|$)/i;
const BOOTSTRAP = 'packages/desktop-product/rph-0.2-trusted-bootstrap.mjs';
const SUPERVISOR = 'packages/desktop-product/rph-0.2-native-runtime-supervisor.mjs';
export const AUTHOR_PANEL_RESOURCES = ['main.cjs', 'primary-preload.cjs', 'guest-preload.cjs', 'candidate-confirm.html', 'candidate-confirm-preload.cjs']
  .map(name => 'packages/desktop-release/author-panel-runtime/' + name);
const MAIN = String.raw`'use strict';
const {app,BrowserWindow,dialog,session,ipcMain}=require('electron');
const {fork}=require('node:child_process');
const path=require('node:path');
const {attachAuthorPanelRuntime}=require('./product/packages/desktop-release/author-panel-runtime/main.cjs');
const {existsSync,lstatSync,realpathSync,mkdirSync,readFileSync,writeFileSync}=require('node:fs');
let child,window,ready,quitting=false,closing,runtimeReady,normalOwnedHost,normalLifecycle,authorPanels;
${handoffMaintenance}
${installMaintenanceMenu}
${desktopMaintenance}
${createTrialWindows}
${attachCandidateMain}
${watchDesktop02Startup}
${startDesktopOpening}
let maintenance,trialOrigin,candidates,opening,cancelStartup;
const {closeAllTrialDrivers,handleTrialIpc}=createTrialWindows(BrowserWindow,()=>trialOrigin);
const flag=name=>{const index=process.argv.indexOf(name);return index<0?undefined:process.argv[index+1];};
const smoke=process.argv.includes('--smoke-check'),smokeReport=flag('--smoke-report');
const smokeResult={format:'desktop02-electron-smoke@1',ok:false,ipcTicketReceived:false,consoleErrors:0,pageErrors:0,mainPid:process.pid,hostClosed:false};
function writeSmoke(){
  if(!smokeReport||!/^E:[\\/]/i.test(path.resolve(smokeReport)))throw Error('PORTABLE_SMOKE_REPORT');
  const parent=path.dirname(path.resolve(smokeReport));
  if(!existsSync(parent)||realpathSync(parent).toLowerCase()!==parent.toLowerCase())throw Error('PORTABLE_SMOKE_REPORT');
  writeFileSync(smokeReport,JSON.stringify(smokeResult,null,2),{flag:'wx'});
}
const defaults=JSON.parse(readFileSync(path.join(__dirname,'portable.json'),'utf8'));
const supplied=process.argv.includes('--data-root')?flag('--data-root'):(defaults.dataRootRelative&&path.resolve(__dirname,defaults.dataRootRelative));
${portableRoots}
const dataRoot=portableRoots(path,lstatSync,path.resolve(__dirname,'../..'),supplied,process.env.RPH_PORTABLE_TEST_E_ONLY==='1');
// Redirect persistent Electron locations before readiness/session creation.
mkdirSync(dataRoot,{recursive:true});
for(const [key,directory] of Object.entries({userData:'electron-profile',sessionData:'electron-session',temp:'tmp',crashDumps:'crashes'})){
  const target=path.join(dataRoot,directory);
  if(existsSync(target)&&(lstatSync(target).isSymbolicLink()||realpathSync(target).toLowerCase()!==target.toLowerCase()))throw Error('PORTABLE_DATA_ROOT');
  mkdirSync(target,{recursive:true});app.setPath(key,target);
}
process.env.TEMP=process.env.TMP=path.join(dataRoot,'tmp');
${desktopDiagnostics}
const diagnostics=desktopDiagnostics(require('node:fs'),path,dataRoot,process.pid);
app.setPath('logs',diagnostics.directory||path.join(dataRoot,'tmp'));
const diagnostic=diagnostics.log;
const errorCode=error=>/^[A-Z][A-Z0-9_]{0,79}$/.test(error?.code||'')?error.code: /^[A-Z][A-Z0-9_]{0,79}$/.test(error?.message||'')?error.message:'PORTABLE_RUNTIME_ERROR';
diagnostic('main-start',{mode:smoke?'smoke':process.argv.includes('--headless-check')?'headless':'foreground'});
const lifecycleModule=process.env.RPH_NORMAL_LIFECYCLE_INTENT?require('./product/packages/desktop-release/desktop02-normal-lifecycle.mjs'):undefined;
const normalLifecycleReady=Promise.resolve(lifecycleModule?.attachDesktop02NormalMain({app,session,normalQuit:defaults.normalQuit===true}))
  .then(value=>{normalLifecycle=value;if(defaults.managedLifecycle&&!value)throw Error('PORTABLE_LIFECYCLE_REQUIRED');return value;});
normalLifecycleReady.catch(()=>{});
let childClosed,hostReady=false,failedStart=false;
async function finishFailedStart(reason,reportedFailure){
  failedStart=true;
  // A rejecting runner disconnects itself. Even connected=true may already be a broken pipe.
  const cancelled=reason==='PORTABLE_START_CANCELLED';
  if((cancelled||reason==='PORTABLE_START_TIMEOUT')&&child.connected&&child.exitCode===null){
    child.send({type:'desktop02-close'},error=>{if(error)diagnostic('startup-close-send-failed',{code:errorCode(error)});});
  }
  const waiting=setTimeout(()=>dialog.showErrorBox('正在等待本机服务退出','服务尚未完全退出。请勿重复启动或移动资料目录。'),30000);
  const exit=await childClosed;
  clearTimeout(waiting);
  if(hostReady&&exit!==0){dialog.showErrorBox('宿主未正常关闭','请核对本机资料保存状态和启动日志。');return;}
  if(smoke){smokeResult.failure='PORTABLE_SMOKE_FAILED';smokeResult.hostClosed=true;try{writeSmoke();}catch{}quitting=true;app.exit(1);return;}
  if(cancelled&&exit===0){quitting=true;app.exit(0);return;}
  const safe=process.argv.includes('--safe-mode');
  const check=process.argv.some(arg=>['--smoke-check','--headless-check','--ui-check'].includes(arg));
  const recoverable=['CARD_LIBRARY_INVALID','CARD_IMPORT_INCOMPLETE','PLUGIN_MARKET_STATE','ENGINE_CONFIG_STORAGE','ENGINE_CONFIG_INPUT','TRANSFER_RECOVERY_REQUIRED','RESTORE_REGISTRY_INVALID','TRANSFER_REGISTRY','MODEL_SETTINGS_DAMAGED'];
  const title='Roleplay Harness 启动失败';
  if(!hostReady&&!safe&&!check&&recoverable.includes(reportedFailure)){
    const choice=dialog.showMessageBoxSync({type:'warning',title,buttons:['安全启动','退出'],defaultId:1,cancelId:1,
      message:reportedFailure==='TRANSFER_RECOVERY_REQUIRED'?'上次迁档尚未完成。'
        :reportedFailure==='MODEL_SETTINGS_DAMAGED'?'无法读取已保存的模型设置。'
        :reportedFailure==='PLUGIN_MARKET_STATE'?'插件启用记录格式损坏。':'无法正常载入作品登记或引擎配置。',
      detail:'安全启动会先恢复中断的迁档，备份损坏的引擎配置，停用外部插件并隔离登记损坏的作品。原件和存档保留，登记不会自动修复。若插件启用记录格式损坏，会隔离原记录，保留插件文件，退出安全启动后需逐个确认启用。模型设置损坏时会保留原文件，清除损坏或失去主模型的配置；供应商目录损坏时将置空。目录或授权记录损坏时需重新授权。请核对接口和模型。用量记录损坏时将保留原件并重新记账，之前的用量请向服务方核对。最近访问记录损坏会清空列表；界面偏好损坏会重置并关闭“显示推荐行动”。'});
    if(choice===0){
      app.relaunch({args:[__dirname,'--data-root',dataRoot,'--safe-mode']});
      quitting=true;app.exit(0);return;
    }
  }else{
    let hint='请查看启动日志。退出后可尝试运行 Start-02.cmd --safe-mode；原来指定了 --data-root 时请带上同一目录。';
    if(['EEXIST','TRANSFER_BUSY'].includes(reason))hint='资料库正在使用，或上次退出状态未能核实。请先关闭其他实例，不要删除锁文件。';
    else if(['ENOENT','PORTABLE_STANDARD_NODE','PORTABLE_HOST_EXITED','ERR_MODULE_NOT_FOUND','MODULE_NOT_FOUND'].includes(reason))hint='本机服务未能启动。请检查程序文件是否齐全、版本是否匹配，保留原资料目录。';
    else if(safe)hint='安全启动仍未成功。请保留资料目录和启动日志，核对备份与程序文件。';
    else if(check||reason==='PORTABLE_START_TIMEOUT')hint='本机服务未能按时就绪，请查看启动日志。';
    dialog.showErrorBox(title,diagnostics.available?hint:hint+' 本次日志无法完整写入。');
  }
  quitting=true;app.exit(1);
}
async function closeHost(){
  if(closing)return closing;
  candidates?.invalidate();
  closeAllTrialDrivers();
  closing=(async()=>{
    await authorPanels?.dispose({exiting:true});
    if(lifecycleModule)await normalLifecycleReady;
    if(normalLifecycle?.beforeNormalQuit){
      if(!child)throw Error('PORTABLE_LIFECYCLE_HOST_REQUIRED');
      await normalLifecycle.beforeNormalQuit(normalOwnedHost);return;
    }
    if(normalLifecycle)await normalLifecycle.beginClose();
    await new Promise((resolve,reject)=>{
    if(!child||child.exitCode!==null){resolve();return;}
    const timer=setTimeout(()=>{closing=undefined;reject(Error('PORTABLE_CLOSE_TIMEOUT'));},30000);
    child.once('exit',code=>{clearTimeout(timer);if(code===0)resolve();else{closing=undefined;reject(Error('PORTABLE_CLOSE_FAILED'));}});
    child.send({type:'desktop02-close'});
    });
    if(normalLifecycle)await normalLifecycle.drainRegistrations();
  })().catch(error=>{closing=undefined;throw error;});return closing;
}
let playDocument,checkingExit=false;
function trackPlayDocument(contents,getOrigin){
  // did-navigate is a main-document commit, not a subframe or history update.
  contents.on('did-navigate',(_event,url,status)=>{
    const page=new URL(url);
    playDocument=page.pathname==='/rph-0.2'&&status===200
      ?{contents,frame:contents.mainFrame,origin:getOrigin(),getOrigin}:undefined;
  });
  contents.on('destroyed',()=>{playDocument=undefined;});
  contents.on('render-process-gone',()=>{playDocument=undefined;});
}
function currentPlayDocument(page){
  if(page!==playDocument||page.contents.mainFrame!==page.frame||page.getOrigin()!==page.origin)return false;
  const url=new URL(page.frame.url);
  return url.origin===page.origin&&url.pathname==='/rph-0.2';
}
async function requestExit(){
  checkingExit=true;
  candidates?.cancelConfirmation();
  const page=playDocument;
  let locked=false;
  try{
    if(page){
      try{
        if(!currentPlayDocument(page))return;
        locked=await page.frame.executeJavaScript(
          "(async()=>{const root=document.documentElement,prepare=window.rphPreparePlayDraftExit;"+
          "if(window!==window.top||root.inert)return false;"+
          "if(typeof prepare!=='function'){"+
          "if(window.RPH02Desktop||document.getElementById('rph02-mount')?.childElementCount!==0)return false;"+
          "root.inert=true;return true;}"+
          "root.inert=true;let ok=false;try{ok=await prepare()===true&&prepare===window.rphPreparePlayDraftExit;return ok;}"+
          "finally{if(!ok)root.inert=false;}})()")===true;
        if(!locked||!currentPlayDocument(page))return;
      }catch{diagnostic('draft-exit-failed');return;}
    }
    await closeHost();
    quitting=true;app.quit();
  }catch(error){dialog.showErrorBox('关闭尚未完成','宿主未排空，请保留窗口并重试退出。');}
  finally{
    if(!quitting&&locked&&page===playDocument){
      try{await page.frame.executeJavaScript('document.documentElement.inert=false');}
      catch{diagnostic('draft-unlock-failed');}
    }
    checkingExit=false;
  }
}
app.on('before-quit',event=>{
  opening?.dismiss('exit');
  if(failedStart){event.preventDefault();return;}
  if(quitting)return;event.preventDefault();
  if(checkingExit||closing)return;
  if(window&&cancelStartup&&!hostReady){cancelStartup();return;}
  if(maintenance?.active){maintenance.active.then(()=>app.quit(),()=>app.quit());return;}
  void requestExit();
});
app.on('window-all-closed',()=>app.quit());
app.whenReady().then(async()=>{
  if(lifecycleModule)await normalLifecycleReady;
  const env={...process.env,TEMP:path.join(dataRoot,'tmp'),TMP:path.join(dataRoot,'tmp'),RPH_DESKTOP02_TRIAL_IPC:'1'};
  const interactive=!process.argv.some(arg=>['--smoke-check','--headless-check','--ui-check'].includes(arg));
  env.RPH_DESKTOP02_CANDIDATE_IPC=interactive?'1':'0';
  delete env.ELECTRON_RUN_AS_NODE;delete env.NODE_OPTIONS;delete env.NODE_PATH;
  if(normalLifecycle)env.RPH_DESKTOP02_MANAGED_LIFECYCLE='1';else delete env.RPH_DESKTOP02_MANAGED_LIFECYCLE;
  mkdirSync(env.TEMP,{recursive:true});
  const spawnOriginal=()=>{
  child=fork(path.join(__dirname,'host-runner.mjs'),['--data-root',dataRoot,...(process.argv.includes('--safe-mode')?['--safe-mode']:[])],{
    execPath:path.join(__dirname,'runtime/node/node.exe'),env,cwd:__dirname,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
  childClosed=new Promise(resolve=>child.once('close',resolve));
  normalOwnedHost=normalLifecycle?.createOwnedHost(child);
  ready=new Promise((resolve,reject)=>{
    const unattended=!!lifecycleModule||!!defaults.managedLifecycle||process.argv.some(arg=>['--smoke-check','--headless-check','--ui-check'].includes(arg));
    const stopStarting=reason=>{
      const code=reason==='cancel'?'PORTABLE_START_CANCELLED':'PORTABLE_START_TIMEOUT';
      reject(Object.assign(Error(code),{code}));
    };
    const stopWatching=watchDesktop02Startup(dialog,unattended,stopStarting,()=>opening?.dismiss('slow-start'));
    cancelStartup=()=>{stopWatching();stopStarting('cancel');};
    child.on('message',message=>{
      if(message?.type==='desktop02-lifecycle-request'){
        void lifecycleModule.respondDesktop02LifecycleRequest(normalLifecycle,child,message);return;
      }
      if(message?.type==='desktop02-trial-request'){
        void handleTrialIpc(child,message);return;
      }
      if(message?.type==='desktop02-ready'){hostReady=true;diagnostic('host-ready',{hostPid:child.pid});stopWatching();resolve(message);}
      if(message?.type==='desktop02-error'){diagnostic('host-error',{code:errorCode(message),phase: /^[a-z-]+$/.test(message.phase||'')?message.phase:'unknown'});stopWatching();reject(Object.assign(Error('PORTABLE_HOST_FAILED'),
        {code:errorCode(message),reportedFailure:message.phase==='bootstrap'?message.code:undefined}));}
    });child.once('error',error=>{stopWatching();reject(error);});
    child.once('exit',code=>{opening?.dismiss('host-exit');diagnostic('host-exited',{hostPid:child.pid,exitCode:code});stopWatching();reject(Error('PORTABLE_HOST_EXITED'));});
  });
  return child;
  };
  let windowSize;
  if(normalLifecycle)await normalLifecycle.startHost(spawnOriginal);else spawnOriginal();
  if(interactive&&defaults.openingFilm===true&&!normalLifecycle&&!defaults.managedLifecycle&&defaults.nativeRuntimeAssets!=='supervised'&&
      !process.argv.includes('--safe-mode')&&!existsSync(path.join(dataRoot,'.archive-safe-mode'))&&!existsSync(path.join(dataRoot,'.archive-transfer-pending'))&&
      existsSync(path.join(__dirname,'opening/index.html'))&&existsSync(path.join(__dirname,'opening/film.mp4'))){
    try{
      createWindow(true);
      opening=startDesktopOpening({electron:require('electron'),window,log:diagnostic,
        page:require('node:url').pathToFileURL(path.join(__dirname,'opening/index.html')).href});
      window.show();
    }catch{opening?.dismiss('unavailable');diagnostic('opening-unavailable');}
  }
  ready=await ready;
  let url=new URL(ready.url),health=new URL(ready.healthUrl);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||health.origin!==url.origin)throw Error('PORTABLE_ORIGIN');
  trialOrigin=url.origin;
  smokeResult.ipcTicketReceived=!!url.hash;smokeResult.nodePid=child.pid;smokeResult.originHost=url.hostname;smokeResult.port=Number(url.port);
  if(process.argv.includes('--headless-check')){
    const response=await fetch(health);if(!response.ok)throw Error('PORTABLE_HEALTH');
    await closeHost();quitting=true;app.quit();return;
  }
  function createWindow(withOpening){
    windowSize={width:1280,height:860,minWidth:800,minHeight:600};
    if(process.env.RPH_WINDOW_SIZE!==undefined){
      const size=/^([1-9]\d*)x([1-9]\d*)$/.exec(process.env.RPH_WINDOW_SIZE);
      if(!size)throw Error('PORTABLE_WINDOW_SIZE');
      windowSize={width:Number(size[1]),height:Number(size[2]),useContentSize:true};
    }
    const themeFile=path.join(dataRoot,'shell-theme.json');
    let backgroundColor='#f3f6fa';
    if(existsSync(themeFile)){
      try{const saved=JSON.parse(readFileSync(themeFile,'utf8'));if(/^#[0-9a-f]{6}$/i.test(saved?.backgroundColor||''))backgroundColor=saved.backgroundColor;}
      catch{diagnostic('theme-unreadable');}
    }
    window=new BrowserWindow({...windowSize,title:'Roleplay Harness 0.2',show:false,backgroundColor,
      webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,webviewTag:true,
        ...(withOpening&&{additionalArguments:['--rph-opening']}),
        preload:path.join(__dirname,'product/packages/desktop-release/author-panel-runtime/primary-preload.cjs')}});
    window.on('close',event=>{if(quitting)return;event.preventDefault();app.quit();});
    if(!withOpening)window.once('ready-to-show',()=>{if(!smoke&&!process.argv.includes('--ui-check'))window.show();});
    ipcMain.on('rph:shell-theme',(event,color)=>{
      if(event.sender!==window.webContents||!/^#[0-9a-f]{6}$/i.test(color||''))return;
      window.setBackgroundColor(color);
      try{
        const entry=lstatSync(themeFile,{throwIfNoEntry:false});
        if(entry&&(!entry.isFile()||entry.nlink!==1)){diagnostic('theme-unwritable');return;}
        writeFileSync(themeFile,JSON.stringify({backgroundColor:color}));
      }catch{diagnostic('theme-unwritable');}
    });
  }
  if(!window)createWindow(false);
  opening?.bind(url.origin);
  authorPanels=attachAuthorPanelRuntime({window,electron:require('electron'),origin:url.origin});
  diagnostic('window-created',{visible:window.isVisible(),windowSizeEnv:process.env.RPH_WINDOW_SIZE,requestedSize:[windowSize.width,windowSize.height],size:window.getSize(),contentSize:window.getContentSize()});
  window.webContents.on('console-message',(_event,details)=>{
    if(details?.level==='error'||details===3)diagnostic('renderer-error',{code:errorCode({message:details?.message})});
  });
  window.webContents.on('render-process-gone',(_event,details)=>diagnostic('renderer-gone',{exitCode:details.exitCode}));
  window.webContents.on('did-fail-load',(_event,code)=>diagnostic('page-load-failed',{code}));
  window.webContents.on('did-finish-load',()=>{
    const pathname=new URL(window.webContents.getURL()).pathname;
    diagnostic('did-finish-load',{page:pathname==='/rph-0.2'?'client':'connect',visible:window.isVisible()});
    if(pathname==='/rph-0.2')void window.webContents.executeJavaScript("(async()=>{const until=Date.now()+10000;while(Date.now()<until){const clients=performance.getEntriesByType('resource').filter(r=>new URL(r.name).pathname.endsWith('/client.js'));const nav=['play','memory','works','settings'].filter(id=>{const node=document.querySelector('.nav-btn[data-nav='+id+']');return node&&!node.hidden&&getComputedStyle(node).display!=='none'&&node.getClientRects().length>0;});if(nav.length===4)return {clientBytes:Math.max(0,...clients.map(r=>r.decodedBodySize)),nav};await new Promise(r=>setTimeout(r,50));}return {clientBytes:0,nav:[]};})()",true)
      .then(state=>diagnostic('client-ready',{visible:window.isVisible(),clientBytes:state.clientBytes,nav:state.nav}),error=>diagnostic('client-check-failed',{code:errorCode(error)}));
  });
  if(smoke){
    window.webContents.on('console-message',(_event,details)=>{if(details?.level==='error'||details===3)smokeResult.consoleErrors++;});
    window.webContents.debugger.attach('1.3');
    window.webContents.debugger.on('message',(_event,method)=>{if(method==='Runtime.exceptionThrown')smokeResult.pageErrors++;});
    runtimeReady=window.webContents.debugger.sendCommand('Runtime.enable');
  }
  window.webContents.setWindowOpenHandler(({url:target})=>{
    const opened=new URL(target);
    if(opened.href==='https://qm.qq.com/q/E97pHMS4nK'){void require('electron').shell.openExternal(opened.href);return {action:'deny'};}
    if(defaults.tavernProductRelative&&opened.origin===url.origin&&opened.pathname==='/desktop02-tavern')return {action:'allow',overrideBrowserWindowOptions:{parent:window,width:1200,height:820,title:'Tavern',webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}}};
    return {action:'deny'};
  });
  window.webContents.on('did-create-window',guest=>{
    diagnostic('tavern-window-opened');
    guest.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    guest.webContents.on('did-finish-load',()=>diagnostic('tavern-loaded'));
    guest.on('closed',()=>diagnostic('tavern-window-closed',{clientVisible:!window.isDestroyed()&&window.isVisible()}));
  });
  if(!smoke)trackPlayDocument(window.webContents,()=>url.origin);
  if(interactive){
    candidates=attachCandidateMain({window,child,ipcMain,BrowserWindow,page:()=>playDocument,current:currentPlayDocument,
      available:()=>!checkingExit&&!closing&&!quitting&&!maintenance?.active,
      confirmation:()=>{
        const base=path.join(__dirname,'product/packages/desktop-release/author-panel-runtime');
        return {preload:path.join(base,'candidate-confirm-preload.cjs'),partition:'candidate-'+require('node:crypto').randomUUID(),
          url:require('node:url').pathToFileURL(path.join(base,'candidate-confirm.html')).href};
      }});
  }
  window.webContents.on('will-navigate',(event,target)=>{if(checkingExit||new URL(target).origin!==url.origin)event.preventDefault();});
  const loaded=window.loadURL(ready.url);if(smoke)await runtimeReady;
  await loaded;ready=undefined;
  if(!normalLifecycle&&!smoke&&defaults.nativeRuntimeAssets!=='supervised'&&require('electron').Menu){
    maintenance=desktopMaintenance({electron:require('electron'),window,child,dataRoot,
      available:()=>!checkingExit&&!closing&&!quitting,
      detach:async()=>{opening?.dismiss('maintenance');candidates?.invalidate();trialOrigin=undefined;closeAllTrialDrivers();await authorPanels.dispose();authorPanels=undefined;},
      reconnect:next=>{
        url=next;trialOrigin=url.origin;
        authorPanels=attachAuthorPanelRuntime({window,electron:require('electron'),origin:url.origin});
      }});
  }
  if(smoke){
    const deadline=Date.now()+30000;let page;
    while(Date.now()<deadline){
      if(new URL(window.webContents.getURL()).pathname==='/rph-0.2'){
        page=await window.webContents.executeJavaScript("(()=>{const text=document.body?.innerText||'';const clients=performance.getEntriesByType('resource').filter(r=>new URL(r.name).pathname.endsWith('/client.js'));return {textLength:text.length,forbiddenCount:(text.match(/rp[-_ ]?hub/ig)||[]).length,clientLoaded:clients.some(r=>r.responseEnd>0&&r.decodedBodySize>0),clientBytes:Math.max(0,...clients.map(r=>r.decodedBodySize)),rootChildCount:document.getElementById('root')?.childElementCount??document.body?.childElementCount};})()",true);
        if(page.clientLoaded&&page.textLength>10)break;
      }
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    Object.assign(smokeResult,page||{});
    if(!page?.clientLoaded||!page.textLength||page.forbiddenCount||smokeResult.consoleErrors||smokeResult.pageErrors)throw Error('PORTABLE_SMOKE_PAGE');
    if(process.argv.includes('--ui-check')){
      smokeResult.ui=await window.webContents.executeJavaScript("(async()=>{"+
        "const wait=async test=>{const until=Date.now()+10000;while(Date.now()<until){const value=test();if(value)return value;await new Promise(r=>setTimeout(r,50));}throw Error('PORTABLE_UI_MARKER');};"+
        "const visible=node=>!!node&&!node.hidden&&getComputedStyle(node).display!=='none'&&node.getClientRects().length>0;"+
        "const nav=Array.from(document.querySelectorAll('.nav-btn[data-nav]')).filter(visible).map(node=>({id:node.dataset.nav,label:node.innerText.trim()}));"+
        "if(!['memory','settings','works','play'].every(id=>nav.some(row=>row.id===id)))throw Error('PORTABLE_UI_NAV');"+
        "document.querySelector('.nav-btn[data-nav=memory]').click();await wait(()=>visible(document.querySelector('#view-memory')));"+
        "await wait(()=>document.querySelector('#view-memory img')||document.querySelector('#view-memory .memory-card'));"+
        "const memory={visible:true,illustrations:document.querySelectorAll('#view-memory img').length,hasCurrentSessionNotice: /会话|还没有打开作品/.test(document.querySelector('#view-memory').innerText)};"+
        "document.querySelector('.nav-btn[data-nav=settings]').click();document.querySelector('[data-action=select-settings-page][data-page=models]').click();"+
        "await wait(()=>visible(document.querySelector('#view-settings')));await wait(()=>document.querySelector('#view-settings input[type=password]'));"+
        "const settings={visible:true,temporaryKeyInput:!!document.querySelector('#view-settings input[type=password]'),unconfigured: /未配置|未填写|未提供|密钥/.test(document.querySelector('#view-settings').innerText)};"+
        "document.querySelector('.nav-btn[data-nav=play]').click();return {nav,memory,settings};})()",true);
      if(!smokeResult.ui.memory.hasCurrentSessionNotice||!smokeResult.ui.settings.unconfigured)throw Error('PORTABLE_UI_STATE');
    }
    if(defaults.nativeRuntimeAssets==='supervised'){
      const healthResponse=await fetch(health);if(!healthResponse.ok)throw Error('PORTABLE_HEALTH');
      const state=await healthResponse.json();smokeResult.nativeHealth=state.runtimes;
      smokeResult.nativeGateways=await window.webContents.executeJavaScript("(async()=>{const result={};for(const id of ['st','dsh']){const response=await fetch('/gw/'+id+'/',{credentials:'same-origin'});result[id]={status:response.status,bytes:(await response.text()).length};}return result;})()",true);
      if(state.runtimes?.sillytavern!=='ready'||smokeResult.nativeGateways.st.status!==200||!smokeResult.nativeGateways.st.bytes)throw Error('PORTABLE_NATIVE_GATEWAY');
      if(defaults.runtimePaths.dsh===false&&(!['disabled','external-port-required'].includes(state.runtimes?.['dsh-tavern'])||smokeResult.nativeGateways.dsh.status===200))throw Error('PORTABLE_NATIVE_DISABLED');
    }
    await closeHost();smokeResult.hostClosed=true;smokeResult.ok=true;writeSmoke();quitting=true;app.quit();
  }
}).catch(async error=>{
  opening?.dismiss('startup-error');
  diagnostic('main-failed',{code:errorCode(error)});
  if(childClosed&&!hostReady&&!normalLifecycle&&!lifecycleModule&&!defaults.managedLifecycle)return finishFailedStart(errorCode(error),error.reportedFailure);
  if(smoke){
    smokeResult.failure='PORTABLE_SMOKE_FAILED';
    try{await closeHost();smokeResult.hostClosed=true;writeSmoke();quitting=true;app.exit(1);}catch{try{writeSmoke();}catch{}process.exitCode=1;}
    return;
  }
  dialog.showErrorBox('Roleplay Harness 启动失败','未能连接本地服务。请检查程序文件是否完整，以及数据目录是否可写：\n'+dataRoot);
  try{await closeHost();quitting=true;app.exit(1);}catch{dialog.showErrorBox('宿主未关闭','请保留本程序并核对宿主排空状态。');}
});
`;
const LAUNCHER = String.raw`'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {spawn}=require('node:child_process');
const index=process.argv.indexOf('--data-root');
const config=JSON.parse(fs.readFileSync(path.join(__dirname,'portable.json'),'utf8'));
const supplied=index<0?(config.dataRootRelative&&path.resolve(__dirname,config.dataRootRelative)):process.argv[index+1];
${portableRoots}
try{
  const program=path.resolve(__dirname,'../..');
  const root=portableRoots(path,fs.lstatSync,program,supplied,process.env.RPH_PORTABLE_TEST_E_ONLY==='1');
  const temp=path.join(root,'tmp');
  if(fs.existsSync(temp)&&(fs.lstatSync(temp).isSymbolicLink()||fs.realpathSync(temp).toLowerCase()!==temp.toLowerCase()))throw Error('PORTABLE_DATA_ROOT');
  fs.mkdirSync(temp,{recursive:true});
  const env={...process.env,TEMP:temp,TMP:temp,APPDATA:path.join(root,'electron-profile'),LOCALAPPDATA:path.join(root,'electron-local')};
  for(const directory of [env.APPDATA,env.LOCALAPPDATA]){
    if(fs.existsSync(directory)&&(fs.lstatSync(directory).isSymbolicLink()||fs.realpathSync(directory).toLowerCase()!==directory.toLowerCase()))throw Error('PORTABLE_DATA_ROOT');
    fs.mkdirSync(directory,{recursive:true});
  }
  delete env.ELECTRON_RUN_AS_NODE;delete env.NODE_OPTIONS;delete env.NODE_PATH;
  ${desktopDiagnostics}
  const {directory:logs}=desktopDiagnostics(fs,path,root,process.pid);
  const hidden=process.argv.includes('--smoke-check')||process.argv.includes('--headless-check');
  // Do not persist Chromium output; it may include untrusted page messages or URLs.
  const child=spawn(path.join(program,'electron.exe'),[__dirname,...process.argv.slice(2),'--data-root',root],{env,cwd:program,...(hidden?{windowsHide:true}:{}),stdio:['ignore','ignore','ignore']});
  child.once('error',()=>{console.error('PORTABLE_LAUNCH_FAILED');process.exitCode=1;});
  child.once('exit',(code,signal)=>{
    if(code===0){process.exitCode=0;return;}
    // cmd.exe 的 if errorlevel 1 无法识别带符号的 NTSTATUS。保留原码供诊断。
    const status=code==null?signal:'0x'+(code>>>0).toString(16).padStart(8,'0');
    let detail='本次日志无法写入。';
    if(logs)try{
      portableRoots(path,fs.lstatSync,program,logs,false);
      const target=path.join(logs,'electron-'+process.pid+'-'+Date.now()+'-stderr.log');
      fs.writeFileSync(target,'PORTABLE_ELECTRON_EXIT '+status+'\n',{flag:'wx'});
      detail='错误日志：'+target;
    }catch{}
    console.error('PORTABLE_ELECTRON_EXIT: 桌面进程异常退出。',status,detail);
    process.exitCode=code>0&&code<=255?code:1;
  });
}catch(error){console.error('PORTABLE_DATA_ROOT: 无法使用数据目录。请将程序与 data 一起移至独立、可写的文件夹。',supplied||'',error.code||error.message);process.exitCode=1;}
`;
const RUNNER = String.raw`import path from 'node:path';
import {lstatSync} from 'node:fs';
import * as fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {startTrustedRph02Bootstrap} from './product/packages/desktop-product/rph-0.2-trusted-bootstrap.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
const index=process.argv.indexOf('--data-root'),dataRoot=index<0?undefined:process.argv[index+1];
${portableRoots}
let active,closing,starting,phase='data-root';
${maintenanceWorker}
${createCandidateWorker}
let maintenance,candidates;
const close=()=>closing??=(async()=>{try{candidates?.retire();await maintenance?.drain();if(starting)active=await starting;await active?.close();}
  finally{if(!active&&process.connected)process.disconnect();}if(process.connected)process.disconnect();})();
process.on('message',message=>{if(message?.type==='desktop02-close')void close().catch(()=>{process.exitCode=1;process.send?.({type:'desktop02-error',code:'PORTABLE_CLOSE_FAILED'});});});
process.once('disconnect',()=>void close().catch(()=>{process.exitCode=1;}));
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>void close().catch(()=>{process.exitCode=1;}));
async function start(){
  const program=path.resolve(root,'../..');
  portableRoots(path,lstatSync,program,dataRoot,process.env.RPH_PORTABLE_TEST_E_ONLY==='1');
  const settings=JSON.parse(await fs.readFile(path.join(root,'portable.json'),'utf8'));
  if(closing)return;
  if(process.versions.electron||process.version!==settings.nodeVersion)throw Error('PORTABLE_STANDARD_NODE');
  const temp=path.join(dataRoot,'tmp');
  phase='temporary-path';
  try{const stat=await fs.lstat(temp);if(stat.isSymbolicLink()||(await fs.realpath(temp)).toLowerCase()!==path.resolve(temp).toLowerCase())throw Error('PORTABLE_DATA_ROOT');}catch(error){if(error.code!=='ENOENT')throw error;}
  await fs.mkdir(temp,{recursive:true});process.env.TEMP=process.env.TMP=temp;
  const headlessCheck=process.argv.includes('--headless-check');
  if(!headlessCheck&&!process.send)throw Error('PORTABLE_IPC_REQUIRED');
  if(closing||(!headlessCheck&&!process.connected))return;
  phase='bootstrap';
  const runtimePaths=Object.fromEntries(Object.entries(settings.runtimePaths||{st:'runtime/st'}).filter(([,value])=>value!==false).map(([key,value])=>[key,path.join(root,value)]));
  if(process.argv.includes('--safe-mode')){
    const {prepareSafeMode}=await import('./product/packages/archive-transfer/index.mjs');
    if(closing||(!headlessCheck&&!process.connected))return;
    await prepareSafeMode({dataRoot,force:true});
  }
  candidates=createCandidateWorker({channel:process,current:()=>closing?undefined:active,
    interactive:process.env.RPH_DESKTOP02_CANDIDATE_IPC==='1'&&!headlessCheck});
  const boot=()=>starting=startTrustedRph02Bootstrap({dataRoot,runtimeRoots:{paths:runtimePaths},
    ...candidates.options,stAdoptionPreview:true,lwnPreview:{experiment:'preview',bundled:true},
    portableProgramRoot:program,nodeExecutable:process.execPath,headlessCheck,host:'127.0.0.1',port:0,
    ...(settings.tavernProductRelative?{tavernProductRoot:path.join(root,settings.tavernProductRelative)}:{})});
  if(closing||(!headlessCheck&&!process.connected))return;
  active=await boot();
  if(!headlessCheck&&!settings.managedLifecycle&&settings.nativeRuntimeAssets!=='supervised'){
    const {sessionImportTarget}=await import('./product/packages/archive-transfer/bundle.mjs');
    maintenance=maintenanceWorker({dataRoot,currentTarget:()=>active.maintenanceTarget(),importTarget:sessionImportTarget,stopping:()=>!!closing||!process.connected,
      closePlay:async()=>{candidates.retire();await active.close();active=starting=undefined;},openPlay:async()=>active=await boot(),
      startMaintenance:async options=>(await import('./product/packages/desktop-product/rph-0.2-trusted-bootstrap.mjs')).startArchiveMaintenance02(options),
      send:message=>{if(process.connected)process.send(message);}});
    process.on('message',maintenance.receive);
  }
  phase='handshake';if(closing){await closing;}else
  if(headlessCheck){
    const response=await fetch(active.healthUrl);if(!response.ok)throw Error('PORTABLE_HEALTH');
    console.log(JSON.stringify({ok:true,routes:active.routes,runtimes:active.runtimes}));await close();
  }else if(process.connected)process.send({type:'desktop02-ready',url:active.url,healthUrl:active.healthUrl,routes:active.routes,runtimes:active.runtimes});
}
try{
  await start();
}catch(error){
  const code=/^PORTABLE_[A-Z_]+$/.test(error.message||'')?error.message:(/^[A-Z][A-Z0-9_]+$/.test(error.code||'')?error.code:'PORTABLE_HOST_FAILED');
  process.exitCode=1;if(process.connected)process.send({type:'desktop02-error',code,phase});
  else console.error(code+':'+phase);try{await close();}catch{process.exitCode=1;}
}
`;
const supervisedRunner = () => RUNNER
  .replace("import {startTrustedRph02Bootstrap} from './product/packages/desktop-product/rph-0.2-trusted-bootstrap.mjs';",
    "import {startSupervisedRph02Bootstrap} from './product/packages/desktop-product/rph-0.2-native-runtime-supervisor.mjs';\nimport {createHash} from 'node:crypto';")
  .replace("phase='bootstrap';", "phase='runtime-inventory';\n  await verifyNativeInventory(root,settings);\n  phase='bootstrap';")
  .replace(".filter(([,value])=>value!==false)", "")
  .replace("[key,path.join(root,value)]", "[key,value===false?false:path.join(root,value)]")
  .replace("starting=startTrustedRph02Bootstrap({dataRoot,runtimeRoots:{paths:runtimePaths},", "starting=startSupervisedRph02Bootstrap({dataRoot,runtimePaths,")
  + String.raw`
async function verifyNativeInventory(root,settings){
  const manifest=JSON.parse(await fs.readFile(path.resolve(root,'../../release-02.json'),'utf8'));
  const entries=new Map(manifest.files.map(row=>[row.path,row]));
  for(const [id,relative] of Object.entries(settings.runtimePaths)){
    if(relative===false)continue;
    const nativeRoot=path.join(root,relative),prefix='resources/app/'+relative+'/';
    const expected=new Set(manifest.files.filter(row=>row.path.startsWith(prefix)).map(row=>row.path));
    if(id!=='st')throw Error('PORTABLE_NATIVE_POLICY');
    const fixed='server.js';
    if(!expected.has(prefix+fixed))throw Error('PORTABLE_NATIVE_INVENTORY');
    async function walk(directory){
      if((await fs.realpath(directory)).toLowerCase()!==directory.toLowerCase())throw Error('PORTABLE_NATIVE_PATH');
      for(const name of await fs.readdir(directory)){
        const file=path.join(directory,name),stat=await fs.lstat(file);
        if(stat.isSymbolicLink())throw Error('PORTABLE_NATIVE_PATH');
        if(stat.isDirectory()){await walk(file);continue;}
        const key=prefix+path.relative(nativeRoot,file).replaceAll('\\','/'),entry=entries.get(key);
        if(!stat.isFile()||!expected.delete(key)||stat.size!==entry.size)throw Error('PORTABLE_NATIVE_INVENTORY');
        const bytes=await fs.readFile(file);
        if(createHash('sha256').update(bytes).digest('hex')!==entry.sha256)throw Error('PORTABLE_NATIVE_INVENTORY');
      }
    }
    await walk(nativeRoot);if(expected.size)throw Error('PORTABLE_NATIVE_INVENTORY');
  }
}
`;
const managedRunner = source => "import {createDesktop02HostLifecycle,installDesktop02HostStopProtocol} from './product/packages/desktop-release/desktop02-normal-lifecycle.mjs';\n" + source
  .replace("let active,closing,starting,phase='data-root';", "let active,closing,starting,phase='data-root';\nconst normalLifecycle=process.env.RPH_DESKTOP02_MANAGED_LIFECYCLE==='1'?createDesktop02HostLifecycle():undefined;")
  .replace("process.on('message',message=>", "if(normalLifecycle)installDesktop02HostStopProtocol({closeActive:async()=>{candidates?.retire();if(starting)active=await starting;await active?.close();}});\nprocess.on('message',message=>")
  .replace("if(process.versions.electron", "if(settings.managedLifecycle&&!normalLifecycle)throw Error('PORTABLE_LIFECYCLE_REQUIRED');\n  if(process.versions.electron")
  .replace("nodeExecutable:process.execPath,headlessCheck", "normalLifecycle,nodeExecutable:process.execPath,headlessCheck");
export const renderPortableElectronMain = () => MAIN;
export const renderPortableHostRunner = ({ nativeRuntimeAssets, managedLifecycle }) => {
  const runner = nativeRuntimeAssets === 'supervised' ? supervisedRunner() : RUNNER;
  return managedLifecycle ? managedRunner(runner) : runner;
};

async function verifyPortablePreview(root, client, release) {
  const app = path.join(root, 'resources/app');
  const config = JSON.parse(await fs.readFile(path.join(app, 'portable.json'), 'utf8'));
  // supervised 供应外部 ST port 时，可信宿主不会公告 externalMigration。
  if (!['none', 'required'].includes(config.nativeRuntimeAssets))
    throw fail('PREVIEW_HOST', '内测迁移要求内置 ST/AT 宿主，不能使用外部接管模式');
  const runner = await fs.readFile(path.join(app, 'host-runner.mjs'), 'utf8');
  if (runner !== renderPortableHostRunner(config))
    throw fail('PREVIEW_HOST', '便携版启动器与本批可信宿主入口不匹配');
  return verifyPreviewPayload(root, client, { portable: true, release });
}

function outputPath(value, name, drive = '[A-Z]') {
  if (typeof value !== 'string' || !new RegExp('^' + drive + ':[\\\\/]', 'i').test(value) || /[\r\n\0]/.test(value))
    throw fail('PORTABLE_PATH', `${name}须为允许盘符下的本地绝对路径`);
  const target = path.resolve(value);
  if (!new RegExp('^' + drive + ':[\\\\/]', 'i').test(target) || target === path.parse(target).root) throw fail('PORTABLE_PATH', `${name}不得是盘根或越界`);
  return target;
}
async function realParent(target) {
  let current = target;
  while (true) {
    try { const stat = await fs.lstat(current); if (stat.isSymbolicLink()) throw fail('PORTABLE_LINK', '路径不能穿过链接'); break; }
    catch (error) { if (error.code !== 'ENOENT' || path.dirname(current) === current) throw error; current = path.dirname(current); }
  }
  const actual = await fs.realpath(current);
  if (actual.toLowerCase() !== current.toLowerCase()) throw fail('PORTABLE_LINK', '路径祖先重解析至其它位置');
}

export async function readDesktopOpening(openingMediaDir, sourceRoot, release) {
  if (openingMediaDir === undefined) return;
  if (typeof openingMediaDir !== 'string' || !path.isAbsolute(openingMediaDir))
    throw fail('PORTABLE_OPENING_INPUT', '开屏素材须指定绝对目录');
  const film = path.resolve(openingMediaDir, 'RPH-Hello-World-B-1080p.mp4');
  const template = 'packages/client/runtime-shell/startup-film.html';
  await realParent(film);
  const stat = await fs.lstat(film);
  if (!stat.isFile() || !stat.size || stat.size > 512 * 1024 * 1024) throw fail('PORTABLE_OPENING_INPUT', '开屏影片无效');
  release?.checkNames([template]);
  const html = release ? release.sourceOverrides.get(template) : await fs.readFile(path.join(sourceRoot, template));
  if (!html?.length) throw fail('PORTABLE_OPENING_INPUT', '没有同版开屏模板');
  return { html, film: await fs.readFile(film) };
}
async function inventory(root, { electron = false } = {}) {
  const list = [], walk = async (directory, prefix = '') => {
    for (const entry of (await fs.readdir(directory)).sort()) {
      const name = prefix + entry, target = path.join(directory, entry), stat = await fs.lstat(target);
      if (forbiddenName.test(name) || /(?:^|\/)(?:\.git|\.local|home|user-data|credentials)(?:\/|$)/i.test(name)) throw fail('PORTABLE_EXCLUDED', '资产中包含禁止目录或旧产品内容');
      if (stat.isSymbolicLink()) throw fail('PORTABLE_LINK', '输入资产不得含符号链接');
      if (electron && name === 'resources/default_app.asar') continue;
      if (electron && /^resources\/(?:app(?:\/|$)|app\.asar(?:\.|$))/i.test(name)) throw fail('PORTABLE_ELECTRON_NOT_PURE', '须供应纯Electron分发，不接受旧桌面应用');
      if (stat.isDirectory()) await walk(target, name + '/');
      else if (stat.isFile()) list.push({ path: name, absolute: target, size: stat.size });
      else throw fail('PORTABLE_SPECIAL_FILE', '输入不得含特殊文件');
    }
  };
  await realParent(root); await walk(root); return list;
}
async function copyFiles(files, root) {
  for (const file of files) { const target = path.join(root, file.path); await fs.mkdir(path.dirname(target), { recursive: true });
    if (file.transformedBytes) await fs.writeFile(target, file.transformedBytes, { flag: 'wx' });
    else await fs.copyFile(file.absolute, target, fs.constants.COPYFILE_EXCL); }
}
/** Explicit fixed selection; no-input callers retain their existing inventory. */
export async function selectStReleaseInventory(files, selection, { stRoot, dataRoot } = {}) {
  if (selection === undefined) return { files, receipt: null };
  const invalid = message => fail('PORTABLE_SELECTION_AUDIT', message);
  if (!selection || Object.keys(selection).some(key => !['format', 'scope', 'entries'].includes(key)) || selection.format !== 'st-release-selection-02/v1' ||
    !selection.scope || Object.keys(selection.scope).some(key => !['entry', 'entrySha256', 'extensionFiles'].includes(key)) ||
    selection.scope.entry !== 'server.js' || !/^[a-f\d]{64}$/.test(selection.scope.entrySha256 ?? '') ||
    !Array.isArray(selection.scope.extensionFiles) || !selection.scope.extensionFiles.length || !Array.isArray(selection.entries) || !selection.entries.length)
    throw invalid('须显式固定启动/扩展库存及精确不复制条目');
  try { await fs.lstat(dataRoot); throw invalid('新库存选择只适用于尚未存在的新隔离数据根'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const byPath = new Map(files.map(file => [file.path, file]));
  const verifyBytes = async (entry, reason) => {
    const file = byPath.get(entry.path);
    if (!safeRelative(entry.path) || !file || !/^[a-f\d]{64}$/.test(entry.sha256 ?? '') || !Number.isSafeInteger(entry.size) || entry.size < 0 || file.size !== entry.size ||
      hash(await fs.readFile(file.absolute)) !== entry.sha256) throw invalid(reason);
    return file;
  };
  const server = byPath.get('server.js');
  if (!server || hash(await fs.readFile(server.absolute)) !== selection.scope.entrySha256) throw invalid('固定Node启动入口改变');
  const extensionPaths = new Set();
  for (const entry of selection.scope.extensionFiles) {
    if (!entry || Object.keys(entry).some(key => !['path', 'size', 'sha256'].includes(key)) || !entry.path?.startsWith('public/scripts/extensions/') || extensionPaths.has(entry.path)) throw invalid('扩展库存路径重复或越界');
    await verifyBytes(entry, '固定扩展库存字节改变或缺件'); extensionPaths.add(entry.path);
  }
  if (files.some(file => file.path.startsWith('public/scripts/extensions/') && !extensionPaths.has(file.path)) || files.some(file => file.path.startsWith('plugins/'))) throw invalid('存在未经固定清单核准的扩展或插件');
  const omitted = new Map();
  for (const entry of selection.entries) {
    if (!entry || Object.keys(entry).some(key => !['path', 'size', 'sha256', 'reason'].includes(key)) || typeof entry.reason !== 'string' || !entry.reason.trim() || omitted.has(entry.path)) throw invalid('不复制条目须精确完整且有理由，不得重复');
    const name = entry.path ?? '';
    const development = /^node_modules\//.test(name) && (/(?:\.d\.[cm]?ts|\.md|\.sublime-workspace)$/i.test(name) || /(?:\/\.nyc_output\/|\/coverage\/|\.test\.[cm]?[jt]s$)/.test(name) || /\.map$/.test(name));
    const fixedAssets = /^node_modules\/(?:sillytavern-transformers\/dist\/transformers(?:\.min)?\.js|onnxruntime-web\/dist\/ort-wasm(?:-simd)?(?:-threaded)?\.wasm|archiver-utils\/node_modules\/glob\/dist\/esm\/bin\.mjs)$/.test(name);
    if ((!development && !fixedAssets) || /(?:^|\/)(?:license|notice|copying|copyright)(?:[.-]|$)/i.test(name)) throw invalid('不得不复制许可、运行主库或任意新资产');
    await verifyBytes(entry, '不复制条目未命中原批准字节/库存'); omitted.set(name, entry);
  }
  // Reasons are persisted externally, not injected into the product bundle.
  const reasons = Buffer.from(selection.entries.map(entry => entry.reason).join('\n'));
  const reasonCheck = await verifyRelease02({ bundles: [path.join(stRoot, 'selection-reasons.txt')], fs: {
    lstat: async () => ({ isSymbolicLink: () => false, isDirectory: () => false, isFile: () => true, size: reasons.length }), readFile: async () => reasons,
  } });
  if (!reasonCheck.ok) throw invalid('库存理由中包含敏感字面量');
  return { files: files.filter(file => !omitted.has(file.path)), receipt: { format: selection.format, scope: selection.scope,
    omitted: [...omitted.values()], includedFiles: files.length - omitted.size, originalFilesModified: false, freshDataRootRequired: true } };
}
export function transformStBasicAuth(bytes, audit) {
  if (!audit || audit.runtime !== 'st' || audit.path !== 'default/config.yaml' || audit.rule !== 'st-basic-auth-empty' ||
    !/^[a-f\d]{64}$/.test(audit.sha256 ?? '') || !audit.reason?.trim() || hash(bytes) !== audit.sha256)
    throw fail('PORTABLE_TRANSFORM_AUDIT', '净化须绑定已批准上游字节与精确规则');
  const source = bytes.toString('utf8');
  if (!Buffer.from(source).equals(bytes)) throw fail('PORTABLE_TRANSFORM_AUDIT', '配置须为可逐字保留的UTF8');
  const block = /^basicAuthUser:([^\S\r\n]*)(\r?\n)((?:[ \t]+[^\r\n]*(?:\r?\n|$))*)/m.exec(source);
  if (!block) throw fail('PORTABLE_TRANSFORM_AUDIT', '未找到唯一认证配置块');
  const changes = [];
  const body = block[3].replace(/^([ \t]+)(username|password):[ \t]*([^\r\n]*)(\r?\n|$)/gm, (line, indent, field, value, newline) => {
    if (value !== (field === 'username' ? '"user"' : '"password"') || changes.some(row => row.field === field)) throw fail('PORTABLE_TRANSFORM_AUDIT', '只净化已批准示例，不接受真实凭据');
    const next = indent + field + ': ""' + newline; changes.push({ field, before: line.trimEnd(), after: next.trimEnd() }); return next;
  });
  if (changes.length !== 2 || changes[0].field !== 'username' || changes[1].field !== 'password') throw fail('PORTABLE_TRANSFORM_AUDIT', '净化须精确两字段');
  const transformedBytes = Buffer.from(source.slice(0, block.index) + 'basicAuthUser:' + block[1] + block[2] + body + source.slice(block.index + block[0].length));
  return { transformedBytes, receipt: { ...audit, outputSha256: hash(transformedBytes), diff: changes.map(row => '-' + row.before + '\n+' + row.after).join('\n') } };
}
async function nodeInventory(root, binary) {
  const list = [];
  for (const relative of binary ? ['LICENSE'] : ['node.exe', 'bin/node.exe', 'LICENSE']) {
    const absolute = path.join(root, relative);
    try {
      await realParent(absolute); const stat = await fs.lstat(absolute);
      if (!stat.isFile() || stat.isSymbolicLink()) throw fail('PORTABLE_LINK', 'Node运行文件须为普通文件');
      list.push({ path: relative.endsWith('node.exe') ? 'node.exe' : relative, absolute, size: stat.size });
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  if (binary) {
    await realParent(binary); const stat = await fs.lstat(binary);
    if (!stat.isFile() || stat.isSymbolicLink()) throw fail('PORTABLE_LINK', '显式Node二进制须为普通文件');
    list.push({ path: 'node.exe', absolute: binary, size: stat.size });
  }
  if (list.filter(file => file.path === 'node.exe').length !== 1) throw fail('PORTABLE_MISSING_ASSET', 'Node目录须且仅供应一个node.exe');
  return list;
}
async function probeNode(executable, parent) {
  const env = { ...process.env, TEMP: parent, TMP: parent }; delete env.ELECTRON_RUN_AS_NODE; delete env.NODE_OPTIONS; delete env.NODE_PATH;
  const { stdout } = await promisify(execFile)(executable, ['-p', 'JSON.stringify({version:process.version,electron:!!process.versions.electron})'], { env, windowsHide: true });
  return JSON.parse(stdout);
}
export async function probePortableNodeWrite(executable, parent) {
  const target = path.join(parent, 'portable-node-probe-' + randomUUID());
  if (!inside(parent, target) || !/^[a-z]:[\\/]/i.test(target) || process.env.RPH_PORTABLE_TEST_E_ONLY === '1' && !/^E:/i.test(target))
    throw fail('PORTABLE_PATH', 'Node 可写预检须在允许的数据盘内');
  const env = { ...process.env, TEMP: parent, TMP: parent }; delete env.ELECTRON_RUN_AS_NODE; delete env.NODE_OPTIONS; delete env.NODE_PATH;
  const script = "const fs=require('node:fs');const target=process.argv[1];try{fs.mkdirSync(target);fs.rmdirSync(target);console.log(JSON.stringify({ok:true}));}catch(error){console.log(JSON.stringify({ok:false,code:error.code}));process.exitCode=1;}";
  try {
    const { stdout } = await promisify(execFile)(executable, ['-e', script, target], { env, cwd: parent, windowsHide: true, timeout: 10000 });
    if (JSON.parse(stdout).ok !== true) throw Error('invalid probe response');
  } catch (error) {
    let code = error.code;
    try { code = JSON.parse(error.stdout).code ?? code; } catch { /* No raw stdout/path is exposed. */ }
    throw Object.assign(fail('PORTABLE_NODE_WRITE', '随包标准 Node 无法在数据目录创建/排空临时目录，拒绝组装'), { causeCode: String(code ?? 'PROBE_FAILED') });
  }
}
export async function isolatedReleaseVerifier(options) {
  const entry = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), 'verify-02-release-compliance.mjs')).href;
  const script = "const {verifyRelease02}=await import(process.argv[1]);const result=await verifyRelease02(JSON.parse(process.argv[2]));console.log(JSON.stringify(result));";
  const { stdout } = await promisify(execFile)(process.execPath, ['--expose-gc', '--max-old-space-size=1536', '--input-type=module', '-e', script, entry, JSON.stringify(options)], {
    windowsHide: true, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, NODE_OPTIONS: '' },
  });
  return JSON.parse(stdout);
}

export async function assemble02ElectronPortable(options = {}, dependencies = {}) {
  let refreshRoot, failure;
  const clearRefreshRoot = async () => {
    if (!refreshRoot) return;
    const actual = await fs.realpath(refreshRoot);
    if (actual.toLowerCase() !== path.resolve(refreshRoot).toLowerCase() || !path.basename(actual).startsWith('.resource-refresh-'))
      throw fail('PORTABLE_LINK', '刷新 staging 清理目标发生漂移');
    // 本次 mkdtemp 目录仅由已拒绝 .git 和链接的发行库存创建。
    await fs.rm(actual, { recursive: true }); refreshRoot = undefined;
  };
  try {
    return await assemblePortable(options, { ...dependencies, recordRefreshRoot: root => { refreshRoot = root; }, clearRefreshRoot });
  } catch (error) {
    failure = error; throw error;
  } finally {
    if (refreshRoot) {
      try {
        await clearRefreshRoot();
      } catch (error) {
        if (!failure) throw error;
        if (Object.isExtensible(failure)) failure.cleanupError = error;
        else throw new AggregateError([failure, error], failure.message, { cause: failure });
      }
    }
  }
}

async function assemblePortable({ sourceCandidate, outputDir, electronDist, nodeDist, nodeBinary, stRuntime, dshRuntime,
  sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), dependencyRoot,
  dataRoot, release, openingMediaDir, nativeRuntimeAssets = 'required', auditedDynamicImports = [], auditedVendorBuildPaths = [], auditedAssetTransforms = [],
  stInventorySelection, auditedStaticPaths = [], auditedPublicProtocolDefaults = [], installation, managedLifecycle = false, normalQuit = false } = {}, { nodeProbe = probeNode, nodeWriteProbe = probePortableNodeWrite, verifier = isolatedReleaseVerifier, installationRunCommand, recordRefreshRoot, clearRefreshRoot } = {}) {
  if (typeof managedLifecycle !== 'boolean' || typeof normalQuit !== 'boolean' || normalQuit && !managedLifecycle) throw fail('PORTABLE_INPUT', 'normalQuit仅用于显式managedLifecycle原owner。');
  outputDir = outputPath(outputDir, 'outputDir');
  dataRoot = outputPath(dataRoot ?? path.join(path.dirname(outputDir), 'data'), 'dataRoot', process.env.RPH_PORTABLE_TEST_E_ONLY === '1' ? 'E' : '[A-Z]');
  if (!['required', 'none', 'supervised'].includes(nativeRuntimeAssets) || nativeRuntimeAssets === 'none' && (stRuntime !== undefined || dshRuntime !== undefined))
    throw fail('PORTABLE_INPUT', 'nativeRuntimeAssets须显式required/none/supervised，none不得附带原生资产');
  if (dshRuntime !== undefined) throw fail('PORTABLE_NATIVE_POLICY', '0.2不纳入第三方DSH独立运行时资产');
  if (!Array.isArray(auditedStaticPaths) || !Array.isArray(auditedPublicProtocolDefaults) || nativeRuntimeAssets === 'none' && (stInventorySelection !== undefined || auditedStaticPaths.length || auditedPublicProtocolDefaults.length))
    throw fail('PORTABLE_INPUT', 'ST审核输入须为显式数组且只用于ST资产模式');
  const nativeInputs = nativeRuntimeAssets !== 'none' ? { stRuntime } : {};
  const inputs = { sourceCandidate, electronDist, nodeDist, ...nativeInputs };
  // The brand folder is an input boundary, never an inventory to walk or copy.
  for (const [name, value] of Object.entries({ ...inputs, ...(openingMediaDir !== undefined && { openingMediaDir }) })) {
    if (typeof value !== 'string' || !path.isAbsolute(value)) throw fail('PORTABLE_INPUT', `${name}须为明确绝对目录`);
    const root = path.resolve(value); await realParent(root);
    if (!(await fs.lstat(root)).isDirectory()) throw fail('PORTABLE_INPUT', `${name}不是普通目录`);
    if (inside(root, outputDir) || inside(outputDir, root) || inside(root, dataRoot) || inside(dataRoot, root)) throw fail('PORTABLE_OVERLAP', '数据/输出与输入资产不能相互包含');
    if (name !== 'openingMediaDir') inputs[name] = root;
  }
  if (inside(outputDir, dataRoot) || inside(dataRoot, outputDir)) throw fail('PORTABLE_OVERLAP', '数据目录必须在程序目录外');
  await realParent(outputDir); await realParent(dataRoot);
  if (nodeBinary !== undefined) {
    if (typeof nodeBinary !== 'string' || !path.isAbsolute(nodeBinary)) throw fail('PORTABLE_INPUT', 'nodeBinary须为明确绝对文件');
    nodeBinary = path.resolve(nodeBinary);
    if (inside(outputDir, nodeBinary) || inside(dataRoot, nodeBinary)) throw fail('PORTABLE_OVERLAP', 'Node二进制不得位于输出/数据目录');
  }
  try { await fs.lstat(outputDir); throw fail('PORTABLE_OUTPUT_EXISTS', '输出已存在，须使用新tag'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const lists = {};
  for (const [name, root] of Object.entries(inputs)) lists[name] = name === 'nodeDist' ? await nodeInventory(root, nodeBinary) : await inventory(root, { electron: name === 'electronDist' });
  let inventorySelection;
  if (lists.stRuntime) {
    const selected = await selectStReleaseInventory(lists.stRuntime, stInventorySelection, { stRoot: inputs.stRuntime, dataRoot });
    lists.stRuntime = selected.files; inventorySelection = selected.receipt;
    for (const [entries, code] of [[auditedStaticPaths, 'PORTABLE_STATIC_AUDIT'], [auditedPublicProtocolDefaults, 'PORTABLE_PUBLIC_DEFAULT_AUDIT']]) {
      const seen = new Set();
      for (const entry of entries) {
        if (!entry || !safeRelative(entry.path) || seen.has(entry.path) || !lists.stRuntime.some(file => file.path === entry.path)) throw fail(code, '审计须逐项命中保留ST原库存，不接受重复或失效条目');
        seen.add(entry.path);
      }
    }
  }
  const requireFile = (name, relative) => { if (!lists[name].some(file => file.path === relative)) throw fail('PORTABLE_MISSING_ASSET', `${name}缺少固定运行文件`); };
  requireFile('sourceCandidate', BOOTSTRAP); requireFile('sourceCandidate', 'release-02.json');
  for (const name of AUTHOR_PANEL_RESOURCES) requireFile('sourceCandidate', name);
  if (nativeRuntimeAssets === 'supervised') requireFile('sourceCandidate', SUPERVISOR);
  if (managedLifecycle) requireFile('sourceCandidate', 'packages/desktop-release/desktop02-normal-lifecycle.mjs');
  requireFile('electronDist', 'electron.exe'); requireFile('electronDist', 'version'); requireFile('electronDist', 'LICENSE');
  requireFile('nodeDist', 'node.exe'); requireFile('nodeDist', 'LICENSE');
  if (nativeRuntimeAssets !== 'none') {
    requireFile('stRuntime', 'server.js'); requireFile('stRuntime', 'package.json'); requireFile('stRuntime', 'LICENSE');
  }
  if (!Array.isArray(auditedAssetTransforms)) throw fail('PORTABLE_TRANSFORM_AUDIT', '净化审计须为显式数组');
  const transformations = [];
  for (const audit of auditedAssetTransforms) {
    if (Object.keys(audit).some(key => !['runtime', 'path', 'rule', 'sha256', 'reason'].includes(key)) || transformations.some(row => row.runtime === audit.runtime && row.path === audit.path)) throw fail('PORTABLE_TRANSFORM_AUDIT', '净化输入不得扩权或重复');
    const file = lists.stRuntime?.find(row => row.path === audit.path);
    if (!file) throw fail('PORTABLE_TRANSFORM_AUDIT', '净化条目须命中实际资产');
    const result = transformStBasicAuth(await fs.readFile(file.absolute), audit);
    file.transformedBytes = result.transformedBytes; transformations.push(result.receipt);
  }
  const executable = lists.nodeDist.find(file => file.path === 'node.exe').absolute;
  let probeParent = dataRoot;
  while (true) { try { await fs.lstat(probeParent); break; } catch (error) { if (error.code !== 'ENOENT' || path.dirname(probeParent) === probeParent) throw error; probeParent = path.dirname(probeParent); } }
  const node = await nodeProbe(executable, probeParent);
  const version = /^v24\.(\d+)\.(\d+)$/.exec(node.version ?? '');
  if (node.electron || (nodeBinary ? !version || Number(version[1]) < 20 : node.version !== 'v24.21.0'))
    throw fail('PORTABLE_STANDARD_NODE', '默认须标准Node24.21.0；显式nodeBinary可供应标准Node24.20及以上24.x，不能误用Electron EXE');
  await nodeWriteProbe(executable, probeParent);
  let manifestPath = path.join(inputs.sourceCandidate, 'release-02.json'), manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (!manifest.entries?.includes(BOOTSTRAP) || !Array.isArray(manifest.bundles)) throw fail('PORTABLE_BOOTSTRAP_CONTRACT', '源候选入口须登记可信bootstrap与bundle');
  const lwnOnly = manifest.product?.livingWorld === 'lwn/v1';
  const defaultLivingWorks = lwnOnly ? LWN_RELEASE_WORKS : manifest.files?.some(row => row.path === 'packages/desktop-product/rph-0.2-bootstrap-runtimes.mjs')
    ? ['packages/cooperative-rp-runtime/works/harbor-night.json', 'packages/cooperative-rp-runtime/works/orbital-garden.json'] : [];
  for (const name of defaultLivingWorks) if (!manifest.files.some(row => row.path === name) || !lists.sourceCandidate.some(row => row.path === name))
    throw fail('PORTABLE_DEFAULT_WORK_REQUIRED', '默认活世界作品必须纳入原发行库存');
  const sourceFiles = new Map(await Promise.all(lists.sourceCandidate.filter(file => file.path !== 'release-02.json')
    .map(async file => [file.path, await fs.readFile(file.absolute)])));
  if (typeof sourceRoot !== 'string' || !path.isAbsolute(sourceRoot)) throw fail('PORTABLE_INPUT', 'sourceRoot须为明确绝对目录');
  if (dependencyRoot !== undefined && release) throw fail('PORTABLE_INPUT', '库外依赖与冻结提交不能混用');
  const opening = await readDesktopOpening(openingMediaDir, sourceRoot, release);
  const refresh = await refreshRph02CandidateResources({ sourceRoot, files: sourceFiles, lwnOnly, dependencyRoot, sourceOverrides: release?.sourceOverrides });
  release?.checkNames(refresh.files.keys());
  if (refresh.refreshed.size) {
    if (inside(sourceRoot, outputDir) || inside(outputDir, sourceRoot) || inside(sourceRoot, dataRoot) || inside(dataRoot, sourceRoot))
      throw fail('PORTABLE_OVERLAP', '刷新源码根须与程序/数据根分离');
    await realParent(sourceRoot);
    const refreshedFiles = manifest.files.filter(row => refresh.files.has(row.path) && !refresh.refreshed.has(row.path));
    for (const name of refresh.refreshed) if (refresh.files.has(name)) {
      const bytes = refresh.files.get(name); refreshedFiles.push({ path: name, size: bytes.length, sha256: hash(bytes) });
    }
    manifest = { ...manifest, files: refreshedFiles,
      packages: Object.fromEntries(Object.entries(manifest.packages ?? {}).filter(([, name]) => !refresh.refreshed.has(name) || refresh.files.has(name))),
      dependencySupply: refreshedDependencyInventory(manifest.dependencySupply, refresh.dependencySupply, refresh.refreshed) };
    const stage = await fs.mkdtemp(path.join(path.dirname(inputs.sourceCandidate), '.resource-refresh-'));
    recordRefreshRoot(stage);
    for (const [name, bytes] of refresh.files) {
      const target = path.join(stage, name); await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, bytes, { flag: 'wx' });
    }
    manifestPath = path.join(stage, 'release-02.json');
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), { flag: 'wx' });
    inputs.sourceCandidate = stage; lists.sourceCandidate = await inventory(stage);
  }
  const sourceCheck = await verifier({ roots: [inputs.sourceCandidate], bundles: manifest.bundles.map(file => path.join(inputs.sourceCandidate, file)), manifestPath, auditedDynamicImports });
  if (!sourceCheck.ok || sourceCheck.scope !== 'release') throw fail('PORTABLE_SOURCE_GATE', '源候选完整发行门未通过', sourceCheck);
  // 正式组装一律检查。仅注入模拟运行时且没有产品宿主的组件夹具不要求完整玩家端。
  const fullProduct = nodeProbe === probeNode || manifest.playerRuntimeIds !== undefined ||
    manifest.files.some(row => row.path === 'packages/desktop-product/rph-0.2-real-host-adapter.mjs');
  if (fullProduct && nativeRuntimeAssets === 'supervised')
    throw fail('PREVIEW_HOST', '外部 ST 接管时无法公告迁移能力；内测请用 --native-runtime-assets none');
  const client = fullProduct ? await compileReleaseClient('v17', release, dependencyRoot) : null;
  if (client) await verifyPreviewPayload(inputs.sourceCandidate, client, { release });
  // Pure assets are checked before any output is created; default Electron demo is explicitly not an input to the app.
  for (const name of ['electronDist', 'nodeDist', ...Object.keys(nativeInputs)]) {
    for (const file of lists[name]) {
      const vendor = name === 'electronDist' ? 'official-electron' : name === 'nodeDist' ? 'standard-node' : undefined;
      const vendorAssetRoot = name === 'nodeDist' ? path.dirname(file.absolute) : inputs[name];
      const content = file.transformedBytes ? await verifyRelease02({ bundles: [file.absolute], fs: { readFile: async()=>file.transformedBytes, lstat:async()=>({isSymbolicLink:()=>false,isDirectory:()=>false,isFile:()=>true,size:file.transformedBytes.length}) } }) : await verifier({ bundles: [file.absolute], maxFileBytes: 512 * 1024 * 1024, vendorAssetRoot,
        ...(name === 'stRuntime' ? { staticAssetRoot: inputs.stRuntime, auditedStaticPaths: auditedStaticPaths.filter(entry => entry.path === file.path),
          auditedPublicProtocolDefaults: auditedPublicProtocolDefaults.filter(entry => entry.path === file.path) } : {}),
        auditedVendorBuildPaths: auditedVendorBuildPaths.filter(entry => entry.vendor === vendor && entry.path === (name === 'nodeDist' ? path.basename(file.absolute) : file.path)) });
      if (!content.ok) throw fail('PORTABLE_ASSET_GATE', `${name}内容门拒收`, content);
    }
  }
  const marker = outputDir + '.portable-ready.json';
  try { await fs.lstat(marker); throw fail('PORTABLE_OUTPUT_EXISTS', '同tag已存在发布标记'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await fs.mkdir(path.dirname(outputDir), { recursive: true });
  await realParent(path.dirname(outputDir)); await fs.mkdir(outputDir, { recursive: false });
  const app = path.join(outputDir, 'resources/app'), product = path.join(app, 'product');
  await copyFiles(lists.electronDist, outputDir);
  await copyFiles(lists.sourceCandidate.filter(file => file.path !== 'release-02.json'), product);
  await clearRefreshRoot();
  for (const name of defaultLivingWorks) if (!(await fs.lstat(path.join(product, name))).isFile())
    throw fail('PORTABLE_DEFAULT_WORK_REQUIRED', '默认活世界作品未复制到程序包');
  await copyFiles(lists.nodeDist, path.join(app, 'runtime/node'));
  if (lists.stRuntime) await copyFiles(lists.stRuntime, path.join(app, 'runtime/st'));
  await fs.writeFile(path.join(app, 'package.json'), JSON.stringify({ name: 'roleplay-harness-portable-02', version: '0.2.0', main: 'main.cjs' }, null, 2), { flag: 'wx' });
  const relativeData = path.relative(app, dataRoot);
  const runtimePaths = nativeRuntimeAssets === 'supervised' ? { st: 'runtime/st', dsh: false } : nativeRuntimeAssets === 'required' ? { st: 'runtime/st' } : {};
  const defaults = { dataRootRelative: path.isAbsolute(relativeData) ? null : relativeData.replaceAll('\\', '/'), requiresDataRootFlag: path.isAbsolute(relativeData), nodeVersion: node.version, runtimePaths, nativeRuntimeAssets, ...(managedLifecycle && { managedLifecycle: true, normalQuit }) };
  if (opening) {
    const dir = path.join(app, 'opening');
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, 'index.html'), opening.html, { flag: 'wx' });
    await fs.writeFile(path.join(dir, 'film.mp4'), opening.film, { flag: 'wx' });
    defaults.openingFilm = true;
  }
  await fs.writeFile(path.join(app, 'portable.json'), JSON.stringify(defaults, null, 2), { flag: 'wx' });
  await fs.writeFile(path.join(app, 'main.cjs'), MAIN, { flag: 'wx' }); await fs.writeFile(path.join(app, 'host-runner.mjs'), renderPortableHostRunner(defaults), { flag: 'wx' });
  await fs.writeFile(path.join(app, 'launch.cjs'), LAUNCHER, { flag: 'wx' });
  await fs.writeFile(path.join(outputDir, 'Start-02.cmd'), '@echo off\r\n"%~dp0resources\\app\\runtime\\node\\node.exe" "%~dp0resources\\app\\launch.cjs" %*\r\nif not "%errorlevel%"=="0" (\r\n  if "%~1"=="" pause\r\n  exit /b 1\r\n)\r\n', { flag: 'wx' });
  const finishProduct = async install => {
  const prefix = 'resources/app/product/', relocated = { ...manifest, product: { ...manifest.product, kind: 'portable-electron' },
    entries: ['resources/app/host-runner.mjs'], bundles: ['resources/app/main.cjs', ...manifest.bundles.map(name => prefix + name)],
    components: Object.fromEntries(Object.entries(manifest.components).map(([id, files]) => [id, files.map(name => prefix + name)])),
    packages: Object.fromEntries(Object.entries(manifest.packages ?? {}).map(([id, file]) => [id, id === 'electron' ? 'electron.exe' : prefix + file])) };
  relocated.files = [];
  for (const file of await inventory(outputDir)) { const bytes = await fs.readFile(file.absolute); relocated.files.push({ path: file.path, size: bytes.length, sha256: hash(bytes) }); }
  await fs.writeFile(path.join(outputDir, 'release-02.json'), JSON.stringify(relocated, null, 2), { flag: 'wx' });
  const relocatedAudits = auditedDynamicImports.map(entry => ({ ...entry, path: prefix + entry.path }));
  const relocatedVendorAudits = auditedVendorBuildPaths.map(entry => ({ ...entry, path: entry.vendor === 'standard-node' ? 'resources/app/runtime/node/node.exe' : entry.path }));
  const verification = await verifier({ roots: [outputDir], bundles: relocated.bundles.map(file => path.join(outputDir, file)),
    manifestPath: path.join(outputDir, 'release-02.json'), auditedDynamicImports: relocatedAudits, maxFileBytes: 512 * 1024 * 1024,
    vendorAssetRoot: outputDir, auditedVendorBuildPaths: relocatedVendorAudits,
    ...(lists.stRuntime ? { staticAssetRoot: path.join(app, 'runtime/st'), auditedStaticPaths, auditedPublicProtocolDefaults } : {}) });
  if (!verification.ok || verification.scope !== 'release') throw fail('PORTABLE_FINAL_GATE', '最终整包门拒收，未写可发布标记', verification);
  const preview = client && await verifyPortablePreview(outputDir, client, release);
  if (release) await release.verify(product, manifest.files);
  const installationRegistration = await install?.commit();
  const receipt = { format: 'portable-electron-02@1', productVersion: '0.2.0', nodeVersion: node.version,
    ...(preview && { preview }),
    assetTransforms: transformations, inventorySelection,
    electronVersion: (await fs.readFile(path.join(outputDir, 'version'), 'utf8')).trim(), files: relocated.files.length,
    gate: { ok: true, scope: verification.scope, filesScanned: verification.filesScanned, dynamicImportAudit: verification.dynamicImportAudit, vendorBuildPathAudit: verification.vendorBuildPathAudit,
      staticPathAudit: verification.staticPathAudit, publicProtocolDefaultAudit: verification.publicProtocolDefaultAudit },
    startup: { main: 'resources/app/main.cjs', bootstrap: prefix + (nativeRuntimeAssets === 'supervised' ? SUPERVISOR : BOOTSTRAP), runtimePaths: Object.fromEntries(Object.entries(runtimePaths).map(([id, file]) => [id, file === false ? false : 'resources/app/' + file])), nativeRuntimeAssets, nativePortsSupplied: false },
    data: defaults, installed: false, started: false, ...(installationRegistration && { installationRegistration }),
    ...(managedLifecycle && { lifecycle: { contract: 'desktop02-original-lifecycle@1', required: true, authorityOwner: 'original-launcher', checkpointConnected: false, checkpointRequired: normalQuit } }) };
  await fs.writeFile(marker, JSON.stringify(receipt, null, 2), { flag: 'wx' });
  return { outputDir, dataRoot, marker, receipt, verification };
  };
  return installation ? createDesktop02Installation({ ...installation, installationRoot: outputDir, dataRoot },
    { runCommand: installationRunCommand }).runPrepared(manifest, finishProduct) : finishProduct();
}

export async function runPortableAssemblyCli(argv, dependencies = {}) {
  const options = {}, names = { '--source-candidate': 'sourceCandidate', '--output-dir': 'outputDir', '--electron-dist': 'electronDist',
    '--opening-media-dir': 'openingMediaDir',
    '--node-dist': 'nodeDist', '--node-binary': 'nodeBinary', '--st-runtime': 'stRuntime', '--dsh-runtime': 'dshRuntime', '--source-root': 'sourceRoot', '--data-root': 'dataRoot', '--native-runtime-assets': 'nativeRuntimeAssets' };
  try {
    if (argv[0] === '--verify-portable') {
      const supplied = argv.length === 4 && argv[2] === '--dependency-root' && path.isAbsolute(argv[3]);
      if (!argv[1] || (argv.length !== 2 && !supplied)) throw fail('PORTABLE_ARGUMENT', '请指定便携版目录和可选的绝对供件根');
      const root = await fs.realpath(argv[1]);
      const preview = await verifyPortablePreview(root, await compileReleaseClient('v17', undefined, argv[3]));
      (dependencies.stdout ?? console.log)(JSON.stringify({ ok: true, root, preview, started: false }));
      return 0;
    }
    for (let index = 0; index < argv.length; index += 2) {
      const name = argv[index], value = argv[index + 1];
      if (!value || value.startsWith('--')) throw fail('PORTABLE_ARGUMENT', '组装参数缺值');
      if (['--st-inventory-selection', '--audited-static-paths', '--audited-public-protocol-defaults'].includes(name)) {
        const key = { '--st-inventory-selection': 'stInventorySelection', '--audited-static-paths': 'auditedStaticPaths', '--audited-public-protocol-defaults': 'auditedPublicProtocolDefaults' }[name];
        if (options[key] !== undefined) throw fail('PORTABLE_ARGUMENT', '重复ST审核输入');
        await realParent(path.resolve(value)); const stat = await fs.lstat(value);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw fail('PORTABLE_ARGUMENT', 'ST审核输入须有界普通JSON');
        options[key] = JSON.parse(await fs.readFile(value, 'utf8'));
      } else if (name === '--audited-asset-transforms') {
        if (options.auditedAssetTransforms !== undefined) throw fail('PORTABLE_ARGUMENT', '净化审计参数不得重复');
        options.auditedAssetTransforms = JSON.parse(await fs.readFile(value, 'utf8'));
      } else if (name === '--audited-vendor-build-paths') {
        if (options.auditedVendorBuildPaths !== undefined) throw fail('PORTABLE_ARGUMENT', '供应商审计参数不得重复');
        options.auditedVendorBuildPaths = JSON.parse(await fs.readFile(value, 'utf8'));
      } else if (name === '--audited-dynamic-imports') {
        if (options.auditedDynamicImports !== undefined) throw fail('PORTABLE_ARGUMENT', '动态审计参数不得重复');
        options.auditedDynamicImports = JSON.parse(await fs.readFile(value, 'utf8'));
      }
      else { if (!names[name] || options[names[name]]) throw fail('PORTABLE_ARGUMENT', '未知或重复组装参数'); options[names[name]] = value; }
    }
    const result = await assemble02ElectronPortable(options, dependencies);
    (dependencies.stdout ?? console.log)(JSON.stringify({ ok: true, outputDir: result.outputDir, files: result.receipt.files, started: false })); return 0;
  } catch (error) {
    (dependencies.stderr ?? console.error)(JSON.stringify({ ok: false, code: error.code ?? 'PORTABLE_ASSEMBLY_FAILED', ...(error.causeCode ? { causeCode: error.causeCode } : {}),
      ...(error.code?.startsWith('PREVIEW_') && { message: error.message }),
      ...(error.verification ? { issues: error.verification.issues.map(({ gate, rule, line }) => ({ gate, rule, line })) } : {}) })); return 1;
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await runPortableAssemblyCli(process.argv.slice(2));
