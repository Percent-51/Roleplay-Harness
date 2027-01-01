import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { snapshotUnifiedMemory } from '../compatibility/charx-and-portable-backup.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { copy, fail } from './protocol.mjs';

export const PENDING_INPUT_KIND='cooperative.pending-input@1';
export const BRANCH_ORIGIN_KIND='cooperative.branch-origin@1';
export const OPENING_MESSAGE_ID='opening:__cooperative_initial__';

export function savedMessages({version,conversation,initialVersion,pendingInput}) {
  const messages=[{messageId:OPENING_MESSAGE_ID,role:'opening',checkpoint:{beforeVersion:initialVersion,afterVersion:initialVersion}}];
  for(const turn of conversation){
    const afterVersion=Number(/^turn-([1-9]\d*)-/.exec(turn.turnId)?.[1]);
    if(!Number.isSafeInteger(afterVersion))fail('SAVED_MESSAGE_INVALID','已提交楼缺真实turn/version');
    const checkpoint=turn.checkpoint??{beforeVersion:afterVersion-1,afterVersion};
    const binding={turnId:turn.turnId,requestId:turn.requestId,checkpoint};
    const revisions=turn.revisions?{revisions:turn.revisions}:{};
    messages.push({messageId:`player:${turn.turnId}`,role:'player',input:turn.input,...binding,...revisions},
      {messageId:`assistant:${turn.turnId}`,role:'assistant',text:turn.text,input:turn.input,...binding,...revisions});
  }
  if(pendingInput)messages.push({messageId:pendingInput.messageId,role:'player',input:pendingInput.input,
    checkpoint:{beforeVersion:pendingInput.beforeVersion,afterVersion:null},pending:true});
  return copy({version,messages,pendingInput:pendingInput??null});
}

export function selectSavedAnchor(frame,anchor,{regenerate=false}={}) {
  if(!anchor)return {version:frame.version,pendingInput:frame.pendingInput};
  const message=frame.messages.find(row=>row.messageId===anchor.messageId);
  if(!message)fail('SAVED_MESSAGE_NOT_FOUND','楼ID不属于当前实例已提交消息');
  if(regenerate&&message.role==='opening')fail('SAVED_MESSAGE_INVALID','开场没有可重生成的玩家输入');
  const before=message.role==='player'||regenerate;
  return {version:before?message.checkpoint.beforeVersion:message.checkpoint.afterVersion,
    pendingInput:before?{input:message.input,messageId:message.messageId,sourceRequestId:message.requestId??null,
      sourceTurnId:message.turnId??null,beforeVersion:message.checkpoint.beforeVersion}:null};
}

// 原SQLite逻辑格式；这是host-private导出，不经过玩家预算/目录过滤。
export function readKnowledgeSaveSurface({path,scope}) {
  const key=memoryV2ScopeKey(scope),legacy=JSON.stringify(['runtimeId','workId','sessionId','branchId'].map(name=>scope[name]));
  const db=openSqlite(path,{readOnly:true});
  try {
    const before=db.prepare('PRAGMA data_version').get().data_version;
    const available=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row=>row.name));
    const tables={};db.exec('BEGIN');
    try {
      for(const table of ['schema_version','memory_v2_workspace'])if(available.has(table))tables[table]=db.prepare(`SELECT * FROM ${table}`).all();
      for(const table of ['sources','completions','suspended_completions','repair_intents','memory_archive_entries','memory_archive_edits',
        'memory_archive_vectors','memory_v2_content','memory_v2_scopes','memory_v2_repair_observations']){
        if(available.has(table))tables[table]=db.prepare(`SELECT * FROM ${table} WHERE scope=? OR scope=?`).all(key,legacy);
      }
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    // 原完整保存面与portable下载资格分开；typed owner未接纳时保原错误，不丢原SQL资料。
    let snapshot=null,redactions=null,portableError=null;
    try{({snapshot,redactions}=snapshotUnifiedMemory(db));
      for(const rows of Object.values(snapshot.tables))rows.splice(0,rows.length,...rows.filter(row=>row.scope===key));
    }catch(error){portableError={code:error.code??error.name,message:error.message};}
    if(db.prepare('PRAGMA data_version').get().data_version!==before)fail('SAVE_KNOWLEDGE_CHANGED','知识来源与overlay读取期间发生新提交，请重新保存');
    return copy({scope,native:{kind:'sqlite',tables},snapshot,redactions,portableError});
  }finally{db.close();}
}
