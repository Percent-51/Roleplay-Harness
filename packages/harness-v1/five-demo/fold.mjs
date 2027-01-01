/**
 * five-demo / fold.mjs
 *
 * 记录 → 当前态。**纯函数**：不改记录、不判矛盾、不钳制数值、不猜「应该是多少」。
 *
 * 记录形状（open-facts@1）——每条记录一条：
 *   { entries: [
 *       { op: 'set',   path: string[], value: Json },
 *       { op: 'unset', path: string[] },
 *       { op: 'note',  about?: string[], text?: string }
 *   ] }
 *
 * 语义（计划 §4.3，逐条照做）：
 *   - path 是非空字符串数组；
 *   - 按**完整路径精确比较**，key = JSON.stringify(path)；
 *   - 父路径与子路径**不做隐含树合并**（["a"] 与 ["a","b"] 是两个独立键）；
 *   - set → values.set(key, structuredClone(value))；
 *   - unset → values.delete(key)，**不级联删子路径**；
 *   - note → 只进 notes，**不影响 values**；
 *   - null 是值不是删除；数组整体替换，不合并；
 *   - 同路径按提交顺序后写覆盖，同批内 entries 顺序后写覆盖；
 *   - 用 Map 存键，`__proto__` 不会成为原型写入；
 *   - 数字原样保存，150 就是 150。
 *
 * 未知 op 不猜语义、直接忽略：这是开放格式，不是白名单。
 */

/**
 * @typedef {Object} FoldEntry
 * @property {string} op
 * @property {string[]} [path]
 * @property {unknown} [value]
 */

/**
 * @typedef {Object} FoldState
 * @property {Map<string, unknown>} values
 * @property {FoldEntry[]} notes
 */

/**
 * 路径 → 折叠用的键。路径本身不合法属于**技术错误**（不是世界矛盾），
 * 所以这里抛 TypeError，而不是把它当成「世界说不行」。
 *
 * @param {unknown} path
 * @returns {string}
 */
export function pathKey(path) {
  assertPath(path);
  return JSON.stringify(path);
}

/**
 * @param {unknown} path
 * @returns {asserts path is string[]}
 */
function assertPath(path) {
  if (!Array.isArray(path) || path.length === 0) {
    throw new TypeError('fold: entry.path 必须是非空字符串数组');
  }
  for (const [index, segment] of path.entries()) {
    if (typeof segment !== 'string' || segment.trim() === '') {
      throw new TypeError(`fold: entry.path[${index}] 必须是非空字符串`);
    }
  }
}

/**
 * @template T
 * @param {T} value
 * @returns {T}
 */
function clone(value) {
  return structuredClone(value);
}

/**
 * @returns {FoldState}
 */
export function emptyState() {
  return { values: new Map(), notes: [] };
}

/**
 * 追加一条记录，返回**新**状态（入参不改）。fold 就是一串 foldStep。
 *
 * @param {FoldState} state
 * @param {{entries?: FoldEntry[]}} record
 * @returns {FoldState}
 */
export function foldStep(state, record) {
  if (state === null || typeof state !== 'object' || !(state.values instanceof Map)) {
    throw new TypeError('fold: state 必须是 { values: Map, notes: [] }');
  }
  /** @type {Map<string, unknown>} */
  const values = new Map(state.values);
  /** @type {FoldEntry[]} */
  const notes = Array.isArray(state.notes) ? state.notes.slice() : [];

  if (record === null || typeof record !== 'object') return { values, notes };
  const entries = Array.isArray(record.entries) ? record.entries : [];

  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object') continue;
    if (entry.op === 'set') {
      values.set(pathKey(entry.path), clone(entry.value));
    } else if (entry.op === 'unset') {
      // 只删这一个键：子路径是独立键，不跟着走
      values.delete(pathKey(entry.path));
    } else if (entry.op === 'note') {
      // 附注不进 values，也不能阻止或改写任何已有的值
      notes.push(clone(entry));
    }
    // 其它 op：开放格式里不认识的东西，不猜、不拒、不记
  }

  return { values, notes };
}

/**
 * 把记录折成当前态。
 *
 * @param {Iterable<{entries?: FoldEntry[]}>} records  按提交版本顺序
 * @returns {FoldState}
 */
export function fold(records) {
  if (records === null || typeof records !== 'object' || typeof records[Symbol.iterator] !== 'function') {
    throw new TypeError('fold: records 必须是可迭代的记录序列');
  }
  let state = emptyState();
  for (const record of records) state = foldStep(state, record);
  return state;
}
