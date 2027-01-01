import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryRecallEngine } from '../../packages/memory-service/v2/engine.mjs';
import { createMemoryV2Control } from '../../packages/memory-service/v2/controls.mjs';
import { createTestWorkspaceCoordinator } from './v2-test-host.mjs';

const scope = { workspaceId: 'one', runtimeId: 'st', workId: 'card', sessionId: 's', branchId: 'main' };
const source = { sourceId: 'a1', ref: { ...scope, sourceId: 'a1', revision: 1 }, active: true, audience: 'public-narrative',
  text: '账房当时说：“铜铃放在木匣。”', speaker: '旁白', kind: 'narrative', order: 5, provenance: { saved: true } };
const budget = { maxAddedTokens: 768, maxLatencyMs: 500, maxItems: 6, maxCandidates: 24 };
const messages = () => [{ role: 'system', content: '完整原摘要' }, { role: 'user', content: '请引用铜铃的原话' }];

function fixture({ held, sourceError } = {}) {
  let global = null, session = null, reads = 0, counts = 0, changed = false;
  const control = createMemoryV2Control({ scope, coordinate: createTestWorkspaceCoordinator(), readGlobal: async () => global, readSession: async () => session,
    writeGlobal: async (_, { next }) => global = next, writeSession: async (_, { next }) => session = next });
  const engine = createMemoryRecallEngine({ scope, control,
    readSnapshot: async ({ signal }) => {
      reads++; if (sourceError) throw sourceError; if (held) await held(signal);
      return { items: [source], assertCurrent: async () => { if (changed) throw Object.assign(new Error('native source changed'), { code: 'SOURCE_CHANGED' }); } };
    }, countTokens: input => { counts++; return input.length * 100; } });
  return { control, engine, readCount: () => reads, tokenCount: () => counts,
    enable: async () => { await control.setGlobalEnabled({ enabled: true }); await control.setSessionEnabled({ enabled: true }); },
    change: () => changed = true };
}

test('关闭与普通/原版足够题零source/tokenizer，原请求保持，不自动开库', async () => {
  const f = fixture(), original = messages();
  const off = await f.engine.prepare({ messages: original, query: '请引用铜铃的原话', budget });
  assert.equal(off.status, 'disabled'); assert.equal(off.messages, original);
  await f.engine.assertCurrent(off); await f.enable();
  for (const options of [{ query: '陶杯现在在哪？' }, { query: '请引用铜铃原话', baselineSupport: 'sufficient' }]) {
    const r = await f.engine.prepare({ messages: original, budget, ...options });
    assert.equal(r.status, 'skipped'); assert.equal(r.messages, original);
  }
  assert.equal(f.readCount(), 0); assert.equal(f.tokenCount(), 0);
});

test('真本域索引+控制+packet有界消费，全文保持；撤权/源变/篡改拒旧prepared', async () => {
  const f = fixture(); await f.enable(); const original = messages();
  const result = await f.engine.prepare({ messages: original, query: '铜铃的原话', budget });
  assert.equal(result.status, 'prepared'); assert.equal(result.addedTokens, 100);
  assert.equal(result.messages[0], original[0]); assert.equal(result.messages[1], original[1]);
  assert.equal(result.items[0].text, source.text); assert.equal(result.realModelRequests, 0);
  await f.engine.assertCurrent(result);
  await f.control.setSessionEnabled({ enabled: false });
  await assert.rejects(f.engine.assertCurrent(result), { code: 'MEMORY_V2_CONTROL_CHANGED' });
  await f.control.setSessionEnabled({ enabled: true });
  const current = await f.engine.prepare({ messages: messages(), query: '铜铃原话', budget });
  f.change(); await assert.rejects(f.engine.assertCurrent(current), { code: 'SOURCE_CHANGED' });
  const altered = fixture(); await altered.enable();
  const packet = await altered.engine.prepare({ messages: messages(), query: '铜铃原话', budget });
  packet.messages.at(-1).content = 'caller forged packet';
  await assert.rejects(altered.engine.assertCurrent(packet), { code: 'MEMORY_V2_PREPARED' });
});

test('读源超时原请求不追加，signal取消；原source错误同对象，不静默降级', async () => {
  let signal, release;
  const held = new Promise(done => release = done);
  const f = fixture({ held: async s => { signal = s; await held; } }); await f.enable();
  const original = messages(), result = await f.engine.prepare({ messages: original, query: '铜铃原话',
    budget: { ...budget, maxLatencyMs: 10 } });
  assert.equal(result.status, 'deadline'); assert.equal(result.messages, original);
  assert.equal(signal.aborted, true); release();
  await assert.rejects(f.engine.assertCurrent(result), { code: 'MEMORY_V2_PREPARED' });
  const error = new Error('original native source failure'), failed = fixture({ sourceError: error }); await failed.enable();
  await assert.rejects(failed.engine.prepare({ messages: messages(), query: '铜铃原话', budget }), e => e === error);
});
