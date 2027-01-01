import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  SETTING_LIBRARY_FORMAT,
  validateSettingLibrary,
} from '../../packages/cooperative-rp-runtime/setting-library/index.mjs';
import {
  createTeamStore,
  createLivingWorldTeamEngine,
} from '../../packages/cooperative-rp-runtime/team-engine/index.mjs';

function buildTeamFixture() {
  return validateSettingLibrary({
    format: SETTING_LIBRARY_FORMAT,
    world: {
      id: 'team-engine-fixture',
      version: '1.0.0',
      title: '五人并行陪玩引擎验证卡',
      premise: '迎新晚会夜，玩家带着秘密与两位同场同学、一位离屏舍友互动。',
      styleGuide: '第二人称自然写实。',
      opening: {
        time: 0,
        phase: 'pre_outbreak',
        locationId: 'auditorium',
        present: ['npc_huang', 'npc_liu'],
        summary: '大会堂灯火通明，黄志强在身旁递水，柳叶叶在后台候场。',
        playerOpening: '你猛地想起上世惨死。',
      },
    },
    rules: [
      {
        id: 'RULE_NO_MAGIC_CAR',
        title: '现实资产与消费常识',
        tags: ['消费', '现实'],
        text: '兜里只有三千元不可能当场买下千万豪车，必须按现实阻力拒付。',
        mode: 'smart',
        when: '涉及大额消费或资产悬殊交易时',
        targetRoles: ['arbiter'],
        initialVisibility: { scope: 'public' },
      },
    ],
    characters: {
      fixed: [
        {
          id: 'npc_huang',
          name: '黄志强',
          core: {
            identity: '东北老铁舍友',
            anchorA: '憨直热心但有底线',
            boundaryF: '不轻信怪话',
            initialLocationId: 'auditorium',
            initialCondition: '递出泉阳泉',
          },
          goals: ['看晚会'],
          growth: {
            attitudeTracks: [
              { targetId: 'player', initialStage: '熟识', stages: ['疏远', '熟识', '信任'] },
            ],
            learnableScope: ['避险常识'],
            hardLimits: ['外科手术'],
          },
        },
        {
          id: 'npc_liu',
          name: '柳叶叶',
          core: {
            identity: '古筝演奏者',
            anchorA: '克制专注',
            initialLocationId: 'auditorium',
            initialCondition: '调弦候场',
          },
          goals: ['完成古筝演奏'],
        },
        {
          id: 'npc_xufeng',
          name: '旭风',
          core: {
            identity: '离屏舍友',
            anchorA: '规律作息、偏独来独往',
            initialLocationId: 'dorm',
            initialCondition: '在操场夜跑',
          },
          goals: ['夜跑后回宿舍洗澡'],
          schedule: [
            { id: 'sch_return_dorm', atMinute: 30, intent: '结束夜跑回到宿舍锁门休息', locationId: 'dorm' },
          ],
        },
      ],
    },
    lore: {
      locations: [
        { id: 'auditorium', name: '大会堂', routes: [{ to: 'dorm', minutes: 10 }] },
        { id: 'dorm', name: '宿舍', routes: [{ to: 'auditorium', minutes: 10 }] },
      ],
      entries: [
        {
          id: 'player_secret',
          title: '玩家重生记忆',
          family: 'fact',
          text: '你上一世被尸变舍友咬断了喉咙。',
          mode: 'constant',
          initialVisibility: { scope: 'player_only' },
          discoverableBy: ['told'],
          shareable: { allowed: true, asReliability: 'rumor' },
        },
      ],
    },
  });
}

const delay = ms => new Promise(r => setTimeout(r, ms));

