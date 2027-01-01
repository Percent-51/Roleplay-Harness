import { Materials } from './materials.mjs';
import { copy, parseMessage, parseNarrativeMessage, parseActorMessage, text, checkAbort, fail } from './protocol.mjs';
import { selectTurnTier, LIVING_TIER_FLOW, tierCapabilities } from './reasoning.mjs';
import { normalizeTurnCandidate, settleSoftHard, turnLocationContext } from './soft-hard-state.mjs';
import { actorNonliving } from './world-nodes.mjs';
import {encounterWork,encounterDossierView} from './encounters.mjs';
import {SCENE_GENERATION_RULE} from './scene-generation.mjs';
import { anchorNarrativeDialogue, playerDialogueSources } from './dialogue-anchors.mjs';
import { guardLivingText } from './publication.mjs';

const BASE_RULE='按世界观和常识顺滑接演。普通未建模细节可以自然发现；钱、库存、死亡、别人知情只能由代码结算。代码guidance给出硬因果，各岗位沿分工接成自然剧情，不用裁判拒单。不要替玩家作未选择的行动。';
const SCENE_SCHEMA='普通发现用 discoveries:[{id?,name,kind:"place"|"person"|"object",detail,parentId?}]；id仅为本轮局部引用，最好直接用name；移动用 move:{destination,quote,minutes?}，quote须逐字原话；购买用 purchase:{offerId,quantity,quote}；speech:[{quote,recipientId}]仅规划玩家本轮已说的逐字原话与接收者，quote必须出自完整input，不填写NPC拟答或反向替人物向玩家说话；新人物用其name或发现中定义的id。不输出余额、库存、knownBy、生命改写。';
const PUBLIC_PRICE_RULE='当前场景offers是正式公开单价，unitPriceCents为分，除以100才是元；已登记商品按该价格回答，不沿旧正文猜价或另造标价。本人软报价不得改写正式商品单价；报价不代表货物已取得或当前能成交，付款仍由代码结算。';
const ACTOR_OWNERSHIP_RULE='在场人物的本轮回答与台词只由独立actor本人生成；adjudicate guidance只能交代环境、行动和因果，不抢答、不代说、不编人物报价。narrate只能引用本轮actorStatements中本人已发表的台词，不新增或改写其回答、报价、拒绝或承诺；本人段落与动作的事实/金额/单位/条件保持原样。本轮已送达提问的本人答复必须呈现给玩家，不能只留内部记录或另编答案；环境叙述负责衔接，不替人物决定。';
const ROLE_RULES={
  host:`${BASE_RULE} 规划玩家本轮自然行动，不替在场人物预写回答或承诺，只返回JSON {kind:"intent",discoveries?,move?,purchase?,speech?}。${SCENE_SCHEMA} ${PUBLIC_PRICE_RULE}`,
  adjudicate:`${BASE_RULE} 按完整原话核意图，不确定的普通场景可以合理补充，未付款不取得。购买引用checkout.offers的正式id；locationContext.destination是未采用的目的地预览，只有合法移动先抵达后才能购买当地供货，保留出发地硬约束。返回JSON {kind:"intent",discoveries?,move?,purchase?,guidance?,speech?}，也可包在outcome中。${SCENE_SCHEMA} ${ACTOR_OWNERSHIP_RULE} ${PUBLIC_PRICE_RULE}`,
  actor:`${BASE_RULE} 仅用本人可见材料和真实收到的话，保独立性；回答received里的原话，不复制别的岗位给出的拟答。可直接返回本人自然台词/动作段落，或JSON {kind:"response",text:"本人实际回答"}。${PUBLIC_PRICE_RULE}`,
  narrate:`${BASE_RULE} 只把已采用结果写成既成事实。可直接返回自然正文，或JSON {kind:"scene_turn",text,discoveries?,move?}。轻演需登记发现或移动时用JSON；finalOnly时只写正文、不提交行动。${SCENE_SCHEMA} ${ACTOR_OWNERSHIP_RULE} ${PUBLIC_PRICE_RULE} 必须原样呈现本人已说的台词，可用[[actor:人物ID]]放置原段落；玩家行动描述不等于口头发言，只能引用本轮实际投递原话，不给玩家编新对白。`,
};

