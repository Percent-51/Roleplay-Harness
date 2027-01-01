// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE and ./NOTICE.md.
// Adapted from deepseek-harness packages/goal/{goal,tool-goal,goal-round-driver}
// to a host-owned JSON scope without Cordis services or session projections.
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { createScopeJsonStore } from './vendor/scope-json-store.mjs';

export const GOAL_STATUSES = Object.freeze(['active', 'paused', 'completed', 'blocked']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (code, message) => { throw Object.assign(new Error(message), { code, recoverableTool: true }); };

function normalizeText(value, name, { required = false } = {}) {
  if (value === undefined) {
    if (required) fail('GOAL_INPUT_INVALID', `${name} 不能为空`);
    return undefined;
  }
  if (typeof value !== 'string') fail('GOAL_INPUT_INVALID', `${name} 须为字符串`);
  const text = value.trim();
  if (required && !text) fail('GOAL_INPUT_INVALID', `${name} 不能为空`);
  return text;
}

function normalizeCriteria(value) {
  const rows = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(rows) || !rows.length || rows.some(row => typeof row !== 'string' || !row.trim()))
    fail('GOAL_INPUT_INVALID', 'criteria 须为非空的完成标准字符串数组');
  return rows.map(row => row.trim());
}

function validateGoal(goal) {
  if (!object(goal) || typeof goal.id !== 'string' || !goal.id || !GOAL_STATUSES.includes(goal.status)
    || typeof goal.title !== 'string' || !goal.title || !Array.isArray(goal.criteria) || !goal.criteria.length
    || typeof goal.progress !== 'string' || typeof goal.notes !== 'string'
    || !Number.isSafeInteger(goal.revision) || goal.revision < 1
    || !Number.isSafeInteger(goal.roundsStarted) || goal.roundsStarted < 0)
    throw Object.assign(new Error('目标存储内容无效'), { code: 'GOAL_STORE_INVALID' });
  return goal;
}

