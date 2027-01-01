# rp-memory-reference（E5 离线候选模块）

这是史官记忆 E5（局部标签 `MEM-E5.materials`，延续 `MEM-E1.read` / `MEM-E2.recap` / `MEM-E3.knowledge` / `MEM-E4.persist`）的**平台中立只读模块候选**，不是完整 RP 包、不是已达标的记忆系统、不是 V3-12/AG 资格证明。

一句话：**同一查询可以同时给出当前角色可读的原文候选与当次仍有效的 recap 候选；失效 recap 只进维护者诊断，不混进角色材料；原文仍能独立检索。** 本波不装配 prompt、不做预算/模型/world 提交。

## 交付内容

| 文件 | 作用 |
|---|---|
| `contract.md` | 模块接口合同：输入/输出、知识类型、读取范围、错误表、E2/E3/E4 修订、未做事项 |
| `index.mjs` | 门面：`createMemoryReader` / 句柄绑定 / `viewId` / search / read / candidates / overview |
| `source-index.mjs` | 输入校验、sourceRef 解析、scopeHash 与内容 hash |
| `observer-view.mjs` | 观察者读取索引、角色化检索、知识化 `viewId`、维护者总览 |
| `recap-cache.mjs` | 可弃 recap 记录、知情依赖核验、内存缓存、代际/视角头协调 |
| `recap-file.mjs` | 单记录文件边界：create-exclusive 写入、只读读回、当前 reader/handle/strategy 重新核验 |
| `material-candidates.mjs` | 当次材料候选：受限原文候选 + 当次有效 recap 候选，role/diagnostics 分离 |
| `../../tests/rp-memory/fixtures/source-view-scenario.mjs` | E1 自有原创场景与手写期望值 |
| `../../tests/rp-memory/fixtures/recap-scenario.mjs` | E2/E3 追加场景（无关来源/改版/改文/撤权/分支/政策/实例/无关信念） |
| `../../tests/rp-memory/historian-memory.test.mjs` | E1 15 项 + E2 R1/R2/R3 精确测试（共 18 项） |
| `../../tests/rp-memory/recap-cache.test.mjs` | recap 正常复用、失效、知情变化、世代/视角、迟到、失败、作废（共 16 项） |
| `../../tests/rp-memory/recap-file.test.mjs` | 单文件写入/跨进程读回/拒绝覆盖/坏文件/失效场景（共 6 项） |
| `../../tests/rp-memory/material-candidates.test.mjs` | 原文/recap 候选、视角、ID、重复/冲突、输入不变、CLI 分文件（共 10 项） |
| `../../scripts/historian-memory-demo.mjs` | E1 本地离线演示 CLI（已纠正知识化 viewId 文案） |
| `../../scripts/historian-recap-demo.mjs` | E3 recap 本地离线演示 CLI（含 E2 场景 + E3 知情/头切换） |
| `../../scripts/historian-recap-file-demo.mjs` | E4 单记录文件 `write` / `read` 两阶段 CLI |
| `../../scripts/historian-materials-demo.mjs` | E5 当次材料候选 CLI（role/diagnostics/demo 分文件） |

本目录没有 `package.json`，也**不是**可被正式 loader 装载的完整包；本波没有改包 manifest schema。

## 快速运行

以下命令在仓库根目录执行：

