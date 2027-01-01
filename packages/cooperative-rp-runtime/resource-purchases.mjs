import { isDeepStrictEqual } from 'node:util';
import { fail, keys, copy } from './protocol.mjs';
import { carriedUsableDevice } from './information-access.mjs';
import { validateGifts } from './resource-gifts.mjs';

const integer = (value, minimum = 0) => Number.isSafeInteger(value) && value >= minimum;
const slots = ['hunger','thirst'];
const levels = ['舒适','偏低','告急','崩溃'];
const slotName = {hunger:'饥饿',thirst:'口渴'};
const tenths = quantity => Math.round(quantity * 10);
const batchDefinition = (work, state, id) => work.resourcePurchases.offers.find(row => row.id === id) ??
  work.resourcePurchases.gifts?.find(row => row.id === id) ??
  state.scene?.supplies?.find(row => row.id === id);

export function validatePurchases(work, {fields,array,string,entity,invalid}) {
  if (!Object.hasOwn(work,'resourcePurchases')) return;
  const path='work.resourcePurchases', policy=work.resourcePurchases;
  fields(policy,['openingBalanceCents','electronicPayment','usablePaymentDevice','paymentDeviceId','offers','gifts','consumption','placement','independentObjectIds'],path);
  if(Object.hasOwn(policy,'paymentDeviceId')){
    const at=`${path}.paymentDeviceId`;
    entity(policy.paymentDeviceId,'object',at);
    if(!Array.isArray(work.informationAccess?.devices)||!work.informationAccess.devices.some(row=>row?.id===policy.paymentDeviceId))
      invalid(at,'须使用已登记的随身媒介 ID');
  }
  if(Object.hasOwn(policy,'independentObjectIds')){
    const at=`${path}.independentObjectIds`, values=array(policy.independentObjectIds,at);
    if(!values.length||new Set(values).size!==values.length)invalid(at,'须为非空且无重复的场景物件 ID');
    values.forEach((id,i)=>entity(id,'object',`${at}[${i}]`));
  }
  if (!integer(policy.openingBalanceCents)) invalid(`${path}.openingBalanceCents`,'须为非负安全整数分');
  for (const key of ['electronicPayment','usablePaymentDevice'])
    if (typeof policy[key]!=='boolean') invalid(`${path}.${key}`,'须为布尔值');
  const ids=new Set(), batches=new Set();
  for (const [index,offer] of array(policy.offers,`${path}.offers`).entries()) {
    const name=`${path}.offers[${index}]`;
    fields(offer,['id','locationId','itemId','name','unit','stock','unitPriceCents','minutes','available','expiresAtMinute','saleEndsAtMinute'],name);
    for (const key of ['id','itemId','name','unit']) string(offer[key],`${name}.${key}`);
    entity(offer.locationId,'place',`${name}.locationId`);
    const batch=JSON.stringify([offer.locationId,offer.itemId]);
    if (ids.has(offer.id)||batches.has(batch)) invalid(name,'购买规则或地点批次重复');
    ids.add(offer.id);batches.add(batch);
    for (const key of ['stock','unitPriceCents','minutes'])
      if (!integer(offer[key],1)) invalid(`${name}.${key}`,'须为正安全整数');
    if (typeof offer.available!=='boolean') invalid(`${name}.available`,'须为布尔值');
    if (policy.placement&&!integer(tenths(offer.stock),1)) invalid(`${name}.stock`,'可转移批次数须能精确计至十分之一');
    for(const key of ['expiresAtMinute','saleEndsAtMinute'])
      if (Object.hasOwn(offer,key)&&!integer(offer[key],1))invalid(`${name}.${key}`,'须为正安全整数分钟');
  }
  validateGifts(work,{fields,array,string,entity,invalid});
  if(Object.hasOwn(policy,'placement')){
    const at=`${path}.placement`;
    fields(policy.placement,['spots','openScene'],at);
    if(Object.hasOwn(policy.placement,'openScene')&&policy.placement.openScene!==true)
      invalid(`${at}.openScene`,'启用时须为true，未启用省略');
    const spots=array(Object.hasOwn(policy.placement,'spots')?policy.placement.spots:(policy.placement.openScene===true?[]:undefined),`${at}.spots`), ids=new Set();
    if(!spots.length&&policy.placement.openScene!==true)invalid(`${at}.spots`,'须有至少一个可信本人存放位置');
    for(const [i,spot] of spots.entries()){
      const path=`${at}.spots[${i}]`;
      fields(spot,['id','locationId','name','minutes'],path);
      string(spot.id,`${path}.id`);string(spot.name,`${path}.name`);
      entity(spot.locationId,'place',`${path}.locationId`);
      if(ids.has(spot.id)||!integer(spot.minutes))invalid(path,'存放位置 ID 不得重复，耗时须为非负安全整数');
      ids.add(spot.id);
    }
  }
  if(!Object.hasOwn(policy,'consumption'))return;
  const at=`${path}.consumption`, rules=policy.consumption;
  fields(rules,['slots','uses','startsAtWorldNodeId'],at);
  if(Object.hasOwn(rules,'startsAtWorldNodeId')){
    const nodePath=`${at}.startsAtWorldNodeId`;
    const id=string(rules.startsAtWorldNodeId,nodePath);
    if(!work.worldNodes?.some(node=>node.id===id))invalid(nodePath,'须引用本作已有的固定世界节点');
  }
  fields(rules.slots,slots,`${at}.slots`);
  for(const slot of slots)if(!integer(rules.slots[slot],1))invalid(`${at}.slots.${slot}`,'每档须为正整数分钟');
  const usedIds=new Set(), usedItems=new Set();
  if(!array(rules.uses,`${at}.uses`).length)invalid(`${at}.uses`,'须有至少一种实际用途');
  for(const [index,use] of rules.uses.entries()){
    const name=`${at}.uses[${index}]`;
    fields(use,['id','itemId','unit','minutes','slot','recoveryPerTenth'],name);
    for(const key of ['id','itemId','unit'])string(use[key],`${name}.${key}`);
    const lots=policy.offers.filter(offer=>offer.itemId===use.itemId);
    const total=lots.reduce((count,offer)=>count+tenths(offer.stock),0);
    if(!lots.length||!integer(total,1)||usedIds.has(use.id)||usedItems.has(use.itemId))invalid(name,'用途不得重复且须有可精确计量的供货');
    usedIds.add(use.id);usedItems.add(use.itemId);
    if(!slots.includes(use.slot)||!integer(use.minutes,1)||!integer(use.recoveryPerTenth,1)||!integer(total*use.recoveryPerTenth,1))
      invalid(name,'用途须指向合法槽、完整耗时和可精确计量的补充分钟');
  }
}

