import { isDeepStrictEqual } from 'node:util';
import { freeze, object } from '../../agent-tavern-runtime/protocol.mjs';
import { inspectAsset } from './assets.mjs';
import { diagnostics, fail, readInput, text } from './input.mjs';
import { project } from './project.mjs';

const inspectedChats = new WeakSet();
// Only the original inspected object can supply this pre-merge distinction.
const swipeOrigins = new WeakMap();
const knownExtra = new Set(['stat_data', 'memory', 'summary', 'variables', 'data', 'swipes', 'swipe_id', 'swipe_info', 'send_date']);
const knownFields = new Set([...knownExtra, 'name', 'mes', 'role', 'content', 'is_user', 'is_system', 'extra', 'id']);
const knownSlot = new Set(['send_date', 'gen_started', 'gen_finished', 'variables', 'extra']);
const knownSlotExtra = new Set(['stat_data', 'data', 'variables', 'memory', 'summary']);
const knownData = new Set(['stat_data', 'delta_data', 'display_data', 'initialized_lorebooks', 'schema']);
const knownManifest = new Set(['type', 'version', 'characterName', 'exportedAt', 'activeBranchId', 'branches', 'chat_metadata']);
const knownBranch = new Set(['id', 'name', 'parentId', 'forkFloor', 'floorCount', 'messageCount', 'wordCount', 'createdAt',
  'updatedAt', 'chat_metadata', 'summary', 'memory']);
const knownRecord = new Set(['branchId', 'messages', 'chat_metadata', 'summary', 'memory']);
const knownMetadata = new Set(['note_prompt', 'note_interval', 'note_position', 'note_depth', 'note_role', 'authorNote',
  'authors_note', 'author_note', 'authorsNote', 'variables', 'stat_data', 'timedWorldInfo', 'summary', 'memory', 'extensions']);

function recordPrivate(value, known, where, at, unsupported) {
  for (const key of Object.keys(value)) if (!known.has(key)) {
    unsupported.add(`${where}.${key}`, `${where} 的 ${key} 仅在原件保留，不作为宿主指令`, at);
  }
}

function summariesOf(value, at, summaries) {
  for (const [key, item] of Object.entries(value)) {
    if (!['memory', 'summary', 'summarize', '1_memory', 'summaryText'].includes(key)) continue;
    const content = object(item) ? item.summary ?? item.text ?? item.content : item;
    if (text(content)) summaries.push({ ...at, key, text: content });
  }
}

function mvuData(value, where, at, unsupported) {
  if (value == null) return;
  if (!object(value)) {
    unsupported.add(where, `${where} 不是 MVU 数据对象，仅封存`, at);
    return;
  }
  recordPrivate(value, knownData, where, at, unsupported);
  return Object.fromEntries(Object.entries(value).filter(([key]) => knownData.has(key)));
}

// Compute only the fields that change when a different answer is active.
// A default fills a missing key. An unindexed variable replaces even a null.
function swipeOverlay(variables, data, slots, count) {
  const defaults = {}, common = {};
  for (const [key, value] of Object.entries(data)) {
    if (key === 'stat_data' || Object.hasOwn(variables, key)) continue;
    const used = [];
    for (let i = 0; i < count; i++) if (!Object.hasOwn(slots[i] ?? {}, key)) used.push(i);
    if (used.length) defaults[key] = { value, slots: used };
  }
  for (const [key, value] of Object.entries(variables)) {
    if (key === 'stat_data') continue;
    for (let i = 0; i < count; i++) {
      if (Object.hasOwn(slots[i] ?? {}, key) && isDeepStrictEqual(slots[i][key], value)) continue;
      common[key] = value;
      break;
    }
  }
  const overlay = {};
  if (Object.keys(defaults).length) overlay.defaults = defaults;
  if (Object.keys(common).length) overlay.variables = common;
  if (overlay.defaults || overlay.variables) return overlay;
}

