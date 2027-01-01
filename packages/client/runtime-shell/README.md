# 现有客户端的多运行系统作品库

## 从常规源码构建 OpenDesign 与作者文档

正式入口仍为 `packages/client/creator-panel/src/client/index.ts`。运行 `node packages/client/creator-panel/build-client.mjs` 会从本仓库常规源码生成：

- `packages/client/creator-panel/lib/client.js`：唯一 `@world-runtime/creator-panel` ModuleLoader factory，React 与 JSX runtime 由宿主提供。
- `packages/client/creator-panel/lib/author-assembly-document.js`：原隔离作者 frame 的静态 ESM，导出 `createAssemblyWorkDocument`、`mountAssemblyWorkDocument`。它不是第二个宿主或客户端首页。
- `packages/client/creator-panel/lib/assets/work-default-cover.png`：复制固定包资产；原路由仍为 `/assets/rph/work-default-cover.png`，由宿主挂认证资源。
- `packages/client/creator-panel/lib/client-inputs.json`：两个产物的 esbuild 输入记录，供核查实际源码与资源闭包。

构建不读取 `analysis/`、SOURCE 映射或旧浏览器预编译包，也不安装或热替换运行中的客户端。已有调用方未声明 boot 时保留原 CreatorPanel；有效统一游玩 boot 仍由原 bootstrap 注册。当宿主另声明 `__RPH_CLIENT_ROOT__ = 'opendesign-v1'` 时，同一注册器接入 OpenDesign root；未声明时保留统一前台或旧 v1 入口。

前批2548822 B包含完整`OpenDesignPlayChrome`八槽，⑦对Chrome、完整Root作者取消与正式构建13/13独立实跑exit0，已正式ADMIT；状态、存档/岛菜单最终guard、refs/adoption/cleanup保持Root所有权。当前普通主包2552528 B再包含workUi声明消费，主164＋作者10输入全packages，⑦19/19独立实跑正式ADMIT。新增跨route反例正在修：作者资源失败后另一none作品仍显示旧作者错误，后继合装需带修件。准确交件为`analysis/multi-runtime-20261115/client/opendesign-source-client-v18/WORK-UI-DECLARATION-CLEAN-HANDOFF-20261123.md`；未收到安装与实机结果。前批诊断双端准入保持。

### 没有声明独立UI的作品正常正文

cooperative快照可由可信准确实例供`workUi:{state:'none'}`或`{state:'declared',surfaces:[{workId,workVersion,instanceId,surfaceId}]}`。前者保持原正文且不提示资源缺失；后者缺资源仍提示、资源四binding不匹配拒绝，原frame/保存关闭门不放宽。元数据省略的旧caller保原条件；不从全局cap或resource缺席猜none。①/⑤必须从原program/自定义surface声明供producer，客户端不会自行创建该事实。producer同版接通后再做实际P1-1桌面验收。

原 CreatorPanel 的 iframe 适配/传输现在位于 `creator-panel/src/client/iframe/`，共享协议在 `src/shared/iframe-contract.mjs`。初始零提交 frame 保只读，正常 frame 仍需原可信握手与同 binding 确认才写入唯一原 controller；处置后的迟到确认不能写新草稿。这里说明浏览器产物的普通依赖图，宿主其余业务源的归位由各 owner 单独管理。

`workshop/od-source-index.html` 与 `od-layout-primitives.css` 保存已准 HTML 清理的结果，`od-source-document.mjs` 以普通 text import 提供原对象形状。原 `od-source-styles.css`、小堡静态素材与 Font Awesome Free 6.5.2 字体不换外部地址。`st-qr-solid.woff2` 来自固定 ST 1.19.0；字体许可 SIL OFL 1.1，图标 CC BY 4.0，代码 MIT；原许可通知保留在 `st-qr-fontawesome.css`。OpenDesign HTML/CSS 和小堡素材沿项目现有来源；这次本地归位不改变其使用范围，对外发布仍须沿项目原素材授权核对。

作者面板直接使用问卷、表面校验、传输和帧桥。开发仓中的旧版导入模板与示例作品原件仅供历史验证，不进入公开源码；`author-assembly-page.mjs` 继续使用原有的作者文档和读面投影。

