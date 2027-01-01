import {randomUUID} from 'node:crypto';
import {createPackExportServerTail} from './pack-export-server-tail.mjs';
const failure=(code,message)=>Object.assign(new Error(message),{code});

/** Constructor-only renderer callback. Browser fields never issue a capability.
 * Original entry/surface objects and their document/version remain the owner. */
export function createCardPackExportOwner({instanceId,lifetimeId,connection,readIdentity,report=()=>{}}){
  if(!instanceId||!lifetimeId||!connection||typeof readIdentity!=='function')throw new TypeError('Original renderer/Connection required');
  const rows=new Map(),surfaces=new WeakMap();let retiring=false;
  const assertDocument=row=>{
    const identity=readIdentity(row.input);
    if(identity.workId!==row.entry.workId||identity.sessionId!==row.entry.sessionId||row.surface.documentId!==row.input.documentId||row.surface.version!==row.input.surfaceVersion||row.surface.value.kind!=='execution')throw failure('DSHT_PACK_EXPORT_DOCUMENT','本卡导出文档已变化');
    return row;
  };
  const tail=createPackExportServerTail({instanceId,lifetimeId,report,descriptor:id=>{
    const row=rows.get(id);if(!row)throw failure('DSHT_PACK_EXPORT_DOCUMENT','本卡导出文档未签发');assertDocument(row);
    if(retiring||row.entry.prepared||row.entry.command||row.entry.initializationClose)throw failure('DSHT_CLOSING','本卡正在保存关闭');
    return row.descriptor;
  }});
  function attach({entry,surface,input}){
    if(retiring)throw failure('DSHT_CLOSING','本卡导出正在退休');
    if(input.surfaceId!=='@native-execution'||surface.value.kind!=='execution')return undefined;
    let row=surfaces.get(surface)??[...rows.values()].find(value=>value.entry===entry&&value.input.ticket===input.ticket&&value.input.documentId===input.documentId&&value.input.surfaceVersion===surface.version);
    if(row){row.surface=surface;surfaces.set(surface,row);assertDocument(row);if(row.input.documentId!==input.documentId)throw failure('DSHT_PACK_EXPORT_DOCUMENT','原本卡导出文档仍持有资格');return row.cap;}
    const id=randomUUID(),document=Object.freeze({...input,surfaceVersion:surface.version});
    row={id,entry,surface,input:document,descriptor:Object.freeze({id,instanceId,lifetimeId})};rows.set(id,row);surfaces.set(surface,row);assertDocument(row);
    row.cap=Object.freeze({id,...tail.issueDocument({id,documentId:document.documentId,connection})});return row.cap;
  }
  const selected=input=>{const identity=readIdentity(input);const row=[...rows.values()].find(value=>value.input.ticket===input.ticket&&value.input.documentId===input.documentId&&value.input.surfaceVersion===input.surfaceVersion);if(!row||input.surfaceId!==row.input.surfaceId||identity.workId!==row.entry.workId||identity.sessionId!==row.entry.sessionId||(input.sessionId!==undefined&&input.sessionId!==row.entry.sessionId))throw failure('DSHT_PACK_EXPORT_DOCUMENT','本卡导出必须属于原执行文档');return assertDocument(row);};
  function drain(input){return tail.drain(selected(input).id);}
  function resumeTicket(ticket){for(const row of rows.values())if(row.input.ticket===ticket){assertDocument(row);tail.resumeDocument(row.id);}}
  function beginTicket(ticket){for(const row of rows.values())if(row.input.ticket===ticket)tail.beginRetire(row.id);}
  function command({ticket,kind,phase}){if(phase==='begin'&&['beforeSubmit','prepareClose','prepareRetire','detach'].includes(kind))beginTicket(ticket);if(phase==='completed'&&['beforeSubmit','resume','resumeRetire'].includes(kind))resumeTicket(ticket);}
  async function drainTicket(ticket){beginTicket(ticket);await Promise.allSettled([...rows.values()].filter(row=>row.input.ticket===ticket).map(row=>tail.drain(row.id)));}
  async function retireTicket(ticket){await drainTicket(ticket);for(const row of rows.values())if(row.input.ticket===ticket){await tail.retireDocument(row.id);surfaces.delete(row.surface);rows.delete(row.id);}}
  async function retire(){retiring=true;await tail.retire();}
  return {attach,command,drain,resumeTicket,beginTicket,drainTicket,retireTicket,retire,
    context:tail.context,associate:tail.associate,observe:tail.observe,assertMethod:tail.assertMethod,
    history:input=>tail.history(selected(input).id),beginRetire(){retiring=true;for(const row of rows.values())tail.beginRetire(row.id);}};
}
