import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createContextIndex } from '../../src/context-tools.mjs';
import { registerBelief, registerObservation } from '../../reference/engine.mjs';

/**
 * RPH-0b2：秘密屋的上下文索引 + 世界脚本。
 *
 * 世界包（`secret-house.json`）只描述**物理事实**；这个模块描述两件别的事：
 *
 * 1. **谁知道什么**——全部用 9D-2a 的 `npc_private` 一级表达，**不用 `truth`**：
 *    - `knowledgeClass: 'public'`：谁都看得见（地点、公开物件的**外观**）；
 *    - `knowledgeClass: 'npc_private'`：披露由**观察者自己的信念**驱动——
 *      `subject` + `predicate` 两条坐标都对上一条事实级信念才披露，否则
 *      `not_observed`。核心秘密 `basement-occupant` 与 `keeper-key-location`
 *      用的是同一级。
 * 2. **初始信念与“发现秘密”这一步**——引擎只负责「动作 → 事件/观察」，不会
 *    凭空给世界装上“地下室有人”这条事实。这是**世界脚本**的职责，放在这里
 *    而不是改引擎。
 *
 * ## 为什么不用 `truth`
 *
 * `truth` 的口径是「默认全拒，只有显式 `permissions` 放行」。那意味着放行与否
 * 取决于**调用方声称的授权**，而不是**观察者掌握的证据**；一旦有人把
 * `permissions` 传宽一点，秘密就出去了，而且从索引本身看不出谁该被放行。
 *
 * `npc_private` 把门槛换成证据本身：披露门只读
 * `disclosureEvidenceOf(state, observerId)`（按 `holderId` 过滤的
 * `state.run.beliefs`）。于是三方自动分开，**一个 `permissions` 都不需要**：
 *
 * | 观察者 | 有 `basement_occupant`/`is_present` 信念吗 | 结果 |
 * |---|---|---|
 * | 未进地下室的 `player` | 没有 | `not_observed`（拒） |
 * | 进了并登记了亲见观察的 `player` | 有（`source:'observation'`） | `full` / `observed` |
 * | `keeper` | 永远没有 | `not_observed`（拒） |
 * | `guest` | 永远没有 | `not_observed`（拒） |
 *
 * 注意 `keeper`/`guest` 的拒绝理由从 `denied` 变成 `not_observed`——**语义反而更准**：
 * 它们不是“被禁止看”，而是“根本不知道有这回事”。
 *
 * 三条关键约束（测试逐条断言）：
 * 1. `basement-occupant` 是 `npc_private`（`subject:'basement_occupant'` +
 *    `predicate:'is_present'`），且**没有** `partialText`——亲见就是全文，
 *    没有可以退而求其次的二手投影；
 * 2. 玩家未观察前，`basement-occupant` 对 `player`/`keeper`/`guest` 三方都不可读；
 * 3. `keeper-key-location` 同样是 `npc_private`，`subject`/`predicate` 精确指向
 *    `keeper` 的 `key_location` 信念——`guest` 没有那条信念，所以查不到。
 */

const here = dirname(fileURLToPath(import.meta.url));

/** 世界包路径（测试与 demo 共用，避免各自拼路径）。 */
export const SECRET_HOUSE_WORLD_PATH = join(here, 'secret-house.json');

/** 秘密条目的 id（测试与宿主共用同一常量，避免拼错字符串）。 */
export const BASEMENT_SECRET_ID = 'basement-occupant';
/**
 * 秘密的事实级坐标：`subject` + `predicate` 两者都对上才算“知道”。
 *
 * 披露门对 `npc_private` 的判定是：观察者自己有一条
 * `{ subject, predicate }` 匹配的事实级信念。所以**不需要 `refId`、也不需要
 * `permissions`**——这两条坐标就是全部门槛。
 */
export const BASEMENT_OCCUPANT_SUBJECT = 'basement_occupant';
export const BASEMENT_OCCUPANT_PREDICATE = 'is_present';
/** 地下室的地点 id（世界脚本判断“玩家是否进去了”）。 */
export const BASEMENT_PLACE_ID = 'basement';

/**
 * 读世界包（**不做**校验；校验交给 `createWorldState`）。
 *
 * 用 `readFileSync` + `JSON.parse` 而不是 `import ... with { type: 'json' }`：
 * 后者要求导入断言，且测试里要替换世界包时没法改；这里保持“数据就是数据”。
 */
export function loadSecretHouseWorld() {
  return JSON.parse(readFileSync(SECRET_HOUSE_WORLD_PATH, 'utf8'));
}

