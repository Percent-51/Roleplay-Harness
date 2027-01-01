# 朋友内测 r18 后端修复契约

本轮完成以下七项后端修复，回归入口为 `tests/desktop-product/friend-beta-r18-backend-fixes.test.mjs`。

- AT 自动人物名录只登记明确公开的身份、外表与印象，不把完整角色底档作为玩家可见原文。复用统一记忆的 `sanitizePublicPersonRecord`。
- 媒体与外置世界书使用线性 Base64 校验。媒体解码字节数必须与附件声明一致，图片 MIME 必须与 PNG/JPEG/WebP/GIF 魔数一致；外置世界书保留原有 `{ id, base64 }` 输入契约。
- 已确认安全的七个业务错误代码透传原中文原因；响应不增加堆栈、路径或内部错误对象。
- ST 协议标签允许 `<` 后空白；正文包裹标签脱壳，思考与变量更新块隐藏，保留既有普通 HTML 与作者正则消费顺序。
- AT 多人代词问答优先采用最近一轮明确唯一的人物；已有多轮剧情且不是查卡问答时，可交还场景管线。无上下文或明确多个姓名的歧义仍报 `ACTOR_TARGET_AMBIGUOUS`。
- 合法公开域名 DNS 返回 `198.18.0.0/15` 时允许代理 TUN Fake-IP；字面 IP 与其他内网、回环、链路本地地址仍拒绝，所有 DNS 地址均须满足此边界。
- LW 升维首楼不足 20 字时，依次选原卡备选开场、开局世界书、场景、描述中的真实正文，最后使用模板。HUD 通过账本字段映射显示原中文标签。

参考/复用自：本项目 `packages/memory-service/v2/people-roster.mjs`、`packages/media-plugins/openai-compatible.mjs`、`packages/compatibility/play-display-regex.mjs`、`packages/cooperative-rp-runtime/work-package/index.mjs`（沿项目 AGPL-3.0）；修复理由：修正现有边界实现，不新增第三方实现。
