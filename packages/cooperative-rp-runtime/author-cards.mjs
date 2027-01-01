import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { firstPlayerOpening, loadWork, validateWork } from './work.mjs';
import { fail, object } from './protocol.mjs';

const key = (group, subtype) => `${group} › ${subtype}`;
const intro='开局与玩法', settings='设定库', events='事件与机会', style='文风';
const playerOpeningName='玩家首次正文', playerOpeningType=key(intro,playerOpeningName);
const actorType=key(settings,'人物档案');
const ruleType=key(settings,'世界规则'), ruleRevisionFields=['原判断依据','判断依据'];
const resourceType=key(settings,'物件与资源'), saleFields=['供货地点','商品','供货截止分钟'];
const survivalStartFields=['饥渴起账','节点后果摘句'];
const factType=key(settings,'背景与线索'), factTimeFields=['原线索摘句','记述时点'];
const schemas=new Map([
  [key(intro,'作品简介'),['一句话玩法']],
  [key(intro,'玩家入口'),['玩家身份','开场地点','开场分钟','在场人物','可见物件']],
  [key(intro,'开场正文'),null],
  [playerOpeningType,null],
  [actorType,['人物写法','眼下目标','开场地点','开场状态']],
  [key(settings,'地点与路线'),['地点说明','起点','终点','单程分钟','方向']],
  [resourceType,['物件说明']],
  [factType,['内容','涉及对象','开场知情','公开可查','可入玩家正文','记述时点']],
  [ruleType,['判断依据']],
  [key(events,'人物日程'),['谁','开局后几分钟','打算']],
  [key(style,'视角与语气'),['写法']], [key(style,'节奏与篇幅'),['写法']], [key(style,'示范片段'),null],
]);
function bad(line,message){throw Object.assign(new Error(`第 ${line} 行：${message}`),{code:'AUTHOR_CARD_INVALID',line});}
function rejectPlaceholder(row,line){
  const placeholder=row.match(/【待填：[^】]+】/u)?.[0];
  if(placeholder)bad(line,`请把 ${placeholder} 整段换成你的内容，或删除所在的选填卡`);
}
function parse(source,{revision=false}={}){
  const cards=[]; let current;
  for(const [i,raw] of source.replace(/^\uFEFF/u,'').split(/\r?\n/u).entries()){
    const row=raw.trim(), line=i+1;
    if(row.startsWith('## ')){
      const parts=row.slice(3).split('›').map(x=>x.trim());
      if(parts.length!==3||parts.some(x=>!x))bad(line,'卡标题请用「大类 › 小类 › 名称」');
      const [group,subtype,name]=parts, type=key(group,subtype);
      if(!schemas.has(type))bad(line,`这种卡暂不能自动导出：${type}`);
      rejectPlaceholder(name,line);
      current={type,name,line,fields:new Map(),body:[]};cards.push(current);continue;
    }
    if(!current){if(!row||row.startsWith('# '))continue;bad(line,'先写卡标题');}
    const schema=revision&&current.type===ruleType?ruleRevisionFields:
      revision&&current.type===factType?[...schemas.get(factType),factTimeFields[0]]:
      revision&&current.type===resourceType?[...schemas.get(resourceType),...saleFields,...survivalStartFields]:schemas.get(current.type);
    rejectPlaceholder(row,line);
    if(schema===null){current.body.push(raw);continue;}
    if(!row)continue;
    const field=/^-\s+([^：:]+)[：:]\s*(.+)$/u.exec(row);
    if(!field)bad(line,'请按「- 字段：内容」填写');
    const label=field[1].trim();
    if(!schema.includes(label))bad(line,`${current.name} 没有「${label}」一栏，可填 ${schema.join('、')}`);
    if(current.fields.has(label))bad(line,`「${label}」在同一张卡只填一次`);
    current.fields.set(label,{value:field[2].trim(),line});
  }
  return cards;
}
const get=(card,label)=>card.fields.get(label)?.value;
// Locale-independent IDs shared by full drafts and additions to an existing work.
const suffix=name=>[...name].map(c=>c.codePointAt(0).toString(36)).join('-');
const at=(card,label)=>card.fields.get(label)?.line??card.line;
const need=(card,label)=>get(card,label)||bad(card.line,`「${card.name}」请填「${label}」`);
const list=value=>value?value.split('、').map(x=>x.trim()):[];
function minutes(card,label,min=0){
  const text=need(card,label), value=Number(text);
  if(!/^\d+$/u.test(text)||!Number.isSafeInteger(value)||value<min)bad(at(card,label),`「${label}」请填不小于 ${min} 的整数分钟`);
  return value;
}
function yesNo(card,label){
  const value=need(card,label);
  if(value!=='是'&&value!=='否')bad(at(card,label),`「${label}」请填「是」或「否」`);
  return value==='是';
}
function body(card){return card.body.join('\n').trim()||bad(card.line,`「${card.name}」请在标题下面写正文`);}
function oneIntroCard(cards,subtype){
  const [card,extra]=cards.filter(c=>c.type===key(intro,subtype));
  if(extra)bad(extra.line,`只需要一张「${subtype}」卡`);
  return card;
}
const isWriting=card=>card.type.startsWith(`${style} › `);
const renderWriting=cards=>cards.map(c=>schemas.get(c.type)===null?
  `示范写法（只借风格，不作为事实）：\n${body(c)}`:need(c,'写法')).join('\n\n');

