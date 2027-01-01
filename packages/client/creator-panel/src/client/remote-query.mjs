import { EditorRemoteInput, parseEditorRemoteResult, WRITE_OPERATIONS } from '../../../../creator-template-editor/editor-remote-contract.mjs';
import { BOUND_MEMORY_REPAIR_CONTRACT, BoundMemoryRepairInputSchema, parseBoundMemoryRepairResult } from '../shared/bound-memory-repair.mjs';
import { CumulativeAppInput, parseCumulativeAppResult } from '../shared/cumulative-app-contract.mjs';
import { IframeInput, parseIframeResult } from '../shared/iframe-contract.mjs';
/**
 * 浏览器侧 Remote 适配（C99）。
 *
 * 职责：
 *   1. 用共享同源 contribution `$mount` 一次；可晚到、可撤销、可重供，disposer 按真实契约回收；
 *   2. 以**准确参数数组**调用 Remote 方法：listProjects 零参、readProject 一个 `{projectId}`；
 *   3. 结果先判 `ok === false` 再解包，并按共享合同二次校验；
 *   4. 失败只产出固定公开码/固定文案；未知码折叠为 INTERNAL，不把编程/参数错误当断连；
 *   5. mount 与调用的原始错误只进**可选可信 onDiagnostic**（含 null/undefined 抛值），
 *      不新增公开 getter，不进 controller/state/Panel/Remote 服务。
 *
 * 适配器不持有业务状态、不缓存目录、不自动重试。
 */
import {
  parseListEnvelope,
  AuthorEnterInputSchema, AuthorGetStateInputSchema, AuthorProposeInputSchema,
  AuthorReviseInputSchema, AuthorRejectInputSchema, AuthorConfirmInputSchema,
  AuthorReconcileInputSchema, AuthorCloseInputSchema,
  parseAuthorEnterResult, parseAuthorStateResult, parseAuthorProposalResult,
  parseAuthorConfirmResult, parseAuthorReconcileResult, parseAuthorCloseResult,
  makeAuthorError, parseAuthorError, AUTHOR_ERROR_CONTRACT,
  NativeGenerationInputSchema, parseNativeGenerationPrepared, parseNativeGenerationBuilt,
  parseDetailEnvelope,
  parseAvailability,
  parseProjectHandoff,
  parseTextActionResult,
  parseTurnResult,
  parseOpenPlayResult,
  ClosePlayInputSchema,
  parseClosePlayResult,
  parseImportSourceResult,
  parseDraftActions,
  parseBoundSession,
  BoundSessionInputSchema,
  FailedRequestRecoveryInputSchema,
  parseFailedRequestRecovery,
  remoteContribution,
  QUERY_ERROR_CODE,
  SERVICE_KEY,
  // R1 唯一活跃游玩：导入作品经既有 canonical RPC 路由；只新增两个严格输入 schema。
  CarrierReopenPlayInput,
  CarrierReadLatestTurnInput
} from '../shared/query-contract.mjs';
import { parseCompatibility } from '../shared/compatibility-contract.mjs';
import { parseSubmitDiagnostic, buildSubmitBoundaryDiagnostic } from '../shared/submit-diagnostic.mjs';
// 本域新增：作品导入/分发/关开旅程的 8 个输入 schema + 10 个结果解析器 + 同源 RPC 表。
// 注意：carrier 的回合结果解析器与既有 readTurnResult 的 parseTurnResult 同名，必须别名以免顶掉旧合同。
import {
  ImportPreviewInputSchema, ImportSaveInputSchema, PlayOpenInputSchema, PlayInstanceInputSchema,
  SubmitInputSchema, ReadTurnInputSchema, ExportInputSchema,
  parseImportPreview, parseImportSave, parseLibrary, parsePlayResult, parseSubmitResult,
  parseTurnResult as parseCarrierTurnResult, parseSources, parseExportResult,
  // R1 P1-B：只读 latest-cursor 的固定 DTO（`creator-panel-carrier-latest-turn@1`）。
  parseLatestTurn,
  // R4：同作品多 UI 逐面板 iframe 聚合（每个 panel 独立 ready/session/token）。
  IframePanelsInputSchema, parseIframePanels,
  CARRIER_RPC
} from '../shared/work-carrier-journey-contract.mjs';

