# ST 公开版固定执行源与原生端口 v1｜2026-12-15

**0.2 产品使用公开固定层。** Windows 安装版和便携版及 Android 载荷把 29 个路由、47 条受管模块导入边、1 份 AGPL-3.0 许可列在产品根 `resources/text-runtime-fixed/sillytavern/public-agpl-v1/manifest.json`。受信索引是 `resources/st-public-index.json`。见[实际包内许可位置](third-party-licenses.md)。随包固定层不等于安装完整上游服务，也不能代替对应源码、重建或真机验收。

## 构建、安装与启动

以下文件相对 `packages/runtime-adapters/sillytavern/`。构建机只调用 `installation/build-public-execution-source.mjs`，安装后的 Node 入口只依赖 `fixed-native-adapter.mjs` 和纯读模块，不把开发工厂送入安装包。

```js
// 构建期：distributionRoot 是受信 ST 1.19.0 发行根，outputRoot 必须尚不存在。
const { fixedExecutionSource: receipt, manifest } = await buildPublicExecutionSource({ distributionRoot, outputRoot });
// 安装期：从受信安装索引拿 receipt；只把 root 重定位到只读安装目录。
const fixedExecutionSource = { ...receipt, root: installedRoot };
const { resources } = await readPublicExecutionResources({ fixedExecutionSource });
const adapter = await createPublicNativeAdapter({
  distributionRoot, fixedExecutionSource, dataRoot, controlRoot, port, nativePort, workspaceId,
  nativeContent: { enabled: true }, unifiedPlayEnabled: true,
});
await adapter.start(); // 退出时 await adapter.stop()
```

- `public-execution-source.mjs` 导出 `PUBLIC_EDITION = 'st-public-agpl@1'`、`PUBLIC_PROFILE`、`PUBLIC_RUNTIME`、`PUBLIC_ROUTES` 和 `readPublicExecutionResources`。返回 `{manifest, resources: Map<url, resource>, profile}`，`resource.body` 是实际字节。`contract` 仍为 `st-fixed-execution-source@1`，`edition` 才是供应身份；版本化端口为 `/__managed/unified-execution/public-native-ports-v1.mjs`。旧 profile 的八个布尔项全部为 false；本版不提供旧扩展、MVU 插件或群聊开关的等价实现。
- `receipt` 的 `contract / edition / profile / integrity` 原样保留。`integrity` 是按清单文件、白名单顺序资源、许可文件逐项绑定相对路径、长度与字节的 SHA-384 回执，**不允许从待验目录再生成信任值**。安装索引须受发布链保护；它不是对整个 ST 发行目录的签名。固定树只含 `manifest.json`、`PUBLIC_ROUTES[].file` 和 `PUBLIC_LICENSE.file`，合计 31 个文件。多文件、链接、字节替换、缺件、错误 profile 或版本均中止，不回退开发入口。
- 原生发行根另供 `sillytavern@1.19.0 / AGPL-3.0`。`importClosure` 是受管 `.mjs` 发出的依赖边，不代表整个发行版、Node 依赖或用户插件的递归许可证清单。除白名单内部路由，仅准 `/scripts/` 下的 `st-context.js`、`utils.js`、`world-info.js`、`popup.js`、`slash-commands/SlashCommandParser.js`。构建与公开入口拒绝预装第三方扩展；启动前另核 `default-user/extensions`，旧用户数据不自动删除或迁移。
- 装配断言：`inventory`、受管 `importClosure` 和固定树中 `vendor/helper-4.12.1/`、旧扩展的 `manifest.json`、`dist/index.js`、`dist/index.css`、`dist/index.js.map` 均为 0；`licenses` 中 PolyForm-NC 为 0；公开存档 `plugins` 为 `[]`。同时排除 `unified-helper-event-stop.candidate.mjs`、`unified-helper-message-source.candidate.mjs`、`helper-character-confirmation-source.candidate.mjs`、其消费者、联合编译入口及 source map。保留的 `helper-write-settlement.mjs` 是本项目的暂停与排空协调点，不是扩展包。新端口独立实现于 `public-native-ports-v1.mjs`，使用原生事件、ST 上下文与项目自有保存验证器，不加载上游实现。

## 受管文档如何调用

同一受信执行文档在 `runtime-bootstrap.mjs` 安装并导出 `publicPorts`，先安装再启动轮询。待 `playOpen` 成功后，宿主从当前租约取 `managedDocumentId`，从当前消息快照取 `messageId`。不把所有者、确认回调或原生事件透传给作者 iframe。

```js
const owner = await publicPorts.openDocument({ workId, sessionId, managedDocumentId, messageId });
const subscription = owner.on(eventName, refreshView, { once: true });
try {
  const { text } = owner.readMessage();
  await owner.writeMessage({ expectedText: text, text: editedText });
  // 仅在角色绑定了主世界书时调用：await owner.readWorldbook() → { name, data }
} finally {
  subscription.stop();
  owner.close();
}
```

