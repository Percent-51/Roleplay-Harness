// Both Windows entry points use an isolated, non-persistent window per workshop trial.
export function createTrialWindows(BrowserWindow, currentOrigin) {
  const trialDrivers=new Map();
  function closeAllTrialDrivers(){
    for(const entry of trialDrivers.values()){try{if(entry.win&&!entry.win.isDestroyed())entry.win.destroy();}catch{}}
    trialDrivers.clear();
  }
  async function handleTrialIpc(targetChild,req){
    const reply=(ok,value,error)=>{try{if(targetChild&&targetChild.connected)targetChild.send({type:'desktop02-trial-response',reqId:req.reqId,ok,...(ok?{value}:{error})});}catch{}};
    try{
      const id=String(req.driverId||'');
      if(req.action==='create'){
        const allowed=new URL(req.allowedOrigin).origin;
        if (!currentOrigin() || allowed !== currentOrigin() || trialDrivers.has(id) ||
            (req.cookie && new URL(req.cookie.url).origin !== allowed))
          return reply(false, null, {code:'TRIAL_URL_DENIED',message:'试玩页授权已过期'});
        const partition='trial-'+id;
        const win=new BrowserWindow({show:false,width:1280,height:900,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,partition}});
        const logs=[];
        const permitted=u=>{if(u==='about:blank'||u==='about:srcdoc')return true;try{return new URL(u).origin===allowed;}catch{return false;}};
        win.webContents.setWindowOpenHandler(()=>{logs.push({level:'error',code:'TRIAL_URL_DENIED',message:'试玩页面不能打开新窗口'});return {action:'deny'};});
        win.webContents.on('console-message',(_e,level,msg,line,sourceId)=>{logs.push({level,message:msg,line,sourceId});});
        win.webContents.session.webRequest.onBeforeRequest((details,cb)=>{
          if(permitted(details.url))return cb({cancel:false});
          logs.push({level:'error',code:'TRIAL_URL_DENIED',message:'已拒绝试玩页面访问授权范围外地址：'+details.url});
          return cb({cancel:true});
        });
        trialDrivers.set(id,{win,logs,allowed});
        try {
          if (req.cookie) await win.webContents.session.cookies.set({name:req.cookie.name,
            value:req.cookie.value,url:req.cookie.url,httpOnly:true,sameSite:'strict'});
        } catch (error) {
          trialDrivers.delete(id);
          if (!win.isDestroyed()) win.destroy();
          throw error;
        }
        return reply(true,{created:true});
      }
      const entry=trialDrivers.get(id);
      if(!entry||entry.win.isDestroyed()){
        if(req.action==='dispose'){trialDrivers.delete(id);return reply(true,{disposed:true});}
        return reply(false,null,{code:'TRIAL_CLOSED',message:'试玩浏览器已关闭'});
      }
      if(req.action==='open'){
        if (new URL(req.url).origin !== entry.allowed || currentOrigin() !== entry.allowed)
          return reply(false, null, {code:'TRIAL_URL_DENIED',message:'拒绝访问非本机试玩页面'});
        entry.logs.length=0;
        await entry.win.loadURL(req.url);
        return reply(true,{url:entry.win.webContents.getURL()});
      }
      if(req.action==='getUrl')return reply(true,{url:entry.win.webContents.getURL()});
      if(req.action==='evaluate'){
        const out=await entry.win.webContents.executeJavaScript(String(req.script||''),Boolean(req.userGesture));
        return reply(true,{value:out});
      }
      if(req.action==='capturePage'){
        const img=await entry.win.webContents.capturePage();
        return reply(true,{base64:img.toPNG().toString('base64')});
      }
      if(req.action==='getConsoleMessages')return reply(true,{messages:entry.logs.slice()});
      if(req.action==='dispose'){
        trialDrivers.delete(id);
        if(!entry.win.isDestroyed())entry.win.destroy();
        return reply(true,{disposed:true});
      }
      return reply(false,null,{code:'TRIAL_IPC_UNKNOWN',message:'未知试玩 IPC 指令'});
    }catch(err){
      return reply(false,null,{code:err?.code||'TRIAL_DRIVER_ERROR',message:err?.message||String(err)});
    }
  }
  return {closeAllTrialDrivers, handleTrialIpc};
}
