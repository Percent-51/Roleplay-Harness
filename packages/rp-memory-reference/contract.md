# rp-memory-reference 接口合同（MEM-E1.read → MEM-E2.recap → MEM-E3.knowledge → MEM-E4.persist → MEM-E5.materials）

日期：2026-11-05。
状态：**离线候选模块的接口规格与自测依据**，不是已接入正式 runtime 的能力，不是完整记忆系统，不是新决策。
局部标签：`MEM-E1.read`、`MEM-E2.recap`、`MEM-E3.knowledge`、`MEM-E4.persist`、`MEM-E5.materials` 仅用于本波交付识别，不新增或重定义 V3 正式契约编号，不授予 V3-12、AG.engineering 或完整记忆系统资格。

## 0.1 E2 修订摘要

本版在 E1 的基础上做三处精确边界修订，并新增可弃 recap 缓存模块（详见 `analysis/harness-v3-delivery/memory-wave2/contract.md`）：

- **R1 隐藏来源不可探知**：角色 `read` 先判断观察者是否有该 sourceId 的读取资格，再检查修订。无权来源与不存在来源统一 `not-available`，任意猜修订不产生差异；有权来源的陈旧修订仍显式 `memory_reference_revision_mismatch`。构造期悬空/冲突诊断保留。
- **R2 缺失不是空**：`relations` 对象及其 `observations/tellings/beliefs` 三数组必须显式提供；显式 `[]` 合法，缺失/`undefined` 报具体 `memory_input_invalid`，不再默认空数组。
- **R3 角色材料不含全库指纹**：角色 `search/read/candidates` 的 trace、候选标识改用只依赖已授权来源/观察者/政策的 `viewId`；全库 `scopeHash` 只保留在 `reader.scope`、句柄和 `overview()` 等控制面/维护者入口。
- **E2-2 可弃 recap 缓存**：`recap-cache.mjs` 绑定实例/分支/观察者/政策/生成策略与依赖来源；复用前由当前 reader 逐项核验，失效原因显式；迟到结果按真实头身份拒绝，不覆盖新头；作废/失败不回滚原文。

## 0.2 E3 修订摘要

本版在 E2 的基础上修两处合同漏绑（详见 `analysis/harness-v3-delivery/memory-wave3/contract.md`）：

- **R4 知情身份进入依赖**：recap 依赖从 `{sourceRef, contentHash}` 升级为同时记录当前 reader 实际返回的角色可见 `knowledge`（observed/told/believed 及其 ID、teller、basis、evidence）与 `knowledgeHash`；记录 schema 升为 `rp-memory-recap-cache-0.2`。来源字节不变但“相信”被撤销/替换时，`verifyRecap` 返回 `knowledge-changed`，不返回旧正文。旧 0.1 记录明确 `recap_record_needs_rebuild`，不用当前关系补齐。
- **R5 协调头绑定观察者与代际**：头包含 `generation + observerId + scopeHash`；每次 `advance` 递增 generation；`begin` 捕获，`complete` 同时比较 generation/observerId/scopeHash，任一不符即 `stale-head`，不写缓存、不贴新 handle。覆盖同 reader yi→jia 与 A→B→A。
- **viewId 知识化**：`viewId` 纳入各获准来源的角色可见 knowledge；撤销信念/替换告知者/改变依据会改变 viewId 与 candidateId；无权来源变化仍不影响。

## 0.3 E4 修订摘要

本版只新增最小单记录文件边界（详见 `analysis/harness-v3-delivery/memory-wave4/contract.md`）：

- **`recap-file.mjs`**：`writeRecapFile(filePath, record)` 使用 create-exclusive 只写一个新文件，不覆盖/不删除旧记录；`readRecapFile(filePath, {reader, handle, strategyVersion})` 只读文件，复用 `deserializeRecapRecord` + `verifyRecap` 用当前 reader/handle/strategy 重新核验。valid 才返回摘要；invalid 只返回原因，不返回旧正文/旧依赖。
- 文件只含派生 recap JSON，不含原始 sources/relations；父目录由调用方准备，不扫描目录、不做通用导入、不建 Store/数据库/锁/后台服务。
- 缺文件、坏 JSON、旧 schema、普通 I/O 错误均明确失败；读取不改写文件。
- E1 CLI 的知识化 viewId 旧文案已纠正并实际跑一次；隐藏来源变化仍不影响角色 view。

## 0.4 E5 修订摘要

