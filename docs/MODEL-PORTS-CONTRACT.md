# 金线第 3 步：合流 owner 供应同一模型目录、默认与调用能力

玩家在设置里配置接口后，打开游玩页模型菜单，直接看到目录并选择下一条消息的模型。空目录显示“尚未配置模型”；已配置并可解析的选择显示“已绑定：sta1n / deepseek-v4.1-flash”。请求失败不换模型、不自动重试。

## 本棒交付与实际实例消费

当前供件是 `rph-0.2-model-provider.mjs` 的自研 HTTP 模型工厂与进程内凭据、`ModelConnectionSettings.tsx` 的临时凭据输入提示，以及已交付模型菜单的真实目录与绑定状态。实际实例接线由合流 owner 负责；本棒不改 bootstrap、supervisor、assemble 或 0.1 现场。前棒 `rph-0.2-model-reference.mjs` 与独立 native Host 的实证在下文单列历史来源。

现有 `rph-0.2-bootstrap-model.mjs` 的默认 owner 会使用 `model-credentials.json` 保存明文值。该实现是待替换旧路，本棒不调用它；新绑定消费自研工厂的内存凭据，不要求原 `credentials` 服务。目录兼容 flat 不代表允许依赖该明文实现。

## 当前凭据契约：仅本次运行有效

2026-11-28 最新裁决：0.2 不等外部 credentials owner，用户在设置页填写的凭据经当前认证 HTTP 入口提交到模型工厂的内存引用中。本次运行内可调用，`dispose()` 清空引用，重启后显示未配置。凭据不写明文文件、加密文件、浏览器存储或日志；不提供“记住密码”。设置字段旁明确显示“凭据只保留到本次运行结束”，提交成功提示“凭据已用于本次运行”，不提示已保存到磁盘。

工厂省略 `credentialReference` 时自己构造进程内引用表，无需另一 owner。设置调用 `models.ports.settings.replaceKey(providerId, draft)`；只提交用户明确输入的 Key，填入后清空客户端草稿，再读当前状态与目录。供给构造也可显式接收 `{sta1n: userEnteredKey}` 作为 `credentialReference` 的初始值，值仅复制到进程内 Map。现有 capability 形式保留作原 caller 的显式供应，0.2 正常路线不要求它。

### 设置页直接显示可用状态

在“模型连接”填写接口地址、Key 与主模型后提交，页面从当前设置与默认选择回读结果，在表单顶部持续显示“已配置：sta1n / 模型名”，不只显示成功通知。只有该选择的提供方凭据可用、接口有效且目录包含该模型时才显示已配置；仅有已保存的模型 ID 不代表可发送。

- 首次未配置：显示“未配置模型，无法开始游玩”，主按钮“配置模型”将焦点移到填写入口。
- 已配置：显示完整提供方与模型 ID，提供“替换凭据”和“清除本次凭据”。替换保留当前连接，直到用户显式提交新 Key；清除成功后重新读取设置和目录，立即显示未配置。
- 冷启动仅保留默认选择而 Key 已失：显示“本次运行未配置模型，请重新填写”，提供“重新填写凭据”。密码字段旁一直注明“凭据只保留到本次运行结束”。

三态由当前 `read/readCatalog` 与默认选择判定，不在浏览器存储里记录曾填过 Key。清除后的本次界面不将剩余默认选择误报为冷启失效；新运行仍须重新填写。凭据已填但尚未选择主模型时显示“请选择主模型，完成配置后才能游玩”，不冒充已配置。

既有 `saveEndpoint(id, revision, endpoint)` 对本模块拥有的进程内凭据提供方开放非秘密接口修改，使用回读修订号检查冲突；地址不允许用户名、密码、查询参数或 fragment。修改只作用于当前供给进程并可从 `read` 回读，不新增配置文件或 HTTP 路由。既有 `replaceKey(id, '')` 清除指定引用，非空值替换该引用；`read` 立即返回新的 `keyState/active`，`readCatalog` 立即移除不可用模型。显式供应的只读外部凭据能力保持只读。

## 在 0.2 进程内构造：使用自研薄 HTTP 模型供给

### 三步用法：构造、选模型、流式发送

