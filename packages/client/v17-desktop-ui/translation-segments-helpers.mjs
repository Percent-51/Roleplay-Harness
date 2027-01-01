// Pure shared helpers for UI148/149/151 translation segment consumption (contract: 9f3c4ad).
// Shared between v17 desktop and v27 mobile UIs.
// Consumes ONLY validated `parts: [{ start, end, text }]` (UTF-16 half-open offsets into sourceText/originalText).
// Never passes raw HTML, protocols, or bilingual displayText back to external translation services.
import { sanitizeDisplayHtml } from '../../compatibility/play-display-regex.mjs';
import { EmptyDisplayProse, readPublicDisplayProse } from '../../compatibility/public-display-prose.mjs';

export function buildTranslationBindingKey({
  cardId = '',
  sessionId = '',
  branchId = '',
  messageId = '',
  swipeId = '',
  versionIdx = '',
  sourceText = '',
  targetLanguage = ''
} = {}) {
  return JSON.stringify([
    String(cardId),
    String(sessionId),
    String(branchId),
    String(messageId),
    String(swipeId ?? ''),
    String(versionIdx ?? ''),
    String(sourceText),
    String(targetLanguage || '')
  ]);
}

export function isValidTranslationParts(parts, sourceText) {
  if (!Array.isArray(parts) || parts.length === 0 || typeof sourceText !== 'string') return false;
  let prevEnd = 0;
  for (const part of parts) {
    if (!part || typeof part !== 'object') return false;
    const { start, end, text } = part;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return false;
    if (start < prevEnd || end < start || end > sourceText.length) return false;
    if (typeof text !== 'string') return false;
    prevEnd = end;
  }
  return true;
}

/**
 * Extract displayable plain-text translation from an automatic message `row.translation`.
 * Returns null if no valid segment translation is available (never falls back to whole displayText/sourceText).
 */
export function extractAutoTranslationView(row) {
  const tr = row?.translation;
  if (!tr || typeof tr !== 'object' || tr.status !== 'translated') return null;
  const sourceText = typeof tr.sourceText === 'string' ? tr.sourceText : '';
  const targetLanguage = typeof tr.targetLanguage === 'string' ? tr.targetLanguage : '';
  const view = tr.view === 'bilingual' ? 'bilingual' : 'translated';
  if (!isValidTranslationParts(tr.parts, sourceText)) return null;
  return {
    status: 'translated',
    sourceText,
    targetLanguage,
    view,
    parts: tr.parts.map(p => ({ start: p.start, end: p.end, text: p.text })),
    joinedText: tr.parts.map(p => p.text).filter(t => t.trim().length > 0).join('\n\n')
  };
}

/**
 * Extract validated segment parts from a manual `api.translation.translateText` receipt.
 */
export function extractManualTranslationResult(receipt) {
  if (!receipt || typeof receipt !== 'object') return { ok: false, error: '未收到翻译回执' };
  if (receipt.status === 'failed' || receipt.status === 'unconfigured' || receipt.status === 'disabled') {
    return { ok: false, status: receipt.status, error: receipt.error?.message || '翻译未完成，请检查翻译插件配置' };
  }
  if (receipt.status !== 'translated') {
    return { ok: false, status: receipt.status || 'unknown', error: receipt.error?.message || '未返回有效译文' };
  }
  const originalText = typeof receipt.originalText === 'string' ? receipt.originalText : '';
  if (isValidTranslationParts(receipt.parts, originalText)) {
    return {
      ok: true,
      status: 'translated',
      sourceText: originalText,
      targetLanguage: typeof receipt.targetLanguage === 'string' ? receipt.targetLanguage : '',
      parts: receipt.parts.map(p => ({ start: p.start, end: p.end, text: p.text })),
      joinedText: receipt.parts.map(p => p.text).filter(t => t.trim().length > 0).join('\n\n')
    };
  }
  if (typeof receipt.translatedText === 'string' && receipt.translatedText.trim()) {
    return {
      ok: true,
      status: 'translated',
      sourceText: originalText,
      targetLanguage: typeof receipt.targetLanguage === 'string' ? receipt.targetLanguage : '',
      parts: null,
      joinedText: receipt.translatedText
    };
  }
  return { ok: false, status: 'empty', error: receipt.error?.message || '未返回可用译文分段' };
}

/**
 * Apply validated plain-text translation parts onto a visible source text string.
 * In 'translated' mode, replaces each matched slice with its translated plain text.
 * In 'bilingual' mode, keeps the original slice followed by a newline and the translated text.
 */
