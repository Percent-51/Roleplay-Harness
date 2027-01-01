import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createStShellHost02 } from '../../packages/desktop-product/rph-0.2-st-shell-host.mjs';
import { openWebSession } from '../../packages/desktop-product/st-stage-web-session.mjs';
import { createSessionStore } from '../../packages/agent-tavern-runtime/store.mjs';
import { createAgentTavernMemory } from '../../packages/agent-tavern-runtime/memory.mjs';
import { exportOriginalCardPng } from '../../packages/runtime-adapters/native-editing/original-card-codec.mjs';
import { availableActions } from '../../packages/agent-tavern-runtime/action-catalog.mjs';
import { createAgentTavernCardLibrary } from '../../packages/agent-tavern-runtime/card-library.mjs';
import { lanternInnPack as pack } from '../../packages/agent-tavern-runtime/examples/lantern-inn-pack.mjs';
import { readSqliteSession, writeSqliteSession } from '../../packages/agent-tavern-runtime/session-files.mjs';
import { openMemoryService } from '../../packages/memory-service/index.mjs';
import { exportSession, preflightSession, importSession, rollbackSnapshot, backupLibrary, restoreLibrary } from '../../packages/archive-transfer/index.mjs';
import { pack as packFiles, unpack } from '../../packages/archive-transfer/bundle.mjs';
import { createMediaPluginsService } from '../../packages/media-plugins/service.mjs';
import { mediaMessageStamp } from '../../packages/media-plugins/turn-binding.mjs';
import { createTurnMediaReader } from '../../packages/media-plugins/turn-display.mjs';
import { sizedPng } from '../media-plugins/raster-fixtures.mjs';

const st = 'sillytavern', at = 'agent-tavern', media = 'media-plugins/message-attachments.json';
const read = file => JSON.parse(fs.readFileSync(file));
function put(file, value) {
  fs.mkdirSync(dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value));
}
function pair(dir, runtimeId) {
  return ['win', 'android'].map(workspaceId => {
    const dataRoot = join(dir, workspaceId); fs.mkdirSync(dataRoot);
    if (runtimeId === at) createAgentTavernCardLibrary({ directory: join(dataRoot, 'native/agent-tavern-cards') })
      .registerPack({ pack, directory: join(dataRoot, 'native/agent-tavern', pack.id) });
    return { workspaceId, dataRoot, runtimeId, sessionId: 'night', file: join(dir, '异地.rphx'),
      ...(runtimeId === st ? { workId: '港口.png', cardRevision: 'source-v1' } : { workId: pack.id }) };
  });
}
const base = o => join(o.dataRoot, 'native', o.runtimeId === at ? 'agent-tavern/' + o.workId : 'st-shell-sessions');
const pathOf = (o, id = o.sessionId) => join(base(o), id + (o.runtimeId === at ? '.at.sqlite' : '.json'));
const scopeOf = ({ workspaceId, runtimeId, workId }, sessionId, branchId) => ({ workspaceId, runtimeId, workId, sessionId, branchId });
function memory(o, session, branch, text) {
  const service = openMemoryService({ path: join(base(o), 'memory-v2.sqlite') });
  try {
    const archive = service.openArchive({ scope: scopeOf(o, session, branch), readContext: () => ({ playerId: 'player', cycle: 1 }) });
    if (text) archive.sync([{ id: 'log-1', kind: 'story_diary', cycle: 1, knownBy: ['player'], title: '过夜', text, sourceId: 'a1', revision: 1 }]);
    return archive.list({ kind: 'story_diary' }).items.map(row => row.text);
  } finally { service.close(); }
}
const mediaKey = (o, session, branch, message = 'opening') => {
  const key = JSON.stringify([o.runtimeId, o.workId, session, message]);
  return o.runtimeId === at ? JSON.stringify([key, o.workspaceId, branch]) : key;
};
function seedRelated(o, session, branch, text) {
  memory(o, session, branch, text);
  const file = join(o.dataRoot, media), entries = fs.existsSync(file) ? read(file) : {};
  entries[mediaKey(o, session, branch)] = { source: text, attachments: [
    { attachmentId: 'sound', kind: 'audio', mediaType: 'audio/wav', bytes: 4, url: 'data:audio/wav;base64,UklGRg==' }] };
  put(file, entries);
}
function verifyRelated(o, session, branch, text) {
  assert.ok(memory(o, session, branch).includes(text));
  const item = read(join(o.dataRoot, media))[mediaKey(o, session, branch)];
  assert.equal(item.source, text); assert.equal(item.attachments[0].url, 'data:audio/wav;base64,UklGRg==');
}
const stCard = { data: { name: '港口', first_mes: '船来了。', initialVariableState: { hp: 10 }, character_book: { entries: [
  { id: 7, comment: '骰池', enabled: true, constant: true, keys: [], position: 'before_char', insertion_order: 1,
    content: '<%= MvuHelper.rollPool(4,null,"PRE").join(",") %>' }] } } };
