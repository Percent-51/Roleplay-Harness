/**
 * 10B-2：导入损失分类（转换取舍报告）。
 *
 * 一句话：**导入别人的内容时，「成功」不能是一个布尔值。**
 * 逐条说明哪些保留了、哪些改了、哪些丢了、哪些不支持、哪些要作者确认——
 * 以及这份报告本身**没检查什么**。
 *
 * 只做一件事：读 `source` + `mapping`，产出一份**只读**的报告。
 * 明确不做：解析真实卡格式（SillyTavern / eleckoi 都不碰）、文件读写、UI、
 * 自动补救（不补默认值、不改 source）、NLP/模糊匹配。
 *
 * `complete` 不是一个布尔结论，而是三个独立事实的组合（Codex R2 P1-A）：
 * - `reportComplete`：报告是否交代完整（没有待确认，且未检查区域都写了理由）；
 * - `fullyInspected`：是否真的检查完了全部源路径（没有未检查区域，且扫描没失败）；
 * - `hasLosses`：是否存在任何损失（changed / ignored / unsupported / needs_confirmation）。
 * `complete` 只是 `reportComplete` 的兼容别名，**不能**再被当成「无损」。
 *
 * 依赖边界：只 import 相对路径（`./authoring.mjs` 的 `contentHashOf`），
 * 用来判断「这个值是否可安全序列化」——不自己重写一遍 JSON 规范化。
 * 同样的输入永远得到同样的输出（无时间/随机/IO）。
 *
 * 纯函数：不修改 `source` / `mapping`；**永不抛异常**，所有问题进 items / coverage。
 */

import { contentHashOf } from './authoring.mjs';

/** 五种处置。**不能混用**，其中只有 `needs_confirmation` 会让整体 `complete` 变 false。 */
export const DISPOSITIONS = Object.freeze([
  'preserved', 'changed', 'ignored', 'unsupported', 'needs_confirmation'
]);

const DISPOSITION_SET = new Set(DISPOSITIONS);

/** 报告里各类的显示名。 */
const DISPOSITION_LABELS = Object.freeze({
  needs_confirmation: '待确认',
  unsupported: '不支持',
  changed: '改变',
  ignored: '忽略',
  preserved: '保留'
});

/** 报告的章节顺序：最需要处理的排最前面（规格 §11 未定问题 2 的答案）。 */
const REPORT_SECTIONS = Object.freeze([
  'needs_confirmation', 'unsupported', 'changed', 'ignored', 'preserved'
]);

/** 计数块的显示顺序（与规格 §7 的样例一致）。 */
const COUNT_ORDER = Object.freeze([
  'preserved', 'changed', 'ignored', 'unsupported', 'needs_confirmation'
]);

/** 孤儿（源里有、mapping 没声明）的固定说明文案（规格 §4）。 */
const ORPHAN_REASON = '源数据没有对应的映射声明，请确认是否丢弃';

const INVALID_REPORT_TEXT = '导入损失报告生成失败：输入无法安全读取。';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

/** `needs_confirmation` / `unsupported` 是 warning，其余是 info。 */
function severityOf(disposition) {
  return disposition === 'unsupported' || disposition === 'needs_confirmation' ? 'warning' : 'info';
}

/**
 * 解析点分路径 → 段数组。`''` = 整个根，返回 `[]`。
 *
 * - 非字符串 / 空段（`a..b` / `.a` / `a.`）→ `null`；
 * - `*` 段（通配符）不被支持 → `null`（规格 §3.1：简单优先，不支持通配符）。
 *
 * 返回 `null` 表示「这条声明本身不可解析」，调用方按「源中不存在」处理。
 */
export function parseSourcePath(path) {
  try {
    if (typeof path !== 'string') return null;
    if (path === '') return [];
    const segments = path.split('.');
    for (const segment of segments) {
      if (segment.length === 0) return null;
      if (segment === '*') return null;
    }
    return segments;
  } catch {
    return null;
  }
}

/** 段数组 → 点分路径（根为 `''`）。 */
function joinPath(base, segment) {
  return base === '' ? String(segment) : `${base}.${String(segment)}`;
}

