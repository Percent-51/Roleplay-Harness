// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE.
// Adapted from team/agent-team/{task-board,task-graph,task-view} and tool-agent-team.
import { randomUUID } from 'node:crypto';
import { join, resolve, posix } from 'node:path';
import { createScopeJsonStore } from './vendor/scope-json-store.mjs';

const statuses = ['pending', 'in_progress', 'completed', 'blocked'];
const fail = (code, message, extra = {}) => { throw Object.assign(new Error(message), { code, recoverableTool: true, ...extra }); };
const text = (value, field) => {
  if (typeof value !== 'string' || !value.trim()) fail('TEAM_INPUT_INVALID', `${field} 须为非空字符串`);
  return value.trim();
};
function listOf(value, field) {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !item.trim()))
    fail('TEAM_INPUT_INVALID', `${field} 须为非空字符串组成的数组`);
  return [...new Set(value.map(item => item.trim()))];
}
function scopeOf(value) {
  const scope = value.replace(/\\/gu, '/').replace(/\/\*\*$/u, '').replace(/\/$/u, '');
  return posix.normalize(scope || '.').toLowerCase();
}
function overlaps(a, b) {
  const left = scopeOf(a), right = scopeOf(b);
  return left === '.' || right === '.' || left === right || left.startsWith(right + '/') || right.startsWith(left + '/');
}
function graph(tasks) {
  const byId = new Map(tasks.map(task => [task.taskId, task]));
  const done = new Set(), visiting = new Set();
  const visit = id => {
    if (visiting.has(id)) fail('TEAM_DEPENDENCY_CYCLE', `任务依赖成环：${id}`);
    if (done.has(id)) return;
    const task = byId.get(id);
    if (!task) fail('TEAM_TASK_NOT_FOUND', `依赖任务不存在：${id}`);
    visiting.add(id);
    for (const dependency of task.blockedBy) visit(dependency);
    visiting.delete(id); done.add(id);
  };
  for (const task of tasks) visit(task.taskId);
}
function view(task, tasks) {
  const blockers = task.blockedBy.filter(id => tasks.find(row => row.taskId === id)?.status !== 'completed');
  const warnings = task.status === 'in_progress' ? tasks.filter(row => row.taskId !== task.taskId && row.status === 'in_progress')
    .flatMap(row => task.writeScopes.flatMap(scope => row.writeScopes.filter(other => overlaps(scope, other))
      .map(other => ({ code: 'TEAM_WRITE_SCOPE_CONFLICT', taskId: row.taskId, scope, otherScope: other,
        message: `写入范围 ${scope} 与进行中的任务 ${row.taskId}（${other}）重叠；请协调写入负责人` })))) : [];
  return structuredClone({ ...task, blockers, ready: blockers.length === 0, warnings });
}

/**
 * 每个 root 持久化一张任务依赖图。create/update 返回 {task,warnings}，list
 * 返回 {tasks}，get({taskId}) 返回 {task}；update 用 expectedRevision 乐观锁
 * 比较任务 revision。writeScopes 表示路径或子树，重叠只警告，不替代写入锁。
 * 写入审批与调用者身份仍由宿主负责。
 */
