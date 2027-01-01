// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE and ./NOTICE.md.
// Adapted from deepseek-harness packages/plan/plan-mode to a durable host
// scope. Upstream keeps plan mode in the session log and reviews the exit via
// user-questions; this scope stores the blueprint, revisions and feedback in
// plan.json while preserving the same enter / present / approve-or-revise loop.
import { join, resolve } from 'node:path';
import { createScopeJsonStore } from './vendor/scope-json-store.mjs';

export const PLAN_STATUSES = Object.freeze(['idle', 'planning', 'awaiting_approval', 'approved', 'rejected']);
const SCHEMA = 'dsh-plan@1';
const DECISIONS = Object.freeze(['approve', 'revise', 'reject']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (code, message) => { throw Object.assign(new Error(message), { code, recoverableTool: true }); };
const invalidStore = message => { throw Object.assign(new Error(message), { code: 'PLAN_STORE_INVALID' }); };

function normalizeText(value, name, { required = false } = {}) {
  if (value === undefined) {
    if (required) fail('PLAN_INPUT_INVALID', `${name} 不能为空`);
    return undefined;
  }
  if (typeof value !== 'string') fail('PLAN_INPUT_INVALID', `${name} 须为字符串`);
  const trimmed = value.trim();
  if (required && !trimmed) fail('PLAN_INPUT_INVALID', `${name} 不能为空`);
  return trimmed;
}

function normalizeChecklist(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !item.trim()))
    fail('PLAN_INPUT_INVALID', 'checklist 须为非空字符串数组');
  return value.map(item => item.trim());
}

function validatePlan(plan) {
  if (!object(plan) || !PLAN_STATUSES.includes(plan.status) || !Number.isSafeInteger(plan.revision) || plan.revision < 0
    || !Array.isArray(plan.feedbackHistory) || !Array.isArray(plan.checklist)
    || typeof plan.title !== 'string' || typeof plan.blueprint !== 'string' || typeof plan.reason !== 'string'
    || !Number.isSafeInteger(plan.createdAt) || !Number.isSafeInteger(plan.updatedAt))
    invalidStore('计划存储内容无效');
  for (const entry of plan.feedbackHistory) {
    if (!object(entry) || !DECISIONS.includes(entry.decision) || typeof entry.feedback !== 'string'
      || !Number.isSafeInteger(entry.revision) || !Number.isSafeInteger(entry.at))
      invalidStore('计划修改意见历史无效');
  }
  return plan;
}

function emptyPlan() {
  return {
    schema: SCHEMA,
    plan: {
      status: 'idle',
      title: '',
      blueprint: '',
      checklist: [],
      reason: '',
      feedbackHistory: [],
      revision: 0,
      createdAt: 0,
      updatedAt: 0,
    },
  };
}

function readState(state) {
  if (state === undefined) return emptyPlan();
  if (!object(state) || state.schema !== SCHEMA) invalidStore('计划存储版本无效');
  return { schema: SCHEMA, plan: validatePlan(state.plan) };
}

function reviewResult(plan, { approved, message, feedback }) {
  return {
    status: plan.status,
    approved,
    revision: plan.revision,
    title: plan.title,
    ...(feedback === undefined ? {} : { feedback }),
    message,
    plan,
  };
}

function waitFor(value, signal) {
  if (!signal) return Promise.resolve(value);
  if (signal.aborted) return Promise.reject(signal.reason ?? Object.assign(new Error('等待计划批准已取消'), { name: 'AbortError' }));
  return new Promise((resolvePromise, rejectPromise) => {
    const onAbort = () => rejectPromise(signal.reason ?? Object.assign(new Error('等待计划批准已取消'), { name: 'AbortError' }));
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(value).then(
      result => { signal.removeEventListener('abort', onAbort); resolvePromise(result); },
      error => { signal.removeEventListener('abort', onAbort); rejectPromise(error); },
    );
  });
}

