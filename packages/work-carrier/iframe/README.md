# 导入作品 iframe 的正式供应闭包

本次把已采用的 `r3-initial` iframe service／contract、source-frame、host RPC 与 K10 guard／动作消费者迁到本目录。只重定位 imports，保留原 binding、session、token、nonce、CSP、initial 零提交、committed、release 和每面板独立 owner；原 analysis 归档不变。第107 carrier codec／loader／errors 和三个公共入口不属于本次差额。

`createCarrierIframeHost({ loadParser })` 实际消费显式 loader；`createWorkCarrierJourneyHost({ loadParser })` 原样透传。不提供时仍由 `default-parser-loader.mjs` 读取原 K11 `PARSERS.parse5.entry`。显式 loader 失败不回落默认路径：原 Error 进入原 diagnostics，公开边界保持 `HOST_FAILED`，失败缓存按原行为清空。

## 安装供应接口

构建方调用 `createCarrierIframeInstallSupplier()`，取得固定 `parse5@8.0.1`／`entities@8.0.0` 的准确资源、许可位置和 `defaultLoaderUrl`。将 parser 真实闭包装入安装图后，用其图内 specifier 调用 `supplier.projectDefaultLoader({ moduleUrl, source, parserSpecifier })`。只有准确 `default-parser-loader.mjs` 且全文与读入前像相等才返回静态 parser import；其他模块返回 `null`，前像漂移抛错。该 projection 只用于构建期，旧 source 默认行为不改变，不能作为任意动态 import 准入门。

安装版不能解析到本包现有 `parse5@7.1.2`（那是 carrier codec 的原版本）。固定资源来自原 K11 descriptor：`<构建供件根>/rc2-ddac9676/node_modules/.pnpm/parse5@8.0.1/node_modules/parse5/`，其 `entities@8.0.0` 由真实 Node resolution 解析。supplier 读取 package.json 和 LICENSE 并核名称／版本；缺件沿原文件错误上抛，不安装、不联网、不补资源。

直接验证只针对本次差额：原→新全文 imports 对照、fresh import、安装 AST 闭包和同版 parser 的 initial／committed／release、多面独立 owner、显式 loader 错误、journey 透传。原成熟矩阵和真实 Page／鼠标／模型不重跑；SOURCE 交独验后再由①消费安装。
