import { isDeepStrictEqual as same } from 'node:util';
import { runtimeError } from './adapter.mjs';

const cardPath = path => typeof path === 'string' && path === path.normalize('NFC') && /^cards\/[^/\\:*?"<>|\u0000-\u001f]+\.json$/u.test(path);
const id = value => typeof value === 'string' && value.length > 0;

/** Host-only. The caller holds the same confirmed checkpoint and native profile
 * reservation through export. Neither export nor preview takes a caller path. */
export function createDshConfirmedCardExport({ binding, readWork, native, assertCurrent } = {}) {
  const { source, draft } = structuredClone(binding ?? {});
  if (!cardPath(source?.workId) || !cardPath(draft?.workId) || source.workId.toLowerCase() === draft.workId.toLowerCase() ||
      !id(source.nativeId) || source.nativeId === draft.nativeId) {
    throw runtimeError('DSHT_CREATOR_EXPORT_BINDING', '须绑定确认后已落盘的普通原生卡独立副本');
  }
  return createDshConfirmedWorkExport({ work: draft, readWork, native, assertCurrent });
}

/** Also used for a native work created from a confirmed blank project (no source card). */
export function createDshConfirmedWorkExport({ work, readWork, native, assertCurrent } = {}) {
  const draft = structuredClone(work);
  if (!cardPath(draft?.workId) || !id(draft.nativeId) ||
      !Number.isSafeInteger(draft.revision) || draft.revision < 0 ||
      !['chara_card_v2', 'chara_card_v3'].includes(draft.raw?.spec) || typeof draft.raw.data?.first_mes !== 'string' ||
      typeof readWork !== 'function' || typeof native?.exportDshCard !== 'function' || typeof assertCurrent !== 'function') {
    throw runtimeError('DSHT_CREATOR_EXPORT_BINDING', '须绑定确认后已落盘的普通原生卡独立副本');
  }

  async function verify() {
    const row = await readWork(draft.workId);
    if (row?.workId !== draft.workId || row.nativeId !== draft.nativeId || row.revision !== draft.revision || !same(row.raw, draft.raw)) {
      throw runtimeError('DSHT_CREATOR_EXPORT_STALE', '试作副本身份、版本或正文已变，请重新核对确认结果');
    }
    // Throws if the owner's checkpoint/authorization or its binding to this
    // exact running native profile is no longer current.
    await assertCurrent();
  }

  const previewTarget = () => ({ runtimeId: 'dsh-tavern', workId: draft.workId, intent: 'new' });
  return Object.freeze({
    async exportConfirmedCopy() {
      await verify();
      const archive = await native.exportDshCard({ workId: draft.workId });
      await verify();
      return { workId: draft.workId, revision: draft.revision, archive: { format: 'dshcard', ...archive },
        previewTarget: previewTarget(), runtimeVerified: false };
    },
    async resolvePreview() {
      await verify();
      return previewTarget();
    },
  });
}
