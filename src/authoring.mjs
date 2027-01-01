import { createHash } from 'node:crypto';

import { ContractError } from './validate.mjs';

/**
 * 9C-3b：创作 revision CAS（纯函数）。
 *
 * 只做三件事：
 * - `contentHashOf`：把内容规范化成**确定性 JSON** 再取 SHA-256（`sha256:<64 hex>`）；
 * - `assertAuthoringBase`：核对「作者看到的基线」是否仍是当前记录；
 * - `prepareAuthoringRevision`：基线通过后产出**新记录**（`revision + 1`）。
 *
 * 明确不做：patch 应用 / 预览 / 差异 / 作者权限 / 内容校验器 / 文件 I/O / 版本锁 /
 * 自动合并 / manifest 与内容摘要的自动比对。也不 import 引擎、存档、Profile loader，
 * 不读文件、时间或随机源——同样的输入永远得到同样的输出。
 */

/** `sha256:` + 64 位小写十六进制（与 `src/extension-manifest.mjs` 的 `CONTENT_HASH_PATTERN` 同形）。 */
const CONTENT_HASH_PATTERN = /^sha256:[a-f0-9]{64}$/;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function fail(code, detail) {
  throw new ContractError(code, detail);
}

/**
 * 同时校验并序列化：只接受 JSON 值，产出**规范 JSON**（对象键升序、数组保序、无空白）。
 *
 * 一次遍历同时做校验和拼串，避免「校验看到的」与「哈希算的」不是同一份值。
 * - 中间**不做任何对象写入**，全部拼字符串，因此 `__proto__` 作为普通自有键是安全的
 *   （它只会出现在输出文本里，不会被赋给任何对象）；
 * - 非法 → `authoring_content_invalid('content')`。
 */
function canonicalJson(value, path = 'content', stack = new Set()) {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'string') return JSON.stringify(value);
  if (type === 'number') {
    // `NaN` / `±Infinity` 不是 JSON 值；`JSON.stringify` 会把它们悄悄变成 `null`。
    if (!Number.isFinite(value)) fail('authoring_content_invalid', 'content');
    return JSON.stringify(value);
  }
  // undefined / function / symbol / bigint 都不是 JSON 值。
  if (type !== 'object') fail('authoring_content_invalid', 'content');
  if (stack.has(value)) fail('authoring_content_invalid', 'content');

  stack.add(value);
  try {
    if (Array.isArray(value)) {
      // 数组：除 `length` 外只允许规范索引，且不能有空位/非枚举/额外字符串键/symbol key。
      for (const key of Reflect.ownKeys(value)) {
        if (typeof key === 'symbol') fail('authoring_content_invalid', 'content');
        if (key === 'length') continue;
        if (!/^(?:0|[1-9][0-9]*)$/.test(key)) fail('authoring_content_invalid', 'content');
        const index = Number(key);
        if (!Number.isSafeInteger(index) || index >= value.length) {
          fail('authoring_content_invalid', 'content');
        }
        if (!Object.getOwnPropertyDescriptor(value, key)?.enumerable) {
          fail('authoring_content_invalid', 'content');
        }
      }
      const items = [];
      for (let i = 0; i < value.length; i += 1) {
        if (!Object.hasOwn(value, i)) fail('authoring_content_invalid', 'content');
        items.push(canonicalJson(value[i], `${path}[${i}]`, stack));
      }
      return `[${items.join(',')}]`;
    }

    if (!isPlainObject(value)) fail('authoring_content_invalid', 'content');
    if (Object.getOwnPropertySymbols(value).length) fail('authoring_content_invalid', 'content');
    const keys = Object.keys(value);
    // 非枚举自有属性不进 JSON，会让「校验通过的内容」与「存档里的内容」不一致。
    if (Reflect.ownKeys(value).length !== keys.length) {
      fail('authoring_content_invalid', 'content');
    }
    for (const key of keys) {
      if (!Object.getOwnPropertyDescriptor(value, key)?.enumerable) {
        fail('authoring_content_invalid', 'content');
      }
    }
    // 键按字符串升序（默认 `sort`，UTF-16 码元序）；`__proto__` 只是普通键名。
    keys.sort();
    const parts = [];
    for (const key of keys) {
      parts.push(`${JSON.stringify(key)}:${canonicalJson(value[key], `${path}.${key}`, stack)}`);
    }
    return `{${parts.join(',')}}`;
  } finally {
    stack.delete(value);
  }
}