```js
import { createModelPortsFromConfig } from './rph-0.2-model-provider.mjs';

// 1. 在当前 Node 进程构造，工厂自行拥有内存凭据引用。
const models = createModelPortsFromConfig({
  providers: [{ id: 'sta1n', baseURL: 'https://sta1n.ai/v1', protocol: 'openai',
    models: ['deepseek-v4.1-flash', '[ASP]gemini-4-hydrogen'] }],
});

// 2. 用户明确提交设置后，内存凭据使两个模型可用；选择唯一模型 ID。
await models.ports.settings.replaceKey('sta1n', userEnteredKey);
const directory = await models.listModels();
await models.saveDefault('deepseek-v4.1-flash');

// 3. Node 原生 fetch 发 Chat Completions，逐段消费正文；退出时释放。
try {
  for await (const chunk of models.createClient().stream({
    messages: [{ role: 'user', content: '今晚还有空房吗？' }],
  })) if (chunk.type === 'text-delta') showText(chunk.text);
} finally { await models.dispose(); }
```

数组 config 的 `protocol:'openai'` 使用 `/chat/completions`；`baseURL` 含 `/v1`。省略提供方自己的引用名时，使用其 `id` 作为内存引用键，不派生或读取环境 Key。`listModels()` 可读全部可用模型；`resolveModelInfo(id)` 接唯一模型 ID。这个不含 `dataRoot` 的最简入口只保当前进程的默认选择，不落盘。可选 `dataRoot` 仅让原模型选择沿现有文件 CAS 持久化，凭据仍只在内存；冷启保选择但不能发送，必须重新填写凭据。

2026-11-28 后续合流核实：336 文件候选不含 `@deepseek-ai/*`，便携包仅自带标准 Node。协调者据此裁决不为模型引入第三方运行时；下述原 native ctx 方案保留为前棒证据，不再是 0.2 发行接线方案。

正式入口为 `rph-0.2-model-provider.mjs` 的 `createModelPortsFromConfig({dataRoot,providers,credentialReference})`。这是我们的模型供给层：静态项目模块加 Node 自带 `fetch`、Web Streams、AbortController，不加载外部模块，不连接 0.1 进程，不复制第三方包结构。

```js
import { createModelPortsFromConfig } from './rph-0.2-model-provider.mjs';

const models = createModelPortsFromConfig({
  dataRoot,
  providers: { sta1n: {
    baseURL: 'https://sta1n.ai/v1', api: 'openai-responses',
    credentialReference: 'STA1N_API_KEY',
    models: ['deepseek-v4.1-flash', '[ASP]gemini-4-hydrogen'],
  } },
});
// 交原宿主入口 models.ports；模型默认服务交 models.readDefault/saveDefault。
// 退出必须 await models.dispose()。
```

工厂的内存引用能力导出为 `createMemoryCredentialReference(initial)`，可独立构造后经 `credentialReference` 传给同一工厂；它不是文件路径：

- `describe(reference) → {configured:boolean}`：只读引用是否可用；未供应或返回未配置时目录没有可调用模型，发送报 `MODEL_NOT_CONFIGURED`。
- `set(reference,key)`：只更改 Map，没有文件操作；`clear(reference)` 清除一个引用，`clear()` 清除全部引用，`dispose` 清空并拒绝后继写入。
- `withAuthorizedRequest({reference,url,init},send)`：内存引用能力临时附 Bearer 认证后调用一次 `send(authorizedInit)`；本供给层的 `send` 用 Node 原生 fetch 请求固定 URL。它不返回 Key，不将认证 headers 放进回执、日志或文件，不允许重投。

合流只需把工厂 `ports` 接原认证设置与发送入口，不再供应外部凭据 owner。本模块不读取环境、用户文件、旧 `model-credentials.json`，未填写时保持未配置。

工厂返回 `listProviders/listModels/resolveModelInfo/readDefault/saveDefault/createClient/dispose`，以及与当前宿主同形的 `ports={settings,transport,assertModelSelection}`。默认复用当前实例 `rph-0.2/main-model.json` 和原 CAS 服务，是原一个默认权威，不增加新默认文件。`createClient(selection)` 固定一次选择；省略选择则在每次请求开始读取最新已保存默认。保存默认是明确动作，工厂构造不会自动联网或选择首模型。

```js
const before = await models.readDefault();
await models.saveDefault({ expectedRevision: before.value.revision,
  selection: { provider: 'sta1n', model: 'deepseek-v4.1-flash' } });
const client = models.createClient();
for await (const chunk of client.stream({
  messages: [{ role: 'user', content: '今晚还有空房吗？' }], maxTokens: 4096,
})) {
  // text-delta: chunk.text；usage: chunk.usage；finish: chunk.reason.kind === 'stop'
}
```

