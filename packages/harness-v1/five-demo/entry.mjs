/**
 * five-demo：前台 → 馆长 → 法官 → 剧组 → 史官。
 * 三个 model 与两个 program 各通过独立 api.call 执行。
 * entry 读权威 records、交接实际产物，最后原样 propose；唯一提交仍由宿主完成。
 */
import seed from './content/seed.json' with { type: 'json' };

export const RECORD_FORMAT = 'open-facts@1';

export async function run(api) {
  const ask = (agentId, payload) => api.call(agentId, [
    { role: 'user', content: JSON.stringify(payload) }
  ]);
  const sourceOf = (agentId, result) => ({ agentId, callId: result.callId, execution: result.execution });

  const front = await ask('front', { input: api.turn.input });
  const intent = parseJson(front.text, 'front');

  // 显式交接的 records 与馆长声明自动取得的 records 来自同一接纳版本。
  // 两条读取都属于权威账本，不能从会话里的 worldRecord 复制。
  const records = api.readRecords();
  const curator = await ask('curator', { seed, records, intent });
  const materials = parseJson(curator.text, 'curator');

  // 法官调用时，剧组的正文尚不存在。
  const judge = await ask('judge', { intent, materials });
  const judgment = parseJson(judge.text, 'judge');
  const crew = await ask('crew', { intent, judgment });

  const historian = await ask('historian', {
    judgment,
    rawJudgment: judge.text,
    text: crew.text,
    sources: {
      requestId: api.turn.requestId,
      turnId: api.turn.turnId,
      calls: [sourceOf('front', front), sourceOf('curator', curator), sourceOf('judge', judge), sourceOf('crew', crew)]
    }
  });
  api.propose(parseJson(historian.text, 'historian'));
  api.emitText(crew.text);
}

function parseJson(text, layer) {
  try {
    const parsed = JSON.parse(text);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch (cause) {
    throw new Error(`five-demo entry: ${layer} 没有返回 JSON 对象`, { cause });
  }
  throw new Error(`five-demo entry: ${layer} 没有返回 JSON 对象`);
}
