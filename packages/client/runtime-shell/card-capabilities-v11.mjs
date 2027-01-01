// Shared v1.1 frontend contract helpers for:
// 1. Three-tier zero-friction card capability authorization (rph-0.2-api.md L210-228 + L84)
// 2. modelInvoked in-place re-authorization guard & AGENT_TOOL_BLOCKED formatting (L201-205)
// 3. AT zero-cost dry-run request/error formatting (L229-236)
// 4. Readable float formatting & CJK punctuation bold helper (Batch 4 P2)

import { panelResourceEvidence, panelResourceSummary } from './panel-resource-feedback.mjs';

export const PERMANENT_LOCKED_CAPABILITIES = Object.freeze([
  'credentials',
  'otherWorks',
  'filesystem',
  'shell',
  'unregisteredModules',
]);

export const DEFAULT_SANDBOX_AUTO_CAPABILITIES = Object.freeze([
  'card_iframe',
  'network_fetch',
]);

export const CAPABILITY_STATE_LABELS = Object.freeze({
  allowed: '已允许',
  needsApproval: '需确认',
  denied: '已拒绝',
  unsupported: '当前不支持',
});

export const PENDING_REMOTE_KIND_LABELS = Object.freeze({
  literal: '字面外链',
  derived: '拼接推演',
  pattern: '动态片段',
});

/**
 * Extracts offline static external script candidates from stShellState.compiled.pendingRuntime.
 * Per rph-0.2-api.md L282-286: strictly diagnostic only — NEVER merge into remote_script approval domains.
 */
export function normalizePendingRemoteDiagnostics(snapshot) {
  const pending = snapshot?.stShellState?.compiled?.pendingRuntime;
  if (!pending || typeof pending !== 'object') return null;
  const domains = Array.isArray(pending.remoteScriptDomains)
    ? pending.remoteScriptDomains.map(d => String(d || '').trim()).filter(Boolean)
    : [];
  const scripts = Array.isArray(pending.remoteScripts)
    ? pending.remoteScripts
        .filter(item => item && typeof item === 'object')
        .map(item => ({
          source: String(item.source || '').trim(),
          domain: String(item.domain || '').trim(),
          url: String(item.url || '').trim(),
          kind: ['literal', 'derived', 'pattern'].includes(item.kind) ? item.kind : 'literal',
        }))
        .filter(item => item.domain || item.url)
    : [];
  if (!domains.length && !scripts.length) return null;
  return { domains, scripts };
}

export function classifyStPanelError(error) {
  const code = String(error?.code || '').trim();
  const msg = String(error?.message || '');
  if (code === 'ST_PANEL_DYNAMIC_CODE' || /unsafe-eval|Refused to evaluate a string as JavaScript/i.test(msg)) {
    return {
      kind: 'dynamic-code',
      code: 'ST_PANEL_DYNAMIC_CODE',
      summary: '当前处于「严格沙盒模式」，已暂停此卡的动态面板脚本。正文可正常阅读；若信任此卡，可在设置中切回「默认全兼容」。',
    };
  }
  const summary = panelResourceSummary(code, panelResourceEvidence(error?.resource?.kind, code, error?.resource));
  if (summary) return { kind: 'remote-dependency', code, summary };
  return {
    kind: 'runtime',
    code: code || 'ST_AUTHOR_PANEL_SCRIPT',
    summary: msg || '面板脚本执行异常，正文仍可正常阅读。',
  };
}

export function isPermanentLockedCapability(capability) {
  return PERMANENT_LOCKED_CAPABILITIES.includes(String(capability || '').trim());
}

// Use the current card's effective decision, not a remembered choice or a sandbox default.
// The host still owns declaration, URL and grant-version checks at download time.
export function canLoadCardResource(receipt, kind, url) {
  const caps = receipt.cardCapabilities;
  if (!caps) return receipt.grants?.network_fetch === true;
  if (receipt.grants?.card_iframe !== true) return false;
  if (kind === 'image' || kind === 'binary' || kind === 'css') return caps.states?.static_media === 'allowed';
  if (caps.states?.remote_script !== 'allowed' || !Array.isArray(caps.remoteScriptDomains) || !URL.canParse(url)) return false;
  const address = new URL(url);
  return address.protocol === 'https:' && !address.port && !address.username && !address.password &&
    (caps.externalAccess?.effectiveMode === 'public' || caps.remoteScriptDomains.includes(address.hostname));
}

