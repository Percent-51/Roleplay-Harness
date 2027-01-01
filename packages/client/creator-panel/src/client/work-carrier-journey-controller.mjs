/**
 * 作品面板「导入预览 → 保存 → 保存并开始 → 关开/提交/读回合」与「作者分发」旅程控制器（本域新增）。
 *
 * 定位：纯 ESM 浏览器状态机。不 import React、不 import node:*、不碰 DOM、不读文件系统；
 * 输入只有上传字节（Uint8Array）与公开 ID，输出只有落在 state 上的固定结构。
 *
 * 三条硬约束（见 CONTRACT.md §1/§5 与 TASK.md）：
 *   1. 单飞：每个操作在途时忽略同一操作的下一次触发，绝不发第二个 RPC；state.busy 是
 *      当前仍在途的操作名（可能多个操作交错，但每个操作自身只有一个在途请求）。
 *   2. 失败只落**固定码**：state.error = {operation, code, retryable}；code 只会是本域
 *      shared 合同里声明的固定码或运输层固定码（与 query-contract QUERY_ERROR_CODE 同名同值）。
 *      宿主 raw code/message、异常文本、路径、trust 表一律不进入 state。
 *   3. 幂等边界：每次预览成功后，**首次保存**才分配保存自己的 requestId，重试沿用同一 requestId
 *      （同 requestId + 同 token 的幂等重放）；重新选文件预览会换新 requestId 并清空保存身份。
 *      提交在 unknown/运输失败后保留 requestId 且**不自动重试**，必须先 readCurrentTurn
 *      （读取确认）才能再次提交。
 *
 * 预览 token：strict 预览解析器在 status='ok' 时给出一次性内存 previewToken（non-ok 必须为 null）。
 * 控制器把它原样存进 state.preview.previewToken，且**只在 carrierImportSave 里发回宿主**；
 * 它不作为业务身份复用到任何其它 RPC，也不渲染到 DOM（组件从不读取该字段）。
 */
import {
  COVER_MEDIA_TYPE,
  EXPORT_CODES,
  EXPORT_KINDS,
  PREVIEW_CODES,
  SAVE_CODES,
  SUBMIT_CODES,
  TURN_CODES,
  MAX_CARRIER_BASE64_CHARS,
  MAX_COVER_BASE64_CHARS
} from '../shared/work-carrier-journey-contract.mjs';

/**
 * 运输层固定码：与 packages/client/creator-panel/src/shared/query-contract.mjs 的
 * QUERY_ERROR_CODE 同名同值。这里不静态 import 该模块（本文件保持单层相对依赖，方便独立
 * 单测/本地运行），但只允许这五个值穿过错误面；其它任何宿主 raw code 折叠为 INTERNAL。
 */
export const TRANSPORT_ERROR_CODES = Object.freeze({
  HOST_UNAVAILABLE: 'CREATOR_PANEL_HOST_UNAVAILABLE',
  INVALID_RESULT: 'CREATOR_PANEL_RESULT_INVALID',
  INPUT_INVALID: 'CREATOR_PANEL_INPUT_INVALID',
  REFUSED: 'CREATOR_PANEL_REFUSED',
  INTERNAL: 'CREATOR_PANEL_INTERNAL'
});

/** state.busy / state.error.operation 的固定操作名（UI 只按这张表翻译，不猜文本）。 */
export const CARRIER_OPERATIONS = Object.freeze({
  PREVIEW: 'preview',
  SAVE: 'save',
  LIBRARY: 'works',
  SOURCES: 'sources',
  PLAY: 'play',
  SUBMIT: 'submit',
  READ_TURN: 'readTurn',
  EXPORT: 'export'
});

const FIXED_ERROR_CODES = new Set([
  ...Object.values(TRANSPORT_ERROR_CODES),
  ...PREVIEW_CODES,
  ...SAVE_CODES,
  ...SUBMIT_CODES,
  ...TURN_CODES,
  ...EXPORT_CODES
]);

