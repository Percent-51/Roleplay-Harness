import { isDeepStrictEqual } from 'node:util';
import { object } from './protocol.mjs';
import { estimateWorldBookTokens as estimate } from './vendor/dsh-worldbook-budget.mjs';
import { estimateHistoryTokens } from './history-compaction.mjs';
import { projectWriterImageText } from './writer-image-projection.mjs';

export const CURRENT_STATE_INSTRUCTION = 'authoritativeState是当前存档的状态基线，不能用初始设定或旧楼层里的数值覆盖。authoritativeState为空对象时，状态数值尚未初始化；缺失数值不能猜测、补造或当作零，等待作者初始化或玩家完成开局确认后再引用具体数值。recentStateChanges列出最近一次实际改变状态的已结算楼层的键及当前值，不是待执行增量；中间楼层没有状态变化时，这些当前值仍然有效，最新剧情继续按recentTurns或currentFacts承接。涉及相应人物、资源、时间、位置或关系时，用当前值组织对白、行动与可行选择，不重复执行变化、不为展示每个字段制造剧情。不把内心、未公开身份自动讲给玩家，不把建议或待办写成已发生事实；玩家自由行动仍可自然接住。';

/** 从同一存档的已提交快照投影当前值，不从正文推断或重放操作。 */
export function projectRecentStateChanges(session) {
  const latest = session.turns.at(-1);
  if (!latest?.settled && latest?.settlement?.status !== 'failed') return undefined;
  const rejectedUpdates = session.turns.filter(turn => turn.settlement?.affectsStateDelta === true).map(turn => ({
    sourceMessageId: turn.id, revision: turn.revision, status: 'failed', protocol: turn.settlement.protocol,
    code: turn.settlement.code, fields: turn.settlement.fields.map(key => ({ key, value: session.state[key] })),
    stateCommitted: false,
  }));
  // 空结算保留快照链上的前次变化，不把空楼当成新的变化来源。
  for (let index = session.turns.length - 1; index >= 0; index--) {
    const turn = session.turns[index];
    if (!turn.settled) continue;
    const fields = Object.entries(session.state)
      .filter(([key, value]) => !isDeepStrictEqual(turn.before.state[key], value))
      .map(([key, value]) => ({ key, value }));
    if (fields.length) return { sourceMessageId: turn.id, revision: turn.revision, fields,
      ...(rejectedUpdates.length ? { rejectedUpdates } : {}) };
  }
  return rejectedUpdates.length ? { fields: [], rejectedUpdates } : undefined;
}

// Only the writer carries the complete authoritativeState alongside this hint.
export function writerChangeHints(session) {
  const changes = projectRecentStateChanges(session);
  if (!changes) return;
  for (const field of changes.fields) {
    const value = field.value;
    if (Array.isArray(value) || (value !== null && typeof value === 'object' && Buffer.byteLength(JSON.stringify(value)) >= 512) ||
        (typeof value === 'string' && Buffer.byteLength(value) >= 512)) {
      delete field.value;
      field.valueFrom = 'authoritativeState';
    }
  }
  return changes;
}

const MEMBER_INSTRUCTION = 'authoritativeState是存档现状，不能用初始设定或旧楼层里的数值覆盖。缺失数值不猜、不补、不作零，待作者初始化或玩家确认开局。recentStateChanges指最近实际改变状态的已结算楼，空结算不清除。changedPaths按key下的原键逐层指向变动处，以现值为准，不重放。承接recentTurns或currentFacts，结合人物、资源、时地和关系写对白、行动及可行选择，接住自由输入。勿逐项报账、泄露内心或秘密身份，勿把建议和待办当成事实。';

// Only current locations are actionable. A removal names the surviving container,
// never the old member; arrays have no stable member identity in this contract.
function changedPaths(before, after, room, cost = Buffer.byteLength) {
  const paths = [];
  function visit(old, value, path) {
    if (old === value) return true;
    if (object(old) && object(value) && !Object.keys(old).some(key => !Object.hasOwn(value, key))) {
      for (const key of Object.keys(value)) {
        if (!visit(old[key], value[key], [...path, key])) return false;
      }
      return true;
    }
    if (Array.isArray(value) && isDeepStrictEqual(old, value)) return true;
    if (!path.length) return false;
    room -= cost(JSON.stringify(path));
    if (room < 0) return false;
    paths.push(path);
    return true;
  }
  if (visit(before, after, []) && paths.length) return paths;
}

