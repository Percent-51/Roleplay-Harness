// official-runtime-names.mjs
var OFFICIAL_RUNTIME_NAMES = Object.freeze({
  sillytavern: "SillyTavern",
  "agent-tavern": "Agent-Tavern",
  "cooperative-rp-runtime": "Living-World",
  "social-chat-runtime": "Live-Chat"
});
function officialRuntimeLabel(id2) {
  return OFFICIAL_RUNTIME_NAMES[["dsh-tavern", "agent-tavern-runtime"].includes(id2) ? "agent-tavern" : id2] ?? "\u672A\u90E8\u7F72\u7684\u8FD0\u884C\u7CFB\u7EDF";
}

// three-runtime-policy.mjs
var RUNTIME_LABELS = Object.freeze({
  ...OFFICIAL_RUNTIME_NAMES,
  "dsh-tavern": officialRuntimeLabel("dsh-tavern"),
  "agent-tavern-runtime": officialRuntimeLabel("agent-tavern-runtime")
});
var SUPPORTED_RUNTIME_IDS = Object.freeze(Object.keys(RUNTIME_LABELS));
var DEFAULT_RUNTIME_IDS = Object.freeze(["sillytavern", "dsh-tavern", "cooperative-rp-runtime"]);
var THREE_RUNTIME_PROFILE = "three-runtime-02";
function resolveRuntimeIds(ids = DEFAULT_RUNTIME_IDS, profile = THREE_RUNTIME_PROFILE) {
  if (profile !== THREE_RUNTIME_PROFILE || !Array.isArray(ids) || ![3, 4].includes(ids.length) || new Set(ids).size !== ids.length || !ids.includes("sillytavern") || !ids.includes("cooperative-rp-runtime") || ids.filter((id2) => ["dsh-tavern", "agent-tavern", "agent-tavern-runtime"].includes(id2)).length !== 1 || ids.some((id2) => !SUPPORTED_RUNTIME_IDS.includes(id2)) || ids.length === 4 && !ids.includes("social-chat-runtime")) {
    throw Object.assign(new TypeError("\u8FD0\u884C\u7CFB\u7EDF\u516C\u544A\u9700\u8981\u7ECF\u5178\u9152\u9986\u3001Agent\u9152\u9986\u4E0E\u6D3B\u4E16\u754C\uFF1B\u7FA4\u804A\u4E3A\u53EF\u9009\u7B2C\u56DB\u69FD"), { code: "RPH_02_RUNTIME_UNSUPPORTED" });
  }
  if (ids.length === 3 && ids.includes("dsh-tavern")) return DEFAULT_RUNTIME_IDS;
  return Object.freeze([
    "sillytavern",
    ids.find((id2) => ["agent-tavern", "agent-tavern-runtime", "dsh-tavern"].includes(id2)),
    "cooperative-rp-runtime",
    ...ids.includes("social-chat-runtime") ? ["social-chat-runtime"] : []
  ]);
}

// runtime-registry.mjs
var RUNTIME_LABELS2 = Object.freeze({
  rph: "\u65E7\u5361\u517C\u5BB9",
  sillytavern: "SillyTavern",
  "dsh-tavern": "Agent-Tavern",
  "agent-tavern": "Agent-Tavern"
});
var SUPPORTED_RUNTIME_IDS2 = Object.freeze(Object.keys(RUNTIME_LABELS2));
var DEFAULT_RUNTIME_IDS2 = Object.freeze(["rph", "sillytavern"]);
function runtimeLabel(runtimeId) {
  return RUNTIME_LABELS2[runtimeId] ?? officialRuntimeLabel(runtimeId);
}
function resolveRuntimeIds2(runtimeIds = DEFAULT_RUNTIME_IDS2, runtimeProfile) {
  if (runtimeProfile === "three-runtime-02") return resolveRuntimeIds(runtimeIds, runtimeProfile);
  if (runtimeProfile !== void 0 && runtimeProfile !== "cooperative-fixed") throw new TypeError("Unknown runtime profile");
  const allowed = runtimeProfile === "cooperative-fixed" ? [...SUPPORTED_RUNTIME_IDS2, "cooperative-rp-runtime"] : SUPPORTED_RUNTIME_IDS2;
  if (!Array.isArray(runtimeIds) || runtimeIds.length === 0 || runtimeIds.some((id2) => !allowed.includes(id2)) || new Set(runtimeIds).size !== runtimeIds.length) {
    throw new TypeError("runtimeIds must be a non-empty unique list of approved runtime IDs");
  }
  return Object.freeze([...runtimeIds]);
}

// RuntimeShell.tsx
import { useEffect, useLayoutEffect as useLayoutEffect2, useRef as useRef2, useState as useState2, useSyncExternalStore } from "react";

// view-policy.mjs
function nativeViewUrl(value, shellOrigin = null) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("\u539F\u751F\u754C\u9762\u5730\u5740\u65E0\u6548\u3002");
  }
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.username || url.password || ["3080", "3181", "3280"].includes(url.port)) {
    throw new Error("\u539F\u751F\u754C\u9762\u5FC5\u987B\u4F7F\u7528\u672C\u6279\u72EC\u7ACB\u7684\u672C\u673A\u670D\u52A1\uFF0C\u4E0D\u80FD\u8FDE\u63A5\u65E7\u5B9E\u4F8B\u6216\u5916\u90E8\u7AD9\u70B9\u3002");
  }
  if (shellOrigin && url.origin === shellOrigin) throw new Error("\u539F\u751F\u754C\u9762\u4E0E\u5BA2\u6237\u7AEF\u9700\u8981\u72EC\u7ACB\u6765\u6E90\uFF0C\u907F\u514D\u5B58\u50A8\u548C\u5BBF\u4E3B\u6743\u9650\u6DF7\u7528\u3002");
  return url.href;
}

// restored-play-sessions.mjs
var object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var id = (value) => typeof value === "string" && !!value.trim();
function partitionResumeSessions(rows, work) {
  const fail = () => {
    throw Object.assign(new Error("\u4F1A\u8BDD\u5217\u8868\u8EAB\u4EFD\u6216\u6062\u590D\u72B6\u6001\u65E0\u6548\u3002"), {
      code: "INVALID_RUNTIME_REPLY",
      publicMessage: "\u4F1A\u8BDD\u5217\u8868\u8EAB\u4EFD\u6216\u6062\u590D\u72B6\u6001\u65E0\u6548\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6\u539F\u76EE\u5F55\u3002"
    });
  };
  if (!Array.isArray(rows)) fail();
  const seen = /* @__PURE__ */ new Set(), sessions = [], unavailableSessions = [];
  for (const row of rows) {
    if (!object(row) || !id(row.sessionId) || row.workId !== work.workId || seen.has(row.sessionId) || Object.hasOwn(row, "runtimeId") && row.runtimeId !== work.runtimeId || ["draftOnly", "canResume"].some((key) => Object.hasOwn(row, key) && typeof row[key] !== "boolean")) fail();
    seen.add(row.sessionId);
    (row.draftOnly === true || row.canResume === false ? unavailableSessions : sessions).push(row);
  }
  return { sessions, unavailableSessions };
}

