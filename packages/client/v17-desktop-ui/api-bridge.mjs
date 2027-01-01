import { createPlayNavigation } from '../runtime-shell/play-history-session.mjs';
import { createPlayDrafts } from '../runtime-shell/play-drafts.mjs';
// Desktop 0.2 HTTP API bridge for the v17 client UI.
// Zero Node built-in dependencies; all network calls stay same-origin.

import { getDefaultCoverForWork } from "./defaults.mjs";
import { mountStAuthorPanel, splitStAuthorPanelDisplay, mountMessageAuthorPanels } from "../runtime-shell/st-author-panel-runtime.mjs";
import { mountStStageApp } from "../runtime-shell/st-stage-app-host.mjs";
import { createArchiveMaintenanceClient } from "../runtime-shell/archive-maintenance-client.mjs";
import { createStSessionTemplateMount, mountOriginalCardUi, originalUiNetworkResources } from "../runtime-shell/original-card-ui.mjs";
import { createOriginalHelperRuntime } from "../runtime-shell/helper-script-runtime.mjs";
import { createStShellHostProjection } from "../runtime-shell/st-shell-host-projection.mjs";
import { confirmPanelTurn } from "./panel-turn-review.mjs";
import { reviewPanelBookPatch } from "./panel-book-review.mjs";
import { reviewFooterStatePatch } from "./footer-state-review.mjs";
import { projectMessageDisplay } from "../runtime-shell/message-display.mjs";
import { buildStaticDisplayDocument, panelThemeVariables, resolveAuthorColorScheme, watchPanelTheme } from "../runtime-shell/custom-ui/sandboxed-surface.mjs";
import { fillStaticDisplayDraft, receiveStaticDisplayDraft, staticDisplayDraftOptions } from "../runtime-shell/static-display-host.mjs";
import { saveExportBlob } from "../runtime-shell/file-export.mjs";

const RUNTIME_UI_TO_BACKEND = Object.freeze({
  sillytavern: "sillytavern",
  "agent-tavern": "agent-tavern",
  "living-world": "cooperative-rp-runtime",
  dsh: "social-chat-runtime"
});

const RUNTIME_BACKEND_TO_UI = Object.freeze({
  sillytavern: "sillytavern",
  "agent-tavern": "agent-tavern",
  "cooperative-rp-runtime": "living-world",
  "social-chat-runtime": "dsh"
});

export function toBackendRuntimeId(sysId) {
  return RUNTIME_UI_TO_BACKEND[sysId] || sysId;
}

export function toUiSystemId(runtimeId) {
  return RUNTIME_BACKEND_TO_UI[runtimeId] || runtimeId;
}

function makeError(message, details = {}) {
  const err = new Error(message || "本地服务请求未完成");
  Object.assign(err, details);
  return err;
}

function isUnsupportedError(error) {
  if (!error) return false;
  if (error.status === 404 || error.code === "DESKTOP_02_NOT_FOUND") return true;
  if (error.code === "RPH_02_INPUT" && /未部署|无效/.test(String(error.message || ""))) return true;
  if (["PLAY_OPERATION_UNSUPPORTED", "SESSION_RETIRE_BINDING", "SESSION_RUNTIME_UNSUPPORTED", "SESSION_MESSAGE_DELETE_UNSUPPORTED"].includes(error.code)) return true;
  return false;
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return globalThis.btoa(binary);
}

async function triggerBrowserDownload(bytes, filename, contentType = "application/octet-stream") {
  return saveExportBlob(new Blob([bytes], { type: contentType }), filename || "download.bin", contentType);
}

function extractImportId(workId) {
  if (typeof workId !== "string") return null;
  const stMatch = /^import-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.png$/i.exec(workId);
  if (stMatch) return stMatch[1];
  if (/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(workId)) return workId;
  return null;
}

function normalizeBase64Attachment(item) {
  if (!item) return null;
  let mimeType = item.mimeType || "image/png";
  let base64 = item.base64 || "";
  if (!base64 && typeof item.src === "string" && item.src.startsWith("data:")) {
    const comma = item.src.indexOf(",");
    if (comma > 5) {
      const header = item.src.slice(5, comma);
      const mimeMatch = /^(image\/(?:png|jpeg|webp|gif));base64$/i.exec(header);
      if (mimeMatch) {
        mimeType = mimeMatch[1].toLowerCase();
        base64 = item.src.slice(comma + 1).replace(/\s+/g, "");
      }
    }
  }
  if (!base64) return null;
  return { mimeType, base64 };
}

