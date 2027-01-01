import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {validateWork} from '../work.mjs';

const sourceRoot = resolve(import.meta.dirname, '../../../../末日边缘');
export const DEFAULT_APOCALYPSE_SOURCE = join(sourceRoot, 'game');
const localNovel = join(sourceRoot, '_utf8_末日边缘.txt').replaceAll('\\', '/');
export const APOCALYPSE_OPENING_CONTRACT='opening-contract@2';
// content-version@29.4：给七条未触发驱动补玩家可选的自然行动入口；不新增操作类型，授权开场与原硬账不变。
export const APOCALYPSE_WORK_VERSION='source-29.4';
export const APOCALYPSE_CONTENT_CONTRACT='content-version@29.4';
export const APOCALYPSE_ELEMENT_IDS=Object.freeze(['ID11','ID02','K02','R01','A03','A04','B07','C02','D01','D04','V01','V02']);
export const APOCALYPSE_DRIVER_IDS=Object.freeze(['WD-A02','WD-B01','WD-B02','WD-B03','WD-B06','WD-C05','WD-E02','WD-G04','WD-H01','WD-K03']);
export const APOCALYPSE_DIRECTORY_IDS=Object.freeze(['public_huayuan_directory','public_campus_research_directory','public_huayuan_collaboration_directory']);
export const APOCALYPSE_DIRECTORY_MINUTES=2;
export const APOCALYPSE_PLAYER_TRIGGER_ACTIONS=Object.freeze([
  {driverId:'WD-A02',group:'information',action:'我先沿附近走廊安静观察，核实是否真有丧尸和声音能传过去的通路，再决定怎样靠近。',
    condition:'先有真实观察到的丧尸、距离与线索传播路径；没有这些来源时只是调查。',
    impact:'成立后才讨论降低动静、隔挡或改变路线；不因一次说话生成尸群，不覆盖已发生目击。'},
  {driverId:'WD-B02',group:'resources',action:'我检查眼前照明和手机可用情况，向负责设备的学生询问本处供电与备用电源。',
    condition:'逐项核对实际设备、电源依赖和已发生故障；问供电不等于已经断电。',
    impact:'若确有故障，按真实受影响范围选择减少负载或已有备电；没有源证不关闭全城服务。'},
  {driverId:'WD-B03',group:'resources',action:'我去鲜满园餐厅询问现在是否正常供水、储水从哪来，再决定要不要买密封饮用水。',
    condition:'区分本人消息、现场观察与传闻；需有真实输送受损、储水及需求来源才形成短缺链。',
    impact:'可以复核消息、选择登记交易或协商；不因提问制造停水、抢购、涨价，不改已有商品单价。'},
  {driverId:'WD-B06',group:'resources',action:'我买一份登记食品，保留原期限；等到原期限后再核对这批食品是否仍能供应，而不是凭新包装把它刷新。',
    condition:'真实购买、原效期及合法推进的时间；保存条件变化另须实际来源，不能直接改时钟。',
    impact:'到期才按已登记规则限制可用性；数量尚在不等于仍可用，其他未到期物资不一并腐坏。'},
  {driverId:'WD-E02',group:'information',action:'我先观察舞台工作台正面的连接端；若桌沿确实挡住视线，就走到工作台侧边再核实同一个连接端。',
    condition:'先实际观察并登记局部遮挡，再按真实路程换观察点；不把假设的遮挡当当前事实。',
    impact:'新的观察只补这个方向可见的内容，换位有实际分钟与位置；看不清不代表物件消失，也不造敌人。'},
  {driverId:'WD-G04',group:'resources',action:'我向舞台边负责连接检查的学生问：我看见这里有工作灯，能帮忙照明吗？接线是否由你检查？先确认范围再动手。',
    condition:'先实际见到可用工作灯并定位原开场已有的负责检查学生，再送达请求；工具可用、本人的职责和当次答复分别核对。',
    impact:'只在本人真实回应的范围内按玩家后续选择行动；照明协助不等于获准改线、拥有电工资格或研究许可。'},
  {driverId:'WD-K03',group:'information',action:'我向黄志强询问他最近是否和家里联系、用什么渠道，请他自行决定是否试着联系；没收到回应先保留未知。',
    condition:'仅沿黄本人实际知道的家庭关系；未向玩家告知的家人姓名不出现在全局行动提示，最后消息与当次联系结果必须实际产生或取得。',
    impact:'可核查渠道或询问接触者，保持未知；没有真实联络尝试与失败来源时只能算问询，不算失联触发。'},
]);
export const APOCALYPSE_OPENING_LOCAL_AUTHORIZATION=`- 作品：《末日边缘》（网络小说）
- 作者：**冰火六重天**
- 来源：得奇小说网；本地副本 \`${localNovel}\`（1–468 章）
- 授权：**作者本人授权**（用户 2026-11-28 确认，视同自有素材可用）
- 范围：在 RPH 自研系统《末日边缘》作品中改编使用，含对外发行
- 日期：2026-11-28`;
// 本机供源定位只留本地记录；发行fact保全部授权原文，仅替换来源标识。
export const APOCALYPSE_OPENING_AUTHORIZATION=APOCALYPSE_OPENING_LOCAL_AUTHORIZATION.replace(
  localNovel,'author-authorized-novel');
