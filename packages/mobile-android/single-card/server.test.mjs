import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSingleCardServer } from './server.mjs';

test('ST 单卡接线：坏卡、模型失败保持原存档，正常发送保存后恢复同会话', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rph-android-st-one-'));
  let failModel = true;
  let service = await createSingleCardServer({ dataRoot: root, log: () => {}, model: {
    generate(request) { if (failModel) throw new Error('mock-model-failed'); return { text: '船工：绳索已检查。' }; }
  } });
  const request = async (path, body) => {
    const response = await fetch(service.url + path, body === undefined ? {} : { method: 'POST', body });
    return { status: response.status, value: await response.json() };
  };
  try {
    assert.equal((await request('import', '{}')).status, 400);
    assert.equal((await request('state')).value.imported, false);
    const card = await readFile(new URL('./fixtures/dock.json', import.meta.url));
    assert.equal((await request('import', card)).status, 200);
    assert.equal((await request('open', '')).status, 200);
    const before = (await request('state')).value.view;
    assert.equal(before.messages.length, 1);
    const failure = await request('send', JSON.stringify({ text: '我看看绳索。' }));
    assert.equal(failure.status, 400); assert.equal(failure.value.message, 'mock-model-failed');
    assert.deepEqual((await request('state')).value.view, before);
    failModel = false;
    const sent = await request('send', JSON.stringify({ text: '我看看绳索。' }));
    assert.equal(sent.status, 200); assert.equal(sent.value.view.messages.length, 3);
    assert.ok(sent.value.events.find(row => row.step === 'MOCK_REQUEST').request.worldbook.some(row => row.content.includes('绳索刚换过')));
    const saved = await request('save', ''); assert.equal(saved.status, 200);
    const expected = saved.value.view;
    const disk = JSON.parse(await readFile(join(root, 'native/st-shell-sessions', expected.sessionId + '.json'), 'utf8'));
    assert.equal(disk.format, 'portable-game-session/v1');
    assert.equal(disk.nativeSave.records.length, 4);
    await service.close();
    service = await createSingleCardServer({ dataRoot: root, log: () => {} });
    const restored = (await request('state')).value;
    assert.deepEqual(restored.view, expected); assert.equal(restored.modelCalls, 0);
  } finally { await service.close(); }
});
