import { inspect } from 'node:util';

/** 产品停止只走当前Host已有IPC；监听生命周期由当前Cordis scope持有。 */
export function installProductStopControl(scope, controller, channel = process) {
  if (typeof controller?.stop !== 'function') throw new TypeError('产品入口缺少controller.stop。');
  let pending;
  const stop = () => {
    if (pending) return pending;
    const task = Promise.resolve().then(() => controller.stop());
    pending = task;
    task.finally(() => { if (pending === task) pending = undefined; }).catch(() => {});
    return task;
  };
  const send = response => {
    if (channel.connected === false || typeof channel.send !== 'function') return;
    channel.send(response, error => { if (error) console.error(error); });
  };
  const listener = message => {
    if (message?.type !== 'product-stop' || !Number.isSafeInteger(message.requestId)) return;
    const requestId = message.requestId;
    void stop().then(() => send({ type: 'product-stop', requestId }), error => {
      // 完整原错误诊断保留cause与stopEvidence；IPC可序列化对象另供shell恢复Error属性。
      const original = error instanceof Error ? error : new Error(String(error));
      send({ type: 'product-stop', requestId, error: original.message,
        failure: { name: original.name, message: original.message, stack: original.stack,
          ...(typeof original.code === 'string' ? { code: original.code } : {}),
          ...(original.stopEvidence === undefined ? {} : { stopEvidence: original.stopEvidence }) },
        diagnostic: inspect(error, { depth: null, breakLength: 120 }) });
    });
  };
  scope.effect(() => {
    channel.on('message', listener);
    return () => channel.removeListener('message', listener);
  });
}