async function stHost(o, text, authorized = false) {
  let n = 0;
  return createStShellHost02({ ...o, originals: async () => ({ card: stCard }),
    cardIdentityFor: () => ({ workspaceId: o.workspaceId, runtimeId: st, workId: o.workId, cardRevision: o.cardRevision }),
    sourceVersionFor: () => 'v1', ejsFor: () => ({ enabled: authorized }), rollPoolGranted: () => authorized,
    model: { generate: () => ({ text: `${text}${++n}。<UpdateVariable>{"hp":${10 - n}}</UpdateVariable>` }) } });
}
async function seedSt(o, text) {
  const host = await stHost(o, text, true);
  try {
    const opened = await host.open({ workId: o.workId }); o.sessionId = opened.sessionId;
    const input = { workId: o.workId, sessionId: o.sessionId };
    const action = (actionId, payload) => host.action({ ...input, actionId, payload, requestId: actionId });
    await action('st-card-variable-write', { expectedRevision: 0, domain: 'chat', mode: 'replace', value: { clue: text } });
    const reply = await host.send({ ...input, text: '等船', requestId: 'one' });
    const messageId = reply.messages.at(-1).messageId;
    const ask = await action('message:regenerate', { messageId });
    const result = await action('message:confirm', { confirmationId: ask.messageMutation.confirmation.confirmationId });
    assert.equal(result.messages.at(-1).swipeId, 1);
    assert.equal(result.messages.at(-1).rollPoolReceipts[1][0].dice.length, 4);
    await host.openArchive(input);
  } finally { await host.close(); }
  seedRelated(o, o.sessionId, o.sessionId, text); seedRelated(o, 'neighbor', 'neighbor', '邻档独有');
}
// The story and all unrelated metadata must survive verbatim. Only the new
// archive identity and the origin of the two reserved numbers may change.
function assertStCopy(source, target, id = target.sessionId) {
  const original = read(pathOf(source)), copy = read(pathOf(target, id));
  const scope = scopeOf(target, id, id);
  const ledger = original.nativeSave.records[0].chat_metadata.rph_st_requests;
  assert.deepEqual(ledger.scope, original.scope);
  assert.deepEqual([...ledger.inherited, ...ledger.completed], ['one', 'message:confirm']);
  const nativeSave = structuredClone(original.nativeSave);
  nativeSave.sessionId = id;
  nativeSave.records[0].chat_metadata.rph_st_requests = { scope, completed: [], inherited: ['one', 'message:confirm'] };
  nativeSave.jsonl = nativeSave.records.map(row => JSON.stringify(row)).join('\n') + '\n';
  assert.deepEqual(copy, { ...original, scope, nativeSave });
}
function atStore(o) { return createSessionStore({ directory: base(o), pack, sqlite: true }); }
function seedAt(o, text, childId = 'child') {
  const store = atStore(o), sessionId = o.sessionId, branchId = 'main';
  store.create({ sessionId, workspaceId: o.workspaceId, branchId });
  const turn = store.appendTurn(sessionId, { input: '入住', text, requestId: 'paid' }, store.fence(sessionId)).turns[0];
  store.applySettlement(sessionId, turn.id, { stateDelta: {}, advanceOutline: false,
    optionIds: availableActions(pack, store.read(sessionId).state).slice(0, 2).map(row => row.actionId) }, store.fence(sessionId));
  store.branchFromMessage(store.readSnapshot(sessionId), turn.id, { sessionId: childId, title: '支线' });
  store.branchFromTurn(childId, turn.id, { sessionId: 'third', branchId: 'grandchild' });
  store.commitHostRequest(sessionId, 'paid', { binding: { method: 'send', workId: pack.id, sessionId, branchId, text: '入住' },
    state: 'terminal', outcome: 'completed', turnId: turn.id, actorReceipt: { turnId: turn.id, actors: { executed: true, count: 1, targets: ['lin'] } } });
  store.commitHostRequest(sessionId, 'fork', { binding: { method: 'fork', workId: pack.id, sessionId, scope: scopeOf(o, sessionId, branchId),
    revision: '2', anchor: { messageId: turn.id } }, state: 'terminal', outcome: 'completed', result: { runtimeId: at, workId: pack.id,
    sourceSessionId: sessionId, sessionId: childId, branchId: childId, requiresRestart: false, checkpointIncluded: true } });
  store.create({ sessionId: 'neighbor', branchId: 'other', workspaceId: o.workspaceId, userName: '邻档独有' });
  for (const id of [sessionId, childId, 'third', 'neighbor']) seedRelated(o, id, store.read(id).branchId, id === 'neighbor' ? '邻档独有' : text + id);
}
function verifyAt(o, text, map = {}, child = 'child') {
  const store = atStore(o), root = store.read(map.night ?? 'night'), side = store.read(map[child] ?? child), third = store.read(map.third ?? 'third');
  assert.equal(root.turns[0].text, text); assert.equal(root.workspaceId, o.workspaceId);
  assert.equal(side.parentSessionId, root.sessionId); assert.equal(side.parent.branchId, root.branchId);
  assert.equal(third.parent.sessionId, side.sessionId); assert.equal(third.parent.branchId, side.branchId);
  if (map.third) assert.equal(third.parentSessionId, side.sessionId);
  const { paid, fork } = root.hostRequests;
  assert.equal(paid.turnId, root.turns[0].id); assert.equal(paid.binding.branchId, root.branchId);
  assert.deepEqual(paid.actorReceipt.actors.targets, ['lin']); assert.deepEqual(fork.binding.scope, scopeOf(o, root.sessionId, root.branchId));
  assert.equal(fork.result.sourceSessionId, root.sessionId); assert.equal(fork.result.sessionId, side.sessionId);
  assert.equal(fork.result.branchId, side.branchId);
  for (const [id, save] of [['night', root], [child, side], ['third', third]]) verifyRelated(o, save.sessionId, save.branchId, text + id);
}