`client.complete` 聚合相同流，返回 `{text,usage,elapsedMs}`；未上报用量保留 null。原 HTTP 设置端消费 `ports.settings.read/readCatalog/saveEndpoint/replaceKey`，本模块内存凭据对应的非秘密地址可修改，显式只读外部能力仍保持只读；内存凭据标注 `credentialRetention:'process'`，`replaceKey` 不发模型请求。`transport.open/close` 为无独立连接的请求入口，资源释放由整个工厂 `dispose` 负责。

支持 `openai-completions` 的 Chat Completions SSE 与 `openai-responses` SSE；正文、工具调用、用量和正式终态分开读取。HTTP 非成功保留 status，原协议错误保留 code，不自动重试、不换模型；缺正式成功终态或输出截断报错误。`ports.transport.run` 供应一次模型请求，工具执行、授权检查及后续回合由调用方负责。

### 输出预算遵从模型目录

调用方省略 `maxTokens` 时，工厂在完整消息及工具声明组装后计算实际输出预算：已声明 `max_output_tokens` 时取该能力上限；未声明时取 32768，并记录 `MODEL_OUTPUT_CAP_UNKNOWN`。已知 `contextWindow` 时，再取上述预算与估算上下文剩余的较小值。例如声明输出 384000、窗口 1048576 且本次输入占用 50000 时，实际发送 384000；剩余仅 12000 时发送 12000；能力及窗口都未知时发送 32768。描述符可以写为 `{ id: 'deepseek-v4.1-flash', contextWindow: 1048576, max_output_tokens: 384000 }`，数组和对象提供方配置均可使用，目录回读保留这两个能力字段。

`maxTokens` 必须为正安全整数；超过已声明的 `max_output_tokens` 或上下文剩余时，继续报 `MODEL_OUTPUT_CAP_INVALID`。上下文剩余为声明的 `contextWindow` 减去当前完整消息及工具声明的 token 估算，复用已有 `dsh-worldbook-budget.mjs`，不额外预留空间。估算不是提供方 tokenizer 的精确计数；提供方实际拒绝仍保留原错误。

正式游玩遇到本机容量预检拒绝时，保留 `MODEL_OUTPUT_CAP_INVALID`，回执另带 `error.capacity`。`reason:input_exhausted` 表示估算输入已占满窗口，单独调输出无效；`output_limit` 表示显式请求超过模型声明的输出上限；`remaining_limit` 表示窗口还有空间但不够本次请求。数值只含可核的 `inputTokens`（估算）、`contextWindow`、`maxOutputTokens`（声明）、`requested`（显式值），未知或未指定的不补。不是供应实收或用量。旧宿主或其他同码错误可无此对象，不按提示文本猜原因。只有 `modelInvoked:false` 且 `saveState:not-committed`、无冲突时可称未发未提交；已调用、结果不明或缺证先查原号，不因容量拒绝自动重发。

显式请求值保持原值，不自动缩减；无可用上下文或显式值超过声明上限、上下文剩余时仍报 `MODEL_OUTPUT_CAP_INVALID`。未声明 `max_output_tokens` 时记录 `MODEL_OUTPUT_CAP_UNKNOWN` 日志及实际发送预算；未声明 `contextWindow` 的旧调用继续可用，不猜测窗口。桌面 `discover` 将 `/models` 返回的 `contextWindow`（或 `context_window`）与 `max_output_tokens` 保存为模型描述符；设置表单及发现结果仍返回原模型 ID 列表，能力目录返回描述符。

Agent-Tavern 主笔、续写和结算默认不指定输出值，宿主保持省略，交给同一模型端口按当前目录和本次完整请求取预算；设定注入在组装阶段按 32768 预留输出空间，显式预算仍按原值预留。工具回执和结算 JSON 语法重试新增消息后，每次重新计算剩余上下文。reasoning 与可见输出可能共享提供方的输出预算，推理档位按下述模型能力契约选择，不能据此假定提供方不计 reasoning；结算默认不再受 4096 限制。

结算请求的 `authoritativeState` 完整保留当前状态。`outputExample` 只给完整最小输出形状（`stateDelta: {}` 和原选项），不再复制任何字段的当前值；`stateDeltaExamples` 每种可写字段类型取一个示例，给出 `key`、`type`、`operations` 及 `stateRef: ['authoritativeState', key]`。普通协议的操作为 `set`，数值类型另有 `add`；原作者 `merge` 协议只标 `merge`。`stateRef` 是输入中的读取位置，不是 JSON 引用执行器，也不准出现在实际状态提案里：模型仍须按正文事实填写原协议要求的实际值，数值、数组、对象及 JSON 编码字符串类型不变。只读字段不出示例，空状态仍须给原选项。

