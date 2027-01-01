# 第三方许可与本项目使用边界

## Windows 与 Android 公开候选的许可索引

下文以书名号标出的开发记录用于说明采用依据，未随源码预览分发。项目引用的版权声明、许可原文和修改说明按各节所列位置查阅。

以本包 `release-02.json` 的文件库存为准。Windows 的程序根是 `Start-02.cmd` 或 `RoleplayHarness02.exe` 所在目录，产品根在其下的 `resources/app/product/`。Android 的产品根在 APK 的 `assets/payload/`。除原生壳另标位置外，表中路径相对产品根。请将本索引与原许可、版权和修改声明一并保留。

| 发行供件 | 许可与查阅位置 |
|---|---|
| 公开 ST 1.19.0 固定层 `st-public-agpl@1` | SillyTavern contributors，AGPL-3.0。`resources/text-runtime-fixed/sillytavern/public-agpl-v1/licenses/SillyTavern-AGPL-3.0.txt`；同目录上一级的 `manifest.json` 列明修改后的供件。 |
| 本产品、双端客户端 | 产品根 `LICENSE` 为 AGPL 正文；浏览器编译输入使用的 entities 4.5.0、Acorn、YAML、Showdown 和 STscript 解析器等组件按原路径随包保留通知，详见下表及 `assets/rph-0.2/client.dependencies-LICENSE.txt`。许可正文不代替该版本的对应源码及构建材料。 |
| AT 与协作运行底座的依赖 | 逐包版本、许可和通知路径见 `release-02.json` 的 `dependencySupply.packages`；内置作品的素材与第三方库保留各自通知。 |
| Windows 原生壳 | 程序根的 `LICENSE` 是 Electron 贡献者与 GitHub 的 MIT 许可；`LICENSES.chromium.html` 列出 Chromium 依赖及其许可；`resources/app/runtime/node/LICENSE` 是独立 Node.js 宿主及所附依赖的许可。安装和便携两种成品均须分别包含以上三份非空文件，产品根的 AGPL 正文不能替代其中任何一份。 |
| Android 原生壳 | APK 内 `assets/licenses/NOTICE.md`、同目录的 `termux-lock.json` 与各组件许可，源码位置为 `packages/mobile-android/full-app/vendor/`。Node 附带的 ICU 与单独供应的 ICU 79.1 分开登记。 |

Android ARM64 候选从两套精确锁按目标系统选择依赖，不装入 Windows 原生插件。仅 Windows 使用 JSONL 的 Win32 文件锁路径；Android 不提供旧版活世界的独立 JSONL 会话。新版校园与 AT 使用各自的正式存储。

以下按来源记录采用、行为参考、开发测试和历史版本的边界。仅作对照的项目、旧档依赖名称及已排除的历史维护层不属于公开候选供件；下文相对源码链接供查阅对应源码时定位。项目运营政策不改变各组件的法定许可。

## 2026-12-16 剧场演出与 .dshcard 静态导入

