import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { copy, fail, keys, text } from '../protocol.mjs';
import { validateYunyangContent } from './import-content.mjs';
import { createC11Entry } from './c11-entry.mjs';
import { createWorkPrograms } from '../work-programs.mjs';
import { createCooperativeWorkPrograms } from '../cooperative-work-programs.mjs';
import { validateWishRewardMaterial, claimOriginalWishReward, claimedRewardText } from './wish-rewards.mjs';
import { prepareYunyangWishUpdates } from './wish-updates.mjs';
import { combineAdoptedWorkPrograms } from '../adopted-program-composition.mjs';
import { prepareDailyTaskUpdates, dailyTaskView } from './daily-tasks.mjs';
import { orderDailyTask, dailyControlView, assertTaskControlDate, DAILY_CONTROL_RULE } from './task-control.mjs';
import { prepareDailyTaskGeneration, generatedDailyView, currentDailyPlan } from './daily-generation.mjs';
import { createRestProgress } from '../rest-programs.mjs';
import { prepareItineraryProgress, ITINERARY_RULE } from './itinerary-progress.mjs';
import { createWishCurrentGuidance } from './wish-guidance.mjs';
import { prepareYunyangRelationshipProgress, settleRelationshipCandidate, withRelationshipStageSettlement } from './relationship-progress.mjs';
import { prepareYunyangTruthProgress } from './truth-progress.mjs';
import { prepareWardrobePrograms } from './wardrobe-programs.mjs';
import { prepareTouchPrograms } from './touch-programs.mjs';

const FORMAT='yunyang-independent-gift-material@1';
export function validateGiftMaterial(value){
  keys(value,['format','source','shelves','grades','tierText'],'giftMaterial');
  if(value.format!==FORMAT||!Array.isArray(value.shelves)||!value.shelves.length)fail('YUNYANG_GIFT_INVALID','缺原礼物目录');
  const names=new Set();
  for(const shelf of value.shelves){
    keys(shelf,['name','items'],'giftShelf');text(shelf.name,'giftShelf.name');
    if(!Array.isArray(shelf.items)||!shelf.items.length)fail('YUNYANG_GIFT_INVALID','空货架');
    for(const gift of shelf.items){
      text(gift.name,'gift.name');text(gift.description,'gift.description');
      if(names.has(gift.name)||!Number.isSafeInteger(gift.cost)||gift.cost<0||!Array.isArray(gift.tags))fail('YUNYANG_GIFT_INVALID','礼物身份/价格/标签无效');
      names.add(gift.name);
    }
  }
  for(const [heroineId,phases]of Object.entries(value.grades)){
    text(heroineId,'gift.heroineId');keys(phases,['initial','later'],'giftPhases');
    for(const rows of Object.values(phases))for(const name of names){
      const grade=rows[name];
      if(!grade||!['best','good','neutral','cautious','avoid'].includes(grade.tier)||!Number.isSafeInteger(grade.delta)||typeof grade.reason!=='string')
        fail('YUNYANG_GIFT_INVALID','缺目录对应的原偏好等级');
    }
  }
  return copy(value);
}
/** Keep every gift and both phases, only omit other heroines from a fixed-person capability. */
export function selectGiftMaterialForHeroine(value,heroineId){
  const material=validateGiftMaterial(value);
  if(!Object.hasOwn(material.grades,heroineId))fail('YUNYANG_HEROINE_UNKNOWN','无对应人物与偏好表');
  return {...material,grades:{[heroineId]:copy(material.grades[heroineId])}};
}
export async function importYunyangGiftMaterial({gameRoot,content,loadModule=url=>import(url.href)}){
  const bundle=validateYunyangContent(content),root=await realpath(gameRoot);
  if(basename(root)!=='game'||basename(dirname(root))!=='云养独立版')fail('YUNYANG_SOURCE_MISMATCH','只接受云养独立版/game');
  const [{FIXEDGIFTCATALOG},{gradeGift,GIFT_TIER_TEXT}]=await Promise.all([
    loadModule(pathToFileURL(join(root,'ui/data/gameplay.js'))),loadModule(pathToFileURL(join(root,'engine/gifts.js')))]);
  const shelves=Object.entries(FIXEDGIFTCATALOG).map(([name,items])=>({name,items:copy(items)}));
  const gifts=shelves.flatMap(row=>row.items),grades={};
  for(const row of bundle.characters)grades[row.heroine.id]=Object.fromEntries([['initial','初识'],['later','熟悉']].map(([phase,relationship_stage])=>[
    phase,Object.fromEntries(gifts.map(gift=>[gift.name,copy(gradeGift(row.heroine,gift,{relationship_stage}))]))]));
  return validateGiftMaterial({format:FORMAT,source:{kind:'yunyang-independent',modules:['ui/data/gameplay.js','engine/gifts.js']},
    shelves,grades,tierText:copy(GIFT_TIER_TEXT)});
}