```powershell
# 在仓库根目录执行
$node=(Get-Command node -CommandType Application).Source

& $node --test tests/rp-memory/historian-memory.test.mjs
Write-Output ('E1_TEST_EXIT='+$LASTEXITCODE)   # 18 tests

& $node --test tests/rp-memory/recap-cache.test.mjs
Write-Output ('E3_RECAP_TEST_EXIT='+$LASTEXITCODE)   # 16 tests

& $node --test tests/rp-memory/recap-file.test.mjs
Write-Output ('E4_FILE_TEST_EXIT='+$LASTEXITCODE)   # 6 tests

& $node --test tests/rp-memory/material-candidates.test.mjs
Write-Output ('E5_MATERIALS_TEST_EXIT='+$LASTEXITCODE)   # 10 tests

$out1=Join-Path $env:TEMP ('e1-memory-'+[guid]::NewGuid().ToString('N'))
& $node scripts/historian-memory-demo.mjs --out-dir $out1
Write-Output ('E1_DEMO_EXIT='+$LASTEXITCODE)
Write-Output ('E1_OUT='+$out1)

$out2=Join-Path $env:TEMP ('e3-recap-'+[guid]::NewGuid().ToString('N'))
& $node scripts/historian-recap-demo.mjs --out-dir $out2
Write-Output ('E3_DEMO_EXIT='+$LASTEXITCODE)
Write-Output ('E3_OUT='+$out2)

$out3=Join-Path $env:TEMP ('e4-recap-file-'+[guid]::NewGuid().ToString('N'))
& $node scripts/historian-recap-file-demo.mjs write --out-dir $out3
Write-Output ('E4_WRITE_EXIT='+$LASTEXITCODE)
$record=Join-Path $out3 'recap.json'
& $node scripts/historian-recap-file-demo.mjs read --record $record --scenario same
& $node scripts/historian-recap-file-demo.mjs read --record $record --scenario belief-revoked
& $node scripts/historian-recap-file-demo.mjs read --record $record --scenario revised

$out4=Join-Path $env:TEMP ('e5-materials-'+[guid]::NewGuid().ToString('N'))
& $node scripts/historian-materials-demo.mjs --out-dir $out4
Write-Output ('E5_MATERIALS_EXIT='+$LASTEXITCODE)
Write-Output ('E5_OUT='+$out4)
```

演示目录必须是**尚不存在**的目录；已存在时 CLI 返回 exit 2 并拒绝覆盖。`--help` 只打印用法，不创建目录。四个 CLI 都只加载本任务自有 fixture，**没有** `--package`、`--module`、`--card`、`--model`、`--endpoint` 之类参数；未知参数 exit 2。

演示输出：

- E1：`demo.md` / `demo-result.json`，含角色视图、维护者总览、作用域拒绝、纯查询与候选；知识化 viewId 文案已按实际 API 分别显示。
- E3：`demo.md` / `demo-result.json` / `recap-record.json`，含 recap 来源、序列化重读、无关来源、改版/改文、分支/视角/政策/撤权、知情撤销、头代际切换、作废与失败。
- E4：`write` 只写 `<out-dir>/recap.json`；`read` 只读并输出 same/belief-revoked/revised 的实际核验结果、PID、bytes/sha256；maintainer 旧记录与 role 当前材料分栏。
- E5：`role-materials.json`（仅角色合法候选）/ `diagnostics.json`（MAINTAINER-ONLY）/ `demo.md`；固定 same/belief-revoked/revised/yi-view 场景。

## 亲手能看到什么差异

### E2-1 读边界

1. **隐藏来源不可探知**：丙用合法 handle 读 `{sourceId:'e17', revision:'任意猜测'}` 与 `{sourceId:'never-existed', revision:'任意'}` 都得到同样的 `not-available`；不再能从 revision 错误探知 e17 存在。
2. **有权陈旧修订仍拒绝**：乙读 e17 的旧 revision 仍精确得到 `memory_reference_revision_mismatch`。
3. **缺失不是空**：删掉 `relations` 或任一关系数组会得到具体 `memory_input_invalid('relations...')`；显式 `[]` 合法。
4. **角色材料不含全库指纹**：角色 search/read/candidates 的 trace/候选标识使用只依赖已授权来源/观察者/政策的 `viewId`；全库 `scopeHash` 只在 `reader.scope`、句柄、`overview()` 等控制面。
5. **无权来源变化不改变角色视图**：只改丙不可读的 e17，丙的正文、知识类型、trace、candidateId 不变；改乙可读的 e17 才会变。

### E2-2 / E3 recap 缓存与知情依赖

