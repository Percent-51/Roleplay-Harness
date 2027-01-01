import {readFile} from 'node:fs/promises';
import {projectStHistoryToolSources} from './source-recipe.mjs';
import {projectHistoryBootstrap} from './initializer.mjs';
import {buildOwnedResponseDecoder,projectHistoryRpcOwner,projectHistoryMemoryHandler} from './transport-source.mjs';
import {projectHistoryHostSource,projectHistoryEntrySource,projectHistoryFixedServiceSource} from './host-binding.mjs';
import {projectStMemoryNativeDocumentLeaseSource} from '../memory-native-r3/st-memory-native-document-lease.candidate.mjs';
const text=value=>typeof value==='string'?value:Buffer.isBuffer(value)?value.toString('utf8'):null;
/** Exact immutable source Map -> full opt-in graph. No write, runtime projector or capability inference. */
export async function supplyStHistoryTool({enabled=false,currentSources,targets,lookupSources}={}){
  const off={contract:'st-history-tool-source-supply@1',sources:new Map(),before:new Map(),sourceInstalled:false,capabilityEnabled:false};
  if(!enabled)return off;
  if(!(currentSources instanceof Map)||!targets||!(lookupSources instanceof Map))throw TypeError('ST_HISTORY_COMPLETE_SOURCE_MAP');
  const names=['bindingBody','playBody','runtimeBody','scriptBody','openaiBody','toolBody'],nodeNames=['rpcBody','bridgeBody','hostBody','indexBody','entryBody','fixedServiceBody'],before=new Map(),input={};
  for(const name of [...names,...nodeNames,'bootstrapBody','reasoningBody','utilsBody','manifest']){
    if(typeof targets[name]!=='string')throw TypeError('ST_HISTORY_TARGET:'+name);
    const value=text(currentSources.get(targets[name]));if(value===null)throw TypeError('ST_HISTORY_MISSING:'+targets[name]);before.set(targets[name],value);input[name]=value;
  }
  const manifest=JSON.parse(input.manifest);if(manifest.historyTool!==undefined)throw Error('ST_HISTORY_ALREADY_BUILT');
  const projected=projectStHistoryToolSources(input),sources=new Map();
  const put=(target,value)=>{if(sources.has(target))throw Error('ST_HISTORY_DUPLICATE:'+target);sources.set(target,value);};
  const putAsset=(name,value)=>{
    put(targets[name],value);const item=manifest.inventory.find(row=>row.url===targets.urls?.[name]||targets[name].endsWith('/'+row.file));
    if(!item){if(!targets.urls?.[name]||!targets.files?.[name])throw Error('ST_HISTORY_MANIFEST_MISSING:'+name);manifest.inventory.push({url:targets.urls[name],scope:'asset',noQuery:true,status:200,headers:{'Content-Type':'text/javascript; charset=utf-8'},file:targets.files[name],bytes:Buffer.byteLength(value)});}
    else item.bytes=Buffer.byteLength(value);
  };
  for(const name of names)putAsset(name,projected[name]);putAsset('bootstrapBody',projectHistoryBootstrap(input.bootstrapBody));
  const nodeBodies={rpcBody:projectHistoryRpcOwner(input.rpcBody),bridgeBody:projectHistoryMemoryHandler(input.bridgeBody),hostBody:projectHistoryHostSource(input.hostBody),
    indexBody:input.indexBody.includes('    assertMemoryDocument(identity) {')?input.indexBody:projectStMemoryNativeDocumentLeaseSource(input.indexBody),entryBody:projectHistoryEntrySource(input.entryBody),fixedServiceBody:projectHistoryFixedServiceSource(input.fixedServiceBody)};
  for(const name of nodeNames)put(targets[name],nodeBodies[name]);
  if(typeof targets.assetRoot!=='string'||typeof targets.assetRelativePrefix!=='string'||typeof targets.nodeRoot!=='string')throw TypeError('ST_HISTORY_ROOTS');
  for(const name of ['browser','budget','fixed-client','initializer']){
    const file=`history-tool/${name}.mjs`,target=targets.assetRoot+'/'+file,url='/scripts/'+file;
    if(currentSources.has(target)||manifest.inventory.some(row=>row.url===url))throw Error('ST_HISTORY_DUPLICATE_RUNTIME');
    const value=await readFile(new URL('./'+name+'.mjs',import.meta.url),'utf8');put(target,value);manifest.inventory.push({url,scope:'asset',noQuery:true,status:200,headers:{'Content-Type':'text/javascript; charset=utf-8'},file:targets.assetRelativePrefix+'/'+file,bytes:Buffer.byteLength(value)});
  }
  for(const name of ['budget','transport-owner','native-reader','service','host-binding'])put(targets.nodeRoot+'/history-tool/'+name+'.mjs',await readFile(new URL('./'+name+'.mjs',import.meta.url),'utf8'));
  put(targets.nodeRoot+'/history-tool/owned-response-decoder.mjs',buildOwnedResponseDecoder(input.toolBody,{openaiBody:input.openaiBody,reasoningBody:input.reasoningBody,utilsBody:input.utilsBody}));
  // Missing-only upstream inputs; the caller chooses the approved two-target frontier cumulatively, never a full-tree overwrite.
  for(const [target,value]of lookupSources){const body=text(value);if(body===null)throw TypeError('ST_HISTORY_LOOKUP_BODY');const existing=text(currentSources.get(target));if(existing!==null&&existing!==body)throw Error('ST_HISTORY_LOOKUP_CURRENT:'+target);if(existing===null)put(target,body);}
  const lookupTarget=targets.nodeRoot.replace(/\/runtime-adapters\/sillytavern$/,'/memory-service')+'/context-source-lookup.mjs';
  if(!sources.has(lookupTarget)&&!currentSources.has(lookupTarget))throw Error('ST_HISTORY_LOOKUP_MISSING');
  manifest.historyTool={contract:'st-history-tool-fixed-source@1',tool:'roleplay_history_lookup'};put(targets.manifest,JSON.stringify(manifest,null,2)+'\n');
  return {...off,sources,before,edits:projected.edits,complete:true,inventory:[...sources].map(([target,body])=>({target,bytes:Buffer.byteLength(body)})),
    initializer:'fixed bootstrap initializes constructor-owned client only in the explicitly built historyTool tree',
    hostUsage:{option:'historyTool',contract:'st-history-tool-host-binding@1',factory:targets.nodeRoot+'/history-tool/host-binding.mjs',decoder:targets.nodeRoot+'/history-tool/owned-response-decoder.mjs'},
    transport:'/__managed/unified-memory/prepare strict historyTool envelope; original auth/RPC/JSONL/final proxy',
    licenses:[{name:'SillyTavern 1.19.0',license:'AGPL-3.0',originalNoticeRequired:true}],
    lookupSupply:'context-source-lookup-20261126/SOURCE-SUPPLY-R3.json + budget-candidate-frontier-20261126/TARGET-DELTA.json (exact two targets only) + raw-final-group-backtracking-20261126/fix/SOURCE-FREEZE.json (lookup target only; 9883 B)'};
}