1. 每次打开按当前原生角色、聊天、文档、唯一稳定行 ID、活动 swipe、聊天完整性标记和主书复核。由宿主 `Popup.show.confirm` 明确同意，不能用调用者的布尔值代替。确认返回后再核身份，拒绝为 `ST_PUBLIC_DENIED`；群聊、过期、错行、冲突的历史变体或身份变化为 `ST_PUBLIC_DOCUMENT_STALE`。重开同一行、退休或关闭撤销旧订阅。`stop()` 幂等，`once` 先注销再回调。
2. `readMessage()` 返回 `{messageId, swipe, text}`，`text` 对应原生 `mes`；单版本 `swipe: null`。`readWorldbook()` 只读当前角色主书的副本，异步返回前复核，无书报 `ST_PUBLIC_NO_WORLD`。不授予跨角色选书或任意世界书写权限。
3. 修改只同步当前行 `mes`、活动 `swipes[i]` 和已有的活动显示缓存；保留其他版本与元数据。旧正文报 `ST_PUBLIC_CONFLICT`，生成、编辑、暂停、并发提交报 `ST_PUBLIC_BUSY`。走 `saveChat` → `/api/chats/get` 整档与元数据回读，原生关闭前排空。失败仅在仍持有相同行和写入值时补偿保存并回读，成功回滚仍抛原错。`ST_PUBLIC_ROLLBACK_UNCONFIRMED` 阻止后续写入，须先重载核对；`ST_PUBLIC_SAVED_REFRESH_FAILED` 表示已经保存，只刷新视图，不能重发。

## 原生服务装配的迁移检查表

以下是早期独立服务的迁移要求，行号对应当时的实现。当前 0.2 的 Windows 装配走 `packages/desktop-release/installer02/build-windows-preview.mjs`，Android 走 `packages/mobile-android/full-app/stage.mjs`；核对这两条路径时以产品库存与实际读取为准。

| 位置 | 接线与验收 |
| --- | --- |
| `packages/desktop-product/fixed-text-runtime-layout.mjs:39–43,45–60` | **从公开 profile 彻底剥离 `CC-BY-NC-4.0` 旧固定源**：不再定位 `rph/default`、读取 `FIXED-SOURCE.json` 或返回对应 `rph` 运行分支。ST 只选 `resources/text-runtime-fixed/sillytavern/public-agpl-v1`，取消旧双目录选择和批准开关。透传受信回执，不要只拼 `{root,contract,profile}`。 |
| `packages/desktop-product/installation/assemble-installed-product-source.mjs:88–89,127–131` | 从 `resourceSpec.groups`、`selectedResourceTargets` 和最终源码归档同时移出旧两套固定源及 NC 供应。移除第 128 行对 ST `vendor/` 的全量复制，改为上述 31 个固定文件及独立受信索引。Node 只跟随公开固定入口的依赖，另保留原生服务所需 `bridge.js`、`bootstrap.js`、`managed-native-stop.mjs`。不要让静态依赖扫描从旧开发入口重新带回补丁消费者。 |
| `packages/desktop-product/rph-0.2-native-runtime-supervisor.mjs:6,130–149,164–169,285` | 公开构建直接导入 `createPublicNativeAdapter`，强制 `stExecution.fixedExecutionSource`，保留现有 `checkedPath`、端口及服务工厂，禁止缺源走裸适配器。恢复与普通启动传同一回执，`checkStFixedRuntimeDependency` 仅 `matched` 放行，缺失或不匹配返回 `requiredRuntime`。 |
| `packages/desktop-product/entry.mjs:259,272,283–290,299` | 同步移除公开版对 `text.rph` 的设置同步、启动和端口依赖；取消默认开启旧 Helper、批准作品列表选源。对作者脚本另做受信调用者接入，本阶段不会自动运行旧扩展脚本。 |
| `packages/compatibility/charx-and-portable-backup.mjs:606` | 当前恢复仅重建 `{contract,profile,root}`，会丢失公开回执。阶段 2 由宿主透传受信 `edition/integrity`，不可从备份或旁置清单自签。保持 `portable-st-native.mjs:228` 的九字段 `st-fixed-runtime-dependency@1` 不变，用版本化库存、闭包、许可、插件和 profile 精确比对；旧档需要对应旧环境，不重写描述。 |

## 验收与证据边界

在仓库根执行 `node --test --test-reporter=spec tests/multi-runtime/sillytavern/public-agpl-runtime.test.mjs`（Node 24，需已备好的 ST 1.19.0 发行目录与依赖）。测试使旧树和候选模块在解析、读取时不可用，独立临时发行根和固定树不含旧扩展。使用实际 `ManagedService` 子进程、回环 HTTP、聊天 JSONL、世界书接口、安装目录中的浏览器运行时与端口模块；DOM、弹窗选择、事件源及原生上下文由确定性夹具提供。确认失败、订阅停止、切换身份、活动 swipe、冷读、保存失联补偿和补偿失败均有反例。

**交付时另核**：成品与对应源码的许可清单、干净实例的扩展发现、真实 UI 弹窗和事件派发、完整备份恢复、旧环境缺失提示及卸载回退。原生进程和离线文档夹具只证明各自覆盖的行为。
