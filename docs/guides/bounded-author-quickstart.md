# 有界作者编辑与预览：可操作手册

本文只说明**显式有界模式**：`--bounded-edit` 和 `--bounded-preview`。它不改变旧默认命令，也不表示旧作者编辑链、正式包正则链或世界提交已经受保护。

- 作者预览/有界编辑只操作本地工作台草稿和保存版本，**不提交世界、不调用模型、不运行正式包**。
- 预览两侧的 `baseline`/`candidate` 不是世界分支；草稿、本地保存、正式提交是不同层级。
- 有界 worker 只做本次命令的编辑/预览与限额检查；“正式包中的正则已经隔离”不由此文保证。
- 病理表达式只进入 worker；不要为了“对照”把它送到同步 preview/compare/exportReport。

**运行前先确认脚本是否随包提供。** 以下示例使用完整开发仓的 `scripts/c03-mechanism-author.mjs`。源码预览不包含该脚本，不能在预览目录里执行下面的命令。使用客户端修改作品时，请看[工坊改卡许可](../user-guide-0.2/03-import-and-workshop-agents.md#三档改卡许可)。

## 0. 准备

在仓库根目录，使用本机 Node。PowerShell：

```powershell
$node = (Get-Command node -CommandType Application).Source
$repo = (git rev-parse --show-toplevel)
Set-Location $repo
```

准备一个**新的空工作目录**。不要拿旧输出目录重跑，也不要让 `--work-dir` 指向已有文件。

```powershell
$work = Join-Path $env:TEMP ('author-bounded-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
```

如果使用保存版本作为基底，准备它的**实际 SHA256**；不要凭记忆填写：

```powershell
$snapshot = Read-Host "输入已有 snapshot-final.json 的绝对路径"
$snapshotHash = (Get-FileHash $snapshot -Algorithm SHA256).Hash.ToLower()
```

## 1. 写一份中性命令清单

命令清单是纯 JSON，不接受 JS、模块路径、服务调用。下面是一份可复制的示例，编辑第 4 个世界书条目的位置/顺序，然后撤销、重做、再编辑；重开后做一次编辑。

```powershell
$commands = Join-Path $work 'commands.json'
@'
{
  "contract": "c03-mechanism-author-commands@1",
  "version": 1,
  "title": "我的中性有界编辑",
  "base": { "kind": "scenario", "scenarioId": "neutral-default", "seed": "my-neutral-1" },
  "steps": [
    { "kind": "edit", "id": "one", "label": "移动条目",
      "actions": [{ "kind": "entry.update", "index": 3, "changes": { "position": "after_char", "order": 0 } }] },
    { "kind": "undo", "id": "undo1" },
    { "kind": "redo", "id": "redo1" },
    { "kind": "edit", "id": "two", "label": "设置顺序",
      "actions": [{ "kind": "entry.update", "index": 3, "changes": { "order": 1 } }] }
  ],
  "afterReopen": [
    { "kind": "edit", "id": "after", "label": "重开后编辑",
      "actions": [{ "kind": "entry.update", "index": 3, "changes": { "order": 2 } }] }
  ]
}
'@ | Set-Content -Encoding utf8 $commands
```

若命令清单的 `base.kind` 是 `snapshot`，必须同时给 `--snapshot` 和 `--expected-snapshot-sha256`；scenario base 不要给这两个参数。

## 2. 执行有界编辑

```powershell
& $node scripts/c03-mechanism-author.mjs `
  --bounded-edit `
  --commands $commands `
  --work-dir $work `
  --json
"exit=$LASTEXITCODE"
```

正常时应看到：

- `exit=0`；
- JSON `ok=true`、`phase="final"`；
- `steps` 四步均 `ok=true`，版本递增（编辑/撤销/重做都会产生新版本）；
- `afterSteps` 一步 `ok=true`；
- `reopened.history` 的 `undoDepth=0`、`redoDepth=0`、`resetReason="snapshot"`；
- `worker.closed=true`、`stats.active=0`、`stats.queued=0`；
- `closeErrors=[]`；
- `--work-dir` 下生成 `snapshot-before-reopen.json` 和 `snapshot-final.json`。

可读报告和机器账：

```powershell
Get-Content (Join-Path $work 'bounded-edit-report.md')
Get-Content (Join-Path $work 'bounded-edit.json') -TotalCount 40
```

报告里的 `before-reopen snapshot` 和 `final snapshot` 都带路径/hash。`snapshot-final.json` 是**本地保存**，不是世界提交。

## 3. 另一进程按精确 hash 预览最终保存

```powershell
$final = Join-Path $work 'snapshot-final.json'
$finalHash = (Get-FileHash $final -Algorithm SHA256).Hash.ToLower()
$preview = Join-Path $work 'preview'

& $node scripts/c03-mechanism-author.mjs `
  --bounded-preview $final `
  --expected-bounded-snapshot-sha256 $finalHash `
  --bounded-out-dir $preview `
  --json
"exit=$LASTEXITCODE"
```

正常时应看到：

- `exit=0`、`ok=true`；
- `baseline.ok=true`、`candidate.ok=true`；
- `bounded-preview-report.md` 有两侧 request/result 摘要；
- `bounded-preview.json` 有完整两侧数据；
- `worker.closed=true`、`stats.active=0`。

如果 hash 不匹配，CLI 会在写输出前失败；重新核对文件实际 hash，不要改测试或跳过校验。

## 4. 失败停止后怎么恢复

有界编辑的 `exit=2` 可能表示：参数/输入错误、输出冲突、写失败、某一侧预览超时/限额、close 附错，或编辑组失败。**先看 JSON 的 `ok/phase/steps/recovery/recoveryError/closeErrors/files`，不要先清空目录。**

典型“编辑已成功、candidate 预览超时”：

- 某步 `editApplied=true`、`stateUnchanged=false`，该编辑**已经落地**；
- 整体 `ok=false`，默认停止后续步骤；
- `final=null`；
- `recovery` 指向 `draft-recovery.json`（已成功编辑的实际草稿）；若保存失败，`recoveryError` 会说明原因；
- `worker.closed=true`，没有“自动回滚”这回事。

查看：

```powershell
$failed = Read-Host "输入失败任务工作目录的绝对路径"
Get-ChildItem $failed -File
$recovery = Join-Path $failed 'draft-recovery.json'
Get-FileHash $recovery -Algorithm SHA256
```

### 4.1 写一份恢复命令

恢复不是“删掉失败目录/把错误当成功”。以 recovery 为基底，做**明确合法的修正编辑**，例如移除导致超时的正则脚本或修正条目；其余已编辑内容保留。示例（`index: 0` 要按你的清单实际索引填写）：

```powershell
$recoverCommands = Join-Path $failed 'recover-commands.json'
@'
{
  "contract": "c03-mechanism-author-commands@1",
  "version": 1,
  "title": "从 draft recovery 恢复",
  "base": { "kind": "snapshot" },
  "steps": [
    { "kind": "edit", "id": "remove-pathological", "label": "移除病理正则",
      "actions": [{ "kind": "regex.remove", "index": 0 }] }
  ],
  "afterReopen": [
    { "kind": "edit", "id": "after-recovery", "label": "恢复后编辑",
      "actions": [{ "kind": "entry.update", "index": 3, "changes": { "order": 5 } }] }
  ]
}
'@ | Set-Content -Encoding utf8 $recoverCommands
```

### 4.2 用新的输出目录执行恢复

```powershell
$recovered = Join-Path $env:TEMP ('author-recovered-' + [guid]::NewGuid().ToString('N'))
$recoveryHash = (Get-FileHash $recovery -Algorithm SHA256).Hash.ToLower()

& $node scripts/c03-mechanism-author.mjs `
  --bounded-edit `
  --commands $recoverCommands `
  --work-dir $recovered `
  --snapshot $recovery `
  --expected-snapshot-sha256 $recoveryHash `
  --json
"exit=$LASTEXITCODE"
```

成功时应看到 `exit=0`、`ok=true`、`phase="final"`、`final` 指向新的 `snapshot-final.json`，`worker.closed=true`，`closeErrors=[]`。原失败目录保留，供核对；不要覆盖它。

如果恢复命令本身仍失败：重复“查看 `steps/recovery` → 修正命令 → 新目录”的步骤；不要清空原失败数据，也不要把同步 compare 结果当作恢复成功证据。

## 5. 退出码、文件状态与 close 附错

| 退出码 | 含义 |
| --- | --- |
| `0` | 正常完成（编辑、预览或恢复链成功） |
| `2` | 显式有界模式的失败/停止/参数或输出/写失败/close 失败；JSON 有 `ok=false` 与具体 `error`/`steps` |

文件状态：

- 正常：`bounded-edit.json`、`bounded-edit-report.md`、`snapshot-before-reopen.json`、`snapshot-final.json`。
- 失败停止：`bounded-edit.json`、`bounded-edit-report.md`、`draft-recovery.json`；通常**没有** `snapshot-final.json`。
- 恢复成功：新的工作目录里重新生成完整正常文件；原失败目录不改。

`closeErrors`：

- 数组，元素形如 `{resource:"workbench-before-reopen"|"reopened"|"runner", error:{code,message}}`；
- 即使 `final` 已生成，只要 close 失败，整体 `ok=false`、exit2；
- 关闭失败不会删除已有文件；不要手工改结果冒充成功，先保留文件、报告和 `closeErrors`，再决定是否修复/重跑。

## 6. 常见问题

- `CLI_ARGUMENT`：参数组合/缺少 `--commands`、`--work-dir`、snapshot hash；按报错补齐，不要偷偷退回默认同步模式。
- `WORKDIR_NOT_EMPTY` / `OUTPUT_EXISTS`：不要覆盖；换新的空目录。
- `BOUNDED_SNAPSHOT_IDENTITY`：实际文件 hash 与显式值不一致；重新计算/确认文件，不要跳过。
- `BOUNDED_TIMEOUT`：病理表达式只在 worker 内被硬超时；看 `steps` 与 `recovery`，按第 4 节恢复；不要把它送到同步对照。
- 报告/json 写失败：JSON 的 `files` 会保留**真实已写/部分写**账；先读账，再换新目录重做。

## 7. 边界

- 只保护显式 `--bounded-edit`/`--bounded-preview`；旧默认命令、旧 author 编辑链、正式包运行链未因此受保护。
- 新 worker 不获得包加载/trust；作者预览不提交世界，也不证明正式包正则已经隔离。
- 世界书关键词没有逐匹配执行预算、替换上界保守等 A39 限制仍在；需要严格上限时按错误停止，不要用同步结果替代。
- 不读原卡/真实项目，不调用真实模型、不装包、不截图/浏览器、不改信任。
