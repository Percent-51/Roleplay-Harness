#!/usr/bin/env node
/**
 * RPH-0b2：秘密屋薄客户端 demo（**离线**、不写文件、不读环境里的 key）。
 *
 * ```bash
 * node rph/demo.mjs --steps 3
 * node rph/demo.mjs --steps 5 --save
 * ```
 *
 * 它做的只有三件事：
 * 1. 建世界（`secret-house.json`）→ 装初始信念 → 建索引 → 建宿主；
 * 2. 按脚本跑若干回合（脚本模型 + 脚本 NPC，**不联网**）；
 * 3. 每回合打印：位置、可见人物/物件、玩家输入、narration、npcLines、
 *    version/epoch、trace 摘要。
 *
 * `--save` 演示存档一致：跑完后 `saveSeedState` → `structuredClone` 往返 →
 * 校验世界事实与秘密隔离都没变。
 *
 * 不做：UI 框架、流式、并发 NPC 对话、真实 provider 联调。
 */

import { createRphHost, runRphTurn } from './host.mjs';
import { createNpcActor } from './npc-actor.mjs';
import {
  createSecretHouseIndex,
  loadSecretHouseWorld,
  bootstrapSecretHouse,
  observeBasementSecret,
  hasObservedBasementSecret,
  disclosurePermissionsFor,
  BASEMENT_SECRET_ID
} from './worlds/secret-house-index.mjs';
import { ctxSearch } from '../src/context-tools.mjs';
import { prepareReferenceSaveImport, applyPreparedSave } from '../reference/save-import.mjs';
import {
  createWorldState, saveSeedState, applyMove, applyTake, applyUnlock, applyOpen
} from '../reference/engine.mjs';
import { contextEnvelopeOf } from '../reference/engine.mjs';
import { ctxState } from '../src/context-state.mjs';

// --- 参数 ---------------------------------------------------------------------

function parseArgs(argv) {
  const options = { steps: 3, save: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--save') { options.save = true; continue; }
    if (arg === '--steps') {
      const raw = argv[i + 1];
      i += 1;
      const value = Number(raw);
      if (!Number.isSafeInteger(value) || value < 1 || value > 8) {
        throw new Error('--steps 需要 1..8 的整数');
      }
      options.steps = value;
      continue;
    }
    throw new Error(`未知参数：${arg}`);
  }
  return options;
}

// --- 脚本模型 ----------------------------------------------------------------

const TEMPLATE = { id: 'rph0b2-secret-house-v1', hash: `sha256:${'b'.repeat(64)}` };

/**
 * 玩家侧的脚本模型：把「第几个回合」映射到一条行动。
 *
 * 这不是“假装模型会推理”——它是**确定性回放**，用来让 demo 可重复、可断言。
 * 每一回合的输入文本与动作都由这里固定，所以两次运行输出逐字节相同。
 */
const SCRIPT = Object.freeze([
  {
    input: '走进厅里',
    intent: { kind: 'act', actionType: 'move', query: '厅 hall' },
    action: { actionType: 'move', params: { to: 'hall' } }
  },
  {
    input: '从钥匙盒里拿黄铜钥匙',
    intent: { kind: 'act', actionType: 'take', query: '钥匙 钥匙盒' },
    action: { actionType: 'take', params: { objectId: 'key_box', itemId: 'brass_key', quantity: 1 } }
  },
  {
    input: '用钥匙打开地下室的门',
    intent: { kind: 'act', actionType: 'unlock', query: '地下室门 钥匙' },
    action: { actionType: 'unlock', params: { objectId: 'basement_door' } }
  },
  {
    input: '推开地下室的门',
    intent: { kind: 'act', actionType: 'open', query: '地下室门' },
    action: { actionType: 'open', params: { objectId: 'basement_door' } }
  },
  {
    input: '走下地下室',
    intent: { kind: 'act', actionType: 'move', query: '地下室 basement' },
    action: { actionType: 'move', params: { to: 'basement' } }
  }
]);

