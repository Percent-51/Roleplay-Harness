import { applyMvuCommands, parseMvuCommands, parseMvuCommandUpdate, isMvuCommandBody, mvuPath, stripVariableAnalysis, stripVariableCodeFence } from './st-compat/mvu-commands.mjs';
import { findUpdateMarkupBlocks, scanUpdateMarkup } from './st-compat/mvu-update-markup.mjs';
import { evaluateStMacros } from './st-compat/macros.mjs';

export const stError = (code, message) => Object.assign(new Error(message), { code });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => value != null && Object.hasOwn(value, key);
const dangerous = /^(?:__proto__|prototype|constructor)$/;
export function assertStJson(value) {
  if (value !== null && typeof value === 'object') {
    if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw stError('ST_VARIABLE_JSON', '变量必须为 JSON 数据');
    for (const [key, item] of Object.entries(value)) {
      if (dangerous.test(key)) throw stError('ST_VARIABLE_PATH', '变量路径无效');
      assertStJson(item);
    }
  } else if (!['string', 'number', 'boolean'].includes(typeof value) && value !== null || typeof value === 'number' && !Number.isFinite(value))
    throw stError('ST_VARIABLE_JSON', '变量必须为 JSON 数据');
}
export function mergeStVariables(previous, patch) {
  assertStJson(patch);
  if (!object(patch)) throw stError('ST_VARIABLE_JSON', '变量合并需要对象');
  const result = structuredClone(previous);
  for (const [key, value] of Object.entries(patch)) result[key] = object(value)
    ? mergeStVariables(object(result[key]) ? result[key] : {}, value) : structuredClone(value);
  return result;
}
export function stMacros(text, macros, options = {}) {
  return evaluateStMacros(text, macros, options);
}
export { applyStRegex } from './st-compat/regex/index.mjs';
export { selectStWorldbook } from './st-compat/worldbook/index.mjs';
export { pointer as stPatchPath };
function pointer(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || /~(?![01])/g.test(path)) throw stError('ST_VARIABLE_PATH', 'JSONPatch 路径无效');
  const parts = path.slice(1).split('/').map(part => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  if (parts.some(part => dangerous.test(part))) throw stError('ST_VARIABLE_PATH', '变量路径无效');
  return parts;
}

const toolName = 'mvu_submit_update';
export function declaresMvuSubmit(row) {
  return row?.enabled !== false && !row?.disable && !row?.disabled && /\[mvu_update\]/i.test(row?.comment ?? row?.name ?? '') &&
    typeof row.content === 'string' && /\bmvu_submit_update\b/.test(row.content) && /\bstat_data\b/.test(row.content) && /\boperations\b/.test(row.content);
}

const valueOps = ['add', 'insert', 'replace', 'delta', 'test'];
const pathSchema = { type: 'string', pattern: '^/', maxLength: 1024 };
const operationSchema = (ops, extra) => ({ type: 'object', additionalProperties: false,
  required: ['op', 'path', ...Object.keys(extra)], properties: { op: { type: 'string', enum: ops }, path: pathSchema, ...extra } });
const operationVariants = [operationSchema(valueOps, { value: {} }), operationSchema(['remove'], {}), operationSchema(['move'], { from: pathSchema })];

export function mvuSubmitTool() {
  return { type: 'function', function: { name: toolName,
    description: '正文照常输出。每轮一次，路径为相对 stat_data 的 JSON Pointer，仅更新已有顶层域，无变化交空数组。',
    parameters: { type: 'object', required: ['operations'], additionalProperties: false,
      properties: { operations: { type: 'array', maxItems: 128, items: { oneOf: structuredClone(operationVariants) } } } } } };
}

export function applyMvuSubmission(calls, submittedIds, before, text) {
  const invalid = () => { throw stError('ST_MVU_TOOL_INVALID', '请提交一次符合工具声明的完整变量更新'); };
  if (!Array.isArray(calls) || calls.length !== 1) invalid();
  const call = calls[0], args = call?.function?.arguments;
  if (call?.type !== 'function' || call.function?.name !== toolName || typeof call.id !== 'string' ||
      !call.id.trim() || call.id.length > 256 || typeof args !== 'string' || args.length > 65536) invalid();
  if (submittedIds.has(call.id))
    throw stError('ST_MVU_TOOL_REPLAY', '该工具调用已提交');
  let body;
  try { body = JSON.parse(args); } catch { invalid(); }
  if (!object(body) || Object.keys(body).length !== 1 || !Array.isArray(body.operations) || body.operations.length > 128) invalid();
  const state = applyMvuOperations(body.operations, before, invalid);
  const echo = args.trim(), end = text.trimEnd();
  if (!end || end.trimStart() === echo) throw stError('ST_MODEL_RESPONSE', '变量工具返回了更新，但没有剧情正文');
  const prefix = end.slice(0, -echo.length);
  const repeated = end.endsWith(echo) && prefix.trim() && /\n[ \t]*$/.test(prefix);
  return { state, submitted: true, changes: body.operations.filter(row => row.op !== 'test').length,
    text: repeated ? prefix.trimEnd() : text,
    evidence: [{ protocolId: toolName, callId: call.id, arguments: args, ...(repeated && { echoed: true }) }] };
}

