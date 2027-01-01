'use strict';
const {app,BrowserWindow,dialog,ipcMain}=require('electron');
const {fork}=require('node:child_process');
const path=require('node:path');
const fs=require('node:fs');
const desktopDiagnostics=require('./diagnostics.cjs');
const {attachAuthorPanelRuntime}=require('./product/packages/desktop-release/author-panel-runtime/main.cjs');
const dataRoot=path.join(process.env.LOCALAPPDATA,'RoleplayHarness02');
let child,window,ready,closing,authorPanels,maintenance,trials,candidates,origin,opening,cancelStartup,quitting=false;
for(const [key,name] of Object.entries({userData:'electron-profile',sessionData:'electron-session',temp:'tmp',crashDumps:'crashes'})){
  const directory=path.join(dataRoot,name);fs.mkdirSync(directory,{recursive:true});app.setPath(key,directory);
}
const diagnostics=desktopDiagnostics(fs,path,dataRoot,process.pid);
app.setPath('logs',diagnostics.directory||path.join(dataRoot,'tmp'));
const {log}=diagnostics;
const code=error=>/^[A-Z][A-Z0-9_]+$/.test(error?.code||'')?error.code:'INSTALLED_02_FAILED';
log('main-start',{mainPid:process.pid});
if(!app.requestSingleInstanceLock()){quitting=true;app.quit();}
app.on('second-instance',()=>{if(window){if(window.isMinimized())window.restore();window.show();window.focus();}});
let childClosed,hostReady=false,failedStart=false;
async function finishFailedStart(reason,reportedFailure){
  failedStart=true;
  // A rejecting runner disconnects itself. Even connected=true may already be a broken pipe.
  const cancelled=reason==='INSTALLED_02_START_CANCELLED';
  if((cancelled||reason==='INSTALLED_02_START_TIMEOUT')&&child.connected&&child.exitCode===null){
    child.send({type:'desktop02-close'},error=>{if(error)log('startup-close-send-failed',{code:code(error)});});
  }
  const waiting=setTimeout(()=>dialog.showErrorBox('正在等待本机服务退出','服务尚未完全退出。请勿重复启动或移动资料目录。'),30000);
  const exit=await childClosed;
  clearTimeout(waiting);
  if(hostReady&&exit!==0){dialog.showErrorBox('宿主未正常关闭','请核对本机资料保存状态和启动日志。');return;}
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
      app.relaunch({args:['--safe-mode']});
      quitting=true;app.exit(0);return;
    }
  }else{
    let hint='请查看启动日志。退出后可尝试运行 RoleplayHarness02.exe --safe-mode。';
    if(['EEXIST','TRANSFER_BUSY'].includes(reason))hint='资料库正在使用，或上次退出状态未能核实。请先关闭其他实例，不要删除锁文件。';
    else if(['ENOENT','INSTALLED_02_STANDARD_NODE','INSTALLED_02_HOST_EXITED','ERR_MODULE_NOT_FOUND','MODULE_NOT_FOUND'].includes(reason))hint='本机服务未能启动。请检查程序文件是否齐全、版本是否匹配，保留原资料目录。';
    else if(safe)hint='安全启动仍未成功。请保留资料目录和启动日志，核对备份与程序文件。';
    else if(check||reason==='INSTALLED_02_START_TIMEOUT')hint='本机服务未能按时就绪，请查看启动日志。';
    dialog.showErrorBox(title,diagnostics.available?hint:hint+' 本次日志无法完整写入。');
  }
  quitting=true;app.exit(1);
}
const closeHost=()=>closing??=(async()=>{
  candidates?.invalidate();
  if(ready)await ready;
  trials?.closeAllTrialDrivers();
  if(authorPanels)await authorPanels.dispose({exiting:true});
  if(!child||child.exitCode!==null)return;
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Object.assign(Error('宿主关闭超时'),{code:'INSTALLED_02_CLOSE_TIMEOUT'})),30000);
    child.once('close',exit=>{clearTimeout(timer);exit===0?resolve():reject(Object.assign(Error('宿主关闭失败'),{code:'INSTALLED_02_CLOSE_FAILED'}));});
    child.send({type:'desktop02-close'});
  });log('host-closed');
})().catch(error=>{closing=undefined;throw error;});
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
      }catch{log('draft-exit-failed');return;}
    }
    await closeHost();
    quitting=true;log('normal-exit');app.quit();
  }catch(error){log('close-failed',{code:code(error)});dialog.showErrorBox('关闭尚未完成','保存或宿主关闭未完成，请保留窗口并重试退出。');}
  finally{
    if(!quitting&&locked&&page===playDocument){
      try{await page.frame.executeJavaScript('document.documentElement.inert=false');}
      catch{log('draft-unlock-failed');}
    }
    checkingExit=false;
  }
}
app.on('before-quit',event=>{if(quitting)return;event.preventDefault();
  opening?.dismiss('exit');
  if(failedStart||checkingExit||closing)return;
  if(window&&cancelStartup&&!hostReady){cancelStartup();return;}
  if(maintenance?.active){maintenance.active.then(()=>app.quit(),()=>app.quit());return;}
  void requestExit();});
