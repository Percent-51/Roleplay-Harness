# 让工坊 Agent 在隔离试玩页实际操作

向宿主注入浏览器驱动和本轮授权的 `allowedOrigin`，Agent 就能读取页面、点击卡内按钮、切换开场白、发送测试消息，并将试玩截图交给视觉桥。

```js
import { createElectronTrialDriver, createWorkshopAutoPlaytestTools } from './index.mjs';

const allowedOrigin = 'http://127.0.0.1:41027';
const driver = createElectronTrialDriver({ BrowserWindowClass, allowedOrigin });
const trial = createWorkshopAutoPlaytestTools({ driver, allowedOrigin, visionBridge });
try {
  await trial.tools.trial_browser_open({ url: `${allowedOrigin}/trial` });
  const audit = await trial.tools.trial_browser_audit();
  // 使用 audit.semantics 中的 selector 和 framePath 点击或输入。
} finally {
  await trial.dispose();
}
```

## 指定要试玩的开场

作者改了第二个开场，就从这个开场另开一局。`openingIndex` 按当前稿的普通开场顺序从 0 计，和手动试玩一致。比如选择界面中的“开场白 2”：

```js
const report = await tools.run_workshop_trial({
  openingIndex: 1,
  prompts: ['我问身边的人，刚才说好在哪里见面？'],
});
// 核对 report.sourceRevision 和 report.opening.index，再读 report.rounds[0]。
```

选择只用于本次隔离试玩。不传 `openingIndex` 时沿用引擎默认开场；指定的开场不存在时，试玩在发送第一条输入前报错。若 AT 的开场另有变量声明，核账还要按该开场检查数值类型。

## 改稿还在等确认，试的是哪一版？

普通改卡对话中，只要本段还有修改待审，直接调用 `run_workshop_trial` 就会返回 `WORKSHOP_EDIT_PENDING`，不开局、不发试玩请求。即使已批了其中几项，也要等作者处理完剩余差异，重读工作稿，再试改后的效果。其他对话、手动试玩和从零分步制卡不受影响。

重开后，即使还没把保护稿重新送审，助手也会核对本段原有的修改批次。只有批次属于本段、保护稿仍对应当前作品和工作稿时，才按本段待审处理。旧记录没有批次关联时，请先在待审清单核对原稿；助手不会按标题或最近一次对话推断归属。核对不会重新送审、批准或恢复写入许可。

如果作者明确想对照当前已存版，可在同一工具中传 `compareSaved`。AT 用 `read_at_worldbook` 或 `read_at_state` 最新返回的 `batchBasis`；传统角色卡用 `{ expectedRevision: 读取到的工作稿修订 }`。版本不符时先重读。对照结果中 `pendingChangesExcluded: true` 表示本段待审改动没有参加这次试玩。`sourceRevision` 是实际试玩的工作稿修订，不是 AT 底本修订。

## 从引擎试玩找出未记上的账

工坊的 `run_workshop_trial({ engine?, openingIndex?, prompts })` 在当前已应用稿上另开一局。先核返回的 `sourceRevision`，再逐轮看 `rounds`。比如正文写了“已还五铜”，先查这一轮的结算和 `variables.changed`，不能把对白当成付款凭据。这里的 `display.browserRendered` 为 false，面板显示要在实际试玩页复验。

要核对实际还了多少，先用 `read_at_state({})` 查 AT 作品的变量名。若现金和欠款分别叫 `cash`、`debt`，用 `read_at_state({ keys: ['cash', 'debt'] })` 查两项的[面板绑定](../desktop-product/workshop-at-state.mjs)。两项的 `watchHudBase` 都为真时，可以一起点名：

```js
const report = await tools.run_workshop_trial({
  prompts: ['从钱匣付五铜还款。', '把窗户推开。'],
  watchHud: ['cash', 'debt'],
});
// 每轮 variables.hud 按请求顺序给出 { key, before, after }，包括未变化的值。
```