// Inspect the unmerged slots. Both the active answer and what a reader sees
// after leaving it must be reproducible from the fields stRecord retains.
function swipeOrigin(variables, info, slots, count, shared, rowData, extraData) {
  const unindexed = object(variables) ? variables : undefined;
  const data = { ...extraData, ...rowData };
  const coversState = Object.hasOwn(unindexed ?? {}, 'stat_data');
  const missing = [];
  let invalid = false;
  for (let i = 0; i < count; i++) {
    const slot = slots[i] ?? {};
    if (shared == null) {
      if (coversState && !isDeepStrictEqual(slot.stat_data, unindexed.stat_data) ||
          Object.hasOwn(data, 'stat_data') && !Object.hasOwn(slot, 'stat_data')) invalid = true;
      if (slot.stat_data == null || coversState) missing.push(i);
      continue;
    }
    const own = Array.isArray(variables) ? variables[i] : undefined;
    if (own?.stat_data != null) continue;
    missing.push(i);
    const detail = info?.[i], local = detail?.variables;
    // stRecord keeps swipe_info.variables and extra.stat_data only. Do not
    // infer a filtered, null or empty original slot from the selected overlay.
    const filtered = !Object.hasOwn(local ?? {}, 'stat_data') && (
      local == null && Object.hasOwn(detail?.extra?.variables ?? {}, 'stat_data') ||
      Object.hasOwn(detail?.extra?.data ?? {}, 'stat_data'));
    if (filtered || Object.hasOwn(own ?? {}, 'stat_data') || slot.stat_data != null && !object(slot.stat_data) ||
        slots[i] != null && local == null && !Object.keys(slot).length) invalid = true;
  }
  if (invalid || (missing.length && shared != null && !object(shared))) return { invalid: true };
  const overlay = swipeOverlay(unindexed ?? {}, data, slots, count);
  // On re-save only the shell slots survive. Without an unindexed source we
  // cannot tell an extended tail from an explicit null at that same position.
  if (overlay?.defaults && !overlay.variables && slots.length < count) return { invalid: true };
  for (let i = 0; i < count; i++) {
    const slot = slots[i], local = info?.[i]?.variables;
    if (slot == null) {
      // EJS stops at an empty object, but can read past an absent slot.
      if (shared == null && !overlay && (rowData || extraData || unindexed)) return { invalid: true };
    } else if (overlay) {
      const keys = Object.keys(slot);
      if (!keys.length && !local) return { invalid: true };
      if (overlay.variables && keys.some(key => Object.hasOwn(overlay.variables, key) && !Object.hasOwn(local ?? {}, key)))
        return { invalid: true };
    }
  }
  return { missing, shared, ...(overlay && { overlay }) };
}