/**
 * 渲染一段路径。
 *
 * 普通键沿用点分形式；**键名本身含 `.`** 的段用 `["..."]` 包起来，
 * 这样「字面键 `'a.b'`」渲染成 `["a.b"]`，与「嵌套 `a.b`」渲染成的 `a.b` 可区分。
 * 点分协议无法表达前者，所以渲染形式只是给人看的诊断标签，不参与寻址。
 */
function renderSegment(base, key, literal) {
  if (!literal) return joinPath(base, key);
  const quoted = `[${JSON.stringify(String(key))}]`;
  return base === '' ? quoted : `${base}${quoted}`;
}

/**
 * 按段数组在 `source` 里取值。
 *
 * 只认自有属性（`Object.hasOwn`），因此 `__proto__` / `constructor` 这类键名
 * 不会被当成原型链访问；数组段必须是规范下标且在下标范围内。
 * 任何形状不符都返回 `{ found: false }`，不抛异常。
 */
function resolvePath(source, segments) {
  let cursor = source;
  for (const segment of segments) {
    if (Array.isArray(cursor)) {
      if (!/^(?:0|[1-9][0-9]*)$/.test(segment)) return { found: false };
      const index = Number(segment);
      if (!Number.isSafeInteger(index) || index >= cursor.length) return { found: false };
      if (!Object.hasOwn(cursor, index)) return { found: false };
      cursor = cursor[index];
      continue;
    }
    if (isPlainObject(cursor)) {
      if (!Object.hasOwn(cursor, segment)) return { found: false };
      cursor = cursor[segment];
      continue;
    }
    return { found: false };
  }
  return { found: true, value: cursor };
}

/**
 * 枚举 `source` 的全部叶子路径（规格 §5 的「已检查」= 全部叶子 + mapping 声明的路径）。
 *
 * 叶子的定义：
 * - 基本值（含 `null` / `undefined` 值）是叶子——`null` 是一个明确的「这里什么都没有」；
 * - 函数 / Date / Map 等非普通对象一律当叶子（不递归、不猜测结构）；
 * - 空对象 / 空数组是叶子（一个没人声明的空壳本身就是损失面）；
 * - 环引用：沿当前路径已出现过的对象当作叶子（不再展开），保证一定能终止。
 *
 * 每个叶子都带 `literalDot`：这条路径上是否有**键名本身含 `.`** 的段。
 * 点分路径协议无法区分「字面键 `'a.b'`」与「嵌套 `a.b`」，所以带这个标记的叶子
 * 一律不可无歧义寻址，必须单独报出来（Codex R2 A-F2）。
 *
 * 根对象本身不是叶子：空 `source` 返回空数组（「整个文档是空的」不是一条数据）。
 *
 * @returns {{ leaves: Array<{path: string, literalDot: boolean}>, failed: boolean }}
 *   `failed` 为真表示有一块内容读不出来（getter / Proxy 的 `ownKeys` 抛错），
 *   此时孤儿扫描是**不完整**的，调用方必须把它报成待确认，不能悄悄当成
 *   「读完了、没有别的数据」。
 */
