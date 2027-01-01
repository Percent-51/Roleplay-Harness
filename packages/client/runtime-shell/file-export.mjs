const ANDROID_EXPORT_ERROR_MESSAGES = {
  BUSY: '正在保存另一个文件，请等待当前导出完成后重试。',
  INVALID_FILE: '导出文件数据无效，请重新生成后重试。',
  PICKER_UNAVAILABLE: '当前设备未找到可用的系统文件保存器。',
  WRITE_FAILED: '文件写入失败，请检查存储空间或目标位置权限。',
  TRANSFER_FAILED: '文件传输中断，未能完整保存，请重试。',
  EXPORT_NOT_READY: '安卓导出通道尚未就绪，请稍候重试。',
};

export function isAndroidExportEnvironment() {
  // Android marks its WebView before the asynchronous document ports arrive.
  // This can only disable the generic browser download, never grant access.
  return Boolean(globalThis.RPHAndroidShell || globalThis.RPHAndroidExport ||
    globalThis.navigator?.userAgent?.split(' ').includes('RPHFullApp/1'));
}

export function sanitizeExportFileName(fileName, fallback = 'download.bin') {
  const cleaned = String(fileName || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .trim();
  return cleaned || fallback;
}

export function formatExportError(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  if (code && Object.hasOwn(ANDROID_EXPORT_ERROR_MESSAGES, code)) {
    return ANDROID_EXPORT_ERROR_MESSAGES[code];
  }
  return error?.message || '文件导出失败，请重试。';
}

function waitForAndroidExportBridge(timeoutMs = 1500) {
  if (typeof globalThis.RPHAndroidExport?.save === 'function') {
    return Promise.resolve(globalThis.RPHAndroidExport);
  }
  if (typeof globalThis.addEventListener !== 'function') {
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    let settled = false;
    const finish = bridge => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      globalThis.removeEventListener?.('rph:android-export-ready', onReady);
      resolve(bridge);
    };
    const onReady = () => {
      if (typeof globalThis.RPHAndroidExport?.save === 'function') {
        finish(globalThis.RPHAndroidExport);
      }
    };
    const timer = setTimeout(() => finish(
      typeof globalThis.RPHAndroidExport?.save === 'function' ? globalThis.RPHAndroidExport : null
    ), timeoutMs);
    globalThis.addEventListener('rph:android-export-ready', onReady, { once: true });
  });
}

function toBlob(data, contentType = 'application/octet-stream') {
  if (data instanceof Blob) return data;
  return new Blob([data], { type: contentType });
}

/**
 * 统一文件导出入口：
 * - Android 宿主必须等待 window.RPHAndroidExport.save(blob, fileName) 终态，绝不用 a.click() 冒充成功；
 * - 非 Android 浏览器沿用 Blob + <a download>。
 */
export async function saveExportBlob(data, fileName, contentType = 'application/octet-stream') {
  const blob = toBlob(data, contentType);
  const safeName = sanitizeExportFileName(fileName);

  if (isAndroidExportEnvironment()) {
    const bridge = await waitForAndroidExportBridge();
    if (!bridge || typeof bridge.save !== 'function') {
      throw Object.assign(new Error(ANDROID_EXPORT_ERROR_MESSAGES.EXPORT_NOT_READY), { code: 'EXPORT_NOT_READY' });
    }
    try {
      const receipt = await bridge.save(blob, safeName);
      if (receipt?.status === 'saved') {
        return {
          status: 'saved',
          bytes: Number.isFinite(receipt.bytes) ? receipt.bytes : blob.size,
          fileName: safeName,
        };
      }
      if (receipt?.status === 'cancelled') {
        return { status: 'cancelled', bytes: 0, fileName: safeName };
      }
      throw Object.assign(new Error(ANDROID_EXPORT_ERROR_MESSAGES.TRANSFER_FAILED), { code: 'TRANSFER_FAILED' });
    } catch (cause) {
      const code = typeof cause?.code === 'string' ? cause.code : 'TRANSFER_FAILED';
      const wrapped = new Error(formatExportError(cause));
      wrapped.code = code;
      wrapped.cause = cause;
      throw wrapped;
    }
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { status: 'saved', bytes: blob.size, fileName: safeName };
}

// A library source can change while its working-copy revision stays at zero.
// AT also sorts object keys in its carrier. Compare data, not serialized order.
function sameLibraryJson(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' ||
      Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key =>
    Object.hasOwn(right, key) && sameLibraryJson(left[key], right[key]));
}

