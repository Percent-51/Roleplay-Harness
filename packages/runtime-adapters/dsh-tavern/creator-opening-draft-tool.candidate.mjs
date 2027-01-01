import { isDeepStrictEqual } from 'node:util';

export const OPENING_DRAFT_TOOL = 'tavern_propose_opening';
const fail = (code, message) => { throw Object.assign(Error(message), { code }); };
const nonempty = value => typeof value === 'string' && value.trim().length > 0;

/** An ephemeral author tool bound to one native card snapshot and author Session.
 * No file, library, Chat, preview, publication or RPC port is held here. */
export function createDshOpeningDraftTool({ defineTool, cardPreparation, workspace, authorSessionId, assertCurrent } = {}) {
  if (typeof defineTool !== 'function' || typeof assertCurrent !== 'function' || !nonempty(authorSessionId) ||
      !cardPreparation?.isWorkspace?.(workspace)) throw new TypeError('开场提案工具需要原作者 Session、原人物卡工作区及可信授权');
  const source = structuredClone(workspace);
  const raw = cardPreparation.raw(source), before = raw.data?.first_mes;
  const hasMirror = Object.hasOwn(raw, 'first_mes');
  if (!['chara_card_v2', 'chara_card_v3'].includes(raw.spec) || typeof before !== 'string' ||
      (hasMirror && raw.first_mes !== before)) fail('DSHT_CREATOR_DRAFT_SOURCE', '当前卡没有受支持的一致原开场');

  let proposal, toolCallId, closed = false;
  function current() {
    if (closed || assertCurrent() !== true) fail('DSHT_CREATOR_DRAFT_REVOKED', '本次开场提案的作者授权已失效');
  }

  const definition = defineTool({
    name: OPENING_DRAFT_TOOL,
    description: '引用原开场并提出一处替换。只生成可审阅的开场提案，不保存人物卡或开始试玩。',
    parameters: {
      finding: { type: 'string', required: true, description: '一个问题及它给玩家造成的具体影响' },
      evidence: { type: 'string', required: true, description: '原开场逐字引文；仅原开场为空时填空串' },
      first_mes: { type: 'string', required: true, description: '保持其他设定的新开场全文' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { staged: { type: 'boolean', required: true } } },
      render: () => [{ type: 'text', text: '开场提案已交工坊审阅，尚未保存人物卡。' }],
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      if (exec.agent?.session?.id !== authorSessionId || !nonempty(exec.callId) || exec.rootCallId !== exec.callId) {
        fail('DSHT_CREATOR_DRAFT_SESSION', '工具调用不属于本次独立作者会话的直接调用');
      }
      exec.signal.throwIfAborted();
      current();
      if (proposal) fail('DSHT_CREATOR_DRAFT_EXISTS', '本次作者调用已有开场提案');
      const { finding, evidence, first_mes } = args;
      // The SDK's root argument schema permits extra keys. Do not admit
      // a second edit contract (path, rawOperations, fields) by ignoring it.
      if (Object.keys(args).length !== 3 || !nonempty(finding) || !nonempty(first_mes) ||
          !(before.length === 0 ? evidence === '' : nonempty(evidence) && before.includes(evidence))) {
        fail('DSHT_CREATOR_DRAFT_INPUT', '开场提案需包含问题、原文逐字引文及新的开场');
      }
      const result = cardPreparation.update({ kind: 'card', card: structuredClone(source), patch: { first_mes } });
      const expected = structuredClone(raw);
      expected.data.first_mes = first_mes;
      if (hasMirror) expected.first_mes = first_mes;
      if (!isDeepStrictEqual(result.changedFields, ['first_mes']) || !isDeepStrictEqual(cardPreparation.raw(result.card), expected)) {
        fail('DSHT_CREATOR_DRAFT_DIFF', '原生预备没有产生仅修改当前开场的差异');
      }
      current();
      exec.signal.throwIfAborted();
      exec.concludeTurn();
      proposal = { finding, evidence, changes: [{ op: 'set-value', fieldId: 'first_mes', value: first_mes }] };
      toolCallId = exec.callId;
      return { staged: true };
    },
  });

  return Object.freeze({
    definition,
    readCompletedProposal({ session, firstSeq } = {}) {
      current();
      if (!proposal || session?.id !== authorSessionId || !Number.isSafeInteger(firstSeq) || firstSeq < 0) {
        fail('DSHT_CREATOR_DRAFT_TRACE', '本次作者会话没有可交付的原生开场提案');
      }
      const trace = [];
      for (let seq = firstSeq; seq < session.seq; seq++) {
        const event = session.eventAt(seq);
        if (!event) fail('DSHT_CREATOR_DRAFT_TRACE', '开场提案的原生回合记录不完整');
        if (['turn/start', 'tool/call', 'tool/result', 'turn/end'].includes(event.type)) trace.push(event);
      }
      const [start, call, result, end] = trace;
      if (trace.map(event => event.type).join(',') !== 'turn/start,tool/call,tool/result,turn/end' ||
          call.data.name !== OPENING_DRAFT_TOOL || call.data.callId !== toolCallId || call.data.step !== 1 ||
          result.data.message?.toolCallId !== toolCallId || result.data.message?.isError !== false ||
          result.data.step !== call.data.step || end.data.reason?.kind !== 'completed' ||
          [call, result, end].some(event => event.data.turn !== start.data.turn)) {
        fail('DSHT_CREATOR_DRAFT_TRACE', '原生作者回合未确认此开场工具的唯一成功调用');
      }
      return structuredClone(proposal);
    },
    close() { closed = true; proposal = undefined; toolCallId = undefined; },
  });
}
