import {createStUnifiedNativeContentExecutionFactoryCandidate} from '../unified-native-content-entry.candidate.mjs';
import path from 'node:path';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {captureBaseRoutes,finalizeRoutes,importLiterals,stockNames} from './fixed-resource-capture.mjs';
import {legacyHelperUnavailable} from '../helper-compiled-service.mjs';
import {ST_FIXED_EXECUTION_CONTRACT,validateStFixedExecutionProfile} from '../fixed-execution-config.mjs';
const adapterRoot=fileURLToPath(new URL('../',import.meta.url));
const fail=message=>Object.assign(new Error(message),{code:'ST_FIXED_EXECUTION_SOURCE_DRIFT'});
async function sourceInputInventory(distributionRoot,profile,parse){
  const inputs=new Map();
  const add=async file=>{file=path.resolve(file);if(inputs.has(file))return;const bytes=await readFile(file);inputs.set(file,{path:file,bytes:bytes.length});return bytes;};
  const walk=async file=>{
    const bytes=await add(file);if(!bytes||!file.endsWith('.mjs'))return;
    const imports=importLiterals(parse(bytes.toString('utf8'),{ecmaVersion:'latest',sourceType:'module'}));
    for(const specifier of imports)if(specifier.startsWith('.'))await walk(path.resolve(path.dirname(file),specifier));
  };
  await walk(fileURLToPath(new URL('../unified-native-content-entry.candidate.mjs',import.meta.url)));
  await walk(fileURLToPath(new URL('../managed-native-stop.mjs',import.meta.url)));
  await walk(fileURLToPath(import.meta.url));
  const local=['unified-browser-runtime','unified-play','unified-native-binding','unified-save-verifier','unified-rpc','unified-work-renderer','message-identity','group-product-cumulative-identity','helper-write-settlement','unified-execution-document','unified-native-bridge','unified-message-actions'];
  for(const name of local)await walk(path.join(adapterRoot,name+'.mjs'));
  for(const name of ['unified-native-content-portal','unified-native-content-assets','unified-native-direct-action-gate','unified-native-content-presentation',...(profile.quickReply?['unified-native-quick-reply-player','unified-native-quick-reply']:[]),...(profile.groupExecution?['unified-native-group-open-service','unified-group-bridge']:[])])await walk(path.join(adapterRoot,name+'.candidate.mjs'));
  for(const name of [...stockNames,...(profile.caption?['scripts/extensions/caption/index.js']:[]),...(profile.quickReply?['scripts/extensions/quick-reply/src/QuickReplySet.js','scripts/extensions/quick-reply/index.js']:[]),...(profile.groupExecution?['scripts/group-chats.js','scripts/RossAscends-mods.js']:[])])await add(path.join(distributionRoot,'public',name));
  await add(path.join(distributionRoot,'package.json'));
  await add(path.join(distributionRoot,'LICENSE'));
  const require=createRequire(path.join(distributionRoot,'package.json'));
  for(const name of ['parse5','acorn']){
    const resolved=require.resolve(name);await add(resolved);
    let directory=path.dirname(resolved);
    while(path.basename(directory)!==name&&path.dirname(directory)!==directory)directory=path.dirname(directory);
    await add(path.join(directory,'package.json'));
  }
  return [...inputs.values()].sort((a,b)=>a.path.localeCompare(b.path));
}
/** Capture only during a build. The sink never starts a server, native process or model. */
export async function captureStFixedExecutionSource({distributionRoot,profile}){
  profile=validateStFixedExecutionProfile(profile);distributionRoot=path.resolve(distributionRoot);
  if(profile.helperEventStop)throw legacyHelperUnavailable();
  const {resources,options}=await captureBaseRoutes(distributionRoot,profile,createStUnifiedNativeContentExecutionFactoryCandidate);
  const {captured,importClosure,parse}=await finalizeRoutes({resources,options,distributionRoot,adapterRoot});
  const sourceInputs=await sourceInputInventory(distributionRoot,profile,parse);
  const licenses=[{name:'SillyTavern 1.19.0',license:'AGPL-3.0',source:path.join(distributionRoot,'LICENSE'),file:'licenses/SillyTavern-AGPL-3.0.txt'}];
  for(const license of licenses){license.body=await readFile(license.source);if(!sourceInputs.some(item=>item.path===license.source))sourceInputs.push({path:license.source,bytes:license.body.length});}
  return {contract:ST_FIXED_EXECUTION_CONTRACT,profile,resources,captured,sourceInputs,licenses,importClosure};
}
/** Write a new fixed resource tree; no existing output may be overwritten. */
export async function buildStFixedExecutionSource({distributionRoot,outputRoot,profile}){
  const root=path.resolve(outputRoot);
  try{if((await readdir(root)).length)throw fail('ST fixed source output must be new or empty: '+root);}catch(error){if(error.code!=='ENOENT')throw error;}
  const capture=await captureStFixedExecutionSource({distributionRoot,profile});
  await mkdir(path.join(root,'resources'),{recursive:true});await mkdir(path.join(root,'licenses'),{recursive:true});
  const inventory=[];
  for(const [index,item]of [...capture.resources.values()].entries()){
    const file='resources/'+String(index).padStart(4,'0')+(item.url.endsWith('.mjs')?'.mjs':path.extname(item.url)||'.html');
    await writeFile(path.join(root,file),item.body,{flag:'wx'});
    const {body,...metadata}=item;inventory.push({...metadata,file,bytes:body.length});
  }
  const licenses=[];
  for(const {body,...license}of capture.licenses){await writeFile(path.join(root,license.file),body,{flag:'wx'});licenses.push({...license,bytes:body.length});}
  const manifest={contract:capture.contract,profile:capture.profile,nativeForkRevision:profile.groupExecution?null:'st-native-fork-merge@1',inventory,sourceInputs:capture.sourceInputs,licenses,importClosure:capture.importClosure};
  await writeFile(path.join(root,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  return {fixedExecutionSource:{contract:capture.contract,root,profile:capture.profile},inventory,sourceInputs:capture.sourceInputs,licenses,importClosure:capture.importClosure};
}
