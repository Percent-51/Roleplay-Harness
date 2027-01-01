import path from 'node:path';
import {stat} from 'node:fs/promises';
import {statSync} from 'node:fs';
import {createStUnifiedMemoryReader} from '../unified-memory-binding.mjs';
import {fail} from './budget.mjs';
const stamp=info=>[info.dev,info.ino,info.size,info.mtimeNs,info.ctimeNs].map(String).join(':');
/** Original JSONL reader, plus a final synchronous atomic-file witness; no copy/store/index. */
export function createHistoryNativeReader(dataRoot){
  const read=createStUnifiedMemoryReader(dataRoot),root=path.resolve(dataRoot);
  return async scope=>{const file=path.join(root,'default-user','chats',scope.workId.replace('.png',''),scope.sessionId+'.jsonl');
    if(['workId','sessionId'].some(key=>typeof scope[key]!=='string'||!scope[key]||scope[key]==='.'||scope[key]==='..'||/[\\/\x00-\x1f<>:"|?*]/u.test(scope[key])))throw fail('ST_INVALID_ID','原JSONL身份非法');
    const before=await stat(file,{bigint:true}),records=await read(scope),after=await stat(file,{bigint:true});
    if(stamp(before)!==stamp(after))throw fail('ST_HISTORY_NATIVE_CHANGED','原JSONL在读取中改变，保原错误不重读');
    const witness=stamp(after);return Object.freeze({records,file,assertCurrent(){if(stamp(statSync(file,{bigint:true}))!==witness)throw fail('ST_HISTORY_NATIVE_CHANGED','原JSONL同步见证已改变');return true;}});
  };
}
