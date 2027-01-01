# 旧工坊卡 author-rule 消费契约

让卡内初值、一次回复的状态候选和已提交面板使用同一份变量声明：工坊编译卡片，宿主解析与落账，客户端只显示已提交状态。

入口：`packages/compatibility/st-compat/legacy-workshop-card/index.mjs`。本契约描述当前供件及接入职责；本棒只写契约，不实现 ST Root、宿主或客户端消费者。

## 1. 调用顺序与唯一责任人

| 阶段 | 消费者 / 责任 | 调用与交付对象 |
| --- | --- | --- |
| 导入或适配卡片 | 工坊卡编译器 / ST Root 的卡适配入口 | 调用 `compileLegacyWorkshopCard`；向宿主交付 compiled、原卡版本及显式 panelBindings；保留原卡，不改样本 |
| 首次创建实例 | 宿主实例与存档 owner | 用 compiled.initialState 创建首次状态，并通过现有存储入口确认；恢复实例读取存档状态，不再套初值 |
| 接收助手回复 | 宿主回合 / 响应消费者 | 将原始累计回复和该回合基准状态交给 `parseLegacyWorkshopUpdate`；候选、块快照与证据交给同一落账 owner |
| 执行卡内骰子动作 | 宿主受控动作消费者 | 核对本卡骰子声明和动作权限，调用 `evaluateLegacyWorkshopDice`；将结果及 nextCursor 交给落账 owner |
| 确认消息、状态和随机游标 | 宿主落账 / 存档 owner | 校验作用域、revision、requestId、作者业务规则；原子提交并返回回执，成功后发布公开状态 |
| 显示已提交状态 | 客户端卡表面 / 槽位 owner | 调用 `renderLegacyWorkshopPanels`；消费 surfaces 与 trace，注册、挂载、刷新和撤销既有隔离表面 |

推荐客户端分开调用 render、registry.register、registry.mount，以便掌握槽位、刷新和清理。`registerLegacyWorkshopPanels` 仅是首次注册的便利入口，不是挂载或事务入口。

所有计算接口同步、无状态，不访问文件、模型、网络或存档。注册便利函数会调用传入的 registry，除此之外模块不改变外部状态。compiled 和返回对象没有冻结保证，消费者把它们当只读供件，不能原地篡改作者声明。

接口以抛出 Error 表示失败。消费者保留原错误对象及 cause；下列错误码来自已实现的校验，底层 JavaScript 或 registry 错误也原样传播，不能假设每个错误都有 code。

## 2. 来源字段表示作者规则，不表示提交许可

本供件属于 **author-rule 层**，来源标记的具体位置如下：

- compiled 顶层、templates、fields、gauges、普通 flags、variables、protocols、dice 和 adaptationItems 带 `source:'author-rule'`。
- 更新结果顶层、updates 每项、blocks 每项带 `source:'author-rule'`；candidate 是纯变量状态对象，不在变量内部塞 source。
- 表面结果顶层及 trace 每项带 source；surfaces 遵守既有注册器字段合同，**不额外添加 source**。消费者用 `trace.surfaceId` 关联表面来源。
- `evaluateLegacyWorkshopDice` 的结果带 source/sourcePath；低层 `rollLegacyWorkshopDice` 只做显式骰式计算，**本身不带 source**，也不证明骰式由卡作者声明。执行作者骰子用 evaluate 入口。

`sourcePaths/sourcePath` 是卡片声明定位，不是运行时磁盘路径。更新 span 的 start/end 是 JavaScript 字符串 UTF-16 索引，end 不包含在范围内；用 `sourceText.slice(start,end)` 取证，不把它当 UTF-8 字节偏移。

`source:'author-rule'` 表示解析依据来自卡作者，**不是模型数值已经真实发生或允许落账的认证**。补充检索只能在独立候选记录中使用 `source:'supplement'`，不能覆写 compiled、删掉作者必需字段、放宽约束或把补充内容伪装成作者规则。本模块不接受补充层覆盖参数。

