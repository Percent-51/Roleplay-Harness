import { ST_PLAY_MESSAGE_ID } from './unified-play.mjs';

export const ST_NATIVE_MESSAGE_COPY_IDENTITY_REVISION = 'native-message-copy-identity-r1';
const marker = 'worldRuntimeNativeMessageCopyIdentity';
const anchor = `        const clone = structuredClone(chat[this_edit_mes_id]);
        clone.send_date = Date.now();`;

/** 在固定原生复制回调中为副本续接一个新ID；不改原消息、正文或确认/保存链。
 * 只供完整固定源的统一工厂冷接线，普通原生代理及低层旧调用保持原条件。 */
export function projectSt119NativeMessageCopyIdentitySourceCandidate(source) {
  if (typeof source !== 'string' || source.includes(marker) || source.split(anchor).length !== 2) {
    throw Object.assign(new Error('Fixed ST native message-copy source anchor missing, repeated or already projected'),
      { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  const key = JSON.stringify(ST_PLAY_MESSAGE_ID);
  return source.replace(anchor, `${anchor}
        // ${marker}: a confirmed native copy is a new message, not the original identity.
        if (clone.extra && Object.hasOwn(clone.extra, ${key})) {
            clone.extra[${key}] = globalThis.crypto.randomUUID();
        }`);
}