export function normalizeCardCapabilities(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rawStates = raw.states && typeof raw.states === 'object' ? raw.states : {};
  const states = {};
  for (const [k, v] of Object.entries(rawStates)) {
    if (isPermanentLockedCapability(k)) continue;
    if (['allowed', 'needsApproval', 'denied', 'unsupported'].includes(v)) {
      states[k] = v;
    }
  }
  const remoteScriptDomains = Array.isArray(raw.remoteScriptDomains)
    ? raw.remoteScriptDomains.map(d => String(d || '').trim()).filter(Boolean)
    : [];
  const risks = Array.isArray(raw.risks)
    ? raw.risks.map(r => (typeof r === 'string' ? r : String(r?.message || r?.code || ''))).filter(Boolean)
    : Object.values(raw.risks ?? {}).filter(r => typeof r === 'string' && r.trim());
  return {
    defaultSandbox: raw.defaultSandbox !== false,
    ...(raw.externalAccess && { externalAccess: { ...raw.externalAccess }, resourceEpoch: raw.resourceEpoch }),
    states,
    remoteScriptDomains,
    risks,
    mvuVersion: raw.mvuVersion ?? null,
    ...(raw.sessionId ? { sessionId: String(raw.sessionId) } : {}),
    ...(raw.branchId ? { branchId: String(raw.branchId) } : {}),
  };
}

export function canUseRollPoolProjection(cardCaps, snapshot) {
  if (!cardCaps || !snapshot) return false;
  const snapSession = snapshot.sessionId || snapshot.memoryScope?.sessionId || '';
  const snapBranch = snapshot.memoryScope?.branchId || snapshot.branchId || '';
  return Boolean(snapSession && snapBranch && cardCaps.sessionId === snapSession && cardCaps.branchId === snapBranch);
}

export function buildRemoteScriptRiskSummary(cardCaps) {
  const domains = Array.isArray(cardCaps?.remoteScriptDomains) ? cardCaps.remoteScriptDomains : [];
  return {
    title: '允许加载外部脚本（需逐卡确认）',
    domains,
    riskText: '外部脚本、模块或页面来自第三方网站，允许后可读写本面板内的数据。',
    isolationPromise: '即使允许加载，RPH 仍会物理隔离你的 API 密钥、其他作品存档与本机文件；随时可撤销。',
    canApprove: domains.length > 0,
  };
}

export function buildAutoSendRiskSummary() {
  return {
    title: '允许卡内按钮直接代发消息（会消耗额度）',
    riskText: '开启后，卡片里的快捷按钮可直接代你发消息并调用模型，可能产生实际额度消耗。',
    isolationPromise: '默认关闭；仅对当前角色卡版本生效，随时可在「设置 → 卡片互动与安全」关闭。',
  };
}

export function normalizeStScriptGrants(raw) {
  if (!raw || typeof raw !== 'object') return { scripts: [], modelSelection: null };
  const scripts = Array.isArray(raw.scripts)
    ? raw.scripts.filter(item => item && typeof item === 'object' && item.card).map(item => ({
        card: item.card,
        requiresModel: Boolean(item.requiresModel),
        scriptId: String(item.card?.scriptId || item.scriptId || 'script'),
        title: String(item.title || item.card?.scriptId || '本地事件更新器'),
        update: {
          state: String(item.update?.state || 'unsupported'),
          grantVersion: Number.isSafeInteger(item.update?.grantVersion) ? item.update.grantVersion : 0,
          terms: item.update?.terms && typeof item.update.terms === 'object' ? item.update.terms : null,
        },
        generate: {
          state: String(item.generate?.state || 'unsupported'),
          grantVersion: Number.isSafeInteger(item.generate?.grantVersion) ? item.generate.grantVersion : 0,
          terms: item.generate?.terms && typeof item.generate.terms === 'object' ? item.generate.terms : null,
        },
      }))
    : [];
  return {
    scripts,
    modelSelection: raw.modelSelection && typeof raw.modelSelection === 'object' ? raw.modelSelection : null,
  };
}

export function parseScriptPathsText(text, fallbackPaths = []) {
  const raw = String(text || '').trim();
  if (!raw) return fallbackPaths.slice(0, 128);
  const lines = raw.split(/\r?\n|,|;/).map(s => s.trim()).filter(Boolean);
  const paths = [];
  for (const line of lines) {
    const segs = line.split('.').map(s => s.trim()).filter(Boolean);
    if (segs.length) paths.push(segs);
    if (paths.length >= 128) break;
  }
  return paths;
}

export function formatScriptPathsText(paths) {
  if (!Array.isArray(paths) || !paths.length) return '';
  return paths
    .filter(p => Array.isArray(p) && p.length)
    .map(p => p.join('.'))
    .join('\n');
}