const WRITER_RULE=`${BASE_RULE} 你是本轮主笔，先判断回合实际目的，再写草稿。turnType：chat只处理眼下感受、招呼和闲谈（问心情仍是闲聊）；stateful需要程序结算；multiple多人互动；private需要区分谁收到话、谁不知道；lookup回答需查人物/事件背景。单人问人物身份也需lookup；玩家保留内容、只向一人传话而旁人不能获知时用private，不能因为语气家常就归chat。按实际所需能力判断，不按字面词分类。返回JSON {kind:"scene_turn",text:"正文草稿",turnType,discoveries?,move?,purchase?,speech?}。草稿不把未结算的动作写成已成功。${SCENE_SCHEMA} ${PUBLIC_PRICE_RULE}`;
const FAST_WRITER_RULE=`${WRITER_RULE} 本档不派独立人物，可以按在场coreActors的profile轻演；allowedReplyActorIds是本轮唯一回应名单，其他在场者只是背景，不给他们新台词、建议或回应。只使用玩家可见资料，不编旧身世、过去听闻或额外能力，不声称支持信息隔离或独立意愿。需要非chat类型时text留空，只提交类型与意图，后继标准分工接演。`;
const STANDARD_WRITER_RULE=`${WRITER_RULE} 在场人物回应由实际被点名/受话者本人生成；text只写场景衔接，不代人预写答案。给人物留拒绝空间，不让未被提及者抢话。`;
const DEEP_WRITER_RULE=`${STANDARD_WRITER_RULE} 本轮用更充分的settings与history理清因果；未知保未知，依事实区分观察与推测，不因资料更多增加正文篇幅，不派新的无关人物。`;
const CLOSE_RULE=`${BASE_RULE} 只用settlement和actorStatements把本轮接成自然正文，不新增行动或角色回答。本人段落含其动作与台词，每人只用一次独立段落[[actor:人物ID]]，不再摘抄台词或重写本人动作。没人实际回应时只写场景，不代未被提及者抢答。直接用作品语域写小说，不输出“答复原样如下”等内部流程说明，不夹入无关外语，不为拉长正文添加装饰。${ACTOR_OWNERSHIP_RULE} ${PUBLIC_PRICE_RULE}`;
const FAST_CLOSE_RULE=`${BASE_RULE} 依据settlement和coreActors自然接演，交易仅以程序结果为准。只用玩家可见设定，不补旧履历，不编玩家没说的对白。${PUBLIC_PRICE_RULE}`;

const STORY_BOUNDARIES=new Set(['PLAN_INVALID','RULING_INVALID','SCENE_INVALID','PLAYER_SCOPE_INVALID',
  'PLAYER_TIME_WINDOW_EXCEEDED','SOURCE_UNAVAILABLE','RECIPIENT_INVALID','LIFECYCLE_ENDED',
  'PUBLICATION_INVALID','PUBLICATION_DUPLICATE','SPEECH_DELIVERY_REQUIRED','ACTOR_REINFERENCE_UNCHANGED']);
