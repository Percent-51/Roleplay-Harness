import { applyStJsonPatch, assertStJson, mergeStVariables, stError, stPatchPath } from '../st-shell-semantics.mjs';

// Interface: MagVarUpdate, update_variables.ts, MagicalAstrogy & StageDog (MIT).
// Paths are data, not JavaScript. Keep each key intact, even when it contains a dot.
const commandPath = parts => parts.map(key => '["' + key.replace(/[\\"]/g, '\\$&') + '"]').join('');
const invalid = () => { throw stError('ST_MVU_COMMAND_PAYLOAD', 'MVU 补丁命令的类型、路径或数据无效'); };

function pathParts(path) {
  const key = /\["((?:[^"\\]|\\["\\])*)"\]/gy;
  const parts = [];
  while (key.lastIndex < path.length) {
    const match = key.exec(path);
    if (!match) invalid();
    parts.push(match[1].replace(/\\(["\\])/g, '$1'));
  }
  return parts;
}
function pointer(parts) {
  if (!parts.length) invalid();
  return parts.map(part => '/' + part.replaceAll('~', '~0').replaceAll('/', '~1')).join('');
}
function literal(text) {
  try { return JSON.parse(text); } catch { invalid(); }
}

export function patchCommand(row) {
  if (!row || !['replace', 'delta', 'add', 'insert', 'remove', 'move'].includes(row.op))
    throw stError('ST_VARIABLE_SHIM_REQUIRED', '此 JSONPatch 操作需扩展执行器');
  if (!['remove', 'move'].includes(row.op) && !Object.hasOwn(row, 'value'))
    throw stError('ST_VARIABLE_PATCH', 'JSONPatch 缺少 value');
  const path = stPatchPath(row.path);
  const command = (type, ...args) => ({ type, args, reason: 'json_patch', full_match: JSON.stringify(row) });
  if (row.op === 'move') return command('move', commandPath(stPatchPath(row.from)), commandPath(path));
  if (row.op === 'remove') return command('delete', commandPath(path));
  const value = JSON.stringify(row.value);
  if (row.op === 'replace') return command('set', commandPath(path), value);
  if (row.op === 'delta') return command('add', commandPath(path), value);
  const key = path.pop();
  return command('insert', commandPath(path), /^\d+$/.test(key) ? key : JSON.stringify(key), value);
}

function operation({ type, args }, original) {
  if (!Array.isArray(args) || !args.length || args.some(arg => typeof arg !== 'string')) invalid();
  const parts = pathParts(args[0]);
  if (type === 'insert' && args.length === 3) {
    const key = /^\d+$/.test(args[1]) ? args[1] : literal(args[1]);
    if (typeof key !== 'string') invalid();
    return { op: original === 'add' ? 'add' : 'insert', path: pointer([...parts, key]), value: literal(args[2]) };
  }
  const path = pointer(parts);
  if (type === 'delete' && args.length === 1) return { op: 'remove', path };
  if (type === 'move' && args.length === 2) return { op: 'move', from: path, path: pointer(pathParts(args[1])) };
  if ((type === 'add' || type === 'set') && args.length === 2)
    return { op: type === 'add' ? 'delta' : 'replace', path, value: literal(args[1]) };
  invalid();
}

// Only writes are editable. A test or object merge separates runs: a subscription
// can remove or amend a command but cannot move it across an immutable operation.
export function preparePatchCommands(payloads) {
  const commands = [], sources = new Map(), barriers = [];
  for (const payload of payloads) {
    assertStJson(payload);
    if (!Array.isArray(payload)) {
      barriers.push({ kind: 'merge', value: payload?.stat_data ?? payload });
      continue;
    }
    for (const row of payload) {
      if (row?.op === 'test') { barriers.push({ kind: 'patch', value: [row] }); continue; }
      const command = patchCommand(row);
      sources.set(command, { run: barriers.length, op: row.op });
      commands.push(command);
    }
  }
  function apply(state) {
    const operations = [], evidence = [];
    let run = 0;
    function push(step) {
      const previous = operations.at(-1);
      if (step.kind === 'patch' && previous?.kind === 'patch') previous.value.push(...step.value);
      else operations.push(step);
    }
    for (const command of commands) {
      const source = sources.get(command);
      if (!command || !source && barriers.length) invalid();
      const target = source?.run ?? 0;
      if (target < run) invalid();
      while (run < target) push(barriers[run++]);
      const row = operation(command, source?.op);
      evidence.push(row);
      push({ kind: 'patch', value: [row] });
    }
    while (run < barriers.length) push(barriers[run++]);
    let changes = evidence.length;
    for (const { kind, value } of operations) {
      if (kind === 'patch') state = applyStJsonPatch(state, value);
      else { state = mergeStVariables(state, value); changes++; }
    }
    return { state, operations, evidence, changes, submitted: true };
  }
  return { commands, apply };
}
