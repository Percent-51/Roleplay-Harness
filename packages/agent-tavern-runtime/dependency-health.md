# 导入时选择配套世界书与检查运行依赖

在现有 AT 导入请求中，`files` 仍按附件 ID 精确匹配。`sourceMetadata: {worldbook_files:['book.json'], worldbook_mode:'replace'}` 表示玩家已选这一本作为运行书，替代嵌入书而非叠加；缺件、多个文件或格式错误均中止。只认调用者显式指定的替代模式，不允许卡自行指定替换。默认仍按原契约追加，缺可选书保留警告。原卡不改写。条目总数包含关闭的条目，候选数另计，不能用后者宣称完整注入。

`normalizeAgentTavernIntake` 的返回值、桌面 AT 导入/读取回执和会话 `readDiagnostics` 提供 `dependencyHealth`。只读投影包含 `status: blocked | review | matched`、`matched`（资源类别、文件、条目数或模式）与 `issues`（`code, severity, reason` 及可选 `file, capability, sources`）。不保存到存档，不返回绝对路径、脚本或卡片正文。导入回执反映导入时，诊断按该存档实际绑定版本计算。`matched` 只表示检查过的材料匹配，不是实机或全部脚本可运行的保证。

脚本检查仅分析声明与可解析的 EJS 代码，不执行卡内脚本。作者扩展的独立运行环境、生成级骰池、结算回执和 PRE/POST 生命周期不能用通用随机数代替。识别到明确缺少的调用时列出能力和条目；无法静态确认的脚本保留待核验状态。导入可保存原作，原运行错误照常抛出。