const FIXED_MESSAGE = Object.freeze({
  [QUERY_ERROR_CODE.HOST_UNAVAILABLE]: 'Creator panel host is unavailable',
  [QUERY_ERROR_CODE.INVALID_RESULT]: 'Creator panel query returned an invalid result',
  [QUERY_ERROR_CODE.PROJECT_NOT_FOUND]: 'Project not found',
  // CL-REFUSED-FIX-022：host 已注册的既有拒绝码，Remote 必须保真运输而非折叠为 INTERNAL。
  [QUERY_ERROR_CODE.REFUSED]: 'Creator panel query refused the action',
  [QUERY_ERROR_CODE.COMPATIBILITY_REFUSED]: 'Creator compatibility notes are refused for this source',
  [QUERY_ERROR_CODE.INTERNAL]: 'Creator panel query failed'
});

/** Host 允许出现在公开面上的码；其余一律折叠为 INTERNAL。 */
const PUBLIC_CODES = new Set([
  QUERY_ERROR_CODE.HOST_UNAVAILABLE,
  QUERY_ERROR_CODE.INVALID_RESULT,
  QUERY_ERROR_CODE.PROJECT_NOT_FOUND,
  QUERY_ERROR_CODE.REFUSED,
  QUERY_ERROR_CODE.COMPATIBILITY_REFUSED,
  QUERY_ERROR_CODE.INTERNAL,
  'CREATOR_PANEL_INPUT_INVALID'
]);

/** 只有这些“生命周期/服务缺失”类失败才允许映射成 HOST_UNAVAILABLE。 */
const HOST_GONE_CODES = new Set([
  'CREATOR_PANEL_HOST_UNAVAILABLE',
  'service-unavailable',
  'gateway/service-unavailable'
]);

function failure(code, diagnostic = null) {
  const known = PUBLIC_CODES.has(code) ? code : QUERY_ERROR_CODE.INTERNAL;
  return Object.freeze({
    ok: false,
    error: Object.freeze({
      code: known,
      message: FIXED_MESSAGE[known] ?? FIXED_MESSAGE[QUERY_ERROR_CODE.INTERNAL],
      ...(diagnostic === null ? {} : { diagnostic })
    })
  });
}
function submitRequest(args) {
  return args.length === 1 && args[0] !== null && typeof args[0] === 'object' ? args[0] : null;
}

/**
 * @param {object} options
 * @param {{$mount: Function}} options.remote 真实 DSH client remote 服务
 * @param {(key: string) => any} options.resolve 取 `remote.<namespace>` 服务（晚到/撤销后可再次为空）
 * @param {(event: {phase: string, error: unknown}) => void} [options.onDiagnostic] 可信本地诊断
 */