/** One durable goal per host scope. A completed goal may be followed by a new one. */
export function createGoalStore({ root, now = Date.now } = {}) {
  if (typeof root !== 'string' || !root) throw new TypeError('Goal store root required');
  const file = createScopeJsonStore(join(root, 'goal.json'));
  const read = async () => {
    const state = await file.read();
    if (state === undefined) return { goal: null };
    if (!object(state) || state.schema !== 'dsh-goal@1') throw Object.assign(new Error('目标存储版本无效'), { code: 'GOAL_STORE_INVALID' });
    return { goal: state.goal === null ? null : validateGoal(state.goal) };
  };
  const get = async () => (await read()).goal;
  const create = async input => {
    if (!object(input)) fail('GOAL_INPUT_INVALID', '创建目标参数须为对象');
    const title = normalizeText(input.title, 'title', { required: true });
    const criteria = normalizeCriteria(input.criteria);
    const progress = normalizeText(input.progress, 'progress') ?? '';
    const notes = normalizeText(input.notes, 'notes') ?? '';
    return file.change(state => {
      if (state !== undefined && (!object(state) || state.schema !== 'dsh-goal@1'))
        throw Object.assign(new Error('目标存储版本无效'), { code: 'GOAL_STORE_INVALID' });
      const current = state?.goal ?? null;
      if (current && current.status !== 'completed')
        fail('GOAL_ALREADY_ACTIVE', '当前会话已有未完成目标；请更新它，完成后再创建新目标');
      const stamp = now();
      const goal = { id: `goal-${randomUUID()}`, title, criteria, progress, notes, status: 'active',
        revision: 1, roundsStarted: 0, createdAt: stamp, updatedAt: stamp };
      return { value: { schema: 'dsh-goal@1', goal }, result: { goal } };
    });
  };
  const update = async input => {
    if (!object(input)) fail('GOAL_INPUT_INVALID', '更新目标参数须为对象');
    const allowed = ['status', 'title', 'criteria', 'progress', 'notes', 'expectedRevision'];
    for (const key of Object.keys(input)) if (!allowed.includes(key)) fail('GOAL_INPUT_INVALID', `更新目标不接受 ${key}`);
    if (input.status !== undefined && !GOAL_STATUSES.includes(input.status)) fail('GOAL_INPUT_INVALID', 'status 须为 active、paused、completed 或 blocked');
    const title = normalizeText(input.title, 'title', { required: input.title !== undefined });
    const progress = normalizeText(input.progress, 'progress');
    const notes = normalizeText(input.notes, 'notes');
    const criteria = input.criteria === undefined ? undefined : normalizeCriteria(input.criteria);
    return file.change(state => {
      const current = state?.goal ? validateGoal(state.goal) : null;
      if (!current) fail('GOAL_MISSING', '当前会话还没有目标，请先创建');
      if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision)
        fail('GOAL_REVISION_STALE', `目标已更新到 revision ${current.revision}，请重新读取`);
      if (current.status === 'completed' && input.status !== undefined && input.status !== 'completed')
        fail('GOAL_COMPLETED_FINAL', '已完成目标不能重新打开；如需新工作请创建新目标');
      const next = { ...current, revision: current.revision + 1, updatedAt: now(),
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(title === undefined ? {} : { title }),
        ...(criteria === undefined ? {} : { criteria }),
        ...(progress === undefined ? {} : { progress }),
        ...(notes === undefined ? {} : { notes }) };
      return { value: { schema: 'dsh-goal@1', goal: next }, result: { goal: next } };
    });
  };
  const beginRound = async () => file.change(state => {
    const current = state?.goal ? validateGoal(state.goal) : null;
    if (!current) fail('GOAL_MISSING', '当前会话还没有目标');
    if (current.status !== 'active') fail('GOAL_NOT_ACTIVE', '只有 active 目标可以开始新轮次');
    const goal = { ...current, roundsStarted: current.roundsStarted + 1, revision: current.revision + 1, updatedAt: now() };
    return { value: { schema: 'dsh-goal@1', goal }, result: { goal } };
  });
  const tools = Object.freeze({
    get_goal: Object.assign(async () => ({ goal: await get() }), {
      description: '读取当前会话的持久目标；没有目标时 goal 为 null。更新前先读，完成或受阻时以真实状态为准。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    }),
    create_goal: Object.assign(async input => create(input ?? {}), {
      description: '为长程制作建立可跨轮继续的总目标。仅在直接人类请求确实需要多轮工作时使用；当前已有未完成目标时先更新。',
      parameters: { type: 'object', additionalProperties: false, required: ['title', 'criteria'], properties: {
        title: { type: 'string', description: '一句话目标' },
        criteria: { type: 'array', items: { type: 'string' }, description: '可核对的完成标准，至少一条' },
        progress: { type: 'string', description: '当前进度' }, notes: { type: 'string', description: '约束与决定' } } },
    }),
    update_goal: Object.assign(async input => update(input ?? {}), {
      description: '更新当前目标的状态、标题、完成标准、进度或备注。只有目标确实达成才标记 completed；同一阻塞连续多轮未解才标记 blocked。',
      parameters: { type: 'object', additionalProperties: false, properties: {
        status: { type: 'string', enum: GOAL_STATUSES }, title: { type: 'string' },
        criteria: { type: 'array', minItems: 1, items: { type: 'string' } }, progress: { type: 'string' }, notes: { type: 'string' },
        expectedRevision: { type: 'integer', minimum: 1, description: '可选：get_goal 返回的 revision，防止覆盖并发更新' } } },
    }),
  });
  return Object.freeze({ root: resolve(root), file: resolve(join(root, 'goal.json')), get, create, update, beginRound, tools });
}

/** Run at most `maxRounds` active goal rounds; every round rereads durable state. */
export async function runGoalRounds({ store, runRound, maxRounds, signal } = {}) {
  if (!store || typeof store.get !== 'function' || typeof store.beginRound !== 'function') throw new TypeError('Goal store required');
  if (typeof runRound !== 'function') throw new TypeError('runRound required');
  if (!Number.isSafeInteger(maxRounds) || maxRounds < 1) throw new TypeError('maxRounds 须为正整数');
  let rounds = 0;
  while (rounds < maxRounds) {
    signal?.throwIfAborted();
    const goal = await store.get();
    if (!goal || goal.status !== 'active') return { rounds, goal, stopped: goal?.status ?? 'missing' };
    const started = await store.beginRound();
    const result = await runRound({ round: rounds + 1, goal: started.goal, signal });
    rounds++;
    signal?.throwIfAborted();
    const latest = await store.get();
    if (!latest || latest.status !== 'active') return { rounds, goal: latest, stopped: latest?.status ?? 'missing', result };
  }
  return { rounds, goal: await store.get(), stopped: 'max-rounds' };
}
