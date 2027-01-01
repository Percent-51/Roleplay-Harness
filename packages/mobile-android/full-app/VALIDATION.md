# Android 全引擎调试包：v27 合装（2026-12-13）

当前候选：`<RPH_STORAGE_ROOT>/builds/rph-android-v27-20261213-c/`。安装文件 `rph-v27-full-arm64-debug.apk`，53,100,686 字节，`io.github.rph.androidfull`，`versionCode=29`，`versionName=0.2-v27-debug.3`，ARM64，最低 Android 10，目标 SDK 34。仅限本地调试，未安装到手机。

上一包 `rph-android-v27-20261213-b/`（versionCode 28）保留。两包大小相同；请用版本码区分。`c/apk-review.json` 的 `changedVsB` 记录这次随包同步的 `card-library.mjs`、`rph-0.2-bootstrap-runtimes.mjs`、`rph-0.2-native-restore-registry.mjs` 和 `rph-0.2-trusted-bootstrap.mjs`，四份均从签名 APK 读回，与当批源码一致。安卓宿主仍使用应用私有数据根，未启用 Windows 便携模式。下列结果均来自 c 包。

```powershell
if (!$env:RPH_STORAGE_ROOT) { $env:RPH_STORAGE_ROOT = Join-Path $HOME RPH-Storage }
$out = "$env:RPH_STORAGE_ROOT/builds/rph-android-v27-20261213-c"
# 复建请把 $out 改为新目录。
python packages/mobile-android/full-app/build.py --build-v27 --out $out --apk-name rph-v27-full-arm64-debug.apk --version-code 29 --version-name '0.2-v27-debug.3'
$env:RPH_ANDROID_TEST_CLIENT = "$out/client/client.js"
$env:RPH_ANDROID_TEST_PAYLOAD = "$out/payload"
node --test tests/mobile-android/full-app-host.test.mjs tests/mobile-android/android-v3-splash.test.mjs tests/mobile-android/export-bridge.test.mjs
```

- **客户端与署名**：`payload/payload-manifest.json` 的 `clientBuild.entryPoint` 为 `packages/client/v27-mobile-ui/entry.mjs`，102 个编译输入。`client/client.inputs.json` 保留当批快照；打包后核对时所有 v27 输入与源码一致。APK 内读回的 `client.js`（6,449,917 字节）及 `client.dependencies-LICENSE.txt`（3,313 字节）与同次输出逐字节相同；依赖清单记录见 `payload/release-02.json`。`build-log.txt` 记录 v3 签名通过、10 个 ARM64 库及 APK 身份回读。`apk-review.json` 另核对 11 项许可/通知/锁文件、4 个字体、导出脚本和 DEX 标识；同批 AT 请求和规范化代码、桌面共享 bootstrap 与 data-root 均与包内一致。独立 ICU 79.1 授权通知仍需分发前核对，不能把本地签名等同于公开发行许可完成。
- **动态导入**：1,357 项候选清单、10 组组件通过共享候选门及 CLI 复验。`dynamic-import-audit.mjs` 的 4 个文件、5 个计算式导入原摘要与表达式全部命中：`harness-v1/code-snapshot.mjs:178`（受审作品快照）、`packages/desktop-product/installed-native-profile.mjs:19`、`packages/runtime-adapters/dsh-tavern/creator-owner-plugin.candidate.mjs:9`、同目录 `creator-owner-registry.candidate.mjs:482,484`（安卓不接入的外部桌面 owner）。未刷新白名单。
- **离线实测**：`host-test.log` 8/8。Windows 上真实 payload 宿主通过 HTTP 提供本次脚本，三部 LW、凭据冷读、错误启动、退出和旧锁回收通过；含一个模拟 Android 平台测试、两个 JS 导出端口模拟测试。`mobile-edge.json` 记录 Windows Edge 159、390×844 视口的工坊→引擎中心→玩家书库切换，三款引擎可见，无页面脚本异常；用浏览器端口模拟对端，131,071 字节跨块回执成功。未调用真实模型，未在 Android WebView 或系统文件提供程序中验证。

