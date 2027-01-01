import { promptContext } from './helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWriterRequest, createAgentTavernEngine, lanternInnPack, normalizePack } from '../../packages/agent-tavern-runtime/index.mjs';
import { buildPlayerPerceptionOptionsRequest } from '../../packages/agent-tavern-runtime/settlement-request.mjs';
import { visibleOptions } from '../../packages/agent-tavern-runtime/action-catalog.mjs';
import { fixture, deferred, result, writer, settled } from './helpers.mjs';

test('一个主笔流式快正文，返回时后台尚未开始，不阻塞阅读', async () => {
  const { store } = fixture(); const entered = deferred(), release = deferred(); const deltas = [], requests = [];
  let started = false;
  const engine = createAgentTavernEngine({ store, writer: async function* (request) {
    requests.push(request); yield { type: 'delta', text: '她把' }; yield { type: 'delta', text: '灯笼扶正。' }; yield { type: 'finish', finishReason: 'stop' };
  }, settle: () => { started = true; entered.resolve(); return release.promise; } });
  const delivered = await engine.play({ sessionId: 'night', input: '我问灯的来历。', onDelta: event => deltas.push(event.text) });
  assert.equal(started, false); assert.equal(delivered.text, '她把灯笼扶正。'); assert.deepEqual(deltas, ['她把', '灯笼扶正。']);
  assert.equal(requests.length, 1); assert.equal(store.read('night').state.clues, 0);
  await entered.promise; release.resolve(result({ clues: { add: 1 } }));
  const background = await delivered.settlement; assert.equal(background.status, 'settled'); assert.equal(store.read('night').state.clues, 1);
  await engine.close();
});
test('初次结算尚未返回时连点两次只合并一笔补算；改指导或过期回包不抢占', async t => {
  const { store } = fixture(), first = deferred(), initial = deferred(), retry = deferred(), entered = deferred();
  let calls = 0;
  const engine = createAgentTavernEngine({ store, writer: writer(), settle: ({ settlementRequest }) => {
    if (settlementRequest.role === 'options') return { options: [
      { label: '顺势', input: '我继续询问。' }, { label: '施压', input: '我追问细节。' },
      { label: '观察', input: '我检查眼前的物件。' }, { label: '奇招', input: '我换一种方式试探。' },
    ] };
    if (++calls === 1) { initial.resolve(); return first.promise; }
    assert.doesNotMatch(JSON.stringify(settlementRequest.messages), /rejectedUpdateInstruction/);
    entered.resolve(); return retry.promise;
  } });
  t.after(() => engine.close());
  const delivered = await engine.play({ sessionId: 'night', input: '我看邮戳。' });
  const params = { sessionId: 'night', turnId: delivered.turnId, guidance: '只记亲眼所见。' };
  const pending = [engine.retrySettlement(params), engine.retrySettlement(params)];
  await initial.promise;
  first.reject(Object.assign(new Error('未收到提案'), { code: 'MOCK_FAILED' }));
  assert.equal((await delivered.settlement).status, 'failed');
  await entered.promise;
  await assert.rejects(engine.retrySettlement({ ...params, guidance: '换一个条件' }), { code: 'TURN_BUSY' });
  retry.resolve(result({ clues: { add: 1 } }));
  const responses = await Promise.all(pending);
  assert.deepEqual(responses.map(row => row.status), ['settled', 'settled']);
  assert.equal(calls, 2); assert.equal(store.read('night').state.clues, 1);
  await assert.rejects(engine.retrySettlement(params), { code: 'REVISION_STALE' });
  store.editTurn('night', delivered.turnId, { text: '邮戳仍看不清。' });
  const late = deferred(), started = deferred();
  const second = createAgentTavernEngine({ store, writer: writer(), settle: () => { started.resolve(); return late.promise; } });
  t.after(() => second.close());
  const old = second.retrySettlement(params); await started.promise;
  store.reviseTurn('night', delivered.turnId, { input: '我改看火漆。' }, store.fence('night'));
  late.resolve(result({ clues: { add: 2 } }));
  assert.equal((await old).status, 'discarded'); assert.equal(store.read('night').state.clues, 0);
});

