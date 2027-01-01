import { hostError } from './batch1-02-host-support.mjs';

// One binding per guided author run, shared by every tool projection in that run.
export function bindGuidedQuestions(ask, publishedIds) {
  let remaining = 3;
  return Object.assign(async (input, context) => {
    const count = Array.isArray(input?.questions) ? input.questions.length : 0;
    if (count > remaining) {
      throw Object.assign(hostError('AGENT_GUIDED_QUESTION_LIMIT',
        '本轮累计最多 3 题，本组未保存。请停止发题，已有问答请作者逐组提交或跳过。'), { recoverableTool: true });
    }
    // Reserve before awaiting. The project inbox resolves only after atomic publication;
    // later cancellation or failure to deliver the receipt must not refund saved questions.
    remaining -= count;
    let receipt;
    try {
      receipt = await ask(input, context);
    } catch (error) {
      remaining += count;
      throw error;
    }
    // Capture the project store's receipt before tool projection or spilling.
    if (receipt?.status === 'awaiting_user_answer' && receipt.interaction?.status === 'pending' &&
        receipt.interaction.interactionId === receipt.interactionId && receipt.interactionId)
      publishedIds?.add(receipt.interactionId);
    return receipt;
  }, {
    description: ask.description + ' 本轮各组累计最多 3 题。已保存的组不要重发，请作者在问答卡上提交或跳过。',
    parameters: ask.parameters,
  });
}
