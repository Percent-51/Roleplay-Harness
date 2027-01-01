# ST 内置宏与可复放随机数

作者提示可以直接使用人物、变量、最近消息和时间宏。统一入口仍是 `stMacros(text, macros, options)`；未知宏原样返回，`{{get_message_variable::...}}` 和 EJS 由各自已有执行器处理。

```js
const selection = { seed: 'saved-session-id', cursor: 0 };
const text = stMacros('{{user}}掷出{{roll:2d6+1}}，选择{{random::左::右}}',
  { user: '旅人', char: '守望者', persona: '来自北岸的旅人' },
  { selection, chatId: 'saved-session-id', history, variables: chatVariables, now });
// 成功提交时保存 selection；失败时丢弃本轮副本。
```

## 输入与行为

- `macros.user`、`macros.char` 保留原有替换语义；`macros.persona` 是玩家描述，去除首尾空白，并替换其中的 user/char。名称匹配不区分大小写。
- `{{// ...}}` 删除注释；`{{trim}}` 删除自身及紧邻的换行，不删除普通空格。
- `{{getvar::name}}` 从 `options.variables` 读取聊天局部变量，缺失值为空，数字字符串按原生数字语义输出。它不从角色变量或消息变量中推断同名值。
- `{{lastMessage}}`、`{{lastUserMessage}}`、`{{lastCharMessage}}` 从 `options.history` 的末尾读取正文；进行中的 swipe 不作为最后消息，user/char 排除系统消息。历史支持本项目的 `role/content` 与原生的 `is_user/is_system/mes`。
- `{{roll:NdM±K}}` 支持数字简写（`{{roll:6}}` 等于 `1d6`），返回总点数。非法骰式按原生返回空串；有效骰式交给现有 `rollLegacyWorkshopDice`，其范围错误保持原错误。
- `{{random::a::b}}` 每次消费随机游标；`{{pick::a::b}}` 按稳定聊天 hash、原始全文 hash 和宏在替换阶段的位置选择，不消费游标。逗号列表也按原生支持，逗号分隔项去空白，`\,` 保留字面逗号；列表正文含 `::` 时分隔项保留空白，只有一个选项时仍走逗号解析并去空白。
- `options.selection` 是可修改的 `{ seed, cursor }`。只有 roll/random 推进 cursor；宿主应复制保存态后求值，在原子提交时保存新游标。独立调用未传 selection 时仅在随机宏出现时创建本地随机种子。
- pick 使用 `options.chatIdHash`，否则从 `options.chatId ?? selection.seed ?? ''` 计算聊天 hash；宿主在重命名或分叉后应继续传原稳定 ID/hash。
- `{{time}}`、`{{date}}`、`{{weekday}}` 使用本地时区，默认与原生 Moment 英文 locale 的 `LT` / `LL` / `dddd` 一致。`{{isodate}}` 和 `{{isotime}}` 使用本地 `YYYY-MM-DD` 和 `HH:mm`。`options.now` 可为 Date 或返回 Date 的函数；`options.locale` 可指定 Intl locale。显示正则的作者替换模板按一次投影的同一时钟展开，不重扫捕获值。
- `html: true` 仅转义替换值，保留模板自身的 HTML；EJS 标记保持原文，继续由模板执行器处理。

EJS 世界书读取复用相同函数及骰子实现的固定沙箱源码；没有宿主函数或对象桥。`clockFormats` 可提供 `time/date/weekday/isodate/isotime` 的已格式化字符串，使沙箱沿宿主同一时区与 locale 输出时间宏。一次读取中的 `roll/random` 游标由渲染器返回，会话在成功提交时保存；`pick` 仍使用固定 hash，不推进游标。

## 提示里引用玩家原话

例如，玩家发来字面文字 `{{random::甲::乙}}`，预设写着“原话={{lastUserMessage}}，去{{random::东::西}}岸”。第一处照录原话，只有选岸消耗一次随机数。即使原话和选岸写得一模一样，也只认作者原来写下的那一处。聊天变量 `getvar` 和 `lastMessage`、`lastCharMessage` 也是如此。读取结果相邻拼成的字样不再作为指令。

