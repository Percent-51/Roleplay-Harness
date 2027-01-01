import { authorJournal, revisionOf } from './author-operation-journal.mjs';
import { readQuarantinedMaterial } from '../publication-guard/quarantined-reader.mjs';
import { isDeepStrictEqual } from 'node:util';
import { managementView } from './memory-management.mjs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readdir } from 'node:fs/promises';
import { createAtomicJsonFile, fields, hostError, object, required } from './batch1-02-host-support.mjs';
import { createAuthorMemory } from '../dsh-harness/author-memory.mjs';
import { auditWorkshopSource } from '../dsh-harness/workshop-health.mjs';
import { createWorkshopProjects } from './rph-0.2-workshop-host.mjs';
import { createAuthorGoals } from '../dsh-harness/author-goals.mjs';
import { createCardWorkingCopy02, stFileIdentity } from './rph-0.2-card-working-copy.mjs';
import { withBoundFile } from './rph-0.2-real-host-files.mjs';
import { describeOriginalWorldbooks, createSourceDraft } from './workshop-card-source-model.mjs';
import { auditWorldbookHealth } from './rph-0.2-workshop-agent-tools.mjs';
import { compileLwWork } from '../cooperative-rp-runtime/work-package/schema.mjs';
import { normalizePack } from '../agent-tavern-runtime/pack.mjs';
import { parseCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { statusBarIssues } from './workshop-status-bar.mjs';

const ST = 'sillytavern', AT = 'agent-tavern', LW = 'cooperative-rp-runtime';
const unavailable = () => hostError('WORKSHOP_TRIAL_RUNTIME','此作品未提供可编辑的标准设定库');
const duplicate = () => hostError('AGENT_EXTRACT_DUPLICATE','该已审段已加入当前工作副本，请先核对已有条目');
const scopeOf = ({runtimeId,workId}) => {
  if (![ST,AT,LW].includes(runtimeId)) throw unavailable();
  return {runtimeId,workId:required(workId,'workId')};
};

export function auditWork(scope, {card,revision}) {
  const {runtimeId} = scope, data = card.data ?? card;
  const conflicts = [], deadReferences = [], missing = [], warnings = [];
  if (runtimeId === ST || runtimeId === AT) missing.push(...statusBarIssues(runtimeId,card));
  const budget = {constantEntries:0,constantCharacters:0};
  function inspect(rows, path) {
    const ids = new Set(), titles = new Map();
    for (const [index,row] of rows.entries()) {
      const id = row.id ?? row.uid ?? index, title = row.comment ?? row.title ?? row.name;
      const text = row.content ?? row.text, ref = {path,index,id};
      if (ids.has(String(id))) conflicts.push({...ref,code:'duplicate-id'});
      ids.add(String(id));
      if (!text?.trim?.()) missing.push({...ref,field:'text'});
      if (title && titles.has(title) && titles.get(title).text !== text)
        warnings.push({...ref,code:'same-title-different-text',other:titles.get(title).id,title});
      if (title) titles.set(title,{id,text});
      if (runtimeId !== ST && (runtimeId === LW ? row.mode === 'constant' : row.enabled !== false && row.constant)) {
        budget.constantEntries++;budget.constantCharacters += Array.from(text ?? '').length;
      }
    }
    for (const [index,row] of rows.entries()) {
      const references = runtimeId === LW ? row.links : row.relatedEntryIds ?? row.extensions?.rph_at?.relatedEntryIds;
      if (Array.isArray(references)) for (const target of references)
        if (!ids.has(String(target))) deadReferences.push({path,index,id:row.id ?? row.uid ?? index,target});
    }
  }
  if (runtimeId === ST) {
    for (const book of describeOriginalWorldbooks(card)) {
      if (book.error) missing.push({field:book.path.join('.'),reason:book.error});
      else inspect(book.entries,book.path.join('.'));
    }
    const report = auditWorldbookHealth(card);
    budget.constantEntries = report.constantEntries; budget.constantCharacters = report.constantCharacters;
    warnings.push(...report.warnings);
    for (const field of ['name','description','first_mes']) if (!data[field]?.trim?.()) missing.push({field});
  } else {
    if (runtimeId === LW) {
      inspect([...(card.rules ?? []),...(card.lore?.rules ?? []),...(card.lore?.entries ?? []),...(card.lore?.global ?? [])],'rules+lore.entries');
    } else {
      inspect(card.worldbook ?? [],'worldbook');
      if (!card.premise?.trim()) missing.push({field:'premise'});
    }
    if (!(runtimeId === LW ? card.world?.title : card.title)) missing.push({field:'title'});
    if (!card.openings?.length && !(runtimeId === LW && card.world?.opening)) missing.push({field:'openings'});
    if (!(runtimeId === LW ? card.characters?.fixed : card.characters)?.length) missing.push({field:'characters'});
    if (budget.constantEntries > 15) warnings.push({code:'constant-count-high',count:budget.constantEntries});
    if (budget.constantCharacters > 12000) warnings.push({code:'constant-characters-high',characters:budget.constantCharacters});
  }
  return {scope,revision,budget,conflicts,deadReferences,missing,warnings};
}

// Append only. Names in a book are not proof of character identity in the destination work.
export function extractCandidate(runtimeId, card, projectId, approved) {
  const rows = approved.facts.map((fact,i)=>{
    const source = {projectId,revision:approved.revision,...fact};
    const oldId = `novel-${projectId}-${approved.revision}-${i}`;
    const id = runtimeId === AT ? 'novel-' + revisionOf(['at-novel/v1',card.id,projectId,approved.revision,i]) : oldId;
    return {id,oldId,title:`${fact.viewers.join('、')} · 第${fact.line}行 · ${i+1}`,
      text:`[${fact.kind}] ${fact.text}`,keywords:fact.viewers,source};
  });
  return appendEntries(runtimeId,card,rows,'rphNovel',source=>source?.projectId===projectId && source.revision===approved.revision);
}

function appendEntries(runtimeId,card,rows,property,sameSegment) {
  const next = structuredClone(card);
  let path, additions;
  if (runtimeId === ST) {
    const books = describeOriginalWorldbooks(card);
    if (books.length !== 1 || books[0].error) throw hostError('AGENT_EXTRACT_BOOK','请先确定唯一的可编辑世界书');
    const book = books[0], seen = new Set(book.entries.map(row=>String(row.id ?? row.uid)));
    let id = 0;
    additions = rows.map(row=>{
      while (seen.has(String(id))) id++;
      return {id:id++,comment:row.title,content:row.text,keys:row.keywords,enabled:false,constant:false,
        extensions:{[property]:row.source}};
    });
    const entries = book.entries.concat(additions);
    path = book.path.join('.') + (book.wrapped ? '.entries' : '');
    if (book.entries.some(e=>sameSegment(e.extensions?.[property]))) throw duplicate();
    const draft = createSourceDraft(next);
    draft.replaceSection({path:book.path,value:book.wrapped ? {...book.value,entries} : entries});
    return {card:draft.snapshot().card,path,additions};
  }
  if (runtimeId === LW) {
    if (next.format !== 'lw-work/v1') throw unavailable();
    path = 'lore.entries';
    additions = rows.map(({id,title,text,keywords,source})=>({id,title,text,family:'fact',mode:'smart',triggers:{keywords},
      initialVisibility:{scope:'world_only'},discoverableBy:['locked'],shareable:{allowed:false},[property]:source}));
    next.lore ??= {};next.lore.entries ??= [];
    if (next.lore.entries.some(e=>sameSegment(e[property]))) throw duplicate();
    next.lore.entries.push(...additions);
    compileLwWork(next);
  } else if (runtimeId === AT) {
    // Legacy AT rematerializes active entries from the compatibility book. Keep disabled source rows there.
    const legacy = next.stCompatibility?.worldbook;
    path = legacy ? 'stCompatibility.worldbook.entries' : 'worldbook';
    additions = rows.map(({id,title,text,keywords,source})=>legacy
      ? {id,sourceId:id,sourceIdExplicit:true,comment:title,content:text,keys:keywords,secondary_keys:[],enabled:false,constant:false,extensions:{[property]:source}}
      : {id,title,text,keywords,knownBy:[],enabled:false,constant:false,[property]:source});
    const entries = legacy ? legacy.entries : (next.worldbook ??= []);
    if (entries.some(e=>sameSegment(e[property] ?? e.extensions?.[property]))) throw duplicate();
    if (property === 'rphNovel') {
      // Only the source object proves a prior extraction. Both generations
      // of IDs still occupy a slot even if the source was removed by hand.
      const reserved = new Set(rows.flatMap(row=>[row.id,row.oldId]));
      if (reserved.size !== rows.length * 2 || entries.some(entry=>reserved.has(entry.id) || legacy && reserved.has(entry.sourceId)))
        throw hostError('WORKSHOP_ENTRY_CONFLICT','世界书条目编号已被占用，请核对原稿与新增条目。');
    }
    entries.push(...additions);
    normalizePack(next);
  } else throw unavailable();
  return {card:next,path,additions};
}

export function createWorkshopSkills({root,novel,personalMemoryRpc,workshop,workshopCard,captureGoalBasis,matchGoalCommit,confirmApply,cardUpgradeRpc,proof,agentOwner}) {
  const {workspaceId,runAgentRound,approve,registerClose}=workshop.authorRuntime;
  const authorRoot=join(root,'author-goals',Buffer.from(workspaceId).toString('hex'));
  const access=scope=>{ fields(scope,['runtimeId','workId']); scopeOf(scope); proof('workshop',scope); };
  const nativeFile=scope=>/^author-[a-f0-9-]{36}$/.test(scope.workId)
    ? createAtomicJsonFile({file:join(authorRoot,scope.runtimeId,scope.workId+'.json')}) : null;
  async function nativeDraft(scope) {
    const draft = await nativeFile(scope)?.read();
    if (draft) delete draft.goalCommit;
    return draft;
  }
  workshop.authorRuntime.bindDraftSource(scope=>{ access(scope); return nativeDraft(scope); });
  async function listDrafts(input) {
    fields(input,['runtimeId']);
    const {runtimeId}=input;
    if (![ST,AT,LW].includes(runtimeId)) throw unavailable();
    proof('workshop',{runtimeId});
    let names;
    try { names=await readdir(join(authorRoot,runtimeId)); }
    catch (error) { if (error.code==='ENOENT') return {drafts:[]}; throw error; }
    const drafts=[];
    for (const name of names) if (/^author-[a-f0-9-]{36}\.json$/.test(name)) {
      const scope={runtimeId,workId:name.slice(0,-5)};
      const {card,revision}=await current(scope);
      drafts.push({scope,revision,title:card.data?.name??card.title??card.world?.title,draftOnly:true});
    }
    return {drafts};
  }
  async function createDraft(input) {
    fields(input,['runtimeId','title']);
    const {runtimeId}=input, title=required(input.title,'title'), workId='author-'+randomUUID();
    const scope={runtimeId,workId}; access(scope);
    const card=runtimeId===ST ? {spec:'chara_card_v2',spec_version:'2.0',data:{name:title,description:'',first_mes:'',character_book:{entries:[]},extensions:{}}}
      : runtimeId===AT ? {format:'agent-tavern-pack/v1',id:workId,title,version:'1.0.0',premise:'',characters:[],worldbook:[],chapters:[],openings:[],stateSchema:{}}
      : {format:'lw-work/v1',manifest:{id:workId,version:'1.0.0'},world:{title,premise:''},characters:{fixed:[]},lore:{locations:[],entries:[]},openings:[]};
    const value={scope,card,revision:0,draftOnly:true};
    return nativeFile(scope).change(()=>({value,result:value}));
  }
  const lwDrafts = createCardWorkingCopy02({persistenceRoot:root,storageDirectory:'lw-extract',
    async readSource({workId}) {
      if (!cardUpgradeRpc) throw unavailable();
      const {workPackage:card} = await cardUpgradeRpc.readLwWork({workId});
      if (card.format !== 'lw-work/v1') throw unavailable();
      return {card};
    }});
  const current = async scope => {
    access(scope);
    const draft=scope.runtimeId===LW && await nativeDraft(scope);
    if (draft) return draft;
    return scope.runtimeId === LW ? lwDrafts.read(scope) : workshopCard('workshopCardRead',{scope});
  };
  const projects = createWorkshopProjects({ root, workspaceId, access, current, cardUpgradeRpc, saveDraft });
  const save = (scope,source,card,commit) => {
    const options = commit && { goalCommit: { workspaceId, ...commit }, beforeCard: source.card,
      async checkSource() {
        if (JSON.stringify((await captureBasis(scope))?.source) !== commit.source)
          throw hostError('AGENT_DRAFT_CHANGED','合入前作品来源已改变，请重新核对目标检查点');
      } };
    return saveWithProjectLock(scope,source,card,options);
  };
  function saveWithProjectLock(scope,source,card,options) {
    const write = () => saveDraft(scope,source,card,options);
    return scope.runtimeId === LW ? projects.lock(scope,write) : write();
  }
  async function saveDraft(scope,source,card,options) {
    access(scope);
    if (!object(card) || source.sourceChanged || scope.runtimeId===AT && (card.id!==source.card.id || card.version!==source.card.version)
      || scope.runtimeId===LW && card.manifest?.id!==source.card.manifest?.id) throw hostError('AGENT_DRAFT_CHANGED','草稿身份或来源已改变');
    if (source.authoring?.canEditManually===false) throw hostError('AGENT_AUTHORING_NOT_SUBMITTED','请先完成引导制卡');
    if (source.draftOnly && nativeFile(scope)) return nativeFile(scope).change(async previous=>{
      if (previous?.revision!==source.revision || options?.goalCommit && !isDeepStrictEqual(previous.card,options.beforeCard))
        throw hostError('WORKSHOP_COPY_STALE','草稿已改变');
      if (options?.verifyStateBasis) await options.verifyStateBasis();
      const value={...previous,revision:previous.revision+1,card};
      if (options?.goalCommit) value.goalCommit = { ...options.goalCommit, revision: value.revision };
      else delete value.goalCommit;
      return {value,result:{saved:true,draftOnly:true,revision:value.revision}};
    });
    if (scope.runtimeId!==LW) return workshopCard('workshopCardSave',{scope,card,expectedRevision:source.revision},options);
    compileLwWork(card);
    return {...await lwDrafts.save({scope,expectedRevision:source.revision,initialSource:source,snapshot:{card}},options),draftOnly:true};
  }
  async function matchApplied({ scope, commit, beforeCard, card }) {
    access(scope);
    const goalCommit = { workspaceId, ...commit };
    if (scope.runtimeId !== LW) return matchGoalCommit?.({ scope, goalCommit, beforeCard, card });
    const native = await nativeFile(scope)?.read();
    if (!native) return lwDrafts.matchGoalCommit({ scope, goalCommit, beforeCard, card });
    if (native.revision === commit.beforeRevision + 1 && isDeepStrictEqual(native.scope, scope) &&
        isDeepStrictEqual(native.goalCommit, { ...goalCommit, revision: native.revision }) && isDeepStrictEqual(native.card, card))
      return native.revision;
  }
  const ask=input=>{
    const requestId=input.requestId ?? randomUUID();
    return runAgentRound(requestId,()=>agentOwner().authorSkill({...input,requestId}));
  };
  function audit(scope,source,minimums,previous) {
    const {card}=source, runtime=scope.runtimeId, data=card.data??card;
    if (previous && (card.format!==previous.format || runtime===LW && card.manifest?.id!==previous.manifest?.id
      || runtime===AT && (card.id!==previous.id || card.version!==previous.version))) throw hostError('GOAL_IDENTITY','不得修改作品身份');
    const report=auditWork(scope,source);
    const counts=runtime===ST ? {characters:data.description?1:0,entries:describeOriginalWorldbooks(card).reduce((n,b)=>n+(b.entries?.length??0),0),
      openings:(data.first_mes?1:0)+(data.alternate_greetings?.length??0)} : {
      characters:(runtime===LW?card.characters?.fixed:card.characters)?.length??0,
      entries:runtime===LW?(card.lore?.entries?.length??0)+(card.lore?.global?.length??0):card.worldbook?.length??0,
      openings:card.openings?.length || (card.world?.opening?1:0)};
    for (const [field,count] of Object.entries(counts)) if (count<minimums[field]) report.missing.push({field,count,required:minimums[field]});
    try {
      if (runtime===ST) parseCleanRoomCard(card);
      if (runtime===AT) normalizePack(card);
      if (runtime===LW) {
        compileLwWork(card);
        for (const opening of card.openings?.slice(1)??[]) compileLwWork(card,{openingId:opening.id});
      }
    } catch (error) { report.missing.push({field:'schema',code:error.code??'INVALID_CARD',reason:error.message}); }
    return {...report,counts};
  }
  async function trial({scope,source,prompts,modelSelection,verifySavedTrial,checkDraft}) {
    if (!source.goalId && scope.runtimeId!==LW && (!nativeFile(scope) || source.revision>0)) return ask({scope,modelSelection,trial:{prompts,expectedRevision:source.revision,
      expectedSourceRevision:source.sourceRevision,verifySavedTrial}});
    const rounds=[];
    for (const prompt of prompts) {
      const row=await ask({scope,modelSelection,phase:'play-probe',...(checkDraft && {checkDraft}),
        instruction:'隔离模拟一轮玩家行动。检查开场、变量变化、世界书触发和首轮输出标记，不能声称浏览器实测。只返回 JSON {reply:string,variables:object,triggeredIds:string[],issues:[{kind:string,detail:string}]}。',
        data:{card:source.card,rounds,prompt}});
      if (typeof row.reply!=='string'||!object(row.variables)||!Array.isArray(row.triggeredIds)||!Array.isArray(row.issues)
        ||row.issues.some(issue=>typeof issue?.kind!=='string'||typeof issue.detail!=='string')) throw hostError('PLAY_PROBE_INVALID','探针缺少结果');
      rounds.push({...row,round:rounds.length+1,prompt});
    }
    return {isolated:true,engine:scope.runtimeId,mode:'model-probe',rounds};
  }
  async function captureBasis(scope) {
    access(scope);
    if (!captureGoalBasis || scope.runtimeId === LW) return;
    let seed;
    if (nativeFile(scope)) {
      try {
        seed = await withBoundFile(join(authorRoot,scope.runtimeId), scope.workId+'.json', async file =>
          stFileIdentity(await file.stat({ bigint:true })));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return; // This ID alone does not prove an author seed exists.
      }
    }
    return captureGoalBasis(scope,seed);
  }
  const {readAuthorContext,...goals}=createAuthorGoals({root:authorRoot,access,read:current,captureBasis,save,matchApplied,
    audit,ask,approve,confirmApply,trial,registerClose});
  async function research(input) {
    fields(input,['scope','query','maxResults','domainHint']);
    const {scope,...query}=input; await current(scope);
    return agentOwner().research(scope,query);
  }
  function proposeResearch(input) {
    fields(input,['sessionId','receiptId','indices']);
    const {receiptId}=input, receipt=agentOwner().researchReceipt(receiptId);
    const indices = Array.isArray(input.indices) ? [...input.indices] : [];
    const invalid = () => hostError('WEB_RECEIPT_INVALID','来源当前不可核，请重新选择有效来源');
    return agentOwner().stageExtraction(input.sessionId,async target=>{
      const scope=scopeOf(target);
      if (!receipt || !isDeepStrictEqual(receipt.scope,scope) || !indices.length || new Set(indices).size!==indices.length
        || indices.some(i=>!Number.isSafeInteger(i)||!receipt.citations[i])) throw invalid();
      function verifyReceipt() {
        const live = agentOwner().researchReceipt(receiptId);
        if (!live || !isDeepStrictEqual(live.scope,scope) || indices.some(i=>!isDeepStrictEqual(live.citations[i],receipt.citations[i])))
          throw invalid();
      }
      const targetDraft = await readAppendTarget(scope);
      const { source, verifyStateBasis } = targetDraft;
      if (verifyStateBasis) await verifyStateBasis();
      const rows=indices.map(i=>{
        const citation=structuredClone(receipt.citations[i]);
        return {id:`web-${receiptId}-${i}`,title:citation.title||citation.domain,text:`${citation.excerpt}\n来源：${citation.sourceUrl}`,
          keywords:[citation.query],source:citation};
      });
      const base=structuredClone(source.card);
      if (scope.runtimeId===ST&&!describeOriginalWorldbooks(base).length) (base.data??base).character_book={entries:[]};
      const {card,path,additions}=appendEntries(scope.runtimeId,base,rows,'rphResearch',old=>old && rows.some(r=>r.source.sourceUrl===old.sourceUrl));
      verifyReceipt();
      return {summary:`追加 ${rows.length} 条待审资料`,changes:[{id:path,value:additions}],revision:source.revision,async commit(){
        verifyReceipt();
        const saved = await targetDraft.append(card,verifyReceipt);
        return {status:'draft_applied',draftOnly:true,draftVersion:saved.revision};
      }};
    });
  }
  async function readAppendTarget(scope) {
    // A saved ST overlay can outlive its original. Bind the proposal to both
    // generations visible now, not to the origin stored on that old overlay.
    const basis = scope.runtimeId === ST && captureGoalBasis && !workshop.getDraftPort?.(scope)?.isNewCard
      ? await captureBasis(scope) : undefined;
    const verifyStateBasis = basis?.source?.origin !== undefined ? async () => {
      if (!isDeepStrictEqual(basis, await captureBasis(scope)))
        throw hostError('AGENT_DRAFT_CHANGED','作品来源或工作稿已改变，请重读后重新提案');
    } : undefined;
    const source = await current(scope);
    const expectedSourceRevision = scope.runtimeId === AT && !workshop.getDraftPort?.(scope)?.isNewCard
      ? source.sourceRevision : undefined;
    async function append(card,verifyMaterial) {
      const latest = await current(scope);
      if (latest.revision !== source.revision || latest.sourceChanged ||
          (expectedSourceRevision !== undefined && latest.sourceRevision !== expectedSourceRevision) ||
          !isDeepStrictEqual(latest.card,source.card))
        throw hostError('AGENT_DRAFT_CHANGED','作品已更改，请重读后重新提案');
      if (verifyStateBasis) await verifyStateBasis();
      // Material and target have independent owners. The existing save lock
      // must verify both; a material check never replaces registration checks.
      const beforeWrite = verifyStateBasis && verifyMaterial ? async () => {
        await verifyStateBasis();
        await verifyMaterial();
      } : verifyStateBasis ?? verifyMaterial;
      const binding = expectedSourceRevision !== undefined || beforeWrite
        ? { expectedSourceRevision, verifyStateBasis: beforeWrite } : undefined;
      return saveWithProjectLock(scope,latest,card,binding);
    }
    return { source, verifyStateBasis, append };
  }
  async function prepare(target,{projectId,expectedRevision}) {
    if (!novel) throw hostError('NOVEL_DISABLED','本机未启用小说选段');
    const scope = scopeOf(target);
    const targetDraft = await readAppendTarget(scope);
    const { source, verifyStateBasis } = targetDraft;
    if (source.authoring?.canEditManually === false) throw hostError('AGENT_AUTHORING_NOT_SUBMITTED','请先完成引导制卡');
    const approved = await novel.readApprovedSegment({projectId,expectedRevision});
    async function verifySegment() {
      const reviewed = await novel.readApprovedSegment({projectId,expectedRevision});
      if (!isDeepStrictEqual(reviewed,approved)) throw hostError('NOVEL_REVISION','已审段已变化，请重新核对追加内容');
    }
    if (verifyStateBasis) await verifyStateBasis();
    const {card,path,additions} = extractCandidate(scope.runtimeId,source.card,projectId,approved);
    return {revision:source.revision,summary:`追加 ${additions.length} 条已审设定（原文第 ${approved.startLine}–${approved.endLine} 行）`,
      changes:[{id:path,value:additions,comment:'只追加，不替换原条目'}],
      async commit() {
        await verifySegment();
        const saved = await targetDraft.append(card,verifySegment);
        return {status:'draft_applied',draftOnly:true,draftVersion:saved.revision,application:'请复核触发与可见范围，再决定是否采纳。'};
      }};
  }
  const memoryRoot = join(root,'author-memory',Buffer.from(workspaceId).toString('hex'));
  const memoryOptions = scope => ({ root:memoryRoot, workId:`${scope.runtimeId}:${scope.workId}`, tokenBudget:768 });
  async function readDraft(scope) {
    const {card,revision}=await current(scope);
    access(scope);
    if (!object(card) || revision === undefined) throw unavailable();
    return {runtimeId:scope.runtimeId,card,revision};
  }
  const skills = {
    ...projects.methods,
    ...(personalMemoryRpc && { memory(input) {
      access(input.scope);
      return managementView('list', input, input.scope, personalMemoryRpc, skills);
    } }),
    async authorMemory(input) {
      fields(input,['scope','action','params']);
      const {scope,action,params}=input;
      if (!['list','get','pending','propose','decide'].includes(action) || !object(params))
        throw hostError('AUTHOR_MEMORY_INPUT','请指定记忆操作与参数');
      if (action==='pending' || action==='get') fields(params,action==='get'?['scope','id']:['scope']);
      if (action==='get') required(params.id,'id');
      await readDraft(scope);
      return createAuthorMemory(memoryOptions(scope))[action](params);
    },
    async auditWorkshopHealth(input) {
      fields(input,['scope']);
      return auditWorkshopSource(await readDraft(input.scope));
    },
    ...goals,createDraft,listDrafts,research,proposeResearch,
    goal: input => input.scope ? goals.goal(input) : workshop.invoke('runAutoDraft',input),
    goalStatus: input => input.scope ? goals.goalStatus(input) : workshop.invoke('readOpeningGuide',input),
    cancelGoal: input => input.scope ? goals.cancelGoal(input) : workshop.invoke('cancelAutoDraft',input),
    workshopCardReadWorldbookPage(input) { access(input.scope); return workshopCard('workshopCardReadWorldbookPage',input); },
    workshopCardPatch(input) { access(input.scope); return workshopCard('workshopCardPatch',input); },
    readCard(input) { fields(input,['scope']);return current(input.scope); },
    async adoptLwDraft(input, childOperationId) {
      fields(input,['scope','expectedRevision','confirmed']);
      const {scope,expectedRevision}=input;
      access(scope);
      if (scope.runtimeId!==LW || !nativeFile(scope) || !cardUpgradeRpc?.saveLwWork) throw unavailable();
      if (input.confirmed!==true) throw hostError('AGENT_APPROVAL_REQUIRED','请确认将草稿另建为正式作品');
      const draft=await nativeFile(scope).read();
      if (!draft?.draftOnly || draft.revision!==expectedRevision || draft.card.manifest.id!==scope.workId)
        throw hostError('WORKSHOP_COPY_STALE','草稿已变化，请重新读取');
      const workPackage=structuredClone(draft.card);
      workPackage.manifest.id='lw-'+randomUUID();
      compileLwWork(workPackage);
      for (const opening of workPackage.openings?.slice(1)??[]) compileLwWork(workPackage,{openingId:opening.id});
      const receipt=await cardUpgradeRpc.saveLwWork({workPackage, ...(childOperationId && {operationId:childOperationId})});
      return {...receipt,sourceRevision:expectedRevision};
    },
    async saveCard(input) {
      access(input.scope);
      if (input.scope.runtimeId!==LW) return workshopCard('workshopCardSave',input);
      fields(input,['scope','card','expectedRevision']);
      const source=await current(input.scope);
      if (input.expectedRevision!==source.revision) throw hostError('WORKSHOP_COPY_STALE','草稿已变化');
      return save(input.scope,source,input.card);
    },
    async audit(input) { fields(input,['scope']);return auditWork(input.scope,await current(input.scope)); },
    proposeExtract(input) {
      fields(input,['sessionId','projectId','expectedRevision']);
      return agentOwner().stageExtraction(input.sessionId,scope=>prepare(scope,input));
    },
  };
  // The assembly passes this existing scoped reader to the Agent; do not expose a new unrestricted RPC.
  skills.audit.readAuthorContext=readAuthorContext;
  skills.audit.bindAuthor = scope => {
    access(scope);
    return { authorMemory:memoryOptions(scope), read:()=>readDraft(scope) };
  };
  for (const name of ['novelImport','novelRead','novelPreview','novelExtract','novelConfirm','novelReject']) {
    skills[name] = input => {
      if (!novel) throw hostError('NOVEL_DISABLED','本机未启用小说选段');
      return novel.invoke(name,input);
    };
  }
  skills.readMaterial = async input => {
    fields(input, ['scope','kind','text']);
    await current(input.scope);
    return readQuarantinedMaterial({ sourceId: randomUUID(), kind: input.kind, text: input.text });
  };
  const journalFor = scope => {
    access(scope);
    const key = revisionOf([scope.runtimeId,scope.workId]);
    return authorJournal(join(authorRoot,'receipts',key), async intent => {
      if (intent.method === 'adoptLwDraft') {
        if (!intent.childOperationId) return;
        const child = await cardUpgradeRpc.readOperation({ operationId:intent.childOperationId });
        if (child.state === 'completed') return { ...child, operationId:intent.operationId, sourceRevision:intent.expectedRevision };
        return;
      }
      const value = intent.method === 'saveCard' ? await current(scope) : await (intent.method === 'saveSource'
        ? skills.readSource({scope,expectedDraftRevision:intent.expectedDraftRevision,name:intent.name})
        : skills.readConfig({scope,expectedDraftRevision:intent.expectedDraftRevision}));
      if (!intent.content || value.revision === intent.expectedRevision || revisionOf(value.card ?? value.text) !== intent.content) return;
      return { operationId:intent.operationId, state:'completed', revision:value.revision, saved:true, recovered:true };
    });
  };
  skills.readOperation = input => {
    fields(input,['scope','operationId']);
    return journalFor(input.scope).read(input.operationId);
  };
  for (const method of ['saveCard','saveSource','patchConfig','adoptLwDraft']) {
    const perform = skills[method];
    skills[method] = input => {
      if (input.operationId === undefined) return perform(input);
      const { operationId, ...args } = input;
      const childOperationId = method === 'adoptLwDraft' ? randomUUID() : undefined;
      return journalFor(input.scope).run(method, { ...args, operationId }, () => ({
        target: { workId:args.scope.workId, childOperationId, expectedRevision:args.expectedRevision,
          expectedDraftRevision:args.expectedDraftRevision, name:args.name,
          ...(method === 'saveCard' && args.card && { content:revisionOf(args.card) }),
          ...(method === 'saveSource' && typeof args.text === 'string' && { content:revisionOf(args.text) }) },
        async write() {
          try { return await perform(args, childOperationId); }
          catch (error) {
            if (['WORKSHOP_FILE_CONFLICT','WORKSHOP_COPY_STALE','AGENT_APPROVAL_REQUIRED'].includes(error.code)) error.beforeWrite = true;
            throw error;
          }
        },
      }));
    };
  }
  return Object.freeze(skills);
}
