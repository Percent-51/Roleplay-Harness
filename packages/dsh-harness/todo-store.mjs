// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE and ./NOTICE.md.
// Adapted from deepseek-harness packages/todo/tool-todo to a durable host scope.
// Upstream keeps the latest whole-list snapshot in the session log; this scope
// stores the same last-write-wins snapshot in todo.json.
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { createScopeJsonStore } from './vendor/scope-json-store.mjs';

export const TODO_STATUSES = Object.freeze(['pending', 'in_progress', 'completed', 'blocked']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (code, message) => { throw Object.assign(new Error(message), { code, recoverableTool: true }); };

function normalizeItems(value) {
  if (!Array.isArray(value)) fail('TODO_INPUT_INVALID', 'items 须为数组');
  const ids = new Set();
  return value.map((item, index) => {
    if (!object(item)) fail('TODO_INPUT_INVALID', `第 ${index + 1} 项须为对象`);
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const notes = item.notes === undefined ? '' : typeof item.notes === 'string' ? item.notes : null;
    if (!id || !title || !TODO_STATUSES.includes(item.status) || notes === null)
      fail('TODO_INPUT_INVALID', '每项需要非空 id/title、合法 status 和字符串 notes');
    if (ids.has(id)) fail('TODO_INPUT_INVALID', `todo id 重复：${id}`);
    ids.add(id);
    return { id, title, status: item.status, notes };
  });
}

/** Whole-list durable todo ledger for one host scope. */
export function createTodoStore({ root, now = Date.now } = {}) {
  if (typeof root !== 'string' || !root) throw new TypeError('Todo store root required');
  const file = createScopeJsonStore(join(root, 'todo.json'));
  const read = async () => {
    const state = await file.read();
    if (state === undefined) return { items: [], revision: 0 };
    if (!object(state) || state.schema !== 'dsh-todo@1' || !Array.isArray(state.items) || !Number.isSafeInteger(state.revision))
      throw Object.assign(new Error('总账存储内容无效'), { code: 'TODO_STORE_INVALID' });
    return { items: normalizeItems(state.items), revision: state.revision };
  };
  const write = async input => {
    if (!object(input) || !Array.isArray(input.items)) fail('TODO_INPUT_INVALID', 'todo_write 须提交完整 items 数组');
    const items = normalizeItems(input.items);
    return file.change(state => {
      const revision = (state?.revision ?? 0) + 1;
      const value = { schema: 'dsh-todo@1', revision, updatedAt: now(), items };
      return { value, result: { items, revision, total: items.length,
        counts: Object.fromEntries(TODO_STATUSES.map(status => [status, items.filter(item => item.status === status).length])) } };
    });
  };
  const tools = Object.freeze({
    todo_read: Object.assign(async () => read(), {
      description: '读取当前会话的持久任务总账。百条世界书制作前先读，了解已完成与待办分卷。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    }),
    todo_write: Object.assign(async input => write(input ?? {}), {
      description: '整表覆盖当前任务总账。每项含唯一 id、title、status(pending/in_progress/completed/blocked) 与 notes；开始一项标 in_progress，完成立即标 completed。',
      parameters: { type: 'object', additionalProperties: false, required: ['items'], properties: {
        items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'title', 'status'], properties: {
          id: { type: 'string' }, title: { type: 'string' },
          status: { type: 'string', enum: TODO_STATUSES }, notes: { type: 'string' } } } } } },
    }),
  });
  return Object.freeze({ root: resolve(root), file: resolve(join(root, 'todo.json')), read, write, tools });
}
