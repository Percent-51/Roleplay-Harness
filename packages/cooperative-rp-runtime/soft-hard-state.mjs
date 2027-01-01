// 普通细节登记与真实账本结算。模型无权写 resources/knownBy/lifecycle。
import { copy, text, object, fail } from './protocol.mjs';
import { actorNonliving } from './world-nodes.mjs';
import { checkPurchase, canPayElectronically, debitPurchase, recordPurchase } from './resource-purchases.mjs';
import {adoptTurnScene} from './scene-generation.mjs';
import {encounterWork,validateDossier} from './encounters.mjs';
import {initialState} from './materials.mjs';
import {initialDeterministicState} from './deterministic-gauges.mjs';
import {initialRelations} from './relations.mjs';
import {settleGifts} from './resource-gifts.mjs';

export function initialHardState(work){
  const state=initialState(work),deterministic=initialDeterministicState(work),relations=initialRelations(work);
  return {...state,...(deterministic===undefined?{}:{deterministic}),...(relations===undefined?{}:{relations})};
}

const canonical=value=>text(value,'name').normalize('NFKC').trim().replace(/\s+/gu,' ').toLocaleLowerCase();
const PERSON_TITLES=['老板','店员','摊主','老伯','大爷','大娘','女士','先生'];
// 同一归一入口保留顶层写法；未重复的发言仍须经过原话与实际现场校验。
export function normalizeTurnCandidate(candidate,intent) {
  if(!object(candidate))return candidate;
  const layers=[candidate,...(object(candidate.outcome)?[candidate.outcome]:[])];
  const result={...(object(candidate.outcome)?candidate.outcome:{}),...candidate};
  delete result.outcome;
  const speechLayer=layers.find(row=>Object.hasOwn(row,'speech')||Object.hasOwn(row,'speeches'));
  if(speechLayer)result.speech=Object.hasOwn(speechLayer,'speech')?speechLayer.speech:speechLayer.speeches;
  const emptySpeech=value=>typeof value==='string'?!value.trim():Array.isArray(value)&&
    value.every(row=>typeof row==='string'?!row.trim():typeof row?.quote==='string'&&!row.quote.trim());
  if((!speechLayer||emptySpeech(result.speech))&&object(intent)) {
    const planned=normalizeTurnCandidate(intent);
    if(Object.hasOwn(planned,'speech'))result.speech=planned.speech;
  }
  return result;
}