export function initialResources(work) {
  const policy=work.resourcePurchases, nodeId=policy.consumption?.startsAtWorldNodeId;
  const startsAt=nodeId===undefined?work.initial.time:work.worldNodes.find(node=>node.id===nodeId).at;
  return {balanceCents:policy.openingBalanceCents,electronicPayment:policy.electronicPayment,
    usablePaymentDevice:policy.usablePaymentDevice,remaining:Object.fromEntries([...policy.offers,...(policy.gifts??[])].map(offer=>[offer.id,offer.stock])),
    carried:[],receipts:[],...(policy.consumption?{needs:Object.fromEntries(slots.map(slot=>[slot,{at:startsAt,deficit:0}])),intakes:[]}: {}),
    ...(policy.placement?{placed:[],transfers:[]}:{})};
}

function purchaseTimeBarrier(offer,time){
  if(offer.expiresAtMinute!==undefined&&time>=offer.expiresAtMinute)return 'expired';
  if(offer.saleEndsAtMinute!==undefined&&time>=offer.saleEndsAtMinute)return 'sale_closed';
}

function offerBarrier(offer,time,remaining){
  return purchaseTimeBarrier(offer,time)??(!offer.available?'not_offered':remaining===0?'sold_out':undefined);
}

export function checkoutView(work, state) {
  const resources=state.resources;
  if (!resources) return;
  const offers=work.resourcePurchases.offers.filter(offer=>offer.locationId===state.locationId);
  if (!offers.length) return;
  return {balanceCents:resources.balanceCents,canPay:canPayElectronically(work,state),
    offers:offers.map(({stock,...offer})=>{
      const remaining=resources.remaining[offer.id];
      const unavailable=offer.saleEndsAtMinute!==undefined&&offerBarrier(offer,state.time,remaining);
      return {...offer,remaining,...(unavailable?{unavailable}:{})};
    })};
}

export function canPayElectronically(work,state){
  const deviceId=work.resourcePurchases.paymentDeviceId;
  return state.resources.electronicPayment&&(deviceId===undefined?state.resources.usablePaymentDevice:carriedUsableDevice(state,deviceId));
}

export function retailInspectionView(work,state){
  if(!state.resources)return;
  const batches=work.resourcePurchases.offers.filter(offer=>offer.locationId===state.locationId).map(offer=>{
    const remaining=state.resources.remaining[offer.id];
    const unavailable=offerBarrier(offer,state.time,remaining);
    return {name:offer.name,remaining,unit:offer.unit,...(unavailable?{unavailable}:{})};
  });
  if(batches.length)return {locationId:state.locationId,batches};
}

export const RETAIL_INSPECTION_RULE = 'retailInspection 是当前地点的登记批次，不是玩家已看见的货架、标签或目录。保护该批次身份、价格、库存、效期和可售条件；过期、未开放、停供或售罄批次不能写成当前可买，不凭新包装、新品牌、新日期或普通菜单增设可交易批次、刷新旧货或替换登记价格。sale_closed 只表示该批次已停止供货，不代表售罄、店铺关闭或原买到的货变质。核登记批次时，字样可辨不等于已知具体印字；其品名、生产日期、保质期及用于判断效期的手机绝对日期只按作品或本次渠道可核的原证逐项交付，缺证据保未知。现场未被作者保留或专项规则约束的普通未定菜单、标价、营业告示及其他物件，仍可按世界观和当前事实合理生成、经主持采用发表并保原来源，不因同在销售地点全禁。不以表中省略断言现场没有别的物件，不把账面值直接写成玩家亲见；生成牌面不证明库存、付款、服务在岗或本人承诺，看货不付款。';
export const RETAIL_INSPECTION_REVIEW_RULE = '采用及终审核登记批次的实际来源与交易条件；若候选靠未知包装、品牌、日期、保质期或菜单把登记批次刷新成可售、改身份／价格／库存，先纠正，不能拿本候选自写的文字证明它自己。保护对象是登记批次和既有事实，不一律禁止现场普通未定且非核心、非专项的菜单、标价与告示；合理生成须实际可读、显式采用发表后保原来源，正文不再另造。终审不把已过期、停供或售罄的登记批次推成仍可购买，不把后台余量冒充亲见，不凭牌面附送成交、在岗或本人承诺。';