export function applyMvuOperations(operations, before, invalid = () => {
  throw stError('ST_MVU_DELIVERY_INVALID', '变量操作与联合回复协议不一致');
}) {
  if (!Array.isArray(operations) || operations.length > 128) invalid();
  for (const op of operations) {
    const schema = operationVariants.find(item => item.properties.op.enum.includes(op?.op));
    if (!object(op) || !schema || Object.keys(op).length !== schema.required.length || !schema.required.every(k => own(op, k))) invalid();
    for (const path of op.op === 'move' ? [op.path, op.from] : [op.path]) {
      const parts = pointer(path);
      if (path.length > pathSchema.maxLength || parts.length > 64 || !own(before, parts[0]))
        throw stError('ST_VARIABLE_PATH', '变量路径超出当前初值域');
    }
  }
  return applyStJsonPatch(before, operations);
}
function parentAt(state, parts) {
  let parent = state;
  for (const part of parts.slice(0, -1)) {
    if (Array.isArray(parent) && (!/^(?:0|[1-9]\d*)$/.test(part) || !Number.isSafeInteger(Number(part)) || Number(part) >= parent.length))
      throw stError('ST_VARIABLE_PATH', '数组路径无效');
    if (!own(parent, part) || parent[part] === null || typeof parent[part] !== 'object') throw stError('ST_VARIABLE_PATH', 'JSONPatch 父路径不存在');
    parent = parent[part];
  }
  return { parent, key: parts.at(-1) };
}
export function applyStJsonPatch(state, operations, options) {
  if (options?.tolerant) return applyStJsonPatchTolerant(state, operations, options);
  if (!Array.isArray(operations)) throw stError('ST_VARIABLE_PATCH', 'JSONPatch 必须为数组');
  assertStJson(operations); const result = structuredClone(state);
  for (const row of operations) {
    // MagVarUpdate update_variables.ts:225–272 (MIT, MagicalAstrogy & StageDog).
    // replace -> set, delta -> numeric add, insert/add -> collection insert.
    // Full copyright and license: st-compat/mvu-protocol-NOTICE.md.
    if (!object(row) || !['add', 'insert', 'delta', 'move', 'remove', 'replace', 'test'].includes(row.op)) throw stError('ST_VARIABLE_SHIM_REQUIRED', '此 JSONPatch 操作需扩展执行器');
    if (!['remove', 'move'].includes(row.op) && !own(row, 'value')) throw stError('ST_VARIABLE_PATCH', 'JSONPatch 缺少 value');
    const parts = pointer(row.path);
    let operation = row.op, value = row.value;
    if (row.op === 'move') {
      const from = pointer(row.from), source = parentAt(result, from);
      if (!own(source.parent, source.key)) throw stError('ST_VARIABLE_PATH', 'JSONPatch 来源路径不存在');
      if (Array.isArray(source.parent) && (!/^(?:0|[1-9]\d*)$/.test(source.key) || !Number.isSafeInteger(Number(source.key)) || Number(source.key) >= source.parent.length))
        throw stError('ST_VARIABLE_PATH', '数组路径无效');
      if (from.every((part, index) => parts[index] === part)) {
        if (from.length === parts.length) continue;
        throw stError('ST_VARIABLE_PATH', 'JSONPatch 不能移入来源子树');
      }
      value = source.parent[source.key];
      if (Array.isArray(source.parent)) source.parent.splice(Number(source.key), 1);
      else delete source.parent[source.key];
      const target = parentAt(result, parts);
      const type = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
      if (!Array.isArray(target.parent) && own(target.parent, target.key) && type(target.parent[target.key]) !== type(value))
        throw stError('ST_VARIABLE_PATH', 'JSONPatch move 目标类型不一致');
      operation = 'add';
    }
    // MagVarUpdate guards every write with _.has(stat_data, path) (set) or a parent
    // existence check (assign), and skips the command when the path is absent.
    // Never manufacture a missing parent or leaf here: the default executor keeps the
    // whole-batch rejection contract, and the opt-in tolerant loop reports the skip.
    const { parent, key } = parentAt(result, parts);
    if (row.op === 'test') {
      if (!own(parent, key) || JSON.stringify(parent[key]) !== JSON.stringify(row.value)) throw stError('ST_VARIABLE_TEST', 'JSONPatch test 未通过');
      continue;
    }
    if (row.op === 'delta') {
      if (Array.isArray(parent) && (!/^(?:0|[1-9]\d*)$/.test(key) || !Number.isSafeInteger(Number(key)) || Number(key) >= parent.length))
        throw stError('ST_VARIABLE_PATH', '数组路径无效');
      if (!own(parent, key)) throw stError('ST_VARIABLE_PATH', 'JSONPatch 目标路径不存在');
      if (typeof parent[key] !== 'number' || typeof row.value !== 'number') throw stError('ST_VARIABLE_PATCH', 'JSONPatch delta 需要数值');
      const value = parent[key] + row.value;
      if (!Number.isFinite(value)) throw stError('ST_VARIABLE_JSON', '变量必须为 JSON 数据');
      parent[key] = value;
      continue;
    }
    const insert = ['add', 'insert'].includes(operation);
    if (Array.isArray(parent)) {
      const index = key === '-' && insert ? parent.length : /^(?:0|[1-9]\d*)$/.test(key) ? Number(key) : NaN;
      if (!Number.isSafeInteger(index) || index < 0 || index > parent.length || !insert && index === parent.length) throw stError('ST_VARIABLE_PATH', '数组路径无效');
      if (insert) parent.splice(index, 0, structuredClone(value));
      else if (row.op === 'remove') parent.splice(index, 1);
      else parent[index] = structuredClone(value);
    } else {
      if (!object(parent) || !['add', 'insert'].includes(operation) && !own(parent, key)) throw stError('ST_VARIABLE_PATH', 'JSONPatch 目标路径不存在');
      if (row.op === 'remove') delete parent[key]; else parent[key] = structuredClone(value);
    }
  }
  return result;
}
/** MagVarUpdate set/assign semantics, explicitly enabled by the AT compatibility caller. */
function applyStJsonPatchTolerant(state, operations, { schema } = {}) {
  if (!Array.isArray(operations)) throw stError('ST_VARIABLE_PATCH', 'JSONPatch 必须为数组');
  let result = structuredClone(state), changes = 0;
  const errors = [];
  for (const row of operations) {
    try {
      assertStJson(row);
      if (!object(row) || !['add', 'insert', 'delta', 'move', 'remove', 'replace', 'test'].includes(row.op))
        throw stError('ST_VARIABLE_SHIM_REQUIRED', '此 JSONPatch 操作需扩展执行器');
      const parts = pointer(row.path);
      if (!own(state, parts[0]) && !own(schema?.properties, parts[0]))
        throw stError('ST_VARIABLE_PATH', 'JSONPatch 根键未声明');
      if (row.op === 'remove' && parts.length === 1 || row.op === 'move' && pointer(row.from).length === 1 && row.from !== row.path)
        throw stError('ST_VARIABLE_PATH', 'JSONPatch 不能删除已声明根键');
      // Unlike the default executor, this path never manufactures missing parents.
      const { parent, key } = parentAt(result, parts);
      const insert = ['add', 'insert', 'move'].includes(row.op);
      if (!insert && !own(parent, key)) throw stError('ST_VARIABLE_PATH', 'JSONPatch 目标路径不存在');
      if (insert && object(parent) && !own(parent, key)) {
        let containerSchema = schema;
        for (const part of parts.slice(0, -1)) containerSchema = containerSchema?.type === 'array'
          ? containerSchema.items : containerSchema?.properties?.[part];
        if (parent.$meta?.extensible === false || containerSchema?.additionalProperties === false && !own(containerSchema.properties, key))
          throw stError('ST_VARIABLE_PATH', 'JSONPatch 非扩展对象不能新增键');
      }
      // A failed move must not leave its source deleted. The existing executor clones per call.
      const next = applyStJsonPatch(result, [row]);
      if (JSON.stringify(next) !== JSON.stringify(result)) changes++;
      result = next;
    } catch (cause) {
      if (!cause.code) throw cause;
      errors.push({ op: row?.op ?? null, path: row?.path ?? null, code: cause.code, message: cause.message });
    }
  }
  return { state: result, changes, errors };
}
export function stVariableUpdateBlocks(text, core, includeClassic = false) {
  const updates = findUpdateMarkupBlocks(text, 'update').filter(block => {
    const opening = text.slice(block.start, block.contentStart);
    return /^<UpdateVariable\b/i.test(opening) || includeClassic && /^<Update\b/i.test(opening);
  });
  const patches = core ? findUpdateMarkupBlocks(text, 'patch').filter(block =>
    !updates.some(update => block.start >= update.contentStart && block.end <= update.end)) : [];
  const candidates = [...updates, ...patches].sort((a, b) => a.start - b.start);
  const visible = scanUpdateMarkup(text).visible;
  const blocks = candidates.filter(block => block.closed && !block.discarded).map(block => {
    const kind = /^<Update\b/i.test(text.slice(block.start, block.contentStart)) ? 'update' : 'updatevariable';
    return [text.slice(block.start, block.end), visible.slice(block.contentStart, block.contentEnd),
      updates.includes(block) ? kind : 'jsonpatch'];
  });
  return { candidates, blocks };
}

