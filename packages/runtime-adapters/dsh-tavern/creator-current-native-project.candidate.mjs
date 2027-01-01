import { isDeepStrictEqual } from 'node:util';
import { createCreatorProjectSession } from '../../../scripts/creator-project-session.mjs';
import { bindCreatorProjectToNativeOwner } from './creator-project-publication.candidate.mjs';
import { createProjectDraftTimeline } from './author-draft-timeline-project.mjs';

const failure = (code, message) => Object.assign(new Error(message), { code });

/** The authenticated host owns projectRoot and the project permission. The
 * caller cannot supply an origin from a request or import source from disk. */
export async function openCurrentNativeCreatorProject({ native, projectRoot, io, call, authorize } = {}) {
  if (typeof native?.readOrigin !== 'function' || typeof native.withReservation !== 'function' ||
      typeof authorize !== 'function') throw new TypeError('Current trusted play and project authorization are required');
  const origin = native.readOrigin();
  if (!origin) throw failure('CREATOR_ORIGIN_CHANGED', '请先打开并等待原作品就绪');
  if (native.capabilities?.source !== true) throw failure('CREATOR_OWNER_UNAVAILABLE', '原作品制作来源未就绪');
  function allowed(projectId = null) {
    if (authorize({ operation: 'open', projectId, origin }) !== true) {
      throw failure('CREATOR_PROJECT_FORBIDDEN', '当前账号无权为该原档打开制作项目');
    }
  }
  allowed();
  return native.withReservation(origin, async lease => {
    const target = { kind: 'edit', workId: lease.origin.workId, sessionId: lease.origin.sessionId };
    const returned = value => value?.kind === 'edit' && isDeepStrictEqual(value.returnTarget, { ...origin, intent: 'resume' });
    const observed = await lease.request({ operation: 'source', ...target });
    if (!returned(observed) || !observed.nativeSource || !observed.creator?.source || !observed.creator?.profile) {
      throw failure('CREATOR_SOURCE_INVALID', '原生来源没有确认当前卡和原档');
    }
    allowed();
    const { source, profile } = observed.creator;
    const session = createCreatorProjectSession({ dataRoot: projectRoot, io, call, source, profile, includeCurrentValues: true });
    const { projectId } = session.getState();
    let description;
    try {
      description = await lease.request({ operation: 'describe', ...target, projectRoot, projectId });
      if (!returned(description) || description.projectId !== projectId || !description.descriptionId ||
          !isDeepStrictEqual(observed.creator, description.creator) || !isDeepStrictEqual(observed.nativeSource, description.nativeSource)) {
        throw failure('CREATOR_SOURCE_CHANGED', '原卡在打开工坊时已变更，请重新从当前档进入');
      }
      allowed(projectId);
      let timeline;
      const project = bindCreatorProjectToNativeOwner({ session, native, descriptionId: description.descriptionId, origin, authorize,
        createDraftRollbackInput: (input, state) => timeline.rollbackInput(input, state) });
      timeline = createProjectDraftTimeline({ projectRoot, io, sourceDocument: source.document,
        session, getState: project.workbench.getState });
      const title = observed.nativeSource.raw?.data?.name;
      return Object.freeze({ ...project, getDraftTimeline: timeline.read,
        title: typeof title === 'string' && title.trim() ? title : projectId });
    } catch (error) {
      const cleanup = [];
      try { await session.close(); } catch (cause) { cleanup.push(cause); }
      if (description?.projectId === projectId && description.descriptionId) {
        try { await lease.request({ operation: 'revoke', projectId, descriptionId: description.descriptionId }); }
        catch (cause) { cleanup.push(cause); }
      }
      if (cleanup.length) throw Object.assign(new AggregateError([error, ...cleanup], '打开制作项目后的原租约／描述释放失败', { cause: error }), { code: error.code });
      throw error;
    }
  });
}
openCurrentNativeCreatorProject.draftTimeline = true;
