<p align="center">
  <img src="docs/brand/home/rph.png" width="410" alt="RPH · 小堡沿着海岸，走向远处的城堡">
</p>

<h1 align="center">Roleplay Harness</h1>

<p align="center"><strong>为长期互动世界而做的开源 Agent Harness</strong></p>
<p align="center">
  <a href="https://github.com/Percent-51/Roleplay-Harness/releases">下载与版本</a> ·
  <a href="#运行一个离线示例">跑一个示例</a> ·
  <a href="docs/user-guide-0.2/01-quickstart.md">客户端入门</a> ·
  <a href="docs/public/CONTRIBUTING.md">加入开发</a> ·
  <a href="docs/public/CONTRIBUTING.md#合作与投资">合作与投资</a> ·
  <a href="#支持-rph">赞助</a>
</p>

**当 AI 能自己查资料、做决定，下一步就是让它在一个持续变化的世界里行动。**

在 Roleplay Harness（RPH）里，作者可以写下世界的规则，把接下来怎么办留给 Agent。主笔遇到疑点可以自己翻书，人物能根据各自的经历决定是否赴约。引擎负责区分谁知道什么、哪件事真的发生了，以及哪些变化要留在这份存档里。

我们把角色扮演作为检验这套架构的地方。一次精彩的回答很快就能看见；一个选择的分量，往往要等你离开、回来，甚至换一条分支再走一遍，才能看清。