for (const runtimeId of [st, at]) {
  test(runtimeId + ' 整库覆盖前核目标档案的工作区，不能只检查来包', async () => {
    using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'destination-workspace-'));
    const [source, target] = pair(dir.path, runtimeId);
    put(join(source.dataRoot, 'workshop/drafts/story.json'), { title: '渡口' });
    await backupLibrary(source);
    if (runtimeId === st) await seedSt(target, '本机');
    else seedAt(target, '本机');
    const original = fs.readFileSync(pathOf(target));
    await assert.rejects(restoreLibrary({ dataRoot: target.dataRoot, workspaceId: source.workspaceId,
      file: source.file, confirm: true }), { code: 'TRANSFER_WORKSPACE' });
    assert.deepEqual(fs.readFileSync(pathOf(target)), original);
    assert.equal(fs.existsSync(join(target.dataRoot, '.archive-rescue')), false);
  });
}

test('AT 整库保存各支原时间，旧包可读；时间不完整、错位和无效时不替换', async () => {
  using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'at-save-dates-'));
  const [source, dest] = pair(dir.path, at);
  seedAt(source, '收好了');
  const target = { ...dest, workspaceId: source.workspaceId, confirm: true };
  const stamps = ['night', 'child', 'third', 'neighbor'].map((id, i) => {
    const time = new Date(Date.UTC(2026, 4, 9, 1, 2, 3, 40 - i));
    fs.utimesSync(pathOf(source, id), time, time);
    return [id, fs.statSync(pathOf(source, id)).mtime.toISOString()];
  });
  await backupLibrary(source);
  await restoreLibrary(target);
  const times = () => stamps.map(([id]) => [id, fs.statSync(pathOf(target, id)).mtime.toISOString()]);
  assert.deepEqual(times(), stamps);
  const { info, parts } = unpack(source.dataRoot, source.file, dir.path, 'library');
  const repack = (name, edit) => {
    const file = join(dir.path, name + '.rphx');
    packFiles(source.dataRoot, file, info, parts, files => {
      for (const [i, row] of files.entries()) if (info.files[i].updatedAt) row.updatedAt = info.files[i].updatedAt;
      edit(files);
    });
    return file;
  };
  const first = rows => rows.find(row => row.updatedAt);
  for (const [label, edit] of [
    ['missing', rows => delete first(rows).updatedAt],
    ['wrong', rows => { rows.find(row => !row.updatedAt).updatedAt = first(rows).updatedAt; }],
    ['invalid', rows => { first(rows).updatedAt = 'not a date'; }],
  ]) {
    await assert.rejects(restoreLibrary({ ...target, file: repack(label, edit) }), /TRANSFER_(?:INTEGRITY|WORK)/);
    assert.deepEqual(times(), stamps);
  }
  const legacy = repack('legacy', rows => rows.forEach(row => { delete row.updatedAt; }));
  await restoreLibrary({ ...target, file: legacy });
  verifyAt(target, '收好了');
});

function panelProfile(o, value) {
  const file = join(o.dataRoot, 'native', 'stage-objects.sqlite');
  const open = openWebSession(scopeOf(o, o.sessionId, o.branchId));
  const { stamp, pages } = open(file, { op: 'read' }, () => {});
  if (value === undefined) return new Map(pages[0].rows).get('profile');
  open(file, { op: 'commit', stamp, index: 0, layer: 'frame', clear: false, edits: [['profile', value]] }, () => {});
}

for (const runtimeId of [st, at]) {
  test(runtimeId + ' 应用换机：空的模型设置随身份和历史原样返回，另存后的更改不写回原档', async () => {
    using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'panel-profile-'));
    const [source] = pair(dir.path, runtimeId);
    if (runtimeId === st) await seedSt(source, '集市'); else seedAt(source, '灯火');
    source.branchId = runtimeId === st ? source.sessionId : 'main';
    const profile = JSON.stringify({ name: '纸船', modelSettings: { apiKey: '', imageGenKey: '' }, log: ['渡口', '收到'] });
    panelProfile(source, profile);
    await backupLibrary(source);
    const other = { ...source, dataRoot: join(dir.path, 'new') };
    fs.mkdirSync(other.dataRoot);
    await restoreLibrary({ ...other, confirm: true });
    assert.equal(panelProfile(other), profile);
    other.file = join(dir.path, 'save.rphx');
    await exportSession(other);
    const copy = await importSession({ ...other, strategy: 'keep-both-branch' });
    const sibling = { ...other, sessionId: copy.importedSessionId, branchId: copy.importedActive };
    assert.equal(panelProfile(sibling), profile);
    const changed = JSON.stringify({ ...JSON.parse(profile), name: '灯塔' });
    panelProfile(sibling, changed);
    assert.equal(panelProfile(sibling), changed);
    assert.equal(panelProfile(other), profile);
    assert.equal(panelProfile(source), profile);
  });
}