// controller.mjs
var issue = (error, operation, runtimeId) => ({
  operation,
  runtimeId,
  code: error?.code ?? "RUNTIME_REQUEST_FAILED",
  message: error?.publicMessage ?? "\u8FD0\u884C\u7CFB\u7EDF\u8BF7\u6C42\u5931\u8D25\u3002\u8BF7\u68C0\u67E5\u8FD0\u884C\u72B6\u6001\uFF1B\u539F\u59CB\u9519\u8BEF\u5DF2\u4EA4\u5BBF\u4E3B\u8BCA\u65AD\u3002",
  retryable: error?.retryable === true,
  ...operation === "closeManager" && error?.managementReleased === true ? { managementReleased: true } : {}
});
var invalid = (message) => Object.assign(new Error(message), { code: "INVALID_RUNTIME_REPLY", publicMessage: message });
var keyOf = (row) => JSON.stringify([row.runtimeId, row.workId]);
function createRuntimeShellController({ service, storage = null, onDiagnostic = () => {
}, runtimeIds, runtimeProfile }) {
  const enabledRuntimeIds = resolveRuntimeIds2(runtimeIds, runtimeProfile);
  const listeners = /* @__PURE__ */ new Set();
  let disposed = false;
  let epoch = 0;
  let catalogEpoch = 0;
  let managerRecoveryUrl = null;
  let state = {
    runtimeIds: enabledRuntimeIds,
    catalog: Object.fromEntries(enabledRuntimeIds.map((id2) => [id2, { status: "idle", works: [], unavailableWorks: [], runtime: null, error: null, stale: false }])),
    selected: null,
    sessions: [],
    unavailableSessions: [],
    sessionsStatus: "idle",
    sessionsError: null,
    active: null,
    manager: null,
    operation: null,
    error: null,
    notice: null,
    last: null
  };
  const publish = (patch) => {
    if (disposed) return;
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const diagnose = (error, operation, runtimeId) => {
    try {
      onDiagnostic({ error, operation, runtimeId });
    } catch {
    }
    return issue(error, operation, runtimeId);
  };
  const call = async (method, input) => {
    if (typeof service?.[method] !== "function") throw Object.assign(new Error("\u8FD0\u884C\u7CFB\u7EDF\u5C1A\u672A\u63A5\u5165\uFF0C\u8BF7\u68C0\u67E5\u5BA2\u6237\u7AEF\u5BBF\u4E3B\u914D\u7F6E\u3002"), { code: "RUNTIME_UNAVAILABLE", publicMessage: "\u8FD0\u884C\u7CFB\u7EDF\u5C1A\u672A\u63A5\u5165\uFF0C\u8BF7\u68C0\u67E5\u5BA2\u6237\u7AEF\u5BBF\u4E3B\u914D\u7F6E\u3002" });
    return service[method](input);
  };
  try {
    const text = storage?.getItem("multi-runtime:last@1");
    if (text) {
      const last = JSON.parse(text);
      if (enabledRuntimeIds.includes(last.runtimeId) && typeof last.workId === "string" && typeof last.sessionId === "string") state.last = last;
    }
  } catch (error) {
    state.notice = "\u65E0\u6CD5\u8BFB\u53D6\u4E0A\u6B21\u6253\u5F00\u8BB0\u5F55\uFF1B\u4ECD\u53EF\u4ECE\u539F\u751F\u4F1A\u8BDD\u5217\u8868\u7EE7\u7EED\u3002";
    diagnose(error, "readLast", null);
  }
  function remember(active) {
    if (active.intent === "edit") return;
    const last = { runtimeId: active.runtimeId, workId: active.workId, sessionId: active.sessionId };
    publish({ last });
    try {
      storage?.setItem("multi-runtime:last@1", JSON.stringify(last));
    } catch (error) {
      diagnose(error, "writeLast", active.runtimeId);
      publish({ notice: "\u65E0\u6CD5\u8BB0\u5F55\u5FEB\u6377\u7EED\u73A9\u4F4D\u7F6E\uFF1B\u539F\u751F\u4F1A\u8BDD\u4ECD\u7531\u8FD0\u884C\u7CFB\u7EDF\u4FDD\u5B58\u3002" });
    }
  }
  async function refresh() {
    const revision = ++catalogEpoch;
    await Promise.all(enabledRuntimeIds.map(async (runtimeId) => {
      publish({ catalog: { ...state.catalog, [runtimeId]: { ...state.catalog[runtimeId], status: "loading", error: null } } });
      const [statusResult, worksResult] = await Promise.allSettled([
        call("getStatus", { runtimeId }),
        call("listWorks", { runtimeId })
      ]);
      if (disposed || revision !== catalogEpoch) return;
      let runtime = null;
      let error = null;
      if (statusResult.status === "fulfilled") runtime = statusResult.value;
      else error = diagnose(statusResult.reason, "getStatus", runtimeId);
      if (runtime?.managerActive === true && state.manager === null) {
        try {
          managerRecoveryUrl = nativeViewUrl(runtime.nativeHomeUrl, typeof location === "undefined" ? null : location.origin);
        } catch {
          managerRecoveryUrl = null;
        }
        publish({ manager: { runtimeId, url: null, recoveryOnly: true } });
      }
      if (worksResult.status === "rejected") {
        error = diagnose(worksResult.reason, "listWorks", runtimeId);
        publish({ catalog: { ...state.catalog, [runtimeId]: { ...state.catalog[runtimeId], runtime, status: "error", stale: true, error } } });
        return;
      }
      try {
        if (!Array.isArray(worksResult.value)) throw invalid("\u4F5C\u54C1\u76EE\u5F55\u4E0D\u662F\u6570\u7EC4\u3002");
        const rows = worksResult.value, counts = /* @__PURE__ */ new Map(), works = [], unavailableWorks = [];
        for (const row of rows) if (typeof row?.workId === "string" && row.workId) counts.set(row.workId, (counts.get(row.workId) ?? 0) + 1);
        rows.forEach((row, index) => {
          const workId = typeof row?.workId === "string" && row.workId ? row.workId : null;
          const title = typeof row?.title === "string" ? row.title : null;
          const [code, reason] = !workId ? ["INVALID_WORK_ID", "\u4F5C\u54C1\u8EAB\u4EFD\u7F3A\u5931\u6216\u65E0\u6548"] : counts.get(workId) > 1 ? ["DUPLICATE_WORK_ID", "\u4F5C\u54C1\u8EAB\u4EFD\u91CD\u590D\uFF0C\u65E0\u6CD5\u786E\u5B9A\u8981\u6253\u5F00\u54EA\u4E00\u90E8"] : title === null ? ["INVALID_WORK_TITLE", "\u4F5C\u54C1\u6807\u9898\u7F3A\u5931\u6216\u65E0\u6548"] : [];
          if (!code) {
            works.push({ ...row, runtimeId });
            return;
          }
          const failure = Object.assign(new Error(reason), { code, publicMessage: reason, retryable: true });
          unavailableWorks.push({ runtimeId, index, workId, title, error: diagnose(failure, "listWorks", runtimeId) });
        });
        if (unavailableWorks.length) {
          const details = unavailableWorks.map((row) => `\u7B2C ${row.index + 1} \u6761${row.title || row.workId ? `\uFF08${row.title || row.workId}\uFF09` : ""}\uFF1A${row.error.message}`).join("\uFF1B");
          error = {
            operation: "listWorks",
            runtimeId,
            code: "INVALID_WORK_ENTRIES",
            retryable: true,
            message: `\u5DF2\u9694\u79BB ${unavailableWorks.length} \u6761\u95EE\u9898\u4F5C\u54C1\uFF0C\u5176\u4F59\u4F5C\u54C1\u53EF\u6B63\u5E38\u4F7F\u7528\u3002${details}${error ? `\uFF1B${error.message}` : ""}`
          };
        }
        publish({ catalog: { ...state.catalog, [runtimeId]: { status: "ready", works, unavailableWorks, runtime, error, stale: false } } });
      } catch (failure) {
        publish({ catalog: { ...state.catalog, [runtimeId]: { ...state.catalog[runtimeId], runtime, status: "error", stale: true, error: diagnose(failure, "listWorks", runtimeId) } } });
      }
    }));
  }
  async function select(work) {
    if (state.operation || disposed) return false;
    const revision = ++epoch;
    publish({ selected: work, sessions: [], unavailableSessions: [], sessionsStatus: "loading", sessionsError: null, error: null });
    try {
      const rows = await call("listSessions", { runtimeId: work.runtimeId, workId: work.workId });
      if (disposed || revision !== epoch) return false;
      const directory = partitionResumeSessions(rows, work);
      publish({ ...directory, sessionsStatus: "ready" });
      return true;
    } catch (error) {
      if (revision === epoch) publish({ sessionsStatus: "error", sessionsError: diagnose(error, "listSessions", work.runtimeId) });
      return false;
    }
  }
  async function closeActive() {
    if (!state.active) return;
    const { runtimeId, workId, sessionId } = state.active;
    const reply = await call("close", { runtimeId, workId, sessionId });
    if (reply?.status !== "closed") throw invalid("\u8FD0\u884C\u7CFB\u7EDF\u5C1A\u672A\u786E\u8BA4\u5173\u95ED\u3002");
    publish({ active: null });
  }
  async function open(intent, sessionId = null) {
    const work = state.selected;
    if (!work || state.operation || state.manager || disposed) return false;
    if (!["new", "resume", "edit"].includes(intent)) throw new TypeError("Unknown open intent");
    if (intent === "resume" && !state.sessions.some((row) => row.sessionId === sessionId)) return false;
    publish({ operation: { name: "open", intent, runtimeId: work.runtimeId }, error: null, notice: null });
    try {
      await closeActive();
      const input = { runtimeId: work.runtimeId, workId: work.workId, intent, ...intent === "resume" ? { sessionId } : {} };
      const reply = await call("open", input);
      if (reply?.runtimeId !== work.runtimeId || reply.workId !== work.workId || !["ready", "mounting"].includes(reply.status) || intent === "resume" && reply.sessionId !== sessionId || intent !== "edit" && (typeof reply.sessionId !== "string" || !reply.sessionId) || typeof reply.view?.url !== "string") throw invalid("\u8FD0\u884C\u7CFB\u7EDF\u6253\u5F00\u56DE\u6267\u4E0E\u6307\u5B9A\u4F5C\u54C1\u6216\u4F1A\u8BDD\u4E0D\u4E00\u81F4\u3002");
      const active = { ...reply, sessionId: reply.sessionId ?? null, intent, title: work.title, frameLoaded: false, requiresConfirm: reply.status === "mounting" };
      publish({ active });
      if (reply.status === "ready") remember(active);
      return true;
    } catch (error) {
      publish({ error: diagnose(error, "open", work.runtimeId) });
      return false;
    } finally {
      publish({ operation: null });
    }
  }
  async function frameLoaded(active) {
    if (!state.active || state.active !== active || state.operation || disposed) return;
    if (active.status === "ready") {
      publish({ active: { ...active, frameLoaded: true } });
      return;
    }
    publish({ operation: { name: "confirmOpen", runtimeId: active.runtimeId }, error: null });
    try {
      const reply = await call("confirmOpen", { runtimeId: active.runtimeId, workId: active.workId, sessionId: active.sessionId });
      if (reply?.status !== "ready" || reply.runtimeId !== active.runtimeId || reply.workId !== active.workId || reply.sessionId !== active.sessionId) throw invalid("\u539F\u751F\u754C\u9762\u5C1A\u672A\u786E\u8BA4\u5B9A\u4F4D\u5230\u6307\u5B9A\u4F1A\u8BDD\u3002");
      const confirmed = { ...active, status: "ready", frameLoaded: true };
      publish({ active: confirmed });
      remember(confirmed);
    } catch (error) {
      publish({ error: diagnose(error, "confirmOpen", active.runtimeId) });
    } finally {
      publish({ operation: null });
    }
  }
  async function close() {
    if (state.operation || !state.active || disposed) return false;
    const runtimeId = state.active.runtimeId;
    publish({ operation: { name: "close", runtimeId }, error: null });
    let closed = false;
    try {
      await closeActive();
      closed = true;
    } catch (error) {
      publish({ error: diagnose(error, "close", runtimeId) });
      return false;
    } finally {
      publish({ operation: null });
    }
    if (closed && state.selected) await select(state.selected);
    return closed;
  }
  async function openManager(runtimeId) {
    if (state.operation || state.manager || disposed || !enabledRuntimeIds.includes(runtimeId)) return false;
    const runtime = state.catalog[runtimeId].runtime;
    const requiresExplicitOpen = runtime?.managerOpenRequired === true;
    if (!requiresExplicitOpen && !runtime?.nativeHomeUrl || runtime?.state !== "ready") return false;
    publish({ operation: { name: "openManager", runtimeId }, error: null });
    let openRequestIssued = false;
    try {
      let url = runtime.nativeHomeUrl;
      if (!requiresExplicitOpen) url = nativeViewUrl(url, typeof location === "undefined" ? null : location.origin);
      await closeActive();
      if (requiresExplicitOpen) {
        if (typeof service?.openManager !== "function") throw Object.assign(new Error("\u8FD0\u884C\u7CFB\u7EDF\u5C1A\u672A\u63A5\u5165\uFF0C\u8BF7\u68C0\u67E5\u5BA2\u6237\u7AEF\u5BBF\u4E3B\u914D\u7F6E\u3002"), { code: "RUNTIME_UNAVAILABLE", publicMessage: "\u8FD0\u884C\u7CFB\u7EDF\u5C1A\u672A\u63A5\u5165\uFF0C\u8BF7\u68C0\u67E5\u5BA2\u6237\u7AEF\u5BBF\u4E3B\u914D\u7F6E\u3002" });
        openRequestIssued = true;
        const reply = await call("openManager", { runtimeId });
        if (reply?.runtimeId !== runtimeId || reply.status !== "mounting" || typeof reply.view?.url !== "string") {
          throw invalid("\u8FD0\u884C\u7CFB\u7EDF\u7BA1\u7406\u6253\u5F00\u56DE\u6267\u4E0E\u8BF7\u6C42\u4E0D\u4E00\u81F4\u3002");
        }
        url = nativeViewUrl(reply.view.url, typeof location === "undefined" ? null : location.origin);
      }
      publish({ manager: { runtimeId, url } });
      managerRecoveryUrl = null;
      return true;
    } catch (error) {
      const reported = diagnose(error, "openManager", runtimeId);
      publish({
        ...openRequestIssued ? { manager: { runtimeId, url: null, recoveryOnly: true, recoveryError: reported } } : {},
        error: reported
      });
      if (openRequestIssued) managerRecoveryUrl = null;
      return false;
    } finally {
      publish({ operation: null });
    }
  }
  async function recoverManager() {
    const manager = state.manager;
    if (!manager?.recoveryOnly || state.operation || disposed) return false;
    const runtimeId = manager.runtimeId;
    publish({ operation: { name: "recoverManager", runtimeId } });
    try {
      const runtime = await call("getStatus", { runtimeId });
      if (disposed || state.manager !== manager) return false;
      if (runtime?.runtimeId !== runtimeId || runtime.managerActive !== true || typeof runtime.nativeHomeUrl !== "string") {
        throw invalid("\u5C1A\u672A\u53D6\u5F97\u5F53\u524D\u539F\u751F\u7BA1\u7406\u7684\u6709\u6548\u5730\u5740\uFF1B\u4FDD\u7559\u7BA1\u7406\u72B6\u6001\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6\u540E\u6062\u590D\u3002");
      }
      const origin = typeof location === "undefined" ? null : location.origin;
      let url;
      try {
        url = nativeViewUrl(runtime.nativeHomeUrl, origin);
      } catch (error) {
        throw Object.assign(error, { code: "NATIVE_ORIGIN_REJECTED", publicMessage: error.message });
      }
      if (managerRecoveryUrl !== null && url !== nativeViewUrl(managerRecoveryUrl, origin)) {
        throw invalid("\u539F\u751F\u7BA1\u7406\u5730\u5740\u6216\u7968\u636E\u5DF2\u6539\u53D8\uFF1B\u4FDD\u7559\u539F\u7BA1\u7406\u72B6\u6001\uFF0C\u4E0D\u80FD\u6302\u8F7D\u53E6\u4E00\u7BA1\u7406\u9875\u9762\u3002");
      }
      managerRecoveryUrl = url;
      publish({ manager: { ...manager, url, recoveryOnly: false }, error: null });
      return true;
    } catch (error) {
      publish({ error: diagnose(error, "recoverManager", runtimeId) });
      return false;
    } finally {
      publish({ operation: null });
    }
  }
  async function finishManager() {
    if (!state.manager || state.operation || disposed) return false;
    const runtimeId = state.manager.runtimeId;
    publish({ operation: { name: "closeManager", runtimeId }, error: null });
    try {
      const reply = await call("closeManager", { runtimeId });
      if (reply?.status !== "closed") throw invalid("\u539F\u751F\u7BA1\u7406\u754C\u9762\u5C1A\u672A\u786E\u8BA4\u4FDD\u5B58\u3002");
      managerRecoveryUrl = null;
      publish({ manager: null, notice: "\u539F\u751F\u7BA1\u7406\u5DF2\u7ED3\u675F\uFF0C\u6B63\u5728\u5237\u65B0\u4F5C\u54C1\u5E93\u3002" });
    } catch (error) {
      const reported = diagnose(error, "closeManager", runtimeId);
      if (reported.managementReleased === true) {
        managerRecoveryUrl = null;
        publish({ manager: null, notice: "\u5DF2\u9000\u51FA\u672A\u6302\u8F7D\u7684\u539F\u751F\u7BA1\u7406\uFF1B\u672A\u6267\u884C\u4FDD\u5B58\u3002", error: reported });
        await refresh();
      } else publish({ error: reported });
      return false;
    } finally {
      publish({ operation: null });
    }
    await refresh();
    if (state.selected) await select(state.selected);
    return true;
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,
    select,
    open,
    close,
    frameLoaded,
    openManager,
    recoverManager,
    finishManager,
    frameFailed() {
      if (state.active) publish({ error: { runtimeId: state.active.runtimeId, operation: "frameLoad", code: "NATIVE_VIEW_LOAD_FAILED", message: "\u539F\u751F\u754C\u9762\u52A0\u8F7D\u5931\u8D25\u3002\u8BF7\u68C0\u67E5\u8FD0\u884C\u7CFB\u7EDF\u72B6\u6001\uFF1B\u5173\u95ED\u786E\u8BA4\u524D\u4F1A\u8BDD\u4ECD\u4FDD\u7559\u3002", retryable: true } });
    },
    reloadNative() {
      if (!state.active || state.operation || disposed) return false;
      publish({ active: { ...state.active, status: state.active.requiresConfirm ? "mounting" : "ready", frameLoaded: false, reload: (state.active.reload ?? 0) + 1 }, error: null });
      return true;
    },
    clearError() {
      publish({ error: null });
    },
    dispose() {
      disposed = true;
      ++epoch;
      ++catalogEpoch;
      listeners.clear();
    }
  };
}

// transport.mjs
var METHODS = ["getStatus", "listWorks", "listSessions", "open", "confirmOpen", "close", "closeManager", "openManager"];
function createRuntimeHttpService({ endpoint = "/api/multi-runtime", fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") throw new TypeError("fetch is required");
  return Object.fromEntries(METHODS.map((method) => [method, async (input) => {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ method, input })
    });
    let reply;
    try {
      reply = await response.json();
    } catch (cause) {
      throw Object.assign(new Error("\u8FD0\u884C\u7CFB\u7EDF\u670D\u52A1\u8FD4\u56DE\u4E86\u65E0\u6CD5\u8BFB\u53D6\u7684\u54CD\u5E94\u3002", { cause }), { code: "INVALID_HTTP_REPLY" });
    }
    if (!response.ok || reply?.ok !== true) {
      const message = reply?.error?.message ?? `\u8FD0\u884C\u7CFB\u7EDF\u670D\u52A1\u8BF7\u6C42\u5931\u8D25\uFF08HTTP ${response.status}\uFF09\u3002`;
      throw Object.assign(new Error(message), {
        code: reply?.error?.code ?? "RUNTIME_HTTP_ERROR",
        retryable: reply?.error?.retryable === true,
        publicMessage: message,
        ...method === "closeManager" && reply?.error?.managementReleased === true ? { managementReleased: true } : {}
      });
    }
    return reply.value;
  }]));
}

