# 从自家工坊打开原历史演出文档

用户先明确选择已有作品及同作品存档，再由自家工坊调用
`workshopHistoryNavigation.open({workId,sessionId})`。导航不生成正文，也不取得新的导演权限。

## 同一个可信导航链

浏览器只向固定 `POST /api/workshop-history-director` 发送
`{action:'open',input:{workId,sessionId}}`。parent 使用原认证 connection，并在原
`nativeAssetWorkbench.accept` 的同一 token/accepted 集合中持有整个请求。其窄方法借同
managed service 的 `createNativeApi` 转到 child 的
`POST /api/roleplay-harness-play/history-director`。

child 通过正规认证、同源、有限 JSON 字段检查后，调用 constructor 提供的原历史导演
getter，并用 `render.findIdentity` 查当前已 issued 的原票。随后仅向同票
`@native-execution` 发送 `openHistoryDirector`。面板打开成功、原 execution command ACK
完成后才返回 `{inPlay:true,workId,sessionId}`。生成仍由面板中的原历史导演 client 和原
USER/action/job/尾写收口完成。renderer 不发送 ticket、document、branch、路径或 service。

## 关闭及旧用法

不新增 descriptor、导演动作账或第二 close owner。parent 原 capability.retire 等全部
accepted 导航（包括原命令 ACK），再执行其原素材关闭通道。失败保原 Error/closing，
明确关闭重试只结原退休。原历史 close、保存及取消仍由 child/原 Gal owner 负责。

child 缺资产 owner 或历史 constructor getter时不注册；parent 缺原 cap/新窄方法或
可信 enabled 时不注册/公告。旧 boot 缺省返回空 options，零导航请求。该增量面向已完整
供应 assets/audio/history 的正常图，不给 history-only 旧 caller 加新的素材关闭前提。

## 一次构建消费

`installation/workshop-history-navigation-projection.mjs` 的
`supplyWorkshopHistoryNavigation({currentBodies})` 返回五个 target-keyed 前后像和新 Map。
它只改 capability/plugin/configured host 的唯一锚，追加两个正式模块，保持其它累计源。
入口可信字段为 `workshopHistory:{enabled:true}`；公开 bootstrap 为
`__RPH_WORKSHOP_HISTORY_DIRECTOR__`（仅 enabled/固定 endpoint）。Root 消费 browser-only
`createConfiguredWorkshopHistoryNavigation`，不得将 Node helper 打进浏览器。

原 render 的 `openHistoryDirector`/execution/面板 projection 由历史面板 owner 一并供应。
本供应不修改共享 canonical，不编译、不启动 Host、不发送模型、不操作用户库。

## 本次局部验证与交付状态

`tests/multi-runtime/client/workshop-history-navigation.test.mjs` 的前五场已实际通过：
原完整 cap／原 native API／原 render bridge 参与，覆盖 HTTP 认证、有限两字段、同档票、
held command ACK、原错误、关闭失败后重试及慢 body 在首 async 前入原 accepted 账。
它还核五 target 稀疏投影保持当前 host 的 ownCardAssets 接头、未触碰后继 Gal body，
重复采用幂等，未知共享前像及未知新增模块拒绝。该五场实际结果 5/5，855.3979ms。

后增实际 Cordis installer 定点单独执行 1/1，916.3284ms：同 facade 注入后唯一 route 和
bootstrap 可达；卸载等待原 held ACK 和 capability.retire，最后才撤 route，原素材关闭一次。
因此有效口径为分批 `5 + 1`，不是重跑整条 6 场。首次测试路径写多一层以及 held body
测试未替换 Node 原 iterator 的问题均在测试自身修正，前像保留，不作产品反例。

当前新增 helper/projection/browser 与测试冻结，无在途生产写。父历史面板 owner 直接调用
supplier，在其 actual currentBodies 继续合原 render/panel、Root/Workshop、BUILD/fixed 库存。
本件未验证真实安装、浏览器面板渲染、Electron 销毁、模型或 cold；这些由完整功能产物
与后续真实用户旅程建立。