function collectLeafPaths(source) {
  const leaves = [];
  const stack = new Set();
  let failed = false;

  const walk = (value, path, isRoot, literalDot) => {
    let isContainer = false;
    try {
      isContainer = Array.isArray(value) || isPlainObject(value);
    } catch {
      failed = true;
      leaves.push({ path, literalDot });
      return;
    }
    if (!isContainer) {
      leaves.push({ path, literalDot });
      return;
    }
    if (!isRoot && stack.has(value)) {
      // 环引用：沿当前路径已经出现过，不再展开——它本身就是要作者确认的一块。
      leaves.push({ path, literalDot });
      return;
    }

    let keys = null;
    let length = 0;
    try {
      if (Array.isArray(value)) {
        length = value.length;
      } else {
        keys = Object.keys(value);
      }
    } catch {
      // `Object.keys` 抛错（Proxy 的 ownKeys / getOwnPropertyDescriptor）：
      // 这块内容读不出来，必须当成**未知**上报，不能悄悄跳过。
      failed = true;
      leaves.push({ path, literalDot });
      return;
    }

    if (keys && keys.length === 0) {
      if (!isRoot) leaves.push({ path, literalDot });
      return;
    }
    if (!keys && length === 0) {
      if (!isRoot) leaves.push({ path, literalDot });
      return;
    }

    stack.add(value);
    try {
      if (keys) {
        for (const key of keys) {
          // 键名本身含 `.` → 这条路径已经无法用点分协议无歧义表达。
          const childLiteralDot = literalDot || String(key).includes('.');
          const childPath = renderSegment(path, key, String(key).includes('.'));
          let child;
          try {
            child = value[key];
          } catch {
            failed = true;
            leaves.push({ path: childPath, literalDot: childLiteralDot });
            continue;
          }
          walk(child, childPath, false, childLiteralDot);
        }
      } else {
        for (let index = 0; index < length; index += 1) {
          const childPath = renderSegment(path, String(index), false);
          let child;
          try {
            child = value[index];
          } catch {
            failed = true;
            leaves.push({ path: childPath, literalDot });
            continue;
          }
          walk(child, childPath, false, literalDot);
        }
      }
    } finally {
      stack.delete(value);
    }
  };

  try {
    walk(source, '', true, false);
  } catch {
    // 理论上不可达（每一层都自己兜住了），保守按「读不全」处理。
    failed = true;
  }
  return { leaves, failed };
}

/**
 * 一个叶子是否被某条声明覆盖。
 *
 * 覆盖是**前缀**关系，不是字符串相等：
 * - 声明 `a` 覆盖 `a.b.c`（作者把整棵子树当一个单位映射）；
 * - 声明 `a.b.c` **不**覆盖 `a.b`（声明指向更深处，`a.b` 这份值没人认领）。
 *
 * 根声明 `''` 是空前缀，覆盖一切。
 *
 * **键名本身含 `.` 的叶子不走这个判定**（Codex R2 A-F2）：它的点分路径与嵌套路径
 * 可能重名，字符串前缀比对无法证明「声明的就是它」。调用方在这种情况下直接产出
 * 不可歧义寻址的诊断，不做覆盖推断。
 */
function isCovered(leaf, declaredPaths) {
  if (leaf.literalDot) return false;
  const leafPath = leaf.path;
  for (const declared of declaredPaths) {
    if (declared === '') return true;
    if (leafPath === declared) return true;
    if (leafPath.startsWith(`${declared}.`)) return true;
  }
  return false;
}

/**
 * 这个值能不能被 `preserved`？（Codex R2 P2-A）
 *
 * `preserved` 的承诺是「原样搬过去，语义未变」。循环引用、函数、symbol、bigint、
 * 类实例、非枚举属性都**不可能**原样搬进 JSON 世界包——声明成 `preserved` 就是撒谎。
 *
 * 用 9C-3b 的 `contentHashOf` 当判据：它就是这个项目对「可安全序列化的 JSON 值」
 * 的唯一定义。不自己重写一遍规范化（那会变成第二份真相）。
 *
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
function serializableCheck(value) {
  try {
    contentHashOf(value);
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: '该值不可安全序列化（循环引用 / 函数 / symbol / bigint / 类实例 / 非枚举属性之一），不能视为「原样保留」'
    };
  }
}

/** 把 `options.uninspected` 归一成 `[{path, reason}]`，不抛异常、不改入参。 */
function uninspectedOf(options) {
  const opts = isPlainObject(options) ? options : {};
  const raw = opts.uninspected;
  if (!Array.isArray(raw)) return [];
  const normalized = [];
  for (const entry of raw) {
    if (typeof entry === 'string') {
      normalized.push({ path: entry, reason: '' });
      continue;
    }
    if (!isPlainObject(entry)) {
      normalized.push({ path: '', reason: '' });
      continue;
    }
    normalized.push({
      path: typeof entry.path === 'string' ? entry.path : '',
      reason: typeof entry.reason === 'string' ? entry.reason : ''
    });
  }
  return normalized;
}

