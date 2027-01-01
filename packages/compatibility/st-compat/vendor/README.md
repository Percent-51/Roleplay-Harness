# 独立第三方格式依赖

yaml 2.8.3（ISC）与 Showdown 2.1.0（MIT）从本地既有npm包打包为自包含browser ESM。仅复用这两个独立第三方包，不复用系统源码或页面；原许可证分别在 yaml.LICENSE、showdown.LICENSE。

重建入口：`node tests/compatibility/build-card-format-dependencies.mjs`，入口锁版本和独立许可，使用现esbuild。

MVU命令与助手声明的AST解析另用Acorn 8.15.0（MIT），来自本地已有独立npm包，自包含bundle为acorn.mjs，许可为acorn.LICENSE。重建入口`tests/compatibility/build-mvu-parser-dependency.mjs`，`ST_MVU_AST_ROOT`指定既有包目录；不依赖原系统模块。
