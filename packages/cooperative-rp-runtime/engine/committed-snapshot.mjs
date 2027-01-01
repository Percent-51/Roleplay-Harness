// 提交快照、历史当轮Work与包身份；不拥有存储或新提交。
import { isDeepStrictEqual } from 'node:util';
import { fail } from '../protocol.mjs';
import { encounterWork } from '../encounters.mjs';

export const SNAPSHOT_KIND = 'cooperative.snapshot@1';

export function lastSnapshot(records) {
  return [...records].reverse().find(record => record?.kind === SNAPSHOT_KIND);
}

export function publicTurnWork(work){
  return completed=>{
    const snapshot=lastSnapshot(completed.worldRecords);
    if(snapshot?.requestId!==completed.requestId||!isDeepStrictEqual(snapshot.state.work,work))
      fail('WORK_BINDING_MISMATCH','该历史回合没有同一作品绑定的保存面');
    return encounterWork(work,snapshot.state);
  };
}

export function packageBinding(work, workPrograms){
  return {packageId:`cooperative-rp-runtime.${work.id}`,
    packageDigest:JSON.stringify({runtime:'cooperative-rp-runtime@1',workId:work.id,workVersion:work.version,
      ...(workPrograms?{workProgram:workPrograms.binding}:{})})};
}
