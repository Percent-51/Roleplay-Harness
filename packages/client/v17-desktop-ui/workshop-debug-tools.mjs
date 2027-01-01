// Pure creator workbench utilities for RPH v17 Workshop IDE:
// 1. Regex & Status-Bar Live Playground (single-rule + full enabled pipeline + sandboxed srcdoc)
// 2. Full-Book Worldbook Trigger Simulator (constant + selective + /regex/ + 1-hop recursion + token budget)
// 3. XSS-safe Markdown renderer for Workshop AI Agent messages
// 4. ST Original-Card Interactive Panel Preview Workbench (wraps createWorkshopInteractivePreview)

import { createWorkshopInteractivePreview } from "../runtime-shell/workshop-interactive-preview.mjs";
export { estimateRpTokens, simulateWorldbookTriggers } from "../../compatibility/workshop-worldbook-simulator.mjs";

function escapeHtml(raw) {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeStaticPreviewHtml(html) {
  let clean = String(html || "");
  clean = clean
    .replace(/<(script|iframe|object|embed|applet)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(?:script|iframe|object|embed|applet|base|meta)\b[^>]*>?/gi, "")
    .replace(/(?:[\s/]+)on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, " ")
    .replace(/(?:[\s/]+)srcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, " ")
    .replace(/((?:[\s/]+)(?:href|xlink:href|src|action|formaction)\s*=\s*)(?:"\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^']*'|(?:javascript|vbscript|data\s*:\s*text\/html)[^\s>]*)/gi, '$1"#"');
  return clean;
}

function parseRegexPattern(findRegex, flagsFallback = "g") {
  const raw = String(findRegex || "");
  if (!raw.trim()) return { empty: true };
  let pattern = raw;
  let flags = String(flagsFallback || "").replace(/[^gimsuy]/g, "");
  // Support SillyTavern slash-delimited /pattern/flags pasted directly into findRegex
  const slashMatch = /^\/([\s\S]+)\/([gimsuy]*)$/.exec(raw.trim());
  if (slashMatch) {
    pattern = slashMatch[1];
    flags = slashMatch[2] || flags;
  }
  try {
    const re = new RegExp(pattern, flags || "g");
    return { empty: false, re, pattern, flags: flags || "g" };
  } catch (err) {
    return { empty: false, error: err?.message || String(err), pattern, flags };
  }
}

function applyTrimStrings(text, trimStrings) {
  const lines = String(trimStrings || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!lines.length) return text;
  let out = text;
  for (const t of lines) {
    out = out.split(t).join("");
  }
  return out;
}

function executeSingleRegexRule(rule, inputText, collectCaptures = false) {
  const parsed = parseRegexPattern(rule?.findRegex, rule?.flags);
  if (parsed.empty) {
    return { ok: true, hitCount: 0, output: inputText, captures: [], skipped: "empty" };
  }
  if (parsed.error) {
    return { ok: false, error: parsed.error, hitCount: 0, output: inputText, captures: [] };
  }
  const re = parsed.re;
  const repl = String(rule?.replaceString ?? "");
  const captures = [];
  let hitCount = 0;

  if (re.global) {
    re.lastIndex = 0;
    let m;
    let guard = 0;
    while ((m = re.exec(inputText)) !== null && guard < 500) {
      guard += 1;
      hitCount += 1;
      if (collectCaptures && captures.length < 8) {
        captures.push({
          index: m.index,
          full: String(m[0] || "").slice(0, 140),
          groups: m.slice(1).map((g) => (g == null ? "" : String(g).slice(0, 100)))
        });
      }
      if (m[0] === "") re.lastIndex += 1;
    }
    re.lastIndex = 0;
  } else {
    const m = re.exec(inputText);
    if (m) {
      hitCount = 1;
      if (collectCaptures) {
        captures.push({
          index: m.index,
          full: String(m[0] || "").slice(0, 140),
          groups: m.slice(1).map((g) => (g == null ? "" : String(g).slice(0, 100)))
        });
      }
    }
  }

  let output = inputText;
  if (hitCount > 0) {
    const trimLines = String(rule?.trimStrings || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (trimLines.length) {
      output = inputText.replace(re, (...args) => {
        const matchStr = applyTrimStrings(args[0], rule.trimStrings);
        const groups = args.slice(1, -2).map((g) => (typeof g === "string" ? applyTrimStrings(g, rule.trimStrings) : ""));
        return repl.replace(/\$(?:\$|&|(\d+))/g, (tok, num) => {
          if (tok === "$$") return "$";
          if (tok === "$&") return matchStr;
          const idx = Number(num) - 1;
          return idx >= 0 && idx < groups.length ? groups[idx] : "";
        });
      });
    } else {
      output = inputText.replace(re, repl);
    }
  }
  return { ok: true, hitCount, output, captures };
}

export function buildRegexPreviewSrcdoc(rawHtml, previewTheme = "light") {
  const clean = sanitizeStaticPreviewHtml(rawHtml);
  const isDark = previewTheme === "dark";
  const bg = isDark ? "#141922" : "#fbfaf7";
  const fg = isDark ? "#e6ebf3" : "#1f2937";
  const border = isDark ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.1)";
  const hasDocShell = /<!doctype|<html\b/i.test(clean);
  const baseStyle = `<style>
    :root{color-scheme:${isDark ? "dark" : "light"};}
    html,body{margin:0;padding:10px 12px;background:${bg};color:${fg};font:13px/1.6 system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere;}
    img{max-width:100%;height:auto;}
    table{max-width:100%;border-collapse:collapse;}
    pre,code{font-family:ui-monospace,Consolas,monospace;font-size:12px;}
    hr{border:none;border-top:1px solid ${border};margin:8px 0;}
  </style>`;
  if (hasDocShell) {
    if (/<head\b[^>]*>/i.test(clean)) {
      return clean.replace(/<head\b[^>]*>/i, (m) => `${m}${baseStyle}`);
    }
    return `${baseStyle}${clean}`;
  }
  return `<!doctype html><html data-rph-theme-mode="${isDark ? "dark" : "light"}"><head><meta charset="utf-8">${baseStyle}</head><body>${clean}</body></html>`;
}

export function runRegexPlayground({
  mode = "single",
  currentRule = null,
  allRules = [],
  sampleText = "",
  previewTheme = "light"
} = {}) {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const sample = String(sampleText || "");
  const isPipeline = mode === "pipeline";

  if (!isPipeline) {
    const res = executeSingleRegexRule(currentRule, sample, true);
    const elapsedMs = Math.max(0, +(((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0)).toFixed(2));
    if (!res.ok) {
      return {
        mode: "single",
        ok: false,
        error: res.error,
        meta: `正则语法有误：${res.error}`,
        hitCount: 0,
        captures: [],
        ruleSteps: [],
        output: sample,
        hasHtml: false,
        safeHtml: escapeHtml(sample),
        previewSrcdoc: buildRegexPreviewSrcdoc(`<pre>${escapeHtml(sample)}</pre>`, previewTheme),
        previewTheme,
        elapsedMs
      };
    }
    const hasHtml = /<[a-z][a-z0-9-]*[\s>]/i.test(res.output);
    return {
      mode: "single",
      ok: true,
      error: null,
      meta: res.skipped === "empty"
        ? "查找正则为空（未执行替换）"
        : res.hitCount > 0
          ? `命中 ${res.hitCount} 处 · ${elapsedMs}ms`
          : `未命中任何文本 · ${elapsedMs}ms`,
      hitCount: res.hitCount,
      captures: res.captures,
      ruleSteps: [{ name: currentRule?.scriptName || "当前正则", hitCount: res.hitCount, changed: res.output !== sample }],
      output: res.output,
      hasHtml,
      safeHtml: sanitizeStaticPreviewHtml(res.output),
      previewSrcdoc: buildRegexPreviewSrcdoc(hasHtml ? res.output : `<div style="white-space:pre-wrap;">${escapeHtml(res.output)}</div>`, previewTheme),
      previewTheme,
      elapsedMs
    };
  }

  // Pipeline mode: run all enabled rules in list order, substituting unsaved currentRule into its slot
  let cur = sample;
  let totalHits = 0;
  let firstError = null;
  const ruleSteps = [];
  const allCaptures = [];
  const rulesToRun = (Array.isArray(allRules) ? allRules : []).map((r) => {
    if (currentRule && r.id === currentRule.id) return { ...r, ...currentRule };
    return r;
  });
  for (const r of rulesToRun) {
    if (!r || r.enabled === false) continue;
    const stepRes = executeSingleRegexRule(r, cur, allCaptures.length < 8);
    if (!stepRes.ok) {
      firstError = `${r.scriptName || "未命名正则"}：${stepRes.error}`;
      ruleSteps.push({ name: r.scriptName || "未命名正则", hitCount: 0, changed: false, error: stepRes.error });
      continue;
    }
    totalHits += stepRes.hitCount;
    if (stepRes.captures.length) {
      for (const c of stepRes.captures) {
        if (allCaptures.length < 8) allCaptures.push({ ...c, ruleName: r.scriptName || "未命名正则" });
      }
    }
    ruleSteps.push({
      name: r.scriptName || "未命名正则",
      hitCount: stepRes.hitCount,
      changed: stepRes.output !== cur
    });
    cur = stepRes.output;
  }
  const elapsedMs = Math.max(0, +(((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0)).toFixed(2));
  const hasHtml = /<[a-z][a-z0-9-]*[\s>]/i.test(cur);
  const activeCount = ruleSteps.length;
  return {
    mode: "pipeline",
    ok: !firstError,
    error: firstError,
    meta: firstError
      ? `流水线 ${activeCount} 条执行完成（含语法错误：${firstError}）`
      : `流水线 ${activeCount} 条 · 累计命中 ${totalHits} 处 · ${elapsedMs}ms`,
    hitCount: totalHits,
    captures: allCaptures,
    ruleSteps,
    output: cur,
    hasHtml,
    safeHtml: sanitizeStaticPreviewHtml(cur),
    previewSrcdoc: buildRegexPreviewSrcdoc(hasHtml ? cur : `<div style="white-space:pre-wrap;">${escapeHtml(cur)}</div>`, previewTheme),
    previewTheme,
    elapsedMs
  };
}

function renderInlineMarkdown(escapedLine) {
  const codeSpans = [];
  let line = escapedLine.replace(/`([^`\n]+)`/g, (_, code) => {
    const codePlaceholder = `\u0000CODE${codeSpans.length}\u0000`;
    codeSpans.push(`<code class="ws-md-inline-code">${code}</code>`);
    return codePlaceholder;
  });
  line = line
    .replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_\n]+?)__/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/~~([^~\n]+?)~~/g, "<del>$1</del>");
  return line.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeSpans[Number(idx)] || "");
}

export function renderWorkshopMarkdown(rawText) {
  const src = String(rawText ?? "").replace(/\r\n/g, "\n").trim();
  if (!src) return "";

  // Extract fenced code blocks first so their contents are never parsed as markdown
  const fences = [];
  const placeholderText = src.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g, (_, lang, body) => {
    const idx = fences.length;
    const langTag = lang ? `<span class="ws-md-code-lang">${escapeHtml(lang)}</span>` : "";
    fences.push(`<div class="ws-md-code-wrap">${langTag}<pre class="ws-md-code-block"><code>${escapeHtml(body.replace(/\n$/, ""))}</code></pre></div>`);
    return `\n\u0000FENCE${idx}\u0000\n`;
  });

  const lines = placeholderText.split("\n");
  const out = [];
  let inUl = false;
  let inOl = false;
  let quoteLines = [];
  let paraLines = [];

  const flushPara = () => {
    if (!paraLines.length) return;
    out.push(`<p>${paraLines.map((l) => renderInlineMarkdown(escapeHtml(l))).join("<br>")}</p>`);
    paraLines = [];
  };
  const flushLists = () => {
    if (inUl) { out.push("</ul>"); inUl = false; }
    if (inOl) { out.push("</ol>"); inOl = false; }
  };
  const flushQuote = () => {
    if (!quoteLines.length) return;
    out.push(`<blockquote>${quoteLines.map((l) => renderInlineMarkdown(escapeHtml(l))).join("<br>")}</blockquote>`);
    quoteLines = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const fenceHit = /^\u0000FENCE(\d+)\u0000$/.exec(trimmed);
    if (fenceHit) {
      flushPara(); flushLists(); flushQuote();
      out.push(fences[Number(fenceHit[1])] || "");
      continue;
    }
    if (!trimmed) {
      flushPara(); flushLists(); flushQuote();
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushPara(); flushLists(); flushQuote();
      out.push("<hr>");
      continue;
    }
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      flushPara(); flushLists(); flushQuote();
      const level = Math.min(4, Math.max(2, hMatch[1].length + 1));
      out.push(`<h${level} class="ws-md-h">${renderInlineMarkdown(escapeHtml(hMatch[2]))}</h${level}>`);
      continue;
    }
    const qMatch = /^>\s?(.*)$/.exec(trimmed);
    if (qMatch) {
      flushPara(); flushLists();
      quoteLines.push(qMatch[1]);
      continue;
    }
    flushQuote();
    const ulMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
    if (ulMatch) {
      flushPara();
      if (inOl) { out.push("</ol>"); inOl = false; }
      if (!inUl) { out.push("<ul>"); inUl = true; }
      out.push(`<li>${renderInlineMarkdown(escapeHtml(ulMatch[1]))}</li>`);
      continue;
    }
    const olMatch = /^\d+[.)、]\s+(.+)$/.exec(trimmed);
    if (olMatch) {
      flushPara();
      if (inUl) { out.push("</ul>"); inUl = false; }
      if (!inOl) { out.push("<ol>"); inOl = true; }
      out.push(`<li>${renderInlineMarkdown(escapeHtml(olMatch[1]))}</li>`);
      continue;
    }
    flushLists();
    paraLines.push(rawLine);
  }
  flushPara(); flushLists(); flushQuote();
  return out.join("");
}

// ============================================================================
// 4. ST Original-Card Interactive Panel Preview Workbench
// Strictly wraps packages/client/runtime-shell/workshop-interactive-preview.mjs
// Does NOT launch formal play, call models, send messages, or write drafts.
// ============================================================================

const PREVIEW_ERROR_MAP = {
  CARD_PREVIEW_AUTHORIZATION: {
    message: "当前作品的面板试填权限已变化或未获批准。",
    actionHint: "请先在权限设置中重新确认本作面板权限，再点「重新启动试填」。当前输入已保留。"
  },
  WORKSHOP_COPY_STALE: {
    message: "原作或工作副本版本已变化，已停止本次旧版试填。",
    actionHint: "当前试填输入已保留，请先重新读取模板后再启动试填。"
  },
  CARD_PREVIEW_EXTERNAL_BLOCKED: {
    message: "隔离试填不加载外部资源（图片、脚本、样式等），依赖它们的内容可能无法显示。",
    actionHint: "这是隔离保护行为，不代表正式游玩一定会失败；如需完整外链资源请使用正式授权的试玩。"
  },
  CARD_PREVIEW_READ_ONLY: {
    message: "隔离试填为只读模式，不会发送消息、调用模型或写入游戏存档。",
    actionHint: "如需体验完整回合与交互，请使用工坊试玩。"
  },
  CARD_PREVIEW_PROGRAM: {
    message: "无法从当前版本的唯一主开场确认底栏程序，已拒绝借用游玩缓存。",
    actionHint: "请检查开场白正则与底栏脚本是否同源且唯一。"
  },
  CARD_PREVIEW_SCRIPT_REQUIRED: {
    message: "此模板依赖脚本渲染，无法仅靠静态变量预览展示。",
    actionHint: "请点击「启动隔离试填」或在获得授权后进行隔离试玩。"
  },
  CARD_PREVIEW_SCRIPT: {
    message: "原面板脚本在隔离框中未完整运行。",
    actionHint: "请核对原脚本语法及其依赖项是否受隔离环境限制。"
  },
  CARD_PREVIEW_NOT_READY: {
    message: "原面板未能在隔离框中及时完成启动。",
    actionHint: "请检查模板是否包含阻塞逻辑或外部依赖，再尝试重新启动。"
  },
  CARD_PREVIEW_TEMPLATE: {
    message: "未找到已启用且声明完整的原卡模板。",
    actionHint: "请重新读取模板列表，确认所选模板已启用。"
  },
  CARD_PREVIEW_FIELD: {
    message: "仅可试填当前模板已绑定的可编辑字段。",
    actionHint: "只读字段、字符串下标与未绑定字段不能直接试填。"
  },
  CARD_PREVIEW_VALUE: {
    message: "试填值不符合变量类型、约束，或无法唯一对应原列表成员。",
    actionHint: "请按字段类型输入（数字、整数、布尔、文本或 null），并避免同轮既删列表项又改该列表子字段。"
  },
  CARD_PREVIEW_SCHEMA: {
    message: "模板变量声明格式有误，无法安全解析。",
    actionHint: "请检查原卡模板的 JSON 变量声明结构。"
  },
  ORIGINAL_UI_CONFLICT: {
    message: "同一模板 ID 存在内容不一致的多份启用声明。",
    actionHint: "请先修复冲突的原模板声明后再试填。"
  },
  ST_AUTHOR_STATE_BINDING: {
    message: "模板引用了无法公开或定位的变量绑定。",
    actionHint: "请检查模板中的变量占位符与公开初值声明。"
  },
  CARD_PREVIEW_UNAVAILABLE: {
    message: "当前宿主环境不支持原卡隔离试填。",
    actionHint: "请确认已连接支持原卡预览的桌面或移动宿主。"
  },
  CARD_PREVIEW_SUPERSEDED: {
    message: "已有更新的试填请求，本次旧回执已忽略。",
    actionHint: "无需操作，界面将保留最新一次结果。"
  }
};

export function formatInteractivePreviewError(error) {
  const code = String(error?.code || "").trim() || "CARD_PREVIEW_ERROR";
  const mapped = PREVIEW_ERROR_MAP[code];
  if (mapped) {
    return {
      code,
      message: mapped.message,
      actionHint: mapped.actionHint
    };
  }
  const fallbackMsg = typeof error?.message === "string" && error.message.trim()
    ? error.message.trim()
    : "隔离试填未能完成。";
  return {
    code,
    message: fallbackMsg,
    actionHint: "当前试填输入已保留，请核对模板与权限后重试。"
  };
}

export function formatInteractivePreviewDiagnostic(issue) {
  return formatInteractivePreviewError(issue);
}

export function extractInteractivePreviewTemplates(inspectPage) {
  const rev = inspectPage?.revision;
  const expectedRevision = Number.isSafeInteger(rev) ? rev : null;
  const cardRevision = typeof inspectPage?.cardRevision === "string" && inspectPage.cardRevision.trim()
    ? inspectPage.cardRevision.trim()
    : null;
  const blocks = Array.isArray(inspectPage?.blocks) ? inspectPage.blocks : [];
  const seen = new Set();
  const templates = [];
  for (const block of blocks) {
    const meta = block?.meta;
    if (!meta || meta.enabled !== true) continue;
    const rawId = typeof meta.templateId === "string" ? meta.templateId.trim() : "";
    if (!rawId || seen.has(rawId)) continue;
    seen.add(rawId);
    const rawLabel = typeof block?.label === "string" && block.label.trim() ? block.label.trim() : "";
    const rawMetaTitle = typeof meta.title === "string" && meta.title.trim() ? meta.title.trim() : "";
    templates.push({
      templateId: rawId,
      title: rawLabel || rawMetaTitle || rawId,
      placement: typeof meta.placement === "string" ? meta.placement : "",
      order: Number.isFinite(meta.order) ? meta.order : 0
    });
  }
  return {
    supported: Boolean(expectedRevision !== null && cardRevision),
    expectedRevision,
    cardRevision,
    templates
  };
}

export function formatInteractivePreviewValueForInput(keyMeta) {
  if (!keyMeta) return "";
  const val = keyMeta.value;
  if (val === undefined) return "";
  if (keyMeta.type === "null" || val === null) return "null";
  if (keyMeta.type === "boolean") return val === true ? "true" : "false";
  if (keyMeta.type === "number" || keyMeta.type === "integer") {
    return Number.isFinite(val) ? String(val) : "";
  }
  if (keyMeta.type === "string") return typeof val === "string" ? val : String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

export function parseInteractivePreviewScalarInput(rawValue, keyMeta) {
  if (!keyMeta || keyMeta.readonly === true) {
    return { ok: false, code: "CARD_PREVIEW_FIELD", message: "此字段为只读，不能试填。" };
  }
  const type = keyMeta.type;
  if (type === "boolean") {
    if (typeof rawValue === "boolean") return { ok: true, value: rawValue };
    const text = String(rawValue ?? "").trim();
    if (text === "true") return { ok: true, value: true };
    if (text === "false") return { ok: true, value: false };
    return { ok: false, code: "CARD_PREVIEW_VALUE", message: "布尔字段只接受 true 或 false。" };
  }
  if (type === "integer") {
    if (typeof rawValue === "number") {
      if (Number.isSafeInteger(rawValue)) return { ok: true, value: rawValue };
      return { ok: false, code: "CARD_PREVIEW_VALUE", message: "整数字段只接受安全整数。" };
    }
    const text = String(rawValue ?? "").trim();
    if (!/^-?\d+$/.test(text)) {
      return { ok: false, code: "CARD_PREVIEW_VALUE", message: "整数字段只接受整数（如 0、3、-2）。" };
    }
    const num = Number(text);
    if (!Number.isSafeInteger(num)) {
      return { ok: false, code: "CARD_PREVIEW_VALUE", message: "整数超出安全范围。" };
    }
    return { ok: true, value: num };
  }
  if (type === "number") {
    if (typeof rawValue === "number") {
      if (Number.isFinite(rawValue)) return { ok: true, value: rawValue };
      return { ok: false, code: "CARD_PREVIEW_VALUE", message: "数值字段必须是有限数字。" };
    }
    const text = String(rawValue ?? "").trim();
    if (!text) {
      return { ok: false, code: "CARD_PREVIEW_VALUE", message: "数值字段不能为空。" };
    }
    const num = Number(text);
    if (!Number.isFinite(num)) {
      return { ok: false, code: "CARD_PREVIEW_VALUE", message: "请输入有效数字。" };
    }
    return { ok: true, value: num };
  }
  if (type === "null") {
    if (rawValue === null || String(rawValue ?? "").trim() === "null") {
      return { ok: true, value: null };
    }
    return { ok: false, code: "CARD_PREVIEW_VALUE", message: "初值为 null 的字段仅接受 null。" };
  }
  if (type === "string") {
    return { ok: true, value: String(rawValue ?? "") };
  }
  return { ok: false, code: "CARD_PREVIEW_FIELD", message: "此字段类型不支持直接标量试填。" };
}

function isTopLevelEditableArrayKey(keyMeta, initialState) {
  return Boolean(
    keyMeta &&
    keyMeta.type === "array" &&
    keyMeta.readonly !== true &&
    typeof keyMeta.key === "string" &&
    !keyMeta.key.includes(".") &&
    Array.isArray(initialState?.[keyMeta.key])
  );
}

export function buildInteractivePreviewVariablesPayload({
  keys = [],
  initialState = {},
  draftInputs = {},
  removedCollectionIndices = {}
} = {}) {
  const keyMap = new Map();
  for (const k of Array.isArray(keys) ? keys : []) {
    if (k && typeof k.key === "string") keyMap.set(k.key, k);
  }
  const variables = {};
  const errors = [];
  let touchedCount = 0;

  const removedMap = removedCollectionIndices && typeof removedCollectionIndices === "object"
    ? removedCollectionIndices
    : {};
  const inputsMap = draftInputs && typeof draftInputs === "object"
    ? draftInputs
    : {};

  const removedCollections = new Set();
  for (const [collectionKey, indices] of Object.entries(removedMap)) {
    const meta = keyMap.get(collectionKey);
    if (!isTopLevelEditableArrayKey(meta, initialState)) continue;
    const sourceRows = initialState[collectionKey];
    const validRemoved = new Set();
    const list = Array.isArray(indices) ? indices : (indices instanceof Set ? [...indices] : []);
    for (const idx of list) {
      if (Number.isInteger(idx) && idx >= 0 && idx < sourceRows.length) {
        validRemoved.add(idx);
      }
    }
    if (!validRemoved.size) continue;
    removedCollections.add(collectionKey);
    touchedCount += 1;
    const prefix = `${collectionKey}.`;
    const hasChildEdit = Object.keys(inputsMap).some((k) => k.startsWith(prefix));
    if (hasChildEdit) {
      errors.push({
        key: collectionKey,
        code: "CARD_PREVIEW_VALUE",
        message: "同一轮试填不能同时删减列表成员并修改该列表内的子字段，请先撤回其中一项。"
      });
      continue;
    }
    variables[collectionKey] = sourceRows
      .filter((_, idx) => !validRemoved.has(idx))
      .map((row) => structuredClone(row));
  }

  for (const [key, rawValue] of Object.entries(inputsMap)) {
    if (!Object.hasOwn(inputsMap, key)) continue;
    if (removedCollections.size) {
      const root = key.split(".")[0];
      if (removedCollections.has(root) && key.includes(".")) {
        touchedCount += 1;
        continue;
      }
    }
    touchedCount += 1;
    const meta = keyMap.get(key);
    if (!meta || meta.readonly === true) {
      errors.push({
        key,
        code: "CARD_PREVIEW_FIELD",
        message: "仅可试填当前模板已绑定的可编辑字段。"
      });
      continue;
    }
    const parsed = parseInteractivePreviewScalarInput(rawValue, meta);
    if (!parsed.ok) {
      errors.push({
        key,
        code: parsed.code,
        message: parsed.message
      });
      continue;
    }
    variables[key] = parsed.value;
  }

  if (errors.length) {
    return { ok: false, variables: null, errors, touchedCount };
  }
  return { ok: true, variables, errors: [], touchedCount };
}

function sameScopeIdentity(a, b) {
  if (!a || !b) return false;
  return a.runtimeId === b.runtimeId && a.workId === b.workId;
}

function cloneSafe(value) {
  if (value === undefined || value === null) return value;
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
}

export function createInteractivePanelPreviewWorkbench({
  api,
  getScope = () => null,
  onStateChange = () => {},
  createPreview = createWorkshopInteractivePreview
} = {}) {
  let scope = null;
  let status = "idle"; // idle | inspecting | ready | running | updating | stale | error | unsupported
  let supported = false;
  let expectedRevision = null;
  let cardRevision = null;
  let templates = [];
  let selectedTemplateId = "";
  let frameMounted = false;
  let keys = [];
  let initialState = null;
  let state = null;
  let diagnostics = [];
  let lastError = null;
  let staleNotice = "";
  let validationErrors = [];
  let draftInputs = {};
  let removedCollectionIndices = {};

  let control = null;
  let sessionGen = 0;
  let inspectSeq = 0;

  function emit() {
    onStateChange(getState());
  }

  function clearInputs() {
    draftInputs = {};
    removedCollectionIndices = {};
    validationErrors = [];
  }

  function clearTemplateData() {
    keys = [];
    initialState = null;
    state = null;
    diagnostics = [];
    frameMounted = false;
  }

  function dropControl() {
    sessionGen += 1;
    const old = control;
    control = null;
    frameMounted = false;
    try {
      old?.close?.();
    } catch {
      // ignore teardown errors on stale handles
    }
  }

  function getState() {
    return {
      scope: scope ? { runtimeId: scope.runtimeId, workId: scope.workId } : null,
      status,
      supported,
      expectedRevision,
      cardRevision,
      templates: templates.map((t) => ({ ...t })),
      selectedTemplateId,
      frameMounted,
      keys: keys.map((k) => cloneSafe(k)),
      initialState: cloneSafe(initialState),
      state: cloneSafe(state),
      diagnostics: diagnostics.map((d) => ({ ...d })),
      lastError: lastError ? { ...lastError } : null,
      staleNotice,
      validationErrors: validationErrors.map((e) => ({ ...e })),
      draftInputs: { ...draftInputs },
      removedCollectionIndices: Object.fromEntries(
        Object.entries(removedCollectionIndices).map(([k, v]) => [k, [...v]])
      )
    };
  }

  function applyDiagnostics(rawList) {
    const out = [];
    const seen = new Set();
    for (const issue of Array.isArray(rawList) ? rawList : []) {
      const formatted = formatInteractivePreviewDiagnostic(issue);
      if (seen.has(formatted.code)) continue;
      seen.add(formatted.code);
      out.push(formatted);
    }
    diagnostics = out;
  }

  function handleTerminalError(err) {
    const formatted = formatInteractivePreviewError(err);
    lastError = formatted;
    status = "error";
    frameMounted = false;
    if (formatted.code === "CARD_PREVIEW_AUTHORIZATION" || formatted.code === "WORKSHOP_COPY_STALE") {
      dropControl();
    }
    emit();
    return formatted;
  }

  async function inspect(scopeOverride) {
    const nextScope = scopeOverride || getScope?.() || null;
    if (!nextScope || !nextScope.runtimeId || !nextScope.workId) {
      inspectSeq += 1;
      dropControl();
      scope = null;
      supported = false;
      expectedRevision = null;
      cardRevision = null;
      templates = [];
      selectedTemplateId = "";
      clearTemplateData();
      clearInputs();
      status = "idle";
      lastError = null;
      staleNotice = "";
      emit();
      return { ok: false, supported: false };
    }
    if (nextScope.runtimeId !== "sillytavern") {
      inspectSeq += 1;
      dropControl();
      scope = { runtimeId: nextScope.runtimeId, workId: nextScope.workId };
      supported = false;
      expectedRevision = null;
      cardRevision = null;
      templates = [];
      selectedTemplateId = "";
      clearTemplateData();
      clearInputs();
      status = "unsupported";
      lastError = null;
      staleNotice = "";
      emit();
      return { ok: true, supported: false };
    }
    if (typeof api?.rpc !== "function") {
      inspectSeq += 1;
      supported = false;
      status = "unsupported";
      lastError = formatInteractivePreviewError({ code: "CARD_PREVIEW_UNAVAILABLE" });
      emit();
      return { ok: false, supported: false };
    }

    const requestScope = { runtimeId: nextScope.runtimeId, workId: nextScope.workId };
    const switchingWork = scope && !sameScopeIdentity(scope, requestScope);
    if (switchingWork) {
      dropControl();
      clearTemplateData();
      clearInputs();
      templates = [];
      selectedTemplateId = "";
      expectedRevision = null;
      cardRevision = null;
      staleNotice = "";
    }
    scope = requestScope;
    const ticket = ++inspectSeq;
    status = "inspecting";
    lastError = null;
    emit();

    const isStaleTicket = () => ticket !== inspectSeq || !sameScopeIdentity(scope, requestScope);
    const samePageOrigin = (basePage, nextPage) => {
      if (nextPage?.scope && !sameScopeIdentity(nextPage.scope, requestScope)) return false;
      if (nextPage?.revision !== basePage.revision) return false;
      if (nextPage?.cardRevision !== basePage.cardRevision) return false;
      return true;
    };

    try {
      const firstPage = await api.rpc("originalCardWorkshop", "inspectCard", { scope: requestScope, section: "ui" });
      if (isStaleTicket()) return { ok: false, status: "superseded" };
      if (!firstPage || (firstPage.scope && !sameScopeIdentity(firstPage.scope, requestScope))) {
        throw Object.assign(new Error("作品来源不一致"), { code: "WORKSHOP_COPY_STALE" });
      }
      const allBlocks = Array.isArray(firstPage.blocks) ? [...firstPage.blocks] : [];
      const total = Number.isSafeInteger(firstPage.total) && firstPage.total >= 0 ? firstPage.total : null;
      const limit = Number.isSafeInteger(firstPage.limit) && firstPage.limit > 0 ? firstPage.limit : null;
      if (Number.isSafeInteger(firstPage.offset) && firstPage.offset !== 0) {
        throw Object.assign(new Error("读取分页起点异常，已放弃合并旧页"), { code: "WORKSHOP_COPY_STALE" });
      }
      let cursor = allBlocks.length;

      while (total !== null && cursor < total) {
        const req = { scope: requestScope, section: "ui", offset: cursor, ...(limit ? { limit } : {}) };
        const nextPage = await api.rpc("originalCardWorkshop", "inspectCard", req);
        if (isStaleTicket()) return { ok: false, status: "superseded" };
        if (!nextPage || !samePageOrigin(firstPage, nextPage)) {
          throw Object.assign(new Error("读取分页期间作品或版本已变化，已放弃合并旧页"), { code: "WORKSHOP_COPY_STALE" });
        }
        if (Number.isSafeInteger(nextPage.total) && nextPage.total !== total) {
          throw Object.assign(new Error("读取分页期间总条数已变化，已放弃合并旧页"), { code: "WORKSHOP_COPY_STALE" });
        }
        const batch = Array.isArray(nextPage.blocks) ? nextPage.blocks : [];
        if (!batch.length) {
          throw Object.assign(new Error("读取分页未取齐（遇到空页），已放弃合并旧页"), { code: "WORKSHOP_COPY_STALE" });
        }
        const pageOffset = Number.isSafeInteger(nextPage.offset) ? nextPage.offset : cursor;
        if (pageOffset !== cursor) {
          throw Object.assign(new Error("读取分页发生跳页或错页，已放弃合并旧页"), { code: "WORKSHOP_COPY_STALE" });
        }
        allBlocks.push(...batch);
        cursor += batch.length;
      }
      if (total !== null && allBlocks.length < total) {
        throw Object.assign(new Error("读取分页未取齐，已放弃合并旧页"), { code: "WORKSHOP_COPY_STALE" });
      }

      const extracted = extractInteractivePreviewTemplates({
        revision: firstPage.revision,
        cardRevision: firstPage.cardRevision,
        blocks: allBlocks
      });
      const revChanged = expectedRevision !== null && (
        extracted.expectedRevision !== expectedRevision ||
        extracted.cardRevision !== cardRevision
      );
      supported = extracted.supported;
      expectedRevision = extracted.expectedRevision;
      cardRevision = extracted.cardRevision;
      templates = extracted.templates;
      if (revChanged) {
        dropControl();
        frameMounted = false;
        staleNotice = "模板或工作副本版本已更新，已关闭旧版试填框并保留你的输入。请重新启动试填。";
      } else {
        staleNotice = "";
      }
      if (!selectedTemplateId || !templates.some((t) => t.templateId === selectedTemplateId)) {
        if (selectedTemplateId) {
          dropControl();
          clearTemplateData();
          clearInputs();
        }
        selectedTemplateId = templates[0]?.templateId || "";
      }
      status = supported ? (revChanged ? "stale" : (frameMounted ? "running" : "ready")) : "unsupported";
      emit();
      return { ok: true, supported, templates: templates.map((t) => ({ ...t })) };
    } catch (err) {
      if (isStaleTicket()) return { ok: false, status: "superseded" };
      if (err?.code === "WORKSHOP_COPY_STALE") {
        dropControl();
        lastError = formatInteractivePreviewError(err);
        status = "stale";
        emit();
        return { ok: false, error: lastError };
      }
      supported = false;
      lastError = formatInteractivePreviewError(err);
      status = "error";
      emit();
      return { ok: false, error: lastError };
    }
  }

  function selectTemplate(templateId) {
    const nextId = String(templateId || "").trim();
    if (nextId === selectedTemplateId) return false;
    dropControl();
    clearTemplateData();
    clearInputs();
    lastError = null;
    staleNotice = "";
    selectedTemplateId = nextId;
    status = supported && selectedTemplateId ? "ready" : (supported ? "idle" : status);
    emit();
    return true;
  }

  async function start(target, { templateId } = {}) {
    const chosenId = String(templateId || selectedTemplateId || "").trim();
    if (!scope || scope.runtimeId !== "sillytavern" || !supported || expectedRevision === null || !cardRevision) {
      lastError = formatInteractivePreviewError({ code: "CARD_PREVIEW_UNAVAILABLE" });
      status = "error";
      emit();
      return { ok: false, error: lastError };
    }
    if (!chosenId || !templates.some((t) => t.templateId === chosenId)) {
      lastError = formatInteractivePreviewError({ code: "CARD_PREVIEW_TEMPLATE" });
      status = "error";
      emit();
      return { ok: false, error: lastError };
    }
    if (!target || !target.isConnected) {
      lastError = formatInteractivePreviewError({ code: "CARD_PREVIEW_NOT_READY" });
      status = "error";
      emit();
      return { ok: false, error: lastError };
    }
    if (chosenId !== selectedTemplateId) {
      clearTemplateData();
      clearInputs();
      selectedTemplateId = chosenId;
    }

    dropControl();
    const myGen = sessionGen;
    staleNotice = "";
    lastError = null;
    validationErrors = [];
    diagnostics = [];
    status = "running";
    emit();

    const onDiagnostic = (issue) => {
      if (myGen !== sessionGen) return;
      const code = String(issue?.code || "").trim();
      if (code === "CARD_PREVIEW_AUTHORIZATION" || code === "WORKSHOP_COPY_STALE") {
        handleTerminalError(issue);
        return;
      }
      const formatted = formatInteractivePreviewDiagnostic(issue);
      if (!diagnostics.some((d) => d.code === formatted.code)) {
        diagnostics = [...diagnostics, formatted];
        emit();
      }
    };

    try {
      const nextControl = createPreview({
        api,
        target,
        selection: {
          scope: { runtimeId: scope.runtimeId, workId: scope.workId },
          templateId: chosenId,
          expectedRevision,
          cardRevision
        },
        onDiagnostic
      });
      control = nextControl;
      const result = await nextControl.reset();
      if (myGen !== sessionGen || result?.status === "superseded") {
        return { ok: false, status: "superseded" };
      }
      keys = Array.isArray(result?.keys) ? result.keys : [];
      initialState = result?.initialState ?? null;
      state = result?.state ?? null;
      frameMounted = result?.status === "mounted" || result?.status === "updated";
      applyDiagnostics(result?.diagnostics);
      status = "running";
      emit();
      return { ok: true, status: result?.status || "mounted" };
    } catch (err) {
      if (myGen !== sessionGen) return { ok: false, status: "superseded" };
      return { ok: false, error: handleTerminalError(err) };
    }
  }

  function setDraftInput(key, rawValue) {
    const k = String(key || "");
    if (!k) return;
    draftInputs = { ...draftInputs, [k]: rawValue };
    validationErrors = validationErrors.filter((e) => e.key !== k);
    emit();
  }

  function toggleCollectionRowRemoved(collectionKey, rowIndex) {
    const key = String(collectionKey || "");
    const idx = Number(rowIndex);
    if (!key || !Number.isInteger(idx) || idx < 0) return;
    const current = new Set(removedCollectionIndices[key] || []);
    if (current.has(idx)) current.delete(idx);
    else current.add(idx);
    const nextMap = { ...removedCollectionIndices };
    if (current.size) {
      nextMap[key] = [...current].sort((a, b) => a - b);
    } else {
      delete nextMap[key];
    }
    removedCollectionIndices = nextMap;
    validationErrors = validationErrors.filter((e) => e.key !== key);
    emit();
  }

  async function applyDraft() {
    if (!control) {
      lastError = formatInteractivePreviewError({ code: "CARD_PREVIEW_NOT_READY", message: "请先启动隔离试填。" });
      status = "error";
      emit();
      return { ok: false, error: lastError };
    }
    const built = buildInteractivePreviewVariablesPayload({
      keys,
      initialState: initialState || {},
      draftInputs,
      removedCollectionIndices
    });
    if (!built.ok) {
      validationErrors = built.errors;
      emit();
      return { ok: false, validationErrors: built.errors };
    }
    if (built.touchedCount === 0) {
      validationErrors = [];
      return { ok: true, status: "unchanged" };
    }

    const myGen = sessionGen;
    validationErrors = [];
    lastError = null;
    status = "updating";
    emit();

    try {
      const result = await control.update(built.variables);
      if (myGen !== sessionGen || result?.status === "superseded") {
        return { ok: false, status: "superseded" };
      }
      keys = Array.isArray(result?.keys) ? result.keys : keys;
      initialState = result?.initialState ?? initialState;
      state = result?.state ?? state;
      frameMounted = result?.status === "mounted" || result?.status === "updated";
      applyDiagnostics(result?.diagnostics);
      status = "running";
      emit();
      return { ok: true, status: result?.status || "updated" };
    } catch (err) {
      if (myGen !== sessionGen) return { ok: false, status: "superseded" };
      return { ok: false, error: handleTerminalError(err) };
    }
  }

  async function reset() {
    clearInputs();
    lastError = null;
    staleNotice = "";
    if (!control) {
      status = supported && selectedTemplateId ? "ready" : status;
      emit();
      return { ok: true, status: "cleared" };
    }
    const myGen = sessionGen;
    status = "updating";
    emit();
    try {
      const result = await control.reset();
      if (myGen !== sessionGen || result?.status === "superseded") {
        return { ok: false, status: "superseded" };
      }
      keys = Array.isArray(result?.keys) ? result.keys : [];
      initialState = result?.initialState ?? null;
      state = result?.state ?? null;
      frameMounted = result?.status === "mounted" || result?.status === "updated";
      applyDiagnostics(result?.diagnostics);
      status = "running";
      emit();
      return { ok: true, status: result?.status || "mounted" };
    } catch (err) {
      if (myGen !== sessionGen) return { ok: false, status: "superseded" };
      return { ok: false, error: handleTerminalError(err) };
    }
  }

  function close({ preserveInputs = false } = {}) {
    inspectSeq += 1;
    dropControl();
    diagnostics = [];
    state = null;
    lastError = null;
    if (!preserveInputs) {
      clearInputs();
    }
    status = supported && selectedTemplateId ? "ready" : (supported ? "idle" : status);
    emit();
  }

  function syncContext({ scope: nextScope, revision, cardRevision: nextCardRev } = {}) {
    if (!nextScope || !sameScopeIdentity(scope, nextScope)) {
      inspectSeq += 1;
      dropControl();
      scope = nextScope && nextScope.runtimeId && nextScope.workId
        ? { runtimeId: nextScope.runtimeId, workId: nextScope.workId }
        : null;
      supported = false;
      expectedRevision = null;
      cardRevision = null;
      templates = [];
      selectedTemplateId = "";
      clearTemplateData();
      clearInputs();
      lastError = null;
      staleNotice = "";
      status = scope && scope.runtimeId !== "sillytavern" ? "unsupported" : "idle";
      emit();
      return;
    }
    const revChanged = (revision !== undefined && revision !== expectedRevision) ||
      (nextCardRev !== undefined && nextCardRev !== cardRevision);
    if (revChanged) {
      inspectSeq += 1;
      dropControl();
      if (revision !== undefined) expectedRevision = Number.isSafeInteger(revision) ? revision : null;
      if (nextCardRev !== undefined) cardRevision = typeof nextCardRev === "string" && nextCardRev.trim() ? nextCardRev.trim() : null;
      staleNotice = "作品或模板版本已变化，已关闭旧版试填框并保留你的输入。请重新读取并启动试填。";
      status = "stale";
      emit();
    }
  }

  return {
    inspect,
    selectTemplate,
    start,
    setDraftInput,
    toggleCollectionRowRemoved,
    applyDraft,
    reset,
    close,
    syncContext,
    getState
  };
}

function summarizeRowLabel(row, idx) {
  if (row && typeof row === "object") {
    const label = row.label ?? row.name ?? row.title ?? row.id;
    if (label !== undefined && label !== null && String(label).trim()) {
      return String(label).trim();
    }
  }
  return `第 ${idx + 1} 项`;
}

export function renderInteractivePanelPreviewHeaderHtml(viewState = {}, { mobile = false } = {}) {
  const templates = Array.isArray(viewState.templates) ? viewState.templates : [];
  const selectedId = String(viewState.selectedTemplateId || "");
  const isBusy = viewState.status === "inspecting" || viewState.status === "updating";
  const canStart = Boolean(viewState.supported && selectedId && !isBusy);
  const canApply = Boolean(viewState.frameMounted && !isBusy);
  const canReset = Boolean((viewState.frameMounted || Object.keys(viewState.draftInputs || {}).length || Object.keys(viewState.removedCollectionIndices || {}).length) && !isBusy);
  const canClose = Boolean(viewState.frameMounted);
  const revLabel = viewState.expectedRevision !== null && viewState.expectedRevision !== undefined
    ? `草稿 r${escapeHtml(viewState.expectedRevision)}`
    : "未读取版本";

  const templateSelect = templates.length > 1
    ? `<select class="ws-panel-preview-select" data-ws-panel-preview-template ${isBusy ? "disabled" : ""}>${
      templates.map((t) => `<option value="${escapeHtml(t.templateId)}" ${t.templateId === selectedId ? "selected" : ""}>${escapeHtml(t.title || t.templateId)}</option>`).join("")
    }</select>`
    : `<span class="ws-panel-preview-title">${escapeHtml(templates[0]?.title || selectedId || "原卡面板")}</span>`;

  return `<div class="ws-panel-preview-head ${mobile ? "is-mobile" : ""}">
    <div class="ws-panel-preview-meta">
      <strong>隔离试填（只读，不发消息、不调模型、不写草稿）</strong>
      <span class="ws-panel-preview-rev">${revLabel}</span>
      ${templateSelect}
    </div>
    <div class="ws-panel-preview-actions">
      <button type="button" data-ws-panel-preview-action="inspect" ${isBusy ? "disabled" : ""}>读取模板</button>
      <button type="button" data-ws-panel-preview-action="start" ${canStart ? "" : "disabled"}>${viewState.frameMounted ? "重新启动试填" : "启动隔离试填"}</button>
      <button type="button" data-ws-panel-preview-action="apply" ${canApply ? "" : "disabled"}>应用试填变量</button>
      <button type="button" data-ws-panel-preview-action="reset" ${canReset ? "" : "disabled"}>恢复初值</button>
      <button type="button" data-ws-panel-preview-action="close" ${canClose ? "" : "disabled"}>关闭试填</button>
    </div>
  </div>`;
}

export function renderInteractivePanelPreviewControlsHtml(viewState = {}, { mobile = false } = {}) {
  const parts = [];
  if (viewState.staleNotice) {
    parts.push(`<div class="ws-panel-preview-stale" data-ws-panel-preview-stale>${escapeHtml(viewState.staleNotice)}</div>`);
  }
  if (viewState.lastError) {
    const err = viewState.lastError;
    parts.push(`<div class="ws-panel-preview-error" data-ws-panel-preview-error data-error-code="${escapeHtml(err.code || "")}">
      <strong>${escapeHtml(err.message || "隔离试填失败")}</strong>
      ${err.actionHint ? `<div>${escapeHtml(err.actionHint)}</div>` : ""}
    </div>`);
  }
  const diagnostics = Array.isArray(viewState.diagnostics) ? viewState.diagnostics : [];
  if (diagnostics.length) {
    parts.push(`<ul class="ws-panel-preview-diagnostics" data-ws-panel-preview-diagnostics>${
      diagnostics.map((d) => `<li data-diagnostic-code="${escapeHtml(d.code || "")}"><strong>${escapeHtml(d.message)}</strong>${d.actionHint ? ` — ${escapeHtml(d.actionHint)}` : ""}</li>`).join("")
    }</ul>`);
  }
  const validationErrors = Array.isArray(viewState.validationErrors) ? viewState.validationErrors : [];
  if (validationErrors.length) {
    parts.push(`<ul class="ws-panel-preview-validation" data-ws-panel-preview-validation>${
      validationErrors.map((e) => `<li><code>${escapeHtml(e.key)}</code>：${escapeHtml(e.message)}</li>`).join("")
    }</ul>`);
  }

  const keys = Array.isArray(viewState.keys) ? viewState.keys : [];
  const draftInputs = viewState.draftInputs && typeof viewState.draftInputs === "object" ? viewState.draftInputs : {};
  const removedMap = viewState.removedCollectionIndices && typeof viewState.removedCollectionIndices === "object"
    ? viewState.removedCollectionIndices
    : {};
  const initialState = viewState.initialState && typeof viewState.initialState === "object" ? viewState.initialState : {};

  if (!keys.length) {
    if (viewState.status === "unsupported") {
      parts.push(`<div class="ws-panel-preview-empty">当前作品或宿主暂不支持原卡隔离试填。</div>`);
    } else if (!viewState.frameMounted && !viewState.lastError) {
      parts.push(`<div class="ws-panel-preview-empty">点击「启动隔离试填」后将在独立只读沙箱中加载所选原卡模板。</div>`);
    }
    return `<div class="ws-panel-preview-controls-inner ${mobile ? "is-mobile" : ""}">${parts.join("")}</div>`;
  }

  const scalarRows = [];
  const collectionBlocks = [];
  for (const keyMeta of keys) {
    if (isTopLevelEditableArrayKey(keyMeta, initialState)) {
      const sourceRows = initialState[keyMeta.key];
      const removedSet = new Set(removedMap[keyMeta.key] || []);
      collectionBlocks.push(`<div class="ws-panel-preview-collection" data-collection-key="${escapeHtml(keyMeta.key)}">
        <div class="ws-panel-preview-collection-title">${escapeHtml(keyMeta.key)}（保序删减试填项）</div>
        <div class="ws-panel-preview-collection-rows">${
          sourceRows.map((row, idx) => {
            const removed = removedSet.has(idx);
            return `<button type="button" class="ws-panel-preview-row-toggle ${removed ? "is-removed" : ""}" data-ws-panel-preview-toggle-row="${escapeHtml(keyMeta.key)}" data-row-index="${idx}" aria-pressed="${removed ? "true" : "false"}">${removed ? "恢复：" : "移除："}${escapeHtml(summarizeRowLabel(row, idx))}</button>`;
          }).join("")
        }</div>
      </div>`);
      continue;
    }
    const isReadonly = keyMeta.readonly === true;
    const rawDisplay = Object.hasOwn(draftInputs, keyMeta.key)
      ? String(draftInputs[keyMeta.key] ?? "")
      : formatInteractivePreviewValueForInput(keyMeta);
    scalarRows.push(`<label class="ws-panel-preview-field ${isReadonly ? "is-readonly" : ""}">
      <span class="ws-panel-preview-field-name">${escapeHtml(keyMeta.key)} <em>(${escapeHtml(keyMeta.type || "unknown")}${isReadonly ? " · 只读" : ""})</em></span>
      <input type="text" data-ws-panel-preview-input="${escapeHtml(keyMeta.key)}" value="${escapeHtml(rawDisplay)}" ${isReadonly ? "readonly disabled" : ""} />
    </label>`);
  }

  if (scalarRows.length) {
    parts.push(`<div class="ws-panel-preview-fields">${scalarRows.join("")}</div>`);
  }
  if (collectionBlocks.length) {
    parts.push(`<div class="ws-panel-preview-collections">${collectionBlocks.join("")}</div>`);
  }

  return `<div class="ws-panel-preview-controls-inner ${mobile ? "is-mobile" : ""}">${parts.join("")}</div>`;
}

export function renderInteractivePanelPreviewWorkbenchHtml(viewState = {}, { mobile = false } = {}) {
  return `<section class="ws-panel-preview-workbench ${mobile ? "is-mobile" : ""}" data-ws-panel-preview-workbench>
    <div data-ws-panel-preview-header>${renderInteractivePanelPreviewHeaderHtml(viewState, { mobile })}</div>
    <div class="ws-panel-preview-stage" data-ws-panel-preview-stage></div>
    <div data-ws-panel-preview-controls>${renderInteractivePanelPreviewControlsHtml(viewState, { mobile })}</div>
  </section>`;
}

export function patchInteractivePanelPreviewDom(rootEl, viewState = {}, { mobile = false } = {}) {
  if (!rootEl || typeof rootEl.querySelector !== "function") return false;
  const headerEl = rootEl.querySelector("[data-ws-panel-preview-header]");
  const controlsEl = rootEl.querySelector("[data-ws-panel-preview-controls]");
  if (!headerEl && !controlsEl) return false;

  const doc = rootEl.ownerDocument;
  const activeEl = doc?.activeElement;
  const focusedKey = activeEl?.getAttribute?.("data-ws-panel-preview-input") || null;
  const selStart = focusedKey && typeof activeEl.selectionStart === "number" ? activeEl.selectionStart : null;
  const selEnd = focusedKey && typeof activeEl.selectionEnd === "number" ? activeEl.selectionEnd : null;

  if (headerEl) {
    headerEl.innerHTML = renderInteractivePanelPreviewHeaderHtml(viewState, { mobile });
  }
  // Never replace [data-ws-panel-preview-stage] so the live sandboxed iframe and its MutationObserver stay intact.
  if (controlsEl) {
    controlsEl.innerHTML = renderInteractivePanelPreviewControlsHtml(viewState, { mobile });
    if (focusedKey) {
      const inputs = controlsEl.querySelectorAll("[data-ws-panel-preview-input]");
      for (const input of inputs) {
        if (input.getAttribute("data-ws-panel-preview-input") === focusedKey && !input.disabled) {
          input.focus();
          if (selStart !== null && selEnd !== null && typeof input.setSelectionRange === "function") {
            input.setSelectionRange(selStart, selEnd);
          }
          break;
        }
      }
    }
  }
  return true;
}
