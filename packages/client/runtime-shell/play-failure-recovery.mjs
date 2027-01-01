import { isModelContentFiltered } from '../../desktop-product/model-failure.mjs';

const missingConfiguration = new Set(['MODEL_NOT_CONFIGURED', 'AGENT_MODEL_SELECTION_MISSING',
  'SOCIAL_CHAT_MODEL_MISSING', 'MODEL_SELECTION_MISSING', 'MODEL_CREDENTIAL_MISSING', 'MODEL_CREDENTIALS_MISSING', 'MODEL_CONFIG_MISSING']);
const guidance = {
  MODEL_CONFIG_INVALID: ['模型配置需要修正', '检查已保存的接口与模型设置。', '去配置模型'],
  MODEL_HTTP_FAILED: ['模型接口未接受请求', '检查接口与凭据，或改选可用模型。', '换模型 / 检查凭据'],
  SOCIAL_CHAT_MODEL_HTTP: ['模型接口未接受请求', '检查接口与凭据，或改选可用模型。', '换模型 / 检查凭据'],
};
export function playFailureGuidance(error) {
  if (missingConfiguration.has(error?.code)) return { kind: 'configuration', message: '尚未配置模型，请到设置页填写',
    description: '保存接口、凭据与主模型后，回到这里继续；原输入已保留。', settingsLabel: '去配置模型' };
  if (isModelContentFiltered(error)) return { kind: 'filter', message: '这段内容被模型服务方拦截了',
    description: '可以换一个模型，或改写这句后再发送。', settingsLabel: '换一个模型' };
  const row = guidance[error?.code];
  if (row) return { kind: error.code === 'MODEL_CONFIG_INVALID' ? 'configuration' : 'service', message: row[0], description: row[1], settingsLabel: row[2] };
  if (['RPH_02_NO_RECEIPT', 'RUNTIME_HTTP_ERROR', 'NETWORK_ERROR', 'TRANSPORT', 'MODEL_UPSTREAM_FAILED'].includes(error?.code)
    || error?.name === 'TypeError' && /fetch|network/i.test(error.message)) return { kind: 'service', message: '网络或模型服务暂时未完成请求',
    description: error?.unknown ? '这次结果尚未确认，请先核对原请求，不要重复发送。' : '原输入已保留，可以重试。', settingsLabel: '检查 / 换模型' };
  return null;
}
export function playFailureRetryPlan(state) {
  const play = state.play;
  if (!play || state.stale || state.sendRecovery || state.closeRecovery || state.operationRecovery || state.playOperation || state.operation
    || play?.readiness !== 'ready' || play.pendingAcceptance || play.analysis?.state === 'running'
    || ['running','cancelling'].includes(play.generation.state) || play.unresolvedRequests?.length
    || play.messageMutation?.editor || play.messageMutation?.confirmation) return false;
  const target = [...(play.messageMutation?.targets ?? [])].reverse().find(row => row.kinds.includes('retry'));
  const action = play.actions.find(row => ['message:retry','rph-message-mutation:retry'].includes(row.actionId));
  if (target && action) return { kind: 'message', messageId: target.messageId };
  if (state.draft.trim() && (!state.playMethodCapabilities?.[play.runtimeId] || state.playMethodCapabilities[play.runtimeId].includes('playSubmit')))
    return { kind: 'draft' };
  return null;
}
/** A retry is either an existing saved-message action or a still-present draft, never an unresolved re-send. */
export function retryPlayFailure(controller, expectedPlay, expectedError) {
  const state = controller.getSnapshot(), play = state.play;
  if (play !== expectedPlay || (state.playError !== expectedError && play?.generation?.error !== expectedError)) return false;
  const plan = playFailureRetryPlan(state);
  if (!plan) return false;
  return plan.kind === 'message' ? controller.messageAction('retry', { messageId: plan.messageId }, play) : controller.submit({ gesture: 'click' });
}
/** Restore only the input for editing. Never submit, and never overwrite a newer draft/session. */
export function rewritePlayFailure(controller, expectedPlay, expectedError) {
  const state = controller.getSnapshot(), play = state.play;
  if (!play || play !== expectedPlay || (state.playError !== expectedError && play.generation?.error !== expectedError)) return false;
  if (!state.draft.trim()) {
    const input = [...play.messages].reverse().find(row => row.role === 'user');
    if (input?.text) controller.setDraft(input.text);
  }
  return true;
}
