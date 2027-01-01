import { isDeepStrictEqual } from 'node:util';
import { readFile, lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { BOUND_AUDIO_PACK_IDS } from './bound-audio-pack-supplier.mjs';
const fail = (code, message, details) => Object.assign(new Error(message), { code, ...(details && { details }) });
const sameManifest = (pack, snapshot) => snapshot?.manifest?.id === pack.packId &&
  isDeepStrictEqual(snapshot.manifest, pack.manifest);
const inside = (root, file) => { const path = relative(root, file); return path !== '..' && !path.startsWith('../') && !path.startsWith('..\\') && !isAbsolute(path); };
async function readOrdinary(file, root) {
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || !inside(root, await realpath(file)))
    throw fail('DESKTOP_BOUND_AUDIO_RESOURCE', '固定资源必须是准确根内的普通文件');
  return readFile(file);
}
async function readLedger(file) {
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink()) throw fail('DESKTOP_BOUND_AUDIO_LEDGER', '导入账必须是普通文件');
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
async function loadPack(resourceRoot, packId) {
  const root = await realpath(resourceRoot);
  const index = JSON.parse(await readOrdinary(join(root, 'RESOURCE-INDEX.json'), root));
  if (index.format !== 'rph-desktop-normalized-bound-audio@1' || index.runtimeAudioAnalysisRequired !== false ||
      !Array.isArray(index.packs) || index.packs.length !== BOUND_AUDIO_PACK_IDS.length ||
      new Set(index.packs.map(pack => pack.packId)).size !== BOUND_AUDIO_PACK_IDS.length ||
      index.packs.some(pack => !BOUND_AUDIO_PACK_IDS.includes(pack.packId)))
    throw fail('DESKTOP_BOUND_AUDIO_RESOURCE', '固定normalized两包库存不匹配');
  const pack = index.packs.find(pack => pack.packId === packId);
  if (pack.archive !== packId + '.zip' || pack.manifest?.id !== packId || pack.manifest.contentHash !== pack.contentHash ||
      !/^[a-f0-9]{64}$/u.test(pack.contentHash))
    throw fail('DESKTOP_BOUND_AUDIO_RESOURCE', '固定normalized包身份或文件名不匹配');
  // The original library authenticates the archive and validates all media.
  const file = join(root, pack.archive);
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || !inside(root, await realpath(file)) || info.size !== pack.archiveBytes)
    throw fail('DESKTOP_BOUND_AUDIO_RESOURCE', '固定normalized ZIP不匹配供件大小或普通文件边界');
  return { pack, file };
}

export { sameManifest, readLedger, loadPack };

export const BOUND_AUDIO_STATUS_MESSAGES = Object.freeze({
  missing: '尚未导入，可以明确选择导入此包。',
  reuse: '现库已有一致的音频包，可以直接使用；没有本次导入账。',
  installed: '原成功回执与现库已核对一致。',
  'readback-pending': '原导入尚在结清或成功回执已有，现库后读待确认；只核读，不再次导入。',
  unknown: '原导入账尚未确认成功；保留原账，只核读，不再次导入。',
  'user-difference': '现库同 ID 有用户修改，已保留；不能自动覆盖。',
  closing: '实例正在关闭，不能开始新的导入或现库核读。',
  failed: '导入状态未能核对，请保留原账并检查本实例素材库。',
});
export function publicBoundAudioFailure(error) {
  const codes = {
    DESKTOP_BOUND_AUDIO_RESOURCE: '固定音频供件缺失或不匹配，请检查安装资源。',
    DESKTOP_BOUND_AUDIO_LEDGER: '原导入账无法核对，请保留原账，不再次导入。',
    DESKTOP_BOUND_AUDIO_SERVICE_MISSING: '本实例原生素材库尚未就绪，请稍后核对。',
    DESKTOP_BOUND_AUDIO_IMPORT_READBACK: '原成功回执已有，现库后读失败；保留原账，只核读，不再次导入。',
    DSHT_BOUND_AUDIO_PACK_SUPPLY: BOUND_AUDIO_STATUS_MESSAGES['user-difference'],
  };
  const code = Object.hasOwn(codes, error?.code) ? error.code : 'DSHT_BOUND_AUDIO_STATUS_READ';
  return { code, message: codes[code] ?? BOUND_AUDIO_STATUS_MESSAGES.failed };
}
/** Read the same fixed pack and original ledger as the importer. No new
 * inspection, apply, write, receipt repair, asset owner or hash computation. */
export async function readDesktopNormalizedBoundAudioStatus({ packId, resourceRoot, ledgerRoot, assetLibrary } = {}) {
  if (!BOUND_AUDIO_PACK_IDS.includes(packId) || !isAbsolute(resourceRoot ?? '') || !isAbsolute(ledgerRoot ?? '') ||
      typeof assetLibrary?.getPackSnapshot !== 'function')
    throw fail('DESKTOP_BOUND_AUDIO_SERVICE_MISSING', '需要准确资源根、原账根和原素材库读取能力');
  const { pack } = await loadPack(resourceRoot, packId);
  const [intent, receipt] = await Promise.all([
    readLedger(join(ledgerRoot, packId + '.apply-intent.json')),
    readLedger(join(ledgerRoot, packId + '.apply-receipt.json')),
  ]);
  for (const record of [intent, receipt]) {
    if (record && (record.packId !== packId || record.contentHash !== pack.contentHash))
      throw fail('DESKTOP_BOUND_AUDIO_LEDGER', '原导入账与当前固定包不一致，不能二导');
  }
  let snapshot;
  try { snapshot = await assetLibrary.getPackSnapshot({ packId, readOnly: true }); }
  catch (error) {
    const confirmed = receipt?.result?.status === 'installed' && sameManifest(pack, receipt.result.snapshot);
    throw Object.assign(fail(confirmed ? 'DESKTOP_BOUND_AUDIO_IMPORT_READBACK' : 'DSHT_BOUND_AUDIO_STATUS_READ',
      '原素材库后读失败', { originalError: error }), { boundAudioState: confirmed ? 'readback-pending' : intent || receipt ? 'unknown' : 'failed' });
  }
  let state;
  if (snapshot && !sameManifest(pack, snapshot)) state = 'user-difference';
  else if (intent || receipt) {
    const confirmed = receipt?.result?.status === 'installed' && sameManifest(pack, receipt.result.snapshot);
    state = confirmed ? sameManifest(pack, snapshot) ? 'installed' : 'readback-pending' : 'unknown';
  } else state = snapshot ? 'reuse' : 'missing';
  return { packId, state, message: BOUND_AUDIO_STATUS_MESSAGES[state],
    ...(snapshot && typeof snapshot.revision === 'string' ? { revision: snapshot.revision } : {}) };
}