test('固定前缀逐字节稳定，动态尾提供当前大纲、状态、近期对话', () => {
  const { store } = fixture(); const first = buildWriterRequest({ pack: store.pack, session: store.read('night'), input: '我问灯。' });
  settled(store, { clues: { add: 1 } });
  const second = buildWriterRequest({ pack: store.pack, session: store.read('night'), input: '我看信。' });
  assert.equal(first.messages[0].content, second.messages[0].content);
  const tail = promptContext(second, second.messages[1]); assert.equal(tail.authoritativeState.clues, 1); assert.equal(tail.currentBeat.id, 'unlit-lamp'); assert.equal(tail.recentTurns.length, 1);
  assert.equal(second.cache.staticPrefixBytes, Buffer.byteLength(second.messages[0].content)); assert.ok(second.cache.staticShare > 0 && second.cache.staticShare < 1);
});
test('AT 工具查阅续轮只追加工具调用与回执，不改变静态前缀字节', () => {
  const pack = structuredClone(lanternInnPack);
  pack.worldbook.push({ id: 'lamp-history', title: '旧灯来历', text: '灯由前任守灯人留下。', keywords: ['灯'], constant: false });
  pack.settingInjection = {};
  const { store } = fixture(normalizePack(pack)), session = store.read('night');
  const first = buildWriterRequest({ pack: store.pack, session, input: '我问灯的来历。' });
  const continued = buildWriterRequest({ pack: store.pack, session, input: '我问灯的来历。', currentToolResults: [{
    id: 'read-1', toolCallId: 'call-1', name: 'agent_tavern_read_setting', input: { id: 'lamp-history' },
    content: JSON.stringify({ id: 'lamp-history', title: '旧灯来历', text: '灯由前任守灯人留下。' }),
  }] });
  assert.equal(continued.cache.staticPrefixBytes, first.cache.staticPrefixBytes);
  const [system] = first.messages;
  assert.equal(system.role, 'system');
  assert.match(system.content, /开局或转场时按需追查与眼下有关的关联；已给全文不重复查/);
  assert.match(system.content, /要用尚未展开的设定时，沿原文里的名称查阅，未查到就保留未知/);
  assert.match(system.content, /已知ID或完整原标题可直接用agent_tavern_read_setting；不确定、重名或未找到时，按原作用词通过agent_tavern_search_settings定位，再用agent_tavern_read_setting读取/);
  assert.match(system.content, /追问多轮前的旧物件、约定、原话，可用agent_tavern_search_history核实/);
  assert.match(system.content, /查阅不改变作者适用条件，不代替自动触发/);
  assert.equal(continued.messages[0].content, first.messages[0].content);
  assert.deepEqual(continued.messages.slice(0, first.messages.length), first.messages);
  assert.deepEqual(continued.messages.slice(first.messages.length).map(row => row.role), ['assistant', 'tool']);
  assert.equal(continued.messages.at(-1).tool_call_id, 'call-1');
});
test('建议行动请求只携带公开正文与玩家人设，并与核心结算请求分离', async t => {
  const pack = structuredClone(lanternInnPack);
  pack.worldbook.push({ id: 'secret', title: '幕后秘密', text: '只有主笔知道的秘密', keywords: ['秘密'], constant: false });
  const { store } = fixture(normalizePack(pack)), requests = [];
  const engine = createAgentTavernEngine({ store, independentSuggestions: true, writer: async function* () {
    yield { type: 'delta', text: '公开现场：窗边有一盏旧灯。' };
    yield { type: 'finish', finishReason: 'stop' };
  }, settle: async input => {
    requests.push(input);
    return input.settlementRequest.role === 'options' ? { options: [
      { label: '顺势', input: '我问起灯的来历。' }, { label: '施压', input: '我追问谁最后碰过灯。' },
      { label: '观察', input: '我检查灯座上的痕迹。' }, { label: '奇招', input: '我把灯举到窗边借月光看。' },
    ] } : result({ clues: { add: 1 } });
  } });
  t.after(() => engine.close());
  const delivered = await engine.play({ sessionId: 'night', input: '我看旧灯。', userPersonaDesc: '玩家人设：守灯学徒。' });
  assert.equal(delivered.text, '公开现场：窗边有一盏旧灯。');
  const settledResult = await delivered.settlement;
  assert.equal(settledResult.status, 'settled');
  const options = requests.find(row => row.settlementRequest.role === 'options')?.settlementRequest;
  assert.ok(options?.perceptionOnly);
  const serialized = JSON.stringify(options.messages);
  assert.match(serialized, /公开现场：窗边有一盏旧灯/);
  assert.match(serialized, /守灯学徒/);
  assert.doesNotMatch(serialized, /只有主笔知道的秘密|秘密|stateDelta|settlementGuidance/);
  assert.equal(store.read('night').turns.at(-1).options.length, 4);
  assert.equal(visibleOptions(store.pack, store.read('night'), store.read('night').turns.at(-1)).length, 4);
});
test('独立建议失败只记录候选错误，硬结算保留且可单独重试', async t => {
  const { store } = fixture(); let optionsFail = true;
  const engine = createAgentTavernEngine({ store, independentSuggestions: true, writer: writer(), settle: async ({ settlementRequest }) => {
    if (settlementRequest.role === 'options') {
      if (optionsFail) throw Object.assign(new Error('建议模型暂不可用'), { code: 'OPTIONS_MOCK_FAILED' });
      return { options: [
        { label: '顺势', input: '我继续询问。' }, { label: '施压', input: '我追问细节。' },
        { label: '观察', input: '我查看眼前。' }, { label: '奇招', input: '我换方式试探。' },
      ] };
    }
    return result({ clues: { add: 1 } });
  } });
  t.after(() => engine.close());
  const delivered = await engine.play({ sessionId: 'night', input: '我看旧灯。' });
  const first = await delivered.settlement;
  assert.equal(first.status, 'settled');
  assert.equal(first.optionsFailure.code, 'OPTIONS_MOCK_FAILED');
  const saved = store.read('night');
  assert.equal(saved.state.clues, 1);
  const delta = structuredClone(saved.turns.at(-1).stateDelta);
  optionsFail = false;
  await engine.retryOptions({ sessionId: 'night', turnId: delivered.turnId });
  assert.equal(store.read('night').state.clues, 1);
  assert.deepEqual(store.read('night').turns.at(-1).stateDelta, delta);
  assert.equal(store.read('night').turns.at(-1).options.length, 4);
});
test('长作品可达95%静态占比，短作品诚实报告实际占比且不填充', () => {
  const pack = structuredClone(lanternInnPack);
  // This old-prefix cost contract intentionally opts out of the example's new isolation.
  pack.writerIsolation = false;
  pack.characters[0].profile += Array.from({ length: 1000 }, (_, i) => `第${i}项生活细节：她记得此年住客留下的手写账单。`).join('\n');
  const normalized = normalizePack(pack), { store } = fixture(normalized);
  const request = buildWriterRequest({ pack: normalized, session: store.read('night'), input: '我进门。' });
  assert.ok(request.cache.staticShare >= .95);
  const short = fixture(); const small = buildWriterRequest({ pack: short.store.pack, session: short.store.read('night'), input: '我进门。' });
  assert.ok(small.cache.staticShare < .95); assert.ok(small.messages[0].content.length < 10000);
});
test('未受权世界书不进固定前缀、目录或召回正文', () => {
  const pack = structuredClone(lanternInnPack);
  pack.worldbook.push({ id: 'private', title: '背面名字', text: 'PRIVATE_SEALED_FACT', knownBy: ['lin'], keywords: ['灯'], constant: true });
  const normalized = normalizePack(pack), { store } = fixture(normalized);
  const request = buildWriterRequest({ pack: normalized, session: store.read('night'), input: '我问灯。' });
  assert.ok(!JSON.stringify(request.messages).includes('PRIVATE_SEALED_FACT')); assert.ok(!JSON.stringify(request.messages).includes('背面名字'));
});
test('max_tokens自动续写一次，跨chunk重叠不重复，第一段照常流出', async () => {
  const { store } = fixture(), requests = [], deltas = [];
  const engine = createAgentTavernEngine({ store, settle: async () => result(), writer: async function* (request) {
    requests.push(request);
    if (!request.continuation) { yield { type: 'delta', text: '灯影落在她的' }; yield { type: 'finish', finishReason: 'max_tokens', usage: { output_tokens: 8 } }; }
    else { yield { type: 'delta', text: '她' }; yield { type: 'delta', text: '的' }; yield { type: 'delta', text: '指尖。' }; yield { type: 'finish', finishReason: 'stop', usage: { output_tokens: 4 } }; }
  } });
  const delivered = await engine.play({ sessionId: 'night', input: '我看她修灯。', onDelta: event => deltas.push(event.text) });
  assert.equal(delivered.text, '灯影落在她的指尖。'); assert.equal(deltas.join(''), delivered.text); assert.equal(delivered.calls, 2); assert.equal(delivered.usage.output_tokens, 12);
  assert.equal(requests[0].messages[0].content, requests[1].messages[0].content);
  assert.equal(requests[1].continuation.previousText, '灯影落在她的');
  await delivered.settlement; await engine.close();
});
test('续写前缘与旧正文相似但不重叠时，缓冲字符仍完整交付', async () => {
  const { store } = fixture(); let calls = 0;
  const engine = createAgentTavernEngine({ store, settle: async () => result(), writer: async function* () {
    calls++;
    if (calls === 1) { yield { type: 'delta', text: '灯影灯' }; yield { type: 'finish', finishReason: 'length' }; }
    else { yield { type: 'delta', text: '灯' }; yield { type: 'delta', text: '亮了。' }; yield { type: 'finish', finishReason: 'stop' }; }
  } });
  const delivered = await engine.play({ sessionId: 'night', input: '我点灯。' });
  assert.equal(delivered.text, '灯影灯亮了。'); await engine.close();
});
test('连续三次撞限温和交付并标记截断，不伪造结尾', async () => {
  const { store } = fixture(); let calls = 0;
  const engine = createAgentTavernEngine({ store, settle: async () => result(), writer: async function* () {
    yield { type: 'delta', text: `片段${++calls}` }; yield { type: 'finish', finishReason: 'length' };
  } });
  const delivered = await engine.play({ sessionId: 'night', input: '我继续听。' });
  assert.equal(delivered.text, '片段1片段2片段3'); assert.equal(delivered.truncated, true); await delivered.settlement;
  assert.equal(calls, 3); assert.equal(store.read('night').turns.length, 1); await engine.close();
});
test('续写供应器原错误与已输出正文一起返回，不静默降级', async () => {
  const { store } = fixture(); let calls = 0;
  const engine = createAgentTavernEngine({ store, settle: async () => result(), writer: async function* () {
    if (++calls === 2) throw Object.assign(new Error('Mock provider exhausted'), { code: 'MOCK_QUOTA' });
    yield { type: 'delta', text: '她正要说' }; yield { type: 'finish', finishReason: 'length' };
  } });
  await assert.rejects(engine.play({ sessionId: 'night', input: '我听着。' }), { code: 'MOCK_QUOTA', message: 'Mock provider exhausted', partialText: '她正要说' });
  assert.equal(store.read('night').turns.length, 0); await engine.close();
});
test('AbortSignal可中断悬挂next并清理迭代器，不等供应器配合', async () => {
  const { store } = fixture(), entered = deferred(), controller = new AbortController(); let cleaned = false, count = 0;
  const engine = createAgentTavernEngine({ store, settle: async () => result(), writer: request => ({ [Symbol.asyncIterator]() { return {
    next() { if (++count === 1) return Promise.resolve({ value: { type: 'delta', text: '灯还亮着' }, done: false }); entered.resolve(request.signal); return new Promise(() => {}); },
    return() { cleaned = true; return Promise.resolve({ done: true }); },
  }; } }) });
  const pending = engine.play({ sessionId: 'night', input: '我进门。', signal: controller.signal });
  const combined = await entered.promise; const error = Object.assign(new Error('player interrupted'), { code: 'PLAYER_ABORT' }); controller.abort(error);
  await assert.rejects(pending, { code: 'PLAYER_ABORT', partialText: '灯还亮着' });
  assert.equal(combined.aborted, true); assert.equal(cleaned, true); assert.equal(store.read('night').turns.length, 0); await engine.close();
});
test('主笔缺结束事件/空文本/拒绝原因不当成成功回合', async () => {
  for (const provider of [async function* () { yield { type: 'delta', text: '半段' }; }, writer('', 'stop'), writer('拒绝', 'content_filter')]) {
    const { store } = fixture(), engine = createAgentTavernEngine({ store, writer: provider, settle: async () => result() });
    await assert.rejects(engine.play({ sessionId: 'night', input: '我进门。' })); assert.equal(store.read('night').turns.length, 0); await engine.close();
  }
});
for (const kind of ['编辑', '重试', '分叉']) test(`${kind}发生在后台await期间，旧结算废弃不污染新时间线或档案`, async () => {
  const { store } = fixture({ ...structuredClone(lanternInnPack), writerIsolation: false }), entered = deferred(), release = deferred(); let writes = 0;
  const memory = { recall: () => ({ items: [] }), syncSession() { writes++; } };
  const engine = createAgentTavernEngine({ store, writer: writer(), memory, settle: () => { entered.resolve(); return release.promise; } });
  const delivered = await engine.play({ sessionId: 'night', input: '我问她。' }); await entered.promise;
  if (kind === '编辑') store.editTurn('night', delivered.turnId, { input: '我没有开口。' });
  else if (kind === '重试') store.retryTurn('night', delivered.turnId);
  else store.branchFromTurn('night', delivered.turnId, { sessionId: 'side', branchId: 'other' });
  release.resolve(result({ trust: { add: 5 } }));
  const background = await delivered.settlement; assert.equal(background.status, 'discarded'); assert.equal(store.read('night').state.trust, 0); assert.equal(writes, 0);
  if (kind === '分叉') assert.equal(store.read('side').state.trust, 0);
  await engine.close();
});
test('新回合等上一笔结算落账后再开始，两楼状态按序累积不丢失', async () => {
  const { store } = fixture(), entered = deferred(), release = deferred(); let calls = 0;
  const engine = createAgentTavernEngine({ store, writer: writer(), settle: () => ++calls === 1 ? (entered.resolve(), release.promise) : result({ clues: { add: 1 } }) });
  const first = await engine.play({ sessionId: 'night', input: '我问灯。' }); await entered.promise;
  const second = engine.play({ sessionId: 'night', input: '我先看信。' });
  release.resolve(result({ clues: { add: 10 } }));
  assert.equal((await first.settlement).status, 'settled');
  const delivered = await second;
  assert.equal((await delivered.settlement).status, 'settled');
  assert.equal(store.read('night').state.clues, 11);
  assert.ok(store.read('night').turns.every(turn => turn.settled));
  await engine.close();
});
test('主笔输出期间编辑时间线，旧正文不提交', async () => {
  const { store } = fixture(); const previous = settled(store), pause = deferred(), entered = deferred();
  const engine = createAgentTavernEngine({ store, settle: async () => result(), writer: async function* () {
    yield { type: 'delta', text: '她转过身' }; entered.resolve(); await pause.promise;
    yield { type: 'delta', text: '看向门外。' }; yield { type: 'finish', finishReason: 'stop' };
  } });
  const running = engine.play({ sessionId: 'night', input: '我问船。' }); await entered.promise;
  store.editTurn('night', previous.turns[0].id, { text: '她没有递茶。' }); pause.resolve();
  await assert.rejects(running, { code: 'REVISION_STALE' }); assert.equal(store.read('night').turns.length, 1); await engine.close();
});
test('同会话主笔互斥，后台结算不占主笔锁', async () => {
  const { store } = fixture(), entered = deferred(), release = deferred();
  const engine = createAgentTavernEngine({ store, settle: async () => result(), writer: async function* () {
    entered.resolve(); await release.promise; yield { type: 'delta', text: '灯亮了。' }; yield { type: 'finish', finishReason: 'stop' };
  } });
  const first = engine.play({ sessionId: 'night', input: '我等她。' }); await entered.promise;
  await assert.rejects(engine.play({ sessionId: 'night', input: '我又问。' }), { code: 'TURN_BUSY' });
  release.resolve(); await first; await engine.close();
});
test('后台非法增量失败但正文仍可读，硬状态未变化', async () => {
  const { store } = fixture(), engine = createAgentTavernEngine({ store, writer: writer(), settle: async () => result({ clues: { add: 100 } }) });
  const delivered = await engine.play({ sessionId: 'night', input: '我问灯。' }), background = await delivered.settlement;
  assert.equal(background.status, 'failed'); assert.equal(background.stateCommitted, false); assert.equal(store.read('night').state.clues, 0);
  assert.equal(store.read('night').turns[0].text, delivered.text); await engine.close();
});
test('档案写失败如实标明状态已提交，不重算硬账', async () => {
  const { store } = fixture({ ...structuredClone(lanternInnPack), writerIsolation: false });
  const engine = createAgentTavernEngine({ store, writer: writer(), settle: async () => result({ clues: { add: 1 } }), memory: {
    recall: () => ({ items: [] }), syncSession() { throw Object.assign(new Error('Mock disk full'), { code: 'SQLITE_FULL' }); },
  } });
  const delivered = await engine.play({ sessionId: 'night', input: '我问灯。' }), background = await delivered.settlement;
  assert.equal(background.status, 'failed'); assert.equal(background.code, 'SQLITE_FULL'); assert.equal(background.stateCommitted, true); assert.equal(store.read('night').state.clues, 1);
  await engine.close();
});
test('重新生成成功使用原输入，失败恢复原楼层及后续状态', async () => {
  const { store } = fixture(); const original = settled(store, { trust: { add: 1 } }); settled(store, { clues: { add: 2 } });
  const snapshot = store.read('night');
  const broken = createAgentTavernEngine({ store, writer: async function* () { throw new Error('Mock provider failure'); }, settle: async () => result() });
  await assert.rejects(broken.regenerate({ sessionId: 'night', turnId: original.turns[0].id }), { message: 'Mock provider failure' });
  assert.deepEqual(store.read('night').turns, snapshot.turns); assert.deepEqual(store.read('night').state, snapshot.state); await broken.close();
  let actualInput;
  const engine = createAgentTavernEngine({ store, writer: async function* (request) {
    actualInput = promptContext(request, request.messages[1]).input; yield { type: 'delta', text: '她换了一盏灯。' }; yield { type: 'finish', finishReason: 'stop' };
  }, settle: async () => result() });
  const regenerated = await engine.regenerate({ sessionId: 'night', turnId: original.turns[0].id });
  assert.equal(actualInput, original.turns[0].input); assert.equal(store.read('night').turns.length, 1); assert.equal(regenerated.text, '她换了一盏灯。'); await engine.close();
});
test('建议行动是自由输入入口；旧楼层或旧revision拒绝，直接自由输入仍可用', async () => {
  const { store } = fixture(); let input;
  const engine = createAgentTavernEngine({ store, writer: async function* (request) {
    input = promptContext(request, request.messages[1]).input; yield { type: 'delta', text: '她抬头听你说。' }; yield { type: 'finish', finishReason: 'stop' };
  }, settle: async () => result() });
  const first = await engine.play({ sessionId: 'night', input: '我问灯。' }); const background = await first.settlement;
  const chosen = await engine.choose({ sessionId: 'night', turnId: first.turnId, revision: background.revision, optionIndex: 0 });
  assert.equal(input, background.options[0].input);
  assert.throws(() => engine.choose({ sessionId: 'night', turnId: first.turnId, revision: background.revision, optionIndex: 0 }), { code: 'REVISION_STALE' });
  await chosen.settlement; await engine.play({ sessionId: 'night', input: '我不选任何选项，去后院听水声。' });
  assert.equal(input, '我不选任何选项，去后院听水声。'); await engine.close();
});
test('close中断后台悬挂任务并排空，关闭后拒绝新调用', async () => {
  const { store } = fixture(), entered = deferred();
  const engine = createAgentTavernEngine({ store, writer: writer(), settle: () => { entered.resolve(); return new Promise(() => {}); } });
  const delivered = await engine.play({ sessionId: 'night', input: '我问灯。' }); await entered.promise;
  await engine.close(); assert.equal((await delivered.settlement).status, 'discarded'); assert.equal(store.read('night').state.clues, 0);
  await assert.rejects(engine.play({ sessionId: 'night', input: '我问灯。' }), { code: 'ENGINE_CLOSED' });
});
