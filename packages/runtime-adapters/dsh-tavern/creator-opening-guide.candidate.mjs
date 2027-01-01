import { randomUUID } from 'node:crypto';
import { createCreatorProjectSession } from '../../../scripts/creator-project-session.mjs';
import { createCreatorDocumentWorkbenchClient } from '../../../scripts/creator-document-public-view.mjs';
import { DSH_NEW_DRAFT_FIELDS, dshBlankCreatorSource } from './creator-new-work.candidate.mjs';

const questionShape = '{"kind":"question","text":"一个会改变玩家位置或开场的具体问题"}';
const draftShape = '{"kind":"draft","fields":{"name":"…","player":"…","description":"…","personality":"…","scenario":"…","first_mes":"…"}}';
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const text = value => typeof value === 'string' && Boolean(value.trim());
const hasCommittedDraft = state => state.authorRecords.suggestions.some(item => item.origin === 'model');

function guideReply(raw, mayAsk) {
  let value;
  try { value = typeof raw === 'string' ? JSON.parse(raw) : null; }
  catch { fail('DSHT_OPENING_GUIDE_REPLY', '制作助手没有返回可读取的开场草案或问题'); }
  if (mayAsk && exact(value, ['kind', 'text']) && value.kind === 'question' && text(value.text)) {
    return { kind: 'question', text: value.text.trim() };
  }
  if (!exact(value, ['kind', 'fields']) || value.kind !== 'draft' || !exact(value.fields, DSH_NEW_DRAFT_FIELDS) ||
      !DSH_NEW_DRAFT_FIELDS.every(key => text(value.fields[key])) || value.fields.name !== value.fields.name.trim()) {
    fail('DSHT_OPENING_GUIDE_REPLY', '制作助手没有返回完整的六项开场草案');
  }
  return { kind: 'draft', changes: DSH_NEW_DRAFT_FIELDS.map(fieldId => ({ op: 'set-value', fieldId, value: value.fields[fieldId] })) };
}

function validateRevision(changes) {
  if (!Array.isArray(changes) || changes.length !== DSH_NEW_DRAFT_FIELDS.length ||
      !DSH_NEW_DRAFT_FIELDS.every(key => changes.some(change => exact(change, ['op', 'fieldId', 'value']) &&
        change.op === 'set-value' && change.fieldId === key && text(change.value) && (key !== 'name' || change.value === change.value.trim())))) {
    fail('DSHT_OPENING_GUIDE_DRAFT', '请保留六个完整字段；只替换要修订的值');
  }
}

