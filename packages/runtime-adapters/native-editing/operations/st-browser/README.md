# ST 原生操作只在固定文档内执行

`createStOriginalOperationBrowser` 使用当前原 `PresetManager`、Regex许可和聊天重载函数。预设不是名称保存；必须完成原change的全部BEFORE/AFTER事件与参数应用，再把原script完整settings payload交同child实际CAS writer。

`supplyOriginalStOperationBrowserSource` 是返回正文的构建期supplier，输入同版本当前累计 `script.js/openai.js/world-info.js`。它给原script添加显式保存上下文接点：本操作收集debounced/direct保存，不修改全局fetch；旧stock保存沿原函数。已有stock延迟保存尚未结束时拒绝新操作，不取消或吞掉用户旧保存。原错误、事件、参数与非operation路径保留。

初始化依赖：原 `getPresetManager/getChatCompletionPreset/settingsToUpdate/migrateChatCompletionSettings`；固定script的 `settingsContext`；Node批准的 `assertCurrent/assertExclusive/assertAuthorized`；同child `saveAndReadBack({scope,expectedRevision,native,scheduledSaveCount,directSaveCount})`。身份与独占能力来自可信原文档登记，不从scope或JSON confirmed授予。无真实依赖的operation capability为false。

预设连接差额在调用select/BEFORE前私有核：与当前原设置相同可过；真实受管owner明确批准才允许不同连接/secret字段原样应用，不能剥字段、换模型连接或公开它们。BEFORE事件reject仍可能finally应用；原Error保持，`isAppliedFailure`独立记录，未进行CAS不标committed。

单卡grant使用原可见 `Popup.show.confirm` 或可信owner核已批准票；同时核card/settings权限，准确当前avatar且非group；取消返回cancelled不写。重载走原mutex和准确身份。世界书调用原 `saveWorldInfo` 的cache/event流程，构建期给其原`_save`一条显式writer接口，取得真实CAS outcome后才发事件；缺写接口继续旧stock行为。

这些是固定源和可回放局部组合，不是已安装真实main/browser IPC。父供件须将接口接实际原文档与同child owner后才能实机公告能力。

## 单条 Regex 开关不附带许可

`setRegexEnabled({scope,target,enabled})` 以原 `getScriptsByType → saveScriptsByType` 执行 GLOBAL、已允许的 SCOPED、已允许的当前 PRESET。`target` 含准确 `type/index/scriptId?`、SCOPED 的 `avatar` 或 PRESET 的 `apiId/name`，及 Node 本笔捕获的完整 `expectedScripts`；数组未深等、身份/会话/许可改变或 group 时拒绝。只改该条 `disabled = !enabled`，原未知字段、顺序与名单保留。原无 ID 不补 ID；no-op 不写、不重载。全局 plugin 门与 stored/effective 状态分开。

SCOPED 原 `writeExtensionField` 保留 data/json_data/editor 镜像，通过本笔显式 `commitCardAndReadBack({scope,target,native})` 提交完整当前卡。PRESET 原 `writePresetExtensionField` 保留 settings→preset 的准备顺序；原 settings 保存由本笔 context 收集，在原 `savePreset` 接点一次交 `commitPresetAndReadBack({scope,target,settingsNative,presetNative})`。Node owner 在首写前核两完整资源，按原 settings→preset 两次真实 IO；第二 IO 失败保首 commit 与原 Error，不回滚或重试。GLOBAL 沿原完整 settings payload 单 CAS。私有 capture/revision 不进入 browser 提交载荷。

构建期 supplier 可额外输入同版原 `regexEngineSource/regexIndexSource/extensionsSource/presetManagerSource`。固定 index 仅显式 Regex 操作期间不补无 ID，CHAT_CHANGED 仅 clear/load、不发未批准的嵌入 Regex Popup；旧原生操作外行为保持。成功执行原 `loadRegexScripts`、原 mutex `reloadCurrentChat` 与 formatter，再复核文档/角色/会话。冻结 Error 的 committed/applied 事实仍由私有 outcome reader传递，不写 Error 属性。

可信 Node 可调 `readRegexContext(scope)`，返回当前 `pluginEnabled`、安全 character/preset 身份与许可及三组原 scripts；它是私有目录核对读口，不公开完整 native、key 或 grant。新增两个 commit closure仅新 Regex 调用必需；旧预设/世界书 caller 不增加前提。
