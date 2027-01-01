import test from 'node:test';
import assert from 'node:assert/strict';
import { compileStShellCard, createStShellSession } from '../../packages/compatibility/st-shell-session.mjs';
import { createSandboxedEjsRenderer } from '../../packages/compatibility/st-compat/ejs-template-renderer.mjs';
import { rollLegacyWorkshopDice } from '../../packages/compatibility/st-compat/legacy-workshop-card/dice.mjs';

const scope = { workspaceId: 'core', runtimeId: 'st-card', workId: 'fidelity', sessionId: 'macro-replay', branchId: 'main' };
const entry = (id, content, extra = {}) => ({ id, keys: [], constant: true, enabled: true, content, position: 'before_char', ...extra });
const compile = extra => compileStShellCard({ input: { data: { name: '灯塔', first_mes: '开场', ...extra } } });
const open = (compiled, options = {}) => createStShellSession({ compiled, scope, projectState: ({ state }) => state,
  assertAccess: () => true, model: { generate: async () => ({ text: '回复' }) },
  commit: async request => ({ status: 'applied', revision: request.expectedRevision + 1 }), ...options });
const saved = messages => ({ revision: 0, state: {}, messages: messages.map(([id, content, role = 'assistant', extra = {}]) => ({ id, content, role, ...extra })) });

test('上下文预算倒序装入连续历史窗口，固定提示保留，存档原文不裁', async () => {
  const compiled = compile({ system_prompt: '系统', description: '描述', personality: '性格', scenario: '场景', mes_example: '示例',
    post_history_instructions: '尾指令', character_book: { entries: [entry('lore', '世界书')] },
    extensions: { depth_prompt: { prompt: '深度提示', depth: 1, role: 'assistant' } } });
  const initialSnapshot = saved([['old-small', 'a'], ['old-large', 'abcdefghij'], ['recent-user', '123', 'user'], ['recent-char', '456']]);
  const countTokens = (text, message) => message?.kind ? 1 : text.length;
  const session = open(compiled, { initialSnapshot, contextBudget: { maxContext: 21, maxOutputTokens: 4, countTokens } });
  await session.send('N');
  const request = session.lastRequest();
  assert.deepEqual(request.contextBudget.retainedMessageIds, ['recent-user', 'recent-char', 'user-1']);
  assert.deepEqual(request.contextBudget.droppedMessageIds, ['old-small', 'old-large']);
  assert.equal(request.contextBudget.fixedTokens, 9);
  assert.equal(request.contextBudget.usedTokens, 16);
  assert.deepEqual(request.messages.filter(row => row.id).map(row => row.id), ['recent-user', 'recent-char', 'user-1']);
  for (const kind of ['card', 'description', 'personality', 'scenario', 'mes_example', 'worldbook', 'depth_prompt', 'variables', 'post_history_instructions'])
    assert.ok(request.messages.some(row => row.kind === kind), kind);
  assert.equal(session.readSnapshot().messages.length, 6);
  assert.equal(request.messages[request.messages.findIndex(row => row.kind === 'depth_prompt') + 1].id, 'user-1');
  await session.close();
});

test('默认与显式关闭预算保持全量历史；固定提示超窗不调用模型', async () => {
  const compiled = compile({ description: '固定角色定义' });
  const initialSnapshot = saved([['opening', 'x'.repeat(200)], ['u', '历史输入', 'user']]);
  for (const contextBudget of [undefined, false, { enabled: false, maxContext: 1 }]) {
    const session = open(compiled, { initialSnapshot, contextBudget });
    await session.send('继续');
    assert.deepEqual(session.lastRequest().messages.filter(row => row.id).map(row => row.id), ['opening', 'u', 'user-1']);
    assert.equal(session.lastRequest().contextBudget, undefined);
    await session.close();
  }
  let calls = 0;
  const session = open(compiled, { contextBudget: { maxContext: 1, countTokens: text => text.length },
    model: { generate: async () => { calls++; return { text: '不应调用' }; } } });
  await assert.rejects(session.send('继续'), { code: 'ST_CONTEXT_BUDGET_EXCEEDED' });
  assert.equal(calls, 0); assert.equal(session.readSnapshot().revision, 0);
  await session.close();
});

