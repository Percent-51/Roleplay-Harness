# 通用转换、模板接入与可复刻验收合同

方向更新：2026-11-15。本文约束制作助手、通用转换、模板接入与复用验收。责任、执行期限和安全边界以当次授权为准，不沿用旧批次的窗口数量和期限。后续技术条款保留各自明确的接口与适用范围。

## 1. 产品与测试样本不能混同

**作者端产品是制作助手Agent：支持原生创作、导入改编、模板配置、作品编辑、预览修复与版本生成；一键兼容转化是其功能之一。** 它与共用的制作和游玩客户端组成完整作品旅程。C01《共感娃娃》是首个复杂真实验收样本，不是产品边界。

不是先硬编码一套C01项目，再宣称以后可抽象。应以现有通用解析、转换表示、模板构建、制作确认、运行服务和UI接头为基础，补足缺失契约；以C01暴露真实机制问题，再用结构不同的输入验证这些能力不依赖C01。也不为“通用”重建运行时或引入尚无消费者的插件平台。

### 制作助手与通用转换的关系

- 原生制作和旧作转换共用作品表示、可替换架构模板、作者确认、生成校验、预览修复及版本入口，不形成两种互不相通的作品体系。
- Agent负责理解创作意图、解释来源机制、提出映射/修改和根据工具反馈修正方案；确定性工具负责格式解析、资产清单、结构与权限校验、构建和版本身份。对世界状态的修改仍沿运行时唯一提交边界。
- “模板化、套路化”指按格式/版本/机制复用规则和流程，不是把所有作品强塞进固定人物数、固定剧情或唯一四层组织。作品差异用声明配置或有边界的adapter表达，不能按卡名/hash暗设特例。
- 资料与技术研究须交给具体规则、适配、模板或验证消费者。不能只累计报告和样卡数量；衡量的是新输入无需修改核心便可保真进入作品旅程、普通作者能够完成制作与修复。
- 一键路径覆盖已明确支持的能力组合；遇到语义冲突、未知机制或效果损失，应保留来源并给作者可解释的处理决定。明确差距后继续修复，不将报告“不支持”当最终兼容完成。

## 2. 职责划分

| 层 | 应承载内容 | 不应承载内容 |
|---|---|---|
| 来源格式/宿主适配 | 解析格式、版本与宿主语义、字段来源、世界书/正则/UI/变量转换和兼容报告 | 以卡名、文件绝对路径或固定hash决定业务行为 |
| 共用转换和制作核心 | 保留原件/未知内容、规范化表示、差异、编辑提案/确认、版本生成与错误恢复 | 固定人物数、固定a/motive/p_name、C01制造剧情或材料键 |
| 模板与运行接头 | 按声明装配能力、构建/准入/版本绑定、受控状态/输入/显示/UI交互接口 | 为每张卡复制一套builder、session、store、服务和客户端 |
| 作品数据与明确扩展 | 角色、材料、配方、规则、资源、原UI、作品特有状态映射；确有需要的可声明适配扩展 | 将作品专属事实偷偷升级为平台通则；通过任意脚本绕过准入 |
| 共用客户端 | 项目/作品/实例导航、作者决定、版本/存档、通用操作与状态 | 依赖C01标签、人物槽或世界规则才能工作 |
| 测试夹具 | C01固定身份、来源画像、机制案例、另一结构输入及失败用例 | 将固定fixture测试通过外推为所有卡可用 |

`c1/c2/c3`、`c_`、`mat_counts`、制造登记等只能是作品数据或显式适配描述；`p_name`若被选为首个编辑用例，只能通过数据驱动字段声明和真实消费者验证，不得成为制作核心的唯一硬编码字段。未知能力必须明确报告“不支持/待适配”，不静默删内容，也不承诺任意卡零配置兼容。

## 3. 可复刻的具体含义

1. 同一受支持来源格式下，换一份输入及其明确profile/映射/资源配置，走同一解析→制作→模板→客户端链；不得复制整个代码目录或手工修改核心源码才可导入第二张卡。
2. 若新的来源格式或宿主机制确实不同，可以新增有清晰接口、能力声明和测试的adapter；不能按每张卡的标题分支取代能力契约。
3. 转换、作者编辑、适配差异分别可追踪。保真是默认要求，改玩法另立版本；必须保留原UI职责和资源信息，不拿通用框替换作品功能后签通过。
4. 提供可复用输入说明、最小配置示例、产物目录与依赖清单、调用步骤、兼容/失败报告和验证命令。第三方能据此复现已声明范围，不依赖主窗私有手工拼包。
5. 可复刻指转换过程、结构、身份关系和受控Mock结果可重建；不要求真实模型自然语言逐字相同，不在包中复制凭据或私有环境。