本版新增当次材料候选适配层（详见 `analysis/harness-v3-delivery/memory-wave5/contract.md`）：

- **`material-candidates.mjs`**：`buildMaterialCandidates({reader, handle, query, limit, strategyVersion, recaps})` 只调用 `reader.candidates` 取受限原文候选，并对调用方显式提供的每条 recap 当次调用 `verifyRecap`。valid recap 进入 role；invalid 只进 maintainer-only diagnostics。
- 返回 `{role, diagnostics}`；role 不含被拒旧正文、隐藏 sourceRef、维护者 overview 或全库 `scopeHash`；diagnostics 标 `maintainer-only`，不得喂角色。
- 原文候选保留 `candidateId/sourceRef/text/knowledge/score/basis` 并加 `kind/sourceType`；recap 候选保留 `authority:recap`/`synthetic`/依赖知情类型/正文/调用方显式有限 score，candidateId 绑定正文/依赖/view/strategy，不以 recapId 单独标识。
- 不建预算器、排序新政策、prompt 装配、自动提醒/履约、模型或世界提交。候选存在不等于模型收到，也不证明摘要语义正确。

## 0. 一句话

**同一份已提交历史，乙能查到“我亲眼看见”，丙只能查到“乙告诉我”，且每条可见信息都能回到获准读取的原文；摘要漏了细节，也不能让细节永久消失。**

本模块只消费受信宿主已经判定并给出的只读凭据，派生角色可见的原文检索与来源视图。它不制造事实、不写入世界、不调用模型、不读宿主会话文件、不装配 prompt。

## 1. 复用核查：现有能力、可复用部分、不匹配处、最小补充

本波先核对了下列实现（只读，未修改）。哈希为编卡时实际值。

| 现有实现 | 可复用部分 | 不匹配处（为何不直接调用） | 本模块的最小补充 |
|---|---|---|---|
| `src/context-epoch.mjs` `buildFactRecords` / `createEpochSummary`（`a035b333…`） | 纯投影、白名单字段、`clock` 排序、确定性 hash | 输入是引擎 `state.run.events`；**不按观察者过滤**；无原文正文与修订身份；fact 只保留 `actionType@placeId` | 独立的 `sources` 原文单元 + `sourceRef{instanceId,branchId,sourceId,revision}` + 观察者关系过滤 |
| `src/context-state.mjs` `ctxHistory`（`52399b4b…`） | `witnessIds` 过滤、最近 N 条、`clock` 排序 | 绑定 `state.run.events` 与 `envelope.actorId`；只有亲见，没有告知/信念/原文回查；`witnessIds` 不是完整告知链协议 | 显式 `observations/tellings/beliefs` 三类关系，各自保留类型与证据 |
| `src/context-disclosure.mjs` `decideDisclosure`（`b6051eca…`，按 9D-2a） | `observation > told > rumor > inference > assumption` 的来源强弱口径；`subject+predicate` 双坐标避免过度披露 | 输入是候选的 `knowledgeClass/rating` 与 `state.run.beliefs`，输出是 `allowed/precision/reason`；本模块的授权单位是原文单元与观察者关系，硬套会要求把关系改写成它不认识的 belief 形状 | 只借用“二手不得抬成亲见、相信不自动成立”的语义；授权判断直接基于显式关系，不引入 `knowledgeClass` 评级体系 |
| `src/context-tools.mjs` `createContextIndex` / `ctxSearch` / `ctxRead`（`84424c34…`） | 确定性关键词命中、`score` 降序 + `id` 升序、检索与读取分离、二手投影缺失不回退全文 | 索引条目要求 `title/kind/tokens/knowledgeClass/rating`，调用要求 `state/envelope/ratingLimit/permissions`；绑定旧引擎身份与披露模型；`partialText` 是预置二手投影，不是本波的告知链 | 原文单元只保留 `sourceId/revision/text/keywords/entities/clock`；披露由观察/告知/信念关系统一决定；检索与 read 共用同一授权函数 |
| `src/context-plan.mjs` `assembleContextPlan`（`cad0fb89…`） | 披露决定与统一预算的既有方向 | 本波明确不装配、不注入、不占用 L0/L1 预算；调用它会越过本卡边界 | 只输出带 `candidateId` 的候选，不调用装配器 |
| `harness-v1/context.mjs` `buildAgentContext`（`a4f12e6a…`） | 岗位自动注入的既有通道 | 文件自述“不是包内所有读取通道的 ACL”；history 映射为 `input/text`，没有来源类型、原文定位或角色关系 | 平台中立的只读模块；未来由宿主/适配器决定如何把已提交记录映射进来 |
| `src/validate.mjs` `ContractError` / `src/authoring.mjs` `contentHashOf` | `{code, detail}` 形状；canonical JSON + SHA-256 的确定性摘要口径 | 直接 import 会把候选包绑到本仓 `src/` 路径；本波要求平台中立、可由未来宿主装载 | 本地实现同形状的 `MemoryReferenceError` 与同口径摘要；不复制整套 context 系统 |

