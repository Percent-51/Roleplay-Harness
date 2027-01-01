const BEFORE = 'const ack = await connector.stop();\n      if (!usage.crossProcess || !connector.readState().shutdown) await host.stopOriginalNormalGracefully';
const AFTER = 'const ack = await connector.stop();\n      if (ack.kind === "unscoped-owned-resources") await host.prepareProductStop();\n      if (!usage.crossProcess || !connector.readState().shutdown) await host.stopOriginalNormalGracefully';

/** 无作者 checkpoint 的正常游玩也须先收到产品资源停止回执，再销毁 Host。 */
export function projectNormalUnscopedStop(source) {
  if (typeof source !== 'string') throw new TypeError('Expected compiled Desktop main source');
  const at = source.indexOf(BEFORE);
  if (at < 0) {
    // 未接入 normal lifecycle 的原构建保持原合同。
    if (!source.includes('async function beforeNormalQuit(')) return { source, changes: [] };
    throw Object.assign(new Error('Normal quit source changed; expected one original connector/graceful-stop seam'), { code: 'DESKTOP_SHELL_SOURCE_CHANGED' });
  }
  if (source.indexOf(BEFORE, at + BEFORE.length) >= 0) throw Object.assign(new Error('Ambiguous normal quit seam'), { code: 'DESKTOP_SHELL_SOURCE_CHANGED' });
  return { source: source.slice(0, at) + AFTER + source.slice(at + BEFORE.length),
    changes: [{ kind: 'unscoped-product-stop-before-host-disposal', start: at, before: BEFORE, after: AFTER }] };
}