RPH 在 **Windows 和 Android** 本地运行，把[引擎 DIY](#引擎-diy)、[创作工坊](docs/user-guide-0.2/03-import-and-workshop-agents.md)和[插件开发](docs/plugin-development-guide.md)放在一起。当前公开的是[双端源码](https://github.com/Percent-51/Roleplay-Harness/releases/tag/v0.1.1)。自行构建：[Windows](tools/public-source-export/README.md#在其他开发机构建) · [Android](packages/mobile-android/full-app/README.md#构建-apk)。

## 一句“好”，引擎怎么接？

> 店主：明天原定九点在东门见。要不改到五点，南门？
>
> 玩家：好。

这句话很短，却能把长上下文、人物视角和状态更新三个问题一起摆上桌。

| 要解决的问题 | RPH 怎样处理 | 看实现 |
| --- | --- | --- |
| AI 要查什么？ | 在 AT 里，主笔可以主动查世界书、翻历史。工具把找到的原文交回当前对话，主笔接着写。 | [工具调用与续写](packages/agent-tavern-runtime/engine.mjs) |
| 这声“好”指哪次提议？ | AT 结算在条件满足时能拿到本次采用稿确实读过的上一答。旧提议用来解释当下的回答，不会因此再执行一遍。 | [上下文与结算](packages/agent-tavern-runtime/LONG_SESSION.md) |
| 没在场的人怎么办？ | 在活世界里，人物按自己亲历或后来听说的内容行动。听到改约、愿意赴约、来得及赶到，是三件不同的事。 | [人物经历](packages/cooperative-rp-runtime/lwn/preview.md) · [日程与路程](packages/cooperative-rp-runtime/lwn/calendar.md) |

我们用真实模型连续游玩，也做只改变一个条件的对照实验：同样一句话，只换掉收件人、上一份提议，或最后采用的回复。这样才能分清，差异出在模型的判断、它拿到的材料，还是程序保存的结果。

**想一起做下去？** 我们正在寻找核心开发者、模型与内容合作团队，也欢迎看好这个方向的投资人。[看看可以一起验证什么，以及我们愿意分享哪些研发积累 →](docs/public/CONTRIBUTING.md#合作与投资)

## 三种引擎，三种出发点

**SillyTavern · 从熟悉的作品开始**

导入 PNG、JSON 或 CHARX，体验作者写下的人设、世界书、开场和卡内交互。遇到复杂作品，可以按卡管理脚本和界面权限。[了解导入与兼容](docs/user-guide-0.2/04-memory-ui-and-backup.md)

**Agent-Tavern · 让主笔自己查资料（Beta）**

在同一张卡上另开一个 AT 版本，保留原来的 ST 存档。试着追问一盏旧灯的来历，或者隔了很久再谈起当初的约定。主笔可以调用工具查阅线索，结合眼前的情境接着写。[阅读引擎设计](docs/agent-tavern-architecture.md)

**Living-World · 人物也有自己的生活（技术预览）**

人物有各自的见闻、打算和行动时间。你离开以后，有人可能照计划赴约，有人也可能改主意。我们正在探索如何让一个世界在玩家视线之外继续变化。可以从示范作品《末日边缘》的不同开场进入，体验同一个世界里的不同处境。[选择开场](docs/user-guide-0.2/02-runtimes-overview.md)

## 引擎 DIY

喜欢亲手编排提示词，还是想让主笔遇到疑问时自己去查？不同作品可以有不同的答案。

| 想调什么 | 可以从哪里下手 |
| --- | --- |
| 原作的叙事节奏 | 在 ST 里编排角色资料、示例对话、历史与世界书的顺序，调整采样参数和上下文预算。 |
| 长局里的记忆与写法 | 在 AT 里调整历史检索、记忆压缩、主笔文风，以及哪些决定要留给玩家。 |
| 不同模型怎样配合 | 在 AT 里为主笔、状态结算、行动建议和摘要分别选模型，也可以沿用已有配置。 |

[查看引擎指南](docs/user-guide-0.2/02-runtimes-overview.md) · [Windows 客户端源码](packages/client/v17-desktop-ui/) · [Android 客户端源码](packages/client/v27-mobile-ui/)

## 创作工坊：和 Agent 一起把想法做成作品

<img align="right" width="108" src="docs/brand/home/xiaobao.png" alt="正在记笔记的小堡，RPH 的实习档案管理员">

> “把末班渡船从六点提前到五点。保留船工的性格和原来的开场，先让我看看要改哪几处。”

用**通用助手**讨论构思、选择引擎、整理创作简报。打开具体作品后，**作品 Agent** 可以读稿、查阅只读参考卡，提出针对具体字段的修改。你可以逐次确认、分级确认，或允许它自动写入工作稿。

拿自己写的 ST 卡试一次：在桌面工坊把主开场白里告示的时间从 **18:00** 改为 **17:00**，点「保存开场白」再「试玩草稿」。确认新告示后，采用时选「另建传统卡作品」。用新作开局看五点的告示，回到原档，六点的告示还在。至于五点半赶到的玩家能不能上船，留给你设计的规则和人物去回应。

改编长文时，还可以选取有权使用的原文，逐段审阅提取的人物与事实，再确认哪些内容进入 ST 或 AT 工作稿。[从导入到试玩](docs/user-guide-0.2/03-import-and-workshop-agents.md)

## 插件：为作品接入新的能力

- **阅读与氛围**　[分段翻译](packages/translation-plugin/)保留原文对照；[场景配乐与音效](packages/audio-scene-plugin/)可以按需点播；[剧情配图](packages/media-plugins/)把选中的场景画出来。
- **资料与理解**　[识图辅助](packages/vision-bridge-plugin/)可以把图片转述给文本模型；[联网研究](packages/web-research-plugin/)按授权查找资料。
- **调试与扩展**　通过[用量与上下文洞察](packages/context-insight-plugin/)了解模型用量。想做自己的工具，可以从[本地插件开发指南](docs/plugin-development-guide.md)里的消息整理示例开始，声明插件需要的权限。

RPH 软件免费。在线模型和部分插件需要另行配置，可能把所需内容发送到你选择的服务商并产生费用。启用前请核对权限和服务商计费规则。

## 运行一个离线示例

想先看看主笔怎样接到工具查回的资料？从[旧灯示例](tests/agent-tavern-runtime/engine.test.mjs#L66-L88)开始。无需安装客户端或配置模型密钥。

建议使用 Node.js 24.20.0。确保系统临时目录可写，在源码根目录运行：

```sh
node tools/self-check.mjs
```

看到七组全部 `PASS`，就跑完了[随源码提供的离线测试](tools/public-source-export/README.md#offline-tests)。只需可写的系统临时目录，无需 Git、安装依赖或配置模型。自检不会启动客户端。根目录的 `npm test` 面向完整开发仓。

<details>
<summary><strong>沿着代码读一遍：这盏灯是谁留下的？</strong></summary>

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

### 再挑一个你关心的问题

- **迁入一段聊天，切换末条回复的候选稿时，数值跟着哪一稿走？** 看 [ST 聊天迁移](packages/compatibility/external-chat-migration/CONTRACT.md)中的“末楼换稿”。能恢复当前数值，不一定能从那一稿另开分支。
- **店主说改到西窗，玩家只回了一个“好”，结算怎么理解？** 看 [AT 如何把上句交给结算](packages/agent-tavern-runtime/LONG_SESSION.md)，搜索 `previousReplyContext`。上句能帮助理解这个“好”，但不能单独证明已成交，也不能再扣一次钱。
- **两个人约好分头去公园，为什么一个人还没到？** 看 [活世界的赴约时间](packages/cooperative-rp-runtime/lwn/calendar.md#明早是哪一天)。甲在 07:40 还亲眼看见排练厅熄灯，路上要走 15 分钟。到 07:55，他才有机会到达。乙没看见灯熄灭，得按自己的经历算。
- **想找回旧开场，又想保住刚改好的世界书，怎么办？** 看 [工坊里程碑](packages/dsh-harness/CONTRACT.md#工坊里程碑续做与写入期体检)里的 `greetings`。在支持局部恢复的普通 ST 工作稿里，手机端选「只恢复开场白」并确认，主开场、备选和对应标题一起恢复，世界书留在当前版本。桌面端目前只提供整稿回滚。

</details>

## 哪个细节让你觉得和原作不一样？

[提交反馈](docs/public/feedback.md)。比如：“点了建议再取消，输入框里却多了一句话。”这样的描述就很有用。请告诉我们设备、软件版本、所用引擎、操作前后的变化，以及重新打开后能否继续。

客户端的[「反馈与建议」](docs/user-guide-0.2/01-quickstart.md#想找说明或反馈问题)可以整理反馈。生成本地反馈包不会自动发送。分享前请检查文字、日志、图片和图片元数据，移除密钥、身份信息与私人内容。无需公开整张卡或完整存档。

## 和我们一起做 RPH

<img align="right" width="116" src="docs/brand/home/xiaobao-milk-tea.png" alt="小堡捧着奶茶，欢迎你加入 RPH">

**我们会坚持让 RPH 免费、开源。** 我们希望玩家能自由选择怎么玩，作者能创造今天还没有的玩法，开发者也能把自己的想法带进这个生态，供更多人使用和改进。

- **[加入核心开发](docs/public/CONTRIBUTING.md#加入核心开发)**：从一次查阅、一次改约，或者一个小插件开始，和我们一起把方法做成可以复用的工具。
- **[技术合作与投资](docs/public/CONTRIBUTING.md#合作与投资)**：我们愿与深入共建的伙伴分享可交流的架构设计、模型实验、兼容性研究与长期游玩记录。

## 支持 RPH

欢迎通过支付宝或微信自愿赞助模型实验、研发和基础设施。点击收款码可查看原图。赞助由项目发起人接收，不涉及股权或投资回报。

<p align="center">
  <a href="docs/public/support/alipay.jpg"><img width="196" src="docs/public/support/alipay.jpg" alt="支付宝自愿赞助"></a>
  &nbsp;&nbsp;
  <a href="docs/public/support/wechat.png"><img width="208" src="docs/public/support/wechat.png" alt="微信支付自愿赞助"></a>
</p>

[写在第一次开源之前](docs/public/first-letter.md) · [认识小堡和 RPH 标识](docs/brand/README.md)

## 许可与致谢

项目源码请参阅 [GNU AGPL v3](LICENSE)；第三方组件请查阅[第三方许可与本项目使用边界](docs/third-party-licenses.md)及各模块随附的许可和声明。角色卡、插画、音频等作品请按各自授权使用。

感谢 [DeepSeek Harness](packages/agent-tavern-runtime/dsh-runtime/NOTICE.md)、[SillyTavern](packages/runtime-adapters/sillytavern/NOTICE.md)、[dsh-tavern](packages/agent-tavern-runtime/vendor/NOTICE.md)、[CicaTavern](packages/compatibility/st-compat/vendor/cica-injections/NOTICE.md) 等项目的作者与贡献者。点击项目名可查看相关模块的来源和使用说明。