export const APOCALYPSE_OPENING_SOURCE_LOCATOR='供源定位：author-authorized-novel；chapter: 1；lines: 9-31。';
export const APOCALYPSE_OPENING_BOUNDARY='取用边界：第 1 章《我回到了末世前一周》，起句“火热，嘈杂。”，止句“在学校过完平静的一周后，丧尸爆发，他被尸变的舍友扑倒，咬断了喉咙。”；只取这一连续开头片段，不取接水、喝水、离场、宿舍相遇及其他章节。适配：余东/第三人称改为你，街舞改为既有古筝待演基线，去固定年份与替玩家自语；片段之后原创承接眼前水瓶/报幕/设备，不改初始住宿舍、手机及硬账。用户另确认不存在平台独家协议限制。';
export const APOCALYPSE_ADAPTED_OPENING=`火热，嘈杂。

咚咚——咚咚——

强烈的节奏声如同划过黑夜的闪电，直接将你眼前的混沌劈开！

呼！呼！

你猛地坐直了身子，大口喘着粗气，下意识摸向自己的脖子。

光滑平整。

舞台上挂着迎新晚会的横幅。燕海大学的大会堂挤满了学生，汗味、香水味和鞋袜的气味混在一起。主持人刚报完柳叶叶的名字，她穿着淡黄色古风长裙，坐在古筝后；周围的说笑声还没有完全停下。

太真实了……

那种脖子肌肉纤维被一口口撕下、鲜血狂喷的感觉，仍在记忆里。此刻完整的皮肤下，却像还留着一点幻痛。

关于那一周，你记得一清二楚，像看过一场长达一周的电影。

在学校过完平静的一周后，丧尸爆发，你被尸变的舍友扑倒，咬断了喉咙。

可眼前，晚会才刚开始。

黄志强坐在旁边，一瓶泉阳泉伸在两张座位之间。透明的瓶身凝着水珠；他另一只手搭在膝上，目光还追着台上的人。瓶子没有落进你手里。

舞台边，负责设备的学生弯腰检查连接。古筝前的指尖悬着，第一声尚未响起。礼堂里有人笑了一声，和那段记忆中的喧闹重叠，又分开。

你的脖颈没有伤口。黄志强没有看见你记忆里的最后一幕，眼前的人也没有。他们仍等着这一支曲子；水瓶仍停在两张座位之间。

来源与适配说明：经作者授权取第 1 章上述开头片段，改为第二人称并对齐古筝待演基线，后段原创承接；未采用原著接水、喝水和离场动作。`;
export const APOCALYPSE_NARRATIVE_STYLE='第二人称末日生存悬疑。灾难尚未发生：用具体的声音、触感、停顿和玩家已知的死亡记忆与眼前日常的落差维持压迫感，不提前生成爆发或替玩家决定备灾。玩家记忆只用于玩家视角，不进入NPC本人所知；对普通提问仍自然回应。钱、供货库存、交易入包、路线分钟与食品效期已经建模，只沿程序提交事实描写，不用台词改账。日常递水的转出/转入未建模，属自然演绎，不入硬账；可依在场人物处境演出接受、拒绝或迟疑，实际演出的结果进入叙事记录，不由交易背包是否变化判定它发生与否。购买批次账只记录已建模交易，不是全世界全部持有/赠予账。人物保自主性，不把玩家未提出的备灾、消费或离场计划替他做完，不泄露读者未知的私密侧写。';
const works= fileURLToPath(new URL('../works/',import.meta.url));
const json=value=>JSON.stringify(value,null,2)+'\n';
const error=(code,message)=>Object.assign(new Error(message),{code});
const required=(test,path)=>{if(!test)throw error('APOCALYPSE_SOURCE_INVALID',`缺少可映射的正式内容：${path}`);};
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const initialFact=row=>['[基线]','[初始]'].includes(row.tag)&&typeof row.text==='string'&&row.text.trim();
const catalogEntry={id:'apocalypse-edge',title:'末日边缘',runtimeId:'cooperative-rp-runtime',file:'apocalypse-edge.json',
  oneLineHook:'迎新晚会的水还没有接过，你记得一周后的灾难；旁人只知道自己的日常。'};

