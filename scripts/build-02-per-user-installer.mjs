import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {isolatedReleaseVerifier} from './assemble-02-electron-portable.mjs';
import {checkedBuildOutput} from '../packages/desktop-product/build-rph-0.2-client.mjs';
const run=promisify(execFile);
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const sources=path.join(repo,'packages/desktop-release/installer02');
const input=process.argv[2],output=process.argv[3],parametersFile=process.argv[4],clientBundle=process.argv[5];
if(!input||!output||!parametersFile||!path.isAbsolute(input)||!path.isAbsolute(output)||!containersSeparate(input,output))throw Error('Usage: build-02-per-user-installer.mjs FROZEN_PORTABLE NEW_OUTPUT_IN_BUILDS ASSEMBLY_PARAMETERS [CLIENT_BUNDLE] [INSTALLED_SOURCE_SUPPLY]');
checkedBuildOutput(output);
function containersSeparate(a,b){const inside=(x,y)=>{const rel=path.relative(x,y);return !rel||rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);};return !inside(a,b)&&!inside(b,a);}
const prepared=JSON.parse(await fs.readFile(parametersFile,'utf8'));
await fs.mkdir(output);const payload=path.join(output,'payload');await fs.mkdir(payload);
const manifest=JSON.parse(await fs.readFile(path.join(input,'release-02.json'),'utf8'));
const dataRootHelper='resources/app/product/packages/desktop-release/installer02/data-root.mjs';
if(prepared.releaseHead!==undefined){
  if(!/^[0-9a-f]{40}$/.test(prepared.releaseHead)||manifest.product?.sourceRevision!==prepared.releaseHead||manifest.product.kind!=='portable-electron')
    throw Error('安装源与冻结提交不一致');
  if(clientBundle||process.argv[6]||prepared.installedSourceOverrides!==undefined||!manifest.files.some(file=>file.path===dataRootHelper))
    throw Error('冻结安装必须使用完整同版供件，不能替换客户端或宿主');
}
// Complete releases keep their frozen installed-root chain. Older releases retain
// the original workspace-supplier default and explicit override contract.
const needsInstalledSuppliers=Boolean(process.argv[6])||!manifest.files.some(file=>file.path===dataRootHelper);
const installedSourceSupply=process.argv[6] ? path.resolve(process.argv[6]) : needsInstalledSuppliers ? repo : path.join(input,'resources/app/product');
const changes=new Map([
  ['resources/app/main.cjs',path.join(sources,'main.cjs')],
  ['resources/app/host-runner.mjs',path.join(sources,'host-runner.mjs')],
  ...(needsInstalledSuppliers ? ['rph-0.2-trusted-bootstrap.mjs','rph-0.2-native-runtime-supervisor.mjs','rph-0.2-workshop-host.mjs'].map(name=>['resources/app/product/packages/desktop-product/'+name,path.join(installedSourceSupply,'packages/desktop-product',name)]) : []),
  ...(needsInstalledSuppliers ? ['workshop-card-import.mjs','workshop-card-create.mjs','workshop-card-edit.mjs','workshop-card-automatic.mjs'].map(name=>['resources/app/product/packages/client/creator-panel/src/host/'+name,path.join(installedSourceSupply,'packages/client/creator-panel/src/host',name)]) : []),
]);
if(clientBundle)changes.set('resources/app/product/assets/rph-0.2/client.js',path.resolve(clientBundle));
// Explicit current-source intake keeps the default frozen-release contract intact.
for(const [name,file] of Object.entries(prepared.installedSourceOverrides??{})){
  if(path.isAbsolute(name)||name.includes('\\')||name.includes(':')||name.split('/').some(part=>!part||part==='.'||part==='..'||part==='.git'))throw Error('Invalid installed source override: '+name);
  changes.set('resources/app/product/'+name,path.resolve(file));
}
const omitted=new Set(['Start-02.cmd','resources/app/launch.cjs','resources/app/package.json','resources/app/portable.json']);
const inventory=[];
for(const file of manifest.files){
  if(omitted.has(file.path))continue;
  const name=file.path==='electron.exe'?'RoleplayHarness02.exe':file.path;
  const target=path.join(payload,name);await fs.mkdir(path.dirname(target),{recursive:true});
  await fs.copyFile(changes.get(file.path)??path.join(input,file.path),target,fs.constants.COPYFILE_EXCL);
  const bytes=await fs.readFile(target);
  // The existing release inventory is the integrity contract for the frozen supply.
  if(!changes.has(file.path)&&createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw Error('Frozen release inventory changed: '+file.path);
  inventory.push({path:name,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
}
const add=async(name,bytes)=>{const target=path.join(payload,name);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,bytes,{flag:'wx'});inventory.push({path:name,size:Buffer.byteLength(bytes),sha256:createHash('sha256').update(bytes).digest('hex')});};
for(const name of Object.keys(prepared.installedSourceOverrides??{})){
  const target='resources/app/product/'+name;
  if(!inventory.some(item=>item.path===target))await add(target,await fs.readFile(changes.get(target)));
}
if(!inventory.some(file=>file.path===dataRootHelper))await add(dataRootHelper,await fs.readFile(path.join(sources,'data-root.mjs')));
await add('resources/app/diagnostics.cjs',await fs.readFile(path.join(sources,'diagnostics.cjs')));
for(const name of ['desktop02-maintenance.mjs','desktop02-trial.mjs','desktop02-candidate.mjs','desktop02-startup.mjs']){
  await add('resources/app/'+name,await fs.readFile(path.join(sources,'..',name)));
}
await add('resources/app/package.json',JSON.stringify({name:'roleplay-harness-02',version:'0.2.0',main:'main.cjs'},null,2));
const defaults=JSON.parse(await fs.readFile(path.join(input,'resources/app/portable.json'),'utf8'));
const openingFilm=defaults.openingFilm===true;
if(openingFilm&&!['index.html','film.mp4'].every(name=>inventory.some(row=>row.path==='resources/app/opening/'+name&&row.size>0)))
  throw Error('开屏供件不完整');
await add('resources/app/portable.json',JSON.stringify({nodeVersion:defaults.nodeVersion,installationMode:'per-user',nativeRuntimeAssets:'none',runtimePaths:{},...(openingFilm&&{openingFilm})},null,2));
const csc=path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const vb=path.join(process.env.WINDIR,'Microsoft.NET/assembly/GAC_MSIL/Microsoft.VisualBasic/v4.0_10.0.0.0__b03f5f7f11d50a3a/Microsoft.VisualBasic.dll');
const common=['/nologo','/target:winexe','/platform:x64','/optimize+','/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll','/r:'+vb,'/win32manifest:'+path.join(sources,'app.manifest')];
const uninstall=path.join(payload,'Uninstall.exe');
const compile1=await run(csc,[...common,'/define:UNINSTALLER','/out:'+uninstall,path.join(sources,'Setup.cs')],{windowsHide:true});
await fs.writeFile(path.join(output,'compile-uninstaller.log'),compile1.stdout+compile1.stderr,{flag:'wx'});
const uninstallerBytes=await fs.readFile(uninstall);inventory.push({path:'Uninstall.exe',size:uninstallerBytes.length,sha256:createHash('sha256').update(uninstallerBytes).digest('hex')});
manifest.product={...manifest.product,kind:'per-user-installed'};manifest.files=inventory;
if(manifest.packages?.electron)manifest.packages.electron='RoleplayHarness02.exe';
await fs.writeFile(path.join(payload,'release-02.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
const dynamic=JSON.parse(await fs.readFile(prepared.auditedDynamicImportsFile,'utf8')).map(row=>({...row,path:'resources/app/product/'+row.path}));
const vendor=JSON.parse(await fs.readFile(prepared.auditedVendorBuildPathsFile,'utf8')).map(row=>({...row,path:row.vendor==='standard-node'?'resources/app/runtime/node/node.exe':row.path==='electron.exe'?'RoleplayHarness02.exe':row.path}));
const verification=await isolatedReleaseVerifier({roots:[payload],bundles:manifest.bundles.map(name=>path.join(payload,name)),manifestPath:path.join(payload,'release-02.json'),auditedDynamicImports:dynamic,auditedVendorBuildPaths:vendor,vendorAssetRoot:payload,maxFileBytes:512*1024*1024});
await fs.writeFile(path.join(output,'release-gate.json'),JSON.stringify(verification,null,2),{flag:'wx'});
if(!verification.ok)throw Error('Installed release gate rejected');
const zip=path.join(output,'payload.zip');
await run(path.join(process.env.WINDIR,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(sources,'zip-payload.ps1'),'-Source',payload,'-Destination',zip],{windowsHide:true});
const setup=path.join(output,'RoleplayHarness-0.2-Setup.exe');
const compile2=await run(csc,[...common,'/resource:'+zip+',payload.zip','/out:'+setup,path.join(sources,'Setup.cs')],{windowsHide:true});
await fs.writeFile(path.join(output,'compile-setup.log'),compile2.stdout+compile2.stderr,{flag:'wx'});
await fs.writeFile(path.join(output,'INSTALLER.json'),JSON.stringify({format:'rph02-per-user-installer@1',source:input,installedSourceSupply,clientBundle:clientBundle??null,replacements:Object.fromEntries(changes),installer:setup,payload,files:inventory.length,size:(await fs.stat(setup)).size,gate:verification.ok,program:'%LOCALAPPDATA%/Programs/RoleplayHarness02',data:'%LOCALAPPDATA%/RoleplayHarness02',realModelCalls:0,screenshots:0},null,2),{flag:'wx'});
console.log(JSON.stringify({installer:setup,files:inventory.length,gate:verification.ok}));