export function createRemoteQuery({ remote, resolve, onDiagnostic } = {}) {
  if (remote === null || typeof remote !== 'object' || typeof remote.$mount !== 'function') {
    throw new TypeError('remoteQuery: remote service with $mount is required');
  }
  if (typeof resolve !== 'function') throw new TypeError('remoteQuery: resolve(key) is required');
  const diagnose = typeof onDiagnostic === 'function' ? onDiagnostic : null;

  function report(phase, error) {
    if (diagnose === null) return;
    try {
      diagnose({ phase, error });
    } catch {
      // 诊断回调自身异常不得改变公开结果，也不吞掉真实状态。
    }
  }

  /** 在途挂载：{ generation, promise }。只由创建它的这次调用按身份清理。 */
  let mounting = null;
  let mounted = false;
  let disposer = null;
  let generation = 0;

  /**
   * 执行一次挂载。捕获启动时的代际与本次 promise 身份：
   * 旧代成功只回收**本次返回**的 disposer 一次，绝不写新代的 mounted/disposer；
   * 旧代失败保留原始诊断，同样不改新代状态。
   */
  async function mountOnce(gen) {
    let dispose;
    try {
      dispose = await remote.$mount(remoteContribution());
    } catch (error) {
      report('mount', error);
      if (gen === generation) {
        mounted = false;
        disposer = null;
      }
      return false;
    }
    const usable = typeof dispose === 'function' ? dispose : null;
    if (gen === generation) {
      mounted = true;
      disposer = usable;
      report('mount', undefined);
      return true;
    }
    // 旧代迟到成功：不复活、不碰新代；只回收自己的 disposer。
    if (usable !== null) {
      try {
        await usable();
      } catch (error) {
        report('unmount', error);
      }
    }
    return false;
  }

  async function ensureMounted() {
    if (mounted) return true;
    const pending = mounting;
    // 只有同一代的在途挂载才值得等待；旧代 promise 不得影响本代。
    if (pending !== null && pending.generation === generation) {
      await pending.promise;
      return mounted;
    }
    const gen = generation;
    const entry = { generation: gen, promise: null };
    entry.promise = mountOnce(gen);
    mounting = entry;
    await entry.promise;
    // 只清理自己这一次；新代可能在等待期间替换了 mounting。
    if (mounting === entry) mounting = null;
    return mounted;
  }

  async function service() {
    if (!(await ensureMounted())) return null;
    const target = resolve(SERVICE_KEY);
    return target ?? null;
  }

  /** Resolve only after the mounted Remote contribution guarantees its namespace services. */
  async function ready() { return ensureMounted(); }

  function safeAuthorTransport(error, method, request) {
    const raw = error !== null && typeof error === 'object' ? error : {};
    const commitStatus = raw.commitStatus === 'unknown' || raw.commitStatus === 'committed'
      ? raw.commitStatus : null;
    const unknown = raw.unknown === true || commitStatus !== null;
    if (!unknown) return null;
    const code = PUBLIC_CODES.has(raw.code) ? raw.code : QUERY_ERROR_CODE.INTERNAL;
    const safe = makeAuthorError({ projectId: request?.projectId,
      operation: method === 'confirmAuthorWorkbench' ? 'confirm' : 'transport',
      error: { code, stage: raw.stage, action: raw.action, unknown: true,
        ...(commitStatus === null ? {} : { commitStatus }) } });
    return Object.freeze({ ok: false, projectId: safe.projectId, error: safe.error });
  }

  async function invoke(method, args, parse) {
    const startedAt = generation;
    const client = await service();
    // 发真实业务调用前的代际门：旧请求不得借新代服务发出无用调用。
    if (startedAt !== generation) return failure(QUERY_ERROR_CODE.HOST_UNAVAILABLE);
    if (client === null) return failure(QUERY_ERROR_CODE.HOST_UNAVAILABLE);
    // 已派发确认的事实由 controller 按原请求身份归档；普通读取仍受旧代门约束。
    const dispatchedConfirmation = method === 'confirmAuthorWorkbench' || (method === 'templateEditor' && WRITE_OPERATIONS.includes(args[0]?.operation));
    let result;
    try {
      // 准确参数个数：零参方法绝不能多传 undefined（真实 gateway client 严格校验 arity）。
      result = args.length === 0 ? await client[method]() : await client[method](...args);
    } catch (error) {
      report('invoke', error);
      if (startedAt !== generation && !dispatchedConfirmation) return failure(QUERY_ERROR_CODE.HOST_UNAVAILABLE);
      if (error?.details !== null && typeof error?.details === 'object'
        && error.details.contract === AUTHOR_ERROR_CONTRACT) {
        return Object.freeze({ ok: false, error: error.details });
      }
      const safe = safeAuthorTransport(error, method, args[0]);
      if (safe !== null) return safe;
      const code = PUBLIC_CODES.has(error?.code) ? error.code
        : typeof error?.code === 'string' && HOST_GONE_CODES.has(error.code)
        ? QUERY_ERROR_CODE.HOST_UNAVAILABLE
        : QUERY_ERROR_CODE.INTERNAL;
      const hostDiagnostic = method === 'submitTextAction'
        ? parseSubmitDiagnostic(error?.details, submitRequest(args))
        : null;
      // R2 fix (review P1): a host-availability failure without a host submit diagnostic was
      // never dispatched; it keeps the pre-existing "unavailable" surface and must not be
      // turned into a commit-unknown claim. A real transport loss (thrown, no availability
      // code) stays commit-unknown so the panel has to read before any retry.
      if (hostDiagnostic === null && code === QUERY_ERROR_CODE.HOST_UNAVAILABLE) {
        return failure(QUERY_ERROR_CODE.HOST_UNAVAILABLE);
      }
      const diagnostic = method === 'submitTextAction'
        ? hostDiagnostic ?? buildSubmitBoundaryDiagnostic('transport', submitRequest(args))
        : null;
      return failure(code, diagnostic);
    }
    if (startedAt !== generation && !dispatchedConfirmation) return failure(QUERY_ERROR_CODE.HOST_UNAVAILABLE);
    if (result === null || typeof result !== 'object') {
      return failure(QUERY_ERROR_CODE.INVALID_RESULT,
        method === 'submitTextAction' ? buildSubmitBoundaryDiagnostic('host-result', submitRequest(args)) : null);
    }
    // 先判信封，再解包：不能只靠 try/catch。
    if (result.ok === false) {
      const remoteError = result.error !== null && typeof result.error === 'object' ? result.error : null;
      if (remoteError?.details !== null && typeof remoteError?.details === 'object'
        && remoteError.details.contract === AUTHOR_ERROR_CONTRACT) {
        return Object.freeze({ ok: false, error: remoteError.details });
      }
      const safe = safeAuthorTransport(remoteError, method, args[0]);
      if (safe !== null) return safe;
      const code = remoteError?.code;
      const unavailable = code === QUERY_ERROR_CODE.HOST_UNAVAILABLE
        || (typeof code === 'string' && HOST_GONE_CODES.has(code));
      const hostDiagnostic = method === 'submitTextAction'
        ? parseSubmitDiagnostic(remoteError?.details, submitRequest(args))
        : null;
      if (hostDiagnostic === null && unavailable) {
        // A fixed availability envelope means the business submit was not dispatched (R2).
        return failure(QUERY_ERROR_CODE.HOST_UNAVAILABLE);
      }
      const diagnostic = method === 'submitTextAction'
        ? hostDiagnostic ?? buildSubmitBoundaryDiagnostic('host-result', submitRequest(args))
        : null;
      return failure(typeof code === 'string' ? code : QUERY_ERROR_CODE.INTERNAL, diagnostic);
    }
    if (result.ok !== true) {
      return failure(QUERY_ERROR_CODE.INVALID_RESULT,
        method === 'submitTextAction' ? buildSubmitBoundaryDiagnostic('host-result', submitRequest(args)) : null);
    }
    try {
      return Object.freeze({ ok: true, value: parse(result.value) });
    } catch {
      return failure(QUERY_ERROR_CODE.INVALID_RESULT,
        method === 'submitTextAction' ? buildSubmitBoundaryDiagnostic('client-result', submitRequest(args)) : null);
    }
  }
  async function invokeAuthor(method, args, parse) {
    const envelope = await invoke(method, args, (value) => value);
    if (envelope === null || typeof envelope !== 'object') return envelope;
    if (envelope.ok !== true) {
      if (envelope.error !== null && typeof envelope.error === 'object'
        && envelope.error.contract === AUTHOR_ERROR_CONTRACT) {
        try {
          const safe = parseAuthorError(envelope.error, args[0]);
          return Object.freeze({ ok: false, error: safe.error, projectId: safe.projectId });
        } catch { return failure(QUERY_ERROR_CODE.INVALID_RESULT); }
      }
      return envelope;
    }
    if (envelope.value !== null && typeof envelope.value === 'object'
      && envelope.value.contract === AUTHOR_ERROR_CONTRACT) {
      try {
        const safe = parseAuthorError(envelope.value, args[0]);
        return Object.freeze({ ok: false, error: safe.error, projectId: safe.projectId });
      } catch { return failure(QUERY_ERROR_CODE.INVALID_RESULT); }
    }
    try { return Object.freeze({ ok: true, value: parse(envelope.value) }); }
    catch { return failure(QUERY_ERROR_CODE.INVALID_RESULT); }
  }


  const api = Object.freeze({
    ready,
    cumulativeIframeHost: input => {
      let parsed;
      try { parsed = CumulativeAppInput.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('cumulativeIframeHost', [parsed], parseCumulativeAppResult);
    },
    iframeHost: input => {
      let parsed;
      try { parsed = IframeInput.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('iframeHost', [parsed], parseIframeResult);
    },
    listProjects: () => invoke('listProjects', [], (value) => parseListEnvelope(value)),
    readProject: (projectId) => invoke('readProject', [{ projectId }], (value) => parseDetailEnvelope(value, projectId)),
    /** 能力详情：独立第三条只读，与 list/detail @1 并存。 */
    readProjectAvailability: (projectId) => invoke('readProjectAvailability', [{ projectId }], (value) => parseAvailability(value, projectId)),
    /** 作者→游玩交接状态：第四条只读。 */
    readProjectHandoff: (projectId) => invoke('readProjectHandoff', [{ projectId }], (value) => parseProjectHandoff(value, projectId)),
    /** 兼容新增动作接缝：文字提交（只回提交状态，不回正文结果）。 */
    submitTextAction: (input) => invoke('submitTextAction', [input], (value) => parseTextActionResult(value, input)),
    /** 同回合正文：只读展示文本与回合身份。 */
    readTurnResult: (input) => invoke('readTurnResult', [input], (value) => parseTurnResult(value, input)),
    /** 已绑定产品会话：不依赖 project/version/checkpoint 的窄只读读取。 */
    repairBoundMemory: input => {
      let parsed;
      try { parsed = BoundMemoryRepairInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('repairBoundMemory', [parsed], value => parseBoundMemoryRepairResult(value, parsed));
    },
    readBoundSession: (input) => {
      let parsed;
      try {
        parsed = BoundSessionInputSchema.parse(input);
      } catch {
        return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID'));
      }
      return invoke('readBoundSession', [parsed], (value) => parseBoundSession(value));
    },
    /** R3-A：显式失败请求恢复（只读；原 input 由 host 封存 attempt 给出）。 */
    recoverFailedRequest: (input) => {
      let parsed;
      try { parsed = FailedRequestRecoveryInputSchema.parse(input); }
      catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('recoverFailedRequest', [parsed], (value) => parseFailedRequestRecovery(value, parsed));
    },
    /** 开实例：消费 E newPlay 的项目作用域入口。 */
    openPlay: (input) => invoke('openPlay', [input], (value) => parseOpenPlayResult(value, input)),
    closePlay: (input) => {
      let request;
      try { request = ClosePlayInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('closePlay', [request], value => parseClosePlayResult(value, request));
    },
    /**
     * CL-INT-001：兼容说明（纯数据）。
     * 参数形状不合法直接在浏览器侧拒绝，不发出请求；结果按共享合同连同回显字段二次校验。
     */
    readCompatibility: (input) => {
      const projectId = input !== null && typeof input === 'object' ? input.projectId : undefined;
      const authorRevision = input !== null && typeof input === 'object' ? input.authorRevision : undefined;
      if (typeof projectId !== 'string' || projectId === ''
        || !Number.isSafeInteger(authorRevision) || authorRevision < 0) {
        return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID'));
      }
      return invoke('readCompatibility', [{ projectId, authorRevision }], (value) => parseCompatibility(value, { projectId, authorRevision }));
    },
    /** CL-DRAFT-ACTION-INTEGRATION-1752：取回 host 侧 C03 draft.set 事件（只填草稿）。 */
    draftActions: (input) => {
      const projectId = input !== null && typeof input === 'object' ? input.projectId : undefined;
      if (typeof projectId !== 'string' || projectId === '') {
        return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID'));
      }
      return invoke('draftActions', [{ projectId }], (value) => parseDraftActions(value, { projectId }));
    },
    /** CL-IMPORT-RPC-031：来源导入（只回关联身份）。 */
    importSource: (input) => {
      const sourceId = input !== null && typeof input === 'object' ? input.sourceId : undefined;
      const requestId = input !== null && typeof input === 'object' ? input.requestId : undefined;
      if (typeof sourceId !== 'string' || sourceId === '' || typeof requestId !== 'string' || requestId === '') {
        return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID'));
      }
      return invoke('importSource', [{ sourceId, requestId }], (value) => parseImportSourceResult(value, { sourceId, requestId }));
    },
    templateEditor: input => {
      let request;
      try { request = EditorRemoteInput.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('templateEditor', [request], value => parseEditorRemoteResult(value, request));
    },
    enterAuthorWorkbench: (input) => {
      let parsed;
      try { parsed = AuthorEnterInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invokeAuthor('enterAuthorWorkbench', [parsed], (value) => parseAuthorEnterResult(value, parsed));
    },
    authorWorkbenchGetState: (input) => {
      let parsed;
      try { parsed = AuthorGetStateInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invokeAuthor('authorWorkbenchGetState', [parsed], (value) => parseAuthorStateResult(value, parsed));
    },
    proposeAuthorWorkbench: (input) => {
      let parsed;
      try { parsed = AuthorProposeInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invokeAuthor('proposeAuthorWorkbench', [parsed], (value) => parseAuthorProposalResult(value, parsed));
    },
    reviseAuthorWorkbench: (input) => {
      let parsed;
      try { parsed = AuthorReviseInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invokeAuthor('reviseAuthorWorkbench', [parsed], (value) => parseAuthorProposalResult(value, parsed));
    },
    rejectAuthorWorkbench: (input) => {
      let parsed;
      try { parsed = AuthorRejectInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invokeAuthor('rejectAuthorWorkbench', [parsed], (value) => parseAuthorStateResult(value, parsed));
    },
    confirmAuthorWorkbench: (input) => {
      let parsed;
      try { parsed = AuthorConfirmInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invokeAuthor('confirmAuthorWorkbench', [parsed], (value) => parseAuthorConfirmResult(value, parsed));
    },
    reconcileAuthorWorkbench: (input) => {
      let parsed;
      try { parsed = AuthorReconcileInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invokeAuthor('reconcileAuthorWorkbench', [parsed], (value) => parseAuthorReconcileResult(value, parsed));
    },
    closeAuthorWorkbench: (input) => {
      let parsed;
      try { parsed = AuthorCloseInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invokeAuthor('closeAuthorWorkbench', [parsed], (value) => parseAuthorCloseResult(value, parsed));
    },
    /** R9 native generation stage 1: only the limited safe prepared DTO is parsed. */
    prepareNativeGeneration: (input) => {
      let parsed;
      try { parsed = NativeGenerationInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('prepareNativeGeneration', [parsed], (value) => parseNativeGenerationPrepared(value, parsed));
    },
    /** R9 native generation stage 2: only the limited safe built DTO is parsed. */
    buildNativeGeneration: (input) => {
      let parsed;
      try { parsed = NativeGenerationInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('buildNativeGeneration', [parsed], (value) => parseNativeGenerationBuilt(value, parsed));
    },

    /** 本域 10 条 carrier RPC：输入先在浏览器侧严格解析（不合法不发请求），结果按同一 spec 再解析。 */
    carrierImportPreview: (input) => {
      let parsed;
      try { parsed = ImportPreviewInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('carrierImportPreview', [parsed], (value) => parseImportPreview(value, parsed));
    },
    carrierImportSave: (input) => {
      let parsed;
      try { parsed = ImportSaveInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('carrierImportSave', [parsed], (value) => parseImportSave(value, parsed));
    },
    // 零参：必须保持真实零参调用（client[method]() 无参数）。
    carrierWorks: () => invoke('carrierWorks', [], (value) => parseLibrary(value)),
    carrierPlayOpen: (input) => {
      let parsed;
      try { parsed = PlayOpenInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('carrierPlayOpen', [parsed], (value) => parsePlayResult(value, parsed));
    },
    carrierPlayReopen: (input) => {
      let parsed;
      try { parsed = PlayInstanceInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('carrierPlayReopen', [parsed], (value) => parsePlayResult(value, parsed));
    },
    carrierPlayClose: (input) => {
      let parsed;
      try { parsed = PlayInstanceInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('carrierPlayClose', [parsed], (value) => parsePlayResult(value, parsed));
    },
    carrierSubmit: (input) => {
      let parsed;
      try { parsed = SubmitInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('carrierSubmit', [parsed], (value) => parseSubmitResult(value, parsed));
    },
    carrierReadTurn: (input) => {
      let parsed;
      try { parsed = ReadTurnInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('carrierReadTurn', [parsed], (value) => parseCarrierTurnResult(value, parsed));
    },
    carrierSources: () => invoke('carrierSources', [], (value) => parseSources(value)),
    carrierExport: (input) => {
      let parsed;
      try { parsed = ExportInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('carrierExport', [parsed], (value) => parseExportResult(value, parsed));
    },
    /**
     * R1 P1-B：重开既有 imported 实例（host 路由到 imported adapter 的原实例 reopen）。
     * 结果复用既有 canonical `creator-panel-open-play@1` 解析；reopen 输入没有 versionId，
     * 因此只按 projectId/requestId 复核回显身份（versionId 由 host 从实例记录给出）。
     */
    carrierReopenPlay: (input) => {
      let parsed;
      try { parsed = CarrierReopenPlayInput.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('carrierReopenPlay', [parsed], (value) => parseOpenPlayResult(value, {
        projectId: parsed.projectId,
        requestId: parsed.requestId
      }));
    },
    /**
     * R1 P1-B：权威读取该 imported 实例的“最近已提交回合”。
     * 结果复用 canonical `creator-panel-turn-result@3`：ok 的 requestId 是**权威 turn requestId**
     * （不是本次 correlation requestId），absent 回 correlation requestId；因此只按
     * projectId/instanceId 复核，绝不要求回显 correlation requestId。
     */
    carrierReadLatestTurnResult: (input) => {
      let parsed;
      try { parsed = CarrierReadLatestTurnInput.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('carrierReadLatestTurnResult', [parsed], (value) => parseTurnResult(value, {
        projectId: parsed.projectId,
        instanceId: parsed.instanceId
      }));
    },
    /**
     * R1 P1-B：legacy journey controller 的只读 latest-cursor（`creator-panel-carrier-latest-turn@1`）。
     * 与 carrierReadTurn 一样严格解析输入；结果由同源合同 parseLatestTurn 二次校验。
     */
    carrierReadLatestTurn: (input) => {
      let parsed;
      try { parsed = ReadTurnInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('carrierReadLatestTurn', [parsed], (value) => parseLatestTurn(value, parsed));
    },
    /**
     * R4：同一作品多获准来源面板的逐面板 iframe 读取（每个 panel 独立 session/token/nonce/actions）。
     * 单 UI 旧合同（iframeHost read/ready）不变；本方法只做并列聚合，不替代旧路径。
     */
    carrierIframePanels: (input) => {
      let parsed;
      try { parsed = IframePanelsInputSchema.parse(input); } catch { return Promise.resolve(failure('CREATOR_PANEL_INPUT_INVALID')); }
      return invoke('carrierIframePanels', [parsed], (value) => parseIframePanels(value, parsed));
    },
    /** 撤销：回收真实挂载，旧读结果失效；已派发确认仍返回原请求事实。 */
    async resetMount() {
      generation += 1;
      mounted = false;
      // 在途挂载的 entry 保留给其自身完成时按身份清理；这里只切断本代的等待。
      mounting = null;
      const dispose = disposer;
      disposer = null;
      if (dispose !== null) {
        try {
          await dispose();
        } catch (error) {
          report('unmount', error);
        }
      }
    }
  });

  // 构造期同形检查：公开的 carrier 方法必须覆盖 shared CARRIER_RPC 的全部条目
  // （旧 10 条 + R1 追加的 carrierReadLatestTurn；缺一即构造失败）。
  for (const spec of CARRIER_RPC) {
    if (typeof api[spec.method] !== 'function') throw new TypeError(`remoteQuery: missing carrier method ${spec.method}`);
  }
  return api;
}