## 3. 变量表：工坊编译，宿主初始化与恢复

### `compileLegacyWorkshopCard(card, { panelBindings = {} } = {})`

**调用者：**工坊 / ST Root 卡编译器。输入是已由导入边界解析、准入的 JSON 对象，不是文件路径、PNG bytes 或 JSON 文本；对象可为 `{data:…}`、`{character:…}` 或卡数据本体。本模块的 JSON 检查不替代导入边界的凭据检查和卡片授权。

读取 `uiTemplates/ui_templates` 及 extensions 内以 `ui_templates` 结尾的数组；启用模板按 order 排序，同 ID 且 JSON 序列化内容相同的镜像合并 sourcePaths，不同声明报冲突。

`panelBindings` 是按 templateId 索引的 `{field,label}[]`，由工坊明确选择，field 必须属于该模板变量。它将脚本依赖面板改为指定字段的被动只读投影，不代表原脚本、雷达或按钮已兼容。

**返回：**

```js
{
  contract: 'legacy-workshop-card/v1',
  source: 'author-rule',
  templates,       // 每项含 id/title/order/placement/updateMode、fields/initial、来源及适配状态
  initialState,    // { [templateId]: { [field]: 初始值 } }
  gauges,          // {templateId,id,label,min,max,initial,source}[]
  flags,           // {templateId,id,label,initial,kind:'card-state',source}[]
  variables,       // 其它类型字段，含 templateId/field/type/initial 及可用约束
  protocols,       // 已发现的公开逐行状态模板与必需字段
  dice,            // {id,notation,source,sourcePath}[]
  adaptationItems,
}
```

**状态意义与宿主责任：**

- 变量以 `(templateId,field)` 为身份；不同模板不能凭同名字段合成一个存档键。gauges 的 id 等于 field，完整类型约束在对应 template.fields 中。
- 有明确有限上下限的数值进入 gauges；boolean 进入普通数据 flags；字符串、枚举、数组、对象和无上限数值留在 variables。姜禾 day 为从1起的整数且无上限，不截成0–100。
- 描述仅在独立范围声明（如“信任 0–100”“范围：0–100”）时形成数值界限；事件增量、条件门槛及多档说明保持原描述，不取首段数字充当全域界限。显式minimum/maximum/min/max、整数及枚举约束仍验证。
- 初始对象优先于 schema default；缺少初值及 default 报错。首次创建才使用 initialState，恢复和普通回合必须传已提交 state。
- 此处 flags 不是权限 flag，没有 grantActions；不能直接塞进要求可信授权事件的 cooperative 权限账本。宿主消费普通卡状态，不伪造授权。
- `updateMode:'merge'` 与 `updateMode:'auto'` 均按原平台实际语义执行：深合并写叶子；编译产物保留作者原始声明值。原平台不消费该字段来选择更新行为，仅归一化保存（commit `9124647`，`assets/js/data-services.js:1058`、`assets/js/core-utils.js:760`）；实际更新由 `assets/js/data-services.js:1493–1543` 的 `applyUiTemplateUpdateListToTemplate` 无条件深写叶子。其它模式仍显式需适配，不默认变成 merge。

**失败：**`LEGACY_WORKSHOP_JSON/PATH/CARD/TYPE/INITIAL/VALUE/TEMPLATE/TEMPLATE_CONFLICT/UPDATE_MODE/BINDING/DICE`。没有成功返回就没有可采用的 compiled。需适配的作者脚本以 adaptationItems 返回，编译成功不能被计为该脚本功能成功。

## 4. 候选更新：响应消费者解析，落账 owner 决定采用

### `parseLegacyWorkshopUpdate(compiled, text, state = compiled.initialState, { streaming = false } = {})`

**调用者：**宿主响应消费者。compiled 来自同一卡版本，state 是该回合开始时的已提交模板命名空间状态；text 是**原始完整累计助手回复**，不是 display HTML、prompt 投影或单个 delta。流式期间每次都用同一基准 state 重算，不以上一次 candidate 当成新基准。

