# 制作动机会话直接模块合同 v1

适用任务：`Codex-Creator-v3-wave02`，由 `Codex-Creator-v3-wave04` 补全事件核对与关闭生命周期。本合同只实现固定自产中性作品中人物 a 的 motive 技术闭环，不将最终制作产品缩减为单字段工具。不是完整制作包、UI 桥、导出、游玩或真实模型验收。

## 公开接口

`scripts/creator-motive-session.mjs` 导出：

- `createCreatorSession({dataRoot, call, dependencies?})`：在不存在的绝对 dataRoot 创建私有项目并取得独占写权；父目录须存在。
- `openCreatorSession({dataRoot, expected, call, dependencies?})`：用已知 checkpoint 重开。expected 必须包含 projectId、sequence、headSha256、version、candidateSha256，且与完整验证后的磁盘头完全相等。
- `inspectCreatorProject({dataRoot, projectId})`：只读验证项目/连续记录/源/全部候选，返回状态和 checkpoint；不获取写权，不忽略损坏，不自动打开或重发模型。
- `CreatorSessionError`：本模块合同错误。原模型错误直接抛回同一对象；保存错误用 cause 保留原对象，并给出 stage、attemptPath、residualFiles 与提交状态。

会话接口：`getState()`、`propose(authorInput)`、`revise(binding, motive)`、`reject(binding, reason)`、`confirm(binding)`、`reconcile()`、`close()`。除 getState 外均返回 Promise；状态快照不暴露内部可变引用。call 是必传的 `call(agentId, messages)` 双参依赖，本批只有 Mock。

运行工作目录须为仓库根；现有 runDraft/runPreview 的固定路径依赖此条件。不得通过临时 chdir 改变其他调用的工作目录。仅使用本卡明确的两份固定 fixture 和三个固定数据模块。导入没有 CLI main、网络或自动执行副作用。

## 提案与作者分层

主 agent ID 为 `creator-motive`，定义为 `packages/harness-v1/creator-motive-v1/agent.md`。messages 仅含定义、当前场景/地点/规则、人物 a 的姓名/动机/旧承诺、作者本轮要求、明确要求/已确认/被拒绝分层记录。不包含其他人物、knowledge、初态、旧 crew 全量预览、凭据、路径、宿主确认权限或私有身份。

call 返回严格 JSON 文本，仅允许自有字段 personId 与 motive；personId 必须 a，motive 必须非空字符串。Markdown 围栏、动作对象、额外字段、其他人物、无效 JSON 都明确失败，错误带 rawReply；JSON 解析错误保留 cause。不把输出中的任何字符串当代码执行，也不靠关键词猜测作者文本是不是代码。语义质量不是此结构校验的证明。

提案以 createDraft 计算纯候选与 before/after/differences，尚不调用 runDraft/runPreview。作者原要求、建议（含模型或作者修订来源）、拒绝理由、已确认决定分别记录。新要求使旧提案失效；修订保留 proposalId，但最终 motive 进入 digest，旧确认不能提交新文本。关闭重开后旧建议仅作未采用的历史，不恢复为可确认提案。

binding 由宿主产生，精确包含 projectId、sessionId、requestId、proposalId、baseVersion、baseCandidateSha256、digest。digest 绑定这些身份及最终 personId/motive。模型不生成绑定或路径。确认前在同一串行边界检查完整 binding 和当前项目版本/候选；同一会话已完成的完全相同确认返回 alreadyCommitted，不再次写入。旧会话或其他绑定拒绝。

## 并发与关闭

作者状态变更与磁盘操作共用一个串行队列；模型等待在队列外。新要求和 close 使之前的模型响应失效；原调用不会被假装取消，迟到成功报 STALE_RESPONSE，迟到失败仍保留原错误但不修改状态。无自动重试或模型降级。

已有 uncertainty 时，close 明确以 COMMIT_UNKNOWN 拒绝，不进入 closing、不释放 owner、不返回可重开 checkpoint；会话仍可由作者显式 reconcile。close 不会自动核对、重试写入或重放模型。

没有 uncertainty 时，close 立即进入 closing，使新操作/未开始的排队操作失败；已开始的确认保存收敛后再次检查 uncertainty，只有结果已知才释放写权。如果等待中的保存产生未知提交，close 同样 COMMIT_UNKNOWN 拒绝，保留 owner 并退出 closing，允许显式 reconcile 后再次 close。已启动 close 对旧模型响应的失效不可撤销。其他 owner/释放错误不自动修复。

close 不等待模型返回，重复 close 共享在途关闭或读取同一已关闭结果。成功返回的 checkpoint 对应已知完整提交头。未解决的损坏不会被 close 修复或删除。panel 若已观察 closing，按其终态合同不复活；拥有者可以在核对完成后销毁并重新挂载部件，不能由 session 擅自改变部件所有权。