## 4. 两条验收线都要成立

### 真实复杂样本线

仍按C01计划P0–P5/G01–G16完成同一真实卡的来源、制作、正式版本、原UI游玩、保存重开和新版闭环。不取消C01、不退回仅中性演示，不把模块Mock当游玩通过。

### 通用复用线

- 至少增加一个**结构明显不同的离线合成输入**，与C01已获准的结构摘要或输入一起经过同一待验模块和入口。改变人物数量/键名、可选UI或机制能力组合，而非只改卡标题。
- 验证输入更换不需要修改核心；编辑字段来自受控描述而不是a/motive/p_name常量；客户端、项目/版本/实例绑定不依赖C01。
- 覆盖未知字段保留、不支持能力明示、无修改保真、错误不伪成功。仍优先复用既有C03与中性回归，但老测试通过不能代替当前新入口的跨输入复验。
- 未经新许可不得为通用验收新增读取别的私有原卡或执行别的包。纯合成数据与Mock可在各卡既有测试域内补；涉及真实包/浏览器/模型仍走精确许可。
- C01闭环通过但跨输入复用失败，只能称“该样本有限通过”，不能交付为通用转换系统。反之通用模块测试绿，也不能称C01完整作品通过。

## 5. 当前责任与移交

兼容与作品工程部负责制作助手的来源理解、通用转换规则与跨输入保真；模板部负责可复用架构模板、生成与运行契约；产品部负责正式作者入口、预览修复、版本及玩家旅程。共享核心一个owner，必要改动交准确差额，不另造每卡builder。历史A—F、七窗仅属原批次分工，不作为当前派工表。

制作助手沿用已有的 C01 样本、异构输入和显示修复成果，按第 4 节分别验证原作保真与跨输入复用。作品正则、UI 模板、MVU 与 iframe 都是同一制作链的显示能力。接入这些能力不要求重启旧阶段或新增前置研究。

每份正式交付明确“通用能力、格式/宿主adapter、作品配置、测试fixture”分类，并列第二输入的验证状态。已在运行的卡不因这次澄清被强行中断或回滚；补充以安全队列或完成后原窗同卡修订送达，当前写域保持。已完成证据保留；不在封存后静默改READY，必要返修新记账。

## 6. 大文档分片存储与重组（2026-11-08，A owner）

本节只解决 `conversion/package-plan.mjs` 的 canonical normalized 单文件超过 2MiB 时无法生成内存计划；不改变 loader/runtime/批准门，不落真实包，不扩大任何文件大小或进程资源上限。

### 6.1 兼容默认

- `prepareCardPackage` 默认行为与旧版逐字节一致：只生成 `source/normalized.json`；超过 `MAX_FILE_BYTES`（2MiB）仍返回 `CARD_PLAN_TOO_LARGE`。
- 小卡即使显式传入分片选项，也保持单一 `source/normalized.json`，计划文件路径/计数与默认一致。
- 分片是**显式可选**：`prepareCardPackage({..., options:{ largeSource:true }})`；未传或 `false` 不改变旧调用方。

### 6.2 分片布局

- 触发条件：canonical 文档字节数 > `MAX_FILE_BYTES` 且 `largeSource:true`。
- 不再写 `source/normalized.json`；写：
  - `source/normalized.manifest.json`：`card-package-normalized-shards@1`，含 `documentSha256`、`totalBytes`、`shardBytes`、`shardCount`、有序 `shards:[{path,bytes,sha256}]`；不含原文。
  - `source/normalized.part-000001.bin` …：按 canonical 字节序连续切片，每片 ≤2MiB，最后一片可更小。
- `plan.sourceStorage = {contract:'card-package-source-storage@1', mode:'sharded', manifestPath, totalBytes, sha256, shards}`；单文件模式不添加该字段，旧结构不变。
- 每个分片、manifest、inventory、provenance 仍是普通 plan 文件，受 writer 既有 2MiB 检查；不修改 writer 语义。