解析公开模板里的 `<name>…</name>` 和 `<<<NAME` 换行到独立 `>>>` 两种逐行 `key=value` 块。若没有识别到协议，不自动猜 JSON、自然正文或脚本约定。

- 书条按世界书启用条件排除 `enabled:false`、`disabled` 或 `disable` 为真的行；模板按模板编译条件排除 `enabled:false` 或 `disabled` 为真的行。停用声明不能提供协议、补充必需字段或改变其他模板的值。启用资格不等于当轮关键词命中。
- 模板协议仍只取 `uiTemplates ?? ui_templates` 中的 `variableSchema._update_rules`。按实际容器名和过滤前的原数组下标记录所有有效来源。同名协议沿用字段最多的一份确定必需行，字段数相同仍取先到者。来源路径只用于追溯，不能证明模板间共享。

**返回：**

```js
{
  source: 'author-rule',
  matched,         // 是否存在至少一个已成功解析的完整块，不代表值发生变化
  candidate,       // 完整 state 副本，尚未提交
  updates: [{ templateId, field, before, value, source, protocolId, span: {start,end} }],
  blocks: [{ protocolId, source, start, end, values }],
  deferred,        // 流式未结束的状态块/已识别开标记尾部
  sourceText,      // 完整输入原文
}
```

**采用规则：**

1. `streaming:true` 暂存未闭合块，不从该块生成候选；此前完整块可解析，但客户端不把 candidate 发布为权威状态。最终 `streaming:false` 重算一次，交付同一回合的候选。
2. 无完整块时 matched=false，candidate 等于输入状态的副本。matched=true 也可能只是回写原值，updates 包含映射项，不是仅包含差异。
3. 字段以绝对值覆盖，不把 delta 再加一次。完整块按原文出现顺序处理，后块覆盖前块的同名变量。
4. 仅声明的变量映射到 candidate；协议里的其它字段留在 blocks.values。`delta/flags` 不写 UI 变量、不执行授权。云养现场快照不自动写长期事实数组，opening_done 不推导 binding_status。
5. 已声明的额外数组/对象字段用 JSON 值解析；纯协议额外字段可作为文本保留。块解析不是未知字段权限许可。

例如，回复先在 `<ui_template_updates>` 中把班次写为 1，后在作者声明的快照中写为 2，终值是 2。调换两块的顺序，终值就是 1。

- 以本次候选的原文区间判定来源。作者声明的逐行 `<ui_template_updates>` 和通用模板读取器认出同一段时，沿模板的受保护区间和逐行值解码，保留作者必填、类型和范围约束。只生成一份块证据（`protocolId: 'kv:ui_template_updates'`，`authorProtocolId` 指回声明）和一次模板补丁。字符串定界引号不是字段值。不能把声明为逐行必填的区间改用 JSON 绕过检查。
- 已识别的 UI 开标签即使大小写或空白不同也绑定同一逐行声明。声明中仅供协议使用的字段以及 `delta/flags` 留作证据，不生成写入或回放步骤；既不属于声明也不属于变量的陌生 UI 键仍拒绝。其它逐行协议不在 UI 数据、思考区、注释和受保护代码中另起一次写入。
- 不同区间按出现位置应用。同一 `updates` 列表的多个成员即使写同名字段或同值，也按原次序记录。`steps` 记录原操作，`updates` 记录字段映射（一般模板补丁只列变化项），不能以任一长度推断操作次数。旧存档按原步骤回放，不用新解析器改写历史。

**失败与恢复：**

- `LEGACY_WORKSHOP_UPDATE`：坏行、重复键或输入不是文本；`LEGACY_WORKSHOP_MISSING`：完整块缺必需字段；`LEGACY_WORKSHOP_INCOMPLETE`：最终回复存在未闭合的已识别块。
- `LEGACY_WORKSHOP_VALUE`：类型、范围、枚举、日期、时间或编码不合法；`LEGACY_WORKSHOP_READONLY`：固定字段被改；`LEGACY_WORKSHOP_JSON/PATH/STATE`：状态或变量结构不合法。
- 任一完整块失败时本次函数抛错，不返回“前半可用”candidate；输入 state 未被修改。宿主保留原回复与原始错误，由现有回合失败/修复路径处理，不丢弃错误后称未更新为成功。

