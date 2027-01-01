import { editorRemoteProtocol } from '../../../../creator-template-editor/editor-remote-contract.mjs';
import { BoundMemoryRepairInputSchema, parseBoundMemoryRepairResult } from './bound-memory-repair.mjs';
import { cumulativeAppProtocol } from './cumulative-app-contract.mjs';
import { iframeProtocol } from './iframe-contract.mjs';
/**
 * 作品面板只读查询的业务合同（C98）。
 *
 * 该模块同时被 host 面与浏览器面引用，因此：
 *   - 不 import node:fs/path/url，不出现绝对安装路径；
 *   - **零外部依赖**：不 import zod 或任何需要安装/额外 external 的包。
 *     本机 `zod` 不在可解析范围（只能在 DSH 安装树里按绝对路径取），
 *     引入它会新增一个无法解析的 external，因此这里用自带的严格校验器，
 *     结构仍满足 typert registry 的 codec 契约（`{mode:'strict', typeSymbol, create()}`，
 *     `create()` 返回可 `.parse()` 的对象；见 registry `validateCodec`）。
 *
 * DTO 严格按制作 40 的 `creator-panel-project-*@1`：
 *   ProjectRow = { projectId, title, authorRevision, authorConfirmation, versions[] }
 *   authorRevision 是非负安全整数的作者保存序号，不是 versionId；
 *   authorConfirmation 恒为 { status:'unavailable', reason:'NOT_EXPOSED_BY_PROJECT_PORT' }。
 */
import {
  ReadCompatibilityInputSchema,
  parseCompatibility
} from './compatibility-contract.mjs';
import {
  AuthorEnterInputSchema, AuthorGetStateInputSchema, AuthorProposeInputSchema,
  AuthorReviseInputSchema, AuthorRejectInputSchema, AuthorConfirmInputSchema,
  AuthorReconcileInputSchema, AuthorCloseInputSchema,
  parseAuthorEnterResult, parseAuthorStateResult, parseAuthorProposalResult,
  parseAuthorConfirmResult, parseAuthorReconcileResult, parseAuthorCloseResult,
  makeAuthorError, parseAuthorError, AUTHOR_ERROR_CONTRACT,
  NativeGenerationInputSchema, parseNativeGenerationPrepared, parseNativeGenerationBuilt,
  NATIVE_GENERATION_CONTRACT
} from './author-workbench-contract.mjs';
export { AuthorEnterInputSchema, AuthorGetStateInputSchema, AuthorProposeInputSchema, AuthorReviseInputSchema, AuthorRejectInputSchema, AuthorConfirmInputSchema, AuthorReconcileInputSchema, AuthorCloseInputSchema, parseAuthorEnterResult, parseAuthorStateResult, parseAuthorProposalResult, parseAuthorConfirmResult, parseAuthorReconcileResult, parseAuthorCloseResult, makeAuthorError, parseAuthorError, AUTHOR_ERROR_CONTRACT, NativeGenerationInputSchema, parseNativeGenerationPrepared, parseNativeGenerationBuilt, NATIVE_GENERATION_CONTRACT } from './author-workbench-contract.mjs';
// 本域新增：作品导入/分发/关开的 10 RPC 合同（同源 spread，不改上面任何旧 schema/descriptor）。
import { makeCarrierSchemas, makeCarrierDescriptors } from './work-carrier-journey-contract.mjs';

export const LIST_CONTRACT = 'creator-panel-project-list@1';
export const DETAIL_CONTRACT = 'creator-panel-project-detail@1';
export const SERVICE_KEY = 'creatorPanelHost';
export const NAMESPACE = 'creatorPanelHost';
export const PACKAGE_ID = '@world-runtime/creator-panel';

export const AUTHOR_CONFIRMATION_UNAVAILABLE = Object.freeze({
  status: 'unavailable',
  reason: 'NOT_EXPOSED_BY_PROJECT_PORT'
});

/** 版本状态四态：必须与 client-v3/local-ports.mjs 的 VERSION_STATUSES 相等。 */
export const VERSION_STATUSES = Object.freeze(['pending', 'unapproved', 'runnable', 'unsupported']);

export const QUERY_ERROR_CODE = Object.freeze({
  HOST_UNAVAILABLE: 'CREATOR_PANEL_HOST_UNAVAILABLE',
  INVALID_RESULT: 'CREATOR_PANEL_RESULT_INVALID',
  PROJECT_NOT_FOUND: 'CREATOR_PANEL_PROJECT_NOT_FOUND',
  INTERNAL: 'CREATOR_PANEL_INTERNAL',
  REFUSED: 'CREATOR_PANEL_REFUSED',
  // CL-INT-001 增量：兼容说明的来源未确认/已过期/不同源，统一一个可重读的固定拒绝码。
  COMPATIBILITY_REFUSED: 'CREATOR_PANEL_COMPATIBILITY_REFUSED'
});

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string' && value !== '';

function invalid(message) {
  return Object.assign(new Error(message), { code: QUERY_ERROR_CODE.INVALID_RESULT });
}

function exactKeys(value, keys, subject) {
  const actual = Object.keys(value);
  if (actual.length !== keys.length) throw invalid(`${subject} must have exactly ${keys.length} fields`);
  for (const key of keys) if (!Object.hasOwn(value, key)) throw invalid(`${subject} is missing ${key}`);
  for (const key of actual) if (!keys.includes(key)) throw invalid(`${subject} has an unexpected field`);
}

/** 严格解析一行 ProjectRow；未知字段、缺失字段、错误类型一律拒绝。 */
export function parseProjectRow(value) {
  if (!object(value)) throw invalid('ProjectRow must be an object');
  exactKeys(value, ['projectId', 'title', 'authorRevision', 'authorConfirmation', 'versions'], 'ProjectRow');
  const { projectId, title, authorRevision, authorConfirmation, versions } = value;
  if (!text(projectId)) throw invalid('ProjectRow.projectId must be a non-empty string');
  if (typeof title !== 'string') throw invalid('ProjectRow.title must be a string');
  if (!Number.isSafeInteger(authorRevision) || authorRevision < 0) {
    throw invalid('ProjectRow.authorRevision must be a non-negative safe integer');
  }
  if (!object(authorConfirmation)) throw invalid('ProjectRow.authorConfirmation must be an object');
  exactKeys(authorConfirmation, ['status', 'reason'], 'ProjectRow.authorConfirmation');
  if (authorConfirmation.status !== 'unavailable' || authorConfirmation.reason !== 'NOT_EXPOSED_BY_PROJECT_PORT') {
    throw invalid('ProjectRow.authorConfirmation must be the known unavailable state');
  }
  if (!Array.isArray(versions)) throw invalid('ProjectRow.versions must be an array');
  const seen = new Set();
  const parsedVersions = versions.map((entry) => {
    if (!object(entry)) throw invalid('ProjectRow.versions[] must be an object');
    exactKeys(entry, ['versionId', 'status'], 'ProjectRow.versions[]');
    if (!text(entry.versionId)) throw invalid('ProjectRow.versions[].versionId must be a non-empty string');
    if (!VERSION_STATUSES.includes(entry.status)) throw invalid('ProjectRow.versions[].status must be a known local-ports status');
    if (seen.has(entry.versionId)) throw invalid('ProjectRow.versions[] repeats a versionId');
    seen.add(entry.versionId);
    return Object.freeze({ versionId: entry.versionId, status: entry.status });
  });
  return Object.freeze({
    projectId,
    title,
    authorRevision,
    authorConfirmation: Object.freeze({ ...AUTHOR_CONFIRMATION_UNAVAILABLE }),
    versions: Object.freeze(parsedVersions)
  });
}

/** 解析目录封套；畸形/旧 DTO 一律抛错，不返回部分成功。 */
export function parseListEnvelope(value) {
  if (!object(value)) throw invalid('Project list envelope must be an object');
  exactKeys(value, ['contract', 'projects'], 'Project list envelope');
  if (value.contract !== LIST_CONTRACT) throw invalid('Project list envelope contract mismatch');
  if (!Array.isArray(value.projects)) throw invalid('Project list envelope projects must be an array');
  const ids = new Set();
  const projects = value.projects.map((row) => {
    const parsed = parseProjectRow(row);
    if (ids.has(parsed.projectId)) throw invalid('Duplicate project identity');
    ids.add(parsed.projectId);
    return parsed;
  });
  return Object.freeze({ contract: LIST_CONTRACT, projects: Object.freeze(projects) });
}

/** 解析详情封套，并校验返回的 projectId 与请求一致。 */
export function parseDetailEnvelope(value, expectedProjectId) {
  if (!object(value)) throw invalid('Project detail envelope must be an object');
  exactKeys(value, ['contract', 'project'], 'Project detail envelope');
  if (value.contract !== DETAIL_CONTRACT) throw invalid('Project detail envelope contract mismatch');
  const project = parseProjectRow(value.project);
  if (project.projectId !== expectedProjectId) throw invalid('Project detail identity mismatch');
  return Object.freeze({ contract: DETAIL_CONTRACT, project });
}

export const AVAILABILITY_CONTRACT = 'creator-panel-project-availability@1';
export const AVAILABILITY_STATUSES = Object.freeze(['declared', 'unknown']);
export const AVAILABILITY_SOURCE = 'projectPort.inspect';

function stringList(value, subject) {
  if (!Array.isArray(value)) throw invalid(`${subject} must be an array`);
  const seen = new Set();
  for (const item of value) {
    if (!text(item)) throw invalid(`${subject} must contain non-empty strings`);
    if (seen.has(item)) throw invalid(`${subject} must not contain duplicates`);
    seen.add(item);
  }
  return Object.freeze([...value]);
}

