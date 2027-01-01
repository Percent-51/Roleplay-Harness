// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE and ./NOTICE.md.
// Adapted from deepseek-harness packages/interaction/{user-questions,tool-ask-user}
// to a host-owned JSON scope. The upstream service blocks on a UI provider and
// projects the question through the session log; this scope keeps the same
// question/answer shape while persisting every request so an HTTP route can
// submit a late answer after the tool call has already returned.
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { createScopeJsonStore } from './vendor/scope-json-store.mjs';

const SCHEMA = 'dsh-interactions@1';
export const INTERACTION_STATUSES = Object.freeze(['pending', 'answered', 'cancelled']);
const STATUSES = INTERACTION_STATUSES;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (code, message) => { throw Object.assign(new Error(message), { code, recoverableTool: true }); };
const invalidStore = message => { throw Object.assign(new Error(message), { code: 'INTERACTION_STORE_INVALID' }); };

function text(value, name, { required = false } = {}) {
  if (value === undefined) {
    if (required) fail('INTERACTION_INPUT_INVALID', `${name} 不能为空`);
    return undefined;
  }
  if (typeof value !== 'string') fail('INTERACTION_INPUT_INVALID', `${name} 须为字符串`);
  const trimmed = value.trim();
  if (required && !trimmed) fail('INTERACTION_INPUT_INVALID', `${name} 不能为空`);
  return trimmed;
}

function normalizeQuestions(value) {
  if (!Array.isArray(value) || value.length === 0) fail('INTERACTION_INPUT_INVALID', 'questions 须为非空数组');
  const used = new Set();
  return value.map((item, index) => {
    if (!object(item)) fail('INTERACTION_INPUT_INVALID', `第 ${index + 1} 个问题须为对象`);
    const providedId = text(item.id, `questions[${index}].id`);
    const question = text(item.question, `questions[${index}].question`, { required: true });
    const header = text(item.header, `questions[${index}].header`) ?? '';
    const rawOptions = item.options ?? [];
    if (!Array.isArray(rawOptions)) fail('INTERACTION_INPUT_INVALID', `questions[${index}].options 须为数组`);
    const labels = new Set();
    const options = rawOptions.map((option, optionIndex) => {
      if (!object(option)) fail('INTERACTION_INPUT_INVALID', `第 ${index + 1} 个问题的选项须为对象`);
      const label = text(option.label, `questions[${index}].options[${optionIndex}].label`, { required: true });
      if (labels.has(label)) fail('INTERACTION_INPUT_INVALID', `问题 ${providedId ?? index + 1} 的选项 label 重复：${label}`);
      labels.add(label);
      const description = text(option.description, `questions[${index}].options[${optionIndex}].description`);
      if (option.recommended !== undefined && typeof option.recommended !== 'boolean')
        fail('INTERACTION_INPUT_INVALID', `questions[${index}].options[${optionIndex}].recommended 须为布尔值`);
      return { label, ...(description === undefined ? {} : { description }), ...(option.recommended === undefined ? {} : { recommended: option.recommended }) };
    });
    const multiSelect = item.multiSelect ?? item.multi_select ?? false;
    if (typeof multiSelect !== 'boolean') fail('INTERACTION_INPUT_INVALID', `questions[${index}].multiSelect 须为布尔值`);
    const allowCustom = item.allowCustom ?? item.allow_custom ?? options.length === 0;
    if (typeof allowCustom !== 'boolean') fail('INTERACTION_INPUT_INVALID', `questions[${index}].allowCustom 须为布尔值`);
    if (!options.length && !allowCustom) fail('INTERACTION_INPUT_INVALID', `问题 ${providedId ?? index + 1} 没有选项时必须允许自定义回答`);
    let id = providedId;
    if (id === undefined) {
      let suffix = index + 1;
      do { id = `q${suffix++}`; } while (used.has(id));
    }
    if (used.has(id)) fail('INTERACTION_INPUT_INVALID', `问题 id 重复：${id}`);
    used.add(id);
    return { id, header, question, options, multiSelect, allowCustom };
  });
}