export function applyTranslationPartsToText(sourceText, parts, view = 'translated') {
  if (typeof sourceText !== 'string' || !isValidTranslationParts(parts, sourceText)) return sourceText;
  let out = '';
  let cursor = 0;
  for (const part of parts) {
    out += sourceText.slice(cursor, part.start);
    if (view === 'bilingual') {
      const origSlice = sourceText.slice(part.start, part.end);
      out += part.text && part.text !== origSlice ? `${origSlice}\n${part.text}` : origSlice;
    } else {
      out += part.text;
    }
    cursor = part.end;
  }
  out += sourceText.slice(cursor);
  return out;
}

/**
 * Normalize translation language identifiers for target matching (UI148/149).
 */
export function normalizeTranslationLang(lang) {
  const s = String(lang || '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'zh' || s.startsWith('zh-') || s === '简体中文' || s === '中文' || s === 'chinese') return 'zh';
  if (s === 'en' || s.startsWith('en-') || s === 'english') return 'en';
  return s;
}

/**
 * Check whether an automatic segment translation matches the currently requested target language.
 * If either side is unspecified, returns true so legacy/default responses still reuse cleanly.
 */
export function doesAutoTranslationMatchTarget(autoView, targetLang) {
  const a = normalizeTranslationLang(autoView?.targetLanguage);
  const b = normalizeTranslationLang(targetLang);
  if (!a || !b) return true;
  return a === b;
}

/**
 * Resolve effective target language from translation direction + fallback targetLanguage.
 * Prevents stale fallback `targetLanguage: 'en'` from breaking `to-chinese` reuse.
 */
export function resolveEffectiveTranslationTargetLang(options) {
  const dir = String(options?.direction || '').trim().toLowerCase();
  const target = String(options?.targetLanguage || '').trim();
  if (dir === 'from-chinese' || dir === 'to-english') {
    return target || 'en';
  }
  if (normalizeTranslationLang(target) === 'zh') return target;
  return 'zh-CN';
}

/**
 * Extract only visible, translatable prose from a message text or HTML fragment.
 * Strips hidden protocol blocks (UpdateVariable, JSONPatch, Analysis, status, ui, think, etc.),
 * author scripts/styles/templates, fenced code blocks, card macros/EJS, and custom delimiter blocks
 * per docs/translation-plugin-20261202.md.
 */
export function extractVisibleTextForTranslation(raw) {
  let cleaned = String(raw || '');
  if (!cleaned) return '';
  const blockNames = 'status|UpdateVariable|Update|Update_Analysis|Analysis|JSONPatch|JSON_Patch|initvar|StatusPlaceHolderImpl|ui|think|thinking|thought|reasoning|scratchpad|cot';
  const rawBlockRe = new RegExp(`<(${blockNames})\\b[^>]*>[\\s\\S]*?(?:<\\/\\1\\s*>|$)`, 'gi');
  const escBlockRe = new RegExp(`&lt;(${blockNames})\\b[^&]*?&gt;[\\s\\S]*?(?:&lt;\\/\\1\\s*&gt;|$)`, 'gi');
  cleaned = cleaned
    .replace(/<style\b[^>]*>[\s\S]*?(?:<\/style\s*>|$)/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)/gi, ' ')
    .replace(/<template\b[^>]*>[\s\S]*?(?:<\/template\s*>|$)/gi, ' ')
    .replace(/<details\b[^>]*>[\s\S]*?(?:变量更新|UpdateVariable|JSONPatch)[\s\S]*?(?:<\/details\s*>|$)/gi, ' ')
    .replace(rawBlockRe, ' ')
    .replace(escBlockRe, ' ')
    .replace(/```[^\n]*\n[\s\S]*?(?:```|$)/g, ' ')
    .replace(/~~~[^\n]*\n[\s\S]*?(?:~~~|$)/g, ' ')
    .replace(/<<<([A-Za-z][\w:-]*)>>>[\s\S]*?(?:<<<(?:END_|\/)\1>>>|$)/g, ' ')
    .replace(/\{\{[\s\S]*?\}\}|<%[\s\S]*?%>/g, ' ')
    .replace(/<\/?gametxt\b[^>]*>/gi, '')
    .replace(/&lt;\/?gametxt\b[^&]*?&gt;/gi, '')
    .replace(/👾\s*变量更新[^\n]*/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cleaned;
}

/**
 * Determine whether an HTML snippet contains ONLY plain readable prose (or basic Markdown
 * block/inline tags) with NO scripts, styles, tables, forms, media elements, or attributes.
 */
