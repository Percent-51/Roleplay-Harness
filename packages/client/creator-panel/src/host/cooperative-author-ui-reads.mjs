import { isDeepStrictEqual } from 'node:util';
import { validateCooperativeWorkUiDeclaration } from '../../../runtime-shell/cooperative-work-ui-declaration.mjs';
import { createWorkUiEventSnapshot } from '../../../../cooperative-rp-runtime/work-ui-event-snapshot.mjs';

export const authorUiError = (code, message, statusCode = 409) => Object.assign(new Error(message), { code, publicMessage: message, statusCode });
const fail = (...args) => { throw authorUiError(...args); };
export const exactAuthorUiInput = (value, required, optional = []) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || required.some(key => !Object.hasOwn(value, key)) ||
    Object.keys(value).some(key => !required.includes(key) && !optional.includes(key)))
    fail('INVALID_RUNTIME_INPUT', '须提供准确作者程序面输入。', 400);
};
const identity = value => typeof value === 'string' && value.trim().length > 0;
const bindingKeys = ['workId', 'workVersion', 'instanceId', 'surfaceId'];
function bindingShape(binding) {
  exactAuthorUiInput(binding, bindingKeys);
  if (!bindingKeys.every(key => identity(binding[key]))) fail('WORK_UI_BINDING_MISMATCH', '作者程序面须有完整准确绑定。');
}

/** 只定位原owner当前唯一row；内部取准确Work，不把inspect/state暴露给请求者。 */
export function resolveAuthorUiRow(getBindings, target, requestedBinding) {
  exactAuthorUiInput(target, ['runtimeId', 'workId', 'sessionId']);
  if (target.runtimeId !== 'cooperative-rp-runtime' || !identity(target.workId) || !identity(target.sessionId))
    fail('WORK_UI_BINDING_MISMATCH', '须指定准确 Living-World 作品和会话。');
  const rows = getBindings().filter(row => row.workId === target.workId && row.sessionId === target.sessionId);
  if (rows.length !== 1) fail('INSTANCE_NOT_BOUND', '未找到当前owner的唯一准确作者会话。', 404);
  const row = rows[0], inspected = row.runtime.inspect(), work = inspected.work;
  if (work.id !== row.workId || row.runtime.instanceId !== row.sessionId)
    fail('WORK_UI_BINDING_MISMATCH', '原实例完整Work或会话身份已改变。');
  const declaration = validateCooperativeWorkUiDeclaration(row.workUi, row);
  if (declaration.state !== 'declared') fail('WORK_UI_RESOURCE_UNAVAILABLE', '此准确作品未声明程序面。', 404);
  if (requestedBinding) {
    bindingShape(requestedBinding);
    if (requestedBinding.workVersion !== work.version || !declaration.surfaces.some(binding => isDeepStrictEqual(binding, requestedBinding)))
      fail('WORK_UI_BINDING_MISMATCH', '作者程序面与当前完整Work声明不一致。');
    const surface = row.runtime.createWorkSurface(requestedBinding.surfaceId);
    const canonical = inspected.state.workProgram?.binding?.surfaces?.find(row => row.id === requestedBinding.surfaceId);
    if (!isDeepStrictEqual(surface.binding, requestedBinding) || ['actions', 'views'].some(key => !Array.isArray(surface[key]) ||
      surface[key].some(id => !identity(id)) || new Set(surface[key]).size !== surface[key].length ||
      !isDeepStrictEqual(surface[key], canonical?.[key])))
      fail('WORK_UI_BINDING_MISMATCH', '真实原surface与准确声明不一致。');
    return { row, work, declaration, surface };
  }
  return { row, work, declaration };
}