function unwrapAnswers(input, questions) {
  if (!object(input) || Array.isArray(input)) return input;
  const keys = Object.keys(input);
  const known = new Set(questions.map(question => question.id));
  // The reference envelope is { answers: [{ id, selected, custom? }] }. It is
  // distinguished from a keyed map whose question happens to be called
  // "answers" by the row objects, not by the property name alone.
  if (keys.length === 1 && keys[0] === 'answers' && Array.isArray(input.answers)
    && input.answers.length && input.answers.every(row => object(row) && typeof row.id === 'string'))
    return input.answers;
  if (keys.length && keys.every(key => known.has(key))) return input;
  if (keys.length === 1 && input.id === undefined && (input.selected !== undefined || input.custom !== undefined))
    return [input];
  return input;
}

function normalizeAnswers(input, questions) {
  const raw = unwrapAnswers(input, questions);
  let rows;
  if (Array.isArray(raw)) rows = raw;
  else if (object(raw)) rows = Object.entries(raw).map(([id, value]) => {
    if (typeof value === 'string' || Array.isArray(value)) return { id, selected: Array.isArray(value) ? value : [value] };
    if (object(value)) return { id, selected: value.selected, custom: value.custom };
    fail('INTERACTION_ANSWER_INVALID', `问题 ${id} 的答案须为字符串、字符串数组或 { selected, custom }`);
  });
  else fail('INTERACTION_ANSWER_INVALID', 'answers 须为答案数组或以问题 id 为键的对象');
  if (!rows.length) fail('INTERACTION_ANSWER_INVALID', 'answers 不能为空');
  const byId = new Map();
  for (const row of rows) {
    if (!object(row)) fail('INTERACTION_ANSWER_INVALID', '每条答案须为对象');
    const id = text(row.id, 'answer.id', { required: true });
    if (byId.has(id)) fail('INTERACTION_ANSWER_INVALID', `问题 ${id} 重复作答`);
    const selectedRaw = row.selected ?? [];
    const selected = typeof selectedRaw === 'string' ? [selectedRaw] : selectedRaw;
    if (!Array.isArray(selected) || selected.some(label => typeof label !== 'string'))
      fail('INTERACTION_ANSWER_INVALID', `问题 ${id} 的 selected 须为字符串数组`);
    const custom = text(row.custom, `answer.${id}.custom`);
    byId.set(id, { id, selected: selected.map(label => label.trim()).filter(Boolean), ...(custom === undefined || custom === '' ? {} : { custom }) });
  }
  const answers = questions.map(question => {
    const row = byId.get(question.id);
    if (!row) fail('INTERACTION_ANSWER_INVALID', `缺少问题 ${question.id} 的答案`);
    const labels = new Set(question.options.map(option => option.label));
    if (question.options.length) {
      for (const label of row.selected) if (!labels.has(label)) fail('INTERACTION_ANSWER_INVALID', `问题 ${question.id} 的选项不存在：${label}`);
      if (!question.multiSelect && row.selected.length > 1) fail('INTERACTION_ANSWER_INVALID', `问题 ${question.id} 只能选择一个选项`);
    } else if (row.selected.length) fail('INTERACTION_ANSWER_INVALID', `问题 ${question.id} 没有选项，请用 custom 回答`);
    if (row.custom !== undefined && !question.allowCustom) fail('INTERACTION_ANSWER_INVALID', `问题 ${question.id} 不接受自定义回答`);
    if (!row.selected.length && row.custom === undefined) fail('INTERACTION_ANSWER_INVALID', `问题 ${question.id} 还没有作答`);
    return row;
  });
  if (byId.size !== questions.length) {
    const known = new Set(questions.map(question => question.id));
    const unknown = [...byId.keys()].find(id => !known.has(id));
    if (unknown) fail('INTERACTION_ANSWER_INVALID', `答案包含未知问题 id：${unknown}`);
    fail('INTERACTION_ANSWER_INVALID', '答案数量与问题数量不一致');
  }
  return answers;
}