export function clampScriptHistoryLimit(val, fallback = 4) {
  const n = Math.trunc(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(16, n));
}

export function clampScriptMaxTokens(val, fallback = 1024) {
  const n = Math.trunc(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(4096, n));
}

export function formatStCapabilityError(error) {
  const code = String(error?.code || '').trim();
  switch (code) {
    case 'ST_ROLL_POOL_DENIED':
      return '模板骰池未获授权或已撤销，请确认授权后再试。';
    case 'ST_ROLL_POOL_STALE':
      return '卡片、存档或世界书已更新，已重新拉取最新骰池凭据，请重新确认。';
    case 'CUSTOM_UI_CAPABILITY_DECISION':
      return '远程脚本域名名单不一致或缺少有效确认，请重新核对域名后再确认。';
    case 'ST_SCRIPT_UPDATE_DENIED':
      return '后台事件脚本尚未获准运行，正文已保留，未修改状态数值。';
    case 'ST_SCRIPT_GENERATE_DENIED':
      return '独立模型调用尚未获准或范围不匹配，正文已保留，未调用模型。';
    case 'ST_SCRIPT_STALE':
      return '脚本、角色卡或世界书已更新，请刷新授权状态后再确认。';
    case 'ST_SCRIPT_ABORTED':
      return '后台变量更新已取消，已保存的正文不受影响。';
    case 'ST_SCRIPT_INELIGIBLE':
      return '当前楼层不满足脚本更新条件，正文不受影响。';
    case 'ST_SCRIPT_UNSUPPORTED':
      return '当前角色卡暂不支持后台事件脚本。';
    case 'ST_SCRIPT_NO_TASK':
      return '未找到对应的后台更新任务（可能已完成或被替换），请刷新存档查看最新状态。';
    case 'PLAY_SCOPE_INVALID':
      return '当前分支或存档已切换，请刷新存档后再试。';
    default:
      return String(error?.publicMessage || error?.message || '操作未完成，请核对当前状态后重试。');
  }
}

const REAUTHORIZABLE_DENIAL_CODES = new Set([
  'ST_MVU_DENIED',
  'ST_ROLL_POOL_DENIED',
  'ST_SCRIPT_UPDATE_DENIED',
  'ST_SCRIPT_GENERATE_DENIED',
  'CUSTOM_UI_CAPABILITY_DENIED',
  'ST_CAPABILITY_DENIED',
]);

/**
 * Implements rph-0.2-api.md L201-205:
 * ONLY when error.modelInvoked === false AND saveState === 'not-committed'
 * AND no pending/conflicting request exists AND error is a permission denial
 * may UI offer in-place re-authorization + retry.
 * When modelInvoked === true, missing, disconnected, or saveState === 'unknown'/'saved',
 * NEVER auto-resend — require playRead verification first.
 */
export function evaluateModelInvokedRecovery({ error, evidence = null, hasPendingOrConflict = false } = {}) {
  const code = String(error?.code || '').trim();
  const modelInvoked = typeof error?.modelInvoked === 'boolean'
    ? error.modelInvoked
    : (typeof evidence?.modelInvoked === 'boolean' ? evidence.modelInvoked : null);
  const saveState = String(error?.saveState || evidence?.saveState || '').trim() || null;

  if (code === 'AGENT_TOOL_BLOCKED') {
    return {
      allowInPlaceReauthorize: false,
      mustReadFirst: false,
      toolBlocked: true,
      modelInvoked,
      saveState,
      message: formatAgentToolBlockedError(error),
    };
  }

  const isDenial = REAUTHORIZABLE_DENIAL_CODES.has(code);
  if (modelInvoked === false && saveState === 'not-committed' && !hasPendingOrConflict && isDenial) {
    return {
      allowInPlaceReauthorize: true,
      mustReadFirst: false,
      toolBlocked: false,
      modelInvoked: false,
      saveState: 'not-committed',
      denialCode: code,
      message: '缺少本次操作需要的权限。这条消息还没有发给模型。',
    };
  }

  if (modelInvoked === true || saveState === 'unknown' || saveState === 'saved' || (isDenial && modelInvoked !== false)) {
    return {
      allowInPlaceReauthorize: false,
      mustReadFirst: true,
      toolBlocked: false,
      modelInvoked,
      saveState,
      message: modelInvoked === true
        ? '刚才那条消息已发往模型，为免重复扣费，已暂停重发。你的输入草稿还在，请先点「刷新核对」看看回复是否已生成。'
        : '未能确认刚才那条消息是否已发送或保存，你的输入草稿还在，请先点「刷新核对」确认存档状态，不要重复发送。',
    };
  }

  return {
    allowInPlaceReauthorize: false,
    mustReadFirst: false,
    toolBlocked: false,
    modelInvoked,
    saveState,
    message: String(error?.publicMessage || error?.message || ''),
  };
}

