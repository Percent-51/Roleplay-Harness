# ST 同 child 编辑权威启动供应

本域在构建期供应固定 `server.js` 和初始化模块；父进程通过原 `serviceFactory`／`spawnImpl` 接口只传公开授权 binding，配置在实际 native child 内生效，不在父进程配置另一个 authority。

## 唯一新接口

- `RPH_ST_NATIVE_EDITING_BINDING_V1`：父 Node 写入 child `env` 的 JSON，字段仅 `{instanceId,generation,userHandle,cardWorkIds,settings}`。
- `cardWorkIds` 是明确批准的原头像文件名数组；空数组不授权任何卡。`settings` 必须是 boolean，`false` 不授权设置。禁止通配符、路径、重复文件名、额外字段。公开 DTO scope 不能增授 binding。
- `createStNativeEditingServiceFactory({binding,ManagedService?,spawnImpl?})` 返回原 adapter 可用的 `serviceFactory(options)`。不改变命令、参数、cwd、stdio、windowsHide 或其它 env；省略 binding 沿原构造与启动行为。
- `initializeStChildNativeEditing({env,globals,configure})` 必须在原 CLI／DATA_ROOT 初始化后、`server-main` 导入前调用；固定 `server.js` 在原启动 try 外执行它。坏显式配置或原 configure Error 直接拒绝启动，不吞成禁用。

原 `request.user.profile.handle/enabled` 与原 `request.user.directories` 必须存在且匹配 binding；authority 自身 `validateScope`／认证目录／当前 instance／work 校验仍生效。固定 `stockCas:false`，不改变 stock 请求语义、密码、CSRF、logging、正则许可或预设能力。

## 构建与装配

`buildStChildBootstrapSupply({sourceRoot,authorityRoot})` 只返回内存文件 Map，不写 vendor、用户数据或运行时树。`sourceRoot` 是准确 SillyTavern 1.19.0 AGPL-3.0 原源；`authorityRoot` 是已经准入的 R3 完整固定树。供件增量为 `server.js`、`src/native-editing/child-bootstrap.mjs` 与原 LICENSE。装配 owner 合入 R3 十源和这两执行文件，一并保留许可证；生成 server 永远从原 server 派生，不覆盖原分析归档。

父必须将 factory 接到同一新 child 的真实 ManagedService；子路由仍经原登录／CSRF。主 shell `POST /api/native-editing` 与 child `/api/native-editing/read|save` 分层，不能给 browser 替代地址。供件通过不代表安装、服务启动或实际用户写入已完成。

后继 outer unified wrapper 的显式 Node accessor 转交见 `wrapper-supply/README.md` 和 `supply-unified-wrapper.mjs`。最终 `authorityRoot` 取当前已准完整 manifest（本次 R4），原 R3 generated 仅历史；bootstrap 原算法未变。
