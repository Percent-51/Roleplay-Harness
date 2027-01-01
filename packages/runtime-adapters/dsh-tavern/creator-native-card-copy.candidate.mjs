import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual as same } from 'node:util';
import { runtimeError } from './adapter.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const revision = value => Number.isSafeInteger(value) && value >= 0;
const nativeId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value);
const cardPath = value => typeof value === 'string' && value === value.normalize('NFC') &&
  /^cards\/[^/\\:*?"<>|\u0000-\u001f]+\.json$/u.test(value);
const reject = (code, text) => { throw runtimeError(code, text); };
const emptyList = value => value === undefined || (Array.isArray(value) && value.length === 0);

function completeRaw(raw) {
  if (!['chara_card_v2', 'chara_card_v3'].includes(raw?.spec) || !object(raw.data) ||
      typeof raw.data.name !== 'string' || !raw.data.name || raw.data.name !== raw.data.name.trim() ||
      typeof raw.data.first_mes !== 'string' ||
      (Object.hasOwn(raw, 'first_mes') && raw.first_mes !== raw.data.first_mes)) return false;
  return true;
}

function ordinaryRaw(raw) {
  if (!completeRaw(raw) || !emptyList(raw.data.assets) || !emptyList(raw.assets)) return false;
  // This slice supports ordinary JSON and inert FY metadata, not stage pages,
  // helper/regex/plugin/asset extensions whose complete copy needs another path.
  for (const extensions of [raw.extensions, raw.data.extensions]) {
    if (extensions === undefined) continue;
    if (!object(extensions) || Object.keys(extensions).some(key => key !== 'fy')) return false;
    if (extensions.fy !== undefined && !object(extensions.fy)) return false;
  }
  return true;
}

function emptyCast(manifest) {
  if (!object(manifest) || manifest.version !== 1 || !emptyList(manifest.characters) || !Array.isArray(manifest.characters)) return false;
  const allowed = new Set(['version', 'characters', 'backgrounds', 'extras', 'packs', 'plugins', 'source']);
  if (Object.keys(manifest).some(key => !allowed.has(key)) ||
      ['backgrounds', 'extras', 'packs', 'plugins'].some(key => !emptyList(manifest[key]))) return false;
  // Native import deduplication belongs to the original import, not the copy.
  const source = manifest.source;
  return source === undefined || (object(source) &&
    Object.keys(source).length === 2 &&
    ['archiveSha256', 'cardSha256'].every(key => typeof source[key] === 'string' && /^[0-9a-f]{64}$/.test(source[key])));
}

/** Host-only. Bind the existing services of one native profile. The owner holds
 * its resource reservation through this operation; this factory creates no store,
 * profile, session, global lease or public path-taking copy endpoint. */
export function createDshNativeCardCopy({ source, resources, profileData, cardStorage, cardPreparation,
  castAssets, readRevision, resolveOpening, assertCurrent, withProfileReservation, beforeDispatch, materialCopy } = {}) {
  const expected = structuredClone(source);
  const methods = [
    [resources, ['readCard', 'copyCard', 'originalCardPayload', 'absolute', 'worldBookBindingForCard', 'globalWorldBookSources', 'scriptForCard']],
    [profileData, ['readJson', 'list']], [cardStorage, ['withCardLock']],
    [cardPreparation, ['isWorkspace', 'present']], [castAssets, ['read', 'keyOf']],
  ];
  if (!cardPath(expected?.workId) || !nativeId(expected?.nativeId) || !revision(expected?.revision) ||
      !(materialCopy ? completeRaw(expected.raw) : ordinaryRaw(expected.raw)) ||
      (materialCopy && (['readSnapshot', 'copySnapshot', 'assertRetained', 'assertCopied'].some(name => typeof materialCopy[name] !== 'function') ||
        typeof cardPreparation.create !== 'function')) ||
      methods.some(([port, names]) => names.some(name => typeof port?.[name] !== 'function')) ||
      [readRevision, resolveOpening, assertCurrent, withProfileReservation].some(fn => typeof fn !== 'function') ||
      (beforeDispatch !== undefined && typeof beforeDispatch !== 'function')) {
    reject('DSHT_CREATOR_COPY_BINDING', '须绑定同原生 profile 的确切普通 JSON 原卡、原服务及资源保留边界');
  }

  let phase = 'ready', copied, draftIdentity, dispatched = false, sourceMaterial, draftMaterial;

  async function snapshot(workId) {
    const before = await readRevision(workId);
    const [workspace, bytes, original] = await Promise.all([
      resources.readCard(workId), readFile(resources.absolute(workId)), resources.originalCardPayload(workId),
    ]);
    const after = await readRevision(workId), current = await resources.readCard(workId);
    if (!revision(before) || before !== after || !cardPreparation.isWorkspace(workspace) ||
        !nativeId(workspace?.meta?.id) || !same(workspace, current) || !same(JSON.parse(bytes.toString('utf8')), workspace)) {
      reject('DSHT_CREATOR_COPY_STALE', '原卡读取期间身份、版本、正文或真实落盘发生变化');
    }
    const png = materialCopy && original?.kind === 'png' && typeof original.fileB64 === 'string' &&
      typeof original.b64 === 'string' && typeof original.name === 'string' && original.name.endsWith('.png');
    if (!png && (original?.kind !== 'text' || typeof original.text !== 'string' ||
        typeof original.name !== 'string' || !original.name.endsWith('.json'))) {
      reject('DSHT_CREATOR_COPY_UNSUPPORTED', '须有完整原 JSON 导入文件，PNG 或原件缺失不走普通副本路径');
    }
    const raw = cardPreparation.present({ card: workspace, as: 'raw' });
    return { row: { workId, nativeId: workspace.meta.id, revision: before, raw }, workspace, bytes, original,
      originalRaw: cardPreparation.present({ card: png ? cardPreparation.create({ kind: 'import', payload: original }) : JSON.parse(original.text), as: 'raw' }),
      ...(materialCopy ? { material: await materialCopy.readSnapshot(workId) } : {}) };
  }

  async function assertOrdinary(value) {
    const { workId, raw } = value.row;
    if (!(materialCopy ? completeRaw(raw) : ordinaryRaw(raw))) reject('DSHT_CREATOR_COPY_UNSUPPORTED', '这张卡有未覆盖的扩展或外部素材，不能证明副本完整');
    const key = castAssets.keyOf(workId);
    const [materials, books, book, globals, script, storedCast, cast, entries] = await Promise.all([
      profileData.readJson('.material-bindings.json'), profileData.readJson('.worldbook-bindings.json'),
      resources.worldBookBindingForCard(workId), resources.globalWorldBookSources(), resources.scriptForCard(workId),
      profileData.readJson(`cast-assets/${key}/cast.json`), castAssets.read(workId), profileData.list(`cast-assets/${key}`),
    ]);
    if ((materials !== undefined && !object(materials)) || (books !== undefined && !object(books)) ||
        (materials && Object.hasOwn(materials, workId)) || (books && Object.hasOwn(books, workId)) ||
        book?.kind !== 'default' || !Array.isArray(globals) || globals.length || script !== undefined ||
        (books && Object.hasOwn(books, '$global') &&
          (!object(books.$global) || books.$global.version !== 2 || !Array.isArray(books.$global.sources) || books.$global.sources.length))) {
      reject('DSHT_CREATOR_COPY_UNSUPPORTED', '原卡有材料、剧本、外绑／全局世界书或损坏绑定，未创建副本');
    }
    if (!materialCopy && (!emptyCast(cast) || (storedCast !== undefined && (!emptyCast(storedCast) || !same(storedCast, cast))) ||
        entries.some(entry => !((entry.name === 'cast.json' && !entry.directory) || (entry.name === 'files' && entry.directory))) ||
        (await profileData.list(`cast-assets/${key}/files`)).length)) {
      reject('DSHT_CREATOR_COPY_UNSUPPORTED', '原卡带素材、包、插件、开局 defaults 或无法核实的 cast 清单，未创建副本');
    }
    const view = cardPreparation.present({ card: value.workspace, as: 'view' });
    if (view.name !== raw.data.name || resolveOpening(view) !== raw.data.first_mes) {
      reject('DSHT_CREATOR_COPY_UNSUPPORTED', '原生默认开场不是这份普通 JSON 的 first_mes');
    }
  }

  async function assertNoRecovery() {
    // copyCard.ensure() otherwise recovers a resource mutation before copying.
    if (await profileData.readJson('.resource-mutation-journal.json') !== undefined) {
      reject('DSHT_CREATOR_COPY_PENDING', '原 profile 有未决资源 mutation，保留现场，不由复制恢复');
    }
  }

  return Object.freeze({
    async createCopy() {
      if (phase !== 'ready') reject('DSHT_CREATOR_COPY_ALREADY_DISPATCHED', '此副本接头已执行，请先核对上一回执和现场');
      phase = 'verifying';
      try {
        const result = await withProfileReservation(() => cardStorage.withCardLock(expected.nativeId, async () => {
          await assertCurrent();
          await assertNoRecovery();
          const before = await snapshot(expected.workId);
          if (!same(before.row, expected) || !same(before.originalRaw, expected.raw)) {
            reject('DSHT_CREATOR_COPY_STALE', '原卡身份、revision、raw 或原导入内容与批准来源不符');
          }
          await assertOrdinary(before);
          await assertCurrent();
          await assertNoRecovery();
          if (beforeDispatch) {
            await beforeDispatch();
            await assertCurrent();
          }
          if (materialCopy) materialCopy.assertRetained(before.material, await materialCopy.readSnapshot(expected.workId));
          dispatched = true;
          copied = await resources.copyCard(expected.workId, expected.workId.slice('cards/'.length), { keepName: true, numbered: true });
          if (!cardPath(copied?.path) || copied.path.toLowerCase() === expected.workId.toLowerCase() ||
              copied.sourcePath !== expected.workId || copied.imageCopied !== (before.original.kind === 'png')) {
            reject('DSHT_CREATOR_COPY_READBACK', '原复制回执不是独立普通 JSON 副本');
          }
          if (materialCopy) await materialCopy.copySnapshot(before.material, copied.path);
          const [after, draft] = await Promise.all([snapshot(expected.workId), snapshot(copied.path)]);
          if (!same(after.row, expected) || !same(after.workspace, before.workspace) ||
              !after.bytes.equals(before.bytes) || !same(after.original, before.original) ||
              draft.row.nativeId === expected.nativeId || !same(draft.row.raw, expected.raw) ||
              !same(draft.originalRaw, expected.raw) ||
              (before.original.kind === 'png' ? draft.original.fileB64 !== before.original.fileB64 : draft.original.text !== draft.bytes.toString('utf8'))) {
            reject('DSHT_CREATOR_COPY_READBACK', '源前像或副本身份／完整原 raw／落盘未通过核验');
          }
          await assertOrdinary(after);
          await assertOrdinary(draft);
          if (materialCopy) {
            materialCopy.assertCopied(before.material, after.material, draft.material);
            sourceMaterial = after.material; draftMaterial = draft.material;
          }
          await assertCurrent();
          return { source: after.row, draft: draft.row };
        }));
        // Do not publish this identity until the profile reservation has also
        // returned successfully; a failed release is not a delivered copy.
        draftIdentity = { workId: result.draft.workId, nativeId: result.draft.nativeId };
        phase = 'completed';
        return structuredClone(result);
      } catch (cause) {
        phase = 'failed';
        if (!dispatched) throw cause;
        throw Object.assign(runtimeError('DSHT_CREATOR_COPY_UNVERIFIED', '原复制已派发但未获可信回执，保留现场，不重派或自动清理'), {
          cause, sourceWorkId: expected.workId, candidateWorkId: copied?.path ?? null, nativeReceipt: copied,
          copyDispatched: true,
        });
      }
    },
    // For the existing host-only applied-copy exporter. Its caller holds the
    // same profile reservation; this does not accept an arbitrary library path.
    async readWork(workId) {
      const identity = workId === expected.workId ? expected : workId === draftIdentity?.workId ? draftIdentity : null;
      if (!identity) reject('DSHT_CREATOR_COPY_BINDING', '只能读取此接头绑定的原卡或已核副本');
      await assertCurrent();
      const value = await snapshot(workId);
      if (value.row.nativeId !== identity.nativeId) reject('DSHT_CREATOR_COPY_STALE', '原卡或副本持久身份已变');
      if (materialCopy) {
        const retained = workId === expected.workId ? sourceMaterial : draftMaterial;
        if (retained) materialCopy.assertRetained(retained, value.material);
      }
      await assertCurrent();
      return structuredClone(value.row);
    },
  });
}