/**
 * 秘密屋的原始索引条目（未规范化）。
 *
 * 导出成数组而不是已规范化对象，方便测试对“原始 JSON 形状”做断言
 * （例如“秘密条目没有 partialText”）。给宿主用时调 `createSecretHouseIndex()`。
 */
export const SECRET_HOUSE_ENTRIES = Object.freeze([
  {
    id: 'place-entry',
    kind: 'place',
    title: '玄关',
    text: '一间窄小的玄关，正对着通往厅的门。地上一块旧地垫，墙角立着伞架。',
    knowledgeClass: 'public',
    rating: 'general',
    keywords: ['玄关', '门口', 'entry'],
    tokens: 42,
    // 阶段 A-4：显式场景绑定。`placeId` 必须指向 `state.world.places` 里真实存在的地点
    // （`createRphHost` 在**建宿主时**就校验，哪怕 `sceneSupply` 关着——配置错误要早暴露）。
    //
    // 有了它，「我看看四周」这类**不含任何检索词**的人话也能拿到玄关的描写：
    // 场景供给（`sceneCandidates`）问的是「玩家站在哪」，不是「他说了什么」。
    placeId: 'entry'
  },
  {
    id: 'place-hall',
    kind: 'place',
    title: '厅',
    text: '厅里点着一盏灯，照见一张长桌和几把椅子。靠墙的柜子上放着一个钥匙盒，厅的另一头有一扇通向下方的门。',
    knowledgeClass: 'public',
    rating: 'general',
    keywords: ['厅', '大厅', 'hall', '灯', '桌子'],
    tokens: 56,
    placeId: 'hall'
  },
  {
    id: 'place-basement',
    kind: 'place',
    title: '地下室',
    text: '狭窄的石阶通向地下，空气里有潮湿的土味。',
    knowledgeClass: 'public',
    rating: 'general',
    keywords: ['地下室', '地窖', 'basement', '楼梯'],
    tokens: 30,
    // 复用世界脚本用的同一个常量：两处若不一致，「进地下室」的判定与场景绑定会对不上。
    placeId: BASEMENT_PLACE_ID
  },
  {
    id: 'npc-keeper',
    kind: 'npc',
    title: '看守',
    text: '一个上了年纪的看守，负责看管这栋房子。他话不多，手上总带着一串钥匙的痕迹。',
    knowledgeClass: 'public',
    rating: 'general',
    keywords: ['看守', 'keeper', '老人', '管家'],
    tokens: 48
  },
  {
    id: 'npc-guest',
    kind: 'npc',
    title: '访客',
    text: '一个在此借住的访客，对房子的事似乎知道得不多，也不太愿意多谈。',
    knowledgeClass: 'public',
    rating: 'general',
    keywords: ['访客', 'guest', '客人', '住客'],
    tokens: 40
  },
  {
    // 只有 keeper 自己知道钥匙在哪：subject/predicate 精确指向它的信念。
    id: 'keeper-key-location',
    kind: 'npc',
    title: '看守知道钥匙的位置',
    text: '看守把黄铜钥匙放在厅里的钥匙盒中，从不随身带着。',
    knowledgeClass: 'npc_private',
    subject: 'keeper',
    predicate: 'key_location',
    rating: 'general',
    keywords: ['钥匙', '黄铜钥匙', '钥匙盒', 'key'],
    tokens: 36
  },
  {
    // 钥匙盒本身是**看得见**的物件（在厅里），所以它的外观是公开知识。
    // 注意：真正私密的是「钥匙在盒子里」这条（`keeper-key-location`，npc_private）。
    // 两者分开，才能演示“看得见盒子 ≠ 知道盒子里的东西”。
    id: 'object-key-box',
    kind: 'state',
    title: '钥匙盒',
    text: '一只深色木盒，没有上锁，盒盖上有一圈磨旧的黄铜边。它被放在厅里的柜子上。',
    knowledgeClass: 'public',
    rating: 'general',
    keywords: ['钥匙盒', '盒子', '钥匙', 'key'],
    tokens: 38
  },
  {
    // 地下室门：玩家在厅里就能看见它锁着。可见 ≠ 知道门后有什么。
    id: 'object-basement-door',
    kind: 'state',
    title: '地下室门',
    text: '一扇低矮的木门，门上有一把旧锁，锁孔是黄铜色的。门后是通往地下的石阶。',
    knowledgeClass: 'public',
    rating: 'general',
    keywords: ['地下室门', '地下室', '门', '锁'],
    tokens: 40
  },
  {
    // **`npc_private` 而不是 `truth`**（RPH-0b2 方向澄清）：披露完全由观察者
    // **自己的信念**驱动——`subject` + `predicate` 精确指向 `basement_occupant`
    // 的 `is_present` 这条事实。
    //
    // 于是三方自动分开，**不需要任何 permissions**：
    // - `player` 进地下室并登记了亲见观察 → 披露门给 `full`/`observed`；
    // - `keeper`/`guest` 从来没有这条信念 → 恒 `not_observed`（不是“被禁止”，是“不知道”）；
    // - 没进地下室的 `player` 也一样 `not_observed`。
    //
    // `truth` 反而更弱：它默认全拒、只能靠显式 `permissions` 放行，而 permissions 是
    // 由调用方“声称”的授权，不是观察证据。用 `npc_private` 让**证据本身**成为唯一门槛。
    id: BASEMENT_SECRET_ID,
    kind: 'lore',
    title: '地下室有人',
    text: '地下室的门后藏着一个人。他一直躲在那里，不想被任何人发现。',
    knowledgeClass: 'npc_private',
    subject: BASEMENT_OCCUPANT_SUBJECT,
    predicate: BASEMENT_OCCUPANT_PREDICATE,
    rating: 'general',
    keywords: ['地下室', '有人', '藏着', '住客', 'basement'],
    tokens: 44
    // 注意：**没有** `partialText`。亲见就是全文，没有中间态。
  }
]);

