import { openCreatorProjectSession } from '../../../scripts/creator-project-session.mjs';
import { randomUUID } from 'node:crypto';
import { check, equalCheckpoint } from '../../../scripts/creator-project-store.mjs';
import { dshBlankCreatorSource } from './creator-new-work.candidate.mjs';
import { findConfirmedGuidedProject } from './creator-confirmed-guided-discovery.candidate.mjs';
import { bindCreatorProjectToNativeOwner } from './creator-project-publication.candidate.mjs';
import { createProjectDraftTimeline } from './author-draft-timeline-project.mjs';

const fail = () => { throw Object.assign(new Error('已确认项目当前以只读方式冷打开'), { code: 'CREATOR_CONFIRMED_READ_ONLY' }); };
export async function openConfirmedGuidedDshCreatorProject({ native, projectsRoot, projectId, expected, authorize }) {
  check(typeof native?.withReservation === 'function' && native.capabilities?.confirmedProjectOpen === true &&
    typeof native.captureConfirmedProjectScope === 'function' && typeof authorize === 'function',
    'CREATOR_OWNER_UNAVAILABLE', '原生确认项目冷开未就绪');
  const originalNative = native, scope = native.captureConfirmedProjectScope();
  const descriptors = Object.getOwnPropertyDescriptors(native);
  descriptors.withReservation = { enumerable:true, value: async (...args) => {
    scope.assertCurrent();
    const value = await originalNative.withReservation(...args);
    scope.assertCurrent(); return value;
  } };
  native = Object.freeze(Object.defineProperties({}, descriptors));
  const allowed = operation => check(authorize({ operation, projectId, origin: null }) === true,
    'CREATOR_PROJECT_FORBIDDEN', '当前作者无权读取该项目');
  allowed('open');
  const found = findConfirmedGuidedProject(projectsRoot, projectId, expected);
  // Mature open validates the exact head, acquires owner.lock, then validates again.
  const session = openCreatorProjectSession({ dataRoot: found.projectRoot, expected,
    profile: dshBlankCreatorSource().profile, io: found.io, includeCurrentValues: true });
  const descriptionId = randomUUID(), checkpoint = structuredClone(expected);
  let publication, pending = false, pendingRead = false, closed = false, openError;
  function accept(description) {
    check(description?.projectId === projectId && description.descriptionId === descriptionId &&
      equalCheckpoint(description.checkpoint, checkpoint) && description.readOnly === true,
      'CREATOR_OWNER_DESCRIPTION', '原生没有确认本代同项目冷开');
    publication = bindCreatorProjectToNativeOwner({ native, session, descriptionId, origin: null,
      authorize: context => ['state', 'close'].includes(context.operation) && authorize(context) === true });
    openError = undefined;
  }
  async function cleanupKnown(error) {
    try {
      // A known failed terminal can be before registration or after delivery.
      // Read the one caller-known descriptor; never guess a different one.
      let exists = true;
      try { await native.withReservation(null, lease => lease.request({ operation:'status', projectId, descriptionId })); }
      catch (cause) { if (cause.code !== 'DSHT_CREATOR_OWNER_DESCRIPTION') throw cause; exists = false; }
      if (exists) await native.withReservation(null, lease => lease.request({ operation:'revoke', projectId, descriptionId }));
      await session.close(); closed = true;
    } catch (cause) {
      const primary = Object.assign(new AggregateError([error, cause], '冷开失败且原清理未完全成功', { cause:error }), {code:error.code});
      Object.defineProperty(primary, 'coldOpenProject', {value:project}); throw primary;
    }
  }
  async function recoverOpen() {
    if (!pending) return;
    allowed('state'); scope.assertCurrent();
    check(typeof native.recoverConfirmedProjectReceipt === 'function', 'CREATOR_COLD_OPEN_RECOVERY_UNAVAILABLE', '同代原打开回执核对未接入');
    const terminal = await native.recoverConfirmedProjectReceipt({projectId,descriptionId,checkpoint});
    scope.assertCurrent();
    check(terminal.operation === 'open-confirmed-guided', 'CREATOR_COLD_OPEN_SCOPE', '原终态不是本次打开');
    if (!terminal.ok) {
      pending = false;
      const error = Object.assign(new Error(terminal.error?.message ?? '原生项目打开失败', {cause:terminal.error}),
        {code:terminal.error?.code ?? 'DSHT_CREATOR_OWNER'});
      openError = error; await cleanupKnown(error); throw error;
    }
    accept(terminal.value); pending = false;
  }
  async function read() {
    scope.assertCurrent(); allowed('state'); await recoverOpen();
    check(!closed && publication, 'PROJECT_NOT_OPEN', '确认项目未打开或已关闭');
    if (pendingRead) {
      const terminal = await native.recoverConfirmedProjectReceipt({projectId,descriptionId,checkpoint});
      scope.assertCurrent();
      check(terminal.operation === 'read-confirmed-guided', 'CREATOR_COLD_OPEN_SCOPE', '原终态不是本次读取');
      pendingRead = false;
      if (!terminal.ok) throw Object.assign(new Error(terminal.error?.message ?? '原生项目读取失败', {cause:terminal.error}),
        {code:terminal.error?.code ?? 'DSHT_CREATOR_OWNER'});
    } else {
      try { await native.withReservation(null, lease => lease.request({ operation: 'read-confirmed-guided', projectId, descriptionId, checkpoint })); }
      catch (error) { if (error.code === 'DSHT_CREATOR_OWNER_UNKNOWN') pendingRead = true; throw error; }
    }
    session.exportConfirmed({ expected:checkpoint });
    const state = await publication.workbench.getState();
    scope.assertCurrent(); return state;
  }
  const timeline = createProjectDraftTimeline({ projectRoot: found.projectRoot, io: found.io,
    sourceDocument: dshBlankCreatorSource().source.document, session, getState: read,
    assertCurrent: () => { scope.assertCurrent(); allowed('state'); } });
  const project = Object.freeze({ projectId, title: found.title, readOnly:true, recoverOpen,
    getDraftTimeline: timeline.read,
    workbench: Object.freeze({getState:read, async getGuideState() {
      const state = await read();
      scope.assertCurrent();
      return {brief:null,question:null,answer:null,drafted:true,busy:false,recovered:true,
        persistedAuthorInputs:state.authorRecords.explicit.map(row=>({text:row.text,mode:row.mode}))};
    },propose:fail,revise:fail,reject:fail,confirm:fail,reconcile:fail,submit:fail}),
    apply:fail,download:fail,preview:fail,
    async close() {
      if (closed) return {closed:true};
      await recoverOpen();
      if (pendingRead) await read();
      if (publication) { const result = await publication.close(); closed = true; return result; }
      await cleanupKnown(openError); return {closed:true};
    },
  });
  try {
    const description = await native.withReservation(null, lease => lease.request({ operation:'open-confirmed-guided',projectId,descriptionId,checkpoint }));
    accept(description); return project;
  } catch (error) {
    openError = error;
    if (error.code === 'DSHT_CREATOR_OWNER_UNKNOWN' || native.awaitingNative) {
      pending = true; Object.defineProperty(error, 'coldOpenProject', {value:project}); throw error;
    }
    await cleanupKnown(error); throw error;
  }
}
openConfirmedGuidedDshCreatorProject.draftTimeline = true;
