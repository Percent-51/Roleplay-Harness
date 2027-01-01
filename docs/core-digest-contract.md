# 核心清单与摘要合同（`wrc-core-digest@1`）

日期：2026-11-04。状态：**A/B 共用规范**；实现为 `harness-v1/core-seal.mjs`（只读消费，B 不得修改）。本文件先于实现冻结，用于消除"同一核心、两套摘要"的历史分歧。

## 1. 目的

同一份工作区字节只能有一个核心身份。历史上 A 的两个 helper 与 B 的脚本分别用"内层带 `sha256:` 前缀"和"内层裸 hex"两种序列化，导致同一核心算出两个不同摘要（例如同一 22 文件核心：canonical `sha256:1e43cfac…0fa46` vs 裸 hex `sha256:a8111a97…e801b`）。本规范只保留一种表示；另一种仅作为历史封存保留，不参与任何新验收。

## 2. 算法：`wrc-core-digest@1`

给定仓库根 `<repoRoot>`：

1. **枚举范围**：递归遍历 `<repoRoot>/harness-v1/`，只收集普通文件（`Dirent.isFile()`），扩展名为 `.mjs` 或 `.json`。不跟随文件链接或目录链接（`Dirent.isDirectory()`/`isFile()` 对链接均为 false，天然跳过）；不读 `node_modules`/`.git` 之外的特殊处理——这一层没有目录白名单，凡是普通 `.mjs/.json` 都算核心。
2. **路径表示**：仓库相对路径，分隔符统一为 `/`，不含前导 `./`。
3. **排序**：对路径字符串调用 JavaScript 默认 `.sort()`（按 UTF-16 码元的字典序），路径唯一。
4. **逐文件 hash**：`"sha256:" + lowercaseHex(SHA256(rawFileBytes))`。**内层必须带 `sha256:` 前缀。**
5. **清单**：`files = [[path, hash], ...]`，按第 3 步的顺序。
6. **摘要**：`coreDigest = "sha256:" + lowercaseHex(SHA256(UTF8(JSON.stringify(files))))`。序列化**无缩进、无 BOM、无尾换行**。
7. **不得规范化**：文件字节、换行（CRLF/LF）、Unicode 编码形式一律按原字节计算；不做大小写折叠、不做 NFC 归一。

## 3. 封存形状：`wrc-core-seal@1`

```ts
type CoreSeal = {
  contract: 'wrc-core-seal@1';
  coreDigest: string;            // 第 2 节第 6 步
  files: [string, string][];     // 第 2 节第 5 步，内层带前缀
};
```

`files` 与 `coreDigest` 必须互相可重算：对 `files` 重新执行第 6 步必须得到同一 `coreDigest`。

**owned/protected 清单不是 seal。** 它们形如 `[{ path, sha256: "<裸 hex>" }]`，字段名是 `sha256` 且这是另一种表示（只用于"当前字节与原字节副本逐个比较"），不是 `seal.files`，不需要也不应该机械改写成带前缀形式。

## 4. 共享实现

```js
// harness-v1/core-seal.mjs
captureCore(repoRoot)            // -> { contract, algorithm, root, files, coreDigest }
validateCoreSeal(seal, current)  // -> canonical { contract, algorithm, files, coreDigest }
```

### 4.1 `captureCore(repoRoot)`

- 返回 `{ contract: 'wrc-core-seal@1', algorithm: 'wrc-core-digest@1', root, files, coreDigest }`；
- 只读文件，不写任何东西，不生成包，不提交；
- 路径解析失败/根不存在：抛 `CORE_SEAL_INVALID`（带 `cause`）。

### 4.2 `validateCoreSeal(seal, current)`

`current` 必须是 `captureCore(repoRoot)` 的结果。

校验顺序（任一步失败即抛错，不吞错、不修正）：

| 步骤 | 失败码 |
|---|---|
| `seal` 是对象、`contract === 'wrc-core-seal@1'`、`coreDigest` 是字符串、`files` 是数组 | `CORE_SEAL_INVALID` |
| 每个条目是长度 2 的数组、`path` 是非空字符串、正斜杠、相对路径（不以 `/` 开头、无盘符、无 `\`、无 `..`/`.` 段） | `CORE_SEAL_INVALID` |
| 内层 hash 匹配 `^sha256:[0-9a-f]{64}$`（**必须带前缀、必须小写**） | `CORE_SEAL_INVALID` |
| 路径唯一 | `CORE_SEAL_INVALID` |
| 路径顺序等于自身 `.sort()` 的结果（未排序/自定顺序拒绝） | `CORE_SEAL_INVALID` |
| 用 `files` 重算摘要等于 `seal.coreDigest`（清单与摘要自洽） | `CORE_SEAL_INVALID` |
| `seal.coreDigest === current.coreDigest` 且 `files` 与 `current.files` 逐项相等 | `CORE_SEAL_MISMATCH` |

- 成功返回 canonical 数据（新对象，不与入参共享可变引用）。
- `CORE_SEAL_INVALID`：格式不合法或自相矛盾；`CORE_SEAL_MISMATCH`：格式合法但不是当前核心。
- 明确的**禁止**：自动剥前缀、自动排序后再比、接受大写 hash、把裸 hex seal 当作 canonical 兼容输入。旧裸 hex seal 只读保留为历史，不在新验收路径。

## 5. 消费方

| 消费方 | 用法 |
|---|---|
| `tests/harness-v1/fixtures/v3-03/support.mjs` | `coreDigest()` 薄包装 `captureCore`，保持旧返回形状 `{digest, list}`；不改旧场景语义 |
| `tests/harness-v1/fixtures/v3-05-bridge-core/support.mjs` | 同上 |
| A 的封存/诊断脚本（`seal.mjs`/`verify-seal.mjs`/`fixtures/v3-06-core-seal/verify.mjs`） | 生成/校验 canonical seal |
| B 的依赖汇合 | 只读调用 `captureCore`/`validateCoreSeal`；用自己的 seal 字符串与新 seal 完全一致才算汇合 |

## 6. 版本与迁移

- 算法标识 `wrc-core-digest@1`；任何枚举范围/排序/序列化变化必须发布新标识，不得静默改语义。
- 已有的 `wrc-core-seal@1` 历史封存保持原字节；本规范生效后新出的 seal 一律 canonical。
- 旧裸 hex 摘要（如 `sha256:a8111a97…`、`sha256:9e8d2fbf…`）只作为历史记录出现在旧报告里；下游不得据此判断当前资格，需要时重新捕获。

## 7. 非目标

- 不是包 digest、不是 trust 校验、不是执行快照 digest；不替代 `packageDigest`/`executionProfileDigest`。
- 不提供"忽略某些文件"的开关；不提供多根合并；不提供签名（只做完整性对比）。
- 不把"文件数相同"当成相等；路径、hash、顺序、摘要四者都要一致。