export const PURCHASE_RULING_RULE = `若玩家此刻已明确选择购买（不只是到店、问价、看货或待条件确认），且当前地点和 checkout 确有依据，单独返回玩家一项购买：purchase:{offerId,quantity}，quantity 是原意授权的整数份数；advanceMinutes 取规则分钟。effects、stateChanges、completedScheduleIds 均为 []，收据由宿主生成。不要编客服身份、付款、成交或数量；当前不能买时按实际原因裁未成交，不输出 purchase。checkout.canPay 为 false 时不推进交易或推断店铺关门。checkout 的 unavailable 是当前批次限制；sale_closed 只指该批供货已截止。当前可开单而在结算时到点的，按规则提交这一步，由宿主交付未成交。`;
export const PURCHASE_HOST_RULE = `购买须按原话核对是否明确授权、数量、条件及实际地点，区别询问、看货、到店和成交。若有明确购买，单独安排玩家 act（playerScope.quote 用原话的购买短句），抵达后才裁；采用时只用宿主生成的交易后果。未采用不算扣款或取得；同一次选择不重复结账。`;
export const PURCHASE_DELIVERY_RULE = `只有已采用的宿主交易后果才能写成付款或拿到商品。进店、问价、听到有人说有货以及购买候选都不能当交易收据。`;
export const PURCHASE_CHECKPOINT_RULE = `你是主持，只核眼前唯一待采用的购买候选。读完整 input、checkoutCheckpoint、现态及本轮已实际发表的结果。必须是玩家在当前地点按原话授权的商品、份数和付款；不能把想看看、先问价或前置条件没成当成交。候选尚未付款或入库。
候选合法，且发表后已足以回应整条请求时，原样返回 checkoutCheckpoint.planIfComplete 的值作为完整 JSON 计划。不要再套一层字段，publish 是数组，此步不加 requestReview。过去所见和玩家明确不买的物品用于核本轮范围，不能用旧轮引句签 handled。正文只在实际发表后开工，独立终审再用本轮真实结果核完整原话。不要另开一轮只安排正文。
若玩家还要求实际完成后续动作，或现在有更早的条件或决定，沿原 plan 只处理当前可行的一步，不闭合正文；候选不符可取代后重裁。需要旧依据用原 query。只返回一个JSON，不用 deliver 采用裁决，不在本步 finish。`;
const CONSUMPTION_QUANTITY_RULE = 'consume.quantity 用物品原单位的数量，与 quantityAvailable 同单位，步长 0.1；例如单位是瓶时，半瓶写 0.5，5 就是五瓶，不是五个十分位。';
export const CONSUMPTION_HOST_RULE = `明确吃喝时，按原话核物品、份量与条件，单独安排玩家 act；playerScope.quote 只取吃喝及其限制的逐字原话片段。先吃喝再看、走或说时，后项另派，按原话顺序在实际采用前项后继续；不能把两项放进同一个裁决，也不能因后项未裁而取代正确的吃喝候选。按完整原话核各项结果。查看包、询问或准备稍后吃喝不授权扣量，他人持有或仅提议给出的东西不算玩家库存。${CONSUMPTION_QUANTITY_RULE} 宿主生成的候选文字和 quantity 一致；与原话不符是实际用量错误，取代后要求重裁正确数量，不当成文字笔误，也不重复派同样错误候选。`;
export const CONSUMPTION_RULING_RULE = `吃喝只用 intake.uses 中可用的规则。本人明确选择当下吃喝时，可返回单独的 consume:{ruleId,quantity}。${CONSUMPTION_QUANTITY_RULE} advanceMinutes 按规则，effects、stateChanges、completedScheduleIds 均为 []。若本任务同时要求真实吃喝和另一个观察、移动、交易或送话结果，先用 coordinate/scope_change 请主持拆分，不在 consume 候选夹带第二项。缺货、过期或只是问时不返回 consume；只交玩家此刻能确认的情况，不编成功。不指定新角色及自动代做。`;
export const CONSUMPTION_DELIVERY_RULE = `只按实际发表的食水回执写吃喝、余量和主观感受；「」内是品名，其中的容量或热量规格不是本次用量。以回执的实际原单位为准，不另换算；玩家问随身余量时直接交付回执的前后值。未采用候选、购买和过期不等于已吃喝；饥渴不等于受伤或死亡，不给别人自动授知。`;
export const PLACEMENT_HOST_RULE = '已采购或已放在已登记位置的物资按 placement 核原话、批次、量、位置和前置，先单独安排玩家 act 转移，再接续有实际依赖的说话或行动。只有宿主正式发表的转移才是放下或取回，不用同名普通道具或旧履历替代。普通行动若把随身批次写成已从身上放到某处，或把存放批次写成已经取回，即使没有对应 stateChanges 也先取代该候选，只按玩家原意重裁；不能先发表、再只改正文称呼。';
export const PLACEMENT_RULING_RULE = '对本处 placement 中已经随身或已存放的购买批次，本人明确要放下或取回才返回 transfer:{operation:"place"或"retrieve",spotId,offerId,quantity}；单独裁这一步，advanceMinutes 取该位置规则耗时，effects/stateChanges/completedScheduleIds 都空。核当前来源和数量，无依据不裁成功；不得用同名普通实体替代批次或夹带后续聊天。';
export const NO_PLACEMENT_RULING_RULE = '当前地点无登记存放点。购得的随身批次仍随身；走路、坐下、等候等普通动作不附带放下或取回。即使现场有桌椅，也不把它当成存放点或在 effects、condition 等文字里把批次写到身外。';
export const PLACEMENT_DELIVERY_RULE = '购买批次的放下、取回只写宿主已经实际发表的转移结果；批次与形似／同名普通道具要分开，放在原处的东西不是目前随身。';
export const PLACEMENT_EVIDENCE_RULE = '先核 placementEvidence：carried 和本地 spots.items 是实盘；spots 空表示本地无登记存放点。当前批次归属和数量以账本为准，即使旧 condition、观察或收据与现在同分钟；其中有据的站位和历史仍可用。旧材料或派工若称批次放在别处而实盘仍随身，不让玩家补一次拿取。只核持有现况不写成新搜查、清点或转移；知道存放处有货不等于已看见、够得到或获准取用。只有 thisRequestTransferSourceIds 中的事实才证明本轮已经转移；尚待采用的转移只走单独的 transfer，不以普通候选的 effects 或 condition 代账。';