单项目 owner.lock 独占，冲突明确失败，不偷锁。正常 close 将锁原字节独占保存到 owners/ 下再移除锁文件；此删除只作用于已备份的本会话锁。进程崩溃遗留锁须由后续明确的管理流程处理，本模块不推断 PID 过期并自动解锁。

## 私有项目与提交

项目使用不可变 project.json、连续 records/ 下的新文件、每次保存新的 attempts/ 目录。记录依次绑定 projectId、sequence、previousSha256 和事件。所有记录以 wx 新建，记录本身是该事件最后的提交标记；没有第二个可变 latest 指针。

创建 source/initial 身份后，记录请求、建议、作者修订/拒绝。确认时依次执行真实 runDraft、runPreview、loadParent 与候选/预览身份后验，再写 confirmed 记录。confirmed 记录包含候选相对目录、五个产物的 bytes/hash 和绑定。只有最终记录写入且读回验证后，项目版本才增加。所有公开候选状态附 applied:false、runtimeVerified:false；不把这两个字段添加到作品 content。

恢复逐项验证连续编号、链 hash、事件语义、版本、a-only 候选内容、source/initial、candidate/change/materials 身份和五个文件的 bytes/hash。拒绝路径越界/符号链接、缺失/损坏/陈旧 checkpoint，不跳过坏记录或按文件时间猜 latest。哈希用于一致性与身份绑定，不是抵御可任意重写整个目录的攻击者的签名。

候选/预览失败会保留实际残留，旧提交指针和项目版本不前移。记录写入或读回状态不确定时，会话阻止进一步写入；reconcile 只读核目标记录和完整链：完整匹配则接纳已证提交，文件确实不存在且旧头相同则报告 not_committed，部分文件/冲突仍失败并保留原写错误。不会盲目重复 runDraft/runPreview。其他步骤失败后的再次确认必须是作者显式调用，且新 attempts 目录不覆盖旧残留。

### 显式核对的事件语义

会话只依据 store.reconcile 返回的已验证 status/event 恢复，不猜最后文件或重算另一套记录格式：

| 事件 | committed 后的会话 | not_committed 后的会话 |
| --- | --- | --- |
| requested | 保留已证明确要求；无当前提案，不补发模型 | 不增加明确要求；无新提案，不恢复旧模型请求 |
| proposed / model | 同会话恢复准确 motive、binding 和 before/after，可供作者明确确认 | 不生成未落盘提案；本轮请求保留，作者可另发新请求 |
| proposed / author | 恢复作者修订后的准确文本及新 digest；旧 binding 不可确认 | 保留失败前已落盘的合法提案及旧 digest，不采纳未落盘修订 |
| rejected | 保留拒绝理由，清理当前提案 | 保留失败前合法提案，作者可以再次明确拒绝或确认 |
| confirmed | 接纳已证候选/版本，清理提案；重复确认只读，不重复 draft/preview | 保留失败前合法提案/版本与实际残留；仅作者明确再次确认才另开尝试 |

新请求在通过写前权限/磁盘检查后、尝试写 requested 前即使旧模型请求与旧提案失效；即使 requested 最后未提交，也不复活旧请求/旧提案。旧模型迟到只报原错误或 STALE_RESPONSE，不得在核对后写入。revision/reject/confirm 的未提交失败不使原有合法提案凭空消失。

no_uncertainty 是状态不变的只读操作，不取消当前模型等待或提案。坏链维持 uncertainty，保留原恢复错误的 cause 与 writeError，不清理提案、不释放 owner；close 继续拒绝。committed proposed 的恢复仅限原同会话，真正重开新会话仍不恢复历史建议为当前可确认提案。

## 测试边界与限制

dependencies 只为直接测试提供 draftImpl、previewImpl、writeRecord 三个可回放替换点；正常路径均调用原数据函数。draftImpl/previewImpl 可返回 Promise；writeRecord 是同步新文件写入函数，必须在返回前完成或抛错，不能传入异步实现。依赖对象在建立会话时捕获，后续外部修改不能偷偷换实现。接口不提供 shell、工具注册、包运行或任意资源读取。

本模块 call 返回 JSON 字符串；未来若接宿主返回 `{text,...}` 的调用口，应由明确适配器提取 text，不能误称当前已经直接接入 runtime。模型结构化拒绝/澄清消息不在此版本输出合同内；超范围作者要求须由外层能力说明明确告知，不能将保守文本建议当作超范围任务已完成。

已有 runDraft 内部命令参数解析会拒绝以 `--` 开头的 motive；本模块不静默改写此文本或修改旧 API。提案可显示，确认时保留该原错误及未提交状态，后续若需支持须另审旧函数的结构化入口。

本批验收必须包含两轮真实 Mock call/真实磁盘保存/关闭重开，以及绑定、迟到、错误、残留、篡改与并发断言；Mock 不证明模型质量。旧作者服务/UI冻结，未来集成须使用本模块同一队列，不并行维护第二保存路径。本批不生成 manifest/entry/UI、不调用 exportCandidate/build/openInstance/runTurn、不改旧 pin/trust。
