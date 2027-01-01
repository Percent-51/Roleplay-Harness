# Windows 0.1候选：打开工作区，保存后继续原档

这里记录的是 **Windows 0.1 目录候选**，不是源码预览的启动说明。只有收到对应版本的用户才使用目录里的 `Roleplay Harness.exe`，无需另装 Node、运行终端命令或管理端口。其他版本见[Windows 安装与维护](../../packages/desktop-release/installer02/portable-paths.md#首次安装与维护)。

早期修复版只验证了加载失败后按 Ctrl+Q 可以正常退出。后继 `normal-product-runtime-deps-fix-20261126-r1` 验证了标准目录安装、运行依赖和许可证，当时还没有验证进入作品库、保存和重新打开。只运行明确交付的版本，不按文件时间挑选旧目录。

## 从安装入口开始，不从源码目录启动

使用交付的安装入口或已选定候选目录内的`Roleplay Harness.exe`。本地候选目录位于：

```text
%LOCALAPPDATA%/Programs/Roleplay Harness 0.1 Candidate/<交付的revision>/
```

`20261125-startup-rc2-r2`的安装通过记录（仓外记录：`%TEMP%/RoleplayHarness-startup-rc2-release/gate-b-acceptance/STARTUP-RC2-R2-INSTALLED-PASS.md`）只证明该历史revision的安装与关键正文，不代表后来诊断版或整个产品已放行。旧close-rc1、`20261124-r8`及其它revision保留为恢复输入，不同时启动。

只打开本次明确交付的revision，不把几个候选同时启动。开发目录里的EXE不是普通用户入口，也无需更改它的安全标签。当前标准目录安装不会自动创建快捷方式；有正式NSIS安装器时再按安装器提供的入口打开。

## 没有模型Key，也能先进入工作区

正常版的目标入口是打开后直接进入Roleplay Harness自己的OpenDesign作品库与工坊，首次引导也在这里完成。未连接模型时仍可浏览本地作品和设置，不要求先登录DSH、填写Key或从插件页寻找RP入口。此前失败启动代仍停在DSH通用界面；新依赖修复安装版尚待实际入口验收，不能以源码或安装通过代替。

若只看到 DSH 通用会话／插件界面，不把它当作已经进入 Roleplay Harness，也不反复安装、点登录或填写Key来试图解锁作品库；由维护者继续核正常产品入口。统一面板出现后，从「作品库」选作品和原存档；需要生成正文或制作时，再通过正常设置连接模型。未连接时按页面真实不可用状态处理，不复制开发者profile或凭据来绕过设置。

进入作品库后，[从作品库选择作品](../user-guide-0.2/01-quickstart.md#手里已有一张卡怎么开局)，打开对应的原存档。另做一份草稿可参考[导入与工坊](../user-guide-0.2/03-import-and-workshop-agents.md)。配置接口、检查连接与选择作品模型见[首次连接模型](model-first-use.md)。

## 保存成功后，再关闭应用

游玩结束用「保存并关闭」；自研协作用「保存并退出」。原生编辑内容先用原生界面的保存，再用壳顶部「保存并退出原生管理」。切页不代替保存退出。

关闭应用用本版实际提供的系统托盘退出／Quit；标题栏X只隐藏窗口，不停止后台。正常Desktop先等待产品保存／停止成功，再关闭窗口和Host。报错或结果待核对时，沿提示核对原请求；不要重复发送、重开会话、删锁或直接结束进程来冒充正常退出。旧候选发生过窗口关闭但Host仍活，窗口消失不能单独证明保存已完成。Ctrl+Q源码已落地，只有本次交付确认已采用该正常退出入口时才使用，不能据源码通过假定历史revision支持。

再次打开同一产品，从作品库选择原作品与原存档，继续原进度；不要用「新开会话」代替冷续。

## 安装目录与用户数据分开

作品、存档和产品profile位于`%LOCALAPPDATA%/RoleplayHarness/data`；壳缓存位于`%LOCALAPPDATA%/RoleplayHarness/shell`。安装revision在Programs目录，不包含开发凭据或用户存档。

更换候选revision不会要求重建profile。升级、卸载或排错时，不把以上两个用户目录当作安装缓存删除，也不要复制整个开发用户库覆盖它们。

启动错误框保留原错误；致命错误界面提供的「禁用第三方插件、备份profile patch并重启」才是受管恢复动作。它保留必要产品入口、第三方包、作品与存档。无法完成恢复时，保留错误和当前数据交维护者，不手动删锁、marker或恢复根。

本次交付若提供0.2「数据与恢复／恢复上一版程序」向导，按[本地恢复指南](local-recovery.md)区分恢复用户数据和回退程序。两种恢复均以页面真实能力与正常停机保护为准，不把程序回退当作存档恢复。

## 维护旧版目录时要注意什么

旧版目录候选与 NSIS 安装器分开验证。当时 NSIS 构建还缺少 `window-frame.dll`，不能把目录版的结果当作安装器的验证结果。查看当前双载荷的位置和维护方式，请读[Windows 安装与维护](../../packages/desktop-release/installer02/portable-paths.md#首次安装与维护)。
