/** 史官：保留判定、正文和调用来源，只构造提案，不提交、不重判。 */
export async function execute(packet) {
  const message = packet.messages.find((candidate) => candidate.role === 'user');
  if (!message) throw new TypeError('five-demo historian: 缺少明确交接材料');
  const { judgment, rawJudgment, text, sources } = JSON.parse(message.content);
  if (!judgment || typeof judgment !== 'object' || Array.isArray(judgment) || !Array.isArray(judgment.entries)) {
    throw new TypeError('five-demo historian: 判定必须包含 entries 数组');
  }
  if (typeof rawJudgment !== 'string' || typeof text !== 'string' || !sources || !Array.isArray(sources.calls)) {
    throw new TypeError('five-demo historian: 判定原文、正文与实际调用来源不可缺省');
  }
  const crewSource = sources.calls.find((source) => source.agentId === 'crew');
  if (!crewSource || typeof crewSource.callId !== 'string') {
    throw new TypeError('five-demo historian: 缺少正文的 crew callId');
  }
  const producer = { agentId: packet.agentId, callId: packet.callId, execution: 'program' };
  const record = {
    format: 'open-facts@1',
    rawJudgment: { text: rawJudgment, value: judgment },
    rawText: text,
    sources: { ...sources, producer },
    entries: [
      ...judgment.entries,
      { op: 'note', text, source: crewSource }
    ]
  };
  return {
    text: JSON.stringify({
      worldRecords: [record],
      metadata: { requestId: sources.requestId, turnId: sources.turnId, producer }
    })
  };
}