test('只为有效当轮留位：恰容放行，少一个单位时不拿同文的预设 user 冒充输入', async t => {
  const prompts = [{ identifier: 'chatHistory', marker: true }, { identifier: 'after', role: 'user', content: '走远路' }];
  const stPreset = { prompts, prompt_order: prompts.map(({ identifier }) => ({ identifier, enabled: true })) };
  const compiled = compile({ extensions: { regex_scripts: [
    { id: 'project', placement: [1], promptOnly: true, findRegex: '/绕/g', replaceString: '走远路' },
  ] } });
  const initialSnapshot = saved([['previous', '走远路', 'user'], ['answer', '上次不同']]);
  const budget = { maxContext: 5, countTokens: (text, row) => row.kind ? 1 : text.length };
  const s = open(compiled, { initialSnapshot, stPreset, contextBudget: budget });
  t.after(() => s.close());
  await s.send('绕');
  const request = s.lastRequest();
  assert.deepEqual(request.messages.filter(row => row.role === 'user').map(row => [row.id, row.content]),
    [['user-1', '走远路'], [undefined, '走远路']]);
  assert.equal(request.contextBudget.usedTokens, 5);
  assert.equal(s.readSnapshot().messages.at(-2).content, '绕');
  const before = s.readSnapshot();
  budget.maxContext--;
  await assert.rejects(s.send('绕'), { code: 'ST_CONTEXT_BUDGET_EXCEEDED', fixedTokens: 2, available: 4 });
  await assert.rejects(s.regenerate(before.messages.at(-1).id), { code: 'ST_CONTEXT_BUDGET_EXCEEDED' });
  assert.deepEqual(s.readSnapshot(), before);
  budget.maxContext++;
  await s.regenerate(before.messages.at(-1).id);
  assert.equal(s.readSnapshot().messages.length, before.messages.length);
  assert.deepEqual(s.lastRequest().messages.filter(row => row.id).map(row => row.content), ['走远路']);
});

test('裁减只处理已装配的投影：原作可清空或另行编排；重复历史按每个实际位置计窗', async t => {
  const compiled = compile({ extensions: { regex_scripts: [
    { id: 'hide', placement: [1], promptOnly: true, findRegex: '/原话/g', replaceString: '' },
  ] } });
  const budget = { maxContext: 1, countTokens: (text, row) => row.kind ? 1 : text.length };
  const s = open(compiled, { contextBudget: budget });
  t.after(() => s.close());
  await s.send('原话');
  assert.deepEqual(s.lastRequest().messages.filter(row => row.id).map(row => row.content), ['']);
  assert.equal(s.readSnapshot().messages.at(-2).content, '原话');

  const prompts = [{ identifier: 'intent', role: 'system', content: '本次：{{lastUserMessage}}' },
    { identifier: 'chatHistory', marker: true }];
  const order = identifier => ({ identifier, enabled: true });
  let prompt_order = [order('intent')];
  const custom = open(compile(), { stPresetFor: () => ({ prompts, prompt_order }), contextBudget: budget });
  t.after(() => custom.close());
  budget.maxContext = 2;
  await custom.send('借伞');
  assert.equal(custom.lastRequest().messages[0].content, '本次：借伞');
  assert.equal(custom.lastRequest().messages.some(row => row.role === 'user'), false);
  prompt_order = [order('chatHistory'), order('chatHistory')];
  budget.maxContext = 4;
  await assert.rejects(custom.send('归还'), { code: 'ST_CONTEXT_BUDGET_EXCEEDED' });
  budget.maxContext = 5;
  await custom.send('归还');
  assert.equal(custom.lastRequest().contextBudget.usedTokens, 5);
  assert.deepEqual(custom.lastRequest().messages.filter(row => row.id).map(row => row.content), ['归还', '归还']);
});

test('隐藏楼层既不发给模型也不触发关键词，隐藏消息不占scanDepth', async () => {
  const compiled = compile({ character_book: { entries: [entry('hidden', '不得注入', { keys: ['隐藏词'], constant: false }),
    entry('visible', '应当注入', { keys: ['可见词'], constant: false })] } });
  const session = open(compiled, { scanDepth: 2, initialSnapshot: saved([
    ['opening', '可见词'], ['hidden', '隐藏词', 'assistant', { is_hidden: true }],
  ]) });
  await session.send('继续');
  assert.deepEqual(session.lastRequest().worldbook.map(row => row.id), ['visible']);
  assert.equal(session.lastRequest().messages.some(row => row.id === 'hidden'), false);
  assert.equal(session.readSnapshot().messages.find(row => row.id === 'hidden').content, '隐藏词');
  await session.close();
});

