# 史官显式维护者入口 v1（主窗04:02实施裁决）

本合同为E50后端/C60作者页并行实施的共享接口，不宣称已实现。复用现有TemplateSession、author-server与workflow，不增server/journal，不让史官替代世界提交。默认关闭，原input.submit字段、回执和玩家页面不变。

## 宿主与公开接口

createTemplateAuthorServer/createTemplateAuthorSession接受可选historian配置。显式enabled:true才启用；宿主提供branchId、policyVersion、recapObserverId、strategyVersion、recapDir、generateText、relationsForSources、roleQueryFactory。两个函数均由可信宿主注入，不从HTTP正文制造知识或权限。relationsForSources({sourceProjection,selections})返回既有relations；roleQueryFactory({sourceProjection,recapId,score})返回既有roleQuery。不默认observer/策略/权限/模型，不自动猜关系。recapDir为宿主指定已存在绝对目录；不允许HTTP传路径。

GET /api/state沿原result增加可选historian：{enabled,status,version,maintainId,recapId,roleBlocks,errorCode}。未配置时省略，前端不显示操作。只有固定白名单投影，不返回role正文、paths、provenance、stack、原错误或token。status限定needs-selections/idle/maintaining/saved/read/invalid/saved-consume-failed/generation-failed/file-conflict/failed/closed。roleBlocks是块数量，不是完成质量或角色语义证明。

POST /api/event按type分别检查精确字段，不扩大input.submit可接受字段：
- historian.maintain：type,maintainId,epochId,recapId,score,selections。
- historian.read：type,maintainId,recapId,score,selections。只读消费现有recap，不提交、不generate、不写文件。
selections必须显式非空[{sourceId,requestId}]，复用实际adapter校验，不从conversation枚举，不把sourceId当身份认证。sourceRefs由真实sourceProjection导出。
maintainId/recapId使用1–80位ASCII字母数字、下划线、连字符；recap文件名为recapId+'.json'，不允许子目录、绝对路径、点段。epochId复用既有非空字符串合同。score必须有限数，不自创0–1限制。
成功返回{ok:true,result:{historian:上述投影}}；可判定操作失败返回{ok:false,error:{code:固定公开码,message:固定提示},result:{historian:上述投影}}。鉴权/路由/非法payload沿既有HTTP错误风格，不把任意私有error.code直接公开。无配置或page=player拒绝维护事件且不披露史官；只有作者页允许。capability/Host/Origin原门不变，不能声称新增多用户角色认证。

## 行为、所有权与失败

首个有效维护/读取时延迟创建唯一workflow child，之后refresh同一child。源解析与宿主关系策略明确完成后才生成，generateText由宿主负责；Mock是测试注入，不内置真实模型。同一次maintenance不与另一次maintenance并行；重复maintainId在当前adapter生命周期拒绝并零新生成，不承诺跨进程持久幂等，不新增journal。新的显式操作须新maintainId。

史官有自己的在途状态，不用它锁住input.submit；disabled/失败不撤销已提交世界、不导致玩家重试。关闭保持原适配器等待自己拥有的在途Promise再关TemplateSession的语义，不承诺取消模型；closing期间不接收新维护，最终closed，不复活界面。保留原close与memory-store缺close诊断。

生成失败、wx冲突、保存成功后消费失败必须区分。不能仅看目标文件存在就推断本次已保存；必要时在原workflow中给保存成功后失败附最小本地persisted事实，保留原错误/cause，不能另造writer或绕过wx。文件已保存时只能显式historian.read或新recapId维护，不自动覆盖/重生成。未生成时不伪称保存。

## 作者页

只在原作者页新增一个史官维护区：手工明确输入sourceId/requestId映射（每行一对）、maintainId、epochId、recapId、score，按钮“生成并保存回顾”“只读核对已有回顾”“刷新状态”。默认不填策略/score等业务假值；说明显式维护、不等世界提交。所有正文用textContent，不渲染HTML。进行中禁本区双点，不禁玩家输入；失败保持表单，不自动重试；网络未知只提示读取核对，不能假称未保存。dispose和迟到响应不得复活界面。

新模块/browser/author-historian-panel.mjs由E加入现有静态白名单，C负责模块与author-host装配；不修改player-host和制作panel。未知或无historian字段保持原页面行为。

## 验收与非目标

E：真实TemplateSession+memory-store+原HTTP+原workflow/source/recap，Mock仅业务harness/generator；双回合显式维护、只读重开、错误分层、重复操作零多调用、世界不回滚、清理保原错。C：轻DOM/可控transport正负向、双点/迟到/网络未知/无配置；E未最终前不运行其在写模块。之后另做真实HTTP整链独审。当前不执行包、SQLite、真实模型、浏览器，不代表正式游戏已全部通过。