function readState(state) {
  if (state === undefined) return { schema: SCHEMA, interactions: [], updatedAt: null };
  if (!object(state) || state.schema !== SCHEMA || !Array.isArray(state.interactions)) invalidStore('交互存储版本或结构无效');
  for (const row of state.interactions) {
    if (!object(row) || typeof row.interactionId !== 'string' || !STATUSES.includes(row.status)
      || !Array.isArray(row.questions) || !Number.isSafeInteger(row.createdAt))
      invalidStore('交互存储包含无效记录');
  }
  return state;
}

function waitFor(value, signal) {
  if (!signal) return Promise.resolve(value);
  if (signal.aborted) return Promise.reject(signal.reason ?? Object.assign(new Error('等待用户回答已取消'), { name: 'AbortError' }));
  return new Promise((resolvePromise, rejectPromise) => {
    const onAbort = () => rejectPromise(signal.reason ?? Object.assign(new Error('等待用户回答已取消'), { name: 'AbortError' }));
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(value).then(
      result => { signal.removeEventListener('abort', onAbort); resolvePromise(result); },
      error => { signal.removeEventListener('abort', onAbort); rejectPromise(error); },
    );
  });
}

/**
 * Durable user-question inbox for one host scope.
 *
 * A supplied `onQuestion(payload, { signal })` may block until the UI answers.
 * Without it the tool returns an `awaiting_user_answer` receipt and leaves the
 * request pending in interactions.json for an HTTP route to settle later.
 */
export function createInteractionStore({ root, onQuestion, allowInSubagent = false, now = Date.now } = {}) {
  if (typeof root !== 'string' || !root) throw new TypeError('Interaction store root required');
  const file = join(root, 'interactions.json');
  return Object.freeze({ root: resolve(root), file: resolve(file),
    ...createStoredInteractions(createScopeJsonStore(file), { onQuestion, allowInSubagent, now }) });
}

