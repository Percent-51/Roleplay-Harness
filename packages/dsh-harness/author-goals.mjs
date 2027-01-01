import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createGoalStore } from './goal-store.mjs';
import { createPlanStore } from './plan-store.mjs';
import { createTodoStore } from './todo-store.mjs';
import { createInteractionStore } from './interaction-store.mjs';
import { runRalphLoop } from './ralph-loop.mjs';
import { isLlmRequestFailure, lostUsageReceipt, unresolvedModelCall } from './llm-retry.mjs';
import { createBackgroundJobManager } from './background-jobs.mjs';
import { createScopeJsonStore } from './vendor/scope-json-store.mjs';
import { fields, hostError, required, object } from '../desktop-product/batch1-02-host-support.mjs';
import { revisionOf } from '../desktop-product/author-operation-journal.mjs';
import { buildStatusBar } from '../desktop-product/workshop-status-bar.mjs';

const fail = (code, message) => { throw hostError(code, message); };
const bad = () => fail('GOAL_RESPONSE_INVALID', '模型没有按约定返回有效阶段、证据或修改');
const text = value => typeof value === 'string' && value.trim();
const budget = (n = 64) => {
  if (n !== 'until-complete' && (!Number.isSafeInteger(n) || n < 1)) fail('AGENT_GOAL_LIMIT', 'maxSteps 须为正整数或 until-complete');
  return n;
};
const put = (file, value) => file.change(() => ({value,result:value}));
const final = status => ['completed','cancelled'].includes(status);
const recoveryRequired = 'GOAL_RECOVERY_REQUIRED';
const unresolvedCodes = ['AGENT_USAGE_RECORD_FAILED','REQUEST_OUTCOME_UNKNOWN'];
function unresolvedReason(error) {
  if (unresolvedCodes.includes(error?.code)) return error.code;
  if (unresolvedModelCall(error)) return lostUsageReceipt(error) ? 'AGENT_USAGE_RECORD_FAILED' : 'REQUEST_OUTCOME_UNKNOWN';
}
const gates = ['characters','entries','openings'];
const statusGuide = '仅当作者要求简洁单正则状态栏时，在 changes 同级另给 statusBar:{labels:["地点","时间","体力","好感"],tone:"jade"或"ink"}，可按作品润色四个标签。宿主会同时生成输出协议和显示规则，不在 changes 内重复写，单独改状态栏时 changes 为 []。';
const formatGuide = {
  'sillytavern':'ST 若卡有 data，changes 和 coveredBy 的卡内字段路径均从 data 开始，如 ["data","character_book","entries",0,"content"]。常驻条目须 enabled、constant 同为 true，审计计数是现状而非上限。保留已有 description 中宿主管理的状态栏说明原文。',
  'agent-tavern':'AT 需要 premise，characters:[{id,name,profile}]，chapters:[{id,title,outline,beats:[{id,title,outline}]}]，openings 为字符串数组，worldbook:[{id,title,text,keywords,knownBy}]。',
  'cooperative-rp-runtime':'LW 需要 world.title/premise，characters.fixed:[{id,name,core:{identity}}]，lore.locations:[{id,name}]，lore.entries:[{id,title,text,family:"fact",mode:"smart",triggers:{keywords:[]}}]，openings:[{id,locationId,present:[人物id],summary}]。所有地点、人物、links 必须真实存在。',
};

// Stop editing immediately, but keep the receipt of the exact interrupted call.
async function interruptible(signal,run,onStopped) {
  signal.throwIfAborted();
  const stopped = Promise.withResolvers();
  const abort = () => stopped.resolve(stopped);
  signal.addEventListener('abort',abort,{once:true});
  try {
    const call = Promise.resolve(run());
    const result = await Promise.race([call, stopped.promise]);
    if (result !== stopped) return result;
    onStopped(call.then(() => undefined, error => error));
    throw signal.reason;
  }
  finally { signal.removeEventListener('abort',abort); }
}

function recordUnresolved(state, requestId, error) {
  const reason = unresolvedReason(error);
  if (!reason) return;
  Object.assign(state, { requestId, unknown: true, lastError: text(error.code) || reason });
  if (state.status !== 'cancelled') Object.assign(state, { status: 'blocked', reason });
}

async function settleStoppedCall(file, stopped, error) {
  const changed = Symbol();
  try {
    await file.change(current => {
      if (current?.goalId !== stopped.goalId || current.proposalId !== stopped.proposalId ||
          current.pendingRequestId !== stopped.pendingRequestId || !['paused','cancelled'].includes(current.status)) throw changed;
      delete current.pendingRequestId;
      recordUnresolved(current, stopped.pendingRequestId, error);
      return { value: current };
    });
  } catch (failure) {
    // The durable pending marker still bars replay if the receipt cannot be saved.
    if (failure !== changed) console.warn('GOAL_RECEIPT_WRITE_FAILED', { requestId: stopped.pendingRequestId, code: failure?.code });
  }
}

// A patch can only address own JSON members, never the prototype or the host filesystem.
function patch(card, changes) {
  if (!Array.isArray(changes)) bad();
  const next = structuredClone(card);
  for (const change of changes) {
    fields(change,['path','value'],'GOAL_RESPONSE_INVALID');
    const {path,value} = change;
    if (!Array.isArray(path) || !path.length || !Object.hasOwn(change,'value')) bad();
    let node = next;
    for (const [i,key] of path.entries()) {
      if (Array.isArray(node) ? !Number.isSafeInteger(key) || key < 0 || key > node.length
        : !object(node) || !text(key) || ['__proto__','prototype','constructor'].includes(key)) bad();
      if (i === path.length-1) node[key] = value;
      else if (Object.hasOwn(node,key)) node = node[key];
      else bad();
    }
  }
  return next;
}

