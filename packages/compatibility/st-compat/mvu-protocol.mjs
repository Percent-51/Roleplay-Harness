import { assertStJson, applyStJsonPatch, parseStVariableUpdate, stError, stVariableUpdateBlocks } from '../st-shell-semantics.mjs';
import { applyMvuCommands, parseMvuCommands, parseMvuCommandBody, isMvuCommandBody, stripVariableCodeFence } from './mvu-commands.mjs';
import { findUpdateMarkupBlocks } from './mvu-update-markup.mjs';
import { patchCommand, preparePatchCommands } from './mvu-patch-commands.mjs';

const copy = value => structuredClone(value);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const equal = (a, b) => {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
};
// Interface attribution: MagVarUpdate (MagicalAstrogy & StageDog, MIT), Helper
// 4.12.1, and Cica's event ordering. See mvu-protocol-NOTICE.md; no tolerant
// update loop is used. The versioned atomic protocol is our implementation.
export const MVU_EVENTS = Object.freeze({ VARIABLE_INITIALIZED: 'mag_variable_initialized',
  VARIABLE_UPDATE_STARTED: 'mag_variable_update_started', COMMAND_PARSED: 'mag_command_parsed',
  VARIABLE_UPDATE_ENDED: 'mag_variable_update_ended', BEFORE_MESSAGE_UPDATE: 'mag_before_message_update' });

export function compileMvuProtocolGrant(value) {
  if (value === undefined) return { enabled: false };
  if (!record(value) || typeof value.enabled !== 'boolean' || Object.keys(value).some(key => key !== 'enabled'))
    throw stError('ST_MVU_DECLARATION', 'MVU 完整协议须逐卡声明 enabled 布尔值');
  return copy(value);
}

const schemaKeys = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum',
  'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems']);
export function assertMvuSchema(schema) {
  assertStJson(schema);
  const check = node => {
    if (!record(node) || Object.keys(node).some(key => !schemaKeys.has(key)) ||
      !['object', 'array', 'string', 'number', 'integer', 'boolean', 'null', 'any'].includes(node.type))
      throw stError('ST_MVU_SCHEMA', 'MVU schema 类型或关键字未实现');
    for (const key of ['minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems']) if (Object.hasOwn(node, key)) {
      const value = node[key], numeric = ['minimum', 'maximum'].includes(key);
      if (typeof value !== 'number' || !Number.isFinite(value) || !numeric && (!Number.isSafeInteger(value) || value < 0) ||
        numeric && !['number', 'integer'].includes(node.type) || key.endsWith('Length') && node.type !== 'string' || key.endsWith('Items') && node.type !== 'array')
        throw stError('ST_MVU_SCHEMA', `MVU schema 的 ${key} 声明无效`);
    }
    for (const [min, max] of [['minimum', 'maximum'], ['minLength', 'maxLength'], ['minItems', 'maxItems']])
      if (node[min] !== undefined && node[max] !== undefined && node[min] > node[max]) throw stError('ST_MVU_SCHEMA', 'MVU schema 上下界矛盾');
    if (node.enum !== undefined && (!Array.isArray(node.enum) || !node.enum.length)) throw stError('ST_MVU_SCHEMA', 'MVU schema enum 必须为非空数据数组');
    if (node.properties !== undefined) {
      if (node.type !== 'object' || !record(node.properties)) throw stError('ST_MVU_SCHEMA', 'MVU schema properties 需要 object');
      Object.values(node.properties).forEach(check);
    }
    if (node.required !== undefined && (node.type !== 'object' || !Array.isArray(node.required) ||
      new Set(node.required).size !== node.required.length || node.required.some(key => typeof key !== 'string' || !Object.hasOwn(node.properties ?? {}, key))))
      throw stError('ST_MVU_SCHEMA', 'MVU schema required 必须引用已声明属性');
    if (node.additionalProperties !== undefined && (node.type !== 'object' || typeof node.additionalProperties !== 'boolean'))
      throw stError('ST_MVU_SCHEMA', 'MVU schema additionalProperties 需要布尔值');
    if (node.items !== undefined) { if (node.type !== 'array') throw stError('ST_MVU_SCHEMA', 'MVU schema items 需要 array'); check(node.items); }
  };
  check(schema);
  if (schema.type !== 'object') throw stError('ST_MVU_SCHEMA', 'MVU 根 schema 必须为 object');
}
export function validateMvuState(state, registration) {
  assertStJson(state);
  if (!record(state)) throw stError('ST_MVU_STATE', 'MVU stat_data 必须为对象');
  if (!registration) throw stError('ST_MVU_SCHEMA_REQUIRED', '请先为当前卡注册 MVU schema');
  if (typeof registration.id !== 'string' || !registration.id || !Number.isSafeInteger(registration.version) || registration.version < 1)
    throw stError('ST_MVU_SCHEMA', '持久化 MVU schema 身份或版本无效');
  assertMvuSchema(registration.schema);
  const check = (value, schema, path) => {
    const invalid = () => { throw Object.assign(stError('ST_MVU_SCHEMA_VALIDATION', `MVU 变量不符合 schema：${path || 'stat_data'}`), { path }); };
    const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    if (schema.type !== 'any' && (schema.type === 'integer' ? !Number.isSafeInteger(value) : type !== schema.type)) invalid();
    if (schema.enum && !schema.enum.some(row => equal(row, value))) invalid();
    if (typeof value === 'number' && (schema.minimum !== undefined && value < schema.minimum || schema.maximum !== undefined && value > schema.maximum)) invalid();
    if (typeof value === 'string' && (schema.minLength !== undefined && [...value].length < schema.minLength || schema.maxLength !== undefined && [...value].length > schema.maxLength)) invalid();
    if (Array.isArray(value)) {
      if (schema.minItems !== undefined && value.length < schema.minItems || schema.maxItems !== undefined && value.length > schema.maxItems) invalid();
      if (schema.items) value.forEach((row, index) => check(row, schema.items, `${path}.${index}`));
    }
    if (record(value) && schema.type === 'object') {
      if (schema.required?.some(key => !Object.hasOwn(value, key))) invalid();
      for (const [key, row] of Object.entries(value)) {
        if (Object.hasOwn(schema.properties ?? {}, key)) check(row, schema.properties[key], path ? `${path}.${key}` : key);
        else if (schema.additionalProperties === false) invalid();
      }
    }
  };
  check(state, registration.schema, '');
}