**结论：** 没有可直接导入且语义完整的现成读取接口；可复用之处主要是纯投影与确定性摘要的**口径**。本波新增约一个领域模块，而不是重写或复制上下文系统。

## 2. 权威边界

1. **只读。** 不提供 `commit/propose/append/observe/believe` 等写入接口；索引、视图、候选、演示导出均为可重建派生物。
2. **不新增权威记录。** 不追加世界事件、观察、告知或信念；不模拟一个新数据库代替正式 store。
3. **不调用模型、不读文件/时间/随机源、不读宿主会话。** 构造与查询是同步纯函数。
4. **不装配 prompt。** 不产生 L0/L1 槽位、不计算 token、不绕过统一预算；候选只供馆长后续选择。
5. **不重新裁决包义。** 原文在包内具有何种权威由包原语义决定；本模块只按宿主给出的关系做读取过滤，不把 `sourceId` 相同当作事件为真，也不把 hash 当作知情证明。
6. **读取资格不是来源 hash。** hash 只证明引用对象一致；是否可见由观察者与显式关系决定。

## 3. 输入合同

```js
createMemoryReader({
  instanceId: 'inst-study-a',        // 非空字符串
  branchId: 'main',                  // 非空字符串
  policyVersion: 'policy-2026-11-05',// 非空字符串
  sources: [                         // 原文单元；顺序无关
    {
      sourceId: 'e17',               // 在有效来源集合内唯一
      revision: 'rev-e17-1',         // 该 sourceId 在本次有效集合中的修订
      text: '……精确正文……',          // 非空；原样返回，不生成
      clock: 17,                     // 可选，非负安全整数
      keywords: ['铜钥匙'],           // 可选，非空字符串数组
      entities: ['甲', '书房']        // 可选，非空字符串数组
    }
  ],
  relations: {
    observations: [
      { observationId: 'o18', observerId: 'yi', sourceRef: { sourceId: 'e17', revision: 'rev-e17-1' }, clock: 18 }
    ],
    tellings: [
      {
        tellingId: 't29',
        tellerId: 'yi',
        recipientId: 'bing',
        statementSourceRef: { sourceId: 't29', revision: 'rev-t29-1' }, // 可读的告知原文
        aboutSourceRef: { sourceId: 'e17', revision: 'rev-e17-1' },    // 可选，仅维护者可见
        clock: 29
      }
    ],
    beliefs: [
      {
        beliefId: 'b30',
        holderId: 'bing',
        objectSourceRef: { sourceId: 't29', revision: 'rev-t29-1' },
        basis: 'told',                 // observation | told | inference
        evidenceSourceRefs: [{ sourceId: 't29', revision: 'rev-t29-1' }],
        confidence: 0.8,               // 可选，0..1
        clock: 30
      }
    ]
  }
})
```

### 3.1 严格性

- 顶层、`relations`、source、relation 均拒绝未知字段；拼错字段直接 `memory_input_invalid`，不静默忽略。
- `sources` 必须是数组；允许为空（新实例/空历史），但没有可绑定观察者。
- **`relations` 必须显式存在**，且 `observations`、`tellings`、`beliefs` 三数组必须显式提供：
  - 缺 `relations` → `memory_input_invalid('relations')`；
  - 缺任一数组或值为 `undefined`/非数组 → `memory_input_invalid('relations.observations')`（对应字段名）；
  - 显式 `[]` 合法，表示“包明确声明该类型无关系”；模块不把缺失默认成空。
- 每个 `sourceId` 在有效集合中**只能有一个修订**：
  - 同 `sourceId+revision` 重复且正文相同 → `memory_source_duplicate`；
  - 同 `sourceId+revision` 重复但正文不同 → `memory_source_conflict`；
  - 同 `sourceId` 出现两个修订 → `memory_source_conflict`（本波不支持一个有效集合内并存新旧修订）。