const ACTIVITY_INSTRUCTION = 'authoritativeState是当前存档，不能用初始设定或旧楼层里的数值覆盖。缺值不猜、不补、不作零，待作者初始化或玩家确认。recentStateChanges是最近实际变化，不重放。changedByFloor按回复消息下标列各楼前后变动的键；[]只指状态未变，未列楼不推断。核旧事看原话和现值，询问、意向、建议、待办或转述不等于已办，不补做。承接recentTurns或currentFacts，结合人物、资源、时地和关系接住自由输入。勿逐项报账、泄露内心或秘密身份。';
const activityBytes = Buffer.byteLength(CURRENT_STATE_INSTRUCTION) - Buffer.byteLength(ACTIVITY_INSTRUCTION);
const activityTokens = estimate(CURRENT_STATE_INSTRUCTION) - estimate(ACTIVITY_INSTRUCTION);

function comparableTurn(turn, session, cycle) {
  return turn.settled && object(turn.stateDelta) && !turn.stateDeltaSkipped && !turn.settlementPartial &&
    !turn.pendingArchive && !turn.revisions?.length && turn.memoryCycle === cycle &&
    (turn.cardVersion === undefined ? !session.cardSync : turn.cardVersion === session.packVersion);
}

function sameKeys(state, keys) {
  return state && Object.keys(state).length === keys.length && keys.every(key => Object.hasOwn(state, key));
}

// The writer may try several window sizes. Follow the committed chain once,
// only as far as a visible hint needs it, even across empty settlements.
function snapshotChain(session, cycle) {
  const { turns, state } = session, keys = Object.keys(state);
  let current = state, depth = 0;
  return count => {
    while (depth < count) {
      const turn = turns[turns.length - depth - 1], before = turn.before?.state;
      if (!comparableTurn(turn, session, cycle) || !isDeepStrictEqual(turn.after?.state, current) ||
          !sameKeys(before, keys)) return false;
      current = before;
      depth++;
    }
    return true;
  };
}

// A change of scene can displace the last change to another field. Keep the
// actual message addresses, not the player's intention or the proposed delta.
function activityRows(session, floorCount, connected) {
  const { turns, state } = session, keys = Object.keys(state), rows = [];
  const commands = new Map();
  for (const { afterTurns } of session.commandMessages ?? [])
    commands.set(afterTurns, (commands.get(afterTurns) ?? 0) + 1);
  let floor = floorCount - 1 - Number(!!session.pendingInput);
  for (let i = turns.length - 1; i >= 0; i--) {
    if (!connected(turns.length - i)) break;
    const turn = turns[i], before = turn.before.state, current = turn.after.state;
    floor -= commands.get(i + 1) ?? 0;
    const changed = keys.filter(key => !isDeepStrictEqual(before[key], current[key]));
    rows.push([floor, changed]);
    // The tagged legacy layout costs more than the equivalent JSON property.
    // Count the wire escaping, and keep each floor whole, including empty ones.
    const wire = JSON.stringify('<changedByFloor>\n' + JSON.stringify(Object.fromEntries(rows)) + '\n</changedByFloor>\n');
    if (Buffer.byteLength(wire) > activityBytes || estimate(wire) > activityTokens) {
      rows.pop();
      break;
    }
    floor -= turn.triggerOnly ? 1 : 2;
  }
  return rows;
}

function memberAt(value, path) {
  for (const part of path) {
    if (!object(value) || !Object.hasOwn(value, part)) return;
    value = value[part];
  }
  return value;
}

// A direction already identifies the numeric member. For other changes, keep
// each object's path list whole and never name a location missing today.
function changeDetails(fields, before, after, visible = after) {
  const up = [], down = [], members = [];
  for (const { key, changedPaths } of fields) {
    const other = [];
    let complete = true;
    for (const path of changedPaths ?? [[]]) {
      const shown = memberAt(visible[key], path);
      if (shown === undefined) {
        complete = false;
        continue;
      }
      const old = memberAt(before[key], path), now = memberAt(after[key], path);
      if (Number.isFinite(old) && Number.isFinite(now) && Number.isFinite(shown) && old !== now)
        (now > old ? up : down).push([key, ...path]);
      else if (path.length) other.push(path);
    }
    if (complete) for (const path of other) members.push([key, ...path]);
  }
  const shift = up.length || down.length ? { ...(up.length && { up }), ...(down.length && { down }) } : undefined;
  return { shift, members };
}