/**
 * 能力详情（C102 增量）：**只读**投影，声明不等于验证，缺资料是 unknown 而不是空已知。
 * ProjectRow 五键与 list/detail @1 完全不变；这是独立的第三条读。
 */
export function parseAvailability(value, expectedProjectId) {
  if (!object(value)) throw invalid('Availability must be an object');
  exactKeys(value, ['contract', 'projectId', 'title', 'authorRevision', 'declared', 'verified', 'unknown', 'status', 'source'], 'Availability');
  if (value.contract !== AVAILABILITY_CONTRACT) throw invalid('Availability contract mismatch');
  if (!text(value.projectId)) throw invalid('Availability.projectId must be a non-empty string');
  if (expectedProjectId !== undefined && expectedProjectId !== null && value.projectId !== expectedProjectId) {
    throw invalid('Availability.projectId differs from the selection');
  }
  if (!text(value.title)) throw invalid('Availability.title must be a non-empty string');
  if (!Number.isSafeInteger(value.authorRevision) || value.authorRevision < 0) {
    throw invalid('Availability.authorRevision must be a non-negative safe integer');
  }
  if (!object(value.declared)) throw invalid('Availability.declared must be an object');
  exactKeys(value.declared, ['supported', 'unsupported'], 'Availability.declared');
  if (!AVAILABILITY_STATUSES.includes(value.status)) throw invalid('Availability.status is unknown');
  if (value.source !== AVAILABILITY_SOURCE) throw invalid('Availability.source must be projectPort.inspect');
  return Object.freeze({
    contract: AVAILABILITY_CONTRACT,
    projectId: value.projectId,
    title: value.title,
    authorRevision: value.authorRevision,
    declared: Object.freeze({
      supported: stringList(value.declared.supported, 'declared.supported'),
      unsupported: stringList(value.declared.unsupported, 'declared.unsupported')
    }),
    verified: stringList(value.verified, 'verified'),
    unknown: stringList(value.unknown, 'unknown'),
    status: value.status,
    source: AVAILABILITY_SOURCE
  });
}
export const HANDOFF_CONTRACT = 'creator-panel-project-handoff@1';
export const HANDOFF_STATUSES = Object.freeze(['unconfirmed', 'invalid', 'stale', 'unapproved', 'version-runnable']);

/**
 * 作者→游玩交接状态（E 的项目作用域投影）。**只读**：不创建实例、不代表批准或已运行。
 * status=version-runnable 只表示存在可运行版本记录，不等于已批准或已验证。
 */
export function parseProjectHandoff(value, expectedProjectId) {
  if (!object(value)) throw invalid('Handoff must be an object');
  exactKeys(value, ['contract', 'projectId', 'title', 'authorRevision', 'checkpoint', 'confirmedCandidateSha256', 'currentMatchesConfirmed', 'runtimeVerified', 'storageVerified', 'versions', 'status', 'reason', 'versionId'], 'Handoff');
  if (value.contract !== HANDOFF_CONTRACT) throw invalid('Handoff contract mismatch');
  if (!text(value.projectId)) throw invalid('Handoff.projectId must be a non-empty string');
  if (expectedProjectId !== undefined && expectedProjectId !== null && value.projectId !== expectedProjectId) {
    throw invalid('Handoff.projectId differs from the selection');
  }
  if (!text(value.title)) throw invalid('Handoff.title must be a non-empty string');
  if (!Number.isSafeInteger(value.authorRevision) || value.authorRevision < 0) throw invalid('Handoff.authorRevision invalid');
  if (!object(value.checkpoint)) throw invalid('Handoff.checkpoint must be an object');
  exactKeys(value.checkpoint, ['projectId', 'sequence', 'headSha256', 'version', 'candidateSha256'], 'Handoff.checkpoint');
  if (value.checkpoint.projectId !== value.projectId) throw invalid('Handoff.checkpoint project differs');
  if (typeof value.currentMatchesConfirmed !== 'boolean') throw invalid('Handoff.currentMatchesConfirmed must be boolean');
  const matchesConfirmed = value.confirmedCandidateSha256 !== null && value.confirmedCandidateSha256 === value.checkpoint.candidateSha256;
  if (value.currentMatchesConfirmed !== matchesConfirmed) throw invalid('Handoff.currentMatchesConfirmed contradicts the checkpoint');
  if (value.runtimeVerified !== false || value.storageVerified !== false) {
    throw invalid('Handoff must not claim runtime/storage verification');
  }
  if (!HANDOFF_STATUSES.includes(value.status)) throw invalid('Handoff.status is unknown');
  if (!text(value.reason)) throw invalid('Handoff.reason must be a non-empty string');
  if (value.versionId !== null && !text(value.versionId)) throw invalid('Handoff.versionId must be a string or null');
  if (!Array.isArray(value.versions)) throw invalid('Handoff.versions must be an array');
  const versions = value.versions.map((row) => {
    if (!object(row)) throw invalid('Handoff version row must be an object');
    exactKeys(row, ['versionId', 'status', 'immutable', 'sourceSha256'], 'Handoff version row');
    if (!text(row.versionId)) throw invalid('Handoff version row needs a versionId');
    if (!VERSION_STATUSES.includes(row.status)) throw invalid('Handoff version row status invalid');
    if (typeof row.immutable !== 'boolean') throw invalid('Handoff version row immutable must be boolean');
    if (row.sourceSha256 !== null && !text(row.sourceSha256)) throw invalid('Handoff version row sourceSha256 invalid');
    return Object.freeze({ versionId: row.versionId, status: row.status, immutable: row.immutable, sourceSha256: row.sourceSha256 });
  });
  return Object.freeze({
    contract: HANDOFF_CONTRACT,
    projectId: value.projectId,
    title: value.title,
    authorRevision: value.authorRevision,
    checkpoint: Object.freeze({
      projectId: value.checkpoint.projectId,
      sequence: value.checkpoint.sequence,
      headSha256: value.checkpoint.headSha256,
      version: value.checkpoint.version,
      candidateSha256: value.checkpoint.candidateSha256
    }),
    confirmedCandidateSha256: value.confirmedCandidateSha256,
    currentMatchesConfirmed: matchesConfirmed,
    runtimeVerified: false,
    storageVerified: false,
    versions: Object.freeze(versions),
    status: value.status,
    reason: value.reason,
    versionId: value.versionId
  });
}
export const OPEN_PLAY_CONTRACT = 'creator-panel-open-play@1';
export const OPEN_PLAY_RESUME_CONTRACT = 'creator-panel-open-play-resume@1';

/** Optional trusted resume marker carried by openPlay after a normal page reload. */
export function parseOpenPlayResume(value) {
  if (!object(value)) throw invalid('Open play resume must be an object');
  exactKeys(value, ['contract', 'requestId', 'turnId', 'version', 'status', 'text', 'display'], 'Open play resume');
  if (value.contract !== OPEN_PLAY_RESUME_CONTRACT) throw invalid('Open play resume contract mismatch');
  if (!text(value.requestId)) throw invalid('Open play resume requestId must be a non-empty string');
  if (!text(value.turnId)) throw invalid('Open play resume turnId must be a non-empty string');
  if (value.version !== null && (!Number.isSafeInteger(value.version) || value.version < 0)) {
    throw invalid('Open play resume version must be null or a non-negative safe integer');
  }
  if (!['ok', 'empty', 'unavailable'].includes(value.status)) throw invalid('Open play resume status is unknown');
  if (value.status === 'ok') {
    if (typeof value.text !== 'string') throw invalid('Open play resume ok requires text');
    if (value.display !== null && (!object(value.display) || typeof value.display.text !== 'string'
      || Object.keys(value.display).length !== 1)) throw invalid('Open play resume display is invalid');
  } else {
    if (value.text !== null || value.display !== null) throw invalid('Open play resume without a body must not carry text/display');
  }
  return Object.freeze({
    contract: OPEN_PLAY_RESUME_CONTRACT,
    requestId: value.requestId,
    turnId: value.turnId,
    version: value.version,
    status: value.status,
    text: value.text,
    display: value.display === null ? null : Object.freeze({ text: value.display.text })
  });
}

/** 开实例输入：显式 projectId + versionId + requestId；面板不得凭猜测开实例。 */
export const OpenPlayInputSchema = Object.freeze({
  parse(value) {
    if (!object(value)) throw invalid('Open play input must be an object');
    exactKeys(value, ['projectId', 'versionId', 'requestId'], 'Open play input');
    for (const key of ['projectId', 'versionId', 'requestId']) {
      if (!text(value[key])) throw invalid(`Open play ${key} must be a non-empty string`);
    }
    return Object.freeze({ projectId: value.projectId, versionId: value.versionId, requestId: value.requestId });
  }
});

export const ClosePlayInputSchema = Object.freeze({
  parse(value) {
    if (!object(value)) throw invalid('Close play input must be an object');
    exactKeys(value, ['projectId', 'instanceId', 'requestId'], 'Close play input');
    for (const key of ['projectId', 'instanceId', 'requestId']) if (!text(value[key])) throw invalid('Close play identity invalid');
    return Object.freeze({ projectId: value.projectId, instanceId: value.instanceId, requestId: value.requestId });
  }
});

