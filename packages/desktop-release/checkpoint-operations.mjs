import * as nativeFs from 'node:fs/promises';
import {isAbsolute,join,resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {randomUUID} from 'node:crypto';
import {CHECKPOINT_CONTRACT,createOfflinePartitionExecutor} from './browser-storage-checkpoints/index.mjs';

export const OPS_OUTCOME_CONTRACT='rph-trusted-checkpoint-ops-outcome/v1';
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(code,message)=>Object.assign(new Error(message),{code});
const clone=v=>JSON.parse(JSON.stringify(v));
const errorRecord=e=>({name:e?.name??'Error',code:e?.code??null,message:e?.message??String(e)});
function note(primary,phase,error){
  if(primary&&typeof primary==='object'){
    try{(primary.checkpointOpsDiagnostics??=[]).push({phase,error});}catch{}
  }
}
function identity(productId,operationId,accepted){
  if(!idPattern.test(operationId??'')||typeof productId!=='string'||!productId)throw fail('OPS_OUTCOME_ID_INVALID','trusted product and opaque operation required');
  if(accepted&&(accepted.contract!==CHECKPOINT_CONTRACT||accepted.operationId!==operationId||accepted.generation?.productId!==productId))throw fail('OPS_OUTCOME_ASSOCIATION_INVALID','accepted product/generation/operation mismatch');
}
async function directory(fs,p){
  if(!isAbsolute(p??''))throw fail('OPS_OUTCOME_PATH_INVALID','ops-owned absolute outcome root required');
  const target=resolve(p),s=await fs.lstat(target);
  if(!s.isDirectory()||s.isSymbolicLink()||resolve(await fs.realpath(target)).toLowerCase()!==target.toLowerCase())throw fail('OPS_OUTCOME_PATH_INVALID','private directory cannot traverse links');
  return target;
}
async function exists(fs,p){try{await fs.lstat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
async function writeFlushed(fs,p,v){
  const handle=await fs.open(p,'wx',0o600);let primary;
  try{await handle.writeFile(JSON.stringify(v,null,2)+'\n','utf8');await handle.sync();}
  catch(e){primary=e;throw e;}
  finally{try{await handle.close();}catch(e){if(primary)note(primary,'record-close',e);else throw e;}}
}
async function quarantine(fs,p,error){
  try{if(await exists(fs,p))await fs.rename(p,p+'.failed-'+randomUUID());}
  catch(e){note(error,'publication-isolation',e);}
}
async function publish(fs,dir,envelope){
  const pending=join(dir,'result.pending.json'),final=join(dir,'result.json');
  // Final hard-link publication only after both private records write/sync/close fulfilled. No awaited work after the final link.
  try{await writeFlushed(fs,pending,envelope);await fs.rename(pending,final);await writeFlushed(fs,join(dir,'delivery.pending.json'),envelope);await fs.link(join(dir,'delivery.pending.json'),join(dir,'delivery.json'));}
  catch(error){
    await quarantine(fs,join(dir,'delivery.json'),error);await quarantine(fs,join(dir,'delivery.pending.json'),error);await quarantine(fs,final,error);await quarantine(fs,pending,error);
    try{await writeFlushed(fs,join(dir,'publication-failed.json'),{contract:OPS_OUTCOME_CONTRACT,operationId:envelope.operationId,error:errorRecord(error)});}
    catch(e){note(error,'publication-failure-record',e);}
    throw error;
  }
}

export async function createCheckpointOutcomeOperations({
  journalRoot,outcomeRoot,productId,authorizeOutcomeRead,withExclusiveProductOperation,withOfflineProduct,
  fileSystem=nativeFs,coreFileSystem=nativeFs,
}){
  if([authorizeOutcomeRead,withExclusiveProductOperation,withOfflineProduct].some(v=>typeof v!=='function'))throw new TypeError('trusted reader authorization, existing exclusive operation and normal offline lifetime required');
  identity(productId,'00000000-0000-4000-8000-000000000000');
  const fs=fileSystem,root=await directory(fs,outcomeRoot),operations=join(root,'operations');
  try{await fs.mkdir(operations,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  await directory(fs,operations);
  async function readTrustedExecutionOutcome({operationId,accepted}){
    identity(productId,operationId,accepted);
    if(!accepted||await authorizeOutcomeRead(Object.freeze({productId,operationId,accepted:clone(accepted)}))!==true)throw fail('OPS_OUTCOME_READ_REJECTED','current trusted product read authorization required');
    const dir=join(operations,operationId);
    if(!await exists(fs,dir))return {status:'unknown'};
    await directory(fs,dir);
    if(await exists(fs,join(dir,'publication-failed.json')))return {status:'unknown'};
    const recordPath=join(dir,'result.json');
    if(!await exists(fs,recordPath)||!await exists(fs,join(dir,'delivery.json')))return {status:'unknown'};
    const envelope=JSON.parse(await fs.readFile(recordPath,'utf8'));
    const delivery=JSON.parse(await fs.readFile(join(dir,'delivery.json'),'utf8'));
    if(!isDeepStrictEqual(envelope,delivery))throw fail('OPS_OUTCOME_RECORD_INVALID','unsettled ops result delivery');
    if(envelope.contract!==OPS_OUTCOME_CONTRACT||envelope.productId!==productId||envelope.operationId!==operationId||!envelope.accepted||!isDeepStrictEqual(envelope.accepted,accepted))throw fail('OPS_OUTCOME_ASSOCIATION_INVALID','persisted result differs from exact accepted generation/operation');
    const outcome=envelope.outcome;
    if(outcome?.status==='completed'){
      if(Object.keys(outcome).length!==2||outcome.receipt?.status!=='completed'||outcome.receipt.contract!==CHECKPOINT_CONTRACT||!isDeepStrictEqual(outcome.receipt.accepted,accepted))throw fail('OPS_OUTCOME_RECORD_INVALID','completed outcome requires exact private core receipt');
      return clone(outcome);
    }
    if(!['failed','unknown'].includes(outcome?.status))throw fail('OPS_OUTCOME_RECORD_INVALID','unknown result status');
    return clone(outcome);
  }
  async function execute(operationId){
    identity(productId,operationId);
    const dir=join(operations,operationId);let accepted,claimed=false,receipt;
    try{
      receipt=await withExclusiveProductOperation(Object.freeze({productId,operationId}),async()=>{
        // Single wx claim rejects duplicate execution. Copy is entirely inside existing exclusive lifetime.
        await fs.mkdir(dir,{mode:0o700});claimed=true;
        await writeFlushed(fs,join(dir,'attempt.json'),{contract:OPS_OUTCOME_CONTRACT,productId,operationId,status:'executing'});
        const executor=await createOfflinePartitionExecutor({journalRoot,fileSystem:coreFileSystem,readTrustedExecutionOutcome,
          withOfflineProduct:async(a,work)=>{identity(productId,operationId,a);accepted=clone(a);return withOfflineProduct(a,work);}});
        return executor.execute(operationId);
      });
    }catch(primary){
      // Includes original core failure and original exclusive-lifetime release failure.
      // Only this invocation's claimed directory can receive its failure record.
      if(claimed&&accepted){
        try{await publish(fs,dir,{contract:OPS_OUTCOME_CONTRACT,productId,operationId,accepted:accepted??null,outcome:{status:'failed',error:errorRecord(primary)}});}
        catch(e){note(primary,'failed-execution-result',e);}
      }
      throw primary;
    }
    identity(productId,operationId,receipt.accepted);
    if(receipt.contract!==CHECKPOINT_CONTRACT||receipt.status!=='completed')throw fail('OPS_OUTCOME_RECORD_INVALID','core fulfillment returned invalid receipt');
    try{await publish(fs,dir,{contract:OPS_OUTCOME_CONTRACT,productId,operationId,accepted:clone(receipt.accepted),outcome:{status:'completed',receipt:clone(receipt)}});}
    catch(primary){
      // Diagnostic attachment must never replace a non-extensible original publication Error.
      try{primary.executionFulfilled=true;}catch{}
      try{primary.executionReceipt=receipt;}catch{}
      throw primary;
    }
    // Publication is after the existing exclusive operation Promise fulfilled. No late release Error can re-sign failure as success.
    return receipt;
  }
  return Object.freeze({execute,readTrustedExecutionOutcome});
}