test('1. 轻档跳过判官但保留演员独立视角（零读心泄密）', async () => {
  const library = buildTeamFixture();
  const store = createTeamStore({ library });
  const seenCalls = [];
  const actorSawSecret = [];

  const backend = {
    async call({ role, actorId, messages }) {
      seenCalls.push({ role, actorId });
      const userJson = messages[0].content;
      if (role === 'host') {
        return { data: { tier: 'fast', intentSummary: '随口问晚饭吃了啥', targetActorIds: ['npc_huang'] } };
      }
      if (role === 'actor') {
        actorSawSecret.push(userJson.includes('咬断了喉咙'));
        return {
          data: {
            stance: 'neutral',
            innerThought: '这小子今天咋这么精神',
            spoken: '刚在食堂啃了俩包子，你饿啦？',
            action: '把水往你这边又递了半寸',
          },
        };
      }
      if (role === 'chronicler') {
        return { data: { note: '和黄志强闲聊晚饭，关系轻松。' } };
      }
      throw new Error(`unexpected role: ${role}`);
    },
    async *stream({ role, messages }) {
      seenCalls.push({ role, actorId: null });
      // 确认主笔未收到演员私下 innerThought
      assert.ok(!messages[0].content.includes('这小子今天咋这么精神'));
      yield { type: 'delta', text: '黄志强乐呵呵地说：“刚在食堂啃了俩包子，' };
      yield { type: 'delta', text: '你饿啦？”' };
      yield { type: 'finish' };
    },
  };

  const engine = createLivingWorldTeamEngine({ library, store, backend });
  const deltas = [];
  const res = await engine.play({
    inputText: '志强，你晚饭吃的啥啊？',
    onDelta: d => deltas.push(d.text),
  });
  await res.chronicler;

  assert.equal(res.tier, 'fast');
  assert.ok(!seenCalls.some(c => c.role === 'arbiter'), '轻档不应调用判官');
  assert.ok(seenCalls.some(c => c.role === 'actor' && c.actorId === 'npc_huang'), '轻档绝不能跳过在场演员独立视角');
  assert.deepEqual(actorSawSecret, [false], '演员包绝不能包含玩家重生秘密');
  assert.equal(deltas.length, 2);
  assert.equal(res.text, '黄志强乐呵呵地说：“刚在食堂啃了俩包子，你饿啦？”');
  store.close();
});

test('2. 标/深档第一并行波真并发（判官 ∥ 多位演员）+ 工具自查 + 撞车定向对齐', async () => {
  const library = buildTeamFixture();
  const store = createTeamStore({ library });
  let inFlight = 0;
  let maxConcurrent = 0;
  let arbiterRounds = 0;
  const huangCalls = [];

  const backend = {
    async call({ role, actorId, messages }) {
      if (role === 'host') {
        return {
          data: {
            tier: 'standard',
            intentSummary: '掏三千块要求当场买下千万豪车并拉黄志强柳叶叶一起兜风',
            targetActorIds: ['npc_huang', 'npc_liu'],
            selectedSettingIds: [],
          },
        };
      }
      if (role === 'arbiter') {
        inFlight++;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        await delay(35);
        inFlight--;
        // 演示判官按需调用固定受权工具查规则与加载 Skill
        if (arbiterRounds === 0) {
          arbiterRounds++;
          return {
            toolCalls: [
              { id: 't1', name: 'setting.search', args: { query: '豪车', family: 'rules' } },
              { id: 't2', name: 'skill.load', args: { name: 'lw-reality-adjudication' } },
            ],
          };
        }
        return {
          data: {
            outcome: 'blocked',
            ruling: '玩家手头仅有三千元，根本买不起千万豪车，当场被现实拦下。',
            redLines: ['不得成交豪车', '不得安排亲戚打折或机械降神'],
            worldEvents: ['evt_car_blocked'],
            advanceMinutes: 5,
            conflictActorIds: ['npc_huang'], // 仅黄志强需要按现实结果定向对齐一次
          },
        };
      }
      if (role === 'actor') {
        inFlight++;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        await delay(35);
        inFlight--;
        const payload = JSON.parse(messages[messages.length - 1].content);
        if (actorId === 'npc_huang') {
          huangCalls.push(Boolean(payload.conflictAlignment));
          return {
            data: payload.conflictAlignment
              ? { stance: 'refuse', spoken: '得了吧，咱俩加一块都不够买个车轱辘的，别闹了。', action: '摆手笑骂' }
              : { stance: 'cautious', spoken: '啥豪车啊，你中彩票了？', action: '瞪大眼睛' },
          };
        }
        return {
          data: { stance: 'evade', spoken: '我还要准备上台，先不聊了。', action: '低头继续调弦' },
        };
      }
      if (role === 'chronicler') {
        return { data: { note: '玩家异想天开买豪车被现实与黄志强双双劝退。' } };
      }
      throw new Error(`unexpected role: ${role}`);
    },
    async *stream() {
      yield { type: 'delta', text: '你话音刚落，黄志强摆手笑骂：“得了吧，咱俩加一块都不够买个车轱辘的。”柳叶叶低头调弦，没有搭话。' };
      yield { type: 'finish' };
    },
  };

  const engine = createLivingWorldTeamEngine({ library, store, backend });
  const res = await engine.play({ inputText: '我掏出三千块，直接买辆千万豪车带你们兜风！' });
  await res.chronicler;

  assert.ok(maxConcurrent >= 2, `期望判官与多位演员真并发，实测 maxConcurrent=${maxConcurrent}`);
  assert.deepEqual(huangCalls, [false, true], '仅冲突角色黄志强定向对齐 1 次');
  assert.deepEqual(res.trace.alignedActorIds, ['npc_huang']);
  assert.equal(res.arbiter.outcome, 'blocked');
  assert.equal(res.arbiter.toolTrace.length, 2);
  assert.equal(res.actorResponses.find(a => a.actorId === 'npc_huang').stance, 'refuse');
  store.close();
});