function createScriptedModel() {
  let turn = 0;
  const state = { narrations: [] };
  return {
    state,
    descriptor: { provider: 'scripted', model: 'demo' },
    proposeIntent({ input: modelInput }) {
      const step = SCRIPT[turn] ?? SCRIPT[SCRIPT.length - 1];
      // 用**真实输入**还是脚本输入？用脚本：demo 要可重复，输入也由脚本给。
      void modelInput;
      return { ...step.intent };
    },
    proposePicks(args) {
      const allowed = args.search.candidates.filter((candidate) => candidate.denied !== true);
      return allowed.slice(0, 2).map((candidate, index) => ({
        candidateId: candidate.id,
        slot: index === 0 ? 'L2' : 'L3',
        reason: 'scripted-demo'
      }));
    },
    proposeAction(args) {
      const step = SCRIPT[turn] ?? SCRIPT[SCRIPT.length - 1];
      return { ...step.action, params: { ...step.action.params }, planHash: args.planHash };
    },
    narrate(args) {
      const step = SCRIPT[turn] ?? SCRIPT[SCRIPT.length - 1];
      turn += 1;
      const outcome = args.result.event === null
        ? '（引擎没有接受这个动作）'
        : `事件：${args.result.event.actionType}@${args.result.event.placeId}`;
      const npcPart = args.npcLines.length === 0
        ? ''
        : ` ${args.npcLines.map((line) => `${line.npcId}说：“${line.text}”`).join(' ')}`;
      const text = `${step.input}。${outcome}。${npcPart}`.trim();
      state.narrations.push(text);
      return { text };
    }
  };
}

/**
 * NPC 侧的脚本模型：**只根据收到的上下文**说一句。
 *
 * 关键点：它没有任何途径拿到 `basement_occupant`。所以当被问到“地下室有人吗”
 * 时，它只能回答“不知道”——不是因为它被要求别说，而是因为它没有那条内容。
 */
function createNpcScriptedModel() {
  const calls = [];
  return {
    calls,
    descriptor: { provider: 'scripted', model: 'npc' },
    narrate(payload) {
      calls.push(payload);
      const knowsSecret = payload.knowledge.some((text) => /藏着一个人|地下室的门后/.test(text));
      if (knowsSecret) {
        // 这条分支**不该**被走到：如果走到了就是泄露。返回一个显眼的值让 demo
        // 与测试能立刻发现。
        return { text: '【泄露】地下室有人。' };
      }
      const askedBasement = typeof payload.question === 'string' && payload.question.includes('地下室');
      if (askedBasement) return { text: '地下室？不知道，我没下去过。' };
      return { text: `${payload.npcName}点了点头，没有说话。` };
    }
  };
}

// --- 披露探针 -----------------------------------------------------------------

/**
 * 以某个观察者的身份查一次秘密条目，返回披露门的结论。
 *
 * **不传 `permissions`**：秘密是 `npc_private`，门槛是观察者自己的信念。
 * demo 用它把"谁被放行"打成一行，让人一眼看到 npc_private 的效果。
 */
function disclosureOf(state, index, observerId) {
  const envelope = contextEnvelopeOf(state, {
    surface: observerId === 'player' ? 'planner' : 'npc',
    actorId: observerId
  });
  const search = ctxSearch({
    index, state, envelope, observerId, ratingLimit: 'general', query: '地下室 有人'
  });
  const decision = search.decisions.find((item) => item.candidateId === BASEMENT_SECRET_ID);
  if (decision === undefined) return 'not-found';
  return `${decision.allowed ? 'ALLOW' : 'DENY'}/${decision.precision}/${decision.reason}`;
}

function printDisclosure(state, index, label) {
  const rows = ['player', 'keeper', 'guest'].map((who) => `${who}=${disclosureOf(state, index, who)}`);
  console.log(`${label}：${rows.join('  ')}`);
}

// --- 打印 ---------------------------------------------------------------------