function moneyClaimCents(raw) {
  const match=/(?:掏|支付|付款|付|拿出|花|出价)\s*([\d零〇一二两三四五六七八九十百千万亿]+(?:\.\d+)?)\s*(?:元|块)?\s*(?=买|购)/u.exec(raw);
  if(!match)return undefined;
  const value=match[1],digits={零:0,〇:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
  let amount;
  if(/^\d+(?:\.\d+)?[万亿]?$/u.test(value))amount=Number(value.replace(/[万亿]$/u,''))*(value.endsWith('万')?10000:value.endsWith('亿')?100000000:1);
  else {
    let total=0,section=0,number=0;
    for(const char of value) {
      if(Object.hasOwn(digits,char))number=digits[char];
      else if(/[十百千]/u.test(char)){section+=(number||1)*({十:10,百:100,千:1000}[char]);number=0;}
      else if(char==='万'){total+=(section+number)*10000;section=0;number=0;}
      else if(char==='亿'){total=(total+section+number)*100000000;section=0;number=0;}
      else return undefined;
    }
    amount=total+section+number;
  }
  const cents=Math.round(amount*100);
  return Number.isSafeInteger(cents)&&cents>0?cents:undefined;
}
export function softWork(work,state) {
  const rows=(state.softNarrative?.entities??[]).filter(row=>row.cycle===(state.lifecycle?.cycle??1));
  if(!rows.length)return work;
  const active={...work,entities:[...work.entities],characters:[...work.characters]};
  for(const row of rows)if(!active.entities.some(entity=>entity.id===row.id)) {
    active.entities.push({id:row.id,name:row.name,kind:row.kind});
    if(row.kind==='person')active.characters.push({id:row.id,profile:row.detail,goals:['按自己的生活与性格回应'],knownFactIds:[],
      initialState:{locationId:row.parentId,condition:row.detail}});
  }
  const routes=state.softNarrative?.routes??[];
  if(routes.length)active.movement={...work.movement,routes:[...(work.movement?.routes??[]),...routes]};
  return active;
}

function resolveEntity(work,state,name,kind) {
  if(typeof name!=='string'||!name.trim())return undefined;
  const exact=work.entities.find(row=>row.id===name);
  if(exact)return exact.kind===kind?exact:undefined;
  const matches=work.entities.filter(row=>row.kind===kind&&(canonical(row.name)===canonical(name)||
    state.softNarrative?.entities.some(item=>item.cycle===(state.lifecycle?.cycle??1)&&item.id===row.id&&item.aliases?.includes(name))));
  if(matches.length)return matches.length===1?matches[0]:undefined;
  if(kind!=='person'||!/^[\p{Script=Han}]{2,}$/u.test(name.trim()))return undefined;
  const present=work.entities.filter(row=>row.kind==='person'&&row.id!==work.play.playerEntityId&&state.present.includes(row.id)&&
    state.actors[row.id]?.locationId===state.locationId&&!actorNonliving(state,row.id));
  const title=PERSON_TITLES.includes(name.trim());
  const titled=present.filter(row=>canonical(row.name).endsWith(canonical(name))||title&&row.name.includes(name.trim()));
  if(titled.length)return titled.length===1?titled[0]:undefined;
  return title&&present.length===1?present[0]:undefined;
}
const chosenMove=(move,input)=>typeof move?.quote==='string'&&move.quote.trim()&&input.text.includes(move.quote)&&
  /走|去|到|前往|进入|迈/u.test(move.quote)&&!/不去|不走|先不|如果|要是/u.test(move.quote);
function movementRoute(work,state,target) {
  return [...(work.movement?.routes??[]),...(state.scene?.routes??[])].find(row=>row.from===state.locationId&&row.to===target?.id);
}
function reachable(work,state,target,route) {
  return target&&(target.id===state.locationId||route?.access==='public'||
    state.softNarrative?.entities.some(row=>row.id===target.id&&row.parentId===state.locationId));
}
// 目的地是裁决前只读预览；不把计划当已抵达，结算仍重核真实地点与时钟。
export function turnLocationContext({work,state,input,intent}) {
  const active=encounterWork(work,state),move=normalizeTurnCandidate(intent)?.move;
  const target=resolveEntity(active,state,move?.destination,'place'),route=movementRoute(active,state,target);
  const destination=chosenMove(move,input)&&reachable(active,state,target,route)&&
    (target.id===state.locationId||move.minutes!==0)?target.id:undefined;
  const presentAt=id=>Object.keys(state.actors).filter(actorId=>actorId!==work.play.playerEntityId&&
    state.actors[actorId].locationId===id&&!actorNonliving(state,actorId));
  const at=id=>({locationId:id,presentActorIds:presentAt(id),presentActors:presentAt(id).map(actorId=>({
    id:actorId,name:active.entities.find(row=>row.id===actorId)?.name,condition:state.actors[actorId].condition}))});
  return {origin:at(state.locationId),
    ...(destination?{destination:at(destination),destinationRequiresAdoptedMove:true}:{})};
}

function playerQuotedSpeeches(input,state,work) {
  const present=state.present.filter(id=>work.entities.some(row=>row.id===id&&row.kind==='person')&&
    state.actors[id]?.locationId===state.locationId&&!actorNonliving(state,id));
  const result=[];
  for(const match of input.text.matchAll(/(?:^|[。！？\n])([^。！？\n“”"]*?(?:说|问|答|喊|夸口)[^。！？\n“”"]*?)[：:]\s*(?:“([^”]+)”|"([^"\n]+)")/gu)) {
    const prefix=match[1],quote=match[2]??match[3];
    if(!/^\s*我/u.test(prefix)||/如果|要是|假如|心想|默念|自言自语|转述|回忆|听|记得|代替|替|说过|想象/u.test(prefix))continue;
    const named=work.entities.filter(row=>row.kind==='person'&&row.id!==work.play.playerEntityId).flatMap(row=>{
      const aliases=state.softNarrative?.entities.find(item=>item.id===row.id&&item.cycle===(state.lifecycle?.cycle??1))?.aliases??[];
      const names=[row.name,...aliases];
      // 完整名字优先；中文短称取名称尾部/已出现的职业称呼，不从私有profile推测身份。
      const lengths=names.flatMap(name=>{
        if(typeof name!=='string')return [];
        if(prefix.includes(name))return [name.length];
        if(!/^[\p{Script=Han}]+$/u.test(name))return [];
        const suffixes=PERSON_TITLES.filter(title=>name.includes(title)&&prefix.includes(title)).map(title=>title.length);
        for(let n=2;n<name.length;n++)if(prefix.includes(name.slice(-n)))suffixes.push(n);
        return suffixes;
      });
      return lengths.length?[{id:row.id,length:Math.max(...lengths),exact:names.some(name=>typeof name==='string'&&prefix.includes(name))}]:[];
    });
    const exact=named.filter(row=>row.exact),longest=Math.max(0,...named.map(row=>row.length));
    const matches=exact.length?exact:named.filter(row=>row.length===longest);
    let recipientId;
    if(matches.length===1&&present.includes(matches[0].id))recipientId=matches[0].id;
    else if(named.length===0) {
      // 最近本人回话须对应真实玩家送话；有后续移动事件则不延续旧对话对象。
      const replyIndex=state.records.findLastIndex(row=>row.kind==='told'&&row.speakerId!==work.play.playerEntityId&&
        row.knownBy.includes(work.play.playerEntityId));
      const reply=state.records[replyIndex];
      const contacted=reply&&present.includes(reply.speakerId)&&state.records.slice(0,replyIndex).some(row=>
        row.kind==='told'&&row.speakerId===work.play.playerEntityId&&row.knownBy.includes(reply.speakerId));
      const moved=reply&&state.records.slice(replyIndex+1).some(row=>row.kind==='event'&&
        row.entityIds.includes(work.play.playerEntityId)&&row.entityIds.filter(id=>work.entities.some(e=>e.id===id&&e.kind==='place')).length>1);
      const roleAddress=/(?:老板|店员|摊主|老伯|大爷|大娘|女士|先生)/u.test(prefix);
      const addressed=roleAddress||/问(?:他|她|您|你)|(?:对|向|跟|和)(?:他|她|您|你)/u.test(prefix);
      if(addressed&&present.length===1)recipientId=present[0];
      else if(!roleAddress&&contacted&&!moved)recipientId=reply.speakerId;
    }
    if(recipientId)result.push({recipientId,quote});
  }
  return result;
}

export function settleSoftHard({work,materials,input,requestId,candidate={},intent}) {
  candidate=normalizeTurnCandidate(candidate,intent);
  const planned=normalizeTurnCandidate(intent);
  const state=materials.state,player=work.play.playerEntityId,cycle=state.lifecycle?.cycle??1;
  const guidance=[],registered=[],receipts=[],speeches=[],bindings=[];
  const guide=(code,fact,next)=>guidance.push({code,fact,next,delivery:'用环境或人物自然接演，保留玩家选择，不要求重说'});
  const hard=['balanceCents','resources','knownBy','lifecycle','death','acquisitions','stateChanges'];
  if(!object(candidate)){guide('ordinary_detail','这个细节还没形成明确结果。','继续眼前的自然互动。');return {guidance,registered,receipts,speeches,bindings};}
  if(hard.some(key=>Object.hasOwn(candidate,key)))guide('authored_facts','普通叙述不能改写钱、库存、生命或别人未获知的事实。','按当前事实继续回应。');
  const claimed=moneyClaimCents(input.text);
  if(state.resources&&claimed>state.resources.balanceCents)
    guide('insufficient_claimed_funds','这笔夸口的金额超过当前真实余额，街道物权没有改变，钱也没有扣除。','可以接住玩笑，再问实际货物与价格，保留玩家下一步选择。');
  const setting=[work.play.premise,...work.principles].join('\n');
  if(/现实|不存在魔法|普通当代/u.test(setting)&&/凭空|变出|从空[^。！？]*生成/u.test(input.text))
    guide('unsupported_creation','当前作品的现实条件不支持凭空变出物品，这句话没有产生可持有或可交易的库存。','让环境或人物自然接住夸口，继续眼前的普通互动。');
  for(const row of Array.isArray(candidate.guidance)?candidate.guidance:[]) {
    if(typeof row?.fact==='string'&&row.fact.trim()&&typeof row.next==='string'&&row.next.trim())
      guidance.push({code:typeof row.code==='string'?row.code:'narrative_guidance',fact:row.fact,next:row.next,origin:'model'});
  }
  if(typeof candidate.guidance==='string'&&candidate.guidance.trim())guidance.push({code:'narrative_guidance',fact:candidate.guidance,
    next:'仅作叙事建议；本人回应由实际收到的话与本人岗位生成。',origin:'model'});
  state.softNarrative??={entities:[],routes:[]};state.softNarrative.routes??=[];
  let active=adoptTurnScene({work:encounterWork(work,state),materials,candidate,requestId,input});
  const origin=state.locationId,discoveries=Array.isArray(candidate.discoveries)?candidate.discoveries:[];
  const resolve=(name,kind)=>resolveEntity(active,state,name,kind);
  const resolvePlace=name=>resolve(name,'place');
  const declarations=new Map();
  for(const row of discoveries)if(typeof row?.id==='string'&&row.id.trim()) {
    const targets=declarations.get(row.id)??new Set();targets.add(`${row.kind}:${row.name}`);declarations.set(row.id,targets);
  }
  const conflicts=new Set([...declarations].filter(([,targets])=>targets.size>1).map(([id])=>id));
  function bind(alias,entityId,basis) {
    if(typeof alias!=='string'||!alias.trim()||alias===entityId)return;
    const row=state.softNarrative.entities.find(item=>item.id===entityId&&item.cycle===cycle);
    if(!row)return;
    const owned=active.entities.find(item=>item.id===alias||canonical(item.name)===canonical(alias));
    const prior=state.softNarrative.entities.find(item=>item.cycle===cycle&&item.aliases?.includes(alias));
    if(conflicts.has(alias)||owned&&owned.id!==entityId||prior&&prior.id!==entityId) {
      guide('local_identity_conflict','这个局部引用对应了不同人物或地点。','沿已明确的姓名和现场继续，不把别人的身份套给新对象。');return;
    }
    if(!row.aliases?.includes(alias)){row.aliases??=[];row.aliases.push(alias);bindings.push({alias,id:entityId,kind:row.kind,basis,sourceId:row.sourceId});}
  }
  function register(discovery) {
    if(!discovery||!['place','person','object'].includes(discovery.kind)||typeof discovery.name!=='string'||!discovery.name.trim()||
      typeof discovery.detail!=='string'||!discovery.detail.trim()) {
      guide('ordinary_detail','这个细节尚未明确。','继续描写眼前可确认的场景。');return;
    }
    const addressed=discovery.kind==='person'&&(Array.isArray(candidate.speech)?candidate.speech:[]).some(row=>
      typeof row?.recipientId==='string'&&row.recipientId.trim()&&(canonical(row.recipientId)===canonical(discovery.name)||row.recipientId===discovery.id||
        !resolve(row.recipientId,'person')&&!active.entities.some(entity=>entity.id===row.recipientId)&&input.text.includes(discovery.name)&&
        new Set(discoveries.filter(item=>item?.kind==='person'&&typeof item.name==='string'&&input.text.includes(item.name)).map(item=>item.name)).size===1)&&
      typeof row.quote==='string'&&row.quote.trim()&&input.text.includes(row.quote));
    const parentId=discovery.parentId===undefined?(addressed?state.locationId:origin):resolvePlace(discovery.parentId)?.id??discovery.parentId;
    if(parentId!==origin&&parentId!==state.locationId) {guide('remote_discovery','远处的东西此刻还看不到、也拿不到。','先沿真实路程靠近，或向在场人物询问。');return;}
    const existing=active.entities.find(row=>canonical(row.name)===canonical(discovery.name)&&row.kind===discovery.kind&&
      (['place','person'].includes(row.kind)||state.softNarrative.entities.find(item=>item.id===row.id)?.parentId===parentId||state.entities[row.id]?.locationId===parentId));
    if(existing){registered.push({id:existing.id,name:existing.name,kind:existing.kind});bind(discovery.id,existing.id,'discovery.id');return;}
    if(discovery.kind==='person'&&Object.hasOwn(discovery,'dossier'))validateDossier(discovery.dossier,{path:'discovery.dossier',authored:false,
      entity:(id,kind,path)=>{if(!active.entities.some(row=>row.id===id&&row.kind===kind))
        fail('MESSAGE_INVALID',`${path} 须引用既有人物`);}});
    let ordinal=state.softNarrative.entities.length+1,id=`soft-${cycle}-${discovery.kind}-${ordinal}`;
    while(active.entities.some(row=>row.id===id))id=`soft-${cycle}-${discovery.kind}-${++ordinal}`;
    // 玩家亲见与新人物的本人身份；不因同地把玩家经历、秘密授给其他NPC。
    const observers=discovery.kind==='person'?[player,id]:[player];
    const record=materials.add({kind:'event',text:discovery.detail,entityIds:[id,parentId],sourceIds:[],knownBy:observers,
      public:false,readerVisible:true});
    const row={id,name:discovery.name.normalize('NFKC').trim(),kind:discovery.kind,detail:discovery.detail,parentId,cycle,sourceId:record.id,
      ...(discovery.kind==='person'&&discovery.dossier?{dossier:copy(discovery.dossier)}:{})};
    state.softNarrative.entities.push(row);
    const {dossier,...visibleRow}=row;registered.push(copy(visibleRow));
    if(row.kind==='place')state.softNarrative.routes.push({from:parentId,to:id,minutes:1,access:'public'},
      {from:id,to:parentId,minutes:1,access:'public'});
    if(row.kind==='person'){state.actors[id]={locationId:parentId,condition:row.detail,goals:['按自己的生活与性格回应']};if(parentId===state.locationId)state.present.push(id);}
    else state.entities[id]={locationId:parentId,condition:row.detail};
    active=encounterWork(work,state);
    bind(discovery.id,id,'discovery.id');
  }
  // 先建可达地点并采用移动，再登记明确被玩家在目的地搭话的新人物。
  for(const discovery of discoveries.filter(row=>row?.kind==='place'))register(discovery);
  // 原稿未附局部ID定义时，逐字移动原话明确点名的唯一新地点才可补绑定。
  if(candidate.move&&!resolvePlace(candidate.move.destination)&&!active.entities.some(row=>row.id===candidate.move.destination)) {
    const quote=candidate.move.quote??(candidate.move.destination===planned?.move?.destination?planned.move.quote:undefined);
    const matches=[...new Map(registered.filter(row=>row.kind==='place'&&typeof quote==='string'&&input.text.includes(quote)&&quote.includes(row.name)).map(row=>[row.id,row])).values()];
    if(matches.length===1)bind(candidate.move.destination,matches[0].id,'unique-place-in-move-quote');
  }
  if(candidate.move) {
    const move={...candidate.move},target=resolvePlace(move.destination);
    if(move.quote===undefined&&target&&resolvePlace(planned?.move?.destination)?.id===target.id)move.quote=planned.move.quote;
    const route=movementRoute(active,state,target),allowed=reachable(active,state,target,route);
    if(!allowed)guide('physical_route','那里尚未有实际可达的路径。','顺着眼前环境寻找入口，不写成已经抵达。');
    else if(target.id!==state.locationId&&move.minutes===0)guide('physical_time','走过去还要花一点时间。','顺着路程接演，不能一瞬出现在另一地点。');
    else if(!chosenMove(move,input))guide('unproposed_move','玩家没有作出这一步移动选择。','给出眼前可走的路，不替玩家迈出下一步。');
    else {
      const from=state.locationId,minutes=target.id===from?0:route?.minutes??1;
      state.time+=minutes;state.locationId=target.id;state.actors[player].locationId=target.id;
      state.present=Object.keys(state.actors).filter(id=>id!==player&&state.actors[id].locationId===target.id&&!actorNonliving(state,id));
      const record=materials.add({kind:'event',text:`你沿实际路径从${from}走到${target.name}。`,entityIds:[player,from,target.id],
        sourceIds:[],knownBy:[player],public:false,readerVisible:true});
      receipts.push({kind:'move',from,to:target.id,minutes,sourceId:record.id});
    }
  }
  for(const discovery of discoveries.filter(row=>row?.kind!=='place'))register(discovery);
  // 不按英文ID猜姓名；同轮原话点名的唯一新在场人物才能取得未定义的接收者别名。
  for(const speech of Array.isArray(candidate.speech)?candidate.speech:[]) {
    if(typeof speech?.quote!=='string'||!speech.quote.trim()||!input.text.includes(speech.quote)||
      resolve(speech.recipientId,'person')||active.entities.some(row=>row.id===speech.recipientId))continue;
    const matches=[...new Map(registered.filter(row=>row.kind==='person'&&input.text.includes(row.name)&&state.present.includes(row.id)&&
      state.actors[row.id]?.locationId===state.locationId).map(row=>[row.id,row])).values()];
    if(matches.length===1)bind(speech.recipientId,matches[0].id,'unique-new-person-in-player-input');
  }
  if(candidate.purchase) {
    const {offerId,quantity,quote}=candidate.purchase;
    let offer=work.resourcePurchases?.offers.find(row=>row.id===offerId);
    if(!offer&&typeof quote==='string'&&input.text.includes(quote)) {
      const discovery=discoveries.find(row=>row?.kind==='object'&&row.id===offerId);
      const entity=resolve(offerId,'object');
      const reserved=active.entities.find(row=>row.id===offerId);
      const name=conflicts.has(offerId)||reserved&&reserved.kind!=='object'?undefined:
        entity?.name??discovery?.name??(!reserved?offerId:undefined);
      if(typeof name==='string'&&name.trim().length>=2&&quote.includes(name.trim())) {
        const matches=(work.resourcePurchases?.offers??[]).filter(row=>row.locationId===state.locationId&&canonical(row.name).endsWith(canonical(name)));
        if(matches.length===1){offer=matches[0];bindings.push({alias:offerId,id:offer.id,kind:'purchase-offer',basis:'unique-registered-offer-in-purchase-quote'});}
      }
    }
    if(!offer)guide('unregistered_stock','这件东西还没有可结算的实际供货来源。','先问清货物与价格，别写成已经付钱拿到。');
    else if(typeof quote!=='string'||!quote.trim()||!input.text.includes(quote)||
      !/买|购|付款|支付|结账|付钱/u.test(quote)||/不买|不付|先不|问价|多少钱|如果|要是/u.test(quote)||
      /如果|要是|再考虑|考虑.*买|想问|问问|先看看|不买|不付|他说|她说|说过/u.test(input.text))
      guide('unproposed_purchase','这轮还在看货或询问，没有作出付款选择。','店员可以报价，把选择留给玩家。');
    else if(!Number.isSafeInteger(quantity)||quantity<1||!Number.isSafeInteger(quantity*offer.unitPriceCents))
      guide('purchase_quantity','购买数量还没有明确到可以开单。','请店员确认要哪件、多少份。');
    else {
      const order={offer,quantity,cost:quantity*offer.unitPriceCents,delivered:true};
      try{checkPurchase(order,state.resources,state.locationId,state.time,'PURCHASE_UNAVAILABLE',canPayElectronically(work,state));}
      catch(error){if(error.code!=='PURCHASE_UNAVAILABLE')throw error;
        guide('purchase_unavailable',state.resources.balanceCents<order.cost?'口袋里的钱不够付这笔货款。':'这批货的地点、库存、付款渠道或效期尚不满足。','店员可以留货、换便宜选择或说明实际情况，钱与商品仍在原处。');order.delivered=false;}
      if(order.delivered) {
        const at=state.time+offer.minutes;
        if(offer.expiresAtMinute!==undefined&&at>=offer.expiresAtMinute||offer.saleEndsAtMinute!==undefined&&at>=offer.saleEndsAtMinute)
          guide('sale_ended','结账时这批货已过效期或停止供货。','钱和货仍在原处，让店员解释可选办法。');
        else {state.time=at;debitPurchase(state.resources,order);
          const record=materials.add({kind:'event',text:`你支付${order.cost}分，买到${quantity}${offer.unit}${offer.name}。`,
            entityIds:[player,offer.locationId],sourceIds:[],knownBy:[player],public:false,readerVisible:true});
          recordPurchase(state.resources,order,{requestId,time:at,sourceId:record.id});receipts.push({kind:'purchase',...copy(state.resources.receipts.at(-1))});}
      }
    }
  }
  settleGifts({work,materials,input,receipts});
  const declaredSpeech=Array.isArray(candidate.speech)?candidate.speech:[];
  // 明确原话已有投递意图时只走原身份校验，不绕过未绑定/冲突的接收者另投一次。
  const pendingSpeech=[...declaredSpeech,...playerQuotedSpeeches(input,state,active).filter(row=>
    !declaredSpeech.some(declared=>declared?.quote===row.quote))];
  for(const row of pendingSpeech) {
    const recipient=resolve(row?.recipientId,'person');
    const recipientId=recipient?.id;
    if(typeof row?.quote!=='string'||!row.quote.trim()||!input.text.includes(row.quote)||
      !state.present.includes(recipientId)||actorNonliving(state,recipientId)||state.actors[recipientId]?.locationId!==state.locationId) {
      guide('speech_contact','对方还没有实际听到这段话。','先按真实接触继续，不让远处人物凭空知道。');continue;
    }
    if(materials.state.records.some(record=>record.id.startsWith(`${requestId}:`)&&record.kind==='told'&&
      record.speakerId===player&&record.text===row.quote&&record.knownBy.includes(recipientId)))continue;
    const record=materials.add({kind:'told',text:row.quote,entityIds:[player],sourceIds:[],speakerId:player,
      knownBy:[player,recipientId],public:false,readerVisible:true});
    speeches.push({recipientId,sourceId:record.id,quote:row.quote});
  }
  return {guidance,registered,receipts,speeches,bindings};
}
