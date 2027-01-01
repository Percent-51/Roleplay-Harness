/**
 * Phase 10B-4：档案 → `persona` 投影（**正向白名单**）。
 *
 * ## 为什么叫"白名单"，而不是"排除法"
 *
 * `persona` 只允许**一个**来源字段：`profile.voice`。不是"排除九个已知字段"——
 * 档案里将来新增的任何字段（例如 `futureField`）**默认都不进入** persona；要放进
 * 来必须显式改这个文件。这一点与 `validateFixedProfile` 的职责区分开：
 *
 * - `validateFixedProfile`（`reference/npc-profiles.mjs`）只保证"某些运行时/知识类
 *   字段不会被存进 `profile`"，它**不判断**某个字段算不算"表达"；
 * - 本模块决定"存的字段里哪些允许进演员"——白名单比存储范围窄，且只有一项。
 *
 * 所以投影实际上只有一条路径：
 *
 * ```text
 * profile.voice（string）──(类型/空串校验 → 按分隔符切分 → 上限校验)──▶ persona.blocks[]
 * ```
 *
 * ## 上限（规格 §4.5 契约 4，2026-10-31 冻结）
 *
 * | 项 | 值 |
 * |---|---|
 * | 条目 | 最多 **5** 条 |
 * | 单条 | 最多 **40** 字符 |
 * | 合计 | 最多 **200** 字符 |
 *
 * 计数口径用 `String.length`（UTF-16 码元），**不换算 token**。
 *
 * ## 超限拒绝，绝不截断
 *
 * 不静默切短、不丢尾、不丢条目：超限抛 `rph_persona_overflow`。切不开的
 * （单段超过 40 字符、中间又没有分隔符）也报 overflow，而不是从中间硬切一半。
 *
 * ## 缺失
 *
 * 档案没有 `voice`（或 `profile` 本身缺失）→ 返回 **`undefined`**（不是 `{}`），
 * 由调用方报 `missing:'optional'`，**不阻塞**回合。
 *
 * ## 切分不改变文字
 *
 * 字符串形态的 `voice` 只在**分隔符之后**切开，再贪心拼到 ≤40 字符一块，因此
 * `blocks.join('') === voice` 恒成立：一个字都不增不减。"仅在生气时才提高声音"
 * 这类带条件的约束不会被压成关键词。
 *
 * ## 错误与诊断
 *
 * - `rph_persona_invalid`，`detail` ∈ `profile`（档案不是对象）/ `voice`（非字符串或空串）；
 * - `rph_persona_overflow`，`detail` ∈ `total`（合计 >200）/ `block`（单条 >40）/
 *   `blocks`（条目 >5）；抛出的错误对象另带一个**诊断**属性
 *   `personaReport`（形状同 `act()` 返回值的 `personaReport`），让"注入 / 缺失 /
 *   超限"三态在同一个形状下可区分。它**不参与任何判定**，宿主只认 `code`/`detail`。
 */

import { ContractError } from './validate.mjs';

/** 冻结的预算（规格 §4.5 契约 4）。 */
export const PERSONA_LIMITS = Object.freeze({
  maxBlocks: 5,
  maxBlockChars: 40,
  maxTotalChars: 200
});

/**
 * 句末分隔符：**只在整句边界**切，不在顿号/逗号切。
 *
 * 这样每一条都是一条完整的约束（"说话短促，句末不加叹号。"不会被拆成两半），
 * 而且切完仍然保留分隔符本身，所以 `blocks.join('') === voice`。
 *
 * 逗号、顿号**不切**是有意的：它们是句内停顿，按它们切会把一条带条件的约束
 * （"仅在生气时才提高声音"）打散成碎片，正好是验收第 4 条要防的"只剩关键词"。
 */