export const RESOURCE_IDENTITY_RULE = 'resourceIdentity.carried 是玩家实际购买批次，不是场景实体。水或其他批次只随身走路、坐下或等候时不改账；观察只填玩家及真正涉及的场景，不为批次填同名 effects.entityIds 或 stateChanges。只有实际见到 independentObjects 中的那件独立物件才用它的 ID；若确实操作该物件，task.sourceIds 须引用行动者起点在此时实际亲见该物的 sourceIds，先发表真实观察再操作。不要用买货凭据、名字或旧戏替代；仅在有实际放取或耗用时改批次。';
export const RESOURCE_IDENTITY_DELIVERY_RULE = '随身批次跟本人移动不等于拿走场景中的同名物件；没有实际转移或消费来源，不写成物品已搬离、处置或余量改变。只确认仍随身时，保留原来的物品称呼，不自行写成一件或多件、未开封或新增用量；这些细节须各有依据。';
export const CARRIED_SUPPLY_DELIVERY_RULE = 'carriedSupplies 是 at 时刻实际随身的登记批次。只在交代当前持有量有用时按 items 的 quantity 和 unit 写，不把多份写成一件，不把品名规格当总量或本次用量；expired 项不能当有效供给。这不是本轮清点、拆封、查明效期或获取的见闻，不能替代实际吃喝、购买或转移回执，也不能拿当前量反推旧时点。';

function physicalObjectSources({time,records},entityId,actors,actingEntityIds){
  // 较早作业可晚于实际结束才入账；入账分钟不能刷新观察的时效。
  return records.filter(row=>row.kind==='event'&&(row.activityWindow?.endTime??row.time)===time&&row.entityIds.includes(entityId)&&
    actingEntityIds.some(actorId=>row.knownBy.includes(actorId)&&row.entityIds.includes(actors[actorId]?.locationId)));
}

export function resourceIdentityView(work,state,actingEntityIds=[work.play.playerEntityId]){
  const policy=work.resourcePurchases;
  if(!policy?.independentObjectIds)return;
  return {
    carried:state.resources.carried.map(batch=>{
      const {name,unit}=batchDefinition(work,state,batch.offerId);
      return {...batch,name,unit};
    }),
    independentObjects:policy.independentObjectIds.map(entityId=>({entityId,
      name:work.entities.find(row=>row.id===entityId).name,
      sourceIds:physicalObjectSources(state,entityId,state.actors,actingEntityIds).map(row=>row.id)})),
  };
}

export function checkResourceObjectIdentity(work,state,task,result,{time=state.time,actors=state.actors,code='RULING_INVALID'}={}){
  const guarded=work.resourcePurchases?.independentObjectIds;
  if(!guarded)return;
  for(const change of result.stateChanges){
    if(!guarded.includes(change.entityId))continue;
    const available=physicalObjectSources({time,records:state.records},change.entityId,actors,task.actingEntityIds);
    if(!available.some(row=>task.sourceIds.includes(row.id)))fail(code,'独立场景物件须引用行动者在当前起点实际亲见的来源；购买批次不映射到场景实体',{
      kind:'resource_object_identity',taskId:task.id,entityId:change.entityId,availableSourceIds:available.map(row=>row.id),
    });
  }
}

// 普通目标沿已采用的scene身份与当前实体状态，不另建动态spots或物资状态机。
function scenePlacementTarget(work,state,sceneEntityId,code){
  const player=work.play.playerEntityId;
  const row=state.scene?.entities?.find(row=>row.id===sceneEntityId);
  const current=state.entities?.[sceneEntityId];
  const source=row&&state.records.find(record=>record.id===row.sourceId);
  const recognized=record=>record.knownBy.includes(player)||
    state.acquisitions?.some(item=>item.actorId===player&&item.sourceId===record.id);
  const known=source&&(recognized(source)||state.records.some(record=>
    ['event','told'].includes(record.kind)&&record.entityIds.includes(sceneEntityId)&&recognized(record)));
  const locationId=current?.locationId;
  if(work.resourcePurchases?.placement?.openScene!==true||row?.kind!=='object'||
    !source||source.kind!=='event'||!source.entityIds.includes(sceneEntityId)||!known||
    locationId!==state.locationId||state.actors[player]?.locationId!==state.locationId||
    ![...work.entities,...(state.scene?.entities??[])].some(item=>item.id===locationId&&item.kind==='place'))
    fail(code,'普通存放目标须为玩家已实际识别、已采用且当前在本地的场景物件',{kind:'placement_scene_target',sceneEntityId});
  return {id:row.id,sceneEntityId:row.id,name:row.name,locationId,sourceId:row.sourceId,at:row.at,
    condition:current.condition,snapshot:{identity:copy(row),current:copy(current)}};
}

