# 剧场舞台 v1｜把一楼可见正文搬上舞台

ST、AT、LW 共用一次只读投影。输入是玩家已经能读的正文，不是整份消息、提示、私密演员记录或模型原始响应。宿主按原引擎完成可见性与控制协议处理，按会话、分支、楼层、修订隔离。编译、翻页、回放均不生成新回合，不改存档，不调用模型。核心为 Node 24 同步纯函数，导入器只处理内存数据；宿主应把有上限的导入放在独立工作线程或进程。

## 从素材到一楼分镜

作者提交 `stage.json` 与同包静态文件，例如：

```json
{
  "format": "rph-stage-pack/v1",
  "characters": {"乔禾": {"aliases": ["小禾"], "expressions": {"neutral":"art/base.webp", "happy":"art/smile.png"}}},
  "scenes": {"站台": {"day":"bg/day.jpg", "night":"bg/night.webp"}},
  "bgm": {"归途":"audio/return.ogg"}, "sfx": {"汽笛":"audio/train.wav"},
  "credits": [{"author":"素材作者", "license":"CC BY 4.0", "text":"署名与修改说明"}]
}
```

资源值只接受相对逻辑键，不是 URL、文件系统路径或权限。图片 PNG/WebP/JPG/JPEG；音频 Ogg/MP3/WAV。`validateStagePack(pack)` 校验并返回原清单；必填 format、credits；角色、场景及音频表可省。发布时须填写实际署名（自制也要标明）。角色可设 defaultEmotion，场景可设 default，推荐情绪 neutral/happy/shy/angry/sad/surprised/serious，时段 day/dusk/night。可选 `aliases:{scenes,bgm,sfx}` 各为别名到主键表。素材与角色名只用于选择媒体，不授权任何脚本。

```js
import { compileStage } from './director.mjs';
import { resolveStage } from './asset-pack.mjs';
const { text, beats } = compileStage(body, { pack, knownSpeakers, sceneContext });
const frames = resolveStage(beats, pack, { available });
```

- body 为字符串；knownSpeakers 是公开姓名或 `{id,name,aliases?}` / `{speakerId,displayName,aliases?}` 数组。sceneContext 可传 presentCharacters（人名、公开角色对象）、presentActorIds、speakerId、speaker、按外层引号顺序的 speakerIds，以及 sceneHint、timeOfDay、bgmHint。ID 必须用公开名册解析，不把内部 ID 显示成名字。speakerIds 中无法解析的显式 ID 不回猜，该拍以未知发言者显示。每句明确的元数据优先，其次前后说话归属、连续插白、单一说话提示；不凭在场顺序轮流猜人。多义名字或无依据的台词允许 speaker:null。
- text 是展示投影：保留普通正文、引号、换行、标点与舞台提示，去除常见 Markdown 装饰、代码及已知协议块；不是通用 HTML 渲染器或权限过滤器。`beats.map(b=>b.text).join('') === text`。每拍 `{start,end,text,kind:'narration'|'dialogue',speaker,emotion?,sceneHint?,timeOfDay?,bgmHint?,sfxHint?,present?}`；偏移按投影 UTF-16 半开区间。引号内多句分别成拍；不闭合的引号保留文字。支持 `【场景：站台】【时间：黄昏】【BGM：归途】【音效：汽笛】` 等显式提示；旁白中精确出现已登记的音效名称，或音乐提示加曲名时，也可命中音轨。台词里提及地点或音乐不触发切换。仅有空白的楼层不发起播放。隐喻、代词与多义归属仅作本地规则推断。
- frames 与 beats 等长，`{background,portraits:[{name,emotion,asset,active}],transition,bgm,bgmAction,sfx}`。初始在场名单与已发言者用于布景，换景重置推断在场者。表情按指定、角色默认、neutral、default、首个可用图回落；背景按时段、default、day、其他可用时段回落。无图为 null 或空数组，正文照常播放。available 是宿主实际可租用键的 Set；省略则按清单预览。transition 为 cut/fade/hold；bgmAction 为 play/keep/stop，sfx 是单次触发，不延续。无包可直接纯文字播放。

## 导入与许可

`importDshCard(bytes)` 接收 Buffer/Uint8Array，返回 `{card,preset,defaults,stagePack,resources,credits,warnings,source}`。card 是标准 CCv3 JSON 数据，保留原始正文、扩展和包内 embeded:// 引用；preset 为 {title,path,data} 或 null，defaults 为 {stage,settings}。只作导入候选，预设及设置不自动生效。source 记录包格式、版本、作者与来源包。resources 为宿主私有 Map，逻辑键到 {mime,bytes}；按包内路径解析引用，不将卡片或 Markdown 当成 HTML。credits 包含包、作者、许可、来源路径及署名原文；包内逐项署名也按 assetId、kind 关联作者、许可及源文件列表（paths 字符串数组），展示并随再导出保留。warnings 披露静态投影局限。任何错误整包失败，核心不落盘、不发请求、不启动插件。