function reviseSale(card,work,changed){
  if(card.fields.has('物件说明'))bad(card.line,'供货截止修改卡不能混填「物件说明」');
  const [placeLabel,itemLabel,cutoffLabel]=saleFields;
  const placeName=need(card,placeLabel), itemName=need(card,itemLabel);
  const cutoff=need(card,cutoffLabel)==='不限'?undefined:minutes(card,cutoffLabel,1);
  const places=work.entities.filter(row=>row.kind==='place'&&row.name===placeName);
  if(places.length!==1)bad(at(card,placeLabel),`原包中的地点「${placeName}」须唯一匹配`);
  const matches=work.resourcePurchases?.offers.filter(row=>row.locationId===places[0].id&&row.name===itemName)??[];
  if(matches.length!==1)bad(at(card,itemLabel),`原包在「${placeName}」的商品「${itemName}」须唯一匹配已有批次`);
  const [offer]=matches;
  if(changed.has(offer.id))bad(card.line,'同一批次只能写一张供货截止修改卡');
  const before=offer.saleEndsAtMinute;
  if(before===cutoff)bad(at(card,cutoffLabel),'供货截止未改变');
  if(cutoff===undefined)delete offer.saleEndsAtMinute;
  else offer.saleEndsAtMinute=cutoff;
  changed.add(offer.id);
  return {地点:placeName,商品:itemName,修改前:before??'不限',修改后:cutoff??'不限',原商品效期:offer.expiresAtMinute??'未设'};
}

function reviseSurvivalStart(card,work,changed){
  for(const label of card.fields.keys())if(!survivalStartFields.includes(label))
    bad(at(card,label),`饥渴起账修改卡不能混填「${label}」`);
  const consumption=work.resourcePurchases?.consumption;
  if(!consumption)bad(card.line,'原包未启用食水消耗，起账修改卡不能建立新的食水机制');
  if(changed.size)bad(card.line,'同一作品的饥渴起账在本稿只写一张修改卡');
  const [modeLabel,quoteLabel]=survivalStartFields, mode=need(card,modeLabel);
  if(mode!=='开局'&&mode!=='固定节点')bad(at(card,modeLabel),'饥渴起账请填「开局」或「固定节点」');
  let target;
  if(mode==='固定节点'){
    const quote=need(card,quoteLabel);
    const nodes=(work.worldNodes??[]).filter(node=>node.changes.some(change=>
      change.observation.includes(quote)||change.onArrival?.observation.includes(quote)));
    if(nodes.length!==1)bad(at(card,quoteLabel),`摘句命中 ${nodes.length} 个原固定节点，请用能唯一定位节点的逐字摘句`);
    [target]=nodes;
  }else if(card.fields.has(quoteLabel))bad(at(card,quoteLabel),'开局起账不填「节点后果摘句」');
  const before=consumption.startsAtWorldNodeId;
  if(before===target?.id)bad(at(card,modeLabel),'饥渴起账未改变');
  const describe=node=>node?{方式:'固定节点',本世分钟:node.at,节点后果:node.changes.map(change=>change.observation),
    ...((node.changes.some(change=>change.onArrival))?{抵达观察:node.changes.flatMap(change=>change.onArrival?[change.onArrival.observation]:[])}:{})}:{方式:'开局'};
  const previous=before===undefined?undefined:work.worldNodes.find(node=>node.id===before);
  if(target)consumption.startsAtWorldNodeId=target.id;
  else delete consumption.startsAtWorldNodeId;
  changed.add('survivalStart');
  return {修改前:describe(previous),修改后:describe(target)};
}