function targetSelector(target){
  return target.sceneEntityId===undefined?{spotId:target.id}:{sceneEntityId:target.sceneEntityId};
}

export const OPEN_SCENE_PLACEMENT_RULE = 'placement.sceneTargets 是玩家已有观察或告知能识别、当前在此地的已采用普通物件，身份来源不是当前可及、适合承载或他人物权的批准。本人明确放下或取回自己的登记批次时，单独 act 用 transfer:{operation:"place"或"retrieve",sceneEntityId,offerId,quantity}，与 spotId 互斥；普通目标按实际动作给非负 advanceMinutes，静态 spots 仍取原 minutes。核原话、当前 condition、实际站位、可及性、表面或容器适合性及本人许可；不按物件名称建白名单，不生成同名普通物件绕作者权限或专项规则。缺他人决定用原人物任务或 coordinate。没有可用身份时先沿原已授权范围实际发现并发表 scene，再续接存放，不让玩家重说；同一未采用 scene 不能兼作 transfer 目标。旧 sourceId 保身份，未变现况不机械每轮重观察。坐下、走路、等候不附带转移，普通文字不代账。';
export const OPEN_SCENE_PLACEMENT_EVIDENCE_RULE = 'placementEvidence.sceneTargets 与旧 spots 分列；sceneTargets 的 sourceId/at 是原发现身份，condition 与 locationId 是目标当前状态，items 是该目标绑定的本人登记批次。空数组仅表示当前没有可投影的已识别普通目标，不证明没有可合理发现的表面或容器。容器真实移动后批次仍绑同一 sceneEntityId，按当前实体位置解析，不复制、自动取回或授知。只核现账不等于新观察；旧正文和同名物件不代实际转移，thisRequestTransferSourceIds 仍只认本轮已经发表的回执。';

export function placementView(work,state,{includeCarriedAway=false}={}) {
  const policy=work.resourcePurchases;
  const openScene=policy?.placement?.openScene===true;
  const spots=(openScene?policy.placement.spots??[]:policy?.placement?.spots)?.filter(spot=>spot.locationId===state.locationId);
  if(!spots||(!openScene&&!spots.length&&(!includeCarriedAway||!state.resources.carried.length)))return;
  function describe({offerId,quantity,expiresAtMinute}){
    const {name,unit}=batchDefinition(work,state,offerId);
    return {offerId,name,unit,quantity,expired:expiresAtMinute!==undefined&&expiresAtMinute<=state.time};
  }
  const sceneTargets=openScene?(state.scene?.entities??[]).filter(row=>row.kind==='object').flatMap(row=>{
    let target;
    try{target=scenePlacementTarget(work,state,row.id,'PLACEMENT_TARGET_UNAVAILABLE');}
    catch(error){if(error.code==='PLACEMENT_TARGET_UNAVAILABLE')return [];throw error;}
    const {sceneEntityId,name,locationId,sourceId,at,condition}=target;
    return [{sceneEntityId,name,locationId,sourceId,at,condition,
      items:state.resources.placed.filter(item=>item.sceneEntityId===sceneEntityId&&item.spotId===undefined).map(describe)}];
  }):undefined;
  return {carried:state.resources.carried.map(describe),spots:spots.map(({id,name,minutes})=>({id,name,minutes,
    items:state.resources.placed.filter(row=>row.spotId===id&&row.sceneEntityId===undefined).map(describe)})),
    ...(openScene?{sceneTargets}:{})};
}

export function placementEvidenceView(work,state,requestId) {
  const view=placementView(work,state,{includeCarriedAway:true});
  if(!view)return;
  return {locationId:state.locationId,...view,thisRequestTransferSourceIds:state.resources.transfers
    .filter(row=>row.requestId===requestId).map(row=>row.sourceId)};
}

function findBatch(resources,offerId,target){
  return target===undefined?resources.carried.find(row=>row.offerId===offerId)
    :resources.placed.find(row=>row.offerId===offerId&&Object.entries(target).every(([key,value])=>row[key]===value)&&
      (target.sceneEntityId===undefined?row.sceneEntityId===undefined:row.spotId===undefined));
}

function checkPlacement({operation,offer,spot,quantity},resources,locationId,code){
  const source=spot.locationId===locationId&&findBatch(resources,offer.id,operation==='retrieve'?targetSelector(spot):undefined);
  if(!source||tenths(source.quantity)<tenths(quantity))
    fail(code,'该存放位置不在当前场所，或实际源批次数量不足',{kind:'transfer_unavailable'});
}

