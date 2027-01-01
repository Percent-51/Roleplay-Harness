// 已提交状态的只读浏览器投影；继承客户端主题，作者只决定排版，不决定数值。
import {compileDisplayTemplate} from '../compatibility/play-display-regex.mjs';
import {freeze, safeJson} from '../client/runtime-shell/custom-ui/protocol.mjs';
import {memoryV2ScopeKey} from '../memory-service/v2/scope.mjs';
import {projectDeterministicState} from './deterministic-gauges.mjs';
import {hasRelations,projectRelations} from './relations.mjs';
import {tierCapabilities} from './reasoning.mjs';
import {publicationNotices} from '../publication-guard/index.mjs';

const issue=(code,message)=>Object.assign(new Error(message),{code});
const kinds=['hud','inline_card','panel_stage'];
const forbidden=new RegExp(['r','p','[-_ ]?','h','u','b'].join(''),'i');
export const VISUAL_UI_PUBLIC_FIELDS=freeze(Object.fromEntries(['location','money','time','present','mode','inventory','receipts','discovered','changes',
  'inventoryText','receiptsText','discoveredText','presentText','changesText'].map(key=>[key,[key]])));
const safeText=value=>{
  const text=String(value??'');
  if(forbidden.test(text))throw issue('VISUAL_UI_TEXT','展示文本含禁止的标识');
  return text;
};
const centsLabel=value=>Number.isSafeInteger(value)?`${(value/100).toFixed(2)} 元`:'—';
const clock=value=>Number.isSafeInteger(value)?`${value>=1440?`第${Math.floor(value/1440)+1}天 `:''}${String(Math.floor(value%1440/60)).padStart(2,'0')}:${String(value%60).padStart(2,'0')}`:'—';
const pickName=(id,entities)=>entities.find(row=>row.id===id)?.name??'尚未标记';
function assertState(work,state){
  if(!state||state.work?.id!==work.id||state.work?.version!==work.version||!Array.isArray(state.records))
    throw issue('VISUAL_UI_STATE_BINDING','须使用当前作品的权威提交状态');
}
function publicValues(work,state,reasoningMode){
  const player=work.play.playerEntityId,cycle=state.lifecycle?.cycle??1;
  const records=state.records.filter(row=>(row.cycle??cycle)===cycle&&row.readerVisible===true&&
    (row.public||row.knownBy?.includes(player)||state.acquisitions?.some(a=>a.actorId===player&&a.sourceId===row.id&&(a.cycle??cycle)===cycle)));
  const ids=new Set(records.flatMap(row=>row.entityIds??[])),sources=new Set(records.map(row=>row.id));
  const soft=(state.softNarrative?.entities??[]).filter(row=>row.cycle===cycle&&sources.has(row.sourceId));
  const entities=[...work.entities.filter(row=>ids.has(row.id)),...soft.filter(row=>!work.entities.some(e=>e.id===row.id))];
  const describe=row=>({id:safeText(row.id),name:safeText(row.name),kind:row.kind,kindLabel:{person:'人物',place:'地点',object:'物件'}[row.kind],origin:soft.some(e=>e.id===row.id)?'soft':'hard',
    originLabel:soft.some(e=>e.id===row.id)?'动态登记':'已建模'});
  const present=(state.present??[]).filter(id=>ids.has(id)&&state.actors[id]?.locationId===state.locationId&&state.actors[id]?.alive!==false&&
    !(state.worldChanges??[]).some(change=>change.subjects?.some(s=>s.actorId===id)))
    .flatMap(id=>{const row=entities.find(e=>e.id===id);return row?[describe(row)]:[];});
  const offers=work.resourcePurchases?.offers??[];
  const batches=[...offers,...(work.resourcePurchases?.gifts??[])];
  const inventory=(state.resources?.carried??[]).map(row=>{
    const offer=batches.find(o=>o.id===row.offerId),entity=entities.find(e=>e.id===row.itemId);
    return {itemId:safeText(row.itemId),offerId:safeText(row.offerId),name:safeText(offer?.name??entity?.name??'未命名物品'),
      unit:safeText(offer?.unit??'件'),quantity:row.quantity};
  });
  const receipts=(state.resources?.receipts??[]).map(row=>({requestId:safeText(row.requestId),offerId:safeText(row.offerId),
    name:safeText(offers.find(o=>o.id===row.offerId)?.name??'已登记商品'),quantity:row.quantity,paidCents:row.paidCents,
    amountLabel:centsLabel(row.paidCents),time:row.time,timeLabel:clock(row.time),method:row.method}));
  const discovered=entities.filter(row=>row.id!==player).map(describe);
  const configured={low:'fast',medium:'standard',high:'deep'}[reasoningMode]??reasoningMode;
  if(!['auto','fast','standard','deep'].includes(configured))throw issue('VISUAL_UI_MODE','运行档位须由当前配置给出');
  return {location:{id:safeText(state.locationId),name:ids.has(state.locationId)?safeText(pickName(state.locationId,entities)):'尚未标记'},
    time:{minute:state.time,label:clock(state.time)},money:{amount:state.resources?.balanceCents===undefined?null:state.resources.balanceCents/100,
      balanceCents:state.resources?.balanceCents??null,currency:'元',label:centsLabel(state.resources?.balanceCents)},
    mode:{value:configured,label:{auto:'自动',fast:'轻快',standard:'标准',deep:'深度'}[configured],...tierCapabilities(configured)},present,
    inventory:{items:inventory},receipts:{items:receipts},discovered:{items:discovered}};
}
function changes(work,state,previous,now,before){
  const items=[];
  if(!previous||(state.lifecycle?.cycle??1)!==(previous.lifecycle?.cycle??1)||state.turns<=previous.turns)return items;
  if(now.money.balanceCents!==null&&before.money.balanceCents!==null&&now.money.balanceCents!==before.money.balanceCents)
    items.push({kind:'money',label:'余额',text:`${before.money.label} → ${now.money.label}`,deltaCents:now.money.balanceCents-before.money.balanceCents});
  const oldReceipts=new Set((previous.resources?.receipts??[]).map(r=>r.sourceId));
  const added=(state.resources?.receipts??[]).filter(r=>!oldReceipts.has(r.sourceId));
  for(const r of added){
    const offer=work.resourcePurchases?.offers.find(o=>o.id===r.offerId);
    const record=now.receipts.items.find(row=>row.requestId===r.requestId&&row.offerId===r.offerId);
    if(record)items.push({kind:'receipt',label:'收据',text:`${record.name} × ${r.quantity} · ${record.amountLabel}`});
    const oldStock=previous.resources?.remaining?.[r.offerId],stock=state.resources?.remaining?.[r.offerId];
    if(offer&&oldStock!==stock)items.push({kind:'stock',label:'交易库存',text:`${safeText(offer.name)} ${oldStock} → ${stock}`});
  }
  for(const row of now.inventory.items){
    const old=before.inventory.items.find(i=>i.itemId===row.itemId&&i.offerId===row.offerId)?.quantity??0;
    if(old!==row.quantity)items.push({kind:'inventory',label:'背包',text:`${row.name} × ${old} → ${row.quantity}`});
  }
  for(const old of before.inventory.items)if(!now.inventory.items.some(row=>row.itemId===old.itemId&&row.offerId===old.offerId))
    items.push({kind:'inventory',label:'背包',text:`${old.name} × ${old.quantity} → 0`});
  const known=new Set(before.discovered.items.map(row=>row.id));
  for(const row of now.discovered.items.filter(row=>row.origin==='soft'&&!known.has(row.id)))
    items.push({kind:'discovery',label:{person:'认识人物',place:'发现地点',object:'发现物件'}[row.kind],text:row.name});
  return items;
}