### 6.3 重组读取

- 新增同模块同步入口 `reassembleCardSource({ plan, readFile?, parse? = true })`：
  - 单文件模式读 `source/normalized.json`；分片模式按 manifest 顺序读 manifest 与全部分片。
  - 校验每文件 bytes/sha256、分片顺序与数量、总字节、`plan.document.sha256`；`parse:true` 时 JSON 解析并复核 canonical 文档 SHA。
  - `readFile` 可注入（如 writer 的 Map）；省略时读 plan 内置 payload。`parse:false` 只返回字节/哈希，便于大文档不重复解析。
- 返回 `{contract:'card-package-source-read@1', mode, bytes, sha256, document, documentSha256}`；不返回原路径/原文到摘要。

### 6.4 错误与边界

- 稳定 code：`CARD_PLAN_TOO_LARGE`（默认超限）、`CARD_PLAN_SOURCE_STORAGE`（manifest/顺序/元数据不符）、`CARD_PLAN_SHARD_MISSING`、`CARD_PLAN_SHARD_HASH`、`CARD_PLAN_DOCUMENT_HASH`、`CARD_PLAN_DOCUMENT`。
- 分片只服务内存计划与 writer；loader/runtime/批准门未接入分片重组，相关链明确“未接线”，不得据此宣称可玩。
- 不裁剪/重排/改写 unknown 字段；原文只在本机内存与文件字节中，不进入摘要或模型。
- 已有 C01/C02 PNG provenance、R 资源入口、S PNG 薄适配不在本节范围；多 UI 逐输出显式装配见 6.5（未声明 bindings 的旧调用保持原语义）。

### 6.5 多 UI 逐输出显式装配（可选 `ui.bindings`）

- 旧调用不变：未提供 `profile.ui.bindings` 时，仍只用 `profile.ui.pointer ?? pointers[0]`；单 UI 与首 UI 的 `plan.files`/`plan.ui`/`unsupported` 形状、payload 和既有错误保持原样，不要求旧调用补字段。
- 可选 `profile.ui.bindings: [{path, pointer}]`：把**模板已声明**的每个 `source:'ui'` 输出路径映射到严格 JSON pointer。映射逐输出生效，两个面板各取自己的来源，不再都复制首 pointer；绑定顺序按模板文件顺序归一，不按调用方数组顺序。一个来源 pointer 可以显式装配到多个不同输出（输出 path 唯一即可），来源集在 plan 中按首次出现顺序去重。
- 显式模式下每个模板 UI 输出必须恰好绑定一次，绑定路径必须存在于模板 `source:'ui'` 文件；不忽略显式配置、不回退首 UI。若同时给出 `profile.ui.pointers`，每个绑定 pointer 必须是其成员；`profile.ui.pointer` 若给出也必须属于声明来源集（`ui.pointers` 或绑定 pointer 集）。显式映射可以覆盖旧 primary：`ui.pointer=A`、`pointers=[A,B]`、仅把 B 绑定到唯一输出是合法配置（`plan.ui.pointer=B`、`unpacked=[A]`），不会因 A 未装配而报错；未绑定的声明 pointer 仍按未装配处理。
- writer 前明确拒绝：`CARD_PLAN_UI_BINDING`（绑定结构错误/重复输出路径/未声明输出/未绑定输出/ui 能力冲突）、`CARD_PLAN_UI_POINTER`（严格 `~0/~1` pointer 语法）、`CARD_PLAN_UI_VALUE`（pointer 无 HTML 值或空串）、`CARD_PLAN_PATH`（绑定路径不可移植）。不静默回退到首 UI。
- 装配语义：模板 UI 文件 payload 等于该 pointer 处 HTML（字符串，或对象的 `htmlTemplate`）的 UTF-8 字节；`plan.files[].sourcePointer` 给出每个输出的准确来源。`source/normalized.json` 仍保留完整文档，不同面板的同名变量/schema/unknown 分属各自命名空间，不做跨面板 merge。
- 显式模式 `plan.ui = {pointer, pointers, unpacked, bindings, htmlAssembled}`：`pointer` 取模板顺序首个输出源；`pointers` 为去重后的声明来源集（`ui.pointers` 或绑定 pointer 集，首次出现顺序）；`htmlAssembled` 为本次实际装配的去重来源集；`unpacked` 以“声明集 − 实际装配集”计算。`bindings` 保留每个输出 path→pointer（可多输出共享同一来源），声明但未装配的 pointer 继续以 `multiple-ui-not-packed` 显式列出。
- 覆盖边界：本节只覆盖 HTML 装配与来源映射；变量运行接线、原 iframe 挂载、真实交互验收仍需模板/产品真实消费者，未接线前不得称已玩或 S1/S2/S3 完成。30MiB 接纳/2MiB 显式分片、writer 顺序 await/wx/原错误与 partial 回执、confirmed 作者 checkpoint 绑定均不变。

