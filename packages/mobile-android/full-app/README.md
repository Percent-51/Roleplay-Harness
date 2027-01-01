# 在手机本地运行完整引擎

联调冻结版：`python packages/mobile-android/full-app/build.py --build-v27 --release-head <当前完整提交号> --unsigned --out <全新构建目录>`。与 Windows 使用相同提交输入和库存；生成 `aligned.apk` 并回读客户端、许可、程序和 ARM64 库。这个包未签名，供本地检查，不可安装或分发。`--dry-run` 仍只做预检；正式内测签名需要既有签名供应及版本核验。

`full-app` 把 Android ARM64 Node、ST / AT、新活世界技术预览的原创校园、翻译与配乐插件以及指定的 `client.js` 放进同一个 APK。安装后，WebView 只连接本应用在 `127.0.0.1` 启动的服务；运行不需要电脑。生成内容需要玩家自己配置模型接口、密钥和网络连接。与桌面成品相同，只在受信启动时选择 `preview`，作品和存档不能指定运行版本。

## 构建 APK

有独立的 SillyTavern 原版目录时，追加 `--st-distribution-root <原版目录>`，与桌面共用[固定版本和依赖](../../desktop-release/installer02/portable-paths.md#两端共用的第三方输入)。该目录仅供构建使用，不是手机上的数据目录。

原生运行时须在构建前备好。[Termux 版本表](vendor/termux-lock.json) 记录的是七个原包。须从受信归档取得对应文件和版本索引，再按 [vendor/NOTICE.md](vendor/NOTICE.md) 的固定脚本转换。不要用滚动仓库当天的包替代。用 `--jni-dir` 指向 10 份 .so 所在目录。交付对应源码时须含这部分构建材料和各自许可，不能只交预编译库。

`--build-v27` 预检十件 ARM64 ELF 的架构、可加载段及 16 KiB 页对齐；正式装配只接收列出的四份字体和十一份第三方文件。签名或对齐后，按目录清点原生库、字体、通知、导出桥和 DEX，逐件与本次输入比对内容。结构和交付检查不能证明库的来源，也不能代替手机上的实际加载验证。

在仓库根目录执行；生成安装包时，输出目录必须是尚不存在的构建目录。仓外工具、签名与构建根统一取 `RPH_STORAGE_ROOT`（默认用户主目录下的 `RPH-Storage`），目录结构不变。迁移原有环境时先设为原仓外根；JDK、SDK 和 JNI 仍可分别指定。手机内测用 `--build-v27` 从当前 `packages/client/v27-mobile-ui/entry.mjs` 同次生成客户端、编译镜像和依赖许可证。候选检查迁移页面和共享桥是否实际编入，核对三引擎请求回执、迁移宿主与核心库、工坊等运行文件。`payload-manifest.json` 的 `clientBuild` 记录入口、输入数、实际编入的关键模块 `modules`、核验过的 `runtimeFiles` 及客户端与许可证的清单记录。该标记也须作为普通文件列入 `release-02.json` 并通过整包检查。指纹和 `totalFiles` 只统计程序文件本身，不包括该标记和发行清单。应用验过标记的声明与长度后，先提取程序文件和发行清单，最后才写标记；未写完不能把半成品切为运行目录。对齐和签名后均从 APK 读回全部 `assets/payload/`，逐项与本次候选核对路径和字节；漏件、重名、旧件或替换清单均拒收。

```powershell
if (!$env:RPH_STORAGE_ROOT) { $env:RPH_STORAGE_ROOT = Join-Path $HOME RPH-Storage }
python packages/mobile-android/full-app/build.py --build-v27 --out "$env:RPH_STORAGE_ROOT/builds/android-full-app-next"
```

复现旧构建仍可用 `--client-bundle` 指定带同目录 `client.dependencies-LICENSE.txt` 的完整客户端，此模式不标注 v27 身份。默认使用本机既有 JDK 17、Android SDK 34、Windows Node、永久 ARM64 原生库和探针调试 keystore；可通过 `--node`、`--jni-dir`、`--debug-keystore` 覆盖对应供件。APK 使用调试密钥签名，正式渠道发布签名与发布授权由分发负责人处理。

并发修改后端时，给 `--build-v27 --dry-run` 追加 `--backend-head (git rev-parse HEAD)`。仅干跑支持：装配器对 `packages/` 下在改的后端模块与说明文件从该提交取原文，不改工作树。客户端、原生壳和装配器本身须保持已提交状态。若 HEAD 变化、受影响路径集合变化或进入载荷的替换文件与该版本字节不符，预检失败。此选项不替代发行前净仓核验。

### Android 公开渠道（独立安装）

公开版使用 `io.github.percent51.roleplayharness`，与内测的 `io.github.rph.androidfull` 并存。两者显示名称均为 Roleplay Harness，应用数据互不共享。不要卸载旧应用来解决签名冲突；先在原应用备份，在新应用验证恢复效果。公开版只在构建目录修改清单，保留 Java 组件的完整类名与资源命名空间。

从已提交的源码根构建公开 ID 的**未签候选**：

```powershell
if (!$env:RPH_STORAGE_ROOT) { $env:RPH_STORAGE_ROOT = Join-Path $HOME RPH-Storage }
python packages/mobile-android/full-app/build.py --build-v27 --release-head (git rev-parse HEAD) --public-id --unsigned --version-code 1 --version-name 0.1.2 --out "$env:RPH_STORAGE_ROOT/builds/public-android-unsigned-1"
```

此命令核验包名、入口、版本和载荷，结果 `aligned.apk` 不能安装或发布。仅传 `--unsigned` 不改变原包名。公开 ID 只允许未签检查或专用签名，不会回退到内测或调试签名。

正式签发由持有发布权限的维护者在受保护的 Windows 环境完成：

1. 在仓外 `<RPH_STORAGE_ROOT>/signing/` 单独保管 `rph-public.keystore`（PKCS12，别名 `rph-public`）和 `rph-public.password.dpapi`（当前 Windows 用户的 DPAPI 密文，库和私钥同口令）。限制访问，另做可恢复的离机备份。除当前 Windows 用户外不可依赖这份 DPAPI 密文；构建工具不会创建或更换签名。
2. 从已独立确认的发布记录取得公开签名证书的 SHA-256 指纹。使用上面的参数，把 `--unsigned` 换成 `--public-release --public-cert-sha256 <64位十六进制指纹>`，并使用全新的输出目录。不要从待发布的包反推预期指纹。命令行不接受口令；不在仓库、构建记录或发行附件内放入签名材料。
3. 首次公开版 `--version-code 1`；升级必须传 `--previous-public <上次发出的公开 APK>`，使用相同应用 ID、相同签名和更大的版本号，同时更新 `--version-name`。与内测独立编号。签名前核实密钥证书及前包，签名后重新核对证书、应用身份与全部载荷。只发布已验证的 `RoleplayHarness-Android-arm64.apk`，不上传中间件。发布前还需验证首装、冷启动与保档升级。

### Private Preview 内测签名

首版 IP1 使用 `--build-v27 --preview --version-code 30`，与旧调试包不同签，不能直接覆盖调试包。先备份数据。后续每版传 `--previous-preview <上次发出的 APK>` 和更大的 `--version-code`；构建器核验前包签名、包名和版本，再核验新包。不同签名、重复版本、未指定签名供件均拒绝发布为内测版。默认不带 `--preview` 仍走调试构建。

```powershell
python packages/mobile-android/full-app/build.py --build-v27 --preview --version-code 30 --version-name 0.2-IP1 --dry-run --out "$env:RPH_STORAGE_ROOT/builds/ip1-preflight"
```

`--build-v27` 的 `--out` 须位于 `<RPH_STORAGE_ROOT>/builds/` 下，与客户端编译器的限制一致。`--dry-run` 可重复指定同一目录。路径不存在时直接使用 `--out`；已存在时（即使为空）每次新建独立的 `preflight-*` 子目录，不读写旧产物。按 `Preflight output:` 打印的实际路径查找 `payload/` 和 `build-log.txt`。若路径指向文件则拒绝。

调试 `--dry-run` 不创建调试密钥；内测 `--preview --dry-run` 核对密钥证书，编译并核验双端共用的宿主闭包和 v27 客户端，检查 Android 编译、版本及 ARM64 供件，停在组装与签名之前。正式构建使用新输出目录并去掉 `--dry-run`。专用 PKCS12 固定在仓外 `<RPH_STORAGE_ROOT>/signing/rph-preview.keystore`，别名 `rph-preview`；默认由当前 Windows 用户的 DPAPI 解密同目录 `rph-preview.password.dpapi`，也可由受信构建环境注入 `RPH_PREVIEW_STORE_PASSWORD`。不经命令行传口令，失败不回退调试签名。私测证书不替代正式渠道发布许可。

## 手机中的行为

- 初装、升级与修复先在应用私有的暂存目录核对载荷，完整后切换到 `runtime`。切换中断可用前版恢复或由当前 APK 重新安装程序部分；数据和凭据在 `RoleplayHarness02`，不跟随程序替换。
- 每个子进程使用单独的就绪文件，原子交付 `{ ok, url, origin, port, pid }`。只在实际持有数据锁后发布，活动宿主与无法确认归属的锁不可抢占、不可按锁内 PID 终止进程。Activity 销毁或父进程输入流结束时关闭自己的 Node；下一次启动重新获取锁。WebView 加载一次性 `#ticket` 地址，由后端兑换同源会话；票据和原始错误详情不进入启动页。
- JavaScript、DOM Storage、媒体播放启用。角色卡、图片和备份导入通过 WebView 原生系统文件选择器；支持取消和多选。返回键先退 WebView 历史，退出时通知 Node 优雅关闭。
- 启动失败、超时或运行中进程退出显示中文错误及私有 `logs/android-host.log` 路径。旋转和键盘变化不重建 WebView。
- cleartext 仅对 `localhost`、`127.0.0.1` 放行，其他网络使用正常 HTTPS。应用名称为 `Roleplay Harness`，图标使用指定午夜蓝套件原始 PNG，补齐自适应图标 XML。
- 原生桥仅向本实例 `http://127.0.0.1:<端口>/rph-0.2` 主文档通过 WebMessage 下发两条私有端口（壳与导出）。主文档在 `rph:android-shell-ready` 后使用原有 RPHAndroidShell 方法；导航、换 WebView 或销毁即关闭端口。子帧不注入 Java 对象。文件选择器还须主文档专属的随机 MIME 标记，送往系统前剔除标记；禁止文件和内容 URL 的直接访问。
- 页面加载完成不等于导出可用。主文档须在安装导出和文件选择器、收到本次壳端口的标记后，回送 `documentReady`，原生再撤启动层。失败时保留手动重新加载。WebView 的 `RPHFullApp/1` 标记只让统一文件导出入口等待系统保存服务，永不据此授予权限；缺桥时返回 `EXPORT_NOT_READY`，不能改走网页下载并提示已保存。
- 真机核验：顶层切主题、返回键、生成保活、单选/多选导入、取消、导出；localhost 舞台和不透明源子帧均不可获取端口或打开文件选择器；重载后旧端口无效，新页面恢复导入导出。
- 顶层页面从 `JSON.parse(RPHAndroidShell.getSafeAreaInsets())` 和 `rph:android-insets` 的 `event.detail` 读取 `{top,right,bottom,left,imeBottom}`，单位 CSS px。`--rph-ime-bottom` 单独提供键盘覆盖高度，Android 11+ 键盘隐藏时为 0，Android 10 走 `adjustResize` 并报告 0。不能直接累加导航栏高度和键盘高度；前端仅补偿视口尚未缩掉的部分。
- 首次前台生成在 Android 13+ 可申请通知权限。拒绝后仍可生成，不重复打扰；系统可能仅在任务管理器显示活动服务。`setTurnBusy(true,label)` 每次连续忙碌只启动一次，通知只显示固定品牌和通用状态。正常完成、页面进程丢失或退出时撤销；最长计划保活 170 秒，唤醒锁硬限 180 秒，系统可更早终止。超时只撤保活，不取消或重发请求。回前台以原作品、存档、分支、`requestId` 调 `play.playRead` 核实 `requestOutcome`；未知或未结保留待核实，不能据通知消失判断失败。

## 备份、还原与安全启动

「设置 → 数据备份 → 故障排查」由本机文件服务处理。**要在换机时带走活世界预览档，请使用「导出整库维护快照」生成的 .rphx**。作品便携 ZIP 只接其支持的作品和偏好，不能替代整库。整库和单档都是明文包，请勿公开分享。

- 先等当前一轮结束并保存正在编辑的内容。主文档只能用本次私有端口请求打开对应系统对话框；不接受网页给出的路径、URI、备份内容、档号、策略或确认标志。导出、还原和安全启动都需原生确认。取消选择文件不关闭当前故事。
- 运行中由原实例按当前绑定取出 ST 或 AT 目标，关闭游玩、排空并释放写锁，才向本次应用私有目录交接。导出当前档和检查待导入档须先进入对应作品。导入复用单档预检，显示作品与分支数，只有玩家选择本次允许的策略才提交；实际写入前再次核号、文件和本机状态。新版活世界不借旧引擎单档协议。
- **整库还原会替换当前受管数据，不会合并。** 新建的作品和存档可能消失，已有进度、记忆、偏好、分组和作品移除记录会回到备份时的状态。后来移除的作品可能重新显示。本机凭据保留。请先另存当前进度，只选择同一工作区的可信快照。撤销还原也会带回原来的损坏数据；已有新进度时可能无法撤销。
- 应用通过系统文件选择器导入和导出。导出只在系统写入并关闭成功后确认。系统选择器期间若页面被系统重建，旧选择不再生效，需重新选择；未确认保存的文件不要用于还原。
- 单档导入和整库还原共用本机最近一次改动的撤销入口。正式库第一次变更前，维护进程先在应用私有目录中把本次快照标成「待核对」，只有提交完成才发布可撤销的编号。中途退出时不把更早的快照当作上一次操作，回执未知须先查看进度；取消和预检拒绝均不替换上次回执。撤销只认确认时的编号，不沿用旧票据。
- 若冷启动失败，在启动页选「备份与修复 → 安全启动」。应用先恢复中断的迁移，暂停加载插件，隔离损坏的引擎配置。最近访问记录损坏时清空该列表；界面偏好损坏时重置偏好并关闭「显示推荐行动」。原文件在本机保留。增强酒馆（AT）登记损坏的作品会暂时无法打开或编辑，原件和存档不删除。
- 只有插件启用记录（`plugins/.market-state.json`）的格式损坏时，确认「安全启动」才会将原记录原样隔离到本机 `.archive-rescue`。插件文件、作品和存档保留，退出安全启动后需逐个确认启用插件。单个插件缺件或损坏不会重置其他插件的启用选择。
- 若退出时提示插件启用记录损坏，应用会保持安全启动。请再次选择「安全启动」并确认，隔离损坏的记录后再选「退出安全启动」。
- 若有损坏的 AT 作品，请先保全本机资料，用损坏前的完整快照还原并核对，再退出安全启动。退出只解除安全启动限制，插件按本机有效的启用记录加载，不会修复作品、放回已隔离的配置或撤销重置。故障未排除时可能再次启动失败。维护结束后应用重新启动本地引擎并取得新票据。私有会话关闭不成功时不准转入覆盖操作。
- 插件授权绑定当前应用资料目录和插件库存。目录副本以及没有绑定信息的旧版启用记录不能直接让插件执行。正常启动保留插件包，将旧表存入 `.archive-rescue/plugin-consent-*.json`，需重新审阅并启用。整库备份不携带插件包和启用表。
- 原生提示按维护动作与固定错误码区分本机移除记录或分组损坏、来包损坏、工作区不匹配、作品不完整或版本不符、疑似凭据、确认过期和结果待核对。错误提示不显示文件名、路径或外部报文。回执不明时操作可能已经生效，须先重开核对，不自动重试。

## v27 前端接线契约

- 插件用单选文件控件，系统把已授予读取权限的 `content://` 交给当前 WebView 的文件回调。将 `File` 直接作为 `POST /api/rph-0.2/local-plugins/install-zip` 的 `application/octet-stream` 请求体，限 64 MiB。勿将 URI 传给路径型 RPC；安装后另行确认权限。详见 [本地插件](../../desktop-product/docs/rph-0.2-api.md#本地插件)。旧 LW 舞台包路由不属于新版活世界预览，不能把导入旧包作为该预览的开局方式。

- 安卓顶层页面在 `rph:android-export-ready` 事件后可调用 `await window.RPHAndroidExport.save(blob, fileName)`，`blob` 是已产生的 PNG、JSON、ZIP 或文本，`fileName` 只是建议名称，不是文件路径。页面晚于事件挂载时直接检测该对象。安卓环境尚未就绪须提示重试；只有非安卓继续使用浏览器下载。不要把该能力转发给卡面 iframe。
- 只有返回 `{ status: 'saved', bytes }` 才可以提示导出成功。系统选择器取消返回 `{ status: 'cancelled' }`，不提示失败；异常拒绝 Promise，`error.code` 为 `BUSY`、`INVALID_FILE`、`PICKER_UNAVAILABLE`、`WRITE_FAILED` 或 `TRANSFER_FAILED`。应用不向网页返回系统 URI，不索取广泛存储权限。文件由系统选择器创建，写入中断时目标位置可能留有不完整文件。
- `v27-mobile-ui/host.mjs` 的 `export-card-json` / `export-card-png`、`export-portable-backup`，`app.mjs` 的 `triggerDownload` 与 `v17-desktop-ui/api-bridge.mjs` 的 ZIP 下载入口均须等待上述终态。网页端共用 `runtime-shell/file-export.mjs`，不能用浏览器 `a.click()` 作为手机导出成功的凭据。

## 安卓本地凭据与数据根

看到“本机凭据文件损坏”时，在「备份与修复」中确认「安全启动」。仅在应用已关场、取得离线独占锁且原文件不能按凭据格式解析时，原件才会在应用私有目录内改名为 `credentials/damaged-<随机编号>.json`。这一步不会猜测或沿用损坏文件中的任何密钥。启动后核对服务地址，按需重新设置模型、翻译和媒体密钥。退出安全启动不恢复旧密钥。完整凭据文件原样保留；存储不可读或不可写需要先处理设备故障，不能当作格式损坏重置。凭据目录及隔离件均不进整库或单档导出。

源码中的 Windows 凭据接头支持注入 `read/write/delete` 存储。安卓宿主复用其引用、请求授权和 `process` / `machine` 保留语义，注入应用私有 JSON 存储：目录权限 `0700`，文件权限 `0600`，同步写入后原子替换。模型、翻译和媒体三类凭据都使用这个存储；密钥不进入普通设置 DTO、日志或 APK。`machine` 表示保存在这部手机，`process` 表示只保留本次运行；文件本身不加密，依靠 Android 应用 UID 隔离，卸载会删除这些数据。

既有后端的数据根契约提供安装数据根入口。宿主把 `--data-root` 下的 `RoleplayHarness02` 作为 `installedDataRoot`，把当前进程的 `LOCALAPPDATA` 指向其父目录，沿原有安装入口使用应用私有路径；不修改桌面源码、不伪造 E 盘路径。

`stage.mjs` 保留桌面候选的完整十组组件与静态依赖闭包，沿原候选合规检查构建。`dynamic-import-audit.mjs` 绑定五处计算式加载的精确文件摘要、表达式与成立条件：Living-World 的受审代码快照由现有模块域约束；其余四处属于安卓没有接入的外部 native owner。字节变化后必须复审这些条目，不能自动重新生成摘要放行。

## 宿主验证

```powershell
$env:RPH_ANDROID_TEST_CLIENT = "$env:RPH_STORAGE_ROOT/builds/android-full-app-next/client/client.js"
$env:RPH_ANDROID_TEST_PAYLOAD = "$env:RPH_STORAGE_ROOT/builds/android-full-app-next/payload"
node --test tests/mobile-android/full-app-host.test.mjs
```

测试在独立子进程中使用真实后端，验证启动、票据鉴权、`lwn/v1` 原校园与《末日边缘》四个开场的开局和同支重开、模型/翻译/媒体密钥保存与重启冷读、重复启动、旧锁和优雅退出。四个开场用 r3 新建，r2 与首版只用于续各自的旧档。Windows 测试通过标准输入发送关闭命令；Android 使用 `SIGTERM`，宿主同时支持 `SIGINT`。这项合装证据与 APK 编译签名证据分开记录，手机安装、WebView 实际导入和真实模型连续试玩由后续手机验收完成。

已通过验证的 APK、构建日志、宿主日志及证据层级见 [VALIDATION.md](VALIDATION.md)。

## 来源与分发依赖

参考/复用自：本仓 `packages/mobile-android/single-card/`、`packages/mobile-android/probe/` 与 `packages/desktop-product/{stage-rph-0.2-candidate,rph-0.2-trusted-bootstrap,windows-credential-reference}.mjs`（AGPL-3.0）；上游 ProcessBuilder/nativeLibraryDir 与无 Gradle 工具链来自 flizzywine / dsh-tavern contributors（AGPL-3.0）；自写理由：连接完整移动载荷、安卓私有凭据和系统文件选择器。

原生库和构建路线的既有许可登记见 `docs/third-party-licenses.md` 的 Android Node/SQLite 项；本目录 `vendor/` 保留完整原文及来源通知，并进入 APK。独立 ICU 79.1 的通知见 `vendor/NOTICE.md` 中 `release-79.1` 全文，单独保留 Node 自带 ICU 通知。对外分发前须供应对应源码与构建材料。正式品牌资源来源为本次指定的午夜蓝 Android 套件。