`packages/stage-theater/` 独立实现 `.dshcard` 读取、素材包投影和逐拍演出。格式参考 flizzywine 与 contributors 的 [dsh-tavern 3.5.0（9d035033）](https://github.com/flizzywine/dsh-tavern/tree/9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0)，GNU AGPL-3.0；参考位置为 `examples/dafeiyu-card/`、`tavern-plugin/lib/domain/{card-archive,asset-packs,zip-entries}.js` 及 `tavern-plugin/packages/dsh-asset-library/src/{asset-packs,shared}`。为离线只读转换，不安装上游插件或调用外部转码器。实现代码随本项目按 AGPL-3.0 提供，未随附上游作品或素材。

代码许可不覆盖作品正文、立绘、场景和音频。导入时保留各包及单项素材的作者、许可、来源和修改说明；再分发时按各自 credits 核对署名、非商业及相同方式共享等条件，缺失署名不代表可自由使用。

## 2026-12-12 上游增量对齐

DeepSeek Harness `da0d9842`、`741a7ae1`（Copyright (c) 2026 DeepSeek，MIT）的失败分类、重试、子代理简要诊断与协作取消做了本地适配，保留 `packages/dsh-harness/LICENSE` 和 `NOTICE.md`。flizzywine 与 dsh-tavern contributors `f9942fb`、`843fa2eb`（AGPL-3.0）的结算顺序、世界书、写作准备、剧情罗盘与存储，以及 ElecKoi contributors `75b73a8`、`530db826`（AGPL-3.0-or-later）的主会话、角色发言交付和创作预览，仅用于本轮行为对照；不复制其发行包。ElecKoi `NOTICE` 中鲸鱼娘形象、图标及衍生素材单列 CC BY-NC-SA 4.0，不引入。具体采用位置与决策见《上游增量对照》。

## 2026-12-11 工坊设计树前沿拷问交互法（grilling / grill-me）

`packages/agent-skills/card-authoring/references/grilling.md` 与 `SKILL.md` 中的设计树前沿访谈法（Design Tree + Frontier 分轮打包、推荐答案降负、“查事实归 AI / 做决定归用户”与前沿清空确认门）参考借鉴自 Matt Pocock 开源仓库 `mattpocock/skills`（固定核对提交 `fcf0071` 与 `1fffdf0`，文件 `skills/productivity/grilling/SKILL.md`、`skills/productivity/grill-me/SKILL.md`、`skills/engineering/grill-with-docs/SKILL.md`，许可 **MIT License**）。本仓库未直接照搬原文件，而是结合 ST / AT / Living-World 角色卡创作场景原创改写并增加三档树深与魔鬼玩家压测机制，自有中文分册沿项目 AGPL-3.0，保留原作者与 MIT 来源署名。

## 2026-12-09 安卓无衬线中文字体

`packages/mobile-android/full-app/assets/fonts/` 供应 Noto Sans SC 的 Regular、Medium、Bold 与 `rph-sans-sc-subset.woff2` 常用字子集，来源 Google Fonts / Noto 的开源字体，许可 **SIL Open Font License 1.1**，版权为 Adobe（2014–2021）及随字体附带的权利人声明。完整原文保存在 `packages/mobile-android/full-app/vendor/LICENSE.NotoSansSC`，构建器将其作为 APK `assets/licenses/LICENSE.NotoSansSC` 供应；字体直接打入 APK `assets/fonts/`。子集含 3,805 个中文汉字及 ASCII、中文标点与界面用字，单文件 571,492 字节，四个字重资源合计 2,235,524 字节；使用 fontTools 裁剪与 WOFF2 压缩，不使用闭源系统字体。分发须保留版权与 OFL 原文，不单独出售字体，不把本项目许可覆盖字体许可。

## 2026-12-03 游玩 Skill 加载链

`packages/agent-skills/catalog.mjs` 与 `packages/agent-tavern-runtime/play-skill-tools.mjs` 改造 dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 `tavern-plugin/lib/tools/skills.js:modelSkill/registerSkillTools`、`domain/play-skill-context.js:catalogFor`，作者 flizzywine 与 contributors，AGPL-3.0：复用短目录、宿主角色筛选和 load/read_reference 契约，接入本仓已有工具循环；不采用固定轮数或窗口比例。完整原 LICENSE 与署名修改说明位于 `packages/agent-tavern-runtime/vendor/LICENSE.upstream`、`NOTICE.md`，发行须一并提供对应源码、构建材料和网络交互源码入口。四项游玩 Skill 内容由本项目新编，行为契约见 《游玩 Skill 加载链》。

## AT 主笔写作纪律（2026-12-03）

`packages/agent-tavern-runtime/engine.mjs` 的五条主笔 system 约束参考并改写自 flizzywine 与 dsh-tavern contributors 的 `tavern-plugin/prompts/story.md`（第2–3条）和 `tavern-plugin/prompts/polish.md`（节奏、人物、剧情衔接），固定提交 `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0`；玩家控制中的直接结果边界参考 Shikasar7/CicaTavern `server/prompt.mjs:buildSystemPrompt`，固定提交 `de92bb029a1b0641ccbfb554c6a7715ae685d13c`。两者原 LICENSE 均为 GNU AGPL v3，完整许可继续随 `packages/agent-tavern-runtime/vendor/LICENSE.upstream` 供应；采用处保留作者、来源和许可注释，自有改写沿项目 AGPL-3.0。Cica 本地源码 LICENSE 为 AGPL-3.0，采用依据是该固定版本，不按项目名称推断 MIT。算术纠错、亲历来源、许可期限和准备动作的具体短约束由本项目依据真实失败补充，未复制两者执行代码。行为与真实对照见 [AT 架构](agent-tavern-architecture.md) 和 仓外实测报告 `writer-discipline-20261202/REPORT.md`。

## 开场表单的静态解析（2026-12-30）

宿主读取开场表单的 HTML 原文位置、祖先节点和 CSS 声明时，用到 [display-parsers.mjs](../packages/compatibility/st-compat/vendor/display-parsers.mjs)。开发仓中的 `build-display-parsers.mjs` 从本机 work-carrier 已锁定的独立 npm 包生成这个模块。实际包含 parse5 7.1.2（MIT）、entities 4.5.0（BSD-2-Clause）、PostCSS 8.4.31（MIT）、nanoid 3.3.20（MIT）和 picocolors 1.1.1（ISC）。两端随包保留[各包版权及许可原文](../packages/compatibility/st-compat/vendor/display-parsers.LICENSE)。

## HTML5 命名实体（2026-12-02）

`packages/compatibility/st-compat/vendor/entities.mjs` 采用 Felix Böhm 的 `entities` 4.5.0（BSD-2-Clause），从本地独立 npm 包 `analysis/multi-runtime-20261115/vendor/SillyTavern-1.19.0/node_modules/entities/lib/esm/decode.js` 打包为浏览器 ESM，仅供应 `decodeHTML` 与 `decodeHTMLAttribute`。保留版权头，完整原许可位于相邻 `entities.LICENSE`；可复现构建入口为 `tests/compatibility/build-html-entities-dependency.mjs`。显示层仍由本工程净化器解析标签、过滤属性和转义文本，行为契约见 《显示实体与常驻概率诊断》。

## 生图提示词插件（2026-12-02）

`packages/local-plugins/examples/image-prompt-{photorealistic,anime,painterly}` 与新增 `image.prompt` 宿主接头参考 ElecKoi `d9b9d29f7b46e5e83f619c7b6ba969304306fe96` 的 `apps/web/src/modules/authorFrontend/model/nativeFrontendRequest.js`（ElecKoi contributors，AGPL-3.0）显式操作路由，以及 dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 `tavern-plugin/lib/domain/mods/{capabilities,runtime}.js` 和 `tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-presets.js`（flizzywine 与 dsh-tavern contributors，AGPL-3.0）的能力边界、注册画风及正反提示词分层。仅只读参考行为，未复制外部源码；三个风格脚本与宿主接头为本项目自有 AGPL-3.0 实现，继续复用既有 quickjs-wasi/QuickJS-NG（MIT）与原市场授权，不引入生图服务依赖。详细采用范围见 《生图提示词插件》。

## 外置原面板 Storage（2026-12-02）

`packages/client/runtime-shell/original-card-ui.mjs` 中的 `originalFrameStorage` 改造自 dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 `tavern-plugin/src/client/frame-storage.js:installFrameStorage`（flizzywine 与 dsh-tavern contributors，AGPL-3.0）。保留原 Storage 方法与属性语义，改为既有原面板令牌桥及按作品／卡版本／会话／分支的原子 JSON owner，不采用原大小限制或静默捕获；`sessionStorage` 仅当前 frame 存活。完整原许可继续随 `packages/agent-tavern-runtime/vendor/LICENSE.upstream` 供应，来源与采用说明见 《外置面板契约》。

## AT 原开场固定显示依赖（2026-12-02）

`packages/agent-tavern-runtime/original-ui-libraries.mjs` 按原脚本引用载入 jQuery 3.5.1 和已固定 Lodash，不从 CDN 下载可执行库。jQuery 原文件来自本仓库 SillyTavern 1.19.0 `public/lib/jquery-3.5.1.min.js`，保留 JS Foundation and other contributors 的原版权头，采用位置为 `packages/compatibility/st-compat/vendor/original-ui/jquery-3.5.1.min.js`，完整 MIT 许可为相邻 `LICENSE.jquery`；Lodash 复用已登记 `vendor/ejs-sandbox/lodash.min.js` 和 `LICENSE.lodash`。Helper/MVU 显示读取接头只读参考本仓库固定 TavernHelper 4.12.1 `src/function/variables.ts` 与既有 `st-compat/bridge/document.mjs`，不复制 Helper 源码；自有接头沿项目 AGPL-3.0，具体能力和验证见 《六张原开场依赖》。

## AT 外置世界书交付（2026-12-02）

`packages/compatibility/external-worldbooks.mjs` 只读参考 SillyTavern 1.19.0 `public/scripts/world-info.js:getCharacterLore/getSortedEntries`（SillyTavern contributors，AGPL-3.0）的显式书绑定与同池选择行为，未复制外部源码。来源声明解析、相对文件读取与条目合并为本项目独立实现，沿项目 AGPL-3.0；复用已登记的 CHARX ZIP 读取器、原卡映射器和 AT 原世界书消费者。原样本仅用于本地验证：soren-flint 宵宫卡／书与 AndreiNicu/World-Forge WorldDirector 三书沿原卡库 MIT 许可记录，不并入产品源码；完整来源和验收见 《外置世界书交付》。

## ST 原卡消息写入（2026-12-02）

`packages/compatibility/st-compat/chat-message-updates.mjs` 仅参考 SillyTavern 1.19.0 `public/script.js:syncMesToSwipe`（AGPL-3.0）和本仓库已固定 TavernHelper 4.12.1 `src/function/chat_message.ts:setChatMessages/getChatMessages`（PolyForm Noncommercial 1.0.0）的字段行为，不复制源码。消息变换、正式存档读回和 RPC 失败显示为本项目独立实现，沿项目 AGPL-3.0；复用已登记的原子 ST 保存与能力门，不增加第三方运行依赖。公开字段契约、采用理由与验收入口见 《ST 消息写入》。

## AT 四维升级质量度量（2026-12-02）

测试侧 `tests/agent-tavern-runtime/at-upgrade-quality.mjs` 复用本工程 `at-l2-oracle.mjs` 的 set／add 证据重放和原冻结逐条检查，不复用整卡 L0–L3 判级；自有统计与证据适配沿项目 AGPL-3.0。六来源检索未找到可直接采用的四维对照评估器：dsh-tavern／SillyTavern／ElecKoi（AGPL-3.0）、CicaTavern 当前本地源码（AGPL-3.0-only，历史 MIT）、Liyuan（PolyForm-NC）、NextTavern（GPL-3.0-only）；本次仅对照其评估方式，不复制其代码或新增运行依赖。检索位置、采用决定和基线见 《四维度量契约》 及其首份报告的 `SOURCE_REUSE.md`。

## 本地插件装载器（2026-12-02）

`packages/local-plugins/runtime.mjs` 复用仓内已固定的 Vercel, Inc. `quickjs-wasi` 3.6.2（MIT）与 QuickJS-NG（MIT），使用原 `index.js`、`wasi-shim.js`、`extensions.js`、`version.js` 和 `quickjs.wasm`，不修改原引擎、不启用可选扩展或模块加载。完整原许可和版权位于 `packages/compatibility/st-compat/vendor/ejs-sandbox/quickjs-wasi/LICENSE`、相邻 `LICENSE.quickjs-ng`，原包身份与来源见 `quickjs-wasi/package.json` 及 `ejs-sandbox/NOTICE.md`；插件静态资源列表包含 WASM、两份许可与包元数据，随对应源码和实际闭包一起供应。

酒馆助手（PolyForm-NC）、CicaTavern 当前 2.8.1（AGPL-3.0-only；历史 MIT）、Liyuan（PolyForm-NC）和 NextTavern（GPL-3.0-only）仅参考其脚本身份、装载、权限归属与失败隔离行为，本轮不复制其产品代码。自有清单、能力门、装载器与两个示例沿项目 AGPL-3.0，逐来源 `file:line` 和自写理由见 《插件作者指南》。

## 媒体真实 API 服务适配（2026-12-02）

仅参考 TavernHelper `src/function/slash.ts`（PolyForm Noncommercial 1.0.0）、SillyTavern 1.19.0 `src/endpoints/novelai.js` 与 `public/scripts/extensions/tts/index.js`（AGPL-3.0）、CicaTavern `server/media.mjs` 与 `server/voice/openai.mjs`（本地 LICENSE 为 AGPL-3.0-only，Shikasar7）、Liyuan `src/tts.ts` 与 `src/stage/media-stage.ts`（PolyForm Noncommercial 1.0.0，weidu12123）、NextTavern `src/core/roleplay-source-images*.ts`（GPL-3.0-only，dsh-NextTavern contributors）。本轮未复制上游代码；NovelAI 请求结构和 SiliconFlow 音色名来自服务协议的只读核对，自有接头复用本项目媒体插件、Windows 凭据和 `readSafeZip`，沿项目 AGPL-3.0。具体 file:line、选用范围与真实 API 验收见 《媒体服务接入》。

NovelAI 完整参数面继续只读参考 SillyTavern 上述图像扩展及接口（AGPL-3.0）和 CicaTavern `server/media.mjs`（AGPL-3.0-only），复用本项目服务适配、认证 RPC、原子 JSON 和附件 owner，不新增第三方运行依赖或复制代码。字段、模型费用标签、预设与复现合同见 《NovelAI 玩家参数与可复用预设》。

## AT 设定检索工具与作者必读通道（2026-12-02）

续读接头另参考上述 ElecKoi 同目录的 `tool-result-access.mjs`：溢出回执与本工具组的续读句柄由宿主拥有，执行身份保持当前生成。只读参考设计，未复制源码；AT `setting-tools.mjs` 通过当前生成内的句柄映射与现有模型窗口估算实现按页读取，不采用外部 spillStore 或固定32768字节页。来源注释保留在文件头，沿项目 AGPL-3.0。

参考 dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 `tavern-plugin/lib/tools/worldbook-files.js`、`lib/domain/worldbook-files.js`、`lib/domain/body-generation-worldbook.js`（flizzywine 与 dsh-tavern contributors，AGPL-3.0）的分页标题、命中片段和本轮工具回执供给设计；参考 ElecKoi `packages/client/features/dsh-client-roleplay/src/host/setting-library-tools.mjs`（ElecKoi contributors，AGPL-3.0）的 `required_entries` 与探索范围分离设计。未复制上游源码；本项目 `setting-injection.mjs`、`setting-tools.mjs` 复用既有 BM25、`writerLore`、原卡选择器与原生 RegExp 实现接头，沿项目 AGPL-3.0，文件头保留来源。此前已采用的 dsh token 估算继续附带 `vendor/LICENSE.upstream` 与 `NOTICE.md`；本次不引入第三方运行依赖。

## AT 作者输出协议与原面板聊天入口（2026-12-02）

参考 CicaTavern `de92bb029a1b0641ccbfb554c6a7715ae685d13c` 的 `web/compat.js` iframe 内聊天 DOM 与 `web/render.js` 原界面脚本执行顺序（Shikasar7，AGPL-3.0-only）；参考 ElecKoi `d9b9d29f7b46e5e83f619c7b6ba969304306fe96` 的 `apps/web/src/ui/messages/MessageBubble.jsx` 与 `modules/authorFrontend/model/buildRichMessageHtml.js`（ElecKoi contributors，AGPL-3.0），以及已登记 dsh-tavern 的 `tavern-plugin/packages/dsh-tavern-STcontext/lib/regex.mjs`（flizzywine 与 contributors，AGPL-3.0）的原文／显示分层。本次只读参考行为，未复制外部源码；在本项目原 iframe 路径提供当前会话原文 DOM，原卡脚本与正则继续拥有解析和绘制逻辑，自有接头沿项目 AGPL-3.0。契约及原卡块消费缺口见 《AT 作者协议》。

## AT 原卡与 dsh-tavern 效果对比（2026-12-01）

只读运行 `dsh-tavern/tavern-plugin/lib/domain/{worldbook-resource,play-world-book,foreground-worldbook,context-planner}.js` 的原卡投影与上下文函数，来源为 flizzywine/dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0`（flizzywine 与 contributors，AGPL-3.0）；参考 `packages/dsh-tavern-story-director/lib/index.js` 与 `dsh-tavern-plot-compass/prompts/plot-compass.md` 的单一当前重心与事实来源分层。ElecKoi `packages/host/runtime/src/sessionRoleplayReplyEdit.ts` 仅只读参照原会话编辑投影。未复制这些模块源码进入产品；新增 `packages/agent-tavern-runtime/turn-direction.mjs` 是本项目自有 AGPL-3.0 接头，保留来源注释，沿既有 AT 结算和 store 保存方向的原段落依据与撤销。实验入口依赖本机只读参考路径，不作为发行运行依赖；证据与有效范围见 《水世界效果对比》。

## 工坊 Agent 改卡接线（2026-12-01）

本次参考 dsh-tavern 的 `tavern-plugin/packages/dsh-tavern-character-design/lib/task.js`、`dsh-tavern-card-memory/index.js` 与 `dsh-tavern-story-director/lib/index.js`（flizzywine 与 contributors，AGPL-3.0）的工具执行和实际提交分层，未复制外部源码；ElecKoi creatorStudio guides 与 ST/助手接口仅只读参考。实现复用本项目现有字段投影、世界书/正则/模板变量编辑函数和 `createCardWorkingCopy02`；自有宿主接线沿项目 AGPL-3.0，契约见 《制作助手改卡》。

## deepseek-harness 原格式存储接入（2026-12-01）

采用 `deepseek-ai/deepseek-harness` 固定提交 `841f76d3c51966375ebed9b25512ebce4ac02079` 的 `packages/storage/storage/src/{registry,error}.ts` 与 `packages/storage/storage-json/src/atomic.ts`，权利人为 `Copyright (c) 2026 DeepSeek`，许可 MIT。采用文件、修改说明与完整原 LICENSE 位于 `packages/dsh-storage/vendor/deepseek-harness/`；registry/error 仅移除 TypeScript 类型，atomic 增加可替换文件 IO 与同步版本以保留 AT 原同步契约。

用途是 `dshStorage: on|off` 下的原格式 backend 路由和 AT/LC 原子写入；LW 仍由现有跨表事务 owner 提交。发行供应这组源码时须一并带原 MIT LICENSE 和 NOTICE；采用范围和验证合同见 《三套存储接入》。

日期：2026-12-01。状态：包含固定来源、使用边界与已采用代码的登记；发行库存由对应发布负责人核对。

## 1. 项目定调：永远开源、永远公益、永久免费、永久非商用

### Android 单卡调试接线（2026-11-30）

`packages/mobile-android/single-card/` 复用本项目已有 ST shell 宿主与会话，WebView 和文件选择器使用平台 API。Android 调试产物独立记录供件，不进入本次桌面依赖验收候选。

APK 包含实际 ST 静态源码闭包及已有 YAML（ISC）、Showdown / Acorn（MIT）、EJS（Apache-2.0）、QuickJS / QuickJS-NG（MIT）、Cica 扫描源通知（AGPL-3.0-only）等随附法律文件；对应源码路径与字节清单由构建 `source-inventory.json` 记录。原 ST 保存格式与现有权限 owner 保持不变，未启用 Helper 作者脚本。法律文本沿原来源保留，不把本地调试安装当作对外发布；全引擎 Android 壳的独立 ICU 79.1 通知见本文末。

本项目的对外措辞统一为：**永远开源、永远公益、永久免费、永久非商用**。

- **我们自有代码：AGPL-3.0。** 复用 SillyTavern、当前 CicaTavern、dsh-tavern 的对应代码时，继续遵守各来源的 AGPL 与版权声明，不以改名或改目录移除其义务。
- **酒馆助手衍生部分：沿用 PolyForm Noncommercial License 1.0.0。** 该历史维护层不纳入公开版。不得改授 AGPL，不授予其许可没有给出的商业使用权。
- **整体定位：永久开源、永久公益、永久免费、永久非商用。** 不做收费、闭源或商业化预留。这是本项目的运营与采用政策；AGPL 自有层的法定权利义务仍由 AGPL 原文决定。
- **“永远开源公益” ≠ OSI 定义的开源——含 PolyForm-Noncommercial 的整体是 source-available 且永久非商用。** 公开版排除该组件；对外不把含该组件的整体描述为 OSI 开源软件，也不把整体标成单一 AGPL 许可。

**AGPL 层 + PolyForm-NC 层不能简单宣称为一个兼容许可整体。** 公开固定层排除历史扩展，详见[公开版固定源契约](public-agpl-runtime-contract-20261215.md)。AGPL §10 不允许对其授予的权利增加进一步限制，而 PolyForm 限制用途。分目录、写两份 LICENSE 或承诺不收费，均不能自行解决组合／衍生作品的许可冲突。发布负责人必须根据实际耦合、复制与分发方式确认各层能否作为独立作品组合；构成统一衍生作品而缺少兼容授权时，暂停该组合的发布，选择权利人另行授权或独立干净室实现。不得将此未决条件隐藏在“整体永久非商用”的口号后面。

## 2. 已核来源与义务

2026-12-01 模型输出预算复用已登记的 `packages/agent-tavern-runtime/vendor/dsh-worldbook-budget.mjs` 中 `estimateWorldBookTokens`，供 `packages/desktop-product/rph-0.2-model-provider.mjs` 计算消息与工具声明的上下文占用。来源、固定提交与 AGPL-3.0 法律文件沿下表的“dsh-tavern 世界书准入衍生模块”；本次不复制新上游代码，发行闭包须包含既有估算模块及同目录 LICENSE、NOTICE。

### Live-Chat 可选 dsh 底座（2026-12-01）

采用 DeepSeek 的 deepseek-harness `0.2.3-alpha.3`，固定源码提交 `841f76d3c51966375ebed9b25512ebce4ac02079`，原文件来自 `packages/core/session/src/`、`packages/core/agent-loop/src/inbox.ts` 及 `packages/util/brand/src/index.ts`、`packages/util/values/src/{index,partial-json}.ts`、`packages/llm/llm/src/call-config.ts`。版权为 `Copyright (c) 2026 DeepSeek`，许可 MIT；完整原文、来源与修改说明位于 `packages/social-chat-runtime/vendor/deepseek-harness/LICENSE.upstream` 和 `NOTICE.md`。Storage 与原子写消费共用的 `packages/dsh-storage/`，采用登记见本页原格式存储接入节。

采用方式是保存原 TypeScript 供件、生成可直接导入的 ESM，并有界去除未使用的 Cordis SessionStore 和 inbox 的 Zod schema 注册元数据；Session、Inbox 队列折叠和领取算法保留。生成脚本及源文件一同供应，不依赖本机参考仓库运行。LC 的原房间、权限、状态格式与模型边界由自有接线保留，MIT 部分保留 DeepSeek 署名与许可，自有接线沿项目 AGPL-3.0。发行包含此目录时须带 LICENSE、NOTICE 和生成所需源码；本轮只进入默认关闭的源码路径。

| 来源／层 | 本次核对身份 | 许可与本项目义务 | 使用状态 |
| --- | --- | --- | --- |
| SillyTavern | 本地原生供件 `1.19.0`；`package.json` 标 `AGPL-3.0` | 本项目将并入的对应层按衍生作品管理：保留版权、许可和修改说明，按 AGPL 提供完整对应源码；修改后的网络交互版本须向远程用户显著提供源码获取机会 | 准许按上述义务采用；本清单不改变既有原生供件的准入状态 |
| SillyTavern 递归延迟档位（2026-12-02） | [1.19.1 的 `checkWorldInfo`](https://github.com/SillyTavern/SillyTavern/blob/82b64a45c34facbc98ff4b9f33c067d3ccab6a17/public/scripts/world-info.js#L4709)；12 月 6 日补充对照 [1.19.0](https://github.com/SillyTavern/SillyTavern/blob/7e8663cd9c184a550b37238218bdd32c6efc68e9/public/scripts/world-info.js#L4709)；SillyTavern contributors | AGPL-3.0；[原许可](../packages/compatibility/st-compat/worldbook/LICENSE.upstream)、[署名、来源与修改说明](../packages/compatibility/st-compat/worldbook/NOTICE.md) | 将档位准备、初始抑制、递归门与升序切档算法改造到既有 `worldbook/index.mjs`，复用原 seeded 概率与插入器；发行须供应法律文本、修改后的对应源码与构建材料，并保留网络源码获取义务 |
| 酒馆助手（TavernHelper／JS-Slash-Runner） | 本地维护源 `4.12.1`；原 `manifest.json` 身份与 `UPSTREAM.md`，尚无已核上游 commit | **PolyForm Noncommercial License 1.0.0**；本项目不得商用、不得做商业化预留。交付原许可全文或许可 URL，并保留来源随附的 `Required Notice:` 及版权声明；衍生部分继续沿用该许可 | 公开版不分发该维护源。历史版本保留独立许可；与 AGPL 层的实际组合、分发须通过上一节的许可判断 |
| CicaTavern 当前蓝本 | `de92bb029a1b0641ccbfb554c6a7715ae685d13c`；`package.json` 版本 `2.8.1`、许可 `AGPL-3.0-only`；仓库元数据简写 `AGPL-3.0` | **当前源码不是 MIT。** 可读码、借鉴和按 AGPL 复用；代码采用时保留 Shikasar7 版权、LICENSE、修改记录及对应源码供给义务，而不是仅署名 | 本次只读取；《蓝本核对》 **以该 commit 为准**，尚未采用其中代码 |
| CicaTavern 历史 MIT | `v2.2.4`，commit `2b434c765121643fe2a7c5f6e270a25e0bf921ca`；已读取该版本 LICENSE，`Copyright (c) 2026 Shikasar7` | MIT：复用该版本代码或实质性部分时，须随附完整版权与许可声明；“署名即可”应理解为保留这些法律文本，不能只写项目名 | 仅保留历史条件；**不得据此按 MIT 复用当前源码**，也不能混入后来的 AGPL 增量后仍称 MIT |
| dsh-tavern | 官方仓库 `flizzywine/dsh-tavern`；通用许可核对 commit `e7613d27b9dd2dc29478b02935b30d191ee143e4`；元数据标 `AGPL-3.0` | 可以复用／参考；实际使用须保留原作者署名、LICENSE 与版权声明，按 AGPL 提供对应源码并登记实际采用版本与路径。与我们 AGPL 自有层的许可类别一致；其它依赖仍逐件核对 | 用户已解除此前源码禁令；2026-11-30 的实际采用版本与文件见下一行 |
| dsh-tavern 世界书准入衍生模块 | `3.3.0`，commit `c8f31d62689092646517cb05955101e0bad2fb69`；原文件 `tavern-plugin/lib/domain/worldbook-activation.js`；flizzywine 与 dsh-tavern contributors | AGPL-3.0；原许可保存在 `packages/agent-tavern-runtime/vendor/LICENSE.upstream`，署名、来源与修改说明保存在同目录 `NOTICE.md`；发行须带上法律文本、衍生源码及对应构建材料，保留网络使用源码供给义务 | 排序、token 估算直接移植至 `packages/agent-tavern-runtime/vendor/dsh-worldbook-budget.mjs`；2026-12-02删除衍生准入循环，仅保留排序与token估算供完整请求模型窗口检查，不裁剪作者条目；本棒不发布，装配负责人须将这三个文件与本清单纳入实际包库存 |
| 完整 EJS 编译器 | ST-Prompt-Template `d6f520d149aba146305b0b781ddd691d449c28d2` 的 `src/3rdparty/ejs.js`；Matthew Eernisse、Tiancheng “Timothy” Gu | 独立 EJS 为 Apache-2.0，原版权、`LICENSE.upstream` 和 `NOTICE.md` 位于 `packages/compatibility/st-compat/vendor/ejs-sandbox/`；插件外层 AGPL-3.0 原文作为来源参考保留于 `LICENSE.plugin-reference` | 采用完整原编译器，不复制 DSH 插件 handler／command／UI；本项目 renderer 与接线为自有 AGPL-3.0，随源码候选保留全部资源与许可 |
| EJS 读上下文与编译默认值 | DSH 保留的上述 ST-Prompt-Template 固定提交 `src/function/variables.ts`、`src/function/chat.ts`、`src/function/ejs.ts`、`src/function/worldinfo.ts`；zonde306 与 ST-Prompt-Template contributors。V3 字段映射取自 SillyTavern 1.19.0 `world-info.js` 的 `convertCharacterBook`（SillyTavern contributors） | AGPL-3.0；衍生 `packages/compatibility/st-compat/ejs-read-context.mjs` 与 renderer 编译选项保留署名；原许可、来源和修改说明随 `ejs-sandbox/LICENSE.plugin-reference`、`NOTICE.md` 供应；世界书映射另附 `worldbook/LICENSE.upstream` | 复用原取值／选项／消息筛选／聊天匹配算法、最近消息 getter 和 async/print 默认值，改造为既有 QuickJS 中的当前回合 JSON 接头；Promise 复用原 VM 微任务／结果 API，无独立存储。`worldbook/ejs-world-info.mjs` 将原头行装饰与读取排序适配为本卡经筛选的 JSON 副本，不改选书顺序 |
| EJS 读路径的 Lodash | DSH `tavern-plugin/lib/vendor/runtime-assets/lodash/lodash.min.js`，Lodash 4.17.21；OpenJS Foundation and other contributors | MIT；完整原文件及 `LICENSE.lodash` 随 `ejs-sandbox/` 供应 | 仅 guest 内读取路径和深复制，避免另写不完整的原 API 路径语义 |
| quickjs-wasi 与 QuickJS-NG | Vercel `quickjs-wasi` 3.6.2；四个 dist JS、`quickjs.wasm` 与原包身份 | MIT；Vercel 许可在 `ejs-sandbox/quickjs-wasi/LICENSE`，QuickJS-NG 通知在 `ejs-sandbox/LICENSE.quickjs-ng` | 原文件供给隔离 VM，不启用可选扩展；实际普通文件库存、来源和重建方式见同目录 `NOTICE.md` |
| MVU 协议接口与事件参考 | MagVarUpdate 的 `update_variables.ts / variable_def.ts`；dsh-tavern 的 `helper-event-api.js`；CicaTavern `de92bb029a1b0641ccbfb554c6a7715ae685d13c` 的事件顺序；TavernHelper 4.12.1 类型接口 | MagVarUpdate 为 MIT，dsh／当前 Cica 为 AGPL-3.0，历史 Helper 衍生层仍为 PolyForm-NC，不随包分发；具体来源、采用方式和 MagVarUpdate 完整通知见 `packages/compatibility/st-compat/mvu-protocol-NOTICE.md` | 新的有版本 schema、严格迁移与原子净变化由本项目实现，不搬入远端脚本或宽容更新器；通知随源码候选供应，不改变既有 Helper 层的组合许可条件 |
| CicaTavern 扫描源算法 | `de92bb029a1b0641ccbfb554c6a7715ae685d13c` 的 `server/injections.mjs:injectPrompts/uninjectPrompts`；Shikasar7 | AGPL-3.0-only；原通知、采用与修改说明、许可全文在 `packages/compatibility/st-compat/vendor/cica-injections/NOTICE.md` 和 `LICENSE.upstream` | 同 id 替换／按 id 移除算法改造到 `st-shell-session.mjs` 的当前 API owner／运行期 Map，只接第三批授权的数据型扫描源；源码候选须带这两个法律文件 |
| 统一记忆中文 BM25 重排（2026-12-07） | 参考 `flizzywine/dsh-tavern` 的 `tavern-plugin/lib/domain/bm25.js`（AGPL-3.0）；未复制上游源码 | GNU AGPL-3.0；自有实现位于 `packages/memory-service/v2/cjk-bm25.mjs`，沿本项目 AGPL-3.0 提供对应源码并保留参考署名说明（见 `packages/memory-service/UNIFIED-MEMORY.md`） | 已合入 `memory-service/v2/archive.mjs` 检索融合链路，零外部依赖 |

CicaTavern 的许可转换发生在 **v2.3.0**，commit `f5bac2c3735346acb0d9ef96b9070c6e5569a5f5`（2026-11-03）；该提交说明明确写明改为 AGPL-3.0。早期调研中的 MIT 判断只对已核历史版本有效。

### 2.1 使用许可与项目路线不能互相替代

- 含 SillyTavern／当前 CicaTavern／dsh-tavern 代码的对应层不能闭源交付。此前“闭源商业化须重写该层”的条件不是本项目路线；本项目已经选定永久非商用，不开展这种预留。
- 酒馆助手的非商业限制不能通过免费试用、产品改名、包装成服务或外层 AGPL 声明消除。需要脱离该限制的其它项目须获得权利人商业授权，或使用不含该受限表达的干净室实现；**本项目不以此安排商业化计划**。
- 仅阅读接口并自行实现，与复制实现代码的许可影响不同；来源、实际采用行为与证据必须如实登记，不把读码后的移植称作干净室实现。
- 角色卡、世界书、预设、图片、字体、脚本加载的库各有独立权利人。应用仓库的 AGPL 或历史 MIT 不替它们授权。

## 3. 引代码的同一个提交必须先写许可与义务

### ST/MVU JSONPatch 与开场 InitVar（2026-12-02）

参考/复用自：MagVarUpdate 固定本地供件 `c8f31d62689092646517cb05955101e0bad2fb69/tavern-plugin/lib/vendor/magvarupdate/upstream/src/function/update_variables.ts:225–272` 与 `function/initvar/variable_init.ts:155–177`（MIT；Copyright (c) 2025 MagicalAstrogy & StageDog）；自写理由：改造其操作映射与逐开场覆盖算法，接入本项目既有 JSON 候选状态、schema 闸门与同步存档，不搬入其宿主事件或脚本执行层。

采用位置：`packages/compatibility/st-shell-semantics.mjs` 的 JSONPatch 消费、`st-compat/card-formats.mjs` 的开场块提取，以及 `packages/agent-tavern-runtime/author-state.mjs`、`pack.mjs`、`store.mjs` 的初值／schema／存档接线；JSON/YAML 解析复用原 `parseCardInitVariables`。完整 MagVarUpdate MIT 版权与许可继续随 `packages/compatibility/st-compat/mvu-protocol-NOTICE.md` 供应。

**引入第三方代码的同一个提交里先写许可与义务，不许先合后补。** 本次两份文档先完成，代码采用须另按授权实施。

采用负责人在修改实现之前补齐本清单的具体条目：

1. 来源仓库、固定 commit／发行版本、实际原始文件与权利人。
2. 完整 LICENSE／版权／`Required Notice:` 的存放位置；第三方依赖与资源的不同许可单列。
3. 我们实际采用的文件、改动位置、用途和衍生部分归属，明确是设计借鉴还是复制／修改。
4. AGPL 对应源码、构建／运行所需材料、网络使用源码入口的交付方式；PolyForm 用途限制和通知的交付方式。
5. 如含不同许可层，记录实际耦合与分发结论。未取得兼容依据的组合不进入发行候选。

合入负责人核对以上条目与同一提交的文件，缺少许可材料或义务实现时不合入该第三方代码。发布负责人另核实际包与源码供给；这份清单不代替完整发行库存，也不自动批准安装、打包或发布。

## 4. 已变更的旧禁令与仍有效的源码红线

- dsh-tavern 已获准使用。此前“绝不标注其署名”的口径作废：那以不使用其代码为前提，实际使用后必须保留署名及法律声明。
- 唯一仍禁止采用的旧宿主来源，继续禁止打包／依赖其源码，禁止在界面或交付文档标注其平台名。它不进入许可批准清单；本次未解除该红线。
- 清单中记录第三方法律署名，不等于把我们的产品命名为该第三方平台；反过来，不做产品推广也不能删掉必须随代码保留的版权与许可文本。

## 5. 可核对来源

### AT 设定检索二期的标题优先与分页

`setting-injection.mjs` 的连续标题／原关键词优先排序和结果分页适配自 dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 `tavern-plugin/lib/domain/worldbook-files.js`（`titleMatchRank`、`listFiles`），作者 flizzywine 与 dsh-tavern contributors，许可 AGPL-3.0。改动保留本项目原 ID、受权 BM25、模型窗口及作者触发器，不采用文件树、磁盘查询或固定原文页长；完整许可与原作者通知继续随 `packages/agent-tavern-runtime/vendor/LICENSE.upstream`、`NOTICE.md` 供给。规则候选识别复用本项目 `author-state-rules.mjs`；独立候选清单的行为参考 ElecKoi `setting-library-tools.mjs`，未复制该文件源码。

- SillyTavern：本地 `analysis/multi-runtime-20261115/vendor/SillyTavern-1.19.0/package.json` 与该目录 `LICENSE`；[官方仓库](https://github.com/SillyTavern/SillyTavern)。[逐件对照](../packages/compatibility/st-compat/worldbook/NOTICE.md)只覆盖该供件的 `public/scripts/world-info.js`、`package.json`、`LICENSE`，不代表整树与上游一致。
- TavernHelper：历史维护树（公开版不分发）的本地 `UPSTREAM.md`、`LICENSE`；[PolyForm Noncommercial 1.0.0 原文](https://polyformproject.org/licenses/noncommercial/1.0.0)。
- CicaTavern 当前：固定 commit 的 [LICENSE](https://github.com/Shikasar7/CicaTavern/blob/de92bb029a1b0641ccbfb554c6a7715ae685d13c/LICENSE)、[package.json](https://github.com/Shikasar7/CicaTavern/blob/de92bb029a1b0641ccbfb554c6a7715ae685d13c/package.json)、[README 许可节](https://github.com/Shikasar7/CicaTavern/blob/de92bb029a1b0641ccbfb554c6a7715ae685d13c/README.md)。
- CicaTavern 历史：[v2.2.4 MIT 原文](https://github.com/Shikasar7/CicaTavern/blob/2b434c765121643fe2a7c5f6e270a25e0bf921ca/LICENSE)、[v2.3.0 改许可提交](https://github.com/Shikasar7/CicaTavern/commit/f5bac2c3735346acb0d9ef96b9070c6e5569a5f5)。
- dsh-tavern：[本次已核 LICENSE](https://github.com/flizzywine/dsh-tavern/blob/e7613d27b9dd2dc29478b02935b30d191ee143e4/LICENSE)。该 commit 是本次许可核对点，不是后续复用代码的默认版本选择。
- [AGPL-3.0 原文](https://www.gnu.org/licenses/agpl-3.0.html)：§5–6（修改与对应源码）、§10（进一步限制）、§13（远程网络交互）。

## 6. 酒馆助手第三批的 Cica 扫描源算法

采用 CicaTavern `de92bb029a1b0641ccbfb554c6a7715ae685d13c` 的 `server/injections.mjs` 中同 id 替换／移除算法，原作者 Shikasar7，许可 AGPL-3.0-only；完整 LICENSE、来源与修改说明保存在 `packages/compatibility/st-compat/vendor/cica-injections/`。适配位置为 `st-shell-session.mjs` 的运行期扫描源登记／移除，使用本壳已有会话 owner 与世界书扫描入口；不复制其截断、参数清洗或持久化策略。发行时须带原许可、NOTICE、修改后的对应源码与构建材料，并保留 AGPL 网络源码供给义务。

## 7. Android Node/SQLite 独立调试探针

采用 dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 Termux 取包、ELF 原生目录产物及无 Gradle APK 构建路线，权利人为 flizzywine 与 dsh-tavern contributors，许可 AGPL-3.0。Windows 构建与最小 Activity 接头位于 `packages/mobile-android/probe/`，原 `LICENSE`、署名、采用范围和修改说明位于该目录 `vendor/`，并作为 APK 的 `assets/licenses/` 供应；本次只构建并安装本地调试探针，不接产品功能。

Termux 二进制固定为 `nodejs-lts 24.22.3`、c-ares 1.34.9、libc++ 30、libicu 79.1、libsqlite 3.54.1-2、OpenSSL 1:3.6.5、zlib 1.4，包锁保存在 `vendor/termux-lock.json`。Node 为 MIT 与随附依赖许可；c-ares 为 MIT，libc++ 为 Apache-2.0 WITH LLVM-exception 及随附通知，ICU 为 Unicode/ICU 数据与第三方通知，SQLite 为 public domain，OpenSSL 为 Apache-2.0，zlib 为 Zlib；各自原文来源与保存文件见 `vendor/NOTICE.md`。

全引擎 Android 壳以 `packages/mobile-android/full-app/vendor/LICENSE.icu-node-bundled` 保留 Node 24.22.3 随附的 ICU 通知，并在同目录 `NOTICE.md` 中单独供应 libicu 79.1 的完整上游许可。已生成的历史调试探针不随本次登记更新。对外分发仍须一并供应对应源码、构建材料与全部法律文本。本地实机验证结果见 《Android 探针》。

## Agent-Tavern P0：deepseek-harness 会话与工具循环（2026-12-01）

采用 `deepseek-ai/deepseek-harness` 的精确 npm 发行版本 `0.2.3-alpha.3`，参考源码固定为 `841f76d3c51966375ebed9b25512ebce4ac02079`；版权声明为 `Copyright (c) 2026 DeepSeek`，许可 MIT。实际调用包为 `@deepseek-ai/dsh-agent-loop`、`dsh-agent`、`dsh-llm`、`dsh-session`、`dsh-session-projection`、`dsh-system-prompt`、`dsh-tools` 和 `dsh-tool-registry-native`，其 peer 与传递依赖由 `packages/agent-tavern-runtime/dsh-runtime/package-lock.json` 精确登记；Cordis 单独固定为 `@deepseek-ai/cordis@4.2.0-alpha.2`（MIT）。

本项目接头位于 `packages/agent-tavern-runtime/dsh-runtime/adapter.mjs`，开关入口位于 `generation-adapter.mjs` 与 `packages/desktop-product/rph-0.2-agent-tavern-host.mjs`。插件装配参考上游 `packages/core/agent-loop/tests/loop.spec.ts` 与 `packages/core/tool-registry-native/src/index.ts`；循环和执行会话直接调用发行包，不复制 dsh-tavern 或 ElecKoi 产品代码。AT 的模型事件投影、默认关闭开关和游戏结算接头为本项目自有代码，沿项目 AGPL-3.0。

完整原 MIT LICENSE 和使用说明保存于 `packages/agent-tavern-runtime/dsh-runtime/LICENSE.upstream`、`NOTICE.md`；发行须同时保留精确依赖包自带的 LICENSE、版权与通知，以及该目录的 manifest/lock/接头。npm 包中的 Zod（MIT）、`@standard-schema/spec`（MIT）及 DeepSeek 辅助包由锁文件逐包列明；合装负责人核对实际闭包的全部法律文件，不能以本节代替发行库存。采用合同与已通过的同卡 Mock 对照见 《AT P0 接线》，包供应缺口仍由合装负责人处理。

## Living-World 的 deepseek-harness 底座

采用 deepseek-ai/deepseek-harness `0.2.3-alpha.3`（本地参考提交 `841f76d3c51966375ebed9b25512ebce4ac02079`）的 `packages/core/agent-loop`、`core/session`、`core/tools`、`session/session-persistence-jsonl` 和 `storage/storage` 包族，权利人为 DeepSeek，MIT。接头位于 `packages/cooperative-rp-runtime/dsh-runtime/foundation.mjs`，原完整 LICENSE 与采用说明在同目录 `LICENSE`、`NOTICE.md`，精确依赖闭包在 `package-lock.json`。

### 桌面 dsh 依赖供应（2026-12-02）

便携候选按 AT 与 LW 两份 `dsh-runtime/package-lock.json` 供应当前 Windows x64 的精确依赖、包元数据与原许可。LW 的 JSONL 路径另含 Koffi `3.1.1` 与 `@koromix/koffi-win32-x64@3.1.1`（MIT，Copyright (C) 2026 Niels Martignène），原许可来自同版 `koffi/LICENSE.txt`；native 子包未单独附许可，随同该版权原文交付。`@deepseek-ai/node-addon-system@0.1.2` 保留原 BSD-3-Clause LICENSE。

发行投影仅固定 Windows 平台分支与精确相对依赖，不修改共享 npm 原件；投影前后正文与实际依赖路径登记在候选 `dependencySupply` 及供应证据中。三套 dsh 仍默认关闭。采用的是各包在本项目调用链中的模块，不供应另一个 Tavern 产品。

上游包未修改；接头改造的是 Living-World 输入、工具回执与数据形式挂载，原硬账 SQLite schema 不变。发行负责人须供应本目录通知及实际依赖的许可材料；本次默认关闭的源码接入不自动纳入桌面安装包。

## 默认 ST 桥两处独立替换（2026-12-11）

- `packages/compatibility/st-compat/bridge/session-api.mjs` 的 `getAllVariables` 已移除原衍生实现，按本项目公开的隔离投影契约独立编写：消息表面按 `character → chat → 第 0 楼至当前楼的活动 swipe 变量` 浅覆盖；脚本表面按 `character → 当前 script → chat` 浅覆盖；global 为空，返回只读用途的深拷贝。
- `packages/compatibility/st-compat/bridge/document.mjs` 的 `waitGlobalInitialized` 已移除原混合衍生实现，独立实现对象／MVU 数据就绪检查、初始化事件等待及页面离开清理；保留既有 10 秒超时、读取错误与关闭错误的公开行为。已就绪时不注册等待监听。

这两处新实现沿本项目 AGPL-3.0，不再作为 PolyForm-NC 衍生局部函数登记。原生适配器的固定第三方供件仍按各自登记许可供应；本记录仅裁决上述两处替换，不改变其他供件的许可。

`docs/tavernhelper-first-three-20261130.md` 的“来源及许可”段记录的是 2026-11-30 的历史实现；其中关于这两处衍生代码的描述由本记录取代，行为契约与原生供件许可不变。

参考/复用自：本项目 `docs/tavernhelper-first-three-20261130.md` 的公开行为与 `tests/compatibility/tavernhelper-first-three.test.mjs` 的行为回归（AGPL-3.0）；自写理由：保留当前作品／会话隔离、活动 swipe 与页面生命周期契约，替换原衍生代码而不迁入外部实现。

## ST P0：共用既有 deepseek-harness 底座（2026-12-01）

ST 复用上述 Agent-Tavern P0 固定的 deepseek-harness `0.2.3-alpha.3`（DeepSeek，MIT）与 `packages/agent-tavern-runtime/dsh-runtime/adapter.mjs`、manifest、lock、`LICENSE.upstream`、`NOTICE.md`，没有新增第三方运行包。共享接头增加 ST 来源标识与一次生成入口，ST 语义入口、桌面模型边界和环境开关为本项目自有 AGPL-3.0 代码；发行时按 Agent-Tavern P0 条目供应同一套依赖与法律闭包。

STcontext `0.8.2` 的 `index.mjs`、`lib/generation.mjs` 仅作为上下文组装／隔离生成／宿主后处理结构参考。该包的 `NOTICE` 授权官方 DSH Tavern 原样随包分发，未向本项目授予复制修改权；本轮不复制其实现。具体采用与改造原因见 《ST DSH 接线》。

## ST／Agent-Tavern 共享世界书机制（2026-12-01）

语义参考 SillyTavern 1.19.1 `public/scripts/world-info.js` 的递归扫描、`WorldInfoTimedEffects`、概率／竞争组及 `world_info_position`，和 `public/scripts/authors-note.js` 的默认注释锚点，许可 AGPL-3.0；接法参考 dsh-tavern `tavern-plugin/lib/domain/worldbook-activation.js`、`worldbook-random.js`，许可 AGPL-3.0。本轮不复制其产品源码，复用本项目既有 `st-compat/worldbook/seeded-selection.mjs`、counter32 骰子及原卡格式判据；新增递归、sticky 提交接头与位置组装代码沿本项目 AGPL-3.0。

采用位置是 `packages/compatibility/st-compat/worldbook/index.mjs`、`seeded-selection.mjs`、`st-shell-session.mjs` 和 `packages/agent-tavern-runtime/legacy-card-compat.mjs`，详细语义、改造理由及验证见 《共享世界书机制补齐》。现有第三方法律文件和对应源码供给义务继续按上述登记供应。

2026-12-30：普通 ST [单本配套书导入](st-selected-worldbook.md)复用 SillyTavern contributors 1.19.0 的 `src/endpoints/characters.js` 中 `convertWorldInfoToCharacterBook`（AGPL-3.0），按 `public/scripts/world-info.js` 的 `convertCharacterBook` 核对读回字段。`packages/runtime-adapters/native-editing/card-collection-entry/st-original.mjs` 及其生成入口仅为已有函数增加命名导出，算法未改。`packages/desktop-product/st-selected-worldbook.mjs` 在调用前核对对象键和 UID，保留书头、作者自定义字段和原有别名，使卡内副本可原位编辑。许可见 [AGPL 全文](../packages/compatibility/st-compat/worldbook/LICENSE.upstream)。

## AT 逐卡已声明公式执行（2026-12-02）

参考 ElecKoi `d9b9d29f7b46e5e83f619c7b6ba969304306fe96` 的 `packages/compatibility/mvu/src/index.ts`（ElecKoi contributors，AGPL-3.0）变量读取/显示分层，以及 dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 `tavern-plugin/lib/domain/worldbook-entry-classification.js`（flizzywine 与 dsh-tavern contributors，AGPL-3.0）静态条目与动态程序分层。两者当前源码均未提供可直接采用的自然语言季节公式/分类优先扣粮执行器；本次只读参考，未复制其源码或增加外部依赖。

`packages/agent-tavern-runtime/declared-formulas.mjs` 复用本仓 `author-arithmetic.mjs` 的显式与跨来源周期扣除绑定，在现有结算准备、输出 schema 和原 store 路径接入逐卡 `declaredFormulas: on|off`。有限公式抽取、事件输入及确定性派生接头是本项目自有 AGPL-3.0 代码，文件头保留参考来源；采用范围、原卡依据与冻结真实响应重放证据见 《逐卡已声明公式》。

## 消耗统计诊断面板（2026-12-02）

参考 deepseek-harness 固定提交 `841f76d3c51966375ebed9b25512ebce4ac02079` 的 `packages/session/session-stats/src/types.ts`、`projection.ts` 和 `packages/experimental/client-ui-stats/src/client/stats-usage.ts`、`stats-aggregate.ts`、`stats-format.ts`，权利人 DeepSeek，许可 MIT，版权 `Copyright (c) 2026 DeepSeek`。复用其不相交 token／缓存定义、调用耗时与首 token 边界、token 加权聚合和数字／时长展示方法；TypeScript 原组件依赖 DSH 会话与 host projection，本项目没有复制其组件源码，而是在既有 `model-usage` 回执与设置面板中实现这些计量合同，自写理由及缓存命中率指定口径见 《消耗统计诊断面板》。

完整 MIT 原文与版权继续由 `packages/agent-tavern-runtime/dsh-runtime/LICENSE.upstream` 随对应源码供应；本次没有新增运行依赖或第三方包。


## 显示正则的 HTML 整页面板（2026-12-02）

围栏切分改造自 dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0:tavern-plugin/src/client/html-sketch.js`，权利人为 flizzywine 与 dsh-tavern contributors，AGPL-3.0；采用位置是 `packages/compatibility/html-author-panels.mjs`，保留闭合围栏边界并增加整页文档判定、命中来源和多块分离。完整原许可继续由 `packages/agent-tavern-runtime/vendor/LICENSE.upstream` 与 `NOTICE.md` 供应；发行须提供改造后的对应源码与构建材料，并履行网络源码供给义务。

文档判定与独立文档运行的行为参考酒馆助手本地 4.12.2 `src/util/is_frontend.ts`、`src/panel/render/iframe.ts`（本地供件未带 Git 元数据，不补造 commit；StageDog、N0VI028 与 JS-Slash-Runner contributors，PolyForm Noncommercial 1.0.0）。没有复制其 iframe 构造源码；iframe、脚本、状态、动作和逐卡授权复用本项目已有 `st-author-panel-runtime.mjs`、`original-card-ui.mjs`。酒馆助手历史维护源不随包分发，完整许可与原通知见 `packages/runtime-adapters/sillytavern/vendor/helper-4.12.1/LICENSE`、`UPSTREAM.md`；4.12.2 仅为参考版本。

共享接头、显示调用、React 生命周期和 Node 宿主库供应为本项目改造，行为契约见 《HTML 整页面板》。

## AT 独立 Helper 脚本与读 API（2026-12-02）

生命周期与读取语义参考酒馆助手本地 4.12.2 的 `src/store/settings/character.ts`、`src/store/scripts.ts`、`src/store/iframe_runtimes/script.ts`、`src/panel/Script.vue`、`src/panel/script/Iframe.vue`、`src/panel/script/iframe.ts`、`src/function/variables.ts` 和 `src/function/chat_message.ts`（StageDog、N0VI028 与 JS-Slash-Runner contributors，PolyForm Noncommercial 1.0.0）。仅参考上述接口，没有复制其源码；历史维护源的完整许可与通知见 `packages/runtime-adapters/sillytavern/vendor/helper-4.12.1/LICENSE`、`UPSTREAM.md`。

`helper-read-projection.mjs`、`helper-read-api.mjs` 和 `helper-script-runtime.mjs` 是本项目自有接头，复用既有桌面作者 realm、jQuery/Lodash 固定库及 AT 保存 checkpoint。行为合同见 《独立 Helper 与读 API》。

后续 `helper-host-context.mjs`、`helper-save.mjs` 的上下文和保存语义仅参考 SillyTavern `public/script.js`、`public/scripts/st-context.js`（SillyTavern contributors，AGPL-3.0）与酒馆助手 4.12.2 `src/iframe/predefine.js`、`src/function/event.ts`、`variables.ts`、`chat_message.ts`（上述 contributors，PolyForm Noncommercial 1.0.0），没有复制上游实现。两份作者原声明的 MVU CDN 模块仅用于隔离验证，没有并入产品供件；来源、HTTP 记录和实际执行证据见 仓外记录 `helper-api-20261202/mvu-context/UPSTREAM.json` 与 `NATIVE.json`。自写理由：AT 的保存 checkpoint 和桌面隔离文档不是 ST 的原生消息 store，需要绑定现有 owner。

宿主公共库固定供件位于 `packages/compatibility/st-compat/vendor/helper-globals/`：Vue runtime 3.5.46（Evan You，MIT）、Vue-Router 5.6.1（Eduardo San Martin Morote，MIT），沿 Helper 公共资产 URL 获取原发行文件；Zod 4.6.5（Colin McDonnell，MIT）复用已安装本地包，YAML 2.8.3（Eemeli Aro，ISC）复用已有 vendor；Showdown 2.1.0（ShowdownJS，MIT）沿 SillyTavern 固定依赖版本供应，Toastr 2.1.3（John Papa、Hans Fjällemark、Tim Ferrell，MIT）复用 SillyTavern 原文件。每项完整许可、原通知与版本见该目录 `LICENSE.*`、`NOTICE.md`；公开固定源排除 Helper 实现，其 PolyForm-NC 不覆盖这些库各自许可，实际供件及供应来源见证据目录 `LIBRARY-SUPPLY.json`。

## 旧角色卡设置、面板图鉴与生成（2026-12-28）

酒馆助手 4.13.2（StageDog、N0VI028 与 JS-Slash-Runner contributors，PolyForm Noncommercial 1.0.0）仅参考公开字段及调用行为，不分发其实现。角色卡设置依据版本 c73b9b4 的 `src/store/settings/character.ts`、`src/type/backward.ts`、`src/store/scripts.ts`；旧图鉴接口依据版本 6ddfef85 的 `@types/function/lorebook_entry.d.ts` 与 `src/function/lorebook_entry.ts`。

`packages/compatibility/st-compat/helper-character-settings.mjs` 从导入原件读取新旧设置和脚本启用层级，不改写原件。同目录下的 `bridge/helper-read-contract.mjs` 只在本卡已获授权的世界书公开副本上转换旧字段；停用条目可供作者图鉴查阅，仍不参与模型注入。两者独立实现，使用本项目的档案和授权机制。

卡内临时注入参考酒馆助手 4.13.1（f7c907d）的 `@types/function` 与 4.13.2（6ddfef85）的 `src/function/generate/{types,index,dataProcessor}.ts`、`src/function/inject.ts`。完成通知参考后者的 `src/function/event.ts`、`src/function/generate/responseGenerator.ts` 和 CicaTavern（24db6d21，AGPL-3.0-only）的 `web/compat.js`。仅比对公开调用行为，不引入这些实现。`st-panel-generation.mjs` 沿用宿主的逐次确认，`bridge/author-facade.mjs` 在当前隔离文档通知本次结果，不提供宿主请求号或跨页事件。

## AT triggerSlash 的语法解析（2026-12-03）

`packages/compatibility/st-compat/vendor/cica-stscript/parser.mjs` 摘取 Shikasar7/CicaTavern 固定提交 `de92bb029a1b0641ccbfb554c6a7715ae685d13c` 的 `web/stscript.js` 解析段；保留 Shikasar7 与 CicaTavern contributors 署名，许可 AGPL-3.0-only，完整许可随相邻 `LICENSE` 供应。没有采用其运行器、未知命令跳过或循环策略。本项目的有界命令接头对照 ST `public/scripts/slash-commands.js` 与 `variables.js` 语义，消息／聊天变量写入和生成仍接本仓 owner；行为见 `docs/at-triggerslash-20261202.md`。对应源码和构建材料随发行提供，网络交互履行 AGPL 源码供给义务。

## AT 静态世界书跨回合防重复（2026-12-05）

参考/复用自：dsh-tavern 固定提交 `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 `tavern-plugin/lib/domain/worldbook-auto-injection.js`、`worldbook-entry-classification.js`、`foreground-worldbook.js` 与 `context-planner.js`（flizzywine 与 dsh-tavern contributors，AGPL-3.0）；自写理由：改造其近 10 个已完成回合、原文版本一致与静态/动态分层判据，接入 AT 既有作者选择器、楼层保存和无状态请求，不采用上游 5 条准入上限、原生插件或预算筛选。

采用位置：`packages/agent-tavern-runtime/setting-injection.mjs`，及 `engine.mjs`、`store.mjs` 的最小静态历史接头；工具提示统一于 `skill-prompt.mjs`，由 `setting-tools.mjs` 与主笔请求使用。正常作者命中全文供给，不设 80 条或 48000 tokens 人为上限；仅物理超过已知真实模型窗口时启用整条分层，动态、规则、状态、协议、作者 at_depth 与常驻始终全文保留。纯静态去重通过 `settingInjection.staticLoreCooldownTurns` 配置（默认 10，0 关闭），不改作者 cooldown/sticky/delay；未提供历史状态的直接 planner 调用保持全量。

AT 保存本轮新完整注入的静态原文回执，后续仅对仍在所选近期楼层、且 ID/标题/原文均相同的条目去重；请求同时保留一份对应历史全文，当前命中附 ID/标题提示。窗口缩小、内容修改或回执过期后恢复全文，不把旧 ID 回执当作模型已知事实。完整 AGPL 原文继续随 `packages/agent-tavern-runtime/vendor/LICENSE.upstream` 供应；本段与采用文件保留权利人、来源和修改说明，发行须供应修改后的对应源码、构建材料并履行网络源码供给义务。

## AT 长局工具回执与历史检查点（2026-12-05）

行为合同：本轮工具回执完整返回并随已提交楼层保存；下轮只折叠历史中达到 200 码点的工具回执，保留条目 ID、toolCallId、长度和 `next_offset`，通过 `agent_tavern_read_tool_result` 按 Unicode 码点续读完整原文。折叠不处理世界书注入或当前工具消息。`agent_tavern_search_history` 只读已提交消息，以开场为第 0 楼，支持关键词、包含端点的楼层范围及命中分页，始终从原始存档取回完整文字。

仅已知真实 `contextWindow` 且完整请求（消息、工具声明和输出预留）达到高水位时生成历史检查点，默认比例 0.8，保留最近 6 回合，可通过 `historyCompaction` 配置或设为 `false` 关闭。检查点保存早期回合的结构化首尾原话摘录及实际状态增量，明确标示省略，不生成推断事实；原话核对仍用历史检索工具。当前世界书、状态和近期回合完整保留。编辑、重试或分叉锚点及之后的检查点立即作废；重试失败恢复原文也不恢复已作废摘要。检查点沿既有 JSON 存档原子写入，可独立 Node 冷读；这项上下文优化不启用 Phase 2 通用记忆。

参考/复用自：ElecKoi `d9b9d29f7b46e5e83f619c7b6ba969304306fe96` 的 `packages/client/features/dsh-client-roleplay/src/host/roleplay-tool-result-pruner.mjs`、`tool-result-access.mjs`、`session-runtime.mjs` 和 `packages/host/runtime/src/sessionRoleplayReplyEdit.ts`（ElecKoi contributors，AGPL-3.0）；dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 `tavern-plugin/lib/domain/context-planner.js`（flizzywine 与 dsh-tavern contributors，AGPL-3.0）；NextTavern 的 `src/core/roleplay-task-tools.ts:rp_history`（NextTavern contributors，GPL-3.0-only）；Liyuan 的 `src/stage/story-history.ts`（Copyright (c) 2026 weidu12123，PolyForm Noncommercial，仅参考思路）。后两者为本地供件参考路径，不补造固定提交。

采用位置为 AT 的 `tool-result-pruner.mjs`、`history-compaction.mjs`、`history-search-tool.mjs` 和既有 engine/store 接头。自写理由：借鉴旧回合专用折叠、原文与检查点分离及来源跨度失效机制，绑定 AT 已提交 JSON 楼层和现有 revision fence；没有复制上述产品源码或新增运行依赖，新增实现沿本项目 AGPL-3.0。原有第三方完整许可、版权通知和源码供给义务继续由本清单已登记的 vendor 与 DSH 依赖供应；本次源码接入不授权合装或发布。

### 2026-12-05 AT 长局前缀与增量摘要升级

参考/复用自：ElecKoi `d9b9d29f7b46e5e83f619c7b6ba969304306fe96` 的 `packages/client/features/dsh-client-roleplay/src/host/conversation-context.mjs:projectRoleplayPromptNotes`、`roleplay-tool-result-pruner.mjs:RoleplayToolResultPruner` 和 `packages/shared/src/contracts/presets/builtIns.ts`（ElecKoi contributors，AGPL-3.0）；dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 `tavern-plugin/lib/domain/cjk-compaction.js:estimateCjkText`、`tavern-plugin/prompts/story-compaction.md`、`polish.md`（flizzywine 与 dsh-tavern contributors，AGPL-3.0）。

采用位置：`packages/agent-tavern-runtime/` 的主笔、世界书投影、工具契约及历史压缩，和 `packages/prompt-cache/agent-layout.mjs`。自写理由：将深度正则差分后置、旧轮工具折叠、CJK 单位计价和旧卷不重压规则接入现有 JSON 存档与模型边界；摘要缩为本任务指定的六段，未复制产品源码。结算 JSON 围栏剥离和平衡对象扫描为本项目独立实现。新增代码沿项目 AGPL-3.0，继续履行本清单的版权、完整许可和对应源码供给义务。

### 2026-12-05 AT 兼容卡检索与旧细节核实

参考/复用自：dsh-tavern 的 `tavern-plugin/lib/tools/worldbook-files.js`（flizzywine 与 dsh-tavern contributors，AGPL-3.0）分页目录、搜索与原文读取分工，以及 `tavern-plugin/prompts/story-compaction.md` 的原名、数字、约定和增量卷保留要求；ElecKoi 的 `packages/client/features/dsh-client-roleplay/src/host/setting-library-tools.mjs`（ElecKoi contributors，AGPL-3.0）探索范围与当前已供给条目分离设计，来源版本沿用上节登记。

采用位置：`setting-tools.mjs` 的无注入计划只读路径，`skill-prompt.mjs`、`history-search-tool.mjs` 与 `history-compaction.mjs` 的核实提示。自写理由：上游接口基于文件或宿主桥，本工程需绑定 `writerLore(pack)`、当前生成身份、已注入 ID 和真实剩余窗口；复用本工程既有标题排序、规则候选识别、200 码点回执折叠与续读，不复制产品源码，不引入新依赖，沿项目 AGPL-3.0。已有完整许可与版权通知继续随已登记的 vendor 供给。

### 2026-12-05 AT 静态深度前缀与动态回执去重

参考/复用自：dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 `tavern-plugin/lib/domain/worldbook-entry-classification.js`、`worldbook-auto-injection.js`、`tavern-plugin/prompts/story-compaction.md`（flizzywine 与 dsh-tavern contributors，AGPL-3.0）；CicaTavern `de92bb029a1b0641ccbfb554c6a7715ae685d13c` 的 `server/prompt.mjs` 固定前缀/后置原名提醒设计（Shikasar7 与 CicaTavern contributors，AGPL-3.0-only）；NextTavern `30d327b1315fe918eea28d03493815bc2b1e3914` 的 `src/core/roleplay-author-contributions.ts` 常驻/检索分工（NextTavern contributors，GPL-3.0-only）；ElecKoi `d9b9d29f7b46e5e83f619c7b6ba969304306fe96` 的 `packages/client/features/dsh-client-roleplay/src/host/session-runtime.mjs` 与 `setting-library-tools.mjs`（ElecKoi contributors，AGPL-3.0）。

采用位置：`packages/agent-tavern-runtime/prompt-material.mjs`、`dynamic-lore-injection.mjs`、`engine.mjs`、`legacy-card-compat.mjs`、`ejs-chain.mjs`、`store.mjs`、`setting-injection.mjs`、`history-compaction.mjs` 和 `packages/prompt-cache/agent-layout.mjs`。自写理由：在本工程既有 ST 选择器、渲染器、JSON 楼层与查询工具上实现静态定义前置、按原分类组织目录、200 字节原名锚点、最近两轮求值正文相等去重及完整事实摘要输入；没有复制上述产品源码，没有引入外部依赖，新增实现沿项目 AGPL-3.0。

既有衍生模块的署名、完整许可与版权通知继续由已登记的 `vendor/LICENSE.upstream`、`NOTICE.md` 和 DSH 依赖供应；实际发行仍须供应对应源码、修改说明及构建材料，并履行 AGPL 网络源码供给义务。

### 2026-12-05 共享附件、检索与溢出 Harness

参考/复用自：`deepseek-ai/deepseek-harness` 固定提交 `841f76d3c51966375ebed9b25512ebce4ac02079` 的 `packages/attachment/attachment{,-local}/src/`、`packages/fs/{fs-local,fs-sandbox,tool-fs,tool-fs-search}/src/` 和 `packages/spill/{spill,spill-local,spill-policy}/src/`（Copyright (c) 2026 DeepSeek，许可 MIT）；自写理由：移除 TypeScript/Cordis 装配依赖，适配纯 Node ESM、GB18030 小说转码、分章索引、参考卡只读深读与本仓八区硬写入约束。

实际采用函数与改造位于 `packages/dsh-harness/vendor/{file-leaf-name,containment,spill-segment,immutable-file}.mjs`，完整原 MIT LICENSE、来源和变更说明随 `packages/dsh-harness/LICENSE`、`NOTICE.md` 供应；其余共享接头见 `CONTRACT.md`。文档包 `packages/document/{office-kit,tool-document}/src/` 仅只读参考格式与延迟读取边界，不供应 LibreOffice/Poppler 或额外运行依赖；二进制原样摄入，文字提取通过可注入端口处理。

### 2026-12-05 AT 大目录查书线索、本地防复读阻尼与固定文风锚点

参考/复用自：dsh-tavern 固定提交 `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 `tavern-plugin/lib/domain/worldbook-recall.js`、`narrative-damper.js`、`style-reference-request.js` 及对应插件包（flizzywine 与 dsh-tavern contributors，AGPL-3.0）；自写理由：复用现有 AT 公开目录、工具与消息链，只接轻量尾提示（候选查书线索、126 字节本地复读提醒）和固定前缀文风锚点，不搬入上游裁判、状态钳制与小说库；新增实现沿项目 AGPL-3.0，完整许可继续由已登记的 `vendor/LICENSE.upstream` 供应。

### 2026-12-05 ST MVU 结构扫描与线程 CPU 计时

参考/复用自：MagVarUpdate `src/function/update/structured_update.ts:4–234`、`src/function/update_variables.ts`（MagicalAstrogy & StageDog，MIT）→ 改造至 `packages/compatibility/st-compat/mvu-update-markup.mjs`（去除 TypeScript 类型、补 `Update_Analysis` 别名，完整版权与许可随 `mvu-protocol-NOTICE.md` 供应）；ST-Prompt-Template `src/function/ejs.ts`（AGPL-3.0）及既有 EJS/QuickJS（Apache-2.0/MIT）；自写理由：复用成熟结构扫描修复围栏方言误判与独立 JSONPatch 漏接，并在既有 QuickJS 沙盒接入 `process.threadCpuUsage()` 避免并行 CPU 争抢误杀模板。

### 2026-12-06 共享 Agentic Harness 第二批

参考/复用自：`deepseek-ai/deepseek-harness` 固定提交 `841f76d3c51966375ebed9b25512ebce4ac02079` 的 `packages/goal/{goal,tool-goal,goal-round-driver}/src/`、`packages/todo/tool-todo/src/`、`packages/subagent/{subagent,subagent-spawn-in-process,tool-subagent,tool-subagent-control}/src/` 与 `packages/compaction/{compaction,compaction-basic,compaction-tool-result-pruner}/src/`（Copyright (c) 2026 DeepSeek，许可 MIT）。

采用位置：`packages/dsh-harness/{goal-store,todo-store,subagent-runner,session-compactor}.mjs` 及共享 `agent-context.mjs`；自写理由：移除 TypeScript/Cordis 装配依赖，保留纯 Node ESM 和已有模型工具循环，适配作用域 JSON 持久化、只读附件/参考卡委派、工坊进度与蓝图保留。世界书健康体检及隔离试玩接头复用本仓已有自省、技术验证与独立试玩宿主，不迁入其他产品代码。完整原 MIT 许可、署名和改造说明随 `packages/dsh-harness/LICENSE`、`NOTICE.md`、`CONTRACT.md` 供应。

### 2026-12-06 AT 主笔去噪、分段结算与截断交付

参考/复用自：dsh-tavern 的 `tavern-plugin/lib/domain/context-planner.js`、`worldbook-entry-classification.js`、`mvu-background-settlement.js`（flizzywine 与 dsh-tavern contributors，AGPL-3.0）；ElecKoi 的 `packages/client/features/dsh-client-roleplay/src/host/roleplay-tool-result-pruner.mjs`（ElecKoi contributors，AGPL-3.0）；CicaTavern 的 `server/prompt.mjs:everyTurnReminder` 与 `server/whole.mjs:goesRound`（Shikasar7 与 CicaTavern contributors，AGPL-3.0-only）。本次读取本地参考供件，不新声明上游固定版本。

采用位置：`packages/agent-tavern-runtime/` 的主笔消息、设定分类与冷却、工具回执、结算请求/纠偏/提交和续写判据；`packages/prompt-cache/agent-layout.mjs`；`packages/desktop-product/{model-output-capabilities,rph-0.2-agent-tavern-host}.mjs`。自写理由：复用现有 ST 作者选择器、原文读取工具、JSON 存档和单次 revision fence，按已有 set/add 合同实施合法顶层字段保留；作者 MVU/merge 与错层提案继续原子拒收。本次借鉴算法与分工，未复制上述产品源码，新增实现沿本项目 AGPL-3.0；既有衍生实现的完整许可、版权和对应源码供给义务仍按本清单登记执行。

同类项目 dsh-liketavern 的本地根 `LICENSE` 为 MIT（Copyright (c) 2026 Amakurai）；本次没有采用其代码。CicaTavern 本次参考的许可是 AGPL-3.0-only，不能按旧口头标记的 MIT 分发。鱼鱼站输出能力使用负责人提供的 2026-12-06 03:39 实测记录，探测条件与结果保存在能力表；它是模型通道证据，不是第三方代码来源。

### 2026-12-06 共享 Agentic Harness Phase B+ / C1 / C2 补齐

参考/复用自：`deepseek-ai/deepseek-harness` 固定提交 `841f76d3c51966375ebed9b25512ebce4ac02079`（Copyright (c) 2026 DeepSeek，许可 MIT）的 `packages/guard/{repeat-tool-reminder,timeout-policy}/`、`packages/llm/{llm-retry,token-meter}/`、`packages/subagent/subagent-fork-in-process/`、`packages/compaction/compaction-image-offload/`、`packages/util/{text-search,output-retention,timeout}/`、`packages/{interaction,plan,skill,deliverables,team,session-query,context,jobs}/`、`packages/fs/fs-patch/`、`packages/ptc-runtime/`、`packages/core/tool-registry-ptc/`、`packages/experimental/tool-ralph/` 与 `packages/workflow/workflow/`。

采用位置：`packages/dsh-harness/{tool-guard,llm-retry,image-offload,text-search,interaction-store,plan-store,token-meter,skill-registry,deliverables-and-patch,novel-extractors,ptc-runner,team-board,ralph-loop,session-query-store,background-jobs,index}.mjs` 及 `agent-context.mjs`、`packages/desktop-product/default-agent-tool-transport.mjs`。自写理由：保留上游算法、状态契约与只读沙盒边界，去除 Cordis/TypeScript/Zod/fuzzysort/LibreOffice/Poppler 等重装配依赖，适配本仓纯 Node ESM、零依赖 DOCX/EPUB/PDF 提取与现有工坊/对话工具循环；完整原 MIT 许可、版权署名与变更说明继续随 `packages/dsh-harness/LICENSE`、`NOTICE.md` 与 `CONTRACT.md` 供应。

### 2026-12-06 ST 核心请求预算、匹配源与内置宏

本批引擎配置及消息互动接头继续只读参考本仓固定 SillyTavern 1.19.0 `public/scripts/PromptManager.js:1196–1208`（启用与顺序）、`public/scripts/openai.js:808–870,905–929,1367–1505`（深度提示、Continue 与标准 marker）、`public/script.js:6896–7014`（swipe 同步），作者为 SillyTavern contributors，许可 AGPL-3.0。采用位置为 `packages/compatibility/st-preset-options.mjs`、`st-shell-session.mjs` 和桌面 ST 宿主；本批未复制额外上游源码或新增第三方依赖。自写理由：原生浏览器全局状态不能替代本工程现有模型边界、EJS 和原子 JSONL 保存 owner；完整 AGPL、署名及对应源码供应沿已登记的 `st-compat/worldbook/LICENSE.upstream`、`NOTICE.md`。

参考/复用自：本仓 `analysis/multi-runtime-20261115/vendor/SillyTavern-1.19.0/` 固定本地供件（`package.json:118` 为 1.19.0）的 `public/scripts/openai.js:populateChatHistory`、`PromptManager.js`、`world-info.js:WorldInfoBuffer.get/checkWorldInfo`、`macros.js`、`variables.js` 和 `public/script.js` 的角色深度提示接头（SillyTavern contributors，AGPL-3.0）。其中世界书文件对应 1.19.0 的 `7e8663c`；其余脚本仅为本地语义对照。活动预设的本次变量提示另按同份 1.19.0 的 `public/scripts/macros/engine/{MacroEngine,MacroCstWalker}.js`、`public/scripts/macros/definitions/{chat-macros,variable-macros}.js` 和 `public/scripts/variables.js:22–80,136–163` 对照默认宏顺序、参数、读值及相加语义。提示内引用历史与局部变量另核 `public/scripts/power-user.js:302`、`public/script.js:2997–3013`、`PromptManager.js:1277–1288` 及 `world-info.js:5058` 的默认开关和求值阶段。

采用位置：`packages/compatibility/st-shell-session.mjs`、`st-shell-semantics.mjs`、`st-compat/worldbook/{index,seeded-selection}.mjs`、`st-compat/macros.mjs`；行为契约见 `packages/compatibility/ST-CORE-OPTIONS.md`、`st-compat/worldbook/README.md` 和 `st-compat/MACROS.md`。自写理由：复用本工程同步世界书选择/位置组装、EJS 沙箱、counter32 骰子与原子会话提交接口，补齐可选历史/世界书预算、隐藏楼层隔离、WORLD_INFO 正则、六类匹配源、角色深度提示和宏；不移入浏览器全局 store，也不新增运行依赖。`st-compat/preset-variable-prompts.mjs` 仅为普通 ST 已选自定义提示实现[同次显式设值后的读写](../packages/compatibility/st-compat/preset-variable-prompts.mjs)，按原位置处理文字，不复制上游解析器或接入聊天自动保存。 `st-compat/macros.mjs` 与 `st-shell-session.mjs` 仅在普通 ST 主笔的本书正文与自定义提示中按原位置区分单层只读宏和插值，不移植浏览器语法树或添加持久写入。

`st-compat/macros.mjs` 的 pick 固定算法窄改造自本地 `public/scripts/utils.js:getStringHash` 的 cyrb53（Copyright (c) 2018 bryc，Public domain / MIT）及同供件 `node_modules/seedrandom/seedrandom.js` 3.0.5（Copyright 2019 David Bau，MIT），只采用数字 seed 的 ARC4 初始化与首个随机值。完整 MIT 许可、版权与修改说明保留在该实现中；骰子直接复用本工程 `st-compat/legacy-workshop-card/dice.mjs`。SillyTavern 完整 AGPL 原文与通知继续由 `st-compat/worldbook/LICENSE.upstream`、`NOTICE.md` 供应，分发须保留对应源码、修改说明与构建材料并履行网络源码供给义务。

本次收口在 `st-compat/ejs-template-renderer.mjs`、`ejs-read-context.mjs` 和会话接头复用同一宏/骰子函数的固定沙箱源码，只在实际 `getwi` 读取时求值，返回随机游标供既有原子提交保存；没有宿主函数、网络或文件桥。EJS/QuickJS 完整许可和原通知继续沿 `st-compat/vendor/ejs-sandbox/` 已登记供件供应。

### 2026-12-06 AT 核心进化：引擎 DIY 偏好层、四级世界书漏斗、RRF 混合检索与轻导演/动态样文

参考/复用自：NextTavern `30d327b1315fe918eea28d03493815bc2b1e3914` 的 `src/memory/memory-retrieval.ts`（NextTavern contributors，GPL-3.0-only）混合检索融合思路；dsh-tavern `9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0` 的 `tavern-plugin/lib/domain/worldbook-recall.js` 与 `style-reference-request.js`（flizzywine 与 dsh-tavern contributors，AGPL-3.0）检索分层与动态参考样文分工；并复用本仓既有 `packages/writing-presets/specification.mjs` 与 `packages/memory-service/v2/embeddings.mjs`。

采用位置：`packages/agent-tavern-runtime/{engine-preset,hybrid-retrieval,engine,store,pack,index,setting-candidates,history-search-tool,narrative-damper,style-recall,turn-direction,settlement-request,settlement-output-schema}.mjs`，契约与验证见 `packages/agent-tavern-runtime/EXPERIENCE_UPGRADES.md` 与 `DELIVERY_EXPERIENCE_20261206.md`。自写理由：绑定 AT 静态前缀冻结、当前局/当前分支隔离与既有 JSON 存档回执，未复制上述产品源码或新增第三方运行依赖；新增实现沿本项目 AGPL-3.0，完整许可、署名与对应源码供给义务继续按本清单已登记供件履行。

### 2026-12-07 《末日边缘》四标签轮回档案仪

- **MapLibre GL JS 5.6.2**：来源为用户授权的 《末日边缘》`game/assets/vendor/maplibre-gl-5.6.2/` 本地供件，上游 `https://github.com/maplibre/maplibre-gl-js/tree/v5.6.2`，许可 **BSD-3-Clause**（MapLibre contributors；完整版权依随包 `LICENSE.txt`）。JS、CSS 与许可证原样放在 `packages/cooperative-rp-runtime/works/packages/apocalypse/ui/assets/vendor/maplibre-gl-5.6.2/`；未修改 vendor 文件，不加载在线瓦片、在线样式或字体服务。
- **Natural Earth 地理轮廓**：公有领域（Public Domain），来源 `https://www.naturalearthdata.com/about/terms-of-use/`。采用原供件 `ne_110m_admin_0_countries.geojson`，以及由已有国家轮廓派生的 `world-regions.geojson`、示意性 `ocean-dividers.geojson`；这些数据用于视觉地理导航，不作为官方精确边界或设施坐标。
- **国内轮廓、定位网格与标注**：仅使用同目录公有领域 Natural Earth 1:110m 的 `ne_110m_admin_0_countries.geojson`。`china-national.geojson` 合并其中 `CHN`、`TWN` 的几何；为兼容旧资源路径，`china-provinces-detail.geojson`、`china-city-regions-detail.geojson` 保留文件名，内容分别为按轮廓裁切的 5°、1° 经纬网，不是行政区划。`map-labels.geojson` 的国家标注取自该底图的名称、标注点和排序，区域及城市为本项目自绘的故事示意点。四份文件可用 `tests/desktop-product/apocalypse-map-assets.test.mjs` 离线逐项复算。
- **人体剪影**：Wikimedia Commons `Human silhouette gender neutral front.svg`，许可 **CC0-1.0**，来源 `https://commons.wikimedia.org/wiki/File:Human_silhouette_gender_neutral_front.svg`；原供件曾移除描边与内部细节、统一白色用于遮罩，本轮原样复制 `body-silhouette.svg`。
- **视觉与行为改造**：参考/复用自用户自有 `末日边缘/game/ui/theme.js`、`ui/app.js:renderBodyPanel`、`ui/styles.css`、`ui/map/{admin-style,map,known-danger}.js`，按本项目既有许可改造；标准接头复用本仓 `work-package/{desktop-host-adapter,ledger-and-ui}.mjs`。自写理由：原独立半成品使用不同状态与存储边界，需改接标准 v1 统一 SQLite 保存、回执、私密玩家备忘和轮回；未采用六个外部产品的新代码，未携入海外市级数据。

## Android 全引擎壳：独立 libicu 79.1

以下是独立 libicu 79.1 的 [Unicode ICU 上游 LICENSE](https://github.com/unicode-org/icu/blob/release-79.1/LICENSE) 全文（`release-79.1`，`ddc6b66926bfac6036144ca9902992a0d6d50af9`），包含 Unicode License V3、历史许可和第三方通知。此段与 `LICENSE.icu-node-bundled` 分别保留。

```text
UNICODE LICENSE V3

COPYRIGHT AND PERMISSION NOTICE

Copyright © 1991-2026 Unicode, Inc.

NOTICE TO USER: Carefully read the following legal agreement. BY
DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

Permission is hereby granted, free of charge, to any person obtaining a
copy of data files and any associated documentation (the "Data Files") or
software and any associated documentation (the "Software") to deal in the
Data Files or Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, and/or sell
copies of the Data Files or Software, and to permit persons to whom the
Data Files or Software are furnished to do so, provided that either (a)
this copyright and permission notice appear with all copies of the Data
Files or Software, or (b) this copyright and permission notice appear in
associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
THIRD PARTY RIGHTS.

IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall
not be used in advertising or otherwise to promote the sale, use or other
dealings in these Data Files or Software without prior written
authorization of the copyright holder.

SPDX-License-Identifier: Unicode-3.0

----------------------------------------------------------------------

Third-Party Software Licenses

This section contains third-party software notices and/or additional
terms for licensed third-party software components included within ICU
libraries.

----------------------------------------------------------------------

ICU License - ICU 1.8.1 to ICU 57.1

COPYRIGHT AND PERMISSION NOTICE

Copyright (c) 1995-2016 International Business Machines Corporation and others
All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, and/or sell copies of the Software, and to permit persons
to whom the Software is furnished to do so, provided that the above
copyright notice(s) and this permission notice appear in all copies of
the Software and that both the above copyright notice(s) and this
permission notice appear in supporting documentation.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF THIRD PARTY RIGHTS. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
HOLDERS INCLUDED IN THIS NOTICE BE LIABLE FOR ANY CLAIM, OR ANY
SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES, OR ANY DAMAGES WHATSOEVER
RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF
CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN
CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

Except as contained in this notice, the name of a copyright holder
shall not be used in advertising or otherwise to promote the sale, use
or other dealings in this Software without prior written authorization
of the copyright holder.

All trademarks and registered trademarks mentioned herein are the
property of their respective owners.

----------------------------------------------------------------------

Chinese/Japanese Word Break Dictionary Data (cjdict.txt)

 #     The Google Chrome software developed by Google is licensed under
 # the BSD license. Other software included in this distribution is
 # provided under other licenses, as set forth below.
 #
 #  The BSD License
 #  http://opensource.org/licenses/bsd-license.php
 #  Copyright (C) 2006-2008, Google Inc.
 #
 #  All rights reserved.
 #
 #  Redistribution and use in source and binary forms, with or without
 # modification, are permitted provided that the following conditions are met:
 #
 #  Redistributions of source code must retain the above copyright notice,
 # this list of conditions and the following disclaimer.
 #  Redistributions in binary form must reproduce the above
 # copyright notice, this list of conditions and the following
 # disclaimer in the documentation and/or other materials provided with
 # the distribution.
 #  Neither the name of  Google Inc. nor the names of its
 # contributors may be used to endorse or promote products derived from
 # this software without specific prior written permission.
 #
 #
 #  THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND
 # CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
 # INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
 # MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 # DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE
 # LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 # CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 # SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR
 # BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
 # LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
 # NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
 # SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 #
 #
 #  The word list in cjdict.txt are generated by combining three word lists
 # listed below with further processing for compound word breaking. The
 # frequency is generated with an iterative training against Google web
 # corpora.
 #
 #  * Libtabe (Chinese)
 #    - https://sourceforge.net/project/?group_id=1519
 #    - Its license terms and conditions are shown below.
 #
 #  * IPADIC (Japanese)
 #    - http://chasen.aist-nara.ac.jp/chasen/distribution.html
 #    - Its license terms and conditions are shown below.
 #
 #  ---------COPYING.libtabe ---- BEGIN--------------------
 #
 #  /*
 #   * Copyright (c) 1999 TaBE Project.
 #   * Copyright (c) 1999 Pai-Hsiang Hsiao.
 #   * All rights reserved.
 #   *
 #   * Redistribution and use in source and binary forms, with or without
 #   * modification, are permitted provided that the following conditions
 #   * are met:
 #   *
 #   * . Redistributions of source code must retain the above copyright
 #   *   notice, this list of conditions and the following disclaimer.
 #   * . Redistributions in binary form must reproduce the above copyright
 #   *   notice, this list of conditions and the following disclaimer in
 #   *   the documentation and/or other materials provided with the
 #   *   distribution.
 #   * . Neither the name of the TaBE Project nor the names of its
 #   *   contributors may be used to endorse or promote products derived
 #   *   from this software without specific prior written permission.
 #   *
 #   * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
 #   * "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
 #   * LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS
 #   * FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE
 #   * REGENTS OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT,
 #   * INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 #   * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 #   * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
 #   * HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT,
 #   * STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 #   * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED
 #   * OF THE POSSIBILITY OF SUCH DAMAGE.
 #   */
 #
 #  /*
 #   * Copyright (c) 1999 Computer Systems and Communication Lab,
 #   *                    Institute of Information Science, Academia
 #       *                    Sinica. All rights reserved.
 #   *
 #   * Redistribution and use in source and binary forms, with or without
 #   * modification, are permitted provided that the following conditions
 #   * are met:
 #   *
 #   * . Redistributions of source code must retain the above copyright
 #   *   notice, this list of conditions and the following disclaimer.
 #   * . Redistributions in binary form must reproduce the above copyright
 #   *   notice, this list of conditions and the following disclaimer in
 #   *   the documentation and/or other materials provided with the
 #   *   distribution.
 #   * . Neither the name of the Computer Systems and Communication Lab
 #   *   nor the names of its contributors may be used to endorse or
 #   *   promote products derived from this software without specific
 #   *   prior written permission.
 #   *
 #   * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
 #   * "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
 #   * LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS
 #   * FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE
 #   * REGENTS OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT,
 #   * INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 #   * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 #   * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
 #   * HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT,
 #   * STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 #   * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED
 #   * OF THE POSSIBILITY OF SUCH DAMAGE.
 #   */
 #
 #  Copyright 1996 Chih-Hao Tsai @ Beckman Institute,
 #      University of Illinois
 #  c-tsai4@uiuc.edu  http://casper.beckman.uiuc.edu/~c-tsai4
 #
 #  ---------------COPYING.libtabe-----END--------------------------------
 #
 #
 #  ---------------COPYING.ipadic-----BEGIN-------------------------------
 #
 #  Copyright 2000, 2001, 2002, 2003 Nara Institute of Science
 #  and Technology.  All Rights Reserved.
 #
 #  Use, reproduction, and distribution of this software is permitted.
 #  Any copy of this software, whether in its original form or modified,
 #  must include both the above copyright notice and the following
 #  paragraphs.
 #
 #  Nara Institute of Science and Technology (NAIST),
 #  the copyright holders, disclaims all warranties with regard to this
 #  software, including all implied warranties of merchantability and
 #  fitness, in no event shall NAIST be liable for
 #  any special, indirect or consequential damages or any damages
 #  whatsoever resulting from loss of use, data or profits, whether in an
 #  action of contract, negligence or other tortuous action, arising out
 #  of or in connection with the use or performance of this software.
 #
 #  A large portion of the dictionary entries
 #  originate from ICOT Free Software.  The following conditions for ICOT
 #  Free Software applies to the current dictionary as well.
 #
 #  Each User may also freely distribute the Program, whether in its
 #  original form or modified, to any third party or parties, PROVIDED
 #  that the provisions of Section 3 ("NO WARRANTY") will ALWAYS appear
 #  on, or be attached to, the Program, which is distributed substantially
 #  in the same form as set out herein and that such intended
 #  distribution, if actually made, will neither violate or otherwise
 #  contravene any of the laws and regulations of the countries having
 #  jurisdiction over the User or the intended distribution itself.
 #
 #  NO WARRANTY
 #
 #  The program was produced on an experimental basis in the course of the
 #  research and development conducted during the project and is provided
 #  to users as so produced on an experimental basis.  Accordingly, the
 #  program is provided without any warranty whatsoever, whether express,
 #  implied, statutory or otherwise.  The term "warranty" used herein
 #  includes, but is not limited to, any warranty of the quality,
 #  performance, merchantability and fitness for a particular purpose of
 #  the program and the nonexistence of any infringement or violation of
 #  any right of any third party.
 #
 #  Each user of the program will agree and understand, and be deemed to
 #  have agreed and understood, that there is no warranty whatsoever for
 #  the program and, accordingly, the entire risk arising from or
 #  otherwise connected with the program is assumed by the user.
 #
 #  Therefore, neither ICOT, the copyright holder, or any other
 #  organization that participated in or was otherwise related to the
 #  development of the program and their respective officials, directors,
 #  officers and other employees shall be held liable for any and all
 #  damages, including, without limitation, general, special, incidental
 #  and consequential damages, arising out of or otherwise in connection
 #  with the use or inability to use the program or any product, material
 #  or result produced or otherwise obtained by using the program,
 #  regardless of whether they have been advised of, or otherwise had
 #  knowledge of, the possibility of such damages at any time during the
 #  project or thereafter.  Each user will be deemed to have agreed to the
 #  foregoing by his or her commencement of use of the program.  The term
 #  "use" as used herein includes, but is not limited to, the use,
 #  modification, copying and distribution of the program and the
 #  production of secondary products from the program.
 #
 #  In the case where the program, whether in its original form or
 #  modified, was distributed or delivered to or received by a user from
 #  any person, organization or entity other than ICOT, unless it makes or
 #  grants independently of ICOT any specific warranty to the user in
 #  writing, such person, organization or entity, will also be exempted
 #  from and not be held liable to the user for any such damages as noted
 #  above as far as the program is concerned.
 #
 #  ---------------COPYING.ipadic-----END----------------------------------

----------------------------------------------------------------------

Lao Word Break Dictionary Data (laodict.txt)

 # Copyright (C) 2016 and later: Unicode, Inc. and others.
 # License & terms of use: http://www.unicode.org/copyright.html
 # Copyright (c) 2015 International Business Machines Corporation
 # and others. All Rights Reserved.
 #
 # Project: https://github.com/rober42539/lao-dictionary
 # Dictionary: https://github.com/rober42539/lao-dictionary/laodict.txt
 # License: https://github.com/rober42539/lao-dictionary/LICENSE.txt
 #          (copied below)
 #
 #	This file is derived from the above dictionary version of Nov 22, 2020
 #  ----------------------------------------------------------------------
 #  Copyright (C) 2013 Brian Eugene Wilson, Robert Martin Campbell.
 #  All rights reserved.
 #
 #  Redistribution and use in source and binary forms, with or without
 #  modification, are permitted provided that the following conditions are met:
 #
 #  Redistributions of source code must retain the above copyright notice, this
 #  list of conditions and the following disclaimer. Redistributions in binary
 #  form must reproduce the above copyright notice, this list of conditions and
 #  the following disclaimer in the documentation and/or other materials
 #  provided with the distribution.
 #
 # THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
 # "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
 # LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS
 # FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE
 # COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT,
 # INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 # (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 # SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
 # HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT,
 # STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 # ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED
 # OF THE POSSIBILITY OF SUCH DAMAGE.
 #  --------------------------------------------------------------------------

----------------------------------------------------------------------

Burmese Word Break Dictionary Data (burmesedict.txt)

 #  Copyright (c) 2014 International Business Machines Corporation
 #  and others. All Rights Reserved.
 #
 #  This list is part of a project hosted at:
 #    github.com/kanyawtech/myanmar-karen-word-lists
 #
 #  --------------------------------------------------------------------------
 #  Copyright (c) 2013, LeRoy Benjamin Sharon
 #  All rights reserved.
 #
 #  Redistribution and use in source and binary forms, with or without
 #  modification, are permitted provided that the following conditions
 #  are met: Redistributions of source code must retain the above
 #  copyright notice, this list of conditions and the following
 #  disclaimer.  Redistributions in binary form must reproduce the
 #  above copyright notice, this list of conditions and the following
 #  disclaimer in the documentation and/or other materials provided
 #  with the distribution.
 #
 #    Neither the name Myanmar Karen Word Lists, nor the names of its
 #    contributors may be used to endorse or promote products derived
 #    from this software without specific prior written permission.
 #
 #  THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND
 #  CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
 #  INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
 #  MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 #  DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS
 #  BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 #  EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED
 #  TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
 #  DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
 #  ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR
 #  TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF
 #  THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF
 #  SUCH DAMAGE.
 #  --------------------------------------------------------------------------

----------------------------------------------------------------------

Time Zone Database

  ICU uses the public domain data and code derived from Time Zone
Database for its time zone support. The ownership of the TZ database
is explained in BCP 175: Procedure for Maintaining the Time Zone
Database section 7.

 # 7.  Database Ownership
 #
 #    The TZ database itself is not an IETF Contribution or an IETF
 #    document.  Rather it is a pre-existing and regularly updated work
 #    that is in the public domain, and is intended to remain in the
 #    public domain.  Therefore, BCPs 78 [RFC5378] and 79 [RFC3979] do
 #    not apply to the TZ Database or contributions that individuals make
 #    to it.  Should any claims be made and substantiated against the TZ
 #    Database, the organization that is providing the IANA
 #    Considerations defined in this RFC, under the memorandum of
 #    understanding with the IETF, currently ICANN, may act in accordance
 #    with all competent court orders.  No ownership claims will be made
 #    by ICANN or the IETF Trust on the database or the code.  Any person
 #    making a contribution to the database or code waives all rights to
 #    future claims in that contribution or in the TZ Database.

----------------------------------------------------------------------

Google double-conversion

Copyright 2006-2011, the V8 project authors. All rights reserved.
Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

    * Redistributions of source code must retain the above copyright
      notice, this list of conditions and the following disclaimer.
    * Redistributions in binary form must reproduce the above
      copyright notice, this list of conditions and the following
      disclaimer in the documentation and/or other materials provided
      with the distribution.
    * Neither the name of Google Inc. nor the names of its
      contributors may be used to endorse or promote products derived
      from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

----------------------------------------------------------------------

JSON parsing library (nlohmann/json)

File: vendor/json/upstream/single_include/nlohmann/json.hpp (only for ICU4C)

MIT License

Copyright (c) 2013-2022 Niels Lohmann

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

----------------------------------------------------------------------

File: aclocal.m4 (only for ICU4C)
Section: pkg.m4 - Macros to locate and utilise pkg-config.


Copyright © 2004 Scott James Remnant <scott@netsplit.com>.
Copyright © 2012-2015 Dan Nicholson <dbn.lists@gmail.com>

This program is free software; you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation; either version 2 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program; if not, write to the Free Software
Foundation, Inc., 59 Temple Place - Suite 330, Boston, MA
02111-1307, USA.

As a special exception to the GNU General Public License, if you
distribute this file as part of a program that contains a
configuration script generated by Autoconf, you may include it under
the same distribution terms that you use for the rest of that
program.


(The condition for the exception is fulfilled because
ICU4C includes a configuration script generated by Autoconf,
namely the `configure` script.)

----------------------------------------------------------------------

File: config.guess (only for ICU4C)


This file is free software; you can redistribute it and/or modify it
under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program; if not, see <https://www.gnu.org/licenses/>.

As a special exception to the GNU General Public License, if you
distribute this file as part of a program that contains a
configuration script generated by Autoconf, you may include it under
the same distribution terms that you use for the rest of that
program.  This Exception is an additional permission under section 7
of the GNU General Public License, version 3 ("GPLv3").


(The condition for the exception is fulfilled because
ICU4C includes a configuration script generated by Autoconf,
namely the `configure` script.)

----------------------------------------------------------------------

File: install-sh (only for ICU4C)


Copyright 1991 by the Massachusetts Institute of Technology

Permission to use, copy, modify, distribute, and sell this software and its
documentation for any purpose is hereby granted without fee, provided that
the above copyright notice appear in all copies and that both that
copyright notice and this permission notice appear in supporting
documentation, and that the name of M.I.T. not be used in advertising or
publicity pertaining to distribution of the software without specific,
written prior permission.  M.I.T. makes no representations about the
suitability of this software for any purpose.  It is provided "as is"
without express or implied warranty.

----------------------------------------------------------------------

File: sorttable.js (only for ICU4J)

The MIT Licence, for code from kryogenix.org

Code downloaded from the Browser Experiments section of kryogenix.org is
licenced under the so-called MIT licence. The licence is below.

Copyright (c) 1997-date Stuart Langridge

Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and associated documentation files (the "Software"),
to deal in the Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Font Awesome Free 6.5.2：ST 快捷回复图标

RPH 从固定的 SillyTavern 1.19.0 资源中引入 [Font Awesome Free 6.5.2](https://github.com/FortAwesome/Font-Awesome/tree/6.5.2) 的以下两件文件，版权归 Fonticons, Inc.（2024）所有：

- `packages/client/runtime-shell/st-qr-solid.woff2`：Font Awesome 6 Free Solid 网页字体，适用 SIL Open Font License 1.1，保留字体名称为 “Font Awesome”。
- `packages/client/runtime-shell/st-qr-fontawesome.css`：样式代码，适用 MIT 许可，保留上游版权与许可注释。

`packages/client/runtime-shell/st-quick-reply-presentation.mjs` 从 CSS 中提取图标名称与字符的映射，将选择器限定在快捷回复图标范围内，并用 CSS 字体别名 `RPH ST QR Solid` 加载本地 WOFF2。上游所列 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 适用于以 SVG 或 JS 形式打包的图标；本处图标由网页字体提供。

以下为 [Font Awesome Free 6.5.2 的 LICENSE.txt 原文](https://raw.githubusercontent.com/FortAwesome/Font-Awesome/6.5.2/LICENSE.txt)：

~~~text
Fonticons, Inc. (https://fontawesome.com)

--------------------------------------------------------------------------------

Font Awesome Free License

Font Awesome Free is free, open source, and GPL friendly. You can use it for
commercial projects, open source projects, or really almost whatever you want.
Full Font Awesome Free license: https://fontawesome.com/license/free.

--------------------------------------------------------------------------------

# Icons: CC BY 4.0 License (https://creativecommons.org/licenses/by/4.0/)

The Font Awesome Free download is licensed under a Creative Commons
Attribution 4.0 International License and applies to all icons packaged
as SVG and JS file types.

--------------------------------------------------------------------------------

# Fonts: SIL OFL 1.1 License

In the Font Awesome Free download, the SIL OFL license applies to all icons
packaged as web and desktop font files.

Copyright (c) 2024 Fonticons, Inc. (https://fontawesome.com)
with Reserved Font Name: "Font Awesome".

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL

SIL OPEN FONT LICENSE
Version 1.1 - 26 February 2007

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting — in part or in whole — any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.

--------------------------------------------------------------------------------

# Code: MIT License (https://opensource.org/licenses/MIT)

In the Font Awesome Free download, the MIT license applies to all non-font and
non-icon files.

Copyright 2024 Fonticons, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in the
Software without restriction, including without limitation the rights to use, copy,
modify, merge, publish, distribute, sublicense, and/or sell copies of the Software,
and to permit persons to whom the Software is furnished to do so, subject to the
following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT
HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

--------------------------------------------------------------------------------

# Attribution

Attribution is required by MIT, SIL OFL, and CC BY licenses. Downloaded Font
Awesome Free files already contain embedded comments with sufficient
attribution, so you shouldn't need to do anything additional when using these
files normally.

We've kept attribution comments terse, so we ask that you do not actively work
to remove them from files, especially code. They're a great way for folks to
learn about Font Awesome.

--------------------------------------------------------------------------------

# Brand Icons

All brand icons are trademarks of their respective owners. The use of these
trademarks does not indicate endorsement of the trademark holder by Font
Awesome, nor vice versa. **Please do not use brand logos for any purpose except
to represent the company, product, or service to which they refer.**
~~~