### 6.6 confirmed planner 可选装配钩子

- `prepareConfirmedProjectPackage` 新增**可选** `options.assemblePackageInputs`（函数）：`({document, checkpoint, sourceIdentity, documentSha256}) -> {packageProfile, template}`。参数只含已确认身份：`document` 为已确认文档副本、`checkpoint` 为本次确认 checkpoint、`sourceIdentity` 为 `{sourceId, sourceArchiveDigest, sourceManifestDigest, profileSha256}`、`documentSha256` 为 canonical 文档 SHA（与 `plan.document.sha256`、derivation `canonicalDocument.sha256` 同值）。
- 调用时机固定：全部 confirmed 门通过后、`prepareCardPackage` 之前**同步调用一次**——含 project/selection/sourceBinding 结构校验、rawBytes/original 身份、作者 profile 校验、confirmed export、checkpoint/版本/candidate/文档/source 身份校验。返回值替换调用方传入的 `packageProfile`/`template`，随后仍走原 `prepareCardPackage` 及全部原字段/错误校验；钩子不能跳过、重复或替换 confirmed 门，也不触发第二次 export。
- 缺省语义：未传 `assemblePackageInputs` 时不读取、不调用该钩子，plan/summary/derivation 与当前 canonical 逐字节一致；`CONFIRMED_PROJECT_PLAN_CONTRACT` 仍为 `confirmed-project-plan@1`，属同一交付内的追加式增量，不构成版本升级。
- 拒绝语义：钩子抛错原样传播（writer 前拒绝，不产包、不留半包）；钩子非函数，或返回值不是含 `packageProfile`/`template` 对象的形状，报 `CONFIRMED_INPUT_INVALID`。钩子本身不进入 `prepareCardPackage` 的 options，除上述已确认身份外不向钩子传递写入器/宿主私有句柄。
- 该钩子只作为§8.3 `panel-confirmed-generation@1` 与 confirmed planner 之间的新增装配 seam；旧调用方仍直接传 `packageProfile`/`template`，无需了解或启用钩子，旧默认路径不受影响。

## 7. 常用大卡默认直通与 30MiB 接纳上限（2026-11-08）

用户决定：纯角色卡常见 3–10MB，接受 30MB 以内；取消 2MiB 人为阻断。容量按 **30MiB = 31,457,280 字节** 实施。本节覆盖旧“单文件上限不变”的相应限制，不扩大真实运行/模型许可。

### 7.1 默认直通

- `prepareCardPackage` 默认在 canonical 文档 ≤30MiB 时写**单个** `source/normalized.json`，不需要 `largeSource`；3–10MB 普通卡不再被拆分或拒绝。
- 单文件接纳上限为 `MAX_PACKAGE_FILE_BYTES = 31,457,280`；writer 默认按此接纳，不再以 2MiB 拒绝。
- 超过 30MiB 时默认报 `CARD_PLAN_TOO_LARGE`，消息包含**实际字节与阈值**；不静默截断、不自动拆分。

### 7.2 分片大小与接纳上限分离

- 分片仍为 **2MiB**（`MAX_SHARD_BYTES = 2,097,152`），仅用于显式 `options.largeSource:true` 且 canonical >30MiB 的更大输入。
- 旧 2MiB 分片产物/manifest（`shardBytes: 2097152`）保持可读，`reassembleCardSource` 不改写、不重分片；不能把所有旧分片改成 30MiB。
- `MAX_FILE_BYTES` 作为默认接纳上限（30MiB）保留导出；分片大小使用独立 `MAX_SHARD_BYTES`。旧调用方读取 2MiB 文件仍通过。

