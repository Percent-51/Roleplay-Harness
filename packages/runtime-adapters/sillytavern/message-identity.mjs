const fail = message => Object.assign(new Error(message), { code: 'ST_PLAY_MESSAGE_IDENTITY' });
const fileId = value => typeof value === 'string' && value.length > 0 && value !== '.' && value !== '..'
  && !/[\\/\x00-\x1f<>:"|?*]/u.test(value);

function resourceOrigin(base) {
  const url = new URL(base);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.username || url.password || ['3080', '3181', '3280'].includes(url.port)) {
    throw fail('Original ST thumbnail requires the dedicated native resource origin');
  }
  return url.origin;
}

/** 同一原行直接投影；没有原身份的旧档不补猜。 */
export function projectStGroupProductRowIdentity(message, resourceBase) {
  const identity = {};
  if (typeof message.name === 'string') identity.name = message.name;
  if (typeof message.original_avatar === 'string') {
    if (!fileId(message.original_avatar)) throw fail('Original ST row avatar is not a native filename identity');
    identity.original_avatar = message.original_avatar;
    if (resourceBase !== undefined && message.original_avatar !== 'none') {
      identity.avatarUrl = new URL('/thumbnail?type=avatar&file=' + encodeURIComponent(message.original_avatar), resourceOrigin(resourceBase)).href;
    }
  }
  return identity;
}

/** gateway 只保可选原行字段；URL 必须与同一 snapshot 的执行资源来源一致。 */
export function validateStGroupProductRowIdentity(row, resourceBase, invalid) {
  const identity = {};
  if (row.name !== undefined) {
    if (typeof row.name !== 'string') invalid();
    identity.name = row.name;
  }
  if (row.original_avatar !== undefined) {
    if (!fileId(row.original_avatar)) invalid();
    identity.original_avatar = row.original_avatar;
  }
  if (row.avatarUrl !== undefined) {
    if (typeof row.avatarUrl !== 'string' || !fileId(row.original_avatar) || row.original_avatar === 'none' || resourceBase === undefined) invalid();
    let expected;
    try { expected = projectStGroupProductRowIdentity({ original_avatar: row.original_avatar }, resourceBase).avatarUrl; }
    catch { invalid(); }
    if (row.avatarUrl !== expected) invalid();
    identity.avatarUrl = row.avatarUrl;
  }
  return identity;
}