export function parseClosePlayResult(value, expected) {
  if (!object(value)) throw invalid('Close play result must be an object');
  exactKeys(value, ['contract', 'projectId', 'instanceId', 'requestId', 'status'], 'Close play result');
  if (value.contract !== 'creator-panel-close-play@1' || !['closed', 'unconfirmed'].includes(value.status)) throw invalid('Close play result invalid');
  const identity = ClosePlayInputSchema.parse({ projectId: value.projectId, instanceId: value.instanceId, requestId: value.requestId });
  if (expected && Object.keys(identity).some(key => identity[key] !== expected[key])) throw invalid('Close play result identity differs');
  return Object.freeze({ contract: value.contract, ...identity, status: value.status });
}

/**
 * 开实例结果：只回实例身份；'ok' 且 instanceId 非空。
 * 拒绝（未批准/包不符等）由上游抛错，不伪装成结果。
 */
export function parseOpenPlayResult(value, expected) {
  if (!object(value)) throw invalid('Open play result must be an object');
  const keys = ['contract', 'projectId', 'versionId', 'requestId', 'status', 'instanceId', 'code'];
  if (Object.hasOwn(value, 'resume')) keys.push('resume');
  exactKeys(value, keys, 'Open play result');
  if (value.contract !== OPEN_PLAY_CONTRACT) throw invalid('Open play contract mismatch');
  if (value.status !== 'ok' && value.status !== 'refused') throw invalid('Open play result status is unknown');
  for (const key of ['projectId', 'versionId', 'requestId']) {
    if (!text(value[key])) throw invalid(`Open play result ${key} must be a non-empty string`);
  }
  if (value.status === 'ok') {
    if (!text(value.instanceId)) throw invalid('Open play ok requires an instanceId');
    if (value.code !== null) throw invalid('Open play ok must not carry a refusal code');
    const resume = Object.hasOwn(value, 'resume') ? parseOpenPlayResume(value.resume) : null;
    for (const key of ['projectId', 'versionId', 'requestId']) {
      if (expected !== undefined && expected !== null && expected[key] !== undefined && value[key] !== expected[key]) {
        throw invalid(`Open play result ${key} differs from the request`);
      }
    }
    return Object.freeze({
      contract: OPEN_PLAY_CONTRACT,
      projectId: value.projectId,
      versionId: value.versionId,
      requestId: value.requestId,
      instanceId: value.instanceId,
      status: value.status,
      code: value.code,
      ...(resume === null ? {} : { resume })
    });
  }
  if (value.instanceId !== null) throw invalid('Open play refusal must not carry an instanceId');
  if (!text(value.code)) throw invalid('Open play refusal requires a code');
  if (Object.hasOwn(value, 'resume')) throw invalid('Open play refusal must not carry a resume');
  for (const key of ['projectId', 'versionId', 'requestId']) {
    if (expected !== undefined && expected !== null && expected[key] !== undefined && value[key] !== expected[key]) {
      throw invalid(`Open play result ${key} differs from the request`);
    }
  }
  return Object.freeze({
    contract: OPEN_PLAY_CONTRACT,
    projectId: value.projectId,
    versionId: value.versionId,
    requestId: value.requestId,
    instanceId: value.instanceId,
    status: value.status,
    code: value.code
  });
}
/**
 * revision-r1 增量（P1-D 唯一活跃游玩）：imported 作品的“继续（reopen）”与“读已有正文（latest）”
 * 走 canonical 同一路由。两个输入都只含显式身份，浏览器不得传 version/turn 猜测值。
 */
function importedIdentityInputSchema(subject) {
  return Object.freeze({
    parse(value) {
      if (!object(value)) throw invalid(subject + ' must be an object');
      exactKeys(value, ['requestId', 'projectId', 'instanceId'], subject);
      for (const key of ['requestId', 'projectId', 'instanceId']) {
        if (!text(value[key])) throw invalid(subject + ' ' + key + ' must be a non-empty string');
      }
      return Object.freeze({ requestId: value.requestId, projectId: value.projectId, instanceId: value.instanceId });
    }
  });
}

/** 继续/重开 imported 实例：{requestId, projectId, instanceId}；结果复用 OpenPlayResult。 */
export const CarrierReopenPlayInput = importedIdentityInputSchema('Carrier reopen play input');
/** 读 imported 实例的权威 latest 正文：{requestId, projectId, instanceId}；结果复用 TurnResult@3。 */
export const CarrierReadLatestTurnInput = importedIdentityInputSchema('Carrier read latest turn input');

export const TURN_RESULT_CONTRACT = 'creator-panel-turn-result@1';
/** @2：新增 display（null|{text:string}），其余字段与 @1 同义。 */
export const TURN_RESULT_CONTRACT_V2 = 'creator-panel-turn-result@2';
/**
 * @3：新增 status='absent'——权威读取证明该 requestId 在此 instance 没有已提交回合。
 * 与 @2 同键集合；absent 必须 turnId/text/display/code 全为 null。@1/@2 语义不变。
 */
export const TURN_RESULT_CONTRACT_V3 = 'creator-panel-turn-result@3';
export const TURN_RESULT_STATUSES = Object.freeze(['ok', 'empty']);
const TURN_RESULT_STATUSES_V3 = Object.freeze(['ok', 'empty', 'absent']);

/** 同回合结果输入：projectId + instanceId + requestId（turnId 可选，用于指定某一回合）。 */
export const ReadTurnResultInputSchema = Object.freeze({
  parse(value) {
    if (!object(value)) throw invalid('Turn result input must be an object');
    exactKeys(value, ['projectId', 'instanceId', 'requestId', 'turnId'], 'Turn result input');
    for (const key of ['projectId', 'instanceId', 'requestId']) {
      if (!text(value[key])) throw invalid(`Turn result ${key} must be a non-empty string`);
    }
    if (value.turnId !== null && !text(value.turnId)) throw invalid('Turn result turnId must be a string or null');
    return Object.freeze({ projectId: value.projectId, instanceId: value.instanceId, requestId: value.requestId, turnId: value.turnId ?? null });
  }
});

/**
 * 同回合结果：只暴露**展示用正文**与回合身份；上游其余字段（display/variable/drafts/maintainer）不运输。
 * text=null 且 status='empty' 表示尚未有该回合正文，不等于失败。
 * @3 的 status='absent' 表示**权威读取证明没有该请求的完成回合**（≠读失败、≠empty）。
 */
export function parseTurnResult(value, expected) {
  if (!object(value)) throw invalid('Turn result must be an object');
  const version2 = value.contract === TURN_RESULT_CONTRACT_V2;
  const version3 = value.contract === TURN_RESULT_CONTRACT_V3;
  exactKeys(value, version2 || version3
    ? ['contract', 'projectId', 'instanceId', 'requestId', 'turnId', 'status', 'text', 'code', 'display']
    : ['contract', 'projectId', 'instanceId', 'requestId', 'turnId', 'status', 'text', 'code'], 'Turn result');
  // 未知版本明确拒绝；@1 不因新增字段放宽，@2/@3 必须带 display。
  if (value.contract !== TURN_RESULT_CONTRACT && !version2 && !version3) throw invalid('Turn result contract mismatch');
  const statuses = version3 ? TURN_RESULT_STATUSES_V3 : TURN_RESULT_STATUSES;
  if (!statuses.includes(value.status)) throw invalid('Turn result status is unknown');
  for (const key of ['projectId', 'instanceId']) {
    if (!text(value[key])) throw invalid(`Turn result ${key} must be a non-empty string`);
    if (expected !== undefined && expected !== null && expected[key] !== undefined && value[key] !== expected[key]) {
      throw invalid(`Turn result ${key} differs from the request`);
    }
  }
  if (!text(value.requestId)) throw invalid('Turn result requestId must be a non-empty string');
  // D-C-TURN-BINDING-01：结果必须属于**本次**请求；显式 turnId 请求还必须回显同一个回合。
  if (expected !== undefined && expected !== null && expected.requestId !== undefined && value.requestId !== expected.requestId) {
    throw invalid('Turn result requestId differs from the request');
  }
  if (value.turnId !== null && !text(value.turnId)) throw invalid('Turn result turnId must be a string or null');
  if (expected !== undefined && expected !== null && typeof expected.turnId === 'string' && expected.turnId !== ''
    && value.turnId !== expected.turnId) {
    throw invalid('Turn result turnId differs from the request');
  }
  if (value.text !== null && typeof value.text !== 'string') throw invalid('Turn result text must be a string or null');
  if (value.code !== null && !text(value.code)) throw invalid('Turn result code must be a string or null');
  if (version2 || version3) {
    if (value.display !== null && !object(value.display)) throw invalid('Turn result display must be an object or null');
    if (value.display !== null) {
      exactKeys(value.display, ['text'], 'Turn result display');
      if (typeof value.display.text !== 'string') throw invalid('Turn result display text must be a string');
    }
  }
  if (value.status === 'absent') {
    if (!version3) throw invalid('Turn result absent requires contract @3');
    if (value.turnId !== null || value.text !== null || value.code !== null || value.display !== null) {
      throw invalid('Turn result absent must not carry a turn body');
    }
  }
  if (value.status === 'ok' && value.text === null) throw invalid('Turn result ok requires text');
  if (value.status === 'empty' && value.text !== null) throw invalid('Turn result empty must not carry text');
  const display = version2 || version3 ? (value.display === null ? null : Object.freeze({ text: value.display.text })) : null;
  return Object.freeze({
    contract: value.contract,
    projectId: value.projectId,
    instanceId: value.instanceId,
    requestId: value.requestId,
    turnId: value.turnId,
    status: value.status,
    text: value.text,
    ...(version2 || version3 ? { display } : {}),
    code: value.code
  });
}
export const TEXT_ACTION_CONTRACT = 'creator-panel-text-action@1';
export const TEXT_ACTION_STATUSES = Object.freeze(['ok', 'unknown', 'error']);

