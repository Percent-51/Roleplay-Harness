# 首次启动引导：Root 四处挂载已完成

Run：`run_785ec8732eca`  
当前 Task：`task_bef86137a839`  
当前 Dispatch：`ctx_e0573fcf9fea`  
原组件 Task：`task_dfec7a796d2e` / Dispatch：`ctx_cd5c0c05825b`

## 可直接采用的交件

- `QuickStartGuide.tsx`：配置模型、导入卡片、开始游玩三步，随时跳过，设置内「再看看引导」，目的页收起为「继续引导」。
- `first-launch-guide.mjs`：持久进度、旧关闭记录兼容、当前配置事实投影及游玩前提示文案；没有网络、模型或凭据读取。
- `quick-start-guide.css`：沿现有颜色、字体和层级变量；三步导航、44px 控件、窄屏宽度边界，不创建遮罩或焦点圈套。
- `first-launch-guide.md`：行为契约与 Root 接线条件。

`modelConfigured === true` 的用户冷开不弹；未读回为 undefined 时也不弹。设置页或原帮助 token 可手动重开，保存模型后至少续到第二步，导入成功后至少到第三步。跳过、收起与完成记住当前步，不重置到第一步。

## 已接入 Root 的四处

1. **显示条件与事实**：目标客户端启用现有 `quickStart`，传 `visible`、`modelConfigured`、`cardImported` 及所选接口公开的 `credentialRetention`；不能只在 0.2 的旧实验入口开启。模型事实须来自已读回的公开配置，不从引导步数或底座健康猜配置成功。`credentialRetention === 'process'` 时第一步正文追加「Key 只在本次运行有效，重启后需要再填一次。」，未声明该模式不显示。
2. **模型直达**：现有 `navigate('settings')` 使用 `openModelSettings` 或等效原动作，明确进入模型与密钥页；不要让重复点击把设置抽屉切成关闭。
3. **导入直达**：新增 `onImport(trigger)` 回调接原导入弹窗。当前不在作品库时先导航并等原弹窗挂好，再调用原 `openImportPreview(trigger)`，实际接受后返回 true；未接受返回 false。不要把 `import` 传进 `navigateTo`，它不是 Root 的页面枚举。
4. **游玩前提示**：原开始游玩动作在明确未配置时消费 `quickStartPlayHint(false)`，展示提示及设置入口。浏览、导卡和作品详情继续可用；undefined 保原游玩核对路径。原导入成功回执更新 `cardImported`，原模型保存读回更新 `modelConfigured`。

现有 `inSettings` 和 `reopenToken` 接口保持，设置入口由组件本身提供；未在 `OpenDesignSettingsView` 重复增按钮。Root 已传配置事实与真实原导入回调，不再停在组件候选。

协调者于本次后续消息释放 Root 单写者，授权此 worker 完成挂载；本次修改 Root、引导组件、引导事实 hook 与对应测试，没有修改注册器、模型设置服务或正式安装产物。工坊首页原挂载保持，并通过其「默认Root缺供件」用例（exit 0）。

### 2026-11-29：补齐已采纳的本次 Key 提醒

Task `task_bef86137a839` / Dispatch `ctx_e0573fcf9fea` 先增加上述条件文案、对应 prop 与 Mock 测试，其余玩家文案不变；收到 Root 空出及四处挂载授权后完成 Root 接线。以下为本次有效结果，前一版 17 项证据与 4,123,530 B 候选留在原 Run 记录，不作为新 Root 的验收。

## 验证结果

**24 项完整 Root、组件与直接依赖测试通过，exit 0；工坊原入口一项回归通过，exit 0。**

- 8 项实际 Root 测试：默认首次出现引导与本次 Key 提醒，三个按钮实际进入模型设置、原导入弹窗和作品库；跳过后设置续看及冷开保进度；已配置用户不弹且保原开档与错误；缺模型仍可浏览作品，开始时提示且不调用 playOpen；实际填写 Mock Key/主模型保存读回后进度到第二步；未知/迟到服务隔离、显式禁用引导保持原入口；无默认应用服务的既有 Root 仍可用原目录路由。
- 11 项组件测试：三条直达各一次、跳过/冷开续看、配置/导入推进、已配用户与未知状态不弹、旧 dismissed、拒写、Escape、隐藏、动作单次派发与迟到回执、缺挂载说明、实际 CSS text 的计算样式；本次 Key 文案只在 process 模式第一步正文显示。
- 原快速引导与 custom-ui 文件 5 项通过，保持原卡片状态与文档生命周期测试。
- 工坊「默认Root缺供件」回归通过：无新工坊请求，原系统深链仍可打开。

测试文件：

```text
packages/client/runtime-shell/tests/first-launch-guide.test.mjs
tests/multi-runtime/client/first-launch-root.test.mjs
tests/multi-runtime/client/quick-start-custom-ui-experience.test.mjs
tests/multi-runtime/client/workshop-home-root.test.mjs（只运行默认Root缺供件）
```

使用现有 `tools/project-run.mjs`，运行记录与临时目录：

```text
<RPH_STORAGE_ROOT>/test-runs/first-launch-root-20261129/
```

**同一正式 esbuild 的完整 Root 构建通过。** Root 测试使用真实 Root 与完整相邻组件/CSS 的构建，不是提取一段 JSX；输入、导航、保存按钮与弹窗为实际 React DOM，服务为可回放 Mock。

**现有 0.2 canonical 构建通过，exit 0，4,136,861 B，288 个记录输入。** 独立候选位置：

```text
<RPH_STORAGE_ROOT>/builds/first-launch-root-20261129/054f7b4a-7c72-4c7b-be21-86d70fc1c1e1/client.js
```

该候选用于编译证据，没有安装、热替换或发布。引导默认开启时读取原公开设置/默认模型状态，不发现模型、不生成、不保存或应用；显式 `quickStart: false` 保持没有新增引导读取与准入条件。

## 未完成的集成证据

已更新 `rph-0.2-desktop-assembly.test.mjs` 的旧引导按钮与记录格式断言；其 override 的 metafile/input 读取改为 `dirname(built.output)`，确保核的是同一候选，不混用旧固定目录的输入记录。

针对新 canonical 候选跑原 emitted Root 的广域 HTTP/DOM 测试时，**源码输入核验已通过，但在旧工坊页签断言处失败，尚未到引导操作**：

```text
AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal
actual: ['chat', 'coop', 'dsh', 'import', 'st']
expected: ['coop', 'dsh', 'st']
tests/multi-runtime/client/rph-0.2-desktop-assembly.test.mjs:257
```

这是原广域测试未同步已有新增 `chat` / `import` 页签，未修改这条非引导断言或放宽它。广域 HTTP/DOM 测试的 owner 需按已批准工坊页签同步该断言后，再检查其余流程；本次引导实际 Root 的首次打开、三条直达、跳过续看与已配置不弹已由专属 8 项测试通过。

没有调用真实模型或截图。源改动及恢复备份在 D 盘，构建/测试输出在 E 盘；未发起 C 盘文件写入。
