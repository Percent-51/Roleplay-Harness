import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createTeamStore, compileLwWork } from '../../packages/cooperative-rp-runtime/team-engine/index.mjs';
import { openBranchCollections } from '../../packages/cooperative-rp-runtime/work-package/branch-collections.mjs';
import { lwPackageDbFilename } from '../../packages/cooperative-rp-runtime/work-package/desktop-host-adapter.mjs';
import { createLwPackageHost02 } from '../../packages/desktop-product/rph-0.2-lw-package-host.mjs';
import { openMemoryService } from '../../packages/memory-service/index.mjs';
import { exportSession, preflightSession, importSession, rollbackSnapshot } from '../../packages/archive-transfer/index.mjs';

const original = JSON.parse(fs.readFileSync(new URL('../../packages/cooperative-rp-runtime/works/packages/apocalypse/work.json', import.meta.url)));
const work = compileLwWork({ ...original, ui: undefined });
const sessionId = 'lw-123456789012345678901234', openingId = work.opening.id, workId = work.manifest.id;
const media = 'media-plugins/message-attachments.json', runtimeId = 'cooperative-rp-runtime';
const key = JSON.stringify([runtimeId, workId, sessionId, 'turn-1-ai']);
const filename = o => lwPackageDbFilename(o.dataRoot, workId, sessionId, openingId, work.openings);
const collections = o => openBranchCollections(filename(o) + '.t2-1', o);
function setup(dir) {
  const options = workspaceId => {
    const dataRoot = join(dir, workspaceId);
    fs.mkdirSync(dataRoot);
    return { dataRoot, workspaceId, workId, sessionId, openingId, packageRevision: 'apocalypse-test:4', file: join(dir, '旅行档.rphx') };
  };
  return [options('Windows 中文'), options('Android')];
}
function memory(o, run) {
  const service = openMemoryService({ path: join(o.dataRoot, 'rph-0.2/lw-packages-archive.sqlite') });
  const open = (id, branch) => service.openArchive({ scope: { workspaceId: o.workspaceId, runtimeId, workId, sessionId: id,
    branchId: JSON.stringify([openingId, branch]) }, readContext: () => ({ playerId: 'player', cycle: 1 }), assertAccess() {} });
  try { return run(open); } finally { service.close(); }
}
function seed(o, text) {
  const file = filename(o), store = createTeamStore({ filename: file, work });
  try {
    const state = store.readState('main');
    const turn = store.commitForegroundTurn({ branchId: 'main', turnId: 't1', expectedRevision: state.revision,
      nextState: state, inputText: '出门', narrativeText: text, tier: 'fast', actorResponses: [] });
    store.commitChroniclerUpdate({ branchId: 'main', opId: 'op1', sourceTurnId: 't1', turnNumber: 1,
      expectedRevision: turn.revision, nextState: turn.state, notes: [{ visibility: 'public', summary: text }] });
    store.branchFromTurn({ turnNumber: 1, newBranchId: 'side' });
  } finally { store.close(); }
  const stage = collections(o);
  try {
    stage.commit({ branchId: 'main', expectedSeq: 0, turn: 1, changes: [{ collection: 'diary', id: 'one', op: 'put', value: text }] });
    stage.fork({ from: 'main', branchId: 'side', at: 1 });
  } finally { stage.close(); }
  fs.mkdirSync(join(o.dataRoot, 'rph-0.2'), { recursive: true });
  memory(o, open => {
    for (const id of [sessionId, 'neighbor']) open(id, 'main').sync([{ id: 'lw-turn:1', cycle: 1, title: '首轮', kind: 'story_diary',
      sourceId: 't1', text: id === sessionId ? text : '邻档独有-' + text, knownBy: ['player'], revision: 1 }]);
  });
  const item = { source: text, attachments: [{ attachmentId: 'snd', kind: 'audio', mediaType: 'audio/wav', bytes: 4, url: 'data:audio/wav;base64,UklGRg==' }] };
  fs.mkdirSync(dirname(join(o.dataRoot, media)), { recursive: true });
  fs.writeFileSync(join(o.dataRoot, media), JSON.stringify({ [key]: item, [key.replace(sessionId, 'neighbor')]: { ...item, source: '邻图-' + text } }));
}
function verify(o, text, main = 'main', side = 'side') {
  const store = createTeamStore({ filename: filename(o), work });
  let sourceId;
  try {
    sourceId = store.readRecentTurns({ branchId: main })[0].turnId;
    assert.equal(store.readBranch(side).parentBranchId, main);
    for (const branchId of [main, side]) {
      assert.equal(store.readRecentTurns({ branchId })[0].narrativeText, text);
      assert.equal(store.searchNotes({ branchId, query: text })[0].summary, text);
      assert.deepEqual(store.auditMemory({ branchId }).issues, []);
    }
  } finally { store.close(); }
  const stage = collections(o);
  try { assert.equal(stage.get({ branchId: side, collection: 'diary', id: 'one' }), text); } finally { stage.close(); }
  memory(o, open => {
    const row = open(sessionId, main).list({ kind: 'story_diary' }).items[0];
    assert.equal(row.text, text);
    assert.equal(row.sourceId, sourceId);
  });
}

