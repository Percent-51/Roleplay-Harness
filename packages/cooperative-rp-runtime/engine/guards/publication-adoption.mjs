// 通用预检职责：publication-adoption；原函数、检查顺序、Error与副本语义保持。
import { checkHandoffReview } from '../../npc-batch-handoff.mjs';
import { keys, fail, list, text, ids, copy, CooperativeError } from '../../protocol.mjs';

export function preflightPublicationDependencies({ publicationProposalImpact, tasks, taskDependencies }, plan) {
    if (!plan.tasks.length) return;
    const invalidatingPublications = new Map(), adoptions = new Set();
    for (const publication of plan.publish) {
      const { taskId, effectIndex } = publication;
      const impact = publicationProposalImpact(tasks.get(taskId) ?? {});
      if (!impact) continue;
      const fromAdoption = adoptions.has(taskId) ? [] : impact.onAdoption ?? [];
      adoptions.add(taskId);
      for (const id of [...fromAdoption, ...(impact.byEffect?.[effectIndex] ?? [])]) {
        if (!invalidatingPublications.has(id)) invalidatingPublications.set(id, publication);
      }
    }
    const edges = plan.tasks.flatMap(row => taskDependencies(row).flatMap(dependencyId => {
      const publication = invalidatingPublications.get(dependencyId);
      return publication ? [{ taskId: row.id, dependencyId, publication }] : [];
    }));
    if (edges.length) fail('DEPENDENCY_INVALID', '本计划选中的发表会使这些本人提案过期；已发台词只作可读来源，实际动作须用当前本人尝试',
      { kind: 'publication_invalidates_dependency', edges });
  }

export function preflightReviews({ tasks, materials }, plan){
    const superseded=new Set(plan.supersede.map(row=>typeof row==='string'?row:row.taskId));
    const reviewed=new Set();
    for(const row of plan.review??[]){
      const task=tasks.get(row.taskId);
      if(!task||task.kind!=='actor'||task.status!=='awaiting_review'||superseded.has(task.id)||
        row.decision!=='unchanged'||row.reasonCode!=='no_action_change')
        fail('REVIEW_INVALID','只能明确审核等待检查的人物提案');
      ids(row.sourceIds,'review.sourceIds');
      if(row.sourceIds.length!==task.pendingSpeechIds.length||row.sourceIds.some(id=>!task.pendingSpeechIds.includes(id)))
        fail('REVIEW_INVALID','影响检查须覆盖且仅使用本人待检查台词',
          {kind:'review_source_set',taskId:task.id,requiredSourceIds:copy(task.pendingSpeechIds)});
      materials.requireSources({role:'actor',actorId:task.actorId},row.sourceIds);
      reviewed.add(task.id);
    }
    return reviewed;
  }

export function preflightPublicationReferences({ published, groundPlayerActions, tasks }, plan) {
    const reserved = new Set(published);
    const planned = new Set();
    for (const row of plan.publish) {
      if (groundPlayerActions && !tasks.has(row.taskId))
        fail('DEPENDENCY_INVALID', '任务结果未解决或已过期', {kind:'unknown_publication_task',id:row.taskId,
          resolvedTaskIds:[...tasks.values()].filter(task=>task.status==='resolved').map(task=>task.id)});
      const key = `${row.taskId}:${row.effectIndex ?? 'speech'}`;
      if (reserved.has(key)) fail('PUBLICATION_DUPLICATE', '同一后果不能重复发布', { key, taskId: row.taskId });
      reserved.add(key); planned.add(key);
    }
    // 候选生成时本人台词可能尚未发表；在两条真实投递路径汇合处再核一次。
    for (const task of tasks.values()) {
      if (task.kind !== 'adjudicate' || task.status !== 'resolved') continue;
      for (const [effectIndex, effect] of (task.result?.effects ?? []).entries()) {
        const rulingKey = `${task.id}:${effectIndex}`;
        if (effect.channel !== 'told' || !reserved.has(rulingKey)) continue;
        for (const proposalId of task.proposalTaskIds) {
          const proposal = tasks.get(proposalId), actorKey = `${proposalId}:speech`;
          if (proposal?.kind !== 'actor' || proposal.actorId !== effect.speakerId || !reserved.has(actorKey) ||
            !(planned.has(actorKey) || planned.has(rulingKey))) continue;
          const duplicateRecipients = [...new Set((proposal.result?.speech ?? []).filter(speech => speech.text === effect.text)
            .flatMap(speech => effect.observers.filter(id => speech.recipients.includes(id))))];
          if (duplicateRecipients.length) fail('PUBLICATION_DUPLICATE', '同一人物提案台词不能经人物与裁决两路重复投递',
            { kind: 'proposal_speech_duplicate', taskId: task.id, effectIndex, proposalTaskId: proposalId,
              duplicateRecipients });
        }
      }
    }
  }

