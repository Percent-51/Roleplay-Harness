# Windows 便携目录契约

安装器、便携启动器和 Android 入口均以 `lwnPreview: {experiment: 'preview', bundled: true}` 启动 `lwn/v1`。书架保留原 `lwn-campus.json`（旧宿舍的编号和修订不变），另列《末日边缘》四个开场。`packages/desktop-product/lwn-shelf/` 保留同一作品版本的三套完整开场：

- `apocalypse-4.0.0-r3.json` 由 `apocalypseNext(openingId)` 生成，供新档使用。礼堂按现场时段区分报幕与演奏，人物私下的日程只给本人，不代表已到场。
- `apocalypse-4.0.0-r2.json` 由 `apocalypseCandidate(openingId)` 生成，只续 r2 旧档。
- `apocalypse-4.0.0.json` 是 IP15 已采用的 `apocalypsePreview(openingId)` 原稿，只用于继续相应修订的旧档，不另列书架入口。

交付前按原作开场顺序逐项核对三套稿的作品编号、来源、完整内容与不同编译修订。上述四份作品文件都必须和本次源码一致。运行包不复制原作构建材料、旧 LW 目录、开发样作或联调包。回退应用前保留新库，旧应用恢复配套备份，不能让它接写新修订的存档。

并行开发时，用 `node packages/desktop-release/installer02/build-windows-preview.mjs <新目录> <Electron> <Node> <审计JSON> --release-head <当前完整提交号>` 固定提交。客户端和运行模块取该提交，构建工具、原生壳和自动刷新资源须在同一提交且干净，未跟踪的源码和发行资源不得混入。构建记录放在输出根中，不能将 `client.inputs.json` 等开发记录随安装包交付。无此参数时保留原有工作区构建方式。

指定提交时，正在并行开发的引擎和界面源码即使在构建开始时没有改动，也从该提交一次读入，装包后逐件回读。新版活世界内核目录 `packages/cooperative-rp-runtime/lwn/` 直属的开发契约（小写短名 Markdown）也从提交冻结，不是随包内容；若误入客户端或运行包清单，构建失败。编辑这些契约不必让正在进行的双端装配作废。构建工具、直接执行的投影和资源登记、原生壳、自动刷新资源及提交号仍须固定；涉及装包改写的作品包模块及其他说明文件仍检查原来的改动清单。未通过完整校验的目录不可用于安装。

构建时在 `--release-head` 后加 `--portable-zip`，可同时生成 `RoleplayHarness-0.2-Portable-<提交号前七位>.zip`。只封装通过本次发行检查的 `app/`，按对应版本的 `release-02.json` 回读压缩件。程序内含链接、混入额外文件、缺件、版本或内容不符均拒绝交付。安装器的内部 ZIP 不带这层目录，不能当便携包使用。

首次使用请把整个 ZIP 解压到一个新的可写目录，双击 `app/Start-02.cmd`，程序会在旁边创建 `data/`。升级时先退出旧版并备份整个目录，将新包解压到空目录，复制原来的 `data/` 到新 `app/` 旁边，确认作品和旧档都正常再切换。不要把新旧 `app/` 混在一起，也不要把 `data/` 放进 `app/`。

退出完成后可以连同外层文件夹一起搬动。默认配置只存相对路径。不写入程序目录，不因只读而切换到另一份存档。使用 `--data-root` 时必须给出独立的本地绝对目录，显式指定的外部数据由使用者一并迁移。

组装、启动器、Electron 主进程和独立 Node 宿主均拒绝盘根、链接及程序和数据互嵌。由便携宿主显式传入程序根；工坊只获得该数据根下 `workshop/` 的访问范围，原生供件只从当前程序的 `resources/app/runtime/` 对应子目录加载。安装版继续使用当前用户目录；无便携上下文的开发宿主仍限 E 盘。设置 `RPH_PORTABLE_TEST_E_ONLY=1` 可在组装及启动时强制使用 E 盘数据根。构建候选和安装器输出可放在 `RPH_STORAGE_ROOT/builds/` 下任意本地盘符的新目录，构建路径不写入运行配置；冒烟报告仍按自身合同留在 E 盘。

Windows 安装版、便携版与 Android 的受管 AT 作品登记统一相对本机数据根。作品登记的 `saveDirectory` 使用相对当前数据根的 `native/agent-tavern/<作品ID>` 或 `native-restores/agent/<恢复ID>/<作品ID>`。未指定目录的导入卡继续使用作品下的 `saves/`。旧版绝对登记只按上述宿主自有布局在当前数据根重新定位，不读写原位置、不改写旧登记；无法识别时明确拒绝。独立作品库仍可使用调用方指定的外部目录。备份恢复登记的 ST、AT、LW 原生路径同样只在本机的 `native-restores/` 下解析。跨 Windows 与 Android 恢复时，旧绝对路径只用于核对已登记的相对布局。

## 搬家后要重新确认的权限