比较第一轮的现金与欠款是否都少了五铜，再看第二轮两者是否保持不变。数值取自这次隔离试玩的固定面板投影，第一轮从所选开场算起；未提交的结算仍以该楼 `settlement` 为准。若后续某楼不再有可读数值，该值为 `null`，不沿用上轮数字。未传 `watchHud` 时不附数值。仅 AT 原稿在 AT 试玩时可用，键须非空、不重复、由 `hud.fields` 明确绑定且为数值。未绑定的变量、模板私有状态和非数值字段在发送第一条玩家输入前拒绝。

- AT 返回失败或部分提交时，`rounds[].settlement` 保留公开的 `status`、`stateCommitted` 及适用的 `code`、`rejectedFields`、`partial`、`failedFields`。一次结算问题在该轮 `errors` 和 `totals.errors` 各计一次。没有这一项不能推断发生过交易。
- 状态未提交或记忆待补写时，保留截至本轮的正文和诊断，停止发送后续输入，返回 `stopped: { reason: 'settlement', round, remainingPrompts }`。轮次从 1 起，剩余数可以为 0。部分字段失败但其余已提交时，列出失败字段，按引擎规则继续。
- 只读本次试玩的回执，不附后台结算原文、记忆内容或审批凭据。试玩结束即关闭；作者修订并批准后可再开一局。取消、请求异常、结果未明和关闭失败仍走原错误通道。

### 剧情提到了设定，为什么余额没变？

用 `read_at_worldbook` 确认 AT 当前稿的条目 ID。试玩时把要检查的 ID 放进 `watchEntries`，可同时用 `watchHud` 核账。例如：

```js
const report = await tools.run_workshop_trial({
  prompts: ['把欠商行的钱还清。'],
  watchEntries: ['supply-terms'],
  watchHud: ['cash', 'debt'],
});
```

对照同一楼的主笔请求、`settlementRules`（结算原规栏）和 `variables.hud`（面板数值）。只有 AT 稿用 AT 试玩时可点名，ID 必须存在且不重复。未点名时不附结算原规诊断。

主笔本楼新收到的世界书条目列在 `injection.injectedIds`。已在前楼送过、本楼仍随系统消息带入的静态设定列在 `injection.retainedIds`，不重复计入 `injectedCount`。两处都要查：本楼没有新注入，不等于主笔看不到这条设定。只认本次请求中引擎标记的留用消息，玩家或角色引用同形内容不计。

`settlementRules` 按点名顺序返回 `{ entryId, deliveries }`。`deliveries` 逐次记录本楼抵达模型端口的结算请求，含重试和纠正；空数组表示没有观察到结算调用。只检查 `originalVariableRules` 中来自世界书的同 ID 条目：`exact` 与本稿正文相同，`changed` 正文不同（例如宏展开），`partial` 已标明只送了片段，`omitted` 预算记录明确省略，`notListed` 该栏未列出，`unknown` 无法可靠核对。该栏没列出时，仍可能有字段说明或其他规则来源；列出也不保证模型采纳或状态提交。

### 长试玩结束后继续改稿

如果试玩已经结束，但助手还没说完就断了，回到原作品的同一段普通改卡对话，让助手只查上次的报告：

```js
const last = await tools.run_workshop_trial({ readLast: true });
```

这次查阅不开局，不调试玩模型。只传 `readLast: true`，不能同时给玩家输入、引擎、开场、对照或观察项。报告不自动加入聊天。核对 `trialRecord.id`、`engine`、`sourceRevision`、`pendingChangesExcluded` 和 `stopped`：取回的还是当时那一局，包括没能结算的楼和未发送的步数，不会把后来批准的内容算进去。只读结果不带模型配置或权限。