function appendFact(card,work){
  const refs=(label,kind)=>{
    const names=list(get(card,label));
    if(new Set(names).size!==names.length)bad(at(card,label),`「${label}」不能重复引用同一个名称`);
    return names.map(name=>{
      const matches=work.entities.filter(entity=>entity.name===name);
      if(matches.length!==1||(kind&&matches[0].kind!==kind))
        bad(at(card,label),`原包中的${kind==='person'?'人物':'对象'}「${name}」须唯一匹配`);
      return matches[0].id;
    });
  };
  const when=get(card,'记述时点');
  if(when!==undefined&&when!=='开场')bad(at(card,'记述时点'),'只描述开场现场时填「开场」，否则省略此字段');
  const fact={id:`fact-${suffix(card.name)}`,text:need(card,'内容'),entityIds:refs('涉及对象'),
    knownBy:refs('开场知情','person'),visibility:yesNo(card,'公开可查')?'public':'restricted',
    readerVisible:yesNo(card,'可入玩家正文'),...(when==='开场'?{temporalScope:'opening'}:{})};
  if(work.facts.some(row=>row.id===fact.id))bad(card.line,`线索「${card.name}」的 ID 与已有或本稿另一条线索重复，请区分卡名`);
  work.facts.push(fact);
  for(const actor of work.characters)if(fact.knownBy.includes(actor.id))actor.knownFactIds.push(fact.id);
  const names=new Map(work.entities.map(entity=>[entity.id,entity.name]));
  return {卡名:card.name,稿件行:card.line,内容:fact.text,涉及对象:fact.entityIds.map(id=>names.get(id)),
    开场知情:fact.knownBy.map(id=>names.get(id)),公开可查:fact.visibility==='public',可入玩家正文:fact.readerVisible,
    ...(when?{记述时点:when}:{})};
}

function reviseFactTime(card,work,originalFacts,changed){
  for(const field of card.fields.keys())if(!factTimeFields.includes(field))
    bad(at(card,field),`线索记述时点修改卡不能混填新增线索字段「${field}」`);
  const [quoteLabel,timeLabel]=factTimeFields;
  const quote=need(card,quoteLabel), when=need(card,timeLabel);
  if(when!=='开场'&&when!=='不标注')bad(at(card,timeLabel),'记述时点请填「开场」或「不标注」');
  const facts=originalFacts.filter(fact=>fact.text.includes(quote));
  if(facts.length!==1)bad(at(card,quoteLabel),`摘句命中 ${facts.length} 条原线索，请用能唯一定位的逐字摘句`);
  const [fact]=facts;
  if(changed.has(fact.id))bad(card.line,'同一条线索只能写一张记述时点修改卡');
  const before=fact.temporalScope===undefined?'不标注':'开场';
  if(before===when)bad(at(card,timeLabel),'记述时点未改变');
  if(when==='开场')fact.temporalScope='opening';
  else delete fact.temporalScope;
  changed.add(fact.id);
  const names=new Map(work.entities.map(entity=>[entity.id,entity.name]));
  return {卡名:card.name,原线索:fact.text,修改前:before,修改后:when,
    开场知情:fact.knownBy.map(id=>names.get(id)),公开可查:fact.visibility==='public',可入玩家正文:fact.readerVisible};
}

