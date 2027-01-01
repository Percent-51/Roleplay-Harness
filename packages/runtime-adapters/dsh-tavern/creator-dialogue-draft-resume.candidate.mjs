import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { check, CreatorSessionError, equalCheckpoint, exact, ID } from '../../../scripts/creator-project-store.mjs';
import { inspectCreatorDocumentProject } from '../../../scripts/creator-project-session.mjs';
import { createBoundedProjectIO } from '../../client/creator-panel/src/host/bounded-project-io.mjs';
import { DSH_NEW_DRAFT_FIELDS, dshBlankCreatorSource } from './creator-new-work.candidate.mjs';

const filename = 'draft-resume.json';
const contract = 'dsh-author-dialogue-draft-resume@1';
const same = isDeepStrictEqual;
const nonempty = value => typeof value === 'string' && Boolean(value.trim());
const invalidContent = new Set(['RESUME_INVALID', 'CHECKPOINT_INVALID', 'CHECKPOINT_STALE',
  'PROJECT_JSON_INVALID', 'PROJECT_MISMATCH', 'CHAIN_INVALID', 'DATA_INVALID']);

/** Fixed host scope; no browser path and no project selection by title. */
export function dshDialogueProjectRoot(projectsRoot, projectId) {
  check(typeof projectsRoot === 'string' && resolve(projectsRoot) === projectsRoot && ID.test(projectId),
    'CREATOR_PROJECT_SCOPE', '需要固定项目父目录与 UUID');
  const root = join(projectsRoot, projectId);
  for (let current = root; ; current = dirname(current)) {
    if (fs.existsSync(current)) check(!fs.lstatSync(current).isSymbolicLink(), 'CREATOR_PROJECT_SCOPE', '项目路径不能是链接');
    if (dirname(current) === current) break;
  }
  check(fs.statSync(root).isDirectory() && fs.realpathSync(root).toLowerCase() === root.toLowerCase(),
    'CREATOR_PROJECT_SCOPE', '项目只能位于固定真实 UUID 目录');
  return root;
}

