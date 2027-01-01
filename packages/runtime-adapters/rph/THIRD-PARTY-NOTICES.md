# 第三方署名与修改说明

## RP-Hub

- 原作者：STA1N156 及上游贡献者。
- 原作品：[STA1N156/RP-Hub](https://github.com/STA1N156/RP-Hub)。
- 本次适配版本：`cd8f2a6d599230e8788a1888a478912c6e83d7fe`（页面公告2.0.5）。
- 原许可：[Creative Commons Attribution-NonCommercial 4.0 International](https://creativecommons.org/licenses/by-nc/4.0/)。原许可全文由来源根 `LICENSE` 原样供应于本服务 `/__managed/license`，不替换为本项目其他组件的许可。
- 本批用途：非商业统一客户端接入。原许可的非商业、署名、许可链接和修改标注条件继续适用；本适配不授予商业集成许可。

修改：本模块在HTTP响应中叠加主app、角色工坊与小说库受管理存储、精确作品/会话/编辑定位、初始化读失败保护、身份固定及严格保存关闭桥；原生嵌入编辑页离开前flush；未提交编辑副本保留原生保存/取消决定；关闭原页面自动更新/云备份服务地址；修正iframe单次点击已由原卡通过宿主shim交付后又被data-slash覆盖的问题，历史模板快照仅在显示挂载时升级该已知宿主shim，不改存档正文/状态。原始来源目录未修改。具体适配点与差异位于 `overlay.mjs`、`embedded-overlay.mjs` 和交付patch。原生生成、消息解析、regex、HTML iframe及角色编辑实现由原作品提供。

导航修正：桌面输入失焦不再执行移动端180ms键盘清理，避免关闭刚打开的导航；移动端原清理行为保留。该修正同样仅由响应层精确适配，原来源文件不改。

可选记忆增强：仅显式启用时，在响应层增加原生成功保存／成功完成／请求前的受管理回调，连接本实例SQLite历史来源库；准确scope授权、删除撤权与持久修复由`managed-memory.mjs`和通用记忆核心实现。默认关闭不叠加这些回调，不修改原来源目录或既有原生存档，不改变原作品许可。

## 统一运行投影

`play-entry.candidate.mjs`在本机固定来源上构造空执行文档，并通过独立消息渲染文档接续原生运行、显示和持久化。新增控制与渲染接缝位于`play-candidate-source.mjs`、`play-overlay.mjs`、`play-host.mjs`、`play-runtime.mjs`、`play-bridge.mjs`和`play-renderer.mjs`；它们属于本项目适配修改，不冒充未修改的上游实现。历史文档中的固定宿主jQuery引用只在显示投影中本地化，原持久化文档不重写。原生来源目录继续只读，旧`index.mjs`入口保留。

`build-play-projection.mjs`输出的`LICENSE.RP-Hub.txt`是固定来源许可全文，`MANIFEST.json`记录来源提交及实际投影文件。这些输出是可核对的构建材料；入口相对import仍依赖本域模块，不能仅凭该目录称为可独立发布的完整软件包。最终打包仍须保留上游署名、许可全文及本修改说明。

## 运行依赖及各自许可

旧v1入口使用实例数据根`native-dependencies/`中的Vue、Tailwind、marked、DOMPurify、Sortable与DaisyUI缓存；有效既有缓存沿原条件继续使用。正文、实际响应URL／版本元数据和完整许可文件分别保留，不把统一运行的新版本要求加给旧入口。

统一运行入口在独立的`unified-play/native-dependencies/`中使用固定Vue **3.5.45**、Tailwind **3.4.17**、marked **15.0.12**、DOMPurify **3.0.6**、Sortable **1.15.7**、DaisyUI **4.7.2**，另使用原生宿主shim所需的jQuery **3.7.1**。准确资源URL及校验由`play-dependencies.mjs`提供，实际缓存保留资源正文、版本／来源元数据和对应许可全文；缺资源时才沿这些固定URL获取，不重写旧v1缓存。jQuery许可来源为`https://cdn.jsdelivr.net/npm/jquery@3.7.1/LICENSE.txt`。

浏览器从当前视图所属的本实例缓存读取资源，源码模块本身不捆绑这些依赖。对应许可全文由`/__managed/dependency/<资源名>.LICENSE.txt`提供：六个原资源名为`vue.js`、`tailwind.js`、`marked.js`、`purify.js`、`sortable.js`、`daisy.css`；统一运行另外提供`jquery.js.LICENSE.txt`。缓存归档须同时保留正文、元数据和许可，不能只保存资源清单。字体仍沿上游URL加载。

这些依赖各自许可独立，不因RP-Hub主许可而改为CC BY-NC；缓存不是重新许可。卡片、素材、插件及用户输入的权利也须各自保留，本模块不推定第三方素材可再分发。本说明不构成发布、转载或商业使用授权。
