import { randomUUID } from 'node:crypto';

export const ASSET_WORKBENCH_FORMAT = 'dsh-native-asset-workbench@1';
const error = (code, message) => Object.assign(new Error(message), { code });
const exact = (input, fields) => input && typeof input === 'object' && !Array.isArray(input) && Object.keys(input).every(key => fields.includes(key));

/** Borrow the installed v2 owner. This ledger owns only manager-issued leases;
 * original pack reads/mutations/CAS continue through the authenticated transport. */
export function createNativeAssetWorkbenchOwner({ instanceId, lifetimeId, getAssetLibrary, authorizeCard, report = () => {} }) {
  if (![instanceId,lifetimeId].every(value => typeof value === 'string' && value) || typeof getAssetLibrary !== 'function') throw new TypeError('DSHT_ASSET_OWNER_INPUT');
  const records = new Map(); let retiring = false;
  const record = id => {
    const row = records.get(id);
    if (!row) throw error('DSHT_ASSET_DESCRIPTOR', '素材工作台身份已失效');
    return row;
  };
  const open = row => { if (retiring || row.state !== 'open') throw error('DSHT_CLOSING', '素材工作台正在关闭'); };
  function observe(row, run) {
    const task = Promise.resolve().then(run); row.pending.add(task);
    void task.then(() => row.pending.delete(task), failure => { row.pending.delete(task); report(failure); });
    return task;
  }
  function release(row, ticket) {
    if (row.releasing.has(ticket)) return row.releasing.get(ticket);
    if(row.released.has(ticket))return Promise.resolve({released:true});
    if (!row.leases.has(ticket)) throw error('DSHT_ASSET_LEASE_IDENTITY', '试听租约不属于本工作台');
    const task = observe(row, async () => { const value = await row.service.releaseLease(ticket); row.leases.delete(ticket); row.released.add(ticket);return value; });
    row.releasing.set(ticket,task); void task.then(() => row.releasing.delete(ticket), () => row.releasing.delete(ticket));
    return task;
  }
  const owner = {
    async issue(input = {}) {
      if (!exact(input,['cardContext'])) throw error('DSHT_ASSET_INPUT', '素材工作台只能由原上下文打开');
      if (retiring) throw error('DSHT_CLOSING', '素材工作台正在关闭');
      let cardContext;
      if (input.cardContext !== undefined) {
        if (typeof authorizeCard !== 'function') throw error('DSHT_ASSET_CARD_UNAVAILABLE', '尚未接入同卡存档权限');
        cardContext = await authorizeCard(input.cardContext);
        if (!cardContext || !['workId','sessionId','cardPath'].every(key => typeof cardContext[key] === 'string' && cardContext[key])) throw error('DSHT_ASSET_CARD_IDENTITY', '素材绑定必须使用同作品的真实存档');
      }
      if (retiring) throw error('DSHT_CLOSING', '素材工作台正在关闭');
      const service = getAssetLibrary();
      if (service?.apiVersion !== 2 || !['leaseMedia','releaseLease'].every(key => typeof service[key] === 'function')) throw error('DSHT_ASSET_OWNER_MISSING', '原素材库不可用');
      const id = randomUUID(), descriptor = Object.freeze({format:ASSET_WORKBENCH_FORMAT,id,instanceId,lifetimeId,...(cardContext ? {cardContext:Object.freeze({...cardContext})} : {})});
      records.set(id,{descriptor,service,state:'open',pending:new Set(),leases:new Set(),released:new Set(),releasing:new Map(),close:null,error:null,documentId:null,prepared:false,waitPrepared:null,resolvePrepared:null,documentError:null,closeAttempt:0});
      return descriptor;
    },
    lease(id, input, origin) {
      const row = record(id); open(row);
      if (!exact(input,['packId','hash']) || !['packId','hash'].every(key => typeof input[key] === 'string' && input[key]) || typeof origin !== 'string') throw error('DSHT_ASSET_INPUT', '试听只接受原素材包与媒体引用');
      return observe(row, async () => {
        const lease = await row.service.leaseMedia({...input,scope:'dsh-browser',origin});
        row.leases.add(lease.ticket);
        if (retiring || row.state !== 'open') { await release(row,lease.ticket); }
        return lease;
      });
    },
    release(id,input) {
      if (!exact(input,['ticket']) || typeof input.ticket !== 'string') throw error('DSHT_ASSET_INPUT', '释放只接受本工作台原租约');
      return release(record(id),input.ticket);
    },
    close(id) {
      const row = record(id);
      if (row.state === 'closed') return Promise.resolve({closed:true});
      if (row.close) return row.close;
      row.state='closing';row.closeAttempt++;row.documentError=null;
      row.close=(async()=>{
        if(row.documentId&&!row.prepared){row.waitPrepared??=new Promise(resolve=>{row.resolvePrepared=resolve;});await row.waitPrepared;
          if(row.documentError)throw row.documentError;}
        while(row.pending.size) await Promise.allSettled([...row.pending]);
        const results=await Promise.allSettled([...row.leases].map(ticket=>release(row,ticket)));
        const failed=results.find(result=>result.status==='rejected');
        if(failed)throw failed.reason;
        row.state='closed'; row.error=null; return {closed:true};
      })();
      void row.close.then(()=>{row.close=null;},failure=>{row.close=null;row.error=failure;report(failure);});
      return row.close;
    },
    async closeAll() {
      retiring=true;
      const results=await Promise.allSettled([...records.keys()].map(id=>owner.close(id)));
      const failures=results.filter(row=>row.status==='rejected').map(row=>row.reason);
      if(failures.length)throw failures.length===1?failures[0]:new AggregateError(failures,'素材工作台尚未释放');
      return {closed:true};
    },
    attach(id,input){const row=record(id);open(row);if(!exact(input,['documentId'])||!input.documentId||row.documentId&&row.documentId!==input.documentId)throw error('DSHT_ASSET_DOCUMENT','素材工作台已有原文档');row.documentId=input.documentId;return {attached:true};},
    poll(id,input){const row=record(id);if(!exact(input,['documentId'])||input.documentId!==row.documentId)throw error('DSHT_ASSET_DOCUMENT','素材文档不符');return {closing:row.state!=='open'||retiring,closeAttempt:row.closeAttempt};},
    prepared(id,input){const row=record(id);if(!exact(input,['documentId','error'])||input.documentId!==row.documentId)throw error('DSHT_ASSET_DOCUMENT','素材关闭回执不符');row.documentError=input.error?error(input.error.code||'DSHT_ASSET_CLOSE',input.error.message||'素材关闭未完成'):null;row.prepared=!row.documentError;row.resolvePrepared?.();if(row.documentError){row.waitPrepared=null;row.resolvePrepared=null;}return {prepared:row.prepared};},
    descriptor(id) { const row=record(id);open(row);return row.descriptor; },
    snapshot(id) { const row=record(id);return {state:row.state,pending:row.pending.size,leases:row.leases.size,error:row.error}; },
  };
  return owner;
}

/** The parent supplies a proven same-origin string; never accept browser scope,
 * file paths, arbitrary methods or an invented service from JSON. */
export async function dispatchNativeAssetWorkbench(owner, input, {origin} = {}) {
  if (!exact(input,['action','id','input'])) throw error('DSHT_ASSET_INPUT','素材动作格式无效');
  if(input.action==='open') { if(input.id!==undefined)throw error('DSHT_ASSET_INPUT','不能指定工作台身份');return owner.issue(input.input); }
  if(typeof input.id!=='string')throw error('DSHT_ASSET_DESCRIPTOR','缺少原工作台身份');
  if(['attach','poll','prepared'].includes(input.action))return owner[input.action](input.id,input.input);
  if(input.action==='lease')return owner.lease(input.id,input.input,origin);
  if(input.action==='release')return owner.release(input.id,input.input);
  if(input.action==='close') { if(input.input!==undefined)throw error('DSHT_ASSET_INPUT','关闭不能附加输入');return owner.close(input.id); }
  throw error('DSHT_ASSET_INPUT','未知素材工作台动作');
}