test('3. AbortSignal 流式中断零脏账', async () => {
  const library = buildTeamFixture();
  const store = createTeamStore({ library });
  const ac = new AbortController();

  const backend = {
    async call({ role }) {
      if (role === 'host') return { data: { tier: 'fast', targetActorIds: [] } };
      return { data: {} };
    },
    async *stream({ signal }) {
      yield { type: 'delta', text: '写到一半……' };
      ac.abort();
      await delay(5);
      if (signal?.aborted) return;
      yield { type: 'delta', text: '这段不该出现' };
    },
  };

  const engine = createLivingWorldTeamEngine({ library, store, backend });
  await assert.rejects(
    () => engine.play({ inputText: '测试中途取消', signal: ac.signal }),
    { code: 'ABORTED' },
  );
  assert.equal(store.readState().turn, 0);
  assert.equal(store.readState().revision, 0);
  assert.equal(store.readRecentTurns().length, 0);
  store.close();
});

test('4. 场记异步 revision fence 过期作废 + 动态成长/知情权/离屏焦点演进 + 磁盘 SQLite 冷读恢复', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lw-team-store-'));
  const dbPath = join(dir, 'instance.sqlite');
  const library = buildTeamFixture();

  let store;
  try {
    store = createTeamStore({ filename: dbPath, library });
    let releaseSlowChronicler;
    const slowGate = new Promise(r => { releaseSlowChronicler = r; });

    // 第一轮：触发慢场记，期间玩家分叉/编辑推进 revision -> 过期场记必须被 revision fence 丢弃
    const slowBackend = {
      async call({ role }) {
        if (role === 'host') return { data: { tier: 'fast', targetActorIds: ['npc_huang'] } };
        if (role === 'actor') return { data: { stance: 'neutral', spoken: '咋了？', action: '抬头' } };
        if (role === 'chronicler') {
          await slowGate;
          return {
            data: {
              growthRecords: [{ actorId: 'npc_huang', kind: 'attitude', targetId: 'player', newStage: '信任', summary: '过期更新' }],
            },
          };
        }
        return { data: {} };
      },
      async *stream() {
        yield { type: 'delta', text: '黄志强抬头问：“咋了？”' };
        yield { type: 'finish' };
      },
    };

    const engine1 = createLivingWorldTeamEngine({ library, store, backend: slowBackend });
    const turn1 = await engine1.play({ inputText: '第一轮慢场记测试' });
    // 正文已立刻交付，趁慢场记还在跑，玩家编辑/推进版本
    store.bumpRevision();
    releaseSlowChronicler();
    const chron1 = await turn1.chronicler;
    assert.equal(chron1.status, 'discarded');
    assert.equal(chron1.reason, 'revision_fence');
    assert.equal(store.readState().actors.npc_huang.attitudes.player.stage, '熟识', '过期场记绝不能写脏状态');

    // 第二轮：推进 35 分钟触发离屏焦点旭风日程 + 场记只留本人听闻，不移交玩家私料与黄志强态度成长
    const activeBackend = {
      async call({ role, actorId, messages }) {
        if (role === 'host') {
          return {
            data: {
              tier: 'standard',
              intentSummary: '跟黄志强坦白前世并一起盘点情况，耗时 35 分钟',
              targetActorIds: ['npc_huang'],
              observations: [{ actorId: 'npc_huang', kind: 'addressed', excerpt: JSON.parse(messages.at(-1).content).playerInput }],
              triggerOffscreen: true,
              estimatedMinutes: 35,
            },
          };
        }
        if (role === 'arbiter') {
          return {
            data: { outcome: 'succeed', ruling: '两人低声聊了半小时。', advanceMinutes: 35 },
          };
        }
        if (role === 'actor' && actorId === 'npc_huang') {
          return { data: { stance: 'cautious', spoken: '你小子说得跟真事儿似的，我先记着，回头咱核实。', action: '压低声音' } };
        }
        if (role === 'actor' && actorId === 'npc_xufeng') {
          const p = JSON.parse(messages[0].content);
          assert.equal(p.offscreenTick, true);
          return {
            data: {
              action: '结束夜跑，回到宿舍冲澡后反锁房门休息',
              nextLocationId: 'dorm',
              completedScheduleIds: ['sch_return_dorm'],
            },
          };
        }
        if (role === 'chronicler') {
          return {
            data: {
              knowledgeAcquisitions: [
                { target: 'npc_huang', entryId: 'player_secret', via: 'told', fromId: 'player', excerpt: '上一世我被尸变舍友咬断了喉咙' },
              ],
              growthRecords: [
                { actorId: 'npc_huang', kind: 'attitude', targetId: 'player', newStage: '信任', excerpt: '我先记着，回头咱核实。' },
              ],
              note: '玩家向黄志强坦白前世，对方半信半疑但愿意先帮忙核实。',
            },
          };
        }
        return { data: {} };
      },
      async *stream() {
        yield { type: 'delta', text: '玩家向黄志强坦白前世，对方半信半疑但愿意先帮忙核实。黄志强压低声音：“你小子说得跟真事儿似的，我先记着，回头咱核实。”' };
        yield { type: 'finish' };
      },
    };

    const engine2 = createLivingWorldTeamEngine({ library, store, backend: activeBackend });
    const turn2 = await engine2.play({ inputText: '志强，我说件吓人的事，上一世我被尸变舍友咬断了喉咙……' });
    const chron2 = await turn2.chronicler;
    assert.equal(chron2.status, 'settled');
    assert.equal(chron2.audit.offscreen.length, 1);
    assert.equal(chron2.audit.offscreen[0].actorId, 'npc_xufeng');

    // 关闭 SQLite 后重新冷开磁盘数据库，验证全量状态、动态知情权、成长态、离屏结果与笔记 100% 持久恢复
    store.close();
    store = createTeamStore({ filename: dbPath, library });
    const coldState = store.readState();
    assert.equal(coldState.turn, 2);
    assert.equal(coldState.time, 36);
    assert.ok(chron2.audit.rejected.some(r => r.code === 'PRIVATE_ENTRY' && r.item.entryId === 'player_secret'));
    assert.equal(coldState.acquiredKnowledge.actors.npc_huang?.player_secret, undefined);
    const heard = actorId => store.searchNotes({ query: '上一世我被尸变舍友咬断了喉咙', viewer: { role: 'actor', actorId } });
    assert.equal(heard('npc_huang').length, 1);
    assert.equal(heard('npc_liu').length, 0);
    assert.equal(coldState.actors.npc_huang.attitudes.player.stage, '信任');
    assert.ok(coldState.actors.npc_xufeng.scheduleDone.includes('sch_return_dorm'));
    assert.ok(coldState.actors.npc_xufeng.condition.includes('反锁房门'));
    assert.equal(store.searchNotes({ query: '坦白前世', viewer: { role: 'narrator' } }).length, 1);
    // 离屏私密笔记仅对旭风本人或判官可见，主笔不可偷看
    assert.equal(store.searchNotes({ query: '反锁房门', viewer: { role: 'narrator' } }).length, 0);
    assert.equal(store.searchNotes({ query: '反锁房门', viewer: { role: 'actor', actorId: 'npc_xufeng' } }).length, 1);

    store.close();
  } finally {
    try { store?.close(); } catch { /* already closed */ }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
