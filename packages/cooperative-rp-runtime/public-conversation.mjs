import { copy, fail, validateInput } from './protocol.mjs';

// 只输出原 core 正式会话。带动态人物的作品按该历史轮的收件人集合校验，不按最新世界倒推。
export function publicConversation(turns, findCompleted, work, workForTurn, inputOptions) {
  const invalid = () => fail('PUBLIC_CONVERSATION_INVALID', '已提交会话的请求关联不一致，不能恢复公开对话');
  return turns.map(turn => {
    // harness-v1/runtime的固定编码。requestId可含连字符或换行，完整保留后缀。
    const match = typeof turn.turnId === 'string' && /^turn-([1-9]\d*)-([\s\S]+)$/.exec(turn.turnId);
    if (!match) invalid();
    const version = Number(match[1]), requestId = match[2];
    const completed = findCompleted(requestId);
    if (!Number.isSafeInteger(version) || !completed?.hasTurn || completed.requestId !== requestId ||
        completed.version !== version || completed.turn?.turnId !== turn.turnId ||
        completed.input !== turn.input || completed.turn.input !== turn.input ||
        typeof turn.text !== 'string' || completed.text !== turn.text || completed.turn.text !== turn.text) invalid();
    let input;
    try { input = validateInput(JSON.parse(turn.input), workForTurn?workForTurn(completed):work, inputOptions); }
    catch { invalid(); }
    // 明确选择白名单；不spread原turn/completed，避免raw/私密材料随字段扩展外泄。
    return copy({ turnId: turn.turnId, requestId, input, text: turn.text });
  });
}