普通 ST 在发送、重新生成和续写时，对本卡世界书正文及已选的自定义提示采用这个规则。只处理原文可逐个辨认的单层只读宏。沿用原来的骰子和列表顺序；`pick` 仍用整段原文和替换阶段的全文位置。`{{trim}}` 是例外：它在最后对拼好的全文做换行清理，连插值拼出的同名标记也会被清掉。世界书先按本次展开的文字递归选条，再应用原有的 WORLD_INFO 正则和预设编排；不把正则改出的字回灌选书。

`experimental_macro_engine` 在预设或其 `power_user` 下明确为 `false` 时保留旧的逐次替换。预设的[成组变量操作](preset-variable-prompts.mjs)仍走原入口。外书、角色覆盖、标记行、含 EJS 或嵌套指令的原文、独立面板和单独调用 `stMacros` 的行为不变。

## 来源

参考/复用自：SillyTavern 1.19.0 `public/scripts/macros.js`、`public/scripts/variables.js`、`public/script.js`（SillyTavern contributors，AGPL-3.0）。新版提示另对照 `public/scripts/power-user.js`、`macros/engine/{MacroEngine,MacroCstWalker}.js` 和 `macros/definitions/{chat-macros,variable-macros}.js`。自写理由：将浏览器全局聊天、变量和时钟改接本项目已有纯数据接口与持久化随机游标，骰子复用 `legacy-workshop-card/dice.mjs`，不引入浏览器依赖。

pick 的原生固定算法改造自 `public/scripts/utils.js:getStringHash` 的 cyrb53（Copyright 2018 bryc，Public domain / MIT）和本地固定 `node_modules/seedrandom/seedrandom.js` 3.0.5（Copyright 2019 David Bau，MIT）；只采用数字 seed 的首个随机值，保留完整 MIT 通知于 `macros.mjs`。ST 的完整 AGPL 许可沿已有 `worldbook/LICENSE.upstream` 供应。

## 消息变量格式化

`{{format_message_variable::stat_data}}` 使用当前选中楼层的 `messageData`，按点路径或数字下标取值，递归略去 `$` 开头的内部键，输出两空格缩进 JSON。`get_message_variable` 仍为紧凑 JSON。没有消息上下文时保留宏，已绑定但路径缺失时为空；不向角色变量或聊天变量猜测同名值。世界书提示、沙箱宏与正则显示共用取值规则。此为根据社区卡实际模板和既有 JSON 投影自研的本地格式契约，不依赖外部助手脚本实现。

普通 ST 内联 MVU 卡若已通过本卡世界书的整根宏把本次非空状态完整交给模型，保留作者指定的顺序、格式和重复，不在末尾再追加平台的裸 `stat_data`。只认这一轮展开的宏及最终单独送达的 system 条目。世界书预算、深度和预设先按原作处理，再按实际消息计算可留给聊天的空间。

重生成时，`get_message_variable` 和 `format_message_variable` 里的 `stat_data` 整表及子项按这次结算使用的楼前检查点读取。比如开场余额 10，首答扣到 8，只把历史开场切成 30 再重说，主笔、递归选书和实际扣款都从 10 算。消息上的备注仍读选中的开场稿；回看开场也仍是 30。前点为空表时不借历史值，仍保留平台的空表消息。此规则仅限普通 ST 内联 MVU 主笔，不改变作者显式读历史、续写、显示或独立面板请求。

只读子项、手写同文、模板或正则改写、来源不明、原表含未展开的内部键、未选中或预设未送达时，保留原有状态消息。独立面板生成、工具或联合提交和 AT 的独立状态表不变。此处不改变更新协议；模型没有输出更新时，保留原账。

同一楼有多份候选时，修改当前变量要在一次提交中更新活动候选的消息变量与检查点。世界书宏、作者脚本和后续分支都按该候选读取；不重算或改写其他候选。