### 7.3 错误与层次

- `CARD_PLAN_TOO_LARGE` 用于单文件超过 30MiB；`CARD_PLAN_SOURCE_STORAGE`/`CARD_PLAN_SHARD_*` 用于分片元数据/读取。
- 原件体积与 canonical 输出体积分别报告；不把原件 30MB 直接等同于 canonical 30MB。
- loader/runtime/批准门不在本模块接线；B 的 loader 快照上限另有其合同。

## 8. 多面板变量来源作用域（运行接线，2026-11-14）

- 复用 `adapters/rph-v3/native-variables/state-model.mjs` 的既有校验/归约/投影语义，新增可复用 `adapters/rph-v3/native-variables/panel-state-scope.mjs`；旧 `createStateModel`/`applyVariableUpdate`/`foldVariableUpdates`/`projectState` 的签名、字段含义、校验与错误码不变，不要求旧调用增加参数。
- 多面板是显式用法：调用方给出面板输出 path、已确认文档中的 source/initial/schema 严格 pointer 与 templateId；只在已生成 plan 的 `plan.files[].sourcePointer`/`plan.ui.bindings` 允许绑定内工作，不猜测未知来源格式，不后台合并同名变量。
- **确认文档身份先用后读**：`createPanelStateScope` 按 canonical `documentJsonSha256` 校验传入 document 与 `plan.document`（`bytes/sha256`）同一身份；不同身份以 `PANEL_SCOPE_DOCUMENT_IDENTITY` 在读取初值/schema 前拒绝，不静默回退初值。未确认/过期 checkpoint 仍由正式 `prepareConfirmedProjectPackage` 在 writer 前拒绝。
- 同一 source pointer 的多个输出共享一个变量命名空间；不同 source pointer 即使 templateId/变量名相同也相互隔离；源集合按首次出现顺序去重。未知来源、未知变量、类型/非法路径沿用 `STATE_*` 拒绝，拒绝不产生部分更新或污染其他面板。
- 更新记录以 `panel-variable-update@1` world record（`kind/sourcePointer/templateId/variables`）经正式 runtime/SQLite 持久化；投影从持久权威记录 fold 得到，恢复后不回退原始初值；同 request 回放不新增提交或模型调用。
- **运行接线边界**：未显式选择§8.2的默认生成包 entry 只调用模型并输出正文，不自动解析模型输出为变量；host 在 `runTurn` 的 worldRecords 接纳前调用 scope 校验与记录组装。§8.2的显式 opt-in entry 在同一回合内完成提案校验，正式 runtime 仍唯一提交；产品 iframe 挂载、渲染与真实交互仍由产品实际验收。
- 消费者输入按 outputPath/sourcePointer 绑定 HTML、`plan.document` 身份与已提交 projection 并保持同源身份；不得据此宣称已挂载或可玩。

### 8.1 多iframe运行与不可用反馈

- 载体宿主显式提供 `carrierIframePanels` 聚合读取，各输出面板保来源身份和独立会话；旧单provider沿原读取投影聚合，不要求旧作品改成多面板格式。
- 每面板独立报告 ready 或不可用；不可用者保留标题与准确公开错误码，不被客户端删除，其他合法面板仍可操作。关开与撤销使旧会话失效。
- 所有面板动作仍写同一个客户端草稿，不额外提交回合；iframe身份、token、nonce、来源及权限由宿主校验。模型变量更新必须在正式runtime的worldRecords接纳前调用共享scope，不能只因挂载成功认定动态全链完成。

### 8.2 模型提案到面板变量（运行接线，2026-11-15）

