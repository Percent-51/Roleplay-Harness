# 3C · 游玩学习和写作预设

认证宿主 `POST /api/rph-0.2`，服务 `personalMemory`。`target` 是当前游玩 `{runtimeId,workId,sessionId}`。

- `learn({target?,correction?,summarize?:boolean})` 返回 `{candidates:[{id,excerpt,text,recommendedScope,kind,turn}]}`。只读当前有效分支的已完成指导重写，或玩家本次主动提交的明确纠偏。默认保留原句，显式 `summarize:true` 才将摘录送给已选主模型归纳，模型没有写权限。默认作用域为当前作品，跨作品写入须另选。按会话、分支和楼层消重，确认时再核正文，撤销、失败、旧回复不入库。
- `confirmLearn({id,scope,text,confirmed:true})` 返回 `{entry}`。`work` 只在当前引擎的本作游玩可读，`play` 跨作品游玩但不进工坊，`workshop` 只供工坊。整理按分类及以上范围分组；已合并来源仍算已确认。失效、越界、重复确认分别报 `LEARN_STALE`、`LEARN_SCOPE`、`LEARN_ALREADY_APPLIED`。
- 此处的 `entry.titleFromText` 表示标题是否跟随正文。`personalMemory.update` 只需提交实际改动；标题变化后视为手工标题。标题从确认后的正文生成，不采用原始摘录。确认时的来源保留用于核对，不作为第二份指令。
- `toWritingPreset({name?,outputLanguage?,ids?})` 保存并返回 `{entry,count}`；仅从玩家级写作偏好和规则生成。没有可选条目，或明确指定的 ID 中有任一项不适用，整笔报 `LEARN_EMPTY`，不部分生成。需核对范围的旧合并条按[个人记忆的审阅与恢复规则](../memory-service/personal/README.md)处理。分享只导出 `entry` 的四个标准根字段。来源 ID 和采用文本存在本机表中；发包核对当前实际预设和来源全文，改写后不再消重。导入他人预设不继承其私有来源。

## 反馈附件（替代 2.9/2.10 限额）

安装版、便携版和 Android 载荷在用户生成 ZIP 时从随程序分发的 `release-02.json` 读取构建身份。`diagnostics.json` 可附 `release:{kind,version,sourceRevision}`，只取分发类型、产品版本和这次冻结的提交号，便于区分相同版本号的内测包。没有可验证格式的发行标识时省略这一项，仍可生成反馈。它不代表签名校验结果。页面输入、数据目录和作品不能指定这三个字段，不带出清单的其他内容。

`feedback.createPackage({type,description,attachments?})` 保持原输入，PNG/JPEG/WebP 单张 10 MiB；UTF-8 txt/log/json/md 单份 2 MiB、日志合计 6 MiB；最多 10 件、输入合计和最终 ZIP 均不超过 24 MiB。返回 `{path,entries,attachmentCount,redactionCount,imageWarning}`。日志按字段或行内替换，`sessionId` 只在本包内关联。仅写本机；`imageWarning` 非空时原样显示，分享前仍需核对图片和文字。错误码沿用 `FEEDBACK_INPUT / FEEDBACK_ATTACHMENT / FEEDBACK_LIMIT / FEEDBACK_STORAGE`。作品素材仍限单张 5 MiB。