function variablePayloads([source, body, kind], core, incomplete) {
  // The scanner already masks analysis outside quoted data. Preserve the
  // original offsets and quoted literals in both single and repeated arrays.
  const patches = core && kind === 'updatevariable' ? findUpdateMarkupBlocks(body, 'patch') : null;
  if (!patches || patches.length < 2) {
    const only = patches?.[0];
    if (only?.closed && !only.discarded) {
      const rawJson = stripVariableCodeFence(body.slice(only.contentStart, only.contentEnd));
      if (rawJson.startsWith('[')) return [{ patch: only, rawJson }];
    }
    const single = stripVariableAnalysis(body);
    const candidates = patches && single === body ? patches : findUpdateMarkupBlocks(single, 'patch');
    const patch = candidates.find(row => row.closed && !row.discarded);
    return [{ patch, rawJson: stripVariableCodeFence(patch ? single.slice(patch.contentStart, patch.contentEnd) : single) }];
  }

  // Only direct siblings are a sequence. Never extract a second payload from
  // an example, nested update, or classic command mixed into the same body.
  const invalid = () => stError('ST_VARIABLE_DIALECT_CONFLICT', '同一更新块中的多个 JSONPatch 必须是并列数组');
  if (incomplete || patches.some(patch => !patch.closed)) throw stError('ST_VARIABLE_INCOMPLETE', 'JSONPatch 未完整结束');
  if (!/<\/UpdateVariable\s*>$/i.test(source)) throw invalid();
  let cursor = 0;
  const payloads = [];
  for (const [index, patch] of patches.entries()) {
    if (patch.start < cursor || body.slice(cursor, patch.start).trim()) throw invalid();
    cursor = patch.end;
    if (patch.discarded) {
      // The scanner only sets discarded for its exact trailing marker.
      cursor = body.indexOf('-->', cursor) + 3;
      continue;
    }
    const raw = stripVariableCodeFence(body.slice(patch.contentStart, patch.contentEnd));
    if (!raw.startsWith('[')) throw invalid();
    try { payloads.push({ value: JSON.parse(raw) }); }
    catch (cause) { throw Object.assign(stError('ST_VARIABLE_PARSE', '第 ' + (index + 1) + ' 段 JSONPatch 不是合法 JSON'), { cause }); }
  }
  if (body.slice(cursor).trim()) throw invalid();
  return payloads;
}

