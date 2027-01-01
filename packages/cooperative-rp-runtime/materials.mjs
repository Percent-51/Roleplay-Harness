import { buildAccessIndex, canReadSource } from '../rp-memory-reference/observer-view.mjs';
import { copy, fail, ids, keys, text } from './protocol.mjs';
import { RETRIEVAL_PROFILE, searchHistory } from './material-retrieval.mjs';
import { initialResources } from './resource-purchases.mjs';
import { initialSceneDanger } from './scene-danger.mjs';
import { encounterDossierView, encounterContactRoleContext } from './encounters.mjs';
import { initialInformationAccess, lookupOnlyFactIds } from './information-access.mjs';
import { isScenePerson } from './scene-generation.mjs';

export const HOST_PRIOR_ACTOR_SNAPSHOT_RULE='lastPhysicalSnapshot 是早先的站位或活动，按 sourceId 和 at 使用。观察入账时点不证明活动到点仍在继续；不凭旧站位、同一地点或未收到报告判断眼下能否接触、已经回来或尚未回来。新观察或实际送达按原文处理。';

// 本域只保存有来源的作品/本实例材料；读取授权复用既有 observer-view，不另建记忆数据库。
export function initialState(work) {
  const records = work.facts.map(fact => ({
    id: `fact:${fact.id}`, kind: 'setting', text: fact.text, entityIds: copy(fact.entityIds),
    sourceIds: [], knownBy: copy(fact.knownBy), public: fact.visibility === 'public',
    readerVisible: fact.readerVisible, version: 0, time: work.initial.time,
    ...(fact.temporalScope ? {temporalScope:fact.temporalScope} : {}),
  }));
  records.push({ id: 'scene:initial', kind: 'event', text: work.initial.summary,
    entityIds: [...new Set([work.initial.locationId,work.play.playerEntityId,...work.initial.present,...(work.initial.visibleEntityIds??[])])], sourceIds: [],
    knownBy: [work.play.playerEntityId, ...work.initial.present], public: false,
    readerVisible: true, version: 0, time: work.initial.time });
  for (const actor of work.characters) {
    records.push({ id: `state:${actor.id}:0`, kind: 'state',
      text: `${work.entities.find(e => e.id === actor.id).name}：${actor.initialState.condition}；位置 ${actor.initialState.locationId??'未确定'}`,
      entityIds: actor.initialState.locationId===null?[actor.id]:[actor.id, actor.initialState.locationId], sourceIds: [], knownBy: [actor.id],
      public: false, readerVisible: false, version: 0, time: work.initial.time });
    for (const belief of actor.initialBeliefs??[]) records.push({id:`belief:${actor.id}:${belief.id}`,kind:'belief',
      holderId:actor.id,text:belief.text,stance:belief.stance,entityIds:copy(belief.entityIds),
      sourceIds:belief.sourceFactIds.map(id=>`fact:${id}`),knownBy:[actor.id],public:false,readerVisible:false,
      version:0,time:work.initial.time});
  }
  return { formatVersion: 1, work: copy(work), time: work.initial.time,
    present: copy(work.initial.present), locationId: work.initial.locationId,
    actors: { [work.play.playerEntityId]: {locationId:work.initial.locationId,condition:'玩家刚进入初始局面，尚未作新承诺'},
      ...Object.fromEntries(work.characters.map(actor => [actor.id, { ...copy(actor.initialState), goals: copy(actor.goals) }])) },
    entities: Object.fromEntries(work.entities.filter(entity=>entity.kind!=='person').map(entity=>[entity.id,{condition:'unknown'}])),
    records, acquisitions: [], completedSchedules: [], turns: 0,
    ...(work.movement?.offscreenJourneys ? {actorJourneys:[]} : {}),
    ...(work.worldNodes?{worldChanges:[]}:{}),
    ...(work.sceneDanger?{sceneDanger:initialSceneDanger()}:{}),
    ...(work.rebirth?{lifecycle:{cycle:1,settlements:[]}}:{}),
    ...(work.encounters?{encounterBook:[]}:{}),
    ...(work.informationAccess?{informationAccess:initialInformationAccess(work.informationAccess)}:{}),
    ...(work.resourcePurchases?{resources:initialResources(work)}:{}), };
}

export class Materials {
  #recordsById;
  #acquiredBySource;
  #characterProfiles;