function message(row, native, at, ctx) {
  const { line } = at;
  const bad = reason => fail('MESSAGE', `楼层 ${at.floor}：${reason}`, line);
  if (!object(row) || row.extra != null && !object(row.extra)) bad('消息或 extra 不是对象');
  if (row.name != null && typeof row.name !== 'string') bad('署名必须为文本');
  if (native && ['is_user', 'is_system'].some(k => k in row && typeof row[k] !== 'boolean')) bad('角色标志必须为布尔值');
  const role = native ? row.is_user ? 'user' : row.is_system ? 'system' : 'assistant' : row.role;
  if (!['user', 'assistant', 'system'].includes(role)) bad('角色必须为 user、assistant 或 system');
  if (native && !('is_user' in row) && !row.is_system) ctx.warnings.add('IMPLICIT_ROLE', '缺少 is_user，按角色回复读取', at);
  const extra = row.extra ?? {};
  recordPrivate(extra, knownExtra, 'extra', at, ctx.unsupported);
  recordPrivate(row, knownFields, 'message', at, ctx.unsupported);
  summariesOf(row, at, ctx.summaries);
  summariesOf(extra, at, ctx.summaries);
  const swipes = row.swipes ?? extra.swipes;
  const info = row.swipe_info ?? extra.swipe_info;
  let selected = row.swipe_id ?? extra.swipe_id;
  let content = native ? row.mes : row.content;
  if (swipes != null && (!Array.isArray(swipes) || swipes.some(s => typeof s !== 'string'))) bad('swipes 必须为文本数组');
  if (info != null && (!Array.isArray(info) || info.some(s => s != null && (!object(s) || s.extra != null && !object(s.extra)))))
    bad('swipe_info 必须为候选信息数组');
  if (swipes?.length) {
    if (selected == null) {
      selected = Math.max(0, swipes.indexOf(content));
      ctx.warnings.add('SWIPE_INDEX', '无选中索引，按匹配正文的首项或第一个候选读取', at);
    }
    if (!Number.isSafeInteger(selected) || selected < 0 || selected >= swipes.length) bad('swipe_id 超出候选范围');
    if (content == null) {
      content = swipes[selected];
      ctx.warnings.add('SWIPE_BODY', '无正文，已使用选中候选', at);
    } else if (content !== swipes[selected]) ctx.warnings.add('SWIPE_EDIT', '正文与选中候选不同，分别保留', at);
    ctx.report.alternativeCount += swipes.length - 1;
  } else {
    if (selected != null && (!Number.isSafeInteger(selected) || selected < 0)) bad('swipe_id 需要非负整数');
    if (swipes || info || selected != null) ctx.warnings.add('EMPTY_SWIPES', '无可用候选，保留原正文及候选元数据', at);
    selected = 0;
  }
  if (typeof content !== 'string') bad('缺少文本正文');
  if (row.send_date != null && !['string', 'number'].includes(typeof row.send_date)) bad('send_date 必须是时间文本或数值');
  if (info && info.length !== swipes?.length) ctx.warnings.add('SWIPE_INFO', '候选详情与候选数不一致，原件保留全部详情', at);
  const variables = row.variables ?? extra.variables;
  if (variables != null && !object(variables) && !(Array.isArray(variables) && variables.every(v => v == null || object(v))))
    bad('variables 必须为对象或分候选对象数组');
  const slots = Array.isArray(variables) ? [...variables] : [];
  for (const [i, slot] of (info ?? []).entries()) if (slot) {
    const location = { ...at, swipe: i };
    recordPrivate(slot, knownSlot, 'swipe_info', location, ctx.unsupported);
    const details = slot.extra ?? {};
    recordPrivate(details, knownSlotExtra, 'swipe_info.extra', location, ctx.unsupported);
    if (i === selected) summariesOf(details, location, ctx.summaries);
    const data = mvuData(details.data, 'swipe_info.extra.data', location, ctx.unsupported);
    const local = slot.variables ?? details.variables;
    if (local != null && !object(local)) bad('候选变量不是对象');
    if (local) ctx.report.hasVariables = true;
    if (data || local || details.stat_data != null) slots[i] = {
      ...(details.stat_data != null ? { stat_data: details.stat_data } : {}), ...data, ...local, ...slots[i] };
  }
  if (variables != null) ctx.report.hasVariables = true;
  const rowData = mvuData(row.data, 'message.data', at, ctx.unsupported);
  const extraData = mvuData(extra.data, 'extra.data', at, ctx.unsupported);
  const active = Array.isArray(variables) ? variables[selected] : variables;
  const shared = (Array.isArray(variables) ? undefined : variables?.stat_data)
    ?? rowData?.stat_data ?? extraData?.stat_data ?? extra.stat_data ?? row.stat_data;
  const origin = role === 'assistant' && at.floor === ctx.lastFloor && swipes?.length > 1
    ? swipeOrigin(variables, info, slots, swipes.length, shared, rowData, extraData) : undefined;
  if (object(variables)) slots[selected] = slots[selected] ? { ...slots[selected], ...variables } : variables;
  const state = active?.stat_data ?? shared ?? slots[selected]?.stat_data;
  if (state != null && !object(state) || slots.some(v => v?.stat_data != null && !object(v.stat_data))) bad('stat_data 必须为对象');
  if (rowData || extraData || state) slots[selected] = { ...extraData, ...rowData, ...slots[selected], ...(state ? { stat_data: state } : {}) };
  if (slots.some(v => v?.stat_data)) ctx.report.hasState = true;
  if (state != null) ctx.latestState = state;
  ctx.report.floorCount++;
  const parsed = { ...at, role, content, name: row.name, sendDate: row.send_date ?? extra.send_date, state, variables, slots,
    swipes, swipeId: selected, swipeInfo: info, hidden: native && row.is_system === true };
  if (origin) swipeOrigins.set(parsed, origin);
  return parsed;
}