// WorksStage.tsx
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
var TAU = Math.PI * 2;
var workGroups = (works, runtimeIds, recent, mode, max) => {
  const byKey = new Map(works.map((work) => [keyOf(work), work]));
  const played = new Set(recent);
  const groups = mode === "system" ? runtimeIds.map((id2) => ({ id: id2, title: runtimeLabel(id2) || id2, cards: works.filter((work) => work.runtimeId === id2) })) : [
    { id: "played", title: "\u6700\u8FD1\u6253\u5F00", cards: recent.flatMap((key) => byKey.has(key) ? [byKey.get(key)] : []) },
    { id: "unplayed", title: "\u6682\u65E0\u6253\u5F00\u8BB0\u5F55", cards: works.filter((work) => !played.has(keyOf(work))) }
  ];
  return groups.filter((group) => group.cards.length).map((group) => ({
    ...group,
    tracks: Array.from({ length: Math.ceil(group.cards.length / max) }, (_, part) => ({
      id: `${group.id}:${part}`,
      group: group.id,
      title: group.title,
      cards: group.cards.slice(part * max, (part + 1) * max)
    }))
  }));
};
function WorksStage({ works, runtimeIds, recent, query, setQuery, choose, details, artwork, busy, loading, empty, visible, seed }) {
  const [formation, setFormation] = useState("rings");
  const [groupBy, setGroupBy] = useState("system");
  const [highlight, setHighlight] = useState("");
  const [turns, setTurns] = useState({});
  const [preview, setPreview] = useState();
  const [width, setWidth] = useState(360);
  const stage = useRef(null);
  const close = useRef(null);
  const trigger = useRef(null);
  const search = useRef(null);
  const dialog = useRef(null);
  const titleId = useId();
  const drag = useRef();
  const suppressClick = useRef(false);
  const seeded = useRef(false);
  const groups = workGroups(works, runtimeIds, recent, groupBy, formation === "cylinder" ? 12 : 14);
  const tracks = groups.flatMap((group) => group.tracks);
  const banks = Array.from(
    { length: Math.max(0, ...groups.map((group) => group.tracks.length)) },
    (_, bank) => groups.flatMap((group) => group.tracks[bank] ? [group.tracks[bank]] : [])
  );
  const active = preview ? works.find((work) => keyOf(work) === keyOf(preview)) ?? preview : void 0;
  useLayoutEffect(() => {
    if (!seed || seeded.current || busy) return;
    const work = works.find((work2) => keyOf(work2) === keyOf(seed.work));
    if (work) {
      seeded.current = true;
      setPreview(work);
      choose(work);
    }
  }, [seed, works, busy, choose]);
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el || !visible) return;
    const resize = () => {
      if (el.clientWidth) setWidth(el.clientWidth);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    const wheel = (event) => {
      const group = event.target.closest("[data-orbit-group]");
      if (!group || event.ctrlKey || event.metaKey) return;
      const value = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (!value) return;
      event.preventDefault();
      const rate = event.deltaMode === 0 ? 32e-4 : event.deltaMode === 1 ? 0.06 : 0.32;
      rotate(group.dataset.orbitGroup, Math.max(-0.7, Math.min(0.7, value * rate)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener("wheel", wheel);
    };
  }, [visible]);
  useLayoutEffect(() => {
    if (active && visible) close.current?.focus({ preventScroll: true });
  }, [active && keyOf(active), visible]);
  useLayoutEffect(() => {
    if (!visible) setPreview(void 0);
  }, [visible]);
  function rotate(track, amount) {
    setTurns((prev) => ({ ...prev, [track]: (prev[track] ?? 0) + amount }));
  }
  function dismiss() {
    setPreview(void 0);
    if (trigger.current?.isConnected && !trigger.current.disabled) trigger.current.focus({ preventScroll: true });
    else search.current?.focus({ preventScroll: true });
  }
  function startDrag(event) {
    suppressClick.current = false;
    if (!event.isPrimary || event.button !== 0 || event.target.closest(".works-inspect-panel")) return;
    const track = event.target.closest("[data-orbit-group]")?.dataset.orbitGroup;
    if (track) drag.current = { id: event.pointerId, track, el: event.currentTarget, start: event.clientX, last: event.clientX, moving: false };
  }
  function moveDrag(event) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId || !event.buttons) return;
    if (!d.moving && Math.abs(event.clientX - d.start) < 7) return;
    if (!d.moving) {
      d.moving = true;
      d.el.setPointerCapture(d.id);
    }
    suppressClick.current = true;
    rotate(d.track, (event.clientX - d.last) / Math.max(80, width * 0.22));
    d.last = event.clientX;
  }
  function finishDrag(event) {
    if (drag.current?.id === event.pointerId) drag.current = void 0;
  }
  function tilt(event) {
    if (event.pointerType !== "mouse" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    const el = dialog.current;
    el?.style.setProperty("--glare-x", `${x * 100}%`);
    el?.style.setProperty("--glare-y", `${y * 100}%`);
    el?.style.setProperty("--foil-shift", `${(1 - x) * 100}%`);
    el?.style.setProperty("--tilt-x", `${(0.5 - y) * 14}deg`);
    el?.style.setProperty("--tilt-y", `${(x - 0.5) * 17}deg`);
  }
  function resetTilt() {
    const style = dialog.current?.style;
    for (const name of ["--glare-x", "--glare-y", "--foil-shift", "--tilt-x", "--tilt-y"]) style?.removeProperty(name);
  }
  function trackLayer(track, lane, lanes) {
    const circular = formation === "rings";
    const slots = Math.max(8, track.cards.length);
    const focused = track.group === highlight;
    const dimmed = highlight && !focused;
    const step = TAU / slots;
    const extent = Math.min(480, width * 0.42);
    const radius = circular ? extent * (1 - lane * 0.205) : extent;
    const depth = circular ? radius * (width < 490 ? 0.67 : 0.6) : Math.min(50, width * 0.095);
    const normal = radius * 2 * Math.sin(step / 2);
    const cardWidth = circular ? Math.min(144, normal * 1.17) : Math.min(140, normal / 1.3);
    const lift = focused ? -Math.min(16, cardWidth * 0.1) : 0;
    return /* @__PURE__ */ jsxs(
      "div",
      {
        className: `works-orbit ${focused ? "is-orbit-highlighted" : dimmed ? "is-orbit-dimmed" : ""}`,
        "data-orbit-group": track.id,
        "data-slots": slots,
        "data-radius": radius,
        "data-card-width": cardWidth,
        "data-phase": turns[track.id] ?? 0,
        style: { "--radius": `${radius}px`, "--depth": `${depth}px`, "--lift": `${lift}px`, "--track-height": `${Math.ceil((circular ? extent * 1.24 : depth * 2) + cardWidth * 1.5 + 58)}px` },
        children: [
          /* @__PURE__ */ jsx("svg", { className: "works-orbit-track", viewBox: "0 0 100 100", preserveAspectRatio: "none", "aria-hidden": "true", children: /* @__PURE__ */ jsx("ellipse", { cx: "50", cy: "50", rx: "49.5", ry: "49", vectorEffect: "non-scaling-stroke" }) }),
          Array.from({ length: slots }, (_, index) => {
            const work = track.cards[index];
            const frontAngle = circular ? Math.PI / 2 : 0;
            const angle = index * step + frontAngle + (turns[track.id] ?? 0) + (circular ? lane * 0.16 : 0);
            const face = circular ? Math.sin(angle) : Math.cos(angle);
            const x = (circular ? Math.cos(angle) : Math.sin(angle)) * radius;
            const y = face * depth + lift;
            const lean = circular ? Math.cos(angle) * 19 + (face < 0 ? 10 : -10) : 0;
            const yaw = circular ? -Math.cos(angle) * 15 : Math.sin(angle) * 48;
            const scale = (0.78 + (face + 1) * 0.11) * (focused ? 1.04 : 1);
            const pose = {
              "--x": `${x}px`,
              "--y": `${y}px`,
              "--w": `${cardWidth}px`,
              "--lean": `${lean}deg`,
              "--yaw": `${yaw}deg`,
              "--size": scale,
              zIndex: (focused ? 300 : 0) + 100 + Math.round(face * 70) + (lanes - lane),
              "--face": face < -0.35 ? 0.78 : 1
            };
            const isActive = active && work && keyOf(active) === keyOf(work);
            return work ? /* @__PURE__ */ jsx(
              "button",
              {
                type: "button",
                className: "spatial-card spatial-card-slot",
                "data-work-id": work.workId,
                "data-runtime": work.runtimeId,
                style: pose,
                title: work.title,
                "aria-label": `${work.title} \xB7 ${track.title === runtimeLabel(work.runtimeId) ? track.title : runtimeLabel(work.runtimeId)}`,
                "aria-pressed": Boolean(isActive),
                "aria-disabled": busy || void 0,
                onFocus: (event) => {
                  if (face < 0.52 && !active && event.currentTarget.matches(":focus-visible")) rotate(track.id, frontAngle - angle);
                },
                onClick: (event) => {
                  if (busy || event.detail > 0 && suppressClick.current) return;
                  if (isActive) {
                    dismiss();
                    return;
                  }
                  trigger.current = event.currentTarget;
                  setPreview(work);
                  choose(work);
                },
                children: /* @__PURE__ */ jsxs("span", { className: "spatial-card-shell", children: [
                  artwork(work),
                  /* @__PURE__ */ jsx("span", { className: "spatial-card-plate", children: work.title }),
                  /* @__PURE__ */ jsx("i", { className: "work-card-rim" })
                ] })
              },
              keyOf(work)
            ) : /* @__PURE__ */ jsx("span", { className: "spatial-card-slot spatial-card--ghost", style: pose, "aria-hidden": "true", children: /* @__PURE__ */ jsx("span", { className: "spatial-card-shell", children: /* @__PURE__ */ jsx("i", { className: "work-card-rim" }) }) }, `ghost-${index}`);
          })
        ]
      },
      track.id
    );
  }
  return /* @__PURE__ */ jsxs("section", { className: "works-view-panel", "aria-label": "\u4F5C\u54C1\u753B\u5ECA", onKeyDown: (event) => {
    if (event.key === "Escape" && active) {
      event.stopPropagation();
      dismiss();
    }
  }, children: [
    active?.coverUrl && /* @__PURE__ */ jsxs("div", { className: "works-ambient-backdrop", "aria-hidden": "true", children: [
      /* @__PURE__ */ jsx("img", { src: active.coverUrl, alt: "", referrerPolicy: "no-referrer" }),
      /* @__PURE__ */ jsx("span", { className: "works-ambient-scrim" })
    ] }),
    /* @__PURE__ */ jsxs("header", { className: "works-header", children: [
      /* @__PURE__ */ jsxs("div", { className: "works-header-row-top", children: [
        /* @__PURE__ */ jsxs("div", { className: "works-header-controls-left", children: [
          /* @__PURE__ */ jsx("div", { className: "works-group-switch", role: "group", "aria-label": "\u5206\u7C7B\u7EF4\u5EA6", children: [["system", "\u8FD0\u884C\u7CFB\u7EDF"], ["recent", "\u6700\u8FD1\u6E38\u73A9"]].map(([value, label]) => /* @__PURE__ */ jsx("button", { type: "button", "aria-pressed": groupBy === value, onClick: () => {
            setGroupBy(value);
            setHighlight("");
            setTurns({});
          }, children: label }, value)) }),
          /* @__PURE__ */ jsx("div", { className: "works-view-toggle", role: "group", "aria-label": "\u4F5C\u54C1\u89C6\u56FE\u5207\u6362", children: [["rings", "\u540C\u5FC3\u724C\u73AF"], ["cylinder", "\u5206\u5C42\u5706\u67F1"]].map(([value, label]) => /* @__PURE__ */ jsx("button", { type: "button", "aria-pressed": formation === value, onClick: () => {
            setFormation(value);
            setTurns({});
          }, children: label }, value)) })
        ] }),
        /* @__PURE__ */ jsxs("label", { className: "works-search", children: [
          "\u68C0\u7D22",
          /* @__PURE__ */ jsx("input", { ref: search, type: "search", value: query, placeholder: "\u4F5C\u54C1\u540D\u79F0\u6216\u7B80\u4ECB\u2026", onChange: (event) => setQuery(event.target.value) })
        ] })
      ] }),
      /* @__PURE__ */ jsxs("div", { className: "works-header-row-pills", role: "group", "aria-label": "\u5206\u7C7B\u805A\u7126", children: [
        groups.length > 1 && /* @__PURE__ */ jsx("button", { type: "button", "aria-pressed": !highlight, onClick: () => setHighlight(""), children: "\u5168\u90E8" }),
        groups.map((group) => /* @__PURE__ */ jsxs("button", { type: "button", "aria-pressed": highlight === group.id, onClick: () => setHighlight((current) => current === group.id ? "" : group.id), children: [
          group.title,
          " ",
          /* @__PURE__ */ jsx("span", { children: group.cards.length })
        ] }, group.id))
      ] })
    ] }),
    /* @__PURE__ */ jsxs("div", { className: "works-3d-arena", "data-formation": formation, children: [
      /* @__PURE__ */ jsxs("div", { ref: stage, className: "works-3d-viewport", "aria-label": "\u4F5C\u54C1\u4E09\u7EF4\u7A7A\u95F4\u821E\u53F0", onPointerDown: startDrag, onPointerMove: moveDrag, onPointerUp: finishDrag, onPointerCancel: finishDrag, onClick: (event) => {
        if (active && !suppressClick.current && !event.target.closest("button")) dismiss();
      }, children: [
        !tracks.length && /* @__PURE__ */ jsx("p", { className: "works-stage-empty", role: "status", children: empty }),
        formation === "rings" ? banks.map((bank, index) => /* @__PURE__ */ jsx("div", { className: "works-3d-world", style: { minHeight: Math.ceil(Math.min(480, width * 0.42) * 1.24 + Math.min(144, width * 0.32) * 1.5 + 44) }, children: bank.map((track, lane) => trackLayer(track, lane, bank.length)) }, index)) : tracks.map((track) => /* @__PURE__ */ jsxs("div", { className: "works-cylinder-tier", children: [
          /* @__PURE__ */ jsx("p", { className: "orbit-ring-label", children: track.title }),
          trackLayer(track, 0, 1)
        ] }, track.id))
      ] }),
      active && /* @__PURE__ */ jsxs(Fragment, { children: [
        /* @__PURE__ */ jsx("div", { className: "works-inspect-scrim", "aria-hidden": "true" }),
        /* @__PURE__ */ jsx("section", { className: "works-inspect-panel", role: "dialog", "aria-labelledby": titleId, ref: dialog, children: /* @__PURE__ */ jsxs("div", { className: "inspect-unified-card", children: [
          /* @__PURE__ */ jsx("div", { className: "inspect-unified-cover", onPointerMove: tilt, onPointerLeave: resetTilt, children: /* @__PURE__ */ jsx("button", { type: "button", className: "works-preview-cover", "aria-label": "\u6536\u56DE\u8FD9\u5F20\u724C", onClick: dismiss, children: /* @__PURE__ */ jsxs("span", { className: "works-preview-foil-card", children: [
            artwork(active),
            /* @__PURE__ */ jsx("i", { className: "work-card-foil" }),
            /* @__PURE__ */ jsx("i", { className: "work-card-prism" }),
            /* @__PURE__ */ jsx("i", { className: "work-card-rim" })
          ] }) }) }),
          /* @__PURE__ */ jsxs("div", { className: "inspect-unified-body", "aria-busy": loading, children: [
            /* @__PURE__ */ jsxs("div", { className: "works-preview-top", children: [
              /* @__PURE__ */ jsx("span", { id: titleId, children: active.title }),
              /* @__PURE__ */ jsx("button", { ref: close, type: "button", "aria-label": "\u5173\u95ED\u4F5C\u54C1\u9884\u89C8", onClick: dismiss, children: "\xD7" })
            ] }),
            details
          ] })
        ] }, keyOf(active)) })
      ] })
    ] })
  ] });
}