test('应用换机：非空、重复、其他位置或同页另存的敏感字段仍阻止整库和单档导出', async () => {
  using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'panel-stop-'));
  const [o] = pair(dir.path, st);
  await seedSt(o, '客船');
  o.branchId = o.sessionId;
  for (const value of [
    { modelSettings: { apiKey: ' ' } }, { modelSettings: { imageGenKey: ' ' } },
    { modelSettings: { apiKey: null } }, { other: { apiKey: '' } },
    { modelSettings: { apiKey: '' }, note: 'password=' },
    '{"modelSettings":{"apiKey":" ","apiKey":""}}',
  ]) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    panelProfile(o, text);
    for (const transfer of [backupLibrary, exportSession]) {
      await assert.rejects(transfer(o), { code: 'TRANSFER_SECRET' });
      assert.equal(fs.existsSync(o.file), false);
      assert.equal(panelProfile(o), text);
    }
  }
});

test('ST 保留两份：档头只记新号时也保留旧玩家楼的号，且不借助手行或脚本的同名字段', async () => {
  using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'st-legacy-numbers-'));
  const [origin] = pair(dir.path, st);
  await seedSt(origin, '渡口');
  const save = read(pathOf(origin)), { records } = save.nativeSave;
  records[0].chat_metadata.rph_st_requests.completed = ['message:confirm'];
  records.at(-1).extra.submitRequestId = 'assistant';
  records.find(row => row.is_user).extra.extra = { submitRequestId: 'script' };
  save.nativeSave.jsonl = records.map(row => JSON.stringify(row)).join('\n') + '\n';
  put(pathOf(origin), save);
  await exportSession(origin);
  const { importedSessionId: id } = await importSession({ ...origin, strategy: 'keep-both-branch' });
  const copy = read(pathOf(origin, id));
  assert.deepEqual(read(pathOf(origin)), save);
  assert.deepEqual(copy.nativeSave.records[0].chat_metadata.rph_st_requests,
    { scope: scopeOf(origin, id, id), completed: [], inherited: ['message:confirm', 'one'] });
  assert.deepEqual(copy.nativeSave.records.slice(1), records.slice(1));
  const host = await stHost(origin, '不可调用');
  try {
    const request = { ...origin, sessionId: id, branchId: id, requestId: 'one' };
    assert.equal((await host.read({ ...origin, requestId: 'one' })).requestOutcome.outcome, 'completed');
    assert.deepEqual((await host.read(request)).requestOutcome, { requestId: 'one', state: 'unknown' });
    await assert.rejects(host.send({ ...request, text: '再出发' }), { code: 'ST_REQUEST_INTERRUPTED' });
  } finally { await host.close(); }
});

test('ST 正式宿主写 JSONL、重生成、骰池和变量域，跨工作区冷开、双向迁移与独立会话并存', async () => {
  using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'st-transfer-'));
  const [a, b] = pair(dir.path, st); await seedSt(a, '源档'); b.sessionId = a.sessionId;
  put(join(a.dataRoot, 'rph-0.2/engine-config.json'), { stCompat: { trustCardUi: true } });
  put(join(a.dataRoot, 'rph-0.2/st-roll-pool-grants.json'), { apiKey: '<do-not-transfer>' });
  const manifest = await exportSession(a); assert.equal(manifest.files.length, 3);
  assert.doesNotMatch(fs.readFileSync(a.file, 'utf8'), /邻档独有|do-not-transfer|trustCardUi/);
  await assert.rejects(preflightSession({ ...b, cardRevision: 'wrong' }), { code: 'TRANSFER_WORK' });
  await assert.rejects(preflightSession({ ...b, runtimeId: at }), { code: 'TRANSFER_WORK' });
  assert.equal((await preflightSession(b)).conflict, false); await importSession(b);
  const first = read(pathOf(a)), restored = read(pathOf(b));
  assert.deepEqual(first.nativeSave.records[0].chat_metadata.rph_st_requests,
    { scope: first.scope, completed: ['one', 'message:confirm'], inherited: [] });
  assertStCopy(a, b);
  const meta = restored.nativeSave.records[0].chat_metadata.rph_st_shell;
  assert.equal(meta.cardVariableDomains.chat.clue, '源档'); assert.equal(meta.state.hp, 8);
  verifyRelated(b, b.sessionId, b.sessionId, '源档');
  const host = await stHost(b, '不可调用');
  try {
    const opened = await host.open(b), last = opened.messages.at(-1);
    assert.equal(last.swipeId, 1); assert.equal(last.rollPoolReceipts[0][0].dice.length, 4);
    const back = await host.action({ ...b, actionId: 'message:swipe', payload: { messageId: last.messageId, swipeId: 0 }, requestId: 'back' });
    assert.equal(back.messages.at(-1).text, first.nativeSave.records.at(-1).extra.swipes[0]);
  } finally { await host.close(); }
  const file = join(dir.path, 'return.rphx'); await exportSession({ ...b, file });
  await assert.rejects(importSession({ ...a, file }), { code: 'TRANSFER_CONFLICT' });
  const merged = await importSession({ ...a, file, strategy: 'keep-both-branch' });
  assert.deepEqual(read(pathOf(a)), first); assert.equal(merged.active, a.sessionId);
  const id = merged.importedSessionId; assert.notEqual(id, a.sessionId); assert.equal(merged.branchMap[a.sessionId], id);
  assertStCopy(b, a, id);
  verifyRelated(a, id, id, '源档');
  const cold = await stHost(a, '不可调用');
  try {
    for (const requestId of ['one', 'message:confirm']) {
      const original = { ...a, branchId: a.sessionId, requestId };
      const copy = { ...a, sessionId: id, branchId: id, requestId };
      assert.equal((await cold.read(original)).requestOutcome.outcome, 'completed');
      assert.deepEqual((await cold.read(copy)).requestOutcome, { requestId, state: 'unknown' });
      await assert.rejects(cold.send({ ...copy, text: '再问' }), { code: 'ST_REQUEST_INTERRUPTED' });
    }
  } finally { await cold.close(); }
});

