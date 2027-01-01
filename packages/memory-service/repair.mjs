import { memoryError } from './index.mjs';

/** 通用持久同步门面：来源由原生适配器核验，此处不猜人物/完成资格。 */
export function createRepairCoordinator({ service }) {
  const methods = ['stageRepair', 'pendingRepairs', 'recordRepairFailure', 'syncSaved'];
  if (!service || methods.some(method => typeof service[method] !== 'function')) {
    throw memoryError('MEMORY_REPAIR_BINDING', '持久repair需要v1服务的意图/事务接口');
  }
  return {
    pending: scope => service.pendingRepairs(scope),
    async synchronize(scope, sources, { completedAssistantId = null, repairIds = [], retainedAssistantIds = null, identityBindings = null, contentEvidence } = {}) {
      // stage成功之后再调用来源事务；其失败不会丢掉原生完成与当前来源意图。
      const staged = service.stageRepair(scope, sources, { completedAssistantId, retainedAssistantIds, identityBindings });
      if (staged.status === 'unchanged') {
        if (contentEvidence === undefined) return { added: 0, active: sources.length, unchanged: true };
        // 原v1全文未变仍可能是首次v2核证；不伪造repair意图或保存过时native证明。
        return service.syncSaved(scope, sources, { completedAssistantId, repairIds, retainedAssistantIds, contentEvidence });
      }
      const allIds = [...new Set([...repairIds, staged.repairId])];
      try {
        return service.syncSaved(scope, sources, { completedAssistantId, repairIds: allIds, retainedAssistantIds, contentEvidence });
      } catch (error) {
        try { service.recordRepairFailure(scope, staged.repairId, error); }
        catch (recordError) { error.repairDiagnosticError = recordError; }
        // 保留原始Error身份和code；持久pending即使错误元数据写入失败也仍存在。
        throw error;
      }
    },
    async resolve(scope, sources, { completedAssistantIds = [], repairIds, retainedAssistantIds = null, contentEvidence }) {
      // 仅用于适配器已重读核当前原生来源后的修复，无任何模型或业务重放。
      return service.syncSaved(scope, sources, { completedAssistantIds, repairIds, retainedAssistantIds, contentEvidence });
    },
  };
}