**宿主落账 owner 必须完成：**

- 在模块之外携带五维作用域 `workspaceId/runtimeId/workId/sessionId/branchId`、卡版本、expectedRevision 和 requestId；本函数没有这些参数，也不核验调用权限、取消或过期回合。
- 校验原卡中尚未程序化的业务约束，例如长期事实的真实性、数组追加/去重、绑定不回退、慢变量成长边界；类型解析通过不能替代这些判断。若还没有对应执行器，明确列适配依赖，不把它签成完整语义还原。
- 通过已有唯一提交入口落账；对需要保存的原始消息、候选状态、块快照及骰子游标使用同一回合提交语义。拒绝/取消/过期或未确认回执时维持旧已提交状态，不发布候选面板。

## 5. 种子骰子：宿主动作入口执行，落账保存游标

### `evaluateLegacyWorkshopDice(compiled, id, { seed, cursor = 0 })`

**调用者：**宿主受控卡动作入口。id 必须来自同一卡的 compiled.dice；seed 为显式非空字符串或安全整数，cursor 为非负安全整数。宿主确定动作授权、种子归属及 requestId，不让模型自行换骰式或通过反复请求挑结果。

**返回：**

```js
{
  id, source: 'author-rule', sourcePath,
  notation, seed, cursor, nextCursor,
  rolls, modifier, total,
  rng: 'legacy-workshop-counter32/v1',
}
```

`notation` 取卡声明，不受 options 覆盖；每个 rolls 值在1到骰面数之间，total 是骰点之和加 modifier。同一 RNG 版本、骰式、seed、cursor 可复放。拒绝采样可能多消耗游标，下一次使用返回的 **nextCursor**，不能简单用 cursor+骰子数代替。

**失败：**未声明 id 为 `LEGACY_WORKSHOP_DICE_UNDECLARED`，非法骰式或不安全总和为 `LEGACY_WORKSHOP_DICE`，种子/游标无效为 `LEGACY_WORKSHOP_SEED`。函数不保存游标，也不据 total 自动设定胜负、扣资源或更新变量。

### `rollLegacyWorkshopDice({ notation, seed, cursor = 0 })`

这是底层计算接口，供受控工具或确定性夹具使用，不检查卡声明和动作权限。返回上述计算字段，但无 id/source/sourcePath。

骰式为无空格的 `NdM±K`；N省略时为1，N范围1–1000，M范围1–4,294,967,296，K为安全整数，结果总和须为安全整数。种子/游标和错误语义同上。卡骰子消费者优先用 evaluate，不将任意 roll 结果标为 author-rule。

**宿主责任：**同一动作重试复用已确认结果；把 seed、cursor、nextCursor、notation、rng 与结果一起保存。冷恢复继续旧游标与旧 RNG 版本。若动作未提交，是否重试及如何保留随机记录由现有动作事务决定，不让客户端先推进权威游标。通过已有规则解释胜负及数值影响后再落账。

## 6. 声明静态表面：客户端生成、挂载与刷新

### `renderLegacyWorkshopPanels(compiled, state = compiled.initialState)`

**调用者：**客户端表面 owner。正式游玩传入宿主最新**已提交**状态；默认初值仅用于首次预览或新实例。输入状态的模板字段须符合 compiled.templates 的类型与范围。

**返回：**

```js
{
  surfaces: [{ id, kind: 'inline_card', title, html, css, actions: [] }],
  trace: [{ surfaceId, templateId, source: 'author-rule', sourcePaths,
            placement, order, mode, fields }],
  adaptationItems,
  source: 'author-rule',
  requiresIsolation: true,
}
```

surface.id 为 `legacy-workshop-${templateId}`。列表按模板 order 排列；原 placement 留在 trace 供槽位选择，函数不决定宿主 DOM 插入点。mode 为 `original-static-template` 或 `explicit-declarative-projection`。

