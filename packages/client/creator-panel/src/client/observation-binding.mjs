/**
 * C 入口观察绑定（APP-HOST-01）。
 *
 * 原产品入口 index.ts 只从 Cordis 服务 `creatorPanelObservationBinding` 取绑定；
 * 默认没有该服务时返回空对象，install 不注入回调，原 Panel 行为不变。
 *
 * 服务形状（由 C 隔离域插件提供，真实运输成立后才有生产者）：
 *   {
 *     scope: { runId: string, projectId: string, observer: string },   // 本次可信 run
 *     sink: (snapshot) => Promise<void>,                                // 交同 run 的 finalize 消费
 *     onState?: (scope) => void,                                        // failed/revoked/inFlight 状态消费
 *     release?: (installed) => void                                     // 入口卸载时撤销
 *   }
 *
 * 未成立部分（需主控裁）：真实 sink 到监督器的运输、runtime scope 的来源
 * （每 run 由 loader/隔离 profile 注入，而不是构建期常量）。
 */

export function resolveObservationBinding(ctx) {
  if (ctx === null || typeof ctx !== 'object' || typeof ctx.get !== 'function') return {};
  let binding;
  try {
    binding = ctx.get('creatorPanelObservationBinding', false);
  } catch {
    return {};
  }
  if (binding === null || typeof binding !== 'object') return {};
  if (typeof binding.sink !== 'function') return {};
  const scope = binding.scope;
  if (scope === null || typeof scope !== 'object') return {};
  if (typeof scope.runId !== 'string' || scope.runId === '') return {};
  if (typeof scope.projectId !== 'string' || scope.projectId === '') return {};
  if (typeof scope.observer !== 'string' || scope.observer === '') return {};
  return {
    onPanelObservation: binding.sink,
    observationScope: Object.freeze({ runId: scope.runId, projectId: scope.projectId, observer: scope.observer }),
    release: typeof binding.release === 'function' ? binding.release : null,
    onState: typeof binding.onState === 'function' ? binding.onState : null
  };
}

/** 入口卸载时撤销本 run 观察；失败只记录，不改变原业务错误语义。 */
export function releaseObservationBinding(resolved, installed, log = () => undefined) {
  if (resolved === null || typeof resolved !== 'object' || resolved.release === null) return;
  try {
    resolved.release(installed);
  } catch (error) {
    log(error);
  }
}