## 真机阻断与前端交接

1. **键盘**：`FullAppActivity.java:268,520–557` 已提供独立 `imeBottom` 和 `--rph-ime-bottom`（CSS px），详见 [README](README.md)。本次 `v27-mobile-ui/styles.css:3985` 直接累加安全区与键盘；手机上核对 `adjustResize` 后是否重复抬高。前端按未被视口收缩消化的遮挡量与安全区取较大值，测试 Android 10/11+、手势/三键、横竖屏及输入框收起复位。
2. **文件选择与保存（当前源码契约，待真机验收）**：从书架选择 JSON、PNG 和便携 ZIP；只对当前页面、本次选择器返回成功但文件不可读的结果提示重新选择。取消和已失效的旧结果不报拒权。封面页公开 JSON/PNG、工坊已保存版本私人 JSON 和便携 ZIP 均走 `RPHAndroidExport.save(blob,fileName)`，写满并关闭后才回报保存，取消或拒写不算成功。逐项保存、回读并重新导入。
   - 在系统选取、保存选址和写入未回执期间分别测试 Activity 带状态重建及仅 WebView 换页。回到应用后提示选取中断需重选，或保存结果未确认、需先检查目标文件。只留提示标记，不恢复 URI、文件或操作，不自动重写；旧结果不得交给新页面，再次手选应可用。普通旋转未必触发重建。无系统状态的强停不在此恢复保证内。
3. **后台恢复**：`TurnKeepAliveService.java:23,64–72,107,125` 的 180 秒只限制唤醒锁，系统也可结束 shortService；标题为 `Roleplay Harness`。`FullAppActivity.java:301–314` 首次前台申请 Android 13+ 通知，拒绝不阻塞生成。`v27-mobile-ui/host.mjs:887–919,2438–2456` 有回查，但不能凭 revision 增加断言同轮正文已提交。验收时跨 180 秒切后台，覆盖通知同意/拒绝、WebView 被回收、Node 重启；按原 `runtimeId/workId/sessionId/branchId/requestId` 对账，AT 校验该 `requestOutcome`，LW 校验同枝 `turnId` 与正文楼号。等待中保持待核对，失败仅重试缺失阶段，已完成只显示一次，未知结果禁止自动重发。

---

# 历史记录：2026-12-07 的 v17 管线

已构建 Android 10+、ARM64 的全引擎调试 APK，签名验证通过；宿主子进程合装测试通过。手机安装、系统文件选择器实际导入、旋转与退出、真实模型连续试玩尚未验证，后续手机验收须使用这些关键路径。

## 永久原生库备份

- 源：`%TEMP%/rph-android-node-choice-20261130-6f512476/termux-ranged/jniLibs-arm64-v8a`
- 目标：`<RPH_STORAGE_ROOT>/tools/android-node-arm64/jniLibs-arm64-v8a`
- 双方文件数均为 **10**，总字节数均为 **94,351,704**；每个相对文件名与尺寸一致。

## 真实后端子进程合装

执行：

```powershell
$env:RPH_ANDROID_TEST_PAYLOAD = "$env:RPH_STORAGE_ROOT/builds/android-full-app-dryrun-20261207/validated/payload"
node --test tests/mobile-android/full-app-host.test.mjs
```

实测 **3 通过、0 失败**，运行约 7.72 秒；原始输出为 APK 同目录的 `host-test.log`：

- 原子 `ready.json` 的 URL、origin、port 与实际子进程 PID 一致；未鉴权页面返回 401，票据兑换后 `/rph-0.2` 返回 200。
- `library.listWorks` 返回 `waterworld-v3`、`yunyang-sixteen-city`、`apocalypse-edge-v3` 三部 `lw-work/v1` 标准作品。
- 模型、翻译、媒体三类密钥保存到私有凭据文件，重启后仍显示已配置、`machine` 保留；切换到 `process` 后对应密钥不再落盘。测试仅使用虚构密钥，没有外部模型请求。
- 两次正常关闭均为退出码 **0**，就绪文件与后端 writer lock 正常回收；无效客户端保留原始 `ENOENT`、退出码 **1**，不生成就绪文件。
- 启动尚未就绪时连续请求关闭，只排空一次，退出码 **0**，不遗留 writer lock。

