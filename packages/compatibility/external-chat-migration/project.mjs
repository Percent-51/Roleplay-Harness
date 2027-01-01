import { createPortableGameSession } from '../portable-game-identity.mjs';
import { validateStSessionTitle } from '../st-shell-session.mjs';
import { SAVE_FORMAT } from '../../agent-tavern-runtime/store.mjs';
import { initialState, normalizePack, packForSession, validateState } from '../../agent-tavern-runtime/pack.mjs';
import { identifier, object } from '../../agent-tavern-runtime/protocol.mjs';
import { check, diagnostics, fail, text } from './input.mjs';

function pick(source, fields) {
  return Object.fromEntries(fields.filter(k => source?.[k] != null).map(k => [k, source[k]]));
}

function authorNote(meta) {
  const note = meta.note_prompt ?? meta.authorNote ?? meta.authors_note ?? meta.author_note ?? meta.authorsNote;
  const content = object(note) ? note.content : note;
  if (!text(content)) return;
  const depth = meta.note_depth ?? note.depth, role = meta.note_role ?? note.role;
  return { content, enabled: meta.note_interval !== 0 && note.enabled !== false,
    ...(Number.isSafeInteger(depth) && depth >= 0 ? { depth } : {}),
    ...([0, 1, 2, 'user', 'assistant', 'system'].includes(role) ? { role } : {}) };
}

// 原生行与 shell 消息各有自己的读取入口。只映射已知字段，不能展开来源 extra。
function stRecord(row, index, user, character) {
  const { role, swipes, swipeId, swipeInfo, variables, state, slots } = row;
  const name = text(row.name) ? row.name : role === 'user' ? user : role === 'system' ? 'System' : character;
  const fields = {};
  if (typeof row.sendDate === 'string' || typeof row.sendDate === 'number') fields.send_date = row.sendDate;
  if (swipes?.length) {
    fields.swipes = swipes;
    fields.swipe_id = swipeId;
    fields.swipe_info = swipes.map((_, i) => {
      const slot = swipeInfo?.[i];
      return { ...pick(slot, ['send_date', 'gen_started', 'gen_finished', 'variables']), extra: pick(slot?.extra, ['stat_data']) };
    });
  }
  const shellVariables = slots.length && (swipes?.length || variables) ? Array.from(slots, slot => slot ?? null) : null;
  const id = index === 0 && role === 'assistant' ? 'opening' : `import-${index + 1}`;
  const extra = { ...fields, world_runtime_message_id: id, name,
    ...(row.hidden ? { role, is_hidden: true } : {}),
    ...(shellVariables ? { variables: shellVariables } : {}),
    ...(state ? { stat_data: state } : {}), ...(slots[swipeId] ? { data: slots[swipeId] } : {}) };
  return { name, is_user: role === 'user', is_system: row.hidden || role === 'system', mes: row.content, ...fields,
    ...(variables != null ? { variables } : {}), extra };
}

function stSession(branch, scope, common, names, target, warnings) {
  const { messages, chatMetadata: meta, latestState } = branch;
  const state = latestState ?? target.initialState ?? {};
  if (!latestState) warnings.add('NO_SNAPSHOT', '无来源状态快照，请核对目标卡初始状态', { branchId: branch.id });
  const note = authorNote(meta);
  const shell = { ...common, revision: 0, state, cardVariableDomains: { chat: meta.variables ?? {}, character: {}, script: {} },
    ...(note ? { authorNote: note } : {}) };
  const chat_metadata = { ...pick(meta, ['variables', 'timedWorldInfo', 'note_prompt', 'note_depth', 'note_role', 'note_position',
    'note_interval', 'memory', 'summary']), ...(common.parentSessionId ? { main_chat: common.parentSessionId } : {}), rph_st_shell: shell };
  const records = [{ user_name: names.user, character_name: names.character, chat_metadata },
    ...messages.map((row, i) => stRecord(row, i, names.user, names.character))];
  const jsonl = records.map(row => JSON.stringify(row)).join('\n') + '\n';
  const { runtimeId, workId, sessionId } = scope;
  return createPortableGameSession({ scope, nativeSave: { runtimeId, workId, sessionId, records, jsonl } });
}