// Compare only the delivered turns and their two joins. Automatic diaries
// already have the exact turn index; a history tool page has message IDs.
export function historyStateActivity(session, pack, cycle) {
  if (!pack?.id || pack.id !== session.packId || pack.version == null || pack.version !== session.packVersion ||
      !Number.isSafeInteger(cycle) || cycle <= 0) return;
  const { turns, state } = session, keys = Object.keys(state);
  if (!keys.length) return;
  let positions;
  return (hits, room) => {
    const changedByFloor = {}, numericShiftByFloor = {}, changedPathsByFloor = {};
    for (const { messageId, floor, text, index: knownIndex } of hits) {
      if (knownIndex == null) positions ??= new Map(turns.map((turn, i) => [turn.id, i]));
      const index = knownIndex ?? positions.get(messageId), turn = turns[index];
      if (!turn || turn.id !== messageId || turn.text !== text || !comparableTurn(turn, session, cycle) || turn.truncated ||
          (turn.bookReferences?.version != null && turn.bookReferences.version !== pack.version)) continue;
      const before = turn.before?.state, after = turn.after?.state;
      if (!sameKeys(before, keys) || !sameKeys(after, keys) ||
          (index && !isDeepStrictEqual(before, turns[index - 1].after?.state)) ||
          !isDeepStrictEqual(after, index + 1 === turns.length ? state : turns[index + 1].before?.state)) continue;
      const changed = keys.filter(key => !isDeepStrictEqual(before[key], after[key]));
      changedByFloor[floor] = changed;
      const fields = changed.map(key => ({ key, changedPaths: object(before[key]) && object(after[key])
        ? changedPaths(before[key], after[key], room, estimate) : undefined }));
      const { shift, members } = changeDetails(fields, before, after, state);
      if (shift) numericShiftByFloor[floor] = shift;
      if (members.length) changedPathsByFloor[floor] = members;
    }
    if (Object.keys(changedByFloor).length) return { changedByFloor,
      ...(Object.keys(numericShiftByFloor).length && { numericShiftByFloor }),
      ...(Object.keys(changedPathsByFloor).length && { changedPathsByFloor }) };
  };
}

// Both read paths must retain their existing floor and direction hints if
// the member paths cannot travel in the very same packet.
export function historyActivityViews(activity, stateNote) {
  if (!activity) return [];
  const { changedPathsByFloor, ...base } = activity;
  const views = [{ ...base, stateNote }];
  if (changedPathsByFloor) views.unshift({ ...activity,
    stateNote: stateNote + 'changedPathsByFloor按楼列当时改动、现仍可查的原键路径；未列不推断。' });
  return views.filter(view => {
    const image = projectWriterImageText(JSON.stringify(view));
    return !image.replaced && !image.diagnostics.length;
  });
}

function shiftInstruction(shift, previous) {
  const line = 'authoritativeState是存档现状，不能用初始设定或旧楼层里的数值覆盖。缺值不猜、不作零。recentStateChanges指最近一次已结变化；' +
    (previous === MEMBER_INSTRUCTION ? 'changedPaths指key下的变动路径；' : '') +
    (previous === ACTIVITY_INSTRUCTION ? 'changedByFloor按回复下标列变动键，[]只指状态未变，未列不推断；' : '') +
    'numericShift按原键列该楼数值升降，同键未必同一人。依原话和现值接戏，勿重放、泄密，勿把意向、建议或转述当事实。';
  // Pay for the entire additional section out of the actual instruction it
  // replaces. Existing member paths and the floor index have first claim.
  const wire = JSON.stringify('<numericShift>\n' + JSON.stringify(shift) + '\n</numericShift>\n');
  if (Buffer.byteLength(line) + Buffer.byteLength(wire) <= Buffer.byteLength(previous) &&
      estimate(line) + estimate(wire) < estimate(previous) &&
      estimateHistoryTokens(line) + estimateHistoryTokens(wire) < estimateHistoryTokens(previous)) return line;
}