Windows 合装不验证 POSIX 权限实际效果；`0600` 权限断言在 POSIX 上执行，Android 真机验收仍需核对私有文件权限与冷启动保存效果。测试数据位于 `tests/mobile-android/.tmp/full-app-2Z6YMX/`。

## APK 编译、内容与签名

执行：

```powershell
python packages/mobile-android/full-app/build.py --client-bundle "$env:RPH_STORAGE_ROOT/builds/desktop-v17-client-20261206-r6/client.js" --out "$env:RPH_STORAGE_ROOT/builds/android-full-app-dryrun-20261207/validated"
```

- APK：`<RPH_STORAGE_ROOT>/builds/android-full-app-dryrun-20261207/validated/rph-android-full-app-debug.apk`
- 大小：**46,878,653 字节**。
- 原构建日志：同目录 `build-log.txt`。
- 完整候选合规门通过，清单含 **1,284** 个文件；APK 中 `assets/payload/` 有 **1,285** 个文件，新增一项为候选清单 `release-02.json`。
- 实际 ZIP 内容包含十个 ARM64 原生库、安卓宿主、私有凭据模块、指定客户端、三部标准作品和翻译/配乐插件。
- `aapt2 dump badging`：包名 `io.github.rph.androidfull`，名称 `Roleplay Harness`，minSdk **29**、targetSdk **34**，ABI `arm64-v8a`，图标指向 `res/mipmap-anydpi-v26/ic_launcher.xml`。
- 编译后的 Manifest 与网络 XML：硬件加速开启，`configChanges=0x4a0` 对应 orientation / screenSize / keyboardHidden，base cleartext 关闭，仅 localhost / 127.0.0.1 放行。

`apksigner verify --verbose` 实测输出，退出码 **0**：

```text
Verifies
Verified using v1 scheme (JAR signing): false
Verified using v2 scheme (APK Signature Scheme v2): false
Verified using v3 scheme (APK Signature Scheme v3): true
Verified using v3.1 scheme (APK Signature Scheme v3.1): false
Verified using v4 scheme (APK Signature Scheme v4): false
Verified for SourceStamp: false
Number of signers: 1
```

## 构建中修复的实际问题

- 全候选的五处计算式导入需要精确审计：新增固定摘要与表达式的安卓审计表，继续通过既有候选门，不修改共享构建器。
- Android SDK stub 的 `LambdaMetafactory` 缺少 javac 所需入口：将既有 `core-lambda-stubs.jar` 前置于 bootclasspath，由 d8 完成 lambda 脱糖。
- 本机 `aapt2` 在中文仓库目录报 `failed to open directory`：资源与 Manifest 整理到当前 E 盘构建目录后编译、链接成功。
- 启动中退出的两条 Java 关闭路径会重复发送终止信号：为子进程设置单一关闭归属，Node 持续监听信号并幂等排空；提前关闭与失败路径均能结束标准输入监听。
- WebView 的 ready 不等于页面已加载：到主页面加载完成才收起加载层，主框架网络/HTTP错误、渲染退出与加载超时都展示中文状态和日志路径。

早期失败载荷、日志和被修复版替代的 APK 保存在 dry-run 根目录及各尝试目录下，最终可用 APK 以 `validated/` 为准。

## 手机前端交接

`v27` 客户端完成后，把真实 `client.js` 路径和旁边同次编译的依赖许可证交给构建命令，选择新的 E 盘输出目录。此管线仍使用现有调试 keystore；渠道发布签名、ICU 79.1 通知版本核实及对外发布授权由分发负责人完成。