test('ST 同名 PNG 与工作副本各自核对内容，不依赖外部版本参数', async () => {
  using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'st-card-'));
  const [a, b] = pair(dir.path, st); await seedSt(a, '渡口'); b.sessionId = a.sessionId;
  const cover = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  function install(o, card) {
    const file = join(o.dataRoot, 'native/sillytavern/characters', o.workId);
    fs.mkdirSync(dirname(file), { recursive: true }); fs.writeFileSync(file, exportOriginalCardPng(cover, card));
    delete o.cardRevision;
  }
  const working = o => join(o.dataRoot, 'rph-0.2/workshop/cards', o.workId, 'working-copy.json');
  const copy = { schema: 'original-card-working-copy@0.2', scope: { runtimeId: st, workId: a.workId }, revision: 3, card: stCard };
  install(a, stCard); put(working(a), copy); await exportSession(a);
  install(b, { data: { ...stCard.data, first_mes: '另一个开局' } }); put(working(b), copy);
  await assert.rejects(preflightSession(b), { code: 'TRANSFER_WORK' });
  install(b, stCard); put(working(b), { ...copy, revision: 4 });
  await assert.rejects(preflightSession(b), { code: 'TRANSFER_WORK' });
  put(working(b), { ...copy, preset: { name: '另一个预设' } });
  await assert.rejects(preflightSession(b), { code: 'TRANSFER_WORK' });
  put(working(b), copy); await importSession(b);
  assertStCopy(a, b);
});

test('AT 原生三层树、已结请求、媒体与统一记忆：从子档选择、双向、保留目标活动分支', async () => {
  using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'at-transfer-'));
  const [a, b] = pair(dir.path, at); seedAt(a, '甲线'); a.sessionId = b.sessionId = 'child';
  const archive = o => createAgentTavernMemory({ filename: join(base(o), 'memory-v2.sqlite'), store: atStore(o) });
  const original = archive(a);
  try { original.syncSession('child'); } finally { original.close(); }
  const info = await exportSession(a); assert.equal(info.branches.length, 3);
  assert.doesNotMatch(fs.readFileSync(a.file, 'utf8'), /邻档独有/);
  assert.equal((await preflightSession(b)).memoryRows, 4 + pack.characters.length); await importSession(b); verifyAt(b, '甲线');
  const file = join(dir.path, 'back.rphx'); await exportSession({ ...b, file });
  await assert.rejects(importSession({ ...a, file }), { code: 'TRANSFER_CONFLICT' });
  const merged = await importSession({ ...a, file, strategy: 'keep-both-branch' });
  assert.equal(merged.active, 'child'); assert.equal(merged.importedActive, merged.branchMap.child);
  assert.equal(merged.importedSessionId, merged.sessionMap.child); verifyAt(a, '甲线', merged.sessionMap); verifyAt(a, '甲线');
  const cold = archive(a);
  try { assert.ok(cold.directory(merged.importedSessionId).items.some(row => row.summary.includes('正文：甲线'))); }
  finally { cold.close(); }
  verifyRelated(a, 'neighbor', 'other', '邻档独有');
});

async function readStCandidates(o, swipeId) {
  const host = await stHost(o, '不可调用');
  try {
    const opened = await host.open(o), messageId = opened.messages.at(-1).messageId;
    const other = await host.action({ ...o, actionId: 'message:swipe', requestId: 'select-' + swipeId,
      payload: { messageId, swipeId } });
    const candidates = swipeId === 0 ? [other, opened] : [opened, other];
    const messages = candidates.map(page => page.messages.at(-1));
    assert.deepEqual(messages.map(row => row.swipeId), [0, 1]);
    return { messages, views: candidates.map(page => page.stShellState.display.at(-1)) };
  } finally { await host.close(); }
}

