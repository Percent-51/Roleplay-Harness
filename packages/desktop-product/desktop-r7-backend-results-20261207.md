# 桌面端后端修复结果（2026-12-07）

后端候选已完成：LW 新面板字段、翻译时限与语言、ST 续写、ST/AT 便携恢复和五张重卡共用显示管线均已落地；最终相关测试 191 项，190 通过、0 失败、1 项已有私有基线跳过。负责人可据此准备 r7 候选包，桌面交互与真实模型验收仍需在该包上复测。

## 修改文件与根因

### LW 面板能摘录最新一轮

- `packages/desktop-product/rph-0.2-lw-package-host.mjs`：`decorateSnapshot` 为 `lwFrame.latestNarrative` 透传最新 `role === 'assistant' && turnNumber > 0` 消息的 `text`；无已完成回合时为空字符串。
- `tests/desktop-product/rph-0.2-lw-package-integration.test.mjs`：将 `apocalypse-edge-v3` 的断言更新为 `side` / `entryFile`，验证开场不计入最新叙事、提交后字段等于真实快照中的最新正文。

### 翻译挂起在总时限内结束

- `packages/translation-plugin/request-deadline.mjs`（新增）：30 秒总时限，合并取消信号，覆盖发送和完整正文读取。
- `packages/translation-plugin/provider.mjs`：完整 `/chat/completions` 端点不重复追加；保留 `stream:false`；超时、取消、无效 JSON 和意外流式响应准确区分。
- `packages/translation-plugin/service.mjs`：单次翻译、快照、世界书和整卡预览分别共享总预算，避免逐段或逐楼层累乘；超时返回 `TRANSLATION_TIMEOUT`、保留原文并释放请求；结果返回实际方向和目标语言。
- `packages/translation-plugin/options.mjs`：`English` 归一为 `en`，保留 `to-chinese → zh-CN` 与 `from-chinese → 所选外语`。
- `tests/translation-plugin/deadline.test.mjs`（新增）：真实本地 HTTP mock 覆盖 URL、请求体、英文译文、响应头挂起、正文挂起、同段并发、总预算及恢复请求。
- `tests/desktop-product/rph-0.2-audio-translation-wiring.test.mjs`：增加认证 HTTP 合装测试，验证翻译在途时诊断与配置仍能响应，快照翻译到时结束，后续请求成功。

已证实缺陷是没有时限、正文读取可无限等待，以及串行投影和同段缓存共同等待。r6 的 `/v1` URL、非流式请求体和 `zh-CN → en` 提示正常；现有凭据服务不会持锁等待网络。原日志不足以确定 Magpie 上游为何超过 70 秒未结束。

译文标题需要前端使用 `translateText` 结果的 `targetLanguage`，快照标题使用 `message.translation.targetLanguage`；r6 保存设置已经是 `from-chinese/en`。

### 续写必须增加可见正文

- `packages/compatibility/st-shell-session.mjs`：没有预设时也明确要求紧接剧情正文推进，不能只复读末尾空变量块；提交前比较实际显示投影的可见正文增量，空协议、脚本、隐藏载荷、正则吞正文和只改变 inline 标签均拒绝提交。
- `packages/compatibility/html-author-panels.mjs`：增加可见正文提取，排除脚本、样式及显式隐藏内容，inline 标签不凭空增加空格。
- `packages/desktop-product/rph-0.2-assembly.mjs`：向用户透传 `ST_CONTINUE_EMPTY_NARRATIVE` 的明确错误。
- `tests/compatibility/st-edit-swipe-continue.test.mjs`：补齐正文增量和假成功回归，保留原楼、变量、修订和失败后的可用性。
- `tests/desktop-product/st-continue-r7.test.mjs`（新增）：验证真实 ST 宿主 `message:continue` 的可见增量与文件落盘，失败不改原保存。

### ZIP 恢复进入真实作品库

- `packages/desktop-product/rph-0.2-card-import.mjs`：恢复备份原卡、PNG、导入草稿和资源，不重复显示映射；联合检查卡文件和草稿冲突，完整临时文件写入并 `fsync` 后排他发布，不暴露空 PNG。
- `packages/desktop-product/rph-0.2-bootstrap-runtimes.mjs`：不再仅依靠 `sessions[0]` 判断类型；ST/AT 无会话作品和 ST 壳保存进入对应真实恢复链，返回 `restoredWorkMappings`；typed AT 同名不同内容明确拒绝。
- `packages/desktop-product/rph-0.2-st-shell-host.mjs`：增加 `restoreSaved`，恢复原五维会话和元数据，拒绝覆盖已存在或在用会话。
- `packages/desktop-product/rph-0.2-native-restore-registry.mjs`：允许 AT 无会话作品登记，以及同内容作品随后补入原 typed 保存。
- `packages/desktop-product/rph-0.2-ecosystem.mjs`：两个恢复入口透传 `onConflict`，合并暂存与真实库冲突，按实际采用状态返回 `draftOnly`。
- `packages/desktop-product/rph-0.2-trusted-bootstrap.mjs`：直接调用方透传恢复选项，实际认证 HTTP 的 `copy` 不丢失。
- `tests/desktop-product/portable-r7-restore.test.mjs`（新增）：ST/AT 落库、原开场、副本、冷重启、原会话恢复、草稿冲突、typed AT 原作保护与同内容恢复正控。
- `tests/desktop-product/portable-r7-http.test.mjs`（新增）：完整桌面 bootstrap 的认证 HTTP 两次 ZIP 恢复，验证原作和副本都能列出、打开且 PNG 真实存在。

