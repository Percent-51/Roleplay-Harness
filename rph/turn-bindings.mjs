/**
 * O-02：内置 legacy RoleBinding —— 把"四个角色"从硬编码方法调用提炼成**可信绑定对象**。
 *
 * ## 它解决什么问题
 *
 * 现在宿主里有四处硬编码的模型调用：
 *
 * ```js
 * intent    = normalizeIntent(await model.proposeIntent({ input, stateView }));
 * picks     = normalizePicks(await model.proposePicks({ ... }));
 * rawAction = await model.proposeAction({ ... });
 * narration = await model.narrate({ ... });
 * ```
 *
 * 方法名、调用时机、拿到的参数，全散在 `runRphTurn` 的控制流里。于是"换调用者"
 * （换成控制器、换成测试替身、换成带审计的包装）只能改 `runRphTurn` 本身——
 * 而那正是并行窗口在改的文件。
 *
 * 本模块把这四件事抽成四个**数据对象**：谁（`roleId`）、什么时候能调
 * （`allowedPhases`）、调谁（`receiver`）、怎么调（`invoke`）、身份是什么（`descriptor`）。
 *
 * ## 三条最容易做错的地方，以及本模块的选择
 *
 * 1. **`invoke` 同步原样转发**。不加 `async`（会把同步值包成 Promise，改变返回类型）、
 *    不 `try/catch`（会吞掉 `ContractError` 的 `code`/`detail`）、不做
 *    normalize / charge / 深拷贝（那些职责在 `rph/host.mjs` 的调用点；搬过来会**重复**，
 *    而且两处各改一次就分叉）。
 * 2. **保留 `this`**。用 `model.proposeIntent(args)` 而不是把方法摘出来再调——
 *    适配器、测试替身、以及"记录调用的包装对象"都可能有依赖 `this` 的方法。
 * 3. **未知角色名拒绝**。绑定表只有四个角色，查第五个一律抛错，不会返回 `undefined`
 *    让调用方在更远的地方炸。
 *
 * ## 它**不**做什么
 *
 * 不接宿主（那是 O-05）、不调用任何模型（本卡零调用）、不改 `descriptor`、不把
 * `policy` 当模型、不补 `planHash`、不做 AgentPack loader。
 *
 * 做完之后测试全绿**只证明绑定层正确**，不代表 `runRphTurn` 已经在用这些绑定。
 *
 * 依据：`docs/codex-spec-orchestration-steps-20261101.md` §5 O-02，
 * 任务卡 `docs/tasks/o02-role-bindings-task.md`。
 */

import { ContractError } from '../src/validate.mjs';
import { TURN_PHASES } from './turn-contract.mjs';

/**
 * 四个角色名，**封闭枚举**。
 *
 * 刻意**不含** `npc`：NPC 演员走 `rph/npc-actor.mjs` 的独立接口（`actor.act({...})`），
 * 它们拿的是可感知事实、不拿玩家的原始输入、也没有 `proposeIntent`/`proposePicks`。
 * 把它塞成"第五个公共角色"等于把两条完全不同的调用契约混成一条。
 */
export const LEGACY_ROLES = Object.freeze(['intent', 'picks', 'action', 'narrator']);

/**
 * 角色 → 模型方法名。
 *
 * `narrator` 这个角色名对应的方法叫 `narrate`——名字不一致是历史遗留
 * （宿主里一直写 `model.narrate`）。这里显式列表，避免用字符串拼接猜方法名。
 */
const ROLE_METHODS = Object.freeze({
  intent: 'proposeIntent',
  picks: 'proposePicks',
  action: 'proposeAction',
  narrator: 'narrate'
});

/**
 * 角色 → 允许被调用的阶段（取值域是 `rph/turn-contract.mjs` 的封闭阶段枚举）。
 *
 * 这张表回答的是"这个角色在流程的哪一段出现"，不是"权限"——权限是 `permissionsProvider`
 * 的事。写在这里的价值是：以后接线时，控制器可以在调 `invoke` 之前先确认
 * `frame.phase ∈ binding.allowedPhases`，从而把"在错误阶段调用叙述者"变成一次
 * **确定性拒绝**，而不是一条时序怪现象。
 *
 * 依据 `runRphTurn` 的实际顺序：
 *
 * - `intent` / `picks`：都在 `planning`（检索与选块都发生在计划装配之前）；
 * - `action`：在**计划装配完成之后**——对应 O-01 的 `action_ready`（"已有动作提案，待校验"），
 *   调用 `proposeAction` 就是产出那个提案的动作；
 * - `narrator`：只在引擎返回之后，即 `presenting`。
 */
const ROLE_PHASES = Object.freeze({
  intent: Object.freeze(['planning']),
  picks: Object.freeze(['planning']),
  action: Object.freeze(['action_ready']),
  narrator: Object.freeze(['presenting'])
});

const PHASE_SET = new Set(TURN_PHASES);
const ROLE_SET = new Set(LEGACY_ROLES);

function fail(detail) {
  throw new ContractError('rph_binding_invalid', detail);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** 只深拷贝纯数据（`descriptor` 是 `{provider, model}` 这种小对象）。 */
function deepCopy(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => deepCopy(item));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const copy = {};
  for (const key of Object.keys(value)) copy[key] = deepCopy(value[key]);
  return copy;
}

