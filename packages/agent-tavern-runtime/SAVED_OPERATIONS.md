# Agent-Tavern 原保存操作的宿主合同

游玩分支和存档管理分支都只携带子档实际保留消息的 Helper 楼层变量。切到玩家输入时保留这条输入的数据，但不带原答复的数据；切到答复时两者都保留。独立命令和隐藏注释按各自消息身份处理。角色、脚本、聊天变量不属于消息切点，不以楼号清理。旧待续档即使还存着已舍弃答复的附加数据，也只在成功写入新答复时排除该同号旧数据，不在读取时改档。

玩家通过原 `playAction` 信封改写历史楼。宿主提供编辑、重生、重试及其确认或取消，末楼另有 `message:retry-stage` 用于单补结算或建议。删除尚未接入，不公告。

`edit {messageId}` 返回宿主签发的 editor；`save-edit {editId,text}` 先返回确认，`confirm {confirmationId}` 才调用 `store.reviseTurn`。修订只改所选文字，保留后续剧情、已结算账及原稿。取消不改剧情。重生/重试另行确认；确认后调用 `engine.regenerate`，使用原玩家 input。主笔和记忆查阅只看目标楼前的历史与硬账；原档在生成期间保持完整。仅当新正文可提交、原档和修订仍匹配时，才把替换本楼和移除后续剧情一次落盘，再按原约结算。失败、取消或提交前进程退出不依赖事后恢复。底层显式截断操作仍按原约立即生效。

从开场分叉时，保存校验和分叉使用同一个开场检查点：脚本通过原接口提交过开场状态的，以该档 `helperOpeningState` 为准；未写过的档沿用所选开场和玩家身份对应的初值。子档不继承后来剧情的硬账，不重跑初始化脚本。玩家楼前、助手楼后仍各取该楼检查点。查询旧请求只作回执核对，不把已撤换的回复恢复到当前线。

请求接纳及终态写在原 Session JSON 的 `hostRequests`，由原 store 原子 writer 保存，不建立第二账簿。请求ID在同会话内绑定方法和输入；同ID不同输入拒绝。查询 `playRead {requestId}` 返回 not-accepted/accepted/terminal/unknown；冷启未结请求为 unknown，不自动重放。取消只匹配当前 runId，旧 caller 不带 runId 保持原取消行为。

`playFork {scope,revision,requestId,anchor?:{messageId}}` 校验五维与源保存头。缺省保当前完整档；助手楼保本楼 after，opening 保初始状态。玩家楼保本楼 before 与原 input，保存为新档 `pendingInput`，快照末楼仅该玩家输入并给出 `pendingAction.text`；不自动生成。新 Session 保 parent 和真实 checkpoint，原线只推进 fence、不改正文或硬账。原 close 保存尾回执记录 close 前 revision 到已确认 head，fork 仅接纳仍然对应当前 head 的回执。

`playExport {scope,sessionIds?}` 先排该作品已接纳任务/settlement，采完整 pack、Session JSON、选定 parent/branch 与同 SQLite 两表原 scope/source/overlay；不用有限目录或可见消息代替存档。返回 `unified-play-archive@1`，sessions 项为 `{scope,save}`，memorySnapshot 保逻辑原值，assets 列实际绑定资源。当前示例 pack 全为内联资源，assets 为空。消费原 `createPortableGameSession / snapshotUnifiedMemory / exportPortableBackup`，`download:{filename,mimeType,encoding:'base64',base64,manifest}` 提供真实 ZIP 字节；只有联合身份/两表读回通过才公告 archiveExport。parent 继续原三字段，精确楼角色与 checkpoint 放 `branchAnchor`，不改变原 portable typed parent 合同。
