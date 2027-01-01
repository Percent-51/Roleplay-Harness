# 《雨痕放映室》｜独立作者程序作品

你来地方声像档案馆协助一次旧片放映。修复师顾见潮想在今晚放映前核清一条含糊的说明，而捐赠者的家人只想听见祖母的声音。玩家可以先同顾见潮谈这两种期待，也可以先在个人检视页排列四张公开扫描件。谁是谁、如何署名、是否愿意公开，都留给实际交谈和查证。

## 本版行为合同

- 作品代号 `raintrace-screening-room`；v1 为 `1.0.0`，v2 为 `1.1.0`。人物有自己的目标和不愿越过的证据边界，程序不替他答应、签字或知道玩家的私笔记。
- 程序只处理个人数字检视页：按扫描件印在边缘的冲印序号排列，精确指出顺序冲突和缺号。它不拼接胶片、不放映、不公开笔记，也不把冲印顺序说成拍摄时间或历史真相。
- `sequence.check({frameIds})` 校验四件是否各出现一次、是否依序排列；成功仍明确缺少第19号。错误顺序、缺件和重复均不产生已核序列。
- `sequence.pin` 只收进已经核过的个人检视笔记；条件不足或重复固定拒绝，保原笔记。两个动作完整条件均由程序核定，因此明确 UI 操作选 `program-only`。普通自然输入仍走原 Team；涉及人物或现场的新判断不在程序权限内。
- 只读 `inspection` 为0模型；动作和同 `requestId` 的原正文、程序状态同次提交。没有第二世界钟、食水、积分或物理资源账。
- v2 是作者实际改稿：把缺号从一行反馈提升为保存前的明确确认，`sequence.pin({gapAcknowledged:true})` 才可固定，笔记保存“第19号未见”的限定语。`false` 拒绝。v1 保留原参数和原绑定，不热换旧档。

## 从原中文稿取得两个准确 Work

`content-v1.md` 是完整四类稿；`revision-v2.md` 是针对准确v1的局部改稿。`work-v1.json`、`work-v2.json` 是原 `prepareAuthorWork` 输出，不手补字段。v2沿原工坊选 `baseVersion:'1.0.0'`，另行预览、确认和发布，得到新副本。

```js
import { resolveAuthorPrograms, getRainroomWork } from './entry.mjs';

// 并入①原owner启动options；不创建第二owner，不把JavaScript交浏览器。
const authorOptions = { authorWorkshop: true, resolveAuthorPrograms };

// 只有无其他owner时才由宿主自行装配Runtime；此入口本身只返回静态组合。
const work = getRainroomWork('1.0.0');
const workPrograms = resolveAuthorPrograms(work);
```

resolver接收编译器的完整 Work，逐字段与本包登记版本比较（对象键顺序不影响，数组顺序与全部值均影响）。本作同id未登记版本抛 `INDEPENDENT_AUTHOR_VERSION_UNREGISTERED`；同id/version任何完整内容漂移抛 `INDEPENDENT_AUTHOR_WORK_DRIFT`。只有其他未登记作品返回 `undefined`。原factory、Schema和binding错误继续原样传播。

`createRainroomPrograms(work)` 是纯受信factory，使用原 `createWorkPrograms/createCooperativeWorkPrograms`；`entry.mjs` 是生产包静态消费入口，不导入测试fixture或研究目录。`ui.mjs` 只用原SDK发动作并把原只读面映射为中文 `variableState/stat_data`，不自建HTML、状态更新器或故事流。

## 这轮检查与作者观察

在仓库根运行：

```powershell
node --test tests/cooperative-rp-runtime/independent-program-author-20261123.test.mjs
```

本检查专测本作：中文完整稿与局部改稿的准确编译、原workshop/registry/owner发布、原UI SDK动作、同request正文、自然输入的稳定Mock岗位边界、异常与条件不足、正常close和新Node同盘恢复。它不重跑旧workshop事务/replay矩阵。模型全部Mock；Runtime、Tool和SQLite为实际实现。实际命令、退出码、错误和证据目录记录在父交接 `INDEPENDENT-PROGRAM-AUTHOR-WORK.md`。

按指南可完成：人物底子与眼下目标分写、两种自然入口、私见线索的读权、中文完整导出和局部改版。指南的四类栏目足够本作，没有新增栏目。

必须写受信JavaScript的部分：输入Schema、序列算法、个人读面、准确组合resolver。仅中文稿不能让工坊自动发现或安装这些附属件；宿主仍须静态登记。本轮体验是“作者按指南写稿并在源码原入口检查”，不是产品UI易用性验证。自然真人／真实模型旅程、①桌面挂载与全宿主cold仍由后续消费者完成。

## 作者自有检视页资源增量

`ui-source.mjs::resolveAuthorUiSource(work)`按准确完整Work返回v1/v2的受信source inventory；入口 `document.mjs::mountRainroomWorkDocument` 复用原文档生命周期，`panel.mjs` 提供四个有序下拉框与v2真正boolean确认。CSS沿个人检视纸页的低干扰HUD层级，不加游戏正文输入框。

宿主以原owner的 `getBindings` 接通 `createCooperativeAuthorUiResources`，并用原native `ctx` 创建 `createNativeCooperativeAuthorUiResourceInstaller`；追加 `authorProgramResourceRead/authorProgramCommittedRead/authorProgramRecoveryRead` 三个名字到原HTTP `extraMethods`，不覆盖历史资源方法。cap由 `getCapability()` 取得，返回undefined时不公告。完整接法见本轮父交件 `AUTHOR-PROGRAM-UI-PRODUCER-WORK.md`。

冷恢复只从HTML受信原账身份初始化本地查询锁，逐项调用原 `client.recover(requestId)`，不重发参数；全部原请求终态前不允许新动作或正常关闭。原四RPC与共享controller/lifecycle不变。资源每次重新开文档给新grant/channel，原host dispose等安装收束并释放exact routes。

本增量专测命令：`node --test tests/cooperative-rp-runtime/clean-author-program-ui-producer.test.mjs`。原Runtime/Tool/SQLite与Mock native/DOM检查通过；DOM不是实际视觉检查，原9件内容及程序已准结果不重做。①/⑥仍需接入原页面、实际typed输入/同request回显与整宿主cold。