/** Pure schema inference, without consuming $meta or changing authored data. */
export function inferMvuSchema(value) {
  assertStJson(value);
  if (record(value)) return { type: 'object', properties: Object.fromEntries(Object.entries(value).map(([key, row]) => [key, inferMvuSchema(row)])), required: Object.keys(value), additionalProperties: true };
  if (Array.isArray(value)) return { type: 'array' };
  return { type: value === null ? 'null' : typeof value };
}

const textValue = value => typeof value === 'string' ? value : value === undefined ? 'undefined' : JSON.stringify(value);
/** Nested net delta; arrays are values, never sparse per-index delta arrays. */
export function buildMvuData(before, after, registration, initialized = {}) {
  assertStJson(after);
  const diff = (oldValue, newValue) => {
    if (equal(oldValue, newValue)) return undefined;
    if (record(oldValue) && record(newValue)) return Object.fromEntries([...new Set([...Object.keys(oldValue), ...Object.keys(newValue)])]
      .flatMap(key => { const value = diff(oldValue[key], newValue[key]); return value === undefined ? [] : [[key, value]]; }));
    return `${textValue(oldValue)}->${textValue(newValue)}`;
  };
  const delta = diff(before, after) ?? {};
  const overlay = (value, changes) => record(changes) ? Object.assign(record(value) ? copy(value) : {},
    Object.fromEntries(Object.entries(changes).map(([key, row]) => [key, overlay(value?.[key], row)]))) : changes;
  return { stat_data: copy(after), display_data: overlay(after, delta), delta_data: delta,
    initialized_lorebooks: copy(initialized), ...(registration ? { schema: copy(registration) } : {}) };
}