function readTextAt(card, path) {
  let value = card;
  for (const key of path) {
    if (Array.isArray(value) ? !Number.isSafeInteger(key) : !object(value) || !text(key)) return;
    if (!Object.hasOwn(value,key)) return;
    value = value[key];
  }
  if (typeof value === 'string') return value;
}

function coveredByCheckpoint(original,card,proof) {
  if (!Array.isArray(proof?.path) || !proof.path.length || !text(proof.excerpt)) return false;
  const {path,excerpt}=proof;
  return readTextAt(card,path)?.includes(excerpt) && !readTextAt(original,path)?.includes(excerpt);
}

function checkGoalDraft(source, state, original) {
  if (source.sourceChanged || source.revision !== state.sourceRevision || !isDeepStrictEqual(source.card, original))
    fail('AGENT_DRAFT_CHANGED','草稿已变化，请先核对目标检查点');
}

async function exists(file) {
  try { await stat(file.path); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

function completedState(state, evidence) {
  const next = { ...state, status: 'completed', feedback: evidence, errors: 0, proposalId: randomUUID() };
  delete next.lastError;
  return next;
}

export function createAuthorGoals({root,access,read,captureBasis,save,matchApplied,audit,ask,approve,confirmApply,trial,registerClose}) {
  const live = new Map(), admissions = new Set();
  let closing = false;
  const at = scope => {
    access(scope);
    const parts = Buffer.from(JSON.stringify([scope.runtimeId,scope.workId])).toString('hex').match(/.{1,100}/g);
    return join(root,...parts,'author');
  };
  const store = (scope,name) => createScopeJsonStore(join(at(scope),name+'.json'));
  const interactions = scope => createInteractionStore({root:at(scope)});
  async function brief(input) {
    fields(input,['scope']); const {scope}=input;
    const rows = await interactions(scope).list();
    return {constraints:rows.filter(r=>r.status==='answered').flatMap(r=>r.answers.map((a,i)=>({
      question:r.questions[i].question, choices:a.selected, custom:a.custom }))), pending:rows.filter(r=>r.status==='pending')};
  }
  async function grill(input) {
    fields(input,['scope','request','modelSelection']);
    const {scope,request,modelSelection} = input;
    const {card} = await read(scope);
    const {questions} = await ask({scope,modelSelection,phase:'grill',instruction:
      '根据作品与需求仅追问1–3个会改变设计的分叉，避免重复。每题至少两项，推荐标记是每个选项的布尔值，恰有一项为 true。只返回如下结构的 JSON：{"questions":[{"question":"问题","options":[{"label":"方案甲","description":"推荐理由","recommended":true},{"label":"方案乙","description":"取舍","recommended":false}]}]}。',
      data:{card,request:required(request,'request'),brief:await brief({scope})}});
    if (!Array.isArray(questions) || !questions.length || questions.length>3 || questions.some(q=>!Array.isArray(q?.options)
      || q.options.length<2 || q.recommended!==undefined || q.options.filter(o=>o?.recommended===true).length!==1 || !text(q.options.find(o=>o?.recommended)?.description))) bad();
    return interactions(scope).askUserQuestion({questions:questions.map(q=>({...q,allowCustom:true}))});
  }
  async function answerGrill(input) {
    fields(input,['scope','interactionId','answers']);
    await interactions(input.scope).submitAnswer(input.interactionId,input.answers);
    return brief({scope:input.scope});
  }
  // Replacing the original can yield another r0. A draft file generation,
  // on the other hand, can change without changing the saved edition.
  function editionBinding(scope, source, basis) {
    // AT also rewrites work.json when retaining a historical pack for a save.
    // Its registered revision, not the file generation, identifies this edition.
    const origin = scope.runtimeId === 'agent-tavern' && source.sourceRevision !== undefined
      ? source.sourceRevision : basis?.source;
    return revisionOf([scope.runtimeId, scope.workId, source.revision, source.sourceRevision,
      origin, source.stOrigin, source.card, source.preset]);
  }
  async function playEdition(scope) {
    const basis = await captureBasis?.(scope);
    const source = await read(scope);
    if (source.sourceChanged || !isDeepStrictEqual(basis, await captureBasis?.(scope))) return;
    return { source, binding: editionBinding(scope, source, basis), basis };
  }
  async function currentEdition(scope, sheet) {
    if (!sheet?.binding || !isDeepStrictEqual(scope, sheet.scope)) return;
    const edition = await playEdition(scope);
    if (edition?.binding === sheet.binding && edition.source.revision === sheet.revision) return edition;
  }
  function guardPlayedEdition(scope, edition) {
    const { source } = edition;
    // On an unsaved ST original the host stamp identifies the selected r0.
    // A saved draft can retain its own older stOrigin after publication.
    const origin = source.stOrigin ?? (source.revision === 0 ? edition.basis?.source?.origin : undefined);
    let verified = edition.basis;
    const stale = () => fail('WORKSHOP_TRIAL_STALE','试玩所用的工作稿或底本已变化，请核对版本和已发生的用量');
    return async saved => {
      // The isolated host opens its own snapshot. Match it before trusting a
      // cached generation; a revision number alone cannot identify an r0.
      if (saved && (saved.sourceChanged || saved.revision !== source.revision ||
          saved.sourceRevision !== source.sourceRevision || !isDeepStrictEqual(saved.card, source.card) ||
          source.preset !== undefined && !isDeepStrictEqual(saved.preset, source.preset) ||
          origin !== undefined && saved.stOrigin !== origin)) stale();
      if (verified !== undefined && isDeepStrictEqual(verified, await captureBasis(scope))) return;
      const current = await playEdition(scope);
      if (current?.binding !== edition.binding) stale();
      verified = current.basis;
    };
  }
  const positionGuide = 'entryIndexes 与 detail 逐项对应，仅指本轮解包书的零基位置，不是编辑地址。修改前须核对工作稿中的原条。';
  async function readAuthorContext(scope) {
    const [{constraints}, sheet] = await Promise.all([brief({scope}), store(scope,'play').read()]);
    const issues = sheet?.issues.length && await currentEdition(scope, sheet) ? sheet.issues : [];
    if (constraints.length || issues.length) return { constraints, issues,
      ...(issues.some(issue => issue.entryIndexes) && { positionGuide }) };
  }
  async function play(input) {
    fields(input,['scope','prompts','modelSelection','goalId']);
    const {scope,prompts=['观察开场并尝试与在场角色交流。'],modelSelection}=input;
    if (!Array.isArray(prompts) || !prompts.length || prompts.length>3 || !prompts.every(text)) fail('WORKSHOP_TRIAL_INPUT','请提供 1–3 条探针');
    const edition = input.goalId === undefined ? await playEdition(scope) : undefined;
    let source, checkDraft;
    if (input.goalId !== undefined) {
      const {db,s}=await load(input);
      if (s.status!=='completed' || s.appliedRevision!==undefined) fail('GOAL_STATE','请选取已完成且尚未合入的目标');
      if (s.issueBinding !== undefined) {
        const basis = await bindGoalDraft(db, s, { probe: true });
        source = basis.source;
        checkDraft = basis.check;
      } else {
        source = await read(scope);
        checkGoalDraft(source,s,await db.checkpoint(0).read());
      }
      source={...source,goalId:s.goalId,checkpoint:s.checkpoint,card:await db.checkpoint(s.checkpoint).read()};
    } else {
      if (!edition) fail('WORKSHOP_TRIAL_STALE','工作稿或底本已变化，请重新选择试玩版本');
      source = edition.source;
    }
    const report = audit(scope,source,{});
    const issues = ['missing','conflicts','deadReferences','warnings'].flatMap(kind=>report[kind].map(detail=>({kind,detail})));
    const verifySavedTrial = edition && guardPlayedEdition(scope, edition);
    const result = await trial({scope,source,prompts,modelSelection,...(verifySavedTrial && {verifySavedTrial}),
      ...(checkDraft && {checkDraft})});
    for (const detail of result.opening?.errors??[]) issues.push({kind:'opening',detail});
    for (const row of result.rounds) {
      if (!row.reply?.trim()) issues.push({kind:'empty-reply',round:row.round});
      if (row.display?.projected===false) issues.push({kind:'missing-projection',round:row.round});
      const injection = row.injection;
      if (injection?.notInsertedIds?.length) {
        const indexes = injection.notInsertedEntryIndexes;
        const positioned = result.mode === 'engine' && result.engine === 'sillytavern' && injection.exact === true &&
          injection.method === 'st-writer-request' && Array.isArray(indexes) && indexes.length === injection.notInsertedIds.length;
        issues.push({ kind:'not-injected', round:row.round, detail:injection.notInsertedIds,
          ...(positioned && { entryIndexes:indexes }) });
      }
      for (const kind of ['errors','leaks']) for (const detail of row[kind] ?? []) issues.push({kind,round:row.round,detail});
      for (const issue of row.issues ?? []) issues.push({kind:issue.kind,detail:issue.detail,round:row.round});
    }
    const ticket = {scope,mode:result.mode,revision:source.revision,
      issues:issues.map(issue=>({...issue,mode:result.mode,issueId:randomUUID()}))};
    if (source.goalId) return {...result,...ticket,goalId:source.goalId,checkpoint:source.checkpoint};
    await store(scope,'play').change(async () => {
      if (result.mode === 'engine') await verifySavedTrial();
      return { value: { ...ticket, binding: edition.binding } };
    });
    return {...result,...ticket};
  }
  async function locked(scope,fn) {
    const key = at(scope);
    if (closing || admissions.has(key)) fail('GOAL_BUSY','任务正在切换状态');
    admissions.add(key);
    try { return await fn(key); } finally { admissions.delete(key); }
  }
  const ref = (dir,id) => {
    const root = join(dir,id);
    return {root,goal:createGoalStore({root}),plan:createPlanStore({root}),todo:createTodoStore({root}),
      file:createScopeJsonStore(join(root,'state.json')), checkpoint:n=>createScopeJsonStore(join(root,`draft-${n}.json`))};
  };
  // A pending local save is not an approval. Only the recorded revision is public.
  const view = ({ applying, issueBinding, ...s }) => ({...s,sessionId:s.goalId,draftOnly:true});
  const sourceStamp = basis => basis?.source === undefined ? undefined : JSON.stringify(basis.source);
  function commitFor(s) {
    return { goalId: s.goalId, proposalId: s.proposalId, checkpoint: s.checkpoint, beforeRevision: s.sourceRevision,
      ...(s.applying.source !== undefined && { source: s.applying.source }) };
  }
  async function reconcileApply(db, s) {
    // A save can finish even if the caller never saw its result. The target
    // row, not this intent or a matching piece of prose, is the witness.
    if (!matchApplied || !object(s.applying) || s.appliedRevision !== undefined || s.status !== 'completed' ||
        !Number.isSafeInteger(s.checkpoint) || s.checkpoint < 1) return s;
    const [beforeCard, card] = await Promise.all([db.checkpoint(0).read(), db.checkpoint(s.checkpoint).read()]);
    if (!object(beforeCard) || !object(card)) return s;
    const revision = await matchApplied({ scope: s.scope, commit: commitFor(s), beforeCard, card });
    if (revision !== s.sourceRevision + 1) return s;
    try {
      if (sourceStamp(await captureBasis?.(s.scope)) !== s.applying.source) return s;
    } catch (error) {
      // A temporarily missing original prevents attestation, not inspection
      // of the author's saved checkpoints. Do not consume the pending proof.
      if (error.code === 'ENOENT') return s;
      throw error;
    }
    const value = { ...s, appliedRevision: revision };
    delete value.applying;
    return replaceCurrent(db, s, value);
  }
  async function replaceCurrent(db, expected, value) {
    const changed = Symbol();
    try {
      return await db.file.change(current => {
        if (!isDeepStrictEqual(current, expected)) throw changed;
        return { value, result: value };
      });
    } catch (error) {
      if (error !== changed) throw error;
      return db.file.read();
    }
  }
  async function verifiedCompletion(db, s, goal, loop) {
    const receipt = loop?.handoff;
    if (s.status !== 'running' || s.phase !== 'verify' || s.repairRequired || s.appliedRevision !== undefined ||
        !text(s.objective) || !text(s.blueprint) || !Number.isSafeInteger(s.steps) ||
        !gates.every(key => Number.isSafeInteger(s.minimums?.[key]) && s.minimums[key] >= 0) ||
        s.checkpoint < 1 || s.checkpoint > s.steps ||
        !Array.isArray(s.items) || !s.items.length || !s.items.every(item => item?.status === 'completed') ||
        !['missing','conflicts','deadReferences'].every(key => isDeepStrictEqual(s.audit?.[key], [])) ||
        loop?.schema !== 'dsh-ralph@1' || loop.goal !== s.objective || loop.status !== 'complete' ||
        loop.iteration !== s.steps + 1 || loop.pendingIteration !== undefined || loop.interruption !== undefined ||
        receipt?.status !== 'complete' || !text(receipt.summary) || !isDeepStrictEqual(receipt.nextSteps, []) ||
        !isDeepStrictEqual(receipt.evidence, ['draft-' + s.checkpoint]) ||
        !['active','completed'].includes(goal?.status) || goal.title !== s.objective.trim() ||
        goal.roundsStarted < loop.iteration || goal.progress !== receipt.summary.trim()) return false;
    const [plan, todo, original, card] = await Promise.all([
      db.plan.get(), db.todo.read(), db.checkpoint(0).read(), db.checkpoint(s.checkpoint).read(),
    ]);
    const titles = s.items.map(item => item.title);
    if (plan.status !== 'approved' || plan.title !== goal.title || plan.blueprint !== s.blueprint.trim() ||
        !isDeepStrictEqual(plan.checklist, titles) || !isDeepStrictEqual(goal.criteria, titles) ||
        !isDeepStrictEqual(todo.items, s.items) || !object(original) || !object(card)) return false;
    return isDeepStrictEqual(audit(s.scope, { card, revision: s.checkpoint }, s.minimums, original), s.audit);
  }
  async function recover(db, s) {
    const blocked = { ...s, status: 'blocked', reason: recoveryRequired };
    if (!Number.isSafeInteger(s.checkpoint) || s.checkpoint < 0) return blocked;
    if (await exists(db.checkpoint(s.checkpoint + 1)))
      return { ...blocked, unverifiedCheckpoint: s.checkpoint + 1 };
    let loop;
    try {
      const goal = await db.goal.get();
      loop = await createScopeJsonStore(join(db.root,'ralph-state.json')).read();
      const unresolved = [s.reason, s.lastError, loop?.interruption?.code].find(code => unresolvedCodes.includes(code));
      if (unresolved || s.unknown === true) {
        const reason = unresolved ?? 'REQUEST_OUTCOME_UNKNOWN';
        return { ...s, status: 'blocked', reason, unknown: true, lastError: s.lastError ?? reason };
      }
      if (!goal || goal.title !== text(s.objective) || loop && (loop.schema !== 'dsh-ralph@1' || loop.goal !== s.objective)) return blocked;
      if (goal.status !== 'completed' && loop?.status !== 'complete' && loop?.handoff?.status !== 'complete') {
        if (s.status !== 'running') return s;
        if (loop?.pendingIteration !== undefined || (loop?.iteration ?? 0) !== s.steps) return blocked;
        return { ...s, status: 'paused', reason: 'interrupted' };
      }
      if (!await verifiedCompletion(db, s, goal, loop)) return blocked;
    } catch (error) {
      if (error instanceof SyntaxError || ['GOAL_STORE_INVALID','TODO_STORE_INVALID','TODO_INPUT_INVALID',
        'PLAN_STORE_INVALID','GOAL_IDENTITY'].includes(error.code)) return blocked;
      throw error;
    }
    // A concurrent reader can have published the completion (or an owner cancelled)
    // while we read its evidence. Do not rotate its approval or rewrite the file.
    return replaceCurrent(db, s, completedState({ ...s, steps: loop.iteration }, loop.handoff.summary));
  }
  async function load({scope,goalId},historical=false) {
    const dir = at(scope), id = (await store(scope,'current').read())?.goalId;
    if (!id || goalId !== undefined && goalId!==id && !(historical && typeof goalId==='string' && /^[a-f0-9-]{36}$/.test(goalId))) fail('GOAL_MISSING','当前作品没有对应的目标');
    const db = ref(dir,goalId??id), s = await db.file.read();
    if (!s || s.goalId !== (goalId ?? id) || !isDeepStrictEqual(s.scope,scope)) fail('GOAL_MISSING','当前作品没有对应的目标');
    const job = live.get(dir);
    if (job?.goalId === s.goalId && s.status === 'completed')
      return { db, s: { ...s, status: 'running', proposalId: job.proposalId } };
    if (!job && id === s.goalId && ['running','blocked','paused'].includes(s.status))
      return { db, s: await recover(db, s) };
    if (!job && id === s.goalId && s.applying) return { db, s: await reconcileApply(db, s) };
    return {db,s};
  }
  async function planGoal(input) {
    fields(input,['scope','objective','issueId','modelSelection','maxSteps']);
    const {scope,modelSelection,issueId}=input, maxSteps=budget(input.maxSteps);
    return locked(scope,async dir=>{
      if (live.has(dir)) fail('GOAL_BUSY','请先取消或完成当前目标');
      const pointer = store(scope,'current');
      if (await pointer.read()) {
        const {s} = await load({scope});
        if (!final(s.status)) fail('GOAL_BUSY','请先取消或完成当前目标');
      }
      let source, checkDraft, issueBinding, objective = input.objective;
      if (issueId !== undefined) {
        const sheet = await store(scope,'play').read(), issue = sheet?.issues.find(row=>row.issueId===issueId);
        const stale = () => fail('PLAY_ISSUE_STALE','问题单已失效，请重新试玩');
        const edition = issue && await currentEdition(scope, sheet);
        if (!edition) stale();
        source = edition.source;
        issueBinding = edition.binding;
        checkDraft = async () => {
          if (edition.basis !== undefined && isDeepStrictEqual(edition.basis, await captureBasis(scope))) return;
          if (!await currentEdition(scope, sheet)) stale();
        };
        objective = `只修复这项试玩问题：${JSON.stringify(issue)}。${issue.entryIndexes ? positionGuide : ''}只修改直接造成该问题的字段，保持其余原稿不变。保真复核属于验收条件，不要为证明检查过而改写其他内容。`;
      } else {
        source = await read(scope);
        if (source.sourceChanged) fail('AGENT_DRAFT_CHANGED','原作已改变，请先核对草稿');
      }
      required(objective,'objective');
      const {constraints} = await brief({scope});
      const plan = await ask({scope,modelSelection,phase:'goal-plan',...(checkDraft && {checkDraft}),instruction:
        'checklist 每项对应一次实际改稿阶段，把同阶段的验收条件写在该项里，不拆成多个任务。宿主另行负责审计和验收，不要列纯检查、发布或等待用户的阶段。把目标中明确要求的角色、世界档案、开场数量分别写入 minimums，不要求的填0。仅返回 JSON {blueprint:string,checklist:string[],minimums:{characters:number,entries:number,openings:number}}。',
        data:{objective,constraints,card:source.card}});
      await checkDraft?.();
      if (!text(plan.blueprint) || !Array.isArray(plan.checklist) || !plan.checklist.length || !plan.checklist.every(text)
        || !gates.every(k=>Number.isSafeInteger(plan.minimums?.[k]) && plan.minimums[k]>=0)) bad();
      // 一个问题作为一个可反复修改的阶段提交审批，所有保真条件仍交给独立复核。
      if (issueId !== undefined) plan.checklist = [plan.checklist.join('\n')];
      const goalId=randomUUID(), db=ref(dir,goalId);
      await db.goal.create({title:objective,criteria:plan.checklist});
      await db.plan.enter({reason:objective});
      await db.plan.exit({title:objective,blueprint:plan.blueprint,checklist:plan.checklist});
      const {items}=await db.todo.write({items:plan.checklist.map((title,i)=>({title,id:String(i+1),status:'pending'}))});
      const s = {scope,goalId,proposalId:randomUUID(),objective,constraints,modelSelection:plan.modelSelection,maxSteps,status:'awaiting_confirmation',
        blueprint:plan.blueprint,minimums:plan.minimums,items,sourceRevision:source.revision,steps:0,checkpoint:0,
        ...(issueBinding && { issueBinding }), errors:0,stalled:0,phase:'edit',audit:audit(scope,source,plan.minimums)};
      await put(db.checkpoint(0),source.card); await put(db.file,s); await put(pointer,{goalId});
      return view(s);
    });
  }
  // A later play may replace the issue sheet without changing the work. Check
  // this goal's own edition, not the latest ticket or the objective text.
  async function readGoalSource(state, original, basis) {
    const source = await read(state.scope);
    checkGoalDraft(source, state, original);
    if (state.issueBinding !== undefined && state.issueBinding !== editionBinding(state.scope, source, basis))
      fail('AGENT_DRAFT_CHANGED','试玩问题所据的底本已变化，请核对原目标和当前作品');
    return source;
  }
  async function bindGoalDraft(db, state, { probe = false } = {}) {
    const original = await db.checkpoint(0).read();
    let verified;
    async function check() {
      const before = await captureBasis?.(state.scope);
      if (before !== undefined && isDeepStrictEqual(before, verified)) return;
      const source = await readGoalSource(state, original, before);
      const after = await captureBasis?.(state.scope);
      if (!isDeepStrictEqual(before, after)) fail('AGENT_DRAFT_CHANGED','核对期间草稿已变化，请重新核对目标检查点');
      verified = after;
      return source;
    }
    const source = await check();
    const basis = { original, ...(probe && { source }), async check() {
      if (basis.blocked) throw basis.blocked;
      try { await check(); }
      catch (error) { basis.blocked = error; throw error; }
    } };
    return basis;
  }
  async function iteration(db,s,signal,card,{original,check},requestId,onStopped) {
    const verifying = s.phase==='verify';
    const stage = s.items.find(item=>item.status!=='completed');
    const request = {requestId,scope:s.scope,modelSelection:s.modelSelection,signal,checkDraft:check,phase:verifying?'goal-verify':'goal-edit',
      instruction:verifying ? '独立核对完整目标、简报与清单。仅返回 JSON {complete:boolean,evidence:string}，不达标则具体列出缺口。'
        : '仅修改当前阶段或修复审计缺口，保留其他作者内容。只返回 JSON {changes:[{path:[字段名或数字数组下标,...],value:新值}],stageDone:boolean,evidence:string}。路径相对作品根，不含 card 前缀；新增数组项用末尾长度。不得改变作品身份。若先前阶段的新稿已满足当前项，给 changes:[]、stageDone:true 并另给 coveredBy:{path:指向已改字符串的路径数组,excerpt:本目标新写入的逐字原文}。'+formatGuide[s.scope.runtimeId]+(s.scope.runtimeId==='sillytavern' || s.scope.runtimeId==='agent-tavern' && !card.stCompatibility ? statusGuide : ''),
      data:{objective:s.objective,constraints:s.constraints,blueprint:s.blueprint,minimums:s.minimums,items:s.items,stage,
        audit:s.audit,feedback:s.feedback,lastError:s.lastError,card}};
    let response;
    try {
      response = await interruptible(signal, () => ask(request), onStopped);
    } catch (error) {
      // A missing page is editorial feedback, not a provider diagnostic.
      // Interruptions and uncertain outcomes use the durable stop path below.
      if (signal.aborted || unresolvedReason(error) || error.code === 'GOAL_SECTION_UNREAD' || !isLlmRequestFailure(error)) throw error;
      const code = text(error.code) || 'GOAL_STEP_FAILED';
      return { ...s, status: 'blocked', reason: code, lastError: code };
    }
    signal.throwIfAborted();
    if (!text(response.evidence)) bad();
    const next = structuredClone(s);
    next.feedback=response.evidence; next.errors=0; delete next.lastError;
    if (verifying) {
      if (typeof response.complete!=='boolean') bad();
      if (response.complete) return completedState(next, response.evidence);
      else { next.phase='edit'; next.stalled++; next.repairRequired=true; }
    } else {
      if (typeof response.stageDone!=='boolean') bad();
      const patched=patch(card,response.changes);
      const candidate=response.statusBar === undefined ? patched : buildStatusBar(s.scope.runtimeId,patched,response.statusBar).card;
      const changed=!isDeepStrictEqual(candidate,card);
      if (changed) {
        delete next.repairRequired;
        const report=audit(s.scope,{card:candidate,revision:s.checkpoint+1},s.minimums,card);
        await db.checkpoint(s.checkpoint+1).change(current => {
          if (current !== undefined) fail(recoveryRequired, '已有未核对的候选稿，不能覆盖');
          return { value: candidate };
        });
        next.checkpoint++; next.audit=report;
      }
      const covered=stage && response.stageDone && !response.changes.length && s.checkpoint>0 && !s.repairRequired
        && coveredByCheckpoint(original,card,response.coveredBy);
      const advanced=stage && response.stageDone && (changed || covered);
      if (stage && response.stageDone && !changed && !covered) {
        next.feedback='本阶段未推进：没有实际改动或有效的新稿证据。若已写入，请核对 coveredBy.path 从作品根逐级指向字符串，excerpt 须逐字存在于本次新稿且不在原稿同一路径；若有审计缺口须实际修改。';
      }
      if (advanced) {
        const item=next.items.find(row=>row.id===stage.id);
        item.status='completed'; item.notes=response.evidence;
        if (covered) item.notes+=`（检查点 ${s.checkpoint} ${JSON.stringify(response.coveredBy.path)}：${response.coveredBy.excerpt}）`;
      }
      const remaining=next.items.find(item=>item.status!=='completed');
      if (remaining) remaining.status='in_progress';
      else if (!next.repairRequired && !['missing','conflicts','deadReferences'].some(k=>next.audit[k].length)) next.phase='verify';
      next.stalled=changed || advanced ? 0 : s.stalled+1;
      // Track a high-water mark: alternating between a broken and a repaired reference is not progress.
      const distance=next.audit.missing.reduce((n,row)=>n+(row.required===undefined?1:row.required-row.count),0)
        +next.audit.deadReferences.length+next.audit.conflicts.length;

      const improved=advanced || distance<(s.bestDistance??Infinity);
      next.bestDistance=advanced?distance:Math.min(distance,s.bestDistance??Infinity);
      next.withoutMilestone=improved ? 0 : (s.withoutMilestone??0)+1;
    }
    return next;
  }
  async function execute(db,initial,controller,basis) {
    let state=initial, requestId, stoppedCall;
    const {signal}=controller;
    try {
      const result=await runRalphLoop({root:db.root,goal:state.objective,maxIterations:state.maxSteps==='until-complete'?Number.MAX_SAFE_INTEGER:state.maxSteps,
        // The controller aborts model I/O, not the atomic checkpoint commit. Drain before allowing resume.
        async runIteration() {
          signal.throwIfAborted();
          const card = state.checkpoint === 0 ? basis.original : await db.checkpoint(state.checkpoint).read();
          await db.goal.beginRound();
          // Check after asynchronous preparation, outside the tool-error retry path.
          await basis.check();
          let next;
          requestId = randomUUID();
          try { next=await iteration(db,state,signal,card,basis,requestId,receipt => { stoppedCall = receipt; }); }
          catch (error) {
            if (unresolvedReason(error)) throw error;
            signal.throwIfAborted();
            if (basis.blocked) throw basis.blocked;
            if ([recoveryRequired,'HOST_02_ACCESS','ENOSPC','EACCES','EIO','EROFS','MODEL_USAGE_STORAGE'].includes(error.code)) throw error;
            next={...state,errors:state.errors+1,lastError:typeof error?.code==='string'?error.code:'GOAL_STEP_FAILED'};
            if (error?.code==='WORKSHOP_STATUS_BAR') next.feedback=error.message;
            if (error?.code==='GOAL_SECTION_UNREAD') next.feedback='上一稿没有改动。新一步须重读要替换的原文。上次缺页：' + error.message;
          }
          signal.throwIfAborted(); next.steps++;
          if (next.status==='running' && (next.errors>=3 || next.stalled>=3 || next.withoutMilestone>=12)) {
            next.status='blocked'; next.reason=next.errors>=3?'tool-errors':next.stalled>=3?'no-progress':'cycle';
          }
          if (next.status === 'completed') {
            // Verification changes no checklist item. Publish its evidence and
            // approval together before either auxiliary ledger can finish.
            await put(db.file,next);
          } else {
            await db.todo.write({items:next.items});
            await db.goal.update({progress:next.feedback??next.lastError??'执行中'});
            if (next.status==='running') await put(db.file,next);
          }
          state=next;
          const status=state.status==='completed'?'complete':state.status==='blocked'?'blocked':'continue';
          return {status,summary:state.lastError??state.feedback,evidence:[`draft-${state.checkpoint}`],nextSteps:status==='continue'?[state.phase]:[]};
        }});
      if (result.stopped==='max-iterations') { state.status='paused'; state.reason='max-steps'; }
    } catch (error) {
      if (!final(state.status)) {
        if (unresolvedReason(error)) {
          if (signal.reason === 'cancelled') Object.assign(state, { status: 'cancelled', reason: 'user' });
          recordUnresolved(state, requestId, error);
        } else {
          state.status=signal.aborted ? signal.reason : 'blocked';
          state.reason=signal.aborted ? 'user' : error.code??'GOAL_STEP_FAILED';
        }
      }
    } finally {
      if (state.status === 'completed') {
        await db.goal.update({status:'completed',progress:state.feedback,notes:''});
      } else {
        state.proposalId=randomUUID();
        await db.goal.update({status:state.status==='cancelled'?'paused':state.status,notes:state.reason??''});
        if (stoppedCall) state.pendingRequestId = requestId;
        await put(db.file,state);
        if (stoppedCall) void stoppedCall.then(error => settleStoppedCall(db.file, state, error));
      }
    }
  }
  async function launch(input,resume) {
    fields(input,resume?['scope','goalId','maxSteps']:['scope','goalId']);
    required(input.goalId,'goalId');
    return locked(input.scope,async dir=>{
      const {db,s}=await load(input);
      if (s.reason === recoveryRequired) fail(recoveryRequired, '目标进度与检查点不一致，请核对原稿或取消目标');
      if (live.has(dir) || (resume?!['blocked','paused'].includes(s.status):s.status!=='awaiting_confirmation')) fail('GOAL_STATE','当前目标状态不允许执行');
      if (s.pendingRequestId) fail('GOAL_BUSY', '上次调用仍待核对，暂不能续发');
      if (s.unknown === true) throw Object.assign(hostError(s.reason, '模型调用或用量未核实，请按原目标号核对，不能续发。'),
        { unknown: true, retryable: false });
      if (resume) s.maxSteps=budget(input.maxSteps??s.maxSteps);
      if (!await approve({sessionId:s.goalId,proposalId:s.proposalId})) fail('AGENT_APPROVAL_REQUIRED','请确认本次执行计划和预算');
      const basis = await bindGoalDraft(db, s);
      if (!resume && (await db.plan.get()).status==='awaiting_approval') await db.plan.decide({decision:'approve'});
      await db.goal.update({status:'active'});
      Object.assign(s,{status:'running',errors:0,stalled:0,withoutMilestone:0,proposalId:randomUUID()}); delete s.reason;
      await put(db.file,s);
      const controller=new AbortController(), jobs=createBackgroundJobManager({root:db.root});
      const job={controller,goalId:s.goalId,proposalId:s.proposalId}; live.set(dir,job);
      try {
        await jobs.start({label:s.objective,sessionId:s.goalId,run:()=>{
          job.done=execute(db,s,controller,basis);
          return job.done.finally(()=>live.delete(dir));
        }});
      } catch (error) { live.delete(dir); throw error; }
      return view(s);
    });
  }
  async function stop(input,status) {
    fields(input,['scope','goalId']); required(input.goalId,'goalId');
    return locked(input.scope,async dir=>{
      const {db,s}=await load(input), job=live.get(dir);
      if (final(s.status)) fail('GOAL_STATE','目标已结束');
      if (job) {
        job.controller.abort(status); await job.done;
        return view(await db.file.read());
      }
      if (status!=='cancelled') fail('GOAL_STATE','目标未在运行');
      if (s.status==='awaiting_confirmation') await db.plan.decide({decision:'reject',feedback:'作者取消'});
      if (s.reason !== recoveryRequired) await db.goal.update({status:'paused',notes:'cancelled'});
      if (s.pendingRequestId) return view(await db.file.change(current => {
        if (current?.goalId !== s.goalId || current.proposalId !== s.proposalId) fail('GOAL_STATE','目标状态已变化');
        const value = { ...current, status, reason: 'user' };
        return { value, result: value };
      }));
      return view(await put(db.file,{...s,status,reason:'user'}));
    });
  }
  registerClose(async()=>{
    closing=true;
    const jobs=[...live.values()];
    for (const job of jobs) job.controller.abort('paused');
    await Promise.all(jobs.map(job=>job.done));
  });
  return {grill,answerGrill,brief,play,readAuthorContext,planGoal,goal:input=>launch(input,false),resumeGoal:input=>launch(input,true),
    pauseGoal:input=>stop(input,'paused'),cancelGoal:input=>stop(input,'cancelled'),
    async goalStatus(input) { fields(input,['scope','goalId']); return view((await load(input,true)).s); },
    async playIssues(input) {
      fields(input,['scope']);
      const sheet=await store(input.scope,'play').read();
      if (!sheet) return {issues:[],revision:null};
      const { binding, ...report } = sheet;
      return {...report,stale:!await currentEdition(input.scope, sheet)};
    },
    async goalCheckpoint(input) {
      fields(input,['scope','goalId','checkpoint']);
      const {db,s}=await load(input,true), n=input.checkpoint??s.checkpoint;
      const unverified = n === s.unverifiedCheckpoint;
      if (!Number.isSafeInteger(n)||n<0||n>s.checkpoint && !unverified) fail('CHECKPOINT_STALE','检查点无效');
      return {scope:s.scope,goalId:s.goalId,checkpoint:n,card:await db.checkpoint(n).read(),draftOnly:true,
        ...(unverified && { unverified: true })};
    },
    async applyGoal(input) {
      fields(input,['scope','goalId']); required(input.goalId,'goalId');
      return locked(input.scope,async dir=>{
        if (live.has(dir)) fail('GOAL_BUSY','请等待目标任务停止后再合入');
        const {db,s}=await load(input);
        if (s.status!=='completed'||s.appliedRevision!==undefined) fail('GOAL_STATE','仅可采纳尚未合入的完成稿');
        const ticket = {sessionId:s.goalId,proposalId:s.proposalId};
        if (!await approve(ticket)) fail('AGENT_APPROVAL_REQUIRED','请确认合入草稿');
        if (!Number.isSafeInteger(s.checkpoint) || s.checkpoint < 1) fail('CHECKPOINT_STALE','目标检查点无效');
        const [original, candidate] = await Promise.all([db.checkpoint(0).read(), db.checkpoint(s.checkpoint).read()]);
        if (!object(original) || !object(candidate)) fail('CHECKPOINT_STALE','合入时找不到完整的目标检查点');
        const before = await captureBasis?.(s.scope);
        const source = await readGoalSource(s, original, before);
        if (!isDeepStrictEqual(before, await captureBasis?.(s.scope))) fail('AGENT_DRAFT_CHANGED','核对期间草稿已变化');
        if (confirmApply && !await confirmApply(ticket)) fail('AGENT_APPROVAL_REQUIRED','请重新确认合入草稿');
        let pending = s;
        if (matchApplied) {
          // Only a lost receipt needs the exact source of this approved write.
          // A stamp never replaces the baseline check or author confirmation.
          const stamp = sourceStamp(before);
          pending = { ...s, applying: stamp === undefined ? {} : { source: stamp } };
          if (await replaceCurrent(db, s, pending) !== pending) fail('GOAL_STATE','目标在合入前已变化');
        }
        const result=await save(s.scope,source,candidate,matchApplied ? commitFor(pending) : undefined);
        if (result?.saved !== true || result.revision !== s.sourceRevision + 1)
          fail('WORKSHOP_COPY_STALE','未核实新增的工作稿修订，请核对目标检查点与已存稿');
        const applied = { ...pending, appliedRevision: result.revision };
        delete applied.applying;
        const recorded = await replaceCurrent(db, pending, applied);
        if (!isDeepStrictEqual(recorded, applied)) fail('GOAL_STATE','工作稿已保存，请核对当前目标记录');
        return {...result,draftOnly:true};
      });
    }};
}