export function isPlainProseStHtml(rawHtml) {
  const html = typeof rawHtml === 'string' ? rawHtml.trim() : '';
  if (!html) return false;
  if (/<!doctype\b|<html\b|<head\b|<body\b|<style\b|<script\b|<iframe\b|<table\b|<form\b|<button\b|<input\b|<select\b|<textarea\b|<details\b|<img\b|<video\b|<audio\b|<canvas\b|<svg\b/i.test(html)) {
    return false;
  }
  const tagRe = /<\/?([a-z][a-z0-9-]*)\b([^>]*)>/gi;
  const allowedTags = new Set([
    'p', 'br', 'em', 'strong', 'b', 'i', 'u', 's', 'del', 'blockquote',
    'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'code', 'pre'
  ]);
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    const tag = match[1].toLowerCase();
    const attrs = String(match[2] || '').trim();
    if (!allowedTags.has(tag)) return false;
    if (attrs && attrs !== '/') return false;
  }
  return true;
}

/**
 * Determine whether an HTML snippet contains declarative static document/style/control markup
 * that must bypass Showdown markdown rewriting when mounted in a static HTML frame.
 */
export function isRawStaticHtmlDocumentOrControls(rawHtml) {
  const html = typeof rawHtml === 'string' ? rawHtml.trim() : '';
  if (!html) return false;
  return /<!doctype\b|<html\b|<head\b|<body\b|<style\b|<form\b|<input\b|<select\b|<textarea\b|<button\b|<label\b|<details\b|\bdata-display-/i.test(html);
}

/**
 * Determine whether an ST `stShellState.display` projection contains ONLY plain readable prose
 * (or basic Markdown block/inline tags) with NO author panel, scripts, styles, tables, forms,
 * media elements, attributes, or display errors.
 * Used by UI222 so `translated`-only mode replaces pure prose cleanly without hiding real author UIs.
 */
export function isPlainProseStDisplay(display) {
  if (!display || typeof display !== 'object') return false;
  if (display.authorPanel || display.displayError) return false;
  return isPlainProseStHtml(display.html);
}

/**
 * Resolve clean translated prose text from validated `parts` while stripping hidden protocol blocks
 * (such as `<UpdateVariable><JSONPatch>...</JSONPatch></UpdateVariable>`).
 */
export function resolveTranslatedPlainProse(sourceText, parts, view = 'translated') {
  if (typeof sourceText !== 'string' || !isValidTranslationParts(parts, sourceText)) return '';
  const replaced = applyTranslationPartsToText(sourceText, parts, view);
  return extractVisibleTextForTranslation(replaced);
}

/**
 * Whether a plain-prose ST display can be safely replaced in-place by single-view translated prose.
 * Returns false whenever `<code>` or `<pre>` is present, because code snippets are excluded from
 * translation and would otherwise disappear in `translated`-only view (C1 UI240).
 */
export function canReplaceStPlainWithTranslation(display) {
  if (!isPlainProseStDisplay(display)) return false;
  return !/<(?:code|pre)\b/i.test(String(display?.html || ''));
}

/**
 * Sanitize plain-prose ST display HTML for direct original-view rendering,
 * preserving inline `<code>` / `<pre>` and safe formatting tags (never stripped by translation scrubbers).
 */
export function sanitizeStPlainDisplayHtml(stDisp) {
  if (!isPlainProseStDisplay(stDisp)) return '';
  const html = typeof stDisp?.html === 'string' ? stDisp.html : '';
  if (!html) return '';
  try {
    const safe = sanitizeDisplayHtml(html);
    return typeof safe?.html === 'string' ? safe.html : '';
  } catch {
    return '';
  }
}

/**
 * Extract ST manual-translation visible prose using the exact same sanitizer & prose reader
 * as `packages/translation-plugin/service.mjs` (`displaySources`).
 * Never falls back to raw message text when display is missing, failed, styled, or empty.
 */
export function extractStManualTranslationSource(stDisp) {
  const html = stDisp?.authorPanel ? stDisp.cleanedHtml : stDisp?.html;
  if (!stDisp || typeof html !== 'string' || stDisp.displayError || stDisp.css?.trim()) {
    return { status: 'unverified', text: '' };
  }
  try {
    const safe = sanitizeDisplayHtml(html);
    return { status: 'ok', text: readPublicDisplayProse(safe) };
  } catch (err) {
    if (err instanceof EmptyDisplayProse) return { status: 'empty', text: '' };
    return { status: 'unverified', text: '' };
  }
}

/**
 * Check whether an async manual translation response is still valid for the active view/floor/revision.
 */
export function isTranslationResponseStillValid(captured, live) {
  if (!captured || !live) return false;
  return !live.disposed
    && live.pluginEnabled !== false
    && live.viewEpoch === captured.viewEpoch
    && live.bindingKey === captured.bindingKey
    && live.cardId === captured.cardId
    && live.sessionId === captured.sessionId
    && live.branchId === captured.branchId
    && live.messageId === captured.messageId
    && String(live.swipeId ?? '') === String(captured.swipeId ?? '')
    && String(live.versionIdx ?? '') === String(captured.versionIdx ?? '');
}
