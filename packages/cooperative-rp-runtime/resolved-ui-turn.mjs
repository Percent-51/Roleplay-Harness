// 作品事件已经由引擎合法性判定；本路径只登记事实并通过原岗位边界演绎。
import {Materials} from './materials.mjs';
import {copy,checkAbort,parseNarrativeMessage,text} from './protocol.mjs';
import {encounterWork} from './encounters.mjs';
import {selectTurnTier} from './reasoning.mjs';
import {TURN_FACT_RULE} from './turn-resonance.mjs';

export async function runResolvedUiTurn({work,state,input,resolved,requestId,mode,knowledge,signal,call,settleTurn}){
  checkAbort(signal);
  const player=work.play.playerEntityId,route=selectTurnTier(mode,{work,state,input});
  const materials=new Materials(encounterWork(work,state),state,{communications:[]},requestId);
  const source=materials.add({kind:'event',text:resolved.event.fact,entityIds:[player],sourceIds:[],
    knownBy:[player],public:false,readerVisible:true});
  const settled=settleTurn({state:materials.state,events:[{...resolved.event,sourceId:source.id}]});
  materials.state=copy(settled.state);
  const supply=knowledge.prepare(materials,{role:'narrate'},route.budget);
  const invoke=()=>call('narrate',{role:'narrate',rule:TURN_FACT_RULE,receiver:{role:'narrate'},payload:{
    tier:route.tier,input:copy(input),knowledge:supply.payload,presentation:copy(work.narrative),
    promptContextDelta:settled.outputs.promptContextDelta,finalOnly:true}});
  const raw=await knowledge.withCall(supply.archive?{archive:supply.archive,signal,tier:route.tier}:undefined,invoke);
  checkAbort(signal);
  const result=parseNarrativeMessage(raw.text);
  if(typeof result.text!=='string')text(result.text,'narrative.text');
  materials.add({kind:'event',text:result.text,entityIds:[player,materials.state.locationId],sourceIds:[source.id],
    knownBy:[player],public:false,readerVisible:true});
  return {text:result.text,state:materials.state,trace:{route:copy(route),calls:[{role:'narrate'}],publications:[],reviews:[],
    adoptionReviews:[],normalizations:[],actorAdoptions:[],consumed:materials.consumed,learned:materials.learned,
    tasks:[{id:'ui-event-narrate',kind:'narrate',status:'done',version:materials.version}],softHard:[],
    uiEvent:{actionId:resolved.event.actionId,sourceId:source.id}}};
}
