# MVU 提交协议（逐卡授权）

## 新档和另一个开场

工具版与单通道版共用原作的开场初值语义。卡片已声明且宿主批准该协议时，新开局从**选中的开场**读取宏展开后的 `<initvar>` 数据；第一次切到没有保存过数据的开场也只读该候选。沿用现有 JSON/YAML 读取器：同一开场内的有效块按顺序合并，数组整体替换；有有效块时，以合并结果作为这次开场的整份 `stat_data`，不带入另一开场或角色书初值。坏块逐项报告，全部无效或没有块时沿用原有基础初值。此规则对照 MagVarUpdate v0.201.0 `src/function/initvar/variable_init.ts:136–194`（[许可](mvu-protocol-NOTICE.md)）。

这是初值，不是一次模型提交。它不会开启停用的世界书、另启普通命令更新器、生成工具回执或绕过发送前的实际入包与授权检查。开场楼、会话、检查点和首轮的状态消息来自同一结果。冷开、已有候选和分支使用存档原值，旧档即使为空也不自动改写。

## v2：单次请求、单个正文通道

宿主在 `rph-0.2-st-shell-host.mjs` 把 `stMvuSubmitUpdateFor({capability,cardIdentity,expectedRevision})` 对当前卡修订批准的 `version:2` 传入 `compileStShellCard` 的 `mvuSubmitUpdate: {enabled:true, version:2, initializeDisabled:true}`。`initializeDisabled` 仍是单独的新档授权，不是开启 v2 的必要条件。未指定版本仍为 v1，未知版本报 `ST_MVU_DELIVERY_VERSION`。只在本卡启用的声明实际入包时，`model.generate(request)` 才收到 `request.mvuDelivery === 'mvu_submit_update/v2'`，没有 `tools`。沿用 `mvu.submit_update` 发前及提交前的逐卡版本复核，授权切版应使旧请求失效；不能从模型输出判断授权。普通卡不加协议、不换流处理器。

在 `createStShellModel02` 的生成边界保留原有 `messages`，末尾的 `mvu_delivery` 系统消息已计入预算。对 v2 不传工具和工具选择；供应商支持 JSON 对象模式时可传 `response_format:{type:'json_object'}`。只接收 assistant **content** 的一个 JSON 对象，按顺序恰有两个字段：

```json
{"narrative":"他收下两枚钱币。","operations":[{"op":"delta","path":"/bag/coins","value":-2}]}
```

无变化仍需 `{"narrative":"他在原地等候。","operations":[]}`。不包围栏、不夹原生工具调用、XML 更新或第二个对象。沿用 v1 操作形状和路径，`operations` 字段至包尾最多 65,536 个 UTF-16 码元、128 项；对象和数组嵌套最多 128 层。正文先解包再走现有正文处理。版本由请求签发，模型无权改变。返回给会话的是完整原始 `{text,finishReason,tool_calls}`，**不是预览正文**；将供应商正常结束规范为 `stop`，缺少结束原因的旧端口仅在确认传输完整后才可省略。传输截断须拒绝，禁止补发或回落 v1。将本次唯一请求 ID 传入 `send(text,{requestId})`、`regenerate(messageId,{requestId})` 或 `continueMessage(messageId,{requestId})`。重复已落账 ID 报 `ST_MVU_TOOL_REPLAY`，不发模型请求。

```js
import { MVU_DELIVERY_V2, createMvuNarrativeStream } from '../compatibility/st-compat/mvu-delivery.mjs';
// 每次生成独立创建；这里只展示 v2 分支。run 是宿主原有的一次传输。
if (request.mvuDelivery === MVU_DELIVERY_V2) {
  const preview = createMvuNarrativeStream();
  const reply = await run({ messages: request.messages.map(({role, content}) => ({role, content})), signal: request.signal,
    onDelta(contentDelta) {
      const text = preview.push(contentDelta);
      if (text) onVisibleDelta(text);
    } });
  return reply;
}
```

`push` 只吃解码后的新增文本，不传 SSE 行、推理字段、累计全文或工具分片。输出经原有预览过滤器按纯文本展示，不执行 HTML；没有分片的传输直接交完整回复。取消、重试、拒收时丢弃本次预览；仅以会话提交确认后的楼层替换临时文本。`ST_MVU_DELIVERY_INVALID` 表示信封、正文、完成状态或操作形状无效；`ST_VARIABLE_DIALECT_CONFLICT` 表示混合写入；路径、测试、权限和版本错误沿用既有码。证据为 `variableEvidence[].{protocolId:'mvu_submit_update/v2',operations,requestId?}`，不伪造工具 ID；存储沿用 `data.stat_data`、`swipe_info` 与检查点，冷开不重放。

回归：`node --test tests/compatibility/wave3d-mvu-delivery.test.mjs`。宿主联调应比较实际物理请求数、首个可见分片、最终正文、磁盘证据和冷读状态；无变量对照不应出现 v2 标记或格式参数。

## v1：单次工具提交（兼容保留）

启用的 `[mvu_update]` 世界书规则须声明 `mvu_submit_update`、`stat_data` 与 `operations`。这只能证明工具名、路径基准及空更新，不能证明服务商的参数方言。这里协商一个明确子集，不推断裸 JSON 是工具调用。

宿主按卡修订授权后传 `compileStShellCard({input,mvuSubmitUpdate:{enabled:true,initializeDisabled:true}})`。最后一个布尔值单独允许新档使用禁用的 `[InitVar]`，默认不读禁用初值；冷读以原快照为准。仅当规则实际入包，且 `assertAccess({scope,capability:'mvu.submit_update',expectedRevision})` 返回 true 时，向 `model.generate` 交付 `tools`。同请求返回 `{text,tool_calls:[{id,type:'function',function:{name:'mvu_submit_update',arguments:'{"operations":[]}'}}]}`，不新增追问。禁止把正文解析成工具调用。

仅单次、完整的参数 JSON（最多 64 Ki 字符，128 项）。JSON Pointer 相对 stat_data，支持 add、insert、replace、remove、delta、move、test；只允许已初始化的顶层域。非法批次、重复调用、混写或提交前撤权整轮不落账。无工具时保留原文与缺失诊断。只有确认为工具参数的逐字重复尾段可从正文移入本楼 `variableEvidence`；随 `data.stat_data` 及 swipe 检查点一起原子提交。宿主转发工具及权限前此能力默认关闭。

普通首答（含重生成）去掉已确认的工具参数尾段后，只有空白或被 ST 隐藏的思考、分析，不算交付。报 `ST_MODEL_RESPONSE`，不写正文、不扣账、不消耗工具号，生成已经派发的事实保留。新操作由玩家决定，不自动补发。若作品确实用正则把这段变成可见独白或面板，按原作展示；夹带代码示例、状态栏占位、图像或交互组件的回复不能仅凭纯文字长度拒绝。独立修补、续写和 v2 保持各自的校验。