function branch(metadata, chatMetadata, rows, native, context, source = {}) {
  const { id, parentId = null, forkFloor = null } = metadata;
  const at = { branchId: id, line: source.line ?? context.first };
  if (!object(chatMetadata) || chatMetadata.variables != null && !object(chatMetadata.variables) ||
      chatMetadata.stat_data != null && !object(chatMetadata.stat_data)) fail('METADATA', '聊天元数据、变量或快照不是对象', at.line);
  const summaries = [];
  summariesOf(chatMetadata, at, summaries);
  summariesOf(metadata, at, summaries);
  if (source.value) summariesOf(source.value, at, summaries);
  if (object(chatMetadata.extensions)) {
    summariesOf(chatMetadata.extensions, at, summaries);
    recordPrivate(chatMetadata.extensions, new Set(['summary', 'memory', 'summarize', '1_memory']), 'extensions', at, context.unsupported);
  }
  recordPrivate(chatMetadata, knownMetadata, 'chat_metadata', at, context.unsupported);
  if (chatMetadata.timedWorldInfo) context.unsupported.add('TIMED_WORLD', '世界书计时记录保留，不直接重放冷却和粘滞效果', at);
  if (chatMetadata.timedWorldInfo != null && !object(chatMetadata.timedWorldInfo)) fail('METADATA', 'timedWorldInfo 不是对象', at.line);
  if ('note_interval' in chatMetadata || 'note_position' in chatMetadata)
    context.unsupported.add('NOTE_SCHEDULE', '作者注释的频率和位置需宿主确认', at);
  if (chatMetadata.variables) context.report.hasVariables = true;
  const ctx = { ...context, summaries, lastFloor: rows.length, latestState: chatMetadata.stat_data ?? chatMetadata.variables?.stat_data };
  if (ctx.latestState != null && !object(ctx.latestState)) fail('METADATA', '聊天变量 stat_data 不是对象', at.line);
  const messages = rows.map(({ value, line }, index) => message(value, native, { branchId: id, floor: index + 1, line }, ctx));
  if (ctx.latestState) context.report.hasState = true;
  if (summaries.length) context.report.hasSummary = true;
  if (!messages.length) context.warnings.add('EMPTY_BRANCH', '空分支没有历史楼层', at);
  return { id, parentId, forkFloor, metadata, metadataLine: at.line, chatMetadata, messages, summaries, latestState: ctx.latestState };
}

function tree(header, rows, ctx) {
  const invalid = (reason, line = ctx.first) => fail('BRANCH', reason, line);
  if (!Array.isArray(header.branches) || !header.branches.length) invalid('分支清单须为非空数组');
  const byId = new Map(), records = new Map();
  recordPrivate(header, knownManifest, 'manifest', { line: ctx.first }, ctx.unsupported);
  for (const b of header.branches) {
    if (!text(b?.id) || byId.has(b.id)) invalid('分支 id 缺失或重复');
    if (b.forkFloor != null && (!Number.isSafeInteger(b.forkFloor) || b.forkFloor < 0)) invalid('分支 forkFloor 不是非负整数');
    recordPrivate(b, knownBranch, 'branch_metadata', { line: ctx.first, branchId: b.id }, ctx.unsupported);
    byId.set(b.id, b);
  }
  if (!byId.has(header.activeBranchId)) invalid('activeBranchId 不在清单中');
  const visited = new Set();
  let roots = 0;
  for (const b of byId.values()) {
    if (b.parentId == null) roots++;
    const path = new Set();
    for (let id = b.id; id != null && !visited.has(id); id = byId.get(id).parentId) {
      if (!byId.has(id)) invalid('parentId 指向不存在的分支');
      if (path.has(id)) invalid('parentId 构成循环');
      path.add(id);
    }
    for (const id of path) visited.add(id);
  }
  if (roots !== 1) invalid('分支树须有且仅有一条根主线');
  for (const { value, line } of rows) {
    if (!byId.has(value?.branchId) || records.has(value.branchId) || !Array.isArray(value.messages))
      invalid('分支记录未声明、重复或缺少 messages 数组', line);
    records.set(value.branchId, { value, line });
  }
  return header.branches.map(b => {
    if (!records.has(b.id)) invalid('清单中的分支缺少聊天记录');
    const { value, line } = records.get(b.id);
    const meta = value.chat_metadata ?? b.chat_metadata ?? header.chat_metadata ?? {};
    recordPrivate(value, knownRecord, 'branch', { line, branchId: b.id }, ctx.unsupported);
    return branch(b, meta, value.messages.map(value => ({ value, line })), false, ctx, { value, line });
  });
}

