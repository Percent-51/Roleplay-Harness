// 单轮受信作品程序事务；声明、binding、读面与轮回归原composition owner。
import { productRows, PRODUCT_REF_RULE } from '../program-product-identity.mjs';
import { isDeepStrictEqual } from 'node:util';
import { readonlyJson } from '../../../harness-v1/execution-coordinator.mjs';
import { copy, fail, ids, keys, list, text } from '../protocol.mjs';

export function beginWorkProgramTurn({
  checkSaved, programs, readers, responses, actions, adoptedPrograms, outputs, projectReceipt,
  projectOutputs, responders, declaration, HOST_RULE, settleInvalidPromises, contextRecall
}, { saved, requestId, baseVersion, input, execute }) {
    checkSaved(saved);
    let handled = false;
    const working = copy(saved);
    function projection(receiver, context) {
      const selected = receiver.role === 'actor' ? readers.actors?.[receiver.actorId] ?? [] : readers[receiver.role] ?? [];
      return Object.fromEntries(selected.map(id => [id, programs.read(working.state, id, context)]));
    }
    function responseView(actorId, materials) {
      const readable = new Set(materials.visibleSourceIds({ role: 'actor', actorId }));
      return (working.pendingResponses ?? []).filter(row => row.status === 'pending' && row.actorId === actorId &&
        row.sourceIds.length && row.sourceIds.every(id => readable.has(id))).map(row => ({ id: row.id, responseId: row.responseId,
        actionId: row.actionId, sourceIds: copy(row.sourceIds), description: responses.get(row.responseId).description,
        inputSchema: copy(responses.get(row.responseId).inputSchema) }));
    }
    function validateResponses(actorId, values, materials) {
      const available = new Map(responseView(actorId, materials).map(row => [row.id, row])), seen = new Set();
      for (const value of list(values, 'proposal.workProgramResponses')) {
        keys(value, ['id', 'responseId', 'args', 'sourceIds'], 'workProgramResponse');
        text(value.id, 'response.id');text(value.responseId, 'response.responseId');ids(value.sourceIds, 'response.sourceIds');
        const pending = available.get(value.id);
        if (!pending || pending.responseId !== value.responseId || seen.has(value.id) ||
            pending.sourceIds.some(id => !value.sourceIds.includes(id)) ||
            value.sourceIds.some(id => !materials.visibleSourceIds({ role: 'actor', actorId }).includes(id)))
          fail('PROPOSAL_INVALID', '程序回应须引用本人的待回应身份和真实可读操作来源');
        programs.validateResponse(value.responseId, value.args);seen.add(value.id);
      }
      return copy(values);
    }
    return {
      rule: HOST_RULE + (outputs ? "\n" + PRODUCT_REF_RULE : ""),
      productView: (receiver, materials) => outputs ? productRows(materials.state, receiver) : undefined,
      programOnly: input.operation !== undefined && actions.get(input.operation.actionId)?.interaction === 'program-only',
      async runProgramOnly(materials) {
        const action = actions.get(input.operation?.actionId);
        if (action?.interaction !== 'program-only') fail('WORK_PROGRAM_DIRECT_INVALID', '须显式纯程序动作');
        if (input.communications.length || input.text !== action.title)
          fail('WORK_PROGRAM_DIRECT_INVALID', '纯程序入口只接原动作标题，不组合台词或额外自由行动');
        const outcome = await this.handle({ kind: 'work_program', actionId: action.id, args: input.operation.args,
          accepted: true, basis: '玩家明确选择了声明的纯程序结算，完整条件由原程序核定。' }, materials);
        const text = outcome.sourceIds.map(id => materials.state.records.find(row => row.id === id).text).join('\n');
        materials.state.turns++;
        return { text, state: materials.state, trace: { calls: [], tasks: [], publications: [], reviews: [], adoptionReviews: [],
          normalizations: [], actorAdoptions: [], consumed: [], learned: [], workPrograms: [outcome] } };
      },
      projection,
      async prepareContextRecall(materials) {
        if(handled||input.operation||!contextRecall)return;
        const decision=contextRecall(readonlyJson({state:working.state,input,world:materials.state}));
        if(settleInvalidPromises(decision))fail('WORK_PROGRAM_CONTEXT_INVALID','记忆选择器须为同步只读函数');
        if(decision)return this.handle(copy(decision),materials);
      },
      hasResponses: responses.size > 0,
      hasUpdates: !!adoptedPrograms,
      updateView: actorId => adoptedPrograms?.forActor(actorId) ?? [],
      updateSourceView(actorId, materials, sourceIds) {
        const actual = new Set(sourceIds), readable = new Set(materials.visibleSourceIds({ role: 'actor', actorId }));
        const records = materials.state.records.filter(row => actual.has(row.id) && readable.has(row.id) &&
          ['event', 'state', 'told'].includes(row.kind) && row.knownBy.includes(actorId) && row.time <= materials.state.time);
        return (adoptedPrograms?.forActor(actorId) ?? []).map(update => ({ id: update.id,
          sources: records.filter(row => (update.sourceKinds ?? ['event', 'state', 'told']).includes(row.kind))
            .map(row => ({ sourceId: row.id, kind: row.kind })) }));
      },
      validateUpdates(actorId, values, proposal, materials) {
        const validated = adoptedPrograms.validate(actorId, values, proposal, materials);
        for (const update of validated) for (const ref of update.sourceRefs) {
          if (Object.hasOwn(ref, 'sourceId') && !ref.sourceId.startsWith(`${requestId}:material:`))
            fail('WORK_UPDATE_SOURCE_INVALID', '本人可读的历史来源不是本轮程序更新成果；按当前来源目录重核，未形成变化可省略更新',
              { kind: 'work_update_historical_source', updateId: update.id, sourceId: ref.sourceId });
        }
        return validated;
      },
      async settleUpdates(adoptions, materials, publications, adoptedStateSourceIds = []) {
        const results = [], actual = new Set([...publications.map(row => row.sourceId), ...adoptedStateSourceIds]);
        for (const { actorId, taskId, result } of adoptions) {
          const updates = adoptedPrograms.validate(actorId, result.workProgramUpdates ?? [], result, materials);
          const speeches = publications.filter(row => row.taskId === taskId && row.channel === 'told');
          for (const update of updates) {
            const records = update.sourceRefs.map(ref => {
              const sourceId = Object.hasOwn(ref, 'speechIndex') ? speeches[ref.speechIndex]?.sourceId : ref.sourceId;
              const record = materials.state.records.find(row => row.id === sourceId);
              if (!record || !actual.has(sourceId) || !['event', 'state', 'told'].includes(record.kind) ||
                  !record.knownBy.includes(actorId) || record.time > materials.state.time ||
                  Object.hasOwn(ref, 'speechIndex') && (record.speakerId !== actorId || record.text !== result.speech[ref.speechIndex].text))
                fail('WORK_UPDATE_SOURCE_INVALID', '只结算本轮实际发表、本人可读的来源，台词不冒物理成果');
              return record;
            });
            const operationId = `update:${JSON.stringify([requestId, taskId, update.id])}`;
            if (working.operations.some(row => row.operationId === operationId)) fail('WORK_OPERATION_DUPLICATE', '更新身份已处理');
            const scope = adoptedPrograms.begin({ state: working.state, requestId, baseVersion, operationId,
              update, actorId, taskId, records, worldTime: materials.state.time });
            let candidate;
            try { await execute(scope, operationId);candidate = scope.candidate(); }
            finally { scope.close(); }
            if (candidate.receipt.status === 'candidate') working.state = candidate.state;
            working.operations.push({ operationId, requestId });
            results.push({ actorId, taskId, updateId: update.id, sourceIds: records.map(row => row.id), receipt: candidate.receipt });
          }
        }
        if (results.length) { if (outputs) working.products = copy(materials.state.workProgram.products); materials.state.workProgram = copy(working); }
        return copy(results);
      },
      responseView,
      validateResponses,
      async settleResponses(adoptions, materials) {
        const results = [];
        for (const { actorId, taskId, result } of adoptions) {
          for (const value of validateResponses(actorId, result.workProgramResponses ?? [], materials)) {
            const pending = working.pendingResponses.find(row => row.id === value.id);
            const operation = { id: `response:${JSON.stringify([requestId, taskId, value.id])}`, actionId: value.responseId, args: value.args };
            const scope = programs.beginResponse({ requestId, baseVersion, state: working.state, operation,
              context: { actorId, actionId: pending.actionId, receipt: pending.receipt } });
            let candidate;
            try { await execute(scope, operation.id);candidate = scope.candidate(); }
            finally { scope.close(); }
            if (candidate.receipt.status === 'candidate') {
              working.state = candidate.state;pending.status = 'settled';
              pending.settlement = { requestId, taskId, sourceIds: copy(value.sourceIds), receipt: copy(candidate.receipt) };
              working.operations.push({ operationId: operation.id, requestId });
            }
            results.push({ actorId, taskId, responseId: value.responseId, pendingId: value.id, sourceIds: copy(value.sourceIds), receipt: candidate.receipt });
          }
        }
        if (results.length) { if (outputs) working.products = copy(materials.state.workProgram.products); materials.state.workProgram = copy(working); }
        return copy(results);
      },
      hostView: context => ({ id: declaration.id, version: declaration.version,
        ...(handled ? { handled: true } : { actions: copy(declaration.actions), operation: input.operation ?? null }),
        views: projection({ role: 'host' }, context) }),
      assertComplete() {
        if (input.operation && !handled) fail('WORK_OPERATION_UNRESOLVED', '原UI动作没有实际采用或拒绝，不能签正文');
      },
      async handle(decision, materials) {
        keys(decision, ['kind', 'actionId', 'args', 'accepted', 'basis'], 'workProgramDecision');
        if (handled) fail('WORK_OPERATION_DUPLICATE', '本轮程序动作已处理');
        if (typeof decision.accepted !== 'boolean') fail('WORK_PROGRAM_DECISION_INVALID', '须明确采用或拒绝');
        text(decision.basis, 'workProgramDecision.basis');
        const action = actions.get(decision.actionId);
        if (!action) fail('WORK_ACTION_MISSING', '未声明该程序动作');
        programs.validateAction(decision.actionId, decision.args);
        const operation = input.operation ?? { id: `${requestId}:program`, actionId: decision.actionId, args: copy(decision.args) };
        if (operation.actionId !== decision.actionId || !isDeepStrictEqual(operation.args, decision.args))
          fail('WORK_OPERATION_MISMATCH', '不得更换玩家原UI操作');
        if (working.operations.some(row => row.operationId === operation.id))
          fail('WORK_OPERATION_DUPLICATE', '该操作身份已由另一请求处理');
        let candidate, receipt;
        if (decision.accepted) {
          const scope = programs.begin({ requestId, baseVersion, state: working.state, operation,
            ...(declaration.actionContext === 'world-time@1' ? { context: { worldTime: materials.state.time } } : {}) });
          try { await execute(scope, operation.id); candidate = scope.candidate(); }
          finally { scope.close(); }
          receipt = candidate.receipt;
        } else receipt = { programId: declaration.id, programVersion: declaration.version, requestId,
          operationId: operation.id, baseVersion, status: 'not_adopted', result: { reason: decision.basis } };
        const effects = decision.accepted ? copy(projectReceipt(readonlyJson(receipt), readonlyJson({ world: materials.state,
          state: candidate.state, operation }))) : [{ text: `未执行${action.title}：${decision.basis}`,
          entityIds: [materials.work.play.playerEntityId], knownBy: [materials.work.play.playerEntityId], readerVisible: true }];
        if (!Array.isArray(effects) || !effects.length) fail('WORK_PROGRAM_PROJECTION_INVALID', '须投影实际结果或拒绝原因');
        const entityIds = new Set(materials.work.entities.map(row => row.id));
        const people = new Set(materials.work.entities.filter(row => row.kind === 'person').map(row => row.id));
        for (const row of effects) {
          keys(row, ['text', 'entityIds', 'knownBy', 'readerVisible'], 'programEffect');
          text(row.text, 'programEffect.text'); ids(row.entityIds, 'programEffect.entityIds'); ids(row.knownBy, 'programEffect.knownBy');
          if (row.entityIds.some(id => !entityIds.has(id)) || row.knownBy.some(id => !people.has(id)) || typeof row.readerVisible !== 'boolean')
            fail('WORK_PROGRAM_PROJECTION_INVALID', '结果引用无效实体、观察者或可见性');
          if (input.operation && actions.get(input.operation.actionId)?.interaction === 'program-only' &&
              (row.readerVisible !== true || row.knownBy.length !== 1 || row.knownBy[0] !== materials.work.play.playerEntityId ||
                row.entityIds.some(id => people.has(id) && id !== materials.work.play.playerEntityId)))
            fail('WORK_PROGRAM_DIRECT_INVALID', '纯程序结果只能反馈玩家自己的结算，不能写NPC事实或授知');
        }
        let products = [];
        if (outputs?.actionIds.includes(operation.actionId) && receipt.status === 'candidate') {
          const returned = projectOutputs(readonlyJson(receipt), readonlyJson({ world: materials.state, state: candidate.state, operation }));
          if (settleInvalidPromises(returned)) fail('WORK_PROGRAM_OUTPUT_INVALID', '产物project只接受同步JSON，不能返回Promise');
          products = copy(returned);
          if (!Array.isArray(products)) fail('WORK_PROGRAM_OUTPUT_INVALID', '产物project须返回JSON数组');
          const slots = new Set();
          for (const row of products) {
            keys(row, ['outputId', 'name', 'effectIndex'], 'productOutput');
            text(row.outputId, 'productOutput.outputId'); text(row.name, 'productOutput.name');
            if (slots.has(row.outputId) || !Number.isSafeInteger(row.effectIndex) || !effects[row.effectIndex])
              fail('WORK_PROGRAM_OUTPUT_INVALID', '产物槽须唯一并指实际programEffect');
            slots.add(row.outputId);
          }
        }
        // Publish only after the whole candidate and every projection has validated.
        const sourceIds = effects.map(row => materials.add({ kind: 'event', ...row, sourceIds: [], public: false }).id);
        if (candidate) working.state = candidate.state;
        if (outputs) {
          working.products = copy(materials.state.workProgram.products);
          working.products.push(...products.map(row => ({ ref: { programId: declaration.id, programVersion: declaration.version,
            operationId: operation.id, outputId: row.outputId }, name: row.name, sourceId: sourceIds[row.effectIndex] })));
        }
        if (receipt.status === 'candidate' && responses.size) {
          for (const [actorId, selected] of Object.entries(responders)) for (const responseId of selected) {
            if (!responses.get(responseId).actionIds.includes(operation.actionId)) continue;
            const observed = sourceIds.filter((_, index) => effects[index].knownBy.includes(actorId));
            if (!observed.length) continue;
            working.pendingResponses.push({ id: JSON.stringify([operation.id, actorId, responseId]), actorId, responseId,
              actionId: operation.actionId, sourceIds: observed, status: 'pending', receipt: copy(receipt) });
          }
        }
        working.operations.push({ operationId: operation.id, requestId });
        materials.state.workProgram = copy(working);
        handled = true;
        return copy({ receipt, basis: decision.basis, sourceIds });
      },
    };
}