test('普通命中世界书与EJS读取均执行WORLD_INFO正则，正则生成模板也求值', async () => {
  const renderer = createSandboxedEjsRenderer();
  const compiled = compile({ character_book: { entries: [entry('lore', 'RAW')] }, extensions: { regex_scripts: [
    { id: 'wi', placement: [5], promptOnly: true, findRegex: '/RAW/g', replaceString: '<%= userName %>-世界', disabled: false },
  ] } });
  const session = open(compiled, { userName: '旅人', ejsRenderer: renderer });
  await session.send('继续');
  assert.equal(session.lastRequest().worldbook[0].content, '旅人-世界');
  assert.equal(session.lastRequest().messages.find(row => row.kind === 'worldbook').content, '旅人-世界');
  assert.equal(compiled.book.entries[0].content, 'RAW');
  await session.close();
});

test('六类match来源独立生效，角色depth_prompt支持宏、EJS、默认深度及角色', async () => {
  const fields = ['match_character_description', 'match_character_personality', 'match_character_depth_prompt',
    'match_scenario', 'match_creator_notes', 'match_persona_description'];
  const words = ['描述词', '性格词', '深度词', '场景词', '备注词', '玩家词'];
  const compiled = compile({ description: words[0], personality: words[1], scenario: words[3], creator_notes: words[4],
    extensions: { depth_prompt: { prompt: '深度词 {{user}} <%= userName %>' } },
    character_book: { entries: [...fields.map((field, index) => entry(index, `注入${index}`, { keys: [words[index]], constant: false, extensions: { [field]: true } })),
      entry('off', '不应注入', { keys: words, constant: false })] } });
  const session = open(compiled, { userName: '旅人', personaDescription: words[5], ejsRenderer: createSandboxedEjsRenderer() });
  await session.send('继续');
  assert.deepEqual(session.lastRequest().worldbook.map(row => row.id), [0, 1, 2, 3, 4, 5]);
  const request = session.lastRequest(), depth = request.messages.find(row => row.kind === 'depth_prompt');
  assert.equal(depth.content, '深度词 旅人 旅人'); assert.equal(depth.role, 'system');
  assert.ok(request.messages.indexOf(depth) < request.messages.findIndex(row => row.id === 'opening'));
  await session.close();
});

test('会话世界书预算可独立开关，trace可解释截断，ignoreBudget仍注入', async () => {
  const compiled = compile({ character_book: { entries: [entry('large', '123456', { insertion_order: 30 }),
    entry('later', '1', { insertion_order: 20 }), entry('ignore', '白名单', { insertion_order: 10, extensions: { ignore_budget: true } })] } });
  const session = open(compiled, { worldInfoBudget: { maxContext: 20, budgetPercent: 50, budgetCap: 6, countTokens: text => text.length } });
  await session.send('继续');
  assert.deepEqual(session.lastRequest().worldbook.map(row => row.id), ['ignore']);
  assert.ok(session.lastRequest().worldbookTrace.some(row => row.entryId === 'large' && row.reason === 'token-budget'));
  await session.close();
  const unlimited = open(compiled); await unlimited.send('继续');
  assert.equal(unlimited.lastRequest().worldbook.length, 3); await unlimited.close();
});