/** 文字动作输入：显式 projectId + 实例 + 请求 id + 非空文本；缺一即非法。 */
export const SubmitTextActionInputSchema = Object.freeze({
  parse(value) {
    if (!object(value)) throw invalid('Text action input must be an object');
    exactKeys(value, ['projectId', 'instanceId', 'requestId', 'text'], 'Text action input');
    for (const key of ['projectId', 'instanceId', 'requestId']) {
      if (!text(value[key])) throw invalid(`Text action ${key} must be a non-empty string`);
    }
    if (typeof value.text !== 'string' || value.text.trim() === '') throw invalid('Text action text must be non-empty');
    return Object.freeze({ projectId: value.projectId, instanceId: value.instanceId, requestId: value.requestId, text: value.text });
  }
});

/**
 * 文字动作结果：只表达**提交状态**，不冒充同回合正文结果。
 * status='unknown' 表示可能已提交（maybeSubmitted），调用方不得当成功重放。
 */
export function parseTextActionResult(value, expected) {
  if (!object(value)) throw invalid('Text action result must be an object');
  exactKeys(value, ['contract', 'projectId', 'instanceId', 'requestId', 'turnId', 'status', 'replayed', 'version', 'code', 'maybeSubmitted', 'message'], 'Text action result');
  if (value.contract !== TEXT_ACTION_CONTRACT) throw invalid('Text action contract mismatch');
  for (const key of ['projectId', 'instanceId', 'requestId']) {
    if (!text(value[key])) throw invalid(`Text action result ${key} must be a non-empty string`);
    if (expected !== undefined && expected !== null && expected[key] !== undefined && value[key] !== expected[key]) {
      throw invalid(`Text action result ${key} differs from the request`);
    }
  }
  if (value.turnId !== null && !text(value.turnId)) throw invalid('Text action turnId must be a string or null');
  if (!TEXT_ACTION_STATUSES.includes(value.status)) throw invalid('Text action status is unknown');
  if (typeof value.replayed !== 'boolean' || typeof value.maybeSubmitted !== 'boolean') {
    throw invalid('Text action flags must be boolean');
  }
  if (value.version !== null && (!Number.isSafeInteger(value.version) || value.version < 0)) {
    throw invalid('Text action version must be a non-negative safe integer or null');
  }
  if (value.code !== null && !text(value.code)) throw invalid('Text action code must be a string or null');
  if (value.message !== null && typeof value.message !== 'string') throw invalid('Text action message must be a string or null');
  if (value.status === 'ok' && value.maybeSubmitted) throw invalid('Text action cannot be ok and maybe-submitted at once');
  return Object.freeze({
    contract: TEXT_ACTION_CONTRACT,
    projectId: value.projectId,
    instanceId: value.instanceId,
    requestId: value.requestId,
    turnId: value.turnId,
    status: value.status,
    replayed: value.replayed,
    version: value.version,
    code: value.code,
    maybeSubmitted: value.maybeSubmitted,
    message: value.message
  });
}
export const IMPORT_SOURCE_CONTRACT = 'creator-panel-import-source@1';

/**
 * 来源导入请求（CL-IMPORT-RPC-031）：严格两个非空字符串。
 * `sourceId` 只是可信 resolver 的索引，不是路径；浏览器不得传原文/IO/函数/checkpoint。
 */
export const ImportSourceInputSchema = Object.freeze({
  parse(value) {
    if (!object(value)) throw invalid('Import source input must be an object');
    exactKeys(value, ['sourceId', 'requestId'], 'Import source input');
    for (const key of ['sourceId', 'requestId']) {
      if (!text(value[key])) throw invalid(`Import source ${key} must be a non-empty string`);
    }
    return Object.freeze({ sourceId: value.sourceId, requestId: value.requestId });
  }
});

/**
 * 来源导入结果：固定五名公开键（卡称“六键”，列举为五个名称，按列举实现，不自造第六键）。
 * 只回关联身份；不运输 source.title/source.source/project.checkpoint/unsupported 或原错私值。
 */
export function parseImportSourceResult(value, expected) {
  if (!object(value)) throw invalid('Import source result must be an object');
  exactKeys(value, ['contract', 'status', 'sourceId', 'requestId', 'projectId'], 'Import source result');
  if (value.contract !== IMPORT_SOURCE_CONTRACT) throw invalid('Import source result contract mismatch');
  if (value.status !== 'ok') throw invalid('Import source result status must be ok');
  for (const key of ['sourceId', 'requestId', 'projectId']) {
    if (!text(value[key])) throw invalid(`Import source result ${key} must be a non-empty string`);
  }
  if (expected !== undefined && expected !== null) {
    if (expected.sourceId !== undefined && value.sourceId !== expected.sourceId) {
      throw invalid('Import source result sourceId differs from the request');
    }
    if (expected.requestId !== undefined && value.requestId !== expected.requestId) {
      throw invalid('Import source result requestId differs from the request');
    }
  }
  return Object.freeze({
    contract: IMPORT_SOURCE_CONTRACT,
    status: 'ok',
    sourceId: value.sourceId,
    requestId: value.requestId,
    projectId: value.projectId
  });
}

/** 输入 schema：严格对象，只接受一个 projectId 字符串。 */
export const ReadProjectInputSchema = Object.freeze({
  parse(value) {
    if (!object(value)) throw invalid('Project selection must be an object');
    exactKeys(value, ['projectId'], 'Project selection');
    if (!text(value.projectId)) throw invalid('Project selection needs a non-empty projectId');
    return { projectId: value.projectId };
  }
});

function strict(typeSymbol, create) {
  return Object.freeze({ mode: 'strict', typeSymbol, create });
}

/**
 * CL-INT-001 增量：兼容说明的严格只读解析。
 * codec 拿不到请求上下文，故回显校验由调用端（remote-query / host 服务）另行传入 expected。
 */
function compatibilityCodec() {
  return Object.freeze({ parse: (value) => parseCompatibility(value) });
}

/**
 * SCHEMAS 与 wire 同形：list/detail 的 result codec 直接解析**封套**（不是裸行）。
 * detail 的 codec 只验结构；requested projectId 由调用端另行核对（codec 拿不到请求上下文）。
 */
const iframeExtra = iframeProtocol({ packageId: PACKAGE_ID, serviceKey: SERVICE_KEY, namespace: NAMESPACE });
const cumulativeExtra = cumulativeAppProtocol({ packageId: PACKAGE_ID, serviceKey: SERVICE_KEY, namespace: NAMESPACE });
const templateEditorExtra = editorRemoteProtocol({ packageId: PACKAGE_ID, serviceKey: SERVICE_KEY, namespace: NAMESPACE });
export const SCHEMAS = Object.freeze([
  ...iframeExtra.schemas,
  ...cumulativeExtra.schemas,
  Object.freeze({ name: 'ProjectRow', create: () => Object.freeze({ parse: parseProjectRow }) }),
  Object.freeze({ name: 'ProjectListEnvelope', create: () => Object.freeze({ parse: (value) => parseListEnvelope(value) }) }),
  Object.freeze({ name: 'ProjectDetailEnvelope', create: () => Object.freeze({ parse: (value) => parseDetailEnvelope(value, value?.project?.projectId) }) }),
  Object.freeze({ name: 'ProjectAvailability', create: () => Object.freeze({ parse: (value) => parseAvailability(value, value?.projectId) }) }),
  Object.freeze({ name: 'ProjectHandoff', create: () => Object.freeze({ parse: (value) => parseProjectHandoff(value, value?.projectId) }) }),
  Object.freeze({ name: 'TextActionResult', create: () => Object.freeze({ parse: (value) => parseTextActionResult(value) }) }),
  Object.freeze({ name: 'SubmitTextActionInput', create: () => SubmitTextActionInputSchema }),
  Object.freeze({ name: 'TurnResult', create: () => Object.freeze({ parse: (value) => parseTurnResult(value) }) }),
  Object.freeze({ name: 'ReadTurnResultInput', create: () => ReadTurnResultInputSchema }),
  Object.freeze({ name: 'OpenPlayResult', create: () => Object.freeze({ parse: (value) => parseOpenPlayResult(value) }) }),
  Object.freeze({ name: 'OpenPlayInput', create: () => OpenPlayInputSchema }),
  Object.freeze({ name: 'ReadProjectInput', create: () => ReadProjectInputSchema }),
  // CL-INT-001 增量（不改上面任何旧 schema）
  Object.freeze({ name: 'CreatorPanelCompatibility', create: compatibilityCodec }),
  Object.freeze({ name: 'ReadCompatibilityInput', create: () => ReadCompatibilityInputSchema }),
  // CL-IMPORT-RPC-031 增量
  Object.freeze({ name: 'ImportSourceInput', create: () => ImportSourceInputSchema }),
  Object.freeze({ name: 'ImportSourceResult', create: () => Object.freeze({ parse: (value) => parseImportSourceResult(value) }) }),
  Object.freeze({ name: 'AuthorEnterResult', create: () => Object.freeze({ parse: (value) => parseAuthorEnterResult(value, { projectId: value?.projectId }) }) }),
  Object.freeze({ name: 'AuthorStateResult', create: () => Object.freeze({ parse: (value) => parseAuthorStateResult(value, { projectId: value?.projectId }) }) }),
  Object.freeze({ name: 'AuthorProposalResult', create: () => Object.freeze({ parse: (value) => parseAuthorProposalResult(value, { projectId: value?.projectId }) }) }),
  Object.freeze({ name: 'AuthorConfirmResult', create: () => Object.freeze({ parse: (value) => parseAuthorConfirmResult(value, { projectId: value?.projectId }) }) }),
  Object.freeze({ name: 'AuthorReconcileResult', create: () => Object.freeze({ parse: (value) => parseAuthorReconcileResult(value, { projectId: value?.projectId }) }) }),
  Object.freeze({ name: 'AuthorCloseResult', create: () => Object.freeze({ parse: (value) => parseAuthorCloseResult(value, { projectId: value?.projectId }) }) }),
  // R9 native generation increment: exact request identity + safe limited results.
  Object.freeze({ name: 'NativeGenerationInput', create: () => NativeGenerationInputSchema }),
  Object.freeze({ name: 'NativeGenerationPrepared', create: () => Object.freeze({ parse: (value) => parseNativeGenerationPrepared(value, value) }) }),
  Object.freeze({ name: 'NativeGenerationBuilt', create: () => Object.freeze({ parse: (value) => parseNativeGenerationBuilt(value, value) }) }),
  // R3-A increment: explicit failed-request recovery (user-selected requestId only).
  Object.freeze({ name: 'FailedRequestRecoveryInput', create: () => FailedRequestRecoveryInputSchema }),
  Object.freeze({ name: 'FailedRequestRecoveryResult', create: () => Object.freeze({ parse: (value) => parseFailedRequestRecovery(value) }) }),
  // revision-r1 P1-D 增量：canonical 路由的 imported 身份输入；结果复用 OpenPlayResult/TurnResult（不新增重名）。
  // 注意：'CarrierReadLatestTurnInput' 这个 schema 名已由 carrier 第 11 个 wire 方法（{requestId,instanceId}）占用；
  // 按 name 去重约束，canonical 的 {requestId,projectId,instanceId} 输入在 registry 里注册为
  // 'CarrierReadLatestTurnResultInput'（导出变量名仍是 CarrierReadLatestTurnInput）。
  Object.freeze({ name: 'CarrierReopenPlayInput', create: () => CarrierReopenPlayInput }),
  Object.freeze({ name: 'CarrierReadLatestTurnResultInput', create: () => CarrierReadLatestTurnInput }),
  // 本域新增：carrier 11 RPC 的输入/结果 schema（合同侧已按 name 去重：17 个唯一项；追加在数组末尾，旧项顺序不变）。
  ...makeCarrierSchemas(),
  ...templateEditorExtra.schemas
]);

