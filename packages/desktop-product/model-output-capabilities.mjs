// Product /v1/responses: R064 call 5 violated the schema (structured-output-r064-20261202).
// The hidden-key probe used Codex's internal /backend-api/codex/responses; it is not product capability evidence.
export const structuredOutputSupport = Object.freeze({
  'anzhiyu/deepseek-v4.1-flash-1017': Object.freeze({ chat: 'untested', responses: 'untested',
    jsonObject: Object.freeze({ chat: 'enforced', responses: 'untested' }),
    tools: Object.freeze({ chat: 'enforced', responses: 'untested' }),
    evidence: Object.freeze({ probedAt: '2026-12-06T03:39:00+08:00',
      request: 'POST http://127.0.0.1:3425/v1/chat/completions; reasoning={effort:off}; json_object; tools=[submit_settlement]+tool_choice（四次分别探测）',
      response: '均HTTP 200；json_object正文为合法JSON；工具提交finish_reason=tool_calls，参数为合法JSON；reasoning_content物理隔离；单独off仍返回约80 reasoning tokens',
      probes: Object.freeze([
        { id: 1, reasoning: { effort: 'off' }, httpStatus: 200, durationSeconds: 7.8,
          finishReason: 'stop', content: '纯合法JSON', reasoningTokens: '~80' },
        { id: 2, response_format: { type: 'json_object' }, httpStatus: 200, durationSeconds: 8.4,
          finishReason: 'stop', content: '纯合法JSON' },
        { id: 3, reasoning: { effort: 'off' }, response_format: { type: 'json_object' }, httpStatus: 200,
          content: '纯合法JSON' },
        { id: 4, tools: ['submit_settlement'], tool_choice: '强制提交工具', httpStatus: 200,
          durationSeconds: 7.7, finishReason: 'tool_calls', arguments: '纯合法JSON，与reasoning_content物理隔离' },
      ]),
      source: '本任务负责人提供的2026-12-06 03:39实测记录' }) }),
  'tianxun/deepseek-v4.1-flash': Object.freeze({ chat: 'untested', responses: 'ignored' }),
  'yizhichun/gpt-6.1-sol': Object.freeze({ chat: 'ignored', responses: 'ignored' }),
  'yizhichun/deepseek-v4.1-flash': Object.freeze({ chat: 'ignored', responses: 'ignored' }),
  '1/gpt-6.1-sol': Object.freeze({ chat: 'ignored', responses: 'ignored' }),
  '2-2/gpt-6.1-sol': Object.freeze({ chat: 'ignored', responses: 'ignored' }),
});

export function modelStructuredOutputSupport({ provider, model }) {
  const key = provider === 'magpie' ? model : `${provider}/${model}`;
  return Object.hasOwn(structuredOutputSupport, key) ? structuredOutputSupport[key]
    : { chat: 'untested', responses: 'untested' };
}

// 实测修正只能加宽目录能力，不能删除或禁用目录已声明的档位。
// 目录少报不等于模型不支持；每项补充都必须附本次真实探测的请求与响应出处。
export const reasoningEffortAdditions = Object.freeze({
  'anzhiyu/deepseek-v4.1-flash-1017': Object.freeze({ efforts: Object.freeze(['off']),
    evidence: structuredOutputSupport['anzhiyu/deepseek-v4.1-flash-1017'].evidence }),
  'tianxun/deepseek-v4.1-flash': Object.freeze({
    efforts: Object.freeze(['off']),
    evidence: Object.freeze({
      probedAt: '2026-12-01T21:38:09.793Z',
      request: 'POST /v1/chat/completions; stream=false; max_tokens=4096; reasoning={effort:off}; coins 支付两枚的结算形状',
      response: 'HTTP 200; finish_reason=stop; 非空合法 JSON; stateDelta.coins.add=-2; completion_tokens=28',
      path: 'settlement-reasoning-effort-20261202/TIANXUN-PROBE.json',
    }),
  }),
});

/** 将接口声明归入既有目录形状，保持接口给出的从低到高顺序。 */
export function catalogModelReasoning(model) {
  const efforts = model.reasoning?.efforts
    ?? model.supported_reasoning_levels?.map(row => ({ id: row.effort }))
    ?? model.reasoning_levels?.map(id => ({ id }));
  return efforts === undefined ? undefined : { efforts };
}

export function modelReasoningEfforts({ provider, model }, catalog) {
  const descriptor = catalog?.groups?.find(row => row.id === provider)?.models?.find(row => row.id === model);
  const declared = descriptor?.reasoning?.efforts ?? [];
  const key = provider === 'magpie' ? model : `${provider}/${model}`;
  const additions = Object.hasOwn(reasoningEffortAdditions, key) ? reasoningEffortAdditions[key].efforts : [];
  return [...declared, ...additions.filter(id => !declared.some(row => row.id === id)).map(id => ({ id }))];
}

/** 使用目录顺序选择最低合法档；未知能力不猜测关闭推理的语法。 */
export function resolveModelReasoningEffort(efforts, requested, { settlement = false } = {}) {
  const lowest = efforts.find(row => row.id === 'off')?.id
    ?? efforts.find(row => row.id === 'none')?.id ?? efforts[0]?.id;
  if (settlement) return lowest;
  if (requested === undefined || efforts.some(row => row.id === requested)) return requested;
  if (requested === 'off' || requested === 'none') return lowest;
  if (efforts.length) {
    const message = '这个模型不支持当前推理档位，请刷新模型能力信息或改选可用模型。';
    throw Object.assign(new Error(message), { code: 'MODEL_REASONING_UNSUPPORTED', publicMessage: message, retryable: false });
  }
  return requested;
}

// 岗位档位是本次生成控制，不是 provider/model 身份；未经目录或实测确认不猜 off。
export function livingWorldReasoning(route, role, mode, catalog) {
  const efforts = modelReasoningEfforts(route, catalog);
  if (route.reasoningEffort !== undefined) {
    const value = resolveModelReasoningEffort(efforts, route.reasoningEffort);
    if (value === undefined) throw Object.assign(new Error('当前岗位没有可用的低推理档位'), { code: 'MODEL_REASONING_UNSUPPORTED' });
    return value;
  }
  if (role === 'chronicler' && ['chronicler', 'structured'].includes(mode) || role === 'actor' && mode === 'structured')
    return resolveModelReasoningEffort(efforts, undefined, { settlement: true });
}
