# 作品载体公共入口

导入`index.mjs`完成作品读取、PNG/归档分发、检查和恢复。HTML/CSS包内字面资源由固定parse5/PostCSS依赖解析，必要资源缺失或被排除时拒绝分发；不执行作品脚本、不获取外部资源。显式`loadRestored`仍走原canonical loader与host授权，导入本模块不执行作品代码。

`exportPackage()`的`archive.extension`使用`.rpw`，PNG仍使用`.png`。归档内容、identity、媒体类型和加载授权不因文件名改变；旧`.rphwork`和PNG继续按内容导入。直接使用底层`codec.exportArchive()`的既有调用保持`.rphwork`元数据，不要求迁移旧归档或存档。

宿主在内存中核对作者样式时，从 `ui-extract.mjs` 调用 `parseDisplayStylesheet(css)`。传入字符串，取得本次解析的 PostCSS 根节点；语法错误抛出。它与资源提取共用同一解析器，不读取源码映射、不加载样式引用、不运行插件。取得语法树不能证明内容可见；调用方仍须核对显示条件和权限。

在本目录用锁文件安装依赖：`npm ci --ignore-scripts --no-audit --no-fund`。不得在缺少package.json的目录安装。