function reviseActorProfile(card,work,changed){
  const label='人物写法';
  for(const field of card.fields.keys())if(field!==label)bad(at(card,field),`已有角色只可改「${label}」，不能填「${field}」`);
  const profile=need(card,label);
  const byId=new Map(work.characters.map(actor=>[actor.id,actor]));
  const matches=work.entities.filter(entity=>entity.name===card.name&&byId.has(entity.id));
  if(matches.length!==1)bad(card.line,`原包的角色「${card.name}」命中 ${matches.length} 位，须唯一匹配`);
  const actor=byId.get(matches[0].id);
  if(changed.has(actor.id))bad(card.line,'同一角色只能写一张人物写法修改卡');
  const before=actor.profile;
  if(before===profile)bad(at(card,label),'人物写法未改变');
  actor.profile=profile;
  changed.add(actor.id);
  return {角色:card.name,修改前:before,修改后:profile};
}

function reviseRule(card,work,original,changed){
  const after=need(card,'判断依据'), before=get(card,'原判断依据');
  if(before===after)bad(at(card,'判断依据'),'判断依据未改变');
  let index;
  if(before!==undefined){
    const matches=original.flatMap((text,index)=>text===before?[index]:[]);
    if(matches.length!==1)bad(at(card,'原判断依据'),`原判断依据命中 ${matches.length} 条，请填写原包中这一整条原则的逐字原文`);
    [index]=matches;
    if(changed.has(index))bad(card.line,'同一条原判断依据在本稿只改一次');
  }
  if(work.principles.includes(after))bad(at(card,'判断依据'),'判断依据与已有或本稿另一条原则逐字重复');
  if(index===undefined)work.principles.push(after);
  else {work.principles[index]=after;changed.add(index);}
  return {卡名:card.name,操作:before===undefined?'新增':'替换',修改前:before??null,修改后:after};
}

export function reviseAuthorCards(source,{base,version}={}){
  const revised=validateWork(base), {version:oldVersion,narrative:{style:oldStyle}}=revised;
  if(typeof version!=='string'||!version.trim()||version.trim()===oldVersion)
    bad(1,'改已有作品请指定与原包不同的 --version');
  const cards=parse(source,{revision:true});
  if(!cards.length)bad(1,'改已有作品请至少写一张文风卡、玩家首次正文卡、人物写法、世界规则、新增线索、线索记述时点、供货截止或饥渴起账修改卡');
  const openingCard=oneIntroCard(cards,playerOpeningName);
  const sales=[], changedSales=new Set(), factTimes=[], changedFacts=new Set(), profiles=[], changedActors=new Set();
  const addedFacts=[],originalFacts=[...revised.facts];
  const rules=[],originalRules=[...revised.principles],changedRules=new Set();
  const survivalStarts=[],changedSurvivalStart=new Set();
  for(const c of cards){
    if(isWriting(c)||c===openingCard)continue;
    if(c.type===factType){
      if(c.fields.has('原线索摘句'))factTimes.push(reviseFactTime(c,revised,originalFacts,changedFacts));
      else addedFacts.push(appendFact(c,revised));
      continue;
    }
    if(c.type===actorType){profiles.push(reviseActorProfile(c,revised,changedActors));continue;}
    if(c.type===ruleType){rules.push(reviseRule(c,revised,originalRules,changedRules));continue;}
    if(c.type===resourceType&&survivalStartFields.some(label=>c.fields.has(label))){
      survivalStarts.push(reviseSurvivalStart(c,revised,changedSurvivalStart));continue;
    }
    if(c.type!==resourceType||(!saleFields.some(label=>c.fields.has(label))&&c.fields.has('物件说明')))
      bad(c.line,'改已有作品目前只支持文风卡、玩家首次正文卡、人物写法、世界规则、新增线索、线索记述时点、已有批次的供货截止和饥渴起账修改卡');
    sales.push(reviseSale(c,revised,changedSales));
  }
  const oldOpening=firstPlayerOpening(revised);
  if(openingCard){
    const opening=body(openingCard);
    if(opening===oldOpening)bad(openingCard.line,'玩家首次正文未改变');
    revised.initial.playerOpening=opening;
  }
  const writingCards=cards.filter(isWriting), writing=writingCards.length?renderWriting(writingCards):oldStyle;
  if(!sales.length&&!survivalStarts.length&&!factTimes.length&&!addedFacts.length&&!profiles.length&&!rules.length&&!openingCard&&writing===oldStyle)bad(cards[0].line,'文风未改变，无需另出版本');
  revised.version=version.trim();
  if(writingCards.length)revised.narrative.style=writing;
  const work=validateWork(revised);
  return {work,preview:{作品:work.title,代号:work.id,原版本:oldVersion,新版本:work.version,
    ...(writingCards.length?{文风:{修改前:oldStyle,修改后:work.narrative.style}}:{}),
    ...(openingCard?{玩家首次正文:{修改前:oldOpening,修改后:work.initial.playerOpening,共享现场:work.initial.summary}}:{}),
    ...(profiles.length?{人物写法:profiles}:{}),
    ...(rules.length?{世界规则:rules}:{}),
    ...(addedFacts.length?{新增线索:addedFacts}:{}),
    ...(factTimes.length?{线索记述时点:factTimes}:{}),
    ...(survivalStarts.length?{饥渴起账:survivalStarts[0]}:{}),
    ...(sales.length?{供货截止:sales}:{})}};
}

