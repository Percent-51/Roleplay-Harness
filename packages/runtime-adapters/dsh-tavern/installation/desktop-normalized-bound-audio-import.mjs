import { isDeepStrictEqual } from 'node:util';
import { mkdir, open, realpath } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { BOUND_AUDIO_PACK_IDS, planBoundAudioPackImport } from './bound-audio-pack-supplier.mjs';
import { sameManifest, readLedger, loadPack } from './desktop-normalized-bound-audio-status.mjs';

const fail = (code, message, details) => Object.assign(new Error(message), { code, ...(details && { details }) });
async function persist(file, value) {
  const handle = await open(file, 'wx');
  try { await handle.writeFile(JSON.stringify(value, null, 2) + '\n'); await handle.sync(); }
  finally { await handle.close(); }
}
/** Only the user's explicit import action reaches this function. The normal
 * entry supplies instance ledger/resource roots and the original assetLibrary.
 * No startup install, update/keep-both, ffmpeg or private library layout writes. */
export async function importDesktopNormalizedBoundAudio({ action, packId, resourceRoot, ledgerRoot, assetLibrary } = {}) {
  if (action !== 'import-bound-audio' || !BOUND_AUDIO_PACK_IDS.includes(packId))
    throw fail('DESKTOP_BOUND_AUDIO_EXPLICIT_ACTION', '需要明确选择当前绑定音频包的导入动作');
  if (!isAbsolute(resourceRoot ?? '') || !isAbsolute(ledgerRoot ?? '') ||
      !['getPackSnapshot', 'inspectImportFile', 'applyImport'].every(name => typeof assetLibrary?.[name] === 'function'))
    throw fail('DESKTOP_BOUND_AUDIO_INPUT', '需要正常entry的准确资源根、实例导入账根和原assetLibrary');
  const { pack, file } = await loadPack(resourceRoot, packId);
  const intentFile = join(ledgerRoot, packId + '.apply-intent.json');
  const receiptFile = join(ledgerRoot, packId + '.apply-receipt.json');
  const [intent, receipt] = await Promise.all([readLedger(intentFile), readLedger(receiptFile)]);
  for (const record of [intent, receipt]) {
    if (record && (record.packId !== packId || record.contentHash !== pack.contentHash))
      throw fail('DESKTOP_BOUND_AUDIO_LEDGER', '原导入账与当前固定包不一致，不能二导');
  }
  const before = await assetLibrary.getPackSnapshot({ packId, readOnly: true });
  if (before && !sameManifest(pack, before))
    throw fail('DSHT_BOUND_AUDIO_PACK_SUPPLY', '现库同ID有用户差额，需要原owner裁决', { packId });
  if (intent || receipt) {
    if (receipt?.result?.status === 'installed' && sameManifest(pack, receipt.result.snapshot) && sameManifest(pack, before))
      return { action: 'read-receipt', packId, receipt, snapshot: before };
    // Even an unknown apply might have published. Never repeat it based on a
    // missing/failed getter; keep the original intent for explicit recovery.
    throw fail('DESKTOP_BOUND_AUDIO_IMPORT_PENDING', '原导入结果未确认，只恢复核读，不二次导入',
      { packId, intent, receipt, snapshot: before });
  }
  if (before) return { action: 'reuse', packId, snapshot: before };
  const preview = await assetLibrary.inspectImportFile({ file });
  if (!isDeepStrictEqual(preview?.incoming?.manifest, pack.manifest))
    throw fail('DESKTOP_BOUND_AUDIO_NORMALIZED_DRIFT', '原inspect与已准normalized供件出现新差额，不apply');
  const plan = planBoundAudioPackImport({ pack, snapshot: null, preview });
  await mkdir(ledgerRoot, { recursive: true });
  const ledger = await realpath(ledgerRoot);
  if (ledger.toLowerCase() !== ledgerRoot.toLowerCase()) throw fail('DESKTOP_BOUND_AUDIO_LEDGER', '实例导入账根不能重定向');
  await persist(intentFile, { format: 'rph-desktop-bound-audio-import-intent@1', packId, contentHash: pack.contentHash,
    input: plan.input, createdAt: new Date().toISOString() });
  const result = await assetLibrary.applyImport(plan.input); // Original errors propagate; intent remains authoritative.
  await persist(receiptFile, { format: 'rph-desktop-bound-audio-import-receipt@1', packId, contentHash: pack.contentHash,
    input: plan.input, result, receivedAt: new Date().toISOString() });
  if (result?.status !== 'installed' || !sameManifest(pack, result.snapshot))
    throw fail('DESKTOP_BOUND_AUDIO_IMPORT_RESULT', '原apply回执未确认准确installed版本，只恢复核读', { packId, result });
  const snapshot = await assetLibrary.getPackSnapshot({ packId, readOnly: true });
  if (!sameManifest(pack, snapshot))
    throw fail('DESKTOP_BOUND_AUDIO_IMPORT_READBACK', '成功回执已持久化，后读尚未确认，不二次导入', { packId, snapshot });
  return { action: 'installed', packId, result, snapshot, receiptFile };
}