export function assembleApocalypseBundle(bundle){
  required(bundle?.version===29,'version（只支持已盘点的29）');
  const w=bundle.world,p=w?.playerDefaults,baseline=w?.baselines?.run;
  required(w&&p&&baseline&&Array.isArray(bundle.sources),'world/playerDefaults/baselines/sources');
  required(typeof w.openingText==='string'&&w.openingText.trim(),'openingText');
  required(Number.isSafeInteger(p.money*100)&&p.money>=0,'playerDefaults.money');
  required(typeof p.personalResources?.electronicPaymentAvailable==='boolean','electronicPaymentAvailable');
  required(Array.isArray(p.inventory?.items)&&p.inventory.items.length===1,'初始单个支付设备');
  const phone=p.inventory.items[0];
  required(phone.quantity===1&&typeof phone.usable==='boolean','inventory.items[0]');
  const entities=[{id:'player',name:'玩家',kind:'person'},...Object.entries(w.npcs).map(([id,n])=>({id,name:n.name,kind:'person'})),
    ...Object.entries(w.places).map(([id,row])=>({id,name:row.name,kind:'place'})),
    ...Object.entries(w.items).map(([id,row])=>({id,name:row.name,kind:'object'})),{id:phone.itemId,name:phone.name,kind:'object'}];
  const facts=[],characters=[],mapping=[];
  const fact=(id,text,entityIds,knownBy=[],readerVisible=false,visibility='restricted',temporalScope)=>{
    facts.push({id,text,entityIds,visibility,knownBy,readerVisible,...(temporalScope?{temporalScope}:{})});return id;
  };
  let dossierCount=0;
  for(const [id,n] of Object.entries(w.npcs)){
    required(n.fixedDossier?.id===id&&Array.isArray(n.fixedDossier.facts),`${id}.fixedDossier`);
    required(typeof n.desire==='string'&&n.desire.trim()&&typeof n.personality==='string',`${id}.desire/personality`);
    const rows=n.fixedDossier.facts.filter(initialFact),knownFactIds=[];
    for(const [i,row] of rows.entries()){
      const fid=`${id}-dossier-${i+1}`;
      knownFactIds.push(fact(fid,`${n.name}／${row.field??'初始侧写'}：${row.text}`,[id],[id]));
      mapping.push({target:`facts.${fid}`,source:`world.npcs.${id}.fixedDossier.facts`,sourceDocument:n.fixedDossier.sourceDocument,line:row.line});
    }
    dossierCount+=rows.length;
    const boundary=rows.filter(row=>['知道','不知道','信息从哪来'].includes(row.field)).map(row=>`${row.field}：${row.text}`).join('\n');
    const body=rows.filter(row=>row.field==='身体状态基线').map(row=>row.text).join('；');
    const location=baseline.npcs?.[id]?.location??null;
    if(n.home)knownFactIds.push(fact(`${id}-home`,`${n.name}的初始住所：${w.places[n.home]?.name??n.home}；住所不证明当前在场。`,[id,n.home],[id]));
    characters.push({id,profile:`${n.name}\n${n.personality}\n核心欲望：${n.desire}\n核心恐惧：${n.fear}\n本人知情边界\n${boundary}`,
      goals:[n.desire],knownFactIds,initialState:{locationId:location,condition:body||'初始身体状态未提供，不能推定疾病、伤势或特殊能力'}});
  }
  const openingEvents=baseline.known?.events;
  required(Array.isArray(openingEvents)&&openingEvents.every(row=>typeof row.known==='string'),'baselines.run.known.events');
  for(const row of openingEvents)fact(row.id,row.known,[p.location,...Object.entries(w.npcs).filter(([,n])=>row.known.includes(n.name)).map(([id])=>id)],['player'],true,'restricted','opening');
  fact('player-opening-memory',APOCALYPSE_ADAPTED_OPENING,['player'],['player'],true,'restricted','opening');
  fact('opening-source-authorization',`${APOCALYPSE_OPENING_CONTRACT}\n${APOCALYPSE_OPENING_AUTHORIZATION}\n${APOCALYPSE_OPENING_BOUNDARY}\n${APOCALYPSE_OPENING_SOURCE_LOCATOR}`,['player']);
  fact('player-device',`${phone.name}：开局随身 ${phone.quantity} 件，${phone.usable?'可用':'不可用'}；电子支付${p.personalResources.electronicPaymentAvailable?'可用':'不可用'}。`,['player',phone.itemId],['player'],true);
  const residence=p.personalResources.residence;
  if(residence)fact('player-residence',`玩家初始住所为${w.places[residence.locationId]?.name}；可进入：${residence.canEnter}；可使用本人物品：${residence.canUseOwnItems}。`,['player',residence.locationId],['player'],true);
  for(const [placeId,place] of Object.entries(w.places))for(const loot of place.loot??[])
    fact(`initial-loot-${placeId}-${loot.itemId}`,`${place.name}初始登记：${loot.name} ${loot.quantity}；这是源内容初始数量，未映射为研究取用许可或可自由领取库存。`,[placeId,loot.itemId]);
  const offers=[];
  for(const [id,rule] of Object.entries(w.ordinaryLife?.resourceRules??{})){
    if(!rule.payment)continue;
    const place=w.places[rule.locationId],loot=place?.loot?.find(row=>row.itemId===rule.itemId);
    required(rule.operation==='acquire'&&rule.payment.method==='electronic'&&loot,`${id}.普通售卖`);
    required(rule.quantity.step===1&&rule.minutes.base>0&&rule.minutes.perUnit===0,`${id}.单位与耗时`);
    required(Object.keys(rule.prereq?.flags??{}).every(flag=>typeof baseline.flags?.[flag]==='boolean'),`${id}.初始可售条件`);
    offers.push({id,locationId:rule.locationId,itemId:rule.itemId,name:loot.name,unit:rule.quantity.unit,stock:loot.quantity,
      unitPriceCents:rule.payment.unitPrice*100,minutes:rule.minutes.base,
      available:Object.entries(rule.prereq?.flags??{}).every(([flag,value])=>baseline.flags[flag]===value),
      ...(loot.expiresAtMinute!==undefined?{expiresAtMinute:loot.expiresAtMinute}:{})});
  }
  const routes=w.movementRoutes.map(row=>({from:row.from,to:row.to,minutes:row.minutes,access:row.access}));
  const select=(rows,ids,path)=>ids.map(id=>{
    const row=rows?.find(value=>value.id===id);required(row,`${path}.${id}`);return row;
  });
  const elements=select(w.npcElementCatalog?.elements,APOCALYPSE_ELEMENT_IDS,'npcElementCatalog');
  const drivers=select(w.worldDriverCatalog?.drivers,APOCALYPSE_DRIVER_IDS,'worldDriverCatalog');
  for(const row of elements)required(typeof row.text==='string'&&typeof row.boundary==='string',`element.${row.id}`);
  for(const row of drivers)for(const key of ['conditions','situation','changes','boundary'])
    required(typeof row.fields?.[key]==='string'&&row.fields[key].trim(),`driver.${row.id}.${key}`);
  const elementRules='非固定人物精选素材：只在场景确需一个普通新人物时按其身份/处境择用相容项，不叠成全能人，不覆盖21位固定人物或既已登记的底子，不强制刷人。普通学生可用ID11；实际零售从业者可用ID02/K02；R01只在确无既有关系时用；其余是可选倾向和声音，不是动作结果或许可。\n'+
    elements.map(row=>`[素材:${row.id}] ${row.text} 边界：${row.boundary}`).join('\n');
  const driverRules=ids=>drivers.filter(row=>ids.includes(row.id)).map(row=>
    `[驱动:${row.id}] ${row.title}\n成立条件：${row.fields.conditions}\n处境：${row.fields.situation}\n可改变方向：${row.fields.changes}\n边界：${row.fields.boundary}`).join('\n');
  const playerActions=group=>'玩家可用的自然行动：以下是选择入口，不是自动执行指令或预写结局；只有玩家实际提出才处理，不替玩家按清单全部行动。\n'+
    APOCALYPSE_PLAYER_TRIGGER_ACTIONS.filter(row=>row.group===group).map(row=>
      `[玩家行动:${row.driverId}] ${row.action}\n核条件：${row.condition}\n可见影响：${row.impact}`).join('\n');
  const sourceChannels=w.informationAccess?.channels;
  const directories=select(w.informationAccess?.sources,APOCALYPSE_DIRECTORY_IDS,'informationAccess.sources');
  const channels=[...new Set(directories.map(row=>row.channelId))].map(id=>{
    const row=sourceChannels?.find(value=>value.id===id);
    required(row?.deviceItemId===phone.itemId&&typeof row.initiallyAvailable==='boolean',`informationAccess.channels.${id}`);
    return {id,deviceId:phone.itemId,available:row.initiallyAvailable};
  });
  const sources=directories.map(row=>{
    required(Array.isArray(row.observations)&&row.observations.length&&typeof row.name==='string',`directory.${row.id}`);
    const entityIds=row.id==='public_huayuan_directory'?[]:[row.id==='public_campus_research_directory'?'campus_shared_research_space':'huayuan_collaboration_workspace'];
    const factIds=row.observations.map(observation=>{
      required(observation.state==='证实'&&typeof observation.text==='string'&&observation.text.trim(),`directory.${row.id}.observations`);
      const id=`directory-${row.id}-${observation.id}`;
      fact(id,observation.text,entityIds,[],false,'public');
      mapping.push({target:`facts.${id}`,source:`world.informationAccess.sources.${row.id}.observations.${observation.id}`});
      return id;
    });
    return {id:row.id,name:row.name,channelId:row.channelId,factIds,minutes:APOCALYPSE_DIRECTORY_MINUTES};
  });
  const informationAccess={devices:[{id:phone.itemId,carried:true,usable:phone.usable}],channels,sources};
  const present=Object.keys(baseline.npcs).filter(id=>baseline.npcs[id].location===p.location);
  // shared initial.summary 被原引擎授予同场人物，不能包含玩家前世回忆。
  const summary=openingEvents.map(row=>row.known).join('\n');
  const stockTable=offers.map(row=>`<li>${escape(row.name)}：开局登记 ${row.stock} ${escape(row.unit)}；单价 ${(row.unitPriceCents/100).toFixed(2)} 元；每次购买 ${row.minutes} 分钟；${row.expiresAtMinute?`到开场后 ${row.expiresAtMinute} 分钟过期`:'未声明过期时刻'}。</li>`).join('');
  const work=validateWork({formatVersion:1,id:'apocalypse-edge',version:APOCALYPSE_WORK_VERSION,title:'末日边缘',
    play:{premise:'迎新晚会夜，玩家带着有限的前世记忆回到灾难前。观察、准备、调查和协作由玩家选择；其他人物只依自己实际已知的事实行动。',playerEntityId:'player'},
    entities,characters,facts,principles:[
      '人物保有自己的欲望、职责、判断与拒绝权；身份或专业能力不等于同意合作、共享秘密或提供资源。\n'+elementRules,
      '玩家记得的灾难只属于玩家。原文开场是玩家视角，不能把它当作NPC已经知道的历史；同场不等于知情。以下驱动是条件规则，不是当前已发生的事故、传闻或人物知识；真实取得/传播才形成见闻。\n'+driverRules(['WD-A02','WD-C05','WD-E02','WD-K03'])+'\n'+playerActions('information'),
      '货币、售卖库存、交易入包与路线耗时沿已建模程序落账；自然演绎不改这些硬账。日常递水的转出/转入未建模，由叙事登记结果，不因交易背包未变化否认其发生。下列条件驱动可影响讨论和自然演绎，但不得改写已登记单价、库存、效期或直接授许可；没有来源不启动断水/断电/涨价链。\n'+driverRules(['WD-B01','WD-B02','WD-B03','WD-B06','WD-G04','WD-H01'])+'\n'+playerActions('resources'),
      '未建模区域可以自然演：日常细节、普通路人与环境可按实际发现描述；不预写人物动作，不以正文替代研究许可、身体结算、爆发因果或完整轮回。',
      '本作品装配版的完整轮回、研究、感染与身体机制未建模；不能把源程序的规则当成已经接入的能力。'],
    initial:{time:0,locationId:p.location,present,summary,playerOpening:APOCALYPSE_ADAPTED_OPENING,visibleEntityIds:[phone.itemId]},schedule:[],
    narrative:{style:APOCALYPSE_NARRATIVE_STYLE,viewpoint:'player'},
    movement:{routes,...(residence?.canEnter?{playerResidence:residence.locationId}:{})},
    resourcePurchases:{openingBalanceCents:p.money*100,electronicPayment:p.personalResources.electronicPaymentAvailable,usablePaymentDevice:phone.usable,offers},
    informationAccess,
    visualUiOverrides:{hud:{title:'当前硬账',height:280,html:'<section class="cv"><div class="cv-head"><div><p class="place">{{location.name}}</p><p>{{time.label}} · 开场后 {{time.minute}} 分钟</p></div><div><p>余额</p><p class="number">{{money.label}}</p></div></div><p>本装配版交易入包：{{inventoryText}}</p><p class="muted">原初始随身数量：未建模（手机仅登记可用设备）；完整轮回、研究许可与身体机制：未建模。</p></section>'},
      append:[{id:'apocalypse-opening-supplies',kind:'panel_stage',title:'原内容开局物资基线',height:240,html:`<section class="cv"><h3>原内容开局物资基线</h3><p class="muted">以下为作者开局登记，不表示玩家已获知、已到店或当前剩余；实时购买入包和扣款看硬账与收据。</p><ul>${stockTable}</ul></section>`}]}});
  const mapped=[
    {concept:'固定人物',count:characters.length,target:'entities/characters/facts',note:`${dossierCount} 条初始侧写，仅本人可读；住所不推定当前位置。`},
    {concept:'地点与路线',count:Object.keys(w.places).length,target:'entities/movement',note:`${routes.length} 条原有有向路线；无路线的跨城锚点不造交通。`},
    {concept:'物件身份',count:entities.filter(row=>row.kind==='object').length,target:'entities',note:'六种登记物资与随身手机，身份不代表玩家取得。'},
    {concept:'普通钱货账',count:offers.length,target:'resourcePurchases',note:`余额 ${p.money} 元；原价、原库存、原耗时、原食品期限。`},
    {concept:'开场及信息隔离',count:openingEvents.length,target:'initial/facts/knownFactIds/knownBy',note:'opening-contract@2：经授权第1章开头适配仅玩家；共享summary仍仅现场三条基线，授权留痕不可见且无人知情。'},
    {concept:'非固定人物精选元素',count:elements.length,target:'principles[0]',note:'原文倾向与边界用于按需创作；不改变21位固定人物或自动建立关系/资源。'},
    {concept:'条件世界驱动',count:drivers.length,target:'principles[1..2]',note:'保原条件、处境、变化方向和边界；供演绎消费，不宣称10个自动执行器或固定事故已发生。'},
    {concept:'玩家主动调查／行动入口',count:APOCALYPSE_PLAYER_TRIGGER_ACTIONS.length,target:'principles[1..2]',note:'七条自然语言选择、条件与影响；不新增动作类型或固定NPC决定，事故缺源时保为调查。'},
    {concept:'机构公开资料目录',count:sources.length,target:'informationAccess/facts',note:`${sources.reduce((n,row)=>n+row.factIds.length,0)}条原公开资料，只在实际查阅后供玩家；每份${APOCALYPSE_DIRECTORY_MINUTES}分钟是本装配版参数，不授岗位/研究许可。`}];
  const unsupported=[
    {concept:'完整轮回',reason:'这是作品要的核心机制，当前系统做不到原作品所需的完整历史记忆与原子事实语义；不启用已有但不同契约的rebirth字段。'},
    {concept:'初始随身数量／自行车',reason:'现有resourcePurchases没有初始carried字段或骑车能力字段；手机仅作可用设备与本人事实，不假装交易取得。'},
    {concept:'研究取用许可／有限投入／结果／施用',reason:'销售offer不能表达岗位独立批准与研究阶段；四种研究物资仅保身份和作者初始数量事实。'},
    {concept:'身体／感染／追逐／爆发因果',reason:'原实现不迁入。现有sceneDanger不等价于原身体与感染机制，不改schema硬塞。'},
    {concept:`非固定人物 ${w.npcElementCatalog.elements.length} 元素`,reason:`本次精选${elements.length}条进入按需创作素材；其余${w.npcElementCatalog.elements.length-elements.length}条留资料索引，不实现全部维度联合补档与原跨世人物生成。`},
    {concept:`世界驱动 ${w.worldDriverCatalog.drivers.length} 条`,reason:`本次精选${drivers.length}条作为条件世界规则；其余${w.worldDriverCatalog.drivers.length-drivers.length}条留资料索引。全部驱动均未新增自动事件执行器，不把条件规则当强制剧情。`},
    {concept:'岗位／许可执行渠道',reason:'已映射3份公开资料，未迁入岗位联系人、研究取用/施用许可和原执行链；目录可读不等于已认识岗位、获得材料或批准。'},
    {concept:'原JS引擎／存储／路由／UI脚本',reason:'明确不保留。只读取内容JSON，不接原程序。'}];
  const coverage='# 《末日边缘》内容装配覆盖\n\n'+
    '## 已映射\n\n| 内容 | 数量 | 现有字段 | 说明 |\n| --- | ---: | --- | --- |\n'+mapped.map(r=>`| ${r.concept} | ${r.count} | ${r.target} | ${r.note} |`).join('\n')+
    '\n\n## 未映射：内容留在原来源，实现不迁入\n\n| 内容 | 缺失概念／原因 |\n| --- | --- |\n'+unsupported.map(r=>`| ${r.concept} | ${r.reason} |`).join('\n')+
    '\n\n开局物资表显示原内容基线而非实时库存；实时 HUD 显示余额、位置、时间和交易入包。未知初始随身数量明确为未建模。source version 29 的 47 个来源声明来自正式派生内容包，不是本工具本次读取了47份文件。\n'+
    `\n## 经授权开场合同\n\n${APOCALYPSE_OPENING_CONTRACT} / ${APOCALYPSE_WORK_VERSION}：新开场等于经授权的第1章开头适配，不再逐字等于旧源包openingText；旧源包只读。\n\n${APOCALYPSE_OPENING_AUTHORIZATION}\n\n${APOCALYPSE_OPENING_BOUNDARY}\n`+
    '\n## 建模选择\n\n已建模：余额、两种商品供货库存/价格、购买批次与收据、路线分钟/位置、食品效期、人物初始身份与知情边界。未建模：日常递水的转出/转入、日常关系细微变化、完整轮回、身体/研究机制。该动作在本文档作品中未建模，属自然演绎，不入硬账；已经演出的递水结果沿原told/event记录进入叙事记忆，不补offer-item或固定接受枚举。购买批次账不是所有赠予/持有的全量账。\n'+
    `\n## ${APOCALYPSE_CONTENT_CONTRACT}\n\n保留12条非固定人物素材、10条条件世界规则及3份公开机构目录，新增7条玩家可选自然行动入口及其条件/影响。不预写NPC回应、不制造事故；仅用principles，不新增动作机制或gauges。查阅${APOCALYPSE_DIRECTORY_MINUTES}分钟为本版参数，原目录没有分钟。旧29.2/29.3局仍使用其原work绑定，不将29.4热塞旧存档。\n`;
  const selection={contract:APOCALYPSE_CONTENT_CONTRACT,elements:elements.map(row=>({...row,target:'principles[0]'})),
    drivers:drivers.map(row=>({...row,target:['WD-A02','WD-C05','WD-E02','WD-K03'].includes(row.id)?'principles[1]':'principles[2]'})),
    directories:directories.map(row=>({...row,target:'informationAccess',adaptedMinutes:APOCALYPSE_DIRECTORY_MINUTES})),
    playerTriggerActions:APOCALYPSE_PLAYER_TRIGGER_ACTIONS.map(row=>({...row,target:row.group==='information'?'principles[1]':'principles[2]'})),
    unselectedElementIds:w.npcElementCatalog.elements.filter(row=>!APOCALYPSE_ELEMENT_IDS.includes(row.id)).map(row=>row.id),
    unselectedDriverIds:w.worldDriverCatalog.drivers.filter(row=>!APOCALYPSE_DRIVER_IDS.includes(row.id)).map(row=>row.id)};
  return {work,workBytes:json(work),coverage,mapped,unsupported,mapping,selection};
}