// A single projection serves all window-fitting attempts for this writer request.
export function writerStateContext(session, { floorCount, memoryCycle, pack } = {}) {
  const changes = writerChangeHints(session);
  const result = { recentStateChanges: changes, stateInstruction: CURRENT_STATE_INSTRUCTION };
  if (!changes?.sourceMessageId) return result;
  const index = session.turns.findLastIndex(turn => turn.id === changes.sourceMessageId);
  const source = session.turns[index];
  if (!source?.settled || !source.after?.state) return result;
  let bytes = Buffer.byteLength(CURRENT_STATE_INSTRUCTION) - Buffer.byteLength(MEMBER_INSTRUCTION);
  let tokens = estimate(CURRENT_STATE_INSTRUCTION) - estimate(MEMBER_INSTRUCTION);
  for (const field of changes.fields) {
    const before = source.before.state[field.key], now = session.state[field.key];
    if (!object(before) || !object(now) || !isDeepStrictEqual(source.after.state[field.key], now)) continue;
    const paths = changedPaths(before, now, bytes);
    if (!paths) continue;
    // Price the entire field including quotes escaped inside the message. Never
    // evict dialogue or a rule to make room for an incomplete list of changes.
    const encoded = JSON.stringify(JSON.stringify({ changedPaths: paths }));
    const size = Buffer.byteLength(encoded), cost = estimate(encoded);
    if (size > bytes || cost > tokens) continue;
    field.changedPaths = paths;
    result.stateInstruction = MEMBER_INSTRUCTION;
    bytes -= size;
    tokens -= cost;
  }
  const includeRows = result.stateInstruction === CURRENT_STATE_INSTRUCTION && session.turns.length > 1;
  const bound = pack?.id && pack.id === session.packId && pack.version != null && pack.version === session.packVersion &&
    Number.isSafeInteger(memoryCycle) && memoryCycle > 0 && source.memoryCycle === memoryCycle;
  const shift = bound && changeDetails(changes.fields, source.before.state, session.state).shift;
  if (floorCount && (includeRows || shift)) {
    const connected = snapshotChain(session, memoryCycle ?? session.turns.at(-1).memoryCycle);
    const depth = session.turns.length - index;
    let rows;
    result.stateActivity = count => {
      let activity;
      if (includeRows && count >= 2) {
        rows ??= activityRows(session, floorCount, connected);
        const visible = rows.slice(0, count);
        if (visible.some(([, keys]) => !isDeepStrictEqual(keys, visible[0][1])))
          activity = { changedByFloor: Object.fromEntries(visible), stateInstruction: ACTIVITY_INSTRUCTION };
      }
      if (shift && depth <= count && connected(depth)) {
        const line = shiftInstruction(shift, activity?.stateInstruction ?? result.stateInstruction);
        if (line) return { ...activity, numericShift: shift, stateInstruction: line };
      }
      return activity;
    };
  }
  return result;
}

// Re-anchor numeric siblings where a value actually changed. A zero is a
// fact, not a verdict: only the author's rules determine what it constrains.
// Arrays are records, not counters. Never replay their contents or old values.
export function panelExecutionContext(session, changes) {
  if (!changes?.fields.length) return;
  const source = session.turns.findLast(turn => turn.id === changes.sourceMessageId);
  if (!source?.settled) return;
  const groups = [];
  let budget = 2048;
  function visit(before, now, path) {
    if (!now || typeof now !== 'object' || Array.isArray(now) || !before || typeof before !== 'object' || Array.isArray(before)) return;
    const numbers = [], changed = [], records = [];
    for (const [key, value] of Object.entries(now)) {
      if (Number.isFinite(value)) {
        numbers.push([key, value]);
        if (Number.isFinite(before[key]) && before[key] !== value) changed.push(key);
      } else if (Array.isArray(value)) {
        if (value.length) records.push([key, value.length]);
      } else if (value && typeof value === 'object') visit(before[key], value, [...path, key]);
    }
    if (!changed.length) return;
    const group = { path, changed, current: Object.fromEntries(numbers), listLengths: Object.fromEntries(records) };
    const bytes = Buffer.byteLength(JSON.stringify(group));
    if (bytes <= budget) { groups.push(group); budget -= bytes; }
  }
  const fields = changes.fields.map(({key}) => key);
  const subset = state => Object.fromEntries(fields.map(key => [key,state[key]]));
  visit(subset(source.before.state), subset(session.state), []);
  if (!groups.length) return;
  return '执行前核对（authoritativeState 中最近变动的数值及同级现值摘录，非完整状态；listLengths 是已有记录条数）：' +
    JSON.stringify(groups) + '\n先按作者规则区分各项用途；总量不等于余量，其他项有余量不代表可以替用。只写条件已满足的连续部分。';
}