export function storyBoundary(error){
  if(STORY_BOUNDARIES.has(error?.code))return error;
  // 原调度器的真实聚合错误：所有已启任务均收敛，且每个失败均为本地行动边界。
  if(error?.code==='ACTOR_DISPATCH_FAILED'&&error.failures?.length&&
    error.failures.every(row=>STORY_BOUNDARIES.has(row.error?.code)))return error.primaryError;
  return undefined;
}
export async function narrateHardBoundary({work,state,input,requestId,call,knowledge,signal,route,error}) {
  checkAbort(signal);
  // 失败工单的草稿不进入正文上下文；只用原已提交现态。私密source错误不传错误原文。
  const materials=new Materials(encounterWork(work,state),state,{communications:[]},requestId);
  const guidance={code:error.code,fact:state.sceneDanger?.death?'这段生命已经走到尽头，不能当成仍在正常活动。':
    error.code==='SOURCE_UNAVAILABLE'?'当前视角还没有亲见或听到所需的事实。':'这一步没有改变钱、货物、位置或别人已经知道的事。',
    next:'沿当前地点、人物和已发生的事实自然接演，给玩家可继续的台阶，不要求重说，不复述内部协议错误。'};
  const supply=knowledge.prepare(materials,{role:'narrate'},route.budget);
  const invoke=()=>call('narrate',{role:'narrate',rule:ROLE_RULES.narrate,payload:{tier:'deep',input:copy(input),
    knowledge:supply.payload,history:recent(materials,{role:'narrate'},route.budget),settlement:{guidance:[guidance],receipts:[],registered:[]},finalOnly:true}});
  const response=await knowledge.withCall({archive:supply.archive,signal,tier:'deep'},invoke);checkAbort(signal);
  const result=parseNarrativeMessage(response.text);
  if(typeof result.text!=='string')text(result.text,'narrative.text');
  materials.add({kind:'event',text:result.text,entityIds:[work.play.playerEntityId,state.locationId],sourceIds:[],
    knownBy:[work.play.playerEntityId],public:false,readerVisible:true});materials.state.turns++;
  return {text:result.text,state:materials.state,trace:{route:copy(route),calls:[{role:'narrate'}],publications:[],reviews:[],adoptionReviews:[],
    normalizations:[],actorAdoptions:[],consumed:[],learned:[],tasks:[{id:'v2-story-boundary',kind:'narrate',status:'done',version:materials.version}],
    softHard:[{guidance:[guidance],registered:[],receipts:[]}],hardBoundary:{code:error.code,draftDiscarded:true}}};
}

function recent(materials,receiver,budget) {
  const actorId=receiver.role==='actor'?receiver.actorId:materials.work.play.playerEntityId;
  const cycle=materials.state.lifecycle?.cycle??1;
  const rows=materials.state.records.filter(row=>(row.cycle??cycle)===cycle&&['event','told'].includes(row.kind)&&
    (receiver.role!=='actor'?row.readerVisible:row.knownBy.includes(actorId)||materials.state.acquisitions.some(a=>a.sourceId===row.id&&a.actorId===actorId)));
  const result=[];
  for(const row of rows.slice(-budget.historyItems).reverse()) {
    const item={id:row.id,text:row.text,time:row.time,kind:row.kind};
    if(Buffer.byteLength(JSON.stringify([...result,item]),'utf8')<=budget.historyBytes)result.unshift(item);
  }
  return result;
}

