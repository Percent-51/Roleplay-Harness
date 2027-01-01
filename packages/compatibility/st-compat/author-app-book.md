# 作者应用读取当前作品的内置资料

有的作品把状态界面保存在不参加送模的书条目里。界面先按版本找到资源，再按目录标题打开人物索引。另一些作品在玩家选择联系人后，只取启用的设定条目。不能仅给应用本轮触发过的条目，也不能为显示界面把资源改成常驻提示词。

[projectAuthorAppBook(entries)](bridge/author-app-book.mjs) 接受宿主已经核准的本档绑定书副本：ST 用本卡助手的 `getWorldbook`，AT 用 `playBoundWorldbook`。返回用于作者应用 `currentCharacter.worldInfo` 的只读数组。宿主应在需要该资料的隔离文档运行首段脚本前备好它；独立发送或重新装配文档时重新核对作品修订、档支、读权与当前绑定。该映射不查询书库、不启用条目、不解析资源，也不提供写回、跨档或模型调用能力。

- 顺序、重复项、空标题、空内容和布尔 `enabled` 原样保留。逐项将助手的 `name` 还原为 `comment`，保留 `content`；不传助手的内部标识、策略、扩展或认证信息。
- 上游已经省略的文字字段保持缺失，位置仍在。不能推断为空字符串、替换为邻项、从其他来源补回，或把缺失当成可用的界面资源。缺少明确启停位或文本不是字符串的输入不属于此接口。
- 不依赖真实父页或宿主框架对象。作品显式依赖切换角色、写书或保存整份配置时，只读条目不能代表这些操作已经成功。

## 核对放在绑定书里的底栏程序

有的底栏把样式和脚本放在一个不参与送模的条目里。启动时，作者从当前角色的书中按标题读这条记录，用其中的版本号核对界面程序。宿主需要分清作者指定的条目和正文中提到的同名资料。

宿主只把已核定的原底栏 `htmlTemplate` 和同一修订原书的 `character_book.entries` 交给 [fixedFooterProgram(html, entries)](bridge/fixed-footer-program.mjs)。它核对可执行位置的静态声明、当前角色的读取路径、唯一原条和完整 JSON 字段结构。标题或 UID 重复、版本或卡标识不符、靠拼接选择程序或无法确定读取来源时返回 `undefined`。

命中只返回 `{index, uid, comment, version, card?, access, needsUuid, fields}`。下标从 0 开始，和作者 UID 分开；`fields` 仅列原字段名。新式读取用 `proxy.currentCharacter` 并明确检查身份，旧式用 `setupState.currentCharacter`，不需要身份标记。两者只定位本卡的 `worldInfo` 条目，不提供真实人物、库标识或程序内容。

这份结果只说明装配需要什么。它不授权执行，不改变条目启停或通用助手的过滤规则。挂载仍需宿主重新核对同版原文、脚本权限与材料安全。缓存、备用全库读取、编辑后的条目和模型回复都不能代替原件。

## 打开本卡书内的压缩状态页

有些底栏只含启动页。它从当前角色的书中按正文首行和版本选择一个停用条目，解开里面的 HTML，再把已读的角色、场景等值填到页面。条目不参与世界书触发，页面也不用获得真实父窗、注册表或整本书。

宿主在本次挂载先核实同一作品、修订、档支的唯一已启用底栏和原绑定书，再调用 [fixedBookDocument(html, originalEntries, readable)](bridge/fixed-book-document.mjs)。输入依次是原底栏的 `htmlTemplate`、原序 `character_book.entries`、此次通过只读投影 `projectAuthorAppBook` 的同序条目。只认静态声明、同一位置的完整原文和明确的停用状态。重复名称、版本不合、缺少准读原文、动态选择、压缩数据无效或绑定不符，均返回 `undefined`，不从缓存、改稿、别的版本或原件补读。

成功返回 `{index, name, version, paths, html, compressedBytes, bytes}`。`index` 是从零起的原条目位置；`name` 是作者在正文首行声明的资源名，不以空标题代替。只解一层 gzip，压缩和解开后均沿用本地应用探查的 4 MiB 限额，记录两种实际字节数。不执行作者的解码脚本或注册程序。`html` 为未填值的完整文档；其中普通文本位置使用的字段必须与原启动页的 `data-native-binding` 声明逐项相符，`paths` 按原声明顺序返回。宿主只对本次准读值沿用 `renderAuthorStateTemplate` 转义展示，不从正文或整份存档补值。

文档仍须经过本地隔离装配和脚本准入。签发失效后不得沿用。另需人物目录时，须另核本作对该行的明确绑定、唯一性与本次读权；读史、送稿、存储及外部访问各按原权限办理。

### ST 底栏挂载前按次取页

仅在启用底栏与原槽一致且能静态识别固定启动声明时，宿主在 `stShellState.compiled.sessionTemplate` 增加 `boundDocument: {ticket}`。固定页未获准时 `ticket: null`，不能退回执行原启动器。普通底栏没有此字段。票据仅在本档、同版声明、本档书头和授权代次不变时可复用，不交给作者帧。普通回合只更新已开放的展示值；换票、卸载或撤权时废弃旧页和在途结果。

客户端在隔离挂载前调用既有 `stCardBridge.dispatch`：

```js
const { value } = await dispatchCard({
  runtimeId, workId, sessionId, method: 'readFooterDocument',
  args: [{ scope, cardRevision, expectedRevision: String(snapshot.revision),
    templateId: issued.id, slot: issued.characterBinding.slot, ticket: issued.boundDocument.ticket }],
});
```

`scope` 是当前 ST 档案完整作用域，含工作区和分支。宿主只认当前打开的正式档或对应试玩档，不重开旧档。此方法不加入作者脚本 API。按本档主书原序和资源首行定位，不按 UID 选页；助手回填的序号不是新授权。每个路径须属于本槽已签字段，在原声明和当前公开值中可读。只返回 `{value:{ticket,expectedRevision,templateId,slot,html,paths}}`，不传其他条目、解码器或快照。首个 `</html>` 后的原尾块也是文档的一部分。

客户端核对原挂载、档支、卡修订、授权、票据与快照修订仍一致后才装配。缺正文、内容更改或声明不符报 `ST_FOOTER_DOCUMENT_UNAVAILABLE`；未授权报 `CUSTOM_UI_CAPABILITY_DENIED`；`TURN_BUSY` 等当前操作结束再取。遇 `ST_STAGE_APP_STALE`、`PLAY_ACTION_STALE`、`PLAY_ARCHIVE_RETIRED` 或 `ST_API_SCOPE` 丢弃旧请求，从当前档重新取得签发。