6. **旧摘要可丢弃**：`recap-cache.mjs` 只保存人工编写、标注 `synthetic` 的派生摘要；作废只删派生记录，原文仍可读。
7. **来源核验**：创建记录时逐项 `reader.read`，记录实际 `sourceRef/contentHash`、角色可见 `knowledge/knowledgeHash`，不接受调用者自报 hash。
8. **无关新来源不失效**：追加一个与依赖无关的新来源，旧 recap 仍 `valid`。
9. **改版/改文失效**：同一 sourceId 改 revision 或改正文，旧 recap 返回 `invalid`，且不返回旧摘要正文；新 reader 取到新原文。
10. **分支/实例/视角/政策/策略失效**：分别给出 `branch-changed` / `instance-changed` / `observer-changed` / `policy-changed` / `strategy-changed`。
11. **撤权失效**：来源仍在但观察者失去读取资格 → `eligibility-revoked`；来源整体移除 → `source-removed`。
12. **迟到结果不覆盖**：协调对象 `begin` 绑定旧头，`advance` 切新头并发布新结果；旧结果 `complete` 返回 `rejected/stale-head`，缓存仍只有新结果。
13. **生成失败可见**：丙尝试用无权 e17 建 recap → `{status:'failed', failure.code:'recap_dependency_unavailable'}`；调用方可显式读取仍合法原文，不静默用旧摘要，也不改 sources/relations。
14. **摘要完整性 ≠ 语义正确**：`textHash` 只证明文本身份；记录被改正文会 `text-integrity-failed`，但摘要语义是否被原文支持仍需另行评估。
15. **原文不变、相信撤销**：旧 reader 有 b30，新 reader 只撤 b30；t29 原文/修订/contentHash 不变，`verifyRecap` 返回 `knowledge-changed(t29)`，不返回旧正文；当前 read 仍是 `told`，不是 `believed`。
16. **知情身份影响角色标识**：b30 撤销后该角色 `viewId` 与 `candidateId` 改变；只改无关角色 jia 的信念或增加无关来源，bing 的 t29 recap 仍 valid。
17. **旧 0.1 记录**：缺 knowledge/knowledgeHash 的旧记录返回 `recap_record_needs_rebuild`，不拿当前关系补齐。
18. **头代际/视角**：同 reader yi→jia 旧 job 被拒，不贴成 jia；A→B→A 回到同 source/observer 仍按 generation 拒绝，缓存保留已发布新头。

### E4 单记录文件

19. **跨进程重开**：`write` 新进程用 create-exclusive 写 `recap.json`；另一个 `read` 新进程读回，按当前 reader/handle/strategy 重新 `verifyRecap`，不是同进程对象冒充。
20. **只存派生记录**：文件只有 recap JSON，不含 sources/relations；父目录由 CLI/调用方准备，模块不扫盘、不导入、不建 Store。
21. **失效不返回旧正文**：`belief-revoked` → `knowledge-changed`，`revised`（只改依赖 t29）→ `source-revision-changed`；role 只有 reasons，maintainer 才看旧记录；原文仍可显式读取。
22. **拒绝覆盖/坏文件显式失败**：重复写 exit 2 且旧字节不变；缺文件/坏 JSON/旧 schema/父目录缺失/同名目录都有具体 code；读取不改文件。

### E5 当次材料候选

23. **原文与有效 recap 并存**：同一 query 下，`reader.candidates` 的受限原文候选与调用方显式提供且当次 `verifyRecap` valid 的 recap 同时进入 role 候选。
24. **失效 recap 不混入角色材料**：belief 撤销 → `knowledge-changed`，依赖 t29 改版 → `source-revision-changed`；旧 recap 只进 `diagnostics.rejectedRecaps`，role 无旧正文/旧依赖，t29 当前原文仍可读。
25. **视角隔离**：乙视角可读 e17；丙的 role 候选不含 e17，也不含全局 `scopeHash`、维护者 overview 或 rejected 诊断。
26. **ID 与冲突**：recap candidateId 绑定正文/依赖/当前 view/strategy，不以 recapId 单独标识；重复同分抑制为一个，同 ID 不同分明确报冲突。
27. **输出分文件**：CLI 写 `role-materials.json`、maintainer-only `diagnostics.json` 和可读 `demo.md`；不把整份演示 JSON 当 prompt，不预算、不调用模型。

## API 速览

