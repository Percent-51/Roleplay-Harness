# 末日边缘 · 轮回档案仪

打开作品后，侧栏默认显示身体；手记按回车保存，地图图钉与轮回档案和剧情共用宿主 SQLite 存档。SDK v2 下，图钉、档案、明确勾选带入的星标与显示设置跨世保留，普通便签、人物与线索关系留在本世，身体现场状态在新一世重新整理。

## 现场与可见性

仪表只显示当前公开地点、当下时间和自身感受，不预告灾变日期，也不汇总外界进展。普通 SDK v2 档以当前公开的 `location.id` 直接索引 `media/catalog.json`，只在进入轮回页时读取封面。四张插画均为灾变前的日常场景。切换地点时先撤掉旧图，再等新图解码；未授权、没有对应素材或使用旧预览器时，只显示文字现场。锚点档保持 4.0.0 的受限投影和无图契约，不索取媒体。

## 四个标签

- **身体**：定性状态只读。复用原版剪影与区域定位，将原版头部、颈部两热点合并为头颈部，保留其余部位，形成 20 个可点按区域；头部或颈部记录仍可分别显示，不丢伤情。
- **手记**：全部内容由玩家写入或主动摘录公开正文。星标后开启“随本轮思路带入”，以 `pendingReport.playerLoopNotes` 给主笔与裁判作私密备忘，不发送演员感官通知；关闭或删除时提交最新带入清单。
- **地图**：七份本地 GeoJSON、MapLibre GL JS 5.6.2 与 DOM 标签构成离线矢量地图，不使用瓦片服务或在线字体。国界取自 Natural Earth 1:110m，放大后显示 5°、1° 经纬网和自绘区域、城市示意标签，不提供省市行政边界或精确海岸线。燕海以烟台附近、京都研究点以北京附近标注故事区域的大致位置，标记不代表真实设施精确坐标。危险区只来自玩家已知的 `aiState.known_danger_zones`。
- **轮回**：先确认本世摘要保存成功，再请求重开。辅助复盘只使用当前公开正文，不读取幕后设定；没有辅助通道时可手写，没有轮回通道时提示使用桌面端重开。

## 保存与回执

SDK v2 使用单次 MessagePort 握手。手记（含人物、线索）、双向关联、图钉与轮回档案分别写入 notes、links、pins、loopArchive。关联两端共享一条记录；删除一端时同时移除关联。只有星标且主动选择带入的内容进入 playerLoopNotes。面板不把所有手记注入复盘；玩家可随时取消带入。

以下为原版预览器的 v1 兼容接线：

启动发送 `lw:ready`，接收 `lw:frame`；所有保存带 `requestId` 与 `expectedUiRevision`，同一面板串行提交，收到 `lw:saveUiStateResult` 或匹配的新帧才显示保存成功。冲突保留输入并显示宿主原错误，不自动重试。版本读取 `frame.uiRevision ?? frame.binding?.uiRevision`。

通过 `hostCapabilities.llmAssist` 判断辅助通道；轮回使用显式 `rebirth` 能力，当前四口 v1 宿主的 `ack` 能力亦表示已有标准轮回入口。旧宿主没有能力声明时只给出手写与桌面重开的提示。面板不自行管理浏览器数据库或凭据，可在 `sandbox="allow-scripts allow-downloads"` 中运行。

严格沙箱不授予表单提交权限，所有按钮与回车由显式事件处理。MapLibre 5.6.2 的 Actor 会比较消息里的 URL origin；opaque 面板 URL 与 blob Worker URL 不同，原实现会无声丢弃 GeoJSON 回执。`map-worker.js` 仅在这一条私有 DedicatedWorker 通道对齐 origin 标签，保留原 vendor 文件、窗口消息来源校验和严格沙箱。

参考/复用自：用户授权的 `末日边缘/game/ui/theme.js`、`ui/app.js:renderBodyPanel`、`ui/styles.css`、`ui/map/{admin-style,map,known-danger}.js`（本项目自有实现）；MapLibre GL JS 5.6.2（BSD-3-Clause）；Wikimedia Commons 人体剪影（CC0-1.0）；Natural Earth（公有领域）与项目自绘示意标签（见 `docs/third-party-licenses.md`）。自写理由：将独立半成品改接标准 v1 保存与回执，去掉独立存储、在线瓦片及资源硬账商店。