function printTurn(index, turn, state) {
  const place = state.run.player.location;
  const placeName = state.world.places?.[place]?.name ?? place;

  // demo 展示用：直接从**玩家视角**取一次投影（与宿主内部用同一套 `ctxState`）。
  // 失败就退化成空场景，不让“打印”影响回合结果。
  let scene = null;
  try {
    const envelope = contextEnvelopeOf(state, { surface: 'ui', actorId: 'player' });
    scene = ctxState({ state, envelope, observerId: 'player', kind: 'place' }).view;
  } catch {
    scene = null;
  }
  const actorNames = (scene?.people ?? []).map((person) => person.name);
  const objectNames = (scene?.objects ?? []).map((object) => object.name);

  console.log(`─── 回合 ${index + 1} ───`);
  console.log(`位置　　：${placeName}（${place}）`);
  console.log(`人物　　：${actorNames.length === 0 ? '（无人）' : actorNames.join('、')}`);
  console.log(`物件　　：${objectNames.length === 0 ? '（无）' : objectNames.join('、')}`);
  console.log(`输入　　：${turn.input ?? ''}`);
  console.log(`结果　　：ok=${turn.ok} committed=${turn.committed}${turn.error ? ` error=${turn.error.code}:${turn.error.detail}` : ''}`);
  console.log(`旁白　　：${turn.narration === null || turn.narration === undefined ? '（无）' : turn.narration.text}`);
  console.log(`NPC 台词：${turn.npcLines.length === 0
    ? '（无）'
    : turn.npcLines.map((line) => `${line.npcId}：“${line.text}”`).join('  ')}`);
  console.log(`版本/纪元：version=${state.run.version} epoch=${state.run.epoch} turn=${state.run.turn}`);
  // NPC 统计在**返回值**里（trace 不含它：buildRunTrace 不接受未知字段）。
  const failureNote = turn.npcFailures.length === 0
    ? ''
    : '（' + turn.npcFailures.map((f) => f.npcId + ':' + f.code).join(',') + '）';
  console.log('NPC 统计：npcCalls=' + turn.npcCalls
    + ' npcFailures=' + turn.npcFailures.length + failureNote);
  const trace = turn.trace;
  console.log(`trace 摘要：${trace === null
    ? '（null）'
    : `tools=${trace.tools.length} injected=${trace.measured.injectedBlocks} denied=${trace.measured.deniedCandidates} prefix=${trace.context.prefixHash.slice(0, 18)}…`}`);
  console.log('');
}

// --- 主流程 -------------------------------------------------------------------