安装升级沿用同一资料目录时，已核对的插件照常启用。复制资料目录或插件库存后，新副本保留已安装的文件，但停用原先的授权。首次从没有本机目录凭据的版本升级也需重新核对。请在新位置查看插件的权限和版本，再决定是否启用。原库存没有变化，停用前的启用表只在新资料根的 `.archive-rescue/plugin-consent-*.json` 留底，不要把旧表复制回来代替确认。安全模式下不加载插件，也不替用户授权。

系统记住的模型密钥不跟随便携文件。更换 Windows 账号、计算机或路径（包括盘符）后，配置里仍可能看到服务商与模型名，但需要重新填入密钥。若旧位置不再使用，在原账户、原位置主动清除已记密钥；移动文件不会清掉原系统的记录。

## 首次安装与维护

Windows 安装版在个人的 LocalAppData 下首次创建 Programs 后才写安装事务；升级只更换已登记的程序目录，不移走旁边的个人资料。未关闭的宿主、非本产品登记、掺入的文件不得被覆盖。已有资料库时，安装和卸载与宿主、离线维护争用同一准入文件；仅确认已退出的旧进程记录不再单独阻止升级。进程或记录身份无法核实时保留原件，不要手工删锁。安装器处理深层内置资源不需要更改全机长路径设置。桌面快捷方式、启动器与账户目录仍使用普通路径，不能据此承诺任意长度的安装位置。

安装、升级和卸载先把完整记录写入同目录的独立临时文件，刷盘后才改名发布。未发布的临时文件不授权恢复，也不占用下次事务。已发布记录若损坏，保留现场并报错。

卸载先核对程序库存、登记、快捷方式目标和文件占用。保存 `.removing` 记录后移除快捷方式，把整套程序移入同级 `.quarantine` 目录，最后移除安装登记。将记录改名为 `.removed` 时卸载生效。此前失败立即尝试恢复程序、原登记和原有入口，意外退出则在再次运行安装器时恢复。

卸载生效后只按记录清理隔离目录。清理中断时，解除占用后重跑安装器会先继续清理再安装。混入文件、链接、相互矛盾的事务均保留并报错。静默卸载和事务恢复均不删除存档；仅卸载窗口中本次明确勾选时，成功清理程序后才将资料移入回收站。

安装版和便携版的应用菜单均提供「离线维护」。导出/导回单档前先打开对应作品。完成选择文件和确认后，程序先排空并关闭游玩，只在原生窗口与本机进程间授权本次文件和动作，导入冲突需再次确认。操作完成后回原资料库，重新验证本机地址，旧会话和面板不继续使用。退出请求等待维护收尾。安装版工坊网页试玩沿用与便携版相同的隔离浏览器和本机来源。

普通启动时，若本机服务在就绪前明确报告作品登记、引擎配置、插件启用记录损坏或迁档待恢复，等这次服务完全退出后，选择「安全启动」可重新打开同一份资料。「退出」是默认选项，关闭提示也会退出。安全启动先恢复中断的迁档，备份损坏的引擎配置，停用外部插件，隔离损坏的作品。不清空资料。只有插件启用记录本身格式损坏时，才会把记录原样隔离到资料目录下的 `.archive-rescue/`，插件文件保留。正常打开后可从「离线维护」退出安全启动。记录已隔离时，请重新核准要启用的插件。

若原因不明，可在程序退出后手动运行 `RoleplayHarness02.exe --safe-mode` 或 `Start-02.cmd --safe-mode`；原来指定了 `--data-root` 的便携版须带上同一目录。资料仍被占用、程序缺件、安全启动本身失败或上次服务尚未证实退出时，不自动重试，不抢锁。已就绪的服务仍须按原退出流程排空；受管启动、自检不提供安全重启按钮。日志只保留启动、页面状态与错误代号，不另存聊天内容或原始控制台流。

`logs` 仅用于诊断。目录不可用时 Electron 日志路径留在本资料根已有的 `tmp`，本次不写主进程诊断。`main-<PID>.jsonl` 无法追加或已达到 1 MiB 时停止追加，保留既有文件。诊断失败不改变启动、保存、退出或维护结果。资料目录、写锁、存档、用量账及维护回执仍要按各自契约成功，不会切到另一个资料根。

## 退出后撤销上次操作

安装版和便携版退出再开后，仍可从「离线维护」回滚最近一次实际改动资料库的导入或整库还原。整库还原会替换而非合并受管资料，备份后新增的作品和进度可能消失；请先另存当前资料。导出、取消、预检不通过或没有变更时保留上一次回滚入口。回滚只恢复当时涉及的文件，可能带回旧故障；进度已改变时拒绝覆盖。成功回滚后不能用此入口再撤销回滚。

原生菜单只读当前资料根的 .archive-maintenance.json，不随整库备份迁移。维护进程在启动撤销和持有独占锁、即将发布时均核对同一份已提交回执。写入前先原子发布待确认状态，完成后才发布快照号；待确认、损坏、缺失或已消费的回执不授权回滚。若操作可能已生效而完成回执写入失败，报告 TRANSFER_RECEIPT_UNKNOWN，重新打开核对进度，不重复执行。

安全启动只隔离损坏的登记，保留原件和存档，不修复登记。最近访问记录损坏会清空列表；界面偏好损坏会重置并关闭“显示推荐行动”。退出安全启动不会撤销这些重置。