/**
 * Durable planning loop for one host scope.
 *
 * `enter_plan_mode` opens the planning state and exposes a read-only guard.
 * `exit_plan_mode` stores the complete blueprint and asks for approval through
 * `onApprovalRequest` when supplied, otherwise leaves it `awaiting_approval`
 * for the host to settle with `decide`. A revise decision returns to planning
 * and keeps the feedback for the model's next draft.
 */
export function createPlanStore({ root, onApprovalRequest, now = Date.now } = {}) {
  if (typeof root !== 'string' || !root) throw new TypeError('Plan store root required');
  if (onApprovalRequest !== undefined && typeof onApprovalRequest !== 'function') throw new TypeError('onApprovalRequest must be a function');
  const file = createScopeJsonStore(join(root, 'plan.json'));

  const get = async () => readState(await file.read()).plan;

  const enter = async (input = {}) => {
    if (!object(input)) fail('PLAN_INPUT_INVALID', 'enter_plan_mode 参数须为对象');
    const reason = normalizeText(input.reason, 'reason') ?? '';
    const stamp = now();
    return file.change(state => {
      const current = readState(state).plan;
      if (current.status === 'planning') fail('PLAN_ALREADY_PLANNING', '已经处于规划态，请完成蓝图后调用 exit_plan_mode');
      if (current.status === 'awaiting_approval') fail('PLAN_AWAITING_APPROVAL', '当前蓝图正在等待用户批准；请等待 decide 结果，不要重复进入规划态');
      const plan = {
        ...current,
        status: 'planning',
        title: '',
        blueprint: '',
        checklist: [],
        reason,
        revision: current.revision,
        createdAt: stamp,
        updatedAt: stamp,
      };
      return { value: { schema: SCHEMA, plan }, result: { status: plan.status, revision: plan.revision, reason, message: '已进入规划态：先调查与设计，完成蓝图后调用 exit_plan_mode 提交批准。' } };
    });
  };

  const decide = async (input, { expectedRevision } = {}) => {
    if (!object(input)) fail('PLAN_INPUT_INVALID', 'decide 参数须为对象');
    if (!DECISIONS.includes(input.decision)) fail('PLAN_INPUT_INVALID', 'decision 须为 approve、revise 或 reject');
    const feedback = normalizeText(input.feedback, 'feedback') ?? '';
    const stamp = now();
    return file.change(state => {
      const current = readState(state).plan;
      if (expectedRevision !== undefined && current.revision !== expectedRevision)
        fail('PLAN_REVISION_STALE', `审批对应的蓝图 revision ${expectedRevision} 已被 revision ${current.revision} 取代；本次决定未写入，请重新确认最新蓝图`);
      if (current.status !== 'awaiting_approval') fail('PLAN_NOT_AWAITING_APPROVAL', `计划状态为 ${current.status}，当前没有待批准蓝图`);
      const entry = { decision: input.decision, feedback, revision: current.revision, at: stamp };
      const status = input.decision === 'approve' ? 'approved' : input.decision === 'revise' ? 'planning' : 'rejected';
      const plan = { ...current, status, feedbackHistory: [...current.feedbackHistory, entry], updatedAt: stamp };
      const result = input.decision === 'approve'
        ? reviewResult(plan, { approved: true, message: '计划已获批准，可以开始执行。' })
        : input.decision === 'revise'
          ? reviewResult(plan, { approved: false, feedback, message: feedback ? `用户要求继续规划。修改意见：${feedback}` : '用户要求继续规划，但尚未填写具体意见；请先询问用户要改什么，再修订蓝图。' })
          : reviewResult(plan, { approved: false, feedback, message: '用户拒绝按此计划继续；如需重新规划，请调用 enter_plan_mode。' });
      return { value: { schema: SCHEMA, plan }, result };
    });
  };

  const exit = async (input, context = {}) => {
    context?.signal?.throwIfAborted();
    if (!object(input)) fail('PLAN_INPUT_INVALID', 'exit_plan_mode 参数须为对象');
    const title = normalizeText(input.title, 'title', { required: true });
    const blueprint = normalizeText(input.blueprint, 'blueprint', { required: true });
    const checklist = normalizeChecklist(input.checklist);
    const stamp = now();
    const submitted = await file.change(state => {
      const current = readState(state).plan;
      if (current.status !== 'planning') fail('PLAN_NOT_ACTIVE', '只有规划态可以提交蓝图；请先调用 enter_plan_mode');
      const plan = {
        ...current,
        status: 'awaiting_approval',
        title,
        blueprint,
        checklist,
        revision: current.revision + 1,
        updatedAt: stamp,
      };
      return { value: { schema: SCHEMA, plan }, result: plan };
    });

    const payload = {
      planId: 'plan',
      revision: submitted.revision,
      title: submitted.title,
      blueprint: submitted.blueprint,
      checklist: submitted.checklist,
      questions: [{
        id: 'plan-review',
        header: '计划批准',
        question: '批准这份计划并开始执行吗？',
        options: [
          { label: '批准', description: '离开规划态，按蓝图开始执行。', recommended: true },
          { label: '继续规划', description: '留在规划态，并携带修改意见返回模型。' },
        ],
      }],
    };
    if (!onApprovalRequest) {
      return {
        status: 'awaiting_approval',
        approved: null,
        revision: submitted.revision,
        title: submitted.title,
        blueprint: submitted.blueprint,
        checklist: submitted.checklist,
        message: '蓝图已保存，正在等待用户批准；宿主请调用 decide({ decision, feedback }) 回填结果。',
        plan: submitted,
      };
    }
    const response = await waitFor(onApprovalRequest(payload, { signal: context?.signal }), context?.signal);
    if (!object(response)) fail('PLAN_APPROVAL_INVALID', 'onApprovalRequest 须返回 { decision, feedback? }');
    return decide(response, { expectedRevision: submitted.revision });
  };

  const isPlanning = async () => {
    const status = (await get()).status;
    return status === 'planning' || status === 'awaiting_approval';
  };

  const planModePrompt = async () => {
    const plan = await get();
    if (plan.status === 'awaiting_approval') {
      return [
        '# 规划态：等待批准',
        '',
        `当前蓝图《${plan.title}》revision ${plan.revision} 已提交，正在等待用户批准。`,
        '不要执行蓝图中的写入操作；等待 decide 返回批准或修改意见。',
      ].join('\n');
    }
    if (plan.status !== 'planning') return '';
    return [
      '# 规划态',
      '',
      '先调查现状、约束与可行方案，不执行会改变工作区的操作。',
      '把完整、可执行的蓝图写成 Markdown（建议用标题组织章节），然后调用 exit_plan_mode 提交批准。',
      '蓝图应包含目标、关键文件与步骤、验证方式和风险；用户打回时按修改意见继续完善。',
      ...(plan.reason ? ['', `进入原因：${plan.reason}`] : []),
    ].join('\n');
  };

  const tools = Object.freeze({
    enter_plan_mode: Object.assign(async (input = {}) => enter(input ?? {}), {
      description: '进入规划态：只调查和设计，不执行写入；完成蓝图后调用 exit_plan_mode 请用户批准。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: { reason: { type: 'string', description: '为什么需要先规划，例如改动范围大或方案未定。' } },
      },
    }),
    exit_plan_mode: Object.assign(exit, {
      description: '仅在规划态使用。提交完整 Markdown 蓝图和可选核对清单，等待用户批准或打回；打回意见会返回，修订后再次提交。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'blueprint'],
        properties: {
          title: { type: 'string', description: '蓝图标题。' },
          blueprint: { type: 'string', description: '完整 Markdown 计划；建议用标题组织章节。' },
          checklist: { type: 'array', items: { type: 'string' }, description: '可逐项核对的执行清单。' },
        },
      },
    }),
  });

  return Object.freeze({
    root: resolve(root),
    file: resolve(join(root, 'plan.json')),
    get,
    enter,
    exit,
    decide,
    isPlanning,
    planModePrompt,
    tools,
  });
}