  constructor(work, saved, input, prefix, {retrievalProfile, observationBasis=false,hostCharacterCatalog=false,contextSlimming=false}={}) {
    if (retrievalProfile!==undefined && retrievalProfile!==RETRIEVAL_PROFILE)
      fail('RETRIEVAL_PROFILE_INVALID','未识别的资料检索方案');
    if(typeof hostCharacterCatalog!=='boolean')fail('HOST_CHARACTER_CATALOG_INVALID','主持人物目录开关须为布尔值');
    this.retrievalProfile = retrievalProfile;
    this.observationBasis = observationBasis;
    this.work = work;
    // 作者指令的只读投影；不进入实例records、阅知或历史检索。
    this.#characterProfiles=new Map(hostCharacterCatalog?work.characters.filter(actor=>
      !saved.encounterBook?.some(row=>row.id===actor.id)&&!isScenePerson(saved,actor.id)).map(actor=>{
      const id=`character:${actor.id}:profile`;
      return [id,{id,kind:'character_profile',text:actor.profile,entityIds:[actor.id],sourceIds:[],
        knownBy:[],public:false,readerVisible:false,version:0,time:work.initial.time,
        workSource:{workId:work.id,workVersion:work.version,characterId:actor.id}}];
    }):[]);
    // compact 工作面的准确 guide ID 沿同一个 query 读取，作者规则不授人物知情。
    if(contextSlimming)this.#characterProfiles.set('work:guide',{id:'work:guide',kind:'work_guide',
      text:JSON.stringify({principles:work.principles,...(work.movement?{movement:work.movement}:{})}),
      entityIds:[],sourceIds:[],knownBy:[],public:false,readerVisible:false,version:0,time:work.initial.time,
      workSource:{workId:work.id,workVersion:work.version}});
    this.lookupOnlyFacts = new Set([...lookupOnlyFactIds(work)].map(id=>`fact:${id}`));
    this.state = copy(saved);
    this.state.acquisitions ??= [];
    this.state.entities ??= Object.fromEntries(work.entities.filter(entity=>entity.kind!=='person').map(entity=>[entity.id,{condition:'unknown'}]));
    this.version = Math.max(0, ...this.state.records.map(record => record.version), ...this.state.acquisitions.map(row => row.version));
    this.prefix = prefix;
    this.sequence = 0;
    this.consumed = [];
    this.learned = [];
    this._rebuild();
    for (const speech of input.communications) {
      this.add({ kind: 'told', text: speech.text, entityIds: [work.play.playerEntityId], sourceIds: [],
        knownBy: [...new Set([work.play.playerEntityId, ...speech.recipients])], public: false,
        readerVisible: true, speakerId: work.play.playerEntityId });
    }
  }

  _rebuild() {
    const observations = [], tellings = [];
    this.#recordsById = new Map();
    this.#acquiredBySource = new Map();
    for (const record of this.state.records) {
      if (!this.#recordsById.has(record.id)) this.#recordsById.set(record.id, record);
      for (const observerId of record.knownBy) {
        const sourceRef = { sourceId: record.id };
        if (record.kind === 'told') tellings.push({ recipientId: observerId, tellerId: record.speakerId ?? 'world',
          statementSourceRef: sourceRef, tellingId: `${record.id}:${observerId}`, clock: record.time });
        else observations.push({ observerId, sourceRef, observationId: `${record.id}:${observerId}`, clock: record.time });
      }
    }
    for(const [id,record] of this.#characterProfiles)this.#recordsById.set(id,record);
    for (const row of this.state.acquisitions) {
      observations.push({observerId:row.actorId,sourceRef:{sourceId:row.sourceId},observationId:row.id,clock:row.time});
      let readers = this.#acquiredBySource.get(row.sourceId);
      if (!readers) this.#acquiredBySource.set(row.sourceId, readers = []);
      readers.push(row.actorId);
    }
    const beliefs=this.state.records.filter(row=>row.kind==='belief'&&!row.replacedBy).map(row=>({
      beliefId:row.id,holderId:row.holderId,objectSourceRef:{sourceId:row.id},basis:row.stance,clock:row.time,
      evidenceRefs:row.sourceIds.map(sourceId=>({sourceId}))}));
    this.access = buildAccessIndex({ observations, tellings, beliefs });
  }

  canRead(receiver, record, explicitQuery = false) {
    if(this.#characterProfiles.get(record.id)===record)return receiver.role==='host';
    if (receiver.role === 'host' || receiver.role === 'adjudicate') return true;
    if (receiver.role === 'narrate') return record.readerVisible === true;
    if (receiver.role === 'actor') return canReadSource(this.access, receiver.actorId, record.id) || (explicitQuery && record.public);
    fail('RECEIVER_INVALID', '未知资料接收者');
  }

  _item(receiver, record) {
    const sourceIds = record.sourceIds.filter(id => {
      const source = this.#recordsById.get(id);
      return source && this.canRead(receiver, source);
    });
    const basis=this.observationBasis ? this._observationBasis(receiver,record) : undefined;
    return { id: record.id, kind: record.kind, text: record.text, entityIds: copy(record.entityIds),
      sourceIds, version: record.version, time: record.time,
      ...(this.#characterProfiles.get(record.id)===record?{workSource:copy(record.workSource)}:{}),
      ...(basis ? {observationBasis:basis} : {}),
      ...(record.activityWindow ? { activityWindow:copy(record.activityWindow) } : {}),
      ...(record.temporalScope ? {temporalScope:record.temporalScope} : {}),
      ...(record.speakerId ? { speakerId: record.speakerId } : {}),
      ...(record.kind==='belief'?{holderId:record.holderId,stance:record.stance,truthStatus:'assertion',
        ...(record.replacedBy?{replacedBy:record.replacedBy}:{})}:{}),
      ...(['host', 'adjudicate'].includes(receiver.role) ? {
        access: { knownBy: [...new Set([...record.knownBy, ...(this.#acquiredBySource.get(record.id) ?? [])])], public: record.public, readerVisible: record.readerVisible }
      } : {}),
      ...(receiver.role === 'narrate' ? { playerKnowledge:(this.access.get(this.work.play.playerEntityId)?.get(record.id)?.knowledge??[]).map(row=>({kind:row.type,time:row.observedAt??row.toldAt??row.since})) } : {}),
      ...(receiver.role === 'actor' ? { knowledge:(this.access.get(receiver.actorId)?.get(record.id)?.knowledge??[]).map(row=>({kind:row.type,time:row.observedAt??row.toldAt??row.since})) } : {}) };
  }

  _observationBasis(receiver,record) {
    const [entityId]=record.entityIds;
    if(record.kind!=='state'||record.entityIds.length!==1||!Object.hasOwn(this.state.entities,entityId)||record.sourceIds.length<2)return;
    // publish first writes the state, then appends the actual linked observed event after explicit task sources.
    // An older read source, other effect from the same ruling, or internal marker is not the linked observation.
    const markerId=record.sourceIds[0], sourceId=record.sourceIds.at(-1);
    const infix=':material:', index=record.id.lastIndexOf(infix);
    if(index<1)return;
    const prefix=record.id.slice(0,index+infix.length);
    if(!markerId.startsWith(prefix)||!sourceId.startsWith(prefix))return;
    const source=this.#recordsById.get(sourceId);
    if(source?.kind!=='event'||source.version<=record.version||source.sourceIds[0]!==markerId||
      !source.entityIds.includes(entityId)||!this.canRead(receiver,source))return;
    return {sourceId,text:source.text,time:source.time,
      ...(source.activityWindow?{activityWindow:copy(source.activityWindow)}:{}),
      ...(['host','adjudicate'].includes(receiver.role)?{observerIds:copy(source.knownBy)}:{})};
  }

  #visibleRecords(receiver) {
    const background=receiver.role==='host'||receiver.role==='adjudicate';
    return this.state.records.filter(record => !(background&&this.lookupOnlyFacts.has(record.id)) && this.canRead(receiver, record));
  }

  visible(receiver) { return this.#visibleRecords(receiver).map(record => this._item(receiver, record)); }

  visibleSourceIds(receiver) { return this.#visibleRecords(receiver).map(record => record.id); }

  characterCatalog() {
    return this.work.characters.map(actor=>{
      if(isScenePerson(this.state,actor.id))return {id:actor.id};
      const profileSourceId=`character:${actor.id}:profile`;
      const {dossier,...character}=actor;
      return this.#characterProfiles.has(profileSourceId)?{id:actor.id,profileSourceId}:copy(character);
    });
  }

  narrativeEvidence() {
    // 只索引原有可读记录；台词的父来源与人物未采用尝试不沿此口公开。
    const result = { version: this.version, eventSourceIds: [], stateSourceIds: [], statementSourceIds: [], settingSourceIds: [] };
    const fields = { event: 'eventSourceIds', state: 'stateSourceIds', told: 'statementSourceIds', setting: 'settingSourceIds' };
    for (const record of this.state.records) {
      const field = fields[record.kind];
      if (field && this.canRead({ role: 'narrate' }, record)) result[field].push(record.id);
    }
    return result;
  }

  narrativeEntities() {
    const visibleIds = new Set([this.work.play.playerEntityId]);
    for (const record of this.state.records) if (this.canRead({ role: 'narrate' }, record)) {
      for (const id of record.entityIds) visibleIds.add(id);
      if (record.speakerId) visibleIds.add(record.speakerId);
    }
    return this.work.entities.filter(entity => visibleIds.has(entity.id))
      .map(({ id, name, kind }) => ({ id,
        name:this.state.encounterBook?.some(row=>row.id===id)||isScenePerson(this.state,id)?'现场接触过的人':name, kind }));
  }

  requireSources(receiver, sourceIds) {
    ids(sourceIds, 'sourceIds');
    const result = [];
    for (const id of sourceIds) {
      const record = this.#recordsById.get(id);
      if (!record || !this.canRead(receiver, record)) fail('SOURCE_UNAVAILABLE', '任务来源不可用');
      result.push(this._item(receiver, record));
    }
    return result;
  }

  validateQuery(receiver, request, issuedVersion = this.version) {
    const fields=['question','purpose','entityIds','sourceIds','version'];
    if(this.retrievalProfile===RETRIEVAL_PROFILE&&receiver.role==='actor')fields.push('scope');
    keys(request,fields,'query');
    if(Object.hasOwn(request,'scope')&&(request.scope!=='public'||Object.hasOwn(request,'sourceIds')||Object.hasOwn(request,'entityIds')))
      fail('MESSAGE_INVALID','query.scope 仅可用 public，与明确来源／实体查询分开');
    text(request.question, 'query.question');
    text(request.purpose, 'query.purpose');
    // 仅在宿主绑定人物的实际发包版本时允许：并发的其他人物私有查阅不改变本人工作面。
    if (request.version !== issuedVersion || issuedVersion !== this.version && !(
      receiver.role === 'actor' && issuedVersion < this.version &&
      !this.state.records.some(row => row.version > issuedVersion) &&
      !this.state.acquisitions.some(row => row.actorId === receiver.actorId && row.version > issuedVersion)
    )) fail('SOURCE_VERSION_STALE', '资料查询版本已过期');
    const entityIds = ids(request.entityIds ?? [], 'query.entityIds');
    const sourceIds = ids(request.sourceIds ?? [], 'query.sourceIds');
    return {entityIds,sourceIds};
  }

  query(receiver, request) {
    const {entityIds,sourceIds} = this.validateQuery(receiver,request);
    const publicLookup=request.scope==='public';
    if (this.retrievalProfile===RETRIEVAL_PROFILE&&!publicLookup&&!sourceIds.length&&!entityIds.length) {
      const records=this.state.records.filter(record=>this.canRead(receiver,record));
      const catalog=receiver.role==='actor'?this.actorContext(receiver.actorId).entities:
        receiver.role==='narrate'?this.narrativeEntities():this.work.entities;
      const {items}=searchHistory({records,entities:catalog,question:request.question,project:record=>this._item(receiver,record)});
      this.consumed.push({receiver:copy(receiver),purpose:request.purpose,version:this.version,
        sourceIds:items.map(item=>item.id),retrievalProfile:RETRIEVAL_PROFILE});
      return {version:this.version,items,missing:[],retrievalProfile:RETRIEVAL_PROFILE,
        notice:'按相关性找回的可读原资料；以原时点、类型、说话者为准。不是当前状态或新知情，不足则沿原精确来源/实体查阅。'};
    }
    const candidates=sourceIds.length?[...this.state.records,...this.#characterProfiles.values()]:this.state.records;
    const authorized = candidates.filter(record => this.canRead(receiver, record, true) &&
      (!publicLookup || record.public === true && record.kind === 'setting'));
    const selected = authorized.filter(record => sourceIds.length ? sourceIds.includes(record.id)
      : entityIds.length ? record.entityIds.some(id => entityIds.includes(id))
        : record.text.includes(request.question));
    if (receiver.role === 'actor') {
      // 公共文档明确查询才形成本人已阅材料。仅给此人物加入来源关系，不扩大其他人的权限。
      const before = this.version;
      for (const record of selected) if (!canReadSource(this.access,receiver.actorId,record.id)) {
        const learned={id:`${this.prefix}:acquisition:${this.state.acquisitions.length+1}`,actorId:receiver.actorId,
          sourceId:record.id,version:++this.version,time:this.state.time};
        this.state.acquisitions.push(learned);
        this.learned.push(copy(learned));
      }
      if (this.version !== before) this._rebuild();
    }
    const items = selected.map(record => this._item(receiver, record));
    this.consumed.push({ receiver: copy(receiver), purpose: request.purpose, version: this.version, sourceIds: items.map(item => item.id) });
    return { version: this.version, items, missing: sourceIds.filter(id => !selected.some(record => record.id === id)).map(id => ({ id, unavailable: true })) };
  }

  add(value) {
    const record = { ...copy(value), id: `${this.prefix}:material:${++this.sequence}`,
      version: ++this.version, time: this.state.time };
    this.state.records.push(record);
    this._rebuild();
    return copy(record);
  }

  validateBeliefs(actorId,values) {
    if(!Array.isArray(values))fail('MESSAGE_INVALID','proposal.beliefs须为数组');
    const revised=new Set();
    for(const row of values){
      keys(row,['text','entityIds','sourceIds','stance','revisionOf'],'belief');text(row.text,'belief.text');
      ids(row.entityIds,'belief.entityIds');ids(row.sourceIds,'belief.sourceIds');
      if(!row.sourceIds.length||!['believe','doubt'].includes(row.stance))fail('BELIEF_INVALID','信念须有依据和明确判断');
      const receiver={role:'actor',actorId};
      this.requireSources(receiver,row.sourceIds);
      const known=new Set(this.actorContext(actorId).entities.map(entity=>entity.id));
      if(row.entityIds.some(id=>!known.has(id)))fail('ENTITY_INVALID','信念实体须是本人已识别实体');
      if(row.revisionOf!==undefined){
        const prior=this.#recordsById.get(row.revisionOf);
        if(!prior||prior.kind!=='belief'||prior.holderId!==actorId||prior.replacedBy||revised.has(prior.id))fail('BELIEF_INVALID','只能修订本人当前有效信念一次');
        revised.add(prior.id);
      }
    }
    return copy(values);
  }

  adoptBeliefs(actorId,values) {
    this.validateBeliefs(actorId,values);
    for(const row of values){
      const {revisionOf,...value}=row;
      const record=this.add({...value,kind:'belief',holderId:actorId,knownBy:[actorId],public:false,readerVisible:false});
      if(revisionOf)this.#recordsById.get(revisionOf).replacedBy=record.id;
    }
    this._rebuild();
  }

  actorContext(actorId) {
    const actor = this.work.characters.find(item => item.id === actorId);
    if (!actor) fail('ACTOR_INVALID', '人物不在当前作品中');
    const visible = this.visible({role:'actor',actorId});
    const locationId=this.state.actors[actorId].locationId;
    const knownIds = new Set([actorId,...(locationId===null?[]:[locationId]),...visible.flatMap(row=>row.entityIds)]);
    if(locationId!==null)for (const [id,state] of Object.entries(this.state.actors)) if((id===this.work.play.playerEntityId || this.state.present.includes(id)) && state.locationId===locationId) knownIds.add(id);
    const entities = this.work.entities.filter(entity=>knownIds.has(entity.id)).map(entity=>
      entity.id!==actorId&&(this.state.encounterBook?.some(row=>row.id===entity.id)||isScenePerson(this.state,entity.id))?{...entity,name:'现场接触过的人'}:copy(entity));
    const dossier=encounterDossierView(this.work,this.state,actorId);
    const roleContext=encounterContactRoleContext(this.work,this.state,actorId);
    return { id: actorId, name: this.work.entities.find(entity => entity.id === actorId).name,
      profile: roleContext?`${actor.profile}\n${roleContext}`:actor.profile,
      current: copy(this.state.actors[actorId]), ...(dossier?{dossier}:{}),
      entities, materials: visible, ...(this.state.resources?.actorCarried?.[actorId] ?
        { carriedSupplies: copy(this.state.resources.actorCarried[actorId]) } : {}) };
  }

  // Project evidence age for the host only. The original position ledger and observer access are untouched.
  projectPriorActorSnapshots(packet) {
    if(!packet.current)return false;
    const playerId=this.work.play.playerEntityId;
    const watched=new Map(Object.entries(packet.current).flatMap(([id,actor])=>
      id!==playerId&&actor.condition!==undefined?[[id,{actor,priorThrough:-Infinity}]]:[]));
    let projected=false;
    for(let i=this.state.records.length-1;i>=0&&watched.size;i--){
      const row=this.state.records[i];
      if(row.kind==='state'){
        const [id]=row.entityIds, candidate=watched.get(id);
        if(!candidate)continue;
        watched.delete(id);
        const {actor,priorThrough}=candidate;
        const opening=this.work.characters.find(character=>character.id===id)?.initialState;
        const exactOpening=opening&&row.id===`state:${id}:0`&&row.time===this.work.initial.time&&
          actor.locationId===opening.locationId&&actor.condition===opening.condition&&
          row.text===`${this.work.entities.find(entity=>entity.id===id).name}：${opening.condition}；位置 ${opening.locationId??'未确定'}`;
        if(row.time>priorThrough||!exactOpening&&
          row.text!==`${id}：${JSON.stringify({locationId:actor.locationId,condition:actor.condition})}`)continue;
        delete actor.condition;
        actor.lastPhysicalSnapshot={sourceId:row.id,at:row.time};
        projected=true;
      }else if(row.kind==='event'&&row.readerVisible&&row.knownBy.includes(playerId)&&row.entityIds.some(id=>watched.has(id))){
        // This is the sourceMarker → published effect link also used by state observation provenance.
        const infix=':material:', boundary=row.id.lastIndexOf(infix);
        if(boundary<1||!row.sourceIds[0]?.startsWith(row.id.slice(0,boundary+infix.length)))continue;
        const marker=this.#recordsById.get(row.sourceIds[0]);
        if(marker?.kind!=='event'||marker.readerVisible||marker.entityIds.length||marker.knownBy.length||marker.version>=row.version)continue;
        // A snapshot must be no later than the supported start and strictly earlier than the end.
        const priorThrough=Math.min(row.activityWindow?.startTime??marker.time,(row.activityWindow?.endTime??row.time)-1);
        for(const id of row.entityIds){
          const candidate=watched.get(id);
          if(candidate)candidate.priorThrough=Math.max(candidate.priorThrough,priorThrough);
        }
      }
    }
    return projected;
  }

  // Apply only to the copied model packet. The opening remains an exact readable source.
  projectOpeningActorSnapshots(receiver, packet) {
    if(this.state.time-this.work.initial.time<24*60)return;
    const current=receiver.role==='host'?packet.current:
      receiver.role==='actor'&&!packet.deliveredReply?{[receiver.actorId]:packet.actor?.current}:undefined;
    if(!current)return;
    const candidates=new Map(this.work.characters.flatMap(({id,initialState})=>{
      const actor=current[id];
      return actor?.condition===initialState.condition&&actor.locationId===initialState.locationId&&
        !this.state.actorJourneys?.some(trip=>trip.actorId===id)?[[id,actor]]:[];
    }));
    for(let i=this.state.records.length-1;i>=0&&candidates.size;i--){
      const record=this.state.records[i];
      if(record.kind!=='state')continue;
      const [id]=record.entityIds, actor=candidates.get(id);
      if(!actor)continue;
      const opening=record.id===`state:${id}:0`&&record.time===this.work.initial.time;
      if(!opening&&record.entityIds.length!==1)continue;
      candidates.delete(id);
      if(!opening||!this.canRead(receiver,record))continue;
      delete actor.condition;
      actor.openingSnapshot={sourceId:record.id,at:record.time};
    }
  }

  complete() { return copy({ ...this.state, turns: this.state.turns + 1 }); }
}
