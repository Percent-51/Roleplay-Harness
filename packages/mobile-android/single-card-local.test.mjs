// 桌面 Node 上核对原业务接口；与 Android 真机、真实模型证据分开。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createLivingWorldCard, exportLivingWorldJson, importLivingWorldCard } from '../cooperative-rp-runtime/card-carrier.mjs';
import { createPersistentLivingWorldRuntime, readPersistentSaveSurface } from '../cooperative-rp-runtime/runtime.mjs';

test('原生 JSON 卡导入、开局、一轮 Mock、原存档、独立进程冷读', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rph-mobile-one-card-'));
  const work = {
    formatVersion: 1, id: 'one-card-dock', version: '1', title: '渡口一轮',
    play: { premise: '在渡口等船。', playerEntityId: 'player' },
    entities: [{ id: 'player', name: '旅人', kind: 'person' }, { id: 'dock', name: '渡口', kind: 'place' },
      { id: 'boatman', name: '船工', kind: 'person' }],
    characters: [{ id: 'boatman', profile: '船工谨慎，会先检查船。', goals: ['安全开船'], knownFactIds: [],
      initialState: { locationId: 'dock', condition: '正在检查绳索' } }],
    facts: [], principles: ['不替玩家作决定。'],
    initial: { time: 0, locationId: 'dock', present: ['boatman'], summary: '风吹过渡口，船工正在检查绳索。' },
    schedule: [], narrative: { style: '简明。', viewpoint: 'player' },
  };
  const card = importLivingWorldCard(exportLivingWorldJson(createLivingWorldCard(work)));
  assert.deepEqual(card.work, work);
  const calls = [], backend = { id: 'one-card-mock', async invoke(packet) {
    const { role } = JSON.parse(packet.messages.at(-1).content);
    calls.push(role);
    return { text: JSON.stringify({ kind: 'scene_turn', text: '风掠过水面，船还泊在渡口。', turnType: 'chat' }) };
  } };
  const runtime = createPersistentLivingWorldRuntime({ work: card.work, dataRoot: root,
    instanceId: 'one-session', backend, requestState: true });
  let expected, native;
  try {
    assert.equal(runtime.inspect().state.turns, 0);
    await runtime.submit({ text: '我看看水面。' }, { requestId: 'one-turn', mode: 'fast' });
    assert.ok(calls.length > 0);
    assert.equal(runtime.inspect().state.turns, 1);
    const saved = await runtime.save();
    assert.ok(saved.surface.store);
    expected = { state: runtime.inspect().state, messages: runtime.readSavedMessages(), conversation: runtime.readConversation() };
    native = readPersistentSaveSurface({ work: card.work, dataRoot: root, instanceId: 'one-session' });
  } finally {
    await runtime.close();
  }
  const inputFile = join(root, 'cold-input.json');
  await writeFile(inputFile, JSON.stringify({ work: card.work, root, expected, native }), { flag: 'wx' });
  const moduleUrl = new URL('../cooperative-rp-runtime/runtime.mjs', import.meta.url).href;
  const source = `import fs from 'node:fs'; import assert from 'node:assert/strict';
import {createPersistentSavedRuntime,readPersistentSaveSurface} from ${JSON.stringify(moduleUrl)};
const {work,root,expected,native}=JSON.parse(fs.readFileSync(${JSON.stringify(inputFile)}));
assert.deepEqual(readPersistentSaveSurface({work,dataRoot:root,instanceId:'one-session'}),native);
const runtime=createPersistentSavedRuntime({work,dataRoot:root,instanceId:'one-session'});
assert.deepEqual(runtime.inspect().state,expected.state);assert.deepEqual(runtime.readSavedMessages(),expected.messages);
assert.deepEqual(runtime.readConversation(),expected.conversation);await runtime.close();
console.log(JSON.stringify({pid:process.pid,turns:1,modelCalls:0,coldRead:true}));`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8', windowsHide: true });
  assert.equal(child.status, 0, child.stderr);
  const cold = JSON.parse(child.stdout.trim());
  assert.notEqual(cold.pid, process.pid);
  const report = { format: 'mobile-one-card-local-proof/v1', nodeVersion: process.version,
    environment: 'Windows Node；不是 Android 验收', dataRoot: root, mockModelCalls: calls.length,
    imported: true, opened: true, committedTurns: 1, nativeSaveReadback: true, cold };
  const reportFile = join(root, 'result.json');
  await writeFile(reportFile, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  assert.ok((await readFile(reportFile, 'utf8')).includes('coldRead'));
  console.log(JSON.stringify({ evidence: reportFile, ...report }));
});