// runtime-shell.css
var runtime_shell_default = `.multi-runtime-shell {
  --mrs-bg: var(--dsw-alias-bg-base, var(--background-color, #16191e));
  --mrs-panel: var(--dsw-alias-bg-layer-2, var(--panel-background-color, #20252c));
  --mrs-text: var(--dsw-alias-label-primary, var(--text-color, #edf1f7));
  --mrs-muted: var(--dsw-alias-label-secondary, var(--secondary-text-color, #b4bfcd));
  --mrs-line: var(--dsw-alias-border-l4, var(--border-color, #485363));
  --mrs-accent: var(--dsw-alias-brand-primary, var(--primary-color, #a8caff));
  background: var(--mrs-bg); color: var(--mrs-text); font: inherit; line-height: 1.55;
  min-width: 0; min-height: 100%; padding: 1.5rem 1.75rem; box-sizing: border-box;
  accent-color: var(--mrs-accent); scrollbar-color: var(--mrs-line) transparent;
}
.multi-runtime-shell * { box-sizing: border-box; }
.multi-runtime-shell ::selection { background: var(--mrs-accent); color: var(--mrs-bg); }
.multi-runtime-shell :focus-visible { outline: 2px solid var(--mrs-accent); outline-offset: 3px; }
.multi-runtime-shell h1, .multi-runtime-shell h2, .multi-runtime-shell p { margin: 0; }
.multi-runtime-shell h1 { font-size: 1.65rem; font-weight: 650; line-height: 1.3; }
.multi-runtime-shell h2 { font-size: 1.15rem; line-height: 1.5; }
.multi-runtime-shell small, .multi-runtime-shell p, .mrs-activebar span { color: var(--mrs-muted); }
.mrs-header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-bottom: 1.25rem; }
.mrs-header p { margin-top: .35rem; }
.mrs-header nav { display: flex; gap: .5rem; flex-wrap: wrap; }
.multi-runtime-shell button, .multi-runtime-shell input, .multi-runtime-shell select {
  font: inherit; color: inherit; border: 1px solid var(--mrs-line); border-radius: .45rem;
  background: var(--mrs-panel); padding: .55rem .8rem; min-height: 2.75rem; max-width: 100%; caret-color: var(--mrs-accent);
}
.multi-runtime-shell button { cursor: pointer; transition: border-color 160ms ease-out, background-color 160ms ease-out; }
.multi-runtime-shell button:hover:not(:disabled) { border-color: var(--mrs-accent); }
.multi-runtime-shell button:disabled { opacity: .5; cursor: not-allowed; }
.multi-runtime-shell button.mrs-quiet { background: transparent; border-color: transparent; }
.multi-runtime-shell button.mrs-primary { background: var(--mrs-accent); color: var(--mrs-bg); border-color: var(--mrs-accent); font-weight: 650; }
.multi-runtime-shell label { display: flex; flex-direction: column; gap: .35rem; font-size: .9rem; }
.multi-runtime-shell input, .multi-runtime-shell select { width: 100%; }
.multi-runtime-shell input::placeholder { color: var(--mrs-muted); }
.mrs-statuses { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem 1.5rem; padding-bottom: .6rem; border-bottom: 1px solid var(--mrs-line); }
.mrs-statuses > div { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
.mrs-statuses strong { font-size: .9rem; font-weight: 600; }
.mrs-statuses span, .mrs-statuses small, .mrs-statuses button { font-size: .8rem; }
.mrs-statuses button { min-height: 2.5rem; padding: .35rem .5rem; }
.mrs-statuses [data-state="ready"] > span:first-of-type::before { content: ''; display: inline-block; width: .4rem; height: .4rem; border-radius: 50%; margin-inline-end: .4rem; background: var(--mrs-accent); vertical-align: middle; }
.mrs-diagnostics { margin: .6rem 0 1.25rem; font-size: .8rem; color: var(--mrs-muted); }
.mrs-diagnostics summary { cursor: pointer; width: fit-content; padding: .3rem .15rem; min-height: 2rem; }
.mrs-diagnostics > div { padding: .65rem 0; }
.mrs-diagnostics p + p { margin-top: .4rem; }
.mrs-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.25rem; min-width: 0; }
.mrs-layout.has-native.library-open { grid-template-columns: minmax(18rem, 25%) minmax(0, 1fr); }
.mrs-library, .mrs-library-body, .mrs-library-body > div { min-width: 0; }
.mrs-filters { display: grid; grid-template-columns: minmax(10rem, 12rem) minmax(0, 26rem); gap: .85rem; margin-bottom: 1.5rem; }
.mrs-library-body { display: grid; gap: 2rem; align-items: start; }
.mrs-library-body.has-selection { grid-template-columns: minmax(0, 1fr) minmax(17rem, 21rem); }
.mrs-works { display: grid; grid-template-columns: repeat(auto-fill, minmax(10.5rem, 1fr)); align-items: start; gap: 1.75rem 1.25rem; list-style: none; padding: 0; margin: 0; }
.mrs-works li { min-width: 0; }
.mrs-works button { display: flex; flex-direction: column; text-align: start; width: 100%; border: 1px solid transparent; background: transparent; padding: .4rem; gap: .75rem; border-radius: .55rem; }
.mrs-works button[aria-current="true"] { border-color: var(--mrs-accent); background: var(--mrs-panel); }
.mrs-cover { display: flex; flex-direction: column; justify-content: center; align-items: center; gap: .75rem; width: 100%; aspect-ratio: 3 / 4; overflow: hidden; background: var(--mrs-panel); border: 1px solid var(--mrs-line); border-radius: .35rem; color: var(--mrs-muted); }
.mrs-cover img { display: block; width: 100%; height: 100%; object-fit: cover; }
.mrs-cover.is-missing { font-size: .8rem; }
.mrs-cover svg { flex: none; }
.mrs-book-copy { display: flex; flex-direction: column; gap: .3rem; width: 100%; }
.mrs-book-copy strong { font-size: 1rem; line-height: 1.5; overflow-wrap: anywhere; }
.mrs-book-copy small { font-size: .8rem; }
.mrs-description { font-size: .85rem; line-height: 1.6; color: var(--mrs-muted); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.mrs-selection { position: sticky; top: 1rem; border-top: 1px solid var(--mrs-line); padding-top: 1rem; min-width: 0; }
.mrs-selection h2 { overflow-wrap: anywhere; margin-bottom: .85rem; }
.mrs-selection-system { font-size: .85rem; margin-bottom: .35rem !important; }
.mrs-selection-description { font-size: .9rem; margin-bottom: 1.25rem !important; overflow-wrap: anywhere; white-space: pre-wrap; max-height: 10rem; overflow: auto; }
.mrs-resume { display: grid; gap: .75rem; }
.mrs-resume label { min-width: 0; }
.mrs-resume select { text-overflow: ellipsis; }
.mrs-secondary-actions { display: flex; flex-wrap: wrap; gap: .5rem; margin-top: .75rem; }
.mrs-stage { min-width: 0; }
.mrs-stage.is-idle { display: none; }
.mrs-welcome { padding: 1.25rem 0; max-width: 65ch; }
.mrs-welcome p { margin-top: 1rem; }
.mrs-empty { padding: 2rem .5rem; max-width: 65ch; }
.mrs-activebar { display: flex; align-items: center; justify-content: space-between; gap: 1rem; position: sticky; top: 0; z-index: 1; background: var(--mrs-bg); padding-block: .5rem; }
.mrs-activebar > div { display: flex; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
.mrs-activebar > button { flex-shrink: 0; }
.mrs-activebar strong { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.mrs-activebar span { font-size: .85rem; }
.mrs-identity { display: grid; grid-template-columns: auto minmax(0, 1fr); font-size: .8rem; gap: .25rem .75rem; margin: .5rem 0; }
.mrs-identity dt { color: var(--mrs-muted); }
.mrs-identity dd { margin: 0; overflow-wrap: anywhere; }
.mrs-load-state, .mrs-pending-state { font-size: .85rem; }
.mrs-pending-state { margin-block: .5rem !important; }
.mrs-native { display: block; width: 100%; height: calc(var(--mrs-surface-height, 100dvh) - 12rem); min-height: 28rem; border: 1px solid var(--mrs-line); border-radius: .4rem; background: var(--mrs-panel); }
.mrs-error { border: 1px solid var(--dsw-alias-status-error, #cd8989); padding: .85rem; margin-bottom: 1rem; overflow-wrap: anywhere; }
.mrs-error p { margin: .4rem 0; }
.mrs-error code { font-size: .8rem; margin-right: .8rem; }
.mrs-notice { padding: .7rem 0; }
.mrs-recovery { margin-block: .5rem; }
.mrs-recovery button { margin: .35rem .5rem .35rem 0; }
.is-playing { padding: .75rem 1rem 1rem; height: var(--mrs-surface-height, 100dvh); display: flex; flex-direction: column; }
.is-playing > .mrs-layout { flex: 1; min-height: 16rem; }
.is-playing .mrs-stage, .mrs-manager { display: flex; flex-direction: column; min-height: 0; }
.mrs-manager { flex: 1; }
.is-playing .mrs-native { flex: 1; height: 0; min-height: 16rem; }
.is-playing .mrs-stage > :not(.mrs-native):not(.mrs-manager), .mrs-manager > :not(.mrs-native) { flex-shrink: 0; }
.is-playing .mrs-header { margin-bottom: .35rem; }
.is-playing h1 { font-size: 1.15rem; }
.is-playing .mrs-diagnostics { margin-bottom: .5rem; }
.has-native .mrs-library-body.has-selection { grid-template-columns: minmax(0, 1fr); gap: 1rem; }
.has-native .mrs-filters { grid-template-columns: minmax(0, 1fr); margin-bottom: 1rem; }
.has-native .mrs-works { grid-template-columns: minmax(0, 1fr); gap: .5rem; max-height: 26rem; overflow: auto; }
.has-native .mrs-works button { flex-direction: row; align-items: start; }
.has-native .mrs-cover { width: 4rem; flex: none; }
.has-native .mrs-selection { position: static; }
@media (max-width: 950px) {
  .mrs-library-body.has-selection { grid-template-columns: minmax(0, 1fr); }
  .mrs-selection { position: static; }
  .mrs-layout.has-native.library-open { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 600px) {
  .multi-runtime-shell { padding: 1rem; }
  .mrs-header { align-items: flex-start; flex-direction: column; gap: .75rem; }
  .mrs-header nav { width: 100%; }
  .mrs-header nav button { flex: 1 1 auto; }
  .mrs-statuses { gap: .25rem .8rem; }
  .mrs-statuses > div { gap: .35rem; }
  .mrs-filters { grid-template-columns: minmax(0, 1fr); gap: .6rem; }
  .mrs-works { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem .65rem; }
  .mrs-works button { padding: .25rem; }
  .mrs-activebar { align-items: flex-start; gap: .5rem; }
  .mrs-activebar > button { padding-inline: .6rem; }
  .mrs-native { min-height: 26rem; height: calc(var(--mrs-surface-height, 100dvh) - 15rem); }
  .is-playing .mrs-header { flex-direction: row; }
  .is-playing .mrs-header > div { display: none; }
}
@media (prefers-reduced-motion: reduce) { .multi-runtime-shell button { transition: none; } }\r
`;