function mediaPage(scope, message, view) {
  const snapshot = { ...scope, memoryScope: scope, revision: '1', messages: [message] };
  if (view) snapshot.stShellState = { display: [view] };
  const reader = createTurnMediaReader();
  reader.publish(snapshot, new AbortController().signal);
  return { snapshot, display: reader.bind() };
}

for (const runtimeId of [st, at]) {
  test(runtimeId + ' 段落配图随重号档迁移，区分同楼候选并保留旧音频；拒绝错支和坏戳', async () => {
    using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'transfer-placed-'));
    const [source, target] = pair(dir.path, runtimeId);
    let messages, branch, views = [];
    if (runtimeId === st) {
      await seedSt(source, '渡口');
      branch = source.sessionId;
      ({ messages, views } = await readStCandidates(source, 0));
    } else {
      seedAt(source, '渡口');
      source.sessionId = 'child';
      const side = atStore(source).read(source.sessionId);
      branch = side.branchId;
      const { id, text } = side.turns[0];
      // Same prose and floor: only the candidate stamp can distinguish the two images.
      messages = [0, 1].map(swipeId => ({ messageId: id, role: 'assistant', text, swipeId }));
    }
    target.sessionId = source.sessionId;
    const scope = scopeOf(source, source.sessionId, branch), messageId = messages[0].messageId;
    const key = JSON.stringify([mediaKey(source, source.sessionId, branch, messageId)]);
    const bucket = {};
    for (const [i, message] of messages.entries()) {
      const stamp = mediaMessageStamp(runtimeId, message), png = sizedPng(i + 2, 2);
      const { snapshot, display } = mediaPage(scope, message, views[i]);
      const layout = display(snapshot, message).layout();
      const placement = { displayRevision: layout.displayRevision, afterBlockId: layout.blocks[0].blockId };
      bucket[stamp] = { source: message.text, stamp, attachments: [{ attachmentId: 'picture-' + i,
        kind: 'image', mediaType: 'image/png', bytes: png.length, url: 'data:image/png;base64,' + png.toString('base64'), placement }] };
    }
    assert.equal(Object.keys(bucket).length, 2);
    const original = join(source.dataRoot, media), restored = join(target.dataRoot, media);
    const entries = read(original);
    const legacyKey = id => JSON.stringify([runtimeId, source.workId, id, 'legacy-voice']);
    const voice = entries[mediaKey(source, source.sessionId, branch)];
    put(original, { ...entries, [legacyKey(source.sessionId)]: voice, [key]: bucket });
    await exportSession(source);
    await importSession(target);
    const before = read(restored);
    const merged = await importSession({ ...target, strategy: 'keep-both-branch' });
    const sessionId = merged.importedSessionId, branchId = merged.branchMap[branch];
    assert.notEqual(sessionId, source.sessionId);
    assert.notEqual(branchId, branch);
    const copied = read(restored);
    for (const [k, v] of Object.entries(before)) assert.deepEqual(copied[k], v);
    assert.deepEqual(copied[JSON.stringify([mediaKey(target, sessionId, branchId, messageId)])], bucket);
    assert.deepEqual(copied[legacyKey(sessionId)], voice);
    verifyRelated(target, sessionId, branchId, runtimeId === st ? '渡口' : '渡口child');
    if (runtimeId === st) ({ messages, views } = await readStCandidates({ ...target, sessionId }, 1));
    else assert.equal(atStore(target).read(sessionId).turns[0].id, messageId);
    const service = createMediaPluginsService({ dataRoot: target.dataRoot, mediaPlugins: 'on', playRead: assert.fail });
    try {
      const next = scopeOf(target, sessionId, branchId);
      for (const [i, message] of messages.entries()) {
        const { snapshot, display } = mediaPage(next, message, views[i]);
        const [row] = (await service.project(snapshot, display)).messages;
        assert.deepEqual(row.mediaAttachments.map(a => a.attachmentId), ['picture-' + i]);
        assert.equal(row.mediaAttachments[0].placement.displayRevision, row.mediaLayout.displayRevision);
      }
      const other = mediaPage(next, { ...messages[0], swipeId: 2 });
      assert.equal((await service.project(other.snapshot, other.display)).messages[0].mediaAttachments, undefined);
    } finally { await service.close(); }

    const { info, parts } = unpack(source.dataRoot, source.file, dir.path, 'session');
    const content = read(parts.get('media.json'));
    assert.deepEqual(content[key], bucket);
    const [first, second] = Object.keys(bucket);
    const wrongBranch = JSON.stringify([JSON.stringify([JSON.stringify([runtimeId, source.workId, source.sessionId, messageId]),
      source.workspaceId, 'unrelated'])]);
    for (const [name, edit] of [
      ['branch', entries => { entries[wrongBranch] = entries[key]; delete entries[key]; }],
      ['stamp', entries => { entries[key][first].stamp = second; }],
      ['format', entries => { entries[key] = { invalid: { ...entries[key][first], stamp: 'invalid' } }; }],
    ]) {
      const changed = structuredClone(content), file = join(dir.path, name + '.rphx');
      edit(changed);
      put(parts.get('media.json'), changed);
      packFiles(source.dataRoot, file, info, parts);
      await assert.rejects(preflightSession({ ...target, file }), { code: 'TRANSFER_WORK' });
      await assert.rejects(importSession({ ...target, file, strategy: 'keep-both-branch' }), { code: 'TRANSFER_WORK' });
      assert.deepEqual(read(restored), copied);
    }
  });
}