export function stageMvuRegistration(state, previous, input) {
  assertStJson(input);
  if (!record(input) || Object.keys(input).some(key => !['id', 'version', 'schema', 'migrations'].includes(key)) ||
    typeof input.id !== 'string' || !input.id || !Number.isSafeInteger(input.version) || input.version < 1)
    throw stError('ST_MVU_SCHEMA', 'MVU schema 注册须有 id、正整数 version 和 schema');
  assertMvuSchema(input.schema);
  const registration = { id: input.id, version: input.version, schema: copy(input.schema) };
  let next = copy(state);
  if (previous) {
    if (previous.id !== input.id) throw stError('ST_MVU_SCHEMA_ID', '当前卡不能换成另一 schema 身份');
    if (previous.version === input.version) {
      if (!equal(previous.schema, input.schema)) throw stError('ST_MVU_SCHEMA_VERSION', 'schema 内容变化必须增加版本');
      validateMvuState(next, previous); return { state: next, registration: previous, unchanged: true };
    }
    if (input.version < previous.version) throw stError('ST_MVU_SCHEMA_VERSION', 'MVU schema 不能静默降级');
    if (!Array.isArray(input.migrations) || !input.migrations.length) throw stError('ST_MVU_MIGRATION_REQUIRED', 'schema 升级须显式提供连续迁移链');
    let version = previous.version;
    for (const step of input.migrations) {
      if (!record(step) || Object.keys(step).some(key => !['from', 'to', 'operations'].includes(key)) || step.from !== version ||
        !Number.isSafeInteger(step.to) || step.to <= version || step.to > input.version)
        throw stError('ST_MVU_MIGRATION', 'MVU schema 迁移版本链不连续');
      next = applyStJsonPatch(next, step.operations); version = step.to;
    }
    if (version !== input.version) throw stError('ST_MVU_MIGRATION', 'MVU schema 迁移未到达目标版本');
  } else if (input.migrations !== undefined && (!Array.isArray(input.migrations) || input.migrations.length)) {
    throw stError('ST_MVU_MIGRATION', '首次注册不能假造旧版本迁移');
  }
  validateMvuState(next, registration);
  return { state: next, registration, unchanged: false };
}

export function validateMvuSnapshot(snapshot) {
  if (snapshot.mvuProtocol === undefined) return;
  const protocol = snapshot.mvuProtocol;
  if (protocol.version !== 1 || !record(protocol.registration)) throw stError('ST_MVU_SNAPSHOT', 'MVU 协议快照版本或 schema 缺失');
  validateMvuState(snapshot.state, protocol.registration);
  const data = snapshot.messages.at(-1)?.data;
  if (!equal(data?.stat_data, snapshot.state) || !equal(data?.schema, protocol.registration))
    throw stError('ST_MVU_SNAPSHOT', 'MVU 最新楼层、会话状态与 schema 不一致');
  for (const key of ['delta_data', 'display_data', 'initialized_lorebooks']) if (!record(data?.[key])) throw stError('ST_MVU_SNAPSHOT', `MVU 快照缺少 ${key}`);
}

export function mvuEventCommand(row) {
  if (Object.hasOwn(row, 'path')) return patchCommand(row);
  const args = row.args.map(value => JSON.stringify(value));
  return { type: row.op, args, full_match: `_.${row.op}(${args.join(',')});`, reason: '' };
}

