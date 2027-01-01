import { isDeepStrictEqual as same } from 'node:util';
import { sha, equalCheckpoint } from '../../../scripts/creator-project-store.mjs';
import { validateCreatorProfile } from '../../../scripts/creator-document-profile.mjs';
import { createDshConfirmedWorkExport } from './creator-confirmed-card-export.candidate.mjs';
import { runtimeError } from './adapter.mjs';

export const DSH_NEW_DRAFT_FIELDS = Object.freeze(['name', 'player', 'description', 'personality', 'scenario', 'first_mes']);
const hints = {
  name: '人物名', player: '作者指定的玩家身份；同时在场景中写清其与人物的关系',
  description: '角色身份、动机和具体可见特征', personality: '性格和可观察行为',
  scenario: '场景与玩家在其中的身份', first_mes: '从此场景开局的原生开场',
};

/** The built-in blank authoring artifact. It is not a library work. */
export function dshBlankCreatorSource() {
  const document = Object.fromEntries(DSH_NEW_DRAFT_FIELDS.map(key => [key, '']));
  const bytes = JSON.stringify(document);
  const payload = { bytes: Buffer.byteLength(bytes), sha256: sha(bytes) };
  const capabilities = { supported: ['dsh-native-draft'], unsupported: ['external-assets', 'plugins', 'stage'] };
  const profile = {
    contract: 'creator-document-profile@1', profileId: 'dsh-native-draft-v1', sourceFormat: 'dsh-native-draft@1', hostProfile: 'dsh-tavern',
    fields: DSH_NEW_DRAFT_FIELDS.map(fieldId => ({ fieldId, pointer: `/${fieldId}`, type: 'string', operations: ['set-value'],
      consumer: { status: 'verified', evidence: 'DSH Tavern create(kind:draft)' }, impact: hints[fieldId] })),
    capabilities,
  };
  return { profile,
    source: { contract: 'creator-verified-source@1', sourceId: 'dsh-native-blank-v1', document, payload, original: { ...payload },
      sourceArchiveDigest: sha(JSON.stringify({ original: payload.sha256, payload: payload.sha256 })), inventory: [], compatibility: capabilities } };
}

