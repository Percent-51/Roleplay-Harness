import fs from 'node:fs';
const base='product/packages/runtime-adapters/native-editing/st-chat-integration/operation-registration/';
const child='product/runtime/sillytavern/src/native-editing/operation-registration/';
const browser='product/runtime/sillytavern/public/scripts/native-operations/st-browser/';
const once=(source,before,after)=>{if(source.split(before).length!==2)throw new Error('remote exact source seam drift: '+before.slice(0,100));return source.replace(before,()=>after);};
const read=name=>fs.readFileSync(new URL(name,import.meta.url),'utf8');
/** Finite delta on caller-owned complete Map; current scoped/old owner untouched. */
export function supplyStRemoteOperationTransactions({currentBodies}={}){
 if(!(currentBodies instanceof Map))throw new TypeError('准确累计完整Map必需');const changes=[],planned=[];
 const approved=JSON.parse(read('remote-approved-before.json'));
 const source=value=>typeof value==='string'?value:value?.source??value?.body;
 // Validate every target before creating any output; an unknown owner body is
 // never a base for projection, even when earlier targets were admissible.
 const put=(target,body)=>{const present=currentBodies.has(target),previous=currentBodies.get(target),before=source(previous);
  if(present&&before===body)return;
  const expected=approved[target];
  if(!Object.hasOwn(approved,target)||present&&(typeof before!=='string'||!expected.includes(before))||!present&&!expected.includes(null))throw new Error('remote exact target body drift: '+target);
  planned.push({target,body,previous,present});changes.push({target,before:present?before:null,after:body});};
 for(const name of ['node-document.mjs','remote-owner.mjs']){
  let body=read(name);put(base+name,body);if(name==='remote-owner.mjs')body=body.replace("'../../fields.mjs'","'../fields.mjs'").replace("'../../operations/outcome.mjs'","'../operations/outcome.mjs'").replace("'../../operations/service.mjs'","'../operations/service.mjs'");put(child+name,body);
 }
 put(browser+'authenticated-document.mjs',read('browser-fixed.mjs'));
 const childTarget='product/runtime/sillytavern/src/native-editing/operations/st-child.mjs';let body=approved[childTarget][0];if(typeof source(currentBodies.get(childTarget))!=='string')throw new TypeError('准确原st-child完整body必需');
 const imported="import { createStRemoteNativeOperationOwner } from '../operation-registration/remote-owner.mjs';\n";
 const signature='readApprovedResources, getBrowserOwner, remoteOperationTransactions = false } = {})';
 const selection='  const ownerFactory = remoteOperationTransactions === true ? createStRemoteNativeOperationOwner : createStNativeOperationOwner;\n  const owner = ownerFactory({ account,';
 if(!body.includes(imported)){body=imported+body;body=once(body,'readApprovedResources, getBrowserOwner } = {})',signature);body=once(body,'  const owner = createStNativeOperationOwner({ account,',selection);}
 else if(body.split(imported).length!==2||body.split(signature).length!==2||body.split(selection).length!==2)throw new Error('remote existing explicit child seam drift');
 put(childTarget,body);
 const result=new Map(currentBodies);
 for(const {target,body,previous,present} of planned)result.set(target,!present||typeof previous==='string'?body:{...previous,...(Object.hasOwn(previous,'source')?{source:body}:{body})});
 return{contract:'st-remote-operation-transactions-source@1',currentBodies:result,sourceDeltas:changes,
  adoptionTargets:[...Object.keys(approved)],requiresCompleteCurrentMap:true,inheritedBodiesAreExecutableGraph:false,
  supported:['grantScopedRegex','reloadPreview','setRegexEnabled:GLOBAL','setWorldbookEnabled:global-binding'],
  deferred:['selectPreset','setRegexEnabled:scoped/preset','setWorldbookEnabled:entry','setPresetEnabled','setPresetOrder'],
  factory:{module:childTarget,export:'configureStNativeOperationsChild',option:'remoteOperationTransactions:true',getBrowserOwner:'createStAuthenticatedOperationDocument({binding,source,channel,remoteOperationTransactions:true}).getBrowserOwner'},
  actualBrowserConnected:false,userCapabilityGranted:false,oldSameprocPreserved:true,licenses:[{runtime:'sillytavern',license:'AGPL-3.0'}]};
}