export function createV17ApiBridge(bootstrap = {}, props = {}) {
  const endpoint = bootstrap.endpoint || "/api/rph-0.2";
  const instanceId = bootstrap.instanceId || "";
  const cardImportEndpoint = bootstrap.cardImportEndpoint || "/api/rph-0.2/card-import";
  const workshopEndpoint = bootstrap.workshopEndpoint || "/api/rph-0.2/workshop";
  const cardBlocksEndpoint = "/api/rph-0.2/workshop/card-blocks";
  const uiCapabilitiesEndpoint = bootstrap.ecosystemEndpoints?.uiCapabilities || "/api/rph-0.2/ui-capabilities";
  const portableBackupEndpoint = "/desktop02-portable-backup";
  const approvalEndpoint = "/desktop02-approval";
  const fetchImpl = props.fetchImpl || globalThis.fetch.bind(globalThis);
  const getMigrationConfig = () => (bootSnapshot ? bootSnapshot.externalMigration : bootstrap.externalMigration) || null;
  const getMigrationEndpoint = () => getMigrationConfig()?.endpoint || "/api/rph-0.2/external-migration";

  const coverCache = new Map();
  const navigation = createPlayNavigation();
  let bootSnapshot = null, composer;
  const composerEnabled = () => (bootSnapshot ?? bootstrap).capabilities?.playComposer === true;

  async function postJson(url, body, controls = {}) {
    let response;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          ...(controls.headers || {})
        },
        body: JSON.stringify(body),
        ...(controls.keepalive ? { keepalive: true } : {}),
        ...(controls.signal ? { signal: controls.signal } : {})
      });
    } catch (cause) {
      if (cause?.name === "AbortError" || controls.signal?.aborted) {
        throw makeError("已中止当前请求", {
          code: "REQUEST_ABORTED",
          aborted: true,
          cause
        });
      }
      throw makeError("暂时无法连接到本地服务，请稍候重试", {
        code: "RPH_02_NO_RECEIPT",
        cause
      });
    }

    const disposition = response.headers.get("content-disposition") || "";
    if (response.ok && disposition.startsWith("attachment;")) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      const nameMatch = /filename="([^"]+)"/.exec(disposition);
      const filename = nameMatch ? nameMatch[1] : "download.bin";
      const contentType = response.headers.get("content-type") || "application/octet-stream";
      if (controls.rawAttachment) {
        return { delivered: true, bytes, filename, contentType };
      }
      const saved = await triggerBrowserDownload(bytes, filename, contentType);
      return { delivered: saved.status === "saved", status: saved.status, filename, contentType, byteLength: saved.bytes ?? bytes.length };
    }

    let reply;
    try {
      reply = await response.json();
    } catch {
      throw makeError("本地服务响应无法解析", { code: "RPH_02_NO_RECEIPT", status: response.status });
    }

    if (!response.ok || reply?.ok !== true) {
      const errObj = reply?.error || {};
      throw makeError(errObj.message || `本地服务操作失败 (${response.status})`, {
        ...errObj,
        code: errObj.code || "DESKTOP_02_FAILED",
        status: response.status,
        unsupported: isUnsupportedError({ ...errObj, status: response.status })
      });
    }
    return reply.value;
  }

  const preSubmitIds = new Map();

  async function rpc(service, method, input = {}, controls = {}) {
    const guarded = (service === 'play' && !['playClose', 'playProgress', 'playStatus'].includes(method)) ||
      service === 'sessionManagement' || (service === 'library' && method === 'listSessions');
    const current = guarded && navigation.capture();
    const drafts = service === 'play' && composerEnabled() && composer;
    if (drafts) {
      if (method === 'playCancel') {
        const cancelId = input.runId ?? input.requestId;
        drafts.cancel(cancelId);
        if (cancelId && preSubmitIds.has(cancelId)) {
          preSubmitIds.set(cancelId, true);
          return { cancelled: true, localCancel: true, code: 'PLAY_DRAFT_NOT_SENT', saveState: 'not-committed', modelInvoked: false };
        }
      }
      const submitting = method === 'playSubmit' || method === 'submit';
      const submitId = submitting ? input.requestId : null;
      const barrier = submitting ? drafts.beforeSubmit(submitId)
        : ['playOpen', 'playClose', 'playFork', 'forkStSwipe', 'switchBranch'].includes(method) && drafts.flush();
      if (barrier) {
        if (submitId) preSubmitIds.set(submitId, false);
        try {
          await barrier;
        } catch (error) {
          if (submitting && (error?.code === 'PLAY_DRAFT_UNCONFIRMED' || error?.code === 'PLAY_DRAFT_NOT_SENT') &&
              error?.saveState === 'not-committed' && error?.modelInvoked === false) {
            throw makeError(error.message || '本次未发出。请保留输入，重新打开原档核对。', {
              code: 'PLAY_DRAFT_NOT_SENT', saveState: 'not-committed', modelInvoked: false,
            });
          }
          throw error;
        } finally {
          if (submitId) {
            const cancelledBeforeSend = preSubmitIds.get(submitId) === true;
            preSubmitIds.delete(submitId);
            if (cancelledBeforeSend) {
              throw makeError('本次未发出。已保留输入，可直接继续编辑或重新发送。', {
                code: 'PLAY_DRAFT_NOT_SENT', saveState: 'not-committed', modelInvoked: false,
              });
            }
          }
        }
        if ((current && !current()) || controls.signal?.aborted) {
          throw makeError('操作已中止，请保留原稿并核对原档。', {
            code: submitting ? 'PLAY_DRAFT_NOT_SENT' : 'PLAY_ARCHIVE_RETIRED',
            saveState: 'not-committed', modelInvoked: false,
          });
        }
      }
    }
    const value = await postJson(endpoint, { instanceId, service, method, input }, controls);
    if (drafts && value?.memoryScope && (!current || current())) await drafts.prepare(value);
    if (current && !current()) {
      throw makeError('原档已切换或修订，结果请在原档核实。', { code: 'PLAY_ARCHIVE_RETIRED' });
    }
    if (service === "bootstrap" && method === "read" && value && typeof value === "object") {
      bootSnapshot = value;
    }
    return value;
  }

  async function optionalRpc(service, method, input = {}) {
    try {
      return await rpc(service, method, input);
    } catch (error) {
      if (isUnsupportedError(error)) return null;
      throw error;
    }
  }

  async function requestApproval(payload) {
    const result = await postJson(approvalEndpoint, payload);
    if (!result || typeof result.confirmation !== "string") {
      throw makeError("宿主未签发审批票据", { code: "DESKTOP_02_APPROVAL" });
    }
    return result.confirmation;
  }

  async function cardImport(method, input = {}) {
    return postJson(cardImportEndpoint, { instanceId, method, input });
  }

  async function workshop(method, input = {}, headers = {}) {
    return postJson(workshopEndpoint, { instanceId, method, input }, { headers });
  }

  async function cardBlocks(operation, workId, extra = {}) {
    return postJson(`${cardBlocksEndpoint}/${operation}`, { instanceId, workId, ...extra });
  }

  async function uiCapabilities(method, input = {}, controls = {}) {
    return postJson(uiCapabilitiesEndpoint, { instanceId, method, input }, controls);
  }

  async function portableBackup(method, input = {}, controls = {}) {
    return postJson(portableBackupEndpoint, { instanceId, method, input }, controls);
  }

  async function readBootstrap() {
    bootSnapshot = await rpc("bootstrap", "read", {});
    return bootSnapshot;
  }

  function isPlaceholderCarrierPngBase64(b64) {
    if (typeof b64 !== "string" || b64.length < 32 || b64.length > 260) return false;
    try {
      const bin = atob(b64.slice(0, 36));
      if (bin.length < 24 || bin.charCodeAt(0) !== 137 || bin.charCodeAt(1) !== 80) return false;
      const w = (bin.charCodeAt(16) << 24) | (bin.charCodeAt(17) << 16) | (bin.charCodeAt(18) << 8) | bin.charCodeAt(19);
      const h = (bin.charCodeAt(20) << 24) | (bin.charCodeAt(21) << 16) | (bin.charCodeAt(22) << 8) | bin.charCodeAt(23);
      return w <= 1 && h <= 1;
    } catch {
      return false;
    }
  }

  async function fetchCoverDataUrl(workId, runtimeId = "", title = "") {
    const fallbackCover = getDefaultCoverForWork(workId, runtimeId, title);
    if (!workId) return fallbackCover;
    const cacheKey = `${runtimeId || ""}::${workId}`;
    if (coverCache.has(cacheKey)) return coverCache.get(cacheKey);
    const importId = extractImportId(workId);
    if (!importId) {
      coverCache.set(cacheKey, fallbackCover);
      return fallbackCover;
    }
    try {
      const res = await cardImport("cover", { importId });
      if (res && typeof res.base64 === "string" && res.base64.length > 0 && !isPlaceholderCarrierPngBase64(res.base64)) {
        const dataUrl = `data:${res.mimeType || "image/png"};base64,${res.base64}`;
        coverCache.set(cacheKey, dataUrl);
        return dataUrl;
      }
    } catch {
      // Fallback to built-in work or engine-specific bundled collector cover when cover asset is absent.
    }
    coverCache.set(cacheKey, fallbackCover);
    return fallbackCover;
  }

  function listWorksInput(runtimeId) {
    return runtimeId === "sillytavern" || runtimeId === "agent-tavern"
      ? { runtimeId, includeCover: false }
      : { runtimeId };
  }

  async function listWorksForRuntimes(runtimeIds = ["sillytavern", "agent-tavern", "cooperative-rp-runtime"]) {
    const settled = await Promise.allSettled(
      runtimeIds.map(async (runtimeId) => {
        const rows = await rpc("library", "listWorks", listWorksInput(runtimeId));
        return Array.isArray(rows) ? rows.map((row) => ({ ...row, runtimeId: row.runtimeId || runtimeId })) : [];
      })
    );
    const merged = [];
    for (const item of settled) {
      if (item.status === "fulfilled" && Array.isArray(item.value)) {
        merged.push(...item.value);
      }
    }
    return merged;
  }

  const modelSettings = {
    read: () => rpc("modelSettings", "read", { args: [] }),
    readCatalog: () => optionalRpc("modelSettings", "readCatalog", { args: [] }),
    saveEndpoint: (providerId, revision, url) =>
      rpc("modelSettings", "saveEndpoint", { args: [providerId, revision, url] }),
    replaceKey: (providerId, keyValue, retention = "process") =>
      rpc("modelSettings", "replaceKey", { args: [providerId, keyValue, { retention }] }),
    discover: (providerId) =>
      rpc("modelSettings", "discover", { args: [providerId] }),
    diagnoseSaved: (providerId) =>
      optionalRpc("modelSettings", "diagnoseSaved", { args: [providerId] }),
    probeCapability: ({ providerId, model, capability, confirmed = true }) =>
      rpc("modelSettings", "probeCapability", { providerId, model, capability, confirmed: confirmed === true }),
    saveProvider: (payload) =>
      rpc("modelSettings", "saveProvider", { args: [payload] }),
    renameProvider: (payload) =>
      rpc("modelSettings", "renameProvider", { args: [payload] }),
    removeProvider: (payload) =>
      rpc("modelSettings", "removeProvider", { args: [payload] }),
    addModels: (payload) =>
      rpc("modelSettings", "addModels", { args: [payload] }),
    removeModels: (payload) =>
      rpc("modelSettings", "removeModels", { args: [payload] })
  };

  const modelDefault = {
    readDefault: () => optionalRpc("modelDefault", "readDefault", {}),
    saveDefault: (selection, expectedRevision) =>
      rpc("modelDefault", "saveDefault", { selection, expectedRevision }),
    applyDefault: (expectedRevision) =>
      rpc("modelDefault", "applyDefault", { expectedRevision })
  };

  const slots = {
    read: () => optionalRpc("slots", "read", {}),
    save: (overrides) => rpc("slots", "save", { overrides })
  };

  const library = {
    getStatus: (runtimeId) => rpc("library", "getStatus", { runtimeId }),
    listWorks: (runtimeId) => rpc("library", "listWorks", listWorksInput(runtimeId)),
    readCover: (input) => rpc("library", "readCover", input),
    listAllWorks: (runtimeIds) => listWorksForRuntimes(runtimeIds),
    listSessions: (runtimeId, workId) => rpc("library", "listSessions", { runtimeId, workId }),
    open: (input) => rpc("library", "open", input),
    confirmOpen: (input) => rpc("library", "confirmOpen", input),
    close: (input) => rpc("library", "close", input),
    removeWork: (input) => rpc("library", "removeWork", input),
    listGroups: () => optionalRpc("library", "listGroups", {}),
    saveGroup: (input) => optionalRpc("library", "saveGroup", input),
    deleteGroup: (input) => optionalRpc("library", "deleteGroup", input),
    setGroupWorks: (input) => optionalRpc("library", "setGroupWorks", input),
    generateCover: (input) => rpc("library", "generateCover", input),
    addAsset: (input) => rpc("library", "addAsset", input),
    listAssets: (input) => optionalRpc("library", "listAssets", input),
    removeAsset: (input) => rpc("library", "removeAsset", input)
  };

  const trialSessions = new Map();
  const trialCall = (method, input, controls = {}) => postJson(workshopEndpoint,
    { instanceId, method, input: { trialId: trialSessions.get(input.sessionId), request: input } }, controls);
  const play = {
    navigation,
    createDrafts(options) {
      composer ??= createPlayDrafts({ ...options, instanceId, persistence: {
        read: input => rpc('playComposer', 'read', input),
        write: input => rpc('playComposer', 'write', input),
      } });
      return composer;
    },
    status: (runtimeId) => rpc("play", "playStatus", { runtimeId }),
    progress: (input, controls) => rpc('play', 'playProgress', input, controls),
    open: (input) => rpc("play", "playOpen", input),
    read: (input, controls = {}) => trialSessions.has(input.sessionId) ? trialCall("workshopTrialRead", input, controls) : rpc("play", "playRead", input, controls),
    submit: (input, controls = {}) => {
      const payload = { ...input };
      if (Array.isArray(payload.attachments) && payload.attachments.length) {
        payload.attachments = payload.attachments.map(normalizeBase64Attachment).filter(Boolean);
        if (!payload.attachments.length) delete payload.attachments;
      } else {
        delete payload.attachments;
      }
      return trialSessions.has(input.sessionId) ? trialCall("workshopTrialSubmit", payload, controls) : rpc("play", "playSubmit", payload, controls);
    },
    validateAttachments: (input) => optionalRpc("play", "validateAttachments", Array.isArray(input.attachments)
      ? { ...input, attachments: input.attachments.map(item => item?.src ? normalizeBase64Attachment(item) : item) } : input),
    cancel: (input) => trialSessions.has(input.sessionId) ? trialCall("workshopTrialCancel", input) : rpc("play", "playCancel", input),
    action: (input) => trialSessions.has(input.sessionId) ? trialCall("workshopTrialAction", input) : rpc("play", "playAction", input),
    fork: (input) => rpc("play", "playFork", input),
    async close(input) {
      const receipt = await rpc("play", "playClose", input);
      stShell.session?.clearPanelCaches?.();
      return receipt;
    },
    exportChat: (input) => rpc("play", "playExport", input),
    worldbook: (input) => rpc("play", "playWorldbook", input),
    diagnostics: (input) => optionalRpc("play", "playDiagnostics", input),
    getNarrationMode: (input) => rpc("play", "getNarrationMode", input),
    setNarrationMode: (input) => rpc("play", "setNarrationMode", input),
    historyPage: (input) => rpc("play", "historyPage", input),
    branchTree: (input) => rpc("play", "branchTree", input),
    listBranches: (input) => rpc("play", "listBranches", input),
    switchBranch: (input) => rpc("play", "switchBranch", input),
    listStSwipes: (input) => rpc("play", "listStSwipes", input),
    forkStSwipe: (input) => rpc("play", "forkStSwipe", input),
    getActorModelOverrides: (input) => rpc("play", "getActorModelOverrides", input),
    setActorModelOverrides: (input) => rpc("play", "setActorModelOverrides", input),
    setTurnHiddenFromContext: (input) => rpc("play", "setTurnHiddenFromContext", input),
    readStMvuGrant: ({ runtimeId = "sillytavern", workId }) =>
      rpc("play", "readStMvuGrant", { runtimeId, workId }),
    async decideStMvuGrant({ runtimeId = "sillytavern", workId, card, capability = "mvu.submit_update", allow, version = null, confirmation }) {
      const normalizedAllow = Boolean(allow);
      const normalizedVersion = normalizedAllow ? version : null;
      const token = typeof confirmation === "string" && confirmation.trim()
        ? confirmation
        : await requestApproval({
            kind: "st-mvu",
            card,
            capability,
            allow: normalizedAllow,
            version: normalizedVersion
          });
      return rpc("play", "decideStMvuGrant", {
        runtimeId,
        workId,
        card,
        capability,
        allow: normalizedAllow,
        version: normalizedVersion,
        confirmation: token
      });
    },
    readStRollPoolGrant: ({ runtimeId = "sillytavern", workId, sessionId, branchId }) =>
      rpc("play", "readStRollPoolGrant", {
        runtimeId,
        workId,
        ...(sessionId ? { sessionId } : {}),
        ...(branchId ? { branchId } : {})
      }),
    async decideStRollPoolGrant({ runtimeId = "sillytavern", workId, sessionId, branchId, card, capability = "script.rollPool", allow, version = 1, confirmation }) {
      const normalizedAllow = Boolean(allow);
      const normalizedVersion = normalizedAllow ? (version ?? 1) : null;
      const token = typeof confirmation === "string" && confirmation.trim()
        ? confirmation
        : await requestApproval({
            kind: "st-roll-pool",
            card,
            capability,
            allow: normalizedAllow,
            version: normalizedVersion
          });
      return rpc("play", "decideStRollPoolGrant", {
        runtimeId,
        workId,
        ...(sessionId ? { sessionId } : {}),
        ...(branchId ? { branchId } : {}),
        card,
        capability,
        allow: normalizedAllow,
        version: normalizedVersion,
        confirmation: token
      });
    },
    readStScriptGrants: ({ runtimeId = "sillytavern", workId, sessionId, branchId }) =>
      rpc("play", "readStScriptGrants", {
        runtimeId,
        workId,
        ...(sessionId ? { sessionId } : {}),
        ...(branchId ? { branchId } : {})
      }),
    async decideStScriptGrant({ runtimeId = "sillytavern", workId, sessionId, branchId, card, capability, allow, grantVersion = 0, terms = null, confirmation }) {
      const normalizedAllow = Boolean(allow);
      const normalizedTerms = normalizedAllow ? terms : null;
      const normalizedGrantVersion = Number.isSafeInteger(grantVersion) && grantVersion >= 0 ? grantVersion : 0;
      const token = typeof confirmation === "string" && confirmation.trim()
        ? confirmation
        : await requestApproval({
            kind: "st-script",
            card,
            capability,
            allow: normalizedAllow,
            grantVersion: normalizedGrantVersion,
            terms: normalizedTerms
          });
      return rpc("play", "decideStScriptGrant", {
        runtimeId,
        workId,
        ...(sessionId ? { sessionId } : {}),
        ...(branchId ? { branchId } : {}),
        card,
        capability,
        allow: normalizedAllow,
        grantVersion: normalizedGrantVersion,
        terms: normalizedTerms,
        confirmation: token
      });
    },
    readStScriptResult: ({ runtimeId = "sillytavern", workId, sessionId, branchId, requestId }) =>
      rpc("play", "readStScriptResult", {
        runtimeId,
        workId,
        sessionId,
        ...(branchId ? { branchId } : {}),
        requestId
      })
  };
  const workshopTrial = {
    async open(source, revisions = {}) {
      const snapshot = await workshop("workshopTrialOpen", { source, ...revisions });
      trialSessions.set(snapshot.sessionId, snapshot.trial.id); return snapshot;
    },
    async close(input, { keepalive = false } = {}) {
      const receipt = await trialCall("workshopTrialClose", input, { keepalive });
      if (receipt.closed) trialSessions.delete(input.sessionId);
      return receipt;
    }
  };

  async function writeSession(method, input) {
    const target = input.args?.[0] ?? input;
    const capabilities = (bootSnapshot ?? bootstrap).capabilities;
    // Legacy callers can choose play.fork only before a managed write. Once a
    // request is sent, an absent reply cannot authorize a second branch.
    if (method === "forkSession" && (capabilities?.sessionManagement === false ||
        target.runtimeId === "sillytavern" && capabilities?.stShellSession === false)) return null;
    const unconfirmed = cause => makeError("未能确认存档是否已更新。请重新打开存档列表核对，先不要重复操作。", {
      code: "RPH_02_NO_RECEIPT", cause
    });
    let result;
    try { result = await rpc("sessionManagement", method, input); }
    catch (error) {
      if (error.code === "RPH_02_NO_RECEIPT") throw unconfirmed(error);
      throw error;
    }
    if (method === "deleteMessage" || method === "renameSession") {
      if (result?.status === "applied" && Number.isSafeInteger(result.revision) && result.revision > target.expectedRevision) return result;
    } else if (result && result.runtimeId === target.runtimeId && result.workId === target.workId) {
      if (method === "forkSession" && result.parentSessionId === target.sessionId && result.sessionId !== target.sessionId &&
          typeof result.sessionId === "string" && result.sessionId && result.branchId === result.sessionId &&
          Number.isSafeInteger(result.revision) && result.revision >= 0) return result;
      if (result.sessionId === target.sessionId && (method === "switchBranch" ||
          method === "deleteSession" && result.status === "deleted")) return result;
    }
    throw unconfirmed();
  }

  const switchBranchQueuesByWork = new Map();
  function serializeSwitchBranch(input) {
    const key = `${String(input?.runtimeId || "")}:${String(input?.workId || "")}`;
    const prev = switchBranchQueuesByWork.get(key) || Promise.resolve();
    const run = prev.catch(() => {}).then(() => writeSession("switchBranch", input));
    const tail = run.then(() => {}, () => {}).finally(() => {
      if (switchBranchQueuesByWork.get(key) === tail) switchBranchQueuesByWork.delete(key);
    });
    switchBranchQueuesByWork.set(key, tail);
    return run;
  }

  const sessionManagement = {
    listSessions: (input) => optionalRpc("sessionManagement", "listSessions", input),
    readActive: (input) => optionalRpc("sessionManagement", "readActive", input),
    deleteMessage: (input) => writeSession("deleteMessage", input),
    switchBranch: (input) => serializeSwitchBranch(input),
    forkSession: (input) => writeSession("forkSession", input),
    renameSession: (input) => writeSession("renameSession", input),
    deleteSession: (input) => writeSession("deleteSession", input)
  };

  const originalCardWorkshop = {
    read: (input) => rpc("originalCardWorkshop", "read", input),
    save: (input) => rpc("originalCardWorkshop", "save", input),
    readContents: (input) => rpc("originalCardWorkshop", "readContents", input),
    saveContents: (input) => rpc("originalCardWorkshop", "saveContents", input),
    undoContents: (input) => rpc("originalCardWorkshop", "undoContents", input),
    exportCard: (input, controls = {}) => rpc("originalCardWorkshop", "export", input, controls),
    previewCard: (input) => optionalRpc("originalCardWorkshop", "previewCard", input)
  };

  const agents = {
    open: (input) => rpc("agents", "open", input),
    run: (input, controls = {}) => rpc("agents", "run", input, controls),
    readRun: (input) => rpc("agents", "readRun", input),
    readEditChats: (input) => rpc("agents", "readEditChats", input),
    stopRun: (input) => rpc("agents", "stopRun", input),
    readReviewCopy: (input) => rpc("agents", "readReviewCopy", input),
    recoverEditReview: (input) => rpc("agents", "recoverEditReview", input),
    setPermission: (input) => rpc("agents", "setPermission", input),
    pendingProposals: (input) => rpc("agents", "pendingProposals", input),
    async approve(input, { isCurrent } = {}) {
      const confirmation = await requestApproval({
        kind: "agent-proposal",
        sessionId: input.sessionId,
        proposalId: input.proposalId,
        worldbookReduction: input.worldbookReduction
      });
      if (isCurrent && !isCurrent()) throw new Error('已切换作品或对话，请回到原提案重新确认。');
      return rpc("agents", "approve", input, {
        headers: { "x-desktop02-approval": confirmation }
      });
    },
    reject: (input) => rpc("agents", "reject", input),
    selectWorldbookEntries: (input) => rpc("agents", "selectWorldbookEntries", input),
    undoEdit: (input) => rpc("agents", "undoEdit", input),
    readDraft: (input) => rpc("agents", "readDraft", input),
    readEditState: (input) => rpc("agents", "readEditState", input),
    listInteractions: (input) => optionalRpc("agents", "listInteractions", input),
    submitInteractionAnswer: (input) => optionalRpc("agents", "submitInteractionAnswer", input),
    cancelInteraction: (input) => optionalRpc("agents", "cancelInteraction", input),
    readHarnessState: (input) => optionalRpc("agents", "readHarnessState", input),
    listMilestones: (input) => optionalRpc("agents", "listMilestones", input),
    saveMilestone: (input) => optionalRpc("agents", "saveMilestone", input),
    requestMilestoneRollback: (input) => optionalRpc("agents", "requestMilestoneRollback", input),
    close: (input) => rpc("agents", "close", input)
  };

  const engineConfig = {
    read: () => optionalRpc("engineConfig", "read", {}),
    listPresets: () => optionalRpc("engineConfig", "listPresets", {}),
    importPreset: (input) => optionalRpc("engineConfig", "importPreset", input),
    savePreset: (input) => optionalRpc("engineConfig", "savePreset", input),
    deletePreset: (input) => optionalRpc("engineConfig", "deletePreset", input),
    activatePreset: (input) => optionalRpc("engineConfig", "activatePreset", input),
    readWorldbooks: () => optionalRpc("engineConfig", "readWorldbooks", {}),
    readWorldbookContent: (input) => optionalRpc("engineConfig", "readWorldbookContent", input),
    saveWorldbookBinding: (input) => optionalRpc("engineConfig", "saveWorldbookBinding", input),
    setWorldbookEnabled: (input) => optionalRpc("engineConfig", "setWorldbookEnabled", input),
    deleteWorldbookBinding: (input) => optionalRpc("engineConfig", "deleteWorldbookBinding", input),
    reorderWorldbooks: (input) => optionalRpc("engineConfig", "reorderWorldbooks", input),
    readRegex: () => optionalRpc("engineConfig", "readRegex", {}),
    saveRegex: (input) => optionalRpc("engineConfig", "saveRegex", input),
    setRegexEnabled: (input) => optionalRpc("engineConfig", "setRegexEnabled", input),
    deleteRegex: (input) => optionalRpc("engineConfig", "deleteRegex", input),
    reorderRegex: (input) => optionalRpc("engineConfig", "reorderRegex", input),
    saveRegexPolicy: (input) => optionalRpc("engineConfig", "saveRegexPolicy", input),
    readAtTuning: () => optionalRpc("engineConfig", "readAtTuning", {}),
    saveAtTuning: (input) => optionalRpc("engineConfig", "saveAtTuning", input),
    readModelHabits: () => optionalRpc("engineConfig", "readModelHabits", {}),
    saveModelHabits: (input) => optionalRpc("engineConfig", "saveModelHabits", input),
    readStCompat: () => optionalRpc("engineConfig", "readStCompat", {}),
    saveStCompat: (input) => optionalRpc("engineConfig", "saveStCompat", input),
    listLwPresets: () => optionalRpc("engineConfig", "listLwPresets", {}),
    saveLwPreset: (input) => optionalRpc("engineConfig", "saveLwPreset", input),
    deleteLwPreset: (input) => optionalRpc("engineConfig", "deleteLwPreset", input),
    activateLwPreset: (input) => optionalRpc("engineConfig", "activateLwPreset", input),
    listWritingPresets: () => optionalRpc("engineConfig", "listWritingPresets", {}),
    activateWritingPreset: (input) => optionalRpc("engineConfig", "activateWritingPreset", input),
    readRenderDepth: (input) => optionalRpc("engineConfig", "readRenderDepth", input),
    saveRenderDepth: (input) => rpc("engineConfig", "saveRenderDepth", input)
  };

  const writingPresets = {
    list: () => optionalRpc("writingPresets", "list", {}),
    save: (entry) => optionalRpc("writingPresets", "save", { entry }),
    setPlayer: (presetId) => optionalRpc("writingPresets", "setPlayer", { presetId }),
    read: (input) => optionalRpc("writingPresets", "read", input),
    selectSession: (input) => optionalRpc("writingPresets", "selectSession", input)
  };

  const archive = {
    call: (method, args = [], bindingId) =>
      optionalRpc("archive", method, bindingId === undefined ? { args } : { args, bindingId }),
    list: (filter = {}, bindingId) =>
      optionalRpc("archive", "list", bindingId === undefined ? { args: [filter] } : { args: [filter], bindingId }),
    create: (entry, bindingId) =>
      optionalRpc("archive", "create", bindingId === undefined ? { args: [entry] } : { args: [entry], bindingId }),
    update: (id, patch, bindingId) =>
      optionalRpc("archive", "update", bindingId === undefined ? { args: [id, patch] } : { args: [id, patch], bindingId }),
    suppress: (id, reason, bindingId) =>
      optionalRpc("archive", "suppress", bindingId === undefined ? { args: [id, reason] } : { args: [id, reason], bindingId }),
    restore: (id, bindingId) =>
      optionalRpc("archive", "restore", bindingId === undefined ? { args: [id] } : { args: [id], bindingId }),
    search: (query, bindingId) =>
      optionalRpc("archive", "search", bindingId === undefined ? { args: [query] } : { args: [query], bindingId }),
    auditArchive: (options = {}, bindingId) =>
      rpc("archive", "auditArchive", { bindingId, args: [options && typeof options === "object" ? options : {}] })
  };

  const memory = {
    describe: (input = {}) => optionalRpc("memory", "describe", input),
    list: (input = {}) => rpc("memory", "list", input),
    get: (input = {}) => rpc("memory", "get", input),
    resolveSource: (input = {}) => rpc("memory", "resolveSource", input),
    mutate: (input = {}) => rpc("memory", "mutate", input),
    summarize: (input = {}) => rpc("memory", "summarize", input),
    job: (input = {}) => optionalRpc("memory", "job", input),
    configure: (input = {}) => rpc("memory", "configure", input)
  };

  const mediaPlugins = {
    read: () => optionalRpc("mediaPlugins", "read", {}),
    setFlag: (input) => optionalRpc("mediaPlugins", "setFlag", input),
    readSettings: () => optionalRpc("mediaPlugins", "readSettings", {}),
    saveProvider: (input) => optionalRpc("mediaPlugins", "saveProvider", input),
    saveNovelAiPreset: (input) => optionalRpc("mediaPlugins", "saveNovelAiPreset", input),
    saveImagePromptOptions: (input) => optionalRpc("mediaPlugins", "saveImagePromptOptions", input),
    clearKey: (input) => optionalRpc("mediaPlugins", "clearKey", input),
    preview: (input) => optionalRpc("mediaPlugins", "preview", input),
    generate: (input) => optionalRpc("mediaPlugins", "generate", input),
    layout: (input) => optionalRpc("mediaPlugins", "layout", input),
    place: (input) => optionalRpc("mediaPlugins", "place", input)
  };

  const sceneAudio = {
    read: () => optionalRpc("sceneAudio", "read", {}),
    setFlag: (sceneAudioFlag) => optionalRpc("sceneAudio", "setFlag", { sceneAudio: sceneAudioFlag }),
    library: () => optionalRpc("sceneAudio", "library", {}),
    select: (input) => optionalRpc("sceneAudio", "select", input),
    asset: (trackId) => optionalRpc("sceneAudio", "asset", { trackId }),
    importTrack: (input) => optionalRpc("sceneAudio", "importTrack", input),
    readSettings: () => optionalRpc("sceneAudio", "readSettings", {}),
    saveSettings: (input) => optionalRpc("sceneAudio", "saveSettings", input)
  };

  const translation = {
    read: () => optionalRpc("translation", "read", {}),
    setFlag: (translationFlag) => optionalRpc("translation", "setFlag", { translation: translationFlag }),
    readSettings: () => optionalRpc("translation", "readSettings", {}),
    saveProvider: (input) => optionalRpc("translation", "saveProvider", input),
    clearKey: (input) => optionalRpc("translation", "clearKey", input),
    saveOptions: (input) => optionalRpc("translation", "saveOptions", input),
    translateText: (input) => optionalRpc("translation", "translateText", input),
    clearCache: () => optionalRpc("translation", "clearCache", {})
  };

  // 第二批插件：服务名与后端 RPC 完全一致；读接口未部署时降级为 null，写接口保留原始错误。
  const contextInsight = {
    readSettings: () => optionalRpc("contextInsight", "readSettings", {}),
    saveSettings: (patch = {}) => rpc("contextInsight", "saveSettings", patch),
    readSession: (scope = {}) => optionalRpc("contextInsight", "readSession", scope),
    readSevenDay: (input = {}) => optionalRpc("contextInsight", "readSevenDay", input)
  };

  const webResearch = {
    readSettings: () => optionalRpc("webResearch", "readSettings", {}),
    saveSettings: (patch = {}) => rpc("webResearch", "saveSettings", patch),
    grantWork: (input) => rpc("webResearch", "grantWork", input),
    clearCache: () => rpc("webResearch", "clearCache", {}),
    testSearch: (input) => rpc("webResearch", "testSearch", input),
    playSearch: (input) => rpc("webResearch", "playSearch", input),
    playFetch: (input) => rpc("webResearch", "playFetch", input),
    verifyPlayReceipt: (input) => rpc("webResearch", "verifyPlayReceipt", input)
  };

  const visionBridge = {
    readSettings: () => optionalRpc("visionBridge", "readSettings", {}),
    saveSettings: (patch = {}) => rpc("visionBridge", "saveSettings", patch),
    clearKey: (input = {}) => rpc("visionBridge", "clearKey", input),
    testAnalyze: (input) => rpc("visionBridge", "testAnalyze", input)
  };

  const lwTrainer = {
    readSettings: () => optionalRpc("lwTrainer", "readSettings", {}),
    saveSettings: (patch = {}) => rpc("lwTrainer", "saveSettings", patch),
    readDifficulty: (input) => optionalRpc("lwTrainer", "readDifficulty", input),
    setDifficulty: (input) => rpc("lwTrainer", "setDifficulty", input),
    readState: (input) => optionalRpc("lwTrainer", "readState", input),
    applyPatch: (input) => rpc("lwTrainer", "applyPatch", input),
    undoAudit: (input) => rpc("lwTrainer", "undoAudit", input),
    queueFateDirective: (input) => rpc("lwTrainer", "queueFateDirective", input)
  };

  const personalMemory = {
    learn: (input) => rpc("personalMemory", "learn", input),
    confirmLearn: (input) => rpc("personalMemory", "confirmLearn", input),
    toWritingPreset: (input = {}) => rpc("personalMemory", "toWritingPreset", input),
    readSettings: () => optionalRpc("personalMemory", "readSettings", {}),
    saveSettings: (input) => rpc("personalMemory", "saveSettings", input),
    list: (input = {}) => optionalRpc("personalMemory", "list", input),
    create: (input) => rpc("personalMemory", "create", input),
    update: (input) => rpc("personalMemory", "update", input),
    remove: (input) => rpc("personalMemory", "remove", input),
    listTrash: () => optionalRpc("personalMemory", "listTrash", {}),
    restoreFromTrash: (input) => rpc("personalMemory", "restoreFromTrash", input),
    curate: (input = {}) => rpc("personalMemory", "curate", input)
  };

  const storyBook = {
    preview: (input) => rpc("storyBook", "preview", input),
    export: (input) => rpc("storyBook", "export", input)
  };

  const cardUpgrade = {
    analyze: (input) => rpc("cardUpgrade", "analyze", input),
    preview: (input) => rpc("cardUpgrade", "preview", input),
    previewUpgrade: (input) => rpc("cardUpgrade", "previewUpgrade", input),
    adoptUpgrade: (input) => rpc("cardUpgrade", "adoptUpgrade", input),
    createLwWork: (input) => rpc("cardUpgrade", "createLwWork", input),
    saveEditableLwWork: (input) => rpc("cardUpgrade", "saveEditableLwWork", input),
    saveLwWork: (input) => rpc("cardUpgrade", "saveLwWork", input),
    readLwWork: (input) => rpc("cardUpgrade", "readLwWork", input),
    readOperation: (input) => rpc("cardUpgrade", "readOperation", input),
    recommendDirectPlay: (input) => optionalRpc("cardUpgrade", "recommendDirectPlay", input)
  };

  const usage = {
    read: () => optionalRpc("usage", "read", {})
  };

  const requestInspector = {
    start: ({ card }) => rpc("requestInspector", "start", { card }),
    stop: ({ card }) => rpc("requestInspector", "stop", { card }),
    list: ({ card }) => rpc("requestInspector", "list", { card }),
    read: ({ card, callId }) => rpc("requestInspector", "read", { card, callId }),
    diff: ({ card, callId, previousCallId }) =>
      rpc("requestInspector", "diff", {
        card,
        callId,
        ...(previousCallId ? { previousCallId } : {})
      })
  };

  const atDryRun = {
    inspect: (input) => rpc("atDryRun", "inspect", input)
  };

  const workshopPrecheck = {
    compare: (input) => rpc("workshopPrecheck", "compare", input)
  };

  const stPanelGeneration = {
    prepare: (input) => rpc("stPanelGeneration", "prepare", input),
    generate: (input) => rpc("stPanelGeneration", "generate", input),
    revoke: (input) => rpc("stPanelGeneration", "revoke", input),
    cancel: (input) => rpc("stPanelGeneration", "cancel", input),
    approve: (card, terms) => requestApproval({
      kind: "st-panel-generate",
      capability: "panel.generate",
      card,
      terms,
      allow: true
    })
  };

  const stStage = {
    readEntry: (input) => rpc("stStage", "readEntry", input),
    prepareFrame: (input) => rpc("stStage", "prepareFrame", input),
    readWorldbook: (input) => rpc("stStage", "readWorldbook", input),
    writeWorldbook: (input) => rpc("stStage", "writeWorldbook", input)
  };

  const getMaintenanceClient = () => {
    const proxy = bootstrap?.maintenanceProxy || (typeof window !== "undefined" ? window.RPH02Maintenance : null);
    return createArchiveMaintenanceClient(proxy);
  };

  const uiPrefs = {
    read: () => optionalRpc("uiPrefs", "read", {}),
    save: (prefs) => optionalRpc("uiPrefs", "save", { prefs }),
    readPersonas: () => rpc("uiPrefs", "readPersonas", {}),
    savePersonas: (input) => rpc("uiPrefs", "savePersonas", input)
  };

  const cardUi = {
    inspectWork: target => uiCapabilities('inspectWork', target),
    readBoundWorldbook: input => rpc('play', 'playBoundWorldbook', input),
    read: (input) => uiCapabilities("read", input && Object.hasOwn(input, "card") ? input : { card: input }),
    async setExternalAccess({ card, mode }) {
      const confirmation = await requestApproval({ kind: "card-external-access", card, mode });
      const result = await uiCapabilities("decide", { card, capability: "external_access", mode, confirmation });
      stShell.revokePanelGrant(card, "network_fetch");
      return result;
    },
    async decide({ card, capability, allow, domains }) {
      const normalizedAllow = Boolean(allow);
      const includeDomains = capability === "remote_script";
      const approvalPayload = {
        kind: "ui-capability",
        card,
        capability,
        allow: normalizedAllow,
        ...(includeDomains ? { domains: domains ?? [] } : {})
      };
      const confirmation = await requestApproval(approvalPayload);
      const receipt = await uiCapabilities("decide", {
        card,
        capability,
        allow: normalizedAllow,
        ...(includeDomains ? { domains: domains ?? [] } : {}),
        confirmation
      });
      if (!allow) stShell.revokePanelGrant(card, capability);
      return receipt;
    },
    async revoke({ card, capability }) {
      const confirmation = await requestApproval({
        kind: "ui-capability-revoke",
        card,
        capability
      });
      const receipt = await uiCapabilities("revoke", { card, confirmation });
      stShell.revokePanelGrant(card, capability);
      return receipt;
    },
    loadPanelResource({ signal, ...input } = {}) {
      return uiCapabilities("loadPanelResource", input, signal ? { signal } : {});
    },
    prepareOriginalUi: (input) => uiCapabilities("prepareOriginalUi", input),
    releaseOriginalUi: (input) => uiCapabilities("releaseOriginalUi", input),
    writeOriginalUiStorage: (input) => uiCapabilities("writeOriginalUiStorage", input)
  };

  function formatGeneratedOpeningValue(value) {
    if (typeof value === "string") return value;
    try {
      const serialized = JSON.stringify(value);
      return serialized === undefined ? String(value) : serialized;
    } catch {
      return String(value);
    }
  }

  async function confirmGeneratedOpening({ proposalId, text, changes, cardTitle, signal, localOpening } = {}) {
    if (signal?.aborted || typeof proposalId !== "string" || !proposalId) return null;
    const doc = typeof document !== "undefined" ? document : null;
    if (!doc?.body) return null;
    const existing = doc.getElementById?.("rph-st-opening-confirm-modal");
    existing?.remove?.();
    const isLocalOpening = localOpening === true;
    const mode = doc.documentElement?.dataset?.themeMode ?? doc.documentElement?.getAttribute?.("data-theme-mode");
    const isDark = String(mode || "").toLowerCase() === "dark";
    const bgElevated = isDark ? "#1e293b" : "#ffffff";
    const bgSurface = isDark ? "#0f172a" : "#f8fafc";
    const textPrimary = isDark ? "#f1f5f9" : "#0f172a";
    const textSecondary = isDark ? "#cbd5e1" : "#475569";
    const borderSubtle = isDark ? "rgba(148,163,184,.30)" : "rgba(15,23,42,.15)";
    const accent = isDark ? "#60a5fa" : "#2563eb";
    const safeTitle = String(cardTitle || "").trim() || "当前作品";
    const changeList = Array.isArray(changes) ? changes : [];

    return new Promise((resolve, reject) => {
      let settled = false;
      const overlay = doc.createElement("div");
      overlay.id = "rph-st-opening-confirm-modal";
      if (isLocalOpening) overlay.dataset.stOpeningKind = "local-opening";
      overlay.style.cssText = "position:fixed;inset:0;z-index:1350;background:rgba(15,23,42,.58);display:flex;align-items:center;justify-content:center;padding:12px;box-sizing:border-box;";

      const dialog = doc.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      dialog.setAttribute("aria-labelledby", "rph-st-opening-confirm-title");
      dialog.style.cssText = `width:min(560px,100%);max-height:min(88vh,760px);overflow:auto;box-sizing:border-box;background:var(--bg-elevated,${bgElevated});color:var(--text-primary,${textPrimary});border:1px solid var(--border-subtle,${borderSubtle});border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:12px;box-shadow:0 18px 44px rgba(0,0,0,.28);`;

      const header = doc.createElement("div");
      header.style.cssText = "display:flex;align-items:flex-start;justify-content:space-between;gap:12px;";
      const titleEl = doc.createElement("strong");
      titleEl.id = "rph-st-opening-confirm-title";
      titleEl.style.cssText = "font-size:15px;line-height:1.4;";
      titleEl.textContent = isLocalOpening ? "确认以本地表单替换第 0 楼正文？" : "确认替换当前开场？";
      const closeBtn = doc.createElement("button");
      closeBtn.type = "button";
      closeBtn.setAttribute("aria-label", "关闭");
      closeBtn.dataset.action = "st-opening-close";
      closeBtn.textContent = "×";
      closeBtn.style.cssText = `flex:0 0 auto;min-width:32px;min-height:32px;padding:0;border:1px solid var(--border-subtle,${borderSubtle});border-radius:8px;background:transparent;color:var(--text-secondary,${textSecondary});font-size:18px;line-height:1;cursor:pointer;`;
      header.append(titleEl, closeBtn);

      const metaEl = doc.createElement("div");
      metaEl.style.cssText = `display:flex;flex-direction:column;gap:4px;font-size:12.5px;line-height:1.5;color:var(--text-secondary,${textSecondary});`;
      const workLine = doc.createElement("span");
      workLine.dataset.stOpeningCardTitle = "";
      workLine.textContent = isLocalOpening
        ? `「${safeTitle}」请求在本档中以表单内容替换第 0 楼正文（仅确认正文）。`
        : `即将替换「${safeTitle}」的当前开场正文与初始变量。`;
      const noModelLine = doc.createElement("span");
      noModelLine.dataset.stOpeningNoModelNotice = "";
      noModelLine.style.cssText = `color:var(--accent,${accent});`;
      noModelLine.textContent = isLocalOpening
        ? "本次为本地表单写入，不调用模型、无生成与费用；请按下方纯文本核对全文。"
        : "本次只是确认是否写入刚生成的结果，不会重新调用模型，也不会再次消耗额度。";
      metaEl.append(workLine, noModelLine);

      const bodyLabel = doc.createElement("div");
      bodyLabel.style.cssText = `font-size:12px;color:var(--text-secondary,${textSecondary});`;
      bodyLabel.textContent = isLocalOpening ? "即将写入的第 0 楼正文全文（按纯文本核对）：" : "即将写入的完整新开场：";

      const bodyPre = doc.createElement("pre");
      bodyPre.dataset.stOpeningText = "";
      bodyPre.style.cssText = `margin:0;padding:10px;border-radius:8px;border:1px solid var(--border-subtle,${borderSubtle});background:var(--bg-surface,${bgSurface});color:var(--text-primary,${textPrimary});max-height:min(38vh,280px);overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12.5px;line-height:1.55;font-family:inherit;`;
      bodyPre.textContent = String(text ?? "");

      let variableSectionEl;
      if (isLocalOpening) {
        const localVarNoteEl = doc.createElement("div");
        localVarNoteEl.dataset.stOpeningLocalVarNotice = "";
        localVarNoteEl.style.cssText = `border:1px solid var(--border-subtle,${borderSubtle});border-radius:8px;padding:8px 10px;background:var(--bg-surface,${bgSurface});font-size:12px;line-height:1.5;color:var(--text-secondary,${textSecondary});`;
        localVarNoteEl.textContent = "说明：本次仅确认替换第 0 楼正文；卡片变量由卡片原动作另行保存，拒绝替换正文不会撤回此前已写入的变量。";
        variableSectionEl = localVarNoteEl;
      } else {
        const detailsEl = doc.createElement("details");
        detailsEl.dataset.stOpeningChanges = "";
        detailsEl.style.cssText = `border:1px solid var(--border-subtle,${borderSubtle});border-radius:8px;padding:8px 10px;background:var(--bg-surface,${bgSurface});`;
        const summaryEl = doc.createElement("summary");
        summaryEl.style.cssText = `cursor:pointer;font-size:12.5px;color:var(--text-primary,${textPrimary});user-select:none;`;
        summaryEl.textContent = changeList.length > 0
          ? `查看变量变化（共 ${changeList.length} 项）`
          : "变量变化（无变更）";
        const changesListEl = doc.createElement("div");
        changesListEl.dataset.stOpeningChangesList = "";
        changesListEl.style.cssText = `margin-top:8px;max-height:160px;overflow:auto;display:flex;flex-direction:column;gap:4px;font-size:12px;line-height:1.45;color:var(--text-secondary,${textSecondary});`;
        if (changeList.length === 0) {
          const emptyEl = doc.createElement("div");
          emptyEl.textContent = "本次不会修改任何变量。";
          changesListEl.append(emptyEl);
        } else {
          for (const item of changeList) {
            const rowEl = doc.createElement("div");
            rowEl.style.cssText = "white-space:pre-wrap;overflow-wrap:anywhere;";
            const key = String(item?.key ?? "");
            const hasBefore = Boolean(item) && Object.hasOwn(item, "before");
            const hasAfter = Boolean(item) && Object.hasOwn(item, "after");
            if (!hasBefore && hasAfter) {
              rowEl.textContent = `[新增] ${key}: ${formatGeneratedOpeningValue(item.after)}`;
            } else if (hasBefore && hasAfter) {
              rowEl.textContent = `[修改] ${key}: ${formatGeneratedOpeningValue(item.before)} → ${formatGeneratedOpeningValue(item.after)}`;
            } else if (hasBefore && !hasAfter) {
              rowEl.textContent = `[删除] ${key}: ${formatGeneratedOpeningValue(item.before)}`;
            } else {
              rowEl.textContent = `[变化] ${key}`;
            }
            changesListEl.append(rowEl);
          }
        }
        detailsEl.append(summaryEl, changesListEl);
        variableSectionEl = detailsEl;
      }

      const actionsEl = doc.createElement("div");
      actionsEl.style.cssText = "display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:2px;";
      const keepBtn = doc.createElement("button");
      keepBtn.type = "button";
      keepBtn.className = "btn-secondary";
      keepBtn.dataset.action = "st-opening-keep";
      keepBtn.textContent = isLocalOpening ? "保留原第 0 楼" : "保留原开场";
      keepBtn.style.cssText = `min-height:38px;padding:8px 14px;border-radius:10px;border:1px solid var(--border-subtle,${borderSubtle});background:var(--bg-surface,${bgSurface});color:var(--text-primary,${textPrimary});font-size:13.5px;font-weight:600;cursor:pointer;`;
      const adoptBtn = doc.createElement("button");
      adoptBtn.type = "button";
      adoptBtn.className = "btn-primary";
      adoptBtn.dataset.action = "st-opening-adopt";
      adoptBtn.textContent = isLocalOpening ? "确认替换第 0 楼" : "使用新开场";
      adoptBtn.style.cssText = `min-height:38px;padding:8px 14px;border-radius:10px;border:1px solid var(--accent,${accent});background:var(--accent,${accent});color:#ffffff;font-size:13.5px;cursor:pointer;`;
      actionsEl.append(keepBtn, adoptBtn);

      dialog.append(header, metaEl, bodyLabel, bodyPre, variableSectionEl, actionsEl);
      overlay.append(dialog);

      const onKeydown = (event) => {
        if (event?.key === "Escape") cancel();
      };
      const onAbort = () => cancel();
      const cleanup = () => {
        doc.removeEventListener?.("keydown", onKeydown);
        signal?.removeEventListener?.("abort", onAbort);
        overlay.remove?.();
      };
      const cancel = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(null);
      };

      overlay.addEventListener?.("click", (event) => {
        if (event?.target === overlay) cancel();
      });
      closeBtn.addEventListener?.("click", cancel);
      keepBtn.addEventListener?.("click", cancel);
      adoptBtn.addEventListener?.("click", () => {
        if (settled || signal?.aborted) {
          cancel();
          return;
        }
        settled = true;
        cleanup();
        if (signal?.aborted) {
          resolve(null);
          return;
        }
        Promise.resolve()
          .then(() => requestApproval({ kind: "st-panel-opening", proposalId }))
          .then((confirmation) => {
            if (signal?.aborted || typeof confirmation !== "string" || !confirmation) return null;
            return confirmation;
          })
          .then(resolve, (error) => {
            if (signal?.aborted) resolve(null);
            else reject(error);
          });
      });

      doc.addEventListener?.("keydown", onKeydown);
      signal?.addEventListener?.("abort", onAbort, { once: true });
      doc.body.append(overlay);
      keepBtn.focus?.();
    });
  }

  let stShellSnapshotListener = null;
  const stShell = createStShellHostProjection({
    dispatchAction: input => play.action(input),
    dispatchCard: input => rpc('stCardBridge', 'dispatch', input),
    onAction: (value, before) => stShellSnapshotListener?.(value, before),
    confirmGeneratedOpening,
    async confirmFooterState({ proposalId, ...review }) {
      // Keep consent in the trusted UI. An author action only opens a review.
      const { container, signal, isCurrent } = review;
      let approved = false;
      const confirmClick = event => {
        if (event.target?.closest?.('[data-footer-state-review-action="confirm"]') && event.isTrusted &&
            container.ownerDocument.visibilityState === 'visible' && isCurrent()) approved = true;
      };
      container.addEventListener('click', confirmClick, true);
      try {
        if (!await reviewFooterStatePatch(review) || !approved || signal.aborted || !isCurrent()) return null;
        const confirmation = await requestApproval({ kind: 'st-footer-state-patch', proposalId });
        return !signal.aborted && isCurrent() ? confirmation : null;
      } finally { container.removeEventListener('click', confirmClick, true); }
    },
    async confirmPanelBook({ proposalId, ...review }) {
      if (!await reviewPanelBookPatch(review) || !review.isCurrent()) return null;
      const confirmation = await requestApproval({ kind: "st-panel-book-patch", proposalId });
      return review.isCurrent() ? confirmation : null;
    },
    async confirmPanelTurn({ proposalId, phase, cardTitle, text, changes, signal }) {
      const allowed = await confirmPanelTurn({ phase, cardTitle, text, changes, signal });
      if (allowed !== true || signal.aborted) return null;
      const kind = phase === "stage" ? "st-panel-turn-stage" : "st-panel-turn";
      const confirmation = await requestApproval({ kind, proposalId });
      return signal.aborted ? null : confirmation;
    }
  });

  function onStShellSnapshot(listener) {
    stShellSnapshotListener = typeof listener === "function" ? listener : null;
  }

  function splitStDisplay(view) {
    if (!view || !view.authorPanel) return view?.html || "";
    try {
      return splitStAuthorPanelDisplay(view);
    } catch {
      return view.html || "";
    }
  }

  function projectAtMessageDisplay({ text, runtimeId = "agent-tavern", rules, lastFloorIndex, depth, cardTitle, data = {}, userName, persona, lastMessageId = lastFloorIndex, templateProtocol } = {}) {
    // Both reading surfaces already count depth from the newest message.
    return projectMessageDisplay(text ?? "", {
      runtimeId,
      rules,
      depth,
      cardTitle,
      data,
      userName,
      persona,
      lastMessageId,
      templateProtocol
    });
  }

  function mountStaticHtmlFrame({ container, html, css = "", themeMode, onDraftFilled }) {
    if (!container) return { unmount() {} };
    const doc = container.ownerDocument;
    const win = doc.defaultView;
    const token = win.crypto?.randomUUID ? win.crypto.randomUUID() : `static-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const draftOptions = staticDisplayDraftOptions(doc, html);
    const iframe = doc.createElement("iframe");
    iframe.className = "play-author-panel-frame";
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.setAttribute("scrolling", "no");
    const resolvedTheme = themeMode || (doc.documentElement?.dataset?.themeMode === "dark" ? "dark" : "light");
    const frameScheme = resolveAuthorColorScheme(`${html ?? ""}\n${css ?? ""}`, resolvedTheme);
    iframe.style.cssText = `display:block;width:100%;height:120px;border:0;background:transparent;overflow:hidden;color-scheme:${frameScheme}`;
    const disabledFallbackCss = '\nbutton[disabled], [aria-disabled="true"] { opacity: 0.48 !important; cursor: not-allowed !important; }\n';
    iframe.srcdoc = buildStaticDisplayDocument({ document: doc, html, css: `${css || ""}${disabledFallbackCss}`, nonce: token, token, themeMode: resolvedTheme });
    const onMessage = (event) => {
      receiveStaticDisplayDraft(event, {
        iframe,
        token,
        options: draftOptions,
        onFill: (text) => {
          const ok = fillStaticDisplayDraft(doc, text);
          if (ok) onDraftFilled?.(text);
          return ok;
        }
      });
      if (event.source === iframe.contentWindow && event.data?.type === "message-display.resize" && event.data.token === token && Number.isFinite(event.data.height) && event.data.height > 0) {
        iframe.style.height = `${Math.max(80, Math.min(24000, Math.round(event.data.height)))}px`;
      }
    };
    win.addEventListener("message", onMessage);
    container.appendChild(iframe);
    const themes = watchPanelTheme(iframe);
    return {
      element: iframe,
      unmount() {
        themes.close();
        win.removeEventListener("message", onMessage);
        iframe.remove();
      }
    };
  }

  async function readPanelPlayer() {
    const res = await uiPrefs.readPersonas();
    const revision = res?.revision;
    const userPersona = res?.userPersona;
    const hasRevision = typeof revision === 'string' && revision.trim().length > 0;
    const isDefault = hasRevision
      && userPersona === undefined
      && res?.activePersonaId === ''
      && Array.isArray(res?.userPersonas)
      && res.userPersonas.length === 0;
    if (isDefault) {
      return { revision, name: undefined, kind: 'default' };
    }
    const rawName = userPersona?.name !== undefined ? userPersona.name : userPersona?.userName;
    const validName = [userPersona?.name, userPersona?.userName]
      .find(value => typeof value === 'string' && value.trim());
    const name = validName !== undefined ? validName : rawName;
    return { revision, name, kind: 'explicit' };
  }

  function mountStPanel({ container, authorPanel, messageId, libraries = "", themeMode, highCompat, playSnapshot, mountStagePanel, onPanelGenerate, onPanelTurnDeclined, onPanelBookSaved, onSwitchHighCompat, onTrustRemote, remoteFeedback, onDiagnostic = () => {} }) {
    const canStage = Boolean(bootSnapshot?.capabilities?.stStage === true);
    return mountStAuthorPanel({
      document: container.ownerDocument,
      target: container,
      authorPanel,
      session: stShell.session,
      readOpeningPlayer: readPanelPlayer,
      readGrants: cardUi.read,
      loadPanelResource: cardUi.loadPanelResource,
      ...(canStage ? { stStage } : {}),
      ...(canStage && typeof mountStagePanel === "function" ? { mountStagePanel } : {}),
      ...(playSnapshot ? { playSnapshot } : {}),
      messageId,
      libraries,
      ...(typeof highCompat === "boolean" ? { highCompat } : {}),
      ...(typeof onPanelGenerate === "function" ? { onPanelGenerate } : {}),
      ...(typeof onPanelTurnDeclined === "function" ? { onPanelTurnDeclined } : {}),
      ...(typeof onPanelBookSaved === "function" ? { onPanelBookSaved } : {}),
      ...(typeof onSwitchHighCompat === "function" ? { onSwitchHighCompat } : {}),
      remoteFeedback,
      ...(typeof onTrustRemote === "function" ? { onTrustRemote } : {}),
      ...(themeMode ? { themeMode } : {}),
      onDiagnostic
    });
  }

  function mountStStageAppFrame({ container, app, playSnapshot, messageId, libraries = "", themeMode, autoSendAllowed = false, onDraft, onAutoSend, onPanelGenerate, onWorldbookUpdated, onToast, onDiagnostic = () => {} }) {
    return mountStStageApp({
      document: container.ownerDocument,
      container,
      app,
      messageId,
      snapshot: playSnapshot,
      stStage,
      session: stShell.session,
      libraries,
      themeMode,
      autoSendAllowed,
      onDraft,
      onAutoSend,
      onPanelGenerate,
      onWorldbookUpdated,
      onToast,
      onDiagnostic
    });
  }

  function networkAuthFor(playSnapshot, authRevision = 0) {
    return playSnapshot?.cardUiIdentity
      ? { card: playSnapshot.cardUiIdentity, service: cardUi, revision: authRevision }
      : undefined;
  }

  function mountAtMessagePanels({ container, authorPanels, playSnapshot, messageId, dispatch, authRevision = 0, themeMode, onDiagnostic = () => {} }) {
    return mountMessageAuthorPanels({
      document: container.ownerDocument,
      target: container,
      authorPanels,
      ...(bootSnapshot?.capabilities?.stStage === true ? { stStage } : {}),
      play: playSnapshot,
      ...(messageId ? { messageId } : {}),
      dispatch,
      networkAuthorization: networkAuthFor(playSnapshot, authRevision),
      ...(themeMode ? { themeMode } : {}),
      onDiagnostic
    });
  }

  function mountAtOriginalUi({ container, playSnapshot, dispatch, authRevision = 0, themeMode, localOnly, onLocalOnly, remoteFeedback, onDiagnostic = () => {} }) {
    return mountOriginalCardUi({
      document: container.ownerDocument,
      target: container,
      value: playSnapshot.originalUi,
      play: playSnapshot,
      localOnly, onLocalOnly,
      ...(remoteFeedback ? { remoteFeedback } : {}),
      dispatch,
      networkAuthorization: networkAuthFor(playSnapshot, authRevision),
      ...(themeMode ? { themeMode } : {}),
      onDiagnostic
    });
  }

  function mountAtHelperScripts({ container, playSnapshot, dispatch, authRevision = 0, themeMode, onDiagnostic = () => {} }) {
    return createOriginalHelperRuntime({
      document: container.ownerDocument,
      target: container,
      play: playSnapshot,
      dispatch,
      networkAuthorization: networkAuthFor(playSnapshot, authRevision),
      ...(themeMode ? { themeMode } : {}),
      onDiagnostic
    });
  }

  function detectOriginalUiNetworkResources(originalUi, doc = globalThis.document) {
    if (!originalUi || !doc?.defaultView?.DOMParser) return [];
    try {
      return originalUiNetworkResources(originalUi, doc);
    } catch {
      return [];
    }
  }

  async function importCardFile(file, runtimeId = "sillytavern") {
    const ext = String(file?.name || "").split(".").at(-1)?.toLowerCase();
    if (!["json", "png", "charx"].includes(ext)) {
      throw makeError("仅支持导入 .png、.json 或 .charx 角色卡文件", { code: "CARD_IMPORT_FORMAT" });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    let payload;
    if (ext === "json") {
      try {
        payload = { format: "json", payload: JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/, "")), runtimeId };
      } catch {
        throw makeError("JSON 角色卡解析失败，请检查文件格式", { code: "CARD_IMPORT_JSON" });
      }
    } else {
      payload = { format: ext, base64: bytesToBase64(bytes), runtimeId };
    }
    return cardImport("import", payload);
  }

  async function preflightCardFile(file) {
    const ext = String(file?.name || "").split(".").at(-1)?.toLowerCase();
    if (!["json", "png", "charx"].includes(ext)) throw makeError("不支持该格式", { code: "CARD_IMPORT_FORMAT" });
    const bytes = new Uint8Array(await file.arrayBuffer());
    let payload;
    if (ext === "json") {
      try {
        payload = { format: "json", payload: JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/, "")) };
      } catch {
        throw makeError("JSON 角色卡解析失败", { code: "CARD_IMPORT_JSON" });
      }
    } else {
      payload = { format: ext, base64: bytesToBase64(bytes) };
    }
    return cardImport("preflight", payload);
  }

  async function exportPortableBackupZip(input = {}) {
    const payload = input && typeof input === "object" && input.scope
      ? input
      : { scope: "machine", ...(input && typeof input === "object" ? input : {}) };
    return portableBackup("export", payload);
  }

  async function inspectPortableBackupZip(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return portableBackup("inspectRestore", { base64: bytesToBase64(bytes) });
  }

  async function restorePortableBackupZip(input) {
    return portableBackup("restore", input);
  }

  async function hydrateAll({ onFirstScreen } = {}) {
    const boot = await readBootstrap();
    const runtimeIds = Array.isArray(boot?.runtimeIds) && boot.runtimeIds.length
      ? boot.runtimeIds
      : ["sillytavern", "agent-tavern", "cooperative-rp-runtime"];

    const [worksRes, groupsRes, modelSettingsRes, modelDefaultRes, slotsRes] = await Promise.allSettled([
      listWorksForRuntimes(runtimeIds), library.listGroups(),
      boot?.capabilities?.modelSettings ? modelSettings.read() : Promise.resolve(null),
      boot?.capabilities?.modelDefault ? modelDefault.readDefault() : Promise.resolve(null),
      boot?.capabilities?.modelSlots ? slots.read() : Promise.resolve(null)
    ]);
    if (onFirstScreen) await onFirstScreen({ boot,
      works: worksRes.status === 'fulfilled' ? worksRes.value : [],
      modelSettings: modelSettingsRes.status === 'fulfilled' ? modelSettingsRes.value : null,
      modelDefault: modelDefaultRes.status === 'fulfilled' ? modelDefaultRes.value : null,
      slots: slotsRes.status === 'fulfilled' ? slotsRes.value : null });
    const [
      engineConfigRes,
      writingPresetsRes,
      mediaReadRes,
      mediaSettingsRes,
      sceneAudioReadRes,
      sceneAudioLibRes,
      translationReadRes,
      translationSettingsRes,
      usageRes,
      contextInsightSettingsRes,
      contextInsightSevenDayRes,
      webResearchSettingsRes,
      visionBridgeSettingsRes,
      lwTrainerSettingsRes,
      personalMemoryListRes,
      personalMemoryTrashRes,
      personalMemorySettingsRes,
      stRenderDepthRes,
      atRenderDepthRes
    ] = await Promise.allSettled([
      engineConfig.read(),
      boot?.capabilities?.writingPresets ? writingPresets.list() : Promise.resolve(null),
      boot?.capabilities?.mediaPlugins ? mediaPlugins.read() : Promise.resolve(null),
      boot?.capabilities?.mediaPlugins?.settings ? mediaPlugins.readSettings() : Promise.resolve(null),
      boot?.capabilities?.sceneAudio ? sceneAudio.read() : Promise.resolve(null),
      boot?.capabilities?.sceneAudio ? sceneAudio.library() : Promise.resolve(null),
      boot?.capabilities?.translation ? translation.read() : Promise.resolve(null),
      boot?.capabilities?.translation ? translation.readSettings() : Promise.resolve(null),
      boot?.capabilities?.modelUsage ? usage.read() : Promise.resolve(null),
      contextInsight.readSettings(),
      contextInsight.readSevenDay({}),
      webResearch.readSettings(),
      visionBridge.readSettings(),
      lwTrainer.readSettings(),
      personalMemory.list({}),
      personalMemory.listTrash(),
      personalMemory.readSettings(),
      engineConfig.readRenderDepth({ runtimeId: "sillytavern" }),
      engineConfig.readRenderDepth({ runtimeId: "agent-tavern" })
    ]);

    const val = (settled) => (settled.status === "fulfilled" ? settled.value : null);

    return {
      boot,
      works: val(worksRes) || [],
      groups: val(groupsRes),
      modelSettings: val(modelSettingsRes),
      modelDefault: val(modelDefaultRes),
      slots: val(slotsRes),
      engineConfig: val(engineConfigRes),
      renderDepths: {
        sillytavern: val(stRenderDepthRes),
        "agent-tavern": val(atRenderDepthRes)
      },
      writingPresets: val(writingPresetsRes),
      mediaPlugins: { read: val(mediaReadRes), settings: val(mediaSettingsRes) },
      sceneAudio: { read: val(sceneAudioReadRes), library: val(sceneAudioLibRes) },
      translation: { read: val(translationReadRes), settings: val(translationSettingsRes) },
      usage: val(usageRes),
      contextInsight: { settings: val(contextInsightSettingsRes), sevenDay: val(contextInsightSevenDayRes) },
      webResearch: { settings: val(webResearchSettingsRes) },
      visionBridge: { settings: val(visionBridgeSettingsRes) },
      lwTrainer: { settings: val(lwTrainerSettingsRes) },
      personalMemory: {
        entries: val(personalMemoryListRes)?.entries || [],
        trash: val(personalMemoryTrashRes)?.items || [],
        settings: val(personalMemorySettingsRes)
      }
    };
  }

  const feedback = {
    createPackage: (input) => rpc("feedback", "createPackage", input)
  };

  const workshopSkills = {
    createDraft: (input) => rpc("workshopSkills", "createDraft", input),
    listDrafts: (input) => optionalRpc("workshopSkills", "listDrafts", input),
    adoptLwDraft: (input) => rpc("workshopSkills", "adoptLwDraft", input),
    readCard: (input) => rpc("workshopSkills", "readCard", input),
    saveCard: (input) => rpc("workshopSkills", "saveCard", input),
    audit: (input) => rpc("workshopSkills", "audit", input),
    grill: (input) => rpc("workshopSkills", "grill", input),
    answerGrill: (input) => rpc("workshopSkills", "answerGrill", input),
    brief: (input) => optionalRpc("workshopSkills", "brief", input),
    play: (input) => rpc("workshopSkills", "play", input),
    playIssues: (input) => optionalRpc("workshopSkills", "playIssues", input),
    planGoal: (input) => rpc("workshopSkills", "planGoal", input),
    goalStatus: (input) => optionalRpc("workshopSkills", "goalStatus", input),
    goal: (input, confirmation) => rpc("workshopSkills", "goal", input, confirmation ? { headers: { "x-desktop02-approval": confirmation } } : {}),
    pauseGoal: (input) => rpc("workshopSkills", "pauseGoal", input),
    resumeGoal: (input, confirmation) => rpc("workshopSkills", "resumeGoal", input, confirmation ? { headers: { "x-desktop02-approval": confirmation } } : {}),
    cancelGoal: (input) => rpc("workshopSkills", "cancelGoal", input),
    goalCheckpoint: (input) => rpc("workshopSkills", "goalCheckpoint", input),
    applyGoal: (input, confirmation) => rpc("workshopSkills", "applyGoal", input, confirmation ? { headers: { "x-desktop02-approval": confirmation } } : {}),
    research: (input) => rpc("workshopSkills", "research", input),
    proposeResearch: (input) => rpc("workshopSkills", "proposeResearch", input),
    novelImport: (input) => rpc("workshopSkills", "novelImport", input),
    novelRead: (input) => rpc("workshopSkills", "novelRead", input),
    novelPreview: (input) => rpc("workshopSkills", "novelPreview", input),
    novelExtract: (input) => rpc("workshopSkills", "novelExtract", input),
    novelConfirm: (input, confirmation) => rpc("workshopSkills", "novelConfirm", input, confirmation ? { headers: { "x-desktop02-approval": confirmation } } : {}),
    novelReject: (input) => rpc("workshopSkills", "novelReject", input),
    proposeExtract: (input) => rpc("workshopSkills", "proposeExtract", input),
    authorMemory: (input) => rpc("workshopSkills", "authorMemory", input),
    memory: (input) => optionalRpc("workshopSkills", "memory", input),
    auditWorkshopHealth: (input) => rpc("workshopSkills", "auditWorkshopHealth", input),
    scaffoldWorkshopProject: (input) => rpc("workshopSkills", "scaffoldWorkshopProject", input),
    openWorkshopProject: (input) => rpc("workshopSkills", "openWorkshopProject", input),
    readConfig: (input) => rpc("workshopSkills", "readConfig", input),
    patchConfig: (input) => rpc("workshopSkills", "patchConfig", input),
    listSources: (input) => rpc("workshopSkills", "listSources", input),
    readSource: (input) => rpc("workshopSkills", "readSource", input),
    saveSource: (input) => rpc("workshopSkills", "saveSource", input),
    stageWorkshopCover: (input) => rpc("workshopSkills", "stageWorkshopCover", input),
    exportWorkshopProject: (input) => rpc("workshopSkills", "exportWorkshopProject", input),
    readOperation: (input) => rpc("workshopSkills", "readOperation", input),
    readMaterial: (input) => rpc("workshopSkills", "readMaterial", input),
    auditPublication: (input) => rpc("workshopSkills", "auditPublication", input)
  };

  function migrationCall(method, input = {}, controls = {}) {
    return postJson(getMigrationEndpoint(), { instanceId, method, input }, controls);
  }

  const externalMigration = {
    getCapabilities() {
      const cfg = getMigrationConfig();
      return {
        available: Boolean(cfg && typeof cfg.endpoint === "string" && cfg.endpoint),
        endpoint: cfg?.endpoint || "/api/rph-0.2/external-migration",
        methods: Array.isArray(cfg?.methods) ? [...cfg.methods] : [],
        maxFileBytes: Number(cfg?.maxFileBytes) > 0 ? Number(cfg.maxFileBytes) : 16 * 1024 * 1024,
        memoryExecution: {
          import: Boolean(cfg?.memoryExecution?.import),
          rebuild: Boolean(cfg?.memoryExecution?.rebuild)
        }
      };
    },
    inspect(input = {}, controls = {}) {
      const payload = {};
      if (typeof input.base64 === "string") payload.base64 = input.base64;
      else if (typeof input.text === "string") payload.text = input.text;
      return migrationCall("inspect", payload, controls);
    },
    async inspectFile(file, controls = {}) {
      if (!file) throw makeError("请先选择要导入的外部文件", { code: "MIGRATION_INPUT" });
      const maxBytes = this.getCapabilities().maxFileBytes;
      if (typeof file.size === "number" && file.size > maxBytes) {
        const mb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
        throw makeError(`文件体积超过上限（最大 ${mb} MiB），请拆小或核对文件后再试`, { code: "MIGRATION_SIZE", status: 413 });
      }
      const bytes = file instanceof Uint8Array
        ? file
        : new Uint8Array(typeof file.arrayBuffer === "function" ? await file.arrayBuffer() : file);
      if (bytes.byteLength > maxBytes) {
        const mb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
        throw makeError(`文件体积超过上限（最大 ${mb} MiB）`, { code: "MIGRATION_SIZE", status: 413 });
      }
      return this.inspect({ base64: bytesToBase64(bytes) }, controls);
    },
    preview({ inspectionId, branchId, offset, limit } = {}, controls = {}) {
      const payload = { inspectionId };
      if (branchId !== undefined && branchId !== null && branchId !== "") payload.branchId = branchId;
      if (Number.isInteger(offset) && offset >= 0) payload.offset = offset;
      if (Number.isInteger(limit) && limit > 0) payload.limit = limit;
      return migrationCall("preview", payload, controls);
    },
    planChat({ inspectionId, runtimeId, workId, sessionId } = {}, controls = {}) {
      const payload = { inspectionId, runtimeId, workId };
      if (typeof sessionId === "string" && sessionId.trim()) payload.sessionId = sessionId.trim();
      return migrationCall("planChat", payload, controls);
    },
    async commitChat({ inspectionId, planId, confirmation } = {}, controls = {}) {
      const ticket = typeof confirmation === "string" && confirmation
        ? confirmation
        : await requestApproval({ kind: "migration-chat", proposalId: planId });
      return migrationCall("commitChat", { inspectionId, planId, confirmed: true, confirmation: ticket }, controls);
    },
    planAsset({ inspectionId, name, scope, enabled } = {}, controls = {}) {
      return migrationCall("planAsset", { inspectionId, name, scope, enabled: Boolean(enabled) }, controls);
    },
    async commitAsset({ inspectionId, planId, confirmation } = {}, controls = {}) {
      const ticket = typeof confirmation === "string" && confirmation
        ? confirmation
        : await requestApproval({ kind: "migration-asset", proposalId: planId });
      return migrationCall("commitAsset", { inspectionId, planId, confirmed: true, confirmation: ticket }, controls);
    },
    previewMemory({ handoffId, offset, limit } = {}, controls = {}) {
      const payload = { handoffId };
      if (Number.isInteger(offset) && offset >= 0) payload.offset = offset;
      if (Number.isInteger(limit) && limit > 0) payload.limit = limit;
      return migrationCall("previewMemory", payload, controls);
    },
    async confirmMemory({ handoffId, action, confirmation } = {}, controls = {}) {
      const ticket = typeof confirmation === "string" && confirmation
        ? confirmation
        : await requestApproval({ kind: "migration-memory", proposalId: handoffId });
      return migrationCall("confirmMemory", { handoffId, action, confirmed: true, confirmation: ticket }, controls);
    }
  };

  const lwPackageBase = bootstrap.lwPackageEndpoint || "/api/rph-0.2/lw-package";
  const lwStageBase = bootstrap.lwStageEndpoint || "/api/rph-0.2/lw-stage";

  async function postLwJson(url, body, controls = {}) {
    let response;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          ...(controls.headers || {})
        },
        body: JSON.stringify(body),
        ...(controls.signal ? { signal: controls.signal } : {})
      });
    } catch (cause) {
      if (cause?.name === "AbortError" || controls.signal?.aborted) {
        throw makeError("已中止当前请求", { code: "REQUEST_ABORTED", aborted: true, cause });
      }
      throw makeError("暂时无法连接到本地服务，请稍候重试", { code: "RPH_02_NO_RECEIPT", cause });
    }
    const reply = await response.json().catch(() => null);
    if (!response.ok || reply?.ok === false) {
      const errObj = reply?.error || {};
      throw makeError(errObj.message || `本地服务操作失败 (${response.status})`, {
        ...errObj,
        code: errObj.code || "DESKTOP_02_FAILED",
        status: response.status,
        unsupported: isUnsupportedError({ ...errObj, status: response.status })
      });
    }
    if (!reply || typeof reply !== "object") return reply;
    return Object.hasOwn(reply, "value") ? reply.value : reply;
  }

  const lwPackage = {
    async inspectPackage(file, controls = {}) {
      const fileName = String(file?.name || "package.rphpack");
      const ext = fileName.split(".").at(-1)?.toLowerCase();
      if (!["png", "rphpack"].includes(ext)) {
        throw makeError("LW 作品包仅支持 .png 或 .rphpack 文件", { code: "LW_PACKAGE_FORMAT" });
      }
      const maxPackageBytes = 128 * 1024 * 1024;
      if (typeof file?.size === "number") {
        if (file.size <= 0) {
          throw makeError("作品包文件为空，无法导入", { code: "LW_PACKAGE_EMPTY" });
        }
        if (file.size > maxPackageBytes) {
          throw makeError("作品包体积超过前端安全上限（128 MiB），已拦截以防内存溢出", { code: "LW_PACKAGE_TOO_LARGE" });
        }
      }
      let response;
      try {
        response = await fetchImpl(`${lwPackageBase}/inspect`, {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "content-type": "application/octet-stream",
            "x-rph-file-name": encodeURIComponent(fileName),
            ...(controls.headers || {})
          },
          body: file,
          ...(controls.signal ? { signal: controls.signal } : {})
        });
      } catch (cause) {
        if (cause?.name === "AbortError" || controls.signal?.aborted) {
          throw makeError("已中止作品包体检", { code: "REQUEST_ABORTED", aborted: true, cause });
        }
        throw makeError("暂时无法连接到本地服务，请稍候重试", { code: "RPH_02_NO_RECEIPT", cause });
      }
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.ok === false) {
        const err = payload?.error || {};
        throw makeError(err.message || `作品包体检失败（HTTP ${response.status}）`, {
          code: err.code || (response.status === 404 ? "LW_PACKAGE_UNSUPPORTED" : "LW_PACKAGE_INSPECT_FAILED"),
          status: response.status,
          details: err
        });
      }
      return payload && Object.hasOwn(payload, "value") ? payload.value : payload;
    },
    installPackage: ({ stageId, expectedRevision }, controls = {}) =>
      postLwJson(`${lwPackageBase}/install`, { instanceId, stageId, expectedRevision }, controls),
    async listIssues(controls = {}) {
      let response;
      try {
        response = await fetchImpl(`${lwPackageBase}/issues`, {
          method: "GET",
          credentials: "same-origin",
          ...(controls.signal ? { signal: controls.signal } : {})
        });
      } catch {
        return { issues: [] };
      }
      if (!response.ok) return { issues: [] };
      const payload = await response.json().catch(() => null);
      return (payload && Object.hasOwn(payload, "value") ? payload.value : payload) ?? { issues: [] };
    },
    async listAnchors(workId, controls = {}) {
      const id = String(workId || "").trim();
      if (!id) return [];
      let response;
      try {
        response = await fetchImpl(`${lwPackageBase}/anchors?workId=${encodeURIComponent(id)}`, {
          method: "GET",
          credentials: "same-origin",
          ...(controls.signal ? { signal: controls.signal } : {})
        });
      } catch {
        return [];
      }
      if (!response.ok) return [];
      const payload = await response.json().catch(() => null);
      const unwrapped = payload && Object.hasOwn(payload, "value") ? payload.value : payload;
      return Array.isArray(unwrapped?.anchors) ? unwrapped.anchors : [];
    },
    async openAnchor({ workId, anchorId, actorId = null }, controls = {}) {
      const current = navigation.capture();
      const res = await postLwJson(
        `${lwPackageBase}/open`,
        { instanceId, workId, anchorId, actorId: actorId == null || actorId === "" ? null : String(actorId) },
        controls
      );
      if (!current()) throw makeError('原档已切换。', { code: 'PLAY_ARCHIVE_RETIRED' });
      return res?.snapshot ?? res;
    }
  };

  const localPlugins = {
    readExecution: () => rpc("localPlugins", "readExecution", {}),
    setExecution: ({ enabled, expectedRevision }) => rpc("localPlugins", "setExecution", { enabled, expectedRevision }),
    listPublic: () => optionalRpc("localPlugins", "listPublic", {}),
    listBundled: () => optionalRpc("localPlugins", "listBundled", {}),
    installBundled: ({ id }) => rpc("localPlugins", "installBundled", { id }),
    install: (input) => rpc("localPlugins", "install", input),
    enable: ({ id, review }) => rpc("localPlugins", "enable", { id, review }),
    disable: ({ id }) => rpc("localPlugins", "disable", { id }),
    uninstall: ({ id }) => rpc("localPlugins", "uninstall", { id }),
    async installZip(file, controls = {}) {
      if (!bootSnapshot?.capabilities?.localPlugins) {
        throw makeError("当前环境未启用第三方本地插件能力", { code: "PLUGIN_UNAVAILABLE" });
      }
      const maxZipBytes = 67_108_864;
      if (!file || (typeof file.size === "number" && file.size <= 0)) {
        throw makeError("请选择非空的本地插件 ZIP 压缩包", { code: "ZIP_EMPTY" });
      }
      if (typeof file.size === "number" && file.size > maxZipBytes) {
        throw makeError("本地插件 ZIP 体积超过上限（64 MiB）", { code: "ZIP_LIMIT" });
      }
      let response;
      try {
        response = await fetchImpl("/api/rph-0.2/local-plugins/install-zip", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "content-type": "application/octet-stream",
            ...(controls.headers || {})
          },
          body: file,
          ...(controls.signal ? { signal: controls.signal } : {})
        });
      } catch (cause) {
        if (cause?.name === "AbortError" || controls.signal?.aborted) {
          throw makeError("已中止上传本地插件包", { code: "REQUEST_ABORTED", aborted: true, cause });
        }
        throw makeError("未能收到安装回执，请先刷新本地插件列表核实状态，切勿重复上传", { code: "RPH_02_NO_RECEIPT", cause });
      }
      const payload = await response.json().catch(() => null);
      if (!response.ok || payload?.ok === false) {
        const err = payload?.error || {};
        throw makeError(err.message || `安装本地插件失败（HTTP ${response.status}）`, {
          ...err,
          code: err.code || (response.status === 413 ? "ZIP_LIMIT" : "PLUGIN_OPERATION_FAILED"),
          status: response.status
        });
      }
      return payload && Object.hasOwn(payload, "value") ? payload.value : payload;
    }
  };

  const lwStage = {
    mount: (input, controls = {}) => postLwJson(`${lwStageBase}/mount`, { instanceId, ...input }, controls),
    request: (input, controls = {}) => postLwJson(`${lwStageBase}/request`, { instanceId, ...input }, controls),
    resolveMedia: (input, controls = {}) => postLwJson(`${lwStageBase}/resolve-media`, { instanceId, ...input }, controls),
    unmount: (input, controls = {}) => postLwJson(`${lwStageBase}/unmount`, { instanceId, ...input }, controls)
  };

  return Object.freeze({
    bootstrap,
    props,
    getBoot: () => bootSnapshot,
    rpc,
    optionalRpc,
    cardImport,
    workshop,
    cardBlocks,
    uiCapabilities,
    requestApproval,
    portableBackup,
    hydrateAll,
    fetchCoverDataUrl,
    importCardFile,
    preflightCardFile,
    exportPortableBackupZip,
    inspectPortableBackupZip,
    restorePortableBackupZip,
    stShell,
    clearStPanelCaches: () => stShell.session?.clearPanelCaches?.(),
    onStShellSnapshot,
    splitStDisplay,
    projectAtMessageDisplay,
    mountStaticHtmlFrame,
    panelThemeVariables,
    mountStPanel,
    mountStStageAppFrame,
    mountStSessionTemplate: createStSessionTemplateMount(stShell.session, cardUi, readPanelPlayer),
    mountAtMessagePanels,
    mountAtOriginalUi,
    mountAtHelperScripts,
    detectOriginalUiNetworkResources,
    modelSettings,
    modelDefault,
    slots,
    library,
    play,
    workshopTrial,
    sessionManagement,
    originalCardWorkshop,
    agents,
    engineConfig,
    writingPresets,
    archive,
    memory,
    mediaPlugins,
    sceneAudio,
    translation,
    usage,
    requestInspector,
    atDryRun,
    workshopPrecheck,
    stPanelGeneration,
    stStage,
    getMaintenanceClient,
    contextInsight,
    webResearch,
    visionBridge,
    lwTrainer,
    personalMemory,
    feedback,
    workshopSkills,
    storyBook,
    cardUpgrade,
    externalMigration,
    lwPackage,
    lwStage,
    localPlugins,
    uiPrefs,
    cardUi,
    toBackendRuntimeId,
    toUiSystemId,
    isUnsupportedError
  });
}
