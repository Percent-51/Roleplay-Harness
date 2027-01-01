# Roleplay Harness（RPH）

RPH 是一款在本地运行的 AI 角色扮演与创作平台。我们从熟悉的酒馆角色卡做起，想让作者写下的规矩派上用场，也给玩家留出选项之外的路。

- **第一次读源码？** 从[一盏旧灯的例子](tests/agent-tavern-runtime/engine.test.mjs#L66-L88)开始。打开文件就能读，不需要安装客户端或配置模型。
- **已经有客户端？** 跟着[第一次开玩](docs/user-guide-0.2/01-quickstart.md)导入一张熟悉的卡，先看开场，想接着聊时再配主模型。

**发布计划**：2027 年 1 月 1 日的 v0.1.1 是源码预览，1 月 3 日计划向社区介绍 v0.1.3。本次提供 [Windows 客户端源码](packages/client/v17-desktop-ui/)和 [Android 客户端源码](packages/client/v27-mobile-ui/)，另见 [Windows 构建说明](tools/public-source-export/README.md#在其他开发机构建)和 [Android 构建说明](packages/mobile-android/full-app/README.md#构建-apk)。安装包另行发布。源码里的包版本 `0.2.0`、接口 `rph-0.2` 和指南目录 `user-guide-0.2` 沿用内部版本号。

[写在第一次开源之前](docs/public/first-letter.md) · [参与共建](docs/public/CONTRIBUTING.md) · [反馈模板](docs/public/feedback.md) · [品牌标识](docs/brand/README.md)

## 在本机试一试

建议使用 Node.js 24.20.0。确保系统临时目录可写，在源码根目录运行：

```sh
node tools/self-check.mjs
```

看到七组全部 `PASS`，就跑完了[随源码提供的离线测试](tools/public-source-export/README.md#offline-tests)。只需可写的系统临时目录，无需 Git、安装依赖或配置模型。自检不会启动客户端。根目录的 `npm test` 面向完整开发仓。

## 读源码：这盏灯是谁留下的？

玩家只说：“我问灯的来历。”作者却早在世界书里写下了答案：“灯由前任守灯人留下。”

在 Agent-Tavern（AT）里，我们希望 AI 遇到这样的问题时，能自己去翻书。你可以先看其中一步：**查到的那一页，怎么交到负责写下一段故事的主笔手里？**

1. 在[旧灯测试](tests/agent-tavern-runtime/engine.test.mjs#L66-L88)里，对照 `first` 和 `continued`。两次玩家输入相同，第二次多了一份预先写好的查阅结果 `currentToolResults`。
2. 看末尾的断言：原来的消息保持不变，后面追加了工具调用和对应的返回内容。想继续追踪，打开[主笔请求的实现](packages/agent-tavern-runtime/engine.mjs)，查找 `buildWriterRequest` 和 `liveToolMessages`。

这个例子检查的是查阅结果怎样进入下一次请求。它没有让在线模型自行找书或续写剧情。

若只想验证旧灯这个例子，在源码根目录新开一个 PowerShell 窗口运行：

```powershell
$env:RPH_TEST_OUTPUT = Join-Path ([IO.Path]::GetTempPath()) ("rph-lamp-" + [guid]::NewGuid())
node --no-global-search-paths --test --test-isolation=none --test-name-pattern="^AT 工具查阅续轮" tests/agent-tavern-runtime/engine.test.mjs
```

看到「AT 工具查阅续轮」和 `pass 1`，就跑通了这个例子。示例存档保存在临时目录。

## 再挑一个你关心的问题

- **迁入一段聊天，切换末条回复的候选稿时，数值跟着哪一稿走？** 看 [ST 聊天迁移](packages/compatibility/external-chat-migration/CONTRACT.md)中的“末楼换稿”。能恢复当前数值，不一定能从那一稿另开分支。
- **店主说改到西窗，玩家只回了一个“好”，结算怎么理解？** 看 [AT 如何把上句交给结算](packages/agent-tavern-runtime/LONG_SESSION.md)，搜索 `previousReplyContext`。上句能帮助理解这个“好”，但不能单独证明已成交，也不能再扣一次钱。
- **两个人约好分头去公园，为什么一个人还没到？** 看 [活世界的赴约时间](packages/cooperative-rp-runtime/lwn/calendar.md#明早是哪一天)。甲在 07:40 还亲眼看见排练厅熄灯，路上要走 15 分钟。到 07:55，他才有机会到达。乙没看见灯熄灭，得按自己的经历算。
- **想找回旧开场，又想保住刚改好的世界书，怎么办？** 看 [工坊里程碑](packages/dsh-harness/CONTRACT.md#工坊里程碑续做与写入期体检)里的 `greetings`。在支持局部恢复的普通 ST 工作稿里，手机端选「只恢复开场白」并确认，主开场、备选和对应标题一起恢复，世界书留在当前版本。桌面端目前只提供整稿回滚。

## 已有客户端：从一张熟悉的卡开始

第一次玩传统角色卡，建议先用 SillyTavern（ST）看原作开场。留意作者设计的按钮：有的只填草稿，有的会直接发送或改变状态。想自己改措辞时，先看清按钮说明。

| 你想做什么 | 从这里开始 |
| --- | --- |
| 配好主模型、导入第一张卡，或确认上次消息有没有发出 | [第一次开玩：配一个主模型，导入一张卡](docs/user-guide-0.2/01-quickstart.md) |
| 保留 ST 原档，另试 AT 增强 Beta，或了解活世界技术预览 | [三大引擎与运行系统怎么选](docs/user-guide-0.2/02-runtimes-overview.md) |
| 导入 PNG、JSON 或 CHARX，先看工坊建议再决定怎么改 | [开放角色卡导入与工坊草稿](docs/user-guide-0.2/03-import-and-workshop-agents.md) |
| 查世界书、排查卡内按钮、备份或恢复进度 | [记忆、UI 权限与备份](docs/user-guide-0.2/04-memory-ui-and-backup.md) |
| 给作品做状态栏，研究群聊包或接入新的运行系统 | [创作者扩展：自定义 UI、群聊包与开放运行系统](docs/user-guide-0.2/05-creator-extension-guide.md) |

**费用与隐私**　RPH 软件免费。使用在线模型时，请求所需的对话和设定会发给你选择的服务商。一轮可能调用多次模型，能力探测、后台生成和状态补算也可能计费。请核对服务商账单，只在专用输入框填写密钥。发送结果不明时，先回到原档核对进度，别急着重发。

## 哪个细节让你觉得和原作不一样？

比如：“点了建议再取消，输入框里却多了一句话。”这样的描述就很有用。请告诉我们设备、软件版本、所用引擎、操作前后的变化，以及重新打开后能否继续。

客户端的[「反馈与建议」](docs/user-guide-0.2/01-quickstart.md#想找说明或反馈问题)可以整理反馈。生成本地反馈包不会自动发送。分享前请检查文字、日志、图片和图片元数据，移除密钥、身份信息与私人内容。无需公开整张卡或完整存档。

## 承诺、许可与致谢

**永远开源、永远公益、永久免费、永久非商用。**

“永久非商用”是项目方对自身运营方式的承诺，不限制他人依适用许可证享有的商业使用权。项目源码请参阅 [GNU AGPL v3](LICENSE)；第三方组件请查阅[第三方许可与本项目使用边界](docs/third-party-licenses.md)及各模块随附的许可和声明。角色卡、插画、音频等作品请按各自授权使用。

感谢 [DeepSeek Harness](packages/agent-tavern-runtime/dsh-runtime/NOTICE.md)、[SillyTavern](packages/runtime-adapters/sillytavern/NOTICE.md)、[dsh-tavern](packages/agent-tavern-runtime/vendor/NOTICE.md)、[CicaTavern](packages/compatibility/st-compat/vendor/cica-injections/NOTICE.md) 等项目的作者与贡献者。点击项目名可查看相关模块的来源和使用说明。
