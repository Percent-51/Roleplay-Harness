import { createCreatorDocumentWorkbenchClient } from '../../../scripts/creator-document-public-view.mjs';
import { equalCheckpoint } from '../../../scripts/creator-project-store.mjs';

const mutable = ['propose','revise','reject','confirm','reconcile'];
const text = value => typeof value==='string'&&Boolean(value);
const fail = (code,message) => { throw Object.assign(new Error(message),{code}); };

/** Trusted caller takes sole ownership of session. Public methods may only be
 * reached through this facade, never a second raw authoring RPC on that root. */
export function bindCreatorProjectToNativeOwner({session,native,descriptionId,origin,authorize,createDraftRollbackInput}={}) {
  if(typeof native?.withReservation!=='function'||typeof authorize!=='function'||!text(descriptionId)||
    typeof session?.close!=='function'||typeof session?.exportConfirmed!=='function')throw new TypeError('Real Creator Session and native owner required');
  const projected=createCreatorDocumentWorkbenchClient({session});
  const projectId=session.getState().projectId;
  const source=origin===null?null:Object.freeze({...origin});
  let occupied=false,closed=false,closing=false,nativeRevoked=false,applied,applySent=false,previewSent=false,previewReceipt,appliedReceiptScope,appliedReceiptError,appliedReceiptStatus;

  function allowed(operation) {
    if(closed||closing&&operation!=='close')fail('PROJECT_NOT_OPEN','制作项目正在关闭或已关闭');
    if(authorize({operation,projectId,origin:source})!==true)fail('CREATOR_PROJECT_FORBIDDEN','当前账号无权操作该制作项目');
  }
  async function exclusive(operation,task) {
    allowed(operation);
    if(occupied||(operation!=='read-preview'&&native.awaitingNative))fail('CREATOR_PROJECT_BUSY','制作项目仍在等原生回执');
    occupied=true;
    try{return await task();}finally{occupied=false;}
  }
  function confirmed(checkpoint) {
    const fixed=structuredClone(checkpoint), state=session.getState();
    if(state.status!=='idle'||!equalCheckpoint(state.checkpoint,fixed)||fixed.projectId!==projectId){
      fail('CHECKPOINT_STALE','本次确认已变更，请先读取原项目');
    }
    return session.exportConfirmed({expected:fixed});
  }
  const send=(lease,operation,body)=>lease.request({operation,projectId,descriptionId,...body});
  const workbench=Object.freeze({
    getState(){allowed('state');return projected.getState();},
    ...Object.fromEntries(mutable.map(name=>[name,(...args)=>exclusive(name,()=>projected[name](...args))])),
  });
  const consume=(operation,checkpoint,task)=>exclusive(operation,()=>{
    const snapshot=confirmed(checkpoint);
    if(!applied||!equalCheckpoint(applied.checkpoint,snapshot.checkpoint))fail('CREATOR_NOT_APPLIED','先应用本次确认的独立副本');
    return native.withReservation(operation==='preview'?source:null,lease=>task(lease,applied),{requireFreshOrigin:operation==='preview'});
  });
  return Object.freeze({projectId,workbench,
    ...(typeof createDraftRollbackInput==='function'&&{rollbackDraftTimeline(input){
      const captured=structuredClone(input);
      return exclusive('propose',()=>projected.propose(createDraftRollbackInput(captured,session.getState())));
    }}),
    // The guided close owner freezes its draft only after this real revoke.
    // A failed revoke leaves authoring usable; a failed local release does not.
    isNativeRevoked:()=>nativeRevoked,
    apply(checkpoint){return exclusive('apply',()=>{
      const snapshot=confirmed(checkpoint);
      if(applySent)fail('CREATOR_APPLY_DISPATCHED','已有原生应用派发，请核对原结果，不重复写入');
      return native.withReservation(source,async lease=>{
        let receiptScope=null,receiptError;
        try{
          if(native.capabilities?.confirmedProjectOpen===true&&typeof native.captureConfirmedProjectScope==='function')
            receiptScope=native.captureConfirmedProjectScope();
        }catch(error){receiptError=error;}
        allowed('apply');applySent=true;
        const result=await send(lease,'apply',{confirmed:snapshot});
        if(result?.applied!==true||!text(result.workId)||result.workId===source?.workId)fail('CREATOR_APPLY_REPLY_INVALID','原生未确认独立副本');
        applied=Object.freeze({workId:result.workId,checkpoint:snapshot.checkpoint});
        appliedReceiptScope=receiptScope;appliedReceiptError=receiptError;
        return {applied:true,workId:applied.workId};
      },{requireFreshOrigin:source!==null});
    });},
    ...(typeof native.recoverAppliedReceiptStatus==='function'&&{async prepareAppliedReceiptRead(){
      allowed('state');
      if(occupied)fail('CREATOR_PROJECT_BUSY','制作项目仍有操作');
      if(!applied||!appliedReceiptScope||appliedReceiptError!==undefined||appliedReceiptStatus)return;
      occupied=true;
      try{
        const checkpoint=structuredClone(applied.checkpoint);
        const current=()=>{
          appliedReceiptScope.assertCurrent();allowed('state');confirmed(checkpoint);
          if(source!==null){const origin=native.readOrigin();
            if(!origin||origin.runtimeId!==source.runtimeId||origin.workId!==source.workId||origin.sessionId!==source.sessionId)
              fail('CREATOR_ORIGIN_CHANGED','当前原档与成功应用来源不同');}
        };
        current();
        const terminal=await native.recoverAppliedReceiptStatus({projectId,descriptionId,origin:source,checkpoint});
        if(terminal)appliedReceiptStatus=terminal;
        current();
      }finally{occupied=false;}
    }}),
    readAppliedReceipt(){return exclusive('state',async()=>{
      if(!applied)return null;
      if(appliedReceiptError!==undefined)throw appliedReceiptError;
      if(!appliedReceiptScope)return null;
      const checkpoint=structuredClone(applied.checkpoint),workId=applied.workId;
      const currentReceipt=()=>{
        appliedReceiptScope.assertCurrent();allowed('state');confirmed(checkpoint);
        if(source!==null){
          const origin=native.readOrigin();
          if(!origin||origin.runtimeId!==source.runtimeId||origin.workId!==source.workId||origin.sessionId!==source.sessionId)
            fail('CREATOR_ORIGIN_CHANGED','当前原档与成功应用来源不同');
        }
      };
      currentReceipt();
      return native.withReservation(source,async lease=>{
        currentReceipt();
        if(appliedReceiptStatus?.ok===false)throw appliedReceiptStatus.error;
        const status=appliedReceiptStatus?.ok===true?appliedReceiptStatus.value
          : await lease.request({operation:'status',projectId,descriptionId},{appliedReceiptCheckpoint:checkpoint});
        currentReceipt();
        if(status?.revoked!==false||status?.applied?.applied!==true||status.applied.workId!==workId){
          fail('CREATOR_APPLIED_RECEIPT_STALE','原成功应用不再对应本次确认，请核对原结果，不重复写入');
        }
        appliedReceiptStatus=undefined;
        return {projectId,checkpoint,applied:true,workId};
      },{requireFreshOrigin:source!==null});
    });},
    download(checkpoint){return consume('download',checkpoint,async(lease,copy)=>{
      allowed('download');
      const result=await send(lease,'download',{checkpoint:copy.checkpoint});
      const archive=result?.archive;
      if(result?.workId!==copy.workId||!text(archive?.bytesBase64)||!archive?.name?.endsWith('.dshcard')){
        fail('CREATOR_ARCHIVE_REPLY_INVALID','原包不属于已确认的工作副本');
      }
      return {workId:copy.workId,bytes:Buffer.from(archive.bytesBase64,'base64'),filename:archive.name,contentType:archive.contentType};
    });},
    preview(checkpoint){return consume('preview',checkpoint,async(lease,copy)=>{
      allowed('preview');
      if(previewSent)fail('CREATOR_PREVIEW_DISPATCHED','试玩档已经派发，请核对原回执，不再开局');
      previewSent=true;
      let value;
      try { value=await send(lease,'preview',{checkpoint:copy.checkpoint}); }
      catch(error) {
        if(error?.code==='DSHT_CREATOR_OWNER_UNKNOWN')previewReceipt=error;
        throw error;
      }
      const target=value?.target;
      if(target?.runtimeId!=='dsh-tavern'||target.workId!==copy.workId||target.intent!=='resume'||!text(target.sessionId)){
        fail('CREATOR_PREVIEW_REPLY_INVALID','原生没有返回准确的同副本试玩会话');
      }
      // The successful native result can outlive delivery of the parent HTTP reply.
      // Keep the exact private object; the binding registered it after IPC success.
      previewReceipt=value;
      return {runtimeId:'dsh-tavern',workId:copy.workId,sessionId:target.sessionId,intent:'resume'};
    });},
    readPreview(checkpoint){return exclusive('read-preview',async()=>{
      const snapshot=confirmed(checkpoint);
      if(!applied||!equalCheckpoint(applied.checkpoint,snapshot.checkpoint))fail('CREATOR_NOT_APPLIED','先应用本次确认的独立副本');
      if(!previewReceipt||nativeRevoked||native.capabilities?.recoverPreview!==true||typeof native.recoverPreviewReceipt!=='function') {
        fail('CREATOR_PREVIEW_RECEIPT_SCOPE','没有可核对的原试玩请求');
      }
      const {target,nativeFailure}=await native.recoverPreviewReceipt(source,previewReceipt);
      allowed('read-preview');
      confirmed(checkpoint);
      if(target?.runtimeId!=='dsh-tavern'||target.workId!==applied.workId||target.intent!=='resume'||!text(target.sessionId)) {
        fail('CREATOR_PREVIEW_RECEIPT_NOT_FOUND','未核对到本次副本的试玩档');
      }
      return {target:{runtimeId:'dsh-tavern',workId:applied.workId,sessionId:target.sessionId,intent:'resume'},nativeFailure};
    });},
    close(){return exclusive('close',async()=>{
      closing=true;
      // Complete the private revoke while the owner is still valid. If closing
      // the local Session then fails, retry its release, not the revoke.
      if(!nativeRevoked&&native.capabilities){
        await native.withReservation(null,lease=>send(lease,'revoke',{}));nativeRevoked=true;
      }
      await session.close();closed=true;
      return {closed:true};
    });},
  });
}
