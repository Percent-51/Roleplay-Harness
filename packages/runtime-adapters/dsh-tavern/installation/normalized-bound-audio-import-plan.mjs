import { isDeepStrictEqual } from 'node:util';
import { BOUND_AUDIO_PACK_IDS, planBoundAudioPackImport } from './bound-audio-pack-supplier.mjs';

const fail = message => { throw Object.assign(new Error(message), { code: 'DSHT_BOUND_AUDIO_NORMALIZED_IMPORT' }); };
const valid = value => value?.v === 1 && Number.isFinite(value.lufs) && value.lufs >= -100 && value.lufs <= 10 &&
  Number.isFinite(value.peak) && value.peak >= -100 && value.peak <= 20 && Object.keys(value).sort().join(',') === 'lufs,peak,v';

/** One authorized legacy-audio ingress. The caller supplies the original
 * official inspectImportFile receipt, never a public JSON selection. */
export function planNormalizedBoundAudioPackImport({ pack, snapshot, preview } = {}) {
  if (!pack || !BOUND_AUDIO_PACK_IDS.includes(pack.packId)) fail('只允许当前两原绑定音频包');
  if (snapshot) return planBoundAudioPackImport({ pack, snapshot });
  if (!preview?.incoming?.manifest || preview.packId !== pack.packId || preview.expectedRevision !== null ||
      !Array.isArray(preview.choices) || !preview.choices.includes('install') || !Array.isArray(preview.scriptRisk) || preview.scriptRisk.length)
    fail('原缺失包preview不允许准确install');
  const actual = preview.incoming.manifest, comparable = structuredClone(actual), original = pack.manifest;
  if (actual.id !== pack.packId || actual.contentHash !== preview.contentHash || !/^[a-f0-9]{64}$/u.test(actual.contentHash) ||
      !Array.isArray(actual.assets) || actual.assets.length !== original.assets.length)
    fail('原normalized manifest身份或seal账不匹配');
  const changes = [];
  comparable.contentHash = original.contentHash;
  for (const [index, before] of original.assets.entries()) {
    const after = comparable.assets[index];
    // Original normalizePackTags maps non-SFX string paths to arrays. Only the
    // exact unchanged single path is admitted; no trim/relabel/category edits.
    if (typeof before.category === 'string' && Array.isArray(after.category)) {
      if (!['music', 'ambience'].includes(before.kind) || after.category.length !== 1 || after.category[0] !== before.category)
        fail('仅允许原non-SFX category字符串逐字等的单元素数组归一化');
      changes.push({ path: `/assets/${index}/category`, assetId: before.id, kind: before.kind,
        before: before.category, after: structuredClone(after.category) });
      after.category = before.category;
    }
    if (!Object.hasOwn(before, 'loudness') && Object.hasOwn(after, 'loudness')) {
      if (!['music', 'sfx', 'ambience'].includes(before.kind) || !before.media || !valid(after.loudness))
        fail('仅允许原音频补测合法loudness');
      changes.push({ path: `/assets/${index}/loudness`, assetId: before.id, kind: before.kind, after: structuredClone(after.loudness) });
      delete after.loudness;
    }
  }
  if (!isDeepStrictEqual(comparable, original)) fail('normalized manifest含loudness/category单数组及seal之外差额，需原owner裁决');
  // This distinct plan never weakens the frozen original-hash supplier gate.
  const normalizedPack = { ...pack, contentHash: actual.contentHash };
  const action = planBoundAudioPackImport({ pack: normalizedPack, snapshot: null, preview });
  return { ...action, originalContentHash: pack.contentHash, normalizedContentHash: actual.contentHash,
    normalization: { contract: 'dsh-bound-audio-loudness-normalization@1', changes,
      sealContentHashChanged: actual.contentHash !== pack.contentHash, otherManifestFieldsExact: true },
    expectedManifest: structuredClone(actual) };
}