export function formatAgentToolBlockedError(error) {
  const blocker = error?.blocker && typeof error.blocker === 'object' ? error.blocker : null;
  if (blocker?.errorCode === 'WORKSHOP_NO_PROGRESS')
    return '助手在重复已经完成的检查，已停止本轮。请先核对已保存的内容和待审修改。';
  if (blocker?.errorCode === 'AGENT_DRAFT_CHANGED')
    return '助手使用的版本与当前稿件不符，已暂停。请核对草稿和待审修改，再让助手读取最新内容，只改还缺的部分。';
  if (blocker?.errorCode === 'AGENT_TECH_VALIDATION_REQUIRED')
    return '本次改动未通过检查，已暂停。请核对草稿和待审修改，再让助手只修正未通过的部分。';
  if (!blocker) {
    return String(error?.message || '后台辅助工具连续两次未能跑通，已暂停自动重试，交由你确认下一步。');
  }
  const tool = String(blocker.tool || '辅助工具');
  const attempts = Number.isFinite(Number(blocker.attempts)) ? Number(blocker.attempts) : 2;
  const nextStep = blocker.nextStep === 'review' ? '已暂停自动重试，交由你确认下一步' : String(blocker.nextStep || '请确认下一步');
  return `后台辅助工具「${tool}」连续 ${attempts} 次未能跑通，${nextStep}。`;
}

/**
 * Strictly builds AT dry-run inspect payload per rph-0.2-api.md L231:
 * ONLY { bindingId, scope, expectedRevision, text } — never memory snapshots, tools, or model fields.
 */
export function buildAtDryRunRequest(snapshot, rawText) {
  const text = String(rawText ?? '');
  if (!text.trim()) {
    throw Object.assign(new Error('请输入拟发送的非空测试消息再运行干跑预览。'), { code: 'AT_DRY_RUN_TEXT_REQUIRED' });
  }
  const binding = snapshot?.archiveBinding;
  const scope = binding?.scope;
  const bindingId = typeof binding?.bindingId === 'string' ? binding.bindingId.trim() : '';
  const revision = snapshot?.revision != null ? String(snapshot.revision).trim() : '';
  if (!bindingId || !scope || scope.runtimeId !== 'agent-tavern' || !revision) {
    throw Object.assign(new Error('当前存档缺少有效的 AT 档案绑定或修订号，请先刷新或重开本档。'), { code: 'PLAY_SCOPE_INVALID' });
  }
  return {
    bindingId,
    scope: {
      workspaceId: String(scope.workspaceId || ''),
      runtimeId: 'agent-tavern',
      workId: String(scope.workId || ''),
      sessionId: String(scope.sessionId || ''),
      branchId: String(scope.branchId || ''),
    },
    expectedRevision: revision,
    text,
  };
}

export function formatAtDryRunError(error) {
  const code = String(error?.code || '').trim();
  switch (code) {
    case 'PLAY_ARCHIVE_RETIRED':
    case 'PLAY_SCOPE_INVALID':
      return '当前存档或分支已切换，已清空旧预览，请重新打开目标存档后再试。';
    case 'REVISION_STALE':
      return '存档刚刚有新进展，请先刷新当前存档再重新生成预览。';
    case 'TURN_BUSY':
      return '当前存档正在生成回复，请等本轮完成后再试。';
    case 'SETTLEMENT_NOT_COMMITTED':
      return '上一轮状态结算尚未完成，请先补完结算后再试。';
    case 'SETTLEMENT_ARCHIVE_PENDING':
      return '后台记忆整理仍在进行中，请稍候完成后再试。';
    default:
      return String(error?.publicMessage || error?.message || '模拟预览未能生成，请刷新存档后重试。');
  }
}

/**
 * Formats noisy IEEE-754 floats (like 2.4000000000000004) for display in repair inputs
 * while preserving integer/short values and never altering untouched fields on submit.
 */
export function formatReadableNumberValue(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value ?? '');
  const raw = String(value);
  if (!raw.includes('.') || raw.length <= 12) return raw;
  const rounded = Number(value.toPrecision(12));
  return Number.isFinite(rounded) ? String(rounded) : raw;
}

export const ST_COMPAT_BOTTOM_LINES =
  '安全底线：无论哪种模式，角色卡都绝无可能读取你的 API 密钥、本机文件或其他作品存档。';