export function preparePlacement(work,state,task,result,playerText){
  const {transfer}=result, player=work.play.playerEntityId;
  keys(transfer,['operation','spotId',...(work.resourcePurchases.placement.openScene===true?['sceneEntityId']:[]),'offerId','quantity'],'transfer');
  const {operation,spotId,sceneEntityId,offerId,quantity}=transfer;
  if(Object.hasOwn(transfer,'spotId')===Object.hasOwn(transfer,'sceneEntityId')||
    typeof (sceneEntityId??spotId)!=='string'||!(sceneEntityId??spotId).trim())
    fail('RULING_INVALID','转移须给互斥且准确的spotId或sceneEntityId',{kind:'placement_target_selector'});
  const dynamic=Object.hasOwn(transfer,'sceneEntityId');
  const spot=dynamic?{...scenePlacementTarget(work,state,sceneEntityId,'RULING_INVALID'),minutes:result.advanceMinutes}:
    work.resourcePurchases.placement.spots?.find(row=>row.id===spotId);
  const offer=batchDefinition(work,state,offerId);
  const quote=task.playerScope?.quote, start=typeof quote==='string'?playerText.indexOf(quote):-1;
  if(!task.includePlayerAction||task.phase!==undefined||task.playerScope?.kind!=='act'||!quote?.trim()||start<0||playerText.indexOf(quote,start+1)!==-1||
    task.actingEntityIds.length!==1||task.actingEntityIds[0]!==player||task.proposalTaskIds.length||
    result.effects.length||result.stateChanges.length||result.completedScheduleIds.length||result.playerDecision!==undefined||
    !['place','retrieve'].includes(operation)||!spot||!offer||!Number.isFinite(quantity)||!integer(tenths(quantity),1)||
    tenths(quantity)/10!==quantity||spot.minutes!==result.advanceMinutes||!integer(spot.minutes)||!integer(task.baseTime+spot.minutes))
    fail('RULING_INVALID','物资放下／取回须是明确授权的单独动作，引用实际位置、批次、精确数量和耗时');
  const order={operation,offer,spot,quantity,start,end:start+quote.length,
    ...(dynamic?{snapshot:spot.snapshot}:{})};
  checkPlacement(order,state.resources,state.locationId,'RULING_INVALID');
  const item=`${quantity}${offer.unit}${offer.name}`;
  const text=operation==='place'?`你把${item}放在${spot.name}，不再随身携带。`:`你从${spot.name}取回${item}，现在随身带着。`;
  result.outcome=operation==='place'?'放置完成候选':'取回完成候选';
  result.rationale='按人、当前地点、购买批次和实有数额转移；由主持核原话采用。';
  result.effects.push({text,channel:'observed',readerVisible:true,entityIds:[player,spot.locationId,...(dynamic?[sceneEntityId]:[])],observers:[player]});
  return order;
}

export function checkPlacementAdoption(order,resources,task,time,locationId,prior,currentState){
  checkNewScope(order,task,time,prior);
  if(order.spot.sceneEntityId!==undefined){
    if(!currentState)fail('PLAN_INVALID','普通目标采用须核最新完整状态',{kind:'placement_scene_state'});
    const current=scenePlacementTarget(currentState.work,currentState,order.spot.sceneEntityId,'PLAN_INVALID');
    if(!isDeepStrictEqual(current.snapshot,order.snapshot))
      fail('PLAN_INVALID','普通存放目标的实际位置或条件已改变，须取代旧候选',{kind:'placement_scene_stale',sceneEntityId:order.spot.sceneEntityId});
  }
  checkPlacement(order,resources,locationId,'PLAN_INVALID');
}

export function movePlacedBatch(resources,{operation,offer,spot,quantity}){
  const placing=operation==='place';
  const sourceRows=placing?resources.carried:resources.placed, targetRows=placing?resources.placed:resources.carried;
  const source=findBatch(resources,offer.id,placing?undefined:targetSelector(spot));
  const target=findBatch(resources,offer.id,placing?targetSelector(spot):undefined);
  const amount=tenths(quantity);
  source.quantity=(tenths(source.quantity)-amount)/10;
  if(source.quantity===0)sourceRows.splice(sourceRows.indexOf(source),1);
  if(target)target.quantity=(tenths(target.quantity)+amount)/10;
  else targetRows.push({offerId:source.offerId,itemId:source.itemId,quantity,
    ...(source.expiresAtMinute===undefined?{}:{expiresAtMinute:source.expiresAtMinute}),...(placing?targetSelector(spot):{})});
}

export function recordPlacement(resources,{operation,offer,spot,quantity},{requestId,sourceId,time}){
  resources.transfers.push({requestId,sourceId,time,operation,...targetSelector(spot),locationId:spot.locationId,offerId:offer.id,quantity});
}

function yuan(cents) {
  const amount=BigInt(cents), tail=amount%100n;
  return `${amount/100n}${tail?`.${String(tail).padStart(2,'0')}`:''}`;
}