- 关系 id 在所有关系类型间唯一；重复 → `memory_relation_duplicate`。
- 所有关系引用必须能解析到本集合中的 source 且修订一致：
  - 指向不存在的 sourceId → `memory_reference_dangling`；
  - sourceId 存在但修订不同 → `memory_reference_revision_mismatch`；
  - 引用自带 `instanceId/branchId` 且与 reader 不同 → `memory_reference_scope_mismatch`。
- 告知的 `tellerId` 与 `recipientId` 不得相同（`memory_relation_invalid`）。
- 信念不得扩大读取范围：`objectSourceRef` 必须已由该 holder 的观察或告知关系授权，否则 `memory_belief_access_missing`。
- `basis:'observation'` 要求 holder 对该对象有观察关系；`basis:'told'` 要求有以该对象为 `statementSourceRef` 的告知关系；否则 `memory_belief_basis_unsupported`。`inference` 可标注任何已授权对象，但永远不会变成 `observed`。
- 信念的 `evidenceSourceRefs` 必须是数组且至少一项，逐项可解析；角色可见输出只保留该观察者也有权读取的证据引用（其余留给维护者总览，不向角色暴露）。
- 空 `text`、空字符串 id、负 `clock`、非法 `confidence` 等 → `memory_input_invalid`，`detail` 指出字段。

### 3.2 sourceRef 解析

输入关系允许简写 `{sourceId, revision}`（scope 由 reader 绑定）。完整形式为：

```js
{ instanceId, branchId, sourceId, revision }
```

`search` 返回的引用总是完整形式。`read` 接受简写或完整形式；完整形式必须与 reader 的实例/分支一致，否则显式拒绝。**不能只靠 turn 号或 branch 名称定位来源。**

## 4. 知识类型

角色可见的知识类型只有三种，来自显式关系，不由查询文本或模型措辞决定：

| 类型 | 来源 | 角色可见字段 | 不允许 |
|---|---|---|---|
| `observed` | `observations` | `observationId`, `observedAt` | 把告知/相信/推测包装成亲见 |
| `told` | `tellings`（recipient 为当前观察者） | `tellingId`, `tellerId`, `toldAt` | 暴露 `aboutSourceRef`、底层秘密 sourceId 或沿链展开 |
| `believed` | `beliefs`（holder 为当前观察者） | `beliefId`, `basis`, `since`, `confidence?`, 仅获准的 `evidence` | 无信念记录时补信念；把 `inference` 升级为 `observed` |

同一原文单元可以同时带多种类型（例如丙先“被告知”，后有包规则确认的“相信”）。**告知不自动变成相信。**

### 4.1 告知链的读取上限

- 丙的可读 unit 是 `t29`（乙说出的原文），不是 `e17`。
- `t29` 的 `aboutSourceRef` 只进入维护者总览，不进入角色输出；丙不能因为“听到关于 e17 的转述”而读取 e17 原文。
- 维护者可以追溯 `t29 → e17`，这是审计关系，不是角色的读取授权。
- 本波不做“沿告知链递归展开”，也不做多跳信任传播。

### 4.2 世界状态与角色旧信息

模块没有“全局当前状态”读取口。世界新事件 `e25` 只有在观察者对其有观察/告知关系时才可见；丙未获通知时，丙仍只看到 `t29` 的旧内容。模块**不会**用最新世界位置覆盖角色视图，也**不会**把角色旧信念当作当前世界状态。

## 5. 读取范围与句柄

### 5.1 绑定

```js
const reader = createMemoryReader(input);
const handle = reader.bindObserver('yi');   // 受信调用边界显式选择
reader.search(handle, { query: '铜钥匙' });
reader.read(handle, { sourceRef: { sourceId: 'e17', revision: 'rev-e17-1' } });
```

- `bindObserver` 只接受本快照中至少有一条读取关系（观察/告知接收/信念持有）的观察者；否则 `memory_observer_unknown`。
- 句柄含 `handleId, observerId, instanceId, branchId, policyVersion, scopeHash`。`scopeHash` 和句柄是**控制面数据**，用于陈旧检查；不得作为角色 material packet 直接喂给角色。
- `reader.viewId(handle)` 返回**角色可见视图标识** `viewId`：只由实例/分支/政策/观察者与已授权来源的 `sourceId/revision/contentHash` 派生，不含无权来源、不含全库 `scopeHash`。角色 trace 与候选标识使用它。
- `search/read/candidates` 的**查询参数里没有 observerId**；观察者只能来自句柄。查询文本不能改视角、来源范围或政策。
- 句柄是数据，不是认证凭据。宿主必须只把受信绑定产生的句柄交给对应角色；本模块不宣称实现真实用户认证。

