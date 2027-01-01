# Android 最小探针第三方通知

## dsh-tavern

来源：`flizzywine/dsh-tavern`，固定提交 `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0`。
权利人：flizzywine 与 dsh-tavern contributors。许可：GNU AGPL v3，完整文本见 `LICENSE.dsh-tavern`。

采用范围：复用先前 `android/native/fetch-termux-node.py`、`pack-jnilibs.py` 产生的 Termux Node 原生库存；参照 `android/native/build-apk.sh` 的 javac/d8/aapt2/ZIP/zipalign/apksigner 构建顺序与 `TavernService.java` 的 ProcessBuilder/nativeLibraryDir 启动接头。Windows 构建实现删去双 ABI、产品载荷、图标、发布和摘要功能，仅装配独立探针；Java 实现只启动探针、收集日志和退出码。

对应源码与构建材料为 `packages/mobile-android/probe/` 下文件；此次 APK 是本地验证调试产物，后续分发时须一并供应该目录源码、构建说明、这些通知和原许可。

## Termux 官方二进制

固定包版本见 `termux-lock.json`，来源 `https://packages.termux.dev/apt/termux-main`。Node 为 Node.js contributors 的 MIT 授权发行，完整 Node 和其随附依赖通知见 `LICENSE.nodejs-lts`；以下法律文本作为 `assets/licenses/` 进入 APK：

- C-ares 与 zlib：官方 `.deb` 的 `usr/share/doc/<package>/copyright` 原文。
- LLVM libc++：`https://raw.githubusercontent.com/llvm/llvm-project/main/libcxx/LICENSE.TXT` 的 Apache-2.0 WITH LLVM-exception 与随附历史通知；Termux 包版本为 30，原包 `copyright` 为空。
- OpenSSL 3.6.5：`https://raw.githubusercontent.com/openssl/openssl/openssl-3.6.5/LICENSE.txt` 的 Apache-2.0 完整原文；原包 `copyright` 为空。
- SQLite：`https://www.sqlite.org/copyright.html` 原始页面，声明 SQLite 为 public domain；原包 `copyright` 为空。
- ICU：`LICENSE.icu-node-bundled` 是同一 Node 24.22.3 官方包版权文件中的完整 ICU 通知段，保留 Unicode 数据、ICU 历史许可与第三方通知。独立 libicu 79.1 包的 `LICENSE` 实际是 `404: Not Found`，向固定上游 `release-79-1/LICENSE` 取回的两次请求分别被远端断开和重置；独立 ICU 79.1 通知的版本匹配仍需在后续对外分发前由分发负责人核实，本次只作本地调试安装。

使用的是选型阶段已改名且修改动态依赖/RUNPATH 的十个 ELF 文件：`libnode.so`、`libc++_shared.so`、`libcares.so`、`libsqlite3.so`、`libtcrypto.so`、`libticudata.so`、`libticui18n.so`、`libticuuc.so`、`libtssl.so`、`libtz.so`。没有更换上游包或重新编译 Node。