这个提示契约对大小状态卡统一生效，只删除示例中的重复值；状态 schema、字段规则、正文、作者规则、选项和提交校验不变。I041 的旧独立补测曾使用12000工程预算而未发出模型请求；2026-12-02 已撤掉该注入字段，后续大卡按卡规则完整注入，测试规模通过 `recentTurns` 与模型窗口选择控制，见 `agent-tavern-setting-carrier-20261130.md`。

参考/复用自：dsh-tavern:`tavern-plugin/lib/domain/worldbook-activation.js`（许可 AGPL-3.0，既有移植 `packages/agent-tavern-runtime/vendor/dsh-worldbook-budget.mjs`）；自写理由：接入现有模型目录与输出预算，不重写 token 估算。

### 工具声明、流式调用与工具结果回送

调用方传入当前协议的标准 JSON `tools` 数组，本层原样放入请求体，不从执行函数生成声明、不改 schema。Chat Completions 使用 `{type:'function',function:{name,description,parameters}}`；Responses 使用 `{type:'function',name,description,parameters}`。未传 `tools` 时不发该字段；旧 caller 的空 `{}` 仍表示没有工具，非空 handler 对象须由调用方转成声明数组，不能让 JSON 序列化静默丢掉 execute 函数。

```js
const result = await models.createClient().complete({
  messages: [{ role: 'user', content: '查阅设定后再回答。' }],
  tools: [{ type: 'function', function: {
    name: 'readSetting', description: '查阅指定设定',
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  } }],
});
for (const call of result.tool_calls ?? []) {
  // 标准形状：{id,type:'function',function:{name,arguments}}。
  // arguments 是完整原始 JSON 字符串；validateCall 接收 call.function，无需重拼片段。
  const checked = validateCall(call.function);
  // 授权、执行以及再次调用模型由上层决定。
}
```

`stream` 将 Chat 的 `delta.tool_calls` 按 `index` 聚合（支持多个调用交错分片），在正式成功终态后、`finish` 前逐个发出 `{type:'tool-call',toolCall:{id,type:'function',function:{name,arguments}}}`。Responses 的 `output_item` 与 `function_call_arguments` 事件也归一成相同调用形状，使用 `call_id` 而非 item ID 关联工具结果。`finish.reason.kind` 为 `stop` 或 `tool_calls`；`complete` 在有调用时返回 `tool_calls` 与 `finishReason`，只有工具调用、没有自然正文仍是合法成功。`ports.transport.run` 同样保留这些字段，不丢弃工具结果。

回送时供应完整助手调用与对应工具结果：

```js
const nextMessages = [
  ...messages,
  { role: 'assistant', content: result.text || null, tool_calls: result.tool_calls },
  { role: 'tool', tool_call_id: result.tool_calls[0].id, content: JSON.stringify(toolResult) },
];
```

Chat 请求保留 `tool_calls/tool_call_id`；Responses 映射为标准 `function_call` 与 `function_call_output` 输入项。已有 `text` 文本别名继续可用。模型供给不执行工具，不把 arguments JSON 解析为业务对象；业务 JSON/授权由 `validateCall` 等上层检查。

工具声明非 JSON 数组或含函数等不可序列化内容时报 `MODEL_TOOLS_INVALID`；消息角色、工具结果关联 ID 或助手调用形状不合法时报 `MODEL_MESSAGE_INVALID`，均在联网前拒绝。调用分片缺 `index`、函数名称或调用 ID，或重复 ID/不支持的调用类型时报 `MODEL_TOOL_CALL_INVALID`；缺正式终态仍报 `MODEL_STREAM_NO_FINISH`，截断报 `MODEL_OUTPUT_INCOMPLETE`，不输出半个可执行调用。HTTP 错误保留 status、上游协议错误保留 code；不重试。工具 arguments 即使不是有效 JSON 也保持原文交上层校验，不在本层擅自修补。

运行档位 `fast/standard/deep` 与 `reasoning.requested` 属于运行系统内部管线，决定运行系统执行哪些步骤，由 Living/runtime 自己消费。模型 transport 不把它们变成 `reasoning_effort` 或 Responses `reasoning`，也不据此切换模型；运行档位不是提供方推理参数的默认值或映射来源。