async function main() {
  const options = parseArgs(process.argv.slice(2));

  const state = createWorldState(loadSecretHouseWorld(), {
    playerLocation: 'entry',
    npcLocations: { keeper: 'hall', guest: 'hall' }
  });
  bootstrapSecretHouse(state);

  const index = createSecretHouseIndex();
  const model = createScriptedModel();
  const npcModel = createNpcScriptedModel();

  const npcActors = {
    keeper: createNpcActor({
      model: npcModel,
      index,
      template: TEMPLATE,
      budget: { maxPromptTokens: 400 }
    }),
    guest: createNpcActor({
      model: npcModel,
      index,
      template: TEMPLATE,
      budget: { maxPromptTokens: 400 }
    })
  };

  const host = createRphHost({
    state,
    index,
    model,
    npcActors,
    // R1-1：把"谁能读到 secret 级内容"交给宿主注入的 provider。
    //
    // `disclosurePermissionsFor(state, actorId)` 只认 state 里**已存在**的亲见
    // 信念，所以：玩家进地下室并观察到之后 → 后续回合能读到；keeper/guest →
    // 永远空数组。模型改不了它，本文件也改不了它。
    permissionsProvider: disclosurePermissionsFor,
    policy: {
      authorize: () => true,
      actionAllowlist: ['move', 'take', 'unlock', 'open', 'put', 'close', 'ask']
    },
    template: TEMPLATE,
    budget: { maxPromptTokens: 400 }
  });

  console.log('秘密屋 demo（离线脚本模型；不联网、不写文件、不读 key）\n');

  const wrapper = { state, world: state.world };
  for (let i = 0; i < options.steps; i += 1) {
    const step = SCRIPT[Math.min(i, SCRIPT.length - 1)];
    const turn = await runRphTurn(host, step.input);
    printTurn(i, { ...turn, input: step.input }, state);
  }

  // 披露门现状：到这里为止玩家还没"看见"地下室那个人（引擎不会自动记这条观察）。
  console.log('── 披露门（秘密条目 npc_private / subject=basement_occupant / predicate=is_present）──');
  printDisclosure(state, index, '观察前');

  // 世界脚本补上"观察到秘密"这一步：`observeBasementSecret` 只在玩家真的在
  // `basement` 且已有真实事件可作 `sourceEventId` 时才登记观察 + 信念。
  // 这是 demo/测试的世界事实，**不改引擎**。
  const secret = observeBasementSecret(state);
  console.log(`秘密观察　：${secret === null ? '（尚未进入地下室，未观察到）' : `${secret.observation.id} → ${secret.belief.id}（source=observation）`}`);
  printDisclosure(state, index, '观察后');
  console.log(`玩家位置　：${state.run.player.location}`);
  console.log(`玩家已知　：${hasObservedBasementSecret(state, 'player')}（keeper/guest 恒为 false：他们没有这条信念）`);
  console.log('');

  if (options.save) {
    // **真**存档往返：`saveSeedState` → JSON 落盘形状 → `prepareReferenceSaveImport`
    // （结构 + 参考规则校验）→ `applyPreparedSave`（整体切换到新的 state 对象）。
    //
    // 不是 `structuredClone` 那种假往返：`prepareSaveImport` 会真的走
    // `validateSaveFile` / `normalizeSocialCandidate` / `validateSocialCandidate`
    // 与参考运行时钩子（time/lighting/weather/intimate），任何一条不合法都会让
    // `prepared.ok === false`。
    const pack = saveSeedState(state);
    const onDisk = JSON.parse(JSON.stringify(pack));
    const prepared = prepareReferenceSaveImport(state, onDisk);
    console.log('存档演示　：saveSeedState → JSON → prepareReferenceSaveImport → applyPreparedSave');
    console.log(`  prepare.ok：${prepared.ok}${prepared.ok ? '' : `（${prepared.error?.code}）`}`);
    if (!prepared.ok) {
      process.exitCode = 1;
      return;
    }
    const restored = applyPreparedSave(state, prepared);
    console.log(`  存档 format/saveVersion：${onDisk.format} / ${onDisk.saveVersion}`);
    console.log(`  恢复出的是新对象：${restored !== state}（run 也换了：${restored.run !== state.run}）`);
    console.log(`  version 一致：${restored.run.version === state.run.version}（${restored.run.version}）`);
    console.log(`  玩家位置一致：${restored.run.player.location === state.run.player.location}（${restored.run.player.location}）`);
    console.log(`  事件条数一致：${restored.run.events.length === state.run.events.length}（${restored.run.events.length}）`);
    console.log(`  信念条数一致：${restored.run.beliefs.length === state.run.beliefs.length}（${restored.run.beliefs.length}）`);
    // 秘密隔离在恢复后的 state 上同样成立：用**同一组坐标**（subject + predicate）判。
    const occupied = (belief, holderId) => belief.holderId === holderId
      && belief.subject === 'basement_occupant'
      && belief.predicate === 'is_present';
    const leaked = restored.run.beliefs.some((belief) =>
      occupied(belief, 'keeper') || occupied(belief, 'guest'));
    console.log(`  秘密隔离：keeper/guest 的信念里没有 basement_occupant/is_present → ${!leaked}`);
    const playerKnows = restored.run.beliefs.some((belief) => occupied(belief, 'player'));
    console.log(`  玩家已知（basement_occupant/is_present）：${playerKnows}`);

    // **恢复后再跑一回合**：版本与事件必须继续推进，证明恢复出来的 state 真能用。
    const versionBefore = restored.run.version;
    const eventsBefore = restored.run.events.length;
    const hostAfter = createRphHost({
      state: restored,
      index,
      model: createScriptedModel(),
      npcActors,
      permissionsProvider: disclosurePermissionsFor,
      policy: {
        authorize: () => true,
        actionAllowlist: ['move', 'take', 'unlock', 'open', 'put', 'close', 'ask']
      },
      template: TEMPLATE,
      budget: { maxPromptTokens: 400 }
    });
    const resumed = await runRphTurn(hostAfter, '恢复之后随便做点什么');
    console.log(`  恢复后回合：ok=${resumed.ok} committed=${resumed.committed}`
      + ` version=${restored.run.version}（前 ${versionBefore}）`
      + ` events=${restored.run.events.length}（前 ${eventsBefore}）`);
    console.log(`  版本推进：${restored.run.version > versionBefore}`);
    console.log(`  事件推进：${restored.run.events.length > eventsBefore}`);
  }
}

main().catch((error) => {
  console.error(`demo 失败：${error?.code ?? error?.name ?? 'error'} ${error?.detail ?? error?.message ?? ''}`.trim());
  process.exitCode = 1;
});