/** Audit the whole selection before starting any download. Each public carrier
 * stays a standalone importable file. started counts accepted handoffs, not
 * confirmed disk writes; desktop browsers may block multiple downloads. */
export async function exportLibrarySelection({ cards, selectedIds, workshop, isCurrent }) {
  const fail = reason => new Error(reason + ' 请在作品详情中逐张核对版本，使用单卡公开分享导出。');
  const checkSelection = () => {
    if (typeof isCurrent !== 'function' || !isCurrent()) throw fail('选择已变化，本批未导出。');
  };
  checkSelection();
  if (typeof workshop !== 'function') throw fail('当前无法核对公开分享权限，本批未导出。');
  if (!Array.isArray(cards) || !Array.isArray(selectedIds) || !selectedIds.length ||
      selectedIds.some(id => typeof id !== 'string' || !id)) throw fail('请重新选择要导出的作品。');

  const selected = new Set(selectedIds);
  const targets = new Map();
  for (const card of cards) {
    if (!selected.has(card?.id)) continue;
    if (targets.has(card.id)) throw fail('作品身份重复，本批未导出。');
    const { runtimeId, workId } = card;
    if (!['sillytavern', 'agent-tavern'].includes(runtimeId) || typeof workId !== 'string' || !workId.trim() ||
        card.id !== runtimeId + '::' + workId || card.projectId || card._isCommunityShare) {
      throw fail('批量分享只支持已入库的 ST 和 AT 作品，本批未导出。');
    }
    targets.set(card.id, { runtimeId, workId });
  }
  if (targets.size !== selectedIds.length) {
    throw fail('作品缺失或重复，本批未导出。');
  }

  const files = [];
  for (const scope of targets.values()) {
    let source, receipt;
    try {
      source = await workshop('workshopCardRead', { scope });
    } catch {
      throw fail('无法读取所选作品的版本，本批未导出。');
    }
    checkSelection();
    if (source?.revision !== 0 || source.generation || source.authoring || source.sourceChanged ||
        !source.card || typeof source.card !== 'object' || Array.isArray(source.card)) {
      throw fail('有作品含工作副本或无法确认已采用版，本批未导出。');
    }
    try {
      receipt = await workshop('workshopCardExport', { scope, expectedRevision: source.revision, format: 'json', purpose: 'public' });
    } catch {
      throw fail('有作品未能通过公开导出检查，本批未导出。');
    }
    checkSelection();
    if (receipt?.format !== 'json' || receipt.revision !== source.revision || typeof receipt.base64 !== 'string') {
      throw fail('公开导出格式或版本不符，本批未导出。');
    }
    let bytes, carrier;
    try {
      bytes = Uint8Array.from(atob(receipt.base64), char => char.charCodeAt(0));
      carrier = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
    } catch {
      throw fail('公开导出的 JSON 无法读取，本批未导出。');
    }
    const at = scope.runtimeId === 'agent-tavern';
    if ((at && (carrier?.rphRuntime !== scope.runtimeId || carrier.packFormat !== 'agent-tavern-card/v1' ||
        carrier.schemaVersion !== 'agent-tavern-pack/v1' || carrier.displayName !== 'Agent-Tavern（Agent 酒馆）' ||
        Object.keys(carrier).length !== 5 || carrier.pack?.id !== scope.workId || carrier.pack.format !== carrier.schemaVersion)) ||
        !sameLibraryJson(source.card, at ? carrier.pack : carrier)) {
      throw fail('导出内容与刚才核对的作品不一致，本批未导出。');
    }
    // checkAtBackup rejects sourceRules even after a successful preflight.
    // Author state and workshop semantics, in contrast, can be reconfirmed.
    if (at && (carrier.pack.declaredOwners === 'on' || carrier.pack.declaredFormulas === 'on')) {
      throw new Error('所选 AT 作品含不能随文件转移的人物归属或公式许可，本批未导出。请回到原卡重新预览并确认规则。');
    }
    const ordinal = String(files.length + 1).padStart(String(targets.size).length, '0');
    files.push({ name: 'roleplay-harness-' + ordinal + (at ? '-AT.json' : '-ST.json'), bytes });
  }
  checkSelection();
  const total = files.length;
  let started = 0;
  for (const file of files) {
    if (started && !isCurrent()) return { status: 'stale', started, total };
    try {
      const result = await saveExportBlob(file.bytes, file.name, 'application/json');
      if (result.status === 'cancelled') return { status: 'cancelled', started, total };
      started++;
    } catch {
      return { status: 'failed', started, total };
    }
  }
  return { status: 'saved', started, total };
}