export function validateDshDialogueDraftSnapshot(snapshot) {
  exact(snapshot, ['contract', 'projectId', 'sessionId', 'checkpoint', 'proposal', 'guide', ...(snapshot.contract === 'dsh-author-dialogue-draft-resume@2' ? ['failure'] : [])], 'RESUME_INVALID');
  const failed = snapshot.contract === 'dsh-author-dialogue-draft-resume@2';
  check((snapshot.contract === contract || failed) && ID.test(snapshot.projectId) && ID.test(snapshot.sessionId), 'RESUME_INVALID', '草稿恢复身份无效');
  equalCheckpoint(snapshot.checkpoint, snapshot.checkpoint);
  check(snapshot.checkpoint.projectId === snapshot.projectId && snapshot.checkpoint.version === 0, 'RESUME_INVALID', '只恢复未确认新作');
  const { proposal, guide } = snapshot;
  if (proposal !== null) {
  check(proposal?.binding?.projectId === snapshot.projectId && proposal.binding.sessionId === snapshot.sessionId &&
    proposal.binding.baseVersion === 0 && proposal.binding.baseCandidateSha256 === snapshot.checkpoint.candidateSha256,
  'RESUME_INVALID', '草稿不是原项目的当前提案');
  check(Array.isArray(proposal.changes) && proposal.changes.length === DSH_NEW_DRAFT_FIELDS.length &&
    DSH_NEW_DRAFT_FIELDS.every(fieldId => proposal.changes.some(row => row.op === 'set-value' && row.fieldId === fieldId && nonempty(row.value))),
  'RESUME_INVALID', '恢复稿须保完整六字段');
  } else check(failed && guide.acceptedDraft === null && guide.drafted === false,'RESUME_INVALID','无稿只能保原已知失败');
  exact(guide, ['phase', 'conversation', 'question', 'acceptedDraft', 'drafted', 'busy', 'blocked', 'sequence', 'lastFailure',
    ...(Object.hasOwn(guide, 'cancellation') ? ['cancellation'] : [])], 'RESUME_INVALID');
  if (guide.cancellation != null) {
    exact(guide.cancellation, ['turn', 'status'], 'RESUME_INVALID');
    check(guide.cancellation.status === 'cancelled' && /^dialogue:[1-9]\d*$/u.test(guide.cancellation.turn) &&
      Number(guide.cancellation.turn.slice(9)) <= guide.sequence, 'RESUME_INVALID', '取消显示不属于已结算回合');
  }
  if (failed) {
    const witness = snapshot.failure, scope = witness?.draftScope;
    exact(witness,['contract','id','projectId','executionSessionId','draftScope','nativeIdentity','runtimeGeneration','nativeOutcome','messages','error'],'RESUME_INVALID');
    exact(scope,['sessionId','checkpoint','turn','text','replyTo'],'RESUME_INVALID');
    const original = JSON.parse(witness.messages[1].content);
    check(same(original.conversation.slice(0,-1),guide.conversation) && original.conversation.at(-1).role==='user' &&
      original.conversation.at(-1).text===scope.text && same(original.draft,guide.acceptedDraft?.fields??null),
      'RESUME_INVALID','关闭历史不属于原失败请求');
    check(witness?.contract === 'dsh-author-failed-cold@1' && witness.projectId === snapshot.projectId &&
      scope?.sessionId === snapshot.sessionId && same(scope.checkpoint,snapshot.checkpoint) &&
      scope.turn === `dialogue:${guide.sequence}` && nonempty(scope.text) &&
      (scope.replyTo === null || scope.replyTo === guide.question?.id) && witness.error?.code === 'DSHT_CREATOR_AGENT_INCOMPLETE' &&
      witness.nativeOutcome?.disposed === true && witness.nativeOutcome.flushConfirmed === true &&
      witness.nativeOutcome.reason?.kind === 'error' && guide.blocked === true && guide.lastFailure?.unknown === false &&
      guide.lastFailure.commitStatus === 'not_committed', 'RESUME_INVALID','失败稿没有同编辑 scope 的已知终态');
  }
  check((failed && proposal===null ? ['brief','question'] : ['proposal','question']).includes(guide.phase) && guide.drafted === (proposal!==null) && guide.busy === false && guide.blocked === failed &&
    (failed || guide.lastFailure === null) && Number.isSafeInteger(guide.sequence) && guide.sequence > 0,
  'RESUME_INVALID', '原作者结果未明确接受，不能重派');
  check(Array.isArray(guide.conversation) && (guide.conversation.length > 0 || failed && proposal===null && guide.phase==='brief'), 'RESUME_INVALID', '缺原已接受对话');
  for (const row of guide.conversation) {
    exact(row, ['role', 'kind', 'text'], 'RESUME_INVALID');
    check(['user', 'assistant'].includes(row.role) && nonempty(row.text) &&
      (row.role === 'assistant' ? ['draft', 'question'] : ['brief', 'answer', 'revision', 'manual-revision', 'rejection']).includes(row.kind),
    'RESUME_INVALID', '恢复对话无效');
  }
  if (proposal !== null) {
  const fields = Object.fromEntries(proposal.changes.map(row => [row.fieldId, row.value]));
  check(same(guide.acceptedDraft, { fields, binding: proposal.binding }), 'RESUME_INVALID', '已接受稿与当前提案不一致');
  }
  if (guide.question !== null) {
    exact(guide.question, ['id', 'text'], 'RESUME_INVALID');
    check(ID.test(guide.question.id) && nonempty(guide.question.text) && guide.phase === 'question' &&
      same(guide.conversation.at(-1), { role: 'assistant', kind: 'question', text: guide.question.text }),
    'RESUME_INVALID', '当前问题不属于已接受对话');
  } else check(guide.phase === (proposal===null?'brief':'proposal'), 'RESUME_INVALID', '恢复阶段不一致');
  return snapshot;
}

export function captureDshDialogueDraft(state, guide, failure) {
  if (failure) {
    if (!['proposal_ready','idle'].includes(state.status) || state.checkpoint.version !== 0 || state.uncertainty !== null || guide.busy || !guide.blocked) return null;
    return validateDshDialogueDraftSnapshot(structuredClone({contract:'dsh-author-dialogue-draft-resume@2',projectId:state.projectId,
      sessionId:state.sessionId,checkpoint:state.checkpoint,proposal:state.proposal,guide,failure}));
  }
  if (state.status !== 'proposal_ready' || state.checkpoint.version !== 0 || state.uncertainty !== null ||
      guide.busy || guide.blocked || guide.lastFailure !== null || !state.proposal) return null;
  return validateDshDialogueDraftSnapshot(structuredClone({ contract, projectId: state.projectId, sessionId: state.sessionId,
    checkpoint: state.checkpoint, proposal: state.proposal, guide }));
}

