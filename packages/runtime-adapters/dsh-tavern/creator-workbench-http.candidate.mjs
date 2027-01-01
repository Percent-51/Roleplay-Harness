import { discoverConfirmedDshEditProjects } from './creator-confirmed-edit-discovery.candidate.mjs';
import { discoverConfirmedGuidedProjects } from './creator-confirmed-guided-discovery.candidate.mjs';
import { openConfirmedGuidedDshCreatorProject } from './creator-confirmed-guided-project.candidate.mjs';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createBoundedProjectIO } from '../../client/creator-panel/src/host/bounded-project-io.mjs';
import { CreatorOriginReadFailure } from './creator-owner-binding.candidate.mjs';
import { equalCheckpoint, exact, ID } from '../../../scripts/creator-project-store.mjs';
import { openCurrentNativeCreatorProject } from './creator-current-native-project.candidate.mjs';
import { resumeDshAuthorDialogueProject, discoverDshAuthorDialogueDrafts } from './creator-guided-blank-project.candidate.mjs';

export const workshopEndpoint = '/api/rph-creator-workbench';
const service = 'dshCreatorOwnerBinding';
const operations = ['list-projects', 'read-project', 'locate-work', 'enter', 'state', 'propose', 'revise', 'reject',
  'confirm', 'reconcile', 'close', 'apply', 'download', 'preview', 'read-draft-timeline', 'rollback-draft-timeline', 'resume-author-draft'];
