# 正则显示与提示词分流

对同一条原始消息分别生成显示和模型投影，不把显示 HTML 回写到原始正文或发给模型。

```js
const display = applyStDisplayRegex(rawText, rules, { placement: 2, depth: 0, streaming: true });
const prompt = applyStPromptRegex(rawText, rules, { placement: 2 });
// display.text 交给现有隔离显示层；prompt.text 交给请求组装者。
// rawText 原样保存。输出 trace 记录每次实际替换的输入范围。
```

## ST 语义

- placement 使用 ST 枚举：`1` 用户输入、`2` AI 输出、`3` slash command、`5` 世界书、`6` reasoning；旧 `0` 仅保留数值，不当作 AI 输出。
- 两个 only 标记都为 false 的规则作用于原始消息阶段。`markdownOnly` 作用于 display，`promptOnly` 作用于 prompt；两个标记都为 true 的规则在两个投影阶段分别生效。
- AI 历史送模时，若 raw 替换模板只是用带静态内联样式的成对 div/span 包裹原文（可带 class），去掉模板里的装饰后按原捕获和修剪展开，逐字等于本次命中，才跳过这次替换。后续规则仍按序运行。显式 promptOnly、语义改写、原楼自带 HTML、显示及记忆原楼不受此分流影响。不开启旧档清洗；已写入的模型仿写仍按原文留存。
- `runStRegexPhase` 是精确的单阶段接口（`raw`/`display`/`prompt`）。`applyStRegex` 先运行 raw 规则一次，再运行所选投影阶段；已由宿主处理 raw 阶段时传 `sourceProcessed: true`，避免重复。
- 原始规则顺序不变。`disabled`、`placement`、`runOnEdit`、`minDepth`、`maxDepth` 控制适用条件。显示宿主按当前非系统、非隐藏消息计算 depth：最新消息为 0，向前逐条加 1；系统／隐藏消息不参与计数。`minDepth` 与 `maxDepth` 都包含端点。底层接口缺省 depth 不人为当作 0，独立文本格式化仍可省略。
- 普通 ST 的提示正则按本次参与生成的历史计算。发送与重说的末条深度为 0；点「继续」不追加玩家楼，目标助手楼为 -1，前一条为 0，往前逐条加 1。隐藏的末楼不能续写，也不改为续写别的楼。查书扫描与提示使用同一份正则结果，显示深度和工坊方言不变。
- 续写提示中的 `{{lastChatMessage}}` 取本次实际交给主笔的目标文本，按数据插入，不从原稿带回已移除的内容，也不把引用中的宏、模板再执行。原始回复仍按原稿拼接新文。对照 SillyTavern 1.20.1（`591f1ebe`）`public/script.js:4681–4709,4828,4976–4981,5071` 与 `public/scripts/openai.js:911–915`。
- `findRegex` 按自带 flags 编译；没有 flags 不擅自追加 `g`。`replaceString` 的 JS 替换符按 `String.replace` 展开：`$$` 为字面 `$`，`$&` 为整个匹配，`` $` `` 为匹配前文，`$'` 为匹配后文，`$1`–`$99` 为编号捕获，`$<name>` 为命名捕获。前／后文取本条规则开始时的完整输入，不取已替换的输出。
- 编号不存在时保留原占位符；两位编号不存在而第一位对应有效捕获时，展开第一位并保留第二位，例如只有一个捕获时 `$12` 为 `$1` 的值加字符 `2`。有效但未参与匹配的捕获展开为空。没有命名捕获时 `$<name>` 保持原样；有命名捕获时不存在的名字展开为空。未知占位符如 `$x` 保持原样，插入的捕获／宏／前后文不再递归展开。
- 继续保留 ST 扩展 `$0` 和大小写不敏感的 `{{match}}`，均表示整个匹配。`trimStrings` 仍只修剪这些扩展、编号捕获与命名捕获的内容；JS `$&`、前／后文保持匹配原值。宏沿现有显式 `macros` 注入，捕获内容不因含有宏或 `$` 而再次解释。
- `substituteRegex` 支持 0/1/2（不替换/原样宏/正则转义宏）。显式 `macros` 中的值在查找表达式、替换模板和 trim 字符串中展开；宿主已实现的 `user`、`char` 和 `get_message_variable::路径` 缺失时报 `ST_REGEX_MACRO_REQUIRED`。其它未识别占位符原样保留，例如作者脚本模板 `{{参数}}`，不要求宿主凭空提供它们。无效表达式仍显式报错，保留原始 cause。
- 捕获和作者替换 HTML 均按 ST 原样保留，不擅自 HTML 转义 `$1`，否则全文包裹规则会把此前的卡片标签变成字面量；它们都只能交给现有受控隔离显示层，不插入主文档。prompt 投影不生成 display HTML。

### 工坊导出规则的消息通道