```js
import { createMemoryReader } from './index.mjs';
import {
  createRecapRecord, attemptRecap, verifyRecap,
  serializeRecapRecord, deserializeRecapRecord,
  createRecapCache, createRecapCoordinator
} from './recap-cache.mjs';
import { writeRecapFile, readRecapFile } from './recap-file.mjs';
import { buildMaterialCandidates } from './material-candidates.mjs';

const reader = createMemoryReader({
  instanceId, branchId, policyVersion,
  sources: [{ sourceId, revision, text, clock?, keywords?, entities? }],
  relations: { observations: [], tellings: [], beliefs: [] }  // 三者必须显式
});

const handle = reader.bindObserver('yi');       // 受信边界显式绑定；查询参数不能换 observer
reader.search(handle, { query: '铜钥匙' });
reader.read(handle, { sourceRef: { sourceId: 'e17', revision: 'rev-e17-1' } });
reader.viewId(handle);                          // 角色可见视图标识
reader.candidates(handle, { query: '铜钥匙' });
reader.overview();                              // 维护者专用，禁止送给角色

const record = createRecapRecord({
  recapId: 'recap-yi-key-1',
  reader, handle,
  sourceRefs: [{ sourceId: 'e17', revision: 'rev-e17-1' }],
  text: '乙看见甲把铜钥匙放进书房柜子；柜子底层有当票。',
  strategyVersion: 'recap-sim-1'
});
verifyRecap(record, { reader, handle, strategyVersion: 'recap-sim-1' });

writeRecapFile('/path/to/new/recap.json', record);     // 目标已存在则拒绝
readRecapFile('/path/to/new/recap.json', {             // 只读 + 当前 reader/handle/strategy 核验
  reader, handle, strategyVersion: 'recap-sim-1'
});

const materials = buildMaterialCandidates({
  reader, handle, query: '铜钥匙', strategyVersion: 'recap-sim-1',
  recaps: [{ record, score: 0.5 }]                    // 显式选择；score 必填、无默认
});
materials.role;        // 只给角色的当前合法候选
materials.diagnostics; // maintainer-only；不得作为角色材料
```

完整字段、错误码、失效原因与未做事项以 `contract.md` 和 `analysis/harness-v3-delivery/memory-wave5/contract.md` 为准。

## 复用说明（详见 contract.md §1）

- `src/context-epoch.mjs`：复用“纯投影 + 白名单 + 确定性 hash”的口径，没有直接调用，因为其输入是旧引擎事件且不按观察者过滤。
- `src/context-state.mjs` `ctxHistory`：只按 `witnessIds` 过滤亲见，没有告知/信念/原文回查；没有直接调用。
- `src/context-disclosure.mjs`：借用“二手不得抬成亲见、观察强于告知”的语义，但没有硬套其 `knowledgeClass/rating/state.run.beliefs` 输入。
- `src/context-tools.mjs`：参考确定性关键词检索与“检索/读取分离、二手投影缺失不回退全文”，但索引条目与调用绑定不同，未直接调用。
- `src/context-plan.mjs`：明确**不调用** `assembleContextPlan`，不装配、不计预算。
- `harness-v1/context.mjs`：其自动注入不是全通道 ACL，本模块没有把它当权威读取接口。
- `src/validate.mjs` / `src/authoring.mjs`：采用同形状 `{code, detail}` 错误与 canonical JSON + SHA-256 口径，但为了包候选的路径独立，没有 import 本仓 `src/`。

## 本波限制（不要外推）

- 只验证四条总契约中的**原文回查、来源视图、可弃缓存、知情依赖、头代际、单记录文件重开与当次材料候选**这一有限切片；不宣称长期记忆效果。
- 不证明真实已提交记录如何映射 `sourceRef`；不证明真实 runtime/harness/store 接入。
- 不实现真实分支切换/回档、跨进程后台摘要、生产级持久化服务、并发锁/原子替换、旧上下文撤销。
- 不实现真实用户认证或全通道 ACL；句柄是受信调用边界的产物，不是安全令牌。
- 不生成模型摘要、不调用模型、不装配 prompt、不计算 token、不进入 L0/L1。
- `material-candidates.mjs` 只整理候选；不做预算/排序新政策/自动提醒/履约，候选存在不等于模型收到。
- `knowledge` 身份只来自当前 reader 的实际角色可见读取结果；不做语义真假评分，也不保证摘要句被原文蕴含。
- 同进程代际拒绝不等于真实后台队列/跨进程竞态防护；单文件写读不等于事务数据库。
- 混合公开/秘密长段落的自动切分、自然语言真假判断、包缺失知情数据时的适配规则仍未裁决；本波只接受预先分开的原文单元。
- E1 CLI 已按 E4 卡纠正知识化 viewId 文案并实际跑过一次；不改变旧场景/查询语义。
- 自有模拟数据不是实际剧情生成证据，也不是长期记忆效果证据。

**E5 离线模块自测通过，待独立复核。**