export function compileAuthorCards(source,{id='author-draft',version='0.1.0-preview'}={}){
  const cards=parse(source), of=(group,subtype)=>cards.filter(c=>c.type===key(group,subtype));
  const one=subtype=>oneIntroCard(cards,subtype)??bad(1,`缺一张「${subtype}」卡`);
  const about=one('作品简介'), entry=one('玩家入口'), opening=one('开场正文');
  const openingCard=oneIntroCard(cards,playerOpeningName);
  const locations=of(settings,'地点与路线').filter(c=>c.fields.has('地点说明'));
  const routes=of(settings,'地点与路线').filter(c=>!c.fields.has('地点说明'));
  const cast=of(settings,'人物档案'), props=of(settings,'物件与资源');
  if(!cast.length)bad(entry.line,'请先写至少一张能独立回应的人物档案');
  const entities=[], ids=new Map(), meta=new Map();
  const add=(name,kind,entityId,line)=>{
    if(ids.has(name))bad(line,`「${name}」重名，请用可区分的卡名`);
    const row={id:entityId,name,kind}; entities.push(row);ids.set(name,row);meta.set(entityId,row);
  };
  add(need(entry,'玩家身份'),'person','player',entry.line);
  for(const [kind,group] of [['place',locations],['person',cast],['object',props]])for(const card of group)
    add(card.name,kind,`${kind}-${suffix(card.name)}`,card.line);
  const ref=(card,label,name,kind)=>{
    const row=ids.get(name);
    if(!row||(kind&&row.kind!==kind))bad(at(card,label),`「${card.name}」的「${label}」找不到对应的卡：「${name}」`);
    return row.id;
  };
  const refs=(card,label,kind)=>{
    const names=list(get(card,label));
    if(new Set(names).size!==names.length)bad(at(card,label),`「${label}」不能重复引用同一个名称`);
    return names.map(name=>ref(card,label,name,kind));
  };
  const time=get(entry,'开场分钟')?minutes(entry,'开场分钟'):0, locationId=ref(entry,'开场地点',need(entry,'开场地点'),'place');
  const present=refs(entry,'在场人物','person');
  const actorLocation=c=>{
    const name=get(c,'开场地点');
    return name===undefined||(name==='未确定'&&!ids.has(name))?null:ref(c,'开场地点',need(c,'开场地点'),'place');
  };
  const characters=cast.map(c=>({id:ids.get(c.name).id,profile:need(c,'人物写法'),goals:[need(c,'眼下目标')],knownFactIds:[],
    initialState:{locationId:actorLocation(c),condition:need(c,'开场状态')}}));
  for(const personId of present)if(!characters.some(c=>c.id===personId&&c.initialState.locationId===locationId))
    bad(at(entry,'在场人物'),`「${meta.get(personId).name}」没有在开场地点的人物档案`);
  const facts=[], schedule=[], factCards=new Map(), routeKeys=new Set();
  const fact=(card,text,entityIds,knownBy,visibility,readerVisible,temporalScope)=>{
    const id=`fact-${suffix(card.name)}`;
    if(factCards.has(id))bad(card.line,`事实或日程「${card.name}」重名，请区分卡名`);
    factCards.set(id,card);
    facts.push({id,text,entityIds,visibility,knownBy,readerVisible,...(temporalScope?{temporalScope}:{})});
    for(const c of characters)if(knownBy.includes(c.id))c.knownFactIds.push(id);
    return id;
  };
  // Place/object notes authorize lookup, not omniscient narration or NPC knowledge.
  for(const c of [...locations,...props]){
    if(locations.includes(c)&&c.fields.size!==1)bad(c.line,'地点说明与路线请分成两张卡');
    fact(c,need(c,locations.includes(c)?'地点说明':'物件说明'),[ids.get(c.name).id],[],'restricted',false);
  }
  for(const c of of(settings,'背景与线索')){
    const when=get(c,'记述时点');
    if(when!==undefined&&when!=='开场')bad(at(c,'记述时点'),'只描述开场现场时填「开场」，否则省略此字段');
    fact(c,need(c,'内容'),refs(c,'涉及对象'),refs(c,'开场知情','person'),yesNo(c,'公开可查')?'public':'restricted',
      yesNo(c,'可入玩家正文'),when==='开场'?'opening':undefined);
  }
  for(const c of of(events,'人物日程')){
    const actorId=ref(c,'谁',need(c,'谁'),'person');
    if(actorId==='player')bad(at(c,'谁'),'玩家的行动由玩家决定，不写入人物日程');
    const atMinute=time+minutes(c,'开局后几分钟',1);
    if(!Number.isSafeInteger(atMinute))bad(at(c,'开局后几分钟'),'日程时间太大');
    schedule.push({id:`schedule-${suffix(c.name)}`,at:atMinute,actorId,intentFactId:fact(c,need(c,'打算'),[actorId],[actorId],'restricted',false)});
  }
  const edges=[];
  for(const c of routes){
    const from=ref(c,'起点',need(c,'起点'),'place'), to=ref(c,'终点',need(c,'终点'),'place');
    if(from===to)bad(at(c,'终点'),'起点和终点必须是不同地点');
    const count=minutes(c,'单程分钟',1), dir=need(c,'方向');
    if(dir!=='单向'&&dir!=='双向')bad(at(c,'方向'),'请填「单向」或「双向」');
    for(const [left,right] of dir==='双向'?[[from,to],[to,from]]:[[from,to]]){
      const signature=`${left}/${right}`;
      if(routeKeys.has(signature))bad(c.line,'该方向的路线已经有一张卡');
      routeKeys.add(signature);edges.push({from:left,to:right,minutes:count,access:'public'});
    }
  }
  const rules=of(settings,'世界规则').map(c=>need(c,'判断依据'));
  const writing=cards.filter(isWriting);
  const work=validateWork({formatVersion:1,id,version,title:about.name,play:{premise:need(about,'一句话玩法'),playerEntityId:'player'},
    entities,characters,facts,principles:[...new Set(['遇到需要作决定的新风险时，把选择留给玩家。',...rules])],
    initial:{time,locationId,present,summary:body(opening),visibleEntityIds:refs(entry,'可见物件','object'),
      ...(openingCard?{playerOpening:body(openingCard)}:{})},schedule,
    ...(edges.length?{movement:{routes:edges}}:{}),narrative:{viewpoint:'player',style:writing.length?
      renderWriting(writing):'贴着玩家所见，给玩家留下选择。'}});
  const display=entityId=>entityId===null?'未确定':meta.get(entityId).name;
  const preview={作品:work.title,代号:work.id,版本:work.version,开场地点:display(locationId),开场正文:firstPlayerOpening(work),
    ...(openingCard?{共享现场:work.initial.summary}:{}),
    人物:characters.map(c=>({名字:display(c.id),起点:display(c.initialState.locationId),在场:present.includes(c.id)})),
    路线:edges.map(e=>({起点:display(e.from),终点:display(e.to),单程分钟:e.minutes})),
    日程:schedule.map(s=>({人物:display(s.actorId),开局后几分钟:s.at-time})),
    线索:facts.map(f=>{
      const card=factCards.get(f.id);
      return {卡名:card.name,卡类:card.type,稿件行:card.line,内容:f.text,开场知情:f.knownBy.map(display),公开可查:f.visibility==='public',可入玩家正文:f.readerVisible,
        ...(f.temporalScope==='opening'?{记述时点:'开场'}:{})};
    }),
    世界规则:work.principles,文风:work.narrative.style};
  return {work,preview};
}