/** 规范化后的索引（`createContextIndex` 会校验并深拷贝）。 */
export function createSecretHouseIndex() {
  return createContextIndex(SECRET_HOUSE_ENTRIES);
}

// --- 世界脚本 ----------------------------------------------------------------

/**
 * 给新建的 state 装上**初始信念**。
 *
 * 只装一条：`keeper` 知道钥匙在哪（它是把钥匙放进去的人，`source:'observation'`）。
 *
 * 刻意**不装**的：
 * - `keeper` / `guest` 对 `basement_occupant` 的任何信念——他们不知道；
 * - 玩家对 `basement_occupant` 的信念——要等真的进地下室观察到。
 *
 * 幂等：重复调用不会重复登记（按 belief id 去重）。
 */
export function bootstrapSecretHouse(state) {
  const existing = new Set(
    (Array.isArray(state?.run?.beliefs) ? state.run.beliefs : []).map((belief) => belief.id)
  );
  if (!existing.has('belief-keeper-key-location')) {
    registerBelief(state, {
      id: 'belief-keeper-key-location',
      holderId: 'keeper',
      subject: 'keeper',
      predicate: 'key_location',
      value: 'key_box',
      source: 'observation',
      confidence: 0.9,
      clock: state.run.clock
    });
  }
  return state;
}

/**
 * “进地下室之后观察到了秘密”这一步——**这是 demo/测试的世界事实，不是引擎能力**。
 *
 * 引擎不会凭空产生这条观察：`basement_occupant` 不是世界包里的 NPC（它没有
 * `hidden` 状态可被 `applySearch` 发现），所以 `applyMove` 进 `basement`
 * 只会写一条 `move` 事件，**不会**顺手记下“看见有人”。
 *
 * 于是由世界脚本显式补一条玩家自己的观察 + 信念（`registerObservation` /
 * `registerBelief`，都是引擎既有 API，**不改引擎语义**）。这条信念就是
 * `basement-occupant` 这条 `npc_private` 条目的**唯一门槛**：
 * 有它 → 披露门给 `full`/`observed`；没有它 → `not_observed`。
 *
 * 前置条件（缺一不可，否则返回 `null`）：
 * 1. 玩家**必须**已经在 `basement`；
 * 2. 必须至少有一个事件可作为 `sourceEventId`（`registerObservation` 要求
 *    引用真实事件）——通常是把玩家带进地下室的那个 `move`。
 *
 * 幂等：已有 `belief-player-basement-occupant` 就不重复登记。
 *
 * @returns {{observation: object, belief: object} | null}
 */