### 5.2 scopeHash 与 viewId

`scopeHash = "sha256:" + SHA-256(canonicalJson({...}))`，覆盖：

- schema 版本；
- `instanceId`、`branchId`、`policyVersion`；
- 每个 source 的 `sourceId`、`revision`、`contentHash`、`clock`、`keywords`、`entities`；
- 全部观察/告知/信念记录的 id 与引用。

任一来源正文、修订、实例、分支、政策或关系变化都会改变 `scopeHash`。**旧句柄传给新快照的 reader 会被拒绝**（`memory_handle_scope_mismatch`），不静默按旧身份读取。相同输入重建 reader 得到相同 `scopeHash` 与相同结果。

`viewId` 是角色可见的派生标识，只覆盖**该观察者已获准的来源及其角色可见知情身份**：

```text
viewId = sha256(canonicalJson({
  schema: 'rp-memory-reference-role-view/2',
  instanceId, branchId, policyVersion, observerId,
  sources: [{
    sourceId, revision, contentHash,
    knowledge: [observed/told/believed 及 ID、teller、basis、evidence]  // 该来源实际读法
  }]   // 已授权集合，按 sourceId 排序
}))
```

因此：无权来源改正文/修订/关系，不会改变该角色的 `viewId`、可见正文、知识类型或候选标识；该观察者获准来源改版/改文，或该来源的观察/告知/信念身份被撤销/替换，`viewId` 与相关候选标识随之改变。`scopeHash` 仍用于句柄/构造陈旧检查和维护者诊断，但**不进入角色 search/read/candidates 输出**。

本波只证明“模块接收到新 scope 时能检查”；**不宣称宿主会自动撤销旧上下文、不宣称已实现回档、迟到结果隔离或缓存失效。**

## 6. API

### 6.1 `createMemoryReader(input) -> reader`

`reader` 被冻结，提供：

- `reader.scope`：`{ instanceId, branchId, policyVersion, scopeHash, sourceCount, relationCount }`（只读副本；控制面数据）。
- `reader.viewId(handle) -> "sha256:..."`
- `reader.bindObserver(observerId) -> handle`
- `reader.search(handle, { query, limit? }) -> SearchResult`
- `reader.read(handle, { sourceRef }) -> ReadResult`
- `reader.candidates(handle, { query, limit? }) -> CandidateResult`
- `reader.overview() -> MaintainerOverview`（维护者专用）

### 6.2 SearchResult

```js
{
  observerId, query, terms: ['铜钥匙'],
  hits: [{
    sourceRef: { instanceId, branchId, sourceId, revision },
    sourceId, revision, contentHash,
    text,                 // 精确原文，原样
    clock,                // 无则 null
    knowledge: [ /* 见 §4 */ ],
    matchedTerms: ['铜钥匙'],
    score: 1
  }],
  notFound: false,
  trace: { tool: 'search', viewId, observerId, resultCount: 1 }
}
```

- `notFound: true` 且 `hits: []` 表示**在当前观察者获准范围内没有命中**；不生成答案，不暴露全库命中数。
- 无权来源与不存在来源在角色结果中统一为“不可用/未命中”，不返回其正文、标题、人物地点或私有来源链。
- trace 不含全库 `scopeHash`；`viewId` 只覆盖已授权来源/观察者/政策。

### 6.3 ReadResult

```js
// 可读
{ available: true, observerId, source: { /* 命中来源的基础字段；score/matchedTerms 仅 search 返回 */ }, trace: { tool: 'read', viewId, observerId, available: true } }
// 不可读（无权或不存在）
{ available: false, reason: 'not-available', observerId, trace: { tool: 'read', viewId, observerId, available: false } }
```

