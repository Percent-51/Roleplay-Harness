# 自家编辑界面读取原数据，只保存明确差额

卡片编辑与设置界面共用 [`native-editing@1` 服务](service.mjs)。它从原数据中[投影允许读写的字段](fields.mjs)，只提交明确修改的部分，不让界面重建整张卡或另存一份设置库。

下面是可信宿主中的接线片段。相对导入以本目录为准；`read`、`commit` 和 `assertAuthorized` 由现有宿主提供，须对应同一个原数据源和写锁。`instanceId`、`workId` 与 `sessionId` 也取自获准的当前范围，不从输入框或请求正文推断。没有会话时显式传 `sessionId: null`。

```js
import { createNativeEditingService } from './service.mjs';
import { createScopedNativeEditingOwner } from './scoped-owner.mjs';

const owner = createScopedNativeEditingOwner({ read, commit, assertAuthorized });
const editor = createNativeEditingService({ owner });
const scope = { instanceId, runtimeId: 'sillytavern', kind: 'card', workId, sessionId };
const before = await editor.read(scope);
const after = await editor.save({
  scope: before.scope, revision: before.revision,
  changes: [{ id: 'description', value: '新的完整人设正文' }],
});
// UI采用after.revision，预览沿原工坊；save不启动会话或模型。
```

这个例子使用 [ST 的原生读写适配](scoped-owner.mjs)，`assertAuthorized(scope)` 必须明确返回 `true`。完整开发宿主也可用 `createRphNativeEditingOwner({ store, instanceId, assertAuthorized })` 管理 `runtimeId: 'rph'` 的数据；该实现不随公开源码提供，不能给 ST 适配器改个名称就当作同一数据源。

`read` 返回 `{revision,native,capabilities?}`，`commit` 接收 `{scope,expectedRevision,native}`。必须在[原写锁内核对修订再保存](ST-AUTHORITY-SEAM.md)，服务保存前的读取不能替代 CAS。原设置路由 `/api/settings/save` 和卡片路由 `/api/characters/edit-attribute` 本身没有这个共同的修订契约，不能把 HTTP 200 当作并发保护。

字段缺省与空值分别显示，`fields[].writable`决定能否编辑。`capabilities.operations`中false操作继续走原入口，不改一个预设名字冒充预设载入，也不以Helper许可冒充Regex授权。

完整原卡／settings只在可信owner与service之间流动；UI只收到固定字段DTO。保存只替换明确字段，原Error与已提交但重读不一致分账。RPH全局规则设置写global权威，card规则写当前卡，合成缓存不写。

## 当前证据与接线点

- 真实NativeStore临时目录完成card／temperature保存与重读，unknown／原scope／ABA／no-op保持。
- ST 1.19.0原PNG serializer完成description往返，root/data明确字段一致、其他原扩展保持；原serializer的ccv3归一化保留。
- 原RPH load片段实际重读global规则新值，卡与合成缓存不变。
- CAS原Error、只读字段及提交后不一致不会触发第二保存或回滚。

上述隔离往返来自开发环境（Node.js 24.22.3，208 MB／stack 8），配套专测未随公开源码提供。宿主授权、ST 原服务的 CAS 接线、预设切换、许可操作、统一界面和真机冷启动仍须分别验证。