支持普通 ZIP32 Store/Deflate 完整 dshcard v1：dsh.json + card.json + 可选 defaults.preset + `assets/<包名>/manifest.json`。支持 dsh-asset-pack v1/v2 中的静态图片、静态或分层立绘底图、头像、背景、音乐和音效；选首套启用服装，按形象与媒体哈希绑定。仅支持样板写入器的普通文件条目（无额外字段、数据描述符、目录条目、归档尾注或 ZIP64）。加密、插件、更新差分、外部依赖、动态 bundle、脚本和非白名单资源拒绝。限制：输入 192 MiB，单项 32 MiB，累计展开 384 MiB，最多 8192 项；JSON/Markdown 每项 8 MiB，累计 32 MiB；JSON 最多嵌套 64 层，每份文档结构分隔符（数组及对象起始符、逗号）合计不超过 250,000 个。先验目录及本地头，再限长解压，核对 CRC、文件闭包、媒体签名、包内规范 JSON 摘要与外层文件摘要。摘要仅保证自洽，不证明来源身份。媒体头识别不替代宿主解码限制。只导入清单引用的文件；包内遗留插件目录在解压之前即拒绝。

静态转换提示：FIRST_ENABLED_OUTFIT（采用首套启用服装）、STATIC_BASE_ONLY（只取分层底图）、AVATAR_ONLY（使用头像）、PENDING_MEDIA（未生成媒体）、UNMAPPED_ASSET_KIND（非舞台资源不映射）、DUPLICATE_ASSET_NAME（同名项以 ID 区分）、MISSING_CREDITS（素材未附署名文件，发布前补核）、DEFAULT_AUDIO_VARIANT（仅使用音轨默认变体）。若原包有独立素材作者、许可或修改说明，不能只保留卡作者字段。

格式参考 [flizzywine/dsh-tavern](https://github.com/flizzywine/dsh-tavern/tree/9d035033d0f8562fdd77c581d07bbc1ba2a4cbe0) 及 contributors，3.5.0，GNU AGPL-3.0。核对 examples/dafeiyu-card/{README.md,build.mjs,compress.mjs,presets/dafeiyu-stage.json,RELEASE.md}、tavern-plugin/lib/domain/{card-archive,asset-packs,zip-entries}.js、tavern-plugin/packages/dsh-asset-library/src/{asset-packs,shared}。本仓按格式独立实现只读静态投影，避免安装插件、执行外部转码或引入上游运行依赖，沿项目 AGPL-3.0 供应源码与许可。没有打包上游作品或素材。素材许可独立于代码许可，样板含 CC BY-NC-SA、CC BY、CC0 等，以各包 credits 和修改说明为准；参考来源见[第三方许可清单](../../docs/third-party-licenses.md)。

## 正式宿主与前端接入

以[认证网关契约](../desktop-product/docs/rph-0.2-api.md#三引擎剧场与-dshcardstagetheater-v1)为准。只向可信顶层壳提供 stageTheater 服务，不经作品脚本桥或离线维护口。

1. `bootstrap.read().capabilities.stageTheater = {version:1,runtimes:['sillytavern','agent-tavern','cooperative-rp-runtime'],importDshCard:true,maxArchiveBytes:201326592}`。未声明不展示入口。同源认证端口接收 `POST /api/rph-0.2/stage-theater/import-preview` 二进制 .dshcard，先限流限长，返回 {previewId,expiresAt,title,author,packCount,resourceCount,presetTitle,credits,warnings}。RPC importCommit 接收 {previewId,confirm:true,usePreset:false}；绑定同一用户与预览内容，一次性原子写入卡、素材及署名，不覆盖同名作品，返回 {workId,packId}。取消、过期或失败释放暂存。卡体仍走正式卡导入的校验和权限流程，禁止执行卡内代码或自动授予模型、网络等能力。
2. 顶栏「剧场舞台」切换仅影响本地视图。RPC playback 输入 {bindingId,scope,expectedRevision,messageId?,turnNumber?}，宿主重读对应可见正文，返回 {playbackId,revision,text,beats,frames,credits}。切档、改写、重新生成、撤回时作废旧播放，迟到响应按 playbackId/revision 丢弃。`stageTheater.lease` 输入 {playbackId,keys} → {items:[{key,url,mime,expiresAt}]}；仅签发当前播放授权的资源，短期同源、固定 MIME、nosniff、音频支持 Range，不接受任意路径。租约失效重取，缺失从 available 移除后重算。`stageTheater.close` 输入 {playbackId} 撤销租约。
3. off → loading → ready → playing ⇄ paused → ended；空正文直接 ended，失败可退回原文。底部半透明框以纯文本显示姓名和正文，点击补全当前句，再点下一句；支持上一句、自动播放、静音、退出。跳转恢复目标帧，不重放之前的音效；音频须经用户手势，退出或切档即停音并释放资源。播放结束不自动发消息。错误只展示稳定码：STAGE_INPUT / STAGE_PACK / STAGE_ASSET 检查输入或素材；DSH_ZIP / DSH_PATH / DSH_LIMIT / DSH_TYPE / DSH_INTEGRITY 拒绝异常包；DSH_MANIFEST / DSH_CARD / DSH_PRESET / DSH_PACK / DSH_REFERENCE / DSH_UNSUPPORTED 检查格式、引用或版本。宿主另负责 STAGE_STALE（重新预览）、STAGE_DENIED（无权访问）、STAGE_LEASE（重新租用）。