/** 同源 descriptor：host 注册与 client `$mount` 使用同一份对象。 */
export const DESCRIPTORS = Object.freeze([
  ...iframeExtra.descriptors,
  ...cumulativeExtra.descriptors,
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/listProjects`,
    service: SERVICE_KEY,
    namespace: NAMESPACE,
    method: 'listProjects',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([]),
    result: strict('ProjectListEnvelope', () => Object.freeze({ parse: (value) => parseListEnvelope(value) }))
  }),
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/readProject`,
    service: SERVICE_KEY,
    namespace: NAMESPACE,
    method: 'readProject',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([
      Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('ReadProjectInput', () => ReadProjectInputSchema) })
    ]),
    result: strict('ProjectDetailEnvelope', () => Object.freeze({ parse: (value) => parseDetailEnvelope(value, value?.project?.projectId) }))
  }),
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/readProjectAvailability`,
    service: SERVICE_KEY,
    namespace: NAMESPACE,
    method: 'readProjectAvailability',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([
      Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('ReadProjectInput', () => ReadProjectInputSchema) })
    ]),
    result: strict('ProjectAvailability', () => Object.freeze({ parse: (value) => parseAvailability(value, value?.projectId) }))
  }),
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/readProjectHandoff`,
    service: SERVICE_KEY,
    namespace: NAMESPACE,
    method: 'readProjectHandoff',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([
      Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('ReadProjectInput', () => ReadProjectInputSchema) })
    ]),
    result: strict('ProjectHandoff', () => Object.freeze({ parse: (value) => parseProjectHandoff(value, value?.projectId) }))
  }),
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/submitTextAction`,
    service: SERVICE_KEY,
    namespace: NAMESPACE,
    method: 'submitTextAction',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([
      Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('SubmitTextActionInput', () => SubmitTextActionInputSchema) })
    ]),
    result: strict('TextActionResult', () => Object.freeze({ parse: (value) => parseTextActionResult(value) }))
  }),
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/readTurnResult`,
    service: SERVICE_KEY,
    namespace: NAMESPACE,
    method: 'readTurnResult',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([
      Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('ReadTurnResultInput', () => ReadTurnResultInputSchema) })
    ]),
    result: strict('TurnResult', () => Object.freeze({ parse: (value) => parseTurnResult(value) }))
  }),
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/openPlay`,
    service: SERVICE_KEY,
    namespace: NAMESPACE,
    method: 'openPlay',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([
      Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('OpenPlayInput', () => OpenPlayInputSchema) })
    ]),
    result: strict('OpenPlayResult', () => Object.freeze({ parse: (value) => parseOpenPlayResult(value) }))
  }),
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/closePlay`, service: SERVICE_KEY, namespace: NAMESPACE,
    method: 'closePlay', invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('ClosePlayInput', () => ClosePlayInputSchema) })]),
    result: strict('ClosePlayResult', () => Object.freeze({ parse: value => parseClosePlayResult(value) }))
  }),
  // CL-INT-001 增量：兼容说明（纯数据）。宿主是否供应由 host 服务运行时决定。
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/readCompatibility`,
    service: SERVICE_KEY,
    namespace: NAMESPACE,
    method: 'readCompatibility',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([
      Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('ReadCompatibilityInput', () => ReadCompatibilityInputSchema) })
    ]),
    result: strict('CreatorPanelCompatibility', compatibilityCodec)
  }),
  // CL-IMPORT-RPC-031 增量：来源导入（仅关联身份）
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/importSource`,
    service: SERVICE_KEY,
    namespace: NAMESPACE,
    method: 'importSource',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([
      Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('ImportSourceInput', () => ImportSourceInputSchema) })
    ]),
    result: strict('ImportSourceResult', () => Object.freeze({ parse: (value) => parseImportSourceResult(value) }))
  }),
  Object.freeze({ id: `${PACKAGE_ID}#${NAMESPACE}/enterAuthorWorkbench`, service: SERVICE_KEY, namespace: NAMESPACE, method: 'enterAuthorWorkbench', invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('AuthorEnterInput', () => AuthorEnterInputSchema) })]),
    result: strict('AuthorEnterResult', () => Object.freeze({ parse: (value) => parseAuthorEnterResult(value, { projectId: value?.projectId }) })) }),
  Object.freeze({ id: `${PACKAGE_ID}#${NAMESPACE}/authorWorkbenchGetState`, service: SERVICE_KEY, namespace: NAMESPACE, method: 'authorWorkbenchGetState', invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('AuthorGetStateInput', () => AuthorGetStateInputSchema) })]),
    result: strict('AuthorStateResult', () => Object.freeze({ parse: (value) => parseAuthorStateResult(value, { projectId: value?.projectId }) })) }),
  Object.freeze({ id: `${PACKAGE_ID}#${NAMESPACE}/proposeAuthorWorkbench`, service: SERVICE_KEY, namespace: NAMESPACE, method: 'proposeAuthorWorkbench', invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('AuthorProposeInput', () => AuthorProposeInputSchema) })]),
    result: strict('AuthorProposalResult', () => Object.freeze({ parse: (value) => parseAuthorProposalResult(value, { projectId: value?.projectId }) })) }),
  Object.freeze({ id: `${PACKAGE_ID}#${NAMESPACE}/reviseAuthorWorkbench`, service: SERVICE_KEY, namespace: NAMESPACE, method: 'reviseAuthorWorkbench', invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('AuthorReviseInput', () => AuthorReviseInputSchema) })]),
    result: strict('AuthorProposalResult', () => Object.freeze({ parse: (value) => parseAuthorProposalResult(value, { projectId: value?.projectId }) })) }),
  Object.freeze({ id: `${PACKAGE_ID}#${NAMESPACE}/rejectAuthorWorkbench`, service: SERVICE_KEY, namespace: NAMESPACE, method: 'rejectAuthorWorkbench', invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('AuthorRejectInput', () => AuthorRejectInputSchema) })]),
    result: strict('AuthorStateResult', () => Object.freeze({ parse: (value) => parseAuthorStateResult(value, { projectId: value?.projectId }) })) }),
  Object.freeze({ id: `${PACKAGE_ID}#${NAMESPACE}/confirmAuthorWorkbench`, service: SERVICE_KEY, namespace: NAMESPACE, method: 'confirmAuthorWorkbench', invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('AuthorConfirmInput', () => AuthorConfirmInputSchema) })]),
    result: strict('AuthorConfirmResult', () => Object.freeze({ parse: (value) => parseAuthorConfirmResult(value, { projectId: value?.projectId }) })) }),
  Object.freeze({ id: `${PACKAGE_ID}#${NAMESPACE}/reconcileAuthorWorkbench`, service: SERVICE_KEY, namespace: NAMESPACE, method: 'reconcileAuthorWorkbench', invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('AuthorReconcileInput', () => AuthorReconcileInputSchema) })]),
    result: strict('AuthorReconcileResult', () => Object.freeze({ parse: (value) => parseAuthorReconcileResult(value, { projectId: value?.projectId }) })) }),
  Object.freeze({ id: `${PACKAGE_ID}#${NAMESPACE}/closeAuthorWorkbench`, service: SERVICE_KEY, namespace: NAMESPACE, method: 'closeAuthorWorkbench', invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('AuthorCloseInput', () => AuthorCloseInputSchema) })]),
    result: strict('AuthorCloseResult', () => Object.freeze({ parse: (value) => parseAuthorCloseResult(value, { projectId: value?.projectId }) })) }),
  // R9 native generation increment: two-stage host-private workflow over the same
  // explicit project + five-field checkpoint identity. Results are the limited safe
  // DTOs only; the workflow object itself is never part of the wire surface.
  Object.freeze({ id: `${PACKAGE_ID}#${NAMESPACE}/prepareNativeGeneration`, service: SERVICE_KEY, namespace: NAMESPACE, method: 'prepareNativeGeneration', invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('NativeGenerationInput', () => NativeGenerationInputSchema) })]),
    result: strict('NativeGenerationPrepared', () => Object.freeze({ parse: (value) => parseNativeGenerationPrepared(value, value) })) }),
  Object.freeze({ id: `${PACKAGE_ID}#${NAMESPACE}/buildNativeGeneration`, service: SERVICE_KEY, namespace: NAMESPACE, method: 'buildNativeGeneration', invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('NativeGenerationInput', () => NativeGenerationInputSchema) })]),
    result: strict('NativeGenerationBuilt', () => Object.freeze({ parse: (value) => parseNativeGenerationBuilt(value, value) })) }),
  Object.freeze({ id: `${PACKAGE_ID}#${NAMESPACE}/repairBoundMemory`, service: SERVICE_KEY, namespace: NAMESPACE, method: 'repairBoundMemory', invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('BoundMemoryRepairInput', () => BoundMemoryRepairInputSchema) })]),
    result: strict('BoundMemoryRepairResult', () => Object.freeze({ parse: value => parseBoundMemoryRepairResult(value) })) }),
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/readBoundSession`,
    service: SERVICE_KEY,
    namespace: NAMESPACE,
    method: 'readBoundSession',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([
      Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('BoundSessionInput', () => BoundSessionInputSchema) })
    ]),
    result: strict('BoundSessionResult', () => Object.freeze({ parse: (value) => parseBoundSession(value) }))
  }),
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/recoverFailedRequest`,
    service: SERVICE_KEY,
    namespace: NAMESPACE,
    method: 'recoverFailedRequest',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([
      Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('FailedRequestRecoveryInput', () => FailedRequestRecoveryInputSchema) })
    ]),
    result: strict('FailedRequestRecoveryResult', () => Object.freeze({ parse: (value) => parseFailedRequestRecovery(value) }))
  }),
  // 本域新增：carrier 11 条 descriptor（追加在数组末尾，旧项顺序不变；零参方法 parameters 为空）。
  ...makeCarrierDescriptors({ packageId: PACKAGE_ID, serviceKey: SERVICE_KEY, namespace: NAMESPACE }),
  // revision-r1 P1-D 增量：canonical 路由新方法（结果 schema 复用既有 OpenPlayResult/TurnResult）。
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/carrierReopenPlay`,
    service: SERVICE_KEY,
    namespace: NAMESPACE,
    method: 'carrierReopenPlay',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([
      Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('CarrierReopenPlayInput', () => CarrierReopenPlayInput) })
    ]),
    result: strict('OpenPlayResult', () => Object.freeze({ parse: (value) => parseOpenPlayResult(value) }))
  }),
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/carrierReadLatestTurnResult`,
    service: SERVICE_KEY,
    namespace: NAMESPACE,
    method: 'carrierReadLatestTurnResult',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([
      Object.freeze({ name: 'input', wire: 'input', source: 'json', codec: strict('CarrierReadLatestTurnResultInput', () => CarrierReadLatestTurnInput) })
    ]),
    result: strict('TurnResult', () => Object.freeze({ parse: (value) => parseTurnResult(value) }))
  }),
  ...templateEditorExtra.descriptors
]);

