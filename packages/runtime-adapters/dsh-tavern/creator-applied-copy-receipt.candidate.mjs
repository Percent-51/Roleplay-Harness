import { openSync, writeFileSync, fsyncSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { createBoundedProjectIO } from '../../client/creator-panel/src/host/bounded-project-io.mjs';
import { inspectCreatorDocumentProject } from '../../../scripts/creator-project-session.mjs';
import { check, equalCheckpoint, exact, ID, HASH } from '../../../scripts/creator-project-store.mjs';
import { validateCreatorProfile } from '../../../scripts/creator-document-profile.mjs';
import { dshCurrentWorkCreatorSource, locateDshCurrentWork } from './creator-edit-current-work.candidate.mjs';

const filename = 'dsh-native-applied-copy.json';
const checkpoint = value => {
  equalCheckpoint(value, value);
  check(ID.test(value.projectId) && Number.isSafeInteger(value.sequence) && value.sequence > 0 &&
    Number.isSafeInteger(value.version) && value.version > 0 && HASH.test(value.headSha256) && HASH.test(value.candidateSha256),
  'DSHT_CREATOR_RECEIPT_CHECKPOINT', '成功回执须绑定完整的已确认项目头');
};
function syncWrite(path, text) {
  const fd = openSync(path, 'wx', 0o600);
  try { writeFileSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
}

/** Host-only success producer and cold reader. No path/id is accepted by read,
 * no historical fence is promoted to success, and no native writer is invoked. */
export function createDshAppliedCopyReceipt({ projectRoot, projectId, nativeSource, originalText, nativeArtifact,
  origin, readWork, materialCopy, authorize, withProfileReservation, writeReceipt = syncWrite } = {}) {
  check(ID.test(projectId) && [readWork, authorize, withProfileReservation, writeReceipt].every(fn => typeof fn === 'function'),
    'DSHT_CREATOR_RECEIPT_BINDING', '须绑定原项目、同profile资源读取和当前授权');
  const io = createBoundedProjectIO({ dataRoot: projectRoot });
  const path = join(projectRoot, filename), headerPath = join(projectRoot, 'project.json');
  const expectedSource = structuredClone(nativeSource), expectedReturn = locateDshCurrentWork(origin, origin);
  check(expectedReturn.workId === expectedSource.workId, 'DSHT_CREATOR_RECEIPT_BINDING', '原档与当前卡来源不符');
  const { source, profile } = dshCurrentWorkCreatorSource(expectedSource, originalText, { nativeArtifact });
  const sourceBinding = { sourceId: source.sourceId, sourceArchiveDigest: source.sourceArchiveDigest,
    profileSha256: validateCreatorProfile(profile).sha256 };
  const materialInventory = structuredClone(source.inventory.material ?? null);
  if (materialInventory) check(nativeArtifact?.material &&
    ['readSnapshot', 'assertRetained', 'assertCopied'].every(name => typeof materialCopy?.[name] === 'function'),
  'DSHT_CREATOR_RECEIPT_MATERIAL', '素材副本冷核对需要同owner完整素材端口');

  function allowed(cp) {
    check(authorize({ operation: 'read', checkpoint: structuredClone(cp), origin: expectedReturn }) === true,
      'DSHT_CREATOR_RECEIPT_FORBIDDEN', '本项目或原生profile读取授权已失效');
  }
  function inspect(cp) {
    checkpoint(cp); check(cp.projectId === projectId, 'DSHT_CREATOR_RECEIPT_BINDING', '回执不是本项目');
    const header = JSON.parse(io.readFileSync(headerPath, 'utf8'));
    check(header.projectId === projectId && header.sourceId === sourceBinding.sourceId &&
      header.sourceArchiveDigest === sourceBinding.sourceArchiveDigest && header.profileSha256 === sourceBinding.profileSha256,
    'DSHT_CREATOR_RECEIPT_SOURCE', '项目原来源或profile身份已变');
    const state = inspectCreatorDocumentProject({ dataRoot: projectRoot, projectId, profile, io });
    check(equalCheckpoint(cp, state.checkpoint), 'CHECKPOINT_STALE', '项目确认头已变化');
    const confirmed = state.authorRecords.confirmed.at(-1);
    check(confirmed?.version === cp.version && confirmed.changes.length === 1 &&
      confirmed.changes[0].op === 'set-value' && confirmed.changes[0].fieldId === 'first_mes' &&
      typeof confirmed.changes[0].value === 'string', 'DSHT_CREATOR_RECEIPT_CONFIRMATION', '当前头不是已确认的单开场改稿');
    const fence = JSON.parse(io.readFileSync(join(projectRoot, 'dsh-native-publication-dispatch.json'), 'utf8'));
    check(fence.contract === 'dsh-creator-apply-intent@1' && fence.kind === 'edit' && equalCheckpoint(cp, fence.checkpoint),
      'DSHT_CREATOR_RECEIPT_FENCE', '成功回执须对应原当前卡派发栅栏');
    const raw = structuredClone(expectedSource.raw); raw.data.first_mes = confirmed.changes[0].value;
    if (Object.hasOwn(raw, 'first_mes')) raw.first_mes = raw.data.first_mes;
    return raw;
  }
  function validate(value) {
    exact(value, ['contract', 'checkpoint', 'returnTarget', 'source', 'work', 'sourceBinding', 'materialInventory'], 'DSHT_CREATOR_RECEIPT_FORMAT');
    check(value.contract === 'dsh-native-applied-copy@1' && same(value.source, expectedSource) &&
      same(value.returnTarget, expectedReturn) && same(value.sourceBinding, sourceBinding) && same(value.materialInventory, materialInventory),
    'DSHT_CREATOR_RECEIPT_SOURCE', '回执原卡、原档或素材来源不是当前绑定');
    const work = value.work, raw = inspect(value.checkpoint);
    check(typeof work?.workId === 'string' && /^cards\/[^/\\:*?"<>|\u0000-\u001f]+\.json$/u.test(work.workId) &&
      work.workId.toLowerCase() !== expectedSource.workId.toLowerCase() && typeof work.nativeId === 'string' &&
      /^[a-z0-9][a-z0-9_-]{0,63}$/.test(work.nativeId) && work.nativeId !== expectedSource.nativeId &&
      Number.isSafeInteger(work.revision) && work.revision >= 0 && same(work.raw, raw),
    'DSHT_CREATOR_RECEIPT_WORK', '回执不是该确认稿的独立原生工作副本');
  }
  return Object.freeze({
    // The original publication already owns its profile reservation. Do not
    // re-enter it here. This callback is not exposed to IPC or player input.
    commit(event) {
      check(event?.result?.applied === true && event.result.workId === event.work?.workId &&
        event.result.revision === event.work?.revision && same(event.profile, profile),
      'DSHT_CREATOR_RECEIPT_SUCCESS', '只记录原写后核验成功的工作副本');
      const value = { contract: 'dsh-native-applied-copy@1', checkpoint: structuredClone(event.checkpoint),
        returnTarget: structuredClone(event.returnTarget), source: structuredClone(event.source),
        work: structuredClone(event.work), sourceBinding: structuredClone(event.sourceBinding),
        materialInventory: structuredClone(event.materialInventory) };
      allowed(value.checkpoint); validate(value);
      // Exact project-only path checked by the same bounded IO before wx.
      check(!io.existsSync(path), 'DSHT_CREATOR_RECEIPT_EXISTS', '已有成功回执，保留原记录，不覆盖或重新应用');
      const text = JSON.stringify(value, null, 2) + '\n';
      writeReceipt(path, text);
      check(io.readFileSync(path, 'utf8') === text, 'DSHT_CREATOR_RECEIPT_READBACK', '成功回执写后未读回相同正文');
      allowed(value.checkpoint);
    },
    async read({ expected }) {
      const cp = structuredClone(expected); checkpoint(cp); allowed(cp);
      return withProfileReservation(async () => {
        allowed(cp);
        check(io.existsSync(path), 'DSHT_CREATOR_RECEIPT_MISSING', '仅有原派发栅栏，没有成功回执；核原现场，不再复制');
        const text = io.readFileSync(path, 'utf8'), value = JSON.parse(text); validate(value);
        check(equalCheckpoint(cp, value.checkpoint), 'CHECKPOINT_STALE', '读取须用该工作副本的原确认头');
        const actualSource = await readWork(value.source.workId), actualWork = await readWork(value.work.workId);
        check(same(actualSource, value.source) && same(actualWork, value.work),
          'DSHT_CREATOR_RECEIPT_STALE', '原卡或同工作副本的native ID、版本、正文已变');
        if (materialInventory) {
          const afterSource = await materialCopy.readSnapshot(value.source.workId), afterWork = await materialCopy.readSnapshot(value.work.workId);
          materialCopy.assertRetained(nativeArtifact.material, afterSource);
          materialCopy.assertCopied(nativeArtifact.material, afterSource, afterWork);
        }
        allowed(cp); inspect(cp);
        check(io.readFileSync(path, 'utf8') === text, 'DSHT_CREATOR_RECEIPT_STALE', '冷核对期间成功回执改变');
        return { projectId, checkpoint: cp, work: structuredClone(value.work), returnTarget: structuredClone(value.returnTarget),
          readOnly: true, cold: true, runtimeVerified: false };
      });
    },
  });
}
