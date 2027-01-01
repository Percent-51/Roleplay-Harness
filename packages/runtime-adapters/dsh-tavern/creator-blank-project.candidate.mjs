import { isDeepStrictEqual } from 'node:util';
import { createCreatorProjectSession } from '../../../scripts/creator-project-session.mjs';
import { dshBlankCreatorSource } from './creator-new-work.candidate.mjs';
import { bindCreatorProjectToNativeOwner } from './creator-project-publication.candidate.mjs';
import { createProjectDraftTimeline } from './author-draft-timeline-project.mjs';

const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };

/** Trusted host only. A blank project is not an imported or currently played
 * work. The existing edit-current constructor and public routes are unchanged. */
export async function openBlankDshCreatorProject({ native, projectRoot, io, authorize } = {}) {
  if (typeof native?.withReservation !== 'function' || typeof authorize !== 'function') {
    throw new TypeError('Blank creation requires the trusted native owner and project authorization');
  }
  if (native.capabilities?.source !== true) fail('CREATOR_OWNER_UNAVAILABLE', '原生空白制作来源未就绪');
  function allowed(operation, projectId = null) {
    if (authorize({ operation, projectId, origin: null }) !== true) {
      fail('CREATOR_PROJECT_FORBIDDEN', '当前作者无权进行此空白项目操作');
    }
  }
  const blankReply = value => value?.kind === 'new' && value.nativeSource === null && value.returnTarget === null;
  allowed('open');
  return native.withReservation(null, async lease => {
    const observed = await lease.request({ operation: 'source', kind: 'new' });
    if (!blankReply(observed) || !isDeepStrictEqual(observed.creator, dshBlankCreatorSource())) {
      fail('CREATOR_BLANK_SOURCE_INVALID', '原生没有提供完整且无原档的六字段空白来源');
    }
    allowed('open');
    let session, description;
    const call = native.capabilities?.author === true ? async (agentId, messages) => {
      if (agentId !== 'creator-document') fail('CREATOR_MODEL_INPUT_INVALID', '只接受原工坊的制作提案');
      const projectId = session.getState().projectId;
      allowed('model', projectId);
      return native.withReservation(null, async authorLease => {
        allowed('model', projectId);
        const result = await authorLease.request({ operation: 'author', projectId,
          descriptionId: description.descriptionId, messages });
        allowed('model', projectId);
        if (typeof result?.text !== 'string' || !result.text.trim()) {
          fail('CREATOR_MODEL_REPLY_INVALID', '原作者未交付已完成的制作文本');
        }
        return result.text;
      });
    } : undefined;
    session = createCreatorProjectSession({ dataRoot: projectRoot, io, ...observed.creator, call });
    const { projectId } = session.getState();
    try {
      description = await lease.request({ operation: 'describe', kind: 'new', projectId, projectRoot });
      if (!blankReply(description) || description.projectId !== projectId || !description.descriptionId ||
          !isDeepStrictEqual(description.creator, observed.creator)) {
        fail('CREATOR_BLANK_SOURCE_CHANGED', '打开空白项目时原生来源或项目绑定不一致');
      }
      allowed('open', projectId);
      let timeline;
      const project = bindCreatorProjectToNativeOwner({ session, native,
        descriptionId: description.descriptionId, origin: null, authorize,
        createDraftRollbackInput: (input, state) => timeline.rollbackInput(input, state) });
      timeline = createProjectDraftTimeline({ projectRoot, io, sourceDocument: observed.creator.source.document,
        session, getState: project.workbench.getState });
      return Object.freeze({ ...project, getDraftTimeline: timeline.read, title: '新人物' });
    } catch (error) {
      const cleanup = [];
      if (description?.projectId === projectId && description.descriptionId) {
        try { await lease.request({ operation: 'revoke', projectId, descriptionId: description.descriptionId }); }
        catch (cause) { cleanup.push(cause); }
      }
      try { await session.close(); } catch (cause) { cleanup.push(cause); }
      if (cleanup.length) throw Object.assign(new AggregateError([error, ...cleanup], '空白项目打开失败且原描述／项目释放未确认', { cause: error }), { code: error.code });
      throw error;
    }
  });
}
openBlankDshCreatorProject.draftTimeline = true;