- 纯模板占位按 HTML 转义，CSS 单独返回；既有静态白名单限制仍生效。
- HTML 原为空且没有显式绑定时无表面；不要补一个假的面板。脚本依赖模板没有 panelBindings 时返回适配项与无表面，不输出删除脚本后仍显示旧占位值的残壳。
- 出现静态白名单移除项时，相应模板列入 `unsafe-static-template`，该模板不返回 surface。其它可用模板可正常返回；客户端同时呈现适配状态，不把缺失表面忽略掉。
- 输出没有作者 script、动作授权或自动状态订阅；`data-card-state` 是字段标记，不使已有 DOM 自行刷新。

**失败：**`LEGACY_WORKSHOP_STATE/VALUE/JSON/PATH` 表示输入状态有误；`LEGACY_WORKSHOP_BINDING` 表示模板引用未知变量；独立 CSS 检查可原样抛 `DISPLAY_CSS`。渲染函数不注册或挂载任何表面，失败不会撤销当前仍可用的已挂载面板。

### `registerLegacyWorkshopPanels(compiled, state, registry)`

**调用者：**客户端首次表面注册者。registry 必须是现有、同作品作用域的隔离注册器，提供同步 register 方法。先调用 render，然后逐项 `registry.register(surface)`，最后返回同一个表面结果。

没有 registry.register 抛 `LEGACY_WORKSHOP_SURFACE`；registry 自身的错误原样传播。此循环**不具备注册事务或回滚**：后一个注册失败时，前面成功的注册可能已存在。消费者跟踪实际注册，负责清理，不把一次抛错解释成“全都没有注册”。

**客户端表面 owner 必须完成：**

1. 向现有注册器提供宿主公开投影与受控动作桥，保证作用域一致；本模块不建立 MessageChannel、bridge、能力 gate 或任意同源权限。
2. 依据 trace.placement/order 选正确槽位，调用 registry.mount。无法映射作者位置时记录具体冲突并走已定适配/原生兜底，不自行改位置。
3. 保持现有 CSP 与隔离，将 html/css 放入受控表面，不插入壳的主文档。不得因为静态模板被拒绝就改用卡脚本直执行或拆沙箱。
4. 订阅已提交 revision，重新 render 并更新显示。当前 registry 拒绝重复 ID 注册；使用其 `unregister(id)` 完成旧表面的清理后再 register/mount，或使用消费者另行实现且已验证的更新路径。模块没有增量刷新接口。
5. 撤销作品、切卡、退出时调用挂载句柄 unmount 或 registry.unregister/dispose，并释放消费者自己的订阅。模块没有自动清理客户端资源。

## 7. 接入交付与验收归属

工坊交 compiled 时同时交卡版本、panelBindings 和原卡定位；宿主交客户端的是已提交 revision 的公开变量投影，不是仅一个 candidate。source、协议 span、字段身份、骰子 RNG/游标与落账回执进入可检索证据记录；完整原卡和原回复由既有存储边界持有，不把模型文本晋升为可执行脚本。

本目录测试 `tests/compatibility/legacy-workshop-card.test.mjs` 已覆盖供件声明、真实初值/模拟更新、静态生成内容、错误和种子复放；本棒未重跑未变更的代码测试。接入 owner 验证自己的真实消费：一次回合的候选进入唯一提交入口、失败维持旧值、客户端在确认后显示同值、同动作不重掷、冷恢复不重复初始化。这些验证随实际接入执行，不以文档交付代替。

与 ST Root 对齐时沿用本契约的六个导出函数、templateId/field 身份和 source 旁路规则。世界书、正则、卡脚本 API 由各自 owner 的接口消费，本模块不再实现第二套引擎。

原脚本手机/雷达/按钮、自然正文推断、长期事实真实性等适配仍按 `INVENTORY.md` 和 `DELIVERY.md` 记录，由对应卡适配/宿主 owner 承接，不转嫁给静态表面生成器。
