import fs from 'node:fs';
const names=['node-document.mjs','browser-fixed.mjs'];
/** Source-only registration increment. Does not patch pinned/current RC modules. */
export function supplyStOperationRegistrationSource(){
 const files=names.map(name=>({name,body:fs.readFileSync(new URL(name,import.meta.url),'utf8')}));
 const targets=[{target:'product/runtime/sillytavern/src/native-editing/operation-registration/node-document.mjs',body:files[0].body},
 {target:'product/runtime/sillytavern/public/scripts/native-operations/st-browser/authenticated-document.mjs',body:files[1].body}];
 return Object.freeze({contract:'st-original-operation-registration-source@1',targets,
  descriptor:Object.freeze({contract:'st-original-operations-fixed-document@1',moduleURL:'/scripts/native-operations/st-browser/authenticated-document.mjs',
   methods:['initialize','read','runTransaction','beginRetire','flush','dispose'],
   existingChildConsumer:'configureStNativeOperationsChild({...,getBrowserOwner})',currentGetBrowserOwner:'null',
   requiredMainCapability:'dedicated roleplayStOriginalOperations, same stock execution frame, fixed methods only',
   requiredSourceCapability:'original authenticated current document/work/session/branch; synchronous local authorization/CAS, not browser observation cache',
   adoptedContract:'docs/st-remote-operation-transactions-20261125.md',
   requiredIntegration:'explicit remote segmented controller + dedicated stOriginalOperations sourceRequest transport; preserve old sameproc usage'}),
  licenses:[{runtimeId:'sillytavern',license:'AGPL-3.0',original:'SillyTavern-1.19.0/LICENSE'}],
  changedExistingTargets:[],actualBrowserConnected:false,userCapabilityGranted:false,capability:false});
}