旧云养浏览器包内嵌的 consumer 支持 `additionalViewIds`，而旧 SOURCE 行指向不支持该参数的前身。常规 consumer 保留前者的已准行为：有额外公开页时读取同 binding、同提交版本的完整 `views` 后一次发布，跨版本拒绝部分刷新；没有该参数时保留原双读面或单库存调用。

### 原 document host 消费作者静态模块

①/⑤负责把 `author-assembly-document.js` 暴露为原隔离 document origin 下的认证静态资源，并提供原 binding、channelId、shellOrigin、documentUrl、moduleUrl 与 title。`createAssemblyWorkDocument(options)` 生成的原 document script 从该 `moduleUrl` 导入 `mountAssemblyWorkDocument`，用原 frame RPC 连接 `assemble` / `inventory`。客户端构建交付文件不代表 host 已挂资源或玩家已完成原文档操作；资源 URL、认证与实际消费仍由原 host owner 验证。

### 工坊继续编辑未确认草稿

列表与项目 DTO 的 `resumable` 含义已明确分开：列表只对正常关闭、无owner锁且快照有效的未确认草稿返回true；活跃项目返回false，前端沿原读项目入口进入。`describe/read/open` 项目DTO中的true仍表示该自然制作项目支持关闭恢复与继续对话。无需新增cold标记，已接受草稿的六字段校验保持严格。

宿主沿③原composition显式启用 `draftResume` 并公告 `unconfirmedDialogueResume:true` 后，Workshop项目列表中 `resumable:true` 的项目提供「继续编辑草稿」。`creator-workbench-remote.mjs` 向原认证HTTP发送 `open-unconfirmed-dialogue({projectId,checkpoint})`，使用真实列表中的准确五字段头；重开本身不调用模型、不改原档。已确认稿仍走原只读冷开。

关闭原工作台取得 `closed:true/resumable:true` 后刷新同一项目列表。打开回执未知时禁重复派发，明确读取原 `read-project` 和 `read-opening-guide`；完整同稿state/guide核对后才采用原作者缓存。读取失败保原错误与核对入口。确认冷开响应的准据是 `state.checkpoint`；顶层重复 `checkpoint` 若提供也须完整合法并相等，不要求后端重复返回它。

### 单份坏关闭草稿不遮住其他项目

可信DSH HTTP composition显式启用`draftDiagnostics:true`并向客户端公告`draftListDiagnostics:true`后，原列表成功DTO中的`corruptedDrafts`在项目列表旁显示数量、项目UUID、错误码与中文提示。坏项没有选择、续写或应用入口；健康关闭草稿、活跃项目与已确认稿继续按原列表条件使用。刷新更新诊断，service/运行时切换沿原项目缓存隔离；IO、权限和unknown仍显示原请求错误。

HTTP remote只在已配置运行器包含DSH且能力显式true时转出该公告；不从DTO猜开关、不新增请求、不修改`remoteHost`。成功关闭后的列表使用原service/runtime寿命，不因主动清稿失效；关闭回执仍核原项目。③供源与2546463 B前台已通过⑦独验，①同时合入③四后端文件与该前台后可启用；旧composition保持原失败语义。当前2546463 B已包含诊断，2543628 B历史包不含；准确文件与启用条件见`analysis/multi-runtime-20261115/client/opendesign-source-client-v18/DRAFT-DIAGNOSTICS-CLEAN-CLIENT-HANDOFF-20261123.md`。

### 作品打开失败与纯呈现组件

云养存档缺少界面资源时显示中文主提示及「关闭提示」，原错误码、message和准确目标保留在默认折叠的「技术详情」。切另一作品、进入另一会话或回空游玩页时清过期失败；未知请求与原管理/保存恢复状态继续保留。

`OpenDesignWorkInspectView` 复用作品库/游玩两处完整检视，`OpenDesignSettingsView` 承接设置两槽，`OpenDesignMemoryView` 承接原记忆组件内部完整呈现。状态、refs、controller、导航和管理写保护保持原 owner。卡片只显示一处所属运行器，同名保准确 ID；氛围封面有有效 URL 才创建图片，无图或加载失败时只保原 CSS 背景。

`OpenDesignGalleryContent.tsx` 的两个export分别承接分类与三维卡片，错误条仍夹在原槽之间；Root负责筛选、选择、key与motion，组件只渲染原卡片props。`OpenDesignWorkshopView`承接原subtabs/rail/content三个常驻槽，Root保作者上下文、字段render、refs与动作；manager不受导航卸挂，两个作者仍遵循原运行器/工坊条件。cooperative发布刷新直接传Root原稳定回调，试玩仍使用原准确目标。