export function preparePurchase(work, state, task, result, playerText) {
  const order=result.purchase;
  keys(order,['offerId','quantity'],'purchase');
  const player=work.play.playerEntityId;
  if (!task.includePlayerAction||task.playerScope?.kind!=='act'||!task.playerScope.quote?.trim()||
    task.actingEntityIds.length!==1||task.actingEntityIds[0]!==player||task.proposalTaskIds.length||
    result.effects.length||result.stateChanges.length||result.completedScheduleIds.length||result.playerDecision!==undefined)
    fail('RULING_INVALID','购买须是单独、已获玩家原话授权的 act；后果由宿主生成');
  const offer=work.resourcePurchases.offers.find(row=>row.id===order.offerId), quantity=order.quantity;
  if (!offer||!integer(quantity,1)||offer.minutes!==result.advanceMinutes||!integer(quantity*offer.unitPriceCents,1)||
    !integer(task.baseTime+offer.minutes,1))
    fail('RULING_INVALID','购买须引用已配置批次、合法份数和准确耗时');
  const quote=task.playerScope.quote, start=playerText.indexOf(quote), end=start+quote.length;
  if (start<0||playerText.indexOf(quote,start+1)!==-1)
    fail('RULING_INVALID','购买凭据须在玩家原话中能唯一定位');
  const candidate={offer, quantity, cost:quantity*offer.unitPriceCents, start, end};
  checkPurchase(candidate,state.resources,state.locationId,task.baseTime,'RULING_INVALID',canPayElectronically(work,state));
  const barrier=purchaseTimeBarrier(offer,task.baseTime+offer.minutes), delivered=barrier===undefined;
  const item=`${quantity}${offer.unit}${offer.name}`;
  const unavailable=barrier==='expired'?`${offer.name}已到期`:`这批${offer.name}已停止供货`;
  const text=delivered?`你支付了${yuan(candidate.cost)}元，买到${item}。`:`结账时，${unavailable}。你没有付款，也没拿到商品。`;
  result.outcome=delivered?'购买完成候选':barrier==='expired'?'到期未成交候选':'供货截止未成交候选';
  result.rationale='按实际地点、批次、余额及起止时钟核交易；由主持核原话采用。';
  result.effects.push({text,channel:'observed',readerVisible:true,entityIds:[player,offer.locationId],observers:[player]});
  return {...candidate,delivered};
}

function checkNewScope(candidate,task,time,prior) {
  if (task.baseTime!==time||prior.some(row=>candidate.start<row.end&&row.start<candidate.end)){
    const [verb,kind]=candidate.operation?['放下／取回','transfer_stale']:candidate.rule?['吃喝','consume_stale']:['购买','purchase_stale'];
    fail('PLAN_INVALID',`${verb}须使用当前时刻及尚未消费的原话，不能叠用旧钟或同一授权`,{kind,taskId:task.id});
  }
}

export function checkPurchaseAdoption(candidate,resources,task,time,locationId,prior,canPay) {
  checkNewScope(candidate,task,time,prior);
  checkPurchase(candidate,resources,locationId,time,'PLAN_INVALID',canPay);
}

export function checkPurchase({offer,quantity,cost},resources,locationId,time,code,canPay=resources.electronicPayment&&resources.usablePaymentDevice) {
  const barrier=purchaseTimeBarrier(offer,time);
  if (offer.locationId!==locationId||!offer.available||!canPay||
    resources.remaining[offer.id]<quantity||resources.balanceCents<cost||
    barrier==='expired')
    fail(code,'该购买的地点、供货、付款或有效期条件不成立，不能成交',{kind:'purchase_unavailable'});
  if(barrier==='sale_closed')fail(code,'该批次已停止供货，不能成交',{kind:'purchase_unavailable',reason:barrier});
}

export function debitPurchase(resources, {offer,quantity,cost,delivered}) {
  if (!delivered) return;
  resources.balanceCents-=cost;
  resources.remaining[offer.id]-=quantity;
  const held=resources.carried.find(batch=>batch.offerId===offer.id);
  if (held) held.quantity=(resources.needs||resources.placed)?(tenths(held.quantity)+tenths(quantity))/10:held.quantity+quantity;
  else resources.carried.push({offerId:offer.id,itemId:offer.itemId,quantity,
    ...(offer.expiresAtMinute===undefined?{}:{expiresAtMinute:offer.expiresAtMinute})});
}

export function recordPurchase(resources, {offer,quantity,cost,delivered}, {requestId,time,sourceId}) {
  if (delivered) resources.receipts.push({requestId,sourceId,time,offerId:offer.id,quantity,paidCents:cost,
    method:'electronic',balanceCents:resources.balanceCents});
}

function aliveBatches(resources,itemId,time) {
  return resources.carried.filter(row=>row.itemId===itemId&&(row.expiresAtMinute===undefined||row.expiresAtMinute>time))
    .sort((left,right)=>(left.expiresAtMinute??Infinity)-(right.expiresAtMinute??Infinity));
}

function availableTenths(resources,itemId,time) {
  return aliveBatches(resources,itemId,time).reduce((count,row)=>count+tenths(row.quantity),0);
}

function deficitAt(resources,slot,time) {
  const checkpoint=resources.needs[slot];
  return checkpoint.deficit+Math.max(0,time-checkpoint.at);
}

function levelFor(interval,deficit) {
  return levels[Math.min(3,Math.floor(deficit/interval))];
}

export function intakeNeedLevels(work,state,at=state.time) {
  const {slots:intervals}=work.resourcePurchases.consumption;
  return Object.fromEntries(slots.map(slot=>[slot,levelFor(intervals[slot],deficitAt(state.resources,slot,at))]));
}