test('ST 覆盖前拒绝只改外层归属、完成号仍属于另一工作区的旧档', async () => {
  using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'st-bad-owner-'));
  const [a, b] = pair(dir.path, st); await seedSt(a, '来自甲'); b.sessionId = a.sessionId;
  await exportSession(a);
  const invalid = read(pathOf(a)); invalid.scope.workspaceId = b.workspaceId;
  put(pathOf(b), invalid);
  await assert.rejects(preflightSession(b), { code: 'BACKUP_STRUCTURE' });
  await assert.rejects(importSession({ ...b, strategy: 'replace-with-pre-snapshot' }), { code: 'BACKUP_STRUCTURE' });
  assert.deepEqual(read(pathOf(b)), invalid);
});

for (const runtime of [st, at]) {
  test(`${runtime} 覆写中途磁盘满恢复原档；成功覆写后 WAL 冷开、快照回滚与邻档隔离`, async () => {
    using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'transfer-replace-'));
    const [a, b] = pair(dir.path, runtime);
    if (runtime === st) {
      await seedSt(a, '来自甲'); b.sessionId = a.sessionId;
      const old = read(pathOf(a)); old.scope.workspaceId = b.workspaceId;
      old.nativeSave.records[0].chat_metadata.rph_st_requests.scope = old.scope;
      old.nativeSave.records.at(-1).extra.swipes[1] = old.nativeSave.records.at(-1).mes = '乙档原文';
      old.nativeSave.jsonl = old.nativeSave.records.map(row => JSON.stringify(row)).join('\n') + '\n';
      put(pathOf(b), old); seedRelated(b, b.sessionId, b.sessionId, '乙'); seedRelated(b, 'neighbor', 'neighbor', '邻档独有');
    } else { seedAt(a, '来自甲'); seedAt(b, '乙', 'targetSide'); }
    const before = fs.readFileSync(pathOf(b));
    const verify = () => {
      if (runtime === at) verifyAt(b, '乙', {}, 'targetSide');
      else { assert.deepEqual(fs.readFileSync(pathOf(b)), before); verifyRelated(b, b.sessionId, b.sessionId, '乙'); }
      verifyRelated(b, 'neighbor', runtime === at ? 'other' : 'neighbor', '邻档独有');
    };
    await exportSession(a); const replace = { ...b, strategy: 'replace-with-pre-snapshot' };
    await assert.rejects(importSession({ ...replace, fault({ name }) {
      if (name.endsWith('memory-v2.sqlite')) throw Object.assign(Error('disk full'), { code: 'ENOSPC' });
    } }), { code: 'ENOSPC' });
    verify(); assert.equal(fs.existsSync(join(b.dataRoot, '.archive-transfer-pending')), false);
    const { snapshotId } = await importSession(replace); assert.ok(snapshotId);
    if (runtime === at) {
      verifyAt(b, '来自甲'); assert.equal(fs.existsSync(pathOf(b, 'targetSide')), false);
      using cold = new DatabaseSync(pathOf(b)); cold.exec('PRAGMA journal_mode=WAL');
      assert.equal(cold.prepare('SELECT count(*) n FROM receipts').get().n, 2);
    } else assertStCopy(a, b);
    await rollbackSnapshot({ ...b, snapshotId, confirm: true }); verify();
    if (runtime === at) assert.equal(fs.existsSync(pathOf(b, 'child')), false);
  });
  test(`${runtime} 阻止明文凭据、包体篡改、身份错配与路径穿越`, async () => {
    using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'transfer-deny-'));
    const [a, b] = pair(dir.path, runtime);
    if (runtime === st) { await seedSt(a, '源'); b.sessionId = a.sessionId; } else seedAt(a, '源');
    await assert.rejects(exportSession({ ...a, workspaceId: 'wrong' }), { code: 'TRANSFER_WORK' });
    await assert.rejects(exportSession({ ...a, sessionId: '../bad' }));
    await exportSession(a); const bytes = fs.readFileSync(a.file); bytes[bytes.length - 1] ^= 1;
    const corrupt = join(dir.path, 'corrupt'); fs.writeFileSync(corrupt, bytes);
    await assert.rejects(importSession({ ...b, file: corrupt }), { code: 'TRANSFER_INTEGRITY' });
    assert.ok(!fs.existsSync(pathOf(b)));
    const blocked = join(dir.path, 'refused');
    if (runtime === at) {
      const row = readSqliteSession(pathOf(a)); row.hostRequests.paid.binding.apiKey = 'example-only';
      writeSqliteSession(pathOf(a), row);
    } else {
      const save = read(pathOf(a)); save.nativeSave.records[0].chat_metadata.rph_st_shell.state.apiKey = 'example-only';
      save.nativeSave.jsonl = save.nativeSave.records.map(row => JSON.stringify(row)).join('\n') + '\n';
      put(pathOf(a), save);
    }
    await assert.rejects(exportSession({ ...a, file: blocked }), { code: 'TRANSFER_SECRET' });
    assert.ok(!fs.existsSync(blocked));
  });
}