// Card-edit conversations keep the same inbox in their own atomic history.
// Its identity and lifecycle belong to the host, not a client-selected path.
export function createStoredInteractions(file, { onQuestion, allowInSubagent = false, now = Date.now } = {}) {
  if (onQuestion !== undefined && typeof onQuestion !== 'function') throw new TypeError('onQuestion must be a function');
  if (typeof allowInSubagent !== 'boolean') throw new TypeError('allowInSubagent must be a boolean');

  const get = async interactionId => {
    if (typeof interactionId !== 'string' || !interactionId) fail('INTERACTION_INPUT_INVALID', 'interactionId 不能为空');
    const state = readState(await file.read());
    return state.interactions.find(row => row.interactionId === interactionId) ?? null;
  };
  const list = async () => [...readState(await file.read()).interactions];
  const settle = async (interactionId, answers) => {
    const stamp = now();
    return file.change(state => {
      const currentState = readState(state);
      const index = currentState.interactions.findIndex(row => row.interactionId === interactionId);
      if (index < 0) fail('INTERACTION_NOT_FOUND', '交互请求不在当前会话作用域');
      const current = currentState.interactions[index];
      if (current.status === 'answered') fail('INTERACTION_ALREADY_ANSWERED', '该交互请求已经作答，不能覆盖已有答案');
      if (current.status !== 'pending') fail('INTERACTION_STATE_INVALID', `交互请求状态 ${current.status} 不能提交答案`);
      const next = { ...current, status: 'answered', answers, answeredAt: stamp, updatedAt: stamp };
      const interactions = [...currentState.interactions];
      interactions[index] = next;
      return { value: { ...currentState, interactions, updatedAt: stamp }, result: next };
    });
  };
  const submitAnswer = async (interactionId, answers) => {
    if (typeof interactionId !== 'string' || !interactionId) fail('INTERACTION_INPUT_INVALID', 'interactionId 不能为空');
    const current = await get(interactionId);
    if (!current) fail('INTERACTION_NOT_FOUND', '交互请求不在当前会话作用域');
    const normalized = normalizeAnswers(answers, current.questions);
    return settle(interactionId, normalized);
  };
  const cancel = async (interactionId, { reason } = {}) => {
    if (typeof interactionId !== 'string' || !interactionId) fail('INTERACTION_INPUT_INVALID', 'interactionId 不能为空');
    const cancelReason = text(reason, 'reason');
    const stamp = now();
    return file.change(state => {
      const currentState = readState(state);
      const index = currentState.interactions.findIndex(row => row.interactionId === interactionId);
      if (index < 0) fail('INTERACTION_NOT_FOUND', '交互请求不在当前会话作用域');
      const current = currentState.interactions[index];
      if (current.status === 'answered') fail('INTERACTION_ALREADY_ANSWERED', '该交互请求已经作答，不能取消');
      if (current.status !== 'pending') fail('INTERACTION_STATE_INVALID', `交互请求状态 ${current.status} 不能取消`);
      const next = {
        ...current,
        status: 'cancelled',
        cancelledAt: stamp,
        updatedAt: stamp,
        ...(cancelReason === undefined || cancelReason === '' ? {} : { cancelReason }),
      };
      const interactions = [...currentState.interactions];
      interactions[index] = next;
      return { value: { ...currentState, interactions, updatedAt: stamp }, result: next };
    });
  };

  const askUserQuestion = async (input, context = {}) => {
    context?.signal?.throwIfAborted();
    if ((context?.isSubagent === true || context?.agent?.isSubagent === true) && !allowInSubagent)
      fail('INTERACTION_SUBAGENT_FORBIDDEN', '子代理不能直接向用户弹窗提问；请把待决问题写入最终结果，由主代理询问');
    if (!object(input)) fail('INTERACTION_INPUT_INVALID', 'ask_user_question 参数须为对象');
    const questions = normalizeQuestions(input.questions);
    const stamp = now();
    const pending = {
      interactionId: `ask-${randomUUID()}`,
      status: 'pending',
      questions,
      answers: null,
      createdAt: stamp,
      updatedAt: stamp,
    };
    await file.change(state => {
      const currentState = readState(state);
      return {
        value: { ...currentState, interactions: [...currentState.interactions, pending], updatedAt: stamp },
        result: pending,
      };
    });
    const payload = { interactionId: pending.interactionId, questions, createdAt: stamp };
    if (!onQuestion) {
      return {
        status: 'awaiting_user_answer',
        interactionId: pending.interactionId,
        questions,
        message: '问题已保存为待回答；请在前端作答后通过 submitAnswer 回填。',
        interaction: pending,
      };
    }
    const answer = await waitFor(onQuestion(payload, { signal: context?.signal }), context?.signal);
    const normalized = normalizeAnswers(answer, questions);
    const settled = await settle(pending.interactionId, normalized);
    return {
      status: 'answered',
      interactionId: pending.interactionId,
      answers: settled.answers,
      questions,
      message: '用户已作答。',
      interaction: settled,
    };
  };

  const tools = Object.freeze({
    ask_user_question: Object.assign(askUserQuestion, {
      description: '在继续之前向用户询问确认、选择或缺失信息。一次可提交多个问题；有推荐项时把 recommended 设为 true。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['questions'],
        properties: {
          questions: {
            type: 'array',
            minItems: 1,
            description: '继续工作前需要用户回答的问题。',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['question'],
              properties: {
                id: { type: 'string', description: '稳定问题 id；省略时按 q1、q2 生成。' },
                header: { type: 'string', description: '简短标题，例如“确认”或“选择模式”。' },
                question: { type: 'string', description: '要问用户的具体问题。' },
                options: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['label'],
                    properties: {
                      label: { type: 'string', description: '面向用户的简短选项。' },
                      description: { type: 'string', description: '一句话说明取舍或影响。' },
                      recommended: { type: 'boolean', description: '是否为推荐选项。' },
                    },
                  },
                },
                multiSelect: { type: 'boolean', description: '是否允许多选，默认单选。' },
                allowCustom: { type: 'boolean', description: '是否允许自由文本回答；没有选项时默认为 true。' },
              },
            },
          },
        },
      },
    }),
  });

  return Object.freeze({
    allowInSubagent,
    get,
    list,
    submitAnswer,
    cancel,
    askUserQuestion,
    tools,
  });
}