app.on('window-all-closed',()=>app.quit());
if(!quitting)app.whenReady().then(async()=>{
  const {desktopMaintenance}=await import('./desktop02-maintenance.mjs');
  const {watchDesktop02Startup,startDesktopOpening}=await import('./desktop02-startup.mjs');
  const {createTrialWindows}=await import('./desktop02-trial.mjs');
  if(quitting||closing)return;
  trials=createTrialWindows(BrowserWindow,()=>origin?.origin);
  const env={...process.env,RPH_DESKTOP02_TRIAL_IPC:'1',TEMP:path.join(dataRoot,'tmp'),TMP:path.join(dataRoot,'tmp')};
  const interactive=!process.argv.some(arg=>['--smoke-check','--headless-check','--ui-check'].includes(arg));
  const createWindow=withOpening=>{
    window=new BrowserWindow({width:1280,height:860,minWidth:800,minHeight:600,title:'Roleplay Harness 0.2',show:!withOpening,
      webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,webviewTag:true,
        ...(withOpening&&{additionalArguments:['--rph-opening']}),
        preload:path.join(__dirname,'product/packages/desktop-release/author-panel-runtime/primary-preload.cjs')}});
    window.on('close',event=>{if(!quitting){event.preventDefault();app.quit();}});
  };
  env.RPH_DESKTOP02_CANDIDATE_IPC=interactive?'1':'0';
  delete env.ELECTRON_RUN_AS_NODE;delete env.NODE_OPTIONS;delete env.NODE_PATH;
  child=fork(path.join(__dirname,'host-runner.mjs'),process.argv.includes('--safe-mode')?['--safe-mode']:[],{execPath:path.join(__dirname,'runtime/node/node.exe'),env,cwd:__dirname,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
  childClosed=new Promise(resolve=>child.once('close',resolve));
  ready=new Promise((resolve,reject)=>{
    const unattended=process.argv.some(arg=>['--smoke-check','--headless-check','--ui-check'].includes(arg));
    const stopStarting=reason=>{
      const code=reason==='cancel'?'INSTALLED_02_START_CANCELLED':'INSTALLED_02_START_TIMEOUT';
      reject(Object.assign(Error(code),{code}));
    };
    const stopWatching=watchDesktop02Startup(dialog,unattended,stopStarting,()=>opening?.dismiss('slow-start'));
    cancelStartup=()=>{stopWatching();stopStarting('cancel');};
    child.on('message',message=>{
      if(message?.type==='desktop02-trial-request'){void trials.handleTrialIpc(child,message);return;}
      if(message?.type==='desktop02-ready'){hostReady=true;stopWatching();resolve(message);}
      if(message?.type==='desktop02-error'){stopWatching();reject(Object.assign(Error('宿主启动失败'),{code:message.code,reportedFailure:message.code}));}});
    child.once('error',error=>{stopWatching();reject(error);});child.once('exit',exit=>{opening?.dismiss('host-exit');stopWatching();reject(Object.assign(Error('宿主已退出'),{code:'INSTALLED_02_HOST_EXITED'}));});
  });
  if(interactive&&!process.argv.includes('--safe-mode')&&!fs.existsSync(path.join(dataRoot,'.archive-safe-mode'))&&!fs.existsSync(path.join(dataRoot,'.archive-transfer-pending'))&&
      fs.existsSync(path.join(__dirname,'opening/index.html'))&&fs.existsSync(path.join(__dirname,'opening/film.mp4'))){
    try{
      if(JSON.parse(fs.readFileSync(path.join(__dirname,'portable.json'),'utf8')).openingFilm===true){
        createWindow(true);
        opening=startDesktopOpening({electron:require('electron'),window,log,
          page:require('node:url').pathToFileURL(path.join(__dirname,'opening/index.html')).href});
        window.show();
      }
    }catch{opening?.dismiss('unavailable');log('opening-unavailable');}
  }
  const endpoint=await ready;ready=undefined;log('host-ready',{hostPid:child.pid});
  origin=new URL(endpoint.url);
  if(origin.hostname!=='127.0.0.1'||origin.protocol!=='http:'||!origin.hash||new URL(endpoint.healthUrl).origin!==origin.origin)throw Error('INSTALLED_02_ORIGIN');
  if(!window)createWindow(false);
  opening?.bind(origin.origin);
  authorPanels=attachAuthorPanelRuntime({window,electron:require('electron'),origin:origin.origin});
  log('window-created',{visible:window.isVisible()});
  window.webContents.setWindowOpenHandler(({url})=>{
    if(url==='https://qm.qq.com/q/E97pHMS4nK')void require('electron').shell.openExternal(url);
    return {action:'deny'};
  });
  trackPlayDocument(window.webContents,()=>origin?.origin);
  if(interactive){
    const {attachCandidateMain}=await import('./desktop02-candidate.mjs');
    candidates=attachCandidateMain({window,child,ipcMain,BrowserWindow,page:()=>playDocument,current:currentPlayDocument,
      available:()=>!checkingExit&&!closing&&!quitting&&!maintenance?.active,
      confirmation:()=>{
        const base=path.join(__dirname,'product/packages/desktop-release/author-panel-runtime');
        return {preload:path.join(base,'candidate-confirm-preload.cjs'),partition:'candidate-'+require('node:crypto').randomUUID(),
          url:require('node:url').pathToFileURL(path.join(base,'candidate-confirm.html')).href};
      }});
  }
  window.webContents.on('will-navigate',(event,target)=>{if(checkingExit||new URL(target).origin!==origin?.origin)event.preventDefault();});
  window.webContents.on('did-fail-load',(_e,value)=>log('page-load-failed',{code:value}));
  window.webContents.on('render-process-gone',(_e,details)=>log('renderer-gone',{exitCode:details.exitCode}));
  window.webContents.on('did-finish-load',()=>{
    if(new URL(window.webContents.getURL()).pathname!=='/rph-0.2')return;
    void window.webContents.executeJavaScript("(async()=>{for(let i=0;i<200;i++){const nav=['play','memory','works','settings'].filter(id=>{const n=document.querySelector('.nav-btn[data-nav='+id+']');return n&&!n.hidden&&getComputedStyle(n).display!=='none'&&n.getClientRects().length>0;});if(nav.length===4)return nav;await new Promise(r=>setTimeout(r,50));}return [];})()",true)
      .then(nav=>log('client-ready',{visible:window.isVisible(),nav}),error=>log('client-check-failed',{code:code(error)}));
  });
  await window.loadURL(endpoint.url);
  maintenance=desktopMaintenance({electron:require('electron'),window,child,dataRoot,
    available:()=>!checkingExit&&!closing&&!quitting,
    detach:async()=>{opening?.dismiss('maintenance');candidates?.invalidate();origin=undefined;trials.closeAllTrialDrivers();await authorPanels.dispose();authorPanels=undefined;},
    reconnect:next=>{
      origin=next;
      authorPanels=attachAuthorPanelRuntime({window,electron:require('electron'),origin:origin.origin});
    }});
}).catch(async error=>{opening?.dismiss('startup-error');log('main-failed',{code:code(error)});ready=undefined;
  if(childClosed&&!hostReady)return finishFailedStart(code(error),error.reportedFailure);
  dialog.showErrorBox('0.2 启动失败',diagnostics.available?'请查看本机 RoleplayHarness02 数据目录中的 logs。':'本次日志无法写入，请先检查程序完整性及资料目录可用空间。');try{await closeHost();quitting=true;app.exit(1);}catch{}});