export function isHighCompatMode({ defaultSandbox, cardCapabilities } = {}) {
  if (typeof defaultSandbox === 'boolean') return defaultSandbox;
  if (typeof cardCapabilities?.defaultSandbox === 'boolean') return cardCapabilities.defaultSandbox;
  return true;
}

export function formatCompatModeLabel(highCompat) {
  return highCompat ? '默认全兼容（推荐）' : '严格沙盒模式';
}

export const WORKSHOP_PRECHECK_CAUSE_LABELS = Object.freeze({
  recursive_depth: '递归深度差异（正式引擎多跳递归或条目间触发）',
  budget: 'Token 预算或世界书限额差异',
  history: '历史扫描窗口、上下文裁剪或记忆取舍差异',
  pending_capability: '卡片能力授权条件差异（未获准不运行事件脚本）',
  execution_env: '动态模板或执行环境差异（需隔离试玩或引擎运行态）',
});

export const WORKSHOP_PRECHECK_BLOCKED_LABELS = Object.freeze({
  ST_EJS_DYNAMIC: '含动态模板脚本，静态模拟不执行脚本，请使用隔离试玩验证',
  ST_CONTEXT_BUDGET_EXCEEDED: '内容超出上下文长度上限',
  CONTEXT_EXCEEDED: '对话内容超出上下文上限',
  SETTING_CONTEXT_EXCEEDED: '常驻设定超出上下文窗口',
  ST_MVU_DENIED: '动态状态更新能力尚未开启',
});

/**
 * Strictly constructs the 5-field workshopPrecheck.compare input per rph-0.2-api.md L288-292.
 * Never includes substitute history, draft text, grants, memories, or model parameters.
 */
export function buildWorkshopPrecheckRequest(trialSnapshot, text) {
  const cleanText = String(text ?? '').trim();
  if (!cleanText) {
    throw Object.assign(new Error('请输入拟发送的非空测试文本后再执行正式复算。'), { code: 'HOST_02_INPUT' });
  }
  const bindingId = trialSnapshot?.archiveBinding?.bindingId;
  const scope = trialSnapshot?.archiveBinding?.scope;
  const cardRevision = trialSnapshot?.cardUiIdentity?.cardRevision;
  const expectedRevision = trialSnapshot?.revision !== undefined && trialSnapshot?.revision !== null
    ? String(trialSnapshot.revision).trim()
    : '';
  if (!bindingId || !scope || typeof scope !== 'object' || !cardRevision || !expectedRevision) {
    throw Object.assign(new Error('当前作品尚未打开有效的试玩或游玩档案绑定，请先点击「试玩」或打开该卡后再复算。'), { code: 'PLAY_ARCHIVE_RETIRED' });
  }
  return {
    bindingId: String(bindingId),
    scope: {
      workspaceId: String(scope.workspaceId || ''),
      runtimeId: String(scope.runtimeId || ''),
      workId: String(scope.workId || ''),
      sessionId: String(scope.sessionId || ''),
      branchId: String(scope.branchId || ''),
    },
    cardRevision: String(cardRevision),
    expectedRevision,
    text: cleanText,
  };
}

export function verifyWorkshopPrecheckReply(request, reply) {
  if (!request || !reply || typeof reply !== 'object') return false;
  if (String(reply.cardRevision || '') !== String(request.cardRevision || '')) return false;
  if (String(reply.revision || '') !== String(request.expectedRevision || '')) return false;
  const a = request.scope || {};
  const b = reply.scope || {};
  return ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].every(k => String(a[k] || '') === String(b[k] || ''));
}

export function formatWorkshopPrecheckError(error) {
  const code = String(error?.code || '').trim();
  switch (code) {
    case 'HOST_02_INPUT':
      return '检查参数不合法，请确认已填入测试文本后再试。';
    case 'PLAY_SCOPE_INVALID':
    case 'PLAY_ARCHIVE_RETIRED':
      return '当前试玩档已切换或失效，请重新打开试玩或活动档后再比对。';
    case 'REVISION_STALE':
      return '卡片版本或存档进度已更新，请重新打开最新档后再比对。';
    case 'TURN_BUSY':
      return '当前试玩档仍在生成或结算中，请等待结束后再比对。';
    case 'SETTLEMENT_NOT_COMMITTED':
    case 'SETTLEMENT_ARCHIVE_PENDING':
      return formatAtDryRunError(error);
    default:
      return String(error?.publicMessage || error?.message || '正式复算未完成，请核对试档状态后重试。');
  }
}
