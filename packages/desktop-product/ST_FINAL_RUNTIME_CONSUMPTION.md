# ST FINAL-R11 的生产宿主消费

正式供应方从 `FIXED-SUPPLY-FINAL-R11.json` 选定 default 的完整 `fixedExecutionSource:{contract,root,profile}`，调用原 `startSupervisedRph02Bootstrap`，同时供应本工作区的 `workspaceId`。trusted bootstrap 使用同一 workspaceId 构造原宿主身份；省略仍沿旧 `desktop02`，缺 fixed/workspace 的原 native caller 保 Send/read/save，不凭宿主默认值升级其能力。

当前固定根升级为 `FIXED-SUPPLY-READER-R12.json`：R11 原browser资源、九字段descriptor与nativeForkRevision不变，Node供应纳入同一原只读reader。恢复依赖不再静态导入ManagedService，原纯host规则不分流或放宽；正式发行从新的default固定根解析供应。

宿主不硬编码 ST Fork/Export；逐方法取原 status 与真实端口函数交集。R11 原 scope 是保存身份，不表示 memory enabled。`playStatus` 同层保原 `forkOrder:'before-close'`；fork 和原 terminal/completed requestOutcome.result 七字段原样透传，requiresRestart:true。丢回执只查询原请求，close 失败仍保原结果；不猜目录或二建。

Fork 保准确消息 prefix/swipe，聊天级变量按 SillyTavern 原 native metadata merge 继承当前值，不声称历史硬状态回滚。父线账不删、不改终态；实际归属由 ST 原供件处理。

完整作品 `playExport` 仍要求原 close ACK。宿主直接传原 `unified-play-archive@1`、download.base64 和 runtimeDependency；不把快照、单 JSONL 或卡导出当完整保存。九字段 descriptor 保原 format/contract/profile/nativeForkRevision/runtime/plugins/inventory/importClosure/licenses；它是运行依赖，不随作品重复打包程序，也不授权 approvedWorkIds。

原恢复接口只写新独占 native dataRoot，fixed/distribution 两运行根只读。requiredRuntime.satisfied 只签原 reader 匹配，missing/incompatible 保已恢复数据而不挂 Session。未知原样卡字段/实际资源缺口保原错误，不净化卡、不覆盖真实保存。

生产接头验证仅 Mock 原服务与模型边界，使用实际 R11 固定模块、原 Fork/请求账/完整 ZIP/恢复 reader。沿原 build/stage 冻结新 Node 与已发布完整 client/license，旧322-r2和旧固定树不覆盖；源码门与产品资产/安装/实机/真实模型验收分账。