export function appendApocalypseCatalog(raw){
  const rows=JSON.parse(raw);
  if(!Array.isArray(rows))throw error('APOCALYPSE_CATALOG_INVALID','catalog须为数组');
  const existing=rows.filter(row=>row.id===catalogEntry.id);
  if(existing.length){
    if(existing.length!==1||JSON.stringify(existing[0])!==JSON.stringify(catalogEntry))throw error('APOCALYPSE_CATALOG_CONFLICT','已有同ID目录条目不同，拒绝覆盖');
    return raw;
  }
  const end=raw.lastIndexOf(']');
  if(end<0||raw.slice(end+1).trim())throw error('APOCALYPSE_CATALOG_INVALID','catalog末尾无有效数组结束');
  const newline=raw.includes('\r\n')?'\r\n':'\n',prefix=raw.slice(0,end).trimEnd();
  const row=json(catalogEntry).trimEnd().split('\n').map(line=>'  '+line).join(newline);
  return prefix+(rows.length?',':'')+newline+row+newline+raw.slice(end);
}
async function writeReproducible(path,bytes){
  let old;try{old=await readFile(path,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
  if(old!==undefined){if(old!==bytes)throw error('APOCALYPSE_OUTPUT_CONFLICT',`已有异内容，拒绝覆盖：${path}`);return;}
  await mkdir(dirname(path),{recursive:true});await writeFile(path,bytes,{flag:'wx'});
}
export async function importApocalypseWork({source=DEFAULT_APOCALYPSE_SOURCE,output=join(works,'apocalypse-edge.json'),catalog=join(works,'catalog.json'),reportDir}={}){
  const inputPath=join(resolve(source),'content','student-opening.json'),bytes=await readFile(inputPath);
  const result=assembleApocalypseBundle(JSON.parse(bytes.toString('utf8')));
  const manifest={format:'apocalypse-content-import/v1',inputs:[{file:'content/student-opening.json',sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length}],
    sourceVersion:29,openingContract:{id:APOCALYPSE_OPENING_CONTRACT,workVersion:APOCALYPSE_WORK_VERSION,
      input:'tool-owned-authorized-opening-declaration',authorization:APOCALYPSE_OPENING_AUTHORIZATION,boundary:APOCALYPSE_OPENING_BOUNDARY},
    contentContract:APOCALYPSE_CONTENT_CONTRACT,selection:result.selection,
    sourceDeclarations:JSON.parse(bytes.toString('utf8')).sources,mapping:result.mapping,mapped:result.mapped,unsupported:result.unsupported};
  const raw=await readFile(catalog,'utf8'),next=appendApocalypseCatalog(raw);
  await writeReproducible(output,result.workBytes);
  if(reportDir){await writeReproducible(join(reportDir,'COVERAGE.md'),result.coverage);await writeReproducible(join(reportDir,'INPUT-MANIFEST.json'),json(manifest));}
  if(next!==raw){
    if(await readFile(catalog,'utf8')!==raw)throw error('APOCALYPSE_CATALOG_CHANGED','目录被其他owner修改，请沿新目录重新装配');
    await writeFile(catalog,next,'utf8');
  }
  return {output,catalog,source:inputPath,manifest,mapped:result.mapped,unsupported:result.unsupported};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  try{
    const options={};for(let i=2;i<process.argv.length;i+=2){const key={'--source':'source','--report-dir':'reportDir'}[process.argv[i]];
      if(!key||!process.argv[i+1])throw error('APOCALYPSE_ARGUMENT','仅支持 --source <目录> 与 --report-dir <目录>');options[key]=process.argv[i+1];}
    if(!options.reportDir)throw error('APOCALYPSE_ARGUMENT','须提供 --report-dir 以交付覆盖与输入清单');
    const result=await importApocalypseWork(options);console.log(json({output:result.output,catalog:result.catalog,mapped:result.mapped,unsupported:result.unsupported}));
  }catch(e){console.error(json({code:e.code??e.name,message:e.message}));process.exitCode=1;}
}