r6 实际备份是角色卡、资源和 `sessions: []`；旧恢复从空会话读取运行系统得到 `undefined`，所以只暂存。ST 壳保存也没有 `nativeWork`，需要其现有保存格式的恢复接头，不能强塞另一种原生恢复协议。

没有存档的作品遇到冲突时，`copy` 创建独立作品；已有保存保留原五维身份，同名会话冲突明确报告并保留暂存副本。

### 五张重卡修在共用显示管线

- `packages/compatibility/st-compat/regex/index.mjs`：显示调用保护脚本、CSS、quoted 属性与 `srcdoc`，沿连续替换维护作者文档最终范围；默认原生正则语义保持。
- `packages/compatibility/html-author-panels.mjs`：从最终存活范围抽取完整文档，解码 `srcdoc`，多文档接入现有单作者面板。
- `packages/compatibility/st-shell-session.mjs`：完整作者文档与静态余文分离，不再把最后的人名、引号或括号装饰 `span` 当独立面板。
- `tests/compatibility/r6-heavy-card-display.test.mjs`（新增）：五张 r6 原 PNG 和已保存真实模型回复重放，以及资产保护、EJS 最终范围回归。
- `tests/compatibility/st-display-depth-macros.test.mjs`：保留邻接开场，断言作者面板不在静态正文重复出现。

重放结果：诡秘的可见文本无 `<gametxt>` 字面泄漏；真实世界的完整问卷保留、JS 拼接串不再被正则抽成副框；同村回复保留人名正文但不产生作者回声框；大陆保留正文 reader 和按钮；战国保留完整开档控件，不再将隐藏文本另挂空框。

这批证据是原回复重放和 DOM 合装。桌面布局、80px 框的最终视觉以及左裁切，需要 r7 实机确认；通用多文档合装当前未保留每份文档独立的 body 属性，本批大陆两份原文档均为裸 `<body>`，不受此限制影响。

### 记忆编辑 400 的准确契约

- `tests/desktop-product/archive-edit-contract.test.mjs`（新增）：V17 API 经认证 HTTP、当前档案绑定和真实 SQLite 更新 ST/AT 标题正文；错误字段和错误绑定返回 400，不修改原条目。
- `packages/desktop-product/desktop-r7-backend-contract.md`（新增）：记录本次修复的行为契约。

r6 已安装 `assets/rph-0.2/client.js:23425` 的编辑请求发送 `{ kind, title, text }`；`archive.update` 只接受 `title`、`text`、`pinned`、`status`，因此 `kind` 被拒绝。当前 `packages/client/v17-desktop-ui/app.mjs` 已采用正确字段，源码回归通过；打 r7 时须采用该前端修正。

```json
{
  "instanceId": "当前实例 ID",
  "service": "archive",
  "method": "update",
  "input": {
    "args": ["条目 ID", { "title": "路线记录", "text": "我们在钟楼约定明天会合。" }],
    "bindingId": "当前快照 archiveBinding.bindingId"
  }
}
```

`kind` 只用于 `create`；绑定放在 `input.bindingId`，不作为 `args` 的第三个字符串参数。

## 最终 node --test 结果

执行器：`node`。

完整测试文件清单与 TAP 输出：

- `<RPH_STORAGE_ROOT>/test-runs/desktop-r7-backend-final-c0684ae4/test-files.txt`
- `<RPH_STORAGE_ROOT>/test-runs/desktop-r7-backend-final-c0684ae4/node-test.tap.txt`

复现命令（PowerShell 5.1）：

```powershell
if (!$env:RPH_STORAGE_ROOT) { $env:RPH_STORAGE_ROOT = Join-Path $HOME RPH-Storage }
$tests = Get-Content -Encoding UTF8 -LiteralPath "$env:RPH_STORAGE_ROOT/test-runs/desktop-r7-backend-final-c0684ae4/test-files.txt"
node --test --test-reporter=tap @tests
```

```text
tests 191
suites 0
pass 190
fail 0
cancelled 0
skipped 1
todo 0
duration_ms 10136.3794
EXIT=0
```

跳过项为已有 W039 私有基线，缺少 `ST_FIDELITY_BASELINE_ROOT`；本次所有新增回归和五张重卡重放均执行通过。

证据覆盖源码、确定性 Mock、QuickJS 隔离引擎、真实本地 HTTP、文件持久化、SQLite 和认证 HTTP 合装。本轮未运行真实 Magpie 模型或桌面浏览器交互；负责人下一步是在 r7 包验证真实翻译、持续续写、面板交互与显示布局。

参考/复用自：本项目既有 PNG codec、ST 保存验证、AT 登记链、`createAtomicJsonFile` 与 `workshop-semantics.mjs`；作者文档识别链沿用 dsh-tavern（AGPL-3.0），实体解码沿用 `entities.mjs`（BSD-2-Clause），请求取消采用 Node.js 原生能力（MIT）；自写理由：补齐本产品的恢复、显示归属和总时限接头。