## 两端共用的第三方输入

在干净源码树上装配时，给 Windows 和 Android 的构建命令都传入 `--st-distribution-root <原版目录>`。使用同一份经审阅的 SillyTavern 1.19.0（AGPL-3.0），包含原版 LICENSE、package.json、按其 package-lock.json 安装的依赖和原版资源。不可取玩家的使用目录或安装第三方扩展。装配器只产生公开运行层规定的路由与许可证，不会把整个原版目录打入安装包。省略参数仍使用旧构建机的 `analysis/multi-runtime-20261115/vendor/SillyTavern-1.19.0`；显式指定但不可用就停止，绝不回退。运行层取自 [SillyTavern 1.19.0](https://github.com/SillyTavern/SillyTavern/tree/7e8663cd9c184a550b37238218bdd32c6efc68e9)，使用该修订的 [依赖锁](https://github.com/SillyTavern/SillyTavern/blob/7e8663cd9c184a550b37238218bdd32c6efc68e9/package-lock.json)。[世界书兼容算法](../../compatibility/st-compat/worldbook/NOTICE.md) 另参考了 1.19.1，不改变运行层版本。

客户端编译器从 `packages/client/creator-panel` 的依赖读取 esbuild（按该目录的锁文件安装）。许可随实际输入收集；当前 v17、v27 入口不依赖旧开发目录里的 React。重建需要 React 的其他入口时，用 `RPH_CLIENT_NODE_MODULES` 指定已审阅的依赖目录（react、react-dom 18.3.1，scheduler 0.23.2）。

源码接收者不带开发仓历史时，不传 `--release-head`；用所交的同版源码、匹配的运行时及审计清单重建。发行方在原仓用 `--release-head` 绑定受检版本。两者都不能将整份开发目录当成对应源码交付。

若不在源码中安装依赖，给下方命令追加 `--dependency-root $deps`。`$deps` 是已按[三份锁准备供件](../../../tools/public-source-export/README.md#在其他开发机构建)的绝对目录，保留 `packages/client/creator-panel/node_modules` 与 `packages/{agent-tavern-runtime,cooperative-rp-runtime}/dsh-runtime/node_modules` 的相对布局。只允许编译器使用本目录内的 pnpm 链接，不接收 `ESBUILD_BINARY_PATH` 覆盖。两次编译、依赖收集和资源刷新使用同一供件根；其中的产品脚本和锁不作为输入。

## 合流后构建 Windows 首验包

在仓库根目录用 PowerShell 7 执行。新目录放在 `<RPH_STORAGE_ROOT>/builds/`。解压用于 Windows x64 的 [Electron 44.7.0](https://github.com/electron/electron/releases/tag/v44.7.0) 和 [Node 24.20.0](https://nodejs.org/dist/v24.20.0/)，指定各自含原版程序与许可证的目录。不要使用已装入应用的 Electron 或玩家资料。

第四个参数用同版 [windows-audit.json](windows-audit.json)。其中五个动态导入按原模块与完整表达式审核；三个原版二进制的每条上游构建路径、示例或公开默认值按整文件摘要及字节位置登记，不依赖开发机的历史构建目录。构建器先验证锁定的原件，再从登记范围还原字面量；现有发行门仍逐条核类别、全字面量、实际使用和文件完整性。供件变更需要重新审查，不能扫描后自动添加豁免。也可沿用原来同时提供 `auditedDynamicImports` 和 `auditedVendorBuildPaths` 两个数组的审计文件。

```powershell
if (!$env:RPH_STORAGE_ROOT) { $env:RPH_STORAGE_ROOT = Join-Path $HOME RPH-Storage }
$build = "$env:RPH_STORAGE_ROOT/builds/first-device-" + (Get-Date -Format yyyyMMdd-HHmmss)
$electron = Read-Host "输入纯 Electron 发行目录（含 electron.exe）"
$node = Read-Host "输入已核验的标准 Node 发行目录（含 node.exe 和 LICENSE）"
$st = Read-Host "输入已准备好依赖的 SillyTavern 1.19.0 原版目录"
$audit = 'packages/desktop-release/installer02/windows-audit.json'
node packages/desktop-release/installer02/build-windows-preview.mjs $build $electron $node $audit --st-distribution-root $st
if ($LASTEXITCODE) { throw 'Windows 候选构建未通过，保留目录排查' }
```

若构建时指定了外部供件根，搬迁后可以从同版源码执行 `node scripts/assemble-02-electron-portable.mjs --verify-portable <搬迁后的app目录> --dependency-root $deps`。命令重编 v17 并回读包内入口，不启动应用。使用源码内依赖时省略最后两个参数。

`app/Start-02.cmd` 启动同进程引擎便携版；跨盘数据目录需显式传 `--data-root "盘符:\独立数据目录"`。`installer/RoleplayHarness-0.2-Setup.exe` 是当前用户安装包。发行门仅验证装配；安装和覆盖升级要在独立用户环境另验。手机使用同一冻结源码，按 [Android 内测签名](../../mobile-android/full-app/README.md#private-preview-内测签名) 构建到 `$build/android`，不要把调试签名当成内测前包。