// RuntimeShell.tsx
import { Fragment as Fragment2, jsx as jsx2, jsxs as jsxs2 } from "react/jsx-runtime";
var STATE = { ready: "\u5DF2\u5C31\u7EEA", starting: "\u6B63\u5728\u542F\u52A8", stopped: "\u672A\u542F\u52A8", error: "\u53D1\u751F\u6545\u969C" };
var ACTION = { open: "\u6253\u5F00", openManager: "\u6253\u5F00\u539F\u751F\u7BA1\u7406", recoverManager: "\u6062\u590D\u539F\u751F\u7BA1\u7406", closeManager: "\u4FDD\u5B58\u539F\u751F\u7BA1\u7406", close: "\u4FDD\u5B58\u5E76\u5173\u95ED", confirmOpen: "\u786E\u8BA4\u539F\u751F\u5B9A\u4F4D", listWorks: "\u8BFB\u53D6\u4F5C\u54C1", getStatus: "\u67E5\u8BE2\u72B6\u6001", listSessions: "\u8BFB\u53D6\u4F1A\u8BDD", frameLoad: "\u52A0\u8F7D\u754C\u9762" };
function WorkCover({ work }) {
  const [failed, setFailed] = useState2(false);
  useEffect(() => {
    setFailed(false);
  }, [work.coverUrl]);
  return /* @__PURE__ */ jsx2("span", { className: `mrs-cover ${!work.coverUrl || failed ? "is-missing" : ""}`, children: work.coverUrl && !failed ? /* @__PURE__ */ jsx2("img", { src: work.coverUrl, alt: "", loading: "lazy", decoding: "async", referrerPolicy: "no-referrer", onError: () => setFailed(true) }) : /* @__PURE__ */ jsxs2(Fragment2, { children: [
    /* @__PURE__ */ jsx2("svg", { width: "30", height: "34", viewBox: "0 0 30 34", fill: "none", stroke: "currentColor", strokeWidth: "1.2", "aria-hidden": "true", children: /* @__PURE__ */ jsx2("path", { d: "M5 3h20v28H5zM9 3v28M13 10h8M13 14h6" }) }),
    /* @__PURE__ */ jsx2("span", { children: failed ? "\u5C01\u9762\u6682\u4E0D\u53EF\u7528" : "\u6682\u65E0\u5C01\u9762" })
  ] }) });
}
function RuntimeError({ error, retry }) {
  if (!error) return null;
  return /* @__PURE__ */ jsxs2("div", { className: "mrs-error", role: "alert", "data-error-operation": error.operation, "data-runtime": error.runtimeId ?? void 0, children: [
    /* @__PURE__ */ jsxs2("strong", { children: [
      runtimeLabel(error.runtimeId) ?? "\u5BA2\u6237\u7AEF",
      " \xB7 ",
      ACTION[error.operation] ?? error.operation,
      "\u5931\u8D25"
    ] }),
    /* @__PURE__ */ jsx2("p", { children: error.message }),
    /* @__PURE__ */ jsx2("code", { children: error.code }),
    retry && /* @__PURE__ */ jsx2("button", { type: "button", onClick: retry, children: "\u91CD\u65B0\u8BFB\u53D6" })
  ] });
}
function NativeView({ active, controller }) {
  let url;
  try {
    url = nativeViewUrl(active.view.url, typeof location === "undefined" ? null : location.origin);
  } catch (error) {
    return /* @__PURE__ */ jsx2(RuntimeError, { error: { runtimeId: active.runtimeId, operation: "frameLoad", code: "NATIVE_ORIGIN_REJECTED", message: error.message } });
  }
  return /* @__PURE__ */ jsx2(
    "iframe",
    {
      className: "mrs-native",
      src: url,
      title: `${runtimeLabel(active.runtimeId)} \xB7 ${active.title} \xB7 ${active.intent === "edit" ? "\u9AD8\u7EA7\u7F16\u8F91\u5668" : "\u539F\u751F\u6E38\u73A9\u533A"}`,
      referrerPolicy: "no-referrer",
      allow: "clipboard-write; fullscreen",
      onLoad: () => controller.frameLoaded(active),
      onError: () => controller.frameFailed()
    }
  );
}
function NativeManager({ manager, controller, busy, declaredAction, showFinishAction = true }) {
  if (manager.recoveryOnly) return /* @__PURE__ */ jsxs2("section", { className: "mrs-manager", "aria-label": "\u539F\u751F\u7BA1\u7406\u6062\u590D", children: [
    /* @__PURE__ */ jsxs2("div", { className: "mrs-activebar", children: [
      /* @__PURE__ */ jsxs2("div", { children: [
        /* @__PURE__ */ jsxs2("strong", { children: [
          runtimeLabel(manager.runtimeId),
          " \xB7 \u539F\u751F\u7BA1\u7406\u5F85\u9000\u51FA"
        ] }),
        /* @__PURE__ */ jsx2("span", { children: manager.recoveryError ? "\u6253\u5F00\u56DE\u6267\u672A\u786E\u8BA4\uFF0C\u539F\u751F\u670D\u52A1\u53EF\u80FD\u4ECD\u4FDD\u7559\u7BA1\u7406\u9884\u7559" : "\u5BBF\u4E3B\u4ECD\u4FDD\u7559\u539F\u751F\u7BA1\u7406\uFF0C\u5F53\u524D\u9875\u9762\u672A\u91CD\u65B0\u6302\u8F7D\u7BA1\u7406\u754C\u9762" })
      ] }),
      showFinishAction && /* @__PURE__ */ jsx2("button", { type: "button", "data-workshop-action": "recover-native-manager", disabled: busy, onClick: () => controller.recoverManager(), children: "\u6062\u590D\u539F\u751F\u7BA1\u7406" }),
      showFinishAction && /* @__PURE__ */ jsx2("button", { type: "button", className: declaredAction ? "btn-primary" : void 0, "data-workshop-action": declaredAction, disabled: busy, onClick: () => controller.finishManager(), children: "\u4FDD\u5B58\u5E76\u9000\u51FA\u539F\u751F\u7BA1\u7406" })
    ] }),
    /* @__PURE__ */ jsx2("p", { className: "mrs-load-state", role: "status", children: "\u9875\u9762\u5237\u65B0\u540E\u8BF7\u5148\u6062\u590D\u539F\u751F\u7BA1\u7406\uFF0C\u518D\u4FDD\u5B58\u9000\u51FA\uFF1B\u672A\u6302\u8F7D\u7684\u7BA1\u7406\u9884\u7559\u53EF\u76F4\u63A5\u9000\u51FA\u3002" }),
    /* @__PURE__ */ jsx2(RuntimeError, { error: manager.recoveryError })
  ] });
  let url;
  try {
    url = nativeViewUrl(manager.url, typeof location === "undefined" ? null : location.origin);
  } catch (error) {
    return /* @__PURE__ */ jsx2(RuntimeError, { error: { runtimeId: manager.runtimeId, operation: "frameLoad", code: "NATIVE_ORIGIN_REJECTED", message: error.message } });
  }
  return /* @__PURE__ */ jsxs2("section", { className: "mrs-manager", "aria-label": "\u539F\u751F\u4F5C\u54C1\u4E0E\u8FDE\u63A5\u7BA1\u7406", children: [
    /* @__PURE__ */ jsxs2("div", { className: "mrs-activebar", children: [
      /* @__PURE__ */ jsxs2("div", { children: [
        /* @__PURE__ */ jsxs2("strong", { children: [
          runtimeLabel(manager.runtimeId),
          " \xB7 \u539F\u751F\u7BA1\u7406"
        ] }),
        /* @__PURE__ */ jsx2("span", { children: "\u5BFC\u5165\u3001\u521B\u5EFA\u4F5C\u54C1\u6216\u8BBE\u7F6E\u6A21\u578B\u8FDE\u63A5" })
      ] }),
      showFinishAction && /* @__PURE__ */ jsx2("button", { type: "button", className: declaredAction ? "btn-primary" : void 0, "data-workshop-action": declaredAction, disabled: busy, onClick: () => controller.finishManager(), children: "\u4FDD\u5B58\u5E76\u9000\u51FA\u539F\u751F\u7BA1\u7406" })
    ] }),
    /* @__PURE__ */ jsx2("p", { className: "mrs-load-state", children: "\u8BF7\u5148\u5728\u4E0B\u65B9\u539F\u751F\u754C\u9762\u5B8C\u6210\u4FDD\u5B58\uFF0C\u518D\u8FD4\u56DE\u4F5C\u54C1\u5E93\u3002" }),
    /* @__PURE__ */ jsx2("iframe", { className: "mrs-native", src: url, title: `${runtimeLabel(manager.runtimeId)} \xB7 \u539F\u751F\u4F5C\u54C1\u4E0E\u8FDE\u63A5\u7BA1\u7406`, referrerPolicy: "no-referrer", allow: "clipboard-write; fullscreen" })
  ] });
}
function RuntimeShell({ service, controller: suppliedController, storage, onDiagnostic, legacyEditor, runtimeIds, showEmptyStage = true, drawerMode = false, gallery = false, recentKeys = [], visible = true, gallerySeed, workshopRuntime, openWorkshopEditor, workshopFeedback, openRecoveryForWork }) {
  const [controller] = useState2(() => suppliedController ?? createRuntimeShellController({
    service: service ?? createRuntimeHttpService(),
    // 浏览器可能在访问 localStorage 属性本身时拒绝；访问留给 controller 的错误边界。
    storage: storage ?? {
      getItem: (key) => globalThis.localStorage?.getItem(key),
      setItem: (key, value) => globalThis.localStorage?.setItem(key, value)
    },
    onDiagnostic,
    runtimeIds
  }));
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const enabledRuntimeIds = view.runtimeIds;
  const [filter, setFilter] = useState2("all");
  const [query, setQuery] = useState2("");
  const [galleryQuery, setGalleryQuery] = useState2("");
  const [workshopChoice, setWorkshopChoice] = useState2();
  const [lostWorkshopRuntime, setLostWorkshopRuntime] = useState2();
  const [workshopSection, setWorkshopSection] = useState2();
  const workshopTitle = useRef2(null);
  const workshopWasNative = useRef2(false);
  const [sessionId, setSessionId] = useState2("");
  const [drawerSession, setDrawerSession] = useState2(null);
  const [resumePending, setResumePending] = useState2(false);
  const [missingWorkKey, setMissingWorkKey] = useState2("");
  const [libraryVisible, setLibraryVisible] = useState2(true);
  const [legacyVisible, setLegacyVisible] = useState2(false);
  const [reloadConfirm, setReloadConfirm] = useState2(false);
  useEffect(() => {
    void controller.refresh();
  }, [controller]);
  useEffect(() => {
    setSessionId("");
  }, [view.selected?.runtimeId, view.selected?.workId]);
  const busy = Boolean(view.operation);
  const works = enabledRuntimeIds.flatMap((id2) => view.catalog[id2].works).filter((row) => (filter === "all" || row.runtimeId === filter) && `${row.title} ${row.description ?? ""}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const galleryWorks = gallery ? enabledRuntimeIds.flatMap((id2) => view.catalog[id2].works).filter((row) => `${row.title} ${row.description ?? ""}`.toLocaleLowerCase().includes(galleryQuery.trim().toLocaleLowerCase())) : [];
  useLayoutEffect2(() => {
    if (gallerySeed) setGalleryQuery("");
  }, [gallerySeed]);
  const authorCatalog = workshopRuntime ? view.catalog[workshopRuntime] : void 0;
  useLayoutEffect2(() => {
    if (!workshopChoice || workshopChoice.runtimeId !== workshopRuntime || authorCatalog?.status !== "ready" || authorCatalog.stale) return;
    if (!authorCatalog.works.some((work) => work.workId === workshopChoice.workId && work.canEdit === true)) {
      setLostWorkshopRuntime(workshopRuntime);
      setWorkshopChoice(void 0);
    }
  }, [authorCatalog, workshopRuntime, workshopChoice]);
  const selected = view.selected;
  const selectedRuntime = selected?.runtimeId;
  const canCreateSession = (runtimeId) => runtimeId !== "cooperative-rp-runtime" && view.catalog[runtimeId].runtime?.canCreate !== false;
  let playUnavailable;
  if (selectedRuntime && Array.isArray(view.playRuntimeIds)) {
    const capability = view.capabilities?.[selectedRuntime];
    if (!view.playRuntimeIds.includes(selectedRuntime)) playUnavailable = "\u6B64\u8FD0\u884C\u7CFB\u7EDF\u5F53\u524D\u672A\u5F00\u653E\u7EDF\u4E00\u6E38\u73A9\u3002";
    else if (capability === void 0) playUnavailable = "\u6B63\u5728\u786E\u8BA4\u6B64\u8FD0\u884C\u7CFB\u7EDF\u7684\u6E38\u73A9\u72B6\u6001\u2026";
    else if (capability === false) playUnavailable = view.capabilityErrors?.[selectedRuntime] ? "\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6\u6E38\u73A9\u72B6\u6001\uFF0C\u8BF7\u5237\u65B0\u76EE\u5F55\u4E0E\u72B6\u6001\u3002" : "\u6B64\u8FD0\u884C\u7CFB\u7EDF\u5F53\u524D\u672A\u5F00\u653E\u7EDF\u4E00\u6E38\u73A9\u3002";
  }
  const unknownOpen = openRecoveryForWork ? openRecoveryForWork(view, selected) : view.uncertainOpen;
  const recoveringSelected = unknownOpen && selected?.runtimeId === unknownOpen.runtimeId && selected?.workId === unknownOpen.workId;
  const newRecovery = drawerMode && recoveringSelected && unknownOpen.intent === "new" ? unknownOpen : void 0;
  const active = view.active;
  const manager = view.manager;
  const hasNative = Boolean(active || manager);
  useEffect(() => {
    setLibraryVisible(!hasNative);
  }, [hasNative]);
  useEffect(() => {
    setReloadConfirm(false);
  }, [active?.runtimeId, active?.workId, active?.sessionId]);
  useLayoutEffect2(() => {
    if (!workshopRuntime) {
      workshopWasNative.current = false;
      return;
    }
    if (workshopWasNative.current !== hasNative) {
      workshopWasNative.current = hasNative;
      if (visible && document.activeElement === document.body) workshopTitle.current?.focus({ preventScroll: true });
    }
  }, [workshopRuntime, hasNative, visible]);
  const lastSession = selected && view.last?.runtimeId === selected.runtimeId && view.last?.workId === selected.workId ? view.sessions.find((row) => row.sessionId === view.last.sessionId) : null;
  const recoverySessionId = recoveringSelected && unknownOpen.intent === "resume" ? unknownOpen.sessionId : null;
  const recoveryInList = Boolean(recoverySessionId && view.sessions.some((row) => row.sessionId === recoverySessionId));
  const selectionKey = selected ? keyOf(selected) : "";
  const selectedCatalog = selectedRuntime ? view.catalog[selectedRuntime] : null;
  const drawerTargetReady = !drawerMode || selectedCatalog?.status === "ready" && selectedCatalog.runtime?.state === "ready";
  const targetBlocked = busy || Boolean(manager) || !drawerTargetReady || Boolean(selectedCatalog?.stale);
  const playBlocked = targetBlocked || Boolean(playUnavailable);
  const listedSelection = drawerMode ? selectedCatalog?.works.find((row) => keyOf(row) === selectionKey) : void 0;
  const selectedDetail = listedSelection ?? selected;
  const canEditSelected = drawerMode ? listedSelection?.canEdit === true : selected?.canEdit;
  const workMissing = drawerMode && selected && selectedCatalog?.status === "ready" && !selectedCatalog.stale && !listedSelection;
  const needsReselection = drawerMode && Boolean(selectionKey) && (workMissing || missingWorkKey === selectionKey);
  useLayoutEffect2(() => {
    if (workMissing) setMissingWorkKey(selectionKey);
  }, [selectionKey, workMissing]);
  useEffect(() => setDrawerSession(null), [selectionKey]);
  const chosenSession = drawerMode ? drawerSession?.workKey === selectionKey && drawerSession?.newRecovery === newRecovery ? drawerSession.sessionId : "" : sessionId;
  const chosenInList = view.sessions.some((row) => row.sessionId === chosenSession);
  const chosenMissing = Boolean(drawerMode && chosenSession && !chosenInList);
  const defaultSession = drawerMode && view.sessions.length > 1 ? "" : view.sessions[0]?.sessionId;
  const actualSession = chosenInList ? chosenSession : chosenMissing ? "" : newRecovery ? "" : recoverySessionId ? recoveryInList ? recoverySessionId : "" : lastSession?.sessionId || defaultSession || "";
  const resume = async () => {
    if (!drawerMode) {
      await controller.open("resume", actualSession);
      return;
    }
    if (!actualSession || playBlocked || resumePending || controller.getSnapshot().operation) return;
    setResumePending(true);
    try {
      await controller.open("resume", actualSession);
    } finally {
      setResumePending(false);
    }
  };
  const sessionLabels = /* @__PURE__ */ new Map();
  if (drawerMode) for (const row of view.sessions) {
    const label = row.title || row.sessionId;
    sessionLabels.set(label, (sessionLabels.get(label) ?? 0) + 1);
  }
  const statuses = /* @__PURE__ */ jsx2("div", { className: "mrs-statuses", "aria-label": "\u8FD0\u884C\u7CFB\u7EDF\u72B6\u6001", children: enabledRuntimeIds.map((id2) => /* @__PURE__ */ jsxs2("div", { "data-runtime": id2, "data-state": view.catalog[id2].runtime?.state ?? "unknown", children: [
    /* @__PURE__ */ jsx2("strong", { children: runtimeLabel(id2) }),
    /* @__PURE__ */ jsx2("span", { children: STATE[view.catalog[id2].runtime?.state] ?? (view.catalog[id2].status === "loading" ? "\u6B63\u5728\u8BFB\u53D6" : "\u72B6\u6001\u672A\u77E5") }),
    view.catalog[id2].stale && /* @__PURE__ */ jsx2("span", { children: "\u76EE\u5F55\u4E3A\u4E0A\u6B21\u8BFB\u53D6" }),
    view.catalog[id2].runtime?.nativeHomeUrl || view.catalog[id2].runtime?.managerOpenRequired === true ? /* @__PURE__ */ jsxs2("button", { className: "mrs-quiet", type: "button", disabled: busy || Boolean(manager) || view.catalog[id2].runtime?.state !== "ready" || drawerMode && view.catalog[id2].status === "loading", onClick: () => controller.openManager(id2), children: [
      "\u7BA1\u7406",
      runtimeLabel(id2),
      "\u4F5C\u54C1\u4E0E\u8FDE\u63A5"
    ] }) : canCreateSession(id2) && /* @__PURE__ */ jsx2("small", { children: "\u539F\u751F\u7BA1\u7406\u5165\u53E3\u5C1A\u672A\u63A5\u5165" })
  ] }, id2)) });
  const diagnostics = /* @__PURE__ */ jsxs2("details", { className: "mrs-diagnostics", children: [
    /* @__PURE__ */ jsx2("summary", { children: "\u8FD0\u884C\u8BCA\u65AD" }),
    /* @__PURE__ */ jsxs2("div", { children: [
      (hasNative || gallery) && statuses,
      gallery && /* @__PURE__ */ jsx2("button", { className: "mrs-quiet", type: "button", disabled: enabledRuntimeIds.some((id2) => view.catalog[id2].status === "loading"), onClick: () => controller.refresh(), children: "\u5237\u65B0\u76EE\u5F55\u4E0E\u72B6\u6001" }),
      enabledRuntimeIds.map((id2) => /* @__PURE__ */ jsxs2("p", { children: [
        /* @__PURE__ */ jsx2("strong", { children: runtimeLabel(id2) }),
        view.catalog[id2].runtime?.version && /* @__PURE__ */ jsxs2(Fragment2, { children: [
          " \xB7 ",
          view.catalog[id2].runtime.version
        ] }),
        view.catalog[id2].runtime?.message && /* @__PURE__ */ jsxs2(Fragment2, { children: [
          " \xB7 ",
          view.catalog[id2].runtime.message
        ] })
      ] }, id2)),
      active && /* @__PURE__ */ jsxs2(Fragment2, { children: [
        /* @__PURE__ */ jsxs2("dl", { className: "mrs-identity", children: [
          /* @__PURE__ */ jsx2("dt", { children: "\u4F5C\u54C1" }),
          /* @__PURE__ */ jsx2("dd", { children: active.workId }),
          active.sessionId && /* @__PURE__ */ jsxs2(Fragment2, { children: [
            /* @__PURE__ */ jsx2("dt", { children: "\u4F1A\u8BDD" }),
            /* @__PURE__ */ jsx2("dd", { children: active.sessionId })
          ] })
        ] }),
        /* @__PURE__ */ jsx2("p", { className: "mrs-load-state", children: active.status === "mounting" ? "\u6B63\u5728\u7B49\u5F85\u539F\u751F\u754C\u9762\u786E\u8BA4\u4F5C\u54C1\u4E0E\u4F1A\u8BDD\u5B9A\u4F4D\u2026" : active.frameLoaded ? "\u539F\u751F\u754C\u9762\u6587\u6863\u5DF2\u8F7D\u5165\uFF1B\u6A21\u578B\u8FDE\u63A5\u4E0E\u751F\u6210\u72B6\u6001\u8BF7\u89C1\u4E0B\u65B9\u539F\u751F\u754C\u9762\u3002" : "\u6B63\u5728\u8F7D\u5165\u539F\u751F\u754C\u9762\u2026" })
      ] })
    ] })
  ] });
  const runtimeFeedback = /* @__PURE__ */ jsxs2(Fragment2, { children: [
    enabledRuntimeIds.map((id2) => /* @__PURE__ */ jsx2(RuntimeError, { error: view.catalog[id2].error, retry: () => controller.refresh() }, id2)),
    /* @__PURE__ */ jsx2(RuntimeError, { error: view.error, retry: view.error?.operation === "confirmOpen" && active ? () => controller.frameLoaded(active) : void 0 }),
    view.notice && /* @__PURE__ */ jsx2("p", { role: "status", className: "mrs-notice", children: view.notice })
  ] });
  const choose = (work) => {
    if (drawerMode && keyOf(work) === missingWorkKey) {
      setMissingWorkKey("");
      setDrawerSession(null);
    }
    void controller.select(work);
  };
  const loading = enabledRuntimeIds.some((id2) => view.catalog[id2].status === "loading");
  const empty = (q) => q ? "\u6CA1\u6709\u5339\u914D\u7684\u4F5C\u54C1\uFF0C\u8BD5\u8BD5\u5176\u4ED6\u540D\u79F0\u3002" : loading ? "\u6B63\u5728\u8BFB\u53D6\u539F\u751F\u4F5C\u54C1\u5E93\u2026" : enabledRuntimeIds.some((id2) => view.catalog[id2].status === "error") ? "\u76EE\u5F55\u5C1A\u672A\u8BFB\u5168\u3002\u8BF7\u68C0\u67E5\u4E0A\u65B9\u9519\u8BEF\u540E\u91CD\u65B0\u8BFB\u53D6\u3002" : "\u8FD9\u91CC\u8FD8\u6CA1\u6709\u4F5C\u54C1\u3002\u8BF7\u5148\u5728\u5BF9\u5E94\u539F\u751F\u7CFB\u7EDF\u4E2D\u5BFC\u5165\u6216\u521B\u5EFA\u4F5C\u54C1\u3002";
  const selection = selected && /* @__PURE__ */ jsxs2("section", { className: "mrs-selection", "aria-label": "\u4F5C\u54C1\u64CD\u4F5C", children: [
    /* @__PURE__ */ jsxs2("p", { className: "mrs-selection-system", children: [
      runtimeLabel(selected.runtimeId),
      gallery && selectedCatalog?.stale && " \xB7 \u4E0A\u6B21\u8BFB\u53D6"
    ] }),
    !gallery && /* @__PURE__ */ jsx2("h2", { children: selectedDetail.title }),
    selectedDetail.description && /* @__PURE__ */ jsx2("p", { className: "mrs-selection-description", children: selectedDetail.description }),
    needsReselection ? /* @__PURE__ */ jsx2("p", { role: "status", children: workMissing ? "\u521A\u624D\u9009\u4E2D\u7684\u4F5C\u54C1\u5DF2\u4E0D\u5728\u6700\u65B0\u76EE\u5F55\u4E2D\uFF0C\u8BF7\u4ECE\u5217\u8868\u91CD\u65B0\u9009\u62E9\u3002" : "\u8BF7\u4ECE\u6700\u65B0\u76EE\u5F55\u91CD\u65B0\u9009\u62E9\u8FD9\u90E8\u4F5C\u54C1\uFF0C\u518D\u8BFB\u53D6\u5B83\u7684\u4F1A\u8BDD\u3002" }) : /* @__PURE__ */ jsxs2(Fragment2, { children: [
      /* @__PURE__ */ jsx2(RuntimeError, { error: view.sessionsError, retry: recoveringSelected ? void 0 : () => controller.select(selected) }),
      recoveringSelected && /* @__PURE__ */ jsx2("button", { className: "mrs-quiet", type: "button", disabled: busy || view.sessionsStatus === "loading", onClick: () => controller.select(selected), children: "\u8BFB\u53D6\u5DF2\u6709\u4F1A\u8BDD" }),
      newRecovery && view.sessionsStatus === "ready" && /* @__PURE__ */ jsx2("p", { role: "status", children: "\u65B0\u5F00\u7684\u4F1A\u8BDD\u7ED3\u679C\u8FD8\u672A\u786E\u8BA4\u3002\u8BF7\u9009\u62E9\u8981\u7EE7\u7EED\u7684\u4F1A\u8BDD\uFF1B\u5982\u679C\u6CA1\u627E\u5230\uFF0C\u8BF7\u518D\u6B21\u8BFB\u53D6\u5DF2\u6709\u4F1A\u8BDD\u3002" }),
      view.sessionsStatus === "loading" && /* @__PURE__ */ jsx2("p", { role: "status", children: "\u6B63\u5728\u8BFB\u53D6\u539F\u751F\u4F1A\u8BDD\u2026" }),
      playUnavailable && /* @__PURE__ */ jsx2("p", { role: "status", children: playUnavailable }),
      !drawerTargetReady && !playUnavailable && !selectedCatalog?.stale && /* @__PURE__ */ jsx2("p", { role: "status", children: selectedCatalog?.status === "loading" ? "\u6B63\u5728\u786E\u8BA4\u76EE\u6807\u8FD0\u884C\u7CFB\u7EDF\u7684\u72B6\u6001\u2026" : "\u76EE\u6807\u8FD0\u884C\u7CFB\u7EDF\u5C1A\u672A\u5C31\u7EEA\uFF0C\u53EF\u5237\u65B0\u76EE\u5F55\u4E0E\u72B6\u6001\u3002" }),
      view.sessionsStatus === "ready" && (chosenMissing ? /* @__PURE__ */ jsx2("p", { role: "status", children: "\u521A\u624D\u9009\u4E2D\u7684\u4F1A\u8BDD\u4E0D\u5728\u6700\u65B0\u5217\u8868\u4E2D\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u3002" }) : recoverySessionId && !recoveryInList && /* @__PURE__ */ jsx2("p", { role: "status", children: "\u76EE\u5F55\u4E2D\u672A\u627E\u5230\u4E0A\u6B21\u5F85\u786E\u8BA4\u7684\u4F1A\u8BDD\u3002\u53EF\u91CD\u65B0\u8BFB\u53D6\uFF0C\u6216\u660E\u786E\u9009\u62E9\u53E6\u4E00\u4EFD\u4F1A\u8BDD\u3002" })),
      view.sessionsStatus === "ready" && (view.sessions.length ? /* @__PURE__ */ jsxs2("div", { className: "mrs-resume", children: [
        /* @__PURE__ */ jsxs2("label", { children: [
          "\u5DF2\u6709\u4F1A\u8BDD",
          /* @__PURE__ */ jsxs2("select", { "aria-label": "\u5DF2\u6709\u4F1A\u8BDD", value: actualSession, onChange: (event) => drawerMode ? setDrawerSession({ workKey: selectionKey, sessionId: event.target.value, newRecovery }) : setSessionId(event.target.value), children: [
            (drawerMode || recoverySessionId && !recoveryInList) && /* @__PURE__ */ jsx2("option", { value: "", disabled: true, children: recoverySessionId && !recoveryInList ? "\u8BF7\u9009\u62E9\u53E6\u4E00\u4EFD\u4F1A\u8BDD" : "\u8BF7\u9009\u62E9\u8981\u7EE7\u7EED\u7684\u4F1A\u8BDD" }),
            view.sessions.map((row) => /* @__PURE__ */ jsxs2("option", { value: row.sessionId, children: [
              row.title || row.sessionId,
              sessionLabels.get(row.title || row.sessionId) > 1 ? ` \xB7 ${row.sessionId}` : "",
              row.sessionId === lastSession?.sessionId ? " \xB7 \u4E0A\u6B21\u6253\u5F00" : ""
            ] }, row.sessionId))
          ] })
        ] }),
        /* @__PURE__ */ jsx2(
          "button",
          {
            className: "mrs-primary",
            type: "button",
            disabled: !resumePending && (!actualSession || playBlocked),
            "aria-disabled": resumePending || void 0,
            onKeyDown: drawerMode ? (event) => {
              if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
            } : void 0,
            onClick: () => void resume(),
            children: "\u7EE7\u7EED\u6240\u9009\u4F1A\u8BDD"
          }
        )
      ] }) : /* @__PURE__ */ jsx2("p", { children: "\u6B64\u4F5C\u54C1\u6682\u65E0\u5DF2\u6709\u4F1A\u8BDD\u3002" })),
      /* @__PURE__ */ jsxs2("div", { className: "mrs-secondary-actions", children: [
        canCreateSession(selected.runtimeId) && /* @__PURE__ */ jsx2("button", { className: !view.sessions.length ? "mrs-primary" : "", type: "button", disabled: playBlocked || Boolean(unknownOpen), onClick: () => controller.open("new"), children: "\u65B0\u5F00\u4F1A\u8BDD" }),
        canEditSelected && /* @__PURE__ */ jsx2("button", { className: "mrs-quiet", type: "button", disabled: targetBlocked, onClick: () => controller.open("edit"), children: "\u9AD8\u7EA7\u7F16\u8F91" })
      ] })
    ] })
  ] });
  const nativeStage = (hasNative || showEmptyStage) && /* @__PURE__ */ jsx2("main", { className: `mrs-stage ${hasNative || busy ? "" : "is-idle"}`, "aria-label": "\u539F\u751F\u8FD0\u884C\u533A\u57DF", "aria-busy": busy, children: manager ? /* @__PURE__ */ jsx2(NativeManager, { manager, controller, busy }) : active ? /* @__PURE__ */ jsxs2(Fragment2, { children: [
    /* @__PURE__ */ jsxs2("div", { className: "mrs-activebar", children: [
      /* @__PURE__ */ jsxs2("div", { children: [
        /* @__PURE__ */ jsx2("strong", { children: active.title }),
        /* @__PURE__ */ jsxs2("span", { children: [
          runtimeLabel(active.runtimeId),
          " \xB7 ",
          active.intent === "edit" ? "\u9AD8\u7EA7\u7F16\u8F91" : "\u539F\u751F\u6E38\u73A9"
        ] })
      ] }),
      /* @__PURE__ */ jsx2("button", { type: "button", disabled: busy, onClick: () => controller.close(), children: "\u4FDD\u5B58\u5E76\u5173\u95ED" })
    ] }),
    active.intent === "edit" && /* @__PURE__ */ jsx2("p", { children: "\u5148\u5728\u4E0B\u65B9\u539F\u751F\u7F16\u8F91\u5668\u4FDD\u5B58\u6216\u53D6\u6D88\u7F16\u8F91\uFF0C\u518D\u4FDD\u5B58\u5E76\u5173\u95ED\u3002" }),
    (busy || active.status === "mounting") && /* @__PURE__ */ jsx2("p", { className: "mrs-pending-state", role: "status", children: busy ? `${ACTION[view.operation.name] ?? "\u64CD\u4F5C"}\u4E2D\uFF0C\u8BF7\u7A0D\u5019\u2026` : "\u6B63\u5728\u7B49\u5F85\u539F\u751F\u754C\u9762\u786E\u8BA4\u4F5C\u54C1\u4E0E\u4F1A\u8BDD\u5B9A\u4F4D\u2026" }),
    view.error && !busy && /* @__PURE__ */ jsx2("div", { className: "mrs-recovery", children: reloadConfirm ? /* @__PURE__ */ jsxs2(Fragment2, { children: [
      /* @__PURE__ */ jsx2("p", { children: "\u91CD\u8F7D\u4F1A\u56DE\u5230\u6B64\u4F1A\u8BDD\u5DF2\u4FDD\u5B58\u7684\u6570\u636E\uFF0C\u5C1A\u672A\u4FDD\u5B58\u7684\u9875\u9762\u8F93\u5165\u53EF\u80FD\u4E22\u5931\u3002\u8BF7\u4F18\u5148\u91CD\u8BD5\u4FDD\u5B58\u5E76\u5173\u95ED\u3002" }),
      /* @__PURE__ */ jsx2("button", { type: "button", onClick: () => {
        controller.reloadNative();
        setReloadConfirm(false);
      }, children: "\u786E\u8BA4\u91CD\u8F7D\u6B64\u4F1A\u8BDD" }),
      /* @__PURE__ */ jsx2("button", { type: "button", onClick: () => setReloadConfirm(false), children: "\u4FDD\u7559\u5F53\u524D\u754C\u9762" })
    ] }) : /* @__PURE__ */ jsx2("button", { type: "button", onClick: () => setReloadConfirm(true), children: "\u91CD\u8F7D\u539F\u751F\u754C\u9762\u2026" }) }),
    /* @__PURE__ */ jsx2(NativeView, { active, controller }, `${active.runtimeId}:${active.workId}:${active.sessionId}:${active.intent}:${active.reload ?? 0}`)
  ] }) : /* @__PURE__ */ jsxs2("div", { className: "mrs-welcome", children: [
    /* @__PURE__ */ jsx2("h2", { children: busy ? "\u6B63\u5728\u6253\u5F00\u539F\u751F\u754C\u9762\u2026" : "\u8BA9\u4F5C\u54C1\u4FDD\u6301\u539F\u6765\u7684\u6837\u5B50" }),
    /* @__PURE__ */ jsx2("p", { children: "\u4ECE\u5DE6\u4FA7\u9009\u62E9\u4F5C\u54C1\uFF0C\u65B0\u5F00\u4F1A\u8BDD\u6216\u7EE7\u7EED\u5DF2\u6709\u4F1A\u8BDD\u3002\u539F\u751F\u8F93\u5165\u3001\u4F5C\u54C1\u754C\u9762\u548C\u9AD8\u7EA7\u7F16\u8F91\u5668\u4F1A\u5728\u8FD9\u91CC\u6253\u5F00\u3002" }),
    !busy && /* @__PURE__ */ jsx2("p", { children: "\u5207\u6362\u4F5C\u54C1\u524D\u4F1A\u5148\u7B49\u5F85\u5F53\u524D\u8FD0\u884C\u7CFB\u7EDF\u786E\u8BA4\u4FDD\u5B58\u5E76\u5173\u95ED\u3002" })
  ] }) });
  if (workshopRuntime) {
    const nativeRuntime = manager?.runtimeId ?? active?.runtimeId ?? workshopRuntime;
    const catalog = view.catalog[workshopRuntime];
    const withEditor = catalog.works.filter((work) => work.canEdit === true);
    const withManager = catalog.runtime?.managerOpenRequired === true || Boolean(catalog.runtime?.nativeHomeUrl);
    const ready = catalog.status === "ready" && catalog.runtime?.state === "ready" && !catalog.stale;
    const chosenWork = workshopChoice?.runtimeId === workshopRuntime ? withEditor.find((work) => work.workId === workshopChoice.workId) : void 0;
    const lostWork = lostWorkshopRuntime === workshopRuntime;
    const selectedSection = workshopSection?.runtimeId === workshopRuntime ? workshopSection.key : void 0;
    const editing = withEditor.length > 0 && (selectedSection !== "manager" || !withManager);
    const actionPrefix = view.play ? "\u4FDD\u5B58\u5F53\u524D\u6E38\u73A9\u5E76" : "";
    const editWork = async () => {
      const snapshot = controller.getSnapshot(), row = snapshot.catalog[workshopRuntime];
      const exact = chosenWork && row?.works.find((work) => keyOf(work) === keyOf(chosenWork) && work.canEdit === true);
      if (!exact || row.status !== "ready" || row.stale || row.runtime?.state !== "ready" || snapshot.operation || snapshot.active || snapshot.manager) return;
      void controller.select(exact);
      if (controller.getSnapshot().selected !== exact) return;
      await openWorkshopEditor("edit");
    };
    return /* @__PURE__ */ jsxs2("section", { className: "multi-runtime-shell od-workshop", "aria-label": `${runtimeLabel(nativeRuntime)}\u5DE5\u574A`, children: [
      /* @__PURE__ */ jsx2("style", { children: runtime_shell_default }),
      /* @__PURE__ */ jsxs2("header", { className: "workshop-section-header", children: [
        /* @__PURE__ */ jsxs2("div", { children: [
          /* @__PURE__ */ jsx2("p", { children: "\u5DE5\u574A" }),
          /* @__PURE__ */ jsx2("h1", { ref: workshopTitle, tabIndex: -1, children: runtimeLabel(nativeRuntime) })
        ] }),
        !hasNative && (withEditor.length > 0 || withManager) && /* @__PURE__ */ jsxs2("div", { className: "subtab-bar", role: "group", "aria-label": "\u5DE5\u574A\u5165\u53E3", children: [
          withEditor.length > 0 && /* @__PURE__ */ jsx2("button", { className: "subtab-btn", type: "button", "aria-pressed": editing, disabled: busy, onClick: () => setWorkshopSection({ runtimeId: workshopRuntime, key: "edit" }), children: "\u539F\u751F\u7F16\u8F91" }),
          withManager && /* @__PURE__ */ jsx2("button", { className: "subtab-btn", type: "button", "aria-pressed": !editing, disabled: busy, onClick: () => setWorkshopSection({ runtimeId: workshopRuntime, key: "manager" }), children: "\u539F\u751F\u7BA1\u7406" })
        ] })
      ] }),
      workshopFeedback,
      runtimeFeedback,
      hasNative ? nativeStage : /* @__PURE__ */ jsxs2("div", { className: "workshop-section-body", children: [
        editing ? /* @__PURE__ */ jsxs2("div", { className: "clean-panel", children: [
          /* @__PURE__ */ jsxs2("label", { children: [
            "\u9009\u62E9\u4F5C\u54C1",
            /* @__PURE__ */ jsxs2("select", { value: chosenWork?.workId ?? "", onChange: (event) => {
              setLostWorkshopRuntime(void 0);
              setWorkshopChoice({ runtimeId: workshopRuntime, workId: event.target.value });
            }, disabled: busy, children: [
              /* @__PURE__ */ jsx2("option", { value: "", disabled: true, children: "\u8BF7\u9009\u62E9\u8981\u7F16\u8F91\u7684\u4F5C\u54C1" }),
              withEditor.map((work) => /* @__PURE__ */ jsxs2("option", { value: work.workId, children: [
                work.title,
                withEditor.some((other) => other !== work && other.title === work.title) ? ` \xB7 ${work.workId}` : ""
              ] }, keyOf(work)))
            ] })
          ] }),
          lostWork && /* @__PURE__ */ jsx2("p", { role: "status", children: "\u521A\u624D\u9009\u4E2D\u7684\u4F5C\u54C1\u5DF2\u4E0D\u53EF\u7F16\u8F91\uFF0C\u8BF7\u4ECE\u5F53\u524D\u76EE\u5F55\u91CD\u65B0\u9009\u62E9\u3002" }),
          /* @__PURE__ */ jsxs2("button", { className: "mrs-primary", type: "button", disabled: !chosenWork || !ready || busy, onClick: () => void editWork(), children: [
            actionPrefix,
            "\u6253\u5F00\u9AD8\u7EA7\u7F16\u8F91"
          ] })
        ] }) : withManager ? /* @__PURE__ */ jsxs2("div", { className: "clean-panel", children: [
          /* @__PURE__ */ jsxs2("p", { children: [
            "\u5728",
            runtimeLabel(workshopRuntime),
            "\u7684\u539F\u751F\u754C\u9762\u7BA1\u7406\u4F5C\u54C1\u4E0E\u8FDE\u63A5\u3002"
          ] }),
          /* @__PURE__ */ jsxs2("button", { className: "mrs-primary", type: "button", disabled: !ready || busy, onClick: () => void controller.openManager(workshopRuntime), children: [
            actionPrefix,
            "\u6253\u5F00\u539F\u751F\u7BA1\u7406"
          ] })
        ] }) : /* @__PURE__ */ jsx2("p", { role: "status", children: "\u5F53\u524D\u76EE\u5F55\u6CA1\u6709\u53EF\u6253\u5F00\u7684\u539F\u751F\u7F16\u8F91\u6216\u7BA1\u7406\u5165\u53E3\u3002" }),
        !ready && (withEditor.length > 0 || withManager) && /* @__PURE__ */ jsx2("p", { role: "status", children: "\u8FD0\u884C\u7CFB\u7EDF\u5C1A\u672A\u5C31\u7EEA\uFF0C\u6216\u4F5C\u54C1\u76EE\u5F55\u9700\u8981\u66F4\u65B0\u3002" }),
        /* @__PURE__ */ jsx2("button", { className: "mrs-quiet", type: "button", disabled: busy || loading, onClick: () => controller.refresh(), children: "\u5237\u65B0\u76EE\u5F55\u4E0E\u72B6\u6001" })
      ] })
    ] });
  }
  if (gallery) return /* @__PURE__ */ jsxs2("section", { className: "multi-runtime-shell is-browsing", "data-region": "multi-runtime-shell", "aria-label": "\u8FD0\u884C\u7CFB\u7EDF\u4F5C\u54C1\u5E93", children: [
    /* @__PURE__ */ jsx2("style", { children: runtime_shell_default }),
    runtimeFeedback,
    /* @__PURE__ */ jsx2(
      WorksStage,
      {
        seed: gallerySeed,
        works: galleryWorks,
        runtimeIds: enabledRuntimeIds,
        recent: recentKeys,
        query: galleryQuery,
        setQuery: setGalleryQuery,
        choose,
        artwork: (work) => /* @__PURE__ */ jsx2(WorkCover, { work }),
        details: selection,
        busy: busy || hasNative,
        loading: view.sessionsStatus === "loading",
        empty: empty(galleryQuery.trim()),
        visible
      },
      gallerySeed?.key ?? "library"
    ),
    diagnostics
  ] });
  return /* @__PURE__ */ jsxs2("section", { className: `multi-runtime-shell ${hasNative ? "is-playing" : "is-browsing"}`, "data-region": "multi-runtime-shell", "aria-label": "\u8FD0\u884C\u7CFB\u7EDF\u4F5C\u54C1\u5E93", children: [
    /* @__PURE__ */ jsx2("style", { children: runtime_shell_default }),
    /* @__PURE__ */ jsxs2("header", { className: "mrs-header", children: [
      /* @__PURE__ */ jsxs2("div", { children: [
        /* @__PURE__ */ jsx2("h1", { children: "\u4F5C\u54C1\u5E93" }),
        !hasNative && /* @__PURE__ */ jsx2("p", { children: "\u9009\u4F5C\u54C1\uFF0C\u56DE\u5230\u5B83\u81EA\u5DF1\u7684\u4E16\u754C\u3002" })
      ] }),
      /* @__PURE__ */ jsxs2("nav", { "aria-label": "\u4F5C\u54C1\u5BFC\u822A", children: [
        hasNative && /* @__PURE__ */ jsx2("button", { type: "button", "aria-pressed": libraryVisible, onClick: () => setLibraryVisible((value) => !value), children: libraryVisible ? "\u6536\u8D77\u4F5C\u54C1\u5E93" : "\u5C55\u5F00\u4F5C\u54C1\u5E93" }),
        legacyEditor && /* @__PURE__ */ jsx2("button", { type: "button", "aria-pressed": legacyVisible, onClick: () => setLegacyVisible((value) => !value), children: "\u5236\u4F5C\u5DE5\u4F5C\u53F0" }),
        /* @__PURE__ */ jsx2("button", { className: "mrs-quiet", type: "button", disabled: loading, onClick: () => controller.refresh(), children: "\u5237\u65B0\u76EE\u5F55\u4E0E\u72B6\u6001" })
      ] })
    ] }),
    !hasNative && statuses,
    diagnostics,
    runtimeFeedback,
    legacyVisible && legacyEditor && /* @__PURE__ */ jsx2("section", { "aria-label": "\u539F\u5236\u4F5C\u5DE5\u4F5C\u53F0", children: legacyEditor }),
    /* @__PURE__ */ jsxs2("div", { className: `mrs-layout ${hasNative ? "has-native" : ""} ${libraryVisible ? "library-open" : ""}`, children: [
      (libraryVisible || !hasNative) && /* @__PURE__ */ jsxs2("aside", { className: "mrs-library", "aria-label": "\u9009\u62E9\u4F5C\u54C1\u4E0E\u4F1A\u8BDD", children: [
        /* @__PURE__ */ jsxs2("div", { className: "mrs-filters", children: [
          /* @__PURE__ */ jsxs2("label", { children: [
            "\u8FD0\u884C\u7CFB\u7EDF",
            /* @__PURE__ */ jsxs2("select", { "aria-label": "\u8FD0\u884C\u7CFB\u7EDF", value: filter, onChange: (event) => setFilter(event.target.value), children: [
              /* @__PURE__ */ jsx2("option", { value: "all", children: "\u5168\u90E8\u4F5C\u54C1" }),
              enabledRuntimeIds.map((id2) => /* @__PURE__ */ jsx2("option", { value: id2, children: runtimeLabel(id2) }, id2))
            ] })
          ] }),
          /* @__PURE__ */ jsxs2("label", { children: [
            "\u67E5\u627E\u4F5C\u54C1",
            /* @__PURE__ */ jsx2("input", { "aria-label": "\u67E5\u627E\u4F5C\u54C1", type: "search", value: query, placeholder: "\u4F5C\u54C1\u540D\u79F0\u6216\u7B80\u4ECB", onChange: (event) => setQuery(event.target.value) })
          ] })
        ] }),
        /* @__PURE__ */ jsxs2("div", { className: `mrs-library-body ${selected ? "has-selection" : ""}`, children: [
          /* @__PURE__ */ jsxs2("div", { children: [
            /* @__PURE__ */ jsx2("ul", { className: "mrs-works", "aria-label": "\u4F5C\u54C1\u5217\u8868", children: works.map((work) => /* @__PURE__ */ jsx2("li", { children: /* @__PURE__ */ jsxs2(
              "button",
              {
                type: "button",
                className: drawerMode ? "drawer-item" : void 0,
                disabled: busy,
                "aria-current": selected && keyOf(selected) === keyOf(work) ? "true" : void 0,
                onClick: () => choose(work),
                "data-work-id": work.workId,
                "data-runtime": work.runtimeId,
                children: [
                  /* @__PURE__ */ jsx2(WorkCover, { work }),
                  /* @__PURE__ */ jsxs2("span", { className: "mrs-book-copy", children: [
                    /* @__PURE__ */ jsx2("strong", { title: work.title, children: work.title }),
                    /* @__PURE__ */ jsxs2("small", { children: [
                      runtimeLabel(work.runtimeId),
                      view.catalog[work.runtimeId].stale ? " \xB7 \u4E0A\u6B21\u8BFB\u53D6" : ""
                    ] }),
                    work.description && /* @__PURE__ */ jsx2("span", { className: "mrs-description", children: work.description })
                  ] })
                ]
              }
            ) }, keyOf(work))) }),
            !works.length && /* @__PURE__ */ jsx2("p", { className: "mrs-empty", children: empty(query) })
          ] }),
          selection
        ] })
      ] }),
      nativeStage
    ] })
  ] });
}
export {
  NativeManager,
  RuntimeShell
};