function countsOf(items) {
  const summary = {
    preserved: 0, changed: 0, ignored: 0, unsupported: 0, needsConfirmation: 0, total: items.length
  };
  for (const item of items) {
    if (item.disposition === 'needs_confirmation') summary.needsConfirmation += 1;
    else if (Object.hasOwn(summary, item.disposition)) summary[item.disposition] += 1;
  }
  return summary;
}

function displayPath(path) {
  return path === '' ? '<root>' : path;
}

/**
 * 生成 §7 的纯文本报告（固定结构 + 必须反映三者事实的结论行）。
 *
 * 结论行**不再**只看一个 `complete`（Codex R2 P1-A）：只有「全部 preserved 且真的检查完了」
 * 才允许出现「无损」。任何形式的损失都必须在结论里点名。
 *
 * @param {{ items, summary, notInspected, inspectedCount, reportComplete, fullyInspected, hasLosses, scanFailed }} input
 */
function buildReportText({
  items, summary, notInspected, inspectedCount, reportComplete, fullyInspected, hasLosses, scanFailed
}) {
  const lines = [];
  lines.push(`导入损失报告（总计 ${summary.total} 条）`);

  const widths = { preserved: 6, changed: 6, ignored: 6, unsupported: 5, needs_confirmation: 5 };
  for (const disposition of COUNT_ORDER) {
    const label = DISPOSITION_LABELS[disposition];
    const count = disposition === 'needs_confirmation' ? summary.needsConfirmation : summary[disposition];
    const padding = ' '.repeat(Math.max(1, widths[disposition] - label.length + 2));
    const marker = disposition === 'needs_confirmation' && count > 0 ? '  ← 必须处理' : '';
    lines.push(`  ${label}${padding}${count}${marker}`);
  }

  for (const disposition of REPORT_SECTIONS) {
    const group = items.filter((item) => item.disposition === disposition);
    if (group.length === 0) continue;
    lines.push('');
    lines.push(`[${DISPOSITION_LABELS[disposition]}]`);
    for (const item of group) {
      const arrow = item.targetPath ? ` → ${item.targetPath}` : '';
      lines.push(`  - ${displayPath(item.sourcePath)}${arrow}：${item.reason}`);
    }
  }

  lines.push('');
  lines.push('覆盖边界：');
  lines.push(`  已检查 ${inspectedCount} 条源路径`);
  if (notInspected.length === 0) {
    lines.push('  未检查 0 条');
  } else {
    const described = notInspected
      .map((entry) => (entry.reason ? `${displayPath(entry.path)}（${entry.reason}）` : displayPath(entry.path)))
      .join('、');
    lines.push(`  未检查 ${notInspected.length} 条：${described}`);
  }

  lines.push('');
  lines.push(`结论：${conclusionOf({ summary, reportComplete, fullyInspected, hasLosses, scanFailed, notInspected })}`);
  return lines.join('\n');
}

/**
 * 结论句。判据顺序：先说损失（最要紧），再说边界，最后才是「无损」。
 *
 * **只有一种情况可以写「无损」**：`hasLosses === false` 且 `fullyInspected === true`。
 * 注意这里同时要求「真的检查完了」——扫描失败或存在未检查区域时，即便每条声明都
 * 是 preserved，也不能说无损，因为**没看过的部分不知道有没有损失**。
 *
 * 另外：只有 `needs_confirmation` 或边界问题才用「不能视为无损导入」这句；
 * 纯 `changed` / `ignored` / `unsupported` 时，损失是**确定的**，说「请作者确认语义边界」
 * 更准确——此时连「无损」这个词都不该出现（Codex R2 A-F1）。
 */