export function hostContribution() {
  return Object.freeze({
    package: PACKAGE_ID,
    face: 'host',
    schemas: SCHEMAS,
    model: Object.freeze({ services: [], events: [], objects: [] }),
    invocations: DESCRIPTORS
  });
}

export function remoteContribution() {
  return Object.freeze({ package: PACKAGE_ID, descriptors: DESCRIPTORS });
}
// CL-DRAFT-ACTION-INTEGRATION-1752：C03 draft.set 事件的严格运输合同。
export const DRAFT_ACTIONS_CONTRACT = 'creator-panel-draft-actions@1';

/** 输入 schema：严格对象，只接受 projectId 字符串。 */
export const DraftActionsInputSchema = Object.freeze({
  parse(value) {
    if (!object(value)) throw invalid('Draft actions input must be an object');
    exactKeys(value, ['projectId'], 'Draft actions input');
    if (!text(value.projectId)) throw invalid('Draft actions input needs a non-empty projectId');
    return { projectId: value.projectId };
  }
});

/** 结果校验：只接受 draft.set 且 text 为非空字符串；host 与 remote 各校验一次。 */
export function parseDraftActions(value, expected) {
  if (!object(value)) throw invalid('Draft actions result must be an object');
  exactKeys(value, ['contract', 'projectId', 'events'], 'Draft actions result');
  if (value.contract !== DRAFT_ACTIONS_CONTRACT) throw invalid('Draft actions result contract mismatch');
  if (!text(value.projectId)) throw invalid('Draft actions result projectId must be a non-empty string');
  if (expected !== undefined && expected !== null && expected.projectId !== undefined && value.projectId !== expected.projectId) {
    throw invalid('Draft actions result projectId differs from the request');
  }
  if (!Array.isArray(value.events) || value.events.length === 0) throw invalid('Draft actions result needs at least one event');
  const events = value.events.map((event) => {
    if (!object(event)) throw invalid('Draft event must be an object');
    exactKeys(event, ['kind', 'text'], 'Draft event');
    if (event.kind !== 'draft.set') throw invalid('Draft event kind must be draft.set');
    if (typeof event.text !== 'string' || event.text.trim() === '') throw invalid('Draft event text must be a non-empty string');
    return Object.freeze({ kind: 'draft.set', text: event.text });
  });
  return Object.freeze({ contract: DRAFT_ACTIONS_CONTRACT, projectId: value.projectId, events: Object.freeze(events) });
}
// CL-U3-BOUND-SESSION-UI-1650：已绑定产品会话的窄只读 DTO；不依赖 project/version/checkpoint。
export const BOUND_SESSION_CONTRACT = 'creator-panel-bound-product-session@1';
export const BOUND_SESSION_CONTRACT_V2 = 'creator-panel-bound-product-session@2';
export const BOUND_SESSION_CONTRACT_V3 = 'creator-panel-bound-product-session@3';
export const BOUND_STATE_CONTRACT = 'creator-panel-bound-state@1';
export const PLAYER_STATE_CONTRACT = 'creator-panel-player-state@1';
export const PLAYER_STATE_CODES = Object.freeze(['NO_COMMITTED_TURN', 'SESSION_ALREADY_COMMITTED', 'NO_TRUSTED_PROJECTION', 'NO_TRUSTED_STATE_PROVIDER', 'STATE_UNAVAILABLE', 'REQUEST_REQUIRED', 'REQUEST_NOT_FOUND', 'SESSION_CLOSED', 'STATE_DISABLED', 'STATE_CHANGED']);
export const BOUND_SESSION_STATUSES = Object.freeze(['ready', 'empty', 'closed', 'unavailable']);
export const BOUND_STATE_CODES = Object.freeze(['LEDGER_NO_STATE', 'LEDGER_NO_STATE_MODE', 'LEDGER_DIGEST_MISMATCH', 'LEDGER_PROJECT_MISMATCH', 'LEDGER_BINDING_MISMATCH', 'LEDGER_SOURCE_MISMATCH', 'LEDGER_SNAPSHOT_MISMATCH', 'LEDGER_DRIFT', 'LEDGER_READ_FAILED', 'LEDGER_RECORDS_INVALID', 'LEDGER_STATE_FOLD_FAILED', 'LEDGER_INSTANCE_MISSING', 'STATE_REQUEST_NOT_COMMITTED', 'STATE_VERSION_CONFLICT', 'STATE_BINDING_MISMATCH', 'STATE_READ_FAILED']);
export function normalizeBoundStateCode(raw) {
  if (typeof raw !== 'string') return 'STATE_READ_FAILED';
  if (BOUND_STATE_CODES.includes(raw)) return raw;
  if (raw.startsWith('LEDGER_')) return 'LEDGER_READ_FAILED';
  return 'STATE_READ_FAILED';
}

export const BoundSessionInputSchema = Object.freeze({
  parse(value) {
    if (value === undefined || value === null) return Object.freeze({ requestId: null });
    if (!object(value)) throw invalid('Bound session input must be an object');
    exactKeys(value, ['requestId'], 'Bound session input');
    if (value.requestId !== null && !text(value.requestId)) throw invalid('Bound session requestId must be null or a non-empty string');
    return { requestId: value.requestId };
  }
});


