// Shared Workshop 2.0 IDE UI renderers & helpers for Desktop v17 and Mobile v27.
// Strict contract alignment with docs/rph-0.2-api.md (workshopSkills: authorMemory, auditWorkshopHealth, LW SDK v2 project).
import {
  clearPendingOperation,
  createOperationId,
  isUncertainReceiptError,
  loadPendingOperation,
  reconcilePendingOperation,
  savePendingOperation
} from "../runtime-shell/operation-receipts.mjs";

function esc(raw) {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const AUTHOR_MEMORY_KIND_LABELS = Object.freeze({
  style: "全局文风",
  decision: "设计决策",
  redline: "禁改红线",
  character: "人物备忘",
  foreshadow: "伏笔线索"
});

export function formatBytesCompact(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return "0 B";
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${Math.round(n)} B`;
}

export function resolveWorkshopFixModuleFromTargetPath(targetPath) {
  let rawSegs = [];
  if (Array.isArray(targetPath)) {
    if (targetPath.some((s) => s === null || s === undefined || (typeof s !== "string" && typeof s !== "number"))) return "";
    rawSegs = targetPath.map((s) => String(s).trim());
    if (rawSegs.length === 1 && rawSegs[0].includes(".") && !rawSegs[0].includes("/")) {
      rawSegs = rawSegs[0].split(".").map((s) => s.trim());
    }
  } else if (typeof targetPath === "string" && targetPath.trim()) {
    const trimmed = targetPath.trim();
    rawSegs = trimmed.startsWith("ui/") ? [trimmed] : trimmed.split(".").map((s) => s.trim());
  } else {
    return "";
  }
  if (!rawSegs.length || rawSegs.some((s) => !s)) return "";
  const segs = rawSegs.map((s) => s.toLowerCase());
  const [s0, s1, s2] = segs;

  // Worldbook / lore
  if (s0 === "character_book" || s0 === "worldbook") return "worldbook";
  if (s0 === "data" && (s1 === "character_book" || s1 === "worldbook")) return "worldbook";
  if (s0 === "stcompatibility" && s1 === "worldbook") return "worldbook";
  if (s0 === "lore" && (segs.length === 1 || s1 === "entries" || s1 === "rules" || s1 === "global")) return "worldbook";
  if (s0 === "rules") return "worldbook";

  // Regex / display rules
  if (s0 === "regex_scripts" || s0 === "regexscripts" || s0 === "displayrules") return "regex";
  if (s0 === "extensions" && (s1 === "regex_scripts" || s1 === "regexscripts")) return "regex";
  if (s0 === "data" && s1 === "extensions" && (s2 === "regex_scripts" || s2 === "regexscripts")) return "regex";
  if (s0 === "stcompatibility" && (s1 === "regexscripts" || s1 === "regex_scripts")) return "regex";

  // Greetings / openings
  if (s0 === "first_mes" || s0 === "alternate_greetings" || s0 === "alternategreetings" || s0 === "openings") return "greetings";
  if (s0 === "data" && (s1 === "first_mes" || s1 === "alternate_greetings" || s1 === "alternategreetings" || s1 === "openings")) return "greetings";
  if (s0 === "world" && s1 === "opening") return "greetings";

  // Stage UI project
  if (s0 === "ui" || s0.startsWith("ui/")) return "stage-project";

  // Scripts / helper
  if (s0 === "originalhelper" || s0 === "scripts") return "scripts";
  if (s0 === "extensions" && (s1 === "tavern_helper" || s1 === "scripts")) return "scripts";
  if (s0 === "data" && s1 === "extensions" && (s2 === "tavern_helper" || s2 === "scripts")) return "scripts";

  // Variables / state schema / ledger / assets
  if (s0 === "stateschema" || s0 === "ledger" || s0 === "assets" || s0 === "variables" || s0 === "mvu") return "vars";
  if (s0 === "data" && (s1 === "variables" || s1 === "mvu" || s1 === "stateschema")) return "vars";
  if (s0 === "extensions" && (s1 === "mvu" || s1 === "variables" || s1 === "stateschema")) return "vars";
  if (s0 === "data" && s1 === "extensions" && (s2 === "mvu" || s2 === "variables" || s2 === "stateschema")) return "vars";

  // Explicit basic / character fields
  const basicFields = new Set([
    "name", "description", "personality", "scenario", "mes_example",
    "system_prompt", "post_history_instructions", "creator_notes",
    "creator", "tags", "premise", "title"
  ]);
  if (basicFields.has(s0)) return "basic";
  if (s0 === "data" && basicFields.has(s1)) return "basic";
  if (s0 === "world" && (s1 === "title" || s1 === "premise" || s1 === "setting" || s1 === "summary")) return "basic";
  if (s0 === "characters") return "basic";

  return "";
}

export function inferWorkshopModuleFromTargetPath(targetPath, runtimeId = "sillytavern") {
  const joined = (Array.isArray(targetPath) ? targetPath.map((s) => String(s ?? "")).join(".") : String(targetPath ?? "")).toLowerCase();
  if (joined.includes("character_book") || joined.includes("worldbook") || joined.includes("lore")) return "worldbook";
  if (joined.includes("regex_scripts") || joined.includes("regex") || joined.includes("displayrules")) return "regex";
  if (joined.includes("first_mes") || joined.includes("alternate_greetings") || joined.includes("alternategreetings") || joined.includes("openings") || /(?:^|\.)opening(?:\.|$)/.test(joined)) return "greetings";
  if (joined.includes("tavern_helper") || joined.includes("scripts") || joined.includes("originalhelper")) return "scripts";
  if (joined.includes("variables") || joined.includes("mvu") || joined.includes("stateschema") || joined.includes("ledger") || joined.includes("assets")) return "vars";
  if (joined.startsWith("ui/") || joined.startsWith("ui.") || joined === "ui" || (runtimeId === "cooperative-rp-runtime" && joined.includes("ui"))) return "stage-project";
  return "basic";
}

export function extractPurePngBase64(dataUrlOrRaw) {
  const s = String(dataUrlOrRaw || "").trim();
  const idx = s.indexOf("base64,");
  return idx >= 0 ? s.slice(idx + 7).replace(/\s+/g, "") : s.replace(/\s+/g, "");
}

export function inspectPngBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 24) return { valid: false, width: 0, height: 0, bytes: bytes?.length || 0 };
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[i] !== sig[i]) return { valid: false, width: 0, height: 0, bytes: bytes.length };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return { valid: width > 0 && height > 0, width, height, bytes: bytes.length };
}

function bytesToBase64(bytes) {
  const chunks = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    chunks.push(String.fromCharCode(...slice));
  }
  return globalThis.btoa(chunks.join(""));
}

export function formatWorkshopProjectError(err, fallback = "操作失败") {
  const code = String(err?.code || "").trim();
  const raw = String(err?.message || "").trim();
  const isGeneric = !raw || /^操作未完成|^宿主操作失败/.test(raw);
  if (code === "WORKSHOP_PROJECT_INPUT") {
    if (!isGeneric) return `${raw}（${code}）`;
    return `当前作品结构与独立交互舞台工程要求不匹配（${code}）：若该作品自带旧版内联模板或尚未建立独立界面工程目录，请先核对作品模板配置。`;
  }
  if (!isGeneric) return code && !raw.includes(code) ? `${raw}（${code}）` : raw;
  return code ? `${fallback}（${code}）` : fallback;
}

export function classifyOutcomeError(err) {
  const code = String(err?.code || "").toUpperCase();
  if (err?.aborted || code === "REQUEST_ABORTED" || err?.name === "AbortError") {
    return { status: "aborted", label: "已中止", detail: err?.message || "操作已中止，未继续提交。" };
  }
  if (
    code === "RPH_02_NO_RECEIPT" ||
    code === "REQUEST_OUTCOME_UNKNOWN" ||
    code === "TOOL_OUTCOME_UNKNOWN" ||
    code === "TIMEOUT" ||
    code === "NETWORK_ERROR"
  ) {
    return {
      status: "unknown",
      label: "结果待核实",
      detail: "暂未确认是否保存成功；请先点「重新读取」核对最新草稿，先别重复提交。"
    };
  }
  return { status: "failed", label: "未生效", detail: err?.message || "操作未完成" };
}

function hotspotEntryDiffers(base, ov) {
  if (!base || !ov || typeof ov !== "object") return false;
  if (Array.isArray(ov.rect) && Array.isArray(base.rect)) {
    if (ov.rect.length !== base.rect.length) return true;
    for (let i = 0; i < base.rect.length; i += 1) {
      if (Math.abs(Number(ov.rect[i]) - Number(base.rect[i])) > 1e-6) return true;
    }
  }
  if (typeof ov.hint === "string" && ov.hint !== (base.hint ?? "")) return true;
  if (Array.isArray(ov.actions)) {
    const ba = Array.isArray(base.actions) ? base.actions : [];
    if (ov.actions.length !== ba.length || ov.actions.some((a, i) => a !== ba[i])) return true;
  }
  return false;
}

export function resolveEffectiveHotspotRegion(portraitHotspots, charId, regionName) {
  const base = portraitHotspots?.regions?.[regionName];
  if (!base || !Array.isArray(base.rect)) return null;
  const ov = charId && charId !== "__default__" ? portraitHotspots?.characters?.[charId]?.overrides?.[regionName] : null;
  const rect = Array.isArray(ov?.rect) ? ov.rect : base.rect;
  const hint = typeof ov?.hint === "string" ? ov.hint : (typeof base.hint === "string" ? base.hint : "");
  const actions = Array.isArray(ov?.actions) ? ov.actions : (Array.isArray(base.actions) ? base.actions : []);
  return {
    regionName,
    rect: rect.map((n) => Number(n)),
    hint,
    actions,
    isOverridden: hotspotEntryDiffers(base, ov)
  };
}

function renderPortraitHotspotsCalibrator(projState, configObj, { mobile = false } = {}) {
  const ph = configObj?.portraitHotspots;
  if (!ph || !ph.regions || typeof ph.regions !== "object") return "";
  const regionNames = Object.keys(ph.regions);
  if (!regionNames.length) return "";
  const charIds = ph.characters && typeof ph.characters === "object" ? Object.keys(ph.characters) : [];
  const activeChar = projState.hsCharId && (projState.hsCharId === "__default__" || charIds.includes(projState.hsCharId))
    ? projState.hsCharId
    : (charIds[0] || "__default__");
  const activeRegion = projState.hsRegionName && regionNames.includes(projState.hsRegionName)
    ? projState.hsRegionName
    : regionNames[0];
  const resolved = resolveEffectiveHotspotRegion(ph, activeChar, activeRegion);
  const draftX = projState.hsDraftX ?? (resolved ? String(resolved.rect[0]) : "0.4");
  const draftY = projState.hsDraftY ?? (resolved ? String(resolved.rect[1]) : "0.1");
  const draftW = projState.hsDraftW ?? (resolved ? String(resolved.rect[2]) : "0.1");
  const draftH = projState.hsDraftH ?? (resolved ? String(resolved.rect[3]) : "0.1");
  const draftHint = projState.hsDraftHint ?? (resolved?.hint || "");
  const draftActions = projState.hsDraftActions ?? (resolved?.actions || []).join("，");
  const loading = Boolean(projState.loading);

  const boxesHtml = regionNames.map((name) => {
    const item = resolveEffectiveHotspotRegion(ph, activeChar, name);
    if (!item) return "";
    const isSel = name === activeRegion;
    const rect = isSel
      ? [Number(draftX), Number(draftY), Number(draftW), Number(draftH)].map((v, idx) => (Number.isFinite(v) ? v : item.rect[idx]))
      : item.rect;
    const left = Math.max(0, Math.min(100, rect[0] * 100));
    const top = Math.max(0, Math.min(100, rect[1] * 100));
    const width = Math.max(2, Math.min(100 - left, rect[2] * 100));
    const height = Math.max(2, Math.min(100 - top, rect[3] * 100));
    const cls = `ws2-hs-box ${item.isOverridden ? "is-override" : "is-default"} ${isSel ? "is-selected" : ""}`;
    return `<button type="button" class="${cls}" data-action="ws2-hs-select-region" data-region-name="${esc(name)}" style="left:${left.toFixed(2)}%;top:${top.toFixed(2)}%;width:${width.toFixed(2)}%;height:${height.toFixed(2)}%;" title="${esc(name)}${item.isOverridden ? "（单人覆写）" : "（默认模板）"}"><span>${esc(name)}</span></button>`;
  }).join("");

  return `
    <div class="ws2-card" data-ws2-hotspot-calibrator>
      <div class="ws2-section-head">
        <span class="ws2-section-title">立绘热区可视化校准器（归一化 0–1 坐标 · 不破坏原图与源码）</span>
        <span class="ws2-card-sub">青色=默认模板 · 琥珀=单人覆写 · 高亮=当前选中</span>
      </div>
      <div class="ws2-tab-pills" style="margin-bottom:4px;">
        <button type="button" class="ws2-pill ${activeChar === "__default__" ? "is-active" : ""}" data-action="ws2-hs-select-char" data-char-id="__default__">全局默认模板</button>
        ${charIds.map((cid) => {
          const ovMap = ph.characters?.[cid]?.overrides;
          const hasOv = Boolean(ovMap && typeof ovMap === "object" && Object.entries(ovMap).some(([rn, entry]) => hotspotEntryDiffers(ph.regions?.[rn], entry)));
          return `<button type="button" class="ws2-pill ${activeChar === cid ? "is-active" : ""}" data-action="ws2-hs-select-char" data-char-id="${esc(cid)}">${esc(cid)}${hasOv ? " ★" : ""}</button>`;
        }).join("")}
      </div>
      <div class="ws2-hs-grid ${mobile ? "is-mobile" : ""}">
        <div class="ws2-hs-canvas-col">
          <div class="ws2-hs-canvas ${projState.hsPickMode ? "is-pick-mode" : ""}" data-ws2-hs-canvas ${projState.hsPickMode ? 'data-action="ws2-hs-canvas-click"' : ""} aria-label="立绘归一化热区预览画布">
            ${projState.hsBgPreviewUrl
              ? `<img class="ws2-hs-bg" src="${esc(projState.hsBgPreviewUrl)}" alt="参考立绘预览">`
              : `<svg class="ws2-hs-silhouette" viewBox="0 0 100 200" aria-hidden="true">
                  <circle cx="50" cy="24" r="13" fill="none" stroke="currentColor" stroke-width="0.9" stroke-dasharray="2 2"/>
                  <path d="M31 46 C31 39 69 39 69 46 L74 102 L65 102 L62 190 L52 190 L50 124 L48 190 L38 190 L35 102 L26 102 Z" fill="none" stroke="currentColor" stroke-width="0.9" stroke-dasharray="2 2"/>
                </svg>`}
            ${boxesHtml}
          </div>
          <div class="ws2-hs-tools">
            <input type="file" data-ws2-hs-bg-input accept="image/*" hidden>
            <button type="button" class="ws2-pill ${projState.hsPickMode ? "is-active" : ""}" data-action="ws2-hs-toggle-pick" title="开启后点击画布任意位置可直接移动当前热区中心">${projState.hsPickMode ? "点图定位：开" : "点图定位"}</button>
            <button type="button" class="ws2-btn-ghost" data-action="ws2-hs-pick-bg">${projState.hsBgPreviewUrl ? "更换参考图" : "载入参考立绘"}</button>
            ${projState.hsBgPreviewUrl ? `<button type="button" class="ws2-btn-ghost is-danger" data-action="ws2-hs-clear-bg">清除参考图</button>` : ""}
          </div>
        </div>
        <div class="ws2-hs-form">
          <div class="ws2-card-meta">
            <span class="ws2-badge ${resolved?.isOverridden ? "is-warn" : "is-ok"}">${activeChar === "__default__" ? "编辑全局模板" : (resolved?.isOverridden ? `${esc(activeChar)} 独立覆写` : `${esc(activeChar)} 沿用默认`)}</span>
            <span class="ws2-tag">区域：${esc(activeRegion)}</span>
          </div>
          <label class="ws2-field">
            <span>切换热区（共 ${regionNames.length} 处）</span>
            <select class="ws2-input" data-ws2-hs-region-select>
              ${regionNames.map((n) => `<option value="${esc(n)}" ${n === activeRegion ? "selected" : ""}>${esc(n)}${activeChar !== "__default__" && hotspotEntryDiffers(ph.regions?.[n], ph.characters?.[activeChar]?.overrides?.[n]) ? " ★" : ""}</option>`).join("")}
            </select>
          </label>
          <div class="ws2-hs-coords">
            <label class="ws2-field"><span>X (0–1)</span><input type="number" step="0.005" min="0" max="0.99" class="ws2-input" data-ws2-hs-field="x" value="${esc(draftX)}"></label>
            <label class="ws2-field"><span>Y (0–1)</span><input type="number" step="0.005" min="0" max="0.99" class="ws2-input" data-ws2-hs-field="y" value="${esc(draftY)}"></label>
            <label class="ws2-field"><span>宽 W</span><input type="number" step="0.005" min="0.01" max="1" class="ws2-input" data-ws2-hs-field="w" value="${esc(draftW)}"></label>
            <label class="ws2-field"><span>高 H</span><input type="number" step="0.005" min="0.01" max="1" class="ws2-input" data-ws2-hs-field="h" value="${esc(draftH)}"></label>
          </div>
          <label class="ws2-field">
            <span>触碰提示语</span>
            <input type="text" class="ws2-input" data-ws2-hs-field="hint" value="${esc(draftHint)}" placeholder="轻触该区域时的说明文字">
          </label>
          <label class="ws2-field">
            <span>可选动作（逗号分隔，1–8 项）</span>
            <input type="text" class="ws2-input" data-ws2-hs-field="actions" value="${esc(draftActions)}" placeholder="例如：摸摸头，提醒她">
          </label>
          <div class="ws2-card-actions">
            <button type="button" class="ws2-btn-primary" data-action="ws2-hs-save" data-char-id="${esc(activeChar)}" data-region-name="${esc(activeRegion)}" ${loading ? "disabled" : ""}>${activeChar === "__default__" ? "保存全局默认热区" : `保存为 ${esc(activeChar)} 单人覆写`}</button>
            ${activeChar !== "__default__" && resolved?.isOverridden ? `<button type="button" class="ws2-btn-ghost is-danger" data-action="ws2-hs-clear-override" data-char-id="${esc(activeChar)}" data-region-name="${esc(activeRegion)}" ${loading ? "disabled" : ""}>恢复默认模板</button>` : ""}
          </div>
        </div>
      </div>
    </div>
  `;
}

function summarizeVisualConfig(configObj = {}) {
  const assetsObj = configObj?.assets && typeof configObj.assets === "object"
    ? configObj.assets
    : (configObj?.mediaSlots && typeof configObj.mediaSlots === "object" ? configObj.mediaSlots : null);
  const assetCount = Array.isArray(assetsObj) ? assetsObj.length : (assetsObj ? Object.keys(assetsObj).length : 0);
  const ph = configObj?.portraitHotspots && typeof configObj.portraitHotspots === "object" ? configObj.portraitHotspots : null;
  const hs = configObj?.hotspots && typeof configObj.hotspots === "object" ? configObj.hotspots : null;
  const regionCount = ph?.regions && typeof ph.regions === "object" && !Array.isArray(ph.regions)
    ? Object.keys(ph.regions).length
    : (Array.isArray(hs?.defaults) ? hs.defaults.length : (Array.isArray(hs) ? hs.length : 0));
  const phChars = ph?.characters && typeof ph.characters === "object" && !Array.isArray(ph.characters) ? ph.characters : null;
  const charCount = phChars
    ? Object.keys(phChars).length
    : (hs?.characters && typeof hs.characters === "object" ? Object.keys(hs.characters).length : 0);
  const overrideCount = phChars
    ? Object.values(phChars).filter((c) => c?.overrides && typeof c.overrides === "object" && Object.entries(c.overrides).some(([rn, entry]) => hotspotEntryDiffers(ph?.regions?.[rn], entry))).length
    : 0;
  const collectionCount = Array.isArray(configObj?.collections) ? configObj.collections.length : 0;
  const themeName = typeof configObj?.theme === "string" ? configObj.theme : (configObj?.theme?.name || "");
  return { assetCount, defaultHotspots: regionCount, charHotspots: charCount, overrideCount, collectionCount, themeName };
}

export function renderAuthorMemoryPanel(memState = {}, { mobile = false, workOnly = false } = {}) {
  const scope = workOnly ? "work" : (memState.scope === "author" ? "author" : (memState.scope === "habits" ? "habits" : "work"));
  const items = Array.isArray(memState.items) ? memState.items : [];
  const habits = Array.isArray(memState.habits) ? memState.habits : [];
  const pending = Array.isArray(memState.pending) ? memState.pending : [];
  const query = String(memState.query || "");
  const loading = Boolean(memState.loading);
  const error = String(memState.error || "");
  const draftKind = scope === "author"
    ? "style"
    : (["decision", "redline", "character", "foreshadow"].includes(memState.draftKind) ? memState.draftKind : "decision");
  const kindOptions = scope === "author"
    ? [["style", "全局文风偏好"]]
    : [
        ["decision", "设计决策"],
        ["redline", "禁改红线"],
        ["character", "人物备忘"],
        ["foreshadow", "伏笔线索"]
      ];

  return `
    <section class="ws2-panel ${mobile ? "is-mobile" : ""}" data-ws2-panel="author-memory" data-mem-scope="${esc(scope)}">
      <div class="ws2-panel-head">
        ${workOnly
          ? `<strong style="font-size: 13.5px;">作品备忘（当前作品专属 · 审批写入）</strong>`
          : `<div class="ws2-tab-pills" role="tablist" aria-label="创作记忆范围">
          <button type="button" class="ws2-pill ${scope === "work" ? "is-active" : ""}" data-action="ws2-mem-scope" data-mem-scope="work">当前作品备忘</button>
          <button type="button" class="ws2-pill ${scope === "author" ? "is-active" : ""}" data-action="ws2-mem-scope" data-mem-scope="author">全局写作风格</button>
          <button type="button" class="ws2-pill ${scope === "habits" ? "is-active" : ""}" data-action="ws2-mem-scope" data-mem-scope="habits">通用创作习惯${habits.length ? ` (${habits.length})` : ""}</button>
        </div>`}
        <button type="button" class="ws2-btn-ghost" data-action="ws2-mem-refresh" ${loading ? "disabled" : ""}>${loading ? "刷新中…" : "刷新"}</button>
      </div>

      ${scope === "habits"
        ? `<div class="ws2-notice">本机跨作品保存的通用制卡与世界书习惯，仅供工坊助手参考，绝不会混入游玩正文或写入角色卡；如需新增或编辑，可前往「记忆 → 工坊创作」。</div>`
        : scope === "author"
          ? `<div class="ws2-notice is-warn">全局写作风格会跨作品生效，影响你在其他角色卡与活世界中的默认创作约束；所有变更须由你亲自批准后才会注入上下文。</div>`
          : `<div class="ws2-notice">当前作品备忘与普通对话记录隔离，仅在当前作品生效；AI 只能发起提议，只有你点「批准」才会写入。</div>`}
      ${error ? `<div class="ws2-notice is-danger" role="alert">${esc(error)}</div>` : ""}

      ${scope === "habits" ? `
        <div class="ws2-section">
          <div class="ws2-section-head">
            <span class="ws2-section-title">通用创作习惯（${habits.length}）</span>
            <div class="ws2-search-row">
              <input type="search" class="ws2-input ws2-search-input" data-ws2-mem-field="query" value="${esc(query)}" placeholder="检索习惯关键词…">
              <button type="button" class="ws2-btn-ghost" data-action="ws2-mem-search">搜索</button>
            </div>
          </div>
          ${habits.length === 0
            ? `<div class="ws2-empty">${loading ? "正在读取通用创作习惯…" : "暂无通用创作习惯。可在「记忆 → 工坊创作」中记录你的世界书写法与制卡习惯。"}</div>`
            : `<div class="ws2-card-list">
                ${habits.map((item) => `
                  <article class="ws2-card" data-habit-id="${esc(item.id)}">
                    <div class="ws2-card-meta">
                      <span class="ws2-badge is-accent">制卡习惯</span>
                      ${item.title ? `<strong style="font-size:12.5px;">${esc(item.title)}</strong>` : ""}
                    </div>
                    <p class="ws2-card-text">${esc(item.displayText || item.text || "")}</p>
                  </article>
                `).join("")}
              </div>`}
        </div>
      ` : `
      ${pending.length ? `
        <div class="ws2-section">
          <div class="ws2-section-title">待你审批的提案（${pending.length}）</div>
          <div class="ws2-card-list">
            ${pending.map((p) => {
              const opLabel = p.op === "delete" ? "删除" : p.op === "update" ? "修改" : "新增";
              const kind = p.after?.kind || p.before?.kind || "decision";
              return `
                <article class="ws2-card is-proposal" data-proposal-id="${esc(p.proposalId)}">
                  <div class="ws2-card-meta">
                    <span class="ws2-badge is-accent">${esc(opLabel)} · ${esc(AUTHOR_MEMORY_KIND_LABELS[kind] || kind)}</span>
                    ${p.scope === "author" ? `<span class="ws2-badge is-warn">影响其他作品</span>` : ""}
                  </div>
                  ${p.before?.text ? `<div class="ws2-diff-box is-before"><span class="ws2-diff-label">改前</span><div>${esc(p.before.text)}</div></div>` : ""}
                  ${p.after?.text ? `<div class="ws2-diff-box is-after"><span class="ws2-diff-label">改后</span><div>${esc(p.after.text)}</div></div>` : ""}
                  <div class="ws2-card-actions">
                    <button type="button" class="ws2-btn-primary" data-action="ws2-mem-decide" data-mem-scope="${esc(p.scope || scope)}" data-proposal-id="${esc(p.proposalId)}" data-approve="1">批准写入</button>
                    <button type="button" class="ws2-btn-ghost" data-action="ws2-mem-decide" data-mem-scope="${esc(p.scope || scope)}" data-proposal-id="${esc(p.proposalId)}" data-approve="0">驳回</button>
                  </div>
                </article>
              `;
            }).join("")}
          </div>
        </div>
      ` : ""}

      <div class="ws2-section">
        <div class="ws2-section-title">新增一条记忆提议</div>
        <div class="ws2-form-grid">
          <div class="ws2-form-row">
            <select class="ws2-input" data-ws2-mem-field="kind" aria-label="记忆类型">
              ${kindOptions.map(([val, lbl]) => `<option value="${esc(val)}" ${draftKind === val ? "selected" : ""}>${esc(lbl)}</option>`).join("")}
            </select>
            <input type="text" class="ws2-input" data-ws2-mem-field="tags" value="${esc(memState.draftTags || "")}" placeholder="标签（逗号分隔，可选）">
            <label class="ws2-check"><input type="checkbox" data-ws2-mem-field="pinned" ${memState.draftPinned ? "checked" : ""}><span>置顶</span></label>
          </div>
          <textarea class="ws2-textarea" rows="2" data-ws2-mem-field="text" placeholder="${scope === "author" ? "例如：偏好冷峻白描与物理动作描写，避免情绪说明书。" : "例如：红线——不能提前向玩家剧透真凶身份。"}">${esc(memState.draftText || "")}</textarea>
          <div class="ws2-card-actions">
            <button type="button" class="ws2-btn-primary" data-action="ws2-mem-propose" data-mem-scope="${esc(scope)}">提交记忆提议</button>
          </div>
        </div>
      </div>

      <div class="ws2-section">
        <div class="ws2-section-head">
          <span class="ws2-section-title">已确认记忆（${items.length}${typeof memState.total === "number" && memState.total > items.length ? ` / ${memState.total}` : ""}）</span>
          <div class="ws2-search-row">
            <input type="search" class="ws2-input ws2-search-input" data-ws2-mem-field="query" value="${esc(query)}" placeholder="检索关键词…">
            <button type="button" class="ws2-btn-ghost" data-action="ws2-mem-search">搜索</button>
          </div>
        </div>
        ${items.length === 0
          ? `<div class="ws2-empty">${loading ? "正在读取创作记忆…" : "暂无已确认的创作记忆。你可以上方手动提议，或在工坊对话里让 AI 整理设计决策。"}</div>`
          : `<div class="ws2-card-list">
              ${items.map((item) => `
                <article class="ws2-card" data-mem-id="${esc(item.id)}">
                  <div class="ws2-card-meta">
                    <span class="ws2-badge ${item.kind === "redline" ? "is-danger" : ""}">${esc(AUTHOR_MEMORY_KIND_LABELS[item.kind] || item.kind || "记录")}</span>
                    ${item.pinned ? `<span class="ws2-badge is-accent">置顶</span>` : ""}
                    ${(Array.isArray(item.tags) ? item.tags : []).map((t) => `<span class="ws2-tag">#${esc(t)}</span>`).join("")}
                    <span class="ws2-rev">第 ${esc(item.revision ?? 1)} 版</span>
                  </div>
                  <p class="ws2-card-text">${esc(item.text || "")}</p>
                  <div class="ws2-card-actions">
                    <button type="button" class="ws2-btn-ghost is-danger" data-action="ws2-mem-delete" data-mem-scope="${esc(scope)}" data-mem-id="${esc(item.id)}" data-mem-rev="${esc(item.revision ?? 1)}">提议删除</button>
                  </div>
                </article>
              `).join("")}
            </div>`}
      </div>
      `}
    </section>
  `;
}

export function renderHealthAuditPanel(healthState = {}, { mobile = false } = {}) {
  const loading = Boolean(healthState.loading);
  const error = String(healthState.error || "");
  const report = healthState.report || null;
  const stale = Boolean(healthState.stale && report);
  const disableActions = stale || (loading && Boolean(report));
  const filter = healthState.filter || "all";
  const allIssues = Array.isArray(report?.issues) ? report.issues : [];
  const errorsCount = allIssues.filter((i) => i.severity === "error").length;
  const warnsCount = allIssues.filter((i) => i.severity !== "error").length;
  const shown = filter === "error"
    ? allIssues.filter((i) => i.severity === "error")
    : filter === "warning"
      ? allIssues.filter((i) => i.severity !== "error")
      : allIssues;
  const pageLimit = Math.max(20, Number(healthState.pageLimit) || 60);
  const visibleIssues = shown.slice(0, pageLimit);
  const remainingIssues = Math.max(0, shown.length - visibleIssues.length);
  const budget = report?.budget || null;
  const usedTokens = Number(budget?.constantTokens ?? budget?.tokens ?? 0);
  const maxTokens = Math.max(1, Number(budget?.constantTokenBudget ?? budget?.budgetTokens ?? 4096));
  const pct = Math.min(100, Math.round((usedTokens / maxTokens) * 100));
  const edgeCount = Array.isArray(report?.edges) ? report.edges.length : Number(report?.edgeCount || 0);

  return `
    <section class="ws2-panel ${mobile ? "is-mobile" : ""}" data-ws2-panel="health-audit">
      <div class="ws2-panel-head">
        <div class="ws2-tab-pills">
          <button type="button" class="ws2-pill ${filter === "all" ? "is-active" : ""}" data-action="ws2-health-filter" data-filter="all">全部 (${allIssues.length})</button>
          <button type="button" class="ws2-pill ${filter === "error" ? "is-active" : ""}" data-action="ws2-health-filter" data-filter="error">硬错误 (${errorsCount})</button>
          <button type="button" class="ws2-pill ${filter === "warning" ? "is-active" : ""}" data-action="ws2-health-filter" data-filter="warning">警告 (${warnsCount})</button>
        </div>
        <button type="button" class="ws2-btn-primary" data-action="ws2-health-run" ${loading ? "disabled" : ""}>${loading ? "体检中…" : "重新体检"}</button>
      </div>

      ${error ? `<div class="ws2-notice is-danger" role="alert">${esc(error)}</div>` : ""}

      ${report ? `
        <div class="ws2-summary-strip">
          <span class="ws2-badge ${report.ok ? "is-ok" : "is-danger"}">${report.ok ? "无阻断硬错误" : `发现 ${errorsCount} 项硬错误`}</span>
          <span class="ws2-stat">引用关系 <strong>${edgeCount}</strong> 条</span>
          <span class="ws2-stat">草稿 <strong>第 ${esc(report.revision ?? 0)} 版</strong></span>
          ${budget ? `<span class="ws2-stat">常驻预算 <strong>${usedTokens} / ${maxTokens}</strong> (${pct}%)</span>` : ""}
        </div>
        ${disableActions ? `<div class="ws2-notice is-warn" role="status" data-ws2-health-stale>${loading ? `草稿版本已变化，正在按最新草稿重新体检；下方第 ${esc(report.revision ?? 0)} 版旧结果暂已禁用定位与修复。` : `草稿版本已变化，下方报告为第 ${esc(report.revision ?? 0)} 版旧结果，已禁用定位与修复；请点击「重新体检」更新。`}</div>` : ""}
        <div class="ws2-notice">仅基于当前草稿静态声明与引用图校验；未命中不等于条目被删除，体检说明不包含未公开剧透。</div>
        ${shown.length === 0
          ? `<div class="ws2-empty">${allIssues.length === 0 ? "作品查错全部通过：未发现语法损坏、递归环路、未知引用或隐私泄漏。" : "当前筛选下暂无问题项。"}</div>`
          : `<div class="ws2-card-list">
              ${visibleIssues.map((issue) => {
                const isErr = issue.severity === "error";
                const rawTargetPath = issue.targetPath;
                const targetPathArr = Array.isArray(rawTargetPath)
                  ? rawTargetPath.map((s) => String(s ?? "")).filter(Boolean)
                  : (typeof rawTargetPath === "string" && rawTargetPath.trim() ? [rawTargetPath.trim()] : []);
                const pathStr = targetPathArr.join(" › ");
                const targetMod = inferWorkshopModuleFromTargetPath(targetPathArr, report.runtimeId);
                const fixMod = resolveWorkshopFixModuleFromTargetPath(rawTargetPath);
                const entryIdText = issue.entryId !== undefined && issue.entryId !== null && String(issue.entryId) !== ""
                  ? String(issue.entryId)
                  : "";
                return `
                  <article class="ws2-card ${isErr ? "is-error" : "is-warn"}" data-issue-id="${esc(issue.issueId ?? "")}">
                    <div class="ws2-card-meta">
                      <span class="ws2-badge ${isErr ? "is-danger" : "is-warn"}">${isErr ? "错误" : "警告"} · ${esc(issue.code || "ISSUE")}</span>
                      ${entryIdText !== "" ? `<span class="ws2-tag">条目 ${esc(entryIdText)}</span>` : ""}
                    </div>
                    <p class="ws2-card-text">${esc(issue.message || "")}</p>
                    ${issue.suggestion ? `<p class="ws2-card-sub">建议：${esc(issue.suggestion)}</p>` : ""}
                    ${pathStr ? `<div class="ws2-path-crumb">${esc(pathStr)}</div>` : ""}
                    <div class="ws2-card-actions">
                      <button type="button" class="ws2-btn-ghost" data-action="ws2-health-locate" data-target-mod="${esc(targetMod)}" data-entry-id="${esc(entryIdText)}" ${disableActions ? "disabled" : ""}>定位编辑</button>
                      <button type="button" class="ws2-btn-primary" data-action="ws2-health-fix-ai" data-issue-id="${esc(issue.issueId ?? "")}" data-issue-code="${esc(issue.code || "")}" data-issue-msg="${esc(issue.message || "")}" data-target-mod="${esc(fixMod)}" data-target-path="${esc(targetPathArr.length ? JSON.stringify(targetPathArr) : "")}" data-entry-id="${esc(entryIdText)}" data-runtime-id="${esc(report.runtimeId || "")}" ${disableActions ? "disabled" : ""}>交给 AI 修复</button>
                    </div>
                  </article>
                `;
              }).join("")}
            </div>
            ${remainingIssues > 0 ? `
              <div class="ws2-card-actions" style="justify-content: space-between; align-items: center;" data-ws2-health-pager>
                <span class="ws2-card-sub">已分页展示 ${visibleIssues.length} / ${shown.length} 条诊断（保护万条大卡流畅渲染）</span>
                <button type="button" class="ws2-btn-ghost" data-action="ws2-health-more">再加载 60 条（余 ${remainingIssues}）</button>
              </div>
            ` : ""}`}
      ` : `<div class="ws2-empty">${loading ? "正在扫描世界书、正则、变量与跨资产引用图…" : "点击「重新体检」扫描当前作品草稿。"}</div>`}
    </section>
  `;
}

export function renderStageProjectPanel(projState = {}, { mobile = false } = {}) {
  const loading = Boolean(projState.loading);
  const error = String(projState.error || "");
  const opened = Boolean(projState.opened);
  const configObj = projState.config?.config || {};
  const configRev = projState.config?.revision ?? 0;
  const sources = Array.isArray(projState.sources) ? projState.sources : [];
  const activeSourceName = projState.activeSourceName || sources[0]?.name || "";
  const activeSourceText = projState.sourceText ?? "";
  const activeSourceRev = projState.sourceRevision ?? 0;
  const showSourceEditor = Boolean(projState.showSourceEditor);
  const exportFormat = projState.exportFormat === "png" ? "png" : "rphpack";
  const exportPurpose = projState.exportPurpose === "private" ? "private" : "public";
  const pubAudit = projState.pubAudit || null;
  const exportResult = projState.exportResult || null;
  const conflictNotice = String(projState.conflictNotice || "");
  const lastReceipt = projState.lastReceipt || null;
  const pendingOpId = String(projState.pendingOpId || "");
  const visualMeta = summarizeVisualConfig(configObj);
  const receiptBadgeCls = lastReceipt?.status === "completed" ? "is-ok" : (lastReceipt?.status === "unknown" || lastReceipt?.status === "aborted") ? "is-warn" : "is-danger";

  if (!opened) {
    const placement = projState.scaffoldPlacement || "stage";
    const hostComposer = projState.scaffoldHostComposer || "docked";
    return `
      <section class="ws2-panel ${mobile ? "is-mobile" : ""}" data-ws2-panel="stage-project">
        <div class="ws2-notice">同一份 LW 作品工程同时支持「可视化配置」与「展开源码开发」，互不覆盖；并可一键校验导出为单 PNG 作品卡或独立 <code>.rphpack</code>。</div>
        ${error ? `<div class="ws2-notice is-danger" role="alert">${esc(error)}</div>` : ""}
        <div class="ws2-card">
          <div class="ws2-section-title">初始化或打开互动舞台工程</div>
          <div class="ws2-form-grid">
            <label class="ws2-field">
              <span>舞台展示形态</span>
              <select class="ws2-input" data-ws2-proj-field="scaffoldPlacement">
                <option value="stage" ${placement === "stage" ? "selected" : ""}>全舞台（stage）</option>
                <option value="side" ${placement === "side" ? "selected" : ""}>侧栏面板（side）</option>
                <option value="floating" ${placement === "floating" ? "selected" : ""}>悬浮浮窗（floating）</option>
              </select>
            </label>
            <label class="ws2-field">
              <span>默认输入框模式</span>
              <select class="ws2-input" data-ws2-proj-field="scaffoldHostComposer">
                <option value="docked" ${hostComposer === "docked" ? "selected" : ""}>常规停靠（docked）</option>
                <option value="overlay" ${hostComposer === "overlay" ? "selected" : ""}>舞台浮层（overlay）</option>
                <option value="none" ${hostComposer === "none" ? "selected" : ""}>由作品呼出（none）</option>
              </select>
            </label>
          </div>
          <div class="ws2-card-actions">
            <button type="button" class="ws2-btn-primary" data-action="ws2-proj-scaffold" ${loading ? "disabled" : ""}>创建互动舞台工程</button>
            <button type="button" class="ws2-btn-ghost" data-action="ws2-proj-open" ${loading ? "disabled" : ""}>打开已有工程</button>
          </div>
        </div>
      </section>
    `;
  }

  return `
    <section class="ws2-panel ${mobile ? "is-mobile" : ""}" data-ws2-panel="stage-project" data-draft-rev="${esc(projState.draftRevision ?? 0)}">
      <div class="ws2-panel-head">
        <div class="ws2-summary-strip">
          <span class="ws2-badge is-ok">互动舞台工程已就绪</span>
          <span class="ws2-stat">草稿 <strong>第 ${esc(projState.draftRevision ?? 0)} 版</strong></span>
          <span class="ws2-stat" title="${esc(configRev)}">配置已同步</span>
          <span class="ws2-stat">源码 <strong>${sources.length}</strong> 个文件</span>
        </div>
        <button type="button" class="ws2-btn-ghost" data-action="ws2-proj-open" ${loading ? "disabled" : ""}>重新读取</button>
      </div>

      ${error ? `<div class="ws2-notice is-danger" role="alert">${esc(error)}</div>` : ""}
      ${conflictNotice ? `<div class="ws2-notice is-warn" role="alert">${esc(conflictNotice)}</div>` : ""}
      ${lastReceipt ? `
        <div class="ws2-exec-receipt" data-ws2-exec-receipt data-receipt-status="${esc(lastReceipt.status)}" role="status">
          <span class="ws2-badge ${receiptBadgeCls}">${esc(lastReceipt.label)}</span>
          <span class="ws2-card-sub"><strong>${esc(lastReceipt.actionLabel)}</strong> · ${esc(lastReceipt.detail)}</span>
          ${pendingOpId ? `<button type="button" class="ws2-btn-ghost" data-action="ws2-proj-check-op" ${loading ? "disabled" : ""}>核对保存结果</button>` : ""}
        </div>
      ` : ""}
      ${(visualMeta.assetCount || visualMeta.defaultHotspots || visualMeta.charHotspots || visualMeta.collectionCount || visualMeta.themeName) ? `
        <div class="ws2-summary-strip" data-ws2-visual-meta>
          ${visualMeta.themeName ? `<span class="ws2-stat">视觉主题 <strong>${esc(visualMeta.themeName)}</strong></span>` : ""}
          ${visualMeta.collectionCount ? `<span class="ws2-stat">T2 集合 <strong>${visualMeta.collectionCount}</strong> 个</span>` : ""}
          ${visualMeta.assetCount ? `<span class="ws2-stat">素材槽 <strong>${visualMeta.assetCount}</strong> 项</span>` : ""}
          ${visualMeta.defaultHotspots ? `<span class="ws2-stat">立绘热区模板 <strong>${visualMeta.defaultHotspots}</strong> 处</span>` : ""}
          ${visualMeta.charHotspots ? `<span class="ws2-stat">登记立绘角色 <strong>${visualMeta.charHotspots}</strong> 位${visualMeta.overrideCount ? `（单人覆写 ${visualMeta.overrideCount} 位）` : ""}</span>` : ""}
        </div>
      ` : ""}

      <div class="ws2-card">
        <div class="ws2-section-title">基础可视化配置（ui/ui-config.json · 保留手写源码）</div>
        <div class="ws2-form-grid">
          <label class="ws2-field">
            <span>舞台标题</span>
            <input type="text" class="ws2-input" data-ws2-proj-field="cfgTitle" value="${esc(projState.cfgTitle ?? configObj.title ?? "")}" placeholder="作品舞台标题">
          </label>
          <label class="ws2-field">
            <span>开场导语（intro）</span>
            <textarea class="ws2-textarea" rows="2" data-ws2-proj-field="cfgIntro" placeholder="舞台初始呈现的导语文本">${esc(projState.cfgIntro ?? configObj.intro ?? "")}</textarea>
          </label>
          <label class="ws2-field">
            <span>默认输入框模式</span>
            <select class="ws2-input" data-ws2-proj-field="cfgHostComposer">
              ${["docked", "overlay", "none"].map((m) => `<option value="${m}" ${(projState.cfgHostComposer ?? configObj.hostComposer ?? "docked") === m ? "selected" : ""}>${m}</option>`).join("")}
            </select>
          </label>
        </div>
        <div class="ws2-card-actions">
          <button type="button" class="ws2-btn-primary" data-action="ws2-proj-save-config" ${loading ? "disabled" : ""}>保存配置补丁</button>
          ${configObj?.portraitHotspots?.regions ? `<button type="button" class="ws2-btn-ghost" data-action="ws2-proj-toggle-hotspots">${projState.showHotspotEditor ? "收起热区校准器" : "展开立绘热区校准器"}</button>` : ""}
          <button type="button" class="ws2-btn-ghost" data-action="ws2-proj-toggle-source">${showSourceEditor ? "收起源码编辑器" : "展开多文件源码"}</button>
        </div>
        ${projState.configConflict?.server ? `
          <div class="ws2-notice is-warn" data-ws2-config-conflict role="region" aria-label="配置修订冲突对比">
            <div><strong>最新配置已更新</strong>——你的本地修改已完整保留在上方表单：</div>
            <div class="ws2-card-sub">标题：${esc(projState.configConflict.server.title || "（空）")} · 输入框：${esc(projState.configConflict.server.hostComposer || "docked")}</div>
            ${projState.configConflict.server.intro ? `<div class="ws2-card-sub">导语：${esc(projState.configConflict.server.intro)}</div>` : ""}
            <div class="ws2-card-actions">
              <button type="button" class="ws2-btn-primary" data-action="ws2-proj-keep-local-config">保留本地修改（可继续保存）</button>
              <button type="button" class="ws2-btn-ghost" data-action="ws2-proj-use-server-config">放弃本地修改，采用服务端配置</button>
            </div>
          </div>
        ` : ""}
      </div>

      ${projState.showHotspotEditor ? renderPortraitHotspotsCalibrator(projState, configObj, { mobile }) : ""}

      ${showSourceEditor ? `
        <div class="ws2-card">
          <div class="ws2-section-head">
            <span class="ws2-section-title" title="${esc(activeSourceRev)}">工程源码文件</span>
            <div class="ws2-tab-pills">
              ${sources.map((s) => `
                <button type="button" class="ws2-pill ${s.name === activeSourceName ? "is-active" : ""}" data-action="ws2-proj-select-source" data-source-name="${esc(s.name)}">${esc(s.name)} (${formatBytesCompact(s.size)})</button>
              `).join("")}
            </div>
          </div>
          <textarea class="ws2-code-editor" rows="10" spellcheck="false" data-ws2-proj-field="sourceText" aria-label="源码内容">${esc(activeSourceText)}</textarea>
          <div class="ws2-card-actions">
            <button type="button" class="ws2-btn-primary" data-action="ws2-proj-save-source" data-source-name="${esc(activeSourceName)}" ${loading ? "disabled" : ""}>保存 ${esc(activeSourceName || "当前文件")}</button>
            <button type="button" class="ws2-btn-ghost" data-action="ws2-proj-reload-source" data-source-name="${esc(activeSourceName)}">重新读取文件</button>
          </div>
          ${projState.sourceConflict && projState.sourceConflict.name === activeSourceName && projState.sourceConflict.serverText != null ? `
            <div class="ws2-notice is-warn" data-ws2-source-conflict role="region" aria-label="源码修订冲突对比">
              <div><strong>最新源码 ${esc(activeSourceName)} 已更新</strong>——你的本地修改已完整保留在上方编辑器：</div>
              <pre class="ws2-code-editor" style="margin:6px 0;max-height:180px;overflow:auto;white-space:pre-wrap;">${esc(projState.sourceConflict.serverText)}</pre>
              <div class="ws2-card-actions">
                <button type="button" class="ws2-btn-primary" data-action="ws2-proj-keep-local-source">保留本地修改（可继续保存）</button>
                <button type="button" class="ws2-btn-ghost" data-action="ws2-proj-use-server-source">放弃本地修改，采用服务端源码</button>
              </div>
            </div>
          ` : ""}
        </div>
      ` : ""}

      <div class="ws2-card">
        <div class="ws2-section-title">一键校验并导出发行包</div>
        <div class="ws2-form-grid">
          <div class="ws2-tab-pills" role="group" aria-label="导出用途">
            <button type="button" class="ws2-pill ${exportPurpose === "public" ? "is-active" : ""}" data-action="ws2-proj-export-purpose" data-purpose="public">公开分享（须通过发布检查）</button>
            <button type="button" class="ws2-pill ${exportPurpose === "private" ? "is-active" : ""}" data-action="ws2-proj-export-purpose" data-purpose="private">私人本地备份</button>
          </div>
          <div class="ws2-tab-pills">
            <button type="button" class="ws2-pill ${exportFormat === "rphpack" ? "is-active" : ""}" data-action="ws2-proj-export-format" data-format="rphpack">独立作品包 (.rphpack)</button>
            <button type="button" class="ws2-pill ${exportFormat === "png" ? "is-active" : ""}" data-action="ws2-proj-export-format" data-format="png">单 PNG 作品卡 (.png)</button>
          </div>
          <label class="ws2-field">
            <span>导出文件名</span>
            <input type="text" class="ws2-input" data-ws2-proj-field="exportFilename" value="${esc(projState.exportFilename || `work-release.${exportFormat}`)}" placeholder="例如 my-world.rphpack">
          </label>
          ${exportFormat === "png" ? `
            <div class="ws2-form-row">
              <input type="file" data-ws2-cover-input accept=".png,image/png" hidden>
              <button type="button" class="ws2-btn-ghost" data-action="ws2-proj-pick-cover" ${loading ? "disabled" : ""}>${projState.coverId ? "更换 PNG 封面" : "选择 PNG 封面（≤8 MiB）"}</button>
              ${projState.coverId ? `<button type="button" class="ws2-btn-ghost is-danger" data-action="ws2-proj-clear-cover" ${loading ? "disabled" : ""}>清除封面</button>` : ""}
            </div>
            ${projState.coverId ? `
              <div class="ws2-cover-preview" data-ws2-cover-preview>
                ${projState.coverPreviewUrl ? `<img class="ws2-cover-thumb" src="${esc(projState.coverPreviewUrl)}" alt="PNG 封面预览">` : ""}
                <div class="ws2-cover-meta">
                  <strong>${esc(projState.coverName || "cover.png")}</strong>
                  <span class="ws2-card-sub">${projState.coverDims ? `${esc(projState.coverDims)} · ` : ""}${projState.coverBytes ? `${formatBytesCompact(projState.coverBytes)} · ` : ""}已通过检查</span>
                </div>
              </div>
            ` : ""}
          ` : ""}
        </div>
        <div class="ws2-card-actions">
          <button type="button" class="ws2-btn-ghost" data-action="ws2-proj-audit-pub" ${loading ? "disabled" : ""}>发布合规预检</button>
          <button type="button" class="ws2-btn-primary" data-action="ws2-proj-export" ${loading ? "disabled" : ""}>${exportPurpose === "private" ? "校验并导出私人备份" : "校验并导出公开包"}</button>
        </div>
        ${pubAudit ? `
          <div class="ws2-notice ${pubAudit.publishable ? "is-ok" : "is-danger"}" data-ws2-pub-audit role="region" aria-label="发布检查结果">
            <div>
              <strong>${pubAudit.publishable ? "✓ 发布检查通过，可导出公开分享包" : (pubAudit.blocked ? "公开发布被拦截（PUBLICATION_BLOCKED）" : "发布检查发现待处理项")}</strong>
              ${!pubAudit.publishable ? `<div class="ws2-card-sub">公开导出不会自动改为私人备份；请先修复以下问题，或由你手动切换为「私人本地备份」。</div>` : ""}
            </div>
            ${Array.isArray(pubAudit.issues) && pubAudit.issues.length ? `
              <div class="ws2-list" style="margin-top:6px;">
                ${pubAudit.issues.map((item) => {
                  const tp = Array.isArray(item.targetPath) ? item.targetPath.join(".") : String(item.targetPath || item.sourcePath || "");
                  return `
                    <div class="ws2-list-row" data-pub-issue-code="${esc(item.code || "")}">
                      <span class="ws2-badge is-danger">${esc(item.severity || "error")}</span>
                      <span class="ws2-card-sub" style="flex:1;"><strong>${esc(item.message || item.code || "未通过发布检查")}</strong>${tp ? ` · <code>${esc(tp)}</code>` : ""}</span>
                      ${tp ? `<button type="button" class="ws2-btn-ghost" data-action="ws2-pub-locate" data-target-path="${esc(tp)}">定位</button>` : ""}
                    </div>
                  `;
                }).join("")}
              </div>
            ` : ""}
          </div>
        ` : ""}
        ${exportResult ? `
          <div class="ws2-export-receipt" data-ws2-export-receipt>
            <div><strong>导出成功（${exportResult.purpose === "private" ? "私人备份" : "公开分享"}）：</strong>${esc(exportResult.filename)} · ${formatBytesCompact(exportResult.bytes)}（解包 ${formatBytesCompact(exportResult.totalBytes)}，共 ${esc(exportResult.entries)} 个文件）</div>
            <div class="ws2-card-sub">修订校验：<code>${esc(String(exportResult.packageRevision || "").slice(0, 16))}</code></div>
            ${Array.isArray(exportResult.warnings) && exportResult.warnings.length ? `<div class="ws2-notice is-warn">告警 ${exportResult.warnings.length} 项：${esc(exportResult.warnings.map((w) => w.message || w.code || String(w)).join("；"))}</div>` : ""}
            ${exportResult.downloadUrl ? `<a class="ws2-btn-primary ws2-download-link" href="${esc(exportResult.downloadUrl)}" download="${esc(exportResult.filename)}">下载成品包</a>` : ""}
          </div>
        ` : ""}
      </div>
    </section>
  `;
}

export function createWorkshopV2Controller({
  getApi,
  getScope,
  getDraftRevision,
  getSourceRevision = null,
  onDraftRevisionChange = () => {},
  onLocateModule = () => {},
  onSendToAi = () => {},
  onRender = () => {},
  showToast = () => {},
  doc = globalThis.document
} = {}) {
  const buckets = new Map();

  function keyOf(scope) {
    return scope?.runtimeId && scope?.workId ? `${scope.runtimeId}:${scope.workId}` : "";
  }

  function getBucket(scope) {
    const k = keyOf(scope);
    if (!k) return null;
    if (!buckets.has(k)) {
      buckets.set(k, {
        memory: { scope: "work", items: [], habits: [], pending: [], total: 0, query: "", draftKind: "decision", draftText: "", draftTags: "", draftPinned: false, loading: false, error: "", loaded: false, attempted: false },
        health: { loading: false, error: "", report: null, filter: "all", pageLimit: 60, loaded: false, attempted: false, auditedRevision: null, auditedSourceRevision: null, lastAttemptedRevision: null, lastAttemptedSourceRevision: null, requestSeq: 0, stale: false },
        project: {
          loading: false,
          attempted: false,
          error: "",
          conflictNotice: "",
          configConflict: null,
          sourceConflict: null,
          opened: false,
          draftRevision: null,
          config: null,
          sources: [],
          activeSourceName: "",
          sourceText: "",
          serverSourceText: "",
          sourceRevision: 0,
          showSourceEditor: false,
          showHotspotEditor: false,
          hsPickMode: false,
          hsBgPreviewUrl: "",
          hsBgName: "",
          hsCharId: "",
          hsRegionName: "",
          hsDraftX: null,
          hsDraftY: null,
          hsDraftW: null,
          hsDraftH: null,
          hsDraftHint: null,
          hsDraftActions: null,
          scaffoldPlacement: "stage",
          scaffoldHostComposer: "docked",
          cfgTitle: null,
          cfgIntro: null,
          cfgHostComposer: null,
          exportFormat: "rphpack",
          exportPurpose: "public",
          pubAudit: null,
          pendingOpId: "",
          pendingOpLabel: "",
          exportFilename: "",
          coverId: "",
          coverName: "",
          coverBytes: 0,
          coverDims: "",
          coverPreviewUrl: "",
          exportResult: null,
          lastReceipt: null
        }
      });
    }
    return buckets.get(k);
  }

  function syncDraftFieldsFromDom(rootEl, bucket) {
    if (!rootEl || !bucket) return;
    const readVal = (sel) => {
      const el = rootEl.querySelector?.(sel);
      if (!el) return undefined;
      return el.type === "checkbox" ? Boolean(el.checked) : el.value;
    };
    const m = bucket.memory;
    const kind = readVal('[data-ws2-mem-field="kind"]'); if (kind !== undefined) m.draftKind = kind;
    const text = readVal('[data-ws2-mem-field="text"]'); if (text !== undefined) m.draftText = text;
    const tags = readVal('[data-ws2-mem-field="tags"]'); if (tags !== undefined) m.draftTags = tags;
    const pinned = readVal('[data-ws2-mem-field="pinned"]'); if (pinned !== undefined) m.draftPinned = pinned;
    const query = readVal('[data-ws2-mem-field="query"]'); if (query !== undefined) m.query = query;

    const p = bucket.project;
    const sp = readVal('[data-ws2-proj-field="scaffoldPlacement"]'); if (sp !== undefined) p.scaffoldPlacement = sp;
    const sh = readVal('[data-ws2-proj-field="scaffoldHostComposer"]'); if (sh !== undefined) p.scaffoldHostComposer = sh;
    const ct = readVal('[data-ws2-proj-field="cfgTitle"]'); if (ct !== undefined) p.cfgTitle = ct;
    const ci = readVal('[data-ws2-proj-field="cfgIntro"]'); if (ci !== undefined) p.cfgIntro = ci;
    const ch = readVal('[data-ws2-proj-field="cfgHostComposer"]'); if (ch !== undefined) p.cfgHostComposer = ch;
    const st = readVal('[data-ws2-proj-field="sourceText"]'); if (st !== undefined) p.sourceText = st;
    const ef = readVal('[data-ws2-proj-field="exportFilename"]'); if (ef !== undefined) p.exportFilename = ef;
    const hx = readVal('[data-ws2-hs-field="x"]'); if (hx !== undefined) p.hsDraftX = hx;
    const hy = readVal('[data-ws2-hs-field="y"]'); if (hy !== undefined) p.hsDraftY = hy;
    const hw = readVal('[data-ws2-hs-field="w"]'); if (hw !== undefined) p.hsDraftW = hw;
    const hh = readVal('[data-ws2-hs-field="h"]'); if (hh !== undefined) p.hsDraftH = hh;
    const hHint = readVal('[data-ws2-hs-field="hint"]'); if (hHint !== undefined) p.hsDraftHint = hHint;
    const hAct = readVal('[data-ws2-hs-field="actions"]'); if (hAct !== undefined) p.hsDraftActions = hAct;
  }

  function resetHotspotDraftFromConfig(p) {
    p.hsDraftX = null;
    p.hsDraftY = null;
    p.hsDraftW = null;
    p.hsDraftH = null;
    p.hsDraftHint = null;
    p.hsDraftActions = null;
  }

  async function ensureDraftRevision(scope, bucket, { force = false } = {}) {
    const api = getApi?.();
    if (!force) {
      const cur = getDraftRevision?.(scope);
      if (Number.isInteger(cur)) {
        bucket.project.draftRevision = cur;
        return cur;
      }
      if (Number.isInteger(bucket.project.draftRevision)) return bucket.project.draftRevision;
    }
    if (api?.workshopSkills?.readCard) {
      const res = await api.workshopSkills.readCard({ scope });
      const rev = Number(res?.revision ?? 0);
      bucket.project.draftRevision = rev;
      onDraftRevisionChange(scope, rev);
      return rev;
    }
    const cur = getDraftRevision?.(scope);
    if (Number.isInteger(cur)) {
      bucket.project.draftRevision = cur;
      return cur;
    }
    return Number.isInteger(bucket.project.draftRevision) ? bucket.project.draftRevision : 0;
  }

  async function refreshMemory(scope, { preserveDomDrafts = true } = {}) {
    const api = getApi?.();
    const bucket = getBucket(scope);
    if (!bucket || !api?.workshopSkills?.authorMemory) return;
    const m = bucket.memory;
    if (preserveDomDrafts) syncDraftFieldsFromDom(doc, bucket);
    m.attempted = true;
    m.loading = true;
    m.error = "";
    onRender();
    try {
      const q = m.query.trim();
      const habitsReq = api.workshopSkills.memory
        ? api.workshopSkills.memory({ scope, collection: "habits", query: q, offset: 0, limit: 50 }).catch(() => null)
        : (api.personalMemory?.list ? api.personalMemory.list({ query: q }).catch(() => null) : Promise.resolve(null));
      if (m.scope === "habits") {
        const habitsRes = await habitsReq;
        const rows = Array.isArray(habitsRes?.items)
          ? habitsRes.items
          : (Array.isArray(habitsRes?.entries) ? habitsRes.entries.filter((r) => r.category === "workshop-habit") : []);
        m.habits = rows;
        m.loaded = true;
      } else {
        const listParams = { scope: m.scope, offset: 0, limit: 30 };
        if (q) listParams.query = q;
        const [listed, pend, habitsRes] = await Promise.all([
          api.workshopSkills.authorMemory({ scope, action: "list", params: listParams }),
          api.workshopSkills.authorMemory({ scope, action: "pending", params: { scope: m.scope } }),
          habitsReq
        ]);
        m.items = Array.isArray(listed?.items) ? listed.items : [];
        m.total = Number(listed?.total ?? m.items.length);
        m.pending = Array.isArray(pend) ? pend : (Array.isArray(pend?.items) ? pend.items : []);
        if (habitsRes) {
          m.habits = Array.isArray(habitsRes?.items)
            ? habitsRes.items
            : (Array.isArray(habitsRes?.entries) ? habitsRes.entries.filter((r) => r.category === "workshop-habit") : []);
        }
        m.loaded = true;
      }
    } catch (err) {
      m.error = err?.message || "读取创作记忆失败";
    } finally {
      syncDraftFieldsFromDom(doc, bucket);
      m.loading = false;
      onRender();
    }
  }

  async function runHealthAudit(scope) {
    const api = getApi?.();
    const bucket = getBucket(scope);
    if (!bucket || !api?.workshopSkills?.auditWorkshopHealth) return;
    const h = bucket.health;
    syncDraftFieldsFromDom(doc, bucket);
    const seq = ++h.requestSeq;
    const requestedRevRaw = getDraftRevision?.(scope);
    const requestedRev = Number.isInteger(requestedRevRaw) ? requestedRevRaw : null;
    const requestedSourceRaw = getSourceRevision?.(scope);
    const requestedSource = requestedSourceRaw !== undefined && requestedSourceRaw !== null && String(requestedSourceRaw) !== "" ? String(requestedSourceRaw) : null;
    h.attempted = true;
    h.lastAttemptedRevision = requestedRev;
    h.lastAttemptedSourceRevision = requestedSource;
    h.loading = true;
    h.error = "";
    const revMismatch = requestedRev !== null && h.auditedRevision !== null && requestedRev !== h.auditedRevision;
    const sourceMismatch = requestedSource !== null && h.auditedSourceRevision !== null && requestedSource !== h.auditedSourceRevision;
    if (h.report && (revMismatch || sourceMismatch)) {
      h.stale = true;
    }
    onRender();
    try {
      const nextReport = await api.workshopSkills.auditWorkshopHealth({ scope });
      // Drop late out-of-order responses so an older audit can never overwrite a newer revision.
      if (seq !== h.requestSeq) return;
      const latestRevRaw = getDraftRevision?.(scope);
      const latestRev = Number.isInteger(latestRevRaw) ? latestRevRaw : null;
      const latestSourceRaw = getSourceRevision?.(scope);
      const latestSource = latestSourceRaw !== undefined && latestSourceRaw !== null && String(latestSourceRaw) !== "" ? String(latestSourceRaw) : null;
      const reportRev = Number.isInteger(nextReport?.revision) ? nextReport.revision : requestedRev;
      const reportSourceRaw = nextReport?.sourceRevision;
      const reportSource = reportSourceRaw !== undefined && reportSourceRaw !== null && String(reportSourceRaw) !== "" ? String(reportSourceRaw) : requestedSource;
      h.report = nextReport;
      h.auditedRevision = reportRev;
      h.auditedSourceRevision = reportSource;
      h.loaded = true;
      h.stale = Boolean(
        (latestRev !== null && reportRev !== null && latestRev !== reportRev) ||
        (latestSource !== null && reportSource !== null && latestSource !== reportSource)
      );
    } catch (err) {
      if (seq !== h.requestSeq) return;
      h.error = err?.message || "静态体检失败";
      if (h.report && (revMismatch || sourceMismatch)) {
        h.stale = true;
      }
    } finally {
      if (seq !== h.requestSeq) return;
      syncDraftFieldsFromDom(doc, bucket);
      h.loading = false;
      onRender();
    }
  }

  function hasUnsavedConfigEdits(p) {
    if (!p?.opened) return false;
    if (p.configConflict) return true;
    const srv = p.config?.config || {};
    return (
      (p.cfgTitle !== null && p.cfgTitle !== (srv.title ?? "")) ||
      (p.cfgIntro !== null && p.cfgIntro !== (srv.intro ?? "")) ||
      (p.cfgHostComposer !== null && p.cfgHostComposer !== (srv.hostComposer ?? "docked"))
    );
  }

  async function loadSourceFile(scope, bucket, name, { preserveLocal = false } = {}) {
    const api = getApi?.();
    const p = bucket.project;
    if (!name || !api?.workshopSkills?.readSource) return;
    const rev = await ensureDraftRevision(scope, bucket);
    const res = await api.workshopSkills.readSource({ scope, expectedDraftRevision: rev, name });
    const resolvedName = res?.name || name;
    const serverText = String(res?.text ?? "");
    const serverRev = res?.revision ?? 0;
    const sameFile = p.activeSourceName === resolvedName;
    const hasConflictOrEdits = sameFile && (
      p.sourceConflict?.name === resolvedName ||
      (preserveLocal && p.sourceText !== p.serverSourceText)
    );
    p.activeSourceName = resolvedName;
    p.sourceRevision = serverRev;
    p.serverSourceText = serverText;
    if (hasConflictOrEdits && p.sourceText !== serverText) {
      p.sourceConflict = {
        name: resolvedName,
        localText: String(p.sourceText ?? ""),
        serverText,
        serverRevision: serverRev
      };
      p.conflictNotice = `已读取 ${resolvedName} 的最新版本，你的本地修改已完整保留；请对比后保存合并稿或改用最新版本。`;
      return;
    }
    p.sourceText = serverText;
    p.sourceConflict = null;
    if (!p.configConflict) p.conflictNotice = "";
  }

  async function openProject(scope, { silentMissing = false, forceDraftRefresh = false } = {}) {
    const api = getApi?.();
    const bucket = getBucket(scope);
    if (!bucket || !api?.workshopSkills?.openWorkshopProject) return;
    const p = bucket.project;
    syncDraftFieldsFromDom(doc, bucket);
    const keepLocalCfg = hasUnsavedConfigEdits(p);
    const preservedCfg = keepLocalCfg ? {
      title: p.cfgTitle ?? "",
      intro: p.cfgIntro ?? "",
      hostComposer: p.cfgHostComposer || "docked"
    } : null;
    p.attempted = true;
    p.loading = true;
    p.error = "";
    onRender();
    try {
      const rev = await ensureDraftRevision(scope, bucket, { force: forceDraftRefresh });
      const res = await api.workshopSkills.openWorkshopProject({ scope, expectedDraftRevision: rev });
      p.opened = true;
      p.draftRevision = res?.draftRevision ?? rev;
      p.config = res?.config || { name: "ui/ui-config.json", config: {}, revision: 0 };
      p.sources = Array.isArray(res?.sources) ? res.sources : [];
      const srvCfg = {
        title: p.config.config?.title ?? "",
        intro: p.config.config?.intro ?? "",
        hostComposer: p.config.config?.hostComposer ?? "docked"
      };
      const cfgDiffers = preservedCfg && (
        preservedCfg.title !== srvCfg.title ||
        preservedCfg.intro !== srvCfg.intro ||
        preservedCfg.hostComposer !== srvCfg.hostComposer
      );
      if (cfgDiffers) {
        p.cfgTitle = preservedCfg.title;
        p.cfgIntro = preservedCfg.intro;
        p.cfgHostComposer = preservedCfg.hostComposer;
        p.configConflict = {
          local: preservedCfg,
          server: srvCfg,
          serverRevision: p.config.revision
        };
        p.conflictNotice = `已读取最新配置，你的本地配置输入已完整保留；请对比后保存合并稿或改用最新配置。`;
      } else {
        p.cfgTitle = srvCfg.title;
        p.cfgIntro = srvCfg.intro;
        p.cfgHostComposer = srvCfg.hostComposer;
        p.configConflict = null;
        if (!p.sourceConflict) p.conflictNotice = "";
      }
      if (!p.exportFilename) p.exportFilename = `${scope.workId || "lw-work"}.${p.exportFormat}`;
      if (p.showSourceEditor && p.sources.length) {
        await loadSourceFile(scope, bucket, p.activeSourceName || p.sources[0].name, { preserveLocal: true });
      }
    } catch (err) {
      if (!silentMissing) p.error = formatWorkshopProjectError(err, "打开互动舞台工程失败");
      if (!p.opened) p.opened = false;
    } finally {
      p.loading = false;
      onRender();
    }
  }

  function ensureLoaded(panelKind, scope) {
    const bucket = getBucket(scope);
    if (!bucket) return null;
    if (panelKind === "memory" && !bucket.memory.attempted && !bucket.memory.loading) {
      bucket.memory.attempted = true;
      queueMicrotask(() => { void refreshMemory(scope); });
    }
    if (panelKind === "health") {
      const h = bucket.health;
      const curRevRaw = getDraftRevision?.(scope);
      const curRev = Number.isInteger(curRevRaw) ? curRevRaw : null;
      const curSourceRaw = getSourceRevision?.(scope);
      const curSource = curSourceRaw !== undefined && curSourceRaw !== null && String(curSourceRaw) !== "" ? String(curSourceRaw) : null;
      const revStale = Boolean(h.loaded && curRev !== null && h.auditedRevision !== null && curRev !== h.auditedRevision);
      const sourceStale = Boolean(h.loaded && curSource !== null && h.auditedSourceRevision !== null && curSource !== h.auditedSourceRevision);
      const isRevisionStale = revStale || sourceStale;
      if (isRevisionStale) h.stale = true;
      const alreadyAttemptedThis = h.lastAttemptedRevision === curRev && h.lastAttemptedSourceRevision === curSource;
      const shouldFetch = !h.loading && (!h.attempted || (isRevisionStale && !alreadyAttemptedThis));
      if (shouldFetch) {
        h.attempted = true;
        h.lastAttemptedRevision = curRev;
        h.lastAttemptedSourceRevision = curSource;
        queueMicrotask(() => { void runHealthAudit(scope); });
      }
    }
    if (panelKind === "project" && !bucket.project.attempted && !bucket.project.loading && !bucket.project.opened) {
      bucket.project.attempted = true;
      queueMicrotask(() => { void openProject(scope, { silentMissing: true }); });
    }
    return bucket;
  }

  async function handleAction(action, el, rootEl, ev) {
    if (!String(action || "").startsWith("ws2-")) return false;
    const scope = getScope?.();
    const bucket = getBucket(scope);
    const api = getApi?.();
    if (!scope || !bucket) {
      showToast("请先选择或创建一部作品草稿");
      return true;
    }
    syncDraftFieldsFromDom(rootEl, bucket);

    if (action === "ws2-mem-scope") {
      const rawNext = el.getAttribute("data-mem-scope");
      const next = rawNext === "author" ? "author" : (rawNext === "habits" ? "habits" : "work");
      bucket.memory.scope = next;
      if (next !== "habits") bucket.memory.draftKind = next === "author" ? "style" : "decision";
      await refreshMemory(scope);
      return true;
    }
    if (action === "ws2-mem-refresh" || action === "ws2-mem-search") {
      await refreshMemory(scope);
      return true;
    }
    if (action === "ws2-mem-propose") {
      const m = bucket.memory;
      const text = String(m.draftText || "").trim();
      if (!text) { showToast("请先填写记忆内容"); return true; }
      const tags = String(m.draftTags || "").split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean).slice(0, 12);
      m.loading = true;
      m.error = "";
      onRender();
      try {
        await api.workshopSkills.authorMemory({
          scope,
          action: "propose",
          params: {
            scope: m.scope,
            op: "create",
            entry: { kind: m.scope === "author" ? "style" : m.draftKind, text, tags, pinned: Boolean(m.draftPinned) }
          }
        });
        m.draftText = "";
        m.draftTags = "";
        m.draftPinned = false;
        showToast("已生成记忆提案，请核对后点「批准写入」");
        await refreshMemory(scope, { preserveDomDrafts: false });
      } catch (err) {
        m.error = err?.message || "提交记忆提案失败";
        m.loading = false;
        onRender();
      }
      return true;
    }
    if (action === "ws2-mem-decide") {
      const proposalId = el.getAttribute("data-proposal-id");
      const memScope = el.getAttribute("data-mem-scope") === "author" ? "author" : "work";
      const approve = el.getAttribute("data-approve") === "1";
      if (!proposalId) return true;
      bucket.memory.loading = true;
      bucket.memory.error = "";
      onRender();
      try {
        await api.workshopSkills.authorMemory({
          scope,
          action: "decide",
          params: { scope: memScope, proposalId, approve }
        });
        showToast(approve ? "已批准写入正式创作记忆" : "已驳回该条提案");
        await refreshMemory(scope);
      } catch (err) {
        bucket.memory.error = err?.code === "AUTHOR_MEMORY_CONFLICT"
          ? "检测到记忆版本冲突，请点击刷新重读后再重新提议。"
          : (err?.message || "审批失败");
        bucket.memory.loading = false;
        onRender();
      }
      return true;
    }
    if (action === "ws2-mem-delete") {
      const id = el.getAttribute("data-mem-id");
      const rev = Number(el.getAttribute("data-mem-rev"));
      const memScope = el.getAttribute("data-mem-scope") === "author" ? "author" : "work";
      if (!id) return true;
      bucket.memory.loading = true;
      bucket.memory.error = "";
      onRender();
      try {
        await api.workshopSkills.authorMemory({
          scope,
          action: "propose",
          params: { scope: memScope, op: "delete", id, expectedRevision: Number.isFinite(rev) ? rev : 1 }
        });
        showToast("已生成删除提案，请在上方确认");
        await refreshMemory(scope);
      } catch (err) {
        bucket.memory.error = err?.message || "生成删除提案失败";
        bucket.memory.loading = false;
        onRender();
      }
      return true;
    }

    if (action === "ws2-health-run") {
      bucket.health.pageLimit = 60;
      await runHealthAudit(scope);
      return true;
    }
    if (action === "ws2-health-filter") {
      bucket.health.filter = el.getAttribute("data-filter") || "all";
      bucket.health.pageLimit = 60;
      onRender();
      return true;
    }
    if (action === "ws2-health-more") {
      bucket.health.pageLimit = (Number(bucket.health.pageLimit) || 60) + 60;
      onRender();
      return true;
    }
    if (action === "ws2-health-locate") {
      if (bucket.health.stale || (bucket.health.loading && bucket.health.report)) {
        showToast("当前体检报告已过期，请等待重新体检完成后再定位");
        return true;
      }
      onLocateModule({
        moduleId: el.getAttribute("data-target-mod") || "basic",
        entryId: el.getAttribute("data-entry-id") || ""
      });
      return true;
    }
    if (action === "ws2-health-fix-ai") {
      if (bucket.health.stale || (bucket.health.loading && bucket.health.report)) {
        showToast("当前体检报告已过期，请等待重新体检完成后再交给 AI 修复");
        return true;
      }
      const issueId = el.getAttribute("data-issue-id") || "";
      const code = el.getAttribute("data-issue-code") || "";
      const msg = el.getAttribute("data-issue-msg") || "";
      const moduleId = el.getAttribute("data-target-mod") || "";
      const entryId = el.getAttribute("data-entry-id") || "";
      const runtimeId = el.getAttribute("data-runtime-id") || "";
      const rawTargetPath = el.getAttribute("data-target-path") || "";
      let targetPath = [];
      if (rawTargetPath) {
        try {
          const parsed = JSON.parse(rawTargetPath);
          if (Array.isArray(parsed)) targetPath = parsed.map((seg) => String(seg ?? ""));
        } catch {
          targetPath = [];
        }
      }
      onSendToAi({ issueId, code, message: msg, moduleId, targetPath, entryId, runtimeId });
      return true;
    }

    if (action === "ws2-proj-scaffold") {
      const p = bucket.project;
      p.loading = true;
      p.error = "";
      onRender();
      try {
        const rev = await ensureDraftRevision(scope, bucket);
        const res = await api.workshopSkills.scaffoldWorkshopProject({
          scope,
          expectedDraftRevision: rev,
          placement: p.scaffoldPlacement || "stage",
          config: { hostComposer: p.scaffoldHostComposer || "docked" }
        });
        p.opened = true;
        p.draftRevision = res?.draftRevision ?? rev;
        onDraftRevisionChange(scope, p.draftRevision);
        p.config = res?.config || { name: "ui/ui-config.json", config: {}, revision: 0 };
        p.sources = Array.isArray(res?.sources) ? res.sources : [];
        p.cfgTitle = p.config.config?.title ?? "";
        p.cfgIntro = p.config.config?.intro ?? "";
        p.cfgHostComposer = p.config.config?.hostComposer ?? p.scaffoldHostComposer;
        if (!p.exportFilename) p.exportFilename = `${scope.workId || "lw-work"}.${p.exportFormat}`;
        showToast("已创建双向互动舞台工程");
      } catch (err) {
        if (err?.code === "WORKSHOP_PROJECT_EXISTS") {
          p.loading = false;
          await openProject(scope);
          return true;
        }
        p.error = formatWorkshopProjectError(err, "创建舞台工程失败");
      } finally {
        p.loading = false;
        onRender();
      }
      return true;
    }
    if (action === "ws2-proj-open") {
      await openProject(scope, { forceDraftRefresh: true });
      return true;
    }
    if (action === "ws2-proj-keep-local-config") {
      const p = bucket.project;
      p.configConflict = null;
      if (!p.sourceConflict) p.conflictNotice = "";
      showToast("已保留你的本地配置稿，可直接点「保存配置补丁」基于最新版本提交");
      onRender();
      return true;
    }
    if (action === "ws2-proj-use-server-config") {
      const p = bucket.project;
      const srv = p.configConflict?.server || {
        title: p.config?.config?.title ?? "",
        intro: p.config?.config?.intro ?? "",
        hostComposer: p.config?.config?.hostComposer ?? "docked"
      };
      p.cfgTitle = srv.title;
      p.cfgIntro = srv.intro;
      p.cfgHostComposer = srv.hostComposer;
      p.configConflict = null;
      if (!p.sourceConflict) p.conflictNotice = "";
      showToast("已放弃本地配置修改并采用服务端最新版本");
      onRender();
      return true;
    }
    if (action === "ws2-proj-save-config") {
      const p = bucket.project;
      p.loading = true;
      p.error = "";
      onRender();
      const opKey = `ws2:patchConfig:${keyOf(scope)}`;
      const operationId = loadPendingOperation(opKey)?.operationId || createOperationId("wscfg");
      savePendingOperation(opKey, { operationId, kind: "patchConfig", scope });
      try {
        const rev = await ensureDraftRevision(scope, bucket);
        const patch = {
          intro: String(p.cfgIntro ?? ""),
          hostComposer: p.cfgHostComposer || "docked"
        };
        if (String(p.cfgTitle || "").trim()) patch.title = String(p.cfgTitle).trim();
        const saved = await api.workshopSkills.patchConfig({
          scope,
          operationId,
          expectedDraftRevision: rev,
          expectedRevision: p.config?.revision ?? 0,
          patch
        });
        clearPendingOperation(opKey, operationId);
        p.pendingOpId = "";
        p.pendingOpLabel = "";
        p.config = saved;
        p.cfgTitle = saved?.config?.title ?? p.cfgTitle;
        p.cfgIntro = saved?.config?.intro ?? p.cfgIntro;
        p.cfgHostComposer = saved?.config?.hostComposer ?? p.cfgHostComposer;
        p.configConflict = null;
        if (!p.sourceConflict) p.conflictNotice = "";
        p.lastReceipt = { status: "completed", label: "已完成", actionLabel: "保存舞台配置", detail: "已保存最新版本" };
        showToast("舞台配置已保存，手写源码完好保留");
      } catch (err) {
        if (err?.code === "WORKSHOP_FILE_CONFLICT") {
          clearPendingOperation(opKey, operationId);
          p.configConflict = {
            local: { title: p.cfgTitle ?? "", intro: p.cfgIntro ?? "", hostComposer: p.cfgHostComposer || "docked" },
            server: null,
            serverRevision: p.config?.revision ?? null
          };
          p.conflictNotice = "配置文件已在别处更新（WORKSHOP_FILE_CONFLICT），已保留你的输入，请点击「重新读取」拉取服务端版本对比合并。";
          p.lastReceipt = { status: "failed", label: "修订冲突", actionLabel: "保存舞台配置", detail: "本地稿已保留，请先重新读取" };
        } else if (isUncertainReceiptError(err) && api?.workshopSkills?.readOperation) {
          const checked = await reconcilePendingOperation({
            key: opKey,
            operationId,
            readOperation: (id) => api.workshopSkills.readOperation({ scope, operationId: id })
          });
          if (checked.status === "completed") {
            p.pendingOpId = "";
            p.lastReceipt = { status: "completed", label: "已核实完成", actionLabel: "保存舞台配置", detail: "已确认保存完成" };
            showToast("已核实：舞台配置保存已完成");
          } else {
            p.pendingOpId = operationId;
            p.pendingOpLabel = "保存舞台配置";
            const outcome = classifyOutcomeError(err);
            p.lastReceipt = { ...outcome, actionLabel: "保存舞台配置" };
            p.error = outcome.detail;
          }
        } else {
          clearPendingOperation(opKey, operationId);
          const outcome = classifyOutcomeError(err);
          p.lastReceipt = { ...outcome, actionLabel: "保存舞台配置" };
          p.error = outcome.status === "unknown" ? outcome.detail : (err?.message || "保存配置失败");
        }
      } finally {
        p.loading = false;
        onRender();
      }
      return true;
    }
    if (action === "ws2-proj-toggle-hotspots") {
      const p = bucket.project;
      p.showHotspotEditor = !p.showHotspotEditor;
      resetHotspotDraftFromConfig(p);
      onRender();
      return true;
    }
    if (action === "ws2-hs-select-char") {
      const p = bucket.project;
      p.hsCharId = el.getAttribute("data-char-id") || "__default__";
      resetHotspotDraftFromConfig(p);
      onRender();
      return true;
    }
    if (action === "ws2-hs-select-region") {
      const p = bucket.project;
      p.hsRegionName = el.getAttribute("data-region-name") || el.value || "";
      resetHotspotDraftFromConfig(p);
      onRender();
      return true;
    }
    if (action === "ws2-hs-toggle-pick") {
      const p = bucket.project;
      p.hsPickMode = !p.hsPickMode;
      showToast(p.hsPickMode ? "已开启点图定位：点击预览画布任意处即可移动当前热区中心" : "已关闭点图定位：点击热区框可切换选中区域");
      onRender();
      return true;
    }
    if (action === "ws2-hs-canvas-click") {
      const p = bucket.project;
      if (!p.hsPickMode || !el?.getBoundingClientRect || !ev) return true;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return true;
      const ph = p.config?.config?.portraitHotspots;
      if (!ph?.regions) return true;
      const charIds = ph.characters && typeof ph.characters === "object" ? Object.keys(ph.characters) : [];
      const activeChar = p.hsCharId && (p.hsCharId === "__default__" || charIds.includes(p.hsCharId)) ? p.hsCharId : (charIds[0] || "__default__");
      const regionNames = Object.keys(ph.regions);
      const activeRegion = p.hsRegionName && regionNames.includes(p.hsRegionName) ? p.hsRegionName : regionNames[0];
      const base = resolveEffectiveHotspotRegion(ph, activeChar, activeRegion);
      const w = Number.isFinite(Number(p.hsDraftW)) && Number(p.hsDraftW) > 0 ? Number(p.hsDraftW) : (base?.rect?.[2] ?? 0.1);
      const h = Number.isFinite(Number(p.hsDraftH)) && Number(p.hsDraftH) > 0 ? Number(p.hsDraftH) : (base?.rect?.[3] ?? 0.1);
      const cx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const cy = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
      const nextX = Math.max(0, Math.min(1 - w, cx - w / 2));
      const nextY = Math.max(0, Math.min(1 - h, cy - h / 2));
      p.hsDraftX = Number(nextX.toFixed(4)).toString();
      p.hsDraftY = Number(nextY.toFixed(4)).toString();
      p.hsDraftW = Number(w.toFixed(4)).toString();
      p.hsDraftH = Number(h.toFixed(4)).toString();
      onRender();
      return true;
    }
    if (action === "ws2-hs-pick-bg") {
      const existing = rootEl?.querySelector?.("[data-ws2-hs-bg-input]") || doc?.querySelector?.("[data-ws2-hs-bg-input]");
      if (existing && typeof existing.click === "function") existing.click();
      return true;
    }
    if (action === "ws2-hs-clear-bg") {
      const p = bucket.project;
      p.hsBgPreviewUrl = "";
      p.hsBgName = "";
      onRender();
      return true;
    }
    if (action === "ws2-hs-save" || action === "ws2-hs-clear-override") {
      const p = bucket.project;
      const phOrig = p.config?.config?.portraitHotspots;
      if (!phOrig?.regions) { showToast("当前工程未声明 portraitHotspots"); return true; }
      const charId = el.getAttribute("data-char-id") || p.hsCharId || "__default__";
      const regionName = el.getAttribute("data-region-name") || p.hsRegionName || Object.keys(phOrig.regions)[0];
      const nextPh = structuredClone(phOrig);
      if (action === "ws2-hs-clear-override") {
        const baseRegion = phOrig.regions?.[regionName];
        if (!baseRegion) { showToast("找不到默认热区模板"); return true; }
        if (!nextPh.characters) nextPh.characters = {};
        if (!nextPh.characters[charId]) nextPh.characters[charId] = { assetId: `portrait_${charId}` };
        if (!nextPh.characters[charId].overrides) nextPh.characters[charId].overrides = {};
        nextPh.characters[charId].overrides[regionName] = {
          rect: Array.isArray(baseRegion.rect) ? baseRegion.rect.map((n) => Number(n)) : [0.4, 0.1, 0.1, 0.1],
          hint: typeof baseRegion.hint === "string" ? baseRegion.hint : regionName,
          actions: Array.isArray(baseRegion.actions) ? [...baseRegion.actions] : ["轻触"]
        };
      } else {
        const x = Number(p.hsDraftX);
        const y = Number(p.hsDraftY);
        const w = Number(p.hsDraftW);
        const h = Number(p.hsDraftH);
        if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.0001 || y + h > 1.0001) {
          showToast("热区坐标须在 0–1 范围内且 x+w ≤ 1、y+h ≤ 1");
          return true;
        }
        const actions = String(p.hsDraftActions || "").split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean).slice(0, 8);
        if (!actions.length) { showToast("请至少填写 1 个纯文本动作"); return true; }
        const hint = String(p.hsDraftHint || "").trim() || regionName;
        const entry = {
          rect: [Number(x.toFixed(4)), Number(y.toFixed(4)), Number(w.toFixed(4)), Number(h.toFixed(4))],
          hint,
          actions
        };
        if (charId === "__default__") {
          nextPh.regions[regionName] = entry;
        } else {
          if (!nextPh.characters) nextPh.characters = {};
          if (!nextPh.characters[charId]) nextPh.characters[charId] = { assetId: `portrait_${charId}` };
          if (!nextPh.characters[charId].overrides) nextPh.characters[charId].overrides = {};
          nextPh.characters[charId].overrides[regionName] = entry;
        }
      }
      p.loading = true;
      p.error = "";
      onRender();
      const opKey = `ws2:patchHotspot:${keyOf(scope)}`;
      const operationId = loadPendingOperation(opKey)?.operationId || createOperationId("wshs");
      savePendingOperation(opKey, { operationId, kind: "patchConfig", scope });
      try {
        const rev = await ensureDraftRevision(scope, bucket);
        const saved = await api.workshopSkills.patchConfig({
          scope,
          operationId,
          expectedDraftRevision: rev,
          expectedRevision: p.config?.revision ?? 0,
          patch: { portraitHotspots: nextPh }
        });
        clearPendingOperation(opKey, operationId);
        p.pendingOpId = "";
        p.config = saved;
        resetHotspotDraftFromConfig(p);
        p.lastReceipt = {
          status: "completed",
          label: "已完成",
          actionLabel: action === "ws2-hs-clear-override" ? `恢复 ${charId} 默认热区` : `校准热区 ${regionName}`,
          detail: "已保存最新版本"
        };
        showToast(action === "ws2-hs-clear-override" ? `已恢复 ${charId}「${regionName}」为默认热区` : `已保存「${regionName}」热区校准`);
      } catch (err) {
        if (err?.code === "WORKSHOP_FILE_CONFLICT") {
          clearPendingOperation(opKey, operationId);
          p.pendingOpId = "";
          p.conflictNotice = "配置文件已在别处更新（WORKSHOP_FILE_CONFLICT），已保留本地热区输入，请点「重新读取」后再保存热区校准。";
          p.lastReceipt = { status: "failed", label: "修订冲突", actionLabel: `校准热区 ${regionName}`, detail: "请先重新读取最新配置" };
        } else {
          const outcome = classifyOutcomeError(err);
          p.lastReceipt = { ...outcome, actionLabel: `校准热区 ${regionName}` };
          p.error = outcome.status === "unknown" ? outcome.detail : (err?.message || "保存热区校准失败");
        }
      } finally {
        p.loading = false;
        onRender();
      }
      return true;
    }
    if (action === "ws2-proj-toggle-source") {
      const p = bucket.project;
      p.showSourceEditor = !p.showSourceEditor;
      if (p.showSourceEditor && p.sources.length && !p.activeSourceName) {
        p.loading = true;
        onRender();
        try {
          await loadSourceFile(scope, bucket, p.sources[0].name);
        } catch (err) {
          p.error = err?.message || "读取源码失败";
        } finally {
          p.loading = false;
        }
      }
      onRender();
      return true;
    }
    if (action === "ws2-proj-select-source" || action === "ws2-proj-reload-source") {
      const p = bucket.project;
      const name = el.getAttribute("data-source-name") || p.activeSourceName;
      if (!name) return true;
      if (action === "ws2-proj-select-source" && p.activeSourceName && name !== p.activeSourceName && p.sourceText !== p.serverSourceText) {
        const ok = typeof globalThis.confirm === "function"
          ? globalThis.confirm(`源码文件「${p.activeSourceName}」有未保存的修改。确定放弃修改并切换到「${name}」吗？`)
          : false;
        if (!ok) {
          showToast(`已保留「${p.activeSourceName}」的未保存修改，请先保存后再切换文件`);
          return true;
        }
      }
      p.loading = true;
      p.error = "";
      onRender();
      try {
        await loadSourceFile(scope, bucket, name, { preserveLocal: action === "ws2-proj-reload-source" || name === p.activeSourceName });
      } catch (err) {
        p.error = err?.message || "读取源码文件失败";
      } finally {
        p.loading = false;
        onRender();
      }
      return true;
    }
    if (action === "ws2-proj-keep-local-source") {
      const p = bucket.project;
      p.sourceConflict = null;
      if (!p.configConflict) p.conflictNotice = "";
      showToast("已保留你的本地源码稿，可直接点击保存基于最新版本提交");
      onRender();
      return true;
    }
    if (action === "ws2-proj-use-server-source") {
      const p = bucket.project;
      if (p.sourceConflict && p.sourceConflict.serverText != null) {
        p.sourceText = p.sourceConflict.serverText;
        p.serverSourceText = p.sourceConflict.serverText;
      } else {
        p.sourceText = p.serverSourceText;
      }
      p.sourceConflict = null;
      if (!p.configConflict) p.conflictNotice = "";
      showToast("已放弃本地源码修改并采用服务端最新版本");
      onRender();
      return true;
    }
    if (action === "ws2-proj-save-source") {
      const p = bucket.project;
      const name = el.getAttribute("data-source-name") || p.activeSourceName;
      if (!name) return true;
      p.loading = true;
      p.error = "";
      onRender();
      const opKey = `ws2:saveSource:${keyOf(scope)}:${name}`;
      const operationId = loadPendingOperation(opKey)?.operationId || createOperationId("wssrc");
      savePendingOperation(opKey, { operationId, kind: "saveSource", scope, meta: { name } });
      try {
        const rev = await ensureDraftRevision(scope, bucket);
        const saved = await api.workshopSkills.saveSource({
          scope,
          operationId,
          expectedDraftRevision: rev,
          name,
          text: String(p.sourceText ?? ""),
          expectedRevision: p.sourceRevision
        });
        clearPendingOperation(opKey, operationId);
        p.pendingOpId = "";
        p.pendingOpLabel = "";
        p.sourceRevision = saved?.revision ?? p.sourceRevision;
        p.sourceText = String(saved?.text ?? p.sourceText);
        p.serverSourceText = p.sourceText;
        p.sourceConflict = null;
        if (!p.configConflict) p.conflictNotice = "";
        p.lastReceipt = { status: "completed", label: "已完成", actionLabel: `保存 ${name}`, detail: "已保存最新版本" };
        showToast(`已保存源码 ${name}`);
      } catch (err) {
        if (err?.code === "WORKSHOP_FILE_CONFLICT") {
          clearPendingOperation(opKey, operationId);
          p.sourceConflict = {
            name,
            localText: String(p.sourceText ?? ""),
            serverText: null,
            serverRevision: p.sourceRevision
          };
          p.conflictNotice = `源码 ${name} 已在别处更新，已保留你的本地修改，请点击「重新读取文件」对比合并后保存。`;
          p.lastReceipt = { status: "failed", label: "修订冲突", actionLabel: `保存 ${name}`, detail: "本地稿已保留，请先重新读取文件" };
        } else if (isUncertainReceiptError(err) && api?.workshopSkills?.readOperation) {
          const checked = await reconcilePendingOperation({
            key: opKey,
            operationId,
            readOperation: (id) => api.workshopSkills.readOperation({ scope, operationId: id })
          });
          if (checked.status === "completed") {
            p.pendingOpId = "";
            p.lastReceipt = { status: "completed", label: "已核实完成", actionLabel: `保存 ${name}`, detail: "已确认保存完成" };
            showToast(`已核实：源码 ${name} 保存已完成`);
          } else {
            p.pendingOpId = operationId;
            p.pendingOpLabel = `保存 ${name}`;
            const outcome = classifyOutcomeError(err);
            p.lastReceipt = { ...outcome, actionLabel: `保存 ${name}` };
            p.error = outcome.detail;
          }
        } else if (isUncertainReceiptError(err)) {
          p.pendingOpId = operationId;
          p.pendingOpLabel = `保存 ${name}`;
          const outcome = classifyOutcomeError(err);
          p.lastReceipt = { ...outcome, status: "unknown", label: "结果待核实", actionLabel: `保存 ${name}` };
          p.error = outcome.detail || "未收到保存回执，请先点击「重新读取」核对最新源码，切勿盲目重发";
        } else {
          clearPendingOperation(opKey, operationId);
          const outcome = classifyOutcomeError(err);
          p.lastReceipt = { ...outcome, actionLabel: `保存 ${name}` };
          p.error = outcome.status === "unknown" ? outcome.detail : (err?.message || "保存源码失败");
        }
      } finally {
        p.loading = false;
        onRender();
      }
      return true;
    }
    if (action === "ws2-proj-check-op") {
      const p = bucket.project;
      if (!p.pendingOpId || !api?.workshopSkills?.readOperation) return true;
      p.loading = true;
      p.error = "";
      onRender();
      try {
        const checked = await reconcilePendingOperation({
          operationId: p.pendingOpId,
          readOperation: (id) => api.workshopSkills.readOperation({ scope, operationId: id })
        });
        if (checked.status === "completed") {
          p.pendingOpId = "";
          p.lastReceipt = { status: "completed", label: "已核实完成", actionLabel: p.pendingOpLabel || "写入操作", detail: "已确认该操作保存成功，请重新读取查看最新内容" };
          showToast("已确认该笔写入完成");
        } else if (checked.status === "failed") {
          p.pendingOpId = "";
          p.lastReceipt = { status: "failed", label: "未生效", actionLabel: p.pendingOpLabel || "写入操作", detail: "该笔操作未生效，可重新提交" };
          showToast("该笔写入未生效，可重新提交");
        } else {
          p.lastReceipt = { status: "unknown", label: "结果待核实", actionLabel: p.pendingOpLabel || "写入操作", detail: "暂未查到保存结果，请点「重新读取」核对最新内容" };
          showToast("尚未查到终态，请重新读取核对");
        }
      } catch (err) {
        const detail = err?.message || "核查原操作回执失败，已保留原请求号，请稍后再查或重新读取核对";
        p.error = detail;
        p.lastReceipt = { status: "unknown", label: "结果待核实", actionLabel: p.pendingOpLabel || "写入操作", detail };
        showToast("核查回执失败，已保留原请求号，请重新读取核对");
      } finally {
        p.loading = false;
        onRender();
      }
      return true;
    }
    if (action === "ws2-proj-export-purpose") {
      const p = bucket.project;
      p.exportPurpose = el.getAttribute("data-purpose") === "private" ? "private" : "public";
      onRender();
      return true;
    }
    if (action === "ws2-pub-locate") {
      const tp = el.getAttribute("data-target-path") || "";
      if (tp) onLocateModule(inferWorkshopModuleFromTargetPath(tp, scope.runtimeId), { targetPath: tp });
      return true;
    }
    if (action === "ws2-proj-audit-pub") {
      const p = bucket.project;
      if (!api?.workshopSkills?.auditPublication) {
        showToast("当前版本暂不支持公开检查");
        return true;
      }
      p.loading = true;
      p.error = "";
      onRender();
      try {
        const rev = await ensureDraftRevision(scope, bucket);
        const audited = await api.workshopSkills.auditPublication({ scope, expectedDraftRevision: rev });
        p.pubAudit = {
          publishable: Boolean(audited?.publishable),
          blocked: !audited?.publishable,
          issues: Array.isArray(audited?.issues) ? audited.issues : []
        };
        showToast(p.pubAudit.publishable ? "发布检查通过" : `发布检查发现 ${p.pubAudit.issues.length} 项待处理问题`);
      } catch (err) {
        p.error = err?.message || "执行发布检查失败";
      } finally {
        p.loading = false;
        onRender();
      }
      return true;
    }
    if (action === "ws2-proj-export-format") {
      const p = bucket.project;
      const fmt = el.getAttribute("data-format") === "png" ? "png" : "rphpack";
      p.exportFormat = fmt;
      const baseName = String(p.exportFilename || `${scope.workId || "lw-work"}`).replace(/\.(?:png|rphpack)$/i, "");
      p.exportFilename = `${baseName || "lw-work"}.${fmt}`;
      onRender();
      return true;
    }
    if (action === "ws2-proj-clear-cover") {
      const p = bucket.project;
      p.coverId = "";
      p.coverName = "";
      p.coverBytes = 0;
      p.coverDims = "";
      p.coverPreviewUrl = "";
      onRender();
      return true;
    }
    if (action === "ws2-proj-pick-cover") {
      const existing = rootEl?.querySelector?.('[data-ws2-cover-input]') || doc?.querySelector?.('[data-ws2-cover-input]');
      if (existing && typeof existing.click === "function") {
        existing.click();
        return true;
      }
      if (!doc || typeof doc.createElement !== "function") return true;
      const inp = doc.createElement("input");
      inp.type = "file";
      inp.accept = ".png,image/png";
      inp.onchange = async () => {
        const file = inp.files?.[0];
        if (file) await handleCoverFile(file, scope);
      };
      inp.click();
      return true;
    }
    if (action === "ws2-proj-export") {
      const p = bucket.project;
      const filename = String(p.exportFilename || "").trim() || `${scope.workId || "lw-work"}.${p.exportFormat}`;
      const purpose = p.exportPurpose === "private" ? "private" : "public";
      if (p.exportFormat === "png" && !p.coverId) {
        showToast("导出单 PNG 作品卡需先选择一张 PNG 封面");
        return true;
      }
      p.loading = true;
      p.error = "";
      onRender();
      try {
        const rev = await ensureDraftRevision(scope, bucket);
        const payload = { scope, expectedDraftRevision: rev, filename, purpose };
        if (p.exportFormat === "png") payload.coverId = p.coverId;
        const exported = await api.workshopSkills.exportWorkshopProject(payload);
        p.exportResult = { ...exported, purpose };
        if (purpose === "public") p.pubAudit = { publishable: true, blocked: false, issues: [] };
        p.lastReceipt = { status: "completed", label: "已完成", actionLabel: `导出 ${exported?.filename || filename}`, detail: `${purpose === "private" ? "私人备份" : "公开包"} · ${formatBytesCompact(exported?.bytes || 0)}` };
        showToast(`导出完成：${exported?.filename || filename}`);
      } catch (err) {
        if (err?.code === "PUBLICATION_BLOCKED") {
          const issues = Array.isArray(err?.issues) ? err.issues : (Array.isArray(err?.details?.issues) ? err.details.issues : []);
          p.pubAudit = { publishable: false, blocked: true, issues };
          p.lastReceipt = { status: "failed", label: "发布被拦截", actionLabel: `公开导出 ${filename}`, detail: `发现 ${issues.length} 项安全检查问题（未改为私人备份）` };
          p.error = err?.message || "公开发布检查未通过，请修复下方问题或由你手动切换为私人本地备份。";
        } else {
          const outcome = classifyOutcomeError(err);
          p.lastReceipt = { ...outcome, actionLabel: `导出 ${filename}` };
          p.error = outcome.status === "unknown" ? outcome.detail : (err?.message || "导出失败");
        }
      } finally {
        p.loading = false;
        onRender();
      }
      return true;
    }
    return false;
  }

  async function handleCoverFile(file, scopeOverride) {
    const scope = scopeOverride || getScope?.();
    const bucket = getBucket(scope);
    const api = getApi?.();
    if (!file || !scope || !bucket || !api?.workshopSkills?.stageWorkshopCover) return false;
    if (file.size > 8 * 1024 * 1024) {
      showToast("PNG 封面不能超过 8 MiB");
      return true;
    }
    const p = bucket.project;
    p.loading = true;
    p.error = "";
    onRender();
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const info = inspectPngBytes(buf);
      if (!info.valid) {
        throw new Error("所选文件不是有效的 PNG 图片（缺少 PNG 文件头）");
      }
      const base64 = extractPurePngBase64(bytesToBase64(buf));
      const rev = await ensureDraftRevision(scope, bucket);
      const staged = await api.workshopSkills.stageWorkshopCover({ scope, expectedDraftRevision: rev, base64 });
      p.coverId = staged?.coverId || "";
      p.coverName = file.name || "cover.png";
      p.coverBytes = info.bytes;
      p.coverDims = `${info.width}×${info.height}`;
      p.coverPreviewUrl = `data:image/png;base64,${base64}`;
      p.lastReceipt = { status: "completed", label: "已完成", actionLabel: "暂存 PNG 封面", detail: `${p.coverName} (${p.coverDims})` };
      showToast("PNG 封面已通过校验并暂存");
    } catch (err) {
      const outcome = classifyOutcomeError(err);
      p.lastReceipt = { ...outcome, actionLabel: "暂存 PNG 封面" };
      p.error = outcome.status === "unknown" ? outcome.detail : (err?.message || "暂存封面失败，请确认文件为有效 PNG");
    } finally {
      p.loading = false;
      onRender();
    }
    return true;
  }

  async function handleHotspotBgFile(file, scopeOverride) {
    const scope = scopeOverride || getScope?.();
    const bucket = getBucket(scope);
    if (!file || !bucket) return false;
    if (file.size > 12 * 1024 * 1024) {
      showToast("参考立绘图片不能超过 12 MiB");
      return true;
    }
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const mime = file.type && file.type.startsWith("image/") ? file.type : "image/png";
      bucket.project.hsBgPreviewUrl = `data:${mime};base64,${bytesToBase64(buf)}`;
      bucket.project.hsBgName = file.name || "portrait.png";
      showToast(`已载入本地参考立绘：${bucket.project.hsBgName}（仅用于对齐预览，不上传服务器）`);
      onRender();
    } catch {
      showToast("读取参考立绘失败");
    }
    return true;
  }

  async function handleChange(el, rootEl) {
    if (!el?.matches) return false;
    if (el.matches("[data-ws2-cover-input]")) {
      const file = el.files?.[0];
      if (file) await handleCoverFile(file);
      el.value = "";
      return true;
    }
    if (el.matches("[data-ws2-hs-bg-input]")) {
      const file = el.files?.[0];
      if (file) await handleHotspotBgFile(file);
      el.value = "";
      return true;
    }
    if (el.matches("[data-ws2-hs-region-select]")) {
      const scope = getScope?.();
      const bucket = getBucket(scope);
      if (!bucket) return true;
      bucket.project.hsRegionName = String(el.value || "");
      resetHotspotDraftFromConfig(bucket.project);
      onRender();
      return true;
    }
    return false;
  }

  function handleInput(el, rootEl) {
    if (!el?.matches || !el.matches("[data-ws2-hs-field]")) return false;
    const scope = getScope?.();
    const bucket = getBucket(scope);
    if (!bucket) return false;
    const p = bucket.project;
    syncDraftFieldsFromDom(rootEl || doc, bucket);
    const field = el.getAttribute("data-ws2-hs-field");
    if (field === "x" || field === "y" || field === "w" || field === "h") {
      const box = (rootEl || doc)?.querySelector?.(".ws2-hs-box.is-selected");
      const x = Number(p.hsDraftX);
      const y = Number(p.hsDraftY);
      const w = Number(p.hsDraftW);
      const h = Number(p.hsDraftH);
      if (box && [x, y, w, h].every(Number.isFinite)) {
        const left = Math.max(0, Math.min(100, x * 100));
        const top = Math.max(0, Math.min(100, y * 100));
        const width = Math.max(2, Math.min(100 - left, w * 100));
        const height = Math.max(2, Math.min(100 - top, h * 100));
        box.style.left = `${left.toFixed(2)}%`;
        box.style.top = `${top.toFixed(2)}%`;
        box.style.width = `${width.toFixed(2)}%`;
        box.style.height = `${height.toFixed(2)}%`;
      }
    }
    return true;
  }

  return {
    getBucket,
    ensureLoaded,
    refreshMemory,
    runHealthAudit,
    openProject,
    handleCoverFile,
    handleHotspotBgFile,
    handleChange,
    handleInput,
    handleAction
  };
}