当前普通游玩方向是本项目自己的作品库、消息区、输入与操作，三个原系统提供运行内核；合同见`docs/unified-client-runtime-contract.md`。旧`RuntimeShell.tsx`保留目录和明确的原生兼容／高级入口，不再把其整页游玩路径作为新默认体验验收。

## 统一前台：同一库，自己的消息和输入

正式 creator-panel 已接入统一前台。其原 bootstrap 先读取 `__RPH_UNIFIED_PLAY__`；声明有效时只注册统一作品库，未声明时继续原 v1 路径，声明无效则明确报错，不退回完整原客户端。

宿主从 `bootstrap.read()` 读取当前实例的运行系统与能力。工坊只提供已接入的目标，不能通过启动参数为未接入的内核虚构能力。

已有正式 bootstrap 的调用方不要再次手工注册。其他宿主需要注入服务时，可使用下面的同一注册器；它与旧注册器二选一，不能注册两套作品库：

```tsx
import { installUnifiedRuntimeShellClient } from '../../../runtime-shell/register-unified';
import { createUnifiedPlayHttpService } from '../../../runtime-shell/play-transport.mjs';

installUnifiedRuntimeShellClient(ctx, {
  libraryService: runtimeService, // 沿原作品库与管理service
  playService: createUnifiedPlayHttpService({ endpoint: unifiedBoot.endpoint }),
  runtimeIds: libraryBoot.runtimeIds, // 保留全部已配置作品库与原生高级入口
  playRuntimeIds: unifiedBoot.runtimeIds, // 可先仅启用RPH统一游玩
  onDiagnostic,
});
```

`libraryBoot`沿原`__RPH_MULTI_RUNTIME__`，`unifiedBoot`为新`__RPH_UNIFIED_PLAY__`。两个列表分别复制冻结，play范围必须是作品库范围的子集；省略playRuntimeIds保持与runtimeIds相同。只启用RPH游玩时，ST／第三目录与高级编辑／管理继续可用，未启用play的系统不发新能力请求。省略runtimeIds仍保旧双端默认；三端需显式启用。

服务端使用`createUnifiedPlayGateway({adapters})`和独立`createUnifiedPlayHttpHandler`，在现有认证后挂`/api/multi-runtime-play`，不把play方法塞进旧handler的白名单。

新controller拥有公开游玩快照、界面草稿与操作状态，不保存另一套原生历史。原存档、生成、上下文和变量仍由adapter的原内核拥有。浏览器执行可以保留：`execution`是新的空模板执行文档，消息`surface`只承载作品HTML／状态栏／正则／按钮，均保持独立来源；不加载完整原首页后用CSS藏掉导航。原卡行动按原语义暂存，玩家明确发送才执行。

新开／Send／action不自动重试；close确认closed才卸执行和作品文档，失败保当前绑定及草稿。目录展开与宿主隐藏不销毁活动文档。错误读取保上次消息并标明stale，不以旧快照冒最新。详细DTO、readiness／pendingAction／analysis与高度事件见`docs/multi-runtime-interface-v1.md`首部。

本地源码、构建依赖和仍需外部服务的界限见`analysis/multi-runtime-20261115/client/unified-play-1600/LOCAL-DEPENDENCIES.md`。当前不以Mock、内存编译或旧整页验收代签新三端真实可用及独立维护能力。

正式产物已包含可选背景、HUD、接管画面及阅读列布局通知，字段与文档保活规则见接口文档“可选作品层”。没有 `layers` 的原快照保持原布局。适配器仍须接通原 SDK、模式退出与存储屏障；公共层组件的构建不证明具体原卡已经保真。

## 旧v1兼容／高级入口接线

```tsx
import { installRuntimeShellClient } from '../../../runtime-shell/register';
// runtimeService 是 main 通过现有 Remote 或本域 HTTP 接入的服务对象。
// 在现有creator-panel插件apply(ctx)原注册逻辑之后增量调用。
installRuntimeShellClient(ctx, {
  service: runtimeService,
  // 启用第三系统时显式传列表；省略此键仍为原双端，不发第三系统请求。
  runtimeIds: ['rph', 'sillytavern', 'dsh-tavern'],
  onDiagnostic,
});
```

