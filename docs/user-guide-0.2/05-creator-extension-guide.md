# 创作者扩展：自定义 UI、群聊包与开放运行系统

制作自定义 UI 从 `inline_card / hud / panel_stage` 声明开始；制作多房间群聊扩展包用 `social-chat-pack/v1`；新增运行系统先接原生身份和状态接口，再研究开放扩展插槽。

## 统一作品卡头与 PNG / JSON / CHARX / ZIP 封装

当前可从 SillyTavern（ST）或 Agent-Tavern（AT 增强 Beta）开始制作，Living-World（活世界）只开放指定作品的技术预览。常规作品用 PNG / JSON，保留相同的卡数据、载体版本和运行系统标识头；重素材作品用 `.charx/.zip`，随包带卡数据与资源清单。由目标系统导出器写卡头，不另造字段名，也不把界面名称当作程序字段值。

统一载体只统一封装和识别，不抹平各系统的机制。SillyTavern 保留传统卡结构；Agent-Tavern 使用自己的角色、剧本、大纲与状态声明；活世界预览使用自己的作品和存档，不接收普通角色卡来替换预览作品。导入入口必须支持对应封装与系统声明；当前通用文件入口接受 PNG、JSON、CHARX，不把任意 ZIP 目录当作品卡。

## HTTPS 媒体资源与外链脚本安全分级

`https://` 纯媒体外链用于图片、音频、视频，交给受控资源入口检查类型；希望离线可用时，把有权分享的资源收进重素材包。不要在地址查询参数、卡头或资源清单里写凭据。

远程 script、动态网络请求和模型调用不属于媒体兼容：默认拦截，经适配与逐卡授权后才可使用已接入的能力通道。批准范围绑定卡版本，媒体地址变化不能绕过审核；撤销立即阻止后续请求并中止可取消的在途操作。先写静态 HTML/CSS 与变量绑定，再申请确实需要的脚本能力。

## 自定义 UI：先做静态内容，再接公开状态

- `inline_card`：消息或内容中的独立卡片。
- `hud`：可展开、收起的辅助信息。
- `panel_stage`：独立舞台面板，宿主支持原生全屏与关闭操作。

一条可静态映射的声明如下，可放进卡片 `data.extensions.custom_ui` 数组：

```json
{
  "id": "travel-hud",
  "kind": "hud",
  "title": "旅程状态",
  "html": "<section><strong>当前位置</strong><p>{{location}}</p></section>",
  "css": "section{padding:12px;font:16px/1.5 system-ui}p{overflow-wrap:anywhere}",
  "height": 180,
  "actions": []
}
```

映射器为文本变量生成只读绑定，并提供初始值或破折号。宿主登记输出声明，将当前公开字段投影给 `RPH_UI` 状态订阅后，内容才能实时更新；声明本身不会让正文变量自动写入账本。

作者脚本、动作引用、外部资源和不安全标签会进入适配事项。先完成逐卡能力审核，不在 HTML 里嵌认证信息或父页面访问逻辑。正文显示正则与提示词正则应分开；流式显示传完整累计文本，让显示管线暂存半截内部标签。CSS 随内容进入隔离沙箱，不插入宿主全局样式。

## 群聊扩展包（social-chat-pack/v1）：用成员与可见范围防串戏

除现役三大引擎外，仓内也保留多房间群聊扩展包协议（实验/扩展用途，当前主界面不作为默认主引擎展示）。最小群聊包示例，`schemaVersion` 必须为 `social-chat-pack/v1`：

```json
{
  "schemaVersion": "social-chat-pack/v1",
  "id": "campus-demo",
  "title": "午后社团群",
  "worldSummary": "社团成员准备周末展览。",
  "player": { "id": "player", "name": "新成员" },
  "characters": [
    { "id": "lin", "name": "林舟", "bio": "负责布展", "persona": "耐心务实", "speechStyle": "短句，先确认细节" }
  ],
  "rooms": [
    { "id": "club", "name": "展览筹备群", "kind": "group", "memberIds": ["player", "lin"] }
  ],
  "initialMessages": []
}
```

房间类型为 `group / dm / feed`；私聊 `dm` 必须有两位成员，规范化器会补齐玩家与角色的缺省私聊。成员 ID 必须存在，初始消息的发送者要属于对应房间。写私密设定时显式指定可见人物，不把全量聊天、其他房间秘密或上帝视角数据送给普通人物。

用独立作品和会话测试群聊包，检查群消息、私聊与撤回后的不同读者视角，再连接模型端口；包能解析不代表多轮玩法已验证。

## 开放运行系统与插件研究入口

三大内置引擎之外仍保留开放扩展插槽。研究新系统时，从仓库公开契约入口 `packages/runtime-adapters/`、`packages/agent-tavern-runtime/`、`packages/cooperative-rp-runtime/`、`packages/social-chat-runtime/pack.mjs` 和 `packages/client/runtime-shell/custom-ui/` 了解身份、状态、动作与表面协议；它们是开发入口，不是玩家设置里的任意脚本加载按钮。

新适配器应保留自己的作品、会话、分支身份，明确打开、读取、提交、取消、关闭及导出路径。插件只能消费受权公开状态和已声明动作；是否随包启用由装配决定。先在独立测试中验证权限、持久化与关闭恢复，再提供可用入口，不要求玩家改系统文件来绕过授权。

相关：[引擎选择](02-runtimes-overview.md) · [工坊草稿许可](03-import-and-workshop-agents.md) · [UI 授权与备份](04-memory-ui-and-backup.md)