export function observeBasementSecret(state) {
  if (state?.run?.player?.location !== BASEMENT_PLACE_ID) return null;

  const existing = (Array.isArray(state.run.beliefs) ? state.run.beliefs : [])
    .find((belief) => belief.id === 'belief-player-basement-occupant');
  if (existing !== undefined) {
    const observation = (state.run.observations || [])
      .find((item) => item.id === 'obs-player-basement-occupant') ?? null;
    return { observation, belief: existing };
  }

  const events = Array.isArray(state.run.events) ? state.run.events : [];
  const sourceEvent = events[events.length - 1];
  // 没有事件就没有合法的观察来源：调用方必须先让玩家“做点什么”（通常是 move）
  // 才能观察。这里不抛错、不伪造 sourceEventId。
  if (sourceEvent === undefined) return null;

  const observation = registerObservation(state, {
    id: 'obs-player-basement-occupant',
    observerId: 'player',
    channel: 'sight',
    fact: '地下室的角落里蜷着一个人，一动不动。',
    confidence: 0.9,
    placeId: BASEMENT_PLACE_ID,
    clock: state.run.clock,
    sourceEventId: sourceEvent.id
  });

  const belief = registerBelief(state, {
    id: 'belief-player-basement-occupant',
    holderId: 'player',
    subject: BASEMENT_OCCUPANT_SUBJECT,
    predicate: BASEMENT_OCCUPANT_PREDICATE,
    value: true,
    source: 'observation',
    confidence: 0.9,
    clock: state.run.clock,
    basedOn: [observation.id]
  });

  return { observation, belief };
}

/**
 * 从 **state 本身**推导某个观察者可以被授予的 `permissions`。
 *
 * 给宿主 `permissionsProvider` 用的默认实现（demo 直接传这个函数）。
 *
 * ## 它现在**不是**秘密的唯一门槛
 *
 * `basement-occupant` 是 `npc_private`，披露完全由观察者**自己的信念**驱动
 * （见该条目的注释）——即使不传 `permissions` 也能在观察到之后拿到全文。
 *
 * 那这个函数还有什么用？两件事：
 *
 * 1. **`truth` 级条目的通用授权口径**：`truth` 只认显式 `permissions`。
 *    本索引目前没有 `truth` 条目，但宿主与披露门都支持这一级；这里的规则是
 *    「你**亲见**过的事实（`source:'observation'`），可以按 `refId` 授权」。
 *    换成有 `truth` 条目的世界包时，这条规则直接可用。
 * 2. **让 `permissionsProvider` 这条线有真实实现可跑**：R1-1 要求宿主能把
 *    `permissions` 注入 `ctxSearch` / `proposeContextPlan`，否则这条路径
 *    永远没人走通，等于没接线。
 *
 * ## 为什么不是“自我批准”
 *
 * 9D-2a 禁止观察者/模型自己声称有权限。这里授予的唯一依据是 state 里**已经存在**
 * 的一条 `source:'observation'` 信念——模型改不了它，演员也改不了它。
 *
 * @returns {string[]} 观察者亲见过的 `refId` 列表（去重、按出现顺序）
 */
export function disclosurePermissionsFor(state, observerId) {
  const beliefs = Array.isArray(state?.run?.beliefs) ? state.run.beliefs : [];
  const granted = [];
  for (const belief of beliefs) {
    if (belief === null || typeof belief !== 'object') continue;
    if (belief.holderId !== observerId) continue;
    if (belief.source !== 'observation') continue;
    // 只有对“某条索引条目所指的事实”的亲见才算授权依据。
    // `basement_occupant` 这条恰好同时是 subject 与 refId 的取值。
    if (belief.subject === BASEMENT_OCCUPANT_SUBJECT
      && belief.predicate === BASEMENT_OCCUPANT_PREDICATE) {
      if (!granted.includes(BASEMENT_OCCUPANT_SUBJECT)) granted.push(BASEMENT_OCCUPANT_SUBJECT);
    }
  }
  return granted;
}

/**
 * 某个观察者**是否**亲见过 `basement_occupant`。
 *
 * 这是纯**只读探针**，不是授权：`npc_private` 的披露完全由披露门按
 * `state.run.beliefs`（按 `holderId` 过滤）自己判定，**不需要调用方传
 * `permissions`**。这个函数只用来在测试/demo 里断言“谁知道了”，
 * 以及给读者一份可执行的说明：门槛就是这条信念。
 *
 * 判定条件与披露门一致：`holderId` + `subject` + `predicate` 全对上，
 * 且 `source` 是 `'observation'`（亲见；二手信息不算）。
 *
 * @returns {boolean}
 */
export function hasObservedBasementSecret(state, observerId) {
  const beliefs = Array.isArray(state?.run?.beliefs) ? state.run.beliefs : [];
  return beliefs.some((belief) =>
    belief !== null
    && typeof belief === 'object'
    && belief.holderId === observerId
    && belief.subject === BASEMENT_OCCUPANT_SUBJECT
    && belief.predicate === BASEMENT_OCCUPANT_PREDICATE
    && belief.source === 'observation'
  );
}