export function createTeamBoard({ root } = {}) {
  if (typeof root !== 'string' || !root) throw new TypeError('团队任务 root 不能为空');
  const file = createScopeJsonStore(join(root, 'team-tasks.json'));
  const stateOf = state => {
    if (state === undefined) return { schema: 'dsh-team@1', tasks: [] };
    if (state.schema !== 'dsh-team@1' || !Array.isArray(state.tasks)) fail('TEAM_STORE_INVALID', '团队任务存储格式无效');
    return state;
  };
  const create = async ({ title, description = '', blockedBy = [], writeScopes = [], owner = '' } = {}) => {
    const fields = { title: text(title, 'title'), description, blockedBy: listOf(blockedBy, 'blockedBy'),
      writeScopes: listOf(writeScopes, 'writeScopes'), owner };
    if (typeof description !== 'string' || typeof owner !== 'string') fail('TEAM_INPUT_INVALID', 'description 和 owner 须为字符串');
    return file.change(raw => {
      const state = stateOf(raw), stamp = new Date().toISOString();
      const task = { taskId: `task-${randomUUID()}`, ...fields, revision: 1, status: 'pending', createdAt: stamp, updatedAt: stamp };
      const tasks = [...state.tasks, task]; graph(tasks);
      const result = view(task, tasks);
      return { value: { ...state, tasks }, result: { task: result, warnings: result.warnings } };
    });
  };
  const list = async () => { const { tasks } = stateOf(await file.read()); return { tasks: tasks.map(task => view(task, tasks)) }; };
  const get = async ({ taskId } = {}) => {
    const { tasks } = stateOf(await file.read()), task = tasks.find(row => row.taskId === taskId);
    if (!task) fail('TEAM_TASK_NOT_FOUND', `团队任务不存在：${taskId}`);
    return { task: view(task, tasks) };
  };
  const update = async input => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('TEAM_INPUT_INVALID', '任务更新须为对象');
    const { taskId, expectedRevision, ...patch } = input;
    for (const key of Object.keys(patch)) if (!['title', 'description', 'status', 'blockedBy', 'writeScopes', 'owner'].includes(key))
      fail('TEAM_INPUT_INVALID', `任务更新不接受 ${key}`);
    if (patch.title !== undefined) patch.title = text(patch.title, 'title');
    for (const key of ['description', 'owner']) if (patch[key] !== undefined && typeof patch[key] !== 'string') fail('TEAM_INPUT_INVALID', `${key} 须为字符串`);
    for (const key of ['blockedBy', 'writeScopes']) if (patch[key] !== undefined) patch[key] = listOf(patch[key], key);
    if (patch.status !== undefined && !statuses.includes(patch.status)) fail('TEAM_INPUT_INVALID', `任务 status 须为 ${statuses.join('、')}`);
    return file.change(raw => {
      const state = stateOf(raw), current = state.tasks.find(task => task.taskId === taskId);
      if (!current) fail('TEAM_TASK_NOT_FOUND', `团队任务不存在：${taskId}`);
      if (expectedRevision !== undefined && expectedRevision !== current.revision)
        fail('TEAM_REVISION_STALE', `任务已更新到 revision ${current.revision}，请重新读取`, { revision: current.revision });
      const next = { ...current, ...patch, revision: current.revision + 1, updatedAt: new Date().toISOString() };
      const tasks = state.tasks.map(task => task.taskId === taskId ? next : task); graph(tasks);
      // Reopening a dependency must not invalidate a currently active/completed consumer.
      for (const task of tasks.filter(task => ['in_progress', 'completed'].includes(task.status))) {
        const blockers = view(task, tasks).blockers;
        if (blockers.length) fail('TEAM_TASK_BLOCKED', `任务 ${task.taskId} 尚被 ${blockers.join('、')} 阻塞，不能进行或完成`, { blockers });
      }
      const result = view(next, tasks);
      return { value: { ...state, tasks }, result: { task: result, warnings: result.warnings } };
    });
  };
  const string = { type: 'string' }, strings = { type: 'array', items: string };
  const fields = { title: string, description: string, owner: string, blockedBy: strings, writeScopes: strings };
  const tool = (description, properties, required, fn) => Object.assign(fn, { description,
    parameters: { type: 'object', properties, required, additionalProperties: false } });
  const tools = Object.freeze({
    team_task_create: tool('创建持久团队任务与依赖、软写入范围。', fields, ['title'], create),
    team_task_list: tool('读取任务、未完成依赖与写入冲突警告。', {}, [], list),
    team_task_get: tool('读取任务最新 revision，更新前先读。', { taskId: string }, ['taskId'], get),
    team_task_update: tool('按 revision 更新任务；未完成依赖阻止进行或完成，范围重叠返回警告。',
      { taskId: string, expectedRevision: { type: 'integer', minimum: 1 }, status: { type: 'string', enum: statuses }, ...fields }, ['taskId'], update),
  });
  return Object.freeze({ root: resolve(root), file: file.path, create, list, get, update, tools });
}