Agent-Tavern 主笔、工具后续调用、续写、本人问答与结算在 generation boundary 读取所选模型的能力目录。主笔等原声明的档位在支持范围内时保留；原 `off`/`none` 声明若不被支持，优先采用目录中的 `off`，其次 `none`，均没有时采用目录列出的最低档位。结算同样优先关闭推理，否则采用最低档位；不按模型名称猜测支持范围。其它显式档位被目录明确排除时，在发送前报 `MODEL_REASONING_UNSUPPORTED`，不悄悄替换用户的强度。无能力信息时，原 `off`/`none` 自动声明省略，让提供方采用自身默认值；其它显式声明继续原样传递，结算仍省略参数。未知能力不猜测 `low`，也不阻断旧的无目录调用。

Chat Completions 默认发送 `reasoning_effort`，Responses 发送 `reasoning: { effort }`；没有声明时，主笔不增加推理字段，原输出预算不变。提供方明确拒绝推理档位时，错误保留 HTTP status，并以 `MODEL_REASONING_UNSUPPORTED` 和可供客户端直接展示的 `publicMessage` 说明“这个模型不支持当前推理档位”；不重试、不换模型。普通服务错误与内容拦截保持原分类。

使用 Magpie 等在 Chat Completions 接受嵌套 `reasoning` 的端点时，提供方配置须显式写 `reasoningParameter: 'reasoning'`（数组和对象配置均支持）；标准 Chat 端点可省略，或写 `reasoningParameter: 'reasoning_effort'`。桌面默认模型 owner 同样将非秘密 `model-provider.json` 中的该字段交给工厂。该配置只选择已声明推理参数的字段形状，不产生默认强度。2026-12-01 用同一份历史失败结算消息实测：Magpie 接收 `reasoning_effort: 'off'` 后仍报告 1267 个推理 token，因此该端点必须使用其 `reasoning` 参数，不能将 HTTP 成功视为关闭推理生效。

`dispose()` 先关闭新调用并清空内存引用，再取消当前请求和 reader，等待实际资源释放；重复调用同一关闭结果。显式供应的原只读外部能力保借用生命周期；显式供应本模块内存能力的调用者也同意由工厂清空它。合流将本模块及其静态项目依赖纳入新的发行库存，不增加第三方运行时包。

## 前棒：同一 native ctx 的引用注册证据

合流 owner 向引用 helper 供应当前实例的 `settings`、`configEditor`、`credentials`、`llm`、`agentDefaultModel`、原 `credentialRef` 构造器、授权检查，以及原 PiAi / AgentDefaultModel 的 namespace ID。helper 不从文件或环境读取 Key，也不调用凭据的 `get/set`；只通过 `describe` 确认已有引用配置。

`registerDesktopReferencedModels` 按原 Settings 修订号写入 `providers.sta1n` 的五个字段：`displayName`、`baseURL`、`api`、`apiKeyEnv`、`models`。保留已有其它配置字段；目录必须重读并通过 `listProviders/listModels/resolveModelInfo`。然后用原默认 namespace 对应的 ConfigEditor entry 保存同一选择，并在原写锁回调内核开始时读取的默认 revision；冲突不覆盖。该入口沿原默认 owner 语义删除旧推理强度，不能用 Settings `unset`，因为后者会恢复继承的旧强度。最后核对 `agentDefaultModel.currentSelection()`，不额外创建 `main-model.json` 权威。

本次引用与路由：

```js
{
  provider: 'sta1n', baseURL: 'https://sta1n.ai/v1',
  api: 'openai-responses', credentialReference: 'STA1N_API_KEY',
  models: ['deepseek-v4.1-flash', '[ASP]gemini-4-hydrogen'],
  defaultModel: 'deepseek-v4.1-flash'
}
```

`openai-responses` 是现有 official connection 实际采用的 OpenAI 兼容协议。未配置引用时 helper 在任何写入前报 `MODEL_CREDENTIAL_REFERENCE_UNAVAILABLE`；namespace 缺失时报具体缺口。合流 owner 必须绑定能解析该原引用的凭据服务，不能将明文值作为参数、环境变量或 JSON 文件补进来。

合流在已授权宿主内调用一次（namespace ID 从本实例原 Settings descriptor 取得，不固定照抄测试 ID）：