function conclusionOf({ summary, reportComplete, fullyInspected, hasLosses, scanFailed, notInspected = [] }) {
  if (!hasLosses && fullyInspected) return '无损边界内完成。';

  const parts = [];
  if (summary.changed > 0) parts.push(`有 ${summary.changed} 条改变（形态变化，需确认语义）`);
  const notKept = summary.ignored + summary.unsupported;
  if (notKept > 0) parts.push(`有 ${notKept} 条未保留（忽略 ${summary.ignored} / 不支持 ${summary.unsupported}）`);
  if (summary.needsConfirmation > 0) parts.push(`有 ${summary.needsConfirmation} 条待确认`);

  // 边界问题：没检查完的东西不能算作「无损」的一部分。
  const boundary = [];
  if (scanFailed) boundary.push('源文档有一块无法安全读取，检查不完整');
  else if (notInspected.some((entry) => !isNonEmptyString(entry.reason))) {
    boundary.push('有未检查区域且未说明理由');
  } else if (notInspected.length > 0) {
    boundary.push('存在已声明的未检查区域');
  }

  if (parts.length === 0) {
    if (scanFailed) return '源文档有一块无法安全读取，检查不完整，不能视为无损导入。';
    // 没有损失条目、但有未检查区域且没写理由：诚实说法是「不知道」，不是「无损」。
    return `${boundary.join('，') || '检查不完整'}，不能视为无损导入。`;
  }

  if (summary.needsConfirmation > 0 || boundary.length > 0) {
    const boundaryText = boundary.length ? `${boundary.join('，')}，` : '';
    return `${parts.join('；')}，${boundaryText}不能视为无损导入。`;
  }
  // 纯 changed / ignored / unsupported：损失是确定的，不需要「待确认」那种措辞。
  void reportComplete;
  return `${parts.join('；')}，请作者确认这些损失的语义边界。`;
}

/** §6 的非法输入报告：固定形状，`complete: false`。 */
function invalidReport() {
  return {
    coverage: { inspected: [], notInspected: [], complete: false, ambiguousPaths: [] },
    items: [{
      sourcePath: '',
      disposition: 'unsupported',
      targetPath: null,
      reason: '输入无法安全读取',
      severity: 'warning'
    }],
    summary: {
      preserved: 0, changed: 0, ignored: 0, unsupported: 1, needsConfirmation: 0, total: 1
    },
    reportComplete: false,
    fullyInspected: false,
    hasLosses: true,
    // 兼容别名：`complete` === `reportComplete`。
    complete: false,
    reportText: INVALID_REPORT_TEXT
  };
}

/**
 * 对一条 mapping 产出对应的 loss item（规格 §4 的判定顺序，顺序不能乱）。
 *
 * 1. 路径在 `source` 里不存在 → `required` 为真时 `unsupported`，否则 `ignored`；
 * 2. `mapping.disposition` 是 `needs_confirmation` → 该处置（warning）；
 * 3. `mapping.disposition` 是 `unsupported` → 该处置（warning）；
 * 4. 其他 → mapping 声明的处置（info）。
 */
function itemForMapping(record, source, { strictMissing }) {
  const { mapping } = record;
  if (!isPlainObject(mapping)) {
    return {
      sourcePath: '',
      disposition: 'unsupported',
      targetPath: null,
      reason: '映射声明不是普通对象，已跳过这条声明',
      severity: 'warning'
    };
  }

  const rawPath = mapping.sourcePath;
  const segments = parseSourcePath(rawPath);
  const sourcePath = typeof rawPath === 'string' ? rawPath : '';
  const targetPath = isNonEmptyString(mapping.targetPath) ? mapping.targetPath : null;
  const declared = typeof mapping.disposition === 'string' ? mapping.disposition : null;
  const reasonText = isNonEmptyString(mapping.reason) ? mapping.reason : '';

  if (segments === null) {
    // 声明本身不可解析：按「源中不存在」处理，但理由要说清是路径的问题。
    const disposition = mapping.required === true ? 'unsupported' : 'ignored';
    return {
      sourcePath,
      disposition,
      targetPath,
      reason: reasonText || `映射的 sourcePath 无法解析为点分路径，未产生任何导入`,
      severity: severityOf(disposition)
    };
  }

  const resolved = resolvePath(source, segments);
  if (!resolved.found) {
    // §4 步骤 1 优先于一切：源缺失不能因为声明了 needs_confirmation 就变成 needs_confirmation。
    const disposition = mapping.required === true || strictMissing ? 'unsupported' : 'ignored';
    return {
      sourcePath,
      disposition,
      targetPath,
      reason: reasonText || '源中不存在该路径，没有可导入的内容',
      severity: severityOf(disposition)
    };
  }

  if (declared === 'needs_confirmation') {
    return {
      sourcePath,
      disposition: 'needs_confirmation',
      targetPath,
      reason: reasonText || '声明为待确认，需要作者确认后才能视为无损',
      severity: 'warning'
    };
  }
  if (declared === 'unsupported') {
    return {
      sourcePath,
      disposition: 'unsupported',
      targetPath,
      reason: reasonText || '声明为不支持，已丢弃',
      severity: 'warning'
    };
  }
  if (declared === null || !DISPOSITION_SET.has(declared)) {
    // 认不出的处置不能冒充 preserved：宁可要求确认，也不能报「已保留」。
    return {
      sourcePath,
      disposition: 'needs_confirmation',
      targetPath,
      reason: reasonText || `映射声明的 disposition 不可识别（${String(declared)}），请确认这条数据怎么处理`,
      severity: 'warning'
    };
  }
  if (declared === 'preserved') {
    // Codex R2 P2-A：`preserved` 的承诺是「原样搬过去」，所以必须先证明这个值
    // 真的能原样搬进 JSON 世界包。循环引用 / 函数 / symbol / bigint / 类实例都不行。
    const check = serializableCheck(resolved.value);
    if (!check.ok) {
      return {
        sourcePath,
        disposition: 'unsupported',
        targetPath,
        reason: reasonText ? `${reasonText}（但${check.reason}）` : check.reason,
        severity: 'warning'
      };
    }
  }
  return {
    sourcePath,
    disposition: declared,
    targetPath,
    reason: reasonText || `按映射声明处理为「${DISPOSITION_LABELS[declared]}」`,
    severity: 'info'
  };
}