export function preflightRulingSpeechReservations({ tasks, applied, work, published }, plan) {
    const direct=new Set(plan.publish.filter(row=>tasks.get(row.taskId)?.kind==='actor'&&row.effectIndex===undefined).map(row=>row.taskId));
    const selected=new Set(plan.publish.filter(({taskId,effectIndex})=>{
      const task=tasks.get(taskId);
      return task?.kind==='adjudicate'&&task.status==='resolved'&&Number.isSafeInteger(effectIndex)&&task.result.effects[effectIndex];
    }).map(row=>row.taskId));
    if(!selected.size&&!direct.size)return;
    const used=new Map();
    // 首次采用后必须投递所有后果；尚未投递的台词也占用原本人提案的对应发生次数。
    for(const taskId of new Set([...applied,...selected])){
      const task=tasks.get(taskId);
      for(const [effectIndex,effect] of task.result.effects.entries()){
        if(effect.channel!=='told'||effect.speakerId===work.play.playerEntityId)continue;
        const proposalTaskId=task.proposalTaskIds.find(id=>tasks.get(id)?.actorId===effect.speakerId);
        const speech=tasks.get(proposalTaskId)?.result.speech;
        if(!speech)continue; // 非本人台词已由原裁决校验拒绝。
        const directSpent=direct.has(proposalTaskId)||published.has(`${proposalTaskId}:speech`);
        const duplicateRecipients=[];
        for(const id of effect.observers){
          const key=JSON.stringify([proposalTaskId,effect.text,id]);
          const count=(used.get(key)??0)+1;
          used.set(key,count);
          if(directSpent||count>speech.filter(row=>row.text===effect.text&&row.recipients.includes(id)).length)duplicateRecipients.push(id);
        }
        if(duplicateRecipients.length)fail('PUBLICATION_DUPLICATE','同一本人提案向同一听众投递同句的次数不能超出原台词；已采用的待投递后果也须保留',
          {kind:'ruling_speech_duplicate',taskId,effectIndex,proposalTaskId,duplicateRecipients});
      }
    }
  }