function startNumber(value,max){
  const number=Number(value);
  if(!Number.isSafeInteger(number)||number<0||number>max)fail('YUNYANG_GIFT_INVALID','原人物初始数值无效');
  return number;
}
export function createYunyangGiftPrograms({content,giftMaterial,giftMaterialScope,heroineId,withResponses=false,withWishClaims=false,wishRewardMaterial,wishProgress,dailyTasksMaterial,withDailyControl=false,withStoryClock=false,dailyGeneration,withRest=false,itinerary,withWishGuidance=false,relationshipMaterial,truth:truthConfig,wardrobeMaterial,touch:touchConfig}){
  if(giftMaterialScope!==undefined&&giftMaterialScope!=='selected-heroine@1')fail('YUNYANG_GIFT_INVALID','未识别的礼物素材范围');
  if(typeof withWishGuidance!=='boolean'||withWishGuidance&&wishProgress===undefined)fail('YUNYANG_WISH_GUIDANCE_INVALID','当前心愿供料须明确启用并有原进展账');
  if(itinerary!==undefined&&dailyTasksMaterial===undefined)fail('YUNYANG_ITINERARY_INVALID','行程须有原日常任务的日期和五维账');
  if(itinerary!==undefined)keys(itinerary,['normalizePool','effectiveEvent','slots'],'itinerary');
  if(typeof withRest!=='boolean'||withRest&&dailyTasksMaterial===undefined)fail('REST_PROGRAM_INVALID','休息能力须明确启用并有原体力账和开场日期');
  if(dailyGeneration!==undefined&&(typeof dailyGeneration?.normalizeTasks!=='function'||dailyTasksMaterial===undefined||!withDailyControl))fail('YUNYANG_DAILY_PLAN_INVALID','动态日计划须有原任务素材、控制能力和受信normalizeTasks');
  if(typeof withStoryClock!=='boolean'||withStoryClock&&wishProgress===undefined)fail('YUNYANG_WISH_PROGRESS_INVALID','剧情日期接头须明确启用并有原心愿进展');
  if(typeof withDailyControl!=='boolean'||withDailyControl&&dailyTasksMaterial===undefined)fail('YUNYANG_DAILY_TASK_INVALID','任务控制须明确启用并有当天任务素材');
  if(typeof withResponses!=='boolean')fail('YUNYANG_GIFT_INVALID','回应能力开关须为布尔值');
  if(typeof withWishClaims!=='boolean')fail('YUNYANG_WISH_INVALID','心愿领取开关须为布尔值');
  const bundle=validateYunyangContent(content),material=giftMaterialScope===undefined?validateGiftMaterial(giftMaterial):selectGiftMaterialForHeroine(giftMaterial,heroineId);
  const row=bundle.characters.find(row=>row.heroine.id===heroineId);
  if(!row||!material.grades[heroineId])fail('YUNYANG_HEROINE_UNKNOWN','无对应人物与偏好表');
  const wishGuidance=withWishGuidance?createWishCurrentGuidance({row}):undefined;
  const relationship=relationshipMaterial===undefined?undefined:prepareYunyangRelationshipProgress({content:bundle,heroineId,material:relationshipMaterial});
  const truth=truthConfig===undefined?undefined:prepareYunyangTruthProgress({row,config:truthConfig});
  const wardrobe=wardrobeMaterial===undefined?undefined:prepareWardrobePrograms({row,material:wardrobeMaterial});
  const touch=touchConfig===undefined?undefined:prepareTouchPrograms({row,config:touchConfig});
  if(touch&&((truthConfig&&touchConfig.date!==truthConfig.date)||(dailyTasksMaterial&&touchConfig.date!==dailyTasksMaterial.date)||(wishProgress&&touchConfig.date!==wishProgress.date)))fail('YUNYANG_TOUCH_INVALID','触感与同账其他机制须用同一剧情起点日');
  if(truth&&wishProgress&&(truthConfig.date!==wishProgress.date||truthConfig.truthProgress!==wishProgress.truthProgress||truthConfig.truthRevealed!==wishProgress.truthRevealed))fail('YUNYANG_TRUTH_INVALID','真相与心愿须同日期和初值');
  if(truth&&dailyTasksMaterial&&truthConfig.date!==dailyTasksMaterial.date)fail('YUNYANG_TRUTH_INVALID','真相与日常须同开场日期');
  const actorId=`heroine-${heroineId.toLowerCase()}`,giftMap=new Map(material.shelves.flatMap(row=>row.items.map(gift=>[gift.name,gift])));
  const initial={heroineId,relationshipStage:row.heroine.initial.relationship_stage,
    wealth:startNumber(row.heroine.initial.wealth_points,999),actionPoints:startNumber(row.heroine.initial.action_points,12),
    affinity:startNumber(row.heroine.initial.affection,100),trust:startNumber(row.heroine.initial.trust,100),
    appeared:[],material};
  if(wishGuidance)Object.assign(initial,wishGuidance.initial);
  if(relationship)Object.assign(initial,relationship.initial);
  if(wishProgress!==undefined&&!withWishClaims)fail('YUNYANG_WISH_PROGRESS_INVALID','推进须与原领取同一心愿账');
  const progress=wishProgress===undefined?undefined:prepareYunyangWishUpdates({content:bundle,heroineId,progress:wishProgress,
    ...(withStoryClock?{storyClock:{date:wishProgress.date,time:row.openingGuidance.time,worldMinute:0}}:{})});
  if(progress)Object.assign(initial,progress.initial);
  if(truth)Object.assign(initial,truth.initial);
  if(wardrobe)Object.assign(initial,wardrobe.initial);
  if(touch)Object.assign(initial,touch.initial);
  if(withWishClaims){
    initial.wishRewardMaterial=validateWishRewardMaterial(wishRewardMaterial,bundle);
    initial.dims=Object.fromEntries(['德','智','体','美','劳'].map(key=>[key,startNumber(row.heroine.dims[key],100)]));
    initial.wishes=Object.fromEntries(row.wishes.wishes.map(wish=>[wish.id,{stage:0,claimable:[],claimed:[]}]));
  }
  const daily=dailyTasksMaterial===undefined?undefined:dailyGeneration?
    prepareDailyTaskGeneration({content:bundle,material:dailyTasksMaterial,normalizeTasks:dailyGeneration.normalizeTasks}):prepareDailyTaskUpdates({content:bundle,material:dailyTasksMaterial});
  if(daily&&daily.material.heroineId!==heroineId)fail('YUNYANG_DAILY_TASK_INVALID','任务人物与当前礼物账不一致');
  if(withStoryClock&&daily&&daily.material.date!==wishProgress.date)fail('YUNYANG_DAILY_TASK_INVALID','同账任务与心愿须用同一剧情起点日');
  if(daily)Object.assign(initial,daily.initial);
  if(withDailyControl)initial.dailyOrders=[];
  const rest=withRest?createRestProgress({id:`yunyang-rest-${heroineId.toLowerCase()}`,version:'1',actorId,
    storyClock:{date:daily.material.date,time:row.openingGuidance.time,worldMinute:0},recoveryPerHour:7,maxRecoveryMinutes:540,staminaCeiling:100}):undefined;
  if(rest)Object.assign(initial,rest.initial);
  const journey=itinerary===undefined?undefined:prepareItineraryProgress({...itinerary,content:bundle,heroineId,date:daily.material.date,
    openingTime:row.openingGuidance.time});
  if(journey)Object.assign(initial,journey.initial);
  const originalAdopted=progress&&daily?combineAdoptedWorkPrograms({id:`yunyang-daily-and-wish-${heroineId.toLowerCase()}`,version:'1',
    programs:[progress.adoptedPrograms,daily.adoptedPrograms]}):daily?.adoptedPrograms??progress?.adoptedPrograms;
  const restAdopted=rest?combineAdoptedWorkPrograms({id:`yunyang-rest-and-progress-${heroineId.toLowerCase()}`,version:'1',
    programs:[originalAdopted,rest.adoptedPrograms]}):originalAdopted;
  const previousAdopted=journey?combineAdoptedWorkPrograms({id:`yunyang-itinerary-and-progress-${heroineId.toLowerCase()}`,version:'1',
    programs:[restAdopted,journey.adoptedPrograms]}):restAdopted;
  const combinedAdopted=relationship?(previousAdopted?combineAdoptedWorkPrograms({id:`yunyang-relationship-and-progress-${heroineId.toLowerCase()}`,version:'1',
    programs:[previousAdopted,relationship.adoptedPrograms]}):relationship.adoptedPrograms):previousAdopted;
  const truthAdopted=truth?(combinedAdopted?combineAdoptedWorkPrograms({id:`yunyang-truth-and-progress-${heroineId.toLowerCase()}`,version:'1',
    programs:[combinedAdopted,truth.adoptedPrograms]}):truth.adoptedPrograms):combinedAdopted;
  const allAdopted=wardrobe?(truthAdopted?combineAdoptedWorkPrograms({id:`yunyang-wardrobe-and-progress-${heroineId.toLowerCase()}`,version:'1',
    programs:[truthAdopted,wardrobe.adoptedPrograms]}):wardrobe.adoptedPrograms):truthAdopted;
  const adopted=relationship?withRelationshipStageSettlement(allAdopted):allAdopted;
  const settleAction=(implementation,phoneKind)=>relationship||truth?(state,args,context)=>{
    let candidate=implementation(state,args,context);
    if(truth&&phoneKind&&candidate.status==='candidate')candidate={...candidate,state:truth.phone(candidate.state,phoneKind,context.worldTime)};
    return relationship?settleRelationshipCandidate(candidate,context?.worldTime):candidate;
  }:implementation;
  function controlView(state,context,forActor=false){
    const view=dailyControlView(state,{forActor});
    if(!dailyGeneration)return view;
    const current=currentDailyPlan(state,context.worldTime);
    return forActor?{...view,pending:current.needsPlan?[]:view.pending}:{...view,date:current.date,
      orders:view.orders.map(order=>current.needsPlan&&order.status==='pending'?{...order,status:'expired'}:order)};
  }
  const programs=createWorkPrograms({id:`yunyang-gift-${heroineId.toLowerCase()}`,version:touch?'16':wardrobe?'15':giftMaterialScope?'14':truth?'13':relationship?'12':wishGuidance?'11':journey?'10':withRest?'9':dailyGeneration?'8':withStoryClock?'7':withDailyControl?'6':daily?'5':progress?'4':withWishClaims?'3':withResponses?'2':'1',
    ...(truth||wardrobe||touch?{actionContext:'world-time@1'}:{}),
    ...(dailyGeneration||journey?{viewContext:'world-time@1'}:{}),
    actions:[{id:'gift.appear',title:'让所选礼物出现在她身边',description:'原App第一层：所选礼物凭空出现，不取得本人接受或向她揭示幕后。价格/偏好由已准入原目录处理。',
      inputSchema:{type:'object',properties:{giftName:{type:'string',enum:[...giftMap.keys()]}},required:['giftName'],additionalProperties:false}},
      ...(journey?[journey.action]:[]),
      ...(wardrobe?[wardrobe.action]:[]),
      ...(touch?[touch.action]:[]),
      ...(withDailyControl?[{id:'daily.order',title:'推动她执行所选日常任务',description:'原App第二层行为推动，不取得心理同意、不预付任务收益或标完成，不授权玩家额外等待。',
        inputSchema:{type:'object',properties:{taskId:dailyGeneration?{type:'string'}:{type:'string',enum:daily.material.tasks.map(task=>task.id)}},required:['taskId'],additionalProperties:false}}]:[]),
      ...(withWishClaims?[{id:'wish.claim',title:'领取已解锁的心愿奖励',interaction:'program-only',description:'只领取本人物已解锁的原阶段奖励，不推进心愿、不代她决定或完成行动。',
        inputSchema:{type:'object',properties:{wishId:{type:'string',enum:row.wishes.wishes.map(wish=>wish.id)},stage:{type:'integer',enum:[1,2,3]}},required:['wishId','stage'],additionalProperties:false}}]:[])],
    ...(withResponses||touch?{responses:[...(touch?[touch.response]:[]),...(withResponses?[{id:'gift.react',actionIds:['gift.appear'],
      description:'只判断本人对这次已看见礼物出现的态度：welcome欢迎，unwelcome不欢迎。未定可不交此项；不替身体收下、不识别幕后、不报数值。',
      inputSchema:{type:'object',properties:{reaction:{type:'string',enum:['welcome','unwelcome']}},required:['reaction'],additionalProperties:false}}]:[])]}:{}),
    views:[{id:'gift-shop'},{id:'gift-inventory'},{id:'gift-options'},{id:'gift-senses'},...(wardrobe?[{id:'wardrobe'},{id:'wardrobe-senses'}]:[]),...(touch?[{id:'touch'},{id:'touch-senses'}]:[]),...(withWishClaims?[{id:'wish-rewards'}]:[]),
      ...(daily?[{id:'daily-tasks'},{id:'daily-task-senses'}]:[]),...(withDailyControl?[{id:'daily-control'},{id:'daily-control-senses'}]:[]),...(rest?[{id:'rest-senses'}]:[]),...(journey?[{id:'itinerary'},{id:'itinerary-senses'}]:[]),...(wishGuidance?[{id:'wish-senses'}]:[]),...(relationship?[{id:'relationship'},{id:'relationship-senses'}]:[]),...(truth?[{id:'truth'},{id:'truth-senses'}]:[])],implementations:{
      actions:{...(touch?{'touch.apply':settleAction(touch.apply,'touch')}:{}),...(wardrobe?{'wardrobe.apply':settleAction(wardrobe.apply,'wardrobe')}:{}),...(journey?{'itinerary.queue':settleAction(journey.queue)}:{}),...(withDailyControl?{'daily.order':settleAction(orderDailyTask,'task')}:{}),...(withWishClaims?{'wish.claim':settleAction(claimOriginalWishReward)}:{}),'gift.appear'(state,args,context){
        const gift=giftMap.get(args.giftName);
        if(!gift)fail('YUNYANG_GIFT_UNKNOWN','无此已准入原礼物');
        if(state.wealth<gift.cost)return {status:'rejected',code:'WEALTH_SHORT',result:{giftName:gift.name,appeared:false,cost:gift.cost}};
        const phase=state.relationshipStage==='初识'?'initial':'later',grade=material.grades[heroineId][phase][gift.name];
        const record={sequence:state.appeared.length+1,giftName:gift.name,cost:gift.cost,status:'appeared',recipientId:actorId,
          reactionGuidance:{...grade,meaning:'原个人偏好素材；不是接受、幕后知情或已采用关系增量'}};
        const next={...state,wealth:state.wealth-gift.cost,appeared:[...state.appeared,record]};
        return {status:'candidate',state:truth?truth.phone(next,'gift',context.worldTime):next,
          result:{giftName:gift.name,appeared:true,cost:gift.cost,grade,acceptance:'not_decided',sourceIdentity:'unknown_to_heroine',
            ...(withResponses?{giftSequence:record.sequence}:{})}};
      }},
      ...(withResponses||touch?{responses:{...(touch?{'touch.react':(state,args,context)=>{const candidate=touch.react(state,args,context);return relationship?settleRelationshipCandidate(candidate):candidate;}}:{}),...(withResponses?{'gift.react'(state,args,context){
        const origin=context.receipt.result,index=origin.giftSequence-1,record=state.appeared[index];
        if(!record||record.giftName!==origin.giftName||record.recipientId!==context.actorId||record.reaction)
          return {status:'rejected',code:'GIFT_RESPONSE_NOT_PENDING',result:{settled:false}};
        const nominal=origin.grade.delta,delta=args.reaction==='welcome'?Math.max(0,nominal):Math.min(0,nominal);
        const affinity=Math.max(0,Math.min(100,state.affinity+delta)),affinityDelta=affinity-state.affinity;
        const appeared=state.appeared.map((row,i)=>i===index?{...row,reaction:args.reaction,affinityDelta}:row);
        const candidate={status:'candidate',state:{...state,affinity,appeared},
          result:{giftName:record.giftName,reaction:args.reaction,affinityDelta,acceptance:'not_decided',sourceIdentity:'unknown_to_heroine'}};
        return relationship?settleRelationshipCandidate(candidate):candidate;
      }}:{})}}:{}),
      views:{
        ...(touch?{'touch':state=>touch.read(state),'touch-senses':state=>touch.read(state,{forActor:true})}:{}),
        ...(wardrobe?{'wardrobe':state=>wardrobe.read(state),'wardrobe-senses':state=>wardrobe.read(state,{forActor:true})}:{}),
        ...(truth?{'truth':state=>truth.read(state),'truth-senses':state=>truth.read(state,{forActor:true})}:{}),
        ...(relationship?{'relationship':state=>relationship.read(state),'relationship-senses':state=>relationship.read(state,{forActor:true})}:{}),
        ...(wishGuidance?{'wish-senses':state=>wishGuidance.read(state)}:{}),
        ...(journey?{'itinerary':(state,context)=>journey.read(state,context),'itinerary-senses':(state,context)=>journey.read(state,context,{forActor:true})}:{}),
        ...(rest?{'rest-senses':state=>rest.read(state)}:{}),
        ...(withDailyControl?{'daily-control':(state,context)=>controlView(state,context),'daily-control-senses':(state,context)=>controlView(state,context,true)}:{}),
        ...(daily?{'daily-tasks':(state,context)=>dailyGeneration?generatedDailyView(state,context):({date:state.dailyTaskMaterial.date,stamina:state.stamina,wealth:state.wealth,actionPoints:state.actionPoints,
          affinity:state.affinity,trust:state.trust,dims:state.dims,tasks:dailyTaskView(state)}),
          'daily-task-senses':(state,context)=>dailyGeneration?generatedDailyView(state,context,{forActor:true}):({tasks:dailyTaskView(state,{forActor:true})})}:{}),
        'gift-shop':state=>({wealth:state.wealth,actionPoints:state.actionPoints,shelves:state.material.shelves}),
        'gift-inventory':state=>({wealth:state.wealth,appeared:state.appeared.map(({reactionGuidance,...item})=>item),
          ...(withResponses||withWishClaims?{affinity:state.affinity,trust:state.trust}:{})}),
        ...(withWishClaims?{'wish-rewards':state=>({wealth:state.wealth,actionPoints:state.actionPoints,affinity:state.affinity,trust:state.trust,dims:state.dims,
          wishes:row.wishes.wishes.map(wish=>({id:wish.id,title:wish.title,hint:wish.stages[state.wishes[wish.id].stage].hint,
            claimable:state.wishes[wish.id].claimable.map(stage=>({stage,reward:state.wishRewardMaterial.rewards[heroineId][wish.id][stage]})),claimed:state.wishes[wish.id].claimed}))})}:{}),
        'gift-options':state=>({names:[...giftMap.keys()]}),
        'gift-senses':state=>({appeared:state.appeared.map(row=>({giftName:row.giftName,status:row.status,reactionGuidance:row.reactionGuidance,
          ...(withResponses&&row.reaction?{reaction:row.reaction}:{})}))}),
      }}});
  return createCooperativeWorkPrograms({programs,initialState:initial,
    ...(adopted?{adoptedPrograms:adopted}:{}),
    surfaces:[{id:'yunyang-phone',actions:['gift.appear',...(touch?['touch.apply']:[]),...(wardrobe?['wardrobe.apply']:[]),...(withWishClaims?['wish.claim']:[]),...(withDailyControl?['daily.order']:[]),...(journey?['itinerary.queue']:[])],views:['gift-shop','gift-inventory',...(touch?['touch']:[]),...(wardrobe?['wardrobe']:[]),...(withWishClaims?['wish-rewards']:[]),...(daily?['daily-tasks']:[]),...(withDailyControl?['daily-control']:[]),...(journey?['itinerary']:[]),...(relationship?['relationship']:[]),...(truth?['truth']:[])]}],
    roleViews:{host:['gift-options',...(daily?['daily-task-senses']:[]),...(withDailyControl?['daily-control-senses']:[]),...(journey?['itinerary-senses']:[])],actors:{[actorId]:['gift-senses',...(touch?['touch-senses']:[]),...(wardrobe?['wardrobe-senses']:[]),...(daily?['daily-task-senses']:[]),...(withDailyControl?['daily-control-senses']:[]),...(rest?['rest-senses']:[]),...(journey?['itinerary-senses']:[]),...(wishGuidance?['wish-senses']:[]),...(relationship?['relationship-senses']:[]),...(truth?['truth-senses']:[])]}},
    ...(withResponses||touch?{actorResponses:{[actorId]:[...(withResponses?['gift.react']:[]),...(touch?['touch.react']:[])]}}:{}),
    projectReceipt(receipt,{world,state}){
      const result=receipt.result;
      if(Object.hasOwn(result,'touchApplied'))return touch.project(receipt,{world,state});
      if(Object.hasOwn(result,'wardrobeChanged'))return wardrobe.project(receipt,{world,state});
      if(Object.hasOwn(result,'itineraryQueued'))return journey.project(receipt,{world,state});
      if(Object.hasOwn(result,'controlApplied')){
        assertTaskControlDate(state.dailyTaskMaterial,world.time,state.dailyStoryClock);
        if(world.actors[actorId].locationId!==world.locationId)fail('YUNYANG_DAILY_CONTROL_LOCATION_UNSUPPORTED','本入口只在本人近旁施加，不泄远程现场');
        if(receipt.status==='rejected')return [{text:`本次未施加「${result.title}」的推动：${receipt.code}。任务未因此完成，也未重复扣费或加收益。`,entityIds:['player','player-phone'],knownBy:['player'],readerVisible:true}];
        return [{text:`手机已施加「${result.title}」的行为推动；尚未确认任务完成，收益未结算。`,entityIds:['player','player-phone'],knownBy:['player'],readerVisible:true},
          {text:`一股不由自己决定的行为推动作用于${row.heroine.name}，驱使她去执行「${result.title}」。她的心理态度未被改写，也不知道原因或幕后来源；实际行动尚待现场结果。`,entityIds:[actorId],knownBy:[actorId],readerVisible:false}];
      }
      if(Object.hasOwn(result,'wishId'))return [{text:claimedRewardText(result),entityIds:['player','player-phone'],knownBy:['player'],readerVisible:true}];
      if(receipt.status==='rejected')return [{text:`财富不足，${result.giftName}没有出现，也没有扣款。`,
        entityIds:['player','player-phone'],knownBy:['player'],readerVisible:true}];
      if(world.actors[actorId].locationId!==world.locationId)fail('YUNYANG_GIFT_LOCATION_UNSUPPORTED','此纵向入口只执行玩家当前可亲见的礼物出现；不远程泄漏她的现场');
      return [{text:`${result.giftName}凭空出现在${row.heroine.name}手边或身边。她能看到出现的现象；`+
        (withResponses?'出现本身不认定实际接收、幕后身份或关系变化。':'未有实际接收、幕后身份揭示或关系变化。'),
        entityIds:['player',actorId],knownBy:['player',actorId],readerVisible:true}];
    }});
}

