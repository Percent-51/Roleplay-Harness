import {isDeepStrictEqual} from 'node:util';
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
const text=value=>typeof value==='string'&&Boolean(value.trim());

/** A private observer on the already captured author request, never a new lease. */
export function createDshAuthorCancelObservation({input,assertCurrent,request}){
  if(input.operation!=='author'||!text(input.projectId)||!text(input.descriptionId)||
      !/^dialogue:[1-9]\d*$/u.test(input.openingGuideTurn??''))return null;
  const scope=Object.freeze({projectId:input.projectId,descriptionId:input.descriptionId,openingGuideTurn:input.openingGuideTurn});
  return async (operation,turn)=>{
    if(!['cancel-author','read-author-cancel'].includes(operation)||turn!==scope.openingGuideTurn)
      fail('DSHT_AUTHOR_CANCEL_SCOPE','观察请求不是本次原作者回合');
    assertCurrent();
    let value;
    try{value=await request({operation,...scope});}
    catch(error){assertCurrent();throw error;}
    assertCurrent();return value;
  };
}

export function validateDshAuthorCancelledReceipt(receipt,{projectId,descriptionId,turn}){
  if(!exact(receipt,['projectId','descriptionId','turn','sessionId','status','cancelRequested'])||
      receipt.projectId!==projectId||receipt.descriptionId!==descriptionId||receipt.turn!==turn||
      !text(receipt.sessionId)||receipt.status!=='cancelled'||receipt.cancelRequested!==true)
    fail('DSHT_AUTHOR_CANCEL_UNCONFIRMED','原作者取消没有本笔已释放的准确回执');
  const {descriptionId:_private,...proof}=receipt;return Object.freeze(proof);
}

export function validateDshAuthorCancelledProof(proof,error,{projectId,turn}){
  if(!exact(proof,['projectId','turn','sessionId','status','cancelRequested'])||proof.projectId!==projectId||
      proof.turn!==turn||!text(proof.sessionId)||proof.status!=='cancelled'||proof.cancelRequested!==true||
      error?.code!=='DSHT_CREATOR_AUTHOR_CANCELLED')fail('DSHT_AUTHOR_CANCEL_UNCONFIRMED','本笔工坊取消尚未由原父端确认');
}

export const publicDshAuthorCancellation=receipt=>Object.freeze({turn:receipt.turn,status:receipt.status,cancelRequested:receipt.cancelRequested});

export function validateDshAuthorFailedReceipt(receipt,error,{projectId,descriptionId,turn}){
  if(!exact(receipt,['projectId','descriptionId','turn','sessionId','status','agentDisposed','leaseReleased'])||
      receipt.projectId!==projectId||receipt.descriptionId!==descriptionId||receipt.turn!==turn||
      !text(receipt.sessionId)||receipt.status!=='failed'||receipt.agentDisposed!==true||receipt.leaseReleased!==true||
      error?.code!=='DSHT_CREATOR_AGENT_INCOMPLETE')
    fail('DSHT_AUTHOR_FAILURE_UNCONFIRMED','原作者失败没有本笔完整释放回执');
  const {descriptionId:_private,...proof}=receipt;return Object.freeze(proof);
}
export function validateDshAuthorFailedProof(proof,error,{projectId,turn}){
  if(!exact(proof,['projectId','turn','sessionId','status','agentDisposed','leaseReleased'])||
      proof.projectId!==projectId||proof.turn!==turn||!text(proof.sessionId)||proof.status!=='failed'||
      proof.agentDisposed!==true||proof.leaseReleased!==true||error?.code!=='DSHT_CREATOR_AGENT_INCOMPLETE')
    fail('DSHT_AUTHOR_FAILURE_UNCONFIRMED','本笔原作者失败尚未由原父端确认');
}