/** Called only after the original native revoke and local owner release succeed. */
export function writeClosedDshDialogueDraft(projectRoot, snapshot, fileIO = fs) {
  validateDshDialogueDraftSnapshot(snapshot);
  check(basename(projectRoot) === snapshot.projectId, 'CREATOR_PROJECT_SCOPE', '项目目录不是原 UUID');
  dshDialogueProjectRoot(dirname(projectRoot), snapshot.projectId);
  check(!fileIO.existsSync(join(projectRoot, 'owner.lock')), 'PROJECT_BUSY', '原 owner 未明确释放');
  const owner = JSON.parse(fileIO.readFileSync(join(projectRoot, 'owners', `${snapshot.sessionId}.json`), 'utf8'));
  check(same(owner, { projectId: snapshot.projectId, sessionId: snapshot.sessionId }), 'OWNER_MISMATCH', '原 owner release 身份不符');
  const final = join(projectRoot, filename), temp = join(projectRoot, `draft-resume-${randomUUID()}.tmp`);
  check(!fileIO.existsSync(final), 'RESUME_INVALID', '已有未消费草稿恢复文件');
  fileIO.writeFileSync(temp, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' });
  fileIO.renameSync(temp, final);
}

/** Typed ledger is authoritative; the snapshot adds exact natural history only. */
export function inspectDshDialogueDraft(projectsRoot, projectId, expected, snapshot) {
  const projectRoot = dshDialogueProjectRoot(projectsRoot, projectId);
  if (snapshot === undefined) {
    const file = join(projectRoot, filename);
    check(!fs.lstatSync(file).isSymbolicLink(), 'CREATOR_PROJECT_SCOPE', '恢复文件不能是链接');
    snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  validateDshDialogueDraftSnapshot(snapshot);
  const io = createBoundedProjectIO({ dataRoot: projectRoot });
  const state = inspectCreatorDocumentProject({ dataRoot: projectRoot, projectId,
    profile: dshBlankCreatorSource().profile, io });
  check(state.sourceId === 'dsh-native-blank-v1' && state.version === 0 && snapshot.projectId === projectId,
    'RESUME_INVALID', '不是未确认自然新作');
  check(equalCheckpoint(snapshot.checkpoint, state.checkpoint) &&
    (expected === undefined || equalCheckpoint(expected, state.checkpoint)), 'CHECKPOINT_STALE', '草稿恢复头已变更');
  const suggestion = state.authorRecords.suggestions.at(-1), request = state.authorRecords.explicit.at(-1);
  if (snapshot.proposal===null) {
    check(snapshot.contract==='dsh-author-dialogue-draft-resume@2' && !suggestion && !request,'RESUME_INVALID','无稿快照不能遮住已存在提案');
    return {projectRoot,io,snapshot,state};
  }
  check(suggestion?.status === 'inactive' && same(suggestion.binding, snapshot.proposal.binding) &&
    same(suggestion.changes, snapshot.proposal.changes) && request?.requestId === suggestion.binding.requestId &&
    request.sessionId === snapshot.sessionId && request.mode === 'model', 'RESUME_INVALID', '没有原当前 pending 提案');
  return { projectRoot, io, snapshot, state };
}

export function consumeDshDialogueDraft(projectRoot, snapshot) {
  const lock = JSON.parse(fs.readFileSync(join(projectRoot, 'owner.lock'), 'utf8'));
  check(same(lock, { projectId: snapshot.projectId, sessionId: snapshot.sessionId }), 'OWNER_MISMATCH', '恢复须持有原逻辑 Session 的排他 owner');
  const current = inspectDshDialogueDraft(dirname(projectRoot), snapshot.projectId, snapshot.checkpoint);
  check(same(current.snapshot, snapshot), 'RESUME_INVALID', '持锁前后恢复内容不同');
  fs.renameSync(join(projectRoot, filename), join(projectRoot, `draft-resume-used-${randomUUID()}.json`));
}

/** Public list rows deliberately expose neither the snapshot nor its path. */
export function discoverDshAuthorDialogueDrafts(projectsRoot, { onInvalid } = {}) {
  if (onInvalid !== undefined && typeof onInvalid !== 'function') throw new TypeError('onInvalid must receive the original draft error');
  if (!fs.existsSync(projectsRoot)) return [];
  const rows = [];
  for (const name of fs.readdirSync(projectsRoot)) {
    if (!ID.test(name) || !fs.existsSync(join(projectsRoot, name, filename))) continue;
    if (fs.existsSync(join(projectsRoot, name, 'owner.lock'))) continue;
    let snapshot;
    try { ({ snapshot } = inspectDshDialogueDraft(projectsRoot, name)); }
    catch (error) {
      if (!onInvalid || !(error instanceof SyntaxError || error instanceof CreatorSessionError && invalidContent.has(error.code))) throw error;
      if (fs.existsSync(join(projectsRoot, name, 'owner.lock'))) continue;
      onInvalid({ projectId: name, error });
      continue;
    }
    if (fs.existsSync(join(projectsRoot, name, 'owner.lock'))) continue;
    rows.push({ projectId: name, title: snapshot.guide.acceptedDraft?.fields.name ?? '未完成新作',
      checkpoint: structuredClone(snapshot.checkpoint), resumable: true });
  }
  return rows;
}