/** All ports are bound by the trusted owner of this project and native profile. */
export function createDshNewWorkPublication({ project, projectId, resources, profileData, cardPreparation,
  readWork, native, assertCurrent, withProfileReservation, reserveApply } = {}) {
  if (!projectId || typeof project?.getState !== 'function' || typeof project?.exportConfirmed !== 'function' ||
      typeof resources?.importCard !== 'function' || typeof cardPreparation?.create !== 'function' ||
      typeof profileData?.readJson !== 'function' || typeof native?.exportDshCard !== 'function' ||
      [readWork, assertCurrent, withProfileReservation, reserveApply].some(fn => typeof fn !== 'function')) {
    throw new TypeError('新作发布需要同一作者项目与原生 profile 的可信端口');
  }
  const { source, profile } = dshBlankCreatorSource();
  const profileSha256 = validateCreatorProfile(profile).sha256;
  let phase = 'ready', selection, work;
  const fail = (code, message) => { throw runtimeError(code, message); };

  function selected(checkpoint) {
    const copy = structuredClone(checkpoint);
    equalCheckpoint(copy, copy);
    if (copy.projectId !== projectId) fail('DSHT_CREATOR_NEW_PROJECT', '只能发布本次绑定的新建项目');
    return copy;
  }
  async function verify(operation, checkpoint) {
    await assertCurrent({ operation, checkpoint: structuredClone(checkpoint) });
    const state = project.getState();
    if (['closed', 'closing', 'saving', 'commit_unknown', 'model_pending', 'proposal_ready'].includes(state.status) ||
        !equalCheckpoint(checkpoint, state.checkpoint)) {
      fail('CHECKPOINT_STALE', '本次确认不是当前作者项目的可用检查点');
    }
  }

  async function apply(checkpoint) {
    const cp = selected(checkpoint);
    if (phase !== 'ready') fail('DSHT_CREATOR_NEW_DISPATCHED', '请核对上一次新作入库结果，不重复创建');
    phase = 'checking';
    let candidateWorkId;
    try {
      const saved = await withProfileReservation(async () => {
        await verify('apply', cp);
        const snapshot = await project.exportConfirmed({ expected: cp });
        const draft = snapshot?.document;
        if (snapshot?.contract !== 'creator-project-export@1' || !equalCheckpoint(snapshot.checkpoint, cp) ||
            snapshot.confirmed?.version !== cp.version || snapshot.sourceId !== source.sourceId ||
            snapshot.sourceArchiveDigest !== source.sourceArchiveDigest || snapshot.profileSha256 !== profileSha256 ||
            !draft || Object.keys(draft).length !== DSH_NEW_DRAFT_FIELDS.length ||
            DSH_NEW_DRAFT_FIELDS.some(key => typeof draft[key] !== 'string' || !draft[key].trim()) || draft.name !== draft.name.trim()) {
          fail('DSHT_CREATOR_NEW_INCOMPLETE', '须确认完整的新人物、玩家身份及开场；只接受内置新作来源');
        }
        const { player, ...fields } = draft;
        const envelope = cardPreparation.create({ kind: 'draft', draft: fields, player, sourcePaths: [] });
        if (envelope?.raw?.spec !== 'chara_card_v3' || !envelope?.meta?.id ||
            Object.keys(fields).some(key => envelope.raw.data?.[key] !== fields[key])) {
          fail('DSHT_CREATOR_NEW_PROJECTION', '原生建卡处理未保留已确认内容');
        }
        if (await profileData.readJson('.resource-mutation-journal.json') !== undefined) {
          fail('DSHT_CREATOR_NEW_PENDING', '原 profile 有未决资源操作，不能借入库恢复');
        }
        await verify('apply', cp);
        await reserveApply(cp);
        await verify('apply', cp);
        phase = 'dispatched';
        candidateWorkId = await resources.importCard({ name: `${fields.name}.json`, text: JSON.stringify(envelope.raw, null, 2) },
          envelope, { unique: true });
        const row = await readWork(candidateWorkId);
        if (row?.workId !== candidateWorkId || row.nativeId !== envelope.meta.id ||
            !Number.isSafeInteger(row.revision) || row.revision < 0 || !same(row.raw, envelope.raw)) {
          fail('DSHT_CREATOR_NEW_READBACK', '新作品已派发，原生落盘身份或完整内容未确认');
        }
        await verify('apply', cp);
        return structuredClone(row);
      });
      work = saved;
      selection = cp;
      phase = 'applied';
      return { applied: true, workId: work.workId, revision: work.revision, runtimeVerified: false };
    } catch (error) {
      if (phase === 'checking') { phase = 'ready'; throw error; }
      throw Object.assign(new Error('新作已尝试入库，需核原生回执，不自动再创建', { cause: error }), {
        code: 'DSHT_CREATOR_NEW_UNVERIFIED', candidateWorkId: candidateWorkId ?? null,
      });
    }
  }

  async function consume(operation, checkpoint, handoff) {
    const cp = selected(checkpoint);
    if (typeof handoff !== 'function') throw new TypeError('需要可信的原生下载或试玩交接');
    if (phase !== 'applied' || !equalCheckpoint(cp, selection)) {
      fail('DSHT_CREATOR_NEW_NOT_APPLIED', '此确认还没有同一份已落盘的原作');
    }
    return withProfileReservation(async () => {
      await verify(operation, cp);
      const exporter = createDshConfirmedWorkExport({ work, readWork, native, assertCurrent: () => verify(operation, cp) });
      const result = operation === 'download' ? await exporter.exportConfirmedCopy() : await exporter.resolvePreview();
      return handoff(result);
    });
  }
  return Object.freeze({ apply,
    download: (checkpoint, deliver) => consume('download', checkpoint, deliver),
    preview: (checkpoint, open) => consume('preview', checkpoint, open),
  });
}