test('标准作品真库跨目录双向迁移，冷开读回分支、倒排、T2、统一记忆、媒体，不含邻档', async () => {
  using temp = fs.mkdtempDisposableSync(join(tmpdir(), 'transfer-'));
  const [a, b] = setup(temp.path); seed(a, '码头');
  const manifest = await exportSession(a);
  assert.equal(manifest.files.length, 4);
  assert.ok(manifest.files.every(r => /^[a-f0-9]{64}$/.test(r.sha256)));
  assert.doesNotMatch(fs.readFileSync(a.file, 'utf8'), /邻档独有|邻图/);
  assert.equal((await preflightSession(b)).conflict, false);
  assert.equal(fs.existsSync(filename(b)), false);
  await assert.rejects(preflightSession({ ...b, packageRevision: 'other' }), { code: 'TRANSFER_WORK' });
  await importSession(b); verify(b, '码头');
  assert.equal(JSON.parse(fs.readFileSync(join(b.dataRoot, media)))[key].attachments[0].bytes, 4);
  const file = join(temp.path, 'back.rphx');
  await exportSession({ ...b, file });
  assert.equal((await preflightSession({ ...a, file })).conflict, true);
  await importSession({ ...a, file, strategy: 'replace-with-pre-snapshot' }); verify(a, '码头');
});

test('真分支合并：同名树重映射、原线仍活动、同楼媒体独存、邻档不动', async () => {
  using temp = fs.mkdtempDisposableSync(join(tmpdir(), 'merge-'));
  const [a, b] = setup(temp.path); seed(a, '甲线'); seed(b, '乙线'); await exportSession(a);
  await assert.rejects(importSession(b), { code: 'TRANSFER_CONFLICT' });
  const result = await importSession({ ...b, strategy: 'keep-both-branch' });
  verify(b, '乙线'); verify(b, '甲线', result.branchMap.main, result.branchMap.side);
  const current = (await preflightSession(b)).current;
  assert.equal(current.active, 'main'); assert.equal(current.branches.length, 4);
  assert.equal(JSON.parse(fs.readFileSync(join(b.dataRoot, result.mediaConflictFile))).conflicts[key].source, '甲线');
  assert.equal(JSON.parse(fs.readFileSync(join(b.dataRoot, media)))[key].source, '乙线');
  memory(b, open => assert.equal(open('neighbor', 'main').list({ kind: 'story_diary' }).items[0].text, '邻档独有-乙线'));
});

test('覆盖中途写盘失败全部回滚；显式替换后从原子快照回滚', async () => {
  using temp = fs.mkdtempDisposableSync(join(tmpdir(), 'replace-'));
  const [a, b] = setup(temp.path); seed(a, '源头'); seed(b, '本机'); await exportSession(a);
  const options = { ...b, strategy: 'replace-with-pre-snapshot' };
  await assert.rejects(importSession({ ...options, fault({ applied }) { if (applied === 3) throw Error('disk full'); } }), /disk full/);
  verify(b, '本机');
  const { snapshotId } = await importSession(options); verify(b, '源头');
  assert.equal(JSON.parse(fs.readFileSync(join(b.dataRoot, media)))[key.replace(sessionId, 'neighbor')].source, '邻图-本机');
  await rollbackSnapshot({ dataRoot: b.dataRoot, snapshotId, confirm: true }); verify(b, '本机');
});