test('随机宏游标原子保存，失败不推进，冷恢复与重生成重放相同', async () => {
  const compiled = compile({ description: '{{roll:1d20}} {{random::红::蓝}} {{pick::甲::乙}} {{getvar::label}} {{lastUserMessage}}',
    extensions: { depth_prompt: { prompt: '{{persona}}', depth: 0, role: 'user' } } });
  const first = open(compiled, { personaDescription: '玩家', initialSnapshot: { ...saved([['opening', '开场']]), cardVariableDomains: { chat: { label: '局部变量' }, character: {}, script: {} } } });
  const before = first.readSnapshot();
  await first.send('第一轮');
  const request = first.lastRequest(), after = first.readSnapshot();
  assert.equal(request.messages.find(row => row.kind === 'description').content.split(' ')[0], String(rollLegacyWorkshopDice({ notation: '1d20', seed: scope.sessionId }).total));
  assert.match(request.messages.find(row => row.kind === 'description').content, /局部变量 第一轮$/);
  assert.equal(after.macroSelection.cursor, 2);
  await first.regenerate(after.messages.at(-1).id);
  assert.deepEqual(first.lastRequest().macroSelection, request.macroSelection);
  assert.equal(first.lastRequest().messages.find(row => row.kind === 'description').content, request.messages.find(row => row.kind === 'description').content);
  const cold = open(compiled, { initialSnapshot: before, personaDescription: '玩家' });
  await cold.send('第一轮'); assert.deepEqual(cold.lastRequest(), request); await cold.close();
  const failed = open(compiled, { initialSnapshot: after, model: { generate: async () => { throw new Error('原始生成失败'); } } });
  await assert.rejects(failed.send('第二轮'), /原始生成失败/); assert.deepEqual(failed.readSnapshot(), after);
  await failed.close(); await first.close();
});

test('EJS getwi 读取中的随机宏必须推进已提交会话游标', async () => {
  const compiled = compile({ description: '<%- await getwi("dice-entry") %>', character_book: { entries: [
    entry('dice', '{{roll:1d20}}/{{random::甲::乙}}/{{pick::左::右}}/<%- await getwi("nested") %>',
      { comment: 'dice-entry', keys: ['未出现的关键词'], constant: false }),
    entry('nested', '{{roll:1d20}}', { comment: 'nested', keys: ['未出现的关键词'], constant: false }),
    entry('unused', '{{roll:1d100}}', { comment: 'unused', keys: ['未出现的关键词'], constant: false }),
  ] } });
  const options = { ejsRenderer: createSandboxedEjsRenderer(), model: { generate: async () => ({ text: '<%- await getwi("nested") %>' }) } };
  const session = open(compiled, options);
  try {
    await session.send('第一轮');
    const first = session.readSnapshot(), firstRequest = session.lastRequest();
    assert.equal(firstRequest.macroSelection.cursor, 3);
    assert.equal(first.macroSelection.cursor, 4);
    const firstText = firstRequest.messages.find(row => row.kind === 'description').content;
    assert.match(firstText, /^\d+\/[甲乙]\/[左右]\/\d+$/);
    assert.equal(firstText.split('/')[0], String(rollLegacyWorkshopDice({ notation: '1d20', seed: scope.sessionId, cursor: 0 }).total));
    assert.equal(first.messages.at(-1).content, String(rollLegacyWorkshopDice({ notation: '1d20', seed: scope.sessionId, cursor: 3 }).total));
    await session.send('第二轮');
    const second = session.readSnapshot(), secondRequest = session.lastRequest();
    assert.equal(secondRequest.macroSelection.cursor, 7);
    assert.equal(second.macroSelection.cursor, 8);
    assert.equal(secondRequest.messages.find(row => row.kind === 'description').content.split('/')[0],
      String(rollLegacyWorkshopDice({ notation: '1d20', seed: scope.sessionId, cursor: 4 }).total));
    await session.regenerate(second.messages.at(-1).id);
    assert.equal(session.lastRequest().messages.find(row => row.kind === 'description').content,
      secondRequest.messages.find(row => row.kind === 'description').content);
    assert.equal(session.readSnapshot().messages.at(-1).content, second.messages.at(-1).content);
    assert.deepEqual(session.readSnapshot().macroSelection, second.macroSelection);
    const cold = open(compiled, { ...options, initialSnapshot: first });
    try {
      await cold.send('第二轮'); assert.deepEqual(cold.lastRequest(), secondRequest);
      assert.equal(cold.readSnapshot().messages.at(-1).content, second.messages.at(-1).content);
    } finally { await cold.close(); }
    for (const overrides of [
      { model: { generate: async () => ({ text: '<%- await getwi("nested") %><% throw new Error("模板原错") %>' }) } },
      { commit: async () => { throw new Error('提交原错'); } },
    ]) {
      const failed = open(compiled, { ...options, initialSnapshot: first, ...overrides });
      try { await assert.rejects(failed.send('第二轮'), /模板原错|提交原错/); assert.deepEqual(failed.readSnapshot(), first); }
      finally { await failed.close(); }
    }
  } finally { await session.close(); }
});
