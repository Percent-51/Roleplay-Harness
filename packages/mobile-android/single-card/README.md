# 在手机上导入一张 ST 卡并续玩

打开“RPH 单卡 Mock”，选择一张 ST JSON / PNG 卡，点“导入”和“开局”；输入一句话后点“发送（Mock）”，再点“保存”。强停应用后重开，页面自动显示保存前的同一会话、玩家消息与 Mock 回复。

卡片语义与保存复用现有 ST shell，存档为 `portable-game-session/v1` 内的原 ST JSONL。内部作品身份按 ST avatar 约定使用 `single-card.png`，导入原字节另存；这不是把 JSON 内容改写为图片。页面仅显示文字，不执行作者 HTML / 脚本；一次只导入一张卡并创建一条会话。

## 构建 APK

```powershell
if (!$env:RPH_STORAGE_ROOT) { $env:RPH_STORAGE_ROOT = Join-Path $HOME RPH-Storage }
$env:JAVA_HOME = "$env:RPH_STORAGE_ROOT/tools/jdk/jdk-17.0.21.1+2"
$env:ANDROID_SDK_ROOT = "$env:RPH_STORAGE_ROOT/tools/android-sdk"
python packages/mobile-android/single-card/build.py `
  --node (Get-Command node -CommandType Application).Source `
  --jni-dir "$env:RPH_STORAGE_ROOT/tools/android-node-arm64/jniLibs-arm64-v8a" `
  --out "$env:RPH_STORAGE_ROOT/builds/android-single-card-new" `
  --debug-keystore "$env:RPH_STORAGE_ROOT/builds/android-probe-20261130-apk/probe-debug.keystore"
```

`--out` 必须不存在；产物在其 `apk/rph-android-single-card-debug.apk`。`build-log.txt` 保存编译、签名验证和 APK 版本信息；`payload/source-inventory.json` 是实际静态源码与法律文件库存。构建沿用探针已有原生库、Java 8 Android API 编译、d8 / aapt2 / zipalign / apksigner，不安装 Gradle。

## 获取六步真机证据

设备解锁、授权 USB 调试后执行；验收驱动依赖本机已有 Python `websocket-client`：

```powershell
python packages/mobile-android/single-card/run-device.py `
  --adb "$env:RPH_STORAGE_ROOT/tools/platform-tools/adb.exe" `
  --serial 9e8e0721 `
  --apk "$env:RPH_STORAGE_ROOT/builds/android-single-card-20261201-r3/apk/rph-android-single-card-debug.apk" `
  --logs "$env:RPH_STORAGE_ROOT/builds/android-single-card-device-new"
```

驱动安装 APK，把自制渡口卡放到 Downloads，操作手机 WebView 的真实按钮与系统文件选择器，检查开场与一轮 Mock，读回原保存，强停再冷启并比较完整会话。`result.json` 明确记录通过或失败步骤，阶段 JSON、XML 和 adb / logcat 文件保留原始证据；不截图、不清理已有应用数据。已正常安装时加 `--skip-install`；已有卡与会话应直接在手机续玩，不重新运行新导入驱动。

Windows 接线与异常边界验证：

```powershell
node --test packages/mobile-android/single-card/server.test.mjs
```

Windows 测试通过只证明接线；本候选已于 2026-12-01 在 RMX3888 完成系统文件选择导入、开局、一轮 Mock、保存、强停与冷启续玩，完整证据见 `docs/android-single-card-20261130.md`。当前手机会话已保留，打开“RPH 单卡 Mock”即可继续。

参考/复用自：本项目 `packages/desktop-product/rph-0.2-st-shell-host.mjs`、`packages/compatibility/st-shell-session.mjs`（AGPL-3.0）；dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 Android 构建与 `TavernService.java`（AGPL-3.0）；自写理由：新增内容仅连接既有 ST 宿主与已验证 Node 探针，提供单卡页面与实机验收驱动，随附原来源通知。