const SENTENCE_ENDS = Object.freeze([
  '。', '！', '？', '；', ';', '!', '?', '\n',
  // 英文句号只在后面跟空格或结尾时算句末（避免把 `e.g.` 这类切开）；`blocksOfVoice`
  // 里单独处理，这里先不列。
]);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** 诊断报告（只在超限时随错误对象带出；成功/缺失路径由调用方自己写）。 */
function reportOf({ blocks, chars, overflow }) {
  return {
    injected: false,
    blocks,
    chars,
    missing: null,
    overflow
  };
}

function overflow(detail, { blocks, chars }) {
  const error = new ContractError('rph_persona_overflow', detail);
  // 诊断附加属性：让调用方在"拒绝"路径上也能读到与成功路径同形状的报告。
  // 不参与判定，也不改变 `code`/`detail`。
  error.personaReport = reportOf({ blocks, chars, overflow: detail });
  throw error;
}

function invalid(detail) {
  throw new ContractError('rph_persona_invalid', detail);
}

/**
 * 字符串 → 块。先在**整句边界**切开，再贪心拼到 ≤40 字符。
 *
 * 切分点只有两种：句末标点（`。！？；;\n` 等）与"后面跟空格或串尾"的英文句号。
 * 逗号、顿号、冒号**不切**：它们是句内停顿，按它们切会把一条带条件的约束拆散。
 *
 * @returns {string[] | null} `null` = 存在 >40 字符的单句 → 调用方报 overflow
 */
function blocksOfVoice(text) {
  const segments = [];
  let current = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    current += char;
    const next = text[index + 1];
    const isSentenceEnd = SENTENCE_ENDS.includes(char)
      || (char === '.' && next === undefined)
      || (char === '.' && next === ' ');
    if (isSentenceEnd) {
      segments.push(current);
      current = '';
    }
  }
  if (current.length > 0) segments.push(current);

  const blocks = [];
  let pending = '';
  for (const segment of segments) {
    // 单句自己就超 40 字符：不硬切、不丢字，交给上层拒绝。
    if (segment.length > PERSONA_LIMITS.maxBlockChars) return null;
    if (pending.length > 0 && pending.length + segment.length > PERSONA_LIMITS.maxBlockChars) {
      blocks.push(pending);
      pending = segment;
    } else {
      pending += segment;
    }
  }
  if (pending.length > 0) blocks.push(pending);
  return blocks;
}

/**
 * 把档案投影成 `persona`。
 *
 * **只读 `profile.voice`**——这是白名单的全部内容。返回的 `blocks` 每次都新建，
 * 与入参不共享引用，模型改了它也不会影响作者配置。
 *
 * @param {unknown} profile 固定档案（`world.npcs[id].profile`）或生成档案的 profile
 * @returns {{ blocks: string[] } | undefined}
 */
export function projectPersona(profile) {
  // 档案本身缺失 = 可选缺失，不是错误。
  if (profile === undefined || profile === null) return undefined;
  if (!isPlainObject(profile)) invalid('profile');

  // ⚠️ 唯一的字段读取点：新增任何字段都不许在这里加，除非显式批准。
  const voice = profile.voice;

  // 没有 voice = 可选缺失（`undefined`，**不是** `{}`）。
  if (voice === undefined || voice === null) return undefined;

  // 非字符串（含数组、数字、对象）与空串都算非法——本期的投影只认一段文字。
  if (typeof voice !== 'string' || voice.length === 0) invalid('voice');

  // 先判总量：这样"超过 200 字"的结论与切分方式无关。
  if (voice.length > PERSONA_LIMITS.maxTotalChars) {
    overflow('total', { blocks: 0, chars: voice.length });
  }

  const blocks = blocksOfVoice(voice);
  if (blocks === null) overflow('block', { blocks: 0, chars: voice.length });

  if (blocks.length > PERSONA_LIMITS.maxBlocks) {
    overflow('blocks', { blocks: blocks.length, chars: voice.length });
  }

  return { blocks: [...blocks] };
}
