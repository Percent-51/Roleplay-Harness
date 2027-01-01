# 0.2离线完整partition checkpoint核心

玩家创建游戏分支时，先登记操作，再正常退出整个产品。离线executor保存完整partition，新进程只能激活真实completed的恢复目标。不会将行/schema导出称为完整游戏快照。

```js
import {
  createPartitionCheckpointController,
  createOfflinePartitionExecutor,
} from './index.mjs';

// main拥有，journalRoot沿已有产品私有目录；不是renderer参数。
const controller = await createPartitionCheckpointController({
  journalRoot,
  resolveCheckpointIntent, // 原Realm owner/issuer/grant/lease/native revision验证
  resolveRestoreIntent,    // 原分支权限/CAS/目标分配验证
  authorizeRead,           // 旧operation读取仍须本产品权限
  readTrustedExecutionOutcome, // 原可信ops最终结果，不从目录推断
});
const { operationId } = await controller.requestCheckpoint(owner, {
  grantId, leaseId, expectedNativeRevision,
});
// 此时只有pending，没有checkpointId。

// 原正常退出链完成后，外部Track B拥有独占offline期间。
const executor = await createOfflinePartitionExecutor({
  journalRoot,
  withOfflineProduct, // 不创建daemon；复用既有正常stop proof/禁止重启消费者
  readTrustedExecutionOutcome, // restore source同样核原ops最终结果
});
const receipt = await executor.execute(operationId);
// Promise已fulfilled；只有此刻原ops caller才可沿其真实结果机制登记成功。
await trustedOps.recordExecutionOutcome({
  operationId, accepted: receipt.accepted, outcome: { status: 'completed', receipt },
});
// 此写方是主链依赖用法，不是本模块创建的数据库/daemon。
// reject时保原Error/诊断并由原ops记failed；不得从目录回读文件登记success。
const completed = await controller.readCheckpointOperation(owner, { operationId });
// completed.checkpointId是另一个opaque ID；意图ID不直接作为快照ID。

// 下一main代际接受B分支目标。目标目录必须不存在且从未被Electron打开。
const restoring = await controller.requestRestore(owner, {
  checkpointId: completed.checkpointId,
  targetScope, expectedTargetRevision,
});
// 该代际再次正常退出后，外部executor执行restoring.operationId。
// 真实completed + activationReady:true后才重启激活B。
```

## 可信输入一次供齐

两个intent resolver返回：

- `scope:{instanceId,runtimeId,workId,sessionId}`、`nativeRevision`（原已提交宿主版本）。
- `browserCheckpointRevision:1`、准确`electronVersion`、产品定义`storageFormat`、批准`stableOrigins`。
- `partition`、`storageRoot`、`storagePath`：从原main私有`persistentStorageForBackup()`对应partition的`getStoragePath()`取，不能从query或renderer取。
- `generation:{productId,main:{pid,creationTime,executable},children:[...]}`：准确全部同创建代际产品进程。
- `assertCurrent():true`：同步同时核当前owner/issuer/scope/native revision；不许仅核lease字符串。
- restore另给`sourceNativeRevision`，与原checkpoint匹配；`nativeRevision`核目标CAS。实例/runtime/work不跨，session可为新分支。

`withOfflineProduct(accepted, work)`在外部运维已核同代正常退出后调用`work({proof,assertStillOffline,assertTargetNeverOpened})`。proof使用`rph-normal-product-exit/v1`，完整generation/scope/nativeRevision须等accepted；`normalStopProven/ownedProcessesExited/admissionClosed/drained/sourcesRetired/guestsDestroyed`全true，`forcedStop:false`。两个同步assert只有明确true成立；整个work在既有排他操作锁内阻止重启。此核心不自行查PID、kill或铸退出证据。

## 文件和失败

- `accepted.json`意图正文必须同`acceptance-confirmed.json`准入完成确认相等；`acceptance-failed.json`优先拒，无确认不能执行。`execution.json`是durable in-progress单次尝试锁；failed或partial不能重执行。新的显式操作必须重新走原main准入。
- `completed.json`/`execution-confirmed.json`只是候选复制证据，即使两文件全在也不能授成功权。`readTrustedExecutionOutcome({operationId,accepted})`必须来自原可信ops观察execute Promise fulfilled后记录的exact `{status:"completed",receipt}`。缺失/unknown/failed拒激活，原failed文件优先；跨启动仍从原ops持久结果恢复，不从残件重建成功。
- execute返回完整private候选receipt（含路径与accepted），仅可信ops caller可接；公开read/checkpoint source/restore共同核ops结果与文件receipt exact关联。core不在throw之前登记成功，正常完成且ops结果齐后可读completed。
- checkpoint完整树保存到`snapshots/<checkpointId>/partition`，私有`operation.json`仅关联原operation；必须对应真实completed回执才可恢复。
- restore先完整私有staging，再mkdir排他保留新目标，分块复制/fsync/逐Buffer读回；支持不同卷，不以rename覆盖空目录。原checkpoint和staging保留。
- 所有文件含空目录、数据库、Blob/LevelDB原件都复制。链接/特殊文件拒绝；不做hash。
- 主Error同对象throw；诊断/close失败放`checkpointDiagnostics`，失败记录保主code/message。诊断落盘失败保原主Error；不吞错误继续激活。
- 完整write后close或rename失败会隔离可能落盘的完成记录；不删除原源/目标、不自动重试。
- runtime覆盖声明是`completePartitionFiles:true`，`indexedDB/localStorage/sessionStorage:false`。前者是文件证据，后两浏览器能力等真实Electron退出/续写cold实测，不借SQLite/fakeIDB转签。Windows目录元数据断电durability未由Node公开FS保证。

## 验证和后继

`node --test tests/multi-runtime/browser-storage-checkpoints/offline-partition.test.mjs`

原15个隔离FS/真实SQLite/真实fakeIDB场有效证据复用，R1另运行 `--test-name-pattern="R1 authority"` 两个完整模块FS反例2/2（含正常完成确认对照），不重复SQLite/fakeIDB场。R2另运行 `--test-name-pattern="R2 trusted outcome"` 两场2/2验证execution-confirmed尾失败+所有诊断失败仍unknown，以及caller真正fulfilled后精确结果读权。原证据覆盖正常退出拒、同代/CAS/Origin/格式、partial/Error、复制尾失败、完成记录尾失败、目标竞争/旧目标、A/B独立续写。真实SQLite写100删除后copy恢复下一101，index与Blob完整，rollback后生成器保持；fakeIDB独立transaction oracle同样101且Blob/index保持，但仅内存factory，不是Electron partitioncold。

①下一集成原main意图resolver、Track B正常stop/离线排他消费者及可信ops最终结果持久读写；②保分支checkpoint/native版本引用；③明确切换需要重启。完成接线后真实原卡新目标续写/再次正常cold才验浏览器覆盖。本模块不进入R8冻结图。
