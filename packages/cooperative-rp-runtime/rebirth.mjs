import { copy, fail } from './protocol.mjs';
import { initialState, Materials } from './materials.mjs';
import { initialHardState } from './soft-hard-state.mjs';
import { advanceWorldNodes } from './world-nodes.mjs';
import { sceneIdentityBook } from './scene-generation.mjs';

export const REBIRTH_COMMAND = '/rebirth';
const DAY_MINUTES = 1440;

export function validateRebirth(work,{fields,string,invalid}) {
  if(!Object.hasOwn(work,'rebirth'))return;
  const path='work.rebirth',policy=work.rebirth;
  fields(policy,['opening','returnMinuteOfDay','epochMinuteOfDay','rebuildHardState'],path);
  string(policy.opening,`${path}.opening`);
  if(Object.hasOwn(policy,'rebuildHardState')&&typeof policy.rebuildHardState!=='boolean')
    invalid(`${path}.rebuildHardState`,'须为 boolean；仅 true 启用跨世硬状态重建');
  for(const key of ['returnMinuteOfDay','epochMinuteOfDay'])if(!Number.isSafeInteger(policy[key])||policy[key]<0||policy[key]>=DAY_MINUTES)
    invalid(`${path}.${key}`,'须为当天第 0–1439 分钟');
  if(!work.sceneDanger)invalid(path,'轮回须绑定本作品可实际提交的死亡规则');
}

export function nextRebirthMinute(minute,{returnMinuteOfDay,epochMinuteOfDay}) {
  // Same strict-next daily boundary as the source clock; an exact hit waits until tomorrow.
  const phase=(minute%DAY_MINUTES+epochMinuteOfDay)%DAY_MINUTES;
  const delta=(returnMinuteOfDay-phase+DAY_MINUTES)%DAY_MINUTES || DAY_MINUTES;
  const next=minute+delta;
  if(!Number.isSafeInteger(next))fail('REBIRTH_INVALID','下一次轮回时刻越界');
  return next;
}

export function isRebirthCommand(work,input) {
  return !!work.rebirth&&input.text.trim()===REBIRTH_COMMAND;
}

export function rebirthStatus(work,state) {
  if(!work.rebirth)return {};
  return {lifecycle:{cycle:state.lifecycle.cycle,status:state.sceneDanger.death?'dead':'active'}};
}

export function reincarnate(work,state,input,requestId) {
  const playerId=work.play.playerEntityId, death=state.sceneDanger.death;
  if(input.communications.length || input.operation !== undefined)fail('REBIRTH_INVALID','轮回只接受单独的玩家确认，不能附带发言或UI动作');
  if(!death)fail('REBIRTH_REQUIRES_DEATH','只有已结束的一世才能轮回');
  const deathSource=state.records.find(row=>row.id===death.sourceId);
  if(state.actors[playerId].alive!==false||death.at!==state.time||!deathSource?.readerVisible||
    deathSource.time!==death.at||!deathSource.knownBy.includes(playerId))fail('REBIRTH_INVALID','死档缺少对应的已提交死亡与玩家见闻');

  const executeAt=nextRebirthMinute(death.at,work.rebirth);
  const prior=new Materials(work,state,{communications:[]},requestId);
  // Fixed nodes reuse the original executor. With the player dead this advances no player knowledge.
  advanceWorldNodes(prior,requestId,executeAt);
  const settlement={cycle:state.lifecycle.cycle,requestId,death:copy(death),executeAt,
    worldChanges:prior.state.worldChanges,...(state.resources?{resources:copy(state.resources)}:{})};
  const next=work.rebirth.rebuildHardState===true?initialHardState(work):initialState(work);
  if(work.encounters||state.encounterBook||state.scene?.people?.length)next.encounterBook=sceneIdentityBook(work,state);
  next.turns=state.turns+1; // Public append-only conversation retains its monotonic revision.
  next.lifecycle={cycle:state.lifecycle.cycle+1,settlements:[...copy(state.lifecycle.settlements),settlement]};
  const materials=new Materials(work,next,{communications:[]},requestId);
  const opening=materials.add({kind:'event',text:work.rebirth.opening,entityIds:[playerId,work.initial.locationId],
    sourceIds:[],knownBy:[playerId],public:false,readerVisible:true});
  return {text:opening.text,state:materials.state,trace:{calls:[],tasks:[],publications:[],reviews:[],adoptionReviews:[],
    normalizations:[],actorAdoptions:[],consumed:[],learned:[]}};
}