- **R1 顺序**：先做 sourceRef 形状与实例/分支 scope 校验；再查该观察者是否有该 `sourceId` 的读取资格；**只有有权时**才检查/透露修订。无权来源与不存在来源的 `ReadResult` 必须等价（仅 `observerId/viewId` 等自身信息），不得从任意猜修订得到 `memory_reference_revision_mismatch`。
- 有权来源的陈旧修订仍显式 `memory_reference_revision_mismatch`；实例/分支 scope 错配仍显式 `memory_reference_scope_mismatch`；sourceRef 形状非法仍 `memory_input_invalid`。只有明确的“无资格/不存在”分支返回 `not-available`，不把任意内部异常吞成 `not-available`。
- 权限判断与 search 共用同一授权函数；知道一个秘密 `sourceRef` 不能绕过过滤直接读到。
- 返回对象是深拷贝；调用者修改它不影响下一次读取。

### 6.4 CandidateResult

```js
{
  observerId,
  candidates: [{
    candidateId,          // 确定性：由 viewId + sourceRef 派生，不含全库指纹
    sourceRef, text, knowledge, matchedTerms, score,
    basis: { observerId, viewId, policyVersion }
  }],
  trace: { tool: 'candidates', viewId, observerId, resultCount }
}
```

- 仅供馆长后续选择；**不注入 prompt、不伪装 L0/L1、不计算 token、不绕过统一预算、不调用 ContextPlan**。
- `candidateId` 可复现；同 `viewId`、同来源得到同一 id。无权来源变化不得改变候选 id；获准来源改版/改文，或该来源的观察/告知/信念身份被撤销/替换，viewId 变化，候选 id 随之改变。
- 本波不实现真实预算接线；候选被不被采用是后续接线的事。

### 6.5 MaintainerOverview

```js
{
  audience: 'maintainer-only',
  scope: { ... },
  sources: [ { sourceRef, text, clock, keywords, entities } ], // 含全部原文
  observations, tellings, beliefs,                            // 含 aboutSourceRef 与完整证据
  observers: [ { observerId, readableSourceIds, knowledgeCounts } ],
  warnings: [ { code, detail } ]
}
```

**`overview` 只用于本地演示、审计和测试；不得作为角色 material packet，不得注入任何角色上下文。** 其 `audience` 字段是显式标记，不是访问控制。

## 7. 检索语义

- 查询必须是非空字符串（trim 后非空），否则 `memory_query_invalid`。
- 按空白切词、全部小写；中文按原样子串匹配，不做分词。
- 匹配面是获准 source 的 `text + keywords + entities`，不是摘要，不是全库。
- 命中条件：至少一个查询词出现在匹配面；`matchedTerms` 记录实际命中的词。
- 排序：`score`（命中词数）降序，同分按 `sourceId` 升序，再按 `revision` 升序；完全可复现。
- `limit` 默认 10、范围 1..50；非法 → `memory_input_invalid('limit')`。
- 返回完整原文单元，不生成“看起来像原文”的句子；不做向量、图数据库、通用检索框架。
- 空结果 `notFound: true`，不补答、不猜测、不返回“大概是这样”。

## 8. 披露与不泄漏

角色可见输出（`search/read/candidates`）**不包含**：

- 无权来源的正文、标题、人物、地点、sourceId、修订、hash；
- 无权来源的命中数、拒绝数或“还有更多结果”的提示；
- 告知的 `aboutSourceRef` 或底层秘密链；
- 全库 `scopeHash` 或任何随无权来源变化的全局指纹；
- 维护者总览、审计计数、内部诊断。

允许返回的元数据只有：当前观察者、当前查询词、`viewId`（仅已授权来源/观察者/政策）、获准命中的来源身份、知识类型与证据、以及获准命中的条数。`scopeHash`、句柄、`overview()` 属于控制面/维护者数据，**不得直接喂给角色**。

## 9. 纯查询与可复现

- 所有查询函数不写任何状态；不改变构造输入、reader、关系或世界状态。
- 构造时复制并冻结内部数据；输出深拷贝。
- 同输入、同查询、同顺序 → 同结果；无随机数、无时间戳、无环境读取。
- 重复查询不增加事件、不重复履约、不改变读取资格。

## 10. 错误表