每段只查最近一次登记的试玩。开始前先登记独立编号；登记失败不派发。`trialRecord.status` 为 `saved` 表示已留存，`recalled` 是读回，`notSaved` 或 `superseded` 表示这局已返回报告，但写回失败或已有更新的一局。此时用当前回执，不要重跑。没有记录、最近一次尚无完整回执、稿件或底本已变、本段仍待审批会分别提示；不会用更早的成功报告顶替。先核原记录或处理待审项，再决定下一步。

模型窗口已知且能装下全文时，工坊助手优先接收完整报告。跨轮放不下全文时，从 `spilled: true` 的回执取得 `spillId`，调用 [`read_spill({ spillId, offset: 0 })`](../dsh-harness/fs-tools.mjs) 读取首页。继续用同一个 `spillId`，把每页返回的 `nextOffset` 作为下一页的 `offset`。偏移量按 UTF-8 字节计，不按中文字数推算。可对照[工坊的续读进度](../desktop-product/workshop-read-progress.mjs)，不必重新试玩。

余量允许时，引用会附带引擎、稿件修订、指定的 `openingIndex`、开场错误数、总计和止步信息 `stopped`。再按剩余空间整组附上：

- `roundChecks`：各楼序号、回复字数、实际注入条数、错误与泄露计数，以及引擎报告的结算问题。
- `hudByRound`：各楼点名数值的前后变化，未变或不可读的值也保留。
- `rulesByRound`：只列点名条目的 `injectedIds`、`retainedIds` 和对应的结算原规投递记录。空数组表示该类无命中，`null` 或缺项表示无法核实。

按 `round` 对照同一楼。未附的组、问题详情和原回复须从原件查看，不能把缺项当作通过或入账。回执只用于诊断，修订仍须核对当前稿并经原审批。

## 浏览器与工具契约

`createElectronTrialDriver({ BrowserWindowClass, allowedOrigin, width=1280, height=900 })` 延迟创建一个隐藏窗口，使用独立的内存 session，不导入 Electron 或下载浏览器。导航、重定向、子框架、子资源只能访问授权 origin；拒绝新窗口、下载和权限请求。内联 `about:blank` / `about:srcdoc` 子框架可以保留。`dispose()` 销毁本驱动持有的窗口，释放监听。

授权 origin 必须显式填写端口；授权 `:80` 时，守卫也接受浏览器省略默认端口后的同一 origin，其他端口仍拒绝。

可注入驱动需提供 `open(url)`、`getUrl()`、`evaluate(script, { userGesture })`、`capturePage()`、`getConsoleMessages()`、`dispose()`，以及 `setUrlGuard(guard)`：该方法必须在浏览器的导航、重定向、请求和弹窗边界安装守卫，而不只是校验最终地址。`capturePage()` 返回 PNG `Uint8Array` / `Buffer`；不落盘。宿主负责提供真正隔离的驱动。

`createWorkshopAutoPlaytestTools({ driver, allowedOrigin, visionBridge, maxSteps=20 })` 返回 `{ tools, dispose, steps }`。`tools` 的每项是带 `description`、`parameters` 的可调用函数。除关闭外，每次调用消耗一步，包括失败调用；用尽后仍可关闭。普通工具串行执行；`dispose()` 和关闭工具停止新调用并立即调用驱动销毁窗口，不等待挂起的页面加载。两个关闭入口共享一次清理。

| 工具 | 参数 | 成功结果 |
| --- | --- | --- |
| `trial_browser_open` | `{url}` | `{ok:true,url}` |
| `trial_browser_audit` | 无 | 页面布局、`issues`、`semantics`、控制台记录 |
| `trial_browser_click` | `{selector,framePath?}` | 点击按钮，包括开场白切换控件 |
| `trial_browser_type_and_send` | `{selector,text,sendSelector?,framePath?}` | 输入；指定发送按钮则点击，否则提交所属表单或发送 Enter 事件 |
| `trial_browser_screenshot_inspect` | `{prompt?,inspect?=true,signal?}` | `{ok:true,mimeType:'image/png',dataUrl,analysis?}`；有视觉桥时默认识图，没有桥仍返回截图 |
| `trial_browser_close` | 无 | 关闭本次工具实例 |