const privateUnknown = new Set(['DSHT_CREATOR_OWNER_UNKNOWN', 'CREATOR_APPLY_REPLY_INVALID', 'CREATOR_PREVIEW_REPLY_INVALID']);
const messages = {
  AUTHOR_DRAFT_UNAVAILABLE: '此项目尚未提供原草稿时间线。原项目仍可使用。',
  AUTHOR_DRAFT_ACTION_PENDING: '请先核对原作者请求与释放，并确认或拒绝当前提案。',
  AUTHOR_DRAFT_SCHEMA_CHANGED: '原字段或文档已变化，暂不能无损恢复旧稿。',
  AUTHOR_DRAFT_NO_CHANGES: '这版与当前确认稿相同，无需回滚。',
  AUTHOR_DRAFT_INPUT_INVALID: '请明确说明要恢复哪版及本次意图。',
  DSHT_CURRENT_AUTHOR_STOP_UNAVAILABLE: '此宿主没有当前卡作者单次停止能力，原请求与稿保留。',
  DSHT_CURRENT_AUTHOR_CANCELLED: '本次制作已停止并确认释放，原输入与稿保留。',
  CURRENT_AUTHOR_STOP_SCOPE: '停止或读取不是本项目的同一次作者请求。',
  DSHT_AUTHOR_CANCEL_UNAVAILABLE: '本项目没有作者取消入口。',
  DSHT_AUTHOR_CANCEL_STALE: '这次取消或查询不属于当前作者回合。',
  DSHT_AUTHOR_CANCEL_SCOPE: '原作者取消回执不属于本项目回合。',
  DSHT_AUTHOR_CANCEL_UNCONFIRMED: '本次作者取消尚未确认，不能继续派发。',
  CREATOR_INPUT_INVALID: '工坊请求格式无效。', CREATOR_ORIGIN_CHANGED: '请从当前已经就绪的原档进入工坊。',
  CREATOR_OWNER_UNAVAILABLE: '原生制作端未就绪。', CREATOR_SOURCE_CHANGED: '原卡在打开工坊时已变更，请从当前档重新进入。',
  CREATOR_OWNER_BUSY: '原档或制作操作仍在进行，请等原回执。', CREATOR_PROJECT_BUSY: '制作项目仍在等待原操作。',
  CREATOR_PROJECT_FORBIDDEN: '当前作者无权操作该项目。', PROJECT_NOT_OPEN: '制作项目未打开。',
  CHECKPOINT_STALE: '项目已变更，请重新读取后确认。', CREATOR_NOT_APPLIED: '请先应用本次确认的独立副本。',
  CREATOR_APPLY_DISPATCHED: '该确认已派发，请核对原结果，不重复写入。',
  CREATOR_PREVIEW_DISPATCHED: '试玩已派发，请核对原结果，不重复开档。',
  CREATOR_PREVIEW_RECEIPT_SCOPE: '这次核对不属于当前原档与原试玩请求。',
  CREATOR_PREVIEW_RECEIPT_NOT_FOUND: '未核对到能继续的试玩档，不会重新开局。',
  CREATOR_PREVIEW_STATUS_FAILED: '原状态读取失败，可再次核对；不会重开试玩。',
  DSHT_CREATOR_OWNER_RECOVERY_RUNNING: '原试玩请求还未结束，稍后可再次核对。',
  DSHT_CREATOR_OWNER_RECOVERY_UNKNOWN: '原试玩结果还未确认，不会重新开局。',
  CREATOR_MODEL_PROPOSAL_NOT_AUTHORIZED: '本次宿主未授权制作助手模型提案。',
  CREATOR_CONFIRMED_READ_ONLY: '此确认稿当前以只读方式打开。',
  CREATOR_PROJECT_SCOPE: '项目不属于本实例的原生确认稿。',
  PROJECT_NOT_FOUND: '本实例未找到这个已确认项目。',
  PROJECT_BUSY: '项目已有作者持有，请先正常关闭。',
  CREATOR_OWNER_DESCRIPTION: '原生没有确认本代项目绑定。',
  DSHT_OPENING_GUIDE_INPUT: '请写一句你想做的作品，或回答当前问题。',
  DSHT_OPENING_GUIDE_DRAFTED: '已有开场草稿，请直接审改差异。',
  DSHT_OPENING_GUIDE_UNAVAILABLE: '此项目没有开场引导。',
  DSHT_OPENING_GUIDE_TURN: '本次制作请求已派发，不会重发。',
  DSHT_OPENING_GUIDE_REPLY: '原制作助手没有交付有效问题或草稿。',
  CREATOR_NATIVE_LORE_PUBLICATION_SCOPE: '请选择这个原端项目的确认稿入库。',
  CREATOR_NATIVE_LORE_PUBLICATION_UNKNOWN: '试作入库结果未确认。请核对原端作品库，不要重新导入。',
  CREATOR_NATIVE_LORE_PUBLISHED_CHANGED: '已入库的试作不再对应确认稿，不会重建或替换。',
  DSHT_OPENING_DIAGNOSIS_UNAVAILABLE: '此项目没有原卡开场诊断。',
  DSHT_OPENING_DIAGNOSIS_INVALID: '诊断没有引用原开场，或未交付限定范围内的有效改动。',
  DSHT_CREATOR_OWNER_MODEL: '本项目的作者请求已派发，可手工审改，不会重发。',
};
const fail = (code, status) => { throw Object.assign(new Error(messages[code]), { code, status }); };
const fields = (value, keys) => exact(value, keys, 'CREATOR_INPUT_INVALID');
const json = (value, status = 200) => Response.json(value, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
const originKey = value => JSON.stringify([value.runtimeId, value.workId, value.sessionId, value.branchId]);

/** Fetch routes must be registered on the official owner-only connection, not
 * on a public webServer route. The project namespace lives only in this scope. */
export function createNativeWorkbenchHttp({ native, instanceRoot, openCurrent = openCurrentNativeCreatorProject,
  openBlank, authorizeModel, openGuidedBlank, openDialogue, createAppliedCopyHttpReader, withHttpRequest,
  draftResume = false, draftDiagnostics = false, authorCancel = false, openingDiagnosis = false, nativeLore = {}, closeOutcomes, onDiagnostic = () => {} }) {
  if (typeof createAppliedCopyHttpReader !== 'function') throw new TypeError('Native workbench HTTP requires createAppliedCopyHttpReader');
  if (withHttpRequest !== undefined && typeof withHttpRequest !== 'function') throw new TypeError('withHttpRequest must be a trusted request-scope function');
  const projects = new Map(), origins = new Map(), loreOpening = new Map();
  const lore = new Map(Object.entries(nativeLore));
  for (const [id, port] of lore) {
    if (!['rph', 'sillytavern'].includes(id) || !['readOrigin','authorize','openProject'].every(key => typeof port?.[key] === 'function')) {
      throw new TypeError('Native lore ports require an original runtime, reader, authorization and project factory');
    }
  }
  let stopping = false, inFlight = 0;
  const blankReady = () => typeof openBlank === 'function' && native.capabilities?.source === true;
  const recoveryReady = () => native.capabilities?.recoverPreview === true && typeof native.recoverPreviewReceipt === 'function';
  const modelConfigured = typeof authorizeModel === 'function';
  const modelReady = () => modelConfigured && native.capabilities?.author === true;
  const guideConfigured = modelConfigured && typeof openGuidedBlank === 'function';
  const diagnosisConfigured = modelConfigured && openingDiagnosis === true;
  const guideReady = () => guideConfigured && modelReady() && native.capabilities?.source === true && native.capabilities?.openingGuide === true;
  const dialogueReady = () => typeof openDialogue === 'function' && modelReady() && native.capabilities?.source === true && native.capabilities?.openingDialogue === true;
  const draftReady = () => draftResume === true && dialogueReady() && native.capabilities?.unconfirmedDialogueResume === true;
  const cancellationConfigured = authorCancel === true && typeof openDialogue === 'function' && modelConfigured;
  const cancellationReady = () => cancellationConfigured && dialogueReady() && native.capabilities?.authorCancel === true;
  const currentStopReady = () => native.capabilities?.currentAuthorStop === true && typeof native.observeCurrentAuthor === 'function';
  const diagnosisReady = () => diagnosisConfigured && modelReady() && native.capabilities?.source === true && native.capabilities?.openingDiagnosis === true;
  const timelineReady = () => (native.capabilities?.source === true &&
    [openCurrent, openBlank, openGuidedBlank, openDialogue].some(factory => factory?.draftTimeline === true)) ||
    (native.capabilities?.confirmedProjectOpen === true && openConfirmedGuidedDshCreatorProject.draftTimeline === true);
  const timelineProjection = project => ({...(typeof project.getDraftTimeline === 'function' ? {draftTimeline:true} : {}),
    ...(typeof project.resumeAuthorDraft==='function'&&{authorDraftResume:true})});
  const projectFor = input => {
    if (!ID.test(input.projectId ?? '')) fail('CREATOR_INPUT_INVALID', 400);
    const entry = projects.get(input.projectId);
    if (!entry) fail('PROJECT_NOT_OPEN', 404);
    return entry;
  };
  const closeTarget = entry => ({ kind: 'creator', projectId: entry.project.projectId, origin: entry.origin });
  async function close(entry, mark) {
    const receipt = await entry.project.close();
    if (mark && receipt?.closed !== true) throw Object.assign(new Error('原项目释放未确认'), { code: 'DSHT_CLOSE_NOT_PROVEN' });
    projects.delete(entry.project.projectId);
    if (entry.origin !== null) origins.delete(originKey(entry.origin));
    mark?.('released');
    return { closed: true, ...(receipt?.resumable === true && { resumable: true }) };
  }
  function authorize(entryOrigin, context) {
    if (!isDeepStrictEqual(context.origin, entryOrigin)) return false;
    const port = lore.get(entryOrigin?.runtimeId);
    if (port) return port.authorize(context) === true;
    if (context.operation !== 'model') return true;
    return modelReady() && (entryOrigin === null || isDeepStrictEqual(native.readOrigin(), entryOrigin)) &&
      authorizeModel(context) === true;
  }
  const publication = entry => lore.has(entry.origin?.runtimeId) ? {publication:'native-lore'} : {};
  async function recoverEntry(entry) {
    if (entry.resumable && typeof entry.project.recoverOpen === 'function') {
      const project = await entry.project.recoverOpen();
      if (project?.projectId !== entry.project.projectId) fail('CREATOR_PROJECT_SCOPE', 409);
      entry.project = project;
    }
    return entry;
  }
  const draftProjection = (entry, state) => entry.resumable && state.checkpoint.version === 0 ? { resumable: true } : {};
  async function describe(entry) {
    await recoverEntry(entry);
    const {project, origin} = entry;
    const state = await project.workbench.getState();
    return { projectId: project.projectId, title: project.title, state, ...(origin === null && { isBlank: true }), ...publication(entry),
      ...draftProjection(entry, state), ...timelineProjection(project), ...(entry.resumable && { guide: await project.workbench.getGuideState() }) };
  }
  async function create(origin, factory) {
    const parent = join(instanceRoot, 'creator-workbench', 'projects');
    const projectRoot = join(parent, randomUUID());
    const io = createBoundedProjectIO({ dataRoot: projectRoot });
    mkdirSync(parent, { recursive: true });
    const project = await factory({ native, projectRoot, io, authorize: context => authorize(origin, context),
      ...(factory === openDialogue && cancellationConfigured && {authorCancel:true}),
      ...(factory === openDialogue && draftReady() && {draftResume:true}) });
    const entry = { project, origin, ...(project.resumable === true && {resumable:true}) };
    projects.set(project.projectId, entry);
    if (origin !== null) origins.set(originKey(origin), entry);
    return describe(entry);
  }
  async function locate(input) {
    fields(input, ['runtimeId', 'workId', 'sessionId']);
    const port = lore.get(input.runtimeId);
    if (port) {
      const live = port.readOrigin();
      if (!live || ![input.workId,input.sessionId].every(id => typeof id === 'string' && id.trim()) ||
          live.runtimeId !== input.runtimeId || live.workId !== input.workId || live.sessionId !== input.sessionId ||
          (live.runtimeId === 'rph' && (typeof live.branchId !== 'string' || !live.branchId.trim()))) {
        fail('CREATOR_ORIGIN_CHANGED',409);
      }
      const origin = {runtimeId:live.runtimeId,workId:live.workId,sessionId:live.sessionId,
        ...(live.runtimeId === 'rph' && {branchId:live.branchId})};
      const key = originKey(origin);
      if (loreOpening.has(key)) return loreOpening.get(key);
      if (origins.has(key)) return describe(origins.get(key));
      const opening = create(origin, context => port.openProject(context));
      loreOpening.set(key,opening);
      try { return await opening; } finally { loreOpening.delete(key); }
    }
    const origin = native.readOrigin();
    if (!origin || !isDeepStrictEqual(input, origin)) fail('CREATOR_ORIGIN_CHANGED', 409);
    const current = origins.get(originKey(origin));
    return current ? describe(current) : create(origin, openCurrent);
  }
  async function invokeBase(action, input) {
    if (action === 'list-projects') {
      fields(input, []);
      const visible = [...projects.values()].filter(({project,origin}) => {
        const port = lore.get(origin?.runtimeId);
        if (!port) return true;
        const live = port.readOrigin();
        return Object.keys(origin).every(key => origin[key] === live?.[key]) &&
          authorize(origin,{operation:'state',projectId:project.projectId,origin});
      });
      return { projects: await Promise.all(visible.map(async entry => {
        await recoverEntry(entry);
        const {project,origin} = entry;
        const state = await project.workbench.getState();
        return { projectId: project.projectId, title: project.title,
          checkpoint: state.checkpoint, isBlank: origin === null, ...publication(entry), resumable: false,
          ...(project.readOnly === true && {readOnly:true}) };
      })) };
    }
    if (action === 'locate-work') return locate(input);
    if (action === 'create-blank-work') {
      fields(input, ['runtimeId']);
      if (input.runtimeId !== 'dsh-tavern') fail('CREATOR_INPUT_INVALID', 400);
      if (!blankReady()) fail('CREATOR_OWNER_UNAVAILABLE', 409);
      return create(null, openBlank);
    }
    if (action === 'create-guided-blank-work') {
      fields(input, ['runtimeId']);
      if (input.runtimeId !== 'dsh-tavern') fail('CREATOR_INPUT_INVALID', 400);
      if (!guideReady()) fail('DSHT_OPENING_GUIDE_UNAVAILABLE', 409);
      return create(null, openGuidedBlank);
    }
    if (action === 'close-outcome' || action === 'close' && Object.hasOwn(input, 'closeRequest')) {
      fields(input, ['projectId', 'closeRequest']);
      if (!closeOutcomes) throw Object.assign(new Error('原关闭结果未接入'), { code: 'DSHT_CLOSE_UNSUPPORTED' });
      const request = input.closeRequest;
      if (request?.target?.kind !== 'creator' || request.target.projectId !== input.projectId)
        throw Object.assign(new Error('关闭目标与项目不符'), { code: 'DSHT_CLOSE_TARGET' });
      const outcome = closeOutcomes.read(request);
      if (action === 'close-outcome') return outcome;
      if (outcome.state !== 'unknown') return closeOutcomes.run(request, request.target, () => { throw new Error('Cached close must not dispatch'); });
      const current = projectFor(input);
      return closeOutcomes.run(request, closeTarget(current), mark => close(current, mark), { deferSettlement:true });
    }
    if (action === 'create-author-dialogue') {
      fields(input, ['runtimeId']);
      if (input.runtimeId !== 'dsh-tavern' || !dialogueReady()) fail('DSHT_OPENING_GUIDE_UNAVAILABLE', 409);
      return create(null, openDialogue);
    }
    const entry = await recoverEntry(projectFor(input)), { project } = entry;
    const wb = project.workbench;
    if (project.readOnly === true && ['propose','revise','reject','confirm','reconcile','revise-opening-dialogue',
      'submit-opening-guide','diagnose-opening','apply','download','preview','publish-native-lore','rollback-draft-timeline','resume-author-draft'].includes(action)) fail('CREATOR_CONFIRMED_READ_ONLY', 409);
    switch (action) {
      case 'resume-author-draft': {
        fields(input,['projectId','sessionId','failedTurn','checkpoint','resumeRef','text']);
        if(entry.origin!==null||typeof project.resumeAuthorDraft!=='function'||native.capabilities?.authorDraftResume!==true)
          fail('DSHT_AUTHOR_DRAFT_RESUME_UNAVAILABLE',409);
        if(!ID.test(input.sessionId??'')||!ID.test(input.resumeRef??'')||!/^dialogue:[1-9]\d*$/u.test(input.failedTurn??'')||
          typeof input.text!=='string'||!input.text.trim())fail('CREATOR_INPUT_INVALID',400);
        if(!authorize(entry.origin,{operation:'model',projectId:project.projectId,origin:entry.origin}))fail('CREATOR_MODEL_PROPOSAL_NOT_AUTHORIZED',403);
        const {projectId,...request}=input;return project.resumeAuthorDraft(request);
      }
      case 'read-draft-timeline':
        fields(input, ['projectId']);
        if (typeof project.getDraftTimeline !== 'function') fail('AUTHOR_DRAFT_UNAVAILABLE', 409);
        return project.getDraftTimeline();
      case 'rollback-draft-timeline': {
        fields(input, ['projectId','checkpoint','entryId','authorInput']);
        if (typeof input.entryId !== 'string' || !input.entryId.trim() || typeof input.authorInput !== 'string' || !input.authorInput.trim())
          fail('CREATOR_INPUT_INVALID', 400);
        if (typeof project.rollbackDraftTimeline !== 'function') fail('AUTHOR_DRAFT_UNAVAILABLE', 409);
        if (!authorize(entry.origin, {operation:'propose',projectId:project.projectId,origin:entry.origin})) fail('CREATOR_PROJECT_FORBIDDEN',403);
        return {proposal: await project.rollbackDraftTimeline({checkpoint:input.checkpoint,entryId:input.entryId,authorInput:input.authorInput})};
      }
      case 'read-project': case 'state': {
        fields(input, ['projectId']);
        if(typeof project.prepareAppliedReceiptRead==='function')await project.prepareAppliedReceiptRead();
        const state = await wb.getState();
        const receipt = typeof project.readAppliedReceipt === 'function' ? { appliedReceipt: await project.readAppliedReceipt() } : {};
        return { projectId: project.projectId, title: project.title, state, checkpoint: state.checkpoint, isBlank: entry.origin === null, ...publication(entry), ...receipt,
          ...draftProjection(entry, state), ...timelineProjection(project) };
      }
      case 'enter': {
        fields(input, ['projectId', 'checkpoint']);
        const state = await wb.getState();
        if (!equalCheckpoint(input.checkpoint, state.checkpoint)) fail('CHECKPOINT_STALE', 409);
        return { state };
      }
      case 'revise-opening-dialogue': {
        fields(input, ['projectId', 'binding', 'text']);
        if (!dialogueReady() || entry.origin !== null || typeof wb.reviseFromText !== 'function') fail('DSHT_OPENING_GUIDE_UNAVAILABLE', 409);
        if (typeof input.text !== 'string' || !input.text.trim()) fail('CREATOR_INPUT_INVALID', 400);
        if (!authorize(entry.origin, { operation:'model', projectId:project.projectId, origin:entry.origin })) fail('CREATOR_MODEL_PROPOSAL_NOT_AUTHORIZED', 403);
        return wb.reviseFromText(input.binding, input.text);
      }
      case 'current-author-pending': case 'stop-current-author': case 'read-current-author': {
        const pending = action === 'current-author-pending';
        fields(input, pending ? ['projectId'] : ['id','projectId','projectDescriptionId','sessionId']);
        if (!currentStopReady() || entry.origin === null || project.readOnly === true) fail('DSHT_CURRENT_AUTHOR_STOP_UNAVAILABLE',409);
        const method = pending ? 'readPendingCurrentAuthor' : action === 'stop-current-author' ? 'stopCurrentAuthor' : 'readCurrentAuthor';
        if (typeof wb[method] !== 'function') fail('DSHT_CURRENT_AUTHOR_STOP_UNAVAILABLE',409);
        return pending ? wb[method]() : wb[method](input);
      }
      case 'cancel-author': case 'read-author-cancel': {
        fields(input, ['projectId', 'turn']);
        if (!/^dialogue:[1-9]\d*$/u.test(input.turn ?? '')) fail('CREATOR_INPUT_INVALID', 400);
        const method = action === 'cancel-author' ? 'cancelAuthor' : 'readAuthorCancellation';
        if (!cancellationReady() || entry.origin !== null || typeof wb[method] !== 'function') fail('DSHT_AUTHOR_CANCEL_UNAVAILABLE',409);
        if (!authorize(entry.origin, {operation:action,projectId:project.projectId,origin:entry.origin})) fail('CREATOR_PROJECT_FORBIDDEN',403);
        return wb[method](input.turn);
      }
      case 'read-opening-guide': {
        fields(input, ['projectId']);
        if (entry.origin !== null || typeof wb.getGuideState !== 'function') fail('DSHT_OPENING_GUIDE_UNAVAILABLE', 409);
        return { guide: await wb.getGuideState() };
      }
      case 'submit-opening-guide': {
        const replying = Object.hasOwn(input, 'replyTo');
        fields(input, replying ? ['projectId', 'text', 'replyTo'] : ['projectId', 'text']);
        if (typeof input.text !== 'string' || !input.text.trim() ||
            (replying && (typeof input.replyTo !== 'string' || !input.replyTo.trim()))) fail('CREATOR_INPUT_INVALID', 400);
        if (!(guideReady() || dialogueReady()) || entry.origin !== null || typeof wb.submit !== 'function') fail('DSHT_OPENING_GUIDE_UNAVAILABLE', 409);
        if (!authorize(entry.origin, { operation: 'model', projectId: project.projectId, origin: entry.origin })) fail('CREATOR_MODEL_PROPOSAL_NOT_AUTHORIZED', 403);
        return wb.submit({ text: input.text, ...(replying && { replyTo: input.replyTo }) });
      }
      case 'read-opening-diagnosis': {
        fields(input, ['projectId']);
        if (entry.origin === null || typeof wb.getOpeningDiagnosis !== 'function') fail('DSHT_OPENING_DIAGNOSIS_UNAVAILABLE', 409);
        return { diagnosis: await wb.getOpeningDiagnosis() };
      }
      case 'diagnose-opening': {
        fields(input, ['projectId', 'text']);
        if (typeof input.text !== 'string' || !input.text.trim()) fail('CREATOR_INPUT_INVALID', 400);
        if (!diagnosisReady() || entry.origin === null || typeof wb.diagnoseOpening !== 'function') fail('DSHT_OPENING_DIAGNOSIS_UNAVAILABLE', 409);
        if (!authorize(entry.origin, { operation: 'model', projectId: project.projectId, origin: entry.origin })) fail('CREATOR_MODEL_PROPOSAL_NOT_AUTHORIZED', 403);
        return wb.diagnoseOpening({ text: input.text });
      }
      case 'propose': {
        const { projectId, ...request } = input;
        if (request.mode === 'model') {
          if (!authorize(entry.origin, { operation:'model', projectId, origin:entry.origin })) fail('CREATOR_MODEL_PROPOSAL_NOT_AUTHORIZED', 403);
          fields(request, ['mode', 'authorInput', 'targetSelection']);
        }
        return { proposal: await wb.propose(request) };
      }
      case 'revise': fields(input, ['projectId', 'binding', 'changes']); return { proposal: await wb.revise(input.binding, input.changes) };
      case 'reject': fields(input, ['projectId', 'binding', 'reason']); return wb.reject(input.binding, input.reason);
      case 'confirm':
        fields(input, ['projectId', 'binding', 'requestId']);
        if (typeof input.requestId !== 'string' || !input.requestId.trim()) fail('CREATOR_INPUT_INVALID', 400);
        return wb.confirm(input.binding);
      case 'reconcile': fields(input, ['projectId']); return wb.reconcile();
      case 'close': fields(input, ['projectId']); return close(entry);
      case 'read-preview': {
        fields(input, ['projectId', 'checkpoint']);
        if (!recoveryReady() || typeof project.readPreview !== 'function') fail('CREATOR_PREVIEW_RECEIPT_SCOPE', 409);
        const { target, nativeFailure } = await project.readPreview(input.checkpoint);
        if (nativeFailure) try { onDiagnostic({ operation: action, error: nativeFailure }); } catch { /* Private diagnostics only. */ }
        return target;
      }
      case 'read-native-lore-publication': {
        fields(input, ['projectId', 'checkpoint']);
        if (!lore.has(entry.origin?.runtimeId) || typeof project.readTrialReceipt !== 'function') fail('CREATOR_NATIVE_LORE_PUBLICATION_SCOPE',409);
        return project.readTrialReceipt(input.checkpoint);
      }
      case 'publish-native-lore': {
        fields(input, ['projectId', 'checkpoint']);
        if (!lore.has(entry.origin?.runtimeId) || typeof project.publishTrial !== 'function') fail('CREATOR_NATIVE_LORE_PUBLICATION_SCOPE',409);
        return project.publishTrial(input.checkpoint);
      }
      case 'apply': case 'download': case 'preview':
        fields(input, ['projectId', 'checkpoint']);
        if (lore.has(entry.origin?.runtimeId)) fail('CREATOR_NATIVE_LORE_PUBLICATION_SCOPE',409);
        return project[action](input.checkpoint);
      default: throw new TypeError('Unregistered workbench operation');
    }
  }
  const appliedRead = createAppliedCopyHttpReader(native, context => authorize(null, context));
  const coldOpening = new Set();
  const coldUnconfirmedCodes = new Set(['CREATOR_COLD_OPEN_TERMINAL_UNAVAILABLE',
    'DSHT_CREATOR_OWNER_RECOVERY_RUNNING', 'DSHT_CREATOR_OWNER_RECOVERY_UNKNOWN']);
  const coldReady = () => native.capabilities?.confirmedProjectOpen === true;
  async function invoke(action, input) {
    if (action === 'read-applied-copy') return appliedRead.read(input);
    if (action === 'open-unconfirmed-dialogue') {
      fields(input, ['projectId', 'checkpoint']);
      if (!ID.test(input.projectId ?? '')) fail('CREATOR_INPUT_INVALID', 400);
      if (!draftReady()) fail('CREATOR_OWNER_UNAVAILABLE', 409);
      equalCheckpoint(input.checkpoint, input.checkpoint);
      if (input.checkpoint.projectId !== input.projectId) fail('CHECKPOINT_STALE', 409);
      if (coldOpening.has(input.projectId)) fail('CREATOR_PROJECT_BUSY', 409);
      coldOpening.add(input.projectId);
      try {
        let entry = projects.get(input.projectId);
        if (entry) {
          if (entry.project.readOnly === true || entry.resumable !== true) fail('CREATOR_PROJECT_SCOPE', 409);
        } else {
          const project = await resumeDshAuthorDialogueProject({ native,
            projectsRoot: join(instanceRoot, 'creator-workbench', 'projects'), projectId: input.projectId,
            expected: input.checkpoint, authorize: context => authorize(null, context),
            ...(cancellationConfigured && {authorCancel:true}) });
          entry = {project,origin:null,resumable:true};projects.set(project.projectId, entry);
        }
        const value = await describe(entry);
        if (!equalCheckpoint(input.checkpoint, value.state.checkpoint)) fail('CHECKPOINT_STALE', 409);
        if (value.state.checkpoint.version !== 0) fail('CREATOR_PROJECT_SCOPE', 409);
        return value;
      } catch (error) {
        if (error.draftResumeProject?.projectId === input.projectId)
          projects.set(input.projectId, {project:error.draftResumeProject,origin:null,resumable:true});
        throw error;
      } finally { coldOpening.delete(input.projectId); }
    }
    if (action === 'open-project') {
      fields(input, ['projectId', 'checkpoint']);
      if (!ID.test(input.projectId ?? '')) fail('CREATOR_INPUT_INVALID', 400);
      if (!coldReady()) fail('CREATOR_OWNER_UNAVAILABLE', 409);
      equalCheckpoint(input.checkpoint, input.checkpoint);
      if (input.checkpoint.projectId !== input.projectId) fail('CHECKPOINT_STALE', 409);
      if (coldOpening.has(input.projectId)) fail('CREATOR_PROJECT_BUSY', 409);
      const existing = projects.get(input.projectId);
      if (existing) {
        const value = await describe(existing);
        if (value.resumable === true) fail('CREATOR_PROJECT_SCOPE', 409);
        if (!equalCheckpoint(input.checkpoint, value.state.checkpoint)) fail('CHECKPOINT_STALE', 409);
        return { ...value, ...(existing.project.readOnly && { readOnly: true }) };
      }
      coldOpening.add(input.projectId);
      try {
        const project = await openConfirmedGuidedDshCreatorProject({ native,
          projectsRoot: join(instanceRoot, 'creator-workbench', 'projects'), projectId: input.projectId,
          expected: input.checkpoint, authorize: context => authorize(null, context) });
        const entry = { project, origin: null };
        projects.set(project.projectId, entry);
        return { ...await describe(entry), readOnly: true };
      } catch (error) {
        if (error.coldOpenProject?.projectId === input.projectId) projects.set(input.projectId, {project:error.coldOpenProject,origin:null});
        throw error;
      } finally { coldOpening.delete(input.projectId); }
    }
    const value = await invokeBase(action, input);
    let discoveredDrafts, excludeProjectIds;
    if (action === 'list-projects' && draftReady() && draftDiagnostics === true) {
      const corruptedDrafts = [];
      discoveredDrafts = discoverDshAuthorDialogueDrafts(join(instanceRoot, 'creator-workbench', 'projects'), {
        onInvalid({ projectId, error }) {
          onDiagnostic({ operation: 'list-projects', projectId, error });
          corruptedDrafts.push({ projectId, error: { code: error.code ?? error.name,
            message: error.code === 'CHECKPOINT_STALE'
              ? '这份关闭草稿的恢复资料与当前项目不一致，暂不能续写。其他项目仍可使用。'
              : '这份关闭草稿的恢复资料无效，暂不能续写。其他项目仍可使用。', retryable: false } });
        },
      });
      if (corruptedDrafts.length) {
        value.corruptedDrafts = corruptedDrafts;
        excludeProjectIds = new Set(corruptedDrafts.map(row => row.projectId));
      }
    }
    if (action === 'list-projects' && native.capabilities?.appliedCopyRead === true) {
      const edits = discoverConfirmedDshEditProjects(join(instanceRoot, 'creator-workbench', 'projects'), { excludeProjectIds });
      const ids = new Set(value.projects.map(row => row.projectId));
      for (const row of value.projects) {
        if (edits.some(edit => edit.projectId === row.projectId && isDeepStrictEqual(edit.checkpoint, row.checkpoint))) row.confirmedEdit = true;
      }
      value.projects.push(...edits.filter(row => !ids.has(row.projectId)));
    }
    if (action === 'list-projects' && coldReady()) {
      const ids = new Set(value.projects.map(row => row.projectId));
      const discovered = discoverConfirmedGuidedProjects(join(instanceRoot, 'creator-workbench', 'projects'), { excludeProjectIds });
      value.projects.push(...discovered.filter(row => !ids.has(row.projectId))
        .map(({projectId,title,checkpoint,isBlank,readOnly,cold}) => ({projectId,title,checkpoint,isBlank,readOnly,cold})));
    }
    if (action === 'list-projects' && draftReady()) {
      const ids = new Set(value.projects.map(row => row.projectId));
      value.projects.push(...(discoveredDrafts ?? discoverDshAuthorDialogueDrafts(join(instanceRoot, 'creator-workbench', 'projects')))
        .filter(row => !ids.has(row.projectId)));
    }
    if (['read-project', 'state'].includes(action) && projects.get(input.projectId)?.project.readOnly) value.readOnly = true;
    return value;
  }
  async function fetch(action, request) {
    let input;
    inFlight++;
    try {
      if (stopping) fail('CREATOR_PROJECT_BUSY', 409);
      if (!/^application\/json(?:\s*;|$)/iu.test(request.headers.get('content-type') ?? '')) fail('CREATOR_INPUT_INVALID', 415);
      try { input = await request.json(); } catch { fail('CREATOR_INPUT_INVALID', 400); }
      if (!input || typeof input !== 'object' || Array.isArray(input)) fail('CREATOR_INPUT_INVALID', 400);
      // Same-ref reads consume only the already accepted private task. A new
      // resume still enters withHttpRequest and the original USER admission.
      if(action==='resume-author-draft'){
        fields(input,['projectId','sessionId','failedTurn','checkpoint','resumeRef','text']);
        const project=projects.get(input.projectId)?.project;
        const {projectId:_projectId,...sameRequest}=input;
        const existing=project?.readDraftResumeResult?.(sameRequest);
        if(existing)return json({ok:true,value:await existing.task});
      }
      const task = () => invoke(action, input);
      const value = withHttpRequest ? await withHttpRequest({action,input,request,entry:projects.get(input.projectId)}, task) : await task();
      if (action !== 'download') return json({ ok: true, value });
      return new Response(value.bytes, { headers: { 'content-type': 'application/zip', 'cache-control': 'no-store',
        'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(value.filename)}` } });
    } catch (error) {
      try { onDiagnostic({ operation: action, error }); } catch { /* Diagnostics do not own the reply. */ }
      if ((action === 'preview' || action === 'apply') && error instanceof CreatorOriginReadFailure) {
        const message = action === 'apply' ? '无法确认原存档就绪，未应用修改。可再次点击应用。' : error.message;
        return json({ ok: false, error: { code: 'CREATOR_ORIGIN_READ_FAILED', message,
          commitStatus: 'not_committed', retryable: false } }, 409);
      }
      if (action === 'read-applied-copy' && (error?.name === 'SyntaxError' || error?.code === 'SyntaxError'))
        return json({ ok: false, error: { code: 'DSHT_CREATOR_RECEIPT_JSON_INVALID', message: '成功回执 JSON 破损，保留原文件。', retryable: false } }, 409);
      const code = typeof error?.code === 'string' && error.code !== 'CREATOR_ORIGIN_READ_FAILED' && /^[A-Z][A-Z0-9_]{0,63}$/u.test(error.code)
        ? error.code : 'CREATOR_WORKBENCH_FAILED';
      const unknown = error?.unknown === true || error?.commitStatus === 'unknown' || privateUnknown.has(code);
      const heldColdUnknown = projects.get(input?.projectId)?.project.readOnly === true &&
        (action === 'open-project' || coldUnconfirmedCodes.has(code));
      return json({ ok: false, error: { code, message: messages[code] ?? (unknown ? '原操作结果未确认，请先核对，不要重复派发。' : '工坊操作失败。'),
        ...((unknown || heldColdUnknown) ? { unknown: true, commitStatus: 'unknown' } : {}), retryable: false } }, error?.status ?? 409);
    } finally { inFlight--; }
  }
  return { runtimeIds:['dsh-tavern',...lore.keys()], capabilities: () => ({ ...(timelineReady() && {draftTimeline:true}), ...(native.capabilities?.authorDraftResume===true && dialogueReady() && {authorDraftResume:true}), ...(native.capabilities?.appliedCopyRead === true && {appliedCopyRead:true}), ...(coldReady() && {confirmedProjectOpen:true}), ...(draftReady() && {unconfirmedDialogueResume:true}), ...(draftReady() && draftDiagnostics === true && {draftListDiagnostics:true}), locateWork:true, ...(currentStopReady() && {currentAuthorStop:true}), modelProposal:modelReady(), createBlankWork:blankReady(), publication:true, ...(cancellationReady() && {authorCancel:true}), ...(dialogueReady() && { openingDialogue:true }), ...(closeOutcomes ? { closeOutcomeQuery:true, closeOwner:closeOutcomes.identity() } : {}),
      ...(lore.size && {nativeLore:[...lore.keys()],nativeLoreReadReceipt:true}),
      ...(recoveryReady() && { recoverPreview: true }),
      ...(guideReady() && { openingGuide: true }), ...(diagnosisReady() && { openingDiagnosis: true }) }),
    routes: [...operations, ...(currentStopReady() ? ['current-author-pending','stop-current-author','read-current-author'] : []), ...(draftReady() ? ['open-unconfirmed-dialogue'] : []), ...(cancellationConfigured ? ['cancel-author','read-author-cancel'] : []), ...(typeof openDialogue === 'function' ? ['create-author-dialogue','revise-opening-dialogue'] : []), ...(closeOutcomes ? ['close-outcome'] : []), ...(native.capabilities?.appliedCopyRead === true ? ['read-applied-copy'] : []), 'open-project', ...(!guideConfigured && typeof openDialogue !== 'function' && coldReady() ? ['read-opening-guide'] : []), ...(recoveryReady() ? ['read-preview'] : []), ...(typeof openBlank === 'function' ? ['create-blank-work'] : []),
      ...(guideConfigured ? ['create-guided-blank-work', 'read-opening-guide', 'submit-opening-guide'] : typeof openDialogue === 'function' ? ['read-opening-guide', 'submit-opening-guide'] : []),
      ...(diagnosisConfigured ? ['diagnose-opening', 'read-opening-diagnosis'] : []),
      ...(lore.size ? ['publish-native-lore', 'read-native-lore-publication'] : [])]
      .map(action => ({ path: `${workshopEndpoint}/${action}`, methods: ['POST'], requestBody: 'buffered', fetch: request => closeOutcomes && action === 'close'
        ? closeOutcomes.withCloseSettlement(() => fetch(action, request)) : fetch(action, request) })),
    async beforeStop() {
      if (inFlight || appliedRead.busy || native.awaitingNative) fail('CREATOR_PROJECT_BUSY', 409);
      stopping = true;
      try { for (const entry of projects.values()) await close(entry); }
      catch (error) { stopping = false; throw error; }
    }, resumeAfterFailedStop() { stopping = false; } };
}

export const name = 'rph-native-creator-workbench';
export const createWorkbenchApply = (options = {}) => function apply(ctx, { instanceRoot }) {
  return ctx.inject(['connection', service], scope => {
    const native = scope.get(service);
    const usable = () => ['source', 'apply', 'download', 'preview'].every(key => native.capabilities?.[key] === true);
    if (!usable()) return;
    const http = createNativeWorkbenchHttp({ ...options, closeOutcomes:options.closeOutcomes??scope.get('dshCloseOutcomes'), native, instanceRoot, onDiagnostic: ({ operation, error }) => {
      const log = scope.logger('rph-native-creator-workbench');
      const code = error?.code ?? error?.name ?? 'Error';
      if (!(error instanceof CreatorOriginReadFailure) && code !== 'CREATOR_PREVIEW_STATUS_FAILED') return log.warn('%s: %s', operation, code);
      const causeCode = error.cause?.code ?? error.cause?.name;
      log.warn('%s: %s (%s)', operation, code, typeof causeCode === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(causeCode) ? causeCode : 'Error');
    } });
    scope.effect(() => native.installStopObserver(http));
    for (const route of http.routes) scope.get('connection').fetch.register(route);
    scope.on('webserver/index-inject', table => {
      if (usable()) table.push({ kind: 'global', name: '__RPH_CREATOR_WORKBENCH__', value: {
        enabled: true, endpoint: workshopEndpoint, runtimeIds: http.runtimeIds,
        capabilities: http.capabilities(),
      } });
    });
  });
};
export const apply = createWorkbenchApply();