| code | 场景 | `detail` 示例 |
|---|---|---|
| `memory_input_invalid` | 形状/类型/未知字段/空串/负 clock/坏 limit/坏 sourceRef/缺 relations 或其数组 | `sources`, `relations`, `relations.observations`, `limit`, `sourceRef` |
| `memory_source_duplicate` | 同 sourceId+revision 同文重复 | `e17@rev-e17-1` |
| `memory_source_conflict` | 同 revision 异文，或同 sourceId 多修订 | `e17@rev-e17-1`, `e17:multiple-revisions` |
| `memory_relation_invalid` | 关系字段非法、self-telling、basis 非法 | `telling`, `belief` |
| `memory_relation_duplicate` | 关系 id 跨类型重复 | `o18` |
| `memory_reference_dangling` | 构造期关系引用不存在的来源 | `e999@rev-1` |
| `memory_reference_revision_mismatch` | **有权来源**的引用修订与有效集合不符；无权来源不会走到此错误 | `e17@rev-e17-1` |
| `memory_reference_scope_mismatch` | 引用实例/分支与 reader 不符（先于资格判断） | `instanceId`, `branchId` |
| `memory_belief_access_missing` | 信念对象未被 holder 的观察/告知授权 | `b30` |
| `memory_belief_basis_unsupported` | basis 与已有关系类型不符 | `b30` |
| `memory_observer_unknown` | 未登记的观察者/视角 | `mallory` |
| `memory_handle_scope_mismatch` | 旧句柄与新 scope 错配 | `scopeHash`, `branchId`, `handleId` |
| `memory_query_invalid` | 空查询/非字符串/超长 | `empty` |

错误类：`MemoryReferenceError`，字段 `name='MemoryReferenceError'`、`code`、`detail`。测试必须核对具体 code 与 detail，不用“任何 throw 都算通过”。

## 11. 明确未做 / 待裁决（不在本波偷偷补默认）

1. 混合公开/秘密长段落的自动切分（方向文档 §12.3）——本波只接受**预先分开的原文单元**，不把整段默认公开。
2. 自然语言真假判断、模型措辞推断知情——不做。
3. **recap 生成**：本波不调用模型、不做自动后台摘要；只提供人工编写并标注 `synthetic` 的可弃缓存记录与失效检查（`recap-cache.mjs`）。真实模型生成质量、默认启用与幕阈值仍未裁决。
4. 真实已提交记录如何映射 `sourceRef`、观察/告知证据从何而来——待后续宿主接线；本波不修改公共读取 API。
5. 披露政策的具体规则、馆长预算、candidate 装配与注入——不做；本波不调用 `assembleContextPlan`。
6. 真实用户认证、句柄防伪、宿主全通道 ACL——不做；句柄是受信边界的产物，不是认证令牌。
7. 完整分支回档、旧上下文撤销、跨实例存储隔离——不宣称；本波只验证“模块接收到新 scope 时能拒绝旧引用/旧句柄”。
8. 角色遗忘、永久删除、向量检索、图数据库、每 NPC 后台摘要——不做。
9. 幕阈值、recap 是否默认、效果门样本数与阈值——仍待裁决，本波不填。

## 12. 后续接入清单（本波只记录，不实现）

1. **正式已提交记录 → sourceRef**：宿主需给出稳定 `instanceId/branchId/sourceId/revision`，并保证同一有效集合内一个 sourceId 一个修订。原文单元如何切分由包/宿主决定。
2. **观察/告知证据从何而来**：只能来自包规则已确认的业务记录；不得从共处地点、模型自述或“应该知道”推导。
3. **披露与预算**：馆长/宿主决定哪些 candidate 进入统一预算；本模块不计算 token、不装配、不注入。
4. **摘要缓存/迟到结果/回档**：本波只在自有模拟输入上实现 `recap-cache.mjs` 的可弃缓存、依赖失效与同进程迟到结果拒绝；真实持久化、跨进程后台任务、完整回档与宿主缓存失效仍留在后续层。
5. **失败映射**：面向角色的工具应把 `memory_reference_*` / `memory_handle_*` 调用方错误映射为 `not-available`，把维护者诊断留在明确的管理通道。

## 13. 验证状态

本版实际运行：

```powershell
node --test tests/rp-memory/material-candidates.test.mjs
node scripts/historian-materials-demo.mjs --out-dir <全新TEMP目录>
```

**E5 离线模块自测通过，待独立复核。** 只验证当次材料候选适配层；不证明真实 store/runtime/model、预算/token、prompt 装配或长期记忆效果。自有模拟数据不是实际剧情生成证据，也不是真实模型/harness 运行证据。

## 14. E3 可弃 recap 缓存模块（`recap-cache.mjs`）

本模块只存**派生摘要**，不写 sources/relations、不重放业务、不调用模型。完整规格见 `analysis/harness-v3-delivery/memory-wave3/contract.md`；最小 API：