function parsePlayerState(value, outer, selected) {
  if (!object(value)) throw invalid('Player state must be an object');
  exactKeys(value, ['contract', 'status', 'code', 'mode', 'source', 'packageId', 'packageDigest', 'instanceId',
    'requestId', 'turnId', 'version', 'storeVersion', 'projection', 'visibleKeys'], 'Player state');
  if (value.contract !== PLAYER_STATE_CONTRACT) throw invalid('Player state contract mismatch');
  if (!['ready', 'unavailable'].includes(value.status)) throw invalid('Player state status invalid');
  if (!['initial', 'committed', 'clarification', 'unavailable'].includes(value.mode)) throw invalid('Player state mode invalid');
  if (!['initial', 'this-turn', 'previous-state', 'none'].includes(value.source)) throw invalid('Player state source invalid');
  for (const key of ['packageId', 'packageDigest', 'instanceId', 'requestId', 'turnId']) {
    if (value[key] !== null && !text(value[key])) throw invalid('Player state identity invalid');
  }
  if (value.packageId !== null && outer.packageId !== null && value.packageId !== outer.packageId) throw invalid('Player state package differs from bound session');
  if (value.instanceId !== null && outer.instanceId !== null && value.instanceId !== outer.instanceId) throw invalid('Player state instance differs from bound session');
  if (value.packageDigest !== null && outer.packageDigest !== null && value.packageDigest !== outer.packageDigest) throw invalid('Player state packageDigest differs from bound session');
  if (value.version !== null && (!Number.isSafeInteger(value.version) || value.version < 1)) throw invalid('Player state world version invalid');
  if (value.storeVersion !== null && (!Number.isSafeInteger(value.storeVersion) || value.storeVersion < 0)) throw invalid('Player state store version invalid');
  if (!Array.isArray(value.visibleKeys) || value.visibleKeys.some(key => !text(key))) throw invalid('Player state visibleKeys invalid');
  if (new Set(value.visibleKeys).size !== value.visibleKeys.length) throw invalid('Player state visibleKeys duplicate');
  if (value.status === 'unavailable') {
    if (!PLAYER_STATE_CODES.includes(value.code)) throw invalid('Player state unavailable code invalid');
    if (value.mode !== 'unavailable') throw invalid('Player state unavailable mode invalid');
    if (value.source !== 'none') throw invalid('Player state unavailable source invalid');
    if (value.projection !== null || value.visibleKeys.length !== 0) throw invalid('Player state unavailable payload invalid');
    return Object.freeze({ contract: PLAYER_STATE_CONTRACT, status: 'unavailable', code: value.code,
      mode: 'unavailable', source: 'none', packageId: value.packageId, packageDigest: value.packageDigest,
      instanceId: value.instanceId, requestId: value.requestId, turnId: value.turnId,
      version: value.version, storeVersion: value.storeVersion, projection: null, visibleKeys: Object.freeze([]) });
  }
  if (value.code !== null) throw invalid('Player state ready code must be null');
  if (!text(value.packageId) || !text(value.instanceId) || !object(value.projection)
    || Array.isArray(value.projection) || value.visibleKeys.length === 0) throw invalid('Player state ready projection invalid');
  for (const key of Object.keys(value.projection)) {
    if (!value.visibleKeys.includes(key)) throw invalid('Player state projection key not visible: ' + key);
  }
  let projection;
  try { projection = JSON.parse(JSON.stringify(value.projection)); } catch { throw invalid('Player state projection invalid'); }
  if (value.mode === 'initial') {
    if (value.source !== 'initial' || value.requestId !== null || value.turnId !== null
      || value.version !== null || value.storeVersion !== 0) throw invalid('Player state initial identity invalid');
    if (outer.status !== 'empty' || outer.reason !== 'no-committed-requests' || selected !== null) throw invalid('Player state initial requires zero-commit empty outer');
    if (outer.version !== null && outer.version !== 0) throw invalid('Player state initial outer version invalid');
  } else if (value.mode === 'committed') {
    if (value.source !== 'this-turn' || selected === null) throw invalid('Player state committed source invalid');
    if (value.requestId !== selected.requestId || value.turnId !== selected.turnId) throw invalid('Player state committed identity differs from selected');
    if (value.version !== selected.version) throw invalid('Player state committed world version differs from selected');
    if (!Number.isSafeInteger(value.storeVersion) || value.storeVersion < 1) throw invalid('Player state committed store version invalid');
  } else if (value.mode === 'clarification') {
    if (value.source !== 'previous-state' || selected === null) throw invalid('Player state clarification source invalid');
    if (value.requestId !== selected.requestId || value.turnId !== selected.turnId) throw invalid('Player state clarification identity differs from selected');
    if (value.version !== null) throw invalid('Player state clarification world version must be null');
    if (!Number.isSafeInteger(value.storeVersion) || value.storeVersion < 1) throw invalid('Player state clarification store version invalid');
  } else {
    throw invalid('Player state ready mode invalid');
  }
  return Object.freeze({ contract: PLAYER_STATE_CONTRACT, status: 'ready', code: null, mode: value.mode,
    source: value.source, packageId: value.packageId, packageDigest: value.packageDigest,
    instanceId: value.instanceId, requestId: value.requestId, turnId: value.turnId,
    version: value.version, storeVersion: value.storeVersion,
    projection: Object.freeze(projection), visibleKeys: Object.freeze([...value.visibleKeys]) });
}

export function parseBoundSession(value) {
  if (!object(value)) throw invalid('Bound session result must be an object');
  const version3 = value.contract === BOUND_SESSION_CONTRACT_V3;
  const version2 = value.contract === BOUND_SESSION_CONTRACT_V2 || version3;
  exactKeys(value, version3
    ? ['contract', 'status', 'reason', 'instanceId', 'packageId', 'packageDigest', 'version', 'requestCount', 'requests', 'selected', 'playerState']
    : ['contract', 'status', 'reason', 'instanceId', 'packageId', 'packageDigest', 'version', 'requestCount', 'requests', 'selected'], 'Bound session result');
  if (value.contract !== BOUND_SESSION_CONTRACT && !version2) throw invalid('Bound session contract mismatch');
  if (!BOUND_SESSION_STATUSES.includes(value.status)) throw invalid('Bound session status is not known');
  if (value.instanceId !== null && !text(value.instanceId)) throw invalid('Bound session instanceId invalid');
  if (value.packageId !== null && typeof value.packageId !== 'string') throw invalid('Bound session packageId invalid');
  if (value.packageDigest !== null && typeof value.packageDigest !== 'string') throw invalid('Bound session packageDigest invalid');
  if (value.version !== null && (!Number.isSafeInteger(value.version) || value.version < 0)) throw invalid('Bound session version invalid');
  if (!Number.isSafeInteger(value.requestCount) || value.requestCount < 0) throw invalid('Bound session requestCount invalid');
  if (value.reason !== null && !text(value.reason)) throw invalid('Bound session reason invalid');
  if (!Array.isArray(value.requests)) throw invalid('Bound session requests must be an array');
  const seen = new Set();
  const requests = value.requests.map((entry) => {
    if (!object(entry)) throw invalid('Bound session request must be an object');
    exactKeys(entry, ['requestId', 'turnId'], 'Bound session request');
    if (!text(entry.requestId) || seen.has(entry.requestId)) throw invalid('Bound session requestId invalid or duplicate');
    if (entry.turnId !== null && !text(entry.turnId)) throw invalid('Bound session turnId invalid');
    seen.add(entry.requestId);
    return Object.freeze({ requestId: entry.requestId, turnId: entry.turnId });
  });
  const selected = value.selected;
  if (selected === null) {
    if (value.status === 'ready') throw invalid('Bound session ready state requires selected');
  } else {
    if (!object(selected)) throw invalid('Bound session selected must be an object');
    const selectedKeys = version3
      ? (object(selected) && Object.hasOwn(selected, 'stateView')
        ? ['requestId', 'turnId', 'version', 'receiptVersion', 'rawText', 'display', 'variable', 'derived', 'stateView']
        : ['requestId', 'turnId', 'version', 'receiptVersion', 'rawText', 'display', 'variable', 'derived'])
      : version2
        ? ['requestId', 'turnId', 'version', 'receiptVersion', 'rawText', 'display', 'variable', 'derived', 'stateView']
        : ['requestId', 'turnId', 'version', 'receiptVersion', 'rawText', 'display', 'variable', 'derived'];
    exactKeys(selected, selectedKeys, 'Bound session selected');
    if (!text(selected.requestId) || !seen.has(selected.requestId)) throw invalid('Bound session selected request missing');
    if (selected.turnId !== null && !text(selected.turnId)) throw invalid('Bound session selected turnId invalid');
    if (!Number.isSafeInteger(selected.version) || selected.version < 1) throw invalid('Bound session selected version invalid');
    if (!Number.isSafeInteger(selected.receiptVersion) || selected.receiptVersion !== selected.version) throw invalid('Bound session receipt version differs');
    if (typeof selected.rawText !== 'string') throw invalid('Bound session rawText must be a string');
    if (selected.display !== null && typeof selected.display !== 'object') throw invalid('Bound session display invalid');
    if (selected.variable !== null && typeof selected.variable !== 'object') throw invalid('Bound session variable invalid');
    if (!text(selected.derived)) throw invalid('Bound session derived marker required');
    if ((version2 || version3) && selected.stateView !== undefined) parseBoundState(selected.stateView, value, selected);
  }
  const playerState = version3 ? parsePlayerState(value.playerState, value, selected) : null;
  return Object.freeze({
    contract: version2 ? (version3 ? BOUND_SESSION_CONTRACT_V3 : BOUND_SESSION_CONTRACT_V2) : BOUND_SESSION_CONTRACT,
    status: value.status,
    reason: value.reason,
    instanceId: value.instanceId,
    packageId: value.packageId,
    packageDigest: value.packageDigest,
    version: value.version,
    requestCount: value.requestCount,
    requests: Object.freeze(requests),
    ...(version3 ? { playerState } : {}),
    selected: selected === null ? null : Object.freeze({
      requestId: selected.requestId,
      turnId: selected.turnId,
      version: selected.version,
      receiptVersion: selected.receiptVersion,
      rawText: selected.rawText,
      display: selected.display,
      variable: selected.variable,
      derived: selected.derived,
      ...((version2 || version3) && selected.stateView !== undefined ? { stateView: parseBoundState(selected.stateView, value, selected) } : {})
    })
  });
}
function parseBoundState(value, outer, selected) {
  if (!object(value)) throw invalid('Bound state must be an object');
  exactKeys(value, ['contract', 'status', 'code', 'packageId', 'instanceId', 'requestId', 'turnId', 'version',
    'sourceSha256', 'templateId', 'stateFingerprint', 'fieldCount', 'fields'], 'Bound state');
  if (value.contract !== BOUND_STATE_CONTRACT) throw invalid('Bound state contract mismatch');
  if (!['ready', 'unavailable'].includes(value.status)) throw invalid('Bound state status invalid');
  if (value.packageId !== outer.packageId || value.instanceId !== outer.instanceId) throw invalid('Bound state identity differs from bound session');
  if (value.packageId !== null && !text(value.packageId)) throw invalid('Bound state packageId invalid');
  if (value.instanceId !== null && !text(value.instanceId)) throw invalid('Bound state instanceId invalid');
  if (!text(value.requestId) || value.requestId !== selected.requestId) throw invalid('Bound state request mismatch');
  if (value.turnId !== selected.turnId) throw invalid('Bound state turn mismatch');
  if (value.version !== selected.version) throw invalid('Bound state version mismatch');
  if (value.sourceSha256 !== null && !text(value.sourceSha256)) throw invalid('Bound state source invalid');
  if (value.templateId !== null && !text(value.templateId)) throw invalid('Bound state template invalid');
  if (value.status === 'ready') {
    if (!text(value.packageId) || !text(value.instanceId)) throw invalid('Bound state ready identity invalid');
    if (value.code !== null) throw invalid('Bound state ready code must be null');
    if (!/^[a-f0-9]{64}$/.test(value.stateFingerprint)) throw invalid('Bound state fingerprint invalid');
    if (!Number.isSafeInteger(value.fieldCount) || value.fieldCount < 0) throw invalid('Bound state fieldCount invalid');
    if (!Array.isArray(value.fields) || value.fields.length !== value.fieldCount) throw invalid('Bound state fields invalid');
    const fields = value.fields.map((field) => {
      if (!object(field)) throw invalid('Bound state field invalid');
      exactKeys(field, ['path', 'type', 'value'], 'Bound state field');
      if (!text(field.path) || !text(field.type)) throw invalid('Bound state field identity invalid');
      let json;
      try { json = JSON.parse(JSON.stringify(field.value)); } catch { throw invalid('Bound state field value invalid'); }
      return Object.freeze({ path: field.path, type: field.type, value: json });
    });
    return Object.freeze({ contract: BOUND_STATE_CONTRACT, status: 'ready', code: null,
      packageId: value.packageId, instanceId: value.instanceId, requestId: value.requestId, turnId: value.turnId,
      version: value.version, sourceSha256: value.sourceSha256, templateId: value.templateId,
      stateFingerprint: value.stateFingerprint, fieldCount: value.fieldCount, fields: Object.freeze(fields) });
  }
  if (!BOUND_STATE_CODES.includes(value.code)) throw invalid('Bound state code invalid');
  if (value.fields !== null || value.fieldCount !== 0 || value.stateFingerprint !== null) throw invalid('Bound state unavailable payload invalid');
  return Object.freeze({ contract: BOUND_STATE_CONTRACT, status: 'unavailable', code: value.code,
    packageId: value.packageId, instanceId: value.instanceId, requestId: value.requestId, turnId: value.turnId,
    version: value.version, sourceSha256: value.sourceSha256, templateId: value.templateId,
    stateFingerprint: null, fieldCount: 0, fields: null });
}


