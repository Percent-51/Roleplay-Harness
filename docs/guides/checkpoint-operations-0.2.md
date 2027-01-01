# 0.2离线partition操作的可信结果

main只接受原ops亲自观察执行成功后的结果，不按快照目录或普通复制回执推断成功。使用`packages/desktop-release/checkpoint-operations.mjs`的`createCheckpointOutcomeOperations`，其`execute`和`readTrustedExecutionOutcome`沿已准接口保持。

```js
import { createCheckpointOutcomeOperations } from '../../packages/desktop-release/checkpoint-operations.mjs';

const ops = await createCheckpointOutcomeOperations({
  journalRoot, // 原main-owned完整checkpoint意图账私有目录
  outcomeRoot, // 原Track B私有恢复根内结果账；不得来自renderer
  productId,
  authorizeOutcomeRead,
  withExclusiveProductOperation,
  withOfflineProduct,
});
// 供原core controller与恢复source读取；不向renderer公布这个工厂。
const readTrustedExecutionOutcome = ops.readTrustedExecutionOutcome;
// 原main准入完成、同代产品正常退出后，原ops显式调用一次。
const receipt = await ops.execute(operationId);
```

## 原运维必须供应的三个能力

- `authorizeOutcomeRead({productId,operationId,accepted})`核本产品完整generation/operation和当前原读取权限；不能只比较renderer自报字符串。
- `withExclusiveProductOperation({productId,operationId},work)`持有原排他生命周期，整个core copy期禁止重启产品；其最终释放Promise也必须fulfilled，之后才发布ops成功。
- `withOfflineProduct(accepted,work)`供应原`rph-normal-product-exit/v1`完整proof以及同步`assertStillOffline():true`、restore的`assertTargetNeverOpened(path):true`。proof须同accepted的scope/nativeRevision/generation，正常stop/admission/drain/source退休/真实guest销毁/全部同代退出均true，forcedStop false。

当前旧恢复脚本只有错误退出证据`normalStopProven:false`，没有可直接绑定的正常offline/exclusive consumer。它们不允许启用此能力。工厂不会制造证明、从mtime/PID absence猜正常退出，或复制Ego profile/用户partition。

## 执行、持久读取与失败

原core execute与排他wrapper都fulfilled，才发布exact `{status:'completed',receipt}`；临时wx/fsync/close正文和delivery正文都成功后，同目录同卷原生`fs.link`作为最后发布动作，之后不await日志。下代ops读两完整正文equal且准入匹配，返回completed/failed/unknown；snapshot残件没有权威。

publication失败保unknown；原主Error同对象，诊断附加与隔离失败独立保护，包括不可扩展Error。failed/unknown/no-record不恢复，不自动retry/resave；新操作必须重新走原main准入。末端link要求原生Node本地FS同目录同卷，不支持多步远程publication替代；Node公开FS不保证Windows目录元数据断电durability。

## 构建与验收

`checkpoint-operations-supply.mjs`只读正式两件完整源码，返回source-only闭包供下代main构建；它不接用户目录、不启动任何执行，不把sourceOnly误签main已接。运行依赖是同目录`browser-storage-checkpoints/index.mjs`及Node标准库，无新daemon/DB。

`tests/desktop-release/checkpoint-operations.test.mjs`提供已准14场原测试工程位置，隔离fixture仅位于其test目录；`checkpoint-operations-supply.test.mjs`定点核import闭包/正文以及正式工厂缺真实依赖时不执行。原14场有效证据复用，工程化仅运行必要import/supplier消费，不重core矩阵。

本能力属于0.2，不进入R8。真实main intent/normalquit排他consumer/完整Electron partition恢复与cold仍是后继实际接线和验收。