test('修改包体、SQLite 藏明文 API Key、未结前景强行合支均拒绝', async () => {
  using temp = fs.mkdtempDisposableSync(join(tmpdir(), 'guard-'));
  const [a, b] = setup(temp.path); seed(a, '旧路'); seed(b, '新路');
  const db = new DatabaseSync(filename(a));
  try { db.exec(`INSERT INTO lw_foreground VALUES('main','busy',1,0,'{}')`); } finally { db.close(); }
  await exportSession(a);
  assert.deepEqual((await preflightSession(b)).choices, ['replace-with-pre-snapshot']);
  await assert.rejects(importSession({ ...b, strategy: 'keep-both-branch' }), { code: 'TRANSFER_CONFLICT' });
  const bytes = fs.readFileSync(a.file); bytes[bytes.length - 1] ^= 1; fs.writeFileSync(a.file, bytes);
  await assert.rejects(importSession(b), { code: 'TRANSFER_INTEGRITY' }); verify(b, '新路');
  const saved = new DatabaseSync(filename(a));
  try { saved.prepare('UPDATE turns SET input_text=?').run(JSON.stringify({ nested: { apiKey: 'example-only' } })); } finally { saved.close(); }
  const file = join(temp.path, 'unsafe');
  await assert.rejects(exportSession({ ...a, file }), { code: 'TRANSFER_SECRET' });
  assert.equal(fs.existsSync(file), false);
});

test('正式 LW 宿主：回返锚点接管后实存一轮，T2 分叉迁移到另一工作空间后继续原角色', async () => {
  using tmp = fs.mkdtempDisposableSync(join(tmpdir(), 'anchor-'));
  const [a, b] = setup(tmp.path);
  const teamBackend = { async call({ role, messages }) {
    const payload = JSON.parse(messages.at(-1).content);
    const output = {
      host: { tier: 'standard', targetActorIds: payload.present?.map(p => p.id), estimatedMinutes: 1 },
      actor: { stance: 'neutral', spoken: '听到了。' },
      arbiter: { outcome: 'succeed', ruling: '两人在场。', advanceMinutes: 1 },
      chronicler: { note: '聊起晚会。' },
    }[role];
    return { text: output ? JSON.stringify(output) : '有人应了一声，鼓点又响起来了。' };
  } };
  const host = createLwPackageHost02({ dataRoot: a.dataRoot, workspaceId: a.workspaceId, teamBackend });
  let scope, fork;
  try {
    const first = await host.open({ workId, intent: 'new', anchorId: 'return', actorId: 'npc_黄志强' });
    scope = { workId, sessionId: first.sessionId, openingId: first.opening.id, packageRevision: first.stage.packageRevision };
    const turn = await host.send({ workId, sessionId: first.sessionId, text: '我问两人：“今晚去晚会吗？”' });
    await turn.chronicler;
    fork = await host.fork({ workId, sessionId: first.sessionId, fromTurnNumber: 1, targetBranchId: 'tonight' });
  } finally { await host.close(); }
  await exportSession({ ...a, ...scope });
  await importSession({ ...b, ...scope });
  const cold = createLwPackageHost02({ dataRoot: b.dataRoot, workspaceId: b.workspaceId, teamBackend });
  try {
    const restored = await cold.open({ workId, sessionId: scope.sessionId, intent: 'resume' });
    assert.deepEqual(restored.anchor, fork.anchor);
    assert.deepEqual(restored.messages, fork.messages);
    assert.equal(restored.branchId, 'tonight');
    assert.equal(restored.stage.collectionsSeq, fork.stage.collectionsSeq);
    assert.equal(restored.memoryScope.workspaceId, b.workspaceId);
  } finally { await cold.close(); }
});


function changeDb(o, sql) {
  const db = new DatabaseSync(filename(o));
  try { db.exec(sql); } finally { db.close(); }
}