同一张卡可能混用两种声明。仅在已识别工坊来源的本卡规则中，`regex` / `replacement` 与实际采用的查找、替换声明一致（含等价的 `/表达式/flags`）时，按工坊格式投影用户和助手消息：默认规则与 `markdownOnly` 规则按原数组顺序显示一次，只有显式 `promptOnly` 且未标为显示的规则进入提示。遵守原 placement、层深、禁用和编辑条件。开场、续轮、已有存档重读、显示审查与历史使用同一来源判定；不改变原声明、原楼或既有脚本授权。全局规则、冲突的双份声明、原生 ST 及世界书不跟随本卡改方言。

模型消息末尾截断在 HTML 事件属性里时，显示在装饰前停在该起始标签之前。保留前面全部叙事，保留原楼供编辑和续写；不把属性内容当成新按钮、可执行脚本或正文。代码示例、普通叙述和完整标签不按截断处理。作者规则在显示阶段新建的控件仍按既有来源核验。

## 流式消息不丢正文

每次传入**完整累计原文**并设 `streaming: true`，不要传单个 delta，也不要把上一次 HTML 再输入规则。

- 不完整的标签 token、未闭合的标准 HTML／内置协议块、作者适用正则中声明了字面闭合标签的块、三尖括号控制块（例如 `<<<SEANAV_STATUS>>>`）与半个代理对保留在 `deferred`；闭合后在下一次累计输入中重新处理。独立调用 `splitStStreamingText(text, rules)` 时传入需要保护的作者规则。
- 完整的未知标签 token 不会让扫描器等待一个未声明的闭合标签，后续正文继续投影；未知包装如何显示仍交由既有 HTML 净化。宿主身份宏（包括旧 `<USER>`／`<CHAR>`／`<BOT>`）在进入此扫描器与净化之前展开，不作为 XML 块等待。
- 前面的正文继续投影，完整块之后的正文照常保留；不对正文执行预先剥除、HTML sanitizer 或替换后的二次正则。
- 最终调用 `streaming: false` 使用完整原文及全部原始规则。未闭合内容也按卡片原规则处理，不以流式暂存作为永久删文。
- 输出 `sourceText` 始终包含完整原文，`trace` 包含各阶段的替换范围。卡片主动写出的删除规则仍按其本意执行；模块不凭“删了字”猜测正文或自动撤销作者规则。

本模块不授予 HTML 执行权限，不改变隔离或沙箱配置。显示投影由既有受控显示层消费，prompt 投影不能复用 display 投影。

入口为 `packages/compatibility/st-compat/regex/index.mjs`。两个入口都返回 `{text,sourceText,deferred,matched,appliedRuleIds,trace,channel,requiresIsolation}`。旧门面可直接委托 `applyStRegex(text,rules,{channel,isUser,depth,isEdit,macros})`；`isUser` 自动选择 placement 1，否则默认 2，显式 placement 优先。无状态，不需要初始化或销毁；流式原文由宿主维护。

语义核对来源：placement、only 标记阶段、宏／修剪和深度沿本地 ST 1.19.0 定义；JS 替换符按2026-11-29用户明确要求采用 `String.replace` 语义，以原生 JS 结果作为 oracle，不再沿旧 ST 回调把 `$&`、`$$` 与前／后文保留为字面量。流式暂存是本壳的传输保护，闭合后的规则结果与完整消息执行一致。

### 区分脚本源码和替换文本

原生 ST 脚本里的美元符号组合沿用字面量保护，编号、命名捕获和宏仍按原约定展开。核对 SillyTavern 1.20.1（`591f1ebe`，AGPL-3.0）`public/scripts/extensions/regex/engine.js`：其替换回调只处理编号和命名组；不能把另一种导出格式的转义套到所有 ST 脚本上。

来自已有工坊格式识别、由本卡 `regex` / `replacement` 声明的显示替换，按该格式的 JS 替换语义对脚本中的 `$$` 解码一次。例如 `$${i}` 交到模板脚本时是 `${i}`，`$$1` 交给内层正则时是 `$1`，四个美元保留两个。对照本仓 `workshop-semantics.mjs` 的原生替换路径。只读替换声明，不扫描回填后的 HTML；原开场、独立 UI 模板、全局规则、匹配捕获、身份值和提示投影不走此解码。脚本中的全匹配与前后文符号仍按字面量保护，不让消息内容进入脚本。

[显示宿主](../../st-shell-session.mjs)负责显示深度、宏取值、缓存复用和出错后的恢复。[面板识别](../../html-author-panels.mjs)另核对哪些原声明在替换后仍然有效。正则的默认 `trace` 结构不变。作者脚本已启用、规则含面板文档，或模板处理开启且替换串含 `<%` 时，宿主可用 `includeReplacements: true` 保留匹配项的 `replacement` 原文。保留原文不授予脚本执行权限。