function assemble(source, mapping, options) {
  const opts = isPlainObject(options) ? options : {};
  const strictMissing = opts.strictMissing === true;

  // --- 1. 逐条 mapping 产出 item（判定顺序见 itemForMapping） ---
  const items = [];
  const declaredPaths = [];
  const declaredKeys = new Set();
  for (const [index, entry] of mapping.entries()) {
    let item;
    try {
      item = itemForMapping({ index, mapping: entry }, source, { strictMissing });
    } catch {
      item = {
        sourcePath: '',
        disposition: 'unsupported',
        targetPath: null,
        reason: `第 ${index + 1} 条映射声明无法读取，已跳过`,
        severity: 'warning'
      };
    }
    items.push(item);
    const segments = isPlainObject(entry) ? parseSourcePath(entry.sourcePath) : null;
    if (segments === null) continue;
    const path = segments.join('.');
    if (declaredKeys.has(path)) continue;
    declaredKeys.add(path);
    declaredPaths.push(path);
  }

  // --- 2. 孤儿扫描：source 的每条叶子都必须有声明，否则就是潜在的静默丢弃 ---
  let leaves = [];
  let scanFailed = false;
  try {
    const scan = collectLeafPaths(source);
    leaves = scan.leaves;
    scanFailed = scan.failed;
  } catch {
    scanFailed = true;
    leaves = [];
  }
  if (scanFailed) {
    // 读不全的源不能报「完整」：把「有一块没读到」本身变成一条待确认。
    items.push({
      sourcePath: '',
      disposition: 'needs_confirmation',
      targetPath: null,
      reason: '源文档有一块内容无法安全读取（getter/Proxy 抛错），孤儿扫描不完整，请确认是否还有未声明的数据',
      severity: 'warning'
    });
  }

  // 点号键诊断（Codex R2 A-F2）：键名本身含 `.` 的路径无法用点分协议无歧义寻址。
  // 不猜作者指的是哪一个——直接报出来，让它变成待确认。
  const ambiguousPaths = [];
  for (const leaf of leaves) {
    if (!leaf.literalDot) continue;
    if (ambiguousPaths.includes(leaf.path)) continue;
    ambiguousPaths.push(leaf.path);
    items.push({
      sourcePath: leaf.path,
      disposition: 'needs_confirmation',
      targetPath: null,
      reason: '该路径含有点号键名，无法用点分路径无歧义寻址（与嵌套同名路径可能撞车），请确认这条数据指的是哪一个',
      severity: 'warning'
    });
  }

  for (const leaf of leaves) {
    // 根读不出来时已经由上面那条合成条目覆盖，不再重复一条同路径的孤儿。
    if (scanFailed && leaf.path === '') continue;
    // 含点号键名的叶子已经由点号键诊断覆盖，不再重复报一条孤儿。
    if (leaf.literalDot) continue;
    if (isCovered(leaf, declaredPaths)) continue;
    items.push({
      sourcePath: leaf.path,
      disposition: 'needs_confirmation',
      targetPath: null,
      reason: ORPHAN_REASON,
      severity: 'warning'
    });
  }

  // --- 3. coverage：已检查 = 全部叶子 + 声明路径；未检查由调用方声明 ---
  const inspected = [];
  const inspectedKeys = new Set();
  for (const leaf of leaves) {
    if (inspectedKeys.has(leaf.path)) continue;
    inspectedKeys.add(leaf.path);
    inspected.push(leaf.path);
  }
  for (const path of declaredPaths) {
    if (inspectedKeys.has(path)) continue;
    inspectedKeys.add(path);
    inspected.push(path);
  }
  const notInspected = uninspectedOf(options);
  // 「报告交代完整」：没有待确认，且每条未检查区域都写了理由。
  const reportComplete = notInspected.every((entry) => isNonEmptyString(entry.reason))
    && !items.some((item) => item.disposition === 'needs_confirmation');
  // 「真的检查完了」：没有未检查区域，且扫描本身没失败。
  const fullyInspected = notInspected.length === 0 && !scanFailed;

  const summary = countsOf(items);
  // 「有损失」：除了 preserved，任何处置都是损失（含 changed —— 形态变了）。
  const hasLosses = summary.changed > 0
    || summary.ignored > 0
    || summary.unsupported > 0
    || summary.needsConfirmation > 0;

  return {
    coverage: {
      inspected,
      notInspected,
      // 兼容字段：与 `reportComplete` 同义（历史语义就是「报告完整性」）。
      complete: reportComplete,
      ambiguousPaths
    },
    items,
    summary,
    reportComplete,
    fullyInspected,
    hasLosses,
    // 兼容别名：`complete` === `reportComplete`，**不再**代表「无损」。
    complete: reportComplete,
    reportText: buildReportText({
      items,
      summary,
      notInspected,
      inspectedCount: inspected.length,
      reportComplete,
      fullyInspected,
      hasLosses,
      scanFailed
    })
  };
}