const exportWorkText=work=>JSON.stringify(work,null,2)+'\n';

function omittedNativeMechanisms(base,work){
  const mechanisms=[
    ['worldNodes','固定世界节点'],['resourcePurchases','交易、库存与食水'],['sceneDanger','现场危险'],
    ['rebirth','轮回'],['encounters','相遇条件'],['informationAccess','媒介与查阅'],
  ];
  const omitted=mechanisms.filter(([field])=>Object.hasOwn(base,field)&&!Object.hasOwn(work,field));
  for(const [field,label] of [['playerResidence','本人住所与通行'],['offscreenJourneys','离屏行程']])
    if(Object.hasOwn(base.movement??{},field)&&!Object.hasOwn(work.movement??{},field))omitted.push([`movement.${field}`,label]);
  return omitted.map(([字段,名称])=>({字段:`work.${字段}`,名称}));
}

// The caller resolves ownership and baseWork; the draft supplies neither a path nor a Work object.
export function prepareAuthorWork(input,baseWork){
  const invalid=(field,message)=>fail('AUTHOR_WORK_INPUT_INVALID',message,{field});
  const fields=['mode','source','workId','version'];
  if(!object(input))invalid('input','预览请求须为对象');
  for(const field of Object.keys(input))if(!fields.includes(field))invalid(field,'预览请求包含未定义字段');
  const {mode,source,workId,version}=input;
  if(mode!=='full'&&mode!=='patch')invalid('mode','请选择完整稿或局部改稿');
  if(typeof source!=='string')invalid('source','请提供中文卡稿文本');
  for(const field of ['workId','version']){
    const value=input[field];
    if(typeof value!=='string'||!value.trim()||value!==value.trim())invalid(field,'请明确填写作品代号与版本，前后不要留空白');
  }
  if(mode==='patch'&&baseWork===undefined)invalid('baseWork','局部改稿须由宿主提供准确旧版');
  const base=baseWork===undefined?undefined:validateWork(baseWork);
  if(base&&base.id!==workId)fail('AUTHOR_WORK_BASE_MISMATCH','修改已有作品不能更换作品代号');
  if(base?.version===version)fail('AUTHOR_WORK_VERSION_UNCHANGED','修改已有作品请选择新版本');
  const {work,preview}=mode==='full'?compileAuthorCards(source,{id:workId,version}):reviseAuthorCards(source,{base,version});
  if(mode==='full'&&base){
    const omitted=omittedNativeMechanisms(base,work);
    if(omitted.length)preview.原生机制未继承={配置:omitted,
      建议:'要保留原机制，请用局部改稿；若要完整重编，请在新作品包中重新配置所需机制。'};
  }
  return {work,preview,exportText:exportWorkText(work)};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const {positionals:[action,input,output,...extra],values}=parseArgs({allowPositionals:true,
      options:{id:{type:'string'},version:{type:'string'},base:{type:'string'}}});
    if(!input||extra.length||(action==='preview'?output!==undefined:action!=='export'||!output))
      throw new Error('用法：author-cards.mjs preview <中文稿.md> | export <中文稿.md> <新作品.json>；新建可用 [--id 作品代号] [--version 版本]，修改用 --base 原包.json --version 新版本');
    if(values.base!==undefined&&values.id!==undefined)throw new Error('改已有作品沿用原代号，不能同时指定 --base 和 --id');
    const source=await readFile(input,'utf8');
    const {work,preview}=values.base===undefined?compileAuthorCards(source,values):
      reviseAuthorCards(source,{base:await loadWork(values.base),version:values.version});
    if(action==='preview')console.log(JSON.stringify(preview,null,2));
    else{await writeFile(output,exportWorkText(work),{flag:'wx'}); console.log(`已导出 ${work.title}（${work.id}@${work.version}）：${output}`);}
  }catch(error){console.error(error.message);process.exitCode=1;}
}
