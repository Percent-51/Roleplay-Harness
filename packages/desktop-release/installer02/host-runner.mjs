import path from 'node:path';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {maintenanceWorker} from './desktop02-maintenance.mjs';
import {createCandidateWorker} from './desktop02-candidate.mjs';
import {startArchiveMaintenance02, startTrustedRph02Bootstrap} from './product/packages/desktop-product/rph-0.2-trusted-bootstrap.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
const installedDataRoot=path.join(process.env.LOCALAPPDATA,'RoleplayHarness02');
let active,starting,closing,maintenance,candidates;
const close=()=>closing??=(async()=>{
  candidates?.retire();
  await maintenance?.drain();
  if(starting)active=await starting;
  await active?.close();
  if(process.connected)process.disconnect();
})();
process.on('message',message=>{if(message?.type==='desktop02-close')void close().catch(()=>{process.exitCode=1;});});
process.once('disconnect',()=>void close().catch(()=>{process.exitCode=1;}));
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>void close().catch(()=>{process.exitCode=1;}));
async function start(){
  const settings=JSON.parse(await fs.readFile(path.join(root,'portable.json'),'utf8'));
  if(closing||!process.connected)return;
  if(process.versions.electron||process.version!==settings.nodeVersion)throw Object.assign(Error('标准 Node 不匹配'),{code:'INSTALLED_02_STANDARD_NODE'});
  if(process.argv.includes('--safe-mode')){
    const {prepareSafeMode}=await import('./product/packages/archive-transfer/index.mjs');
    if(closing||!process.connected)return;
    await prepareSafeMode({dataRoot:installedDataRoot,force:true});
  }
  candidates=createCandidateWorker({channel:process,current:()=>closing?undefined:active,
    interactive:process.env.RPH_DESKTOP02_CANDIDATE_IPC==='1'&&!process.argv.includes('--headless-check')});
  const boot=()=>starting=startTrustedRph02Bootstrap({installedDataRoot,nodeExecutable:process.execPath,host:'127.0.0.1',port:0,
    ...candidates.options,stAdoptionPreview:true,lwnPreview:{experiment:'preview',bundled:true},runtimeRoots:{paths:{}}});
  // A close queued during module loading can run before portable.json or recovery completes.
  if(closing||!process.connected)return;
  active=await boot();
  const {sessionImportTarget}=await import('./product/packages/archive-transfer/bundle.mjs');
  maintenance=maintenanceWorker({dataRoot:installedDataRoot,
    currentTarget:()=>active.maintenanceTarget(),importTarget:sessionImportTarget,
    closePlay:async()=>{candidates.retire();await active.close();active=starting=undefined;},
    openPlay:async()=>active=await boot(),startMaintenance:startArchiveMaintenance02,
    stopping:()=>!!closing||!process.connected,
    send:message=>{if(process.connected)process.send(message);}});
  process.on('message',maintenance.receive);
  if(closing)await closing;else if(process.connected)process.send({type:'desktop02-ready',url:active.url,healthUrl:active.healthUrl});
}
try{
  await start();
}catch(error){
  process.exitCode=1;
  if(process.connected){
    const code=/^[A-Z][A-Z0-9_]+$/.test(error.code||'')?error.code:'INSTALLED_02_HOST_FAILED';
    process.send({type:'desktop02-error',code});
    process.disconnect();
  }
}
