# 玩家入口 response 解析合同 v1（C68）

## 已定行为（由既有公开 `mountPlayerHost` 合同观察）

- `GET /api/state` 的 `response.json()` reject/SyntaxError：公开错误为 `network_unknown`，历史显示读取失败/过期；不自动重发。
- `POST /api/event` 的 `response.json()` reject/SyntaxError：控制结果为 `unconfirmed`，host 进入 unknown；保留原草稿；不自动重试，后续 `submit` 不新增 POST。
- POST 成功后的自动 GET 解析失败：世界提交回执仍为 committed（`lastOutcome` 保留），输入控制器进入 `refresh-failed`；显式 `retryRefresh` 只发 GET，不重发 POST。
- 显式 `host.refresh()` / 原 reload 入口解析失败：保留上次成功 version/历史，不改变世界提交；下一次成功 GET 恢复。
- 旧 GET 的迟到解析失败：playlog 请求票据拒绝，不把新版本回退；旧响应 `applied:false`。
- dispose 后迟到 JSON settlement：不更新 DOM、不新增请求。

## 未定/边界

- 无客户端超时、AbortController 或“永久 pending 自动恢复”合同；本矩阵只验证 pending 期不提前完成。
- malformed（合法 JSON 但缺 result）与 HTTP 安全错误、SyntaxError、网络 reject 分型观测；不得把所有 JSON 解析失败当成功/可自动重试。
- 真实 `v3-player-ui.test.mjs` 会启动 HTTP，本 C68 不运行；`v3-player-recovery-http`、`v3-player-template-http-integration`、`v3-full-play-player-http-mock` 同样不运行。
- 不做浏览器/包/模型验收；Mock 仅替 fetch。

## 下一真实组合入口（静态清单，不执行）

- 入口：`mountPlayerHost` + `createTemplateAuthorServer`/`createAuthorServer`（现有 HTTP 测试已证明）。
- 静态源：`client-v3/browser/player-host.mjs`、`client-v3/browser/input-controller.mjs`、`input-view.mjs`、`playlog-controller.mjs`、`playlog-view.mjs`、`client-v3/template-author-session.mjs`/`author-server.mjs`、`tests/harness-v1/fixtures/player-template-http-fixture.mjs`。
- 限制：真实 HTTP/SQLite/包需另卡许可；本 C68 0 真实 HTTP。

## 验收矩阵

| 场景 | 结果 |
| --- | --- |
| 初次 GET json pending | 完成前 version —、无错误；resolve 后 version/历史；1 GET |
| 初次 GET HTTP 安全错误 | 读取失败；0 POST |
| 初次 GET SyntaxError/reject | 读取失败；0 POST |
| 初次 GET 合法 JSON 缺 result | 错误/过期可见；0 POST |
| 显式 refresh json reject → success | 保留 version；恢复；0 POST |
| POST json pending | 第二 submit 拒绝；1 POST；body/requestId 精确 |
| POST json reject | unknown、草稿保留、零自动重发；显式 GET 0 POST |
| POST 成功 + GET json reject | committed 保留、refresh-failed、下一草稿保留、retry 0 POST |
| 历史旧 GET json fail 晚返 | applied:false、version 不回退 |
| dispose 后 json pending settle | DOM 不复活、0 新请求 |