function seedCold(o, name) {
  seed(o, name);
  const store = createTeamStore({ filename: filename(o), work });
  try {
    const locationId = store.readState('main').locationId;
    store.archiveEntry({ branchId: 'main', kind: 'roaming', itemId: 'r1', title: name, archivedAtTurn: 1,
      payload: { id: 'r1', name, tier: 'recurring', core: { identity: name }, runtime: { locationId },
        privateState: { reflections: { anchors: [name], recent: [] } } } });
    store.archiveEntry({ branchId: 'main', kind: 'dynamic', itemId: 'dyn_mark', title: name, archivedAtTurn: 1,
      payload: { title: name, text: name + '的旧记号', visibility: { scope: 'public' } } });
  } finally { store.close(); }
}

function verifyCold(o, name, main = 'main', side = 'side') {
  // Inspect before opening the runtime: a lazy first-open rebuild must not mask a broken transfer.
  const db = new DatabaseSync(filename(o), { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT count(*) n FROM archive_terms WHERE branch_id=? AND term=?').get(main, 'n:' + name).n, 1);
    assert.equal(db.prepare("SELECT count(*) n FROM archive_terms WHERE branch_id='obsolete'").get().n, 0);
  } finally { db.close(); }
  const store = createTeamStore({ filename: filename(o), work });
  try {
    const state = store.readState(main);
    store.recallRoaming(main, state, name);
    assert.ok(state.present.includes('r1'));
    assert.equal(state.roamingActors.r1.core.identity, name);
    assert.deepEqual(state.reflections.actors.r1.anchors, [name]);
    const find = branchId => store.readArchivedEntries({ branchId, kind: 'dynamic', query: name });
    assert.equal(find(main)[0].payload.text, name + '的旧记号');
    assert.deepEqual(find(side), []);
    const other = store.readState(side);
    store.recallRoaming(side, other, name);
    assert.equal(other.roamingActors.r1, undefined);
  } finally { store.close(); }
}

test('旧版十四表直迁，跨版本同 ID 合并后按分支原件恢复人物与记号', async () => {
  using temp = fs.mkdtempDisposableSync(join(tmpdir(), 'cold-merge-'));
  const [a, b] = setup(temp.path);
  seedCold(a, '船工');
  changeDb(a, 'DROP TABLE archive_terms');
  await exportSession(a);
  await importSession(b);
  verifyCold(b, '船工');
  const file = join(temp.path, 'return.rphx');
  changeDb(b, "UPDATE archived_entry_versions SET payload_json=replace(payload_json,'船工','木匠'), title='木匠'; DELETE FROM archive_terms");
  await exportSession({ ...b, file });
  const { branchMap } = await importSession({ ...a, file, strategy: 'keep-both-branch' });
  verifyCold(a, '船工');
  verifyCold(a, '木匠', branchMap.main, branchMap.side);
});

test('覆盖丢弃外来脏索引；写盘故障和快照回滚恢复本地冷档', async () => {
  using temp = fs.mkdtempDisposableSync(join(tmpdir(), 'cold-replace-'));
  const [a, b] = setup(temp.path);
  seedCold(a, '船工'); seedCold(b, '木匠');
  changeDb(a, "UPDATE archive_terms SET branch_id='obsolete'");
  await exportSession(a);
  const options = { ...b, strategy: 'replace-with-pre-snapshot' };
  await assert.rejects(importSession({ ...options, fault({ applied }) { if (applied === 3) throw Error('disk full'); } }), /disk full/);
  verifyCold(b, '木匠');
  const { snapshotId } = await importSession(options);
  verifyCold(b, '船工');
  await rollbackSnapshot({ dataRoot: b.dataRoot, snapshotId, confirm: true });
  verifyCold(b, '木匠');
});

test('未知附加表与同名伪造的冷档表均拒绝', async () => {
  using temp = fs.mkdtempDisposableSync(join(tmpdir(), 'cold-schema-'));
  const [a] = setup(temp.path);
  seed(a, '旧港');
  changeDb(a, 'CREATE TABLE unexpected(note TEXT)');
  await assert.rejects(exportSession(a), { code: 'TRANSFER_SCHEMA' });
  changeDb(a, 'DROP TABLE unexpected; DROP TABLE archive_terms; CREATE TABLE archive_terms(term TEXT)');
  await assert.rejects(exportSession(a), { code: 'TRANSFER_SCHEMA' });
});