export function createC11GiftEntry(content,{withResponses=false,withWishClaims=false,withWishProgress=false,withDailyTasks=false,withDailyControl=false,withStoryClock=false,withDailyGeneration=false,withRest=false,withItinerary=false,withWishGuidance=false,withRelationship=false,withTruth=false}={}){
  if(typeof withTruth!=='boolean')fail('YUNYANG_TRUTH_INVALID','真相能力开关须为布尔值');
  if(typeof withRelationship!=='boolean')fail('YUNYANG_RELATIONSHIP_INVALID','关系能力开关须为布尔值');
  if(typeof withWishGuidance!=='boolean'||withWishGuidance&&!withWishProgress)fail('YUNYANG_WISH_GUIDANCE_INVALID','当前心愿作品须有原心愿进展');
  if(typeof withItinerary!=='boolean'||withItinerary&&!withDailyTasks)fail('YUNYANG_ITINERARY_INVALID','行程作品须启用原日常日期与五维账');
  if(typeof withRest!=='boolean'||withRest&&!withDailyTasks)fail('REST_PROGRAM_INVALID','休息作品须启用原体力与日常任务账');
  if(typeof withDailyGeneration!=='boolean'||withDailyGeneration&&(!withDailyTasks||!withDailyControl))fail('YUNYANG_DAILY_PLAN_INVALID','动态计划作品须启用原日常任务与控制');
  if(typeof withStoryClock!=='boolean'||withStoryClock&&!withWishProgress)fail('YUNYANG_WISH_PROGRESS_INVALID','剧情日期作品须启用原心愿进展');
  if(typeof withDailyControl!=='boolean'||withDailyControl&&!withDailyTasks)fail('YUNYANG_DAILY_TASK_INVALID','任务控制作品须已有日常任务');
  if(withWishProgress&&!withWishClaims)fail('YUNYANG_WISH_PROGRESS_INVALID','心愿推进作品须保同一领取账');
  if(typeof withDailyTasks!=='boolean')fail('YUNYANG_DAILY_TASK_INVALID','日常任务开关须为布尔值');
  const work=createC11Entry(content);work.version=withTruth?'0.1.0-alpha.14-truth':withRelationship?'0.1.0-alpha.13-relationship':withWishGuidance?'0.1.0-alpha.12-wish-guidance':withItinerary?'0.1.0-alpha.11-itinerary':withRest?'0.1.0-alpha.10-rest':withDailyGeneration?'0.1.0-alpha.9-daily-generation':withStoryClock?'0.1.0-alpha.8-story-clock':withDailyControl?'0.1.0-alpha.7-task-control':withDailyTasks?'0.1.0-alpha.6-daily-tasks':withWishProgress?'0.1.0-alpha.5-wish-progress':withWishClaims?'0.1.0-alpha.4-wish-claim':withResponses?'0.1.0-alpha.3-gift-response':'0.1.0-alpha.2-gift-program';
  const h=content.characters.find(row=>row.heroine.id==='C11').heroine;
  work.characters[0].profile+=`\n\n原礼物边界：${h.gifts.rule}。正合心意/合适不证明接受；谨慎/禁区可拒绝、退回或警觉。App礼物出现是现实超自然现象，不默认知道玩家就是幕后。`;
  if(withDailyControl)work.characters[0].profile+=`\n\n原任务第二层边界：${DAILY_CONTROL_RULE}`;
  if(withItinerary)work.characters[0].profile+=`\n\n原行程边界：${content.characters.find(row=>row.heroine.id==='C11').canon.ops['行程']}\n${ITINERARY_RULE}`;
  return work;
}