/**
 * 生成导入损失报告。**永不抛异常**：任何输入问题都变成报告里的条目。
 *
 * 返回里的三个布尔字段互相独立（Codex R2 P1-A）：
 * - `reportComplete`：报告是否交代完整（没有待确认 + 未检查区域都有理由）；
 * - `fullyInspected`：是否真的检查完全部源路径；
 * - `hasLosses`：是否存在任何损失（changed / ignored / unsupported / needs_confirmation）。
 * `complete` 保留为 `reportComplete` 的兼容别名。
 *
 * @param {unknown} source 要导入的源文档（普通对象；其余形状 → 非法输入报告）
 * @param {unknown} mapping 映射声明数组（不是数组 → 非法输入报告）
 * @param {{ strictMissing?: boolean, uninspected?: Array<{path: string, reason: string}> }} [options]
 * @returns {{
 *   coverage: { inspected: string[], notInspected: Array<{path: string, reason: string}>, complete: boolean, ambiguousPaths: string[] },
 *   items: Array<{ sourcePath: string, disposition: string, targetPath: string|null, reason: string, severity: 'info'|'warning' }>,
 *   summary: { preserved: number, changed: number, ignored: number, unsupported: number, needsConfirmation: number, total: number },
 *   reportComplete: boolean,
 *   fullyInspected: boolean,
 *   hasLosses: boolean,
 *   complete: boolean,
 *   reportText: string
 * }}
 */
export function classifyImportLoss(source, mapping, options = {}) {
  try {
    if (!isPlainObject(source)) return invalidReport();
    if (!Array.isArray(mapping)) return invalidReport();
    return assemble(source, mapping, options);
  } catch {
    // 兜底：分类器自身出 bug 也不能把异常抛给调用方。
    return invalidReport();
  }
}