路径以上述现有`src/client/index.ts`为基准。注册器使用宿主公开的`main`锚和root-scope `shell.overlay`保活区：切换旧制作工作台只隐藏shell，不销毁原生iframe或未保存输入；窄屏抽屉时同步中心区`inert`，不会让键盘进入背后的原生界面。不要把RuntimeShell直接挂到随导航卸载的main keyed槽。

先按`docs/multi-runtime-interface-v1.md`注册该实例已启用的真实适配器，并将同一runtimeIds从宿主公开boot注入现有bootstrap/注册器。原七方法为getStatus/listWorks/listSessions/open/confirmOpen/close/closeManager；需要在管理导航前预留生命周期的系统另用可选openManager，具体条件见下节。未注入service时默认请求同源`/api/multi-runtime`；该地址必须由main在现有Node服务挂载，不能只放静态页面。保留旧CreatorPanel、输入、模板编辑器及宿主注册，不能覆盖旧作品游玩数据或用原首页外链代替精确定位。

正式统一前台使用 `node packages/client/creator-panel/build-client.mjs`，由固定 `src/client/index.ts` 打包为宿主 ModuleLoader 的单 factory 产物。只有全部实际消费者正常保存关闭且宿主释放后的冷边界，main 才能覆盖正式包。CSS 使用现有 `.css: text` loader，React/JSX runtime 保持宿主 external。

`node packages/client/runtime-shell/build.mjs` 仅构建旧 `RuntimeShell.tsx` 的独立 ESM 模块，不含统一前台，也不能直接替换正式 ModuleLoader 产物。

测试：`node --test tests/multi-runtime/client/*.test.mjs`。

## 刷新或重开后找回游玩输入

双端在正式游玩页挂载时创建一次 `const drafts = (api?.play?.createDrafts ?? createPlayDrafts)({ instanceId: bootstrap.instanceId, onUnavailable })`，调用 `const slot = drafts.bind(snapshot)`。只用已打开的 ST、AT、LWN 档，不传卡片对象、试用快照或旧 LW。缺实例、工作区、作品、存档或分支以及身份不一致时返回 `null`；此时仍沿用页面内存，不能拿卡名、卡片 ID 或默认分支替代。

同一标签页用 sessionStorage 处理刷新，键含实例、工作区、引擎、作品、档、支和适用的开场。正式宿主提供 `capabilities.playComposer` 时，桥在交付当前档之前另读本机输入稿，按相同的档、支和开场恢复，不依赖旧进程、旧端口或旧实例。切档和退出前须收妥最后一次编辑；本机只保留最近成功写入的版本。旧宿主和未接桥的独立页面仍只保证同一标签刷新。附件只留在当前页面。手稿不进作品、偏好、localStorage、日志、待核请求线索、记忆或导出。

本机写入按版本串行，较新的编辑可合并，不能倒写旧稿。发送前须落妥这个原号的 pending，失败不发；重开遇 pending 只核原号。未读到可信原稿、存储失败或发生多页冲突时保住本页输入，onUnavailable 通知玩家离开前先复制；不能用空稿或旧回执覆盖另一端已存的版本。

桥在发送前等待 `drafts.beforeSubmit(requestId)`。存稿期间 `drafts.cancel(runId)` 立即中止同号发送，不等磁盘回执才返稿；本机写入仍按序完成。确未送达提交端时按 `PLAY_DRAFT_NOT_SENT`、`saveState: not-committed`、`modelInvoked: false` 返稿。已经派发的操作仍按原号查证。

切档前 `await drafts.flush()` 等待首读和最后一次编辑；存在未存妥的本机改动时拒绝切档。正式主文档向原生壳提供 `await window.rphPreparePlayDraftExit()`，只返回是否允许本次退出。壳在退出期间阻止新输入，得到 `true` 才能开始关闭宿主。存稿失败时仅当创建管理器传入的 `confirmExitWithUnsavedDrafts()` 明确返回 `true` 才放弃本次等待；取消、异常或缺少确认都保留窗口。再次退出须重新检查。卸载时调用 `drafts.dispose()` 注销本管理器的检查。