function readCommands(text, dialect) {
  const { candidates, blocks } = stVariableUpdateBlocks(text, true, true);
  if (candidates.some(block => !block.closed))
    throw stError('ST_VARIABLE_INCOMPLETE', 'MVU 变量更新块未完整结束');
  const classic = [], payloads = [];
  function payload(body) {
    const raw = stripVariableCodeFence(body);
    if (/^(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*_\s*\./.test(raw)) {
      classic.push(parseMvuCommands(raw));
      return;
    }
    try { payloads.push(JSON.parse(raw)); }
    catch (cause) { throw Object.assign(stError('ST_VARIABLE_PARSE', '变量更新不是合法 JSON'), { cause }); }
  }
  for (const [, body, kind] of blocks) {
    if (kind === 'update' || kind === 'updatevariable' && isMvuCommandBody(body)) {
      classic.push(parseMvuCommandBody(body));
      continue;
    }
    const nested = kind === 'updatevariable' ? findUpdateMarkupBlocks(body, 'patch') : [];
    if (!nested.length) payload(body);
    for (const block of nested) {
      if (!block.closed) throw stError('ST_VARIABLE_INCOMPLETE', 'MVU 变量更新块未完整结束');
      if (!block.discarded) payload(body.slice(block.contentStart, block.contentEnd));
    }
  }
  if (classic.length && payloads.length || blocks.length && dialect && text.includes(dialect.marker))
    throw stError('ST_VARIABLE_DIALECT_CONFLICT', '一条回复不能同时更新两套变量方言');
  if (payloads.length) return preparePatchCommands(payloads);
  const commands = classic.flat().map(mvuEventCommand);
  return { commands, apply(state) {
    const operations = [];
    if (!classic.length && !commands.length) {
      if (!dialect || !text.includes(dialect.marker)) return { state, changes: 0, operations };
      const result = parseStVariableUpdate(text, state, dialect, { core: true, tolerant: false }, operations);
      return { ...result, operations };
    }
    const evidence = commands.flatMap(row => {
      if (!record(row) || typeof row.type !== 'string' || !Array.isArray(row.args) || row.args.some(arg => typeof arg !== 'string'))
        throw stError('ST_MVU_COMMAND_PAYLOAD', 'MVU commands 需要 type 与字面量字符串 args');
      return parseMvuCommands(`_.${row.type}(${row.args.join(',')});`);
    });
    operations.push({ kind: 'commands', value: evidence });
    return { state: applyMvuCommands(state, evidence), changes: evidence.length, evidence, operations };
  } };
}

export function createMvuProtocolRuntime({ enabled }) {
  const events = new Map(); let closed = false;
  const requireEnabled = () => {
    if (closed) throw stError('ST_MVU_CLOSED', 'MVU 会话已关闭');
    if (!enabled) throw stError('ST_MVU_DISABLED', '当前卡未开启 MVU 完整协议');
  };
  const emit = async (event, ...args) => {
    for (const entry of [...(events.get(event) ?? [])]) {
      if (!events.get(event)?.has(entry)) continue;
      if (entry.once) events.get(event).delete(entry);
      try { await entry.callback(...args); }
      catch (cause) { throw Object.assign(stError('ST_MVU_SUBSCRIBER', `MVU 候选订阅失败：${event}：${cause?.message ?? String(cause)}`), { cause, event }); }
      requireEnabled();
    }
  };
  return {
    requireEnabled,
    subscribe(event, callback, { once = false } = {}) {
      requireEnabled();
      if (!Object.values(MVU_EVENTS).includes(event) || typeof callback !== 'function' || typeof once !== 'boolean')
        throw stError('ST_MVU_SUBSCRIPTION', 'MVU 订阅需要已实现事件和函数');
      if (!events.has(event)) events.set(event, new Set());
      const entry = { callback, once }; events.get(event).add(entry);
      return { stop: () => events.get(event)?.delete(entry) };
    },
    async prepare({ before, registration, state, text = '', dialect, initialized = {}, parse = false, initializing = false }) {
      requireEnabled();
      let data = buildMvuData(before, parse ? before : state, registration, initialized), update = { state, changes: 0 };
      if (initializing) await emit(MVU_EVENTS.VARIABLE_INITIALIZED, data, 0);
      else await emit(MVU_EVENTS.VARIABLE_UPDATE_STARTED, data);
      assertStJson(data);
      if (parse) {
        const { commands, apply } = readCommands(text, dialect);
        await emit(MVU_EVENTS.COMMAND_PARSED, data, commands, text);
        assertStJson(data); assertStJson(commands);
        update = apply(data.stat_data);
        if (!equal(data.stat_data, before)) delete update.operations;
      } else update = { state: copy(data.stat_data), changes: equal(before, data.stat_data) ? 0 : 1 };
      // Subscribers bind the parsed source to this candidate by object identity.
      // Refresh with copies so edits in ENDED cannot mutate the command result.
      Object.assign(data, buildMvuData(before, update.state, registration, data.initialized_lorebooks));
      await emit(MVU_EVENTS.VARIABLE_UPDATE_ENDED, data, buildMvuData(before, before, registration, initialized));
      const context = { variables: data, message_content: text };
      await emit(MVU_EVENTS.BEFORE_MESSAGE_UPDATE, context);
      if (context.message_content !== text) throw stError('ST_MVU_MESSAGE_PAYLOAD', 'MVU 候选钩子不能暗改消息正文');
      data = context.variables; assertStJson(data);
      if (!record(data) || !record(data.stat_data) || !record(data.initialized_lorebooks) || !equal(data.schema, registration))
        throw stError('ST_MVU_EVENT_PAYLOAD', 'MVU 候选事件须保留 stat_data、初始化来源与当前 schema');
      validateMvuState(data.stat_data, registration);
      // Direct data edits by a subscriber cannot be reconstructed from the command list.
      if (!equal(update.state, data.stat_data) || !equal(data.initialized_lorebooks, initialized)) delete update.operations;
      const final = buildMvuData(before, data.stat_data, registration, data.initialized_lorebooks);
      return { ...update, state: copy(final.stat_data), data: final,
        changes: Math.max(update.changes, equal(before, final.stat_data) ? 0 : 1) };
    },
    close() { closed = true; events.clear(); },
  };
}