/** Trusted, standalone blank project. `project` is a private publication port, not a client DTO. */
export function createDshOpeningGuideProject({ dataRoot, io, call, assertCurrent } = {}) {
  if (typeof call !== 'function' || typeof assertCurrent !== 'function') throw new TypeError('原生助手和当前作者授权必填');
  let replyForStore, busy = false, closed = false;
  let brief = null, question = null, answer = null, draftReplyReceived = false;
  const session = createCreatorProjectSession({ dataRoot, io, ...dshBlankCreatorSource(), call(agentId) {
    if (agentId !== 'creator-document' || replyForStore === undefined) throw new Error('未收到该项目的原生草案');
    const reply = replyForStore;
    replyForStore = undefined;
    return reply;
  } });
  const { projectId } = session.getState();
  const workbench = createCreatorDocumentWorkbenchClient({ session });
  const current = operation => assertCurrent({ operation, projectId });

  async function run(operation, task) {
    if (closed) fail('DSHT_OPENING_GUIDE_CLOSED', '工坊项目已关闭');
    if (busy) fail('DSHT_OPENING_GUIDE_BUSY', '工坊正处理上一次操作');
    busy = true;
    try { await current(operation); return await task(); }
    finally { busy = false; }
  }

  const authoring = Object.freeze({
    async getState() {
      await current('state');
      const state = await workbench.getState();
      return { state, guide: structuredClone({ brief, question, answer, drafted: hasCommittedDraft(state), busy }) };
    },
    submit(input) {
      const request = structuredClone(input);
      return run('model', async () => {
        if (draftReplyReceived) {
          if (hasCommittedDraft(session.getState())) fail('DSHT_OPENING_GUIDE_DRAFTED', '已有开场草稿，请直接审改差异');
          fail('DSHT_OPENING_GUIDE_TURN', '本次制作请求已派发，请核对项目记录，不重复请求');
        }
        const replying = question !== null;
        if (!exact(request, replying ? ['text', 'replyTo'] : ['text']) || !text(request.text) ||
            (replying && request.replyTo !== question.id)) {
          fail('DSHT_OPENING_GUIDE_INPUT', replying ? '请回答当前开场问题' : '请写一句你想做的作品');
        }
        const submitted = request.text.trim();
        const mayAsk = !replying;
        const context = replying ? { brief, clarification: { question: question.text, answer: submitted } } : { brief: submitted };
        const response = await call('creator-document', [
          { role: 'system', content: [
            '你是游戏外 RP 工坊的制作助手。保留作者明确的身份、气氛和边界。给玩家一个具体处境与可选行动，不替玩家行动或发言。',
            'player 是玩家位置；scenario 须让该位置在场景中成立；first_mes 写能直接开始玩的第一幕，不把提纲或提问写进卡。',
            mayAsk ? `只有一个答案会明显改变开场时才问一句，返回 ${questionShape}；条件够用直接写草案。` : '已经澄清过一次：据回答给出完整草案，未指定的可逆细节由你补全。',
            `草案返回 ${draftShape}。仅返回对应 JSON。无需调用工具，不能入库或切换游戏。`,
          ].join('\n') },
          { role: 'user', content: JSON.stringify(context) },
        ], { turn: replying ? 'answer' : 'brief' });
        await current('model');
        const reply = guideReply(response, mayAsk);
        if (reply.kind === 'question') {
          brief = submitted;
          question = { id: randomUUID(), text: reply.text };
          return { kind: 'question', question: { ...question } };
        }
        if (replying) answer = submitted;
        else brief = submitted;
        // Dispatch is spent even if the ledger write fails. The guide's
        // drafted flag comes from the ledger, including explicit reconciliation.
        draftReplyReceived = true;
        replyForStore = JSON.stringify({ changes: reply.changes });
        try {
          const authorInput = replying ? `${brief}\n\n补充：${answer}` : brief;
          const proposal = await workbench.propose({ mode: 'model', authorInput, targetSelection: [...DSH_NEW_DRAFT_FIELDS] });
          return { kind: 'proposal', proposal };
        } finally { replyForStore = undefined; }
      });
    },
    proposeDraftRollback(createInput) {
      return run('propose', async () => {
        const state = await workbench.getState();
        if (state.version === 0 || state.proposal !== null || state.status !== 'idle')
          fail('AUTHOR_DRAFT_ACTION_PENDING', '请先核对原引导结果与当前提案。');
        const input = createInput(state);
        if (input?.mode !== 'author') fail('AUTHOR_DRAFT_INPUT_INVALID', '回滚只接受本项目的手工提案。');
        return workbench.propose(input);
      });
    },
    revise(binding, changes) {
      const snapshot = structuredClone({ binding, changes });
      return run('revise', () => {
        validateRevision(snapshot.changes);
        return workbench.revise(snapshot.binding, snapshot.changes);
      });
    },
    confirm: binding => {
      const snapshot = structuredClone(binding);
      return run('confirm', () => workbench.confirm(snapshot));
    },
    reject: (binding, reason) => {
      const snapshot = structuredClone({ binding, reason });
      return run('reject', () => workbench.reject(snapshot.binding, snapshot.reason));
    },
    reconcile: () => run('reconcile', () => workbench.reconcile()),
  });
  return Object.freeze({ projectId, workbench: authoring,
    project: Object.freeze({ getState: session.getState, exportConfirmed: session.exportConfirmed }),
    async close() {
      if (closed) return;
      if (busy) fail('DSHT_OPENING_GUIDE_BUSY', '当前操作结束后才能关闭工坊');
      busy = true;
      try { await session.close(); closed = true; } finally { busy = false; }
    },
  });
}
