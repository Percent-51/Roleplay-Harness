# 工坊：创作记忆、健康诊断与 SDK v2 工程

三项能力都操作工坊工作副本，不读玩家存档，不直接发布作品。宿主负责认证、原有提案审批和工作副本修订；不得让模型或浏览器指定磁盘根、切换作品身份或代作者确认。

## 主宿主接入顺序

以下是模块接口，产品端尚未注册新路由。`rph-0.2-workshop-host.mjs` 的 `createDesktop02WorkshopHost` 负责工作区根、路由与关闭等待。不要从它的旧式 `works` 列表反推原生草稿；用 `workshop-skills.mjs` 创建或打开的 `{scope:{runtimeId,workId},card,revision}`，或授权编辑端口的完整 `readSource()`。`runtimeId` 取 `sillytavern`、`agent-tavern` 或 `cooperative-rp-runtime`。

在 `batch1-02-agent-bridge.mjs` 创建工坊 harness 时绑定身份。创建时机早于当前轮 `authoringPort` 的取得，因此在回调内按绑定的 `scope` 重新取端口，读取前后核对当前授权与端口身份。返回原始对象，不传列表摘要、裁剪后的提示词或运行中存档。

```js
const harness = await createAgentHarness({
  root: sessionRoot, compaction,
  authorMemory: {root: authorRoot, workId: `${scope.runtimeId}:${scope.workId}`, tokenBudget: 768},
  async readWorkshopSource() {
    const {card, revision} = await readCurrentAuthorizedDraft(scope);
    return {runtimeId: scope.runtimeId, card, revision};
  },
});
```

`readCurrentAuthorizedDraft` 代表宿主现有读稿与身份检查。沿用 `harness.tools` 合并和 `compactAgentMessages`，在 `workshop-tool-discovery.mjs` 的引导模式登记 `search_author_memory`、`propose_author_memory`、`audit_workshop_health`。未绑定作品的对话不挂这三个工具。切换作者或作品时关闭原 harness，以新的会话根重建；不要跨作品复用历史、子任务和附件。

## 长期记忆

`authorRoot` 是每位作者跨会话的私有目录，置于编辑、附件、导出目录之外。`style.json` 只存作者风格及对应提案；`works/<编码后的作品身份>/memory.json` 存单作品资料。草稿阶段用稳定草稿身份，不用标题或会话 ID。作者全局提案也只能在提出它的作品内处理。持久化复用 `vendor/scope-json-store.mjs`，同进程按文件串行更新；多进程必须由同一个宿主协调写入。

作者界面使用 `harness.authorMemory`：`list({scope,query,tags,offset,limit})`、`get({scope,id})`、`propose({scope,op,id?,expectedRevision?,entry?})`、`pending({scope})`、`decide({scope,proposalId,approve})`。`scope` 取 `author` 或 `work`，前者仅 `style`，后者为 `decision/redline/character/foreshadow`。`op` 取 `create/update/delete`；更新是部分字段，更新、删除须带当前修订。`entry` 支持 `kind,text,tags,pinned`。仅可信作者操作可批准或驳回不可变提案；批准时再次比较修订，冲突须重读。模型只得到检索与提议工具。

- 新建必填 `kind,text`，正文最多 2000 字，标签最多 12 个、各 40 字；检索取所有关键词和指定标签的交集，置顶优先，默认 20 条、最多 50 条。`list` 返回 `{total,items}`。
- 双端按作用域分栏，展示提案 `{proposalId,workId,scope,op,before,after}`，特别标明全局风格会影响其他作品。确认请求只传作用域、提案 ID 和布尔值，不回传可篡改的正文。`AUTHOR_MEMORY_CONFLICT` 时重新读取原条目并新提议；`AUTHOR_MEMORY_PROPOSAL` 表示提案不属于当前作品或已处理。拒绝、待处理项均不进入检索和摘要。
- 系统规则与压缩器保留的作者红线仍在前部。压缩前剔除旧注入，压缩后按置顶、红线、关键词与标签相关性选取完整条目。整份随查询变化的备忘作为设计资料追加到历史与工具回执之后，不拆开工具对、不改变原消息顺序。最多 12 条，`tokenBudget` 默认 768、允许 0–2048，实际取它和当前估算剩余消息窗口的较小值；超长整条跳过，不截断红线。`countTokens(message)` 可传当前模型同步整条消息计量器，须返回非负安全整数。还会核对两套本地估算；无分词器时额外按完整消息序列化 UTF-8 字节数保守计费。预算不足不注入，可主动检索。此上限针对记忆摘要，不包含其他工具和模型响应预留。

## 静态体检

`createAgentHarness({readWorkshopSource})` 由宿主绑定当前已授权的完整工作副本 `async () => ({runtimeId,card,revision})`。`auditWorkshopSource` 返回定位报告；`audit_workshop_health` 提供按问题分页的 Agent 入口，沿用原有按 ID 提案审批，不自动改卡。