// 原 AT 读取器会将同一快照在每个 before/after 位置完整序列化。按引用计一次大小，
// 在稀疏大快照被放大为超大 JSON 之前停止，不能截断历史或跳过原生校验。
function checkCheckpointSize(save) {
  const sizes = new Map();
  let bytes = 0;
  function count(state) {
    if (!sizes.has(state)) sizes.set(state, Buffer.byteLength(JSON.stringify(state)));
    bytes += sizes.get(state);
    if (bytes > 64 * 1024 * 1024) fail('AT_CHECKPOINT_SIZE', '单分支 AT 状态快照展开超过 64 MiB，需要宿主分批落盘支持');
  }
  count(save.state); count(save.helperOpeningState);
  for (const turn of save.turns) { count(turn.before.state); count(turn.after.state); }
  for (const row of save.commandMessages) count(row.state);
}

function atSession(branch, scope, common, names, pack, warnings) {
  const { messages, chatMetadata: meta } = branch;
  const hasOpening = messages[0]?.role === 'assistant' && text(messages[0].content);
  const { workspaceId, sessionId, branchId } = scope;
  const save = { ...common, format: SAVE_FORMAT, packId: pack.id, packVersion: pack.version,
    workspaceId, sessionId, branchId, userName: names.user, chatVariables: meta.variables ?? {},
    opening: hasOpening ? messages[0].content : pack.openings[0], turns: [], revision: 0, commandMessages: [],
    progress: { chapter: 0, beat: 0, completed: false } };
  if (common.parentSessionId) save.parent = { sessionId: common.parentSessionId, branchId: common.parentSessionId, turnId: null };
  if (!hasOpening) warnings.add('TARGET_OPENING', 'AT 要求非空开场，将在来源楼层前显示目标作品首个开场', { branchId: branch.id });
  const schema = packForSession(pack, save).stateSchema;
  let state = initialState(pack, save);
  function apply(snapshot, line) {
    if (!snapshot) return;
    try { state = validateState(schema, snapshot); }
    catch (error) {
      if (!['STATE_INVALID', 'ST_MVU_SCHEMA_VALIDATION'].includes(error.code)) throw error;
      if (snapshot === branch.latestState) fail('AT_STATE', '最新状态与目标作品变量表不匹配，请先确认映射', line);
      warnings.add('AT_HISTORY_STATE', '历史快照与目标变量表不符，仅封存；此处沿用上一有效状态', { line });
    }
  }
  apply(meta.stat_data ?? meta.variables?.stat_data, branch.metadataLine);
  if (hasOpening) apply(messages[0].state, messages[0].line);
  save.helperOpeningState = state;
  const point = () => ({ state, progress: save.progress });
  // 独立消息不产生 AT 结算轮。它的快照只能落在相邻轮次共享的状态边界。
  function boundary(row) {
    if (!row.state) return;
    apply(row.state, row.line);
    if (save.turns.length) save.turns.at(-1).after = point();
    else save.helperOpeningState = state;
    warnings.add('AT_BOUNDARY', '非回复楼快照映射到所在轮次边界，逐楼原值另存', { line: row.line, floor: row.floor });
  }
  for (let i = hasOpening ? 1 : 0; i < messages.length; i++) {
    const row = messages[i], next = messages[i + 1];
    const id = `import-${row.floor}`;
    if (!text(row.content)) {
      boundary(row);
      warnings.add('AT_EMPTY', 'AT 不接受空正文，该楼仅封存', { floor: row.floor, line: row.line });
      continue;
    }
    if (row.role === 'user' && !next && !row.hidden) {
      boundary(row);
      save.pendingInput = { turnId: id, text: row.content };
      continue;
    }
    const pair = row.role === 'user' && !row.hidden && next?.role === 'assistant' && text(next.content);
    if (pair || row.role === 'assistant') {
      if (pair) boundary(row);
      const reply = pair ? messages[++i] : row;
      const before = point();
      apply(reply.state, reply.line);
      save.turns.push({ id: `import-${reply.floor}`, revision: ++save.revision, input: pair ? row.content : '',
        ...(!pair ? { triggerOnly: true } : {}), text: reply.content, before, after: point(),
        settled: true, options: [], optionsSource: 'disabled' });
    } else {
      boundary(row);
      const command = row.hidden ? 'comment' : row.role === 'user' ? 'send' : 'sys';
      save.commandMessages.push({ messageId: id, role: command === 'send' ? 'user' : 'assistant', command,
        name: text(row.name) ? row.name : command === 'send' ? names.user : 'System', text: row.content,
        revision: ++save.revision, afterTurns: save.turns.length, state });
      if (command !== 'send') warnings.add('AT_SYSTEM', '系统楼按 AT 独立系统消息或隐藏注释保留', { line: row.line, floor: row.floor });
    }
  }
  save.state = state;
  checkCheckpointSize(save);
  if (!branch.latestState) warnings.add('NO_SNAPSHOT', '未发现选中楼层状态，采用目标作品初始状态', { branchId: branch.id });
  if (messages.some(row => row.swipes?.length > 1)) warnings.add('AT_SWIPES', 'AT 仅接管选中正文，其他候选与索引在原件保留', { branchId: branch.id });
  if (authorNote(meta)) warnings.add('AT_NOTE', '作者注释留在原件，未自动启用为 AT 指导', { branchId: branch.id });
  return createPortableGameSession({ scope, nativeSave: save, pack });
}

