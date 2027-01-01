# Living-World 保存操作宿主接头

原 bootstrap 默认 v2 工厂和 mode 第二参数保持。新接头调用原实例 `readSavedMessages/save/fork/readFork/openFork/regenerate`，消息 ID 和 revision 来自原保存 frame/version，不从数组或世界轮数推断。

`playAction` 使用统一 `message:edit/save-edit/cancel-edit/regenerate/retry/confirm/cancel`。编辑先签发 editor，再签发确认；确认说明“保留原线，在新分支改写”。只公告玩家楼编辑输入；助手楼只公告 regenerate/retry，不把输入改写冒充助手修字。新线采用原 `fork({regenerate:true}) → openFork → submit`，固定生成 requestId 来自原 DTO；分开调用可把原分支 controller 交本页取消门。原线 append-only SQL 不截断。开场不公告修改/重生。失败保原 Error 的 branch/fork，宿主下一只读快照的 `savedOperationRecovery` 给出原 error code/message 和新 Session 的有限定位，可继续打开；不将未生成的分支判作已生成。成功也保持原 playAction Session 身份，`savedOperationBranch` 提供真实新 Session 给客户端继续打开，不返回跨 Session 快照冒签旧信封。

`playFork {scope,revision,requestId,anchor?}` 先核原五维和当前版本，await 原页面 save 排尾，再把真实保存 head 作为 expectedVersion 交原 fork；若检查期间推进，原 SAVED_REVISION_CHANGED 保留，刷新后重新确认。同 request 的 targetInstanceId 为宿主在原作用域下确定性签发，沿 readFork 原回执复查，不建新账簿或第二目标。新 scope 使用实际 DTO 的 sessionId/branchId，主分支仍 main。原 openFork 使用原 knowledge service 的新 scope，不默认继承私有 overlay；没有模型也可保存/分叉/读。

`playClose` 是本页保存而非永久 retire；关闭本页接纳，await 原 save/知识尾，回执包含真实 revision/diagnostics/dependencies，页面之后可再次继续。全局退出按新分支→原source→原memory顺序排空。

`playExport {scope,sessionIds?}` 先阻止选定Session新接纳，排当前原操作/生成与知识尾，再调用本次 `runtime.save({knowledgePath})` 获取完整native保存及本次诊断。作品来自实际Work，当前Work全部资源内联，不声明不存在的外部资产。通过原 `createPortableGameSession({scope,nativeSave}) / exportPortableBackup` 产真实ZIP，返回原 `unified-play-archive@1` 与 `download:{filename,mimeType:'application/zip',encoding:'base64',base64,manifest}`。原保存还缺完整依赖则保错误，不能以hard commit已成功伪造完整导出；辅助诊断不改写历史，也不让合法已提交RP倒退。

只在真实HTTP ZIP→read→独占恢复目录→caller新空SQLite→原core/知识reader联合读回通过后公告playExport/archiveExport。恢复范围为本次原native保存面：core及知识SQL全值，requestJournal按API字段（未带物理ordinal），不冒签恢复目录已安装/继续游玩。Living仍不建立通用请求账，requestOutcomeQuery:false；原readFork定位不改义。