| API | 作用 |
|---|---|
| `createRecapRecord({recapId, reader, handle, sourceRefs, text, strategyVersion})` | 经当前 reader 逐项读取获准来源，记录 `sourceRef/contentHash`、该观察者对该来源的角色可见 `knowledge/knowledgeHash`、实例/分支/观察者/政策/策略与 `textHash`；schema `rp-memory-recap-cache-0.2`；依赖不可读或已陈旧时抛 `RecapCacheError` |
| `attemptRecap(input)` | 把明确的依赖不可用/陈旧转成 `{status:'failed', failure}`；输入/内部错误继续抛，不静默吞 |
| `verifyRecap(record, {reader, handle, strategyVersion})` | 逐项核验来源身份/内容/资格、scope/策略与**当前 reader 实际返回的 knowledge 身份**；`knowledge-changed` 表示原文未变但知情类型/依据变了；有效返回摘要，失效返回原因且不返回旧摘要正文/旧依赖材料 |
| `serializeRecapRecord` / `deserializeRecapRecord` | 仅 JSON 记录编解码，不加载任意模块/原卡路径；旧 0.1 记录明确 `recap_record_needs_rebuild`，不补当前关系 |
| `createRecapCache()` | 极小的内存派生缓存：`put/get/revoke/ids`；`revoke` 不触碰原文 |
| `createRecapCoordinator({reader, handle, cache?})` | 头绑定 `generation + observerId + scopeHash`；`begin` 捕获，`advance` 递增 generation，`complete` 同时比较三者，拒绝迟到旧结果，不覆盖新头 |

失效原因至少：`instance-changed`、`branch-changed`、`observer-changed`、`policy-changed`、`strategy-changed`、`source-removed`、`source-revision-changed`、`source-content-changed`、`eligibility-revoked`、`knowledge-changed`、`text-integrity-failed`；旧记录另有 `recap_record_needs_rebuild`。无关新来源/无关角色关系不使仍合法的依赖缓存失效；摘要 hash 只证明文本身份，不证明语义正确。

## 15. E4 单记录文件边界（`recap-file.mjs`）

完整规格见 `analysis/harness-v3-delivery/memory-wave4/contract.md`。最小 API：

| API | 作用 |
|---|---|
| `writeRecapFile(filePath, record)` | `serializeRecapRecord` 后以 `wx` 写一个新文件；目标已存在（文件/目录）→ `recap_file_exists`，不覆盖/删除；父目录由调用方准备；返回 `{filePath, bytes, sha256, recapId}` |
| `readRecapFile(filePath, {reader, handle, strategyVersion})` | 只读；缺文件 `recap_file_missing`，坏 JSON/旧 schema 由 `deserializeRecapRecord` 抛 `RecapCacheError`，其它 I/O `recap_file_io`；解析后必须 `verifyRecap` 才返回 valid；invalid 只返回 reasons，不返回旧正文/旧依赖 |

文件只含派生 recap JSON，不含 sources/relations；不做目录扫描/通用导入/Store 框架/后台服务/自动删除。`read` 不改写文件。CLI `historian-recap-file-demo.mjs` 的 `write`/`read` 是两个可独立复制的进程阶段，实际 PID/bytes/sha256 写进输出。

## 16. E5 当次材料候选（`material-candidates.mjs`）

完整规格见 `analysis/harness-v3-delivery/memory-wave5/contract.md`。最小 API：

| API | 作用 |
|---|---|
| `buildMaterialCandidates({reader, handle, query, limit, strategyVersion, recaps})` | 原文只经 `reader.candidates`；每条显式 recap 当次 `verifyRecap`。返回 `{role, diagnostics}`：role 只含当前合法 source/recap 候选与 viewId；diagnostics 标 `maintainer-only`，只含拒绝原因/计数/重复抑制，不含旧正文/旧依赖 |
| `MaterialCandidatesError` | 输入错误 `material_input_invalid`、reader 无 candidates、同 candidateId 不同 score 冲突；既有 `RecapCacheError`/`MemoryReferenceError` 原样传播 |

原文候选保留 `candidateId/sourceRef/text/knowledge/score/basis` 并加 `kind/sourceType`；recap 候选保留 `authority:recap`/`synthetic`/依赖知情类型/正文/调用方显式有限 score，候选人 `candidateId` 绑定正文/依赖/view/strategy，不以 recapId 单独标识。不建预算器、排序新政策、prompt 装配、自动提醒/履约、模型或世界提交。