```js
import { registerDesktopReferencedModels } from './rph-0.2-model-reference.mjs';

await registerDesktopReferencedModels({
  settings: ctx.settings, configEditor: ctx.configEditor,
  credentials: ctx.credentials, credentialRef,
  llm: ctx.llm, agentDefaultModel: ctx.agentDefaultModel,
  assertAccess, providerSettingsNs, defaultSettingsNs,
});
```

此 helper 消费原生服务，不消费 `Remote` 的 `{ok,value}` 包装。客户端 Remote 继续由原认证入口供应；不得把 helper 暴露成 renderer 可直接取得 native ctx 的接口。配置提交后目录解析失败时保留原错误与已提交目录，默认未写；原默认冲突报 `MODEL_REFERENCE_DEFAULT_CONFLICT`，需要用户重读后明确提交，不自动重试。

## 双模型 modelPorts 的最小供应

合流 owner 交自研工厂的 `ports`；其 `settings.readCatalog`、`assertModelSelection`、`transport.run` 消费同一个本次运行内存引用和双模型 config。`readCatalog` 不发生成请求；`transport.run` 用收到的 provider/model，不把 Gemini 选择静默改为 DeepSeek。默认仍只由一个 owner 保存。

`OriginalModelQuick` 兼容下面两种成功回执。

推荐的 groups 形状：

```js
{ ok: true, value: {
  defaultRoute: { provider: 'sta1n', model: 'deepseek-v4.1-flash' },
  routableProviders: ['sta1n'],
  groups: [{ id: 'sta1n', name: 'sta1n', models: [
    { id: 'deepseek-v4.1-flash', name: 'deepseek-v4.1-flash' },
    { id: '[ASP]gemini-4-hydrogen', name: '[ASP]gemini-4-hydrogen' }
  ] }], failures: []
} }
```

当前 0.2 owner 的 flat 形状：

```js
{ ok: true, value: [
  { provider: 'sta1n', model: 'deepseek-v4.1-flash' },
  { provider: 'sta1n', model: '[ASP]gemini-4-hydrogen' }
] }
```

两者选择的最小子集分别为 `groups[].id + models[].id`、`provider + model`。`name` 缺失时显示 ID；groups 的 `routableProviders` 存在时只显示其中的路由；flat 本身是 owner 公告的可用路线。只有目录中的明确选择或目录中的默认才显示“已绑定”。flat 未公告默认时，不猜第一项为默认，提示选择已配置模型。

菜单打开后读取一次当前 service 目录；刷新是显式动作。来源替换、卸载及读取期间不使用过期目录；旧选择不在最新目录时显示“原选择不可用”，不改变保存的选择。旧 service 没有目录能力时准确显示“当前宿主未提供模型目录”。

## 三问自检与登记

| 现象 | 影响范围 | 最小修正 | 是否通用 |
|---|---|---|---|
| 已装旧菜单写死占位；维护源只手动读取、未展示可核绑定 | 游玩页下一条消息模型选择 | 打开菜单读真实目录，空态、错误、绑定状态各自明确 | 是 |
| 原 Quick 只读 groups，0.2 owner 返回 flat | 同一模型菜单的两个真实目录来源 | 客户端兼容两种形状；合流供应统一模型身份 | 是 |
| 原默认字符串不等于已注册可调用 | native Host 注册与首条发送 | 原 Settings CAS 注册、重读/解析、单一原默认保存 | 是 |
| 0.2 默认实现保存明文 Key | 当前实例模型接线 | 合流改交原 credentials 引用或双模型引用式 modelPorts | 是；本棒不调用旧实现 |
| 336 库存没有第三方模型运行时，0.1 ctx 不能跨进程传入 | 0.2 host-runner 的进程内模型构造 | 静态自研 HTTP 工厂；自行维护内存引用，未填写则未配置 | 是；不增加第三方运行时 |
| 0.2 没有外部安全凭据 owner，继续等待会卡住首条消息 | 当前设置提交与运行内发送 | 工厂自己维护内存引用，设置显式临时凭据提示，退出清空 | 是；记住密码另立项 |

验收分开记录：具名 Mock 的失败/边界回归、E 盘原 Settings/ConfigEditor/PiAi 的真实注册与模型消息、实际实例消费。真实票为 DeepSeek 一条消息，最多两次 SDK、4096 输出上限、retry 0；Gemini 仅目录与选择。本棒报告记录 Token、耗时与原错误，实际实例接线由合流 owner 消费后验收。
