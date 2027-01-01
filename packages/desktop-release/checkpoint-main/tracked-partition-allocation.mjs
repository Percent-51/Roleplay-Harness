import * as syncFs from 'node:fs';
import * as asyncFs from 'node:fs/promises';
import {isAbsolute,join,dirname,basename,resolve,relative,sep} from 'node:path';
import { browserStoragePartition } from '../browser-storage-realm/main.mjs';
const keys=['instanceId','runtimeId','workId','sessionId'];
const fail=(code,message)=>Object.assign(new Error(message),{code});
const same=(a,b)=>process.platform==='win32'?resolve(a).toLowerCase()===resolve(b).toLowerCase():resolve(a)===resolve(b);
const scope=s=>{if(!s||Object.keys(s).length!==4||keys.some(k=>typeof s[k]!=='string'||!s[k]))throw fail('CHECKPOINT_NATIVE_SCOPE','complete original scope required');return Object.fromEntries(keys.map(k=>[k,s[k]]));};
const checkTrue=(f,code,message)=>{if(f()!==true)throw fail(code,message);};
/** Wrap original session allocation before constructing the original Realm; records are conservative, never removed. */
export function createTrackedPartitionAllocation({session,browserStorageRoot,registryRoot,fs=syncFs,io=asyncFs}){
  if(typeof session?.fromPartition!=='function'||!isAbsolute(browserStorageRoot??'')||!isAbsolute(registryRoot??''))throw new TypeError('original Electron session and private roots required');
  fs.mkdirSync(registryRoot,{recursive:true});const ledger=fs.realpathSync(registryRoot),root=fs.realpathSync(browserStorageRoot);
  const inner=relative(root,ledger);if(!inner||(!inner.startsWith('..'+sep)&&inner!=='..'&&!isAbsolute(inner)))throw fail('CHECKPOINT_REGISTRY_ROOT','allocation ledger must remain outside copied partition root');
  let layout, allocationClosed=false;const acceptedAllocations=[];
  const layoutFile=join(ledger,'partition-layout.json');
  const readLayout=()=>{
    if(!fs.existsSync(layoutFile))return undefined;
    const value=JSON.parse(fs.readFileSync(layoutFile,'utf8'));
    if(value.contract!=='rph-original-partition-layout/v1'||!same(value.browserStorageRoot,root)||!isAbsolute(value.parent??''))throw fail('CHECKPOINT_PARTITION_LAYOUT','original session layout differs');
    const rel=relative(root,value.parent);if(!rel||rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel)||!same(fs.realpathSync(value.parent),value.parent))throw fail('CHECKPOINT_PARTITION_LAYOUT','actual original session parent not inside approved root');
    return value;
  };
  layout=readLayout();
  const partitionName=p=>{if(typeof p!=='string'||!/^persist:rph-card-[a-f0-9]{64}$/.test(p))throw fail('CHECKPOINT_PARTITION_NAME','original browserStoragePartition name required');return p.slice(8);};
  const openedPath=p=>join(ledger,partitionName(p)+'.opened.json');
  const writeExclusive=(file,value)=>{let fd,primary;try{fd=fs.openSync(file,'wx');fs.writeFileSync(fd,JSON.stringify(value)+'\n');fs.fsyncSync(fd);}catch(error){primary=error;throw error;}finally{if(fd!==undefined)try{fs.closeSync(fd);}catch(error){if(!primary)throw error;try{(primary.checkpointDiagnostics??=[]).push({phase:'allocation-ledger-close',error});}catch{}}}};
  const opened=p=>fs.existsSync(openedPath(p));
  const trackedSession=new Proxy(session,{get(target,key){
    if(key!=='fromPartition')return typeof target[key]==='function'?target[key].bind(target):target[key];
    return(partition,...args)=>{
      if(typeof partition!=='string'||!partition.startsWith('persist:rph-card-'))return target.fromPartition(partition,...args);
      partitionName(partition);
      if(allocationClosed)throw fail('CHECKPOINT_ALLOCATION_CLOSED','original product Session admission closed');
      const admission={partition,session:undefined,error:undefined};acceptedAllocations.push(admission);
      try {
      // A failed attempted opening remains closed to future restore. Never infer unused from missing Session in memory.
      if(!opened(partition))writeExclusive(openedPath(partition),{contract:'rph-partition-opened/v1',partition,browserStorageRoot:root});
      const original=target.fromPartition(partition,...args),actual=original.getStoragePath();
      if(!isAbsolute(actual??'')||basename(actual)!==partitionName(partition)||!same(fs.realpathSync(actual),actual))throw fail('CHECKPOINT_PARTITION_LAYOUT','actual original Session storage path differs from named partition');
      const parent=dirname(actual),rel=relative(root,parent);if(!rel||rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw fail('CHECKPOINT_PARTITION_LAYOUT','actual original Session parent outside approved root');
      if(!layout){const value={contract:'rph-original-partition-layout/v1',browserStorageRoot:root,parent};try{writeExclusive(layoutFile,value);}catch(error){if(error.code!=='EEXIST')throw error;}layout=readLayout();}
      if(!same(layout.parent,parent))throw fail('CHECKPOINT_PARTITION_LAYOUT','original Session allocation parent changed');
      admission.session=original;return original;
      } catch(error) {admission.error=error;throw error;}
    };
  }});
  const assertNeverOpened=storagePath=>{
    layout=readLayout();if(!layout||!same(dirname(storagePath),layout.parent))return false;
    const partition='persist:'+basename(storagePath);partitionName(partition);return !opened(partition);
  };
  return Object.freeze({trackedSession,assertNeverOpened,
    async closeAdmissionAndDrain(){allocationClosed=true;for(const row of acceptedAllocations){if(row.error)throw row.error;row.session.flushStorageData();await row.session.cookies?.flushStore();}return Object.freeze({contract:'normal-original-partition-drain/v1',admissionClosed:true,accepted:acceptedAllocations.length,flushed:acceptedAllocations.length});},
    async allocateRestoreTarget({scope:input,partition,nativeRevision,nativeAssertCurrent}){
      const selected=scope(input);if(partition!==browserStoragePartition(selected)||typeof nativeAssertCurrent!=='function')throw fail('CHECKPOINT_TARGET_SCOPE','exact original partition/CAS binding required');
      checkTrue(nativeAssertCurrent,'CHECKPOINT_TARGET_RETIRED','target native CAS retired');layout=readLayout();
      if(!layout)throw fail('CHECKPOINT_ORIGINAL_LAYOUT_UNAVAILABLE','original Session has not supplied a real storage parent');
      const storagePath=join(layout.parent,partitionName(partition));if(!assertNeverOpened(storagePath))throw fail('CHECKPOINT_TARGET_OPENED','target was ever opened by original Electron session');
      try{await io.lstat(storagePath);throw fail('CHECKPOINT_TARGET_EXISTS','restore target already exists');}catch(error){if(error.code!=='ENOENT')throw error;}
      const assertCurrent=()=>{checkTrue(nativeAssertCurrent,'CHECKPOINT_TARGET_RETIRED','target native CAS retired');if(!assertNeverOpened(storagePath))throw fail('CHECKPOINT_TARGET_OPENED','target opened after admission');return true;};
      assertCurrent();return Object.freeze({storageRoot:root,storagePath,nativeRevision,assertCurrent});
    },
  });
}

