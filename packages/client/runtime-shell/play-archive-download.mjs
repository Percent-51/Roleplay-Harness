/** The native ZIP is delivered byte-for-byte; old JSON callers keep their format. */
export function playArchiveFile(archive, { Blob = globalThis.Blob, decode = globalThis.atob } = {}) {
  if (archive?.format !== 'unified-play-archive@1') throw new TypeError('完整存档回执无效');
  let blob, filename;
  if (archive.download !== undefined) {
    const value = archive.download;
    if (!value || typeof value.filename !== 'string' || !value.filename.endsWith('.zip')
      || /[/\\:\x00-\x1f]/u.test(value.filename) || value.mimeType !== 'application/zip' || value.encoding !== 'base64'
      || typeof value.base64 !== 'string' || !value.base64 || value.base64.length % 4 !== 0
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.base64)
      || !value.manifest || typeof value.manifest !== 'object' || Array.isArray(value.manifest)) throw new TypeError('完整ZIP存档回执无效');
    const raw = decode(value.base64), bytes = new Uint8Array(raw.length);
    for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new TypeError('存档不是原ZIP字节');
    blob = new Blob([bytes], { type: value.mimeType }); filename = value.filename;
  } else { blob = new Blob([JSON.stringify(archive, null, 2)], { type: 'application/json;charset=utf-8' }); filename = '完整存档.json'; }
  return { blob, filename };
}
export function downloadPlayArchive(archive, { document = globalThis.document, URL = globalThis.URL, Blob = globalThis.Blob,
  schedule = callback => setTimeout(callback, 60000), decode = globalThis.atob } = {}) {
  const { blob, filename } = playArchiveFile(archive, { Blob, decode });
  const href = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = href; link.download = filename;
  try { document.body.appendChild(link); link.click(); }
  finally { link.remove(); schedule(() => URL.revokeObjectURL(href)); }
  return blob.size;
}

/** One user-selected file transaction; the original export/close is never invoked here. */
export async function savePlayArchiveFile(archive, { showSaveFilePicker = globalThis.showSaveFilePicker, Blob = globalThis.Blob, decode = globalThis.atob } = {}) {
  if (typeof showSaveFilePicker !== 'function') throw Object.assign(new Error('当前浏览器未提供本地文件选择，请使用下载并核对下载列表。'), { code: 'FILE_SAVE_UNAVAILABLE' });
  const { blob, filename } = playArchiveFile(archive, { Blob, decode });
  let handle;
  try { handle = await showSaveFilePicker.call(globalThis, { suggestedName: filename }); }
  catch (error) { if (error?.name === 'AbortError') return { cancelled: true }; throw error; }
  const writer = await handle.createWritable();
  try { await writer.write(blob); await writer.close(); }
  catch (error) { try { await writer.abort(); } catch { /* 保留原写入失败；未发布保存成功。 */ } throw error; }
  return { saved: true, filename: handle.name ?? filename, size: blob.size };
}