`auditWorkshopSource({runtimeId,card,revision,constantTokenBudget:4096})` 返回 `{runtimeId,revision,ok,budget,issues,edges}`。`ok` 仅表示没有 `error`；`budget` 为常驻条目数、估算 Token 和预算。`edges[]` 的 `kind/from/to/name?` 描述读写、绑定、关联、递归触发及人物引用，`to:null` 表示未解析，编码字段可带 `encoding` 和 `innerPath`。工具仅接受 `{offset?,limit?,issueId?}`，返回 `edgeCount,total` 与问题页，不向模型灌入整图；默认 20、最多 50 条。

例如 ST 正则语法错误的定位：

```json
{"code":"REGEX_INVALID","severity":"error","entryId":"bad","targetPath":["data","extensions","regex_scripts",0,"findRegex"],"issueId":"[\"sillytavern\",\"REGEX_INVALID\",[\"data\",\"extensions\",\"regex_scripts\",{\"id\":\"bad\"},\"findRegex\"],\"\"]","message":"缺少正则结束分隔符","suggestion":"检查括号、转义与正则标志位。"}
```

前端把 `issueId` 当不透明键，按工作副本身份分组。`targetPath` 相对 `card`，数字是当前数组下标；有条目 ID 时优先按 ID 定位，无 ID 时回退下标，非条目字段可为 `null`。修订改变后先重查再定位，切勿直接用过期下标写入。修复动作须走原有提案、预览、审批和版本校验。

静态体检不执行作者脚本，不对正文运行作者正则。世界书递归只对启用递归扫描的字面主触发词建图，超过 5 万条触发边返回 `RECURSION_LIMIT`。未发现静态消费者、未知宏、外链是需预览确认的警告，不授权删除变量或开放网络。LW 逐开局调用编译与体检；对象体检看原始声明和内嵌模板，独立文件由工程导出阶段校验，仍需实际预览作者脚本。

## SDK v2 工程

由宿主在工作副本目录调用 `scaffoldWorkshopProject`、`openWorkshopProject`。配置由深合并补丁编辑，源码由作者按文件独立编辑。两者均校验文件修订，不根据 HTML 逆向生成配置。`exportWorkshopProject` 使用现有作品编译器、体检器和流式容器，先验证、读回，再独占发布。客户端只传草稿 ID、文件相对名、内容或配置补丁、预期修订、导出格式与封面资产 ID。

从 `cooperative-rp-runtime/work-package/index.mjs` 导入以下接口。仅为 LW 工程启用；项目目录只放可发行内容，整个目录会入包，不放提案、记忆、凭据、临时文件。由宿主独占管理目录，保存和导出都要重验草稿修订；多进程写入须在宿主串行化。

| 双端操作 | 宿主调用与结果 |
| --- | --- |
| 新建舞台 | `scaffoldWorkshopProject({sourceDir,work,config,placement})` 接收当前无模板的 LW 工作副本及不存在的目标目录，生成 `work.json` 和 `ui/{index.html,stage.css,stage.mjs,ui-config.json}`，返回编辑器。`placement` 取 `stage`（默认）、`side`、`floating`，`hostComposer` 取 `docked/overlay/none`。把新 `ui` 声明同步回该草稿，保留其余设定。存在模板时直接打开，不允许重生成覆盖。 |
| 配置编辑 | `editor = await openWorkshopProject({sourceDir})`；`editor.readConfig()` 返回 `{name,config,revision}`，`patchConfig({expectedRevision,patch})` 返回保存后的同形对象。仅修改 `ui/ui-config.json`，对象递归合并，数组整项替换；自然语言改动先展示补丁，批准后与表单走同一入口。 |
| 源码编辑 | `listSources()` 返回 `[{name,size}]`；`readSource(name)` 和 `saveSource({name,text,expectedRevision})` 返回 `{name,text,revision}`。仅限已有 `ui/` 下 HTML、CSS、JS、MJS，不含保留的 `.host/`。每个文件有独立修订，`WORKSHOP_FILE_CONFLICT` 时保留本地文本，重新读取并由作者合并。保存后重挂预览读取新配置，手写代码自行决定如何消费字段。 |
| 一键导出 | 先在草稿锁内把最新已确认的 `work.json` 同步到专用工程目录。作者选择工程外的新文件名，宿主解析封面 ID，调用 `exportWorkshopProject({sourceDir,output,cover})`。`.png` 需独立 PNG 封面，`.rphpack` 不需封面。结果为 `{format,packageRevision,archiveBytes,bytes,totalBytes,entries,workId,openings,warnings}`；`format` 为容器版本，`bytes` 为成品大小，`totalBytes` 为解包大小。 |

导出先按 `PACKAGE_LIMITS` 清点并复制私有快照；按安装口径编译快照的 `work.json`，逐开局 lint，检查 SDK、入口、配置与媒体，然后流式打包并以 `inspectRphPackage` 读回复核 `packageRevision`。硬错误阻止导出，`WORKSHOP_LINT` 带 `openingId,issues`；警告随成功结果返回。只允许收紧预算。目标目录须支持硬链接，`EEXIST` 时重新选名，不覆盖旧包。导出不等于安装，安装时仍须作者确认同一 `expectedRevision: packageRevision`。