- 生成包可显式 opt-in：manifest `panelStateProposal:{contract:'panel-model-proposal@1',config:'panel-state/config.mjs'}`，加生成 entry/来源配置与 vendored canonical `state-model.mjs`；executable 文件的 host trust 清单由宿主审批，模块不自授生产 trust。无 opt-in 的旧 entry/默认路径不解析模型正文、不产生 worldRecords，模型调用次数、packet 与正文契约不变。
- **模型输入闭包**：opt-in entry 在同一次模型调用中以 `role:"system"` 注入 `panel-model-packet-facts@1` JSON：完整 envelope/update 协议、已批准来源（`sourcePointer`/`sourceKey`/`templateId`/`panels`）、`allowedVariables`+`schema`、以及按已提交 records fold 的 `currentState`（首轮为 confirmed 初值，次轮/关开后为持久当前值；同名跨来源以来源身份区分）。只注入确认且获准的结构化状态，不注入/执行来源 HTML/JS，不增加模型调用；agent 定义同时携带完整协议。
- 模型正文必须为单一 `panel-model-proposal@1` envelope（恰含 `contract/text/updates`，update 恰含 `sourcePointer/variables`；`updates:[]` 表示 no-change，每个 variables 非空）；逐更新显式来源身份，只允许来自 config/plan/profile 绑定的来源，不按 HTML 内容/变量名/位置猜来源，不把任意正文当 JSON。
- 生成 entry 在回合内按 canonical state-model 语义 fold 已提交记录并原子验证整批更新，全部通过后 `api.propose({worldRecords})` 一次；正式 runtime 在 entry 成功后唯一 commit。任一失败保留原 `PANEL_MODEL_PROPOSAL_INVALID`/`PANEL_SCOPE_*`/`STATE_*` 错误，零半写；修正后同 requestId 可提交，已提交回放零新调用/提交。
- 导出的宿主机校验入口 `parsePanelModelProposalText(text,{config,records})` 与 entry 同一严格形状/来源授权/变量语义，`config` 必填（`config.sources[].sourcePointer` 授权来源），缺省明确拒绝；同输入下导出入口与正式 entry 错误码一致，不保留伪严格宽松 helper。
- 同 source 多输出共享状态，不同 source 即使 templateId/变量名相同也隔离；投影只 fold 持久 worldRecords，不因关开回退 initial。现有 `multi-ui-plan` provider 可直接消费交付 consumer input 的 panel 表/plan 文档身份/package+trust 与 packet facts/parser 边界；真实 iframe 挂载/交互与自然模型仍待产品验收。

### 8.3 一步式面板模型生成入口（panel-confirmed-generation@1）

