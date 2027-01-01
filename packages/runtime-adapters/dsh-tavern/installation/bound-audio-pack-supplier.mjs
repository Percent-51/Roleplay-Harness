import { readFile, readdir } from 'node:fs/promises';
import { isAbsolute, join, posix } from 'node:path';

export const BOUND_AUDIO_PACK_IDS = Object.freeze([
  '41818b6c-9c54-4b73-8f3a-0e6ea5ba9e36',
  '2f3f4666-0098-4a45-9d07-9ff0cc42d1b2',
]);
const failure = (message, details) => Object.assign(new Error(message), {
  code: 'DSHT_BOUND_AUDIO_PACK_SUPPLY', ...(details && { details }),
});
const safeRelative = value => typeof value === 'string' && value.length && !isAbsolute(value) &&
  !value.includes('\\') && !/^[A-Za-z]:/u.test(value) &&
  value.split('/').every(part => part && part !== '.' && part !== '..');

/** Read existing portable CAS entries only. Product assets remain readonly;
 * a separately authorized original import publishes them into the user v2 root. */
export async function supplyBoundAudioPackAssets({ legacyAssetRoot, productResourceTargetRoot } = {}) {
  if (typeof legacyAssetRoot !== 'string' || !isAbsolute(legacyAssetRoot) || !safeRelative(productResourceTargetRoot))
    throw failure('需要准确旧便携资源根和最终只读资源相对target');
  const packs = [], files = [];
  for (const packId of BOUND_AUDIO_PACK_IDS) {
    const directory = join(legacyAssetRoot, 'packs', packId), entries = await readdir(directory);
    if (entries.length !== 1 || !/^[a-f0-9]{64}\.json$/u.test(entries[0])) throw failure('便携包版本不唯一', { packId });
    const metadataFile = join(directory, entries[0]);
    const metadata = JSON.parse(await readFile(metadataFile, 'utf8'));
    if (metadata.id !== packId || metadata.contentHash + '.json' !== entries[0] || metadata.format !== 'dsh-asset-pack')
      throw failure('原便携包身份不匹配', { packId });
    const portable = new Map();
    for (const [path, descriptor] of Object.entries(metadata.files)) {
      if (!safeRelative(path) || !/^[a-f0-9]{64}$/u.test(descriptor.sha256) || !Number.isSafeInteger(descriptor.size) || descriptor.size < 0)
        throw failure('原便携文件声明不合法', { packId, path });
      const sourceFile = join(legacyAssetRoot, 'blobs', descriptor.sha256.slice(0, 2), descriptor.sha256);
      const bytes = await readFile(sourceFile);
      if (bytes.length !== descriptor.size) throw failure('便携文件大小不等原声明', { packId, path });
      portable.set(path, bytes);
      files.push({ target: posix.join(productResourceTargetRoot, packId, path), bytes, sourceFile, packId, path });
    }
    const manifestBytes = portable.get('manifest.json');
    if (!manifestBytes) throw failure('原便携manifest缺失', { packId });
    const manifest = JSON.parse(manifestBytes);
    if (manifest.id !== packId || manifest.contentHash !== metadata.contentHash || manifest.format !== 'dsh-asset-pack')
      throw failure('原manifest身份不等便携账', { packId });
    const declared = new Set(['manifest.json']);
    for (const file of manifest.files) {
      const bytes = portable.get(file.path), original = metadata.files[file.path];
      if (!bytes || declared.has(file.path) || original.sha256 !== file.sha256 || bytes.length !== file.size)
        throw failure('原manifest文件闭包不完整', { packId, path: file.path });
      declared.add(file.path);
    }
    if (declared.size !== portable.size) throw failure('便携包含manifest外文件', { packId });
    const credits = metadata.credits.map(path => {
      if (!portable.has(path)) throw failure('原许可／署名缺失', { packId, path });
      return { path, bytes: portable.get(path) };
    });
    packs.push({ packId, name: manifest.name, contentHash: manifest.contentHash, metadataFile,
      manifest, files: portable, credits, filesCount: portable.size,
      totalBytes: [...portable.values()].reduce((sum, bytes) => sum + bytes.length, 0),
      targetRoot: posix.join(productResourceTargetRoot, packId) });
  }
  if (new Set(files.map(row => row.target.toLowerCase())).size !== files.length) throw failure('重复只读资源target');
  return { contract: 'dsh-bound-audio-pack-assets@1', packs, files, writeMode: 'return-only',
    hashCalculations: 0, userRootWrites: 0, modelRequests: 0 };
}

/** Decide from original getPackSnapshot / inspectImportFile receipts. Never
 * silently update, copy a pack under another UUID, or rerun unknown success. */
export function planBoundAudioPackImport({ pack, snapshot, preview, receipt } = {}) {
  if (!pack || !BOUND_AUDIO_PACK_IDS.includes(pack.packId)) throw failure('只允许本轮准确两包');
  if (snapshot) {
    if (snapshot.manifest?.id !== pack.packId || snapshot.manifest.contentHash !== pack.contentHash)
      throw failure('现库同ID有用户差额，需要原owner裁决', { packId: pack.packId });
    return { action: 'reuse', packId: pack.packId, revision: snapshot.revision };
  }
  if (receipt?.status && receipt.status !== 'cancelled')
    throw failure('原导入已有回执但后读尚未确认，只恢复核读不二次导入', { packId: pack.packId });
  if (!preview) return { action: 'inspect', method: 'inspectImportFile', packId: pack.packId };
  if (preview.packId !== pack.packId || preview.contentHash !== pack.contentHash ||
    typeof preview.inspectionId !== 'string' || !preview.inspectionId || preview.expectedRevision !== null ||
    !Array.isArray(preview.choices) || !preview.choices.includes('install') ||
    !Array.isArray(preview.scriptRisk) || preview.scriptRisk.length)
    throw failure('原preview不允许准确缺失包安装', { packId: pack.packId });
  return { action: 'install', method: 'applyImport', packId: pack.packId,
    input: { inspectionId: preview.inspectionId, expectedRevision: preview.expectedRevision, decision: 'install' } };
}
