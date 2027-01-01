import {randomBytes,randomUUID} from 'node:crypto';
const fail=(code,message)=>Object.assign(new Error(message),{code});
export const PACK_EXPORT_CAP_HEADER='x-rph-pack-export-cap';
/** Same native owner, no global task table. A page-only capability binds the
 * original issued descriptor/Connection and Node document before browser IO. */
export function createPackExportServerTail({instanceId,lifetimeId,descriptor,report=()=>{}}){
 if(!instanceId||!lifetimeId||typeof descriptor!=='function')throw new TypeError('Original native owner/instance/lifetime required');
 const pages=new Map(),tokens=new Map(),requests=new WeakMap();let retiring=false;
 const current=row=>{if(retiring||row.closing||descriptor(row.id)!==row.descriptor||row.descriptor.instanceId!==instanceId||row.descriptor.lifetimeId!==lifetimeId)throw fail('DSHT_PACK_EXPORT_STALE','素材导出文档或代际已退休');};
 function issuePage({id,connection}){const issued=descriptor(id);if(!connection||issued.instanceId!==instanceId||issued.lifetimeId!==lifetimeId)throw fail('DSHT_PACK_EXPORT_IDENTITY','素材导出必须使用本代原工作台');if(pages.has(id))throw fail('DSHT_PACK_EXPORT_DOCUMENT','素材工作台已有导出文档');const row={id,descriptor:issued,connection,documentId:randomUUID(),token:randomBytes(32).toString('base64url'),attached:false,closing:false,pending:new Set(),history:[],close:null};pages.set(id,row);tokens.set(row.token,row);return{documentId:row.documentId,token:row.token};}
 function validateDocument({id,documentId,connection,token}){const row=tokens.get(token);if(!row||row.id!==id||row.documentId!==documentId||row.connection!==connection)throw fail('DSHT_PACK_EXPORT_DOCUMENT','素材导出文档资格不符');return row;}
 function authenticate(input){const row=validateDocument(input);current(row);return row;}
 function attach(input){const row=authenticate(input);row.attached=true;return{attached:true};}
 function context(request,connection){const token=request.headers.get(PACK_EXPORT_CAP_HEADER);if(!token)return null;if(request.method!=='POST'||new URL(request.url).pathname!=='/api/dsh-asset-library/v2/control')throw fail('DSHT_PACK_EXPORT_METHOD','文档导出资格只允许原导出控制入口');const row=tokens.get(token);if(!row||row.connection!==connection||!row.attached)throw fail('DSHT_PACK_EXPORT_DOCUMENT','素材导出请求不是原已挂文档');current(row);return row;}
 function associate(request,row){if(!row||tokens.get(row.token)!==row)throw fail('DSHT_PACK_EXPORT_DOCUMENT','素材导出私有请求资格不符');requests.set(request,row);}
 function observe(row,run){current(row);const task=Promise.resolve().then(run);row.pending.add(task);void task.then(value=>{row.pending.delete(task);row.history.push({status:'settled',value});},error=>{row.pending.delete(task);row.history.push({status:'rejected',error});try{report(error);}catch{}});return task;}
 function assertMethod(request,method){const row=requests.get(request);if(row&&!['exportPack','exportPacks'].includes(method))throw fail('DSHT_PACK_EXPORT_METHOD','文档导出资格只允许原导出方法');return row;}
 function beginRetire(id){const row=pages.get(id);if(row)row.closing=true;}
 function drain(id){const row=pages.get(id);if(!row)return Promise.resolve({connected:false,settled:false});beginRetire(id);if(row.close)return row.close;const task=(async()=>{while(row.pending.size)await Promise.allSettled([...row.pending]);return{connected:true,settled:true,documentId:row.documentId};})();row.close=task;return task;}
 function readSettled(id,documentId){const row=pages.get(id);return{connected:!!row&&row.documentId===documentId,settled:!!row&&row.documentId===documentId&&row.closing&&row.pending.size===0};}
 function history(id){return pages.get(id)?.history.slice()??[];}
 async function retire(){retiring=true;for(const row of pages.values())row.closing=true;await Promise.allSettled([...pages.keys()].map(drain));tokens.clear();}
 return{issuePage,attach,validateDocument,context,associate,observe,assertMethod,beginRetire,drain,readSettled,history,retire};
}