/**
 * 规范 JSON 的 SHA-256（`sha256:<64 hex>`）。抽取出来是为了让
 * `contentHashOf` 与 `prepareAuthoringRevision` 共用同一条“摘要 = 哈希这份 canonical”的定义。
 */
function sha256OfCanonical(canonical) {
  return `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;
}

/**
 * 内容的确定性摘要：规范 JSON 的 SHA-256，返回 `sha256:<64 hex>`。
 *
 * 同一内容（键顺序不同）→ 同一 hash；数组顺序不同 → 不同 hash。
 * 非 JSON 值（含循环引用、类实例、`NaN`/`Infinity`、symbol key、非枚举属性）→
 * `authoring_content_invalid('content')`。
 */
export function contentHashOf(value) {
  return sha256OfCanonical(canonicalJson(value));
}

function positiveSafeIntegerOf(value, detail, code) {
  if (!Number.isSafeInteger(value) || value < 1) fail(code, detail);
  return value;
}

/**
 * 校验作者侧记录：`{ revision, contentHash, data? }`。
 *
 * - 非普通对象 → `authoring_state_invalid('current')`；
 * - `revision` 非正安全整数 → `authoring_state_invalid('revision')`；
 * - `contentHash` 不是 `sha256:<64 hex>` → `authoring_state_invalid('contentHash')`；
 * - `data` 存在时重新摘要，与 `contentHash` 不一致 → `content_hash_mismatch('current')`。
 *
 * `current.data` 只读**一次**（先落本地变量）：它是 getter 时，多次读取可能给出不同
 * 内容，那样“校验的 data”与“摘要的 data”就不是同一个值了。
 *
 * 返回规范化后的记录视图（只读用，不写回）。
 */
function authoringStateOf(current) {
  if (!isPlainObject(current)) fail('authoring_state_invalid', 'current');
  const revision = positiveSafeIntegerOf(current.revision, 'revision', 'authoring_state_invalid');
  const contentHash = current.contentHash;
  if (typeof contentHash !== 'string' || !CONTENT_HASH_PATTERN.test(contentHash)) {
    fail('authoring_state_invalid', 'contentHash');
  }
  // `data` 可选：作者工具可能只持有 revision/hash，不持有全文。**只读一次**。
  const data = current.data;
  if (data !== undefined && data !== null) {
    let recomputed;
    try {
      recomputed = contentHashOf(data);
    } catch (error) {
      // `data` 本身不是合法 JSON 内容 → 同样是「记录不可用」，不是请求问题。
      if (error instanceof ContractError) fail('authoring_state_invalid', 'data');
      throw error;
    }
    if (recomputed !== contentHash) fail('content_hash_mismatch', 'current');
  }
  return { revision, contentHash };
}

/**
 * 把已校验的记录视图与调用方的基线参数比对。
 *
 * 单独抽出来的目的：`assertAuthoringBase` 与 `prepareAuthoringRevision` 共用**同一次**
 * `authoringStateOf`，后者不再为了取 `revision`/`contentHash` 再读一遍 `current`。
 */
function assertBaseMatches(state, { baseRevision, baseContentHash }) {
  // 先校验请求形状，再比对：缺参数是调用方 bug，不是冲突。
  positiveSafeIntegerOf(baseRevision, 'baseRevision', 'authoring_request_invalid');
  if (typeof baseContentHash !== 'string' || !CONTENT_HASH_PATTERN.test(baseContentHash)) {
    fail('authoring_request_invalid', 'baseContentHash');
  }
  if (baseRevision !== state.revision) fail('authoring_revision_conflict', 'revision');
  if (baseContentHash !== state.contentHash) fail('authoring_revision_conflict', 'contentHash');
}

/**
 * 核对基线：`baseRevision` / `baseContentHash` 是否仍是当前记录。
 *
 * 通过返回 `true`；只读，不修改 `current`。
 * - base 参数缺失/类型非法 → `authoring_request_invalid(<字段名>)`；
 * - 与当前记录不一致 → `authoring_revision_conflict('revision' | 'contentHash')`；
 * - 当前记录本身不可用 → `authoring_state_invalid(...)` / `content_hash_mismatch('current')`。
 */
export function assertAuthoringBase(current, { baseRevision, baseContentHash } = {}) {
  assertBaseMatches(authoringStateOf(current), { baseRevision, baseContentHash });
  return true;
}

/**
 * 产出一个新修订记录（纯函数）。
 *
 * ```js
 * { revision: current.revision + 1, contentHash: sha256(canonical),
 *   data: JSON.parse(canonical), basedOn: { revision, contentHash } }
 * ```
 *
 * - 先校验记录并核对基线（冲突/记录非法会先抛）；**`current` 只走一次 `authoringStateOf`**，
 *   因此 `current.data` 是 getter 时也只读一次，`basedOn` 与摘要校验用的是同一份读数；
 * - `next` 缺失 → `authoring_request_invalid('next')`；
 * - **`next` 只遍历一次**：`canonicalJson(next)` 递归读取（getter 也只在这一次读），同时完成
 *   JSON 形状校验；随后 `data = JSON.parse(canonical)`、`contentHash = sha256(canonical)`，
 *   两者都出自**同一份 canonical**，不再重新遍历 `next`，也不做有损克隆；
 * - `next` 不可规范化（getter 抛错、非 JSON 值、非枚举/symbol/类实例/数组额外键、循环等）
 *   → `authoring_content_invalid('content')`；`JSON.parse(canonical)` 失败同样如此；
 * - `revision + 1` 必须仍是安全整数，否则 `authoring_state_invalid('revision')`；
 * - 不修改 `current` / `next`；不应用 patch、不生成预览/差异、不检查权限。
 */
export function prepareAuthoringRevision(current, { baseRevision, baseContentHash, next } = {}) {
  // 记录只读一次：`authoringStateOf` 同时完成 data 摘要校验与 revision/contentHash 提取，
  // 再拿这份视图去比对基线。这样 `basedOn` 与 `current.data` 的哈希校验必然同源。
  const state = authoringStateOf(current);
  assertBaseMatches(state, { baseRevision, baseContentHash });
  if (next === undefined) fail('authoring_request_invalid', 'next');
  // 规范 JSON 是唯一真源：一次遍历同时完成校验与序列化（getter 也只在这一步被读取）。
  // 之后 `data` 与 `contentHash` 都从这份字符串派生，不会出现「校验过的值」与「写入的值」不同。
  let canonical;
  try {
    canonical = canonicalJson(next);
  } catch (error) {
    // getter 抛错也归到内容不可用（不是调用方参数错）。
    if (error instanceof ContractError) fail('authoring_content_invalid', 'content');
    fail('authoring_content_invalid', 'content');
  }
  let data;
  try {
    // 规范 JSON 能 round-trip：对象键已排序、数组保序、`-0` 等按 JSON 语义规范化。
    data = JSON.parse(canonical);
  } catch {
    // 理论上不可达（canonical 是自产字符串），保守归到同一错误码。
    fail('authoring_content_invalid', 'content');
  }
  const nextHash = sha256OfCanonical(canonical);
  const newRevision = state.revision + 1;
  if (!Number.isSafeInteger(newRevision)) fail('authoring_state_invalid', 'revision');
  return {
    revision: newRevision,
    contentHash: nextHash,
    // `data` 是 `canonical` 解析出的普通 JSON 快照，与调用方的 `next` 不共享任何引用。
    data,
    basedOn: { revision: state.revision, contentHash: state.contentHash }
  };
}