export async function runTieredCollaboration({work,state,input,requestId,mode='standard',call,knowledge,limits,signal,onEvent=()=>{},onRoute=()=>{},settleTurn}) {
  const contactGuidance=[];
  const deliveredInput={...input,communications:input.communications.flatMap(row=>{
    const recipients=row.recipients.filter(id=>state.actors[id]?.locationId===state.locationId&&!actorNonliving(state,id));
    if(recipients.length!==row.recipients.length)contactGuidance.push({code:'speech_contact',fact:'不在眼前的人还没有收到这段话。',next:'在原场景自然继续；实际通信另走作品登记的渠道。'});
    return recipients.length?[{...row,recipients}]:[];
  })};
  const materials=new Materials(encounterWork(work,state),state,deliveredInput,requestId);
  let route=selectTurnTier(mode,{input}),budget=route.budget;
  const historyMaterials=new Materials(encounterWork(work,state),state,{communications:[]},requestId);
  const trace={route:copy(route),calls:[],publications:[],reviews:[],adoptionReviews:[],normalizations:[],actorAdoptions:[],
    tasks:[],consumed:[],learned:[],softHard:[]};
  const actors=()=>materials.state.present.filter(id=>materials.state.actors[id]?.locationId===materials.state.locationId&&!actorNonliving(materials.state,id));
  const named=()=>actors().filter(id=>input.text.includes(materials.work.entities.find(row=>row.id===id)?.name??'\u0000'));
  const initialRecipients=new Set(input.communications.flatMap(row=>row.recipients));
  const participants=()=>actors().filter(id=>initialRecipients.has(id)||named().includes(id)||
    materials.state.records.some(row=>row.kind==='told'&&row.speakerId===work.play.playerEntityId&&row.id.startsWith(`${requestId}:`)&&row.knownBy.includes(id)));
  function payload(receiver,extra={}) {
    const supply=knowledge.prepare(materials,receiver,budget);
    const actorId=receiver.role==='actor'?receiver.actorId:work.play.playerEntityId;
    // 公共商品单价不等于NPC可读玩家余额、库存或收据；只投当前实际现场。
    const offers=(receiver.role!=='actor'||actors().includes(actorId)?work.resourcePurchases?.offers??[]:[])
      .filter(row=>row.locationId===materials.state.locationId)
      .map(({id,name,unit,unitPriceCents})=>({id,name,unit,unitPriceCents}));
    const settingLimit={fast:2,standard:6,deep:12}[route.tier];
    const relevant=new Set([actorId,materials.state.locationId,...(receiver.role==='actor'?[]:participants())]);
    const settings=materials.state.records.filter(row=>['setting','belief'].includes(row.kind)&&!row.replacedBy&&
      (row.cycle??materials.state.lifecycle?.cycle??1)===(materials.state.lifecycle?.cycle??1)&&
      (receiver.role==='actor'?materials.canRead(receiver,row):row.readerVisible===true))
      .sort((a,b)=>Number(b.entityIds.some(id=>relevant.has(id)))-Number(a.entityIds.some(id=>relevant.has(id))))
      .slice(0,settingLimit)
      .map(row=>({id:row.id,text:row.text}));
    const coreActors=actors().map(id=>({id,name:materials.work.entities.find(row=>row.id===id)?.name,
      profile:materials.work.characters.find(row=>row.id===id)?.profile,locationId:materials.state.actors[id].locationId,
      currentState:copy(supply.payload.variableGroups[id]??{locationId:materials.state.locationId})}));
    const dossier=receiver.role==='actor'?encounterDossierView(materials.work,materials.state,actorId):undefined;
    return {binding:supply.archive?{archive:supply.archive,signal,tier:route.tier}:undefined,value:{
      flowVersion:LIVING_TIER_FLOW,tier:route.tier,time:materials.state.time,cycle:materials.state.lifecycle?.cycle??1,
      scene:supply.payload.scene,knowledge:supply.payload,history:recent(historyMaterials,receiver,budget),settings,
      ...(offers.length?{offers}:{}),
      ...(receiver.role==='actor'?{actor:{id:actorId,profile:materials.work.characters.find(row=>row.id===actorId)?.profile,
        ...(dossier?{dossier}:{})},
        received:materials.state.records.filter(row=>row.kind==='told'&&row.knownBy.includes(actorId)&&row.id.startsWith(`${requestId}:`)).map(row=>({sourceId:row.id,text:row.text}))}:
        {input:copy(input),world:{title:work.title,premise:work.play.premise},principles:work.principles,presentation:work.narrative,
          allowedReplyActorIds:participants(),coreActors}),...extra}};
  }
  async function request(role,extra={},actorId,rule=ROLE_RULES[role]) {
    checkAbort(signal);
    if(trace.calls.length>=limits.maxCalls)fail('CALL_LIMIT','本轮达到调用预算');
    const receiver={role,...(actorId?{actorId}:{})},packet=payload(receiver,extra);
    const invoke=()=>call(role,{role,payload:packet.value,rule,receiver});
    const raw=await knowledge.withCall(packet.binding,invoke);checkAbort(signal);
    trace.calls.push({role,actorId:actorId??null});trace.tasks.push({id:`v2-${trace.calls.length}`,kind:role,status:'done',version:materials.version});
    let parsed=role==='narrate'||role==='host'?parseNarrativeMessage(raw.text):role==='actor'?parseActorMessage(raw.text):parseMessage(raw.text);
    if((role==='host'||role==='adjudicate')&&!extra.finalReview) {
      const intent=normalizeTurnCandidate(parsed);
      if(Array.isArray(intent?.speech)) {
        const drafts=intent.speech.filter(row=>typeof row?.quote==='string'&&row.quote.trim()&&!input.text.includes(row.quote));
        if(drafts.length) {
          trace.normalizations.push({kind:'non-player-speech-draft-discarded',role,speech:copy(drafts)});
          parsed={...intent,speech:intent.speech.filter(row=>!drafts.includes(row))};
        }
      }
    }
    if(role==='actor'&&parsed.formatRecovered)trace.normalizations.push({kind:parsed.formatRecovered,actorId});
    return parsed;
  }
  function settle(candidate,intent) {
    const allowedSpeech=new Set([...initialRecipients,...materials.work.entities.filter(row=>row.kind==='person'&&
      row.id!==work.play.playerEntityId&&input.text.includes(row.name)).map(row=>row.id)]);
    const filter=row=>{
      const normalized=normalizeTurnCandidate(row);
      if(!Array.isArray(normalized?.speech))return normalized;
      const valid=normalized.speech.filter(speech=>allowedSpeech.has(speech?.recipientId)||
        materials.work.entities.some(entity=>allowedSpeech.has(entity.id)&&entity.name===speech?.recipientId)||
        normalized.discoveries?.some(entity=>entity.kind==='person'&&input.text.includes(entity.name)&&
          [entity.id,entity.name].includes(speech?.recipientId)));
      if(valid.length!==normalized.speech.length)trace.normalizations.push({kind:'unaddressed-speech-discarded'});
      return {...normalized,speech:valid};
    };
    const receipt=settleSoftHard({work,materials,input,requestId,candidate:filter(candidate),intent:filter(intent)});
    receipt.guidance.unshift(...contactGuidance);
    materials.work=encounterWork(work,materials.state);trace.softHard.push(receipt);return receipt;
  }
  const actorStatements=()=>trace.publications.flatMap(publication=>{
    const row=materials.state.records.find(item=>item.id===publication.sourceId);
    return row&&actors().includes(publication.actorId)?[{actorId:publication.actorId,sourceId:row.id,text:row.text}]:[];
  });
  const actorSettlement=receipt=>({...receipt,guidance:receipt.guidance.filter(row=>row.origin!=='model')});
  async function respond(actorId,receipt) {
    const response=await request('actor',receipt?{guidance:actorSettlement(receipt).guidance,actorReplyRule:ACTOR_OWNERSHIP_RULE}:{},actorId);text(response.text,'actor.text');
    // 接触现场的真实本人回应才形成told；不从draft的knownBy自动授权。
    if(materials.state.actors[actorId]?.locationId!==materials.state.locationId)return;
    if(work.publicationGuard||work.resourcePurchases){
      const checked=guardLivingText({work,state:materials.state,before:state,input,text:response.text,actorId,surfaceId:`actor:${actorId}`});
      (trace.publicationAudit??=[]).push(...checked.audit);(materials.state.publicationAudit??=[]).push(...checked.audit);
      response.text=checked.text;if(!response.text.trim())return;
    }
    const record=materials.add({kind:'told',text:response.text,entityIds:[actorId],sourceIds:[],speakerId:actorId,
      knownBy:[actorId,work.play.playerEntityId],public:false,readerVisible:true});
    trace.publications.push({actorId,sourceId:record.id});
  }
  let result;
  const plan=await request('host',{},undefined,{fast:FAST_WRITER_RULE,standard:STANDARD_WRITER_RULE,deep:DEEP_WRITER_RULE}[route.tier]);
  const normalized=normalizeTurnCandidate(plan);
  const hasAction=Boolean(normalized.move||normalized.purchase||normalized.discoveries?.length||normalized.scene||settleTurn);
  const turnType=hasAction?'stateful':named().length>1?'multiple':plan.turnType??'chat';
  const nextRoute=selectTurnTier(mode,{input,turnType});
  if(nextRoute.tier!==route.tier){route=nextRoute;budget=route.budget;trace.route=copy(route);onRoute(route);
    onEvent({type:'cooperative.tier.changed',requestId,from:'fast',tier:route.tier,turnType});}
  else{route=nextRoute;trace.route=copy(route);}
  let candidate=normalized;
  if(hasAction) {
    const locationContext=turnLocationContext({work, state:materials.state,input,intent:plan});
    candidate=await request('adjudicate',{intent:plan,locationContext,
      actorReplyRule:ACTOR_OWNERSHIP_RULE,
      checkout:work.resourcePurchases?{balanceCents:materials.state.resources.balanceCents,
        originLocationId:locationContext.origin.locationId,destinationLocationId:locationContext.destination?.locationId,
        destinationRequiresAdoptedMove:!!locationContext.destination,
        offers:work.resourcePurchases.offers.filter(row=>row.locationId===locationContext.origin.locationId||
          row.locationId===locationContext.destination?.locationId).map(row=>({...row,remaining:materials.state.resources.remaining[row.id]}))}:undefined});
  }
  const receipt=settle(candidate,plan);
  if(route.tier!=='fast')for(const actorId of participants())await respond(actorId,receipt);
  const continuity={actorStatements:actorStatements(),actorStatementRule:'本人原话与条件保持原样，只作台词；不据此写账。可用[[actor:人物ID]]放置原段落，不替玩家编新对白。',actorReplyRule:ACTOR_OWNERSHIP_RULE};
  const settlement=continuity.actorStatements.length?actorSettlement(receipt):receipt;
  let resonance;
  if(settleTurn){resonance=settleTurn({state:materials.state});materials.state=copy(resonance.state);}
  const context=resonance?{promptContextDelta:resonance.outputs.promptContextDelta}:{};
  const needsClose=hasAction||continuity.actorStatements.length>0||receipt.guidance.length>0||
    typeof plan.text!=='string'||!plan.text.trim()||nextRoute.tier!==selectTurnTier(mode,{input}).tier;
  result=needsClose?await request('narrate',{settlement,finalOnly:true,...continuity,...context},undefined,
    route.tier==='fast'?FAST_CLOSE_RULE:CLOSE_RULE):plan;
  const dialogue=anchorNarrativeDialogue({text:result.text,actorStatements:actorStatements(),
    actorNames:materials.work.entities.filter(row=>row.kind==='person'&&row.id!==work.play.playerEntityId).map(row=>row.name),
    playerNames:work.entities.filter(row=>row.id===work.play.playerEntityId).map(row=>row.name),
    playerSpeech:materials.state.records.filter(row=>row.id.startsWith(`${requestId}:`)&&row.kind==='told'&&row.speakerId===work.play.playerEntityId&&playerDialogueSources(input).includes(row.text)).map(row=>row.text),
    hardFacts:(materials.state.resources?.receipts??[]).filter(row=>row.sourceId?.startsWith(`${requestId}:`))
      .flatMap(row=>{const source=materials.state.records.find(record=>record.id===row.sourceId);return source?[source.text]:[];})});
  if(dialogue.changed){trace.normalizations.push({kind:'narrative-dialogue-anchored',missingActorIds:dialogue.missing,unauthorizedDialogue:dialogue.extra});result={...result,text:dialogue.text};}
  if(typeof result.text!=='string')text(result.text,'narrative.text');
  materials.add({kind:'event',text:result.text,entityIds:[work.play.playerEntityId,materials.state.locationId],sourceIds:[],
    knownBy:[work.play.playerEntityId],public:false,readerVisible:true});
  if(!settleTurn)materials.state.turns++;trace.consumed=materials.consumed;trace.learned=materials.learned;
  trace.capabilities=tierCapabilities(route.tier);trace.flowVersion=LIVING_TIER_FLOW;
  onEvent({type:'cooperative.tier.completed',requestId,tier:route.tier,calls:trace.calls.length});
  return {text:result.text,state:materials.state,trace};
}
