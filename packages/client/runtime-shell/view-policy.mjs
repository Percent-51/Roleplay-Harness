/** 仅接受本批独立回环原生服务；与 shell 不同 origin 才能保持存储和宿主隔离。 */
export function nativeViewUrl(value, shellOrigin = null) {
  let url;
  try { url = new URL(value); } catch { throw new Error('原生界面地址无效。'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      || url.username || url.password || ['3080', '3181', '3280'].includes(url.port)) {
    throw new Error('原生界面必须使用本批独立的本机服务，不能连接旧实例或外部站点。');
  }
  if (shellOrigin && url.origin === shellOrigin) throw new Error('原生界面与客户端需要独立来源，避免存储和宿主权限混用。');
  return url.href;
}