/** raw code → 固定码：未知/缺失一律 INTERNAL（宁可少说，不把宿主内部码透给 UI）。 */
function fixedErrorCode(rawCode) {
  if (typeof rawCode !== 'string') return TRANSPORT_ERROR_CODES.INVALID_RESULT;
  return FIXED_ERROR_CODES.has(rawCode) ? rawCode : TRANSPORT_ERROR_CODES.INTERNAL;
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** 把 Uint8Array/ArrayBuffer/其它视图转成 Uint8Array；不合法返回 null（不发 RPC）。 */
function toUint8Array(value) {
  if (value === null || value === undefined) return null;
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  const tag = Object.prototype.toString.call(value);
  if (tag === '[object ArrayBuffer]' || tag === '[object SharedArrayBuffer]') return new Uint8Array(value);
  return null;
}

/**
 * 标准 base64（带 '=' 补位、长度 %4 === 0），不依赖 btoa/File/FileReader。
 * 30MiB 输入也能在浏览器主线程完成；分块拼接避免超长字符串的重复拷贝。
 */
export function encodeBase64(bytes) {
  const view = toUint8Array(bytes);
  if (view === null) return null;
  const length = view.length;
  const chunks = [];
  let chunk = '';
  for (let index = 0; index < length; index += 3) {
    const first = view[index];
    const hasSecond = index + 1 < length;
    const hasThird = index + 2 < length;
    const second = hasSecond ? view[index + 1] : 0;
    const third = hasThird ? view[index + 2] : 0;
    chunk += BASE64_ALPHABET[first >> 2]
      + BASE64_ALPHABET[((first & 3) << 4) | (second >> 4)]
      + (hasSecond ? BASE64_ALPHABET[((second & 15) << 2) | (third >> 6)] : '=')
      + (hasThird ? BASE64_ALPHABET[third & 63] : '=');
    if (chunk.length >= 65536) {
      chunks.push(chunk);
      chunk = '';
    }
  }
  if (chunk !== '') chunks.push(chunk);
  return chunks.join('');
}

function defaultNewRequestId() {
  const crypto = globalThis.crypto;
  if (crypto !== undefined && crypto !== null && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `carrier-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/* ------------------------------- state 构造 ------------------------------- */

function previewShell(status, patch = {}) {
  return Object.freeze({
    status,
    previewToken: null,
    work: null,
    template: null,
    carrier: null,
    cover: null,
    missing: Object.freeze([]),
    saveAllowed: false,
    startAllowed: false,
    code: null,
    ...patch
  });
}

function saveShell(status, patch = {}) {
  return Object.freeze({
    status,
    projectId: null,
    versionId: null,
    versionStatus: null,
    missing: Object.freeze([]),
    startAllowed: false,
    code: null,
    ...patch
  });
}

function turnShell(status, patch = {}) {
  // R1：turn 现在携带权威回合身份（latest/读取确认都采用宿主给出的 requestId，绝不猜）。
  return Object.freeze({ status, requestId: null, text: null, displayText: null, code: null, ...patch });
}

function submitShell(status, patch = {}) {
  return Object.freeze({ status, turnId: null, version: null, code: null, ...patch });
}

/**
 * R1 下载闭环：导出成功 ≠ 下载发起。status:
 *   idle=没有尝试; pending=正在调下载 helper; started=helper 已接受（只声明“下载已发起”）;
 *   failed=缺 API/helper 抛出/返回失败（公开码 DOWNLOAD_FAILED）。
 * attemptId 用于丢弃迟到的旧尝试；lastExport 保留同一份导出字节供同字节重试。
 */
function downloadShell(status, patch = {}) {
  return Object.freeze({ status, code: null, kind: null, attemptId: null, ...patch });
}

function playShell(status, patch = {}) {
  return Object.freeze({
    status,
    action: null,
    instanceId: null,
    versionId: null,
    projectId: null,
    version: null,
    turn: turnShell('idle'),
    submit: submitShell('idle'),
    requestId: null,
    code: null,
    ...patch
  });
}

function distributionShell(patch = {}) {
  return Object.freeze({
    sourceId: null,
    versionId: null,
    coverFileName: null,
    coverMediaType: COVER_MEDIA_TYPE,
    coverBase64: null,
    coverSource: 'none',
    exportStatus: 'idle',
    exportCode: null,
    lastExport: null,
    download: downloadShell('idle'),
    error: null,
    ...patch
  });
}

function initialState(connected) {
  return Object.freeze({
    status: 'idle',
    busy: null,
    connected,
    error: null,
    preview: null,
    save: null,
    library: Object.freeze({ status: 'idle', works: Object.freeze([]), code: null }),
    sources: Object.freeze({ status: 'idle', items: Object.freeze([]), code: null }),
    distribution: distributionShell(),
    play: null
  });
}

function localFailure(code) {
  return Object.freeze({ ok: false, error: Object.freeze({ code: fixedErrorCode(code) }) });
}

/* ------------------------------- 控制器 ------------------------------- */

/**
 * @param {object} [options]
 * @param {object|null} [options.journey] 十个远端钩子；每个返回 REMOTE ENVELOPE。
 * @param {() => string} [options.newRequestId] 测试可注入的 requestId 生成器。
 */
export function createCarrierJourneyController(options = {}) {
  const journey = options !== null && typeof options === 'object'
    && options.journey !== null && typeof options.journey === 'object' ? options.journey : null;
  const newRequestId = typeof options?.newRequestId === 'function' ? options.newRequestId : defaultNewRequestId;

  let state = initialState(journey !== null);
  let connected = journey !== null;
  let disposed = false;
  const listeners = new Set();
  /** 在途操作名（按启动顺序）；同操作单飞，busy 取最后一个仍在途的。 */
  const inflight = [];

  // 预览/保存会话身份：saveRequestId 在首次保存时分配，重试沿用（幂等重放边界）；新预览清空它。
  // previewToken 只活在 state.preview.previewToken 上（不额外持有副本，也不当业务身份复用）。
  let saveRequestId = null;
  // 提交身份：同 requestId + 同原文才允许重放；unknown/运输失败后保留，成功/拒绝后清空。
  let submitRequestId = null;
  let submitTextSeen = null;
  let submitUnresolved = false;
  /** 已提交/可能已提交回合的 requestId：读取确认必须用它，不能新造。 */
  let turnRequestId = null;

  function busyOperation() {
    return inflight.length === 0 ? null : inflight[inflight.length - 1];
  }

  function publish(next) {
    if (disposed) return;
    state = next;
    for (const listener of Array.from(listeners)) {
      try {
        listener(state);
      } catch {
        // 订阅方异常不得改变控制器事实，也不阻止其它订阅方。
      }
    }
  }

  function update(patch) {
    publish(Object.freeze({ ...state, ...patch, busy: busyOperation(), connected }));
  }

  function beginOperation(operation) {
    inflight.push(operation);
  }

  function endOperation(operation) {
    const index = inflight.lastIndexOf(operation);
    if (index !== -1) inflight.splice(index, 1);
  }

  function isBusy(operation) {
    return inflight.includes(operation);
  }

  function isRetryableTransport(code) {
    return code === TRANSPORT_ERROR_CODES.HOST_UNAVAILABLE
      || code === TRANSPORT_ERROR_CODES.INVALID_RESULT
      || code === TRANSPORT_ERROR_CODES.INTERNAL
      || code === TRANSPORT_ERROR_CODES.INPUT_INVALID
      || code === TRANSPORT_ERROR_CODES.REFUSED;
  }

  /** 钩子是否可调用；缺方法等价“宿主未提供能力”，不发假请求。 */
  function hook(name) {
    if (journey === null) return null;
    const fn = journey[name];
    return typeof fn === 'function' ? fn : null;
  }

  /**
   * 调一次远端钩子，把结果折成内部 {ok,value} / {ok:false,error:{code}}。
   * 抛出的异常不保留文本，只按固定 INTERNAL 记录（并视为可能未发生）。
   */
  async function callJourney(name, input, zeroArg = false) {
    const fn = hook(name);
    if (fn === null) {
      connected = false;
      return localFailure(TRANSPORT_ERROR_CODES.HOST_UNAVAILABLE);
    }
    let envelope;
    try {
      envelope = zeroArg ? await fn() : await fn(input);
    } catch {
      return localFailure(TRANSPORT_ERROR_CODES.INTERNAL);
    }
    if (envelope === null || typeof envelope !== 'object') {
      return localFailure(TRANSPORT_ERROR_CODES.INVALID_RESULT);
    }
    if (envelope.ok === true) {
      connected = true;
      return Object.freeze({ ok: true, value: envelope.value });
    }
    const rawCode = envelope.error !== null && typeof envelope.error === 'object' ? envelope.error.code : undefined;
    const code = fixedErrorCode(rawCode);
    if (code === TRANSPORT_ERROR_CODES.HOST_UNAVAILABLE) connected = false;
    return localFailure(code);
  }

  function requireString(value) {
    return typeof value === 'string' && value !== '' ? value : null;
  }

  /* --------------------------- 预览 / 保存 --------------------------- */

  async function previewFile(input) {
    const operation = CARRIER_OPERATIONS.PREVIEW;
    if (disposed || isBusy(operation)) return getState();
    const source = input !== null && typeof input === 'object' ? input : {};
    const fileName = requireString(source.fileName);
    const bytes = toUint8Array(source.bytes);
    if (fileName === null || bytes === null || bytes.length === 0) {
      update({
        status: 'error',
        error: Object.freeze({ operation, code: TRANSPORT_ERROR_CODES.INPUT_INVALID, retryable: false }),
        preview: previewShell('invalid', { code: PREVIEW_CODES[1] }),
        save: null
      });
      return getState();
    }
    beginOperation(operation);
    // 新预览 = 新预览 requestId；旧保存/提交身份全部作废（保存 requestId 留到首次保存再分配）。
    const previewRequestId = String(newRequestId());
    saveRequestId = null;
    submitRequestId = null;
    submitTextSeen = null;
    submitUnresolved = false;
    update({ error: null, preview: previewShell('reading'), save: null });
    const bytesBase64 = encodeBase64(bytes);
    if (typeof bytesBase64 !== 'string' || bytesBase64 === '') {
      endOperation(operation);
      update({
        status: 'error',
        error: Object.freeze({ operation, code: TRANSPORT_ERROR_CODES.INPUT_INVALID, retryable: false }),
        preview: previewShell('invalid', { code: PREVIEW_CODES[1] }),
        save: null
      });
      return getState();
    }
    if (bytesBase64.length > MAX_CARRIER_BASE64_CHARS) {
      endOperation(operation);
      saveRequestId = null;
      update({
        status: 'error',
        error: Object.freeze({ operation, code: TRANSPORT_ERROR_CODES.INPUT_INVALID, retryable: false }),
        preview: previewShell('error', { code: TRANSPORT_ERROR_CODES.INPUT_INVALID }),
        save: null
      });
      return getState();
    }
    const result = await callJourney('importPreview', {
      requestId: previewRequestId,
      fileName,
      bytesBase64
    });
    endOperation(operation);
    if (result.ok !== true) {
      saveRequestId = null;
      const code = result.error.code;
      update({
        status: 'error',
        error: Object.freeze({ operation, code, retryable: isRetryableTransport(code) }),
        preview: previewShell('error', { code }),
        save: null
      });
      return getState();
    }
    const value = result.value;
    if (value === null || typeof value !== 'object') {
      saveRequestId = null;
      update({
        status: 'error',
        error: Object.freeze({ operation, code: TRANSPORT_ERROR_CODES.INVALID_RESULT, retryable: true }),
        preview: previewShell('error', { code: TRANSPORT_ERROR_CODES.INVALID_RESULT }),
        save: null
      });
      return getState();
    }
    if (value.status === 'ok') {
      // 一次性内存 token 只进 state.preview 且只用于 carrierImportSave（见文件头）。
      const token = typeof value.previewToken === 'string' && value.previewToken !== '' ? value.previewToken : null;
      if (token === null) {
        saveRequestId = null;
        update({
          status: 'error',
          error: Object.freeze({ operation, code: TRANSPORT_ERROR_CODES.INVALID_RESULT, retryable: true }),
          preview: previewShell('error', { code: TRANSPORT_ERROR_CODES.INVALID_RESULT }),
          save: null
        });
        return getState();
      }
      update({
        status: 'ready',
        error: null,
        preview: Object.freeze({
          status: 'ok',
          previewToken: token,
          work: value.work,
          template: value.template,
          carrier: value.carrier,
          cover: value.cover,
          missing: value.missing,
          saveAllowed: value.saveAllowed === true,
          startAllowed: value.startAllowed === true,
          code: null
        }),
        save: null
      });
      return getState();
    }
    // plain-image / invalid：不创建任何记录，固定码原样给出。
    saveRequestId = null;
    const code = fixedErrorCode(value.code);
    update({
      status: 'error',
      error: Object.freeze({ operation, code, retryable: false }),
      preview: previewShell(value.status, { code }),
      save: null
    });
    return getState();
  }

  /** 保存当前预览；返回内部结果 {ok, projectId?, versionId?, startAllowed?, retryable?}。 */
  async function performSave() {
    const operation = CARRIER_OPERATIONS.SAVE;
    if (disposed || isBusy(operation)) return Object.freeze({ ok: false, skipped: true });
    const preview = state.preview;
    if (preview === null || preview.status !== 'ok' || preview.saveAllowed !== true) {
      return Object.freeze({ ok: false, skipped: true });
    }
    // 合同要求 ok 预览必须带一次性 previewToken；缺失视为无效结果，不发出保存。
    const previewToken = typeof preview.previewToken === 'string' && preview.previewToken !== ''
      ? preview.previewToken : null;
    if (previewToken === null) {
      update({
        status: 'error',
        error: Object.freeze({ operation, code: TRANSPORT_ERROR_CODES.INVALID_RESULT, retryable: false }),
        save: saveShell('error', { code: TRANSPORT_ERROR_CODES.INVALID_RESULT })
      });
      return Object.freeze({ ok: false, retryable: false });
    }
    beginOperation(operation);
    // 首次保存分配保存 requestId；重试沿用同一 requestId（同 token 幂等重放）。
    if (saveRequestId === null) saveRequestId = String(newRequestId());
    const requestId = saveRequestId;
    update({ error: null, save: saveShell('saving') });
    const result = await callJourney('importSave', { requestId, previewToken });
    endOperation(operation);
    if (result.ok !== true) {
      const code = result.error.code;
      const retryable = isRetryableTransport(code);
      update({
        status: 'error',
        error: Object.freeze({ operation, code, retryable }),
        save: saveShell('error', { code })
      });
      return Object.freeze({ ok: false, retryable });
    }
    const value = result.value;
    if (value !== null && typeof value === 'object' && value.status === 'saved') {
      update({
        status: 'ready',
        error: null,
        save: Object.freeze({
          status: 'saved',
          projectId: value.projectId,
          versionId: value.versionId,
          versionStatus: value.versionStatus,
          missing: value.missing,
          startAllowed: value.startAllowed === true,
          code: null
        })
      });
      // 保存后作品库必须反映新版本；库读取失败只标 stale，不伪造成功。
      void refreshLibrary();
      return Object.freeze({
        ok: true,
        projectId: value.projectId,
        versionId: value.versionId,
        startAllowed: value.startAllowed === true
      });
    }
    const status = value !== null && typeof value === 'object' ? value.status : 'error';
    const code = fixedErrorCode(value !== null && typeof value === 'object' ? value.code : undefined);
    // expired / refused 可用同一 requestId 重试（幂等）；conflict 必须重新预览。
    const retryable = status === 'expired' || status === 'refused';
    update({
      status: 'error',
      error: Object.freeze({ operation, code, retryable }),
      save: saveShell(status, { code })
    });
    return Object.freeze({ ok: false, retryable });
  }

  async function saveImport() {
    await performSave();
    return getState();
  }

  async function saveAndStart() {
    const operation = CARRIER_OPERATIONS.SAVE;
    if (disposed || isBusy(operation) || isBusy(CARRIER_OPERATIONS.PLAY)) return getState();
    const preview = state.preview;
    if (preview === null || preview.status !== 'ok' || preview.startAllowed !== true) return getState();
    const saved = await performSave();
    if (saved.ok !== true || saved.startAllowed !== true) return getState();
    return openNewGame({ projectId: saved.projectId, versionId: saved.versionId });
  }

  function clearPreview() {
    if (disposed) return getState();
    saveRequestId = null;
    update({ preview: null, save: null });
    return getState();
  }

  /* --------------------------- 作品库 / 来源 --------------------------- */

  async function refreshLibrary() {
    const operation = CARRIER_OPERATIONS.LIBRARY;
    if (disposed || isBusy(operation)) return getState();
    beginOperation(operation);
    const previous = state.library;
    update({ library: Object.freeze({ status: 'loading', works: previous.works, code: null }) });
    const result = await callJourney('works', undefined, true);
    endOperation(operation);
    if (result.ok !== true) {
      const code = result.error.code;
      const hasWorks = state.library.works.length > 0;
      update({
        status: 'error',
        error: Object.freeze({ operation, code, retryable: true }),
        library: Object.freeze({ status: hasWorks ? 'stale' : 'error', works: state.library.works, code })
      });
      return getState();
    }
    const value = result.value;
    const works = value !== null && typeof value === 'object' && Array.isArray(value.works)
      ? Object.freeze(value.works.slice()) : null;
    if (works === null) {
      update({
        status: 'error',
        error: Object.freeze({ operation, code: TRANSPORT_ERROR_CODES.INVALID_RESULT, retryable: true }),
        library: Object.freeze({ status: 'stale', works: state.library.works, code: TRANSPORT_ERROR_CODES.INVALID_RESULT })
      });
      return getState();
    }
    update({ status: 'ready', error: null, library: Object.freeze({ status: 'ready', works, code: null }) });
    return getState();
  }

  async function refreshSources() {
    const operation = CARRIER_OPERATIONS.SOURCES;
    if (disposed || isBusy(operation)) return getState();
    beginOperation(operation);
    const previous = state.sources;
    update({ sources: Object.freeze({ status: 'loading', items: previous.items, code: null }) });
    const result = await callJourney('sources', undefined, true);
    endOperation(operation);
    if (result.ok !== true) {
      const code = result.error.code;
      const hasItems = state.sources.items.length > 0;
      update({
        status: 'error',
        error: Object.freeze({ operation, code, retryable: true }),
        sources: Object.freeze({ status: hasItems ? 'stale' : 'error', items: state.sources.items, code })
      });
      return getState();
    }
    const value = result.value;
    const items = value !== null && typeof value === 'object' && Array.isArray(value.sources)
      ? Object.freeze(value.sources.slice()) : null;
    if (items === null) {
      update({
        status: 'error',
        error: Object.freeze({ operation, code: TRANSPORT_ERROR_CODES.INVALID_RESULT, retryable: true }),
        sources: Object.freeze({ status: 'stale', items: state.sources.items, code: TRANSPORT_ERROR_CODES.INVALID_RESULT })
      });
      return getState();
    }
    update({ status: 'ready', error: null, sources: Object.freeze({ status: 'ready', items, code: null }) });
    return getState();
  }

  /* --------------------------- 实例：开 / 关 / 重开 --------------------------- */

  async function runPlayAction(action, openingStatus, requestInput, invoke) {
    const operation = CARRIER_OPERATIONS.PLAY;
    if (disposed || isBusy(operation)) return getState();
    beginOperation(operation);
    const requestId = String(newRequestId());
    const previous = state.play ?? playShell('idle');
    update({
      error: null,
      play: Object.freeze({
        ...previous,
        status: openingStatus,
        action,
        requestId,
        code: null,
        ...requestInput
      })
    });
    const result = await invoke(requestId);
    endOperation(operation);
    if (result.ok !== true) {
      const code = result.error.code;
      update({
        status: 'error',
        error: Object.freeze({ operation, code, retryable: true }),
        play: Object.freeze({ ...state.play, status: 'error', code })
      });
      return getState();
    }
    const value = result.value;
    if (value === null || typeof value !== 'object') {
      update({
        status: 'error',
        error: Object.freeze({ operation, code: TRANSPORT_ERROR_CODES.INVALID_RESULT, retryable: true }),
        play: Object.freeze({ ...state.play, status: 'error', code: TRANSPORT_ERROR_CODES.INVALID_RESULT })
      });
      return getState();
    }
    if (value.status !== 'ok') {
      const code = fixedErrorCode(value.code);
      update({
        status: 'error',
        error: Object.freeze({ operation, code, retryable: true }),
        play: Object.freeze({ ...state.play, status: 'error', code })
      });
      return getState();
    }
    submitRequestId = null;
    submitTextSeen = null;
    submitUnresolved = false;
    // 开/重开/关闭是新实例生命周期：旧实例的回合身份不得跨实例读取。
    turnRequestId = null;
    const closed = action === 'close';
    update({
      status: 'ready',
      error: null,
      play: Object.freeze({
        ...state.play,
        status: closed ? 'closed' : 'open',
        code: null,
        instanceId: value.instanceId ?? state.play.instanceId,
        version: value.version ?? state.play.version,
        projectId: value.projectId ?? state.play.projectId,
        versionId: value.versionId ?? state.play.versionId,
        turn: turnShell('idle'),
        submit: submitShell('idle')
      })
    });
    return getState();
  }

  async function openNewGame(input) {
    const source = input !== null && typeof input === 'object' ? input : {};
    const projectId = requireString(source.projectId);
    const versionId = requireString(source.versionId);
    if (projectId === null || versionId === null) {
      update({
        status: 'error',
        error: Object.freeze({
          operation: CARRIER_OPERATIONS.PLAY,
          code: TRANSPORT_ERROR_CODES.INPUT_INVALID,
          retryable: false
        })
      });
      return getState();
    }
    return runPlayAction('open', 'opening', { projectId, versionId, instanceId: null, version: null },
      (requestId) => callJourney('playOpen', { requestId, projectId, versionId }));
  }

  async function reopenInstance(input) {
    const source = input !== null && typeof input === 'object' ? input : {};
    const instanceId = requireString(source.instanceId);
    if (instanceId === null) {
      update({
        status: 'error',
        error: Object.freeze({
          operation: CARRIER_OPERATIONS.PLAY,
          code: TRANSPORT_ERROR_CODES.INPUT_INVALID,
          retryable: false
        })
      });
      return getState();
    }
    return runPlayAction('reopen', 'opening', { instanceId },
      (requestId) => callJourney('playReopen', { requestId, instanceId }));
  }

  async function closePlay() {
    const play = state.play;
    if (play === null || play.instanceId === null) return getState();
    if (play.status !== 'open' && play.status !== 'error') return getState();
    const instanceId = play.instanceId;
    return runPlayAction('close', 'closing', {},
      (requestId) => callJourney('playClose', { requestId, instanceId }));
  }

  /* --------------------------- 提交 / 读回合 --------------------------- */

  async function submitText(text) {
    const operation = CARRIER_OPERATIONS.SUBMIT;
    if (disposed || isBusy(operation)) return getState();
    const play = state.play;
    if (play === null || play.instanceId === null || play.status !== 'open') return getState();
    // unknown/运输失败后必须先用读取确认结束"未确定"，绝不自动重试。
    if (submitUnresolved) return getState();
    if (typeof text !== 'string' || text.trim() === '') return getState();
    beginOperation(operation);
    // 同 requestId + 同原文才是原合同允许的零新调用重放；原文变化必须换新 requestId。
    const replay = submitRequestId !== null && submitTextSeen === text;
    const requestId = replay ? submitRequestId : String(newRequestId());
    submitRequestId = requestId;
    submitTextSeen = text;
    update({ error: null, play: Object.freeze({ ...play, submit: submitShell('busy') }) });
    const result = await callJourney('submit', { requestId, instanceId: play.instanceId, text });
    endOperation(operation);
    if (result.ok !== true) {
      // 运输失败可能已提交：保守记为“未确定”，保留 requestId，等待读取确认。
      turnRequestId = requestId;
      submitUnresolved = true;
      const code = result.error.code;
      update({
        status: 'error',
        error: Object.freeze({ operation, code, retryable: false }),
        play: Object.freeze({ ...state.play, submit: submitShell('unknown', { code: SUBMIT_CODES[0] }) })
      });
      return getState();
    }
    const value = result.value;
    if (value === null || typeof value !== 'object') {
      submitUnresolved = true;
      update({
        status: 'error',
        error: Object.freeze({ operation, code: TRANSPORT_ERROR_CODES.INVALID_RESULT, retryable: false }),
        play: Object.freeze({ ...state.play, submit: submitShell('unknown', { code: SUBMIT_CODES[0] }) })
      });
      return getState();
    }
    if (value.status === 'ok') {
      turnRequestId = requestId;
      submitRequestId = null;
      submitTextSeen = null;
      submitUnresolved = false;
      update({
        status: 'ready',
        error: null,
        play: Object.freeze({
          ...state.play,
          version: value.version ?? state.play.version,
          submit: submitShell('ok', { turnId: value.turnId, version: value.version })
        })
      });
      return getState();
    }
    if (value.status === 'unknown') {
      turnRequestId = requestId;
      submitUnresolved = true;
      update({
        status: 'error',
        error: Object.freeze({ operation, code: fixedErrorCode(value.code), retryable: false }),
        play: Object.freeze({ ...state.play, submit: submitShell('unknown', { code: fixedErrorCode(value.code) }) })
      });
      return getState();
    }
    // refused：宿主明确没有提交；清掉提交身份，下次是新请求。
    turnRequestId = null;
    submitRequestId = null;
    submitTextSeen = null;
    submitUnresolved = false;
    update({
      status: 'error',
      error: Object.freeze({ operation, code: fixedErrorCode(value.code), retryable: true }),
      play: Object.freeze({ ...state.play, submit: submitShell('refused', { code: fixedErrorCode(value.code) }) })
    });
    return getState();
  }

  async function readCurrentTurn() {
    const operation = CARRIER_OPERATIONS.READ_TURN;
    if (disposed || isBusy(operation)) return getState();
    const play = state.play;
    if (play === null || play.instanceId === null || play.status !== 'open') return getState();
    if (turnRequestId === null) {
      // P1-B：重开/页面重建后没有精确的已提交 requestId。走宿主只读 latest-cursor
      // （`creator-panel-carrier-latest-turn@1`），由权威存档给出准确 requestId/turnId；
      // 绝不猜、绝不随机造一个 requestId 当作“目标回合”去读。
      if (hook('readLatestTurn') === null) return getState();
      beginOperation(operation);
      update({ error: null, play: Object.freeze({ ...play, turn: turnShell('reading') }) });
      const latest = await callJourney('readLatestTurn', {
        requestId: String(newRequestId()),
        instanceId: play.instanceId
      });
      endOperation(operation);
      if (latest.ok !== true) {
        update({
          status: 'error',
          error: Object.freeze({ operation, code: latest.error.code, retryable: true }),
          play: Object.freeze({ ...state.play, turn: turnShell('unavailable', { code: TURN_CODES[1] }) })
        });
        return getState();
      }
      const value = latest.value;
      if (value === null || typeof value !== 'object') {
        update({
          status: 'error',
          error: Object.freeze({ operation, code: TRANSPORT_ERROR_CODES.INVALID_RESULT, retryable: true }),
          play: Object.freeze({ ...state.play, turn: turnShell('unavailable', { code: TURN_CODES[1] }) })
        });
        return getState();
      }
      if (value.status === 'ok') {
        // 采用权威 turnRequestId 作为后续“读取确认”的身份；正文直接来自 latest DTO。
        turnRequestId = requireString(value.turnRequestId);
        submitRequestId = turnRequestId;
        submitTextSeen = null;
        submitUnresolved = false;
        update({
          status: 'ready',
          error: null,
          play: Object.freeze({
            ...state.play,
            version: value.version ?? state.play.version,
            turn: turnShell('ok', {
              requestId: turnRequestId,
              text: value.text,
              displayText: value.displayText
            }),
            // P1-A：读回已提交正文后解锁输入（旧 request 已结束；新提交用新 request）。
            submit: submitShell('ok', { turnId: value.turnId, version: value.version })
          })
        });
        return getState();
      }
      if (value.status === 'empty') {
        // 权威结论：该实例还没有已完成回合。允许新提交（新 request）。
        turnRequestId = null;
        submitRequestId = null;
        submitTextSeen = null;
        submitUnresolved = false;
        update({
          status: 'ready',
          error: null,
          play: Object.freeze({
            ...state.play,
            turn: turnShell('empty', { requestId, code: fixedErrorCode(value.code) }),
            submit: submitShell('idle')
          })
        });
        return getState();
      }
      // unavailable：读失败不是 absent；保持锁定（不提供盲重试）。
      update({
        status: 'error',
        error: Object.freeze({ operation, code: fixedErrorCode(value.code), retryable: true }),
        play: Object.freeze({ ...state.play, turn: turnShell('unavailable', { code: TURN_CODES[1] }) })
      });
      return getState();
    }
    beginOperation(operation);
    const requestId = turnRequestId;
    update({ error: null, play: Object.freeze({ ...play, turn: turnShell('reading') }) });
    const result = await callJourney('readTurn', { requestId, instanceId: play.instanceId });
    endOperation(operation);
    if (result.ok !== true) {
      const code = result.error.code;
      update({
        status: 'error',
        error: Object.freeze({ operation, code, retryable: true }),
        // P1-A：读取失败/unknown 时继续锁定，绝不把 submit 改成 ok/absent。
        play: Object.freeze({ ...state.play, turn: turnShell('unavailable', { code: TURN_CODES[1] }) })
      });
      return getState();
    }
    const value = result.value;
    if (value === null || typeof value !== 'object') {
      update({
        status: 'error',
        error: Object.freeze({ operation, code: TRANSPORT_ERROR_CODES.INVALID_RESULT, retryable: true }),
        play: Object.freeze({ ...state.play, turn: turnShell('unavailable', { code: TURN_CODES[1] }) })
      });
      return getState();
    }
    if (value.status === 'ok') {
      // P1-A：读取确认完成。正文可见 + 结束“未确定”（submit=ok 使用户可继续新提交）；
      // 同 request 的“重发”不再需要，因为该请求已有已提交回合。
      submitUnresolved = false;
      submitRequestId = null;
      submitTextSeen = null;
      update({
        status: 'ready',
        error: null,
        play: Object.freeze({
          ...state.play,
          version: value.version ?? state.play.version,
          turn: turnShell('ok', {
            requestId: typeof value.requestId === 'string' ? value.requestId : requestId,
            text: value.text,
            displayText: value.displayText
          }),
          submit: submitShell('ok', { turnId: value.turnId, version: value.version })
        })
      });
      return getState();
    }
    if (value.status === 'empty') {
      // 权威未提交：释放“未确定”为 idle，允许用原 requestId 原样重试（submitText 的 replay 规则）。
      submitUnresolved = false;
      update({
        status: 'ready',
        error: null,
        play: Object.freeze({
          ...state.play,
          turn: turnShell('empty', { code: fixedErrorCode(value.code) }),
          submit: submitShell('idle')
        })
      });
      return getState();
    }
    const code = fixedErrorCode(value.code);
    update({
      status: 'error',
      error: Object.freeze({ operation, code, retryable: true }),
      play: Object.freeze({ ...state.play, turn: turnShell('unavailable', { code }) })
    });
    return getState();
  }

  /* --------------------------- 分发：来源 / 版本 / 封面 / 导出 --------------------------- */

  function findVersion(versionId) {
    for (const work of state.library.works) {
      for (const version of work.versions) {
        if (version.versionId === versionId) return { work, version };
      }
    }
    return null;
  }

  function selectSource(sourceId) {
    if (disposed) return getState();
    const wanted = requireString(sourceId);
    if (wanted === null) return getState();
    // 只接受 carrierSources 实际列出的公开 sourceId（不猜目录/路径）。
    if (!state.sources.items.some((item) => item.sourceId === wanted)) return getState();
    const previous = state.distribution;
    const keepFileCover = previous.coverSource === 'file';
    update({
      distribution: distributionShell({
        sourceId: wanted,
        versionId: null,
        coverFileName: keepFileCover ? previous.coverFileName : null,
        coverBase64: keepFileCover ? previous.coverBase64 : null,
        coverSource: keepFileCover ? 'file' : 'none',
        lastExport: previous.lastExport
      })
    });
    return getState();
  }

  function selectVersion(versionId) {
    if (disposed) return getState();
    const wanted = requireString(versionId);
    if (wanted === null) return getState();
    const match = findVersion(wanted);
    if (match === null) return getState();
    const previous = state.distribution;
    const keepFileCover = previous.coverSource === 'file';
    const versionCover = match.version.cover;
    const reuseVersionCover = !keepFileCover && versionCover !== null;
    update({
      distribution: distributionShell({
        sourceId: null,
        versionId: wanted,
        coverFileName: keepFileCover ? previous.coverFileName : null,
        coverBase64: keepFileCover
          ? previous.coverBase64
          : (reuseVersionCover ? versionCover.base64 : null),
        coverSource: keepFileCover ? 'file' : (reuseVersionCover ? 'version' : 'none'),
        lastExport: previous.lastExport
      })
    });
    return getState();
  }

  function setCoverFile(input) {
    if (disposed) return getState();
    const source = input !== null && typeof input === 'object' ? input : {};
    const fileName = requireString(source.fileName) ?? 'cover.png';
    const bytes = toUint8Array(source.bytes);
    const previous = state.distribution;
    if (bytes === null || bytes.length === 0) {
      const code = EXPORT_CODES[1];
      update({
        status: 'error',
        error: Object.freeze({ operation: CARRIER_OPERATIONS.EXPORT, code, retryable: false }),
        distribution: Object.freeze({ ...previous, exportStatus: 'idle', exportCode: null, error: Object.freeze({ operation: CARRIER_OPERATIONS.EXPORT, code }) })
      });
      return getState();
    }
    const base64 = encodeBase64(bytes);
    if (typeof base64 !== 'string' || base64.length > MAX_COVER_BASE64_CHARS) {
      const code = EXPORT_CODES[1];
      update({
        status: 'error',
        error: Object.freeze({ operation: CARRIER_OPERATIONS.EXPORT, code, retryable: false }),
        distribution: Object.freeze({ ...previous, exportStatus: 'idle', exportCode: null, error: Object.freeze({ operation: CARRIER_OPERATIONS.EXPORT, code }) })
      });
      return getState();
    }
    update({
      distribution: Object.freeze({
        ...previous,
        coverFileName: fileName,
        coverMediaType: COVER_MEDIA_TYPE,
        coverBase64: base64,
        coverSource: 'file',
        exportStatus: 'idle',
        exportCode: null,
        error: null
      })
    });
    return getState();
  }

  async function exportAs(kind) {
    const operation = CARRIER_OPERATIONS.EXPORT;
    if (disposed || isBusy(operation)) return getState();
    if (!EXPORT_KINDS.includes(kind)) {
      update({
        status: 'error',
        error: Object.freeze({ operation, code: TRANSPORT_ERROR_CODES.INPUT_INVALID, retryable: false })
      });
      return getState();
    }
    const previous = state.distribution;
    const hasSource = previous.sourceId !== null;
    const hasVersion = previous.versionId !== null;
    if (hasSource === hasVersion) {
      // 导出必须恰好一个公开目标；本地拒绝，不发假请求。
      const code = EXPORT_CODES[0];
      update({
        status: 'error',
        error: Object.freeze({ operation, code, retryable: false }),
        distribution: Object.freeze({
          ...previous,
          exportStatus: 'idle',
          exportCode: null,
          error: Object.freeze({ operation, code })
        })
      });
      return getState();
    }
    beginOperation(operation);
    const requestId = String(newRequestId());
    update({
      error: null,
      distribution: Object.freeze({
        ...previous,
        exportStatus: 'busy',
        exportCode: null,
        error: null,
        // 新导出：清掉上一次的下载尝试（旧字节不再对应本案）。
        download: downloadShell('idle', { kind })
      })
    });
    const result = await callJourney('exportWork', {
      requestId,
      kind,
      sourceId: previous.sourceId,
      versionId: previous.versionId,
      coverBase64: previous.coverBase64
    });
    endOperation(operation);
    if (result.ok !== true) {
      const code = result.error.code;
      update({
        status: 'error',
        error: Object.freeze({ operation, code, retryable: true }),
        distribution: Object.freeze({
          ...state.distribution,
          exportStatus: 'error',
          exportCode: code,
          error: Object.freeze({ operation, code })
        })
      });
      return getState();
    }
    const value = result.value;
    if (value !== null && typeof value === 'object' && value.status === 'ok') {
      update({
        status: 'ready',
        error: null,
        distribution: Object.freeze({
          ...state.distribution,
          exportStatus: 'ok',
          exportCode: null,
          lastExport: Object.freeze({
            fileName: value.fileName,
            mediaType: value.mediaType,
            base64: value.base64,
            bytes: value.bytes,
            kind
          }),
          // 导出成功只把下载状态复位；是否真正“发起下载”由 Section 调 helper 后回写。
          download: downloadShell('idle', { kind }),
          error: null
        })
      });
      return getState();
    }
    const code = fixedErrorCode(value !== null && typeof value === 'object' ? value.code : undefined);
    update({
      status: 'error',
      error: Object.freeze({ operation, code, retryable: false }),
      distribution: Object.freeze({
        ...state.distribution,
        exportStatus: 'refused',
        exportCode: code,
        download: downloadShell('idle', { kind }),
        error: Object.freeze({ operation, code })
      })
    });
    return getState();
  }

  /* --------------------------- 下载：发起 / 成功回写 / 失败 / 同字节重试 --------------------------- */

  /**
   * 导出成功后的下载接入点（Section 在 export ok 后调用）。
   * 只返回同一份 lastExport 字节 + 一次性 attemptId；不重新导出、不调模型。
   */
  function beginDownload(kind) {
    if (disposed) return Object.freeze({ ok: false, code: 'DOWNLOAD_NOT_READY' });
    const previous = state.distribution;
    const lastExport = previous.lastExport;
    if (lastExport === null || lastExport === undefined) return Object.freeze({ ok: false, code: 'DOWNLOAD_NOT_READY' });
    const attemptKind = EXPORT_KINDS.includes(kind)
      ? kind
      : (previous.download.kind ?? lastExport.kind ?? 'archive');
    const attemptId = String(newRequestId());
    update({
      distribution: Object.freeze({
        ...previous,
        download: downloadShell('pending', { kind: attemptKind, attemptId })
      })
    });
    return Object.freeze({
      ok: true,
      attemptId,
      kind: attemptKind,
      payload: Object.freeze({
        fileName: lastExport.fileName,
        mediaType: lastExport.mediaType,
        base64: lastExport.base64
      })
    });
  }

  /** helper 调用返回（未抛出且未返回失败）：只能声明“下载已发起”，绝不声明已落盘。 */
  function markDownloadStarted(attemptId) {
    if (disposed) return getState();
    const previous = state.distribution;
    const download = previous.download;
    if (download.status !== 'pending' || download.attemptId !== attemptId) return getState();
    update({
      distribution: Object.freeze({
        ...previous,
        download: downloadShell('started', { kind: download.kind, attemptId })
      })
    });
    return getState();
  }

  /** 缺 API / helper 抛出 / helper 返回失败：可见失败，可用同字节重试。 */
  function markDownloadFailed(attemptId) {
    if (disposed) return getState();
    const previous = state.distribution;
    const download = previous.download;
    if (download.status !== 'pending' || download.attemptId !== attemptId) return getState();
    update({
      distribution: Object.freeze({
        ...previous,
        download: downloadShell('failed', { code: 'DOWNLOAD_FAILED', kind: download.kind, attemptId })
      })
    });
    return getState();
  }

  /** 同字节重试：复用 lastExport，不重新 RPC 导出。 */
  function retryDownload() {
    if (disposed) return Object.freeze({ ok: false, code: 'DOWNLOAD_NOT_READY' });
    const previous = state.distribution;
    return beginDownload(previous.download.kind ?? (previous.lastExport === null ? 'archive' : previous.lastExport.kind));
  }

  /* --------------------------- 公开面 --------------------------- */

  function subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    const entry = (nextState) => listener(nextState);
    listeners.add(entry);
    return () => {
      listeners.delete(entry);
    };
  }

  function getState() {
    return state;
  }

  function isConnected() {
    return disposed ? false : connected;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    listeners.clear();
    inflight.length = 0;
    connected = false;
  }

  return Object.freeze({
    subscribe,
    getState,
    isConnected,
    dispose,
    previewFile,
    saveImport,
    saveAndStart,
    refreshLibrary,
    refreshSources,
    openNewGame,
    reopenInstance,
    closePlay,
    submitText,
    readCurrentTurn,
    selectSource,
    selectVersion,
    setCoverFile,
    exportAs,
    // R1 下载闭环（Section 只调这些入口；helper 由 Section 注入并回写结果）。
    beginDownload,
    markDownloadStarted,
    markDownloadFailed,
    retryDownload,
    clearPreview
  });
}
