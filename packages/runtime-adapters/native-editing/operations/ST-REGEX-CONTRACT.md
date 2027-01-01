# 单条Regex开关不授执行许可

后继沿`native-operation-catalog@1`的`setRegexEnabled`，不新增公开保存协议。首冻结237源供件保持；本增量只在准确当前累计输入上构建。

## 三种存储原意义保留

- GLOBAL：只改当前认证settings的`extension_settings.regex`准确一条`disabled`，不改插件门或许可名单。
- SCOPED：只当前明确卡、非group、原已允许单卡执行及卡编辑权限；原PNG/merge-attributes writer与card CAS，不发新授权确认或调用allow。
- PRESET：只当前准确API/name、原已允许preset执行、settings和preset文件双权限；先在同account锁核两资源witness，再沿原settings→preset文件双写顺序，第二失败保首个已提交事实。

`storedEnabled`来自条目disabled；`effectiveEnabled`还受原regex插件与精确scope许可影响。无原ID用本次原列表index＋完整对象witness定位，不给卡补ID、不模糊匹配名字。未许可目标不可用于操作；同scope能力由真实可执行目标和原browser函数公告，不以DTO授grant。

catalog是可操作目标清单：未获原SCOPED/PRESET许可的条目不进入公开targets；GLOBAL合法目标仍可操作，即使plugin关闭而effectiveEnabled=false。UI无需也不能从effectiveEnabled猜目标授权。私有capture仍核原名单与完整列表，许可撤销后旧catalog拒绝，prepare的准确allowed门保留；不新增公开grant字段或扩大授权。

## 原存储与显示一起采用

执行原`getScriptsByType/saveScriptsByType`准确分支；不调会自动allow的`saveRegexScript/toggleRegexCallback`。只本显式operation收编原card/preset保存到同child可信提交闭包；旧caller缺省仍走原HTTP、原错误和回调。真实`loadRegexScripts`和`reloadCurrentChat`完成后才签active显示已采用，不写新HUD或发模型。

正常no-op零写零reload。任何列表、许可、文档、会话或资源witness变化先拒；已commit后reload/Error独立记录committed/applied，冻结Error保持原对象。运输unknown不自动重试。退休关新，所有已accept提交与读回结清后再卸载，失败保原账等待明确可信恢复。

## 可信边界

Node account持有capture/CAS和原writer；browser只本笔固定public payload，不能选择私有capture/revision/path。跨进程browser registrar仍由实际原文档owner供，缺此能力则对应catalog项false。本SOURCE的同进程/原函数测试不授产品权限；实机UI/冷续由后继消费者验证。
