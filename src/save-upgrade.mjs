import { prepareSaveImport, applyPreparedSave } from './save.mjs';
import { ContractError } from './validate.mjs';

/**
 * 9C-3a：存档**升级计划**（in-memory）。
 *
 * 这一层不写任何文件，只在内存里产出宿主落盘前需要的三样东西：
 * - `backup`：当前进度的深拷贝（升级前先留底）；
 * - `conflictCopy`：冲突/失败时来件的深拷贝（绝不静默丢弃）；
 * - 版本锁：`expectedRevision` 与当前 `run.version` 的乐观比较。
 *
 * 不做文件读写/目录备份/锁文件/租约（宿主负责），不做自动合并/自动重试，
 * 不做创作 revision CAS（9C-3b）。底层复用 `src/save.mjs` 的
 * `prepareSaveImport` / `applyPreparedSave`，不修改通用存档格式。
 */

function clone(value) {
  return structuredClone(value);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * 规范化 revision：`null` 表示“不加锁”；否则必须是正安全整数或规范十进制字符串。
 * 返回 `null` 或规范字符串形式，便于跨类型比较（`3` 与 `'3'` 等价）。
 */
function normalizeRevision(value, detail, code) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 1) throw new ContractError(code, detail);
    return String(value);
  }
  if (typeof value === 'string' && /^[1-9][0-9]*$/.test(value)) return value;
  throw new ContractError(code, detail);
}

/**
 * 当前 state 的提交版本：`run.version` 缺失（含 `null`）按 1，与 `commitAction`、
 * `currentStateVersionOf` 一致；显式写了非法值 → `save_upgrade_options_invalid('currentRevision')`。
 */
function currentRevisionOf(current) {
  const version = current?.run?.version;
  if (version === undefined || version === null) return '1';
  return normalizeRevision(version, 'currentRevision', 'save_upgrade_options_invalid');
}

/**
 * 生成一次升级计划（纯函数：不修改 `current` / `incoming`、不写文件）。
 *
 * 返回 `{ ok, status, candidate, backup, conflictCopy, error }`：
 * - `ok`：`true` 仅当 `status === 'ok'`；
 * - `status`：`'ok'` / `'revision_conflict'` / `'invalid'`；
 * - `candidate`：成功时为 `prepareSaveImport` 的候选，其余为 `null`；
 * - `backup`：**始终**是 `clone(current)`（冲突/失败也要留底）；
 * - `conflictCopy`：冲突/失败时是 `clone(incoming)`，成功时 `null`；
 * - `error`：冲突/失败时的 `ContractError`，成功时 `null`。
 *
 * `current` / `expectedRevision` / `incoming` 结构不可用属于**编程错误**，直接抛
 * `save_upgrade_options_invalid`（不产生半成品计划），与“来件内容不合法”
 * （返回 `status:'invalid'` + 原错误）区分开。
 */
export function prepareSaveUpgrade(current, incoming, {
  expectedRevision = null,
  migrate = null,
  validateCandidate = null
} = {}) {
  if (!isPlainObject(current)) throw new ContractError('save_upgrade_options_invalid', 'current');
  const expected = normalizeRevision(
    expectedRevision, 'expectedRevision', 'save_upgrade_options_invalid'
  );
  const currentRevision = currentRevisionOf(current);

  // 来件必须能深拷贝：连冲突副本都做不出来时不能返回半成品计划。
  let incomingCopy;
  try {
    incomingCopy = clone(incoming);
  } catch {
    throw new ContractError('save_upgrade_options_invalid', 'incoming');
  }
  if (!isPlainObject(incomingCopy)) {
    throw new ContractError('save_upgrade_options_invalid', 'incoming');
  }

  // 备份始终先做：冲突/失败路径都要能交还当前进度。
  let backup;
  try {
    backup = clone(current);
  } catch {
    throw new ContractError('save_upgrade_options_invalid', 'current');
  }

  // 版本锁：乐观检查，不做文件锁/租约；只比 `run.version`，不比 `epoch`/`branchId`。
  if (expected !== null && expected !== currentRevision) {
    return {
      ok: false,
      status: 'revision_conflict',
      candidate: null,
      backup,
      conflictCopy: incomingCopy,
      error: new ContractError('save_revision_conflict', `expected:${expected} current:${currentRevision}`)
    };
  }

  // 用 `incomingCopy` 而不是原始 `incoming`：`conflictCopy` 已经是这份深拷贝，候选也必须
  // 出自同一份快照。否则来件带 getter 时，`clone(incoming)` 与 `prepareSaveImport` 内部的
  // 克隆会各读一次，`candidate` 与 `conflictCopy` 可能来自两个不同的值。
  const prepared = prepareSaveImport(current, incomingCopy, { migrate, validateCandidate });
  if (prepared.ok) {
    return {
      ok: true,
      status: 'ok',
      candidate: prepared.candidate,
      backup,
      conflictCopy: null,
      error: null
    };
  }
  // 失败时原错误原样带出，不重新包装成 save_upgrade_*。
  return {
    ok: false,
    status: 'invalid',
    candidate: null,
    backup,
    conflictCopy: incomingCopy,
    error: prepared.error
  };
}

/**
 * 应用升级计划：只有 `prepared.ok` 时才真正切换，否则原样返回 `current`。
 * 不修改 `prepared`（`applyPreparedSave` 内部全部深拷贝）。
 */
export function applySaveUpgrade(current, prepared) {
  if (!prepared?.ok) return current;
  return applyPreparedSave(current, prepared);
}
