# 给纯文本模型补充图片理解

视觉桥将调用方提供的图片交给独立视觉模型，返回描述、OCR 文本或工坊界面问题；它不拍摄屏幕，不读取图片路径，也不请求远程图片 URL。

## 行为契约

- `createVisionBridgeSettings({ dataRoot, credentialReference })` 将配置原子保存到 `vision-bridge-plugin/settings.json`；默认 `enabled: false`、`strategy: 'auto-when-text-only'`、`provider: 'openai-compatible'`。配置字段为 `enabled`、`strategy`、`provider`、`endpoint`、`model`、`credentialReference`。
- 设置对象提供 `load()`、`read()`、`save(input)`、`saveOptions(input)` 和 `saveProvider(input)`。`load()` 返回平铺配置；`read()` 另含 `keyState` 与 `credentialRetention`。`save` 和 `saveProvider` 可接收临时 `key`、`retention: 'process' | 'machine'`，仅通过注入对象的 `set(reference, key, retention)` 保存凭据，设置文件不包含密钥。`describe(reference)` 提供凭据状态。
- `createVisionBridgeService({ settings, credentialReference, fetchImpl, timeoutMs = 30000, maxImageBytes = 10 * 1024 * 1024, nativeVisionCapable = false })` 返回 `{ analyzeImage }`；`settings` 可为上述设置对象或平铺配置，凭据由 `resolve(reference)` 或 `get(reference)` 返回密钥字符串。
- `analyzeImage({ bytes, mimeType, purpose, prompt, signal, nativeVisionCapable })` 或 `analyzeImage({ dataUrl, mimeType?, purpose, prompt, signal, nativeVisionCapable })` 接收一张图片。`purpose` 为 `rp-chat`、`workshop-ui-audit` 或 `ocr`，`prompt` 可省略。`bytes` 为 `Uint8Array`（包括 `Buffer`）或 `ArrayBuffer`；只接受 PNG、JPEG、WebP、GIF，MIME 必须与完整文件签名一致，数据 URL 必须是规范 Base64。
- 成功返回 `{ ok: true, summary, details, ocrText, uiIssues, model, latencyMs, usage }`，其中 `details` 为字符串数组，`uiIssues` 为问题对象数组；模型必须返回包含这四个内容字段的 JSON 对象，可使用单个 JSON 代码围栏，格式错误显式失败。
- 未启用返回 `{ ok: true, skipped: 'disabled' }`，策略 `off` 返回 `{ ok: true, skipped: 'off' }`；`auto-when-text-only` 遇到原生视觉返回 `{ ok: true, skipped: 'native-vision-capable' }`，`always` 仍调用视觉桥。输入校验在跳过判断前完成。
- 失败返回 `ok: false`、空内容字段和 `error`；缺失服务地址、模型或可解析凭据时错误码为 `VISION_BRIDGE_NOT_CONFIGURED`。错误保留原始名称、消息、状态、原因及其他属性，仅移除凭据。图片内容和密钥不写入日志或设置。
- 一次超时预算覆盖配置读取、凭据解析、请求和响应正文，超时返回 `VISION_BRIDGE_TIMEOUT`，主动取消返回 `VISION_BRIDGE_CANCELLED`。已取得凭据时保留脱敏取消原因；此前取消不读取密钥，也不转发无法核对的原始原因。即使注入的 `fetchImpl` 忽略 `signal`，调用也会结束；结束时清除定时器和监听器，不重试。
- `maxResponseBytes` 默认 2 MiB，按实际读取字节计量，超限报 `VISION_BRIDGE_RESPONSE_TOO_LARGE`。HTTP 401/403、429、其他失败分别报 `VISION_BRIDGE_AUTH_FAILED`、`VISION_BRIDGE_RATE_LIMITED`、`VISION_BRIDGE_PROVIDER_FAILED`；网络错误保留上游代码，无代码时报 `VISION_BRIDGE_NETWORK_FAILED`。无效 JSON 或结构报 `VISION_BRIDGE_RESPONSE_INVALID`。

## 三种服务协议

`provider` 可为 `openai-compatible`、`gemini`、`anthropic`。`endpoint` 必须是无内嵌凭据、查询串和片段的 HTTP(S) 地址：

- OpenAI 兼容地址接受基础路径或完整 `/chat/completions` 路径，使用 Bearer 请求头。
- Gemini 地址接受 API 基础路径或与配置模型一致的 `/models/<model>:generateContent` 路径，使用 `x-goog-api-key` 请求头。
- Anthropic 地址接受基础路径或完整 `/messages` 路径，使用 `x-api-key` 请求头和 `anthropic-version: 2023-06-01`。

```js
import { createVisionBridgeSettings, createVisionBridgeService } from './index.mjs';

const settings = createVisionBridgeSettings({ dataRoot, credentialReference });
await settings.save({ enabled: true, provider: 'openai-compatible',
  endpoint: 'https://vision.example/v1', model: 'vision-model',
  credentialReference: 'vision:primary' });
const visionBridge = createVisionBridgeService({ settings, credentialReference, fetchImpl });
const result = await visionBridge.analyzeImage({ bytes, mimeType: 'image/png',
  purpose: 'workshop-ui-audit', prompt: '指出影响操作的遮挡与不可读文字。', signal });
```

## 来源与验证

参考/复用自：Liyuan：`server/mcp/vision-server.mjs`（许可 PolyForm-Noncommercial-1.0.0），仅参考给纯文本模型提供独立识图服务的机制；本包独立实现，未复制其代码。设置接口参考本工程 `packages/translation-plugin/settings.mjs`，运行时仅依赖 Node 内置模块与注入对象。

执行 `node --test tests/vision-bridge-plugin/vision-bridge.test.mjs` 验证三种协议、输入校验、策略、凭据持久化和取消生命周期；此测试使用 Mock，不代表真实模型识图质量。