export function inspectExternal(input) {
  const warnings = diagnostics(), unsupported = diagnostics();
  const rows = readInput(input, unsupported);
  const { value: first, line } = rows[0];
  const report = { branchCount: 0, floorCount: 0, alternativeCount: 0, hasVariables: false, hasState: false, hasSummary: false };
  const ctx = { report, warnings, unsupported, first: line };
  let branches, header = {}, activeBranchId = 'main', asset;
  if (object(first) && 'branches' in first) {
    header = first;
    branches = tree(header, rows.slice(1), ctx);
    activeBranchId = header.activeBranchId;
    Object.assign(report, { format: 'branches-jsonl', label: '多分支对话' });
  } else if (object(first) && ('mes' in first || !('role' in first && 'content' in first) &&
      ('chat_metadata' in first || 'user_name' in first || 'character_name' in first))) {
    const hasHeader = !('mes' in first);
    if (hasHeader) header = first;
    if (!hasHeader || header.chat_metadata == null)
      warnings.add('MISSING_METADATA', '缺少聊天元数据，按空元数据读取', { line });
    if (['user_name', 'character_name'].some(k => header[k] != null && typeof header[k] !== 'string'))
      fail('METADATA', '玩家名与角色名应为文本', line);
    if (header.user_name === 'unused' || header.character_name === 'unused')
      warnings.add('PLACEHOLDER_NAME', '原生占位名不作为昵称，优先采用楼层署名或目标名称', { line });
    recordPrivate(header, new Set(['user_name', 'character_name', 'chat_metadata', 'create_date']), 'header', { line }, unsupported);
    branches = [branch({ id: 'main' }, header.chat_metadata ?? {}, hasHeader ? rows.slice(1) : rows, true, ctx)];
    Object.assign(report, { format: 'st-jsonl', label: 'SillyTavern 原生聊天' });
  } else if (object(first) && ('role' in first || 'content' in first)) {
    branches = [branch({ id: 'main' }, {}, rows, false, ctx)];
    Object.assign(report, { format: 'messages-jsonl', label: '单线标准对话' });
  } else {
    if (rows.length !== 1) fail('FORMAT', '无法识别 JSONL 首行结构', line);
    const result = inspectAsset(rows[0], warnings, unsupported);
    asset = result.asset;
    Object.assign(report, { format: result.format, label: result.label, itemCount: result.itemCount });
  }
  report.branchCount = branches?.length ?? 0;
  report.warnings = warnings.list(); report.unsupported = unsupported.list();
  const preservedUnsupported = { source: branches ? rows.map(row => row.value) : first, items: report.unsupported };
  const inspected = freeze({ report, preservedUnsupported, ...(branches ? { kind: 'chat', header, branches, activeBranchId } : { kind: 'asset', asset }) });
  if (branches) inspectedChats.add(inspected);
  return inspected;
}

// D9 only. A fully populated row still needs the original selection rules,
// but no other floor may supply its state.
export function importedSwipeSource(branch, initialState) {
  const row = branch.messages.at(-1);
  const origin = swipeOrigins.get(row);
  if (!origin || origin.invalid) return origin;
  const { shared, ...receipt } = origin;
  if (!receipt.missing.length) return receipt;
  if (shared != null) return { ...receipt, base: { kind: 'shared', state: shared } };
  const previous = branch.messages.findLast(item => item !== row && item.state != null);
  if (previous) return { ...receipt, base: { kind: 'message', floor: previous.floor } };
  const state = branch.chatMetadata.stat_data ?? branch.chatMetadata.variables?.stat_data;
  return { ...receipt, base: state != null ? { kind: 'chat-metadata', state } : { kind: 'target-initial', state: initialState } };
}

export function projectExternalChat(inspected, target) {
  if (!inspectedChats.has(inspected)) fail('NOT_INSPECTED', '请使用本进程聊天体检原件');
  return project(inspected, target);
}