// R3-A: strict contract for the explicit, user-named failed-request recovery.
// The user only supplies the three identities; the host derives the original input
// from the sealed attempt and never accepts a client-provided "original" text.
export const FAILED_REQUEST_RECOVERY_CONTRACT = 'creator-panel-failed-request-recovery@1';
export const FAILED_REQUEST_RECOVERY_STATUSES = Object.freeze(['committed', 'none', 'unknown', 'rejected', 'unavailable']);
export const FAILED_REQUEST_RECOVERY_CODES = Object.freeze([
  'ATTEMPT_NOT_FOUND', 'ATTEMPT_AMBIGUOUS', 'ATTEMPT_IDENTITY', 'ATTEMPT_HEAD_DRIFT', 'ATTEMPT_INCOMPLETE',
  'ATTEMPT_NOT_FAILED', 'RECOVERY_INPUT_INVALID', 'RECOVERY_IO', 'RECOVERY_UNAVAILABLE',
  'PROJECT_MISMATCH', 'INSTANCE_MISMATCH', 'SESSION_UNAVAILABLE'
]);
const FAILED_REQUEST_RECOVERY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const FAILED_REQUEST_RECOVERY_KEYS = Object.freeze(['contract', 'status', 'projectId', 'instanceId', 'requestId',
  'code', 'attemptId', 'baseVersion', 'commit', 'input', 'turnId', 'version']);

export const FailedRequestRecoveryInputSchema = Object.freeze({
  parse(value) {
    if (!object(value)) throw invalid('Failed request recovery input must be an object');
    exactKeys(value, ['projectId', 'instanceId', 'requestId'], 'Failed request recovery input');
    if (!FAILED_REQUEST_RECOVERY_ID.test(value.projectId) || !FAILED_REQUEST_RECOVERY_ID.test(value.instanceId)
      || !FAILED_REQUEST_RECOVERY_ID.test(value.requestId)) {
      throw invalid('Failed request recovery input needs safe projectId/instanceId/requestId');
    }
    return Object.freeze({ projectId: value.projectId, instanceId: value.instanceId, requestId: value.requestId });
  }
});

export function parseFailedRequestRecovery(value, expected) {
  if (!object(value)) throw invalid('Failed request recovery result must be an object');
  exactKeys(value, FAILED_REQUEST_RECOVERY_KEYS, 'Failed request recovery result');
  if (value.contract !== FAILED_REQUEST_RECOVERY_CONTRACT) throw invalid('Failed request recovery contract mismatch');
  if (!FAILED_REQUEST_RECOVERY_STATUSES.includes(value.status)) throw invalid('Failed request recovery status invalid');
  if (!text(value.projectId) || !text(value.instanceId) || !text(value.requestId)) {
    throw invalid('Failed request recovery identity invalid');
  }
  if (expected !== undefined && expected !== null
    && (value.projectId !== expected.projectId || value.instanceId !== expected.instanceId
      || value.requestId !== expected.requestId)) {
    throw invalid('Failed request recovery identity differs from the request');
  }
  if (value.code !== null && !FAILED_REQUEST_RECOVERY_CODES.includes(value.code)) throw invalid('Failed request recovery code invalid');
  if (value.attemptId !== null && !text(value.attemptId)) throw invalid('Failed request recovery attemptId invalid');
  if (value.baseVersion !== null && (!Number.isSafeInteger(value.baseVersion) || value.baseVersion < 0)) {
    throw invalid('Failed request recovery baseVersion invalid');
  }
  if (value.commit !== null && value.commit !== 'none' && value.commit !== 'unknown') throw invalid('Failed request recovery commit invalid');
  if (value.input !== null && (!text(value.input) || value.input.length > 200000)) throw invalid('Failed request recovery input invalid');
  if (value.turnId !== null && !text(value.turnId)) throw invalid('Failed request recovery turnId invalid');
  if (value.version !== null && (!Number.isSafeInteger(value.version) || value.version < 1)) throw invalid('Failed request recovery version invalid');
  const base = { contract: FAILED_REQUEST_RECOVERY_CONTRACT, status: value.status,
    projectId: value.projectId, instanceId: value.instanceId, requestId: value.requestId };
  if (value.status === 'committed') {
    if (value.code !== null || value.commit !== null || value.attemptId === null || value.baseVersion === null
      || value.input !== null || value.turnId === null) throw invalid('Failed request recovery committed shape invalid');
    return Object.freeze({ ...base, code: null, attemptId: value.attemptId, baseVersion: value.baseVersion,
      commit: null, input: null, turnId: value.turnId, version: value.version });
  }
  if (value.status === 'none') {
    if (value.code !== null || value.commit !== 'none' || value.attemptId === null || value.baseVersion === null
      || value.input === null || value.turnId !== null || value.version !== null) throw invalid('Failed request recovery none shape invalid');
    return Object.freeze({ ...base, code: null, attemptId: value.attemptId, baseVersion: value.baseVersion,
      commit: 'none', input: value.input, turnId: null, version: null });
  }
  if (value.status === 'unknown') {
    if (value.code !== null || value.commit !== 'unknown' || value.attemptId === null || value.baseVersion === null
      || value.input !== null || value.turnId !== null || value.version !== null) throw invalid('Failed request recovery unknown shape invalid');
    return Object.freeze({ ...base, code: null, attemptId: value.attemptId, baseVersion: value.baseVersion,
      commit: 'unknown', input: null, turnId: null, version: null });
  }
  // rejected / unavailable carry only a fixed code and the echoed identities.
  if (value.code === null || value.attemptId !== null || value.baseVersion !== null || value.commit !== null
    || value.input !== null || value.turnId !== null || value.version !== null) throw invalid('Failed request recovery failure shape invalid');
  return Object.freeze({ ...base, code: value.code, attemptId: null, baseVersion: null,
    commit: null, input: null, turnId: null, version: null });
}
