import { existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { isDeepStrictEqual } from 'node:util';
import { ActorDispatchError } from '../harness-v1/agent-study/actor-dispatch.mjs';
import { instanceDirOf } from '../../harness-v1/sqlite-store.mjs';
import { copy, fail, text } from './protocol.mjs';

const dispatchFailureMessages=new Map([
  ['PLAYER_SCOPE_INVALID','玩家行动范围校验未通过，本次请求未提交。'],
  ['AUTH','模型连接拒绝了本次请求，未提交。'],
  ['MODEL_OUTPUT_BUDGET_EXHAUSTED','模型输出达到单次预算，本次请求未提交。'],
]);

// 接纳/失败旁表，不提交世界状态。成功只由原core完成记录确认。
export function createSqliteRequestJournal({dataRoot,now=()=>Date.now()}) {
  text(dataRoot,'dataRoot');
  return {open({instanceId,workId,workVersion}) {
    const file=join(instanceDirOf(dataRoot,instanceId),'state','request-state.sqlite');
    const existing=existsSync(file);mkdirSync(dirname(file),{recursive:true});
    const db=openSqlite(file);
    try{
      if(existing){
        const version=db.prepare('PRAGMA user_version').get().user_version;
        if(version!==1)fail('REQUEST_JOURNAL_FORMAT','请求状态库版本不匹配');
        const binding=db.prepare('SELECT instance_id,work_id,work_version FROM binding').all();
        if(binding.length!==1||binding[0].instance_id!==instanceId||binding[0].work_id!==workId||binding[0].work_version!==workVersion)
          fail('REQUEST_JOURNAL_BINDING','请求状态库作品绑定不匹配');
      }else{
        db.exec(`BEGIN IMMEDIATE;
          CREATE TABLE binding(instance_id TEXT NOT NULL,work_id TEXT NOT NULL,work_version TEXT NOT NULL,ordinal INTEGER NOT NULL);
          CREATE TABLE requests(request_id TEXT PRIMARY KEY,input_json TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('accepted','failed','cancelled')),
            attempt INTEGER NOT NULL,ordinal INTEGER NOT NULL,accepted_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,base_version INTEGER NOT NULL,error_json TEXT);
          PRAGMA user_version=1;`);
        db.prepare('INSERT INTO binding VALUES(?,?,?,0)').run(instanceId,workId,workVersion);db.exec('COMMIT');
      }
    }catch(error){try{db.exec('ROLLBACK');}catch{}db.close();throw error;}
    let closed=false;
    const ownedAttempts=new Map();
    const assertOpen=()=>{if(closed)fail('REQUEST_JOURNAL_CLOSED','请求状态库已关闭');};
    const rows=()=>{assertOpen();return db.prepare('SELECT * FROM requests ORDER BY ordinal').all().map(row=>({requestId:row.request_id,
      input:JSON.parse(row.input_json),status:row.status,attempt:row.attempt,acceptedAt:row.accepted_at,updatedAt:row.updated_at,baseVersion:row.base_version,
      ...(row.error_json?{error:JSON.parse(row.error_json)}:{})}));};
    return {durability:'persistent',scopedAttempts:true,list:()=>copy(rows()),begin(requestId,input,baseVersion=0){
      assertOpen();text(requestId,'requestId');
      if(!Number.isSafeInteger(baseVersion)||baseVersion<0)fail('REQUEST_JOURNAL_VERSION','接纳须关联原core准确版本');
      db.exec('BEGIN IMMEDIATE');
      try{
        const prior=db.prepare('SELECT input_json,attempt FROM requests WHERE request_id=?').get(requestId);
        if(prior&&!isDeepStrictEqual(JSON.parse(prior.input_json),input))
          fail('REQUEST_ID_CONFLICT','同一requestId不能替换已接纳玩家输入');
        const ordinal=db.prepare('UPDATE binding SET ordinal=ordinal+1 RETURNING ordinal').get().ordinal;
        const time=now(),attempt=(prior?.attempt??0)+1;
        db.prepare(`INSERT INTO requests VALUES(?,?,'accepted',?,?,?,?,?,NULL)
          ON CONFLICT(request_id) DO UPDATE SET status='accepted',attempt=excluded.attempt,ordinal=excluded.ordinal,
          accepted_at=excluded.accepted_at,updated_at=excluded.updated_at,base_version=excluded.base_version,error_json=NULL`)
          .run(requestId,JSON.stringify(input),attempt,ordinal,time,time,baseVersion);
        db.exec('COMMIT');
        ownedAttempts.set(requestId,attempt);
        return attempt;
      }catch(error){db.exec('ROLLBACK');throw error;}
    },settle(requestId,status,error){
      assertOpen();
      if(!['failed','cancelled'].includes(status))fail('REQUEST_JOURNAL_STATUS','旁表只记录失败/取消，成功沿原提交');
      const attempt=ownedAttempts.get(requestId);
      if(attempt===undefined)fail('REQUEST_JOURNAL_STATE','此句柄未接纳该请求');
      const result=db.prepare("UPDATE requests SET status=?,updated_at=?,error_json=? WHERE request_id=? AND attempt=? AND status='accepted'")
        .run(status,now(),JSON.stringify(publicRequestError(error,status)),requestId,attempt);
      ownedAttempts.delete(requestId);
      if(result.changes===0&&db.prepare('SELECT attempt FROM requests WHERE request_id=?').get(requestId)?.attempt>attempt)return false;
      if(result.changes!==1)fail('REQUEST_JOURNAL_STATE','请求接纳状态不存在或已收敛');
    },releaseAttempt(requestId,attempt){
      if(ownedAttempts.get(requestId)===attempt)ownedAttempts.delete(requestId);
    },close(){if(!closed){db.close();closed=true;}}};
  }};
}

function formatRequestError(error,status,causeCode) {
  const raw=error?.code??error?.name;
  const code=typeof raw==='string'&&/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(raw)?raw:'REQUEST_FAILED';
  const message=status==='failed'&&code==='ACTOR_DISPATCH_FAILED'?dispatchFailureMessages.get(causeCode):undefined;
  return {code,message:message??(status==='cancelled'?'本次请求已取消，未提交。':'本次请求失败，未提交。'),
    retryable:false,...(message?{causeCode}:{})};
}

export function publicRequestError(error,status='failed') {
  // 不把最先结算的一个错误冒称整个并发批次的唯一原因，也不展开任意 cause 链。
  const failures=error instanceof ActorDispatchError?error.failures:[];
  const causeCode=failures.length===1&&failures[0].kind==='call'?failures[0].error?.code:undefined;
  return formatRequestError(error,status,causeCode);
}

export function publicRequests({instanceId,workId,workVersion,journal,conversation,findCompleted,activeRequestId,activeAttempt}) {
  const completed=new Map(conversation.map(turn=>[turn.requestId,turn]));
  const admitted=journal.list();
  const entries=admitted.map(row=>{
    const entry={requestId:row.requestId,input:row.input,status:row.status,attempt:row.attempt,
      acceptedAt:row.acceptedAt,updatedAt:row.updatedAt};
    const turn=completed.get(row.requestId);
    if(turn){
      if(!isDeepStrictEqual(row.input,turn.input))fail('REQUEST_STATE_CONFLICT','请求接纳输入与原提交关联不一致');
      completed.delete(row.requestId);
      return {...entry,status:'succeeded',updatedAt:findCompleted(row.requestId)?.committedAt??entry.updatedAt,
        turnId:turn.turnId,text:turn.text};
    }
    const owned=row.requestId===activeRequestId&&(activeAttempt===undefined||activeAttempt===row.attempt);
    return {...entry,status:row.status==='accepted'?(owned?'running':'unknown'):row.status,
      ...(row.error?{error:formatRequestError(row.error,row.status,row.error.causeCode)}:{})};
  });
  // 开启前的旧成功记录可读；缺失失败接纳不据此补造。
  const legacy=[...completed.values()].map(turn=>({requestId:turn.requestId,input:turn.input,status:'succeeded',attempt:null,
    acceptedAt:null,updatedAt:findCompleted(turn.requestId)?.committedAt??null,turnId:turn.turnId,text:turn.text}));
  const requests=[...legacy,...entries];
  const lastAdmission=admitted.at(-1),lastUntracked=legacy.at(-1);
  const admissionVersion=lastAdmission?(findCompleted(lastAdmission.requestId)?.version??lastAdmission.baseVersion):null;
  const untrackedIsLater=lastUntracked&&(!lastAdmission||findCompleted(lastUntracked.requestId)?.version>admissionVersion);
  const latestRequestId=untrackedIsLater?lastUntracked.requestId:(entries.at(-1)?.requestId??null);
  return copy({instanceId,workId,workVersion,durability:journal.durability,
    latestRequestId,requests});
}