export function survivalView(work,state) {
  const policy=work.resourcePurchases, resources=state.resources;
  if(!policy?.consumption)return {};
  const survival=intakeNeedLevels(work,state);
  survival.supplies=resources.carried.map(({offerId,quantity,expiresAtMinute})=>{
    const {name,unit}=batchDefinition(work,state,offerId);
    return {name,unit,quantity,expired:expiresAtMinute!==undefined&&expiresAtMinute<=state.time};
  });
  return {survival};
}

export function carriedSupplyDeliveryView(work,state) {
  const items=survivalView(work,state).survival?.supplies;
  if(items?.length)return {at:state.time,items};
}

export function intakeView(work,state) {
  const policy=work.resourcePurchases, {survival}=survivalView(work,state);
  if(!survival)return;
  const uses=policy.consumption.uses.flatMap(({id,itemId,unit,minutes})=>{
    const max=availableTenths(state.resources,itemId,state.time)/10;
    return max?[{ruleId:id,name:policy.offers.find(offer=>offer.itemId===itemId).name,unit,step:0.1,quantityAvailable:max,minutes}]:[];
  });
  return {...survival,uses};
}

export function prepareConsumption(work,state,task,result,playerText) {
  keys(result.consume,['ruleId','quantity'],'consume');
  const player=work.play.playerEntityId, policy=work.resourcePurchases;
  if(!task.includePlayerAction||task.playerScope?.kind!=='act'||!task.playerScope.quote?.trim()||
    task.actingEntityIds.length!==1||task.actingEntityIds[0]!==player||task.proposalTaskIds.length||
    result.effects.length||result.stateChanges.length||result.completedScheduleIds.length||result.playerDecision!==undefined||result.purchase!==undefined)
    fail('RULING_INVALID','吃喝须是单独、已获玩家原话授权的 act；宿主结算实际后果');
  const rule=policy.consumption.uses.find(row=>row.id===result.consume.ruleId), quantity=result.consume.quantity;
  const count=tenths(typeof quantity==='number'?quantity:NaN);
  if(!rule||!integer(count,1)||count/10!==quantity||rule.minutes!==result.advanceMinutes||!integer(task.baseTime+rule.minutes,1))
    fail('RULING_INVALID','吃喝须引用已配置用途、原单位的有效用量（步长 0.1，不是十分位数）和准确耗时');
  const quote=task.playerScope.quote, start=playerText.indexOf(quote);
  if(start<0||playerText.indexOf(quote,start+1)!==-1)fail('RULING_INVALID','吃喝凭据须在玩家原话中能唯一定位');
  if(availableTenths(state.resources,rule.itemId,task.baseTime)<count)
    fail('RULING_INVALID','本人没有足量有效食水',{kind:'consume_unavailable'});
  const at=task.baseTime+rule.minutes, interval=policy.consumption.slots[rule.slot];
  const available=availableTenths(state.resources,rule.itemId,at), delivered=available>=count;
  const before=deficitAt(state.resources,rule.slot,at), after=Math.max(0,before-count*rule.recoveryPerTenth);
  const name=policy.offers.find(offer=>offer.itemId===rule.itemId).name;
  const beforeLevel=levelFor(interval,before), afterLevel=levelFor(interval,after);
  const text=delivered?`你${rule.slot==='thirst'?'喝':'吃'}了${quantity}${rule.unit}「${name}」；该物品的随身可用量由${available/10}${rule.unit}减到${(available-count)/10}${rule.unit}。${beforeLevel!==afterLevel?`${slotName[rule.slot]}从「${beforeLevel}」缓到「${afterLevel}」。`:''}`:
    `这一步到点时，有效的${name}已不足所选份量。你没有吃喝，也未扣掉物资。`;
  result.outcome=delivered?'吃喝完成候选':'食水到期未使用候选';
  result.rationale='按实际随身批次、起止钟和配置用量核吃喝；由主持核原话采用。';
  result.effects.push({text,channel:'observed',readerVisible:true,entityIds:[player],observers:[player]});
  return {rule,count,quantity,start,end:start+quote.length,at,before,after,available,delivered};
}

export function checkConsumptionAdoption(candidate,resources,task,time,prior) {
  checkNewScope(candidate,task,time,prior);
  const {rule,count,at,before,available,delivered}=candidate;
  const availableAtEnd=availableTenths(resources,rule.itemId,at);
  if(availableTenths(resources,rule.itemId,time)<count||delivered!==(availableAtEnd>=count)||(delivered&&available!==availableAtEnd)||
    before!==deficitAt(resources,rule.slot,at))fail('PLAN_INVALID','吃喝候选所据实际库存或身体状态已变化',{kind:'consume_stale',taskId:task.id});
}

export function debitConsumption(resources,{rule,count,at,after,delivered}) {
  if(!delivered)return;
  let left=count;
  for(const batch of aliveBatches(resources,rule.itemId,at)){
    const units=tenths(batch.quantity), taken=Math.min(left,units);
    batch.quantity=(units-taken)/10;
    left-=taken;
    if(!left)break;
  }
  resources.carried=resources.carried.filter(row=>row.quantity>0);
  // A real intake during ordinary life spends the item, not the future survival window.
  resources.needs[rule.slot]={at:Math.max(resources.needs[rule.slot].at,at),deficit:after};
}

export function recordConsumption(resources,{rule,quantity,before,after,delivered},{requestId,sourceId,time}) {
  if(delivered)resources.intakes.push({requestId,sourceId,time,ruleId:rule.id,itemId:rule.itemId,quantity,
    slot:rule.slot,before,after});
}
