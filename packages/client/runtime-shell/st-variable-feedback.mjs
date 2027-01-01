// SPDX-License-Identifier: AGPL-3.0
// These codes describe the update, not whether the host saved the turn.
const reasons = new Map([
  ['ST_VARIABLE_PATH', '要改的数值项与当前存档不匹配'],
  ['ST_VARIABLE_TEST', '当前数值不满足修改条件'],
  ['ST_VARIABLE_PATCH', '数值改动的格式或类型不对'],
  ['ST_VARIABLE_JSON', '数值内容无法读取'],
  ['ST_VARIABLE_PARSE', '数值更新格式无法识别'],
  ['ST_VARIABLE_INCOMPLETE', '数值更新内容不完整'],
  ['ST_VARIABLE_DIALECT_CONFLICT', '同一条回复使用了冲突的更新方式'],
  ['ST_VARIABLE_SHIM_REQUIRED', '当前还不支持这项数值操作'],
  ['ST_MVU_SYNTAX', '数值修改指令不完整或格式不对'],
  ['ST_MVU_NUMBER', '回复里的数值增减无法用于当前存档'],
  ['ST_MVU_ARRAY', '回复要修改的列表不存在或格式不对'],
  ['ST_MVU_PATH', '回复要修改的项目与当前存档不匹配'],
  ['ST_MVU_INSERT', '回复要添加的项目与当前列表或记录不匹配'],
  ['ST_MVU_ARGUMENTS', '回复里的数值修改参数不完整或多了内容'],
  ['ST_MVU_VALUE', '回复里的数值内容无法读取'],
  ['ST_MVU_COMMAND', '这部作品使用的数值修改指令暂不支持'],
  ['ST_MVU_TOOL_INVALID', '模型给出的数值修改格式不对'],
  ['ST_MVU_DELIVERY_INVALID', '模型没有按作品要求同时给出正文和数值更新'],
  ['ST_MVU_DENIED', '这次不能使用作品的数值更新功能，请核对作品版本和授权'],
  ['ST_MVU_SCHEMA_VALIDATION', '数值不符合这部作品的规则'],
]);

export function stVariableIssue(code) {
  return reasons.get(code);
}

export function stVariableFailure(error) {
  const reason = error?.code === 'ST_MODEL_RESPONSE' ? '模型没有返回可用的正文' : stVariableIssue(error?.code);
  if (!reason) return;
  if (error.unknown || error.saveState === 'unknown' || (error.modelInvoked && !error.saveState))
    return '保存结果还没确认，请先核对原档，不要重复发送。';
  if (error.committed || error.saveState === 'saved')
    return '本次内容已保存。请核对原档中的正文和数值，不要重复发送。';
  if (error.saveState === 'not-committed') {
    const cost = error.modelInvoked === true ? '已调用模型，再发可能再次计费。' : '';
    return reason + '。本次内容未保存，请先核对原档。' + cost;
  }
  return reason + '。请先核对当前状态。';
}