1. 绑定时按 `slot.read().text` 还原当前输入。用户打字、清空或主动填入建议才调用 `slot.edit(text)`；重绘、还原和发送时程序清空不算编辑。
2. 用原输入框发送前，先保存对应 slot 并调用 `slot.begin(requestId, 原始未裁切文本)`。成功后再清框。已有待核输入或文本与最近一次 edit 不一致时返回 false，先核原号或当前输入。脚本代发或仅有附件不取走输入框草稿。刷新后按 `slot.read().pending` 的原号和原范围只读核对，不自动发送。
3. 原号确定已交或未交时，在原 slot 上调用 `slot.finish(requestId, 'committed' | 'not-committed')`。仍在途或结果未明就保留 pending。未交且没有新编辑时自动还原；另写过（包括重新打出相同文字或主动清空）则将原稿独立留在 returned。旧回执不能清除新稿。
4. pending 是 null 或 {requestId, text}，returned 是同形数组。玩家可复制。明确选择取回某条时用 `slot.restore(requestId)`，只有输入为空时可取回。主动放弃某条用 `slot.discard(requestId)`。两个方法都不处理仍在途的稿，也不发送请求。

## 运行行为

- 作品库以adapter的真实coverUrl展示封面，缺失/加载失败明确呈现无封面。简介仅按文本显示，标题全称保留。选中后选择原生会话再继续，不伪造进度或时间。
- 打开游玩/管理默认收起目录，明确展开/收起不重建原生frame或丢草稿。work/session ID、版本与文档加载细节在“运行诊断”中；错误与保存/恢复操作始终可达。

- 各已启用系统的目录和健康独立读取，一端失败不隐藏其他端。失败保留旧目录但明确标记「上次读取」。
- 相同原生 ID 在不同系统中独立，不按标题合并。继续会话必须精确匹配原生 sessionId。
- 切换前等待旧系统保存并关闭；失败保留原视图。新开不自动重试，不重复生成会话。
- 游玩/管理操作栏随所属容器吸附，原生输入获焦滚动后仍可正常关闭；不拦截原生focus、不增加关闭等待条件。长标题只在活动栏视觉两行，库/选择保全标题，动作按钮不被挤成窄柱。
- 新空库可从原生管理区导入/创建作品和设置连接；完成管理等待closeManager保存回执才卸载。原生编辑先在原界面保存或取消，再保存并关闭。
- 系统声明`managerOpenRequired:true`时，实际管理点击先关闭当前作品，再单次调用browser service的`openManager({runtimeId})`。gateway调用无参adapter.openManager，校验`{runtimeId,status:'mounting',view:{url}}`后才挂iframe；有此声明时可省略nativeHomeUrl。无声明的旧系统仍沿原静态管理URL路径，不新增调用。
- 已发管理打开请求但回执丢失、非法或URL被拒时，保原诊断与无iframe恢复区，不退回静态URL、不自动重发。刷新收到明确 `managerActive:true` 时恢复退出区；玩家点「恢复原生管理」后，`recoverManager` 只读同runtime当前状态及安全 `nativeHomeUrl`，挂回原URL/ticket，不调用openManager。旧Document已丢失时，新Document消费原attach/flush/detach/ACK后才完成「保存并退出原生管理」；未挂载预留仍可直接退出撤销。失败保管理与原错误，原作品关闭失败且管理尚未发出时只保原作品视图。详细行为见 `docs/native-manager-refresh-recovery-20261123.md`。
- 断连/定位故障保留当前视图；明确重载需确认未保存输入可能丢失，复用同URL/作品/会话，不再次new/open。
- 仅在 localStorage 存公开的上次 runtime/work/session 身份，用于列表中标记快捷续玩；不保存聊天正文、密钥或模型配置，存储失败仍可从原生列表继续。
- iframe 文档 load 不等于真实模型可用。统一前台的输入、取消及错误状态来自原运行快照；明确高级入口仍由原生界面显示。取消请求不冒成功，读取失败保留旧消息并提供明确恢复。
- 仅允许本批独立回环服务，与 shell 不同 origin；3080/3181/3280 固定拒绝。iframe 不加卡片级 sandbox，以免破坏宿主原生存储及高级编辑器。

验收需各已启用系统真实完成选作品→原生游玩→真实回复→关闭→同会话继续与故障恢复，并检查跨系统身份、导航和数据隔离。显式管理扩展另验点击至attach的停机保护、未挂载撤销及未知回执恢复。Mock只证明shell/网关契约，不证明原生兼容或视觉保真；截图禁止。