export const DEFAULT_VISUAL_UI_CSS=`
.cv{color:var(--cu-text,#182438);font:16px/1.55 var(--cu-font,system-ui,sans-serif);min-width:0;padding:16px;background:var(--cu-surface,#fff);border-radius:var(--cu-radius,14px)}
.cv *{box-sizing:border-box}.cv h2,.cv h3,.cv p{margin:0}.cv h2{font-size:22px;line-height:1.35;font-weight:650;text-wrap:balance}.cv h3{font-size:17px;font-weight:650;margin-bottom:10px}
.cv .muted{color:var(--cu-secondary,#435674);font-size:14px}.cv .number{font-variant-numeric:tabular-nums;font-weight:650;font-size:21px;white-space:nowrap}
.cv-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}.cv-head .place{font-size:20px;font-weight:650}.cv-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:12px}
.cv ul{list-style:none;padding:0;margin:0}.cv li{overflow-wrap:anywhere}.cv-people{display:flex;flex-wrap:wrap;gap:8px}.cv-people li{display:flex;flex-wrap:wrap;align-items:center;gap:6px}.cv-tag{font-size:13px;padding:2px 7px;border-radius:6px;color:var(--cu-accent,#2b7de9);background:var(--cu-soft,#edf3fb)}
.cv-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:28px;margin-top:24px}.cv-group{min-width:0}.cv-list li{padding:10px 0;border-bottom:1px solid var(--cu-border,#d9e5f2)}.cv-list li:last-child{border:0}.cv-line{display:flex;align-items:baseline;justify-content:space-between;gap:12px}.cv-line strong{font-weight:600;overflow-wrap:anywhere}.cv details{margin-top:20px}.cv summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:600}.cv summary:focus-visible{outline:2px solid var(--cu-accent,#2b7de9);outline-offset:3px}
.cv-change{padding:12px 16px;background:transparent;border:1px solid var(--cu-border,#d9e5f2)}.cv-change li{display:flex;flex-wrap:wrap;gap:8px;padding:3px 0}.cv-change strong{font-weight:600;min-width:4em}
.cv ::selection{background:var(--cu-soft,#edf3fb);color:var(--cu-text,#182438)}.cv{scrollbar-width:thin;scrollbar-color:var(--cu-accent,#2b7de9) transparent}
@media(max-width:480px){.cv{padding:14px}.cv-grid{grid-template-columns:minmax(0,1fr);gap:22px}.cv-head .place{font-size:18px}.cv .number{font-size:19px}.cv-line{flex-wrap:wrap}}
`;
const bind=path=>`{{${path}}}`;
const list=(items,path,row,empty)=>items.length?`<ul class="cv-list">${items.map((item,i)=>row(`${path}.${i}`,item)).join('')}</ul>`:`<p class="muted">${empty}</p>`;
function defaultTemplates(values){
  const people=values.present.length?`<ul class="cv-people">${values.present.map((r,i)=>`<li><span>${bind(`present.${i}.name`)}</span><span class="cv-tag">${bind(`present.${i}.originLabel`)}</span></li>`).join('')}</ul>`:'<span class="muted">此刻没有其他人在场</span>';
  const inventory=list(values.inventory.items,'inventory.items',p=>`<li class="cv-line"><strong>${bind(`${p}.name`)}</strong><span>${bind(`${p}.quantity`)} ${bind(`${p}.unit`)}</span></li>`,'背包空着');
  const receipts=list(values.receipts.items,'receipts.items',p=>`<li><div class="cv-line"><strong>${bind(`${p}.name`)} × ${bind(`${p}.quantity`)}</strong><span>${bind(`${p}.amountLabel`)}</span></div><p class="muted">${bind(`${p}.timeLabel`)}</p></li>`,'尚无交易收据');
  // 使用原列表索引，不能把过滤后的序号当原公开绑定路径。
  const world=values.discovered.items.length?`<ul class="cv-list">${values.discovered.items.map((r,i)=>`<li class="cv-line"><strong>${bind(`discovered.items.${i}.name`)}</strong><span class="cv-tag">${bind(`discovered.items.${i}.kindLabel`)} · ${bind(`discovered.items.${i}.originLabel`)}</span></li>`).join('')}</ul>`:'<p class="muted">尚无发现记录</p>';
  return {hud:`<section class="cv" aria-label="当前状态"><div class="cv-head"><div><p class="place">${bind('location.name')}</p><p class="muted">${bind('time.label')}</p></div><div><p class="muted">余额</p><p class="number">${bind('money.label')}</p></div></div><div class="cv-row"><span class="cv-tag">${bind('mode.label')}</span>${people}</div>${values.mode.notice?`<p class="muted" role="note">${bind('mode.notice')}</p>`:''}</section>`,
    inline_card:`<section class="cv cv-change" aria-label="本轮真实变化"><ul>${values.changes.items.map((r,i)=>`<li><strong>${bind(`changes.items.${i}.label`)}</strong><span>${bind(`changes.items.${i}.text`)}</span></li>`).join('')}</ul></section>`,
    panel_stage:`<section class="cv" aria-label="世界与随身档案"><h2>世界与随身档案</h2><p class="muted">${bind('location.name')} · ${bind('time.label')}</p><div class="cv-grid"><section class="cv-group"><h3>随身物品</h3>${inventory}<details><summary>交易收据</summary>${receipts}</details></section><section class="cv-group"><h3>已发现的人与事物</h3>${world}</section></div></section>`};
}
function compile(html,css,values,publicFields=VISUAL_UI_PUBLIC_FIELDS){
  safeText(html);safeText(css);
  const result=compileDisplayTemplate({html,css,initialState:values});
  safeText(result.html);
  if(result.bindings.some(b=>!Object.hasOwn(publicFields,b.path[0]))||/\{\{[^}]+\}\}/.test(result.html))
    throw issue('VISUAL_UI_BINDING','只能绑定代码投影中的公开文本值');
  return result;
}
export function validateVisualUiOverrides(input={}, {deterministic=false,relations=false}={}){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>![...kinds,'append'].includes(k)))
    throw issue('VISUAL_UI_OVERRIDES','自定义界面须按三种表面与append声明');
  const check=(row,extra=[])=>{
    if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(k=>!['title','html','css','height',...extra].includes(k))||typeof row.html!=='string')
      throw issue('VISUAL_UI_OVERRIDES','自定义表面只接受静态HTML/CSS声明');
    if(row.title!==undefined&&(typeof row.title!=='string'||!row.title.trim()))throw issue('VISUAL_UI_OVERRIDES','标题须为非空文本');
    if(row.height!==undefined&&(!Number.isSafeInteger(row.height)||row.height<80||row.height>2048))throw issue('VISUAL_UI_OVERRIDES','高度须在80–2048px之间');
    compile(row.html,row.css??'',{},{...VISUAL_UI_PUBLIC_FIELDS,...(deterministic?{deterministic:['deterministic']}:{}),
      ...(relations?{relations:['relations']}:{})});safeText(row.title??'');
  };
  for(const kind of kinds)if(input[kind]!==undefined)check(input[kind]);
  if(input.append!==undefined&&!Array.isArray(input.append))throw issue('VISUAL_UI_OVERRIDES','append须为表面数组');
  const ids=new Set(['cooperative-hud','cooperative-inline','cooperative-panel']);
  for(const row of input.append??[]){check(row,['id','kind']);
    if(typeof row.id!=='string'||!row.id.trim()||ids.has(row.id)||!kinds.includes(row.kind)||!row.title)
      throw issue('VISUAL_UI_OVERRIDES','追加表面须有唯一ID、合法挂载面和标题');
    safeText(row.id);ids.add(row.id);
  }
  return input;
}
export function projectVisualUi({work,state,previousState,scope,revision,reasoningMode='standard'}={}){
  memoryV2ScopeKey(scope);
  if(scope.runtimeId!=='cooperative-rp-runtime'||scope.workId!==work?.id||!Number.isSafeInteger(revision)||revision<0)
    throw issue('VISUAL_UI_SCOPE','公开快照须绑定作品、底座与真实revision');
  assertState(work,state);if(previousState)assertState(work,previousState);
  const values=publicValues(work,state,reasoningMode),before=previousState&&publicValues(work,previousState,reasoningMode);
  const relationsEnabled=hasRelations(work);
  if(relationsEnabled)values.relations=projectRelations(work,state.relations);
  const deterministicEnabled=!!work.gauges?.length;
  if(deterministicEnabled){
    const projected=projectDeterministicState(work,state.deterministic);
    values.deterministic={
      gauges:projected.gauges.map(({id,label,min,max,value})=>({id:safeText(id),label:safeText(label),min,max,value,
        ratio:(value-min)/(max-min),valueLabel:`${value} / ${max}`})),
      derived:projected.derived.map(row=>({id:safeText(row.id),label:safeText(row.label),value:safeText(row.value)})),
      flags:projected.flags.filter(row=>row.value).map(row=>({id:safeText(row.id),label:safeText(row.label)}))};
  }
  values.changes={turn:state.turns,items:changes(work,state,previousState,values,before)};
  values.inventoryText=values.inventory.items.map(r=>`${r.name} × ${r.quantity} ${r.unit}`).join('\n')||'背包空着';
  values.receiptsText=values.receipts.items.map(r=>`${r.timeLabel} · ${r.name} × ${r.quantity} · ${r.amountLabel}`).join('\n')||'尚无交易收据';
  values.discoveredText=values.discovered.items.map(r=>`${r.name} · ${r.originLabel}`).join('\n')||'尚无发现记录';
  values.presentText=values.present.map(r=>`${r.name} · ${r.originLabel}`).join('、')||'此刻没有其他人在场';
  values.changesText=values.changes.items.map(r=>`${r.label}：${r.text}`).join('\n');
  const snapshot=freeze({scope:safeJson(scope,true),revision,values:safeJson(values,true)});
  const overrides=validateVisualUiOverrides(work.visualUiOverrides??{},{deterministic:deterministicEnabled,relations:relationsEnabled}),templates=defaultTemplates(snapshot.values),bindings={},surfaces=[];
  const publicFields=deterministicEnabled||relationsEnabled?freeze({...VISUAL_UI_PUBLIC_FIELDS,
    ...(deterministicEnabled?{deterministic:['deterministic']}:{}),...(relationsEnabled?{relations:['relations']}:{})}):VISUAL_UI_PUBLIC_FIELDS;
  const deterministicHud=deterministicEnabled?`<section class="cv" aria-label="${safeText('作品状态')}">${snapshot.values.deterministic.gauges.map((row,i)=>
    `<div class="cv-group"><div class="cv-line"><strong>${bind(`deterministic.gauges.${i}.label`)}</strong><span>${bind(`deterministic.gauges.${i}.valueLabel`)}</span></div><div class="cv-meter" role="img" aria-label="${`${row.label}：${row.valueLabel}`.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}"><span style="width:${row.ratio*100}%"></span></div></div>`).join('')}
    <div class="cv-row">${snapshot.values.deterministic.derived.map((row,i)=>`<span class="cv-tag">${bind(`deterministic.derived.${i}.label`)} · ${bind(`deterministic.derived.${i}.value`)}</span>`).join('')}${snapshot.values.deterministic.flags.map((row,i)=>`<span class="cv-tag">${bind(`deterministic.flags.${i}.label`)}</span>`).join('')}</div></section>`:'';
  const add=(kind,row,id,title)=>{
    if(kind==='inline_card'&&!snapshot.values.changes.items.length)return;
    const extra=kind==='hud'&&id==='cooperative-hud'?deterministicHud:'';
    const notices=kind==='hud'&&id==='cooperative-hud'?publicationNotices(work,state.publicationAudit??[],{runtimeId:'living-world'}):[];
    const escaped=text=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    const notice=notices.length?`<small class="muted" role="status">${notices.map(escaped).join('；')}</small>`:'';
    const rendered=compile((row.html??templates[kind])+extra+notice,(row.css??DEFAULT_VISUAL_UI_CSS)+(extra?'\n.cv-meter{width:100%;height:12px;margin:8px 0 16px;border-radius:6px;background:var(--cu-soft,#edf3fb);overflow:hidden}.cv-meter span{display:block;height:100%;background:var(--cu-accent,#2b7de9)}':''),snapshot.values,publicFields);
    surfaces.push({id,kind,title:safeText(row.title??title),html:rendered.html,css:rendered.css,actions:[],height:row.height??(kind==='hud'?180+(snapshot.values.mode.notice?72:0)+(extra?72*snapshot.values.deterministic.gauges.length+48:0):kind==='inline_card'?160:520)});
    bindings[id]=rendered.bindings;
  };
  for(const [kind,id,title] of [['hud','cooperative-hud','当前状态'],['inline_card','cooperative-inline','本轮变化'],['panel_stage','cooperative-panel','世界与档案']])add(kind,overrides[kind]??{},id,title);
  for(const row of overrides.append??[])add(row.kind,row,row.id,row.title);
  return freeze({snapshot,surfaces,bindings,subscriptionFrame:{revision,state:snapshot.values},publicFields});
}
export function applyVisualUiBindings(doc,snapshot,bindings){
  for(const binding of bindings){
    let value=snapshot.values;
    for(const key of binding.path)value=value&&typeof value==='object'&&Object.hasOwn(value,key)?value[key]:undefined;
    const text=value==null?'—':typeof value==='object'?JSON.stringify(value):String(value);
    if(!/^binding-\d+$/.test(binding.marker))throw issue('VISUAL_UI_BINDING','绑定标识无效');
    for(const node of doc.querySelectorAll(`[data-card-state="${binding.marker}"]`))node.textContent=text;
  }
}
