import { copy, fail, ids, keys, list, text } from './protocol.mjs';
import { createWorkPrograms } from './work-programs.mjs';

// Trusted author implementations. This is a candidate calculator, not a new store or model role.
export function createAdoptedWorkPrograms({ id, version, updates, actors, implementations }) {
  text(id, 'adoptedPrograms.id');text(version, 'adoptedPrograms.version');
  if (!Array.isArray(updates) || !updates.length) fail('WORK_UPDATE_INVALID', '须声明实际需要的更新');
  const declared = copy(updates), permissions = copy(actors);
  for (const row of declared) {
    keys(row, ['id', 'description', 'inputSchema', 'sourceKinds'], 'workUpdate');text(row.id, 'update.id');text(row.description, 'update.description');
    if (row.sourceKinds !== undefined && (!Array.isArray(row.sourceKinds) || !row.sourceKinds.length ||
        new Set(row.sourceKinds).size !== row.sourceKinds.length || row.sourceKinds.some(kind => !['event', 'state', 'told'].includes(kind))))
      fail('WORK_UPDATE_INVALID', '来源种类只支持已采用事件、状态或本人陈述');
  }
  keys(permissions, Object.keys(permissions), 'updateActors');
  for (const [actorId, selected] of Object.entries(permissions)) {
    text(actorId, 'update.actorId');ids(selected, 'updateActors');
    if (selected.some(key => !declared.some(row => row.id === key))) fail('WORK_UPDATE_INVALID', '人物引用未声明更新');
  }
  const programs = createWorkPrograms({ id, version,
    actions: declared.map(row => ({ ...row, title: row.description })), views: [],
    implementations: { actions: implementations, views: {} } });
  function forActor(actorId) { return copy(declared.filter(row => permissions[actorId]?.includes(row.id))); }
  function validate(actorId, values, proposal, materials) {
    const available = new Set(forActor(actorId).map(row => row.id)), seen = new Set();
    for (const row of list(values, 'proposal.workProgramUpdates')) {
      keys(row, ['id', 'args', 'sourceRefs'], 'workProgramUpdate');text(row.id, 'update.id');
      if (!available.has(row.id) || seen.has(row.id)) fail('WORK_UPDATE_DENIED', '本人只可提出已声明的不同更新');
      programs.validateAction(row.id, row.args);seen.add(row.id);
      if (!Array.isArray(row.sourceRefs) || !row.sourceRefs.length) fail('WORK_UPDATE_SOURCE_INVALID', '更新须有实际来源引用');
      const refs = new Set();
      for (const ref of row.sourceRefs) {
        keys(ref, ['speechIndex', 'sourceId'], 'update.sourceRef');
        if (Object.hasOwn(ref, 'speechIndex') === Object.hasOwn(ref, 'sourceId'))
          fail('WORK_UPDATE_SOURCE_INVALID', '每个引用只选本人台词索引或实际来源');
        if (Object.hasOwn(ref, 'speechIndex')) {
          if (!Number.isSafeInteger(ref.speechIndex) || ref.speechIndex < 0 || !proposal.speech[ref.speechIndex])
            fail('WORK_UPDATE_SOURCE_INVALID', '台词引用须属于本提案');
          if (declared.find(entry => entry.id === row.id).sourceKinds?.includes('told') === false)
            fail('WORK_UPDATE_SOURCE_INVALID', '这项更新需要实际结果，不能用台词签完成');
        } else {
          text(ref.sourceId, 'update.sourceId');
          if (!materials.visibleSourceIds({ role: 'actor', actorId }).includes(ref.sourceId))
            fail('WORK_UPDATE_SOURCE_INVALID', '来源本人不可读');
        }
        const key = JSON.stringify(ref);
        if (refs.has(key)) fail('WORK_UPDATE_SOURCE_INVALID', '重复来源引用');refs.add(key);
      }
    }
    return copy(values);
  }
  return { declaration: copy({ id, version, updates: declared, actors: permissions }), forActor, validate,
    begin({ state, requestId, baseVersion, operationId, update, actorId, taskId, records, worldTime }) {
      const kinds = declared.find(row => row.id === update.id)?.sourceKinds ?? ['event', 'state', 'told'];
      if (records.some(row => !kinds.includes(row.kind))) fail('WORK_UPDATE_SOURCE_INVALID', '更新来源种类不符合本作完成条件');
      return programs.begin({ state, requestId, baseVersion,
        operation: { id: operationId, actionId: update.id, args: update.args },
        context: { requestId, actorId, taskId, sourceIds: records.map(row => row.id), records: copy(records), worldTime } });
    } };
}
