const reasons = {
  PLAY_ACTION_STALE: '这条消息或保存版本已经改变，请读取当前状态后重新选择消息。',
  REVISION_STALE: '存档版本已经改变，请读取当前状态后再操作。',
  TURN_BUSY: '这条回复仍在生成或结算，请等它完成后再操作。',
  TURN_NOT_FOUND: '这条消息已经不在当前存档里，请读取当前会话后重新选择。',
  PLAY_OPERATION_UNSUPPORTED: '宿主未提供这条消息的操作能力，请保留原消息或选择已支持的楼层。',
  PLAY_SCOPE_INVALID: '这次操作不属于当前会话，请重新打开正确的存档后再操作。',
};
export function messageOperationReason(error) {
  if (!error || !['playAction', 'playFork', 'playExport'].includes(error.operation)) return undefined;
  return reasons[error.code] ?? (error.message && error.message !== '运行请求失败，请读取当前状态后再操作。'
    ? error.message : `宿主未完成这次${error.operation === 'playFork' ? '分叉' : error.operation === 'playExport' ? '导出' : '消息操作'}（${error.code}），请读取当前状态核对原请求。`);
}