export function readAuthorUiRecovery({ row, surface }) {
  const ledger = row.runtime.readRequests();
  if (ledger.workId !== surface.binding.workId || ledger.workVersion !== surface.binding.workVersion || ledger.instanceId !== surface.binding.instanceId)
    fail('WORK_UI_BINDING_MISMATCH', '恢复原账与当前作者程序面不一致。');
  const requests = [], seen = new Set();
  for (const record of ledger.requests) {
    const operation = record.input?.operation;
    if (!operation || operation.surfaceId !== surface.binding.surfaceId) continue;
    if (!identity(record.requestId) || !identity(operation.id) || !surface.actions.includes(operation.actionId) || seen.has(record.requestId))
      fail('WORK_UI_RECOVERY_INVALID', '恢复原账动作身份与准确声明不一致。');
    seen.add(record.requestId);
    if (!['unknown', 'running'].includes(record.status)) continue;
    requests.push({ requestId: record.requestId, operationId: operation.id, actionId: operation.actionId,
      status: record.status === 'running' ? 'accepted' : 'unknown' });
  }
  return { binding: structuredClone(surface.binding), requests };
}

export function createCooperativeAuthorUiReads({ getBindings }) {
  if (typeof getBindings !== 'function') throw new TypeError('Original owner getBindings required');
  const resolve = binding => {
    bindingShape(binding);
    return resolveAuthorUiRow(getBindings, { runtimeId: 'cooperative-rp-runtime', workId: binding.workId, sessionId: binding.instanceId }, binding);
  };
  return {
    authorProgramRecoveryRead(input) {
      exactAuthorUiInput(input, ['binding']);
      return readAuthorUiRecovery(resolve(input.binding));
    },
    async authorProgramCommittedRead(input) {
      exactAuthorUiInput(input, ['binding', 'viewIds'], ['requestId', 'version']);
      const { row, surface } = resolve(input.binding);
      if (!Array.isArray(input.viewIds) || !input.viewIds.length || new Set(input.viewIds).size !== input.viewIds.length ||
        input.viewIds.some(id => !identity(id) || !surface.views.includes(id)) ||
        input.requestId !== undefined && !identity(input.requestId) ||
        input.version !== undefined && (!Number.isSafeInteger(input.version) || input.version < 0))
        fail('WORK_UI_SNAPSHOT_INVALID', '须选择获准非空唯一读面及有效原request/version。');
      const snapshots = createWorkUiEventSnapshot({ binding: surface.binding, viewIds: input.viewIds,
        client: { read: viewId => surface.transport.read({ binding: surface.binding, viewId }) },
        readPublicFrame: () => ({ ...row.runtime.readPublicFrame(), binding: surface.binding }) });
      const snapshot = await snapshots.read({ requestId: input.requestId });
      const requestOutcome = input.requestId === undefined ? null : await surface.transport.readRequest({ binding: surface.binding, requestId: input.requestId });
      if (requestOutcome && (!isDeepStrictEqual(requestOutcome.binding, surface.binding) || requestOutcome.requestId !== input.requestId ||
        !['completed', 'failed', 'cancelled', 'accepted', 'unknown'].includes(requestOutcome.status)))
        fail('WORK_UI_OUTCOME_INVALID', '原恢复结果不属于同一request与binding。');
      if (requestOutcome?.status === 'completed' && snapshot.events[2].value.businessCommitted !== true)
        fail('WORK_UI_REQUEST_COMMIT_MISSING', '原请求显示完成，但公开正文没有同request提交。');
      if (input.version !== undefined && snapshot.version !== input.version)
        fail('WORK_UI_SNAPSHOT_CHANGED', '正文与UI不是原提交版本，请明确读取核对，不重做动作。');
      if (row.runtime.readPublicFrame().version !== snapshot.version)
        fail('WORK_UI_SNAPSHOT_CHANGED', '恢复查询与正文读取跨了提交头，请明确读取核对。');
      if (requestOutcome && ['failed', 'cancelled'].includes(requestOutcome.status)) {
        const request = row.runtime.readRequests().requests.find(row => row.requestId === input.requestId);
        if (request?.error) requestOutcome.error = structuredClone(request.error);
      }
      return { snapshot, requestOutcome };
    },
  };
}
