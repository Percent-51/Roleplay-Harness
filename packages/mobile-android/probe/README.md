# 在 Android 应用沙箱验证 Node 与 SQLite

启动 APK 的 `write` 模式写入一条记录；强停应用后启动 `read` 模式，由新 Node 进程只读回同一条记录。输出只进入 `adb logcat -s RPHProbe`。

探针不包含产品功能。唯一 ABI 是 `arm64-v8a`，最低 Android API 为 29；Node 可执行文件由 PackageManager 解到 `nativeLibraryDir`，Activity 使用 `ProcessBuilder` 启动它。

## 构建

`build.py` 只使用 Python 标准库与已有 Android/JDK 工具，输出到新建的本地构建目录：

```powershell
if (!$env:RPH_STORAGE_ROOT) { $env:RPH_STORAGE_ROOT = Join-Path $HOME RPH-Storage }
$env:JAVA_HOME = "$env:RPH_STORAGE_ROOT/tools/jdk/jdk-17.0.21.1+2"
$env:ANDROID_SDK_ROOT = "$env:RPH_STORAGE_ROOT/tools/android-sdk"
python packages/mobile-android/probe/build.py `
  --jni-dir "$env:RPH_STORAGE_ROOT/tools/android-node-arm64/jniLibs-arm64-v8a" `
  --out "$env:RPH_STORAGE_ROOT/builds/android-probe-20261130"
```

`--out` 必须是尚不存在的目录；构建产生专用于探针的调试密钥和 `rph-android-probe-debug.apk`。固定包、依赖版本和包下载摘要见 `vendor/termux-lock.json`；原始下载与 ELF 改名过程见 `docs/android-node-choice-20261130.md`。

修复已安装探针时，传入 `--debug-keystore <原构建目录>/probe-debug.keystore`，保留签名身份并正常覆盖安装。JDK 17 使用 `-source 8 -target 8 -bootclasspath <android.jar>` 编译，只使用 Android 的核心 API；Node PID 由探针的 `process.pid` 报告，不调用 Android 运行时缺失的桌面 Java `Process.pid()`。

## 真机验证

```powershell
python packages/mobile-android/probe/run-device.py `
  --adb "$env:RPH_STORAGE_ROOT/tools/platform-tools/adb.exe" `
  --serial 9e8e0721 `
  --apk "$env:RPH_STORAGE_ROOT/builds/android-probe-20261130/rph-android-probe-debug.apk" `
  --logs "$env:RPH_STORAGE_ROOT/builds/android-probe-20261130/device-logs"
```

脚本通过 `adb push` 和 `pm install -r -t` 的正常非流式安装入口安装探针，依次启动 `write`、强停应用、启动 `read`，等待本阶段 `PROBE_DONE` 日志后用 `adb logcat -d` 拉回原文。RMX3888 本次拒绝 `adb install` 的流式安装，非流式入口实际成功；脚本不再使用失败的流式入口。若设备拒绝安装、Node 加载失败或校验失败，脚本保留日志并返回非零；读模式不会创建数据库或补写记录。

若同一 APK 已由设备的正常安装入口安装成功，增加 `--skip-install`，直接执行写入与冷启读回；该模式仍保留 `pm path` 的安装状态原文。`--logs` 使用新的目录，以保留之前的安装失败日志。

同一数据库只能先写一次，重复验证应使用新的应用数据；本脚本不清理已存在的数据。实际结果见 `docs/android-probe-20261130.md`。
