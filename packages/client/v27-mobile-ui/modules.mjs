import { maintenanceOptions, describePreflight, offlineGuide } from '../runtime-shell/archive-maintenance-client.mjs';
import { renderMobileMarkdown } from './fixes.mjs';
import { formatSevenDayCacheSummary } from '../v17-desktop-ui/context-insight-format.mjs';
import {
  normalizeGlobalExternalAccess,
  normalizeCardExternalAccess,
  formatGlobalExternalAccessLabel,
  formatCardExternalAccessSummary
} from '../v17-desktop-ui/external-access-helpers.mjs';
import { summarizeStEffectiveDiyState } from '../v17-desktop-ui/engine-diy-helpers.mjs';
import { formatStGlobalRegexScopeDetail } from '../v17-desktop-ui/st-global-regex-helpers.mjs';
import { formatAtArchiveStageNotice } from '../v17-desktop-ui/archive-preflight-helpers.mjs';
import { renderBundledPluginConsentHTML } from '../v17-desktop-ui/bundled-plugin-consent.mjs';
import {
  OFFICIAL_THEME_FAMILIES,
  THEME_MODE_OPTIONS,
  resolveThemeState,
  detectSystemPrefersDark
} from '../v17-desktop-ui/theme-system.mjs';
import { renderHelpPageHTML } from '../v17-desktop-ui/help-center-content.mjs';
import {
  PRODUCT_POSITIONING,
  ONBOARDING_PROVIDER_PRESETS
} from '../v17-desktop-ui/onboarding-presets.mjs';
import { BRAND_LOGO_OFFICIAL } from './brand-assets.mjs';
import { feedbackSummary } from '../runtime-shell/feedback-files.mjs';
import { HELP_CONTACT, isFeedbackPreviewFresh } from '../runtime-shell/help-contact.mjs';
import { promptEditor } from '../runtime-shell/st-prompt-blocks.mjs';
import { roleSelectors, backgroundOptions, modelChoice } from '../runtime-shell/role-model-client.mjs';
import { rolePresetControls } from '../runtime-shell/role-preset.mjs';
import { writingLabel, naturalWritingLabel } from '../runtime-shell/play-writing.mjs';
import { localTemplates } from '../runtime-shell/template-choice.mjs';
import {
  CAPABILITY_STATE_LABELS,
  PENDING_REMOTE_KIND_LABELS,
  ST_COMPAT_BOTTOM_LINES,
  formatCompatModeLabel,
  WORKSHOP_PRECHECK_CAUSE_LABELS,
  WORKSHOP_PRECHECK_BLOCKED_LABELS,
  isPermanentLockedCapability,
  normalizeCardCapabilities,
  normalizePendingRemoteDiagnostics,
  canUseRollPoolProjection,
  buildRemoteScriptRiskSummary,
  buildAutoSendRiskSummary,
  formatScriptPathsText
} from '../runtime-shell/card-capabilities-v11.mjs';
import { greetingTitle, worldbookOrder, saveTitle } from '../runtime-shell/friend-beta-experience.mjs';
import { atTurnOptions, atTurnOptionValue, lwTiers, lwTierHelp } from '../runtime-shell/play-options.mjs';
import { normalizeWorldbookKeys } from './fixes.mjs';
import { renderAgentReview, renderDraftActions, workshopPermissions } from './workshop-draft.mjs';
import { guidedProjectLabel, workshopCanEdit, describeWorkshopRegexMirrorNotice } from '../v17-desktop-ui/workshop-session.mjs';
import { editChatInteractionScopeKey } from '../v17-desktop-ui/workshop-conversation.mjs';
import { auditAtStateSchemaLinkage } from '../v17-desktop-ui/workshop-state-linkage.mjs';
import {
  loadWorkshopInputDraft,
  renderWorkshopRunBannerHTML,
  renderWorkshopSearchReceiptsHTML
} from '../v17-desktop-ui/workshop-run-recovery.mjs';
import {
  MACHINE_MIGRATION_GUIDE,
  PORTABLE_ZIP_SCOPE_NOTE,
  renderPortableBackupStatusHTML
} from '../v17-desktop-ui/portable-backup-status.mjs';
import { inspectStPresetOrchestration, inspectStPresetEmbeddedRegexes, buildStPromptPreviewRows } from '../v17-desktop-ui/st-preset-audit-helpers.mjs';
import {
  formatAtWorldbookCategoryPath,
  collectAtWorldbookCategories
} from '../v17-desktop-ui/workshop-sync-error-helpers.mjs';
import { resolveStViewedPreset } from '../v17-desktop-ui/engine-diy-helpers.mjs';
import { extractAtStateSchemaEntries } from '../v17-desktop-ui/workshop-session.mjs';
import {
  brandAsset,
  AMBIENT_BACKDROP_PRESETS,
  PERSONA_AVATAR_PRESETS,
  getAmbientBackdropById,
  getPersonaAvatarById
} from './brand-assets.mjs';
export const MOBILE_MODULES = (() => {
  "use strict";

  // ==================== TAB 2: 工坊 (引擎选卡列表 -> 卡片工坊 -> 七大模块完整编辑) ====================
  function formatWorkshopTime(raw, prefix) {
    if (!raw && raw !== 0) return "";
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    const now = new Date();
    const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    const label = sameDay ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return prefix ? `${prefix} ${label}` : label;
  }

  function buildWorkshopRowMeta(c) {
    const parts = [];
    const contents = c.contents && typeof c.contents === "object" ? c.contents : null;
    if (c.systemId === "coop") {
      const ruleCount = typeof contents?.rules === "number" ? contents.rules : null;
      const varCount = typeof contents?.variables === "number" ? contents.variables : null;
      const grCount = c.workshopLoaded
        ? (c.greetings || []).length
        : (typeof c.openingCount === "number" ? c.openingCount : (Array.isArray(c.greetings) && c.greetings.length ? c.greetings.length : null));
      if (ruleCount !== null) parts.push(`规则 ${ruleCount}`);
      if (varCount !== null && varCount > 0) parts.push(`变量 ${varCount}`);
      if (grCount !== null) parts.push(`开场 ${grCount}`);
    } else {
      const wbCount = c.workshopLoaded
        ? (c.worldbook || []).length
        : (typeof contents?.worldbook === "number" ? contents.worldbook : null);
      const rxCount = c.workshopLoaded
        ? (c.regexes || []).length
        : (typeof contents?.regex === "number" ? contents.regex : null);
      const grCount = c.workshopLoaded
        ? (c.greetings || []).length
        : (typeof c.openingCount === "number" ? c.openingCount : (Array.isArray(c.greetings) && c.greetings.length ? c.greetings.length : null));
      const scCount = c.workshopLoaded ? (c.thScripts || []).length : null;
      if (wbCount !== null) parts.push(`世界书 ${wbCount}`);
      if (rxCount !== null) parts.push(`正则 ${rxCount}`);
      if (grCount !== null) parts.push(`开场 ${grCount}`);
      if (scCount !== null && scCount > 0) parts.push(`脚本 ${scCount}`);
    }
    if (!parts.length) {
      parts.push(c.tags?.length ? c.tags[0] : (c.author && c.author !== "本地作品" ? c.author : "本地作品"));
    }

    const recentRaw = c.updatedAt || c.lastUpdatedAt || c.modifiedAt || c.lastPlayedAt || "";
    const recentPrefix = (c.updatedAt || c.lastUpdatedAt || c.modifiedAt) ? "更新" : "游玩";
    const originRaw = c.importedAt || c.createdAt || "";
    const originPrefix = c.importedAt ? "导入" : "创建";
    const recentLabel = formatWorkshopTime(recentRaw, recentPrefix);
    let originLabel = formatWorkshopTime(originRaw, originPrefix);
    if (recentLabel && originLabel) {
      const rMs = new Date(recentRaw).getTime();
      const oMs = new Date(originRaw).getTime();
      if (rMs === oMs) originLabel = "";
    }
    const topTime = recentLabel || originLabel;
    const bottomTime = recentLabel ? originLabel : "";
    return { summary: parts.join(" · "), topTime, bottomTime };
  }

  function buildWorkshopListHTML(ctx) {
    const { state, SVG, esc, getVisibleCards } = ctx;
    const engId = state.wsEngineId === "agent-tavern" ? "agent-tavern" : state.wsEngineId === "coop" ? "coop" : "st";
    const cards = getVisibleCards().filter((c) => c.systemId === engId);
    const projects = Object.values(state.host?.projects || {}).filter((project) =>
      project.draftOnly ? project.systemId === engId : engId !== 'coop'
    );
    const activeColId = state.wsActiveCollectionId || "all";
    const q = (state.wsSearch || "").trim().toLowerCase();
    const matchText = (c) => !q || (c.title || "").toLowerCase().includes(q) || (c.synopsis || "").toLowerCase().includes(q);

    let scopedProjects = activeColId === "all" || activeColId === "__projects__" || activeColId === "__creations__" ? projects : [];
    let scopedCards = [];
    if (activeColId === "__projects__" || activeColId === "__creations__") {
      scopedCards = cards.filter((c) => Boolean(c.draftOnly || c.projectId));
    } else if (activeColId === "__works__") {
      scopedCards = cards.filter((c) => !c.draftOnly && !c.projectId);
    } else if (activeColId === "all") {
      scopedCards = cards;
    } else {
      const col = (state.collections || []).find((x) => x.id === activeColId);
      const idSet = new Set(col ? col.cardIds || [] : []);
      scopedCards = cards.filter((c) => idSet.has(c.id) || (state.wsCardGroupMap?.[c.id] || "") === activeColId);
    }
    const filteredProjects = q ? scopedProjects.filter((p) => (p.title || "").toLowerCase().includes(q)) : scopedProjects;
    const list = scopedCards.filter(matchText);
    const allVisibleCards = getVisibleCards();
    const allProjects = Object.values(state.host?.projects || {});
    const otherEngineDefs = [
      { id: "st", label: "ST" },
      { id: "agent-tavern", label: "AT · Beta" },
      { id: "coop", label: "LWN" }
    ];
    const otherEngines = otherEngineDefs
      .filter((def) => def.id !== engId)
      .map((def) => {
        const cCount = allVisibleCards.filter((c) => c.systemId === def.id).length;
        const pCount = allProjects.filter((project) => (project.draftOnly ? project.systemId === def.id : def.id !== "coop")).length;
        return { ...def, count: cCount + pCount };
      })
      .filter((def) => def.count > 0);
    const otherEnginesStrip = otherEngines.length ? `
      <div class="m-pad" data-ws-other-engines-strip style="padding-bottom: 4px; flex-direction: row; flex-wrap: wrap; align-items: center; gap: 6px;">
        <span style="font-size: 12px; color: var(--text-muted);">其他引擎作品：</span>
        ${otherEngines.map((other) => `<button type="button" class="m-pill-btn" data-action="ws-select-engine" data-eng="${other.id}">${other.label} (${other.count})</button>`).join("")}
      </div>
    ` : "";

    if (list.length === 0 && filteredProjects.length === 0) {
      return `
        ${otherEnginesStrip}
        <div class="m-pad" style="align-items: center; text-align: center; padding-top: 44px;">
          <strong style="font-size: 14.5px;">${q ? "没有匹配的作品" : "当前引擎工坊暂无草稿"}</strong>
          <span style="font-size: 12.5px; color: var(--text-muted); line-height: 1.5; text-wrap: balance;">${q ? "试试换个关键词，或清空搜索查看全部作品。" : "点右上角 + 新建，或在游玩页点「前往工坊编辑」引入作品。"}</span>
          ${q ? `<button type="button" class="m-pill-btn" style="margin-top: 8px;" data-action="close-ws-search-inline">清空搜索</button>` : ""}
        </div>
      `;
    }
    return `
      ${otherEnginesStrip}
      ${filteredProjects.map((project) => `<button type="button" class="m-cell" data-action="open-ws-card" data-card-id="${esc(project.id)}">
        <span class="m-cell-title">${esc(project.title)}</span><span class="m-tag">${project.draftOnly ? '原生草稿' : guidedProjectLabel(project)}</span></button>`).join('')}
      ${list.length ? `
        <div class="qq-list">
          ${list.map((c) => {
            const swiped = state.swipedKey === `ws-card:${c.id}`;
            return `
              <div class="qq-swipe-item ${swiped ? "is-swiped" : ""}" data-swipe-key="ws-card:${esc(c.id)}" style="--swipe-w: 186px; --swipe-cols: 3;">
                <div class="qq-swipe-actions">
                  <button type="button" class="qq-swipe-btn qq-swipe-btn--pin" data-action="open-sandbox-play" data-card-id="${esc(c.id)}">试玩</button>
                  <button type="button" class="qq-swipe-btn qq-swipe-btn--edit" data-action="ws-dup-card" data-card-id="${esc(c.id)}">复制</button>
                  <button type="button" class="qq-swipe-btn qq-swipe-btn--del" data-action="delete-play-card" data-card-id="${esc(c.id)}">删除</button>
                </div>
                <div class="qq-row qq-swipe-front" data-action="open-ws-card" data-card-id="${esc(c.id)}">
                  <img class="qq-thumb" src="${esc(c.cover)}" alt="${esc(c.title)}" data-action="open-cover-sheet" data-card-id="${esc(c.id)}" title="全屏封面与导出">
                  <div class="qq-row-main">
                    ${(() => {
                      const meta = buildWorkshopRowMeta(c);
                      return `
                        <div class="qq-row-top">
                          <div class="qq-title-wrap">
                            <span class="qq-title">${esc(c.title)}</span>
                          </div>
                          <span class="ws-row-top-right">
                            ${meta.topTime ? `<span class="ws-row-time">${esc(meta.topTime)}</span>` : ""}
                            <span class="m-cell-right">${SVG.chevron}</span>
                          </span>
                        </div>
                        <div class="qq-row-bottom">
                          <span class="qq-preview">${esc(meta.summary)}</span>
                          ${meta.bottomTime ? `<span class="ws-row-time ws-row-time--sub">${esc(meta.bottomTime)}</span>` : ""}
                        </div>
                      `;
                    })()}
                  </div>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      ` : ""}
    `;
  }

  function renderWorkshopEngineHome(ctx) {
    const { state, SVG, esc, getVisibleCards, resolvePersonaAvatar } = ctx;
    const engId = state.wsEngineId === "agent-tavern" ? "agent-tavern" : state.wsEngineId === "coop" ? "coop" : "st";
    const engLabel = engId === "agent-tavern" ? "AT · Beta" : engId === "coop" ? "LWN" : "ST";
    const engFullLabel = engId === "agent-tavern" ? "Agent-Tavern" : engId === "coop" ? "LWN · 活世界" : "SillyTavern";
    const cards = getVisibleCards().filter((c) => c.systemId === engId);
    const cardIdSet = new Set(cards.map((c) => c.id));
    const projects = Object.values(state.host?.projects || {}).filter((project) =>
      project.draftOnly ? project.systemId === engId : engId !== 'coop'
    );
    const activeColId = state.wsActiveCollectionId || "all";
    const activePersona = (state.userPersonas || []).find((p) => p.id === state.activePersonaId) || (state.userPersonas || [])[0];
    const avatarSrc = resolvePersonaAvatar ? resolvePersonaAvatar(activePersona) : "";
    const listHTML = buildWorkshopListHTML(ctx);

    return `
      <header class="m-topbar m-library-head m-ws-topbar">
        <div class="m-topbar-left" style="flex: 1 1 0; min-width: 0; overflow: hidden;">
          <div class="m-avatar-block m-ws-topbar-cluster">
            <button type="button" class="m-avatar-profile-btn m-ws-avatar-only" data-action="open-drawer" aria-label="打开个人中心与设置抽屉">
              ${avatarSrc ? `<img class="m-avatar-img" src="${esc(avatarSrc)}" alt="小堡头像">` : ""}
            </button>
            <button type="button" class="m-ws-group-pill" data-action="open-ws-group-picker" aria-label="切换工坊分组" aria-expanded="${String(state.topDropdown === "ws-group")}">
              <span class="m-ws-group-pill-label">${esc((() => {
                const gid = state.wsActiveCollectionId || "all";
                if (gid === "__creations__") return "我的创作";
                if (gid === "__works__") return "作品库";
                if (gid === "all") return "全部";
                return (state.wsCustomGroups || []).find((g) => g.id === gid)?.name || "分组";
              })())}</span>
              <span aria-hidden="true">▾</span>
            </button>
            <button type="button" class="m-engine-strip-btn m-ws-engine-pill" data-action="open-ws-engine-picker" title="当前引擎：${esc(engFullLabel)}" aria-label="切换工坊引擎（当前 ${esc(engFullLabel)}）" aria-expanded="${String(state.topDropdown === "ws-engine")}">
              <span>${esc(engLabel)}</span>
              <svg class="m-engine-caret ${state.topDropdown === "ws-engine" ? "is-open" : ""}" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
            </button>
          </div>
        </div>
        <div class="m-topbar-right" style="flex: none;">
          <button type="button" class="m-icon-btn" data-action="${state.host ? 'trigger-local-import' : 'open-import-sheet'}" data-kind="card" aria-label="导入原卡" title="导入原卡">${SVG.upload}</button>
          <button type="button" class="m-icon-btn" data-action="ws-create-card" aria-label="新建作品" title="新建作品">${SVG.plus}</button>
        </div>
      </header>

      <div class="m-play-filter-row ${state.wsSearchOpen ? "is-search-open" : ""}" data-ws-filter-row>
        <div class="m-play-filter-pills-wrap">
          <button type="button" class="m-play-search-toggle" data-action="open-ws-search-inline" aria-label="搜索工坊作品" aria-expanded="${String(Boolean(state.wsSearchOpen))}" title="搜索作品">${SVG.search}</button>
          <div class="m-hscroll-pills" role="tablist" aria-label="工坊作品分组">
            ${state.host && engId !== "coop" ? `<button type="button" class="m-chip m-ws-guided-chip" data-action="ws-create-guided" aria-label="分步制卡" title="分步制卡">分步制卡</button>` : ''}
            <button type="button" class="m-chip ${activeColId === "all" ? "is-active" : ""}" data-action="ws-select-collection" data-col-id="all">全部 <span class="m-chip-count">${cards.length + projects.length}</span></button>
            ${projects.length > 0 ? `<button type="button" class="m-chip ${activeColId === "__projects__" ? "is-active" : ""}" data-action="ws-select-collection" data-col-id="__projects__">草稿项目 <span class="m-chip-count">${projects.length}</span></button>` : ""}
            ${(state.collections || []).map((col) => {
              const cnt = (col.cardIds || []).filter((id) => cardIdSet.has(id)).length;
              return `<button type="button" class="m-chip ${activeColId === col.id ? "is-active" : ""}" data-action="ws-select-collection" data-col-id="${esc(col.id)}">${esc(col.name)} <span class="m-chip-count">${cnt}</span></button>`;
            }).join("")}
          </div>
        </div>
        <div class="m-play-inline-search" aria-hidden="${String(!state.wsSearchOpen)}">
          <button type="button" class="m-play-inline-search-btn" data-action="submit-ws-search-inline" aria-label="确认搜索" title="搜索">${SVG.search}</button>
          <input type="search" id="m-ws-search-input" class="m-search-input" placeholder="搜索角色卡、草稿或简介……" value="${esc(state.wsSearch)}" tabindex="${state.wsSearchOpen ? "0" : "-1"}">
          <button type="button" class="m-play-inline-search-close" data-action="close-ws-search-inline" aria-label="关闭搜索" title="关闭搜索">${SVG.close}</button>
        </div>
      </div>

      <div class="m-scroll m-library-list" data-ws-library-list>
        ${listHTML}
      </div>
    `;
  }

  function renderComposerChips(ctx, scope) {
    const { state, SVG, esc, getCard } = ctx;
    const refIds = scope === "ga" ? (state.gaRefCardIds || []) : scope === "ws" ? (state.wsRefCardIds || []) : [];
    const files = scope === "ga" ? (state.gaAttachments || []) : scope === "ws" ? (state.wsAttachments || []) : (state.playAttachments || []);
    if (!refIds.length && !files.length) return "";
    return `
      <div class="m-composer-chips">
        ${refIds.map((cid) => {
          const c = getCard(cid);
          return `
            <span class="m-ref-chip">
              <img class="m-ref-chip-thumb" src="${esc(c.cover)}" alt="">
              <span class="m-ref-chip-text">${esc(c.title)}</span>
              <button type="button" class="m-ref-chip-del" data-action="remove-ref-card" data-scope="${scope}" data-card-id="${esc(cid)}" aria-label="移除关联">${SVG.close}</button>
            </span>
          `;
        }).join("")}
        ${files.map((f) => `
          <span class="m-ref-chip">
            <span class="m-ref-chip-text">${esc(f.name)}</span>
            <button type="button" class="m-ref-chip-del" data-action="remove-attachment" data-scope="${scope}" data-att-id="${esc(f.id)}" aria-label="移除附件">${SVG.close}</button>
          </span>
        `).join("")}
      </div>
    `;
  }

  // ==================== FULLSCREEN 通用 AGENT (隐藏底栏 + 无冗余引导 + 历史对话全屏页) ====================
  function renderGeneralAgentPage(ctx) {
    const { state, SVG, esc, getActiveModelInfo, getActiveGaSession } = ctx;
    const session = getActiveGaSession();
    const msgs = (session && session.messages) || [];
    const modelInfo = getActiveModelInfo("ga");
    const permMap = { ask_all: "每次询问", ask_major: "重大询问", auto: "全部自动" };

    return `
      <header class="m-topbar">
        <div class="m-topbar-left">
          <button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回工坊">${SVG.back}</button>
        </div>
        <div class="m-topbar-center is-true-center">
          <h1 class="m-topbar-title">${esc(session ? session.title : "新对话")}</h1>
          <span class="m-topbar-sub">通用 Agent</span>
        </div>
        <div class="m-topbar-right">
          ${state.host?.novelEnabled ? `<button type="button" class="m-pill-btn" data-action="open-ws-novel" title="打开小说改编项目与核对工具">小说改编</button>` : ''}
          <button type="button" class="m-icon-btn" data-action="open-session-history" data-scope="ga" aria-label="历史对话" title="历史对话">${SVG.history}</button>
        </div>
      </header>

      <div class="m-scroll">
        ${msgs.length === 0 ? `
          <div class="m-ftue-empty-welcome">
            <strong>告诉我你想创作什么样的故事或角色</strong>
            <span>直接口述灵感，或点一句下方起手式填入输入框：</span>
            <div class="m-ftue-starter-chips">
              <button type="button" class="m-ftue-starter-chip" data-action="ga-use-starter" data-prompt="帮我构思一张悬疑探案角色卡：设定雨夜旧港、三位各有隐瞒的嫌疑人，先问我核心方向。">构思悬疑探案角色卡</button>
              <button type="button" class="m-ftue-starter-chip" data-action="ga-use-starter" data-prompt="我有一段世界观灵感，想做成多角色各怀心思的活世界作品，先问我 3 个关键问题。">把灵感做成多角色活世界</button>
              <button type="button" class="m-ftue-starter-chip" data-action="ga-use-starter" data-prompt="帮我把现有角色卡升级成更耐玩的长局版本，先体检开场白和世界书触发。">体检并升级现有角色卡</button>
            </div>
          </div>
        ` : `
          <div class="m-pad">
            ${msgs.map((m) => `
              <div class="m-card-group" style="padding: 12px; ${m.role === "user" ? "background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 30%, transparent);" : ""}">
                <div style="font-size: 11px; color: var(--text-muted); margin-bottom: 4px;">${m.role === "user" ? "你" : "创作助手"}</div>
                ${(m.refs && m.refs.length) || (m.attachments && m.attachments.length) ? `
                  <div style="display: flex; gap: 5px; flex-wrap: wrap; margin-bottom: 6px;">
                    ${(m.refs || []).map((r) => `<span class="m-tag m-tag--accent">关联：${esc(r)}</span>`).join("")}
                    ${(m.attachments || []).map((a) => `<span class="m-tag">附件：${esc(a)}</span>`).join("")}
                  </div>
                ` : ""}
                <div class="m-md-bubble" style="font-size: 13.5px; line-height: 1.65;">${m.role === "user" ? esc(m.text) : renderMobileMarkdown(m.text)}</div>
              </div>
            `).join("")}
          </div>
        `}
      </div>

      <footer class="m-composer-wrap m-composer-wrap--island">
        <div class="m-composer-island">
          ${renderComposerChips(ctx, "ga")}
          <textarea id="m-ga-input" class="m-island-input" rows="1" placeholder="输入创作指令或问题……">${esc(state.gaDraftPrefill || "")}</textarea>
          <div class="m-island-toolbar">
            <div class="m-island-left">
              <button type="button" class="m-island-plus-btn" data-action="open-plus-sheet" data-scope="ga" aria-label="展开扩展功能">${SVG.plus}</button>
              ${state.host ? '' : `<button type="button" class="m-model-micro-btn m-perm-micro-btn" data-action="open-perm-quick-sheet"><span>${permMap[state.wsPermMode]}</span><span class="m-micro-chevron" aria-hidden="true">▾</span></button>`}
              <button type="button" class="m-ctx-meter-btn" data-action="open-context-detail-sheet" data-scope="general" aria-label="查看上下文与缓存明细">
                <span class="m-ctx-dot"></span>
              </button>
            </div>
            <div class="m-island-right">
              <button type="button" class="m-model-micro-btn${modelInfo?.id ? '' : ' is-unconfigured'}" data-action="open-model-quick-sheet" data-scope="ga"><span>${esc(modelInfo.label.split(" ")[0])}</span><span class="m-micro-chevron" aria-hidden="true">▾</span></button>
              <button type="button" class="m-island-send-btn" data-action="ga-send" aria-label="发送" title="发送">${SVG.sendArrow}</button>
            </div>
          </div>
        </div>
      </footer>
    `;
  }

  function renderWorkshopCardStudio(ctx, cardId) {
    const lwCard = ctx.getCard(cardId);
    if (!lwCard?.draftOnly && (lwCard?.systemId === 'coop' || lwCard?.protocol === 'lw-work/v1')) {
      const { SVG, esc } = ctx;
      return `
        <header class="m-topbar">
          <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回">${SVG.back}</button></div>
          <div class="m-topbar-center is-true-center">
            <h1 class="m-topbar-title">${esc(lwCard.title)}</h1>
            <span class="m-topbar-sub">Living-World 作品</span>
          </div>
          <div class="m-topbar-right">
            <button type="button" class="m-pill-btn is-accent" style="min-height: 30px; padding: 0 11px; font-size: 12px;" data-action="open-play-room" data-card-id="${esc(lwCard.id)}">游玩</button>
          </div>
        </header>
        <main class="m-scroll" data-lw-workshop-overview>
          <div class="m-pad">
            <div class="ws-hero-card">
              <img class="ws-hero-thumb" src="${esc(lwCard.cover)}" alt="${esc(lwCard.title)}" data-action="open-cover-sheet" data-card-id="${esc(lwCard.id)}" style="cursor: pointer;">
              <div style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; justify-content: space-between; gap: 6px;">
                <div style="display: flex; gap: 5px; flex-wrap: wrap;">
                  <span class="m-tag">Living-World</span>
                  <span class="m-tag">版本 ${esc(lwCard.creatorVersion || '1.0')}</span>
                </div>
                <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                  <button type="button" class="m-pill-btn" style="min-height: 28px; font-size: 11.5px;" data-action="open-pick-cover-sheet" data-card-id="${esc(lwCard.id)}">更换封面</button>
                  <button type="button" class="m-pill-btn is-accent" style="min-height: 28px; font-size: 11.5px;" data-action="open-gen-cover-sheet" data-card-id="${esc(lwCard.id)}">AI 封面</button>
                </div>
              </div>
            </div>
            <div class="m-card-group" data-ws-basic-essentials style="padding: 12px; display: flex; flex-direction: column; gap: 6px;">
              <strong style="font-size: 13.5px;">剧名与简介</strong>
              <p style="margin: 0; font-size: 13px; line-height: 1.65; color: var(--text-secondary);">${esc(lwCard.synopsis || '暂无简介')}</p>
              <span style="font-size: 11.5px; color: var(--text-muted);">基础设定与创作备忘一目了然；舞台源码、热区与导出工具默认收在下方进阶折叠区。</span>
            </div>
            <div class="m-group-title">基础创作与体检</div>
            <div class="m-card-group">
              <button type="button" class="m-cell" data-action="open-ws-sub" data-sub="ws2-memory">
                <div class="m-cell-main"><span class="m-cell-title">作品备忘</span><span class="m-cell-sub">仅限本作的决策与红线审批（通用习惯见抽屉 → 记忆习惯）</span></div>
                <span class="m-cell-right">${SVG.chevron}</span>
              </button>
              <button type="button" class="m-cell" data-action="open-ws-sub" data-sub="ws2-health">
                <div class="m-cell-main"><span class="m-cell-title">作品查错</span><span class="m-cell-sub">检查多开局、引用关系、预算与隐私可见性</span></div>
                <span class="m-cell-right">${SVG.chevron}</span>
              </button>
            </div>
            <details class="m-adv-fold" data-ws-advanced-disclosure>
              <summary class="m-adv-fold-summary">进阶配置与舞台工程（变量/硬账、立绘热区、源码 IDE 与发行导出）</summary>
              <div class="m-card-group">
                <button type="button" class="m-cell" data-action="open-ws-sub" data-sub="ws2-stage-project">
                  <div class="m-cell-main"><span class="m-cell-title">互动舞台工程与发行</span><span class="m-cell-sub">可视化配置、立绘热区、多文件源码与导出单 PNG / .rphpack</span></div>
                  <span class="m-cell-right">${SVG.chevron}</span>
                </button>
              </div>
            </details>
          </div>
        </main>
      `;
    }

    const { state, SVG, esc, getCard, getSystem, estimateCardMetrics, getActiveModelInfo } = ctx;
    const card = getCard(cardId || state.wsCardId);
    const canEdit = workshopCanEdit(card, state.host?.workshop?.[card.id]);
    state.wsCardId = card.id;
    const sys = getSystem(card.systemId);
    const metrics = estimateCardMetrics(card);
    const modelInfo = getActiveModelInfo("ws");
    const permMap = { ask_all: "每次询问", ask_major: "重大询问", auto: "全部自动" };
    const isNativeAt = card.runtimeId === "agent-tavern" || card.systemId === "agent-tavern";
    const isRegSt = Boolean(card.runtimeId === "sillytavern" && card.workId && !card.projectId && !card.draftOnly);
    const stWbPage = isRegSt ? state.stWbPages?.[card.id] : null;
    const isHydrated = Boolean(card.workshopLoaded || state.host?.workshop?.[card.id]);
    const wbBadge = isRegSt
      ? (Number.isFinite(stWbPage?.total) && stWbPage.revision !== undefined ? `${stWbPage.total} 条` : (isHydrated ? `${(card.worldbook || []).length} 条` : (Number.isFinite(card.contents?.worldbook) ? `${card.contents.worldbook} 条` : "待读取")))
      : (isHydrated ? `${(card.worldbook || []).length} 条` : "待读取");
    const greetingsBadge = isHydrated
      ? `${(card.greetings || []).length} 条`
      : (Number.isFinite(card.openingCount) ? `${card.openingCount} 条` : "待读取");
    const regexBadge = isHydrated ? `${(card.regexes || []).length} 条` : "待读取";
    const scriptsBadge = isHydrated ? `${(card.thScripts || []).length} 条` : "待读取";
    const schemaCount = isNativeAt ? extractAtStateSchemaEntries(card).length : 0;
    const wsMeta = state.host?.workshop?.[card.id] || null;
    const isLoadedWorkshopView = Boolean(isHydrated && wsMeta && wsMeta.view === card);
    const legacyVarCount = isLoadedWorkshopView
      ? Object.keys(card.variables || {}).length
      : (Array.isArray(card.wsExt?.variableRows) ? card.wsExt.variableRows.length : 0);
    const varsBadge = !isHydrated
      ? "待读取"
      : isNativeAt && schemaCount > 0
        ? (legacyVarCount > 0 ? `声明 ${schemaCount} · 旧初值 ${legacyVarCount}` : `声明 ${schemaCount} 项`)
        : `旧初值 ${legacyVarCount} 项`;
    const sections = [
      { id: "basic", label: "基本信息", sub: isNativeAt ? "作品名、角色人设、场景与开场白" : "角色名、描述、性格、场景与高阶深度提示词" },
      { id: "greetings", label: "开场白", badge: greetingsBadge, sub: "主开场白、备选开场白、预览与设为默认" },
      { id: "worldbook", label: "世界书", badge: wbBadge, sub: isRegSt ? "分页浏览、跳转、检索与单条局部直改" : "常驻/触发/向量化、位置深度与单条专注编辑" },
      { id: "regex", label: "局部正则", badge: regexBadge, sub: "查找替换、Flags、作用位置与实时测试" },
      { id: "scripts", label: "角色脚本", badge: scriptsBadge, sub: "酒馆助手脚本、绑定变量与快捷按钮" },
      { id: "vars", label: "变量与素材", badge: varsBadge, sub: "开局状态变量键值对与随卡素材" },
      ...(isRegSt ? [{ id: "panel-preview", label: "原卡试填", badge: "只读", sub: "隔离沙箱中核对与试填原卡面板变量" }] : [])
    ];
    const lastSubId = state.wsLastManualSubByCard?.[card.id] || "basic";
    const lastSubObj = sections.find((s) => s.id === lastSubId) || sections[0];
    const taskBag = state.wsSkillTasks?.[card.id] || {};
    const goalTask = taskBag.goal || null;
    const grillPending = Array.isArray(taskBag.grill?.questions) && taskBag.grill.questions.length > 0;
    const playIssues = Array.isArray(taskBag.play?.issues) ? taskBag.play.issues : [];
    const hasActiveTask = Boolean((goalTask && !["cancelled"].includes(goalTask.status)) || grillPending || playIssues.length > 0);
    const goalStatusLabel = goalTask?.unknown === true
      ? "结果未明 · 禁止续发"
      : ({
        awaiting_confirmation: "计划待你确认",
        running: "正在制作 · 可离开此页",
        paused: "已暂停 · 可随时续跑",
        blocked: goalTask?.reason === "GOAL_RECOVERY_REQUIRED"
          ? "需先核对 · 不可续发"
          : "已熔断 · 需查看原因",
        completed: goalTask?.appliedRevision ? "已完成并合入草稿" : "已完成 · 待你确认合入"
      }[goalTask?.status] || "");

    return `
      <header class="m-topbar">
        <div class="m-topbar-left">
          ${state.wsPlayOrigin?.cardId === card.id
            ? `<button type="button" class="m-pill-btn" style="min-height: 28px; padding: 0 9px; font-size: 11.5px; white-space: nowrap;" data-action="ws-return-play"${state.wsPlayOrigin.floor ? ` title="返回游玩 #${state.wsPlayOrigin.floor}" aria-label="返回游玩第 ${state.wsPlayOrigin.floor} 楼"` : ` aria-label="返回游玩"`}>← 游玩</button>`
            : `<button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回工坊列表">${SVG.back}</button>`}
        </div>
        <div class="m-topbar-center is-true-center">
          <h1 class="m-topbar-title">${esc(card.title)}</h1>
          <span class="m-topbar-sub">${esc(sys.name)} · 卡片工坊</span>
        </div>
        <div class="m-topbar-right">
          <button type="button" class="m-pill-btn is-accent" style="min-height: 30px; padding: 0 11px; font-size: 12px;" data-action="open-ws-agent">对话改卡</button>
        </div>
      </header>

      <div class="m-scroll">
        <div class="m-pad">
          <div class="ws-hero-card">
            <img class="ws-hero-thumb" src="${esc(card.cover)}" alt="${esc(card.title)}" data-action="open-cover-sheet" data-card-id="${esc(card.id)}" style="cursor: pointer;">
            <div style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; justify-content: space-between; gap: 8px;">
              <div>
                <div style="display: flex; gap: 5px; flex-wrap: wrap; align-items: center;">
                  <span class="m-tag">${esc(card.author || "佚名")}</span>
                  <span class="m-tag m-tag--accent">${isHydrated ? `${metrics.chars} 字` : "待读取"}</span>
                </div>
                <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 5px;" data-ws-save-status>${esc(state.wsAutoSaveLabel || "草稿已就绪 · 尚未更新作品")}</div>
              </div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                <button type="button" class="m-pill-btn" style="min-height: 32px; font-size: 12px;" data-action="open-gen-cover-sheet" data-card-id="${esc(card.id)}">AI 封面</button>
                <button type="button" class="m-pill-btn" style="min-height: 32px; font-size: 12px;" data-action="open-cover-sheet" data-card-id="${esc(card.id)}">封面与导出</button>
              </div>
              ${(() => {
                const wsDraft = state.host?.workshop?.[card.id];
                const embeddedData = wsDraft?.card?.data || card?.data || {};
                const embeddedVer = embeddedData?.extensions?.embedded_character?.version;
                const isEmbeddedV2Hint = Boolean(
                  card.runtimeId === "sillytavern"
                  && card.workId
                  && !card.projectId
                  && !card.draftOnly
                  && embeddedVer === 2
                );
                const isEmbeddedV3Hint = Boolean(
                  card.runtimeId === "sillytavern"
                  && card.workId
                  && !card.projectId
                  && !card.draftOnly
                  && embeddedVer === 3
                );
                if (!isEmbeddedV2Hint && !isEmbeddedV3Hint) return "";
                const hasMultipleOpenings = Array.isArray(embeddedData.alternate_greetings) && embeddedData.alternate_greetings.length > 0;
                const hasDisabledOpenings = Boolean(
                  embeddedData?.extensions?.embedded_character?.disabledOpenings
                  || embeddedData?.extensions?.disabledOpenings
                  || embeddedData?.disabled_openings
                );
                const isBlankOpening = typeof embeddedData.first_mes === "string" && embeddedData.first_mes.trim() === "";
                const isDirty = Boolean(
                  wsDraft?.dirty
                  || wsDraft?.saveError
                  || wsDraft?.conflict
                  || state.wsAutoSaveLabel === "待保存"
                  || state.wsAutoSaveLabel === "正在保存…"
                  || state.wsAutoSaveLabel === "草稿未保存"
                );
                const disableReason = isEmbeddedV3Hint
                  ? (hasDisabledOpenings
                    ? "开场已被禁用，暂不支持另存 v3 原格式 PNG。"
                    : isBlankOpening
                      ? "默认开场为空，已禁止另存 v3 原格式 PNG。"
                      : wsDraft?.conflict
                        ? "当前草稿存在版本冲突，请先处理冲突并保存后再另存 v3 原格式 PNG。"
                        : wsDraft?.saveError
                          ? "当前草稿上次保存失败，请先重新保存后再另存 v3 原格式 PNG。"
                          : isDirty
                            ? "当前有未保存修改或正在保存，请先保存后再另存 v3 原格式 PNG。"
                            : "")
                  : (hasMultipleOpenings
                    ? "多开场作品暂不支持无损另存原格式 PNG。"
                    : isBlankOpening
                      ? "默认开场为空，已禁止另存以免覆盖关闭态或空开场。"
                      : isDirty
                        ? "当前有未保存修改，请先保存后再另存原格式 PNG。"
                        : "");
                const expState = state.wsEmbeddedExportByCard?.[card.id] || null;
                if (isEmbeddedV3Hint) {
                  return `
                    <div data-m-embedded-v3-export-box style="margin-top: 6px; display: flex; flex-direction: column; gap: 5px;">
                      <button type="button" class="m-pill-btn" style="min-height: 32px; font-size: 12px; align-self: flex-start;" data-action="m-ws-export-embedded-v3-png" data-card-id="${esc(card.id)}" ${disableReason || expState?.status === "busy" ? "disabled" : ""}>${expState?.status === "busy" ? "正在另存 v3 原格式…" : "重选原图并私人另存 v3 PNG"}</button>
                      <span style="font-size: 11px; color: var(--text-muted); line-height: 1.45;">仅作提示，最终由宿主核对留底：须重新选择当初导入的原 v3 PNG（仅本次内存读取，不缓存不外发），仅另存已保存的默认开场（first_mes）改动，支持多开场，不覆盖原卡/旧存档，不自动降级标准 PNG/JSON。</span>
                      ${disableReason ? `<span data-m-embedded-v3-export-disabled-reason style="font-size: 11px; color: var(--danger);">${esc(disableReason)}</span>` : ""}
                      ${expState?.message ? `<span data-m-embedded-v3-export-status="${esc(expState.status || "")}" data-m-embedded-v3-export-code="${esc(expState.code || "")}" style="font-size: 11.5px; color: ${expState.status === "error" ? "var(--danger)" : "var(--text-secondary)"}; line-height: 1.45;">${esc(expState.message)}</span>` : ""}
                    </div>
                  `;
                }
                return `
                  <div data-m-embedded-export-box style="margin-top: 6px; display: flex; flex-direction: column; gap: 5px;">
                    <button type="button" class="m-pill-btn" style="min-height: 32px; font-size: 12px; align-self: flex-start;" data-action="m-ws-export-embedded-v2-png" data-card-id="${esc(card.id)}" ${disableReason || expState?.status === "busy" ? "disabled" : ""}>${expState?.status === "busy" ? "正在另存原格式…" : "私人另存原格式 PNG"}</button>
                    <span style="font-size: 11px; color: var(--text-muted); line-height: 1.45;">仅作提示，最终由宿主核对留底：仅支持已保存的单默认开场正文（first_mes）私人另存，不覆盖原卡/旧存档，不自动降级标准 PNG/JSON。</span>
                    ${disableReason ? `<span data-m-embedded-export-disabled-reason style="font-size: 11px; color: var(--danger);">${esc(disableReason)}</span>` : ""}
                    ${expState?.message ? `<span data-m-embedded-export-status="${esc(expState.status || "")}" data-m-embedded-export-code="${esc(expState.code || "")}" style="font-size: 11.5px; color: ${expState.status === "error" ? "var(--danger)" : "var(--text-secondary)"}; line-height: 1.45;">${esc(expState.message)}</span>` : ""}
                  </div>
                `;
              })()}
            </div>
          </div>

          ${hasActiveTask ? `
            <div class="m-task-hero" style="border-color: color-mix(in srgb, var(--accent) 36%, transparent);">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong style="font-size: 14px;">进行中的创作任务</strong>
                ${goalTask ? `<span class="m-save-pill is-accent">${esc(goalStatusLabel)}</span>` : ""}
              </div>
              ${goalTask ? `
                <button type="button" class="m-cell" style="padding: 8px 0;" data-action="open-ws-skill-task" data-kind="goal" data-card-id="${esc(card.id)}">
                  <div class="m-cell-main">
                    <span class="m-cell-title">持续制作 · ${esc(goalTask.objective || "持续制作任务")}</span>
                    <span class="m-cell-sub">清单 ${(goalTask.items || []).filter((x) => x.status === "completed").length}/${(goalTask.items || []).length} 项 · 检查点 #${Number(goalTask.checkpoint || 0)}</span>
                  </div>
                  <span class="m-cell-right">${SVG.chevron}</span>
                </button>
              ` : ""}
              ${grillPending ? `
                <button type="button" class="m-cell" style="padding: 8px 0;" data-action="open-ws-skill-task" data-kind="grill" data-card-id="${esc(card.id)}">
                  <div class="m-cell-main"><span class="m-cell-title">需求访谈 · 待回答 ${taskBag.grill.questions.length} 道设计题</span><span class="m-cell-sub">点击继续完成本轮需求访谈</span></div>
                  <span class="m-cell-right">${SVG.chevron}</span>
                </button>
              ` : ""}
              ${playIssues.length ? `
                <button type="button" class="m-cell" style="padding: 8px 0;" data-action="open-ws-skill-task" data-kind="play" data-card-id="${esc(card.id)}">
                  <div class="m-cell-main"><span class="m-cell-title">隔离试玩 · 检出 ${playIssues.length} 项待修复问题</span><span class="m-cell-sub">查看报告并可一键交给持续制作修复</span></div>
                  <span class="m-cell-right">${SVG.chevron}</span>
                </button>
              ` : ""}
            </div>
          ` : ""}

          ${state.host ? renderDraftActions(state, card) : ''}

          <div class="m-group-title">基础创作（首屏高频）</div>
          <div class="m-card-group" data-ws-basic-essentials>
            ${canEdit ? sections.filter((s) => ["basic", "greetings", "worldbook"].includes(s.id)).map((s) => `
              <button type="button" class="m-cell" data-action="open-ws-sub" data-sub="${s.id}">
                <div class="m-cell-main">
                  <span class="m-cell-title">${s.label}</span>
                  <span class="m-cell-sub">${s.sub}</span>
                </div>
                <span class="m-cell-right">
                  ${s.badge ? `<span class="m-tag">${s.badge}</span>` : ""}
                  ${SVG.chevron}
                </span>
              </button>
            `).join("") : '<div class="m-cell"><div class="m-cell-main"><span class="m-cell-sub">四块草稿确认后，可在这里手工编辑。</span></div></div>'}
          </div>

          <details class="m-adv-fold" data-ws-advanced-disclosure>
            <summary class="m-adv-fold-summary">进阶配置与工程（局部正则、脚本、变量素材、AI 专项与体检）</summary>
            ${canEdit ? `
              <div class="m-group-title" style="margin-top: 8px;">进阶模块</div>
              <div class="m-card-group">
                ${sections.filter((s) => !["basic", "greetings", "worldbook"].includes(s.id)).map((s) => `
                  <button type="button" class="m-cell" data-action="open-ws-sub" data-sub="${s.id}">
                    <div class="m-cell-main">
                      <span class="m-cell-title">${s.label}</span>
                      <span class="m-cell-sub">${s.sub}</span>
                    </div>
                    <span class="m-cell-right">
                      ${s.badge ? `<span class="m-tag">${s.badge}</span>` : ""}
                      ${SVG.chevron}
                    </span>
                  </button>
                `).join("")}
              </div>
            ` : ""}
            <div class="m-group-title" style="margin-top: 8px;">AI 创作流与作品查错</div>
            <div class="m-card-group">
              <button type="button" class="m-cell" data-action="ws-open-learn" data-card-id="${esc(card.id)}">
                <div class="m-cell-main"><span class="m-cell-title">学习纠偏</span><span class="m-cell-sub">审阅重试指导，确认后记住</span></div>
                <span class="m-cell-right">${SVG.chevron}</span>
              </button>
              <button type="button" class="m-cell" data-action="open-ws-skill-task" data-kind="grill" data-card-id="${esc(card.id)}">
                <div class="m-cell-main"><span class="m-cell-title">需求访谈</span><span class="m-cell-sub">一题一屏选择题，把设定偏好固化为约束</span></div>
                <span class="m-cell-right">${SVG.chevron}</span>
              </button>
              <button type="button" class="m-cell" data-action="open-ws-skill-task" data-kind="goal" data-card-id="${esc(card.id)}">
                <div class="m-cell-main"><span class="m-cell-title">持续制作</span><span class="m-cell-sub">可切后台的自主制卡任务，完成后由你确认合入</span></div>
                <span class="m-cell-right">${SVG.chevron}</span>
              </button>
              <button type="button" class="m-cell" data-action="open-ws-skill-task" data-kind="play" data-card-id="${esc(card.id)}">
                <div class="m-cell-main"><span class="m-cell-title">隔离试玩</span><span class="m-cell-sub">检出设定与状态问题，支持一键交给持续制作修复</span></div>
                <span class="m-cell-right">${SVG.chevron}</span>
              </button>
              <button type="button" class="m-cell" data-action="open-ws-sub" data-sub="ws2-memory">
                <div class="m-cell-main"><span class="m-cell-title">作品备忘</span><span class="m-cell-sub">仅限本作的决策与红线审批（通用习惯见抽屉 → 记忆习惯）</span></div>
                <span class="m-cell-right">${SVG.chevron}</span>
              </button>
              <button type="button" class="m-cell" data-action="open-ws-sub" data-sub="ws2-health">
                <div class="m-cell-main"><span class="m-cell-title">作品查错</span><span class="m-cell-sub">检查引用关系、上下文预算、常驻字数与变量闭环</span></div>
                <span class="m-cell-right">${SVG.chevron}</span>
              </button>
              <button type="button" class="m-cell" data-action="open-ws-sub" data-sub="versions">
                <div class="m-cell-main"><span class="m-cell-title">版本快照与回滚</span><span class="m-cell-sub">为重要阶段打里程碑，随时安全回退</span></div>
                <span class="m-cell-right">${SVG.chevron}</span>
              </button>
              ${(card.systemId === "st" || card.runtimeId === "sillytavern") ? `
                <button type="button" class="m-cell" data-action="open-card-upgrade-sheet" data-card-id="${esc(card.id)}">
                  <div class="m-cell-main"><span class="m-cell-title">升级并另存</span><span class="m-cell-sub">另存为 AT / Living-World 版本，原卡完好保留</span></div>
                  <span class="m-cell-right"><span class="m-tag m-tag--accent">升级另存</span>${SVG.chevron}</span>
                </button>
              ` : ""}
            </div>
          </details>
        </div>
      </div>

      ${renderWorkshopMobileAiBar(ctx, card, "总览", modelInfo, permMap[state.wsPermMode])}
    `;
  }

  function renderWorkshopMobileAiBar(ctx, card, sectionLabel, modelInfo, permLabel) {
    const { state, SVG, esc, getActiveWsSession } = ctx;
    if (state.host) permLabel = workshopPermissions.find(p => p.id === state.wsPermMode)?.label;
    // Follow the same section lookup as the host, even when a full chat sits over the editor.
    const editSub = state.routeStack?.findLast(route => route.name === 'workshop-sub')?.params?.sub;
    const targetLabel = state.wsTargetCurrent && workshopCanEdit(card, state.host?.workshop?.[card.id])
      ? { basic: '基本信息', greetings: '开场白', worldbook: '世界书', regex: '局部正则', scripts: '角色脚本', vars: '变量与素材' }[editSub]
      : null;
    const permShortMap = { ask_all: "询问", ask_major: "确认", auto: "自动", tiered: '分级', auto_draft: '草稿' };
    const shortPerm = permShortMap[state.wsPermMode] || String(permLabel || "询问").slice(0, 2);
    const activeSess = typeof getActiveWsSession === "function" ? getActiveWsSession(card.id) : null;
    const activeSessId = activeSess?.id || "default";
    const runKey = state.host?.resolveWsRunKey
      ? state.host.resolveWsRunKey(card.id, activeSessId)
      : `${card.id}:${activeSessId}`;
    const runBlocked = state.host?.workshopRuns ? state.host.workshopRuns.isSendBlocked(runKey) : { blocked: false, reason: "" };
    const editChatGate = (state.host?.canSendOnWorkshopEditChat && activeSess)
      ? state.host.canSendOnWorkshopEditChat(card, activeSess)
      : { allowed: true, code: "", reason: "" };
    const sendDisabled = Boolean(state.host?.agents[card.id]?.busy || runBlocked.blocked || !editChatGate.allowed);
    const sendTitle = runBlocked.blocked ? runBlocked.reason : (!editChatGate.allowed ? editChatGate.reason : "发送");
    const prefillText = (state.wsDraftPrefill && state.wsDraftPrefill.cardId === card.id && state.wsDraftPrefill.sessionId === activeSessId)
      ? (state.wsDraftPrefill.text || "")
      : loadWorkshopInputDraft(runKey);
    const editGateCid = activeSess?.chatId || activeSess?.id || "";
    const recoveredInput = (editChatGate.allowed && state.host?.getRecoverableWorkshopEditChatInput && activeSess)
      ? state.host.getRecoverableWorkshopEditChatInput(card, activeSess)
      : null;
    const recoveredPreviewRaw = recoveredInput ? recoveredInput.input.replace(/\s+/g, " ").trim() : "";
    const recoveredPreview = recoveredPreviewRaw.length > 48 ? `${recoveredPreviewRaw.slice(0, 48)}…` : recoveredPreviewRaw;
    const editGateBanner = (!editChatGate.allowed && editGateCid) ? `
      <div class="m-card-group" data-ws-edit-chat-gate="${esc(editChatGate.code)}" role="${editChatGate.code === "AGENT_CHAT_UNRESOLVED" ? "alert" : "status"}" style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;margin-bottom:6px;font-size:12px;">
        <span style="min-width:0;flex:1;">${esc(editChatGate.reason)}</span>
        ${editChatGate.code === "AGENT_CHAT_LOAD_REQUIRED"
          ? `<button type="button" class="m-btn-secondary" style="min-height:26px;padding:0 10px;font-size:11.5px;flex:none;" data-action="ws-edit-chat-load" data-chat-id="${esc(editGateCid)}">读取历史</button>`
          : `<button type="button" class="m-btn-secondary" style="min-height:26px;padding:0 10px;font-size:11.5px;flex:none;" data-action="ws-edit-chat-recheck" data-chat-id="${esc(editGateCid)}">核对状态</button>`}
      </div>
    ` : (recoveredInput ? `
      <div class="m-card-group" data-ws-failed-input-banner data-phase="${esc(recoveredInput.phase)}" role="status" style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;margin-bottom:6px;font-size:12px;">
        <span style="min-width:0;flex:1;overflow-wrap:anywhere;">上次发送未完成（${recoveredInput.phase === "cancelled" ? "已停止" : "执行失败"}），未写入已交对话：${esc(recoveredPreview)}</span>
        <button type="button" class="m-btn-secondary" style="min-height:26px;padding:0 10px;font-size:11.5px;flex:none;" data-action="ws-restore-failed-input" data-runtime-id="${esc(recoveredInput.runtimeId)}" data-work-id="${esc(recoveredInput.workId)}" data-chat-id="${esc(recoveredInput.chatId)}" data-request-id="${esc(recoveredInput.requestId)}" data-revision="${esc(String(recoveredInput.revision))}">取回上次输入</button>
      </div>
    ` : "");
    return `
      <footer class="m-composer-wrap m-composer-wrap--island">
        ${editGateBanner}
        <div class="m-composer-island">
          ${renderComposerChips(ctx, "ws")}
          ${targetLabel ? `<span class="m-scope-pill">仅修改：${esc(targetLabel)}</span>` : ""}
          <textarea id="m-ws-ai-input" class="m-island-input" rows="1" placeholder="修改${targetLabel ? `「${esc(targetLabel)}」` : `《${esc(card.title)}》`}的要求……">${esc(prefillText)}</textarea>
          <div class="m-island-toolbar">
            <div class="m-island-left">
              <button type="button" class="m-island-plus-btn" data-action="open-plus-sheet" data-scope="ws" data-section="${esc(sectionLabel)}" aria-label="展开工坊扩展功能">${SVG.plus}</button>
              <button type="button" class="m-model-micro-btn m-perm-micro-btn m-perm-compact-btn" data-action="open-perm-quick-sheet" title="AI 改动权限：${esc(permLabel)}"><span>${esc(shortPerm)}</span><span class="m-micro-chevron" aria-hidden="true">▾</span></button>
              <button type="button" class="m-ctx-meter-btn" data-action="open-context-detail-sheet" data-scope="workshop" aria-label="查看上下文与缓存明细">
                <span class="m-ctx-dot"></span>
              </button>
            </div>
            <div class="m-island-right">
              <button type="button" class="m-model-micro-btn${modelInfo?.id ? '' : ' is-unconfigured'}" data-action="open-model-quick-sheet" data-scope="ws" title="${esc(modelInfo.label)}"><span class="m-model-micro-label">${esc(modelInfo.label)}</span><span class="m-micro-chevron" aria-hidden="true">▾</span></button>
              <button type="button" class="m-island-send-btn" data-action="ws-ai-send" aria-label="发送" title="${esc(sendTitle || "发送")}" ${sendDisabled ? 'disabled' : ''}>${SVG.sendArrow}</button>
            </div>
          </div>
        </div>
      </footer>
    `;
  }

  function renderWorkshopSubpage(ctx, subId) {
    const { state, SVG, esc, getCard, getActiveModelInfo } = ctx;
    const card = getCard(state.wsCardId);
    const modelInfo = getActiveModelInfo("ws");
    const permMap = { ask_all: "每次询问", ask_major: "重大询问", auto: "全部自动" };
    const titleMap = {
      basic: "基本信息", greetings: "开场白", worldbook: "世界书",
      regex: "局部正则", scripts: "角色脚本", vars: "变量与素材", health: "作品查错", versions: "版本快照",
      "ws2-memory": "作品备忘", "ws2-health": "作品查错", "ws2-stage-project": "舞台工程"
    };
    const wd = card.wsExt;
    let bodyHTML = "";
    let topRightHTML = `<span data-ws-save-status style="font-size: 11px; color: var(--text-muted); white-space: nowrap;">${esc(state.wsAutoSaveLabel || "已自动保存")}</span>`;

    if (subId === "ws2-memory" || subId === "ws2-health" || subId === "ws2-stage-project") {
      const ws2Hint = subId === "ws2-memory"
        ? `<div class="m-card-group" style="padding: 10px 12px; font-size: 12px; color: var(--text-muted); line-height: 1.5; margin-bottom: 10px;">本页仅管理当前作品的备忘与提案审批；跨作品通用的创作习惯与全局风格请前往「抽屉 → 记忆习惯 → 工坊创作」。</div>`
        : "";
      bodyHTML = state.host?.renderWorkshopV2Subpage
        ? ws2Hint + state.host.renderWorkshopV2Subpage(subId, card)
        : `<div class="m-card-group" style="padding: 16px; font-size: 13px; color: var(--text-muted);">请连接本地服务以使用工坊能力。</div>`;
    } else if (subId === "basic") {
      const metaCard = state.host?.workshop?.[card.id]?.card;
      const isNativeAtCard = Boolean(metaCard && !metaCard.data && metaCard.id && Array.isArray(metaCard.characters));
      bodyHTML = `
        <div class="m-card-group" style="padding: 13px;">
          <div class="m-form-stack">
            <div class="m-field"><label class="m-label">角色名 (Name)</label><input class="m-text-input" data-ws-field="title" value="${esc(card.title)}"></div>
            <div class="m-field"><label class="m-label">创作者</label><input class="m-text-input" data-ws-field="author" value="${esc(card.author || "佚名")}"></div>
            <div class="m-field"><label class="m-label">书架简介</label><input class="m-text-input" data-ws-field="synopsis" value="${esc(card.synopsis || "")}" placeholder="展示在书架与详情页的简短介绍"></div>
            <div class="m-field"><label class="m-label">角色描述 (Description)</label><textarea class="m-textarea" style="min-height: 120px;" data-ws-ext="persona">${esc(wd.persona)}</textarea></div>
            ${isNativeAtCard ? "" : `<div class="m-field"><label class="m-label">性格摘要 (Personality)</label><textarea class="m-textarea" style="min-height: 72px;" data-ws-ext="personality">${esc(wd.personality)}</textarea></div>`}
            <div class="m-field"><label class="m-label">场景设定 (Scenario)</label><textarea class="m-textarea" style="min-height: 72px;" data-ws-ext="scenario">${esc(wd.scenario)}</textarea></div>
            ${isNativeAtCard ? `<div data-ws-at-native-fields-note style="font-size: 12px; color: var(--text-muted); line-height: 1.5; padding: 6px 8px; border-radius: 8px; background: var(--bg-soft);">当前为 Agent-Tavern 原生结构作品，仅展示本格式实际落盘的字段，避免 ST 专属提示词字段误填丢失。</div>` : ""}
          </div>
        </div>
        ${isNativeAtCard ? `
        <details class="m-fold">
          <summary>版本信息</summary>
          <div class="m-form-stack" style="padding-top: 8px;">
            <div class="m-field"><label class="m-label">版本号</label><input class="m-text-input" data-ws-field="creatorVersion" value="${esc(card.creatorVersion || "v1.0.0")}"></div>
          </div>
        </details>
        ` : `
        <details class="m-fold">
          <summary>高阶提示词、深度角色备注与版本信息</summary>
          <div class="m-form-stack" style="padding-top: 8px;">
            <div class="m-field"><label class="m-label">对话示例 (Example Dialogue)</label><textarea class="m-textarea" style="min-height: 68px;" data-ws-ext="mesExample">${esc(wd.mesExample)}</textarea></div>
            <div class="m-field"><label class="m-label">系统提示词覆盖 (System Prompt)</label><textarea class="m-textarea" style="min-height: 58px;" data-ws-ext="systemPrompt" placeholder="留空则继承引擎预设">${esc(wd.systemPrompt)}</textarea></div>
            <div class="m-field"><label class="m-label">历史后指令 (Post-History)</label><textarea class="m-textarea" style="min-height: 58px;" data-ws-ext="postHistory">${esc(wd.postHistory)}</textarea></div>
            <div class="m-field"><label class="m-label">角色备注 / 深度提示词 (Depth Prompt)</label><input class="m-text-input" data-ws-ext="depthPromptText" value="${esc(wd.depthPromptText)}"></div>
            <div class="m-field"><label class="m-label">深度 @D</label><input type="number" class="m-text-input" data-ws-ext="depthPromptNum" value="${wd.depthPromptNum}"></div>
            <div class="m-field"><label class="m-label">@D 角色</label>
              <select class="m-select" data-ws-ext="depthPromptRole">
                <option value="system" ${wd.depthPromptRole === "system" ? "selected" : ""}>System</option>
                <option value="user" ${wd.depthPromptRole === "user" ? "selected" : ""}>User</option>
                <option value="assistant" ${wd.depthPromptRole === "assistant" ? "selected" : ""}>Assistant</option>
              </select>
            </div>
            <div class="m-field"><label class="m-label">版本号</label><input class="m-text-input" data-ws-field="creatorVersion" value="${esc(card.creatorVersion || "v1.0.0")}"></div>
            <div class="m-field"><label class="m-label">创作者备注（不发送给模型）</label><textarea class="m-textarea" style="min-height: 58px;" data-ws-ext="creatorNotes">${esc(wd.creatorNotes)}</textarea></div>
          </div>
        </details>
        `}
      `;
    } else if (subId === "greetings") {
      if (state.wsActiveGreetingIdx != null && card.greetings[state.wsActiveGreetingIdx] != null) {
        const gi = state.wsActiveGreetingIdx;
        const body = wd.greetingBodies?.[gi] ?? card.greetings[gi];
        const title = card.runtimeId === 'sillytavern' && card.workshopLoaded && !card.projectId && !card.draftOnly
          ? card.greetings[gi] : greetingTitle(card.greetings[gi], gi);
        bodyHTML = `
          <div style="display: flex; justify-content: space-between; gap: 6px; flex-wrap: wrap;">
            <button type="button" class="m-pill-btn" data-action="ws-gr-back">← 返回开场白列表</button>
            <div style="display: flex; gap: 6px;">
              <button type="button" class="m-pill-btn" data-action="ws-gr-preview" data-idx="${gi}">预览</button>
              ${card.runtimeId !== 'agent-tavern' && gi > 0 ? `<button type="button" class="m-pill-btn is-accent" data-action="ws-gr-promote" data-idx="${gi}">设为默认</button>` : ""}
              ${card.runtimeId !== 'agent-tavern' && gi > 0 ? `<button type="button" class="m-pill-btn" style="color: var(--danger);" data-action="ws-del-greeting" data-idx="${gi}">删除</button>` : ""}
            </div>
          </div>
          <div class="m-field"><label class="m-label">开场白标题</label><input class="m-text-input" data-ws-greeting-title="${gi}" value="${esc(title)}"></div>
          <div class="m-field"><label class="m-label">开场白正文（支持 {{user}}、{{char}} 宏）</label><textarea class="m-textarea" style="min-height: 180px;" data-ws-greeting-body="${gi}">${esc(body)}</textarea></div>
        `;
      } else {
        topRightHTML = card.runtimeId === 'agent-tavern' ? '' : `<button type="button" class="m-icon-btn" data-action="ws-add-greeting" aria-label="新建开场白" title="新建开场白">${SVG.plus}</button>`;
        bodyHTML = `
          <div class="m-card-group">
            ${(card.greetings || []).map((g, i) => `
              <button type="button" class="m-cell" data-action="ws-gr-open" data-idx="${i}">
                <div class="m-cell-main">
                  <div style="display: flex; align-items: center; gap: 6px;">
                    <span class="m-cell-title">${esc(g)}</span>
                    <span class="m-tag ${i === 0 ? "m-tag--accent" : ""}">${i === 0 ? "默认" : `备用 ${i}`}</span>
                  </div>
                  <span class="m-cell-sub">${((wd.greetingBodies && wd.greetingBodies[i]) || g).length} 字</span>
                </div>
                <span class="m-cell-right">${SVG.chevron}</span>
              </button>
            `).join("")}
          </div>
        `;
      }
    } else if (subId === "worldbook") {
      const isRegSt = Boolean(state.host && card.runtimeId === "sillytavern" && card.workId && !card.projectId && !card.draftOnly);
      if (isRegSt) {
        const keyIdOf = (k) => (typeof k === "string"
          ? k
          : (k && typeof k === "object" && k.field === "repeatedUid"
            ? `repeatedUid:${typeof k.value}:${JSON.stringify(k.value)}`
            : JSON.stringify(k ?? null)));
        const isRepeatedUidRow = (it) => Boolean(
          it
          && it.editable === false
          && it.contentEditable === true
          && it.entryKey?.field === "repeatedUid"
          && Number.isSafeInteger(it.entryKey?.value)
          && it.entryKey.value >= 0
          && typeof it.entry?.content === "string"
        );
        const pageState = state.stWbPages?.[card.id] || { revision: undefined, total: 0, offset: 0, limit: 50, query: "", items: [], selectedKey: null, loading: false, saving: false, error: "", conflict: null, globalConflict: null, conflictsByKey: {}, draftsByKey: {}, health: null, localWorldbook: null };
        const items = Array.isArray(pageState.items) ? pageState.items : [];
        const total = Number.isFinite(pageState.total) ? pageState.total : 0;
        const offset = Number.isFinite(pageState.offset) ? pageState.offset : 0;
        const limit = Number.isFinite(pageState.limit) && pageState.limit > 0 ? pageState.limit : 50;
        const startNum = total > 0 && items.length > 0 ? offset + 1 : 0;
        const endNum = total > 0 && items.length > 0 ? Math.min(total, offset + items.length) : 0;
        const hasPrev = offset > 0;
        const hasNext = offset + items.length < total;
        const selectedKey = pageState.selectedKey || (items[0] ? keyIdOf(items[0].entryKey) : null);
        const selectedItem = selectedKey ? items.find((it) => keyIdOf(it.entryKey) === selectedKey) || null : null;
        const isReadOnly = Boolean(selectedItem && selectedItem.editable === false);
        const selectedLocalRow = selectedItem?.localWorldbookRow || null;
        const isSelectedMarker = Boolean(isReadOnly && selectedLocalRow?.kind === "marker");
        const isSelectedNative = Boolean(selectedLocalRow?.kind === "native");
        const localWorldbook = pageState.localWorldbook || null;
        const packedCount = Number(localWorldbook?.packedEntryCount) || 0;
        const packedState = pageState.packed || { active: false, revision: null, total: 0, offset: 0, limit: 50, query: "", items: [], selectedSourceIndex: null, loading: false, error: "", errorCode: "", stale: false };
        const showPackedTabs = packedCount > 0;
        const packedActive = Boolean(showPackedTabs && packedState.active);
        const sourceTabsHTML = showPackedTabs ? `
          <div style="display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px;" data-m-local-worldbook-source-tabs>
            <button type="button" class="m-pill-btn ${packedActive ? "" : "is-accent"}" data-action="m-st-wb-source-tab" data-source="original">原稿（标记与原生）</button>
            <button type="button" class="m-pill-btn ${packedActive ? "is-accent" : ""}" data-action="m-st-wb-source-tab" data-source="packed">压缩正文（只读 ${packedCount} 条）</button>
          </div>
        ` : "";
        if (packedActive) {
          const pItems = Array.isArray(packedState.items) ? packedState.items : [];
          const pTotal = Number.isFinite(packedState.total) ? packedState.total : 0;
          const pOffset = Number.isFinite(packedState.offset) ? packedState.offset : 0;
          const pStart = pTotal > 0 && pItems.length > 0 ? pOffset + 1 : 0;
          const pEnd = pTotal > 0 && pItems.length > 0 ? Math.min(pTotal, pOffset + pItems.length) : 0;
          const pHasPrev = pOffset > 0;
          const pHasNext = pOffset + pItems.length < pTotal;
          const pSel = Number.isSafeInteger(packedState.selectedSourceIndex)
            ? pItems.find(it => it?.localWorldbookRow?.sourceIndex === packedState.selectedSourceIndex) || null
            : null;
          const pSelEntry = pSel?.entry || null;
          const pSelKeys = pSelEntry ? normalizeWorldbookKeys(pSelEntry.keys) : [];
          const pSelSecKeys = pSelEntry ? normalizeWorldbookKeys(pSelEntry.secondary_keys ?? pSelEntry.secondaryKeys) : [];
          const pSelRawId = pSelEntry ? (Object.hasOwn(pSelEntry, "id") ? `${JSON.stringify(pSelEntry.id)} (${typeof pSelEntry.id})` : "无") : "";
          topRightHTML = `<span data-ws-save-status style="font-size: 11px; color: var(--text-muted); white-space: nowrap;">${packedState.loading ? "加载中…" : (Number.isInteger(packedState.revision) ? `压缩只读 r${packedState.revision}` : "压缩只读")}</span>`;
          bodyHTML = `
            ${sourceTabsHTML}
            <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 10px;" data-m-local-worldbook-packed-pager>
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                <span style="font-size: 12.5px; color: var(--text-secondary); font-weight: 600;">共 ${pTotal} 条命中 · 第 ${pStart}–${pEnd} 条</span>
                <div style="display: flex; gap: 6px; align-items: center;">
                  <button type="button" class="m-pill-btn" data-action="m-st-wb-packed-prev" ${!pHasPrev || packedState.loading ? "disabled" : ""}>上一页</button>
                  <button type="button" class="m-pill-btn" data-action="m-st-wb-packed-next" ${!pHasNext || packedState.loading ? "disabled" : ""}>下一页</button>
                </div>
              </div>
              <div class="m-perm-notice" role="status" data-m-local-worldbook-packed-summary style="font-size: 11.5px; line-height: 1.45;">本地打包书：压缩 <strong>${packedCount}</strong> 条 · 原生 ${Number(localWorldbook.nativeEntryCount) || 0} 条 · 标记 ${Number(localWorldbook.markerCount) || 0} 条。压缩正文仅供只读查看，不与原稿草稿混编，不提供编辑保存。</div>
              <div style="display: flex; gap: 6px; align-items: center;">
                <input type="search" id="m-st-wb-packed-search" class="m-text-input" style="flex: 1 1 0; min-width: 0;" placeholder="搜索压缩正文标题 / 关键词 / 正文…" value="${esc(packedState.query || "")}">
                <button type="button" class="m-pill-btn is-accent" style="flex: none;" data-action="m-st-wb-packed-search" ${packedState.loading ? "disabled" : ""}>搜索</button>
              </div>
              <div style="display: flex; gap: 6px; align-items: center;">
                <input type="number" id="m-st-wb-packed-jump" class="m-text-input" style="flex: 1 1 0; min-width: 0;" min="1" placeholder="跳到第 N 条">
                <button type="button" class="m-pill-btn" style="flex: none;" data-action="m-st-wb-packed-jump" ${packedState.loading ? "disabled" : ""}>跳转</button>
                <button type="button" class="m-pill-btn" style="flex: none;" data-action="m-st-wb-packed-reload" ${packedState.loading ? "disabled" : ""}>刷新</button>
              </div>
            </div>
            ${packedState.error ? `<div class="m-perm-notice" role="alert" data-m-local-worldbook-packed-error="${esc(packedState.errorCode || "")}" style="color: var(--danger);">${esc(packedState.error)}${packedState.stale ? ` <button type="button" class="m-pill-btn" data-action="m-st-wb-packed-reload">重新读取</button>` : ""}</div>` : ""}
            ${pSel && pSelEntry ? (() => {
              const cEdit = packedState.contentEdit && packedState.contentEdit.sourceIndex === pSel.localWorldbookRow.sourceIndex && (!packedState.contentEdit.cardId || packedState.contentEdit.cardId === card.id)
                ? packedState.contentEdit
                : null;
              const editDisabled = !cEdit || !cEdit.editable || Boolean(cEdit.readOnlyReason) || cEdit.loading || cEdit.saving || cEdit.unknownPending;
              const saveDisabled = editDisabled || Boolean(cEdit?.conflictLatest);
              return `
              <div class="m-card-group" style="padding: 13px;" data-m-local-worldbook-packed-detail>
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px;">
                  <strong style="font-size: 13.5px;">压缩正文详情（${cEdit ? "隔离工作稿校改" : "只读"}）</strong>
                  <span class="m-tag" style="color: var(--danger);">压缩正文 · ${cEdit ? "仅改正文" : "只读"}</span>
                  <span class="m-tag">包内原序 #${Number(pSel.localWorldbookRow.sourceIndex) + 1}</span>
                  ${Number.isInteger(pSel.localWorldbookRow.runtimeIndex) ? `<span class="m-tag">运行位置 #${Number(pSel.localWorldbookRow.runtimeIndex) + 1}</span>` : ""}
                  <span class="m-tag">原始 ID：${esc(pSelRawId)}</span>
                </div>
                ${cEdit ? `
                  <div class="m-form-stack" data-m-packed-content-editor>
                    <div class="m-perm-notice" role="status" data-m-packed-content-notice style="font-size: 11.5px; line-height: 1.45;">修改仅进入隔离工作稿（draftOnly），不会覆盖原卡或影响旧存档正在使用的书；需另存后在冷开环境中复读核验。每次仅保存此条正文，不改动标题、关键词或启停。</div>
                    <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                      ${Number.isInteger(cEdit.revision) ? `<span class="m-tag">修订 r${cEdit.revision}</span>` : ""}
                      ${cEdit.entryKey ? `<span class="m-tag">键：${esc(JSON.stringify(cEdit.entryKey.value))} (${esc(typeof cEdit.entryKey.value)})</span>` : ""}
                      ${cEdit.packageSha256 ? `<span class="m-tag">包校验：${esc(cEdit.packageSha256.slice(0, 12))}…</span>` : ""}
                    </div>
                    ${cEdit.readOnlyReason ? `<div class="m-perm-notice" role="alert" data-m-packed-content-readonly style="color: var(--danger); font-size: 12px;">${esc(cEdit.readOnlyReason)}</div>` : ""}
                    ${cEdit.unknownPending ? `<div class="m-perm-notice" role="alert" data-m-packed-content-unknown style="color: var(--danger); font-size: 12px;">${esc(cEdit.error || "保存回执未明，已锁定保存以防重复提交；请先重读核对。")}</div>` : (cEdit.error ? `<div class="m-perm-notice" role="alert" data-m-packed-content-error="${esc(cEdit.errorCode || "")}" style="color: var(--danger); font-size: 12px;">${esc(cEdit.error)}</div>` : "")}
                    ${cEdit.savedNotice ? `<div class="m-perm-notice" role="status" data-m-packed-content-saved style="color: var(--accent); font-size: 12px;">${esc(cEdit.savedNotice)}</div>` : ""}
                    ${cEdit.conflictLatest ? `
                      <div class="m-card-group" data-m-packed-content-conflict style="padding: 10px; border: 1px dashed var(--danger); display: flex; flex-direction: column; gap: 8px;">
                        <strong style="font-size: 12.5px; color: var(--danger);">发现最新服务端正文（r${esc(cEdit.conflictLatest.revision ?? "?")}）</strong>
                        <pre class="m-textarea" style="min-height: 76px; white-space: pre-wrap; margin: 0;">${esc(cEdit.conflictLatest.serverContent || "")}</pre>
                        <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                          <button type="button" class="m-pill-btn is-accent" data-action="m-st-wb-packed-edit-apply-draft" ${cEdit.conflictLatest.editable ? "" : "disabled"}>保留草稿并基于最新版继续</button>
                          <button type="button" class="m-pill-btn" data-action="m-st-wb-packed-edit-adopt-latest">放弃草稿采用最新正文</button>
                        </div>
                      </div>
                    ` : ""}
                    <div class="m-field">
                      <label class="m-label" for="m-st-wb-packed-edit-content">校改正文（仅限此项）</label>
                      <textarea id="m-st-wb-packed-edit-content" class="m-textarea" style="min-height: clamp(190px, 36dvh, 340px);" ${editDisabled ? "disabled" : ""}>${esc(cEdit.draftContent ?? "")}</textarea>
                    </div>
                    <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                      <button type="button" class="m-pill-btn is-accent" data-action="m-st-wb-packed-edit-save" ${saveDisabled ? "disabled" : ""}>${cEdit.saving ? "保存中…" : "保存此条正文"}</button>
                      ${cEdit.unknownPending ? `<button type="button" class="m-pill-btn" data-action="m-st-wb-packed-edit-recheck" ${cEdit.loading ? "disabled" : ""}>${cEdit.loading ? "核对中…" : "重读核对"}</button>` : ""}
                      <button type="button" class="m-pill-btn" data-action="m-st-wb-packed-edit-cancel">退出校改</button>
                    </div>
                  </div>
                ` : `
                  <div style="margin-bottom: 10px;">
                    <button type="button" class="m-pill-btn is-accent" data-action="m-st-wb-packed-edit-open" data-source-index="${Number(pSel.localWorldbookRow.sourceIndex)}">校改此条正文</button>
                  </div>
                  <div class="m-form-stack">
                    <div class="m-field"><label class="m-label">注释 / 名称</label><div class="m-text-input">${esc(pSelEntry.comment || pSelEntry.name || "未命名条目")}</div></div>
                    <div class="m-field"><label class="m-label">设定正文（只读）</label><pre class="m-textarea" style="min-height: 120px; white-space: pre-wrap; margin: 0;">${esc(pSelEntry.content || "")}</pre></div>
                    <div class="m-field"><label class="m-label">主关键词</label><div class="m-text-input">${esc(pSelKeys.join("、") || "无")}</div></div>
                    <div class="m-field"><label class="m-label">次要关键词</label><div class="m-text-input">${esc(pSelSecKeys.join("、") || "无")}</div></div>
                  </div>
                `}
              </div>
              `;
            })() : ""}
            <div class="m-card-group" data-m-local-worldbook-packed-list>
              ${packedState.loading && !pItems.length ? `<div class="m-cell"><div class="m-cell-main"><span class="m-cell-sub">正在读取压缩正文分页…</span></div></div>` : ""}
              ${!packedState.loading && !pItems.length ? `<div class="m-cell"><div class="m-cell-main"><span class="m-cell-sub">${packedState.query ? "没有匹配的压缩条目，换个关键词试试。" : "暂无压缩条目。"}</span></div></div>` : ""}
              ${pItems.map(item => {
                const srcIdx = item?.localWorldbookRow?.sourceIndex;
                const runIdx = item?.localWorldbookRow?.runtimeIndex;
                const entry = item?.entry || {};
                const isSelected = Number.isSafeInteger(srcIdx) && srcIdx === packedState.selectedSourceIndex;
                const keysList = normalizeWorldbookKeys(entry.keys);
                const titleText = entry.comment || entry.name || (keysList[0] ? `触发：${keysList[0]}` : "未命名条目");
                return `
                  <button type="button" class="m-cell ${isSelected ? "is-active" : ""}" data-action="m-st-wb-packed-select" data-source-index="${Number.isSafeInteger(srcIdx) ? srcIdx : ""}" style="${isSelected ? "background: var(--accent-soft);" : ""}">
                    <div class="m-cell-main">
                      <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                        <span class="m-tag" style="font-variant-numeric: tabular-nums;">#${Number.isSafeInteger(srcIdx) ? srcIdx + 1 : "?"}</span>
                        <span class="m-cell-title">${esc(titleText)}</span>
                        <span class="m-tag ${entry.enabled !== false ? "m-tag--accent" : ""}">${entry.enabled !== false ? "启用" : "停用"}</span>
                        <span class="m-tag" style="color: var(--danger);">压缩正文 · 只读</span>
                        ${Number.isInteger(runIdx) ? `<span class="m-tag">运行 #${runIdx + 1}</span>` : ""}
                      </div>
                      <span class="m-cell-sub">${(entry.content || "").length} 字${keysList.length ? ` · ${esc(keysList.slice(0, 4).join("、"))}` : ""}</span>
                    </div>
                    <span class="m-cell-right">${SVG.chevron}</span>
                  </button>
                `;
              }).join("")}
            </div>
          `;
        } else {
        const conflictsByKey = pageState.conflictsByKey || {};
        const entryConflict = (selectedKey && conflictsByKey[selectedKey]) || (pageState.conflict && (!pageState.conflict.keyStr || pageState.conflict.keyStr === selectedKey) ? pageState.conflict : null);
        const globalConflict = pageState.globalConflict || null;
        const rawDraft = selectedKey ? pageState.draftsByKey?.[selectedKey] || null : null;
        const draftProvenanceMismatch = Boolean(
          rawDraft
          && selectedItem
          && (
            (rawDraft._baseHash && rawDraft._baseHash !== selectedItem.expectedEntryHash)
            || (rawDraft._baseRevision != null && rawDraft._baseRevision !== pageState.revision)
          )
        );
        const saveBlocked = Boolean((entryConflict && entryConflict.blocksSave) || (globalConflict && globalConflict.blocksSave) || draftProvenanceMismatch);
        const fieldLabelMap = { comment: "注释 / 标题", content: "注入正文", enabled: "启用状态", keys: "主关键词", secondary_keys: "次要关键词" };
        const baseEntry = selectedItem?.entry || {};
        const rawKeyList = (raw) => Array.isArray(raw) ? raw.map((v) => String(v ?? "")) : (raw === undefined || raw === null || raw === "" ? [] : [String(raw)]);
        const draft = rawDraft ? {
          ...rawDraft,
          comment: String(rawDraft.comment ?? ""),
          content: String(rawDraft.content ?? ""),
          enabled: rawDraft.enabled !== false,
          keys: rawKeyList(rawDraft.keys),
          secondary_keys: rawKeyList(rawDraft.secondary_keys)
        } : {
          comment: String(baseEntry.comment ?? ""),
          content: String(baseEntry.content ?? ""),
          enabled: baseEntry.enabled !== false,
          keys: rawKeyList(baseEntry.keys),
          secondary_keys: rawKeyList(baseEntry.secondary_keys ?? baseEntry.secondaryKeys)
        };
        const renderKeyListEditor = (field, listId, label, placeholder) => {
          const arr = Array.isArray(draft[field]) ? draft[field] : [];
          return `
                <div class="m-field">
                  <label class="m-label">${esc(label)}</label>
                  <div id="${esc(listId)}" data-m-st-wb-key-list="${esc(field)}" style="display: flex; flex-direction: column; gap: 6px;">
                    ${arr.map((k, i) => `
                      <div style="display: flex; gap: 6px; align-items: center;">
                        <input type="text" class="m-text-input" style="flex: 1 1 0; min-width: 0;" data-m-st-wb-key-field="${esc(field)}" data-m-st-wb-key-index="${i}" value="${esc(k)}" ${isReadOnly ? "disabled" : ""}>
                        <button type="button" class="m-btn-secondary" style="flex: none; padding: 6px 10px;" data-action="m-st-wb-key-remove" data-field="${esc(field)}" data-index="${i}" aria-label="删除关键词" ${isReadOnly ? "disabled" : ""}>×</button>
                      </div>
                    `).join("")}
                    <div style="display: flex; gap: 6px; align-items: center;">
                      <input type="text" class="m-text-input" style="flex: 1 1 0; min-width: 0;" data-m-st-wb-key-add="${esc(field)}" placeholder="${esc(placeholder)}" ${isReadOnly ? "disabled" : ""}>
                      <button type="button" class="m-btn-secondary" style="flex: none;" data-action="m-st-wb-key-add" data-field="${esc(field)}" ${isReadOnly ? "disabled" : ""}>+ 添加</button>
                    </div>
                  </div>
                </div>`;
        };
        topRightHTML = `<span data-ws-save-status style="font-size: 11px; color: var(--text-muted); white-space: nowrap;">${pageState.loading ? "加载中…" : (Number.isInteger(pageState.revision) ? `草稿 r${pageState.revision}` : "分页直改")}</span>`;
        bodyHTML = `
          ${sourceTabsHTML}
          <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 10px;" data-m-st-wb-pager>
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
              <span style="font-size: 12.5px; color: var(--text-secondary); font-weight: 600;">共 ${total} 条 · 第 ${startNum}–${endNum} 条</span>
              <div style="display: flex; gap: 6px; align-items: center;">
                <button type="button" class="m-pill-btn" data-action="m-st-wb-prev" ${!hasPrev || pageState.loading ? "disabled" : ""}>上一页</button>
                <button type="button" class="m-pill-btn" data-action="m-st-wb-next" ${!hasNext || pageState.loading ? "disabled" : ""}>下一页</button>
              </div>
            </div>
            <div style="display: flex; gap: 6px; align-items: center;">
              <input type="search" id="m-st-wb-search" class="m-text-input" style="flex: 1 1 0; min-width: 0;" placeholder="搜索标题 / 关键词 / 正文…" value="${esc(pageState.query || "")}">
              <button type="button" class="m-pill-btn is-accent" style="flex: none;" data-action="m-st-wb-search" ${pageState.loading ? "disabled" : ""}>搜索</button>
            </div>
            <div style="display: flex; gap: 6px; align-items: center;">
              <input type="number" id="m-st-wb-jump" class="m-text-input" style="flex: 1 1 0; min-width: 0;" min="1" placeholder="跳到第 N 条">
              <button type="button" class="m-pill-btn" style="flex: none;" data-action="m-st-wb-jump" ${pageState.loading ? "disabled" : ""}>跳转</button>
              <button type="button" class="m-pill-btn" style="flex: none;" data-action="m-st-wb-reload" ${selectedKey ? `data-entry-key="${esc(selectedKey)}"` : ""} ${pageState.loading ? "disabled" : ""}>刷新</button>
            </div>
            ${localWorldbook ? `<div class="m-perm-notice" role="status" data-m-local-worldbook-summary style="font-size: 11.5px; line-height: 1.45;">本地打包书：运行合计 <strong>${Number(localWorldbook.entryCount) || 0}</strong> 条（压缩 ${Number(localWorldbook.packedEntryCount) || 0} · 原生 ${Number(localWorldbook.nativeEntryCount) || 0} · 装载标记 ${Number(localWorldbook.markerCount) || 0}）。当前页仅列原稿行，压缩正文不在此页搜改。</div>` : ""}
          </div>

          ${globalConflict && globalConflict !== entryConflict ? `
            <div class="m-perm-notice" role="alert" data-m-st-wb-conflict="${esc(globalConflict.code || "")}" style="display: flex; flex-direction: column; gap: 8px; border-color: color-mix(in srgb, var(--danger) 42%, transparent); color: var(--danger);">
              <span>${esc(globalConflict.message)}</span>
              <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                <button type="button" class="m-pill-btn is-accent" data-action="m-st-wb-reload" ${selectedKey ? `data-entry-key="${esc(selectedKey)}"` : ""}>重新读取核对</button>
              </div>
            </div>
          ` : ""}

          ${entryConflict ? `
            <div class="m-perm-notice" role="alert" data-m-st-wb-conflict="${esc(entryConflict.code || "")}" style="display: flex; flex-direction: column; gap: 8px; border-color: color-mix(in srgb, var(--danger) 42%, transparent); color: var(--danger);">
              <span>${esc(entryConflict.message)}</span>
              ${Array.isArray(entryConflict.items) && entryConflict.items.length ? entryConflict.items.map((ci) => `
                <div data-m-st-wb-threeway="${esc(ci.field)}" data-resolved="${ci.resolved ? "true" : "false"}" style="display: flex; flex-direction: column; gap: 6px; padding: 8px; border-radius: 8px; background: var(--bg-surface); border: 1px solid var(--border-subtle); font-size: 11.5px; color: var(--text-primary);">
                  <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                    <strong>字段：${esc(fieldLabelMap[ci.field] || ci.field)}</strong>
                    <span class="m-tag ${ci.resolved ? "m-tag--accent" : ""}">${ci.resolved ? "已决定" : "待决定"}</span>
                  </div>
                  <div style="padding: 6px 8px; border-radius: 6px; background: var(--bg-elevated, var(--bg-surface)); border: 1px solid var(--border-subtle);"><strong>原值：</strong>${esc(ci.base)}</div>
                  <div style="padding: 6px 8px; border-radius: 6px; background: var(--bg-elevated, var(--bg-surface)); border: 1px solid var(--border-subtle);"><strong>我的输入：</strong>${esc(ci.local)}</div>
                  <div style="padding: 6px 8px; border-radius: 6px; background: var(--bg-elevated, var(--bg-surface)); border: 1px solid var(--border-subtle);"><strong>服务端当前值：</strong>${esc(ci.server)}</div>
                  <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                    <button type="button" class="m-pill-btn" data-action="m-st-wb-resolve-field" data-entry-key="${esc(entryConflict.keyStr || selectedKey || "")}" data-field="${esc(ci.field)}" data-choice="local">保留我的输入</button>
                    ${ci.canMergeText ? `<button type="button" class="m-pill-btn" data-action="m-st-wb-resolve-field" data-entry-key="${esc(entryConflict.keyStr || selectedKey || "")}" data-field="${esc(ci.field)}" data-choice="merge">合并双方文本</button>` : ""}
                    <button type="button" class="m-pill-btn" data-action="m-st-wb-resolve-field" data-entry-key="${esc(entryConflict.keyStr || selectedKey || "")}" data-field="${esc(ci.field)}" data-choice="server">改用服务端最新</button>
                  </div>
                </div>
              `).join("") : ""}
              <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                <button type="button" class="m-pill-btn is-accent" data-action="m-st-wb-reload" data-entry-key="${esc(entryConflict.keyStr || selectedKey || "")}">重新读取核对</button>
              </div>
            </div>
          ` : ""}
          ${pageState.error ? `
            <div class="m-perm-notice" role="alert" style="color: var(--danger);">${esc(pageState.error)}</div>
          ` : ""}

          ${selectedItem ? (() => {
            const isRepeatedUidContentOnly = isRepeatedUidRow(selectedItem);
            const contentReadOnly = isReadOnly && !isRepeatedUidContentOnly;
            return `
            <div class="m-card-group" style="padding: 13px;" data-m-st-wb-editor>
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px; flex-wrap: wrap;">
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                  <strong style="font-size: 13.5px;">编辑条目 #${offset + items.indexOf(selectedItem) + 1}</strong>
                  ${isSelectedNative ? `<span class="m-tag" data-m-local-worldbook-native-pos>原生 · 原稿 #${Number(selectedLocalRow.sourceIndex) + 1}${Number.isInteger(selectedLocalRow.runtimeIndex) ? ` · 合并后 #${Number(selectedLocalRow.runtimeIndex) + 1}` : ""}</span>` : ""}
                  ${isRepeatedUidContentOnly ? `<span class="m-tag m-tag--accent" data-m-st-wb-badge="repeated-uid-content">重复 uid · 仅改正文</span>` : ""}
                </div>
                <label class="m-check-item"><input type="checkbox" id="m-st-wb-enabled" ${draft.enabled ? "checked" : ""} ${isReadOnly ? "disabled" : ""}><span>启用</span></label>
              </div>
              ${isReadOnly ? (isRepeatedUidContentOnly
                ? `<div class="m-perm-notice" role="status" data-m-st-wb-repeated-uid-notice style="margin-bottom: 10px;">重复 uid（原值 ${esc(JSON.stringify(baseEntry.uid))} · ${esc(typeof baseEntry.uid)} · 原位置 #${Number(selectedItem.entryKey.value) + 1}）：标题、关键词、启停与 uid 保持只读，仅允许校改此条正文。保存后将整页重读刷新摘要；此键不用于跨修订认领或里程碑单行比对。</div>`
                : isSelectedMarker
                  ? `<div class="m-perm-notice" role="status" data-m-local-worldbook-marker-notice style="margin-bottom: 10px;">此行是本地打包世界书的装载标记（原稿第 ${Number(selectedLocalRow.sourceIndex) + 1} 行），不是世界书正文，不可编辑或改名；请改选原生条目。</div>`
                  : `<div class="m-perm-notice" role="status" style="margin-bottom: 10px;">重复键条目仅支持只读查看，不可单条局改</div>`) : ""}
              <div class="m-form-stack">
                <div class="m-field"><label class="m-label" for="m-st-wb-comment">条目注释 / 标题</label><input id="m-st-wb-comment" class="m-text-input" value="${esc(draft.comment)}" ${isReadOnly ? "disabled" : ""}></div>
                <div class="m-field"><label class="m-label" for="m-st-wb-content">注入正文</label><textarea id="m-st-wb-content" class="m-textarea" style="min-height: clamp(190px, 36dvh, 340px);" ${contentReadOnly ? "disabled" : ""}>${esc(draft.content)}</textarea></div>
                ${renderKeyListEditor("keys", "m-st-wb-keys-list", "主关键词（逐项编辑，原样保留）", "新增一条主关键词（原样保留逗号、正则与空格）")}
                ${renderKeyListEditor("secondary_keys", "m-st-wb-secondary-keys-list", "次要过滤关键词（逐项编辑，可选）", "新增一条次要关键词（原样保留逗号、正则与空格）")}
                <div style="display: flex; justify-content: flex-end; gap: 8px; padding-top: 4px;">
                  <button type="button" class="m-btn-primary" data-action="m-st-wb-save" ${contentReadOnly || saveBlocked || pageState.saving || pageState.loading ? "disabled" : ""}>${pageState.saving ? "保存中…" : (isRepeatedUidContentOnly ? "仅保存此条正文" : "保存条目")}</button>
                </div>
              </div>
            </div>
            `;
          })() : ""}

          <div class="m-card-group" data-m-st-wb-list>
            ${pageState.loading && !items.length ? `<div class="m-cell"><div class="m-cell-main"><span class="m-cell-sub">正在读取世界书分页…</span></div></div>` : ""}
            ${!pageState.loading && !items.length ? `<div class="m-cell"><div class="m-cell-main"><span class="m-cell-sub">${pageState.query ? "没有匹配的条目，换个关键词试试。" : "暂无世界书条目。"}</span></div></div>` : ""}
            ${items.map((item, idx) => {
              const k = keyIdOf(item.entryKey);
              const isSelected = k === selectedKey;
              const entry = item.entry || {};
              const ro = item.editable === false;
              const titleText = entry.comment || (normalizeWorldbookKeys(entry.keys)[0] ? `触发：${normalizeWorldbookKeys(entry.keys)[0]}` : "未命名条目");
              return `
                <button type="button" class="m-cell ${isSelected ? "is-active" : ""}" data-action="m-st-wb-select" data-entry-key-idx="${idx}" style="${isSelected ? "background: var(--accent-soft);" : ""}">
                  <div class="m-cell-main">
                    <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                      <span class="m-tag" style="font-variant-numeric: tabular-nums;">#${offset + idx + 1}</span>
                      <span class="m-cell-title">${esc(titleText)}</span>
                      <span class="m-tag ${entry.enabled !== false ? "m-tag--accent" : ""}">${entry.enabled !== false ? "启用" : "停用"}</span>
                      ${ro ? (isRepeatedUidRow(item)
                        ? `<span class="m-tag m-tag--accent" data-m-st-wb-badge="repeated-uid-content">重复 uid · 仅改正文</span>`
                        : item.localWorldbookRow?.kind === "marker"
                          ? `<span class="m-tag" data-m-local-worldbook-badge="marker" style="color: var(--danger);">装载标记 · 只读</span>`
                          : `<span class="m-tag" style="color: var(--danger);">重复键 · 只读</span>`)
                        : (item.localWorldbookRow?.kind === "native"
                          ? `<span class="m-tag" data-m-local-worldbook-badge="native">原生 · 原稿 #${Number(item.localWorldbookRow.sourceIndex) + 1}${Number.isInteger(item.localWorldbookRow.runtimeIndex) ? ` · 合并后 #${Number(item.localWorldbookRow.runtimeIndex) + 1}` : ""}</span>`
                          : "")}
                    </div>
                    <span class="m-cell-sub">${(entry.content || "").length} 字${normalizeWorldbookKeys(entry.keys).length ? ` · ${esc(normalizeWorldbookKeys(entry.keys).slice(0, 4).join("、"))}` : ""}</span>
                  </div>
                  <span class="m-cell-right">${SVG.chevron}</span>
                </button>
              `;
            }).join("")}
          </div>
        `;
        }
      } else {
      const stratLabel = { constant: "常驻", selective: "触发", vectorized: "向量化", disabled: "禁用" };
      const editingWb = state.wsActiveWbId ? (card.worldbook || []).find((w) => w.id === state.wsActiveWbId) : null;
      if (editingWb) {
        bodyHTML = `
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
            <button type="button" class="m-pill-btn" data-action="ws-wb-back">← 返回列表</button>
            <div style="display: flex; gap: 6px; align-items: center;">
              <label class="m-check-item"><input type="checkbox" data-wb-check="enabled" ${editingWb.enabled ? "checked" : ""}><span>启用</span></label>
              <button type="button" class="m-pill-btn" style="color: var(--danger);" data-action="ws-wb-del" data-wb-id="${esc(editingWb.id)}">删除</button>
            </div>
          </div>
          <div class="m-card-group" style="padding: 13px;">
            <div class="m-form-stack">
              <div class="m-field"><label class="m-label">条目注释 / 标题</label><input class="m-text-input" data-wb-field="comment" value="${esc(editingWb.comment)}"></div>
              <div class="m-field"><label class="m-label">注入正文</label><textarea class="m-textarea" style="min-height: clamp(190px, 36dvh, 340px);" data-wb-field="content">${esc(editingWb.content)}</textarea></div>
              <div class="m-field"><label class="m-label">触发方式</label>
                <select class="m-select" data-wb-field="strategy">
                  <option value="selective" ${editingWb.strategy === "selective" ? "selected" : ""}>触发（关键词）</option>
                  <option value="constant" ${editingWb.strategy === "constant" ? "selected" : ""}>常驻</option>
                  <option value="vectorized" ${editingWb.strategy === "vectorized" ? "selected" : ""}>向量化</option>
                </select>
              </div>
              <div class="m-field"><label class="m-label">主关键词（逗号分隔）</label><input class="m-text-input" data-wb-field="keys" value="${esc(normalizeWorldbookKeys(editingWb.keys).join(", "))}"></div>
              <div class="m-field"><label class="m-label">次要过滤关键词（可选）</label><input class="m-text-input" data-wb-field="secondaryKeys" value="${esc(normalizeWorldbookKeys(editingWb.secondaryKeys).join(", "))}" placeholder="可选"></div>
              <div class="m-field"><label class="m-label">次要逻辑</label>
                <select class="m-select" data-wb-field="selectiveLogic">
                  <option value="AND_ANY" ${editingWb.selectiveLogic === "AND_ANY" ? "selected" : ""}>与任意 (AND ANY)</option>
                  <option value="AND_ALL" ${editingWb.selectiveLogic === "AND_ALL" ? "selected" : ""}>与全部 (AND ALL)</option>
                  <option value="NOT_ANY" ${editingWb.selectiveLogic === "NOT_ANY" ? "selected" : ""}>非任意 (NOT ANY)</option>
                  <option value="NOT_ALL" ${editingWb.selectiveLogic === "NOT_ALL" ? "selected" : ""}>非全部 (NOT ALL)</option>
                </select>
              </div>
            </div>
          </div>
          ${(card.systemId === "agent-tavern" || card.runtimeId === "agent-tavern") ? (() => {
            const rawAtCard = state.host?.workshop?.[card.id]?.card || card;
            const hasStCompat = Boolean(rawAtCard?.stCompatibility || card.stCompatibility);
            const catInfo = formatAtWorldbookCategoryPath(editingWb);
            const hintDesc = hasStCompat
              ? "告诉 AI 在什么剧情或情境下值得参考这条设定。AI 可以结合当前剧情主动查阅。原卡已有的触发条件仍然保留。"
              : "告诉 AI 在什么剧情或情境下值得参考这条设定。AI 可以结合当前剧情主动查阅，不必穷举玩家可能使用的触发关键词。";
            return `
            <div class="m-card-group" data-at-agent-hint-panel style="padding: 13px;">
              <div class="m-form-stack">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;">
                  <strong style="font-size: 13px;">Agent-Tavern 智能检索增强</strong>
                  ${catInfo.path ? `<span class="m-tag" data-wb-category-path="${esc(catInfo.path)}">${esc(catInfo.path)}</span>` : ""}
                </div>
                <div class="m-field">
                  <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px;">
                    <label class="m-label">AI 查阅指引（推荐）</label>
                    <button type="button" class="m-pill-btn" data-action="ws-wb-draft-agent-hint" data-wb-id="${esc(editingWb.id)}">让 AI 帮写指引</button>
                  </div>
                  <input class="m-text-input" data-wb-field="agentHint" value="${esc(editingWb.agentHint || "")}" placeholder="例如：涉及该势力或禁区规矩时查阅">
                  <span class="m-cell-sub" style="line-height: 1.45;">${hintDesc}</span>
                </div>
                <div class="m-field"><label class="m-label">反向排除：对谁不可见（逗号分隔）</label><input class="m-text-input" data-wb-field="excludeActors" value="${esc((editingWb.excludeActors || []).join(", "))}" placeholder="例如：player"></div>
                <div class="m-field">
                  <label class="m-label">1 跳关联条目 ID（逗号分隔，不递归）</label>
                  <input class="m-text-input" data-wb-field="relatedEntryIds" value="${esc((editingWb.relatedEntryIds || []).join(", "))}" placeholder="点击下方标签快速勾选或手动填 ID">
                  ${(card.worldbook || []).length > 1 ? `
                    <div class="m-check-grid" style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px;">
                      ${(card.worldbook || []).filter((other) => other && other.id !== editingWb.id).slice(0, 18).map((other) => `
                        <label class="m-pill-btn" style="display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px;"><input type="checkbox" data-wb-rel-id="${esc(other.id)}" ${(editingWb.relatedEntryIds || []).includes(other.id) ? "checked" : ""}><span>${esc((other.comment || other.id).slice(0, 18))}</span></label>
                      `).join("")}
                    </div>
                  ` : ""}
                </div>
              </div>
            </div>
          `;
          })() : ""}
          <details class="m-fold">
            <summary>插入位置、深度与进阶触发规则</summary>
            <div class="m-form-stack" style="padding-top: 8px;">
              <div class="m-field"><label class="m-label">插入位置 (Position)</label>
                <select class="m-select" data-wb-field="position">
                  <option value="before_char" ${editingWb.position === "before_char" ? "selected" : ""}>角色定义之前</option>
                  <option value="after_char" ${editingWb.position === "after_char" ? "selected" : ""}>角色定义之后</option>
                  <option value="before_an" ${editingWb.position === "before_an" ? "selected" : ""}>作者注释之前</option>
                  <option value="after_an" ${editingWb.position === "after_an" ? "selected" : ""}>作者注释之后</option>
                  <option value="at_depth" ${editingWb.position === "at_depth" ? "selected" : ""}>@D 聊天记录指定深度</option>
                  <option value="before_em" ${editingWb.position === "before_em" ? "selected" : ""}>对话示例之前</option>
                  <option value="after_em" ${editingWb.position === "after_em" ? "selected" : ""}>对话示例之后</option>
                </select>
              </div>
              <div class="m-field"><label class="m-label">深度 @D</label><input type="number" class="m-text-input" data-wb-field="depth" value="${editingWb.depth ?? 4}"></div>
              <div class="m-field"><label class="m-label">@D 角色</label>
                <select class="m-select" data-wb-field="role">
                  <option value="system" ${editingWb.role === "system" ? "selected" : ""}>System</option>
                  <option value="user" ${editingWb.role === "user" ? "selected" : ""}>User</option>
                  <option value="assistant" ${editingWb.role === "assistant" ? "selected" : ""}>Assistant</option>
                </select>
              </div>
              <div class="m-field"><label class="m-label">插入顺序</label><input type="number" class="m-text-input" data-wb-field="order" value="${worldbookOrder(editingWb) === "—" ? "" : worldbookOrder(editingWb)}"></div>
              <div class="m-field"><label class="m-label">触发概率 (%)</label><input type="number" class="m-text-input" data-wb-field="probability" value="${editingWb.probability ?? 100}"></div>
              <div class="m-field"><label class="m-label">扫描深度</label><input type="number" class="m-text-input" data-wb-field="scanDepth" value="${esc(editingWb.scanDepth ?? "")}" placeholder="继承"></div>
              <div class="m-field"><label class="m-label">包含分组</label><input class="m-text-input" data-wb-field="group" value="${esc(editingWb.group || "")}" placeholder="留空表示未分组（不参加竞争组）"></div>
              <div class="m-field"><label class="m-label">黏性（持续轮数）</label><input type="number" class="m-text-input" data-wb-field="sticky" value="${editingWb.sticky || 0}"></div>
              <div class="m-field"><label class="m-label">冷却（冷却轮数）</label><input type="number" class="m-text-input" data-wb-field="cooldown" value="${editingWb.cooldown || 0}"></div>
              <div class="m-field"><label class="m-label">延迟（开局屏蔽）</label><input type="number" class="m-text-input" data-wb-field="delay" value="${editingWb.delay || 0}"></div>
              <div class="m-field"><label class="m-label">分组权重</label><input type="number" class="m-text-input" data-wb-field="groupWeight" value="${editingWb.groupWeight ?? 100}"></div>
              <div class="m-check-grid">
                ${[
                  ["useProbability", "启用概率"], ["excludeRecursion", "不可被递归触发"],
                  ["preventRecursion", "防止进一步递归"], ["delayUntilRecursion", "延迟至递归扫描"],
                  ["caseSensitive", "区分大小写"], ["matchWholeWords", "全词匹配"]
                ].map(([k, lbl]) => `<label class="m-check-item"><input type="checkbox" data-wb-check="${k}" ${editingWb[k] ? "checked" : ""}><span>${lbl}</span></label>`).join("")}
              </div>
            </div>
          </details>
          <details class="m-fold">
            <summary>查看本条目完整 ST 原始 JSON</summary>
            <pre class="m-code-box">${esc(JSON.stringify(editingWb, null, 2))}</pre>
          </details>
        `;
      } else {
        topRightHTML = `
          <button type="button" class="m-icon-btn" data-action="ws-wb-import" aria-label="导入世界书" title="导入世界书">${SVG.upload}</button>
          <button type="button" class="m-icon-btn" data-action="ws-wb-export" aria-label="导出世界书" title="导出 JSON">${SVG.download}</button>
          <button type="button" class="m-icon-btn" data-action="ws-wb-add" aria-label="新建世界书条目" title="新建条目">${SVG.plus}</button>
        `;
        const groups = [...new Set((card.worldbook || []).map((w) => w.group || "未分组"))];
        const q = (state.wsWbSearch || "").trim().toLowerCase();
        const list = (card.worldbook || []).filter((w) => {
          const gOk = state.wsWbGroup === "all" || (w.group || "未分组") === state.wsWbGroup;
          const qOk = !q || (w.comment || "").toLowerCase().includes(q) || (w.keys || []).join(",").toLowerCase().includes(q);
          return gOk && qOk;
        });
        const wbLimit = Math.max(80, Number(state.wsWbVisibleLimit) || 80);
        const visibleList = list.slice(0, wbLimit);
        const precheckRuntimes = Array.isArray(state.host?.workshopPrecheck) ? state.host.workshopPrecheck : [];
        const cardRtId = card.runtimeId || (card.systemId === "st" ? "sillytavern" : card.systemId);
        const canPrecheckCompare = precheckRuntimes.includes(cardRtId);
        const mCmp = state.wsPrecheckCompare && state.wsPrecheckCompare.cardId === card.id ? state.wsPrecheckCompare : null;
        const precheckHtml = canPrecheckCompare ? (() => {
          const d = mCmp?.data || null;
          const qHits = Array.isArray(d?.quick?.hits) ? d.quick.hits : [];
          const aHits = Array.isArray(d?.authoritative?.hits) ? d.authoritative.hits : [];
          const aOmitted = Array.isArray(d?.authoritative?.omitted) ? d.authoritative.omitted : [];
          const diffs = Array.isArray(d?.differences) ? d.differences : [];
          const blockedCode = d?.authoritative?.blocked ? String(d.authoritative.blocked) : "";
          return `
            <div class="m-card-group" style="padding: 10px 12px; display: flex; flex-direction: column; gap: 8px;">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                <strong style="font-size: 12.5px;">正式复算（对照真实引擎）</strong>
                <span class="m-tag">只读 · 零消耗</span>
              </div>
              <textarea id="m-ws-wb-precheck-input" class="m-textarea" rows="2" placeholder="输入拟发送的测试文本，对比快检与真实引擎组包差异…">${esc(state.wsPrecheckInput || "")}</textarea>
              <button type="button" class="m-btn-secondary" data-action="ws-wb-precheck-compare" ${mCmp?.busy ? "disabled" : ""}>${mCmp?.busy ? "正式复算中…" : "正式复算（对照真实引擎）"}</button>
              ${mCmp?.error ? `<div id="m-ws-wb-precheck-compare-panel" class="m-perm-notice" role="alert" style="color: var(--danger);">${esc(mCmp.error)}</div>` : d ? `
                <div id="m-ws-wb-precheck-compare-panel" data-precheck-matched="${Boolean(d.matched)}" data-precheck-blocked="${esc(blockedCode)}" style="display: flex; flex-direction: column; gap: 6px; padding-top: 4px; border-top: 1px solid var(--border-subtle);">
                  <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px; flex-wrap: wrap;">
                    <span class="m-tag">${blockedCode ? `受阻：${esc(blockedCode)}` : (d.matched ? "静态对照一致" : `发现 ${diffs.length} 处差异`)}</span>
                    <span style="font-size: 11px; color: var(--text-muted);">快检 ${qHits.length} 条 · 正式命中 ${aHits.length} / 省略 ${aOmitted.length}</span>
                  </div>
                  ${blockedCode ? `<div style="font-size: 11.5px; color: var(--danger);">组包受阻时，空数组不代表零命中：${esc(WORKSHOP_PRECHECK_BLOCKED_LABELS[blockedCode] || blockedCode)}</div>` : ""}
                  ${diffs.length ? diffs.slice(0, 15).map((df) => `
                    <div style="font-size: 11px; padding: 6px 2px; border-bottom: 1px solid var(--border-subtle);">
                      <strong>${esc(WORKSHOP_PRECHECK_CAUSE_LABELS[df.cause] || df.cause || "差异")}</strong>（${esc(df.kind || "diff")}${df.id ? ` · ${esc(String(df.id))}` : ""}）
                    </div>
                  `).join("") : ""}
                </div>
              ` : ""}
            </div>
          `;
        })() : "";
        bodyHTML = `
          ${precheckHtml}
          <div style="display: flex; gap: 6px;">
            <select class="m-select" style="width: 102px; flex: none;" data-ws-wb-filter="group">
              <option value="all" ${state.wsWbGroup === "all" ? "selected" : ""}>全部分组</option>
              ${groups.map((g) => `<option value="${esc(g)}" ${state.wsWbGroup === g ? "selected" : ""}>${esc(g)}</option>`).join("")}
            </select>
            <div class="m-search-box" style="flex: 1 1 0; min-width: 0;">
              <span class="m-search-icon">${SVG.search}</span>
              <input type="search" class="m-search-input" data-ws-wb-filter="search" placeholder="搜条目或关键词（共 ${list.length} 条）…" value="${esc(state.wsWbSearch || "")}">
            </div>
          </div>
          <div class="m-card-group">
            ${visibleList.map((w, idx) => {
              const badgeTxt = !w.enabled ? "禁用" : (stratLabel[w.strategy] || "触发");
              const badgeCls = !w.enabled ? "" : w.strategy === "constant" ? "m-tag--accent" : "m-tag--moss";
              const catInfo = (card.systemId === "agent-tavern" || card.runtimeId === "agent-tavern") ? formatAtWorldbookCategoryPath(w) : null;
              const swiped = state.swipedKey === `ws-wb:${w.id}`;
              return `
                <div class="qq-swipe-item ${swiped ? "is-swiped" : ""}" data-swipe-key="ws-wb:${esc(w.id)}" style="--swipe-w: 68px; --swipe-cols: 1;">
                  <div class="qq-swipe-actions"><button type="button" class="qq-swipe-btn qq-swipe-btn--del" data-action="ws-wb-del" data-wb-id="${esc(w.id)}">删除</button></div>
                  <button type="button" class="m-cell qq-swipe-front" data-action="ws-wb-open" data-wb-id="${esc(w.id)}">
                    <div class="m-cell-main">
                      <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                        <span class="m-cell-title">#${idx + 1} ${esc(w.comment)}</span>
                        <span class="m-tag ${badgeCls}">${badgeTxt}</span>
                        ${catInfo?.path ? `<span class="m-tag" data-wb-category-path="${esc(catInfo.path)}">${esc(catInfo.path)}</span>` : ""}
                      </div>
                      <span class="m-cell-sub">${(w.keys || []).length ? `关键词：${esc(normalizeWorldbookKeys(w.keys).join("、"))}` : "无关键词"} · 顺序 ${worldbookOrder(w)} · ${(w.content || "").length} 字</span>
                    </div>
                    <span class="m-cell-right">${SVG.chevron}</span>
                  </button>
                </div>
              `;
            }).join("")}
          </div>
          ${list.length > visibleList.length ? `<button type="button" class="m-btn-secondary" style="width: 100%; margin-top: 8px;" data-action="ws-wb-load-more">显示更多条目（已显示 ${visibleList.length} / ${list.length} 条）</button>` : ""}
        `;
      }
      }
    } else if (subId === "regex") {
      const list = card.regexes || [];
      const rxKeyOf = (r, i) => (r && typeof r._wsUiKey === "string" && r._wsUiKey) ? r._wsUiKey : `rx-slot-${i}`;
      const regexMirror = state.host?.getWorkshopRegexMirror?.(card.id) || null;
      const regexMirrorNotice = regexMirror ? (regexMirror.notice || describeWorkshopRegexMirrorNotice(regexMirror)) : "";
      const regexMirrorBannerHTML = regexMirrorNotice
        ? `<div class="m-card-group" role="status" data-ws-regex-mirror-notice="true" style="padding: 10px 12px; margin-bottom: 10px; font-size: 12px; line-height: 1.5; color: var(--text-primary); border-left: 3px solid var(--accent);">${esc(regexMirrorNotice)}</div>`
        : "";
      const activeRxKey = state.wsActiveRxKey || null;
      const editingIdx = activeRxKey
        ? list.findIndex((r, i) => rxKeyOf(r, i) === activeRxKey)
        : (state.wsActiveRxId != null ? list.findIndex((r) => r.id === state.wsActiveRxId) : -1);
      const editingRx = editingIdx >= 0 ? list[editingIdx] : null;
      if (editingRx) {
        const idx = editingIdx;
        const editingKey = rxKeyOf(editingRx, idx);
        let testOut = state.wsRegexInput;
        try { testOut = testOut.replace(new RegExp(editingRx.find, editingRx.flags || "g"), editingRx.replace); } catch (_) {}
        bodyHTML = `
          ${regexMirrorBannerHTML}
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px; flex-wrap: wrap;">
            <button type="button" class="m-pill-btn" data-action="ws-rx-back">← 返回列表</button>
            <div style="display: flex; gap: 5px;">
              <button type="button" class="m-pill-btn" ${idx === 0 ? "disabled" : ""} data-action="ws-rx-move" data-rx-key="${esc(editingKey)}" data-rx-id="${esc(editingRx.id ?? "")}" data-delta="-1">↑</button>
              <button type="button" class="m-pill-btn" ${idx === list.length - 1 ? "disabled" : ""} data-action="ws-rx-move" data-rx-key="${esc(editingKey)}" data-rx-id="${esc(editingRx.id ?? "")}" data-delta="1">↓</button>
              <button type="button" class="m-pill-btn" style="color: var(--danger);" data-action="ws-rx-del" data-rx-key="${esc(editingKey)}" data-rx-id="${esc(editingRx.id ?? "")}">删除</button>
            </div>
          </div>
          <div class="m-field"><label class="m-label">脚本名称</label><input class="m-text-input" data-rx-field="name" value="${esc(editingRx.name)}"></div>
          <div class="m-field"><label class="m-label">查找正则 (Find Regex)</label><textarea class="m-textarea" style="min-height: 60px; font-family: monospace;" data-rx-field="find">${esc(editingRx.find)}</textarea></div>
          <div class="m-check-grid">
            <span style="font-size: 12px; color: var(--text-muted); font-weight: 600;">Flags:</span>
            ${["g", "i", "m", "s", "u"].map((fl) => `<label class="m-check-item"><input type="checkbox" data-rx-flag="${fl}" ${(editingRx.flags || "g").includes(fl) ? "checked" : ""}><code>${fl}</code></label>`).join("")}
          </div>
          <div class="m-field"><label class="m-label">替换为（支持 HTML / $1）</label><textarea class="m-textarea" style="min-height: 60px; font-family: monospace;" data-rx-field="replace">${esc(editingRx.replace)}</textarea></div>
          <div class="m-field">
            <label class="m-label">作用位置 (Placement)</label>
            <div class="m-check-grid">
              ${[["user", "用户输入"], ["ai", "AI 输出"], ["slash", "斜杠命令"], ["world", "世界书"], ["reasoning", "思考过程"]].map(([k, lbl]) => `
                <label class="m-check-item"><input type="checkbox" data-rx-place="${k}" ${(editingRx.placement || ["ai"]).includes(k) ? "checked" : ""}><span>${lbl}</span></label>
              `).join("")}
            </div>
          </div>
          <div class="m-grid-3">
            <div class="m-field"><label class="m-label">最小深度</label><input type="number" class="m-text-input" data-rx-field="minDepth" value="${esc(editingRx.minDepth ?? "")}" placeholder="不限"></div>
            <div class="m-field"><label class="m-label">最大深度</label><input type="number" class="m-text-input" data-rx-field="maxDepth" value="${esc(editingRx.maxDepth ?? "")}" placeholder="不限"></div>
            <div class="m-field"><label class="m-label">宏替换</label>
              <select class="m-select" data-rx-field="substituteRegex">
                <option value="none" ${editingRx.substituteRegex === "none" ? "selected" : ""}>不替换</option>
                <option value="raw" ${editingRx.substituteRegex === "raw" ? "selected" : ""}>原始替换</option>
                <option value="escaped" ${editingRx.substituteRegex === "escaped" ? "selected" : ""}>转义替换</option>
              </select>
            </div>
          </div>
          <div class="m-check-grid">
            <label class="m-check-item"><input type="checkbox" data-rx-check="enabled" ${editingRx.enabled ? "checked" : ""}><span>启用</span></label>
            <label class="m-check-item"><input type="checkbox" data-rx-check="markdownOnly" ${editingRx.markdownOnly ? "checked" : ""}><span>仅格式显示</span></label>
            <label class="m-check-item"><input type="checkbox" data-rx-check="promptOnly" ${editingRx.promptOnly ? "checked" : ""}><span>仅格式提示词</span></label>
            <label class="m-check-item"><input type="checkbox" data-rx-check="runOnEdit" ${editingRx.runOnEdit ? "checked" : ""}><span>编辑时运行</span></label>
          </div>
          <details class="m-fold" open>
            <summary>实时测试沙盒</summary>
            <div style="display: flex; flex-direction: column; gap: 8px;">
              <textarea class="m-textarea" style="min-height: 58px;" data-ws-regex-test="1">${esc(state.wsRegexInput)}</textarea>
              <div style="font-size: 11.5px; color: var(--text-muted);">替换后结果</div>
              <pre class="m-code-box">${esc(testOut)}</pre>
            </div>
          </details>
        `;
      } else {
        topRightHTML = `<button type="button" class="m-icon-btn" data-action="ws-rx-add" aria-label="新建正则" title="新建正则">${SVG.plus}</button>`;
        const supportsSb = card.systemId !== "coop" && card.protocol !== "lw-work/v1";
        const sbTone = state.wsStatusBarTone === "ink" ? "ink" : "jade";
        const sbLabels = Array.isArray(state.wsStatusBarLabels) && state.wsStatusBarLabels.length === 4
          ? state.wsStatusBarLabels : ["地点", "时间", "体力", "好感"];
        bodyHTML = `
          ${regexMirrorBannerHTML}
          ${supportsSb ? `
            <details class="m-fold m-ws-statusbar-card" ${state.wsStatusBarOpen ? "open" : ""}>
              <summary data-action="ws-statusbar-toggle">轻量单正则状态栏（ST / 原生 AT）</summary>
              <div class="m-ws-statusbar-body">
                <div class="m-ws-statusbar-preview is-${sbTone}">
                  ${sbLabels.map((lbl) => `<span><em>${esc(lbl)}</em><strong>未知</strong></span>`).join("")}
                </div>
                <div class="m-field"><label class="m-label">四栏短标签（顺序对应 &lt;status&gt; 协议）</label>
                  ${sbLabels.map((lbl, i) => `<input type="text" class="m-text-input" maxlength="10" data-m-ws-sb-label="${i}" value="${esc(lbl)}" placeholder="第 ${i + 1} 栏">`).join("")}
                </div>
                <div class="m-grid-2">
                  <button type="button" class="m-btn-secondary ${sbTone === "jade" ? "is-active-tone" : ""}" data-action="ws-statusbar-tone" data-tone="jade">青玉 jade</button>
                  <button type="button" class="m-btn-secondary ${sbTone === "ink" ? "is-active-tone" : ""}" data-action="ws-statusbar-tone" data-tone="ink">墨蓝 ink</button>
                </div>
                <button type="button" class="m-btn-primary" data-action="ws-statusbar-propose">带去 AI 工坊生成 / 调整状态栏</button>
              </div>
            </details>
          ` : ""}
          <div class="m-card-group">
            ${list.map((r, i) => {
              const rowKey = rxKeyOf(r, i);
              const swiped = state.swipedKey === `ws-rx:${rowKey}`;
              return `
                <div class="qq-swipe-item ${swiped ? "is-swiped" : ""}" data-swipe-key="ws-rx:${esc(rowKey)}" style="--swipe-w: 68px; --swipe-cols: 1;">
                  <div class="qq-swipe-actions"><button type="button" class="qq-swipe-btn qq-swipe-btn--del" data-action="ws-rx-del" data-rx-key="${esc(rowKey)}" data-rx-id="${esc(r.id ?? "")}">删除</button></div>
                  <button type="button" class="m-cell qq-swipe-front" data-action="ws-rx-open" data-rx-key="${esc(rowKey)}" data-rx-id="${esc(r.id ?? "")}">
                    <div class="m-cell-main">
                      <div style="display: flex; align-items: center; gap: 6px;">
                        <span class="m-cell-title">#${i + 1} ${esc(r.name)}</span>
                        <span class="m-tag ${r.enabled ? "m-tag--accent" : ""}">${!r.enabled ? "禁用" : r.markdownOnly ? "仅显示" : "双路"}</span>
                      </div>
                      <span class="m-cell-sub" style="font-family: monospace; font-size: 11px;">/${esc(r.find)}/${esc(r.flags || "g")}</span>
                    </div>
                    <span class="m-cell-right">${SVG.chevron}</span>
                  </button>
                </div>
              `;
            }).join("")}
          </div>
        `;
      }
    } else if (subId === "scripts") {
      const list = card.thScripts || [];
      const editingSc = state.wsActiveScId ? list.find((s) => s.id === state.wsActiveScId) : null;
      if (editingSc) {
        const pct = state.wsComparePct;
        bodyHTML = `
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <button type="button" class="m-pill-btn" data-action="ws-sc-back">← 返回脚本列表</button>
            <div style="display: flex; gap: 6px; align-items: center;">
              <label class="m-check-item"><input type="checkbox" data-sc-check="enabled" ${editingSc.enabled ? "checked" : ""}><span>启用</span></label>
              <button type="button" class="m-pill-btn" style="color: var(--danger);" data-action="ws-sc-del" data-sc-id="${esc(editingSc.id)}">删除</button>
            </div>
          </div>
          <div class="m-field"><label class="m-label">脚本名称</label><input class="m-text-input" data-sc-field="name" value="${esc(editingSc.name)}"></div>
          <div class="m-check-grid">
            <label class="m-check-item"><input type="checkbox" data-sc-check="exportData" ${editingSc.exportData ? "checked" : ""}><span>随卡导出变量</span></label>
            <label class="m-check-item"><input type="checkbox" data-sc-check="exportButtons" ${editingSc.exportButtons ? "checked" : ""}><span>随卡导出快捷按钮</span></label>
          </div>
          <div class="m-field"><label class="m-label">脚本代码 (JavaScript)</label><textarea class="m-textarea" style="min-height: 96px; font-family: monospace;" data-sc-field="code">${esc(editingSc.code)}</textarea></div>
          <div class="m-field"><label class="m-label">脚本绑定变量 (JSON)</label><textarea class="m-textarea" style="min-height: 64px; font-family: monospace;" data-sc-field="dataJson">${esc(editingSc.dataJson)}</textarea></div>
          <div class="m-card-group" style="padding: 11px; display: flex; flex-direction: column; gap: 8px;">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <strong style="font-size: 13px;">快捷按钮（${(editingSc.buttons || []).length}）</strong>
              <button type="button" class="m-pill-btn is-accent" style="min-height: 26px; font-size: 11.5px;" data-action="ws-sc-btn-add" data-sc-id="${esc(editingSc.id)}">+ 添加按钮</button>
            </div>
            ${(editingSc.buttons || []).map((b, bi) => `
              <div style="display: flex; gap: 6px; align-items: center;">
                <input type="checkbox" ${b.visible ? "checked" : ""} data-action="ws-sc-btn-toggle" data-sc-id="${esc(editingSc.id)}" data-bi="${bi}">
                <input class="m-text-input" style="padding: 6px 8px; font-size: 12.5px;" data-sc-btn-name="${bi}" value="${esc(b.name)}">
                <button type="button" class="m-icon-btn" style="width: 28px; height: 28px;" data-action="ws-sc-btn-del" data-sc-id="${esc(editingSc.id)}" data-bi="${bi}">${SVG.close}</button>
              </div>
            `).join("")}
          </div>
        `;
      } else {
        topRightHTML = `<button type="button" class="m-icon-btn" data-action="ws-sc-add" aria-label="新建脚本" title="新建脚本">${SVG.plus}</button>`;
        bodyHTML = `
          <div class="m-card-group">
            ${list.map((sc, i) => {
              const swiped = state.swipedKey === `ws-sc:${sc.id}`;
              return `
                <div class="qq-swipe-item ${swiped ? "is-swiped" : ""}" data-swipe-key="ws-sc:${esc(sc.id)}" style="--swipe-w: 68px; --swipe-cols: 1;">
                  <div class="qq-swipe-actions"><button type="button" class="qq-swipe-btn qq-swipe-btn--del" data-action="ws-sc-del" data-sc-id="${esc(sc.id)}">删除</button></div>
                  <button type="button" class="m-cell qq-swipe-front" data-action="ws-sc-open" data-sc-id="${esc(sc.id)}">
                    <div class="m-cell-main">
                      <div style="display: flex; align-items: center; gap: 6px;">
                        <span class="m-cell-title">#${i + 1} ${esc(sc.name)}</span>
                        <span class="m-tag ${sc.enabled ? "m-tag--moss" : ""}">${sc.enabled ? "启用" : "停用"}</span>
                      </div>
                      <span class="m-cell-sub">快捷按钮 ${(sc.buttons || []).length} 个 · ${esc(sc.desc)}</span>
                    </div>
                    <span class="m-cell-right">${SVG.chevron}</span>
                  </button>
                </div>
              `;
            }).join("")}
          </div>
        `;
      }
    } else if (subId === "vars") {
      topRightHTML += `<button type="button" class="m-icon-btn" data-action="ws-var-add" aria-label="新增变量" title="新增变量">${SVG.plus}</button>`;
      const entries = Object.entries(card.variables || {});
      const isAtCard = card.systemId === "agent-tavern" || card.runtimeId === "agent-tavern";
      const atSchemaEntries = isAtCard ? extractAtStateSchemaEntries(card) : [];
      const rawAtCard = isAtCard ? (state.host?.workshop?.[card.id]?.card || card) : null;
      const atLinkage = isAtCard ? auditAtStateSchemaLinkage(rawAtCard, { worldbook: card.worldbook, regexes: card.regexes }) : null;
      const linkageByKey = new Map((atLinkage?.items || []).map((item) => [item.key, item]));
      bodyHTML = `
        <div class="m-cell-sub" data-ws-vars-source-note style="margin-bottom: 8px; line-height: 1.5;">本页分别列出「正式工作稿可编辑初值」「AT 原生状态声明（只读查看）」与「旧卡/脚本初始变量」三类来源，互不混算，也不读取已有存档的当前现值。</div>
        ${ctx.cardStateHtml || ""}
        ${atSchemaEntries.length ? `
          <div class="m-card-group" data-at-state-schema-panel style="padding: 12px; display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px;">
            <strong style="font-size: 13.5px;">AT 原生状态变量（${atSchemaEntries.length} 项）</strong>
            <span class="m-cell-sub">来自作品 stateSchema 声明（只读查看，避免漏看原有经营或数值规则）。</span>
            ${atSchemaEntries.map((item) => {
              const link = linkageByKey.get(item.key);
              const panelTagMap = {
                "field+template": `<span class="m-tag m-tag--accent">HUD 字段+模板绑定</span>`,
                template: `<span class="m-tag m-tag--accent">HUD 模板绑定</span>`,
                "declared-field": `<span class="m-tag m-tag--accent">HUD 声明字段</span>`,
                "default-table": `<span class="m-tag m-tag--accent">HUD 默认表包含</span>`,
                "literal-only": `<span class="m-tag" data-at-var-panel-gap="${esc(item.key)}">仅字面提及(未绑定取值)</span>`,
                missing: `<span class="m-tag" data-at-var-panel-gap="${esc(item.key)}">HUD 未绑定展示</span>`
              };
              const panelTag = link?.panelBindingKind ? (panelTagMap[link.panelBindingKind] || "") : "";
              const refParts = [];
              if (link?.worldbookHits > 0) refParts.push(`世界书命中 ${link.worldbookHits} 条`);
              if (link?.ruleMentioned) refParts.push("核心规则提及");
              const wbTag = link?.worldbookStatus === "missing"
                ? `<span class="m-tag" data-at-var-wb-gap="${esc(item.key)}">世界书/规则未检出引用</span>`
                : refParts.length
                  ? `<span class="m-cell-sub">静态检出：${refParts.join(" · ")}</span>`
                  : "";
              return `
              <div class="m-cell" style="padding: 6px 0; gap: 6px; flex-wrap: wrap;">
                <code style="font-weight: 600; font-size: 12.5px;">${esc(item.key)}</code>
                <span class="m-tag">${esc(item.type)}</span>
                <span class="m-cell-sub">初值：${esc(item.initialDisplay || "—")}</span>
                ${item.min !== null || item.max !== null ? `<span class="m-cell-sub">范围：${item.min ?? "−∞"} ~ ${item.max ?? "+∞"}</span>` : ""}
                ${panelTag}
                ${wbTag}
                ${item.description ? `<span class="m-cell-sub">${esc(item.description)}</span>` : ""}
              </div>`;
            }).join("")}
            ${atLinkage && (atLinkage.panelGapKeys.length || atLinkage.worldbookGapKeys.length) ? `
              <div data-at-state-linkage-summary role="status" style="font-size: 12px; color: var(--text-secondary); padding-top: 6px; border-top: 1px solid var(--hairline); line-height: 1.5;">
                ${atLinkage.panelGapKeys.length ? `<div>静态声明核对：${esc(atLinkage.panelGapKeys.join("、"))} 未在 ui.hud.fields 或 ui.hud.html 模板占位中绑定取值。</div>` : ""}
                ${atLinkage.worldbookGapKeys.length ? `<div>静态引用核对：${esc(atLinkage.worldbookGapKeys.join("、"))} 在启用世界书与核心规则中未检出引用（不代表运行时是否触发）。</div>` : ""}
              </div>
            ` : ""}
          </div>
        ` : ""}
        <div class="m-group-title">${card.wsExt?.variableSource && card.wsExt.variableSource !== "helper" ? "作品初始变量" : "角色脚本初始变量"}</div>
        <div class="m-cell-sub">写入草稿，采用后由作品读取，不改已有存档。填 12 表示数字，填 "12" 表示文字。</div>
        <div class="m-card-group">
          ${entries.map(([k, v]) => `
            <div class="m-cell" style="gap: 8px;">
              <div class="m-cell-main" style="gap: 4px;">
                <span class="m-cell-title" style="font-size: 13px;">${esc(k)}</span>
                <input class="m-text-input" style="padding: 5px 8px; font-size: 12.5px;" data-ws-var-val="${esc(k)}" value="${esc(v)}">
              </div>
              <button type="button" class="m-line-icon-btn m-line-icon-btn--danger" data-action="ws-var-del" data-vk="${esc(k)}" aria-label="删除变量">${SVG.trash}</button>
            </div>
          `).join("")}
        </div>
      `;
    } else if (subId === "health") {
      const wbs = Array.isArray(card.worldbook) ? card.worldbook : [];
      const enabledWbs = wbs.filter((w) => w.enabled !== false);
      const constWbs = enabledWbs.filter((w) => w.strategy === "constant" || w.constant === true);
      const constChars = constWbs.reduce((n, w) => n + String(w.content || "").length, 0);
      const titleCounts = {};
      const keyCounts = {};
      const singleKeys = [];
      const deadEntries = [];
      wbs.forEach((w) => {
        const t = String(w.title || w.comment || "").trim();
        if (t) titleCounts[t] = (titleCounts[t] || 0) + 1;
        const isConst = w.strategy === "constant" || w.constant === true;
        const ks = (Array.isArray(w.keys) ? w.keys : String(w.keys || "").split(/[,，\n]/)).map((k) => String(k || "").trim()).filter(Boolean);
        if (w.enabled !== false && !isConst && ks.length === 0) deadEntries.push(t || w.id);
        if (!isConst) {
          [...new Set(ks)].forEach((k) => {
            keyCounts[k] = (keyCounts[k] || 0) + 1;
            if (!/^\/.*\/[gimsuy]*$/.test(k) && Array.from(k).length === 1) singleKeys.push({ key: k, title: t || w.id });
          });
        }
      });
      const warnings = [];
      if (constWbs.length > 15 || constChars > 12000) warnings.push({ code: "CONSTANT_HEAVY", level: "warn", text: `启用常驻 ${constWbs.length} 条（${constChars} 字），超出建议上限（15 条 / 12,000 字）` });
      Object.entries(titleCounts).filter(([, c]) => c > 1).forEach(([t, c]) => warnings.push({ code: "DUP_TITLE", level: "warn", text: `重复世界书标题「${t}」（${c} 次）` }));
      Object.entries(keyCounts).filter(([, c]) => c >= 6).forEach(([k, c]) => warnings.push({ code: "FLOODED_KEY", level: "warn", text: `泛滥主触发词「${k}」命中 ${c} 条条目` }));
      if (singleKeys.length) warnings.push({ code: "SINGLE_CHAR_KEY", level: "warn", text: `发现 ${singleKeys.length} 处单字符触发词（如「${singleKeys[0].key}」于《${singleKeys[0].title}》）` });
      if (deadEntries.length) warnings.push({ code: "DEAD_ENTRY", level: "warn", text: `发现 ${deadEntries.length} 条非常驻且无触发词条目（如《${deadEntries[0]}》）` });
      const mvuInit = wbs.filter((w) => /\[initvar\]/i.test(String(w.title || w.comment || ""))).length;
      const mvuUpd = wbs.filter((w) => /\[mvu_update\]|UpdateVariable/i.test(`${w.title || w.comment || ""}\n${w.content || ""}`)).length;
      if (mvuInit > 0 && mvuUpd === 0) warnings.push({ code: "MVU_CHECK", level: "error", text: "检测到 [initvar] 但缺少 [mvu_update] / <UpdateVariable> 更新规则" });
      if (card.systemId === "agent-tavern" || card.runtimeId === "agent-tavern") {
        const atLinkage = auditAtStateSchemaLinkage(state.host?.workshop?.[card.id]?.card || card, {
          worldbook: card.worldbook,
          regexes: card.regexes
        });
        warnings.push(...atLinkage.warnings);
      }
      bodyHTML = `
        <div class="m-grid-2">
          <div class="m-stat-box"><span class="m-stat-val">${wbs.length} 条</span><span class="m-stat-lbl">世界书（启用 ${enabledWbs.length}）</span></div>
          <div class="m-stat-box"><span class="m-stat-val">${constWbs.length} 条 · ${constChars} 字</span><span class="m-stat-lbl">启用常驻（≤15 条 / 1.2万字）</span></div>
          <div class="m-stat-box"><span class="m-stat-val">${mvuInit} / ${mvuUpd}</span><span class="m-stat-lbl">MVU 初始化 / 更新</span></div>
          <div class="m-stat-box"><span class="m-stat-val" style="color: ${warnings.length ? "var(--danger)" : "var(--accent)"};">${warnings.length} 项</span><span class="m-stat-lbl">静态隐患</span></div>
        </div>
        <button type="button" class="m-btn-primary" style="width: 100%;" data-action="ws-health-send-to-ai">${state.host ? '带体检结果去工作区' : '把体检结果发给工坊 Agent 批量收拢'}</button>
        ${warnings.length ? `
          <div class="m-card-group">
            ${warnings.map((w) => `
              <div class="m-cell" style="align-items: flex-start;">
                <div class="m-cell-main">
                  <div style="display: flex; gap: 6px; align-items: center;">
                    <span class="m-tag ${w.level === "error" ? "" : "m-tag--accent"}">${w.level === "error" ? "错误" : "告警"} · ${esc(w.code)}</span>
                  </div>
                  <span class="m-cell-sub" style="color: var(--text-primary); margin-top: 3px;">${esc(w.text)}</span>
                </div>
              </div>
            `).join("")}
          </div>
        ` : `
          <div class="m-card-group" style="padding: 12px; font-size: 13px; color: var(--text-secondary); line-height: 1.55;">
            检查通过：没有发现常驻字数超标、重复标题、异常触发词或状态变量断链。
          </div>
        `}
      `;
    } else {
      const wsMetaRev = state.host?.workshop?.[card.id]?.revision;
      const msRev = Number.isInteger(wsMetaRev) ? wsMetaRev : (state.wsMilestoneRevisionByCard?.[card.id] ?? 0);
      const msCanSaveNow = msRev > 0;
      const msDisabledAttr = msCanSaveNow ? "" : 'disabled title="当前尚未产生草稿改动，请先修改并保存草稿后再打持久里程碑"';
      topRightHTML = `<button type="button" class="m-icon-btn" data-action="ws-snapshot-create" aria-label="新建快照" title="${msCanSaveNow ? "新建快照" : "当前尚未产生草稿改动，请先修改并保存草稿后再打持久里程碑"}" ${msCanSaveNow ? "" : "disabled"}>${SVG.plus}</button>`;
      const msList = (state.wsMilestonesByCard && state.wsMilestonesByCard[card.id]) || [];
      const isCurrentContinuable = (ms) => ms?.current === true && Boolean(ms?.resumeCursor);
      const hasCurrentContinuable = msList.some(isCurrentContinuable);
      const pendRb = state.wsPendingRollbackByCard && state.wsPendingRollbackByCard[card.id];
      const msAgent = state.host?.agents?.[card.id];
      const msSource = msAgent?.milestoneList;
      const msCurrent = msSource?.sessionId && msSource.sessionId === msAgent.sessionId && msSource.revision === msRev;
      const parts = msCurrent && card.runtimeId === 'sillytavern' && !card.projectId && !card.draftOnly
        ? msSource.rollbackParts : [];
      const origin = `data-ms-card="${esc(card.id)}" data-ms-session="${esc(msAgent?.sessionId || '')}" data-ms-revision="${msRev}"`;
      const confirmable = msCurrent && pendRb?.verified && !pendRb.unknown && pendRb.sessionId === msAgent.sessionId
        && pendRb.revision === msRev && (!pendRb.part || parts.includes(pendRb.part));
      const rollbackHint = pendRb?.unknown ? '恢复结果未明，请核对工作稿和最近一次修改，不要重复提交。'
        : !confirmable ? '无法核对原申请，请先取消，再重新选择要恢复的版本。'
        : pendRb.part === 'worldbook' ? '只恢复该里程碑中的世界书，其他内容保持不变。'
        : pendRb.part === 'greetings' ? '只恢复该里程碑中的开场白、备选开场白及其原标题。原来未设标题的，按恢复后的正文显示。其他内容保持不变。'
        : '确认后将整份草稿恢复到该里程碑版本。';
      const stageLabels = { core: "核心设定", worldbook: "世界书", "ui-regex": "界面与正则", polish: "润色定稿", custom: "自定义" };
      bodyHTML = `
        <div style="display: flex; align-items: center; justify-content: space-between;">
          <span class="m-group-title" style="padding: 0;">草稿里程碑与回滚</span>
          <span class="m-tag m-tag--accent" data-ws-ms-draft-rev="${msRev}" style="flex: none; white-space: nowrap;">当前草稿 · 第 ${msRev} 版 (r${msRev})</span>
        </div>
        <div class="m-card-group" style="padding: 10px; display: flex; flex-direction: column; gap: 8px;">
          <input id="m-ws-ms-label" class="m-text-input" placeholder="输入里程碑标签（如：世界书初稿完成）">
          <div class="m-grid-2">
            <select id="m-ws-ms-stage" class="m-select">
              <option value="core">核心设定 (core)</option>
              <option value="worldbook">世界书 (worldbook)</option>
              <option value="ui-regex">界面与正则 (ui-regex)</option>
              <option value="polish">润色定稿 (polish)</option>
              <option value="custom">自定义 (custom)</option>
            </select>
            <button type="button" class="m-btn-primary" style="min-height: 36px; font-size: 12.5px;" data-action="ws-ms-save" ${msDisabledAttr}>+ 打里程碑</button>
          </div>
          ${msCanSaveNow ? "" : `<span data-ws-ms-empty-hint style="font-size: 11.5px; color: var(--text-muted); line-height: 1.45;">当前尚未产生草稿改动（r0）；请先在编辑器修改并保存任意内容后再打持久里程碑。</span>`}
          ${msList.length && !hasCurrentContinuable ? `<span data-ws-ms-cursor-unverified style="font-size: 11.5px; color: var(--text-muted); line-height: 1.45;">当前进度无法确认或未保存续作游标；历史里程碑与回滚确认仍可正常使用。</span>` : ""}
          ${pendRb ? `
            <div style="padding: 10px; border-radius: 10px; background: color-mix(in srgb, var(--danger) 8%, var(--bg-surface)); border: 1px solid color-mix(in srgb, var(--danger) 38%, transparent); display: flex; flex-direction: column; gap: 7px;">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                <strong style="font-size: 12.5px; color: var(--danger); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">待审批回滚 · ${esc(pendRb.label)}</strong>
                <span class="m-tag" style="flex: none; white-space: nowrap;">二次确认</span>
              </div>
              <span style="font-size: 12px; color: var(--text-secondary); line-height: 1.5;">${rollbackHint}</span>
              <div class="m-grid-2">
                ${pendRb.unknown ? '<button type="button" class="m-btn-secondary" data-action="ws-refresh-draft">重新核对工作稿</button>' : `<button type="button" class="m-btn-secondary" style="min-height: 32px; font-size: 12px;" data-action="ws-ms-cancel-rollback" ${origin} data-ms-proposal="${esc(pendRb.proposalId || '')}">取消回滚</button>`}
                <button type="button" class="m-btn-primary" style="min-height: 32px; font-size: 12px; background: var(--danger);" data-action="ws-ms-confirm-rollback" ${origin} data-ms-proposal="${esc(pendRb.proposalId || '')}" ${confirmable ? '' : 'disabled'}>确认回滚</button>
              </div>
            </div>
          ` : ""}
        </div>
        <div class="m-card-group">
          ${msList.length ? msList.map((ms) => {
            const msIsCurrent = ms?.current === true;
            const msContinuable = isCurrentContinuable(ms);
            return `
            <div class="m-cell" data-ws-ms-item="${esc(ms.milestoneId)}" ${msIsCurrent ? `data-ws-ms-is-current="true"` : ""} style="flex-direction: column; align-items: stretch; gap: 6px;">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                <strong style="font-size: 13px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${esc(ms.label)}</strong>
                <div style="display: flex; gap: 4px; flex: none; align-items: center;">
                  ${msContinuable ? `<span class="m-tag m-tag--accent" data-ws-ms-current style="flex: none; white-space: nowrap;">当前进度</span>` : ""}
                  <span class="m-tag" style="flex: none; white-space: nowrap;">${esc(stageLabels[ms.stage] || ms.stage)}</span>
                </div>
              </div>
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 11.5px; color: var(--text-muted);">
                <span data-ws-ms-source-rev="${esc(ms.sourceRevision)}">${esc(ms.createdAt)} · 世界书 ${ms.wbCount} 条 · 保存前 r${esc(ms.sourceRevision)}</span>
                <button type="button" class="msg-act-pill" style="flex: none; white-space: nowrap;" data-action="ws-restore-version" data-snap-id="${esc(ms.milestoneId)}" data-part="all" ${origin} ${pendRb ? 'disabled' : ''}>整卡回滚</button>
              </div>
              ${parts.length ? `<div style="display: flex; gap: 6px; flex-wrap: wrap;">
                ${parts.includes('worldbook') ? `<button type="button" class="msg-act-pill" data-action="ws-restore-version" data-snap-id="${esc(ms.milestoneId)}" data-part="worldbook" ${origin} ${pendRb ? 'disabled' : ''}>只恢复世界书</button>` : ''}
                ${parts.includes('greetings') ? `<button type="button" class="msg-act-pill" data-action="ws-restore-version" data-snap-id="${esc(ms.milestoneId)}" data-part="greetings" ${origin} ${pendRb ? 'disabled' : ''}>只恢复开场白</button>` : ''}
              </div>` : ''}
              ${msContinuable
                ? `<span data-ws-ms-cursor="current" style="font-size: 11px; color: var(--accent);">当前进度已记录，可继续制作</span>`
                : (msIsCurrent ? `<span data-ws-ms-cursor="unavailable" style="font-size: 11px; color: var(--text-muted);">当前里程碑未记录可续制作进度</span>` : "")}
            </div>
          `;
          }).join("") : `<div class="m-cell"><span class="m-cell-sub">暂无已保存里程碑</span></div>`}
        </div>
      `;
    }

    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回">${SVG.back}</button></div>
        <div class="m-topbar-center">
          <button type="button" class="m-topbar-title-btn" data-action="open-ws-sub-dropdown" aria-expanded="${String(state.topDropdown === "ws-sub")}">
            <span>${titleMap[subId] || "编辑"}</span><span style="font-size: 12px; color: var(--text-muted);">${state.topDropdown === "ws-sub" ? "▴" : "▾"}</span>
          </button>
          <span class="m-topbar-sub">${esc(card.title)}</span>
        </div>
        <div class="m-topbar-right">${topRightHTML}</div>
      </header>
      <div class="m-scroll"><div class="m-pad">${bodyHTML}</div></div>
      ${renderWorkshopMobileAiBar(ctx, card, titleMap[subId] || "当前区", modelInfo, permMap[state.wsPermMode])}
    `;
  }

  function renderWorkshopAgentPage(ctx) {
    const { state, SVG, esc, getCard, getActiveModelInfo, getActiveWsSession } = ctx;
    const card = getCard(state.wsCardId);
    const session = getActiveWsSession(card.id);
    const msgs = (session && session.messages) || [];
    const modelInfo = getActiveModelInfo("ws");
    const permMap = { ask_all: "每次询问", ask_major: "重大询问", auto: "全部自动" };
    const activeBackendSid = state.host?.agents?.[card.id]?.sessionId || "";
    const isRegularEditChat = Boolean(
      !card.projectId && !card.draftOnly && !card.autoDraftRunning
      && (card.runtimeId === "sillytavern" || card.runtimeId === "agent-tavern" || card.systemId === "sillytavern" || card.systemId === "agent-tavern")
      && session
    );
    const editChatRt = card.runtimeId || card.systemId || "";
    const editChatScopeKey = isRegularEditChat && session?.persisted === true
      ? editChatInteractionScopeKey({ runtimeId: editChatRt, workId: card.workId || card.id, chatId: session.chatId || session.id })
      : "";
    const rawInts = (state.wsInteractionsByCard && state.wsInteractionsByCard[card.id]) || [];
    const ints = isRegularEditChat
      ? (editChatScopeKey ? ((state.wsEditChatInteractionsByScope && state.wsEditChatInteractionsByScope[editChatScopeKey]) || []) : [])
      : (activeBackendSid ? rawInts.filter((x) => !x.sessionId || x.sessionId === activeBackendSid) : rawInts);
    const pendingCnt = ints.filter((x) => x.status === "pending").length;
    const runKey = state.host?.resolveWsRunKey
      ? state.host.resolveWsRunKey(card.id, session?.id || "default")
      : `${card.id}:${session?.id || "default"}`;
    const runEntry = state.host?.workshopRuns ? state.host.workshopRuns.get(runKey) : null;
    const reviewCopy = (!runEntry && state.host?.workshopRuns?.getReviewCopy) ? state.host.workshopRuns.getReviewCopy(runKey) : null;
    const runRecoveryEnabled = Boolean(state.host?.runRecoveryEnabled?.());
    const canReviewCopy = Boolean(state.host?.canReviewCopy?.());
    const canRecoverEditReview = Boolean(state.host?.canRecoverEditReview?.());
    const activeSessionId = state.host?.getActiveWorkshopSessionId?.(card.id) || "";
    const hs = (activeSessionId && state.wsHarnessBySession && state.wsHarnessBySession[activeSessionId]) || null;
    const unresolvedReqIds = Array.isArray(hs?.unresolvedRequestIds) ? hs.unresolvedRequestIds : [];
    const unresolvedChecks = hs?.unresolvedChecks && typeof hs.unresolvedChecks === "object" ? hs.unresolvedChecks : {};
    const tm = hs && hs.tokenMeter;
    const todoItems = (hs && hs.todo && hs.todo.items) || [];
    const deliverables = (hs && hs.deliverables) || [];
    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回卡片工坊">${SVG.back}</button></div>
        <div class="m-topbar-center is-true-center">
          <h1 class="m-topbar-title">${esc(session ? session.title : "工作区")}</h1>
          <span class="m-topbar-sub">${esc(card.title)} · 工作区</span>
        </div>
        <div class="m-topbar-right" style="display: flex; gap: 4px; align-items: center;">
          ${canReviewCopy ? `<button type="button" class="m-pill-btn" style="min-height: 28px; padding: 0 8px; font-size: 11.5px; white-space: nowrap;" data-action="ws-read-review-copy" data-session-key="${esc(runKey)}">保护稿</button>` : ""}
          <button type="button" class="m-pill-btn ${state.wsHudOpen ? "is-accent" : ""}" style="min-height: 28px; padding: 0 9px; font-size: 11.5px; white-space: nowrap;" data-action="ws-toggle-hud">HUD${pendingCnt ? `·${pendingCnt}` : ""}</button>
          <button type="button" class="m-icon-btn" data-action="open-session-history" data-scope="ws" aria-label="历史对话" title="历史对话">${SVG.history}</button>
        </div>
      </header>
      <div class="m-scroll">
        ${state.wsHudOpen ? `
          <div class="m-pad" style="padding-bottom: 0;">
            <div class="m-card-group" style="padding: 11px; display: flex; flex-direction: column; gap: 8px; border-color: color-mix(in srgb, var(--accent) 30%, var(--border-subtle));">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                <strong style="font-size: 12.5px;">会话状态 HUD</strong>
                <div style="display: flex; gap: 5px; align-items: center;">
                  ${pendingCnt ? `<span class="m-tag m-tag--accent" style="flex: none; white-space: nowrap;">待答 ${pendingCnt}</span>` : ""}
                  <button type="button" class="msg-act-pill" data-action="ws-refresh-hud" ${hs?.loading ? "disabled" : ""}>${hs?.loading ? "刷新中…" : "刷新状态"}</button>
                  <button type="button" class="msg-act-pill" data-action="ws-toggle-hud">收起</button>
                </div>
              </div>
              ${hs?.error ? `<div style="font-size:11.5px;color:var(--danger,#e05d5d);">${esc(hs.error)}</div>` : ""}
              ${unresolvedReqIds.length ? `
                <div data-ws-hud-unresolved-runs style="padding:8px 10px;border-radius:8px;border:1px solid color-mix(in srgb,var(--danger,#e05d5d) 35%,var(--border-subtle));background:var(--bg-surface);display:flex;flex-direction:column;gap:6px;">
                  <strong style="font-size:12px;">当前宿主会话未决父请求</strong>
                  <span style="font-size:11px;color:var(--text-muted);">以下记录属于当前宿主会话，不归属最新聊天，也不跨同作品多聊代挂。</span>
                  ${unresolvedReqIds.map((reqId) => {
                    const chk = unresolvedChecks[reqId];
                    const subIds = Array.isArray(chk?.unresolvedSubagentIds) ? chk.unresolvedSubagentIds : [];
                    return `
                      <div style="display:flex;flex-direction:column;gap:3px;padding-top:4px;border-top:1px solid var(--border-subtle);">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                          <code style="font-size:11px;">${esc(reqId)}</code>
                          <button type="button" class="msg-act-pill" data-action="ws-check-harness-unresolved" data-session-id="${esc(activeSessionId)}" data-request-id="${esc(reqId)}">核对此请求</button>
                        </div>
                        ${chk ? `<span style="font-size:11px;color:var(--text-secondary);">状态：${esc(chk.phase || "unknown")}${subIds.length ? ` · 未决子号：${esc(subIds.join("、"))}` : ""}${chk.errorMessage ? ` · ${esc(chk.errorMessage)}` : ""}</span>` : ""}
                      </div>
                    `;
                  }).join("")}
                </div>
              ` : ""}
              <div class="m-grid-2">
                <div class="m-stat-box">
                  <span class="m-stat-val">${tm ? (tm.cacheReported === false || tm.cacheHitRatio === null ? "未报告" : `${Math.round((tm.cacheHitRatio || 0) * 100)}%`) : "--"}</span>
                  <span class="m-stat-lbl">真实缓存命中 · ${tm ? `${tm.turnCount} 轮` : "待运行"}</span>
                </div>
                <div class="m-stat-box">
                  <span class="m-stat-val">${todoItems.filter((x) => x.status === "done" || x.status === "completed").length} / ${todoItems.length}</span>
                  <span class="m-stat-lbl">Todo 进度 · ${hs && hs.plan ? esc(hs.plan.status) : "常规"}</span>
                </div>
              </div>
              ${hs && hs.goal ? `
                <div style="padding: 8px 10px; border-radius: 8px; background: var(--bg-surface); font-size: 12px; display: flex; flex-direction: column; gap: 4px;">
                  <strong>总目标：${esc(hs.goal.title)}</strong>
                  <div style="display: flex; gap: 5px; flex-wrap: wrap;">${(hs.goal.criteria || []).map((c) => `<span class="m-tag">${esc(c)}</span>`).join("")}</div>
                </div>
              ` : ""}
              ${todoItems.length ? `
                <div style="display: flex; flex-direction: column; gap: 4px;">
                  ${todoItems.map((it) => `
                    <div style="display: flex; align-items: center; gap: 6px; font-size: 12px;">
                      <span class="m-tag ${it.status === "in_progress" ? "m-tag--accent" : ""}" style="flex: none; white-space: nowrap;">${it.status === "done" || it.status === "completed" ? "已完成" : it.status === "in_progress" ? "进行中" : "待办"}</span>
                      <span style="min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${esc(it.title)}</span>
                    </div>
                  `).join("")}
                </div>
              ` : ""}
              ${deliverables.length ? `
                <div style="display: flex; gap: 5px; flex-wrap: wrap; align-items: center;">
                  <span style="font-size: 11px; color: var(--text-muted);">交付：</span>
                  ${deliverables.flatMap((d) => (d.files || []).map((f) => `<span class="m-tag m-tag--moss">${esc(f.label || f.path)}</span>`)).join("")}
                </div>
              ` : ""}
            </div>
          </div>
        ` : ""}
        ${msgs.length === 0 && ints.length === 0 ? `
          <div class="m-ftue-empty-welcome">
            <strong>和工坊助手一起打磨《${esc(card.title)}》</strong>
            <span>用大白话告诉助手想改哪里，改动会先给你预览确认：</span>
            <div class="m-ftue-starter-chips">
              <button type="button" class="m-ftue-starter-chip" data-action="ws-use-starter" data-prompt="先帮我体检这张卡的人设、开场白和世界书，指出 3 个最值得优化的地方。">帮我体检这张卡</button>
              <button type="button" class="m-ftue-starter-chip" data-action="ws-use-starter" data-prompt="帮我重写一段更有画面感和代入感的开场白，给玩家清晰的开局切入点。">润色开场白</button>
              <button type="button" class="m-ftue-starter-chip" data-action="ws-use-starter" data-prompt="根据当前主线设定，帮我补充 3 条关键场景或配角的世界书条目，并设好触发词。">补充世界书条目</button>
            </div>
          </div>
        ` : `
          <div class="m-pad">
            ${msgs.map((m) => `
              <div class="m-card-group" style="padding: 12px; ${m.role === "user" ? "background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 30%, transparent);" : ""}">
                <div style="font-size: 11.5px; color: var(--text-muted); margin-bottom: 4px;">${m.role === "user" ? "你" : "工坊协作 Agent"}</div>
                ${(m.refs && m.refs.length) || (m.attachments && m.attachments.length) ? `
                  <div style="display: flex; gap: 5px; flex-wrap: wrap; margin-bottom: 6px;">
                    ${(m.refs || []).map((r) => `<span class="m-tag m-tag--accent">关联：${esc(r)}</span>`).join("")}
                    ${(m.attachments || []).map((a) => `<span class="m-tag">附件：${esc(a)}</span>`).join("")}
                  </div>
                ` : ""}
                <div class="m-md-bubble" style="font-size: 13.5px; line-height: 1.6;">${m.role === "user" ? esc(m.text) : renderMobileMarkdown(m.text)}</div>
                ${m.role === "assistant" ? renderWorkshopSearchReceiptsHTML(m.searches, m.scopeRejections, { esc, mobile: true }) : ""}
                ${m.diff && m.diff.kind === "blueprint" && m.diff.blueprint ? (() => {
                  const bp = m.diff.blueprint;
                  const steps = Array.isArray(bp.checklist) ? bp.checklist : [];
                  const stLbl = m.diff.status === "applied" ? "已批准" : m.diff.status === "rejected" ? "已退回" : "待批准";
                  return `
                    <div class="m-diff-card" style="border-color: color-mix(in srgb, var(--accent) 45%, var(--border-subtle));">
                      <button type="button" class="m-diff-head" data-action="ws-diff-toggle-open" data-msg-id="${esc(m.id)}">
                        <span style="min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">Plan Mode · ${esc(bp.title || "制卡蓝图")}</span>
                        <span class="m-tag ${m.diff.status === "applied" ? "m-tag--moss" : "m-tag--accent"}" style="flex: none; white-space: nowrap;">${stLbl}</span>
                      </button>
                      ${m.diff.open !== false ? `
                        <div class="m-diff-body">
                          <div class="m-md-bubble" style="font-size: 12.5px; line-height: 1.55; padding: 8px 10px; border-radius: 8px; background: var(--bg-surface);">${renderMobileMarkdown(bp.blueprint || "")}</div>
                          ${steps.map((s, si) => `<div style="font-size: 12px; padding: 5px 8px; border-radius: 7px; background: var(--bg-surface);"><span class="m-tag" style="margin-right: 6px;">#${si + 1}</span>${esc(s)}</div>`).join("")}
                          <div class="m-diff-foot">
                            ${m.diff.status === "applied"
                              ? `<span style="font-size: 12px; color: var(--text-muted);">蓝图已批准，Agent 可按清单分批写入世界书与设定。</span>`
                              : `
                                <input id="m-diff-fb-${esc(m.id)}" class="m-text-input" style="padding: 7px 10px; font-size: 12.5px;" placeholder="对蓝图有意见？填一句退回重拟……">
                                <div class="m-grid-2">
                                  <button type="button" class="m-btn-secondary" style="min-height: 34px; font-size: 12.5px;" data-action="ws-diff-revise" data-msg-id="${esc(m.id)}">退回修改蓝图</button>
                                  <button type="button" class="m-btn-primary" style="min-height: 34px; font-size: 12.5px;" data-action="ws-apply-diff" data-msg-id="${esc(m.id)}">批准蓝图开干</button>
                                </div>
                              `}
                          </div>
                        </div>
                      ` : ""}
                    </div>
                  `;
                })() : m.diff ? (() => {
                  const df = m.diff;
                  const items = Array.isArray(df.items) && df.items.length
                    ? df.items
                    : [{ id: "it-0", field: df.field || "设定更新", before: df.before || "原设定文本", after: df.after || "润色后的设定文本", checked: true }];
                  const checkedN = items.filter((it) => it.checked !== false).length;
                  const stLbl = df.status === "applied" ? "已采纳" : df.status === "reverted" ? "已撤销" : df.status === "rejected" ? "已打回" : `待审核 · ${checkedN}/${items.length}`;
                  const stCls = df.status === "applied" ? "m-tag--moss" : df.status === "pending" ? "m-tag--accent" : "";
                  const isOpen = df.open !== false;
                  return `
                    <div class="m-diff-card">
                      <button type="button" class="m-diff-head" data-action="ws-diff-toggle-open" data-msg-id="${esc(m.id)}" aria-expanded="${String(isOpen)}">
                        <span style="min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${esc(df.title || "AI 改卡提案")}</span>
                        <span style="display: inline-flex; align-items: center; gap: 5px; flex: none;">
                          <span class="m-tag ${stCls}">${stLbl}</span>
                          <span style="font-size: 11px; color: var(--text-muted);">${isOpen ? "▴" : "▾"}</span>
                        </span>
                      </button>
                      ${isOpen ? `
                        <div class="m-diff-body">
                          ${items.map((it) => `
                            <label class="m-diff-item">
                              <input type="checkbox" ${it.checked !== false ? "checked" : ""} ${df.status === "applied" ? "disabled" : ""} data-action="ws-diff-toggle-item" data-msg-id="${esc(m.id)}" data-item-id="${esc(it.id)}">
                              <div class="m-diff-item-main">
                                <strong style="font-size: 12px; color: var(--text-primary);">${esc(it.field)}</strong>
                                ${it.before ? `<div class="m-diff-line is-del">- ${esc(it.before)}</div>` : ""}
                                ${it.after ? `<div class="m-diff-line is-add">+ ${esc(it.after)}</div>` : ""}
                              </div>
                            </label>
                          `).join("")}
                          <div class="m-diff-foot">
                            ${df.status === "applied" ? `
                              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                                <span style="font-size: 11.5px; color: var(--text-muted);">已写入当前角色卡</span>
                                <button type="button" class="m-pill-btn" style="min-height: 28px; font-size: 11.5px;" data-action="ws-diff-revert" data-msg-id="${esc(m.id)}">撤销本次写入</button>
                              </div>
                            ` : `
                              <input id="m-diff-fb-${esc(m.id)}" class="m-text-input" style="padding: 7px 10px; font-size: 12.5px;" placeholder="不满意可填一句修改意见打回重改……">
                              <div class="m-grid-2">
                                <button type="button" class="m-btn-secondary" style="min-height: 34px; font-size: 12.5px;" data-action="ws-diff-revise" data-msg-id="${esc(m.id)}">打回重改</button>
                                <button type="button" class="m-btn-primary" style="min-height: 34px; font-size: 12.5px;" data-action="ws-apply-diff" data-msg-id="${esc(m.id)}" ${checkedN === 0 ? "disabled" : ""}>采纳所选 (${checkedN})</button>
                              </div>
                            `}
                          </div>
                        </div>
                      ` : ""}
                    </div>
                  `;
                })() : ""}
              </div>
            `).join("")}
            ${ints.map((it) => {
              const isPending = it.status === "pending";
              const draft = (state.wsInteractionDrafts && state.wsInteractionDrafts[it.interactionId]) || {};
              const stLbl = it.status === "answered" ? "已回答" : it.status === "cancelled" ? "已取消" : "待回答";
              return `
                <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 9px; border-color: ${isPending ? "color-mix(in srgb, var(--accent) 45%, var(--border-subtle))" : "var(--border-subtle)"};">
                  <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                    <strong style="font-size: 13px;">Agent 提问 · 请确认</strong>
                    <span class="m-tag ${isPending ? "m-tag--accent" : "m-tag--moss"}" style="flex: none; white-space: nowrap;">${stLbl}</span>
                  </div>
                  ${(it.questions || []).map((q) => {
                    const qd = draft[q.id] || { selected: [], custom: "" };
                    const ansRow = Array.isArray(it.answers) ? it.answers.find((a) => a.id === q.id) : null;
                    const selArr = isPending ? (qd.selected || []) : (ansRow ? ansRow.selected : []);
                    return `
                      <div style="padding: 9px; border-radius: 9px; background: var(--bg-surface); display: flex; flex-direction: column; gap: 6px;">
                        <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                          <span style="font-size: 12.5px; font-weight: 600;">${q.header ? `<span class="m-tag" style="margin-right: 5px;">${esc(q.header)}</span>` : ""}${esc(q.question)}</span>
                          <span style="font-size: 11px; color: var(--text-muted); flex: none; white-space: nowrap;">${q.multiSelect ? "多选" : "单选"}</span>
                        </div>
                        <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                          ${(q.options || []).map((opt) => {
                            const isSel = selArr.includes(opt.label);
                            return `
                              <button type="button" class="m-pill-btn ${isSel ? "is-primary" : ""}" aria-pressed="${isSel}" style="display:grid; gap:3px; max-width:100%; height:auto; min-height:40px; text-align:left; white-space:normal; overflow-wrap:anywhere; font-size:14px; padding:7px 10px;" data-action="ws-int-toggle-opt" data-int-id="${esc(it.interactionId)}" data-q-id="${esc(q.id)}" data-label="${esc(opt.label)}" data-multi="${String(Boolean(q.multiSelect))}" ${isPending ? "" : "disabled"}>
                                <span>${esc(opt.label)}${opt.recommended ? " · 推荐" : ""}</span>
                                ${opt.description ? `<span style="font-size:13px;line-height:1.5">${esc(opt.description)}</span>` : ''}
                              </button>
                            `;
                          }).join("")}
                        </div>
                        ${isPending && q.allowCustom !== false ? `
                          <input class="m-text-input" style="padding: 6px 9px; font-size: 12px;" data-ws-int-custom="${esc(it.interactionId)}::${esc(q.id)}" value="${esc(qd.custom || "")}" placeholder="或输入自定义回答……">
                        ` : (!isPending && ansRow && ansRow.custom ? `<span style="font-size: 12px; color: var(--text-secondary);">自定义：${esc(ansRow.custom)}</span>` : "")}
                      </div>
                    `;
                  }).join("")}
                  ${isPending ? `
                    <input id="m-ws-int-cancel-${esc(it.interactionId)}" class="m-text-input" style="padding: 6px 9px; font-size: 12px;" placeholder="如需取消可填原因（可选）……">
                    <div class="m-grid-2">
                      <button type="button" class="m-btn-secondary" data-action="ws-int-cancel" data-int-id="${esc(it.interactionId)}">跳过这组问题</button>
                      <button type="button" class="m-btn-primary" style="min-height: 34px; font-size: 12.5px;" data-action="ws-int-submit" data-int-id="${esc(it.interactionId)}">提交回答</button>
                    </div>
                  ` : (it.cancelReason
                    ? `<span style="font-size: 11.5px; color: var(--text-muted);">取消原因：${esc(it.cancelReason)}</span>`
                    : (it.status === "answered" && pendingCnt === 0 && it === ints[ints.length - 1]
                      ? `<button type="button" class="m-btn-primary" style="min-height: 34px; font-size: 12.5px;" data-action="ws-int-continue">按回答继续推进</button>`
                      : ""))}
                </div>
              `;
            }).join("")}
          </div>
        `}
        ${(runEntry || reviewCopy) ? `<div class="m-pad" style="padding-top: 0; padding-bottom: 0;">${renderWorkshopRunBannerHTML(runEntry, { runRecoveryEnabled, canReviewCopy, canRecoverEditReview, sessionKey: runKey, reviewCopy, currentRevision: Number.isInteger(state.host?.workshop?.[card.id]?.revision) ? state.host.workshop[card.id].revision : undefined, mobile: true, esc })}</div>` : ''}
        ${state.host ? renderAgentReview(state, card) : ''}
      </div>
      ${renderWorkshopMobileAiBar(ctx, card, "工作区", modelInfo, permMap[state.wsPermMode])}
    `;
  }

  // ==================== FULLSCREEN 历史对话窗口列表页 (支持长列表滚动、搜索、左滑置顶/删除、底部新建对话) ====================
  function renderSessionHistoryPage(ctx, scope) {
    const { state, SVG, esc, getCard, getCardWsSessions } = ctx;
    const isGa = scope === "ga";
    const card = isGa ? null : getCard(state.wsCardId);
    const list = isGa ? state.gaSessions : getCardWsSessions(state.wsCardId);
    const activeId = isGa ? state.activeGaSessionId : state.activeWsSessionByCard[state.wsCardId];
    const q = (state.sessionSearch || "").trim().toLowerCase();
    const filtered = list
      .filter((s) => !q || (s.title || "").toLowerCase().includes(q) || (s.messages || []).some((m) => (m.text || "").toLowerCase().includes(q)))
      .slice()
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));

    return `
      <header class="m-topbar">
        <div class="m-topbar-left">
          <button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回对话">${SVG.back}</button>
        </div>
        <div class="m-topbar-center is-true-center">
          <h1 class="m-topbar-title">历史对话</h1>
          <span class="m-topbar-sub">${isGa ? "创作助手" : `${esc(card.title)} · 工作区`}</span>
        </div>
        <div class="m-topbar-right"><span style="width: 36px;"></span></div>
      </header>

      <div class="m-search-strip">
        <div class="m-search-box">
          <span class="m-search-icon">${SVG.search}</span>
          <input type="search" id="m-session-search-input" class="m-search-input" placeholder="搜索历史对话标题或内容……" value="${esc(state.sessionSearch)}">
          ${state.sessionSearch ? `<button type="button" class="m-search-clear" data-action="clear-search" data-target="session" aria-label="清空搜索">${SVG.close}</button>` : ""}
        </div>
      </div>

      <div class="m-scroll">
        <div class="m-pad">
          ${filtered.length === 0 ? `
            <div class="m-empty-chat-canvas"><span>没有匹配的历史对话</span></div>
          ` : `
            <div class="m-card-group">
              ${filtered.map((s) => {
                const isAct = s.id === activeId;
                const msgCount = (s.messages || []).length;
                const lastTxt = msgCount ? s.messages[msgCount - 1].text : "空对话";
                const swiped = state.swipedKey === `sess:${scope}:${s.id}`;
                return `
                  <div class="qq-swipe-item ${swiped ? "is-swiped" : ""}" data-swipe-key="sess:${scope}:${esc(s.id)}" style="--swipe-w: ${list.length > 1 ? 132 : 66}px; --swipe-cols: ${list.length > 1 ? 2 : 1};">
                    <div class="qq-swipe-actions">
                      <button type="button" class="qq-swipe-btn qq-swipe-btn--pin" data-action="pin-agent-session" data-scope="${scope}" data-sid="${esc(s.id)}">${s.pinned ? "取消置顶" : "置顶"}</button>
                      ${list.length > 1 ? `<button type="button" class="qq-swipe-btn qq-swipe-btn--del" data-action="del-agent-session" data-scope="${scope}" data-sid="${esc(s.id)}">删除</button>` : ""}
                    </div>
                    <div class="m-cell qq-swipe-front" data-action="pick-agent-session" data-scope="${scope}" data-sid="${esc(s.id)}" style="cursor: pointer; ${isAct ? "background: color-mix(in srgb, var(--accent) 6%, var(--bg-elevated));" : ""}">
                      <div class="m-cell-main">
                        <div style="display: flex; align-items: center; gap: 6px;">
                          <span class="m-cell-title">${esc(s.title)}</span>
                          ${isAct ? `<span class="m-tag m-tag--accent">当前</span>` : ""}
                          ${s.last?.phase === "unknown" ? `<span class="m-tag m-tag--accent">待核实</span>` : ""}
                          ${s.pinned ? `<span class="m-tag">置顶</span>` : ""}
                        </div>
                        <span class="m-cell-sub" style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${esc(s.persisted === true && s.loaded === false ? "点击读取历史记录" : lastTxt)}</span>
                        <span style="font-size: 11px; color: var(--text-muted);">${s.persisted === true && s.loaded === false ? "尚未读取详情" : (s.persisted === false ? "未发送" : `${msgCount} 条消息`)} · ${esc(s.updatedAt || "刚刚")}</span>
                      </div>
                      <span class="m-cell-right">${SVG.chevron}</span>
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
          `}
        </div>
      </div>

      <footer class="m-page-footer">
        <button type="button" class="m-btn-primary" style="width: 100%;" data-action="new-agent-session" data-scope="${scope}">+ 新建对话</button>
      </footer>
    `;
  }

  // ==================== TAB 4: 引擎 (三张实况控制卡 -> 引擎主页 -> 单列专业配置) ====================
  function renderEnginesTab(ctx) {
    const { state, SVG, esc, getEnabledModels } = ctx;
    const installed = state.systems.filter((s) => !s.phaseHidden && s.installed);
    const choices = getEnabledModels();
    const mainModel = modelChoice(choices, state.activeModelKey);
    const mainLabel = mainModel.modelLabel || mainModel.label || "未选择默认模型";
    const overrides = state.backendSlotOverrides || {};
    const stg = state.stGlobal || {};

    const cardLiveMeta = (sys) => {
      if (sys.id === "st") {
        const activePr = (sys.presets || []).find((p) => p.active);
        const stRd = state.renderDepthByRuntime?.sillytavern;
        const rdText = stRd === 0 ? "全部楼层激活" : typeof stRd === "number" && stRd > 0 ? `最近 ${stRd} 层激活` : "默认最近 5 层";
        return {
          role: "保留原版酒馆节奏与交互面板",
          badges: [activePr ? `预设：${activePr.name}` : "沿用原卡预设", rdText],
          lines: [
            `默认模型：<strong>${esc(mainLabel)}</strong>`,
            `兼容策略：<strong>${(typeof state.defaultFullCardInteractive === "boolean" ? state.defaultFullCardInteractive === false : stg.stCompat?.defaultSandbox === false) ? "严格沙盒模式" : "默认全兼容（推荐）"}</strong> · 全局书 ${Number((stg.globalWorldbooks || []).filter((x) => x.selected).length)} 本`
          ]
        };
      }
      if (sys.id === "coop") {
        const lw = sys.lwConfig || {};
        const tun = lw.tuning || {};
        const tierLabel = lwTiers[tun.tierPreference || "auto"] || "自动";
        const toneMap = { balanced: "均衡写实", adventurous: "奇遇探索", hardcore: "硬核写实" };
        const customSlots = ["lw.host", "lw.arbiter", "lw.actor", "lw.narrator", "lw.chronicler"].filter((k) => Boolean(overrides[k])).length;
        return {
          role: "多角色独立认知隔离与活世界（实验预览）",
          badges: [`节奏：${tierLabel}`, `手感：${toneMap[lw.gmTone] || "均衡写实"}`],
          lines: [
            `角色分工模型：<strong>${customSlots > 0 ? `${customSlots} 岗单独指定，其余跟随共用` : `全部跟随 ${esc(mainLabel)}`}</strong>`,
            `离屏推演上限：<strong>每轮最多 ${Number(tun.maxFocalOffscreenActors ?? 3)} 人</strong>`
          ]
        };
      }
      const at = sys.atConfig || {};
      const wp = (stg.writingPresets || []).find((x) => x.id === stg.writingPresetDefault);
      const customAt = ["at.writer", "at.actor", "at.settlement", "at.history-summary"].filter((k) => Boolean(overrides[k])).length;
      const atRd = state.renderDepthByRuntime?.["agent-tavern"];
      const rdText = atRd === 0 ? "全部楼层激活" : typeof atRd === "number" && atRd > 0 ? `最近 ${atRd} 层激活` : "默认最近 5 层";
      return {
        role: "长线深聊 · 保留原卡界面与万条世界书记忆",
        badges: [wp ? `写作预设：${wp.name}` : "沿用原卡风格", rdText],
        lines: [
          `模型分配：<strong>${customAt > 0 ? `${customAt} 岗单独指定，其余跟随共用` : `全部跟随 ${esc(mainLabel)}`}</strong>`,
          `长局增强：<strong>${at.hotPush?.enabled ? "热推已开" : "热推未开"}</strong> · 轻导演 ${at.directorMode === "active" ? "积极" : at.directorMode === "subtle" ? "含蓄" : "关闭"}`
        ]
      };
    };

    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><h1 class="m-topbar-title">引擎中心</h1></div>
        <div class="m-topbar-right"><span class="m-topbar-sub">已装 ${installed.length} 个</span></div>
      </header>
      <div class="m-scroll">
        <div class="m-pad">
          ${installed.map((sys) => {
            const meta = cardLiveMeta(sys);
            return `
              <button type="button" class="m-eng-live-card" data-action="open-engine-home" data-eng="${esc(sys.id)}">
                <div class="m-eng-live-head">
                  <div style="display:flex;flex-direction:column;gap:2px;min-width:0;">
                    <strong style="font-size: 16px; color: var(--text-primary);">${esc(sys.name)}</strong>
                    <span style="font-size: 12px; color: var(--text-muted);">${meta.role}</span>
                  </div>
                  <span class="m-cell-right">${SVG.chevron}</span>
                </div>
                <div class="m-eng-live-meta">
                  ${meta.badges.map((b) => `<span class="m-tag m-tag--accent">${esc(b)}</span>`).join("")}
                </div>
                <div class="m-eng-live-kv">
                  ${meta.lines.map((ln) => `<span>${ln}</span>`).join("")}
                </div>
              </button>
            `;
          }).join("")}
          <details class="m-fold">
            <summary>了解三大引擎与版本</summary>
            <div style="display:flex;flex-direction:column;gap:8px;padding-top:6px;font-size:12px;color:var(--text-secondary);line-height:1.6;">
              ${installed.map((sys) => `<div><strong style="color:var(--text-primary);">${esc(sys.name)}</strong>（${esc(sys.version || "内置")}）：${esc(sys.summary)}</div>`).join("")}
            </div>
          </details>
        </div>
      </div>
    `;
  }

  function renderEngineHome(ctx, engId) {
    const { state, SVG, esc, getSystem } = ctx;
    const isSt = engId === "st";
    const isLw = engId === "coop";
    const sys = getSystem(engId);
    const lw = sys.lwConfig || {};
    const tun = lw.tuning || {};
    const tierDesc = {
      auto: "自动：按当轮场景复杂度动态分诊，轻快日常不走冗余重审。",
      fast: "轻快：优先快速回应日常交流与小动作，减少多轮后台校验。",
      standard: "标准：常规完整核对硬账、在场关系与人物响应。",
      deep: "深度：高冲突与多方博弈场景启用完整深审与反思。"
    };
    const items = isSt
      ? [
          { id: "presets", title: "预设与提示词", sub: "预设库、采样参数、世界书预算与 Prompt 编排" },
          { id: "worldregex", title: "全局世界书与正则", sub: "全局世界书 .json 导入/查看正文、绑定与正则授权" },
          { id: "helper", title: "兼容开关与互动楼层", sub: "老卡排版兼容、信任卡内 UI 与重前端渲染深度" },
          { id: "models", title: "模型分配", sub: "选择默认模型（自动保存 · 下轮生效）" }
        ]
      : isLw
        ? [
            { id: "effort", title: "协作节奏与底盘调优", sub: "四档分诊、离屏人数上限、防复读与裁剪策略" },
            { id: "world", title: "手感与写作锚点", sub: "探索手感（均衡/奇遇/硬核）与固定文风样文锚点" },
            { id: "roles", title: "五人团队分岗位 DIY", sub: "主持 / 判官 / 演员 / 主笔 / 场记独立指导语与技能" },
            { id: "models", title: "分岗位模型分配", sub: "查看各岗位真实继承结果或按岗单独指定" }
          ]
        : [
            { id: "retrieval", title: "长局调优与检索", sub: "高频四开关、冷却与裁剪、语义检索及互动楼层范围" },
            { id: "writing", title: "主笔、边界与文风", sub: "写作预设、玩家控制边界、防复读与自定义风格条" },
            { id: "skills", title: "轻导演与 Skill", sub: "后台轻导演模式（关/含蓄/积极）与游玩 Skill" },
            { id: "models", title: "分岗位模型分配", sub: "查看主笔、本人问答、结算、建议行动与摘要的真实继承模型" }
          ];

    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回引擎列表">${SVG.back}</button></div>
        <div class="m-topbar-center">
          <h1 class="m-topbar-title">${esc(sys.name)}</h1>
          <span class="m-topbar-sub">${isSt ? "经典酒馆引擎" : isLw ? "活世界引擎（实验预览）" : "长线深聊引擎"}</span>
        </div>
        <div class="m-topbar-right" style="width: 42px;"></div>
      </header>
      <div class="m-scroll">
        <div class="m-pad m-engine-form">
          ${isLw ? `
            <div class="m-card-group" style="padding: 13px; display: flex; flex-direction: column; gap: 10px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong style="font-size: 14px;">默认协作节奏</strong>
                <span class="m-save-pill is-accent">点底部保存生效</span>
              </div>
              <div class="seg-bar" style="grid-template-columns: repeat(4, 1fr);">
                ${Object.entries(lwTiers).map(([id, label]) => `<button type="button" class="seg-btn ${(tun.tierPreference || "auto") === id ? "is-active" : ""}" aria-pressed="${(tun.tierPreference || "auto") === id}" data-action="lw-set-effort" data-effort="${id}">${label}</button>`).join("")}
              </div>
              <span class="m-cell-sub">${tierDesc[tun.tierPreference || "auto"] || lwTierHelp}</span>
              <div class="m-field-row" style="margin-top: 2px;">
                <label class="m-label" for="m-lw-limit">每轮离屏推演人数上限（1–10）</label>
                <input type="number" min="1" max="10" id="m-lw-limit" class="m-text-input m-num-inline" data-lw-tun="maxFocalOffscreenActors" value="${Number(tun.maxFocalOffscreenActors ?? 3)}">
              </div>
              <button type="button" class="m-btn-primary" style="width: 100%;" data-action="save-engine-config" data-eng="coop" data-sub="effort">保存节奏与离屏设置</button>
            </div>
          ` : ""}
          <div class="m-card-group">
            ${items.map((it) => `
              <button type="button" class="m-cell" data-action="open-engine-sub" data-eng="${esc(engId)}" data-sub="${it.id}">
                <div class="m-cell-main">
                  <span class="m-cell-title">${it.title}</span>
                  <span class="m-cell-sub">${it.sub}</span>
                </div>
                <span class="m-cell-right">${SVG.chevron}</span>
              </button>
            `).join("")}
          </div>
          <details class="m-fold">
            <summary>了解此引擎</summary>
            <div style="padding-top: 6px; font-size: 12px; color: var(--text-secondary); line-height: 1.6;">
              <div><strong>版本与协议：</strong>${isSt ? "SillyTavern 兼容层" : esc(sys.version || "内置版本")}</div>
              <div style="margin-top: 4px;">${esc(sys.summary || "")}</div>
            </div>
          </details>
        </div>
      </div>
    `;
  }

  function renderEngineSubpage(ctx, engId, subId, params = null) {
    const { state, SVG, esc, getSystem, getEnabledModels } = ctx;
    const sys = getSystem(engId);
    const stg = state.stGlobal;
    const titleMap = {
      presets: "预设与提示词", worldregex: "全局世界书与正则", helper: "兼容开关与互动楼层",
      models: engId === "coop" ? "分岗位模型分配" : engId === "agent-tavern" ? "分岗位模型分配" : "模型分配",
      writing: "主笔、边界与文风", retrieval: "长局调优与检索", skills: "轻导演与 Skill",
      world: "手感与写作锚点", roles: "五人团队分岗位 DIY", effort: "协作节奏与底盘调优"
    };
    let bodyHTML = "";
    let canSave = true;

    if (subId === "models") {
      const choices = getEnabledModels();
      canSave = false;
      const overrides = state.backendSlotOverrides;
      const scene = engId === 'coop' ? 'lw' : engId === 'agent-tavern' ? 'at' : null;
      bodyHTML = `
        <span class="m-save-pill is-moss">自动保存 · 下轮生效</span>
        <div class="m-card-group" style="padding: 13px; display: flex; flex-direction: column; gap: 12px;">
          <strong style="font-size: 14px;">共用基线模型</strong>
          <label class="m-field"><span class="m-label">默认模型</span><select class="m-select" data-quick-main-model="1">
            ${!choices.some(m => m.key === state.activeModelKey) ? `<option selected disabled value="">${esc(modelChoice(choices, state.activeModelKey).label)}</option>` : ''}
            ${choices.map(m => `<option value="${esc(m.key)}" ${m.key === state.activeModelKey ? 'selected' : ''}>${esc(m.label)} · ${esc(m.providerName)}</option>`).join('')}
          </select></label>
          ${scene ? `<label class="m-field"><span class="m-label">后台模型 · 辅助与结算</span>
            <select class="m-select" data-quick-bg-model="1">${backgroundOptions(overrides, choices, esc)}</select></label>
            <span class="m-cell-sub">后台负责 AT 结算、摘要及 LW 主持、场记；下方每个岗位均展示真实继承结果，单独指定优先。</span>`
            : '<span class="m-cell-sub">SillyTavern 全部对话使用默认模型；原卡界面和模板由本机运行。</span>'}
        </div>
        ${scene ? `
          <div class="m-group-title">${scene === 'lw' ? 'Living-World 五岗位继承与指定' : 'Agent-Tavern 四岗位继承与指定'}</div>
          <div class="m-card-group" style="padding: 13px; display: flex; flex-direction: column; gap: 12px;">
            ${roleSelectors({ scene, choices, overrides, mainKey: state.activeModelKey, esc, mobile: true })}
          </div>
          ${rolePresetControls(scene, true)}
        ` : ''}`;
    } else if (engId === "st" && subId === "presets") {
      const presets = sys.presets || [];
      const activePr = presets.find((p) => p.active);
      const viewedPr = resolveStViewedPreset(presets, state.stViewedPresetId);
      const isViewingInactive = Boolean(viewedPr && !viewedPr.active);
      const effectiveSummary = summarizeStEffectiveDiyState({
        activePreset: activePr ? { id: activePr.id, name: activePr.name, preset: activePr.preset || {} } : null,
        globalWorldbooks: (stg.globalWorldbooks || []).map((wb) => ({ ...wb, enabled: wb.selected !== false })),
        globalRegexes: sys.globalRegexes || [],
        allowCardRegex: Boolean(stg.scopedRegexGranted),
        stCompat: stg.stCompat || {}
      });
      bodyHTML = `
        <div class="m-card-group" data-st-effective-scope-summary style="padding: 9px 12px; font-size: 12px; color: var(--text-secondary);">
          <span>引擎默认 · 保存后下轮生效｜当前全局生效：<strong>${esc(effectiveSummary.presetLabel)}</strong></span>
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
          <span class="m-group-title" style="padding: 0;">SillyTavern 预设库（${presets.length}）</span>
          <div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end">
            ${activePr ? '<button type="button" class="m-pill-btn" data-action="engine-reset-st-preset">切回原味默认</button>' : ''}
            ${viewedPr ? `<button type="button" class="m-pill-btn" data-action="engine-delete-st-preset" data-preset-id="${esc(viewedPr.id)}">删除</button>` : ''}
            <button type="button" class="m-pill-btn" data-action="st-block-import">导入</button>
            ${viewedPr ? '<button type="button" class="m-pill-btn" data-action="st-export-preset">导出</button>' : ''}
            <button type="button" class="m-pill-btn is-primary" data-action="st-add-preset">新建</button>
          </div>
        </div>
        <div class="m-card-group">
          <button type="button" class="m-cell" data-action="engine-reset-st-preset" style="${!activePr && !viewedPr ? "background: color-mix(in srgb, var(--accent) 6%, var(--bg-elevated));" : ""}">
            <div class="m-cell-main"><span class="m-cell-title">原味默认</span><span class="m-cell-sub">沿用原卡与引擎默认参数，不覆盖提示词编排</span></div>
            ${!activePr ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
          </button>
          ${presets.map((pr) => {
            const isViewed = viewedPr?.id === pr.id;
            return `
            <div style="display: flex; align-items: stretch; gap: 4px;">
              <button type="button" class="m-cell" style="flex: 1 1 auto; min-width: 0; ${pr.active || isViewed ? "background: color-mix(in srgb, var(--accent) 6%, var(--bg-elevated));" : ""}" data-action="engine-select-preset" data-preset-id="${esc(pr.id)}">
                <div class="m-cell-main"><span class="m-cell-title">${esc(pr.name)}</span><span class="m-cell-sub">${[
                  pr.temp !== undefined && pr.temp !== null && pr.temp !== "" ? `Temp ${pr.temp}` : "",
                  pr.topP !== undefined && pr.topP !== null && pr.topP !== "" ? `Top-P ${pr.topP}` : "",
                  pr.contextSize !== undefined && pr.contextSize !== null && String(pr.contextSize).trim() !== "" ? String(pr.contextSize).trim() : "",
                  !pr.active && isViewed ? "查看中 · 未启用" : ""
                ].filter(Boolean).map(esc).join(" · ")}</span></div>
                ${pr.active ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
              </button>
              ${!pr.active ? `<button type="button" class="m-pill-btn" style="align-self: center; margin-right: 8px; flex: none;" data-action="engine-view-st-preset" data-preset-id="${esc(pr.id)}">查看</button>` : ""}
            </div>
          `;
          }).join("")}
        </div>
        ${isViewingInactive ? `
        <div class="m-card-group" role="status" data-st-preset-viewing-banner style="padding: 10px 12px; display: flex; flex-direction: column; gap: 8px;">
          <span style="font-size: 12px; color: var(--text-secondary);">正在查看并编辑「<strong>${esc(viewedPr.name)}</strong>」（<strong>未启用</strong>）· 当前全局生效仍为「${esc(activePr ? activePr.name : "原味默认")}」。保存仅原地更新，不会替换当前全局生效预设。</span>
          <div style="display: flex; justify-content: flex-end;">
            <button type="button" class="m-pill-btn is-primary" data-action="engine-select-preset" data-preset-id="${esc(viewedPr.id)}">设为全局生效</button>
          </div>
        </div>
        ` : ""}
        <div class="m-card-group" style="padding: 11px 13px; display: flex; align-items: center; justify-content: space-between; gap: 10px;">
          <div class="m-cell-main"><span class="m-cell-title" style="font-size: 13.5px;">从「玩家游玩」生成预设</span><span class="m-cell-sub">可在「记忆 → 玩家游玩」或点击右侧，将个人游玩习惯转为可分享预设</span></div>
          <button type="button" class="m-pill-btn" data-action="memory-to-writing">去生成</button>
        </div>
        ${viewedPr ? `
        <div class="m-card-group" style="padding: 13px;">
          <div class="m-form-stack">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
              <strong style="font-size: 14px;">采样与世界书参数</strong>
              <button type="button" class="m-pill-btn" style="min-height: 28px; font-size: 11.5px;" data-action="st-reset-sampling-defaults">重置采样为缺省</button>
            </div>
            <div class="m-field-row"><label class="m-label" for="m-st-ctx-size">上下文长度 (Tokens)</label><input id="m-st-ctx-size" type="number" class="m-text-input m-num-inline" data-stg-field="contextSize" placeholder="未指定" value="${stg.contextSize ?? ''}"></div>
            <div class="m-field-row"><label class="m-label" for="m-st-max-tok">最大回复长度 (Tokens)</label><input id="m-st-max-tok" type="number" class="m-text-input m-num-inline" data-stg-field="maxTokens" placeholder="未指定" value="${stg.maxTokens ?? ''}"></div>
            <div class="m-field-row">
              <label class="m-label" for="m-st-temp">温度 (Temp)</label>
              <input id="m-st-temp" type="number" step="0.05" min="0" max="2" class="m-text-input m-num-inline" data-pr-field="temp" placeholder="未指定" value="${viewedPr.temp ?? ''}">
            </div>
            <div class="m-field-row">
              <label class="m-label" for="m-st-topp">Top-P</label>
              <input id="m-st-topp" type="number" step="0.02" min="0" max="1" class="m-text-input m-num-inline" data-pr-field="topP" placeholder="未指定" value="${viewedPr.topP ?? ''}">
            </div>
            <div class="m-field-row">
              <label class="m-label" for="m-st-wi-depth">世界书扫描深度</label>
              <input id="m-st-wi-depth" type="number" min="0" max="100" class="m-text-input m-num-inline" data-stg-field="wiScanDepth" placeholder="未指定" value="${stg.wiScanDepth ?? ''}">
            </div>
            <div class="m-field-row">
              <label class="m-label" for="m-st-wi-budget">世界书预算 (%)</label>
              <input id="m-st-wi-budget" type="number" min="0" max="100" step="5" class="m-text-input m-num-inline" data-stg-field="wiBudgetPct" placeholder="未指定" value="${stg.wiBudgetPct ?? ''}">
            </div>
            <div class="m-field-row">
              <label class="m-label" for="m-st-wi-budget-cap">预算硬上限（0 = 不限）</label>
              <input id="m-st-wi-budget-cap" type="number" min="0" step="64" class="m-text-input m-num-inline" data-stg-field="wiBudgetCap" placeholder="未指定" value="${stg.wiBudgetCap ?? ''}">
            </div>
            <div class="m-field-row">
              <label class="m-label" for="m-st-stream">流式输出 (Streaming)</label>
              <select id="m-st-stream" class="m-select m-num-inline" data-stg-stream>
                <option value="" ${stg.stream !== true && stg.stream !== false ? "selected" : ""}>未指定（沿用默认流式）</option>
                <option value="true" ${stg.stream === true ? "selected" : ""}>显式开启流式输出</option>
                <option value="false" ${stg.stream === false ? "selected" : ""}>显式关闭流式输出</option>
              </select>
            </div>
            <details class="rph-advanced" style="margin-top: 4px;">
              <summary style="font-size: 12.5px; color: var(--text-secondary); cursor: pointer;">世界书递归与匹配选项（进阶）</summary>
              <div class="m-form-stack" style="padding-top: 10px;">
                <div class="m-field-row">
                  <label class="m-label" for="m-st-wi-recsteps">最大递归步数</label>
                  <input id="m-st-wi-recsteps" type="number" min="0" max="10" class="m-text-input m-num-inline" data-stg-field="wiMaxRecursionSteps" placeholder="未指定" value="${stg.wiMaxRecursionSteps === '' || stg.wiMaxRecursionSteps == null ? '' : stg.wiMaxRecursionSteps}">
                </div>
                <div class="m-field-row">
                  <label class="m-label" for="m-st-wi-recursive">启用递归扫描</label>
                  <select id="m-st-wi-recursive" class="m-select m-num-inline" data-stg-field="wiRecursive">
                    <option value="" ${stg.wiRecursive !== true && stg.wiRecursive !== false ? 'selected' : ''}>未指定</option>
                    <option value="true" ${stg.wiRecursive === true ? 'selected' : ''}>开启</option>
                    <option value="false" ${stg.wiRecursive === false ? 'selected' : ''}>关闭</option>
                  </select>
                </div>
                <div class="m-field-row">
                  <label class="m-label" for="m-st-wi-case">区分大小写</label>
                  <select id="m-st-wi-case" class="m-select m-num-inline" data-stg-field="wiCaseSensitive">
                    <option value="" ${stg.wiCaseSensitive !== true && stg.wiCaseSensitive !== false ? 'selected' : ''}>未指定</option>
                    <option value="true" ${stg.wiCaseSensitive === true ? 'selected' : ''}>开启</option>
                    <option value="false" ${stg.wiCaseSensitive === false ? 'selected' : ''}>关闭</option>
                  </select>
                </div>
                <div class="m-field-row">
                  <label class="m-label" for="m-st-wi-whole">全词匹配</label>
                  <select id="m-st-wi-whole" class="m-select m-num-inline" data-stg-field="wiMatchWholeWords">
                    <option value="" ${stg.wiMatchWholeWords !== true && stg.wiMatchWholeWords !== false ? 'selected' : ''}>未指定</option>
                    <option value="true" ${stg.wiMatchWholeWords === true ? 'selected' : ''}>开启</option>
                    <option value="false" ${stg.wiMatchWholeWords === false ? 'selected' : ''}>关闭</option>
                  </select>
                </div>
              </div>
            </details>
          </div>
        </div>
        ${viewedPr && (stg.contextSize === '' || stg.contextSize == null) && ((stg.wiBudgetPct !== '' && stg.wiBudgetPct != null) || (stg.wiBudgetCap !== '' && stg.wiBudgetCap != null)) ? `<div class="m-card-group" role="status" data-st-wi-missing-context style="padding: 10px 12px; font-size: 12px; color: var(--text-secondary);"><strong>预算提示：</strong>已留空上下文长度，但仍设有世界书预算比例或硬上限；生成时可能提示缺少基数（ST_PRESET_BUDGET）。请恢复上下文长度，或清空预算比例与硬上限。</div>` : ''}
        ${viewedPr ? (() => {
          const audit = inspectStPresetOrchestration(viewedPr.preset || {});
          return audit.warning ? `<div class="m-card-group" role="status" data-st-preset-audit-warning style="padding: 10px 12px; font-size: 12px; color: var(--text-secondary);"><strong>编排提示：</strong>${esc(audit.warning)}</div>` : '';
        })() : ''}
        ${viewedPr ? (() => {
          const regexInfo = inspectStPresetEmbeddedRegexes(viewedPr.preset || {});
          return regexInfo.hasEmbeddedRegexes ? `<div class="m-card-group" role="status" data-st-preset-regex-notice style="padding: 10px 12px; font-size: 12px; color: var(--text-secondary);"><strong>预设附带正则说明：</strong>${esc(regexInfo.notice)}</div>` : '';
        })() : ''}
        ${(() => {
          const { rawOrderList, assembledRows, hasCustomOrder, skippedMissingDefCount } = buildStPromptPreviewRows(stg.blocks);
          const previewOpen = Boolean(state.stPromptPreviewOpen);
          const skipNote = skippedMissingDefCount > 0 ? ` · 忽略 ${skippedMissingDefCount} 项缺失定义` : "";
          return `
            <div class="m-card-group" style="padding: 11px 13px; display: flex; flex-direction: column; gap: 8px;">
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
                <div style="display: flex; align-items: center; gap: 6px; min-width: 0; flex-wrap: wrap;">
                  <strong style="font-size: 13.5px;">提示词栈（Prompt Manager）</strong>
                  <span class="m-tag" id="m-st-prompt-stack-badge" style="font-size: 11px;">${hasCustomOrder ? `已启用 ${assembledRows.length} / ${rawOrderList.length} 块` : "沿用原卡默认顺序"}</span>
                </div>
                <button type="button" class="m-pill-btn" data-action="st-toggle-prompt-preview" aria-expanded="${String(previewOpen)}">${previewOpen ? "收起预设块顺序" : "查看预设块顺序"}</button>
              </div>
              <div id="m-st-prompt-preview-card" role="region" aria-label="预设块顺序参考" ${previewOpen ? "" : "hidden"} style="border-top: 1px solid var(--border-subtle); padding-top: 8px; display: flex; flex-direction: column; gap: 6px;">
                <div style="display: flex; flex-direction: column; gap: 2px;">
                  <span id="m-st-prompt-preview-title" style="font-size: 12px; font-weight: 600;">预设块顺序参考（本地零耗额 · 共 ${assembledRows.length} 项${skipNote}）</span>
                  <span style="font-size: 11px; color: var(--text-muted);">动态深度块将在实际组包时定位，不代表最终请求顺序</span>
                </div>
                <div id="m-st-prompt-preview-list" style="display: flex; flex-direction: column; gap: 4px;">
                  ${assembledRows.map((row, idx) => `
                    <div style="display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: 8px; background: var(--bg-surface); font-size: 12px; min-width: 0;">
                      <span style="color: var(--text-muted); font-size: 11px; flex: none;">${idx + 1}</span>
                      <span class="m-tag" style="font-size: 10px; flex: none;">${row.roleTag}</span>
                      <strong style="flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${esc(row.name)}</strong>
                      <span style="color: var(--text-muted); font-size: 11px; flex: none;">${esc(row.posText)}</span>
                      <span style="color: var(--text-muted); font-size: 11px; flex: none;">${esc(row.chars)}</span>
                    </div>
                  `).join("")}
                </div>
              </div>
            </div>
          `;
        })()}
        <span class="m-cell-sub">下方提示块支持单手 ↑/↓ 调序；标注「动态占位」的固定块由原卡或历史自动填入，不可编辑正文。</span>
        ${promptEditor(stg.blocks, esc)}` : `<div class="m-card-group" style="padding: 16px;">${presets.length ? '请选择一个预设后编辑参数与提示词。' : '暂无 ST 预设，请先新建或导入预设。'}</div>`}
      `;
    } else if (engId === "st" && subId === "worldregex") {
      bodyHTML = `
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <span class="m-group-title" style="padding: 0;">全局世界书正文与绑定</span>
          <button type="button" class="m-pill-btn is-primary" style="min-height: 28px; font-size: 11.5px;" data-action="st-import-gwb">+ 导入 .json</button>
        </div>
        <div class="m-card-group">
          ${stg.globalWorldbooks.map((gwb, idx, arr) => `
            <div class="m-cell">
              <div class="m-cell-main" data-action="st-inspect-gwb" data-gwb-id="${esc(gwb.id)}" style="cursor: pointer;">
                <span class="m-cell-title">${esc(gwb.name)}</span>
                <span class="m-cell-sub">${gwb.entries} 条条目 · 点击查看正文</span>
              </div>
              <div style="display: flex; gap: 4px; align-items: center;">
                <button type="button" class="m-pill-btn" style="min-height:26px;padding:0 7px;font-size:11px;" data-action="st-move-gwb" data-gwb-id="${esc(gwb.id)}" data-dir="-1" ${idx === 0 ? "disabled" : ""} aria-label="上移 ${esc(gwb.name)}">↑</button>
                <button type="button" class="m-pill-btn" style="min-height:26px;padding:0 7px;font-size:11px;" data-action="st-move-gwb" data-gwb-id="${esc(gwb.id)}" data-dir="1" ${idx === arr.length - 1 ? "disabled" : ""} aria-label="下移 ${esc(gwb.name)}">↓</button>
                <button type="button" class="m-line-icon-btn m-line-icon-btn--danger" data-action="st-delete-gwb" data-gwb-id="${esc(gwb.id)}" aria-label="移除">${SVG.trash}</button>
                <button type="button" class="m-switch ${gwb.selected ? "is-on" : ""}" role="switch" aria-checked="${Boolean(gwb.selected)}" aria-label="${esc(gwb.name)}" data-action="st-toggle-gwb" data-gwb-id="${esc(gwb.id)}"></button>
              </div>
            </div>
          `).join("")}
        </div>
        ${stg.gwbPreview ? `
          <div class="m-card-group" style="padding: 10px; display: flex; flex-direction: column; gap: 6px;">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <strong style="font-size: 12.5px;">正文预览 · ${esc(stg.gwbPreview.name)}（${stg.gwbPreview.entries.length} 条）</strong>
              <button type="button" class="msg-act-pill" data-action="st-close-gwb-preview">收起</button>
            </div>
            ${stg.gwbPreview.entries.slice(0, 8).map((it, i) => `<div style="font-size: 12px; color: var(--text-secondary); padding: 4px 0; border-top: 1px solid var(--border-subtle);"><strong>${i + 1}. ${esc(it.comment || it.name || `条目 ${i + 1}`)}</strong>：${esc(String(it.content || "").slice(0, 80))}</div>`).join("")}
          </div>
        ` : ""}
        <div class="m-group-title">全局正则与单卡授权</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="m-pill-btn" data-action="st-add-regex">+ 新增正则</button>
          <button type="button" class="m-pill-btn" data-action="st-import-regex">导入正则 .json</button>
        </div>
        <div class="m-card-group">
          <div class="m-cell" data-action="st-toggle-scoped">
            <div class="m-cell-main"><span class="m-cell-title">允许单卡正则执行</span></div>
            <span class="m-switch ${stg.scopedRegexGranted ? "is-on" : ""}" role="switch" aria-checked="${Boolean(stg.scopedRegexGranted)}" aria-label="允许单卡正则执行"></span>
          </div>
          ${(sys.globalRegexes || []).map((rx, idx, arr) => `
            <div class="m-cell" data-action="st-toggle-grx" data-rx-id="${esc(rx.id)}">
              <div class="m-cell-main"><span class="m-cell-title">${esc(rx.name)}</span><span class="m-cell-sub">${esc(rx.scopeDetail || formatStGlobalRegexScopeDetail(rx.rawEntry || rx))} · ${esc(rx.pattern)}</span></div>
              <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
                <button type="button" class="m-pill-btn" style="min-height:26px;padding:0 7px;font-size:11px;" data-action="st-move-regex" data-rx-id="${esc(rx.id)}" data-dir="-1" ${idx === 0 ? "disabled" : ""} aria-label="上移 ${esc(rx.name)}">↑</button>
                <button type="button" class="m-pill-btn" style="min-height:26px;padding:0 7px;font-size:11px;" data-action="st-move-regex" data-rx-id="${esc(rx.id)}" data-dir="1" ${idx === arr.length - 1 ? "disabled" : ""} aria-label="下移 ${esc(rx.name)}">↓</button>
                <button type="button" class="m-pill-btn" style="min-height:26px;padding:0 8px;font-size:11px;" data-action="st-edit-regex" data-rx-id="${esc(rx.id)}" aria-label="编辑 ${esc(rx.name)}">编辑</button>
                <button type="button" class="m-pill-btn" style="min-height:26px;padding:0 8px;font-size:11px;" data-action="st-delete-regex" data-rx-id="${esc(rx.id)}" aria-label="删除 ${esc(rx.name)}">删除</button>
                <span class="m-switch ${rx.enabled ? "is-on" : ""}" role="switch" aria-checked="${Boolean(rx.enabled)}" aria-label="${esc(rx.name)}"></span>
              </div>
            </div>
          `).join("")}
        </div>
      `;
    } else if (engId === "st" && subId === "helper") {
      const compat = stg.stCompat || { relaxedDisplayTags: true, trustCardUi: false };
      const stRd = state.renderDepthByRuntime?.sillytavern;
      const stRdMode = stRd === null || stRd === undefined ? "default" : stRd === 0 ? "all" : "custom";
      const stRdNum = typeof stRd === "number" && stRd > 0 ? stRd : 3;
      const targetCardId = params?.cardId || state.activeCardId;
      const activeCard = targetCardId
        ? (ctx.getCard?.(targetCardId) || state.cards?.find((c) => c.id === targetCardId) || null)
        : null;
      const perWorkPermHTML = activeCard ? renderCardPermissionsDetails(ctx, activeCard, { compact: true, bare: true }) : "";
      const panelGenOn = (state.stCompatPanelGeneration ?? compat.panelGeneration) !== false;
      const autoSendOn = (state.stCompatAutoSend ?? compat.autoSend) === true;
      const compatBusy = Boolean(state.compatSaving || state.host?.trial?.card?.runtimeId === "agent-tavern");
      bodyHTML = `
        <div class="m-group-title" style="padding: 0;">原卡显示与交互兼容</div>
        <div class="m-card-group" id="m-st-compat-mode-card" data-compat-mode="${state.defaultFullCardInteractive !== false ? 'high-compat' : 'strict'}">
          <button type="button" class="m-cell" data-action="toggle-default-card-interactive" role="switch" aria-checked="${state.defaultFullCardInteractive !== false}">
            <div class="m-cell-main"><span class="m-cell-title">${state.defaultFullCardInteractive !== false ? '全兼容模式（推荐）' : '严格保护模式'}</span><span class="m-cell-sub">${state.defaultFullCardInteractive !== false ? '打开完整支持重前端卡交互界面与动态效果，不影响各作品已有的单独授权。' : '关闭后切回严格保护：拦截动态脚本与未放行的外链整页，可随时切回全兼容模式。'}</span></div>
            <span class="m-switch ${state.defaultFullCardInteractive !== false ? 'is-on' : ''}"></span>
          </button>
          <div data-st-compat-bottom-lines style="padding: 8px 13px; border-top: 1px solid var(--border-subtle); font-size: 12px; color: var(--text-muted);">${esc(ST_COMPAT_BOTTOM_LINES)}</div>
        </div>
        <div class="m-card-group">
          <details class="m-fold m-card-security-details" id="m-card-auth-fold">
            <summary style="padding: 12px 13px; font-size: 12.5px; color: var(--text-secondary);">本作品单独授权与撤权（按需展开）${activeCard ? ` · ${esc(activeCard.title)}` : ''}</summary>
            ${perWorkPermHTML || `<div style="padding: 10px 13px; border-top: 1px solid var(--border-subtle); font-size: 12px; color: var(--text-muted);">${activeCard ? '当前作品暂未声明需要单独授权的能力。' : '打开任意作品后，可在此查看、授权或一键撤销该作品的单独权限。'}</div>`}
          </details>
        </div>
        <div class="m-card-group">
          <details class="m-fold" id="m-st-global-defaults-fold">
            <summary style="padding: 12px 13px; font-size: 12.5px; color: var(--text-secondary);">全局默认细项</summary>
            ${(() => {
              const globalEa = normalizeGlobalExternalAccess(compat);
              return `
            <div data-st-compat-external-access data-mode="${esc(globalEa)}" style="padding: 10px 13px; border-top: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: 8px;">
              <div class="m-cell-main"><span class="m-cell-title">原作外部访问（全局默认）</span><span class="m-cell-sub">当前：${esc(formatGlobalExternalAccessLabel(globalEa))}。与兼容模式、自动代发及单作覆盖分开保存，旧配置缺省沿用 standard。</span></div>
              <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                <button type="button" class="m-pill-btn" data-action="set-st-compat-external-access" data-mode="restricted" ${compatBusy || globalEa === 'restricted' ? 'disabled' : ''}>限制外部访问</button>
                <button type="button" class="m-pill-btn" data-action="set-st-compat-external-access" data-mode="public" ${compatBusy || globalEa === 'public' ? 'disabled' : ''}>全部解除原作资源限制</button>
              </div>
            </div>`;
            })()}
            <button type="button" class="m-cell" style="border-top: 1px solid var(--border-subtle);" data-action="toggle-st-compat-panel-generation" role="switch" aria-checked="${panelGenOn ? 'true' : 'false'}" ${compatBusy ? 'disabled' : ''}>
              <div class="m-cell-main"><span class="m-cell-title">允许面板在后台生成内容（会消耗额度）</span><span class="m-cell-sub">作为默认策略，不会覆盖单部作品已撤销的决定。</span></div>
              <span class="m-switch ${panelGenOn ? 'is-on' : ''}"></span>
            </button>
            <button type="button" class="m-cell" style="border-top: 1px solid var(--border-subtle);" data-action="toggle-st-compat-auto-send" role="switch" aria-checked="${autoSendOn ? 'true' : 'false'}" ${compatBusy ? 'disabled' : ''}>
              <div class="m-cell-main"><span class="m-cell-title">默认允许卡内按钮直接代发消息（会消耗额度）</span><span class="m-cell-sub">默认关闭。仅作用于尚未单独表态的作品，绝不覆盖单卡撤权。</span></div>
              <span class="m-switch ${autoSendOn ? 'is-on' : ''}"></span>
            </button>
          </details>
        </div>
        <div class="m-card-group">
          <div class="m-cell" data-action="st-toggle-compat" data-compat-key="relaxedDisplayTags">
            <div class="m-cell-main"><span class="m-cell-title">放宽老卡自定义排版标签</span><span class="m-cell-sub">改善经典角色卡 HTML 状态栏与排版兼容性</span></div>
            <span class="m-switch ${compat.relaxedDisplayTags ? "is-on" : ""}" role="switch" aria-checked="${Boolean(compat.relaxedDisplayTags)}" aria-label="放宽老卡自定义排版标签"></span>
          </div>
          <div class="m-cell" data-action="st-toggle-compat" data-compat-key="trustCardUi">
            <div class="m-cell-main"><span class="m-cell-title">默认信任卡内交互界面与脚本</span><span class="m-cell-sub">不再逐卡弹窗询问面板授权（仍保持沙箱隔离）</span></div>
            <span class="m-switch ${compat.trustCardUi ? "is-on" : ""}" role="switch" aria-checked="${Boolean(compat.trustCardUi)}" aria-label="默认信任卡内交互界面与脚本"></span>
          </div>
        </div>
        <div class="m-group-title" style="padding: 0;">重前端大卡渲染深度（手机省内存核心）</div>
        <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 10px;">
          <span style="font-size: 12px; color: var(--text-muted); line-height: 1.5;">控制长局里同时保持激活的楼层交互面板数量，超出层数自动休眠防闪退，绝不删除历史正文。</span>
          <div class="m-field">
            <label class="m-label" for="m-rd-mode-sillytavern">面板激活策略</label>
            <select id="m-rd-mode-sillytavern" class="m-select" data-runtime-id="sillytavern">
              <option value="default" ${stRdMode === "default" ? "selected" : ""}>跟随客户端默认（最近 5 层）</option>
              <option value="all" ${stRdMode === "all" ? "selected" : ""}>全部楼层保持激活 (0)</option>
              <option value="custom" ${stRdMode === "custom" ? "selected" : ""}>仅激活最近 N 层面板</option>
            </select>
          </div>
          <div class="m-field-row" id="m-rd-num-wrap-sillytavern" style="${stRdMode === "custom" ? "" : "display:none;"}">
            <label class="m-label" for="m-rd-num-sillytavern">最近激活层数 (N)</label>
            <input id="m-rd-num-sillytavern" class="m-text-input m-num-inline" type="number" min="1" max="30" step="1" value="${stRdNum}">
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span id="m-rd-status-sillytavern" style="font-size:11.5px;color:var(--text-muted);">${stRdMode === "default" ? "当前：跟随默认（最近 5 层）" : stRdMode === "all" ? "当前：全部楼层激活" : `当前：最近 ${stRdNum} 层激活`}</span>
          </div>
          <button type="button" class="m-btn-primary" style="width: 100%;" data-action="engine-save-render-depth" data-runtime-id="sillytavern">独立保存互动楼层范围</button>
        </div>
      `;
    } else if (engId === "agent-tavern" && subId === "writing") {
      const at = sys.atConfig || {};
      const styleItems = Array.isArray(at.stylePresetItems) ? at.stylePresetItems : [];
      const sr = at.styleRecall || { enabled: false, mode: "dynamic-scene" };
      bodyHTML = `
        <span class="m-save-pill is-accent">新开局首轮冻结静态偏好以保持缓存命中</span>
        <div class="m-card-group" style="padding: 13px;">
          <div class="m-form-stack">
            <div style="font-size:12px;color:var(--text-muted);line-height:1.45;">全局默认写作预设与「从游玩记忆生成预设」已统一收口至「抽屉 → 记忆习惯 → 玩家游玩」。</div>
            <div class="m-field">
              <label class="m-label">玩家控制边界</label>
              <select class="m-select" data-at-field="playerControlMode">
                <option value="strict" ${(at.playerControlMode || "strict") === "strict" ? "selected" : ""}>严格边界（按原意续写言行）</option>
                <option value="relaxed" ${at.playerControlMode === "relaxed" ? "selected" : ""}>舒缓节奏（另可衔接不影响选择的日常动作）</option>
              </select>
            </div>
            <div class="m-field">
              <label class="m-label">防复读阻尼强度</label>
              <select class="m-select" data-at-field="antiRepetitionLevel">
                <option value="off" ${at.antiRepetitionLevel === "off" ? "selected" : ""}>关闭</option>
                <option value="mild" ${(at.antiRepetitionLevel || "mild") === "mild" ? "selected" : ""}>温和防复读（推荐默认）</option>
                <option value="strong" ${at.antiRepetitionLevel === "strong" ? "selected" : ""}>强力防复读（严查近两轮重复）</option>
              </select>
            </div>
          </div>
        </div>
        <div class="m-card-group">
          <div class="m-cell" data-action="at-toggle-nested" data-nested="styleRecall">
            <div class="m-cell-main"><span class="m-cell-title">文风样文召回</span><span class="m-cell-sub">只参照质感与断句节奏，不移植样文人物事件</span></div>
            <span class="m-switch ${sr.enabled ? "is-on" : ""}" role="switch" aria-checked="${Boolean(sr.enabled)}" aria-label="文风样文召回"></span>
          </div>
          ${sr.enabled ? `
            <div class="m-cell">
              <div class="m-field" style="width: 100%;">
                <label class="m-label">样文召回模式</label>
                <select class="m-select" data-at-nested="styleRecall.mode">
                  <option value="dynamic-scene" ${(sr.mode || "dynamic-scene") === "dynamic-scene" ? "selected" : ""}>动态场景匹配</option>
                  <option value="opening" ${sr.mode === "opening" ? "selected" : ""}>本局开场白锚点</option>
                  <option value="fixed" ${sr.mode === "fixed" ? "selected" : ""}>固定参考样文</option>
                </select>
              </div>
            </div>
          ` : ""}
        </div>
        <div class="m-card-group">
          <div class="m-cell" data-action="at-toggle-model-habits">
            <div class="m-cell-main"><span class="m-cell-title">跨模型防癖好纠偏（温和）</span><span class="m-cell-sub">按模型家族温和抑制高频套话与节奏失衡，默认关闭</span></div>
            <span class="m-switch ${state.atModelHabits?.enabled ? "is-on" : ""}" role="switch" aria-checked="${Boolean(state.atModelHabits?.enabled)}" aria-label="跨模型防癖好纠偏"></span>
          </div>
          ${state.atModelHabits?.enabled ? `
            <div class="m-cell">
              <div class="m-field" style="width: 100%;">
                <label class="m-label">模型家族识别</label>
                <select class="m-select" data-at-habits-family="1">
                  <option value="auto" ${(state.atModelHabits?.familyOverride || "auto") === "auto" ? "selected" : ""}>自动识别当前模型</option>
                  <option value="claude" ${state.atModelHabits?.familyOverride === "claude" ? "selected" : ""}>Claude 家族</option>
                  <option value="gpt" ${state.atModelHabits?.familyOverride === "gpt" ? "selected" : ""}>GPT 家族</option>
                  <option value="gemini" ${state.atModelHabits?.familyOverride === "gemini" ? "selected" : ""}>Gemini 家族</option>
                  <option value="deepseek" ${state.atModelHabits?.familyOverride === "deepseek" ? "selected" : ""}>DeepSeek 家族</option>
                  <option value="qwen" ${state.atModelHabits?.familyOverride === "qwen" ? "selected" : ""}>Qwen 家族</option>
                </select>
              </div>
            </div>
          ` : ""}
        </div>
        <div class="m-group-title">自定义风格条目（${styleItems.length}）</div>
        <div style="display: flex; gap: 6px;">
          <input id="m-at-new-style" class="m-text-input" placeholder="新增一条主笔风格要求……">
          <button type="button" class="m-pill-btn is-primary" style="flex: none;" data-action="at-style-item-add">+ 添加</button>
        </div>
        <div class="m-card-group">
          ${styleItems.length ? styleItems.map((it, idx) => `
            <div class="m-cell">
              <div class="m-cell-main"><span class="m-cell-title" style="font-size: 13px; ${it.enabled === false ? "opacity: 0.45; text-decoration: line-through;" : ""}">${esc(it.text)}</span></div>
              <div style="display: flex; gap: 6px; align-items: center;">
                <button type="button" class="m-switch ${it.enabled !== false ? "is-on" : ""}" role="switch" aria-checked="${Boolean(it.enabled !== false)}" aria-label="${esc(it.text)}" style="transform: scale(0.84);" data-action="at-style-item-toggle" data-idx="${idx}"></button>
                <button type="button" class="m-line-icon-btn m-line-icon-btn--danger" data-action="at-style-item-del" data-idx="${idx}" aria-label="删除">${SVG.trash}</button>
              </div>
            </div>
          `).join("") : `<div class="m-cell"><span class="m-cell-sub">暂无自定义风格条</span></div>`}
        </div>
      `;
    } else if (engId === "agent-tavern" && subId === "retrieval") {
      const at = sys.atConfig || {};
      const cooldown = at.staticLoreCooldownTurns != null ? at.staticLoreCooldownTurns : 10;
      const pruning = at.toolResultPruning || "balanced";
      const threshold = at.autoCompactionThreshold != null ? at.autoCompactionThreshold : 0.8;
      const maxOut = at.defaultMaxOutputTokens != null ? at.defaultMaxOutputTokens : "";
      const hp = at.hotPush || { enabled: false, maxEntries: 2, maxChars: 1500 };
      const sem = at.semanticRetrieval || { enabled: false };
      bodyHTML = `
        <span class="m-save-pill is-accent">点底部「保存更改」后从下一轮生效</span>
        <div class="m-card-group">
          ${atTurnOptions.map((opt) => {
            const val = atTurnOptionValue(at, opt);
            return `<label class="m-cell">
            <span class="m-cell-main"><span class="m-cell-title">${opt.label}</span><span class="m-cell-sub">${opt.hint}</span></span>
            <input type="checkbox" data-at-option="${opt.key}" aria-label="${opt.label}" ${val ? 'checked' : ''} ${typeof val === 'boolean' ? '' : 'disabled'}>
          </label>`;
          }).join('')}
        </div>
        <details class="rph-advanced" open>
          <summary>上下文与输出上限</summary>
          <div class="m-card-group" style="padding: 13px;">
            <div class="m-form-stack">
              <div class="m-field-row">
                <label class="m-label" for="m-at-cooldown">静态世界书冷却回合（0–50）</label>
                <input id="m-at-cooldown" type="number" min="0" max="50" class="m-text-input m-num-inline" data-at-field="staticLoreCooldownTurns" data-at-num="int" value="${cooldown}">
              </div>
              <div class="m-field-row">
                <label class="m-label" for="m-at-maxout">单轮默认最大输出 Token</label>
                <input id="m-at-maxout" type="number" min="256" step="256" placeholder="随模型" class="m-text-input m-num-inline" data-at-field="defaultMaxOutputTokens" data-at-num="nullable-int" value="${maxOut}">
              </div>
              <div class="m-field">
                <label class="m-label" for="m-at-pruning">工具结果裁剪策略</label>
                <select id="m-at-pruning" class="m-select" data-at-field="toolResultPruning">
                  <option value="off" ${pruning === "off" ? "selected" : ""}>关闭裁剪（保留全部历史工具返回）</option>
                  <option value="balanced" ${pruning === "balanced" ? "selected" : ""}>平衡裁剪（推荐 · 仅保留近期关键结果）</option>
                  <option value="aggressive" ${pruning === "aggressive" ? "selected" : ""}>激进裁剪（长局省 Token 优先）</option>
                </select>
              </div>
              <div class="m-field">
                <label class="m-label" for="m-at-threshold">上下文自动压缩阈值 · <output>${Math.round(Number(threshold) * 100)}%</output></label>
                <input id="m-at-threshold" type="range" min="0.5" max="0.95" step="0.05" value="${threshold}" data-at-field="autoCompactionThreshold" data-at-num="float" style="width: 100%; margin-top: 4px;">
              </div>
            </div>
          </div>
        </details>
        <div class="m-group-title">世界书精确热推</div>
        <div class="m-card-group">
          <div class="m-cell" data-action="at-toggle-nested" data-nested="hotPush">
            <div class="m-cell-main"><span class="m-cell-title">开启世界书精确热推</span><span class="m-cell-sub">精确命中标题或专名时尾部附带精简正文，不破坏前缀缓存</span></div>
            <span class="m-switch ${hp.enabled ? "is-on" : ""}" role="switch" aria-checked="${Boolean(hp.enabled)}" aria-label="开启世界书精确热推"></span>
          </div>
          ${hp.enabled ? `
            <div class="m-cell" style="flex-direction: column; align-items: stretch;">
              <div class="m-form-stack">
                <div class="m-field-row">
                  <label class="m-label" for="m-at-hp-max">单轮最多热推条数 (1–2)</label>
                  <input id="m-at-hp-max" type="number" min="1" max="2" class="m-text-input m-num-inline" data-at-nested="hotPush.maxEntries" data-at-num="int" value="${hp.maxEntries ?? 2}">
                </div>
                <div class="m-field-row">
                  <label class="m-label" for="m-at-hp-chars">热推字数上限 (100–1500)</label>
                  <input id="m-at-hp-chars" type="number" min="100" max="1500" step="100" class="m-text-input m-num-inline" data-at-nested="hotPush.maxChars" data-at-num="int" value="${hp.maxChars ?? 1500}">
                </div>
              </div>
            </div>
          ` : ""}
        </div>
        <div class="m-group-title">混合语义检索</div>
        <div class="m-card-group">
          <div class="m-cell" data-action="at-toggle-nested" data-nested="semanticRetrieval">
            <div class="m-cell-main"><span class="m-cell-title">启用混合语义检索</span><span class="m-cell-sub">词法与向量融合排序（未配置向量服务时自动无损回退，不报错）</span></div>
            <span class="m-switch ${sem.enabled ? "is-on" : ""}" role="switch" aria-checked="${Boolean(sem.enabled)}" aria-label="启用混合语义检索"></span>
          </div>
        </div>
        ${(() => {
          const atRd = state.renderDepthByRuntime?.["agent-tavern"];
          const atRdMode = atRd === null || atRd === undefined ? "default" : atRd === 0 ? "all" : "custom";
          const atRdNum = typeof atRd === "number" && atRd > 0 ? atRd : 3;
          return `
            <div class="m-group-title">互动楼层加载范围（独立保存）</div>
            <div class="m-card-group" style="padding: 13px;">
              <div class="m-form-stack">
                <span class="m-cell-sub">控制重前端大卡同时保持激活的楼层面板数；此处独立保存，不会刷新或冲掉上方尚未保存的长局设置。</span>
                <div class="m-field">
                  <label class="m-label" for="m-rd-mode-agent-tavern">面板激活策略</label>
                  <select id="m-rd-mode-agent-tavern" class="m-select" data-runtime-id="agent-tavern">
                    <option value="default" ${atRdMode === "default" ? "selected" : ""}>跟随客户端默认（最近 5 层）</option>
                    <option value="all" ${atRdMode === "all" ? "selected" : ""}>全部楼层保持激活 (0)</option>
                    <option value="custom" ${atRdMode === "custom" ? "selected" : ""}>仅激活最近 N 层面板</option>
                  </select>
                </div>
                <div class="m-field-row" id="m-rd-num-wrap-agent-tavern" style="${atRdMode === "custom" ? "" : "display:none;"}">
                  <label class="m-label" for="m-rd-num-agent-tavern">最近激活层数 (N)</label>
                  <input id="m-rd-num-agent-tavern" class="m-text-input m-num-inline" type="number" min="1" max="30" step="1" value="${atRdNum}">
                </div>
                <span id="m-rd-status-agent-tavern" style="font-size:11.5px;color:var(--text-muted);">${atRdMode === "default" ? "当前：跟随默认（最近 5 层）" : atRdMode === "all" ? "当前：全部楼层激活" : `当前：最近 ${atRdNum} 层激活`}</span>
                <button type="button" class="m-btn-secondary" style="width: 100%;" data-action="engine-save-render-depth" data-runtime-id="agent-tavern">独立保存互动楼层范围</button>
              </div>
            </div>
          `;
        })()}
      `;
    } else if (engId === "agent-tavern" && subId === "skills") {
      const at = sys.atConfig || {};
      const skills = at.skills || [];
      bodyHTML = `
        <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 8px;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <strong style="font-size: 13.5px;">轻导演模式</strong>
            <span class="m-tag m-tag--moss">仅对新开存档生效</span>
          </div>
          <span style="font-size: 12px; color: var(--text-muted); line-height: 1.5;">保存后在新开存档首轮自动冻结生效；已开始的老档保持原设置不变。复用回合后异步结算顺带产出方向建议与候选世界书线索，绝不替玩家做决定。</span>
          <select class="m-select" data-at-field="directorMode">
            <option value="off" ${(at.directorMode || "off") === "off" ? "selected" : ""}>关闭（默认）</option>
            <option value="subtle" ${at.directorMode === "subtle" ? "selected" : ""}>含蓄埋线（温和提示环境伏笔）</option>
            <option value="active" ${at.directorMode === "active" ? "selected" : ""}>积极推进（主动给节奏建议与线索预测）</option>
          </select>
        </div>
        <div class="m-group-title">内置游玩 Skill 组合（按需自动调度）</div>
        <div class="m-card-group m-disabled-block">
          ${skills.map((sk) => `
            <div class="m-cell">
              <div class="m-cell-main"><span class="m-cell-title">${esc(sk.name)}</span><span class="m-cell-sub">${esc(sk.desc)}</span></div>
              <span class="m-switch ${sk.enabled ? "is-on" : ""}" role="switch" aria-checked="${Boolean(sk.enabled)}" aria-label="${esc(sk.name)}"></span>
            </div>
          `).join("")}
        </div>
      `;
    } else if (engId === "coop" && subId === "world") {
      const lw = sys.lwConfig || {};
      const sa = lw.styleAnchor || { enabled: false, source: "opening", reference: "" };
      const builtins = state.lwBuiltins || [
        { id: "lw-balanced", name: "均衡写实（内置）", gmTone: "balanced", desc: "标准物理与社会规则裁决，风险回报均衡" },
        { id: "lw-cinematic-adventure", name: "奇遇探索（内置）", gmTone: "adventurous", desc: "鼓励打听与探索，丰富风物线索与奇遇钩子" },
        { id: "lw-hardcore-realism", name: "硬核写实（内置）", gmTone: "hardcore", desc: "强调资源稀缺、体力时间代价与利益博弈" }
      ];
      bodyHTML = `
        <div class="m-pending-banner">保存后应用于所有 LW 标准作品。修改内置预设会另存为个人副本。</div>
        <div class="m-group-title">活世界预设 <button type="button" class="m-pill-btn" data-action="lw-import-preset">导入 LW 预设</button></div>
        <div class="m-card-group">
          ${builtins.map((bp) => {
            const isAct = state.lwActivePresetId === bp.id;
            return `
              <button type="button" class="m-cell" data-action="lw-activate-preset" data-preset-id="${esc(bp.id)}" style="${isAct ? "background: color-mix(in srgb, var(--accent) 6%, var(--bg-elevated));" : ""}">
                <div class="m-cell-main">
                  <span class="m-cell-title">${esc(bp.name)}</span>
                  <span class="m-cell-sub">${esc(bp.description || bp.desc || '')}</span>
                </div>
                <span class="m-tag ${isAct ? "m-tag--accent" : ""}" style="flex: none; white-space: nowrap;">${isAct ? "已启用" : "启用"}</span>
              </button>
            `;
          }).join("")}
        </div>
        <div class="m-group-title">全局探索手感</div>
        <div class="m-card-group">
          ${[
            ["balanced", "均衡写实", "标准物理与社会规则裁决，风险回报均衡"],
            ["adventurous", "奇遇探索", "对合理探索与打听给予更饱满的风物线索与奇遇钩子"],
            ["hardcore", "硬核写实", "强调资源稀缺、体力时间代价与利益交换，绝不放水"]
          ].map(([id, t, d]) => `
            <button type="button" class="m-cell" data-action="lw-set-gmtone" data-tone="${id}" style="${(lw.gmTone || "balanced") === id ? "background: color-mix(in srgb, var(--accent) 6%, var(--bg-elevated));" : ""}">
              <div class="m-cell-main"><span class="m-cell-title">${t}</span><span class="m-cell-sub">${d}</span></div>
              ${(lw.gmTone || "balanced") === id ? `<span style="color: var(--accent); display: inline-flex;">${SVG.check}</span>` : ""}
            </button>
          `).join("")}
        </div>
        <div class="m-field"><label class="m-label">主笔文风基调（可选）</label><input class="m-text-input" data-lw-field="writingStyle" value="${esc(lw.writingStyle || "")}" placeholder="例如：克制冷峻、具象感官描写"></div>
        <div class="m-field-row"><label class="m-label" for="m-lw-target-len">单轮目标字数</label><input id="m-lw-target-len" type="number" min="200" max="4000" step="100" class="m-text-input m-num-inline" data-lw-field="writingTargetLength" data-lw-num="int" placeholder="随作品" value="${lw.writingTargetLength ?? ''}"></div>
        <div class="m-card-group">
          <div class="m-cell" data-action="lw-toggle-anchor">
            <div class="m-cell-main"><span class="m-cell-title">固定文风样文锚点</span><span class="m-cell-sub">固化在静态前缀末尾，保持高缓存命中</span></div>
            <span class="m-switch ${sa.enabled ? "is-on" : ""}" role="switch" aria-checked="${Boolean(sa.enabled)}" aria-label="固定文风样文锚点"></span>
          </div>
          ${sa.enabled ? `
            <div class="m-cell" style="flex-direction: column; align-items: stretch; gap: 8px;">
              <select class="m-select" data-lw-anchor="source">
                <option value="opening" ${(sa.source || "opening") === "opening" ? "selected" : ""}>自动取作品开场白</option>
                <option value="custom" ${sa.source === "custom" ? "selected" : ""}>自定义参考样文</option>
              </select>
              <textarea class="m-textarea" style="min-height: 64px;" data-lw-anchor="reference" placeholder="来源为自定义样文时填写 150–600 字文风范例…">${esc(sa.reference || "")}</textarea>
            </div>
          ` : ""}
        </div>
      `;
    } else if (engId === "coop" && subId === "roles") {
      const lw = sys.lwConfig || {};
      const roles = lw.roles || {};
      const lwSkills = Array.isArray(lw.skills) ? lw.skills : [];
      const roleLabels = { host: "主持", arbiter: "判官", actor: "演员", narrator: "主笔", chronicler: "场记", all: "全部岗位" };
      bodyHTML = `
        <div class="m-group-title">五人团队分岗位指导语</div>
        ${[
          ["host", "主持", "三档分诊、初筛设定目录与受话人"],
          ["arbiter", "判官", "硬账+规则+常识三因素裁决，防媚主"],
          ["actor", "演员", "独立私密视角短表态，零读心泄密"],
          ["narrator", "主笔", "锁住现实底色，流式直出沉浸正文"],
          ["chronicler", "场记", "动态知情权、人物成长与离屏演进"]
        ].map(([rk, rn, rs]) => `
          <div class="m-field">
            <label class="m-label">${rn} · ${rs}</label>
            <textarea class="m-textarea" style="min-height: 54px;" data-lw-role="${rk}" placeholder="可选：为「${rn}」补充偏好指导语…">${esc(roles[rk]?.guidance || "")}</textarea>
          </div>
        `).join("")}
        <div class="m-group-title">可插拔岗位技能（${lwSkills.length}）</div>
        <div class="m-card-group" style="padding: 13px;">
          <div class="m-form-stack">
            <div class="m-field"><label class="m-label" for="m-lw-sk-id">技能标识</label><input id="m-lw-sk-id" class="m-text-input" placeholder="例如：lw-noir"></div>
            <div class="m-field"><label class="m-label" for="m-lw-sk-role">生效岗位</label>
              <select id="m-lw-sk-role" class="m-select">
                <option value="narrator">主笔</option>
                <option value="arbiter">判官</option>
                <option value="actor">演员</option>
                <option value="host">主持</option>
                <option value="chronicler">场记</option>
              </select>
            </div>
            <div class="m-field"><label class="m-label" for="m-lw-sk-summary">一句话摘要</label><input id="m-lw-sk-summary" class="m-text-input" placeholder="供岗位决定是否按需调取"></div>
            <div class="m-field"><label class="m-label" for="m-lw-sk-content">技能正文指导</label><textarea id="m-lw-sk-content" class="m-textarea" style="min-height: 60px;" placeholder="技能正文指导内容…"></textarea></div>
            <button type="button" class="m-btn-secondary" style="width: 100%;" data-action="lw-skill-add">+ 新增岗位技能</button>
          </div>
        </div>
        <div class="m-card-group">
          ${lwSkills.map((sk, idx) => `
            <div class="m-cell">
              <div class="m-cell-main"><span class="m-cell-title">${esc(sk.id)} <span class="m-tag">${esc((sk.roles || []).map((r) => roleLabels[r] || r).join("、"))}</span></span><span class="m-cell-sub">${esc(sk.summary || "")}</span></div>
              <button type="button" class="m-line-icon-btn m-line-icon-btn--danger" data-action="lw-skill-del" data-idx="${idx}" aria-label="删除">${SVG.trash}</button>
            </div>
          `).join("")}
        </div>
      `;
    } else if (engId === "coop" && subId === "effort") {
      const lw = sys.lwConfig || {};
      const tun = lw.tuning || {};
      const tierDesc = {
        auto: "自动：由主持按当轮动作轻重动态分诊，日常闲聊走轻量流程，关键冲突走完整裁决。",
        fast: "轻快：优先快速回应日常动作与对话，减少非必要的多轮后台核查。",
        standard: "标准：每轮完整核对硬账、在场人物知情权与状态结算。",
        deep: "深度：针对复杂多方博弈与重大转折启用完整深审与反思。"
      };
      bodyHTML = `
        <div class="m-card-group" style="padding: 13px;">
          <div class="m-form-stack">
            <strong style="font-size: 14px;">默认协作节奏</strong>
            <div class="seg-bar" style="grid-template-columns: repeat(4, 1fr);">
              ${Object.entries(lwTiers).map(([id,label]) => `<button type="button" class="seg-btn ${(tun.tierPreference || 'auto') === id ? 'is-active' : ''}" aria-pressed="${(tun.tierPreference || 'auto') === id}" data-action="lw-set-effort" data-effort="${id}">${label}</button>`).join("")}
            </div>
            <span class="m-cell-sub">${tierDesc[tun.tierPreference || 'auto'] || lwTierHelp} 离屏只推演到期人物，不凑满人数。</span>
            <div class="m-field-row">
              <label class="m-label" for="m-lw-limit">每轮离屏推演人数上限（1–10）</label>
              <input type="number" min="1" max="10" id="m-lw-limit" class="m-text-input m-num-inline" data-lw-tun="maxFocalOffscreenActors" value="${Number(tun.maxFocalOffscreenActors ?? 3)}">
            </div>
          </div>
        </div>
        <div class="m-group-title">活世界底盘调优开关</div>
        <div class="m-card-group">
          ${[
            ["actionSuggestions", "推荐行动", "每轮最多增加一次辅助模型调用"],
            ["antiRepetition", "本地防复读阻尼", "拦截跨轮句式与动作机械重复"],
            ["streamRepetitionCutoff", "流式尾段复读熔断", "流式生成出现循环复读时立即截断"],
            ["foldConsumedToolResults", "长工具结果自动折叠", "超过阈值字数的旧工具结果自动折叠以节省上下文"],
            ["jsonObjectMode", "强制结构化 JSON 输出模式", "结构化岗位强制走 JSON 约束输出"]
          ].map(([k, t, s]) => `
            <div class="m-cell" data-action="lw-toggle-tuning" data-key="${k}">
              <div class="m-cell-main"><span class="m-cell-title">${t}</span><span class="m-cell-sub">${s}</span></div>
              <span class="m-switch ${tun[k] ? "is-on" : ""}" role="switch" aria-checked="${Boolean(tun[k])}" aria-label="${t}"></span>
            </div>
          `).join("")}
        </div>
        <div class="m-card-group" style="padding: 13px;">
          <div class="m-form-stack">
            <strong style="font-size: 14px;">上下文滑窗参数</strong>
            <div class="m-field"><label class="m-label" for="m-lw-recent-win">近期完整窗口轮数（≥6，留空随作品）</label><input id="m-lw-recent-win" type="number" min="6" max="50" class="m-text-input" data-lw-tun="recentTurnsWindow" placeholder="随作品" value="${tun.recentTurnsWindow ?? ''}"></div>
            <div class="m-field"><label class="m-label" for="m-lw-step-trim">步进裁剪轮数（≥2，留空随作品）</label><input id="m-lw-step-trim" type="number" min="2" max="20" class="m-text-input" data-lw-tun="stepTrim" placeholder="随作品" value="${tun.stepTrim ?? ''}"></div>
          </div>
        </div>
      `;
    } else {
      canSave = false;
      bodyHTML = `<div class="m-pending-banner">请选择有效的引擎子模块。</div>`;
    }

    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回">${SVG.back}</button></div>
        <div class="m-topbar-center"><h1 class="m-topbar-title">${titleMap[subId] || "引擎设置"}</h1><span class="m-topbar-sub">${esc(sys.name)}</span></div>
        <div class="m-topbar-right" style="width: 42px;"></div>
      </header>
      <div class="m-scroll"><div class="m-pad m-engine-form">${bodyHTML}</div></div>
      ${canSave ? (engId === "coop" ? `
        <footer class="m-page-footer">
          <div class="m-grid-2">
            <button type="button" class="m-btn-secondary" data-action="lw-export-preset">导出 LW 预设</button>
            <button type="button" class="m-btn-primary" data-action="save-engine-config" data-eng="coop" data-sub="${esc(subId)}">保存并启用预设</button>
          </div>
        </footer>
      ` : `
        <footer class="m-page-footer">
          <button type="button" class="m-btn-primary" style="width: 100%;" data-action="save-engine-config" data-eng="${esc(engId)}" data-sub="${esc(subId)}">${subId === "presets" ? "保存并启用预设" : "保存更改"}</button>
        </footer>
      `) : ""}
    `;
  }

  // ==================== TAB 5: 插件 (五大插件完整桌面端配置 + 底部固定操作栏) ====================
  function renderPluginDetailPage(ctx, plgId) {
    const { state, SVG, esc, cleanPluginName } = ctx;
    const p = state.plugins.find((x) => x.id === plgId) || state.plugins[0];
    let bodyHTML = "";
    let footerHTML = "";

    if (p.id === "plg-image-gen") {
      const isNai = state.imgChannel === "novelai" || state.imgChannel === "novelai-proxy";
      const np = state.nai;
      bodyHTML = `
        <div class="seg-bar" style="margin: 0;">
          <button type="button" class="seg-btn ${state.imgPluginSub === "channel" ? "is-active" : ""}" data-action="img-sub" data-sub="channel">基础与通道</button>
          <button type="button" class="seg-btn ${state.imgPluginSub === "params" ? "is-active" : ""}" data-action="img-sub" data-sub="params">参数与预设</button>
          <button type="button" class="seg-btn ${state.imgPluginSub === "test" ? "is-active" : ""}" data-action="img-sub" data-sub="test">生图测试</button>
        </div>
        ${state.imgPluginSub === "channel" ? `
          <span class="m-save-pill ${state.pluginVerified?.["plg-image-gen"] ? "is-moss" : "is-warm"}">${state.pluginVerified?.["plg-image-gen"] ? "已验证 · 测试出图通过" : "已保存 · 尚未测试出图"}</span>
          <div class="m-card-group">
            <div class="m-cell" data-action="img-toggle-writer">
              <div class="m-cell-main"><span class="m-cell-title">先写画面提示词，再生图</span><span class="m-cell-sub">辅助模型把本楼剧情转写为画面描述</span></div>
              <span class="m-switch ${state.imgPromptWriter ? "is-on" : ""}"></span>
            </div>
          </div>
          <div class="m-card-group" style="padding: 13px;">
            <div class="m-form-stack">
              <div class="m-field"><label class="m-label">服务商通道</label>
                <select class="m-select" data-img-field="imgChannel">
                  <option value="openai-compatible" ${state.imgChannel === "openai-compatible" ? "selected" : ""}>OpenAI 兼容 Images</option>
                  <option value="novelai" ${state.imgChannel === "novelai" ? "selected" : ""}>NovelAI</option>
                  <option value="novelai-proxy" ${state.imgChannel === "novelai-proxy" ? "selected" : ""}>NovelAI 代理</option>
                  <option value="gpt-image" ${state.imgChannel === "gpt-image" ? "selected" : ""}>GPT Image</option>
                  <option value="custom" ${state.imgChannel === "custom" ? "selected" : ""}>通用 Endpoint</option>
                </select>
              </div>
              <div class="m-field"><label class="m-label">接口地址</label><input class="m-text-input" data-img-field="imgUrl" value="${esc(state.imgUrl)}"></div>
              <div class="m-field"><label class="m-label">API Key（留空保持不变）</label><input type="password" class="m-text-input" data-img-field="imgApiKey" value="${esc(state.imgApiKey || "")}" autocomplete="off" placeholder="••••••••"></div>
              <div class="m-field"><label class="m-label">模型 ID</label><input class="m-text-input" data-img-field="imgModelId" value="${esc(state.imgModelId)}"></div>
              <div class="m-field"><label class="m-label">画风预设</label>
                <select class="m-select" data-img-field="imgStyle">
                  ${["自然", "写实", "日系动画", "厚涂", "水彩"].map((s) => `<option value="${s}" ${state.imgStyle === s ? "selected" : ""}>${s}</option>`).join("")}
                </select>
              </div>
              <div class="m-field"><label class="m-label">出图比例</label>
                <select class="m-select" data-img-field="imgRatio">
                  ${["3:4", "2:3", "1:1", "16:9"].map((r) => `<option value="${r}" ${state.imgRatio === r ? "selected" : ""}>${r}</option>`).join("")}
                </select>
              </div>
            </div>
          </div>
        ` : state.imgPluginSub === "params" ? (isNai ? `
          <div class="m-card-group" style="padding: 13px;">
            <div class="m-form-stack">
              <div class="m-field">
                <label class="m-label">已保存 NovelAI 参数预设（${(state.naiPresets || []).length}）</label>
                <select id="m-nai-preset-select" class="m-select" data-nai-preset-select>
                  <option value="">选择预设以快速载入……</option>
                  ${(state.naiPresets || []).map((pr) => `<option value="${esc(pr.id)}" ${state.activeNaiPresetId === pr.id ? "selected" : ""}>${esc(pr.name)} · ${esc(pr.model)}</option>`).join("")}
                </select>
              </div>
              <div style="display: flex; gap: 6px;">
                <input id="m-nai-preset-name" class="m-text-input" placeholder="输入新预设名称，例如：深夜水彩厚涂">
                <button type="button" class="m-pill-btn is-accent" style="flex: none;" data-action="nai-save-preset">存为预设</button>
              </div>
            </div>
          </div>
          <div class="m-card-group" style="padding: 13px;">
            <div class="m-form-stack">
              <div class="m-field"><label class="m-label">NovelAI 模型</label>
                <select class="m-select" data-nai-field="model">
                  <option value="nai-diffusion-4-5-full" ${np.model === "nai-diffusion-4-5-full" ? "selected" : ""}>NAI Diffusion 4.5 Full</option>
                  <option value="nai-diffusion-4-5-curated" ${np.model === "nai-diffusion-4-5-curated" ? "selected" : ""}>NAI Diffusion 4.5 Curated</option>
                  <option value="nai-diffusion-5-full" ${np.model === "nai-diffusion-5-full" ? "selected" : ""}>NAI Diffusion 5 Full</option>
                  <option value="nai-diffusion-3" ${np.model === "nai-diffusion-3" ? "selected" : ""}>NAI Diffusion V3</option>
                </select>
              </div>
              <div class="m-field"><label class="m-label">采样器</label>
                <select class="m-select" data-nai-field="sampler">
                  ${["k_euler_ancestral", "k_euler", "k_dpmpp_2s_ancestral", "k_dpmpp_2m_sde", "ddim_v3"].map((s) => `<option value="${s}" ${np.sampler === s ? "selected" : ""}>${s}</option>`).join("")}
                </select>
              </div>
              <div class="m-field"><label class="m-label">质量预设 (UC)</label>
                <select class="m-select" data-nai-field="ucPreset">
                  <option value="0" ${np.ucPreset === "0" ? "selected" : ""}>0 · Heavy</option>
                  <option value="1" ${np.ucPreset === "1" ? "selected" : ""}>1 · Light</option>
                  <option value="3" ${np.ucPreset === "3" ? "selected" : ""}>3 · 仅自定义</option>
                </select>
              </div>
              <div class="m-field"><label class="m-label">步数 (1–50)</label><input type="number" class="m-text-input" data-nai-field="steps" value="${np.steps}"></div>
              <div class="m-field"><label class="m-label">CFG (0–20)</label><input type="number" step="0.1" class="m-text-input" data-nai-field="scale" value="${np.scale}"></div>
              <div class="m-field"><label class="m-label">CFG Rescale</label><input type="number" step="0.01" class="m-text-input" data-nai-field="cfgRescale" value="${np.cfgRescale}"></div>
              <div class="m-field"><label class="m-label">种子（-1 随机）</label><input type="number" class="m-text-input" data-nai-field="seed" value="${np.seed}"></div>
              <div class="m-field"><label class="m-label">负面提示词 (Negative Prompt)</label><textarea class="m-textarea" style="min-height: 58px;" data-nai-field="negativePrompt">${esc(np.negativePrompt)}</textarea></div>
            </div>
          </div>
          <details class="m-fold" open>
            <summary>画师串与质量前缀</summary>
            <div class="m-form-stack" style="padding-top: 8px;">
              <label class="m-check-item"><input type="checkbox" data-nai-check="prefixOn" ${np.prefixOn ? "checked" : ""}><span>启用画师串 / 质量前缀</span></label>
              <div class="m-field"><label class="m-label">画师串预设</label>
                <select class="m-select" data-nai-field="artistPreset">
                  <option value="cinematic-anime" ${np.artistPreset === "cinematic-anime" ? "selected" : ""}>电影感厚涂</option>
                  <option value="watercolor-story" ${np.artistPreset === "watercolor-story" ? "selected" : ""}>淡彩绘本</option>
                  <option value="noir-ink" ${np.artistPreset === "noir-ink" ? "selected" : ""}>复古钢笔</option>
                  <option value="custom" ${np.artistPreset === "custom" ? "selected" : ""}>自定义</option>
                </select>
              </div>
              <div class="m-field"><label class="m-label">质量档位</label>
                <select class="m-select" data-nai-field="quality">
                  <option value="off" ${np.quality === "off" ? "selected" : ""}>关闭</option>
                  <option value="standard" ${np.quality === "standard" ? "selected" : ""}>标准</option>
                  <option value="high" ${np.quality === "high" ? "selected" : ""}>高精</option>
                  <option value="ultra" ${np.quality === "ultra" ? "selected" : ""}>极致</option>
                </select>
              </div>
              <div class="m-field"><label class="m-label">正面前缀</label><textarea class="m-textarea" style="min-height: 52px;" data-nai-field="posPrefix">${esc(np.posPrefix)}</textarea></div>
            </div>
          </details>
        ` : `
          <div class="m-card-group" style="padding: 13px; font-size: 12.5px; color: var(--text-secondary); line-height: 1.55;">
            当前所选通道（${esc(state.imgChannel)}）采用标准生图协议；切换到 NovelAI / NovelAI 代理时，此处自动展开完整步数、采样器、UC 与画师串设置。
          </div>
        `) : `
          <div class="m-field"><label class="m-label">测试画面提示词（${esc(state.imgChannel)} · ${esc(state.imgRatio)}）</label><textarea class="m-textarea" style="min-height: 70px;" data-img-field="imgTestPrompt">${esc(state.imgTestPrompt)}</textarea></div>
          ${state.imgTestOutput ? `<img src="${esc(state.imgTestOutput)}" alt="测试结果" style="width: 100%; border-radius: 12px; border: 1px solid var(--border-subtle);">` : `<div style="padding: 28px 12px; text-align: center; font-size: 12.5px; color: var(--text-muted); border-radius: 12px; background: var(--bg-surface); border: 1px dashed var(--border-subtle);">点击底部「生成测试图片」立即预览出图效果</div>`}
        `}
      `;
      footerHTML = state.imgPluginSub === "channel"
        ? `<div class="m-grid-2"><button type="button" class="m-btn-secondary" data-action="plugin-clear-key" data-plugin="image">清除密钥</button><button type="button" class="m-btn-primary" data-action="plugin-save-config" data-plugin="image">保存配置</button></div>`
        : state.imgPluginSub === "params"
          ? `<button type="button" class="m-btn-primary" style="width: 100%;" data-action="plugin-save-config" data-plugin="image">保存参数</button>`
          : `<button type="button" class="m-btn-primary" style="width: 100%;" data-action="img-run-test">生成测试图片</button>`;
    } else if (p.id === "plg-ambient-tts") {
      const ttsProviders = [
        { id: "siliconflow", label: "SiliconFlow 硅基流动", remoteCatalog: true, keyHint: "必填 API Key" },
        { id: "fish-audio", label: "Fish Audio", remoteCatalog: true, keyHint: "必填 API Key" },
        { id: "elevenlabs", label: "ElevenLabs", remoteCatalog: true, keyHint: "必填 xi-api-key" },
        { id: "edge", label: "Edge 兼容网关", remoteCatalog: true, keyHint: "网关可免密" },
        { id: "azure", label: "Azure 语音服务", remoteCatalog: true, keyHint: "必填订阅密钥" },
        { id: "openai-compatible", label: "OpenAI 兼容 TTS", remoteCatalog: false, keyHint: "必填 API Key" },
        { id: "gpt-sovits", label: "GPT-SoVITS（本地）", remoteCatalog: false, keyHint: "本地可免密" },
        { id: "http-tts", label: "自建通用 HTTP TTS", remoteCatalog: false, keyHint: "按自建服务要求" }
      ];
      const curProv = ttsProviders.find((x) => x.id === state.tts.provider) || ttsProviders[0];
      const isConfigured = Boolean((state.tts.url || "").trim() || (state.tts.model || "").trim() || (state.tts.voice || "").trim());
      bodyHTML = `
        ${isConfigured ? `
          <div class="m-task-hero">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <strong style="font-size: 14.5px;">当前语音通道</strong>
              <span class="m-save-pill ${state.pluginVerified?.["plg-ambient-tts"] ? "is-moss" : "is-warm"}">${state.pluginVerified?.["plg-ambient-tts"] ? "已验证 · 试听通过" : "已保存 · 尚未试听"}</span>
            </div>
            <div style="font-size: 13px; color: var(--text-secondary); line-height: 1.55;">
              <div><strong>${esc(curProv.label)}</strong> · 音色：<code>${esc(state.tts.voice || "未指定")}</code></div>
              <div style="font-size: 12px; color: var(--text-muted); margin-top: 2px;">${state.tts.dialogueOnly ? "仅朗读引号内角色对白" : "朗读整段正文"}</div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="m-btn-primary" style="flex: 1;" data-action="tts-run-test">一键试听当前声音</button>
              ${curProv.remoteCatalog ? `<button type="button" class="m-btn-secondary" data-action="open-tts-voices">搜索音色</button>` : ""}
            </div>
            ${state.ttsPreviewAudioUrl ? `<audio controls src="${esc(state.ttsPreviewAudioUrl)}" style="width: 100%; height: 38px; margin-top: 2px;"></audio>` : ""}
          </div>
        ` : `
          <div class="m-task-hero">
            <strong style="font-size: 14.5px;">三步开启角色语音朗读</strong>
            <div style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.65;">
              <div><strong>1.</strong> 选择下方 8 种语音通道之一（5 种支持远端搜索音色，3 种手填音色/路径）。</div>
              <div><strong>2.</strong> 填写接口地址、模型与密钥（本地 GPT-SoVITS / Edge 网关可免密）。</div>
              <div><strong>3.</strong> 点击「保存配置」后再点「一键试听」完成验证。</div>
            </div>
          </div>
        `}
        <div class="m-card-group" style="padding: 13px;">
          <div class="m-form-stack">
            <div class="m-field"><label class="m-label">语音服务商</label>
              <select class="m-select" data-tts-field="provider">
                <optgroup label="支持远端音色目录（5 通道）">
                  ${ttsProviders.filter((x) => x.remoteCatalog).map((x) => `<option value="${x.id}" ${state.tts.provider === x.id ? "selected" : ""}>${esc(x.label)}</option>`).join("")}
                </optgroup>
                <optgroup label="手填音色或参考路径（3 通道）">
                  ${ttsProviders.filter((x) => !x.remoteCatalog).map((x) => `<option value="${x.id}" ${state.tts.provider === x.id ? "selected" : ""}>${esc(x.label)}</option>`).join("")}
                </optgroup>
              </select>
            </div>
            <div class="m-field">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <label class="m-label" style="margin:0;">${curProv.id === "gpt-sovits" ? "服务端参考音频路径 / 音色" : "音色 ID"}</label>
                ${curProv.remoteCatalog
                  ? `<button type="button" class="m-pill-btn is-accent" style="min-height:28px;font-size:11.5px;" data-action="open-tts-voices">浏览音色目录</button>`
                  : `<span class="m-tag" style="font-size:10.5px;">此通道需手填</span>`}
              </div>
              <input class="m-text-input" data-tts-field="voice" value="${esc(state.tts.voice)}" placeholder="${curProv.remoteCatalog ? "可点右上角从远端目录搜索选择" : "此通道无远端目录，请直接填写"}">
            </div>
            <div class="m-field"><label class="m-label">模型 ID / 语言参数</label><input class="m-text-input" data-tts-field="model" value="${esc(state.tts.model)}"></div>
            <div class="m-field"><label class="m-label">接口地址 (Endpoint)</label><input class="m-text-input" data-tts-field="url" value="${esc(state.tts.url)}"></div>
            <div class="m-field"><label class="m-label">语音 API Key（${curProv.keyHint}）</label>
              <div style="display: flex; gap: 6px;">
                <input class="m-text-input" type="password" data-tts-field="apiKey" value="${esc(state.tts.apiKey || "")}" placeholder="未填写或已清除">
                <button type="button" class="m-pill-btn" style="flex:none;" data-action="plugin-clear-key" data-plugin="tts">清除密钥</button>
              </div>
            </div>
            <div class="m-field"><label class="m-label">试听朗读文本</label><textarea class="m-textarea" style="min-height: 60px;" data-tts-field="testText">${esc(state.tts.testText)}</textarea></div>
          </div>
        </div>
        <div class="m-card-group">
          <button type="button" class="m-cell" data-action="toggle-tts-dialogue-only">
            <div class="m-cell-main"><span class="m-cell-title">仅朗读引号内角色对白</span><span class="m-cell-sub">默认仅提取引号内对白（无引号时回退整段）</span></div>
            <span class="m-switch ${state.tts.dialogueOnly ? "is-on" : ""}"></span>
          </button>
        </div>
      `;
      footerHTML = `<div class="m-grid-2"><button type="button" class="m-btn-secondary" data-action="tts-run-test">试听当前声音</button><button type="button" class="m-btn-primary" data-action="plugin-save-config" data-plugin="tts">保存配置</button></div>`;
    } else if (p.id === "plg-scene-bgm") {
      const tracks = Array.isArray(state.bgm.tracks) ? state.bgm.tracks : [];
      const bgmTracks = tracks.filter((tr) => String(tr.kind || "bgm").toLowerCase() !== "sfx");
      const works = (state.cards || []).filter((c) => !c.deleted && c.workId);
      const selectedKey = state.bgmSelectedWorkKey || (works[0] ? `${works[0].runtimeId || "sillytavern"}::${works[0].workId}` : "");
      const [selRuntime, selWorkId] = selectedKey ? selectedKey.split("::") : ["", ""];
      const allPlaylists = Array.isArray(state.bgm.playlists) ? state.bgm.playlists : [];
      const curPl = allPlaylists.find((pl) => pl.runtimeId === selRuntime && pl.workId === selWorkId);
      const boundTrackIds = new Set(Array.isArray(curPl?.trackIds) ? curPl.trackIds : []);
      const holdTurns = Math.max(0, Math.min(10, Number(state.bgm.minHoldTurns ?? 0)));
      const bgmBundledHtml = state.bundledPluginConsent?.['plg-scene-bgm']
        ? renderBundledPluginConsentHTML(state.bundledPluginConsent['plg-scene-bgm'], {
            uiPluginId: 'plg-scene-bgm',
            esc,
            mobile: true,
            highlighted: state.bundledConsentHighlightId === 'plg-scene-bgm'
          })
        : '';
      bodyHTML = `
        ${bgmBundledHtml}
        <div class="m-group-title" style="padding-top:0;">一、剧情自动选曲与切歌冷却</div>
        <div class="m-card-group">
          <div class="m-cell"><div class="m-cell-main"><span class="m-cell-title">背景音乐音量 (BGM) · ${state.bgm.bgmVol}%</span><input type="range" min="0" max="100" value="${state.bgm.bgmVol}" data-range="bgm-vol" style="width: 100%; margin-top: 4px;"></div></div>
          <div class="m-cell"><div class="m-cell-main"><span class="m-cell-title">环境音效音量 (SFX) · ${state.bgm.sfxVol}%</span><input type="range" min="0" max="100" value="${state.bgm.sfxVol}" data-range="sfx-vol" style="width: 100%; margin-top: 4px;"></div></div>
          <div class="m-cell" data-action="bgm-toggle" data-key="muted"><div class="m-cell-main"><span class="m-cell-title">全局静音</span></div><span class="m-switch ${state.bgm.muted ? "is-on" : ""}"></span></div>
          <button type="button" class="m-cell" data-action="toggle-bgm-automatch"><div class="m-cell-main"><span class="m-cell-title">按剧情情绪自动选曲</span><span class="m-cell-sub">按曲库标签自动匹配最新正文切歌，不影响手动试听</span></div><span class="m-switch ${state.bgm.autoMatch ? "is-on" : ""}"></span></button>
          <div class="m-cell" style="flex-direction:column;align-items:stretch;gap:6px;">
            <div class="m-field-row">
              <label class="m-label" for="m-bgm-hold-turns">BGM 最短保持轮数（建议 2–3）</label>
              <input id="m-bgm-hold-turns" type="number" min="0" max="10" class="m-text-input m-num-inline" value="${holdTurns}">
            </div>
            <span class="m-cell-sub">设为 2 时：首轮选曲、次轮保持、第三轮才切歌；BGM 冷却不会冻结 SFX 环境音效。</span>
          </div>
        </div>

        <div class="m-group-title">二、作品级专属曲单（未绑定作品默认使用全库）</div>
        <div class="m-card-group" style="padding: 13px;">
          <div class="m-form-stack">
            ${works.length ? `
              <div class="m-field">
                <label class="m-label" for="m-bgm-work-select">选择要绑定曲单的作品</label>
                <select id="m-bgm-work-select" class="m-select" data-bgm-work-select="1">
                  ${works.map((w) => {
                    const k = `${w.runtimeId || "sillytavern"}::${w.workId}`;
                    const dup = works.some((o) => o !== w && String(o.title || "").trim() === String(w.title || "").trim());
                    const engShort = (w.runtimeId === "agent-tavern" || w.systemId === "agent-tavern") ? "AT · Beta" : (w.runtimeId === "cooperative-rp-runtime" || w.systemId === "coop" || w.protocol === "lw-work/v1") ? "LW" : "ST";
                    const label = dup ? `${w.title}（${engShort}）` : w.title;
                    return `<option value="${esc(k)}" ${k === selectedKey ? "selected" : ""}>${esc(label)}</option>`;
                  }).join("")}
                </select>
              </div>
              ${bgmTracks.length ? `
                <div style="display:flex;flex-direction:column;gap:6px;">
                  <span style="font-size:12px;color:var(--text-muted);">勾选本作品允许自动播放的 BGM（已选 ${boundTrackIds.size} 首，保存时自动保留其他作品曲单）：</span>
                  ${bgmTracks.map((tr) => `
                    <label class="m-check-item" style="min-height:42px;padding:6px 10px;border-radius:10px;background:var(--bg-surface);">
                      <input type="checkbox" data-action="bgm-toggle-work-track" data-work-key="${esc(selectedKey)}" data-track-id="${esc(tr.id)}" ${boundTrackIds.has(tr.id) ? "checked" : ""}>
                      <span style="flex:1;min-width:0;">${esc(tr.name)} <small style="color:var(--text-muted);">${esc(tr.keywords || "")}</small></span>
                    </label>
                  `).join("")}
                </div>
              ` : `<span class="m-cell-sub">本地曲库暂无 BGM 曲目，请先点击底部导入本地音频。</span>`}
            ` : `<span class="m-cell-sub">导入本地作品后可为每部作品绑定专属 BGM 曲单。</span>`}
            <button type="button" class="m-btn-primary" style="width: 100%;" data-action="plugin-save-config" data-plugin="bgm">保存冷却与曲单设置</button>
          </div>
        </div>

        <div class="m-group-title">三、本地音频库试听（${tracks.length} 首）</div>
        ${tracks.length ? `
          <div class="m-card-group">
            ${tracks.map((tr) => `
              <div class="m-cell">
                <div class="m-cell-main"><span class="m-cell-title"><span class="m-tag">${esc(tr.kind || "bgm")}</span> ${esc(tr.name)}</span><span class="m-cell-sub">${esc(tr.keywords || "无标签")}</span></div>
                <button type="button" class="m-pill-btn ${state.bgm.playingId === tr.id ? "is-primary" : ""}" style="min-height: 36px; font-size: 12px;" data-action="bgm-play" data-track-id="${esc(tr.id)}" data-tid="${esc(tr.id)}">${state.bgm.playingId === tr.id ? "停止" : "试听"}</button>
              </div>
            `).join("")}
          </div>
        ` : `<p class="m-empty-inline-hint">暂无本地音频曲目，可在下方同步目录或添加本地音频。</p>`}
      `;
      footerHTML = `<div class="m-grid-2"><button type="button" class="m-btn-secondary" data-action="plugin-bgm-rescan">同步曲库</button><button type="button" class="m-btn-primary" data-action="bgm-add-track">添加本地音频</button></div>`;
    } else if (p.id === "plg-translate") {
      const transBundledHtml = state.bundledPluginConsent?.['plg-translate']
        ? renderBundledPluginConsentHTML(state.bundledPluginConsent['plg-translate'], {
            uiPluginId: 'plg-translate',
            esc,
            mobile: true,
            highlighted: state.bundledConsentHighlightId === 'plg-translate'
          })
        : '';
      bodyHTML = `
        ${transBundledHtml}
        <span class="m-save-pill ${state.pluginVerified?.["plg-translate"] ? "is-moss" : "is-warm"}">${state.pluginVerified?.["plg-translate"] ? "已验证 · 连通测试通过" : "已保存 · 尚未测试连通"}</span>
        <div class="m-card-group" style="padding: 13px;">
          <div class="m-form-stack">
            <div class="m-field"><label class="m-label">翻译服务商</label>
              <select class="m-select" data-trans-field="provider">
                <option value="openai-compatible" ${state.trans.provider === "openai-compatible" ? "selected" : ""}>OpenAI 兼容</option>
                <option value="libre" ${state.trans.provider === "libre" ? "selected" : ""}>LibreTranslate</option>
                <option value="lingva" ${state.trans.provider === "lingva" ? "selected" : ""}>Lingva</option>
                <option value="google" ${state.trans.provider === "google" ? "selected" : ""}>Google 翻译</option>
              </select>
            </div>
            <div class="m-field"><label class="m-label">翻译方向</label>
              <select class="m-select" data-trans-field="dir">
                <option value="to-chinese" ${state.trans.dir === "to-chinese" ? "selected" : ""}>→ 简体中文</option>
                <option value="to-english" ${state.trans.dir === "to-english" ? "selected" : ""}>→ English</option>
                <option value="auto" ${state.trans.dir === "auto" ? "selected" : ""}>自动双向</option>
              </select>
            </div>
            <div class="m-field"><label class="m-label">翻译范围</label>
              <select class="m-select" data-trans-field="scope">
                <option value="all" ${state.trans.scope !== "dialogue" ? "selected" : ""}>全部可译内容（正文 / 旁白 / 资料）</option>
                <option value="dialogue" ${state.trans.scope === "dialogue" ? "selected" : ""}>仅翻译角色对白（保留旁白与代码）</option>
              </select>
            </div>
            <div class="m-field"><label class="m-label">译文显示模式</label>
              <div class="seg-bar" style="margin: 0;">
                ${[["bilingual", "双语对照"], ["translated", "仅译文"], ["tap", "轻点看原文"]].map(([id, l]) => `<button type="button" class="seg-btn ${state.trans.mode === id ? "is-active" : ""}" data-action="trans-mode" data-mode="${id}">${l}</button>`).join("")}
              </div>
            </div>
            <div class="m-field"><label class="m-label">翻译接口地址</label><input class="m-text-input" data-trans-field="url" value="${esc(state.trans.url || '')}" placeholder="OpenAI 兼容服务地址"></div>
            <div class="m-field"><label class="m-label">翻译模型</label><input class="m-text-input" data-trans-field="model" value="${esc(state.trans.model || '')}" placeholder="供应商提供的模型 ID"></div>
            <div class="m-field"><label class="m-label">${state.trans.provider === "openai-compatible" ? "翻译 API Key（必填，留空保持不变）" : "翻译 API Key（可选）"}</label>
              <div style="display: flex; gap: 6px;">
                <input class="m-text-input" type="password" data-trans-field="apiKey" value="${esc(state.trans.apiKey || "")}" placeholder="OpenAI 兼容通道需要填写">
                <button type="button" class="m-pill-btn" style="flex:none;" data-action="plugin-clear-key" data-plugin="translate">清除密钥</button>
              </div>
            </div>
          </div>
        </div>
        <div class="m-card-group">
          <button type="button" class="m-cell" data-action="plg-trans-toggle-cache">
            <div class="m-cell-main"><span class="m-cell-title">本地翻译缓存（已缓存 ${Number(state.trans.cacheCount || 0)} 条）</span><span class="m-cell-sub">按原文哈希复用译文，避免重复扣费</span></div>
            <span class="m-switch ${state.trans.cacheEnabled !== false ? "is-on" : ""}"></span>
          </button>
        </div>
      `;
      footerHTML = `<div class="m-trans-footer" style="display: flex; flex-wrap: wrap; gap: 8px;"><button type="button" class="m-btn-secondary" style="flex: 1 1 96px;" data-action="plg-trans-clear-cache">清空缓存</button><button type="button" class="m-btn-secondary" style="flex: 1 1 96px;" data-action="translate-run-test">测试连通</button><button type="button" class="m-btn-primary" style="flex: 1 1 112px;" data-action="plugin-save-config" data-plugin="translate">保存配置</button></div>`;
    } else if (p.id === "plg-web-research") {
      const wr = state.webResearch || {};
      const cites = Array.isArray(wr.lastCitations) ? wr.lastCitations : [];
      const grants = wr.perWorkGrants && typeof wr.perWorkGrants === "object" ? wr.perWorkGrants : {};
      const allCards = (state.cards || []).filter((c) => !c.draftOnly);
      bodyHTML = `
        <div class="m-task-hero">
          <strong style="font-size: 14px;">联网查资料（分层授权与防剧透守卫）</strong>
          <span style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.55;">独立控制工坊联网、游玩默认权限与推理防剧透模式，也可按单作品精细覆盖授权。</span>
        </div>
        <div class="m-card-group" data-wr-tiered-grants style="${wr.enabled ? "" : "opacity: 0.6;"}">
          <label class="m-cell" style="cursor:pointer;">
            <div class="m-cell-main"><span class="m-cell-title">工坊创作默认允许联网</span><span class="m-cell-sub">${wr.enabled ? "检索背景设定与考据资料，辅助打磨作品" : "已关闭联网总开关，子授权已停用"}</span></div>
            <input id="m-wr-allow-workshop" type="checkbox" ${wr.enabled && wr.allowWorkshop ? "checked" : ""} ${wr.enabled ? "" : "disabled"}>
          </label>
          <label class="m-cell" style="cursor:pointer;">
            <div class="m-cell-main"><span class="m-cell-title">游玩时默认允许联网</span><span class="m-cell-sub">关闭时仅下方明确允许的作品可联网查证</span></div>
            <input id="m-wr-allow-play-default" type="checkbox" ${wr.enabled && wr.allowPlayDefault ? "checked" : ""} ${wr.enabled ? "" : "disabled"}>
          </label>
          <label class="m-cell" style="cursor:pointer;">
            <div class="m-cell-main"><span class="m-cell-title">防剧透保护模式</span><span class="m-cell-sub">拦截可能剧透未揭露真相的联网查询</span></div>
            <input id="m-wr-anti-spoiler" type="checkbox" ${wr.antiSpoilerMode !== false ? "checked" : ""} ${wr.enabled ? "" : "disabled"}>
          </label>
        </div>
        <div class="m-card-group" style="padding: 13px;">
          <div class="m-form-stack">
            <div class="m-field">
              <label class="m-label" for="m-wr-preferred">优先参考网站（可选，每行一个域名）</label>
              <textarea id="m-wr-preferred" class="m-textarea" style="min-height: 82px;" placeholder="留空表示不限站点，例如：&#10;zh.wikipedia.org&#10;moegirl.org.cn">${esc((wr.preferredWebsites || []).join('\n'))}</textarea>
            </div>
          </div>
        </div>
        ${allCards.length ? `
          <div class="m-group-title">单作品联网覆盖（允许 / 禁止 / 跟随默认）</div>
          <div class="m-card-group" data-wr-per-work-section>
            ${allCards.slice(0, 10).map((c) => {
              const rt = c.runtimeId || (c.systemId === "coop" || c.protocol === "lw-work/v1" ? "cooperative-rp-runtime" : c.systemId === "agent-tavern" ? "agent-tavern" : "sillytavern");
              const wid = c.workId || c.id;
              const gKey = `${rt}:${wid}`;
              const cur = Object.prototype.hasOwnProperty.call(grants, gKey) ? grants[gKey] : null;
              const curVal = cur === true ? "allow" : cur === false ? "deny" : "default";
              const dupTitle = allCards.some((o) => o !== c && String(o.title || "").trim() === String(c.title || "").trim());
              const engShort = rt === "agent-tavern" ? "AT · Beta" : rt === "cooperative-rp-runtime" ? "LW" : "ST";
              const displayTitle = dupTitle ? `${c.title}（${engShort}）` : c.title;
              return `
                <div class="m-cell" style="flex-direction: column; align-items: stretch; gap: 6px;">
                  <span class="m-cell-title" style="font-size: 13px;">${esc(displayTitle)}</span>
                  <div style="display: flex; gap: 6px;">
                    <button type="button" class="m-pill-btn ${curVal === "allow" ? "is-primary" : ""}" style="min-height:28px;font-size:11.5px;" data-action="wr-grant-work" data-runtime-id="${esc(rt)}" data-work-id="${esc(wid)}" data-grant="allow">允许</button>
                    <button type="button" class="m-pill-btn ${curVal === "deny" ? "is-primary" : ""}" style="min-height:28px;font-size:11.5px;" data-action="wr-grant-work" data-runtime-id="${esc(rt)}" data-work-id="${esc(wid)}" data-grant="deny">禁止</button>
                    <button type="button" class="m-pill-btn ${curVal === "default" ? "is-primary" : ""}" style="min-height:28px;font-size:11.5px;" data-action="wr-grant-work" data-runtime-id="${esc(rt)}" data-work-id="${esc(wid)}" data-grant="default">跟随默认</button>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        ` : ""}
        <div class="m-card-group" style="padding: 13px;">
          <div class="m-form-stack">
            <strong style="font-size: 13.5px;">检索诊断与来源引用测试</strong>
            <div class="m-field">
              <label class="m-label" for="m-wr-test-query">测试关键词</label>
              <input id="m-wr-test-query" class="m-text-input" value="${esc(wr.testQuery || "")}" placeholder="例如：维多利亚时代煤气灯 蒸汽朋克">
            </div>
            <button type="button" class="m-btn-secondary" style="width: 100%;" data-action="wr-test-search" ${wr.testing ? "disabled" : ""}>${wr.testing ? "正在联网检索…" : "测试检索并查看来源引用"}</button>
            ${cites.length ? `
              <div style="display:flex;flex-direction:column;gap:8px;padding-top:4px;">
                ${cites.map((c) => `
                  <div style="padding:10px;border-radius:11px;background:var(--bg-surface);display:flex;flex-direction:column;gap:4px;">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <strong style="font-size:12.5px;color:var(--text-primary);">${esc(c.title || c.domain || "参考来源")}</strong>
                      ${c.domain ? `<span class="m-tag">${esc(c.domain)}</span>` : ""}
                      ${c.cached ? `<span class="m-tag m-tag--moss">命中缓存</span>` : ""}
                    </div>
                    ${c.excerpt ? `<span style="font-size:12px;color:var(--text-secondary);line-height:1.5;">${esc(c.excerpt)}</span>` : ""}
                    ${c.sourceUrl ? `<span style="font-size:11px;color:var(--text-muted);word-break:break-all;">${esc(c.sourceUrl)}</span>` : ""}
                  </div>
                `).join("")}
              </div>
            ` : `<span class="m-cell-sub">点击上方按钮可测试当前网络的搜索可用性与结构化 citations 输出。</span>`}
          </div>
        </div>
      `;
      footerHTML = `<button type="button" class="m-btn-primary" style="width: 100%;" data-action="plugin-save-config" data-plugin="web-research">保存联网检索配置</button>`;
    } else if (p.id === "plg-vision-bridge") {
      const vb = state.visionBridge || {};
      bodyHTML = `
        <span class="m-save-pill ${state.pluginVerified?.["plg-vision-bridge"] ? "is-moss" : "is-warm"}">${state.pluginVerified?.["plg-vision-bridge"] ? "已验证 · 识图测试通过" : "已保存 · 尚未选图测试"}</span>
        <div class="m-card-group" style="padding: 13px;">
          <div class="m-form-stack">
            <div class="m-field"><label class="m-label" for="m-vb-strategy">介入策略</label>
              <select id="m-vb-strategy" class="m-select">
                <option value="auto-when-text-only" ${(vb.strategy || "auto-when-text-only") === "auto-when-text-only" ? "selected" : ""}>仅在默认模型不支持识图时转述（推荐）</option>
                <option value="always" ${vb.strategy === "always" ? "selected" : ""}>始终由识图桥统一转述图片</option>
                <option value="off" ${vb.strategy === "off" ? "selected" : ""}>暂停自动介入</option>
              </select>
            </div>
            <div class="m-field"><label class="m-label" for="m-vb-provider">视觉接口协议</label>
              <select id="m-vb-provider" class="m-select">
                <option value="openai-compatible" ${(vb.provider || "openai-compatible") === "openai-compatible" ? "selected" : ""}>OpenAI 兼容多模态</option>
                <option value="anthropic" ${vb.provider === "anthropic" ? "selected" : ""}>Anthropic Vision</option>
                <option value="gemini" ${vb.provider === "gemini" ? "selected" : ""}>Google Gemini Vision</option>
              </select>
            </div>
            <div class="m-field"><label class="m-label" for="m-vb-endpoint">接口地址</label><input id="m-vb-endpoint" class="m-text-input" value="${esc(vb.endpoint || "")}" placeholder="https://api.example.com/v1"></div>
            <div class="m-field"><label class="m-label" for="m-vb-model">多模态模型 ID</label><input id="m-vb-model" class="m-text-input" value="${esc(vb.model || "")}" placeholder="如 gpt-4o-mini / gemini-2.5-flash"></div>
            <div class="m-field"><label class="m-label" for="m-vb-key">API 密钥（${vb.keyState === "configured" ? "已保存，留空不变" : "留空不变"}）</label>
              <div style="display:flex;gap:6px;">
                <input id="m-vb-key" type="password" class="m-text-input" placeholder="••••••••">
                ${vb.keyState === "configured" ? `<button type="button" class="m-pill-btn" style="flex:none;" data-action="vb-clear-key">清除密钥</button>` : ""}
              </div>
            </div>
          </div>
        </div>
        <div class="m-card-group" style="padding: 13px;">
          <div class="m-form-stack">
            <strong style="font-size: 13.5px;">选图测试识图（支持 SHA-256 去重缓存）</strong>
            <div class="m-field"><label class="m-label" for="m-vb-purpose">识别用途</label>
              <select id="m-vb-purpose" class="m-select">
                <option value="workshop-description" ${vb.testPurpose !== "play" ? "selected" : ""}>工坊外貌与场景描述（提取画风、衣着与细节）</option>
                <option value="play" ${vb.testPurpose === "play" ? "selected" : ""}>游玩画面转述（发给纯文本主笔模型）</option>
              </select>
            </div>
            <button type="button" class="m-btn-secondary" style="width: 100%;" data-action="vb-test-pick" ${vb.testing ? "disabled" : ""}>${vb.testing ? "正在识图分析…" : "选择本地图片测试识图"}</button>
            <input type="file" id="m-vb-test-file-input" accept="image/png,image/jpeg,image/webp" hidden>
            ${vb.testResult ? `<div style="padding:10px;border-radius:10px;background:var(--bg-surface);font-size:12px;color:var(--text-primary);line-height:1.55;white-space:pre-wrap;">${esc(vb.testResult)}</div>` : `<span class="m-cell-sub">同图同配置重复识别时自动命中 SHA-256 本地缓存，零额外 Token 消耗。</span>`}
          </div>
        </div>
      `;
      footerHTML = `<button type="button" class="m-btn-primary" style="width: 100%;" data-action="plugin-save-config" data-plugin="vision-bridge">保存识图桥接配置</button>`;
    } else if (p.id === "plg-lw-trainer") {
      bodyHTML = `
        <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 6px;">
          <strong style="font-size: 13.5px;">Living-World 可选微调器（默认关闭）</strong>
          <span style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.6;">
            开启后，在 Living-World 游玩页左下角「+」菜单内提供「风灵月影」面板，支持可撤销的硬账微调与下回合命运干涉；不影响 ST/AT 卡，且关闭时彻底隐身。
          </span>
        </div>
      `;
    } else if (p.id === "plg-dsh-context") {
      const snap = state.contextInsightSnapshot || {};
      const summary = snap.sevenDay || state.contextInsight?.sevenDay || state.contextInsightSevenDay || null;
      const sess = snap.session || null;
      const last = sess?.latest || sess?.lastTurn || null;
      const bd = last?.breakdown || sess?.breakdown || null;
      const modColors = { system: "#6366f1", constant: "#10b981", triggered: "#f59e0b", memory: "#8b5cf6", history: "#3b82f6", state: "#ec4899", tools: "#64748b", unknown: "#94a3b8" };
      const defaultMods = [
        { id: "system", label: "系统与人设" },
        { id: "constant", label: "常驻世界书" },
        { id: "triggered", label: "触发世界书" },
        { id: "memory", label: "记忆档案" },
        { id: "history", label: "对话历史" },
        { id: "state", label: "状态与账本" },
        { id: "tools", label: "工具与协议" }
      ];
      const rawMods = Array.isArray(bd?.modules) ? bd.modules : [];
      const hasRealBd = rawMods.some((m) => Number(m?.tokens || 0) > 0);
      const bdModules = hasRealBd
        ? rawMods.filter((m) => Number(m?.tokens || 0) > 0)
        : defaultMods.map((d) => ({ ...d, tokens: 0, share: 0 }));
      const totalModTokens = bdModules.reduce((acc, m) => acc + Math.max(0, Number(m?.tokens || 0)), 0) || 1;
      const bdBasisLabel = !hasRealBd ? "等待首轮发包" : bd?.basis === "segments" ? "精确分段统计" : bd?.basis === "unattributed" ? "无法拆分来源" : "估算分布";
      const bdTop5 = Array.isArray(bd?.top5) ? bd.top5.slice(0, 5) : [];
      const maxModTokens = Math.max(1, ...bdModules.map((m) => Number(m?.tokens || 0)));
      const totals = summary?.totals || { totalPromptTokens: 0, totalCachedTokens: 0, totalCompletionTokens: 0, cacheHitRate: null, avgCacheHitRate: null, turnCount: 0 };
      const cacheSummary = formatSevenDayCacheSummary(totals);
      const totalPrompt = cacheSummary.totalPromptTokens;
      const totalCached = cacheSummary.reported ? cacheSummary.cachedTokens : 0;
      const totalCompletion = cacheSummary.totalCompletionTokens;
      const totalAll = cacheSummary.totalAllTokens;
      const hitPct = cacheSummary.reported ? cacheSummary.ratePct : 0;
      const circ = 2 * Math.PI * 36;
      const dash = cacheSummary.reported ? Math.round((Math.min(100, Math.max(0, hitPct)) / 100) * circ) : 0;
      const cachedShare = cacheSummary.cachedShare;
      const promptShare = cacheSummary.uncachedMeasuredShare;
      const unreportedShare = cacheSummary.unreportedPromptShare;
      const outputShare = cacheSummary.completionShare;
      const days = Array.isArray(summary?.days) ? summary.days : [];
      const maxDay = Math.max(1, ...days.map((d) => Number(d.totalPromptTokens || 0) + Number(d.totalCompletionTokens || 0)));
      const byScene = summary?.byScene || {};
      const sceneList = [
        { key: "st", label: "SillyTavern" },
        { key: "at", label: "Agent-Tavern" },
        { key: "lw", label: "Living-World" },
        { key: "workshop", label: "工坊助手" }
      ];
      const maxSceneTok = Math.max(1, ...sceneList.map((s) => Number(byScene[s.key]?.totalPromptTokens || 0) + Number(byScene[s.key]?.totalCompletionTokens || 0)));
      const fmtK = (n) => n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n || 0));
      bodyHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <span class="m-save-pill is-accent">${totals.turnCount ? `已统计 ${totals.turnCount} 轮真实调用` : "实时监听本机发包回执"}</span>
          <button type="button" class="m-pill-btn" style="min-height:32px;font-size:12px;" data-action="context-refresh-mobile">刷新统计</button>
        </div>
        <div class="m-ctx-dashboard" data-context-statistics>
          <div class="m-ctx-ring-row">
            <div class="m-ctx-ring-box">
              <svg viewBox="0 0 88 88" width="88" height="88" aria-hidden="true">
                <circle class="m-ctx-ring-track" cx="44" cy="44" r="36" />
                <circle class="m-ctx-ring-val" cx="44" cy="44" r="36" stroke-dasharray="${dash} ${Math.round(circ)}" transform="rotate(-90 44 44)" />
              </svg>
              <div class="m-ctx-ring-center">
                <strong>${cacheSummary.rateText}</strong>
                <span aria-label="输入缓存命中率">输入缓存<br>命中率</span>
                ${cacheSummary.coverageText ? `<span style="font-size: 9.5px; color: var(--text-muted);">${esc(cacheSummary.coverageText)}</span>` : ""}
              </div>
            </div>
            <div class="m-ctx-kpi-col">
              <div class="m-ctx-kpi-item"><span>近 7 天已采样调用</span><strong>${cacheSummary.turnCount}</strong></div>
              <div class="m-ctx-kpi-item"><span>总 Token 消耗</span><strong>${fmtK(totalAll)}</strong></div>
              <div class="m-ctx-kpi-item"><span>命中缓存 Token</span><strong>${cacheSummary.reported ? fmtK(totalCached) : cacheSummary.cachedTokensText}</strong></div>
            </div>
          </div>
          <div class="m-ctx-stack-wrap">
            <div style="display: flex; justify-content: space-between; flex-wrap: wrap; gap: 2px 8px; font-size: 11.5px; color: var(--text-muted);">
              <span>近 7 天总用量构成（含输出）</span>
              <span>${totalAll > 0 ? `缓存输入 ${cachedShare}% · 已报未命中 ${promptShare}%${unreportedShare > 0 ? ` · 未报告输入 ${unreportedShare}%` : ""} · 输出 ${outputShare}%` : "推进一轮后自动统计"}</span>
            </div>
            <div class="m-ctx-stacked-bar">
              <span class="m-ctx-seg-cached" style="width:${cachedShare}%;"></span>
              <span class="m-ctx-seg-prompt" style="width:${promptShare}%;"></span>
              ${unreportedShare > 0 ? `<span class="m-ctx-seg-unreported" style="width:${unreportedShare}%;background:var(--border-strong);"></span>` : ""}
              <span class="m-ctx-seg-output" style="width:${outputShare}%;"></span>
            </div>
          </div>
          ${days.length ? `
            <div class="m-ctx-7d-row">
              ${days.map((d) => {
                const tok = Number(d.totalPromptTokens || 0) + Number(d.totalCompletionTokens || 0);
                const h = tok > 0 ? Math.max(8, Math.round((tok / maxDay) * 100)) : 4;
                return `<div class="m-ctx-7d-col"><div class="m-ctx-7d-bar" style="height:${h}%;"></div><span>${esc(String(d.day || d.date || "").slice(5))}</span></div>`;
              }).join("")}
            </div>
          ` : `<p class="m-empty-inline-hint" style="margin: 0;">开始真实游玩或工坊对话后，自动绘制近 7 天每日 Token 趋势柱状图。</p>`}
        </div>

        <div class="m-card-group" style="padding: 13px; display: flex; flex-direction: column; gap: 10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <strong style="font-size: 13.5px;">最近一轮 7 类输入分项构成</strong>
            <span class="m-tag">${bdBasisLabel}</span>
          </div>
          <div class="m-ctx-mod-stacked-bar" aria-label="7 类输入构成比例条">
            ${hasRealBd
              ? bdModules.map((m) => {
                  const w = Math.max(2, Math.round((Number(m.tokens || 0) / totalModTokens) * 100));
                  const color = modColors[m.id || m.key] || "#64748b";
                  return `<span style="width:${w}%;background:${color};"></span>`;
                }).join("")
              : `<span style="width:100%;background:var(--border-subtle);"></span>`}
          </div>
          <div class="m-ctx-mod-list">
            ${bdModules.map((m) => {
              const sharePct = Math.round(Number(m.share ?? m.ratio ?? 0) * 100);
              const barW = hasRealBd ? Math.max(4, Math.round((Number(m.tokens || 0) / maxModTokens) * 100)) : 0;
              const color = modColors[m.id || m.key] || "#64748b";
              return `
                <div class="m-ctx-mod-row">
                  <div class="m-ctx-mod-head">
                    <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:7px;height:7px;border-radius:999px;background:${color};flex:none;"></span>${esc(m.label || m.id || m.key)}</span>
                    <strong>${hasRealBd ? `${fmtK(m.tokens)} · ${sharePct}%` : "—"}</strong>
                  </div>
                  <div class="m-ctx-mod-track"><div class="m-ctx-mod-fill" style="width:${barW}%;background:${color};"></div></div>
                </div>
              `;
            }).join("")}
          </div>
          ${bdTop5.length ? `
            <div style="padding-top: 8px; border-top: 1px solid var(--hairline); display:flex; flex-direction:column; gap:5px;">
              <span style="font-size: 11.5px; color: var(--text-muted);">单轮占用前 ${bdTop5.length} 项</span>
              ${bdTop5.map((t, i) => `<div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;"><span style="color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${i + 1}. ${esc(t.label || t.group)}</span><strong style="flex:none;">${fmtK(t.tokens)}</strong></div>`).join("")}
            </div>
          ` : `<span class="m-cell-sub">完成一轮真实发包后，此处展示每一类区块的实际占比与 Top 5 占用大户。</span>`}
        </div>

        <div class="m-card-group" style="padding: 13px; display: flex; flex-direction: column; gap: 9px;">
          <strong style="font-size: 13.5px;">分引擎近 7 天真实占用</strong>
          <div class="m-ctx-mod-list">
            ${sceneList.map((s) => {
              const row = byScene[s.key] || {};
              const tok = Number(row.totalPromptTokens || 0) + Number(row.totalCompletionTokens || 0);
              const w = tok > 0 ? Math.max(4, Math.round((tok / maxSceneTok) * 100)) : 0;
              return `
                <div class="m-ctx-mod-row">
                  <div class="m-ctx-mod-head">
                    <span>${esc(s.label)}</span>
                    <strong>${fmtK(tok)} · ${Number(row.turnCount || 0)} 轮</strong>
                  </div>
                  <div class="m-ctx-mod-track"><div class="m-ctx-mod-fill" style="width:${w}%; opacity:0.75;"></div></div>
                </div>
              `;
            }).join("")}
          </div>
        </div>

        <div class="m-group-title">前台显示与预警设置</div>
        <div class="m-card-group" data-dsh-meter-policy="always-on-when-enabled">
          <div class="m-cell">
            <div class="m-cell-main">
              <span class="m-cell-title">输入岛占用圆环与缓存命中率胶囊</span>
              <span class="m-cell-sub">开启本插件后自动展示；关闭右上角插件总开关即可整体隐藏。</span>
            </div>
            <span class="m-tag m-tag--accent">随插件启停</span>
          </div>
          <div class="m-cell">
            <div class="m-cell-main">
              <span class="m-cell-title">高占用红色预警阈值 · <strong id="m-ctx-warn-val" style="color:var(--accent);">${Number(state.dshContextWarnPct || 80)}%</strong></span>
              <input type="range" min="50" max="95" step="5" value="${Number(state.dshContextWarnPct || 80)}" data-range="ctx-warn" style="width: 100%; margin-top: 6px;">
            </div>
          </div>
        </div>
      `;
      footerHTML = `<button type="button" class="m-btn-primary" style="width: 100%;" data-action="plugin-save-config" data-plugin="context">保存预警阈值设置</button>`;
    } else {
      bodyHTML = `<div>此插件暂无可配置项目</div>`;
    }

    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回">${SVG.back}</button></div>
        <div class="m-topbar-center"><h1 class="m-topbar-title">${esc(cleanPluginName(p))}</h1></div>
        <div class="m-topbar-right"><button type="button" class="m-switch ${p.enabled ? "is-on" : ""}" role="switch" aria-checked="${Boolean(p.enabled)}" aria-label="${esc(cleanPluginName(p))}" data-action="toggle-plugin-enabled" data-plg-id="${esc(p.id)}"></button></div>
      </header>
      <div class="m-scroll"><div class="m-pad">${bodyHTML}</div></div>
      ${footerHTML ? `<footer class="m-page-footer">${footerHTML}</footer>` : ""}
    `;
  }

  // ==================== SETTINGS (玩家人设 + 供应商详情 + 完整外观 + 恢复点备份) ====================
  function renderCardPermissionsDetails(ctx, card, { compact = false, bare = false } = {}) {
    const { state, esc } = ctx;
    if (!card) return "";
    const play = state.host?.snapshots?.[card.id] || null;
    const grants = state.cardGrantsById?.[card.id] || {};
    const cardCaps = card?.cardCapabilities || normalizeCardCapabilities(play?.cardCapabilities);
    const remoteState = cardCaps?.states?.remote_script || '';
    const remoteRisk = buildRemoteScriptRiskSummary(cardCaps);
    const showRemote = Boolean(card && ['needsApproval', 'allowed', 'denied'].includes(remoteState) && (remoteRisk.domains.length > 0 || remoteState === 'allowed'));
    const autoSendState = cardCaps?.states?.auto_send_message || '';
    const autoSendRisk = buildAutoSendRiskSummary();
    const showAutoSend = Boolean(card && ['needsApproval', 'allowed', 'denied'].includes(autoSendState));
    const staticDiag = card?.runtimeId === 'sillytavern' ? normalizePendingRemoteDiagnostics(play) : null;
    const isSt = card?.runtimeId === 'sillytavern';
    const stSessionTemplate = play?.stShellState?.compiled?.sessionTemplate;
    const hasTemplateToggle = Boolean(!state.host?.trial && (play?.originalUi?.templates?.length || (stSessionTemplate && !stSessionTemplate.displaySource)));
    const hasCardUiIdentity = Boolean(state.host?.snapshots?.[card.id]?.cardUiIdentity);
    const shouldShow = Boolean(cardCaps || showRemote || showAutoSend || staticDiag || isSt || hasTemplateToggle || hasCardUiIdentity);
    if (!shouldShow) return "";
    const greenTags = cardCaps
      ? [
          ['card_iframe', '卡内面板'],
          ['static_media', '静态媒体'],
          ['script.rollPool', '模板骰池'],
          ['mvu.submit_update', '变量提交']
        ]
          .filter(([k]) => !isPermanentLockedCapability(k) && cardCaps.states?.[k])
          .map(([k, lbl]) => `${lbl}：${CAPABILITY_STATE_LABELS[cardCaps.states[k]] || cardCaps.states[k]}`)
      : [];
    const mvuKey = `sillytavern::${card.workId || card.id}`;
    const mvu = isSt ? (state.stMvuGrantByWork?.[mvuKey] || null) : null;
    const mvuStatusText = !mvu || mvu.loading
      ? '正在读取授权状态…'
      : mvu.unsupported
        ? '当前底座未启用同进程变量提交授权'
        : mvu.enabled
          ? (mvu.version === 2 ? '已授权 · 联合交付（v2）' : '已授权 · 函数工具（v1）')
          : '未开启（默认关闭）';
    const rp = isSt ? (state.stRollPoolGrantByWork?.[mvuKey] || null) : null;
    const needRpRead = isSt && (!cardCaps || !canUseRollPoolProjection(cardCaps, play));
    const rpEnabled = rp?.loaded ? Boolean(rp.enabled) : (!needRpRead && cardCaps?.states?.['script.rollPool'] === 'allowed');
    const rpStatus = !rp || rp.loading
      ? (needRpRead ? '正在读取骰池授权…' : (rpEnabled ? '默认已放行（v1）' : '未开启'))
      : rp.unsupported ? '当前底座不支持模板骰池' : (rp.enabled ? `已授权（v${rp.version || 1}）` : '已撤销 / 未开启');
    const stScriptCap = isSt && state.host?.stScriptUpdater === true;
    const scState = stScriptCap ? (state.stScriptGrantByWork?.[mvuKey] || null) : null;
    const scUnsupported = Boolean(cardCaps && cardCaps.states?.['script.events'] === 'unsupported' && cardCaps.states?.generateRaw === 'unsupported');
    const summaryLabel = compact ? "单卡例外权限与脚本授权" : `当前角色卡的界面与脚本权限（与变量提交授权独立） · ${esc(card.title)}`;
    const innerHTML = `
          ${cardCaps ? `
            <div id="m-card-capabilities-overview" data-default-sandbox="${cardCaps.defaultSandbox}" style="padding: 12px; border-top: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: 6px;">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                <span class="m-cell-title">能力状态摘要</span>
                <span class="m-tag">${cardCaps.defaultSandbox ? '默认沙箱开' : '默认沙箱关'}</span>
              </div>
              ${greenTags.length ? `<div style="display: flex; flex-wrap: wrap; gap: 5px;">${greenTags.map(t => `<span class="m-tag">${esc(t)}</span>`).join('')}</div>` : ''}
              <span class="m-cell-sub">凭据、其他作品、本机文件、命令行与未注册模块永久锁死，不提供授权按钮。</span>
            </div>
          ` : ''}
          ${(() => {
            const ea = normalizeCardExternalAccess(cardCaps);
            const canCardExternal = Boolean(ea.supported && !state.host?.trial && (state.host?.snapshots?.[card.id]?.cardUiIdentity || card.workId));
            return `
          <div id="m-card-external-access-panel" data-card-external-access-panel data-supported="${ea.supported}" data-effective-mode="${esc(ea.effectiveMode)}" data-override="${esc(ea.override)}" style="padding: 12px; border-top: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: 8px;">
            <span class="m-cell-title">原作外部访问（本作品）</span>
            <span class="m-cell-sub">${esc(formatCardExternalAccessSummary(ea))}</span>
            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
              <button type="button" class="m-pill-btn" data-action="card-external-access-decide" data-card-id="${esc(card.id)}" data-mode="follow" ${!canCardExternal || ea.override === 'follow' ? 'disabled' : ''}>跟随全局</button>
              <button type="button" class="m-pill-btn" data-action="card-external-access-decide" data-card-id="${esc(card.id)}" data-mode="restricted" ${!canCardExternal || ea.override === 'restricted' ? 'disabled' : ''}>限制外部访问</button>
              <button type="button" class="m-pill-btn" data-action="card-external-access-decide" data-card-id="${esc(card.id)}" data-mode="public" ${!canCardExternal || ea.override === 'public' ? 'disabled' : ''}>全部解除</button>
            </div>
          </div>`;
          })()}
          ${showRemote ? `
            <div id="m-card-remote-script-panel" data-remote-script-state="${esc(remoteState)}" style="padding: 12px; border-top: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: 8px;">
              <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
                <span class="m-cell-title">${esc(remoteRisk.title)}</span>
                <span class="m-tag" data-remote-script-status="${esc(remoteState)}">${esc(CAPABILITY_STATE_LABELS[remoteState] || remoteState)}</span>
              </div>
              <span class="m-cell-sub">${esc(remoteRisk.riskText)}</span>
              <div style="display: flex; flex-wrap: wrap; gap: 5px;" data-remote-script-domains>${remoteRisk.domains.map(d => `<code class="m-tag">${esc(d)}</code>`).join('')}</div>
              <span class="m-cell-sub">${esc(remoteRisk.isolationPromise)}</span>
              <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                <button type="button" class="m-pill-btn ${remoteState === 'allowed' ? 'is-primary' : ''}" data-action="card-remote-script-decide" data-card-id="${esc(card.id)}" data-allow="true" ${!remoteRisk.canApprove ? 'disabled' : ''}>一键信任本卡全部外链</button>
                <button type="button" class="m-pill-btn" data-action="card-remote-script-decide" data-card-id="${esc(card.id)}" data-allow="false" ${remoteState !== 'allowed' ? 'disabled' : ''}>撤销本卡外链信任</button>
              </div>
            </div>
          ` : ''}
          ${staticDiag ? `
            <div id="m-card-static-remote-diag-panel" data-static-diag-count="${staticDiag.scripts.length}" style="padding: 12px; border-top: 1px dashed var(--border-subtle); display: flex; flex-direction: column; gap: 6px;">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                <span class="m-cell-title">离线静态外链脚本线索（仅诊断）</span>
                <span class="m-tag">${staticDiag.domains.length} 域名 · ${staticDiag.scripts.length} 条</span>
              </div>
              <span class="m-cell-sub">离线静态扫描发现的外链线索，不执行、不请求，不会自动进入授权白名单，授权或撤权均不改写本清单。</span>
              ${staticDiag.domains.length ? `<div style="display: flex; flex-wrap: wrap; gap: 5px;" data-static-remote-domains>${staticDiag.domains.map(d => `<code class="m-tag">${esc(d)}</code>`).join('')}</div>` : ''}
              ${staticDiag.scripts.length ? `
                <details style="margin-top: 2px;">
                  <summary style="font-size: 12px; cursor: pointer;">查看静态线索明细（${staticDiag.scripts.length} 条）</summary>
                  <div style="display: flex; flex-direction: column; gap: 4px; max-height: 160px; overflow-y: auto; padding-top: 6px;" data-static-remote-scripts>
                    ${staticDiag.scripts.slice(0, 60).map(it => `
                      <div style="font-size: 12px; padding: 5px 7px; border-radius: 6px; border: 1px solid var(--border-subtle);">
                        <div><code>${esc(it.domain || '—')}</code> · ${esc(PENDING_REMOTE_KIND_LABELS[it.kind] || it.kind)} · ${esc(it.source || 'card')}</div>
                        <div style="color: var(--text-muted); overflow-wrap: anywhere;">${esc(it.url || '')}</div>
                      </div>
                    `).join('')}
                  </div>
                </details>
              ` : ''}
            </div>
          ` : ''}
          ${showAutoSend ? `
            <div id="m-card-auto-send-panel" data-auto-send-state="${esc(autoSendState)}" style="padding: 12px; border-top: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: 8px;">
              <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
                <span class="m-cell-title">${esc(autoSendRisk.title)}</span>
                <span class="m-tag" data-auto-send-status="${esc(autoSendState)}">${esc(CAPABILITY_STATE_LABELS[autoSendState] || autoSendState)}</span>
              </div>
              <span class="m-cell-sub">${esc(autoSendRisk.riskText)}</span>
              <span class="m-cell-sub">${esc(autoSendRisk.isolationPromise)}</span>
              <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                <button type="button" class="m-pill-btn ${autoSendState === 'allowed' ? 'is-primary' : ''}" data-action="card-auto-send-decide" data-card-id="${esc(card.id)}" data-allow="true">允许自动发送（产生费用）</button>
                <button type="button" class="m-pill-btn" data-action="card-auto-send-decide" data-card-id="${esc(card.id)}" data-allow="false" ${autoSendState !== 'allowed' ? 'disabled' : ''}>撤销自动发送</button>
              </div>
            </div>
          ` : ''}
          ${isSt ? `
            <div id="m-st-mvu-grant-panel" data-work-id="${esc(card.workId || card.id)}" style="padding: 12px; border-top: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: 8px;">
              <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
                <div class="m-cell-main">
                  <span class="m-cell-title">ST 变量提交授权</span>
                  <span class="m-cell-sub">与下方卡内界面/脚本权限独立；按协议版本逐卡确认。</span>
                </div>
                <span class="m-tag" data-st-mvu-status="${esc(mvu?.enabled ? `v${mvu.version || 1}` : 'off')}">${esc(mvuStatusText)}</span>
              </div>
              ${mvu?.stale ? `<div class="m-perm-notice" role="status"><span>卡片内容或版本已更新，已重新读取卡片凭据，请重新确认授权。</span></div>` : ''}
              ${mvu?.error && !mvu?.unsupported ? `<div class="m-perm-notice" role="status"><span>${esc(mvu.error)}</span></div>` : ''}
              ${!mvu?.unsupported ? `
                <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                  <button type="button" class="m-pill-btn ${mvu?.enabled && mvu?.version === 1 ? 'is-primary' : ''}" data-action="st-mvu-grant-decide" data-card-id="${esc(card.id)}" data-allow="true" data-version="1" ${mvu?.busy ? 'disabled' : ''}>函数工具 v1</button>
                  <button type="button" class="m-pill-btn ${mvu?.enabled && mvu?.version === 2 ? 'is-primary' : ''}" data-action="st-mvu-grant-decide" data-card-id="${esc(card.id)}" data-allow="true" data-version="2" ${mvu?.busy ? 'disabled' : ''}>联合交付 v2</button>
                  <button type="button" class="m-pill-btn" data-action="st-mvu-grant-decide" data-card-id="${esc(card.id)}" data-allow="false" data-version="" ${mvu?.busy || !mvu?.enabled ? 'disabled' : ''}>撤销授权</button>
                  <button type="button" class="m-pill-btn" data-action="st-mvu-grant-refresh" data-card-id="${esc(card.id)}" ${mvu?.busy ? 'disabled' : ''}>刷新</button>
                </div>
              ` : ''}
            </div>
            <div id="m-st-roll-pool-grant-panel" data-work-id="${esc(card.workId || card.id)}" style="padding: 12px; border-top: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: 8px;">
              <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px;">
                <div class="m-cell-main">
                  <span class="m-cell-title">ST 模板骰池授权</span>
                  <span class="m-cell-sub">只读模板骰池；默认安全沙箱放行，可随时单独撤销。</span>
                </div>
                <span class="m-tag" data-st-roll-pool-status="${esc(rpEnabled ? 'on' : 'off')}">${esc(rpStatus)}</span>
              </div>
              ${rp?.stale ? `<div class="m-perm-notice" role="status"><span>卡片或世界书已更新，请重新确认。</span></div>` : ''}
              ${rp?.error && !rp?.unsupported ? `<div class="m-perm-notice" role="status"><span>${esc(rp.error)}</span></div>` : ''}
              ${!rp?.unsupported ? `
                <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                  <button type="button" class="m-pill-btn ${rpEnabled ? 'is-primary' : ''}" data-action="st-roll-pool-grant-decide" data-card-id="${esc(card.id)}" data-allow="true" ${rp?.busy ? 'disabled' : ''}>允许骰池</button>
                  <button type="button" class="m-pill-btn" data-action="st-roll-pool-grant-decide" data-card-id="${esc(card.id)}" data-allow="false" ${rp?.busy || !rpEnabled ? 'disabled' : ''}>撤销骰池</button>
                  <button type="button" class="m-pill-btn" data-action="st-roll-pool-grant-refresh" data-card-id="${esc(card.id)}" ${rp?.busy ? 'disabled' : ''}>刷新</button>
                </div>
              ` : ''}
            </div>
            ${stScriptCap ? `
              <div id="m-st-script-grant-panel" data-work-id="${esc(card.workId || card.id)}" style="padding: 12px; border-top: 1px solid var(--border-subtle); display: flex; flex-direction: column; gap: 8px;">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                  <span class="m-cell-title">卡内后台事件脚本与独立模型调用</span>
                  <button type="button" class="m-pill-btn" data-action="st-script-grant-refresh" data-card-id="${esc(card.id)}" ${scState?.busy ? 'disabled' : ''}>刷新</button>
                </div>
                ${(scState?.unsupported || (scUnsupported && !(scState?.scripts?.length))) ? `
                  <span class="m-cell-sub" data-st-script-unsupported="true">当前卡片未启用后台事件脚本或独立模型调用，无需额外授权。</span>
                ` : scState?.loading ? `
                  <span class="m-cell-sub">正在读取本地事件脚本授权状态…</span>
                ` : scState?.error ? `
                  <div class="m-perm-notice" role="status"><span>${esc(scState.error)}</span></div>
                ` : !(scState?.scripts?.length) ? `
                  <span class="m-cell-sub" data-st-script-unsupported="true">当前卡片未声明可授权的本地事件更新器脚本。</span>
                ` : scState.scripts.map((sc, sIdx) => {
                  const updState = sc.update.state;
                  const genState = sc.generate.state;
                  const modelSel = sc.generate.terms?.modelSelection || scState.modelSelection;
                  const modelLabel = modelSel ? `${modelSel.provider || ''} / ${modelSel.model || ''}` : '跟随当前配置模型';
                  return `
                    <div data-st-script-item="${esc(sc.scriptId)}" style="display: flex; flex-direction: column; gap: 8px; padding: 8px; border-radius: 8px; border: 1px solid var(--border-subtle);">
                      <strong style="font-size: 12.5px;">${esc(sc.title)}</strong>
                      <div data-st-script-cap="script.update" style="display: flex; flex-direction: column; gap: 6px;">
                        <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                          <span style="font-size: 12px; font-weight: 600;">1. 事件写变量（script.update）</span>
                          <span class="m-tag" data-st-script-update-status="${esc(updState)}">${esc(CAPABILITY_STATE_LABELS[updState] || updState)}</span>
                        </div>
                        ${updState === 'unsupported' ? `<span class="m-cell-sub">此脚本不支持事件写变量。</span>` : `
                          <textarea class="m-text-input" rows="2" data-m-st-script-update-paths="${sIdx}" placeholder="stat.hp">${esc(formatScriptPathsText(sc.update.terms?.paths))}</textarea>
                          <input type="number" class="m-text-input" min="1" max="16" data-m-st-script-update-history="${sIdx}" value="${esc(String(sc.update.terms?.historyLimit ?? 4))}" aria-label="事件历史上限">
                          <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                            <button type="button" class="m-pill-btn ${updState === 'allowed' ? 'is-primary' : ''}" data-action="st-script-grant-decide" data-card-id="${esc(card.id)}" data-script-idx="${sIdx}" data-capability="script.update" data-allow="true" ${scState.busy ? 'disabled' : ''}>授权事件写变量</button>
                            <button type="button" class="m-pill-btn" data-action="st-script-grant-decide" data-card-id="${esc(card.id)}" data-script-idx="${sIdx}" data-capability="script.update" data-allow="false" ${scState.busy || updState !== 'allowed' ? 'disabled' : ''}>撤销事件写变量</button>
                          </div>
                        `}
                      </div>
                      <div data-st-script-cap="script.generate" style="display: flex; flex-direction: column; gap: 6px; padding-top: 6px; border-top: 1px solid var(--border-subtle);">
                        <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                          <span style="font-size: 12px; font-weight: 600;">2. 独立模型代理</span>
                          <span class="m-tag" data-st-script-generate-status="${esc(genState)}">${esc(CAPABILITY_STATE_LABELS[genState] || genState)}</span>
                        </div>
                        ${genState === 'unsupported' ? `<span class="m-cell-sub">当前入口或脚本不支持独立模型代理。</span>` : `
                          <span class="m-cell-sub">模型：${esc(modelLabel)}</span>
                          <textarea class="m-text-input" rows="2" data-m-st-script-gen-paths="${sIdx}" placeholder="stat.hp">${esc(formatScriptPathsText(sc.generate.terms?.paths || sc.update.terms?.paths))}</textarea>
                          <div style="display: flex; gap: 6px;">
                            <input type="number" class="m-text-input" min="1" max="16" data-m-st-script-gen-history="${sIdx}" value="${esc(String(sc.generate.terms?.historyLimit ?? 4))}" aria-label="代理历史上限">
                            <input type="number" class="m-text-input" min="1" max="4096" data-m-st-script-gen-max-tokens="${sIdx}" value="${esc(String(sc.generate.terms?.maxTokens ?? 1024))}" aria-label="代理最大 Token">
                          </div>
                          <div style="display: flex; flex-wrap: wrap; gap: 6px;">
                            <button type="button" class="m-pill-btn ${genState === 'allowed' ? 'is-primary' : ''}" data-action="st-script-grant-decide" data-card-id="${esc(card.id)}" data-script-idx="${sIdx}" data-capability="script.generate" data-allow="true" ${scState.busy ? 'disabled' : ''}>授权独立模型代理</button>
                            <button type="button" class="m-pill-btn" data-action="st-script-grant-decide" data-card-id="${esc(card.id)}" data-script-idx="${sIdx}" data-capability="script.generate" data-allow="false" ${scState.busy || genState !== 'allowed' ? 'disabled' : ''}>撤销独立模型代理</button>
                          </div>
                        `}
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            ` : ''}
          ` : ''}
          ${hasTemplateToggle ? `
            <button type="button" class="m-cell" style="border-top: 1px solid var(--border-subtle);" data-action="toggle-local-templates" data-card-id="${esc(card.id)}" role="switch" aria-checked="${localTemplates(play)}">
              <div class="m-cell-main"><span class="m-cell-title">原卡模板仅运行本地内容</span><span class="m-cell-sub">重新加载界面并跳过模板外链，部分功能可能不可用。不改变其他脚本的授权。</span></div>
              <span class="m-switch ${localTemplates(play) ? 'is-on' : ''}"></span>
            </button>` : ''}
          ${hasCardUiIdentity ? [
            ['card_iframe', '卡内界面与脚本'], ['auto_send_message', '卡内快捷发送'], ['network_fetch', '外部网络资源']
          ].map(([capability, label]) => `<button type="button" class="m-cell" style="border-top: 1px solid var(--border-subtle);" data-action="toggle-card-capability" data-card-id="${esc(card.id)}" data-capability="${capability}" data-allow="${grants[capability] !== true}" role="switch" aria-checked="${grants[capability] === true}"><span class="m-cell-title">${label}</span><span class="m-switch ${grants[capability] === true ? 'is-on' : ''}"></span></button>`).join('') : ''}
    `;
    if (bare) return innerHTML;
    return `
      <div class="m-card-group" style="margin-top: ${compact ? '0' : '8px'};">
        <details class="m-fold m-card-security-details" style="margin: 0; border-radius: 0;">
          <summary style="padding: 11px 12px; font-size: 12.5px; color: var(--text-secondary);">${summaryLabel}</summary>
          ${innerHTML}
        </details>
      </div>
    `;
  }

  function renderAppearanceTabBody(ctx, subTab) {
    const { state, raw, esc, getThemeObj } = ctx;
    const card = state.cards.find(card => card.id === state.activeCardId);
    const grants = state.cardGrantsById?.[card?.id] || {};
    const play = state.host?.snapshots[card?.id];
    const curOpacity = Math.max(0.15, Math.min(0.95, Number(state.customBgOpacity || 0.48)));
    if (subTab === "theme") {
      const resolved = resolveThemeState({
        themeId: state.theme,
        modePref: state.themeModePref,
        prefersDark: detectSystemPrefersDark()
      });
      const modePref = state.themeModePref || resolved.modePref || "light";
      const legacyThemes = (raw.themes || []).filter((t) => t.legacy);
      return `
        <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 10px;">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
            <strong style="font-size: 13.5px;">外观明暗模式</strong>
            <div class="seg-bar rph-mode-seg" style="grid-template-columns: repeat(3, 1fr); min-width: 190px;" role="group" aria-label="浅色深色与跟随系统切换">
              ${THEME_MODE_OPTIONS.map((m) => `<button type="button" class="seg-btn ${modePref === m.id ? "is-active" : ""}" data-action="set-theme-mode" data-mode-val="${m.id}" aria-pressed="${String(modePref === m.id)}">${esc(m.label)}</button>`).join("")}
            </div>
          </div>
          <span style="font-size: 11.5px; color: var(--text-muted);">三套透亮官方主题独立支持浅色 / 深色 / 跟随系统，不强改作者卡片界面。</span>
        </div>
        <div class="m-theme-grid-8">
          ${OFFICIAL_THEME_FAMILIES.map((t) => {
            const pal = resolved.isDark ? t.dark : t.light;
            const isActive = resolved.familyId === t.id;
            return `
            <button type="button" class="m-theme-card ${isActive ? "is-active" : ""}" data-action="set-theme" data-theme-id="${esc(t.id)}" aria-pressed="${String(isActive)}">
              <div class="m-theme-preview-bar" style="background: ${esc(pal.bg)};">
                <span style="width: 34px; height: 9px; border-radius: 999px; background: ${esc(pal.surface)}; border: 1px solid rgba(128,128,128,0.2);"></span>
                <span style="width: 13px; height: 13px; border-radius: 50%; background: ${esc(pal.accent)};"></span>
              </div>
              <strong class="m-theme-card-name">${esc(t.name)} <span style="font-size: 10.5px; color: var(--accent); font-weight: 500;">${esc(t.tag)}</span></strong>
              <span class="m-theme-card-desc">${esc(t.desc)}</span>
            </button>`;
          }).join("")}
        </div>
        ${legacyThemes.length ? `
          <details class="m-fold">
            <summary>更多经典可选配色（${legacyThemes.length}）</summary>
            <div class="m-theme-grid-8" style="margin-top: 8px;">
              ${legacyThemes.map((t) => `
                <button type="button" class="m-theme-card ${state.theme === t.id ? "is-active" : ""}" data-action="set-theme" data-theme-id="${esc(t.id)}">
                  <div class="m-theme-preview-bar" style="background: ${esc(t.bg)};">
                    <span style="width: 34px; height: 9px; border-radius: 999px; background: ${esc(t.surface)}; border: 1px solid rgba(128,128,128,0.2);"></span>
                    <span style="width: 13px; height: 13px; border-radius: 50%; background: ${esc(t.accent)};"></span>
                  </div>
                  <strong class="m-theme-card-name">${esc(t.name)}</strong>
                  <span class="m-theme-card-desc">${esc(t.desc)}</span>
                </button>
              `).join("")}
            </div>
          </details>
        ` : ""}
      `;
    }
    if (subTab === "backdrop") {
      const bgTitle = (() => {
        if (state.customBgEnabled && state.customBgDataUrl) return "自定义底图";
        const pr = getAmbientBackdropById(state.ambientPresetId);
        return pr ? pr.name : "默认星仪";
      })();
      return `
        <div class="m-ambient-panel">
          <div class="m-ambient-head">
            <div class="m-cell-main">
              <span class="m-cell-title">${esc(bgTitle)}</span>
              <span class="m-cell-sub">仅作用于书架、游玩室与封面；编辑区保持实色。</span>
            </div>
            <div class="m-ambient-actions">
              <button type="button" class="m-pill-btn" data-action="ambient-upload-custom">上传图片</button>
              <input type="file" id="m-ambient-upload-input" accept=".png,.jpg,.jpeg,.webp" hidden>
            </div>
          </div>
          <div class="m-ambient-preset-grid">
            <button type="button" class="m-ambient-preset-card ${!state.ambientPresetId && !state.customBgEnabled && !state.customBgDataUrl ? "is-active" : ""}" data-action="select-ambient-preset" data-preset-id="">
              <span class="m-ambient-preset-thumb" style="background-image: url('${getThemeObj(state.theme).mode === "dark" ? brandAsset("assets/brand/play-backdrop-dark.webp") : brandAsset("assets/brand/play-backdrop-light.webp")}');"></span>
              <span>默认星仪</span>
            </button>
            ${state.customBgDataUrl ? `
              <div class="m-ambient-preset-card m-ambient-custom-card ${state.customBgEnabled ? "is-active" : ""}">
                <button type="button" class="m-ambient-custom-select" data-action="ambient-apply-custom" aria-label="选用自定义底图">
                  <span class="m-ambient-preset-thumb" style="background-image: url('${esc(state.customBgDataUrl)}');"></span>
                  <span>自定义</span>
                </button>
                <button type="button" class="m-ambient-remove-btn" data-action="ambient-clear-custom" aria-label="移除自定义底图" title="移除自定义底图">×</button>
              </div>
            ` : ""}
            ${AMBIENT_BACKDROP_PRESETS.map((pr) => `
              <button type="button" class="m-ambient-preset-card ${state.ambientPresetId === pr.id && !state.customBgDataUrl ? "is-active" : ""}" data-action="select-ambient-preset" data-preset-id="${esc(pr.id)}">
                <span class="m-ambient-preset-thumb" style="background-image: url('${pr.src}');"></span>
                <span>${esc(pr.name)}</span>
              </button>
            `).join("")}
          </div>
          <div class="m-ambient-slider-row">
            <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12px;">
              <span style="color: var(--text-secondary);">底图清晰度</span>
              <strong id="m-ambient-opacity-val" class="m-num" style="color: var(--accent);">${Math.round(curOpacity * 100)}%</strong>
            </div>
            <input type="range" min="15" max="95" step="5" value="${Math.round(curOpacity * 100)}" data-range="ambient-opacity" style="width: 100%;">
          </div>
        </div>
      `;
    }
    return `
      <div class="m-card-group">
        <div class="m-cell">
          <div class="m-cell-main"><span class="m-cell-title">正文字号 · <span class="m-num">${state.storySize}px</span></span><input type="range" min="14" max="21" value="${state.storySize}" data-range="story-size" style="width: 100%; margin-top: 6px;"></div>
        </div>
        <div class="m-cell">
          <div class="m-cell-main"><span class="m-cell-title">游玩版式</span><span class="m-cell-sub">轻小说适合长篇阅读，气泡适合对话感</span></div>
          <div style="display: flex; gap: 6px; flex: none;">
            <button type="button" class="m-pill-btn ${state.readingMode === "novel" ? "is-primary" : ""}" data-action="set-reading-mode" data-mode="novel">轻小说</button>
            <button type="button" class="m-pill-btn ${state.readingMode === "bubble" ? "is-primary" : ""}" data-action="set-reading-mode" data-mode="bubble">气泡</button>
          </div>
        </div>
      </div>
      <div class="m-cell" style="padding: 10px 4px; font-size: 12px; color: var(--text-muted);">原卡兼容、沙箱模式与费用防护开关已统一收口至「引擎 → SillyTavern → 原卡兼容」。</div>
    `;
  }

  function renderSettingsPage(ctx, sec) {
    const { state, raw, SVG, esc, getThemeObj, getVisibleCards } = ctx;
    const titleMap = { persona: "玩家人设", models: "模型与密钥", appearance: "阅读外观", host: "连接电脑端", backup: "数据备份与便携迁移", guide: "上手教程与指令指南", help: "反馈与关于" };
    let pageTitle = titleMap[sec] || "设置";
    let pageSub = "";
    let bodyHTML = "";
    let footerHTML = "";
    let topRightHTML = `<div class="m-topbar-right" style="width: 42px;"></div>`;

    if (sec === "persona") {
      topRightHTML = `<div class="m-topbar-right"><button type="button" class="m-icon-btn" data-action="persona-add" aria-label="新建人设" title="新建人设">${SVG.plus}</button></div>`;
      bodyHTML = `
        ${state.personaDirectoryNeedsReload ? `
          <div class="m-card-group" role="status" data-persona-reload-banner style="padding: 12px; display: flex; flex-direction: column; gap: 8px;">
            <span style="font-size: 13px; color: var(--text-secondary);">人设目录尚未同步或已在别处更新，为避免覆盖其他人设，当前保存已暂停。</span>
            <div style="display: flex; justify-content: flex-end;">
              <button type="button" class="m-pill-btn is-primary" data-action="reload-personas">重新读取人设目录</button>
            </div>
          </div>
        ` : ""}
        ${state.userPersonas.map((p) => {
          const isAct = p.id === state.activePersonaId;
          const isEd = state.editingPersonaId === p.id;
          const avObj = p.avatarId ? getPersonaAvatarById(p.avatarId) : null;
          const avSrc = p.avatarDataUrl || (avObj ? avObj.src : brandAsset("assets/brand/xiaobao-v25-avatar.webp"));
          if (isEd) {
            return `
              <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 8px;">
                <div class="m-field">
                  <label class="m-label">选择人设头像</label>
                  <div class="m-persona-avatar-picker">
                    ${PERSONA_AVATAR_PRESETS.map((av) => `
                      <button type="button" class="m-persona-avatar-opt ${!p.avatarDataUrl && p.avatarId === av.id ? "is-active" : ""}" data-action="persona-pick-avatar" data-pid="${esc(p.id)}" data-avatar-id="${esc(av.id)}">
                        <img src="${av.src}" width="36" height="36" alt="${esc(av.name)}">
                        <span>${esc(av.name)}</span>
                      </button>
                    `).join("")}
                    <label class="m-persona-avatar-opt is-upload-tile ${p.avatarDataUrl ? "is-active" : ""}" title="上传自定义头像">
                      <input type="file" accept="image/*" data-persona-upload="${esc(p.id)}" hidden>
                      ${p.avatarDataUrl
                        ? `<img src="${p.avatarDataUrl}" width="36" height="36" alt="自定义头像">`
                        : `<span class="m-avatar-plus-circle">+</span>`}
                      <span>自定义</span>
                    </label>
                  </div>
                </div>
                <div class="m-grid-2">
                  <div class="m-field"><label class="m-label">玩家称呼</label><input class="m-text-input" id="m-p-name" value="${esc(p.name)}"></div>
                  <div class="m-field"><label class="m-label">标签备注</label><input class="m-text-input" id="m-p-tag" value="${esc(p.tag || "")}"></div>
                </div>
                <div class="m-field"><label class="m-label">人设简介</label><textarea class="m-textarea" style="min-height: 68px;" id="m-p-desc">${esc(p.desc || "")}</textarea></div>
                <div style="display: flex; gap: 8px; justify-content: flex-end;">
                  <button type="button" class="m-pill-btn" data-action="persona-cancel">取消</button>
                  <button type="button" class="m-pill-btn is-primary" data-action="persona-save" data-pid="${esc(p.id)}">保存人设</button>
                </div>
              </div>
            `;
          }
          return `
            <div class="m-card-group" data-action="persona-use" data-pid="${esc(p.id)}" style="padding: 12px; display: flex; flex-direction: column; gap: 6px; cursor: pointer; ${isAct ? "border-color: var(--accent); background: color-mix(in srgb, var(--accent) 5%, var(--bg-elevated));" : ""}">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                <div style="display: flex; gap: 8px; align-items: center; min-width: 0; flex-wrap: wrap;">
                  <img class="m-persona-avatar-thumb" src="${avSrc}" width="36" height="36" alt="${esc(p.name)}">
                  <strong style="font-size: 14.5px;">${esc(p.name)}</strong>
                  ${p.tag ? `<span class="m-tag">${esc(p.tag)}</span>` : ""}
                  ${isAct ? `<span class="m-tag m-tag--accent">当前</span>` : ""}
                </div>
                <div style="display: flex; gap: 6px; flex: none;">
                  <button type="button" class="m-line-icon-btn" data-action="persona-edit" data-pid="${esc(p.id)}" aria-label="编辑人设" title="编辑">${SVG.edit}</button>
                  ${state.userPersonas.length > 1 ? `<button type="button" class="m-line-icon-btn m-line-icon-btn--danger" data-action="persona-del" data-pid="${esc(p.id)}" aria-label="删除人设" title="删除">${SVG.trash}</button>` : ""}
                </div>
              </div>
              <div style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.5;">${esc(p.desc || "暂未填写人设描述")}</div>
            </div>
          `;
        }).join("")}
      `;
    } else if (sec === "models") {
      if (state.activeProviderDetailId) {
        const prov = state.providers.find((p) => p.id === state.activeProviderDetailId) || state.providers[0];
        pageTitle = prov?.name || "服务商详情";
        pageSub = "模型与密钥";
        topRightHTML = `<div class="m-topbar-right"><button type="button" class="m-switch ${prov.enabled ? "is-on" : ""}" role="switch" aria-checked="${Boolean(prov.enabled)}" aria-label="启用服务商" data-action="toggle-provider" data-prov-id="${esc(prov.id)}"></button></div>`;
        bodyHTML = `
          ${prov.group !== "builtin" ? `
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
              <span class="m-save-pill">${prov.enabled ? "已启用此服务商" : "已暂停此服务商"}</span>
              <button type="button" class="m-pill-btn" style="color: var(--danger); min-height: 32px; font-size: 12px;" data-action="prov-delete" data-prov-id="${esc(prov.id)}">删除服务商</button>
            </div>
          ` : ""}
          <div class="rph-onboarding-presets" role="group" aria-label="常用服务商快速预填">
            <span class="rph-onboarding-presets-label">${esc(PRODUCT_POSITIONING.setupHint)}</span>
            <div class="rph-preset-chips">
              ${ONBOARDING_PROVIDER_PRESETS.map((pr) => `<button type="button" class="rph-preset-chip" data-action="apply-onboarding-preset" data-preset-id="${esc(pr.id)}"><span>${esc(pr.name)}</span><small>${esc(pr.badge)}</small></button>`).join("")}
            </div>
          </div>
          <div class="m-card-group" style="padding: 13px;">
            <div class="m-form-stack">
              <div class="m-field"><label class="m-label">服务商名称</label><input class="m-text-input" data-prov-field="name" value="${esc(prov.name)}"></div>
              <div class="m-field"><label class="m-label">服务商通道</label>
                <select class="m-select" data-prov-field="apiFormat">
                  <option value="responses" ${prov.apiFormat === "responses" ? "selected" : ""}>OpenAI Responses</option>
                  <option value="chat" ${prov.apiFormat === "chat" ? "selected" : ""}>OpenAI Chat Completions</option>
                  <option value="anthropic" ${prov.apiFormat === "anthropic" ? "selected" : ""}>Anthropic Messages</option>
                  <option value="gemini" ${prov.apiFormat === "gemini" ? "selected" : ""}>Google Gemini API</option>
                </select>
              </div>
              <div class="m-field"><label class="m-label">接口地址</label><input class="m-text-input" data-prov-field="baseUrl" value="${esc(prov.baseUrl)}"></div>
              <div class="m-field"><label class="m-label">API Key</label>
                <div style="display: flex; gap: 6px;">
                  <input class="m-text-input" type="${state.provKeyVis ? "text" : "password"}" autocomplete="off" data-prov-field="keyMasked" value="${esc(prov.keyMasked || "")}" placeholder="${prov.keyConfigured ? "已保存，留空不变" : "填写服务商密钥"}">
                  <button type="button" class="m-pill-btn" style="flex:none;" data-action="prov-toggle-key-vis">${state.provKeyVis ? "隐藏" : "显示"}</button>
                  <button type="button" class="m-pill-btn" style="flex:none;color: var(--danger);" data-action="prov-clear-key" data-prov-id="${esc(prov.id)}">清除</button>
                </div>
              </div>
              <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 2px;">
                <span style="font-size: 12px; color: var(--text-muted);">${esc(prov.lastDiagText || "尚未执行连接测试")}</span>
                <button type="button" class="m-pill-btn is-accent" style="flex: none; min-height: 32px; font-size: 12px;" data-action="prov-diagnose" data-prov-id="${esc(prov.id)}">连接测试</button>
              </div>
            </div>
          </div>
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <span class="m-group-title" style="padding: 0;">模型 ID (${(prov.models || []).length})</span>
            <button type="button" class="m-pill-btn is-primary" style="min-height: 28px; font-size: 12px;" data-action="open-add-models-sheet" data-prov-id="${esc(prov.id)}">+ 添加模型</button>
          </div>
          <div class="m-card-group">
            ${(prov.models || []).map((m) => {
              const probeMap = state.modelCapProbes?.[`${prov.id}::${m.id}`] || {};
              const chatSt = probeMap.chat;
              const testLabel = chatSt?.probing ? "测试中…" : chatSt ? (chatSt.ok ? `已通过${Number.isFinite(chatSt.latencyMs) ? ` ${chatSt.latencyMs}ms` : ""}` : "未通过") : "测试连接";
              return `
              <div class="m-cell" style="flex-direction: column; align-items: stretch; gap: 8px;">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                  <div class="m-cell-main">
                    <span class="m-cell-title" style="font-size: 13px;">${esc(m.label)}</span>
                    <div style="display: flex; gap: 4px; flex-wrap: wrap;">
                      ${m.ctx ? `<span class="m-tag">${esc(m.ctx)}</span>` : ""}
                      ${m.vision ? `<span class="m-tag">视觉</span>` : ""}
                      ${m.reasoning ? `<span class="m-tag">推理</span>` : ""}
                      ${prov.lastDiagOk === true ? `<span class="m-tag m-tag--moss">可达</span>` : prov.lastDiagOk === false ? `<span class="m-tag" style="color: var(--danger);">异常</span>` : ""}
                    </div>
                  </div>
                  <div style="display: flex; gap: 5px; align-items: center;">
                    <button type="button" class="m-pill-btn" style="min-height: 26px; padding: 0 8px; font-size: 11px; flex: none; ${chatSt?.ok ? "color: var(--moss); border-color: var(--moss);" : chatSt && !chatSt.probing ? "color: var(--danger); border-color: var(--danger);" : ""}" data-action="prov-probe-cap" data-prov-id="${esc(prov.id)}" data-model-id="${esc(m.id)}" data-capability="chat" ${chatSt?.probing ? "disabled" : ""}>${esc(testLabel)}</button>
                    <button type="button" class="m-line-icon-btn m-line-icon-btn--danger" data-action="prov-del-model" data-prov-id="${esc(prov.id)}" data-model-id="${esc(m.id)}" aria-label="删除模型" title="删除">${SVG.trash}</button>
                    <button type="button" class="m-switch ${m.enabled ? "is-on" : ""}" role="switch" aria-checked="${Boolean(m.enabled)}" aria-label="${esc(m.label)}" style="transform: scale(0.84);" data-action="toggle-provider-model" data-prov-id="${esc(prov.id)}" data-model-id="${esc(m.id)}"></button>
                  </div>
                </div>
              </div>
            `; }).join("")}
          </div>
        `;
      } else {
        const builtins = state.providers.filter((p) => p.group === "builtin");
        const customs = state.providers.filter((p) => p.group !== "builtin");
        const enabledModels = ctx.getEnabledModels ? ctx.getEnabledModels() : [];
        topRightHTML = `<div class="m-topbar-right"><button type="button" class="m-icon-btn" data-action="prov-add-custom" aria-label="添加服务商" title="添加服务商">${SVG.plus}</button></div>`;
        bodyHTML = `
          <div class="m-group-title">自定义服务商</div>
          ${customs.length ? `
            <div class="m-card-group">
              ${customs.map((prov) => `
                <button type="button" class="m-cell" data-action="prov-detail-open" data-prov-id="${esc(prov.id)}">
                  <div class="m-cell-main"><span class="m-cell-title">${esc(prov.name)}</span><span class="m-cell-sub">${(prov.models || []).filter((m) => m.enabled).length} 个已启用模型 · ${esc(prov.apiFormat)}</span></div>
                  <span class="m-cell-right"><span class="m-tag ${prov.enabled ? "m-tag--moss" : ""}">${prov.enabled ? "启用" : "停用"}</span>${SVG.chevron}</span>
                </button>
              `).join("")}
            </div>
          ` : `<p class="m-empty-inline-hint">暂无自定义服务商，点右上角「+」即可添加。</p>`}
          ${builtins.length ? `
            <div class="m-group-title">内置服务商</div>
            <div class="m-card-group">
              ${builtins.map((prov) => `
                <button type="button" class="m-cell" data-action="prov-detail-open" data-prov-id="${esc(prov.id)}">
                  <div class="m-cell-main"><span class="m-cell-title">${esc(prov.name)}</span><span class="m-cell-sub">${(prov.models || []).filter((m) => m.enabled).length} 个已启用模型 · ${esc(prov.apiFormat)}</span></div>
                  <span class="m-cell-right"><span class="m-tag ${prov.enabled ? "m-tag--moss" : ""}">${prov.enabled ? "启用" : "停用"}</span>${SVG.chevron}</span>
                </button>
              `).join("")}
            </div>
          ` : ""}
        `;
      }
    } else if (sec === "appearance") {
      const subTab = state.appearanceSubTab || "theme";
      const curPr = getAmbientBackdropById(state.ambientPresetId);
      const previewBgUrl = (state.customBgEnabled && state.customBgDataUrl)
        ? state.customBgDataUrl
        : curPr ? curPr.src : (getThemeObj(state.theme).mode === "dark" ? brandAsset("assets/brand/play-backdrop-dark.webp") : brandAsset("assets/brand/play-backdrop-light.webp"));
      const curOpacity = Math.max(0.15, Math.min(0.95, Number(state.customBgOpacity || 0.48)));
      bodyHTML = `
        <div id="m-appearance-preview-box" class="m-appearance-sticky-preview">
          <div id="m-appearance-preview-bg" class="m-appearance-preview-bg" style="background-image: url('${esc(previewBgUrl)}'); opacity: ${curOpacity};"></div>
          <div class="m-appearance-preview-inner">
            <div class="m-appearance-preview-meta-row">
              <span>阅读效果预览</span>
              <span id="m-appearance-preview-meta" class="m-num">${state.storySize}px · ${esc(getThemeObj(state.theme).name)}</span>
            </div>
            <div class="m-appearance-preview-action">我把黄铜钥匙推过桌面：“表没停，只是慢了三分钟。”</div>
            <div class="m-appearance-preview-prose">
              壁炉里松木轻响。艾尔维斯旋开怀表盖：“雪这么大，您带来的是停住的表，还是旧事？”
            </div>
          </div>
        </div>
        <div class="seg-bar m-appearance-seg-bar" role="tablist" aria-label="阅读外观分类">
          <button type="button" role="tab" aria-selected="${subTab === "theme" ? "true" : "false"}" class="seg-btn ${subTab === "theme" ? "is-active" : ""}" data-action="set-appearance-subtab" data-subtab="theme">主题</button>
          <button type="button" role="tab" aria-selected="${subTab === "type" ? "true" : "false"}" class="seg-btn ${subTab === "type" ? "is-active" : ""}" data-action="set-appearance-subtab" data-subtab="type">排版与安全</button>
          <button type="button" role="tab" aria-selected="${subTab === "backdrop" ? "true" : "false"}" class="seg-btn ${subTab === "backdrop" ? "is-active" : ""}" data-action="set-appearance-subtab" data-subtab="backdrop">沉浸底图</button>
        </div>
        <div id="m-appearance-tab-body" class="m-appearance-tab-body">${renderAppearanceTabBody(ctx, subTab)}</div>
      `;
    } else if (sec === "host") {
      bodyHTML = `
        <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 8px;">
          <strong style="font-size: 13.5px;">本机独立运行与跨端迁移</strong>
          <span style="font-size: 12px; color: var(--text-muted); line-height: 1.55;">手机端当前由内置本机引擎独立运行。${esc(PORTABLE_ZIP_SCOPE_NOTE)}</span>
          <span style="font-size: 12px; color: var(--text-muted); line-height: 1.55;">${esc(MACHINE_MIGRATION_GUIDE)}</span>
        </div>
      `;
      footerHTML = `<button type="button" class="m-btn-primary" style="width: 100%;" data-action="open-settings" data-sec="backup">前往导出 / 导入便携备份 (.zip)</button>`;
    } else if (sec === "backup") {
      const visible = getVisibleCards();
      const totalFloors = visible.reduce((n, c) => n + (c.messages ? c.messages.length : 0), 0);
      bodyHTML = `
        <div class="m-grid-2">
          <div class="m-stat-box"><span class="m-stat-val">${visible.length} 部</span><span class="m-stat-lbl">本地作品</span></div>
          <div class="m-stat-box"><span class="m-stat-val">${totalFloors} 层</span><span class="m-stat-lbl">会话记录</span></div>
        </div>
        <div class="m-card-group" style="padding: 12px; display: flex; flex-direction: column; gap: 6px;">
          <strong style="font-size: 13.5px;">无密钥便携包 (.zip) 与整机换机</strong>
          <span style="font-size: 12px; color: var(--text-secondary); line-height: 1.55;">
            ${esc(PORTABLE_ZIP_SCOPE_NOTE)}
          </span>
          <span style="font-size: 11.5px; color: var(--text-muted); line-height: 1.55;">
            ${esc(MACHINE_MIGRATION_GUIDE)}
          </span>
        </div>
        ${renderPortableBackupStatusHTML(state.backupOpStatus, esc)}
        ${(() => {
          const maint = state.archiveMaintenance ||= {};
          const available = state.host?.maintenanceAvailable === true;
          const pf = maint.preflight;
          return `
            <details class="m-fold" id="m-settings-archive-maintenance">
              <summary style="padding: 12px 13px; font-size: 13px; color: var(--text-secondary);">故障排查</summary>
              <div style="padding: 10px 13px 12px; display: flex; flex-direction: column; gap: 8px; border-top: 1px solid var(--border-subtle);">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                  <strong style="font-size: 13px;">离线维护与安全模式</strong>
                  <span class="m-tag">${state.host?.safeModeActive ? "安全模式中" : available ? "可进行维护" : "请先返回书架"}</span>
                </div>
                <span style="font-size: 11.5px; color: var(--text-muted);">导出文件不含 API 密钥，但包含聊天正文，请勿直接公开分享。</span>
                ${state.host?.safeModeActive ? `<div class="m-perm-notice" role="status">${esc(state.host.safeModeSummary || "安全模式已启用")}</div>` : ""}
                ${available ? '' : `<p role="status">${offlineGuide}</p>`}
                <div style="display:flex;flex-wrap:wrap;gap:6px;">
                  <button type="button" class="m-pill-btn" data-action="maint-export-session" ${maint.busy || !available ? "disabled" : ""}>导出当前档</button>
                  <button type="button" class="m-pill-btn" data-action="maint-preflight-session" ${maint.busy || !available ? "disabled" : ""}>检查待导入档</button>
                  ${maint.lastSnapshotId ? `<button type="button" class="m-pill-btn" data-action="maint-rollback-snapshot" ${maint.busy || !available ? "disabled" : ""}>撤销上次导入</button>` : ""}
                  <button type="button" class="m-pill-btn" data-action="maint-backup-library" ${maint.busy || !available ? "disabled" : ""}>导出整库维护快照</button>
                  <button type="button" class="m-pill-btn" data-action="maint-restore-library" ${maint.busy || !available ? "disabled" : ""}>从维护快照还原</button>
                  <button type="button" class="m-pill-btn" data-action="maint-prepare-safe-mode" ${maint.busy || !available ? "disabled" : ""}>开启安全模式</button>
                  <button type="button" class="m-pill-btn" data-action="maint-clear-safe-mode" ${maint.busy || !available ? "disabled" : ""}>退出安全模式</button>
                </div>
                ${pf ? `
                  <div data-m-maint-preflight style="padding:10px;border-radius:8px;background:var(--bg-surface);display:flex;flex-direction:column;gap:6px;font-size:12px;">
                    <strong>预检结果 · ${pf.conflict ? "存在冲突" : "无冲突"}</strong>
                <span style="overflow-wrap:anywhere;">${esc(describePreflight(pf))}</span>
                    ${(() => {
                      const stageNotice = formatAtArchiveStageNotice(pf);
                      if (!stageNotice) return '';
                      const isWarn = stageNotice.severity === 'warning';
                      return `<div data-maint-stage-notice="${esc(stageNotice.coverage)}" role="${isWarn ? 'alert' : 'status'}" style="padding:7px 9px;border-radius:7px;border:1px solid ${isWarn ? '#d97706' : 'var(--border-subtle)'};background:var(--bg-elevated, var(--bg-surface));font-size:11.5px;line-height:1.5;">
                        <strong>${esc(stageNotice.title)}</strong> · ${esc(stageNotice.countLabel)}<br>
                        <span style="color:var(--text-secondary);">${esc(stageNotice.detail)}</span>
                      </div>`;
                    })()}
                    ${pf.conflict ? `
                      ${maintenanceOptions(pf, 'm-maint-strategy')}
                    ` : ""}
                    <button type="button" class="m-btn-primary" data-action="maint-import-session" ${maint.busy || !available ? "disabled" : ""}>确认导入存档</button>
                  </div>
                ` : ""}
                ${maint.lastStatus ? `<div data-m-maint-status role="status" style="font-size:12px;color:var(--accent);">${esc(maint.lastStatus)}</div>` : ""}
                ${maint.lastError ? `<div data-m-maint-error data-maint-code="${esc(maint.lastErrorCode)}" role="alert" class="m-perm-notice">${esc(maint.lastError.replace(/（TRANSFER_[A-Z_]+）$/, ''))}</div>` : ""}
              </div>
            </details>
          `;
        })()}
      `;
      footerHTML = `
        <div class="m-grid-2">
          <button type="button" class="m-btn-primary" data-action="export-portable-backup">导出本地设置备份</button>
          <button type="button" class="m-btn-secondary" data-action="import-portable-backup">导入本地设置备份</button>
        </div>
      `;
    } else if (sec === "guide") {
      const gTab = ["overview", "tutorials"].includes(state.guideTab) ? "overview" : "quickstart";
      const gTitleMap = { quickstart: "快速入门", overview: "功能导览" };
      const gSubMap = { quickstart: "首次开玩与常用配置", overview: "常用操作与离线手册" };
      pageTitle = gTitleMap[gTab];
      pageSub = gSubMap[gTab];
      const segHTML = `
        <div class="seg-bar" style="grid-template-columns: repeat(2, 1fr);" role="tablist" aria-label="帮助与指引切换">
          <button type="button" class="seg-btn ${gTab === "quickstart" ? "is-active" : ""}" data-action="set-guide-tab" data-guide-tab="quickstart" role="tab" aria-selected="${gTab === "quickstart"}">快速入门</button>
          <button type="button" class="seg-btn ${gTab === "overview" ? "is-active" : ""}" data-action="set-guide-tab" data-guide-tab="overview" role="tab" aria-selected="${gTab === "overview"}">功能导览</button>
        </div>
      `;
      if (gTab === "quickstart") {
        const mascotSrc = brandAsset("assets/brand/xiaobao-v3-welcome.webp");
        bodyHTML = `${segHTML}
          ${renderHelpPageHTML("quickstart", state.helpCenterState, { mascotSrc, showJumpActions: true })}
        `;
      } else {
        bodyHTML = `${segHTML}
          <div class="m-card-group">
            <button type="button" class="m-cell" data-action="open-help-reader">
              <div class="m-cell-main"><span class="m-cell-title">完整离线使用手册（可搜索）</span><span class="m-cell-sub">按关键词查找导入、游玩、重前端卡与备份步骤</span></div>
              <span class="m-cell-right">${SVG.chevron}</span>
            </button>
          </div>
          ${renderHelpPageHTML("guides", state.helpCenterState)}
        `;
      }
    } else if (sec === "help") {
      const hTab = state.guideTab === "about" ? "about" : "feedback";
      pageTitle = hTab === "about" ? "关于我们" : "建议反馈";
      pageSub = hTab === "about" ? "RPH 版本、交流群与开源协议" : "Bug 上报、截图日志与建议";
      const fb = state.helpFeedback || { mode: "bug", category: "界面显示", text: "", includeDiag: true };
      const fbMode = fb.mode === "suggestion" ? "suggestion" : "bug";
      const cats = ["界面显示", "报错卡顿", "引擎剧情", "导入导出"];
      const atts = Array.isArray(state.helpFeedbackAttachments) ? state.helpFeedbackAttachments : [];
      const totalAttMb = (atts.reduce((n, a) => n + Number(a.bytes || 0), 0) / (1024 * 1024)).toFixed(2);
      const zipRec = state.helpFeedbackZipReceipt;
      const ver = esc(state.clientVersion || "v0.2.5");
      const segHTML = "";
      if (hTab === "about") {
        bodyHTML = `${segHTML}
          <div class="m-help-brand-card">
            <img class="m-help-brand-seal" src="${esc(BRAND_LOGO_OFFICIAL)}" alt="Roleplay Harness RPH 官方主标">
            <strong style="font-size: 16px; letter-spacing: 0.02em;">Roleplay Harness</strong>
            <span style="font-size: 12px; color: var(--text-muted);">${ver} · 本地 AI 角色扮演与创作书房</span>
          </div>
          <div class="m-card-group" style="padding: 13px; display: flex; flex-direction: column; gap: 10px;">
            <div style="display: flex; flex-direction: column; gap: 3px;">
              <strong style="font-size: 14px;">${esc(HELP_CONTACT.name)} ${esc(HELP_CONTACT.number)}</strong>
              <span class="m-cell-sub">如需私下反馈，请在「建议反馈」中预览内容，复制后私聊群主。</span>
            </div>
            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
              <button type="button" class="m-btn-primary" style="flex: 1 1 110px;" data-action="help-open-qq">打开交流群</button>
              <button type="button" class="m-btn-secondary" data-action="help-copy-qq-number">复制群号</button>
              <button type="button" class="m-btn-secondary" data-action="help-copy-qq">复制群链接</button>
            </div>
          </div>
          <div class="m-card-group">
            <div class="m-cell"><div class="m-cell-main"><span class="m-cell-title">官方网站</span><span class="m-cell-sub">筹备中</span></div></div>
            <div class="m-cell"><div class="m-cell-main"><span class="m-cell-title">版本与下载</span><span class="m-cell-sub">源码预览不含可安装客户端。安装包以 GitHub 发布页的附件为准。</span><span class="m-cell-sub" style="user-select: text; -webkit-user-select: text; overflow-wrap: anywhere;">https://github.com/Percent-51/Roleplay-Harness/releases</span></div><button type="button" class="m-pill-btn" data-action="help-copy-releases">复制地址</button></div>
            <div class="m-cell"><div class="m-cell-main"><span class="m-cell-title">版本与开源协议</span><span class="m-cell-sub">${ver} · AGPL-3.0 开源 · 本机独立运行</span></div></div>
            <button type="button" class="m-cell" data-action="help-export-snapshot"><div class="m-cell-main"><span class="m-cell-title">导出前端运行快照 (.json)</span><span class="m-cell-sub">保存当前作品计数、引擎与配置状态用于排查</span></div><span class="m-cell-right">${SVG.chevron}</span></button>
          </div>
        `;
      } else {
        const fbPreview = state.helpFeedbackPreview;
        const previewDraft = {
          mode: fbMode,
          category: fb.category || "界面显示",
          text: fb.text || "",
          clientLabel: "手机端 v0.2",
          includeEnv: fb.includeDiag !== false,
          envLines: [
            `当前主题：${state.theme}`,
            `作品数量：${state.cards.length}`
          ]
        };
        const previewFresh = isFeedbackPreviewFresh(fbPreview, previewDraft);
        bodyHTML = `${segHTML}
          <div class="m-card-group" style="padding: 13px; display: flex; flex-direction: column; gap: 10px;">
            <div style="display: flex; flex-direction: column; gap: 2px;">
              <strong style="font-size: 14px;">反馈与建议</strong>
              <span style="font-size: 12px; color: var(--text-secondary);">免费私信反馈：先编辑并预览待复制文字，核对后再复制私聊群主（不鼓励发群，不含附件与日志）；本机导出独立使用。</span>
            </div>
            <div class="seg-bar" style="grid-template-columns: repeat(2, 1fr);">
              <button type="button" class="seg-btn ${fbMode === "bug" ? "is-active" : ""}" data-action="help-feedback-mode" data-mode="bug">Bug 反馈</button>
              <button type="button" class="seg-btn ${fbMode === "suggestion" ? "is-active" : ""}" data-action="help-feedback-mode" data-mode="suggestion">功能建议</button>
            </div>
            ${fbMode === "bug" ? `
              <div class="m-help-feedback-cats">
                ${cats.map((c) => `<button type="button" class="m-help-feedback-cat ${(fb.category || "界面显示") === c ? "is-active" : ""}" data-action="help-feedback-cat" data-cat="${esc(c)}">${esc(c)}</button>`).join("")}
              </div>
            ` : ""}
            <div class="m-field">
              <textarea class="m-textarea" id="m-help-feedback-input" style="min-height: 96px;" maxlength="4000" placeholder="${fbMode === "bug" ? "例如：在哪个页面点什么按钮时出现了什么现象…" : "说说你希望优化的体验或想要的新功能…"}">${esc(fb.text || "")}</textarea>
              <div style="display:flex;justify-content:flex-end;font-size:11px;color:var(--text-muted);margin-top:2px;">
                <span id="m-help-feedback-count">${String(fb.text || "").length} / 4000 字</span>
              </div>
            </div>
            <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-secondary);">
              <input type="checkbox" id="m-help-feedback-diag" ${fb.includeDiag !== false ? "checked" : ""}>
              <span>私信预览与 .md 附带基础环境摘要（不影响本地 ZIP 诊断）</span>
            </label>
            <div style="display: flex; flex-direction: column; gap: 6px; padding: 9px 10px; border-radius: 10px; background: var(--bg-surface); border: 1px dashed var(--border-subtle);">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                <span style="font-size: 11.5px; color: var(--text-secondary);">仅本机反馈包附件（${atts.length}/10 · 共 ${totalAttMb} / 24 MiB）</span>
                <button type="button" class="m-pill-btn" style="min-height: 30px; font-size: 11.5px;" data-action="help-feedback-add-files" ${atts.length >= 10 ? "disabled" : ""}>+ 选图或日志</button>
                <input type="file" id="m-help-feedback-file-input" accept=".png,.jpg,.jpeg,.webp,.txt,.log,.json,.md" multiple hidden>
              </div>
              ${atts.length ? `<div style="display: flex; gap: 6px; flex-wrap: wrap;">${atts.map((a, idx) => `<span class="m-ref-chip"><span class="m-ref-chip-text">${esc(a.name)}</span><button type="button" class="m-ref-chip-del" data-action="help-feedback-remove-file" data-index="${idx}" aria-label="移除">${SVG.close}</button></span>`).join("")}</div>` : ""}
              <span style="font-size: 12px; color: var(--text-muted); line-height: 1.4;">本地反馈包（.zip）仅保存于本机、固定包含有限脱敏诊断（diagnostics.json，取消上方勾选不会去掉 ZIP 诊断），不会带入私信复制文字；图片未脱敏，分享前请自行核对隐私。</span>
            </div>
            <div style="display: flex; gap: 8px; flex-wrap: wrap;">
              <button type="button" class="m-btn-primary" style="flex: 1 1 140px;" data-action="help-feedback-preview">预览待复制内容</button>
              <button type="button" class="m-btn-secondary" data-action="help-feedback-download">本机保存 .md</button>
              <button type="button" class="m-btn-secondary" data-action="help-feedback-zip">生成本地包 .zip</button>
            </div>
            ${fbPreview?.open ? `
              <div data-feedback-preview-box style="display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 10px; background: var(--bg-surface); border: 1px solid var(--border-strong, var(--border-subtle));">
                <div style="display: flex; flex-direction: column; gap: 2px;">
                  <strong style="font-size: 12.5px;">私信文字预览（请核对后复制，仅私聊群主）</strong>
                  <span data-feedback-preview-status style="font-size: 11.5px; color: ${previewFresh ? "var(--text-muted)" : "var(--clay, #b45309)"};">${previewFresh ? "已与当前编辑同步，不含附件与日志" : "内容已修改，请先点「更新预览」后再复制"}</span>
                </div>
                <pre data-feedback-preview-text style="margin: 0; padding: 8px; border-radius: 8px; background: var(--bg-elevated); border: 1px solid var(--border-subtle); font: 12px/1.55 inherit; white-space: pre-wrap; word-break: break-word; max-height: 160px; overflow: auto;">${esc(fbPreview.text || "")}</pre>
                <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                  <button type="button" class="m-btn-primary" style="flex: 1 1 140px;" data-action="help-feedback-copy-confirmed" ${previewFresh ? "" : "disabled"}>复制已核文字（私聊群主）</button>
                  <button type="button" class="m-btn-secondary" data-action="help-feedback-preview">更新预览</button>
                  <button type="button" class="m-btn-secondary" data-action="help-feedback-preview-cancel">收起预览</button>
                </div>
              </div>
            ` : ""}
            ${zipRec ? `<div style="padding: 8px 10px; border-radius: 8px; background: var(--bg-surface); font-size: 11.5px; color: var(--text-secondary); word-break: break-all;">${esc(feedbackSummary(zipRec))}<code>${esc(zipRec.path || "")}</code></div>` : ""}
          </div>
        `;
      }
    }

    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回">${SVG.back}</button></div>
        <div class="m-topbar-center"><h1 class="m-topbar-title">${esc(pageTitle)}</h1>${pageSub ? `<span class="m-topbar-sub">${esc(pageSub)}</span>` : ""}</div>
        ${topRightHTML}
      </header>
      <div class="m-scroll"><div class="m-pad">${bodyHTML}</div></div>
      ${footerHTML ? `<footer class="m-page-footer">${footerHTML}</footer>` : ""}
    `;
  }

  function renderTtsVoicesPage(ctx) {
    const { state, SVG, esc } = ctx;
    const cat = state.ttsVoiceCatalog || { status: "idle", voices: [], query: "", source: "", error: "" };
    const q = (cat.query || "").trim().toLowerCase();
    const list = (cat.voices || []).filter((v) => !q || String(v.name || "").toLowerCase().includes(q) || String(v.id || "").toLowerCase().includes(q) || String(v.locale || "").toLowerCase().includes(q));
    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回语音配置">${SVG.back}</button></div>
        <div class="m-topbar-center"><h1 class="m-topbar-title">选择远端音色</h1><span class="m-topbar-sub">${esc(cat.provider || state.tts.provider || "")}</span></div>
        <div class="m-topbar-right"><button type="button" class="m-pill-btn" style="min-height:30px;font-size:11.5px;" data-action="tts-refresh-voices">刷新</button></div>
      </header>
      <div class="m-search-strip">
        <div class="m-search-box">
          <span class="m-search-icon">${SVG.search}</span>
          <input type="search" id="m-tts-voice-search" class="m-search-input" placeholder="按名称、ID 或语言搜索音色……" value="${esc(cat.query || "")}">
        </div>
      </div>
      <div class="m-scroll"><div class="m-pad">
        ${cat.status === "loading" ? `<div class="m-card-group" style="padding: 20px; text-align: center; color: var(--text-muted); font-size: 13px;">正在从语音通道拉取音色目录…</div>`
          : cat.status === "error" ? `<div class="m-card-group" style="padding: 16px; color: var(--danger); font-size: 13px; line-height: 1.55;">${esc(cat.error || "拉取音色目录失败，请确认先开启语音并保存有效接口与密钥。")}</div>`
          : list.length === 0 ? `<div class="m-card-group" style="padding: 20px; text-align: center; color: var(--text-muted); font-size: 13px;">${cat.source === "configured" ? "当前通道不提供远端音色目录，仅返回已配置音色，请返回手动填写。" : "没有匹配的音色，请调整关键词或点击刷新。"}</div>`
          : `
            <span class="m-save-pill">${cat.source === "provider" ? `远端目录 · ${list.length} 个可选` : `已配置音色 · ${list.length} 个`}</span>
            <div class="m-card-group">
              ${list.map((v) => {
                const active = state.tts.voice === v.id;
                return `
                  <button type="button" class="m-cell" data-action="tts-pick-voice" data-voice-id="${esc(v.id)}">
                    <div class="m-cell-main">
                      <span class="m-cell-title">${esc(v.name || v.id)}</span>
                      <span class="m-cell-sub">${esc(v.id)}${v.locale ? ` · ${esc(v.locale)}` : ""}</span>
                    </div>
                    <span class="m-cell-right">${active ? `<span style="color:var(--accent);">${SVG.check}</span>` : SVG.chevron}</span>
                  </button>
                `;
              }).join("")}
            </div>
          `}
      </div></div>
    `;
  }

  function renderWorkshopSkillTaskPage(ctx, kind, cardId) {
    const { state, SVG, esc, getCard } = ctx;
    const card = getCard(cardId || state.wsCardId);
    const bag = (state.wsSkillTasks ||= {})[card.id] ||= {};
    const titleMap = { grill: "深度需求访谈", goal: "持续目标制作", play: "隔离试玩与体检" };
    let bodyHTML = "";
    let footerHTML = "";

    if (kind === "grill") {
      const gr = bag.grill || { questions: [], stepIdx: 0, answers: {}, constraints: [], loading: false };
      const qsList = Array.isArray(gr.questions) ? gr.questions : [];
      const curIdx = Math.max(0, Math.min(Math.max(0, qsList.length - 1), Number(gr.stepIdx || 0)));
      const curQ = qsList[curIdx] || null;
      const curAns = curQ ? (gr.answers?.[curQ.id] || { selected: [], custom: "" }) : { selected: [], custom: "" };
      bodyHTML = `
        <div class="m-task-hero">
          <strong style="font-size: 14.5px;">一题一屏 · 固化你的创作约束</strong>
          <span style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.55;">AI 会围绕当前作品提出 1–3 道关键分叉题（附推荐项与理由）；你的回答会持久化保存并自动进入后续持续制作与对话改卡。</span>
          <div class="m-field">
            <label class="m-label" for="m-ws-grill-req">想围绕什么方向深入追问？（可选）</label>
            <textarea id="m-ws-grill-req" class="m-textarea" style="min-height: 64px;" placeholder="例如：把世界观冲突、主角动机和前 3 轮节奏定透">${esc(gr.request || "")}</textarea>
          </div>
          <button type="button" class="m-btn-primary" style="width: 100%;" data-action="ws-skill-grill-start" data-card-id="${esc(card.id)}" ${gr.loading ? "disabled" : ""}>${gr.loading ? "正在生成本轮问题…" : qsList.length ? "开启新一轮追问" : "开始深度访谈"}</button>
        </div>
        ${curQ ? `
          <div class="m-task-hero" style="border-color: color-mix(in srgb, var(--accent) 34%, transparent);">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <span class="m-tag m-tag--accent">第 ${curIdx + 1} / ${qsList.length} 题${curQ.header ? ` · ${esc(curQ.header)}` : ""}</span>
              <span style="font-size:11.5px;color:var(--text-muted);">${curQ.multiSelect ? "可多选" : "单选"}</span>
            </div>
            <strong style="font-size: 15px; line-height: 1.5;">${esc(curQ.question)}</strong>
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${(curQ.options || []).map((opt, oi) => {
                const sel = (curAns.selected || []).includes(opt.label);
                return `
                  <button type="button" class="m-grill-opt ${sel ? "is-selected" : ""}" data-action="ws-skill-grill-pick" data-card-id="${esc(card.id)}" data-qid="${esc(curQ.id)}" data-opt-idx="${oi}">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%;">
                      <strong style="font-size:13.5px;color:var(--text-primary);">${esc(opt.label)}</strong>
                      ${opt.recommended ? `<span class="m-tag m-tag--moss" style="flex:none;">推荐</span>` : ""}
                    </div>
                    ${opt.description ? `<span style="font-size:12px;color:var(--text-secondary);line-height:1.45;">${esc(opt.description)}</span>` : ""}
                  </button>
                `;
              }).join("")}
            </div>
            ${curQ.allowCustom !== false ? `
              <div class="m-field">
                <label class="m-label" for="m-ws-grill-custom">自定义补充（可选）</label>
                <input id="m-ws-grill-custom" class="m-text-input" data-grill-custom="${esc(card.id)}::${esc(curQ.id)}" value="${esc(curAns.custom || "")}" placeholder="或者直接写下你的具体决定…">
              </div>
            ` : ""}
            <div class="m-grid-2">
              <button type="button" class="m-btn-secondary" data-action="ws-skill-grill-step" data-card-id="${esc(card.id)}" data-delta="-1" ${curIdx <= 0 ? "disabled" : ""}>上一题</button>
              ${curIdx < qsList.length - 1
                ? `<button type="button" class="m-btn-primary" data-action="ws-skill-grill-step" data-card-id="${esc(card.id)}" data-delta="1">下一题</button>`
                : `<button type="button" class="m-btn-primary" data-action="ws-skill-grill-submit" data-card-id="${esc(card.id)}">提交本轮回答</button>`}
            </div>
          </div>
        ` : ""}
        ${(gr.constraints || []).length ? `
          <div class="m-group-title">已固化的创作约束（${gr.constraints.length} 条）</div>
          <div class="m-card-group">
            ${gr.constraints.map((c) => `
              <div class="m-cell" style="flex-direction:column;align-items:stretch;gap:4px;">
                <span class="m-cell-title" style="font-size:13.5px;">${esc(c.question || "")}</span>
                <span class="m-cell-sub">${esc([...(c.selected || c.choices || []), c.custom ? `自填：${c.custom}` : ""].filter(Boolean).join(" · "))}</span>
              </div>
            `).join("")}
          </div>
        ` : ""}
      `;
    } else if (kind === "goal") {
      const g = bag.goal || null;
      const items = Array.isArray(g?.items) ? g.items : [];
      const doneItems = items.filter((it) => it.status === "completed").length;
      const budgetVal = bag.goalBudget || "64";
      const isRecoveryRequired = Boolean(g && g.status === "blocked" && g.reason === "GOAL_RECOVERY_REQUIRED");
      const isUnknownOutcome = Boolean(g && g.unknown === true);
      const isGoalActionLocked = isRecoveryRequired || isUnknownOutcome;
      const unverifiedCp = g?.unverifiedCheckpoint || null;
      const statusText = !g ? "未启动" : (isUnknownOutcome
        ? "用量或调用结果未明 · 禁止续发"
        : isRecoveryRequired
          ? "需先核对原目标状态 · 不可重新批准/续发"
          : ({
            awaiting_confirmation: "计划已生成 · 等待你批准执行",
            running: "正在制作 · 可离开此页",
            paused: `已暂停${g.reason ? ` (${g.reason})` : ""}`,
            blocked: `已熔断${g.reason ? ` (${g.reason})` : ""}`,
            cancelled: "已取消",
            completed: g.appliedRevision ? `已完成并合入草稿 r${g.appliedRevision}` : "已完成 · 待你确认合入草稿"
          }[g.status] || g.status));
      bodyHTML = `
        ${(!g || g.status === "cancelled") ? `
          <div class="m-task-hero">
            <strong style="font-size: 14.5px;">设定持续制作目标</strong>
            <span style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.55;">先拆解蓝图、清单与最低数量门槛，经你批准后在后台独立副本持续推进，绝不自动覆盖正式作品。</span>
            <div class="m-field">
              <label class="m-label" for="m-ws-goal-obj">制作目标</label>
              <textarea id="m-ws-goal-obj" class="m-textarea" style="min-height: 82px;" placeholder="例如：完善主要角色档案、补齐 12 条核心世界书并修正所有静态体检告警">${esc(bag.goalObjective || "")}</textarea>
            </div>
            <div class="m-field">
              <label class="m-label" for="m-ws-goal-budget">单次执行预算</label>
              <select id="m-ws-goal-budget" class="m-select">
                <option value="64" ${budgetVal === "64" ? "selected" : ""}>默认 64 步（推荐）</option>
                <option value="until-complete" ${budgetVal === "until-complete" ? "selected" : ""}>直到达成目标（until-complete）</option>
                <option value="24" ${budgetVal === "24" ? "selected" : ""}>轻量 24 步</option>
              </select>
            </div>
            <button type="button" class="m-btn-primary" style="width: 100%;" data-action="ws-skill-goal-plan" data-card-id="${esc(card.id)}" ${bag.goalBusy ? "disabled" : ""}>${bag.goalBusy ? "正在生成制作计划…" : "生成制作计划"}</button>
          </div>
        ` : `
          <div class="m-task-hero">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size: 14.5px;">当前目标任务</strong>
              <span class="m-save-pill ${g.status === "running" && !isUnknownOutcome ? "is-accent" : g.status === "completed" && !isUnknownOutcome ? "is-moss" : "is-warm"}">${esc(statusText)}</span>
            </div>
            ${isRecoveryRequired ? `<div data-ws-goal-recovery-notice style="padding:9px 10px;border-radius:10px;background:color-mix(in srgb,var(--danger) 10%,var(--bg-surface));border:1px solid color-mix(in srgb,var(--danger) 35%,transparent);color:var(--danger);font-size:12px;line-height:1.5;">需先核对原目标状态，不可重新批准/续发。</div>` : ""}
            ${isUnknownOutcome ? `<div data-ws-goal-unknown-notice style="padding:9px 10px;border-radius:10px;background:color-mix(in srgb,var(--danger) 10%,var(--bg-surface));border:1px solid color-mix(in srgb,var(--danger) 35%,transparent);color:var(--danger);font-size:12px;line-height:1.5;">用量或调用结果未明，请先核对，禁止续发。</div>` : ""}
            ${unverifiedCp ? `<div data-ws-goal-unverified-checkpoint style="padding:9px 10px;border-radius:10px;background:var(--bg-surface);border:1px dashed var(--border-strong, var(--text-muted));font-size:12px;color:var(--text-secondary);line-height:1.5;"><strong style="color:var(--danger);">只读检查点（未核实）</strong>：${unverifiedCp.checkpoint != null ? `#${Number(unverifiedCp.checkpoint)}` : "未记录编号"}${unverifiedCp.unverified === true ? "（unverified: true）" : ""} — 未完成，不可用于试玩或合入草稿。</div>` : ""}
            ${g.job?.status === "completed" && g.status !== "completed" && !isGoalActionLocked ? `<div style="padding:8px 10px;border-radius:10px;background:var(--bg-surface);font-size:12px;color:var(--text-secondary);line-height:1.5;">本轮后台任务已返回，但创作目标停在检查点 #${Number(g.checkpoint || 0)}（尚未达成），请确认后决定是否续跑。</div>` : ""}
            <div style="font-size: 13px; color: var(--text-primary); line-height: 1.55;">${esc(g.objective || "")}</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <span class="m-tag">清单完成 ${doneItems} / ${items.length}</span>
              <span class="m-tag">阶段：${g.phase === "verify" ? "复核中" : "编辑中"}</span>
              <span class="m-tag">检查点 #${Number(g.checkpoint || 0)}</span>
              <span class="m-tag">已走 ${Number(g.steps || 0)} 步</span>
            </div>
            ${g.blueprint ? `<div style="padding:10px;border-radius:10px;background:var(--bg-surface);font-size:12px;color:var(--text-secondary);line-height:1.55;white-space:pre-wrap;">${esc(g.blueprint)}</div>` : ""}
            ${g.lastError ? `<div style="padding:9px 10px;border-radius:10px;background:color-mix(in srgb,var(--danger) 10%,var(--bg-surface));color:var(--danger);font-size:12px;">${esc(g.lastError)}</div>` : ""}
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${g.status === "awaiting_confirmation" ? `<button type="button" class="m-btn-primary" style="width:100%;" data-action="ws-skill-goal-start" data-card-id="${esc(card.id)}" ${isGoalActionLocked ? "disabled" : ""}>批准计划并开始后台制作</button>` : ""}
              ${g.status === "running" ? `
                <div class="m-grid-2">
                  <button type="button" class="m-btn-secondary" data-action="ws-skill-goal-refresh" data-card-id="${esc(card.id)}">刷新进度</button>
                  <button type="button" class="m-btn-secondary" data-action="ws-skill-goal-pause" data-card-id="${esc(card.id)}">暂停制作</button>
                </div>
              ` : ""}
              ${(g.status === "paused" || g.status === "blocked") ? `<button type="button" class="m-btn-primary" style="width:100%;" data-action="ws-skill-goal-resume" data-card-id="${esc(card.id)}" ${isGoalActionLocked ? "disabled" : ""}>批准从最近检查点续跑</button>` : ""}
              ${(g.status === "completed" && !g.appliedRevision) ? `<button type="button" class="m-btn-primary" style="width:100%;" data-action="ws-skill-goal-apply" data-card-id="${esc(card.id)}" ${(isGoalActionLocked || unverifiedCp?.unverified === true) ? "disabled" : ""}>确认合入工坊草稿（不自动发布）</button>` : ""}
              ${(g.status !== "completed" && g.status !== "cancelled") ? `<button type="button" class="m-btn-secondary" style="width:100%;color:var(--danger);" data-action="ws-skill-goal-cancel" data-card-id="${esc(card.id)}">取消此目标</button>` : ""}
              ${g.status === "completed" ? `<button type="button" class="m-btn-secondary" style="width:100%;" data-action="ws-skill-goal-reset" data-card-id="${esc(card.id)}">开启新的制作目标</button>` : ""}
            </div>
          </div>
          ${items.length ? `
            <div class="m-group-title">任务清单进度（${doneItems} / ${items.length}）</div>
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${items.map((it) => `
                <div class="m-goal-item">
                  <span class="m-goal-dot ${it.status === "completed" ? "is-done" : it.status === "in_progress" ? "is-running" : ""}"></span>
                  <div style="flex:1;min-width:0;">
                    <div style="font-weight:600;color:var(--text-primary);">${esc(it.title || it.id)}</div>
                    ${it.notes ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">${esc(it.notes)}</div>` : ""}
                  </div>
                </div>
              `).join("")}
            </div>
          ` : ""}
        `}
      `;
    } else {
      const pl = bag.play || null;
      const issues = Array.isArray(pl?.issues) ? pl.issues : [];
      const rounds = Array.isArray(pl?.rounds) ? pl.rounds : [];
      bodyHTML = `
        <div class="m-task-hero">
          <strong style="font-size: 14.5px;">隔离试玩体检</strong>
          <span style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.55;">已保存的 ST / AT 草稿走真实隔离引擎试玩；LW 或空白稿走模型探针模拟。两者均不替代真机浏览器目视验收。</span>
          <div class="m-field">
            <label class="m-label" for="m-ws-play-prompts">自定义试玩输入（每行 1 轮，最多 3 轮，留空用默认开局测试）</label>
            <textarea id="m-ws-play-prompts" class="m-textarea" style="min-height: 68px;" placeholder="可选：每行写一句玩家行动">${esc(bag.playPrompts || "")}</textarea>
          </div>
          <button type="button" class="m-btn-primary" style="width: 100%;" data-action="ws-skill-play-run" data-card-id="${esc(card.id)}" ${bag.playBusy ? "disabled" : ""}>${bag.playBusy ? "正在执行隔离试玩…" : "运行 /play 隔离试玩"}</button>
        </div>
        ${pl ? `
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <span class="m-save-pill ${pl.mode === "engine" ? "is-moss" : "is-warm"}">${pl.mode === "engine" ? "真实引擎隔离试玩" : pl.mode === "model-probe" ? "模型探针模拟（非引擎回执）" : "历史问题单（试玩来源未记录）"}</span>
            <span class="m-save-pill">检出 ${issues.length} 项问题${rounds.length ? ` · ${rounds.length} 轮` : ""}</span>
          </div>
          ${pl.stale ? `<div class="m-card-group" role="status" data-ws-play-issues-stale="true" style="padding:10px 12px;font-size:12px;color:var(--text-secondary);">当前问题单已因稿件、底本或预设变更而失效，仅保留查看；请确认选稿并重新运行 /play 试玩后再修复。</div>` : ""}
          ${(pl?.goalId || pl?.checkpoint != null) ? `<div class="m-card-group" role="status" data-ws-play-issues-checkpoint="true" style="padding:10px 12px;font-size:12px;color:var(--text-secondary);">本次试玩针对目标检查点草稿，未写入工作稿问题单，仅保留查看；如需按工作稿立项修复，请先回到工作稿重新运行 /play 试玩。</div>` : ""}
          <div class="m-group-title">检出问题（优先处理）</div>
          ${issues.length ? `
            <div class="m-card-group">
              ${(() => {
                const isCheckpoint = Boolean(pl?.goalId || pl?.checkpoint != null);
                const fixBlocked = Boolean(pl?.stale || isCheckpoint);
                function formatPlayIssueDetail(iss) {
                  if (
                    iss?.mode === "engine"
                    && iss?.kind === "not-injected"
                    && Array.isArray(iss?.detail)
                    && Array.isArray(iss?.entryIndexes)
                    && iss.detail.length > 0
                    && iss.entryIndexes.length === iss.detail.length
                    && iss.entryIndexes.every((pos) => typeof pos === "number" && Number.isSafeInteger(pos) && pos >= 0)
                  ) {
                    return `${iss.detail.map((id, i) => `${id}（第 ${iss.entryIndexes[i] + 1} 条）`).join("、")}（本次解包书位置，仅显示不作编辑地址）`;
                  }
                  if (Array.isArray(iss?.detail)) return iss.detail.join("、");
                  return String(iss?.detail || iss?.message || iss?.issueId || "");
                }
                return issues.map((iss) => `
                <div class="m-cell" style="flex-direction:column;align-items:stretch;gap:8px;">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                    <strong style="font-size:13.5px;color:var(--danger);">${esc(iss.kind || "问题")}${iss.round != null ? ` · 第 ${iss.round} 轮` : ""}</strong>
                    <button type="button" class="m-pill-btn is-accent" style="min-height:32px;font-size:12px;" data-action="ws-skill-play-fix" data-card-id="${esc(card.id)}" data-issue-id="${esc(iss.issueId)}" ${fixBlocked ? 'disabled aria-disabled="true"' : ""}>交给 /goal 修复</button>
                  </div>
                  <span class="m-cell-sub" style="color:var(--text-primary);">${esc(formatPlayIssueDetail(iss))}</span>
                </div>
              `).join("");
              })()}
            </div>
          ` : `<div class="m-card-group" style="padding:13px;font-size:13px;color:var(--text-secondary);">本次试玩未检出结构或状态问题。</div>`}
          ${rounds.length ? `
            <details class="m-fold">
              <summary>查看 ${rounds.length} 轮试玩正文与变量摘要</summary>
              <div class="m-form-stack" style="padding-top:8px;">
                ${rounds.map((r) => `
                  <div style="padding:10px;border-radius:10px;background:var(--bg-surface);font-size:12px;line-height:1.55;">
                    <strong>第 ${r.round} 轮 · ${Number(r.replyChars || String(r.reply || "").length)} 字</strong>
                    <div style="color:var(--text-muted);margin:3px 0;">输入：${esc(r.prompt || "")}</div>
                    <div style="color:var(--text-primary);white-space:pre-wrap;">${esc(String(r.reply || "").slice(0, 320))}${String(r.reply || "").length > 320 ? "…" : ""}</div>
                  </div>
                `).join("")}
              </div>
            </details>
          ` : ""}
        ` : ""}
      `;
    }

    return `
      <header class="m-topbar">
        <div class="m-topbar-left"><button type="button" class="m-icon-btn" data-action="nav-back" aria-label="返回卡片工坊">${SVG.back}</button></div>
        <div class="m-topbar-center"><h1 class="m-topbar-title">${titleMap[kind] || "创作任务"}</h1><span class="m-topbar-sub">${esc(card.title)}</span></div>
        <div class="m-topbar-right" style="width: 36px;"></div>
      </header>
      <div class="m-scroll"><div class="m-pad">${bodyHTML}</div></div>
      ${footerHTML ? `<footer class="m-page-footer">${footerHTML}</footer>` : ""}
    `;
  }

  return {
    buildWorkshopListHTML,
    renderWorkshopEngineHome,
    renderGeneralAgentPage,
    renderWorkshopCardStudio,
    renderWorkshopSubpage,
    renderWorkshopAgentPage,
    renderWorkshopSkillTaskPage,
    renderTtsVoicesPage,
    renderSessionHistoryPage,
    renderEnginesTab,
    renderEngineHome,
    renderEngineSubpage,
    renderPluginDetailPage,
    renderSettingsPage,
    renderAppearanceTabBody,
    renderCardPermissionsDetails
  };
})();