错误返回 `{ok:false,code,message,recoverableTool:true}`；越界、元素不存在、步骤耗尽和浏览器原始错误都不抛出到 Agent 会话。截图的视觉分析失败时保留截图，返回视觉桥的原始结构化结果。截图和视觉请求仅由明确调用触发。

## 体检判据与验收

宿主在 `createWorkshopAutoPlaytestTools` 注入 `auditProfile`，待舞台稳定、图片解码和指定浮层打开后调用 `trial_browser_audit()`。例如：

```js
const auditProfile = {
  stageSelector: '#stage', hostComposer: 'docked', composerSelector: '#message',
  overlaySelectors: ['#menu'],
  frame: { selector: '#stage', profile: { portraitSelector: '#touchHotspots', regions } },
};
```

`stageSelector` 选舞台或其 iframe；`overlaySelectors` 只列当前应显示的顶栏控件或浮层。`docked` 必查输入，`overlay` 和 `none` 在 `composerOpen:true` 时检查。`portraitSelector` 选实际绘制区域（排除留白），`regions` 传 SDK 解析单人覆写后的 `{区域名:{rect:[x,y,w,h]}}`，默认按 `data-name` 找按钮，也可逐项给 `selector`。同一文档的热区直接放外层。AT 传 `{panelSelector:'#panel'}`，逐一检查视口内可用按钮。分别在 1280 和 390 宽度跑，滚动或切页后重新采集。

现役 v17 的舞台与输入选择器是 `.lw-stage-v2-iframe`、`#island-textarea`；v27 是 `.m-lw-stage-iframe`、`#m-play-input`。在 `batch1-02-agent-bridge.mjs` 创建工具时传入当前展示模式的配置。`rph-0.2-trial-browser-driver.mjs` 的浏览器分支需按场景设置视口，并把 `pageerror` 从 console 合并队列分出；走桌面 IPC 时同步暴露两个只读方法。不得把任意求值接口下放给作品或模型。

只对宿主指定且已授权的隔离子框架使用 `frame`。驱动可提供 `evaluateFrame(selector, script)`，在当前授权试玩页的对应子文档执行同一只读探针，宿主须验证绑定与导航；不开放同源权限。驱动还应从导航前开始独立记录未捕获异常，以 `getPageErrors()` 返回本次页面的消息数组；普通 console 错误另列。`ok` 仍表示采集成功；启用配置后看 `passed` 和 `issues[].{type,selector,framePath}`。未取得预期子框架、缺异常通道或存在错误均不能签收。没有配置时保留原工具行为。

`auditTrialDom()` 是可序列化到页面的只读函数；`createDomAuditScript()` 返回对应脚本。它返回可见文本、按钮/链接/输入框/表单语义、页面和元素尺寸、同源 iframe 的语义，以及空白、白屏、低对比度、横向溢出、iframe 左裁切、可见代码标签和元标记泄露。白色/空白面积由视口网格采样和文本布局矩形估算；白屏必须同时没有可见文字或图像，面积估算不替代截图判断。无法读取的 iframe 单列为 `iframe-unreadable`。

完成标准：URL 边界、模拟 DOM、真实 Edge（本机存在时）、注入 Electron 窗口的截图/控制台/销毁、工具步数和截图→视觉桥链路均通过指定测试。真实 Electron 与玩家视觉提供商需宿主注入后运行；这里的单测分别标明 Mock 和真实无头浏览器证据。

参考/复用自：DeepSeek Harness `packages/browser-use/browser-use/src/index.ts`（MIT），参考提供者独占生命周期；自写理由：本轮只允许授权本机试玩 origin，采用固定操作脚本和注入 Electron 驱动，不复制上游代码；`dsh-ego-browser` 为需求指定的思路参考，本机未取得其独立源码。