export function project(inspected, target = {}) {
  const { runtimeId, workspaceId, sessionId } = target;
  if (!['sillytavern', 'agent-tavern'].includes(runtimeId)) fail('TARGET', '请选择 ST 或 AT 目标');
  const st = runtimeId === 'sillytavern';
  if (!text(workspaceId)) fail('TARGET', '缺少目标工作空间');
  if (st && target.initialState !== undefined) {
    if (!object(target.initialState)) fail('TARGET', '初始状态应为对象');
    check(target.initialState);
  }
  if (!st && !object(target.pack)) fail('TARGET', 'AT 需要已绑定作品包');
  const pack = st ? null : normalizePack(target.pack);
  const workId = st ? target.workId : pack.id;
  if (!st && target.workId !== undefined && target.workId !== workId) fail('TARGET', 'AT 目标作品与作品包不符');
  const header = inspected.header;
  const ids = new Map();
  let suffix = 0;
  identifier(sessionId, '目标会话 ID');
  for (const b of inspected.branches) ids.set(b.id, identifier(b.parentId == null ? sessionId : `${sessionId}-b${++suffix}`));
  const branches = inspected.branches.map(b => {
    const warnings = diagnostics(), id = ids.get(b.id);
    const byRole = role => b.messages.find(row => row.role === role && text(row.name))?.name;
    const names = { user: [header.user_name, byRole('user'), target.userName].find(v => text(v) && v !== 'unused') ?? '玩家',
      character: [header.character_name, header.characterName, byRole('assistant'), target.characterName].find(v => text(v) && v !== 'unused') ?? '角色' };
    const scope = { runtimeId, workspaceId, workId, sessionId: id, branchId: id };
    const common = {};
    if (b.parentId != null) common.parentSessionId = ids.get(b.parentId);
    if (text(b.metadata.name)) common.title = validateStSessionTitle(b.metadata.name);
    const session = st ? stSession(b, scope, common, names, target, warnings) : atSession(b, scope, common, names, pack, warnings);
    return { sourceBranchId: b.id, parentId: b.parentId, forkFloor: b.forkFloor, session, warnings: warnings.list(),
      ...(!st ? { memory: { suggestions: b.summaries, canRebuild: !b.summaries.length, requiresConfirmation: true },
        handoff: '历史楼层原样保留在只读原件中，下轮起由 AT 接管结算与记忆。' } : {}) };
  });
  return { runtimeId, activeSessionId: ids.get(inspected.activeBranchId), branches, preservedUnsupported: inspected.preservedUnsupported };
}