- 新增 canonical 入口 `adapters/rph-v3/conversion/panel-confirmed-generation.mjs` 的 `prepareConfirmedPanelPackage`，契约 `panel-confirmed-generation@1`：作者修改确认后，调用者只选择面板模型运行用法、包/模板身份与显式 panel/source/initial/schema 绑定，一次调用取得可交现有 writer 的完整 plan、derivation、trust 提案与多 iframe provider 消费描述，不再逐作品手写 entry/config/agent/vendor/manifest。实现只复用§6.6钩子、§8.2的已接受 `panel-model-runtime@1` 装配/finalize/trust/consumer 与既有 `prepareCardPackage`/`writePreparedPackage`，不复制同类算法、不新建 planner/writer、不改旧入口与旧模板默认。
- 入参固定为 `{project, selection, sourceBinding, package:{id, templateId, templateVersion?, version?}, template:{id, files:[...]}, panels:[{path, sourcePointer, initialPointer, schemaPointer, templateId}], panelModel:{agentId?, capabilities?}}`：`project/selection/sourceBinding` 与 `prepareConfirmedProjectPackage` 同输入，作者确认/来源/checkpoint 仍只由该 planner 校验；`template` 只是成熟模板的 UI/static 文件选择；`panels` 全部为显式绑定；`panelModel.agentId` 缺省 `panel-narrator`，`panelModel.capabilities` 缺省 `['ui','state']` 且显式提供时必须同时包含 `ui`/`state`；state-model 源固定取 canonical（仅测试可注入 `stateModelSource`）。调用者不提供 entry/config/agent/vendor 文本、manifest、`packageProfile`/`ui.bindings` 或生成路径。
- 返回 `{contract:'panel-confirmed-generation@1', plan, summary, derivation, panel:{files, manifest, config, finalized, trustProposal, paths}, consumer:{base, buildConsumerInput}, write(writer)}`：`plan`/`summary`/`derivation` 为 planner 原始返回且是 writer 唯一输入；`panel` 是自动装配产物；`consumer.base` 与 `buildConsumerInput({packageRoot, packageDigest, instanceId, committedVersion, records, projections})` 给出与 `multi-panel-model-consumer-input@1` 兼容的现有多 iframe `multi-ui-plan` provider 描述（面板表/来源身份、plan/document 身份、package+trust、packet facts 与 parser 边界；协议语义见§8.2，不在此重复）；`write(writer)` 直接委托 `writePreparedPackage(plan)`，保持原顺序 await/wx/partial 错误语义。
- 入口内固定装配（全部来自已接受模块）：canonical `state-model.mjs` 源文本作 vendor；`buildPanelStateManifest` 由包身份生成含 `panelStateProposal` opt-in 标记的 manifest；`buildPanelStatePackageFiles` 由 `panels` 与 confirmed 文档生成 entry/config/vendor/agent definition；`packageProfile` 由入口推导为 `{id, templateId, source:{formatId}, capabilities:panelModel.capabilities（缺省['ui','state']）, unsupported:[], ui:{pointer,pointers,bindings}}`，`ui.bindings` 逐模板 UI 输出 `path→sourcePointer`、来源集按首次出现顺序去重（§6.5）。最终模板 = 调用方的成熟 UI/static 文件 + 固定路径生成文件（`package.json`、entry、config、vendor、agent definition）；模板静态文件保留成熟 planner/writer 既有 `text` 或 `Buffer`/`Uint8Array` 载荷并按字节深复制（不 JSON 化、不改 text/base64，入口返回后修改调用方原 payload 不污染 plan）；生成路径不得由模板自带，冲突在 writer 前 `PANEL_GENERATION_TEMPLATE_COLLISION` 拒绝。`trustProposal` 只对 entry/config/vendor 三个可执行文件、由 `createHostTrustProposal` 生成，是 host 采纳输入而非授予。
- 确认与 scope 仍唯一：入口经§6.6钩子把推导后的 `packageProfile`/`template` 交给 `prepareConfirmedProjectPackage`，**只调用一次** confirmed planner（一次作者 export/checkpoint 门），再由 `finalizePanelModelRuntime` 按 canonical `documentJsonSha256`/`plan.document` 复核面板 scope 身份（错文档 `PANEL_SCOPE_DOCUMENT_IDENTITY`）；不第二次 export、不回退初值、不按数组序号或同名变量猜来源。
- 来源布局与隔离：已确认文档中来源为**数组内模板**或**具名对象模板**两种布局时走同一入口，入口只按 `panels[].sourcePointer` 显式读取与绑定；同一 `sourcePointer` 的多个输出共享一个 config 命名空间（共享 initial/schema/currentState），不同 `sourcePointer` 即使 `templateId`/字段名相同也隔离；准确面板表与来源身份随 consumer 交给现有 provider，不合并同名变量。
- 拒绝与 writer 前置：未确认/过期 checkpoint、错 `sourceBinding`、错作者 profile、错文档、模板/包身份不一致沿用 confirmed planner 原错误码；面板结构/pointer/`templateId`/重复输出路径错误 `PANEL_GENERATION_PANEL_INVALID`，模板与生成路径冲突 `PANEL_GENERATION_TEMPLATE_COLLISION`，`panelModel.capabilities` 显式提供但缺少 `ui`/`state`（或模板所需能力不可用）`PANEL_GENERATION_CAPABILITY`；全部在 writer 前拒绝、不写半个生成包；输入形状的防御性 `PANEL_GENERATION_PACKAGE_INVALID`/`SOURCE_INVALID`/`TEMPLATE_INVALID`/`TEMPLATE_BINDING`/`INPUT_INVALID`/`INTERNAL`/`CONSUMER_INVALID` 同样在 writer 前且不替代 planner/writer 原错误码。writer 保持 `writePreparedPackage` 原 async/wx/partial 错误语义，输出冲突不覆盖。
- 默认不动：未启用本入口的旧 `prepareConfirmedProjectPackage` 调用（不传 `assemblePackageInputs`）与旧无 opt-in 模板的 plan/正文/packet/模型调用次数逐字节不变；本入口只新增契约 `panel-confirmed-generation@1`，不改 `confirmed-project-plan@1`、`card-package-plan@1`、`panel-model-proposal@1` 既有版本。
- 边界与采用：真实模型调用/自然生成、真实 iframe 挂载与交互、S1–S3 **仍未验证**；入口只交付可 writer 的 plan 与机器消费描述，不得据此宣称已挂载/可玩。不执行来源 HTML/JS、不写产品域、不授生产 trust；main 唯一共享采用并批准生产 trust。
