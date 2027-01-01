# ST 世界书 / 正则数据层供件

日期：2026-11-28。Run：`run_785ec8732eca`。供件 Dispatch：`ctx_5a8d33291017`。

## 消费入口

- 世界书：`packages/compatibility/st-compat/worldbook/index.mjs` 的 `buildStWorldbookPrompt({book,history,context,...options})`，直接返回 `{messages,entries,trace,matched}`，已完成筛选、排序和位置组装。
- 旧数组签名：同入口的 `selectStWorldbook(book,messages,{scanDepth,caseSensitive,wholeWords,macros})` 返回原消费合同的全部字段，并在每条结果上增加 `trace`。
- 已有筛选结果的组装：同入口的 `insertStWorldbook(selected,{beforeCharacter,character,afterCharacter,chat,afterChat})`。多条深度注入始终锚定原 chat。
- 显示：`packages/compatibility/st-compat/regex/index.mjs` 的 `applyStDisplayRegex(text,rules,{streaming,isUser,placement,depth,isEdit,macros})`。
- 模型：同入口的 `applyStPromptRegex(text,rules,options)`。
- 旧签名：同入口的 `applyStRegex(text,rules,{channel,isUser,depth,isEdit,macros})` 返回原消费合同所需的 `text,appliedRuleIds`，并附 `sourceText,deferred,matched,trace`。

接口均为无状态浏览器 ESM，不要求资源生命周期、Node 模块、网络、脚本执行或模型。`streaming: true` 时须传完整累计原文。

## 消费者须使用的语义

`SEMANTICS-CONSUMER.md` 的输入输出形状可直接使用，无需转换。以下三点应替代首切片旧实现，而不是继续维护第二套规则：

1. `scanDepth=0` 扫描零条聊天，常驻仍选入；`extensions.scan_depth=null` 继承全局，不读取同条顶层的 0。这已与本地 ST 1.19.0 原始 buffer 执行结果对照。
2. only 标记都 false 的规则在 raw 阶段作用一次；display / prompt 分别再运行 markdownOnly / promptOnly。两个标记都 true 时两种投影均生效。ST 替换支持 `$0` 与 `{{match}}`，不展开 JS callback 中的 `$&`、`$$`、前缀/后缀符号，缺失 `$12` 不退回 `$1` 加 `2`。`appliedRuleIds` 只记录实际命中并发生替换的规则，不把检查过但未匹配的规则算成生效；本次真实卡输入的 5 条规则中实际命中前 4 条，第 5 条查找 `{{user}}` 且宏模式为 0，正文中没有该字面量。相关旧首切片测试的 JS 替换及规则计数预期应依据原始 ST oracle 调整，由门面 owner 修改。
3. display 的作者 HTML 和捕获均原样保留，既有隔离显示层继续负责消费；本模块不 HTML 转义捕获、不 sanitize、不打开沙箱权限，也不把显示 HTML 回写原历史。

世界书 before/after 位置和 at-depth 是不同语义。730 条真实书全为 before/after，虽然每条携带默认 depth=4，也不能把它们全搬入第 4 层；depth 验证使用该书原始条目内容及明确 `extensions.position=4` 的派生夹具，不声称原卡本来就有此位置。

## 验证证据

新增测试：

- `tests/compatibility/st-worldbook.test.mjs`（9 个）：730 条原书、全部 8 条启用 constant 每轮常驻、ID 2 命中/不命中、扫描窗口、0 和 null、实际第 4 层与同层多条、短历史/0层、关键词/副键/大小写/正则、显式需 shim、原 ST buffer oracle 和规模测试。
- `tests/compatibility/st-regex.test.mjs`（11 个）：真实卡 5 条规则、正文前后完整、display/prompt 独立、双 only、raw 一次、placement/depth/edit、ST 捕获/宏/flags、原始 cause、逐字符累计流、完整变量块不误吞后文、原 ST regex oracle、浏览器打包及边界扫描。
- `tests/compatibility/st-compat-source-oracle.fixture.mjs` 只读执行本地 ST 1.19.0 原始代码片段，隔离 VM 提供最小依赖；产品不导入或分发该来源代码。

已执行：

```text
node --test tests/compatibility/st-worldbook.test.mjs tests/compatibility/st-regex.test.mjs tests/compatibility/st-shell-compat.test.mjs tests/compatibility/play-display-regex.test.mjs tests/compatibility/clean-room-card-mapper.test.mjs
```

结果：66/66 通过，无失败、跳过或取消。730 条书连续 100 轮选择及组装的该次测试耗时约 147 ms，未整本注入。真实卡显示最终结果与原始 ST regex oracle 完全一致；测试中的玩家输出为本地记录/固定正文，不调用模型或截图。

## 当前交付范围与下一步

已完成独占目录的数据层供件和本地相关回归。旧 `st-shell-session.mjs` 与 `st-shell-semantics.mjs` 尚未改为消费此供件，由 `ctx_198a85781024` 的门面 owner 集成；本次 66 个测试中的旧门面回归证明的是其现有状态，不是新供件已安装或消费的证据。

协调者负责独立复审与消费者接入验收。此供件不修改 client、desktop-product、其它 runtime、沙箱或生产安装，不作安装/实际玩家连续运行验收。