/** Accept full messages only; malformed updates are errors, never a display-only fallback. */
export function parseStVariableUpdate(text, state, dialect, mvu, operations) {
  const { candidates, blocks } = stVariableUpdateBlocks(text, mvu?.core);
  const tolerant = mvu?.tolerant === true;
  const errors = [];
  const incomplete = candidates.some(block => !block.closed);
  if (incomplete) {
    if (!tolerant) throw stError('ST_VARIABLE_INCOMPLETE', '变量更新块未完整结束');
    errors.push({ code: 'ST_VARIABLE_INCOMPLETE', message: '变量更新块未完整结束' });
  }
  let result = structuredClone(state), changes = 0;
  const commandBatch = () => mvu?.describedInit && { initial: mvu.describedInit, writes: [] };
  const recordCommands = (value, batch) => {
    operations?.push(batch?.writes.some(write => write.description !== null)
      ? { kind: 'described-commands', value, writes: batch.writes } : { kind: 'commands', value });
  };
  // JSONPatch opt-in does not change the classic _.set/_.add rejection contract.
  const outer = commandBatch();
  const commandUpdate = mvu?.core ? parseMvuCommandUpdate(text, state, { described: outer }) : null;
  const roots = mvu?.writeRoots;
  if (roots) for (const command of commandUpdate?.evidence ?? []) roots.add(mvuPath(command.args[0])[0]);
  if (commandUpdate?.errors?.length) errors.push(...commandUpdate.errors);
  const codeBlocks = mvu?.core ? blocks.filter(block => block[2].toLowerCase() === 'updatevariable' && isMvuCommandBody(block[1])) : [];
  const jsonBlocks = blocks.filter(block => !codeBlocks.includes(block));
  if (commandUpdate?.changes && (jsonBlocks.length || dialect && text.includes(dialect.marker))) throw stError('ST_VARIABLE_DIALECT_CONFLICT', '一条回复不能同时更新两套变量方言');
  if (commandUpdate?.changes) {
    result = commandUpdate.state; changes = commandUpdate.changes;
    recordCommands(commandUpdate.evidence, outer);
  }
  const payloads = jsonBlocks.flatMap(block => variablePayloads(block, mvu?.core, incomplete));
  for (const { rawJson = '', patch, value: prepared } of payloads) {
    // Some cards wrap _.set(...) MVU JS commands inside <json_patch>...</json_patch>.
    if (/^(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*_\s*\./.test(rawJson)) {
      if (!mvu?.core && !patch) throw stError('ST_VARIABLE_PARSE', '当前卡未启用 MVU 命令');
      const described = commandBatch();
      const options = { writeRoots: roots, core: mvu?.core === true, described };
      // A patch tag does not turn an identified classic command batch into
      // independent JSON operations. Legacy readers retain their own policy.
      if (tolerant && !(options.core && mvu.atomicCommands === true)) {
        const parsed = parseMvuCommands(rawJson, { tolerant: true });
        errors.push(...parsed.errors);
        const applied = applyMvuCommands(result, parsed.commands, { ...options, tolerant: true });
        recordCommands(parsed.commands, described);
        result = applied.state; changes += applied.applied; errors.push(...applied.errors);
      } else {
        const cmds = parseMvuCommands(rawJson);
        result = applyMvuCommands(result, cmds, options);
        recordCommands(cmds, described);
        changes += cmds.length;
      }
      continue;
    }
    try {
      const value = prepared ?? JSON.parse(rawJson);
      if (roots) {
        if (Array.isArray(value)) {
          for (const row of value) if (row?.op !== 'test') {
            for (const path of row?.op === 'move' ? [row.from, row.path] : [row?.path]) {
              if (typeof path === 'string' && path.startsWith('/')) roots.add(path.split('/')[1].replaceAll('~1', '/').replaceAll('~0', '~'));
            }
          }
        } else for (const key of Object.keys(value.stat_data ?? value)) roots.add(key);
      }
      if (Array.isArray(value) && tolerant) {
        const update = applyStJsonPatch(result, value, mvu);
        result = update.state; changes += update.changes; errors.push(...update.errors);
      } else {
        result = Array.isArray(value) ? applyStJsonPatch(result, value) : mergeStVariables(result, value.stat_data ?? value);
        changes++;
      }
      operations?.push(Array.isArray(value) ? { kind: 'patch', value } : { kind: 'merge', value: value.stat_data ?? value });
    } catch (cause) { if (cause.code) throw cause; throw Object.assign(stError('ST_VARIABLE_PARSE', '变量更新不是合法 JSON'), { cause }); }
  }
  if (dialect) {
    const start = text.indexOf(dialect.marker), end = text.indexOf(dialect.endMarker, start + dialect.marker.length);
    if (start >= 0) {
      if (end < 0) throw stError('ST_VARIABLE_INCOMPLETE', '卡片状态更新块未完整结束');
      if (changes) throw stError('ST_VARIABLE_DIALECT_CONFLICT', '一条回复不能同时更新两套变量方言');
      try {
        const value = JSON.parse(text.slice(start + dialect.marker.length, end));
        result = mergeStVariables(result, value); changes++;
        operations?.push({ kind: 'merge', value });
      }
      catch (cause) { if (cause.code) throw cause; throw Object.assign(stError('ST_VARIABLE_PARSE', '卡片状态更新不是合法 JSON'), { cause }); }
    }
  }
  return { state: result, changes, ...(blocks.length && !changes ? { submitted: true } : {}), ...(commandUpdate?.changes ? { evidence: commandUpdate.evidence } : {}),
    ...(mvu?.tolerant ? { errors } : {}) };
}