export function preflightAdoptionReviews({ applied, reviewErrors, tasks, needsAdoptionReview, materials, work, journeyOrders, resourceOrders }, plan) {
    const accepted = new Map();
    const firstPublications = new Set(plan.publish.filter(row => !applied.has(row.taskId)).map(row => row.taskId));
    function reject(code, taskId, reason) {
      const error = new CooperativeError(code, code === 'RULING_REVIEW_REQUIRED'
        ? 'NPC动作裁决采用前须有完整核对' : '裁决采用核对无效');
      reviewErrors.set(error, { taskId, reason }); throw error;
    }
    for (const review of list(plan.adoptionReviews ?? [], 'plan.adoptionReviews')) {
      keys(review, ['taskId','version','effects','timeBasis'], 'adoptionReview');
      text(review.taskId, 'adoptionReview.taskId'); text(review.timeBasis, 'adoptionReview.timeBasis');
      const task = tasks.get(review.taskId);
      if (!firstPublications.has(review.taskId) || task?.status !== 'resolved' || !needsAdoptionReview(task) || accepted.has(task.id)) {
        reject('RULING_REVIEW_INVALID', review.taskId, '只核对本plan首次采用的已解决NPC动作裁决，不重复或预签');
      }
      if (review.version !== materials.version) reject('RULING_REVIEW_INVALID', task.id, '核对版本须取当前host payload.version');
      const effectIndices = new Set(), stateIndices = new Set();
      for (const check of list(review.effects, 'adoptionReview.effects')) {
        keys(check, ['effectIndex','attemptRefs','resourceSourceIds','resourceEvidence','stateChangeIndices','basis'], 'effectReview');
        text(check.basis, 'effectReview.basis');
        if (!Number.isSafeInteger(check.effectIndex) || !task.result.effects[check.effectIndex] || effectIndices.has(check.effectIndex)) {
          reject('RULING_REVIEW_INVALID', task.id, '逐一覆盖真实effects，不能漏项或重复');
        }
        effectIndices.add(check.effectIndex);
        const refs = new Set();
        for (const ref of list(check.attemptRefs, 'effectReview.attemptRefs')) {
          keys(ref, ['taskId','attemptIndex'], 'attemptRef');
          const proposal = tasks.get(ref.taskId), key = `${ref.taskId}:${ref.attemptIndex}`;
          if (!task.proposalTaskIds.includes(ref.taskId) || !task.actingEntityIds.includes(proposal?.actorId) ||
            !Number.isSafeInteger(ref.attemptIndex) || !proposal.result?.attempts?.[ref.attemptIndex] || refs.has(key)) {
            reject('RULING_REVIEW_INVALID', task.id, '只能引用实际消费的本人attempt，不引用speech或虚构索引');
          }
          refs.add(key);
        }
        for (const id of ids(check.resourceSourceIds, 'effectReview.resourceSourceIds')) {
          const source = materials.state.records.find(row => row.id === id);
          if (!source || !['setting','event','state'].includes(source.kind)) {
            reject('RULING_REVIEW_INVALID', task.id, '关键资源须已有设定或实际观察/状态，台词和信念不是取得证明');
          }
        }
        const evidenced = new Set();
        for (const evidence of list(check.resourceEvidence ?? [], 'effectReview.resourceEvidence')) {
          keys(evidence, ['name','sourceId','quote'], 'resourceEvidence');
          text(evidence.name, 'resourceEvidence.name'); text(evidence.sourceId, 'resourceEvidence.sourceId'); text(evidence.quote, 'resourceEvidence.quote');
          const source = materials.state.records.find(row => row.id === evidence.sourceId);
          if (!check.resourceSourceIds.includes(evidence.sourceId) || !source?.text.includes(evidence.quote) || !evidence.quote.includes(evidence.name)) {
            reject('RULING_REVIEW_INVALID', task.id, '资源证据须来自同一已列来源，逐字引文包含具体资源名；引用计划ID不能代已有工具');
          }
          evidenced.add(evidence.sourceId);
        }
        if (check.resourceSourceIds.some(id => !evidenced.has(id))) reject('RULING_REVIEW_INVALID', task.id, '每项关键资源来源须给具体物件名与实际原文引句');
        for (const index of list(check.stateChangeIndices, 'effectReview.stateChangeIndices')) {
          const change = task.result.stateChanges[index];
          if (!Number.isSafeInteger(index) || !change || stateIndices.has(index) ||
            change.effectIndex !== undefined && change.effectIndex !== check.effectIndex) {
            reject('RULING_REVIEW_INVALID', task.id, '逐一覆盖真实stateChanges并与其effectIndex一致');
          }
          stateIndices.add(index);
          if (change.entityId !== work.play.playerEntityId && work.characters.some(actor => actor.id === change.entityId) && change.passive !== true &&
            !check.attemptRefs.some(ref => tasks.get(ref.taskId).actorId === change.entityId)) {
            reject('RULING_REVIEW_INVALID', task.id, '主动NPC状态须关联该本人真实attempt');
          }
        }
                for (const supply of task.result.scene?.supplies ?? []) if (supply.quantity > 0 && supply.acquiredBy !== undefined &&
          supply.effectIndex === check.effectIndex && !check.attemptRefs.some(ref =>
            ref.taskId === supply.attemptRef.taskId && ref.attemptIndex === supply.attemptRef.attemptIndex))
          reject('RULING_REVIEW_INVALID', task.id, 'NPC食水取得逐后果核对须引用该项同一实际attemptRef');
                const handoff=resourceOrders.get(task.id);
        if(handoff?.kind==='npc-batch-handoff'&&!checkHandoffReview(handoff,check,materials.state))
          reject('RULING_REVIEW_INVALID',task.id,'交接核对须引用准确本人attemptRef及给出方该批次实际取得的来源');
        const journey=journeyOrders.get(task.id);
        if(journey&&!check.attemptRefs.some(ref=>ref.taskId===journey.proposalTaskId&&ref.attemptIndex===journey.attemptIndex))
          reject('RULING_REVIEW_INVALID',task.id,'发车核对必须引用本人实际选定的同一条行程');
      }
      if (effectIndices.size !== task.result.effects.length || stateIndices.size !== task.result.stateChanges.length) {
        reject('RULING_REVIEW_INVALID', task.id, '核对必须覆盖完整后果和状态，不只审准备publish的一项');
      }
      accepted.set(task.id, copy(review));
    }
    for (const id of firstPublications) {
      const task = tasks.get(id);
      if (task?.status === 'resolved' && needsAdoptionReview(task) && !accepted.has(id)) reject('RULING_REVIEW_REQUIRED', id, '给出逐后果采用核对，或取代坏候选，不由宿主代签');
    }
    return accepted;
  }