test('AT WAL 未检查点的新增进度阻止旧回滚；未结请求不得导出', async () => {
  using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'at-wal-'));
  const [a, b] = pair(dir.path, at); seedAt(a, '甲'); seedAt(b, '乙'); await exportSession(a);
  const { snapshotId } = await importSession({ ...b, strategy: 'replace-with-pre-snapshot' });
  using db = new DatabaseSync(pathOf(b)); db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
  db.exec(`UPDATE head SET body=json_set(body,'$.revision',99)`);
  await assert.rejects(rollbackSnapshot({ ...b, snapshotId, confirm: true }), { code: 'TRANSFER_STALE' });
  assert.equal(readSqliteSession(pathOf(b)).revision, 99);
  atStore(a).commitHostRequest(a.sessionId, 'open', { state: 'accepted', binding: { method: 'send', sessionId: a.sessionId, workId: a.workId } });
  await assert.rejects(exportSession({ ...a, file: join(dir.path, 'unresolved') }), { code: 'TRANSFER_PENDING' });
});

test('AT 同版本不同作品内容拒绝；同名异树冲突只可并存，不能覆盖', async () => {
  using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'at-work-'));
  const [a, b] = pair(dir.path, at); seedAt(a, '甲'); await exportSession(a);
  const registration = join(b.dataRoot, 'native/agent-tavern-cards', pack.id, 'work.json');
  const original = read(registration), changed = structuredClone(original); changed.card.pack.title = '另一部'; put(registration, changed);
  await assert.rejects(preflightSession(b), { code: 'TRANSFER_WORK' }); put(registration, original);
  atStore(b).create({ sessionId: 'third', branchId: 'foreign', workspaceId: b.workspaceId });
  assert.deepEqual((await preflightSession(b)).choices, ['keep-both-branch']);
  await assert.rejects(importSession({ ...b, strategy: 'replace-with-pre-snapshot' }), { code: 'TRANSFER_CONFLICT' });
  const result = await importSession({ ...b, strategy: 'keep-both-branch' }); verifyAt(b, '甲', result.sessionMap);
  assert.equal(atStore(b).read('third').branchId, 'foreign');
  const child = { sessionId: 'third', file: join(dir.path, 'child.rphx') };
  await exportSession({ ...a, ...child });
  assert.deepEqual((await preflightSession({ ...b, ...child })).choices, ['keep-both-branch']);
  await assert.rejects(importSession({ ...b, ...child, strategy: 'replace-with-pre-snapshot' }), { code: 'TRANSFER_CONFLICT' });
});

test('AT 旧 JSON 转 SQLite；原件附表明文与含上级跳转的登记路径拒绝', async () => {
  using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'at-legacy-'));
  const [a, b] = pair(dir.path, at);
  const store = createSessionStore({ directory: base(a), pack, sqlite: false });
  const old = store.create({ workspaceId: a.workspaceId, sessionId: a.sessionId, branchId: 'first' });
  assert.ok(fs.existsSync(join(base(a), 'night.json')));
  await exportSession(a); await importSession(b);
  assert.deepEqual(readSqliteSession(pathOf(b)), { ...old, workspaceId: b.workspaceId });
  {
    using db = new DatabaseSync(pathOf(b));
    db.exec(`CREATE TABLE extra(payload TEXT); INSERT INTO extra VALUES ('{"apiKey":"example-only"}')`);
  }
  await assert.rejects(exportSession({ ...b, file: join(dir.path, 'blocked') }), { code: 'TRANSFER_SECRET' });
  const registration = join(a.dataRoot, 'native/agent-tavern-cards', a.workId, 'work.json');
  put(registration, { ...read(registration), saveDirectory: 'wrong/../native/agent-tavern/' + a.workId });
  await assert.rejects(preflightSession(a), { code: 'TRANSFER_PATH' });
});

test('CLI 三个入口共用 runtimeId 分发，参数冲突与未知引擎均拒绝', async () => {
  using dir = fs.mkdtempDisposableSync(join(tmpdir(), 'transfer-cli-'));
  const [a, b] = pair(dir.path, at); seedAt(a, '命令行');
  function run(method, options, ...args) {
    const file = join(dir.path, 'options.json'); put(file, options);
    return spawnSync(process.execPath, ['packages/archive-transfer/cli.mjs', method, file, ...args], { encoding: 'utf8' });
  }
  const { runtimeId, ...source } = a;
  assert.equal(run('exportSession', source, runtimeId).status, 0);
  assert.equal(run('preflightSession', b, st).status, 1);
  assert.equal(JSON.parse(run('preflightSession', b).stdout).conflict, false);
  assert.equal(run('importSession', b).status, 0); verifyAt(b, '命令行');
  await assert.rejects(preflightSession({ ...b, runtimeId: 'unknown' }), { code: 'TRANSFER_RUNTIME' });
});