/**
 * 把模型上的四个方法包成四个绑定。
 *
 * @param {object} model 必须有 `proposeIntent`/`proposePicks`/`proposeAction`/`narrate`
 *                       四个函数；`descriptor` 可选（有则必须是 `{provider, model}` 形状的普通对象）
 * @returns {{ intent: object, picks: object, action: object, narrator: object }}
 *
 * 每个绑定都是 **frozen** 的对象：
 *
 * - 冻结的意义是"模型/内容包不能重绑"——拿到绑定的人改不了 `invoke`、改不了
 *   `allowedPhases`、也换不掉 `receiver`。
 * - **换一个角色**仍然可以：用 `{ ...bindings, intent: 另一个.intent }` 建一张新表。
 *   表本身没冻结（它是个浅对象），冻的是每个条目。这样"替换"是**显式**的建新表，
 *   而不是原地偷改。
 */
export function createLegacyBindings(model) {
  if (!isPlainObject(model)) fail('model');

  // 四个方法必须都在，且都是函数。缺一个就是配置错误——不能让它变成
  // "调用时才 TypeError"，那样的错误在回合中段才炸，且没有 `code`/`detail`。
  for (const roleId of LEGACY_ROLES) {
    if (typeof model[ROLE_METHODS[roleId]] !== 'function') fail(ROLE_METHODS[roleId]);
  }

  // `descriptor`：`undefined` → `null`（与 `rph/host.mjs` 的 `modelDescriptor` 同口径），
  // 有则必须是合法普通对象。
  //
  // **深拷贝**而不是直接引用：`descriptor` 会进 RunTrace / orchestrationReport，
  // 如果共享同一个对象，模型之后改自己的 `descriptor` 就会**回头改写已产生的审计记录**。
  // "原样复制"在这里取"值原样"，不取"同一个引用"。
  let descriptor = null;
  if (model.descriptor !== undefined) {
    if (!isPlainObject(model.descriptor)) fail('descriptor');
    if (typeof model.descriptor.provider !== 'string' || model.descriptor.provider.length === 0) {
      fail('descriptor');
    }
    if (typeof model.descriptor.model !== 'string' || model.descriptor.model.length === 0) {
      fail('descriptor');
    }
    descriptor = deepCopy(model.descriptor);
  }

  const bindings = {};
  for (const roleId of LEGACY_ROLES) {
    const method = ROLE_METHODS[roleId];
    const phases = ROLE_PHASES[roleId];

    // 自检：`allowedPhases` 必须非空、且每个都真的是已知阶段。
    // 这不是防御性编程——它是**这张表的正确性**，错一个字母就会让阶段守卫永远拒。
    if (!Array.isArray(phases) || phases.length === 0) fail('allowedPhases');
    for (const phase of phases) {
      if (!PHASE_SET.has(phase)) fail('allowedPhases');
    }

    bindings[roleId] = Object.freeze({
      roleId,
      allowedPhases: Object.freeze([...phases]),
      // 原 receiver：`invoke` 里用 `model[method](...)` 调用，`this` 自然正确。
      receiver: model,
      /**
       * 原样转发。
       *
       * - **同步**：不加 `async`。同步返回值就是同步返回值；返回 Promise 就原样是
       *   那个 Promise。加 `async` 会把同步值包成 Promise，改变返回类型，
       *   让"引擎是同步的"这条事实在边界上失真。
       * - **不 catch**：抛什么就抛什么（`ContractError` 的 `code`/`detail` 原样保留）。
       * - **不加工**：normalize / charge / 深拷贝都留在 `rph/host.mjs` 的调用点。
       * - **保留实参个数**：用 rest 参数转发，`invoke()` 就是**零**实参调用，
       *   而不是"传了一个 undefined"。（任务卡示例写的是 `(args) => ...`；
       *   这里用 `(...args)` 是同一语义下更严格的一种，测试里有 `arguments.length` 断言。）
       */
      invoke: (...args) => model[method](...args),
      descriptor: descriptor === null ? null : deepCopy(descriptor)
    });
  }

  return bindings;
}

/**
 * 按角色名取绑定。**未知角色名一律拒绝。**
 *
 * 为什么不直接 `bindings[roleId]`：那样拼错一个字母会得到 `undefined`，
 * 然后在**更远的地方**炸成 `Cannot read properties of undefined (reading 'invoke')`——
 * 一个没有 `code`/`detail` 的错误，而且把"拼错了"误报成"编排坏了"。
 *
 * @param {object} bindings `createLegacyBindings` 的产物（或其条目被替换过的新表）
 * @param {string} roleId 四个角色名之一
 * @returns {object} 对应绑定
 */
export function bindingOf(bindings, roleId) {
  if (!isPlainObject(bindings)) fail('bindings');
  if (typeof roleId !== 'string' || !ROLE_SET.has(roleId)) fail('roleId');
  const binding = bindings[roleId];
  // 表里少了某个角色也是错误配置（例如有人手工拼了个三缺一的表）。
  if (!isPlainObject(binding)) fail('bindings');
  if (binding.roleId !== roleId) fail('bindings');
  return binding;
}
