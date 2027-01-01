/** The same finite port contract is consumed by gateway, transport and controller. */
export const PLAY_PORT_METHODS = Object.freeze(['playStatus', 'playOpen', 'playRead', 'playSubmit', 'playCancel', 'playAction', 'playClose', 'playCloseOutcome', 'playFork', 'playExport']);
export const PLAY_READING_METHODS = Object.freeze(['playOpen', 'playRead', 'playClose']);
export function readPlayMethods(status) {
  if (status?.playMethods === undefined) return undefined;
  const value = status.playMethods;
  if (!Array.isArray(value) || new Set(value).size !== value.length || value.some(method => !PLAY_PORT_METHODS.includes(method)))
    throw Object.assign(new Error('运行端口能力公告无效'), { code: 'INVALID_RUNTIME_REPLY', publicMessage: '运行端口能力公告无效' });
  return Object.freeze([...value]);
}
export function supportsPlayMethod(status, method, port) {
  const methods = readPlayMethods(status);
  return typeof port?.[method] === 'function' && (methods === undefined || methods.includes(method));
}
/** Optional ordering belongs to the existing status, not to a browser-issued grant. */
export function readForkOrder(status) {
  if (status?.forkOrder === undefined) return 'after-close';
  if (!['before-close', 'after-close'].includes(status.forkOrder))
    throw Object.assign(new Error('分叉顺序公告无效'), { code: 'INVALID_RUNTIME_REPLY', publicMessage: '分叉顺序公告无效' });
  return status.forkOrder;
}
