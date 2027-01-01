import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { hideProtocolBlocksOnly, sanitizeDisplayHtml } from '../compatibility/play-display-regex.mjs';
import { EmptyDisplayProse, readPublicDisplayProse } from '../compatibility/public-display-prose.mjs';
import { activationFile } from '../audio-scene-plugin/activation-file.mjs';
import { fields, hostError, diagnose } from '../desktop-product/batch1-02-host-support.mjs';
import { inspectCardSource } from '../desktop-product/card-inspection-model.mjs';
import { translationOptions } from './options.mjs';
import { translationSegments, applyTranslationSegments } from './segments.mjs';
import { createTranslationSettings } from './settings.mjs';
import { createTranslationProvider } from './provider.mjs';
import { createTranslationCache } from './cache.mjs';
import { createTranslationDeadline, translationAbort } from './request-deadline.mjs';
import { safeError } from '../media-plugins/provider-boundary.mjs';

const flagOf = value => {
  if (!['on', 'off'].includes(value)) throw hostError('TRANSLATION_FLAG_INVALID', 'translation 只能为 on 或 off');
  return value;
};
const issue = error => typeof error.code === 'string' && error.code.startsWith('TRANSLATION_')
  ? { code: error.code, message: error.message }
  : { code: 'TRANSLATION_FAILED', message: '翻译未完成，请检查翻译服务设置和网络连接。' };

const sourceOf = message => message.translation?.sourceText ?? message.displayText ?? message.text;
const finished = message => message.role === 'assistant' && message.streaming !== true;

// ST projects the current revision after its display rules and panel split.
// Author applications, raw fallback and an older translated view are not readers.
function displaySources(snapshot) {
  const views = new Map(), sources = new Map();
  const st = snapshot.stShellState || snapshot.archiveKind === 'st-shell';
  if (st) for (const view of snapshot.stShellState?.display ?? []) {
    views.set(view.id, views.has(view.id) ? null : view);
  }
  for (const message of snapshot.messages) {
    if (!finished(message)) continue;
    if (!st) { sources.set(message, sourceOf(message)); continue; }
    const view = views.get(message.messageId);
    const html = view?.authorPanel ? view.cleanedHtml : view?.html;
    if (typeof html !== 'string' || view.displayError || view.css?.trim()) continue;
    try {
      const safe = sanitizeDisplayHtml(html);
      sources.set(message, readPublicDisplayProse(safe));
    } catch (error) {
      // An empty page (e.g. a form) is normal. An unverified one must not
      // fall back to the original message or reuse an earlier translation.
      if (error instanceof EmptyDisplayProse) sources.set(message, '');
    }
  }
  return sources;
}

// A display lease belongs to one mounted branch (or one trial), not to a
// caller-supplied work ID. Retain only the replies in its current window.
function displayRows(pages, signal, snapshot, sources) {
  const prior = pages.get(signal), revision = Number(snapshot.revision);
  if (signal.aborted || prior?.revision > revision) return;
  const rows = new Map();
  for (const [message, source] of sources) {
    if (!source || !message.messageId) continue;
    const previous = prior?.rows.get(message.messageId);
    rows.set(message.messageId, previous && previous.source === source && previous.swipeId === message.swipeId
      ? previous : { source, swipeId: message.swipeId });
  }
  if (prior) for (const [id, row] of prior.rows) if (row !== rows.get(id)) row.controller?.abort();
  pages.set(signal, { revision, rows });
  return rows;
}

/** Validate the guest's result against this exact source; never accept replacement source text. */
function selectedProjection(projection, segments, options, kind) {
  fields(projection, ['segmentIds', 'direction', 'targetLanguage', 'view'], 'TRANSLATION_PROJECTION_INVALID');
  const eligible = options.view === 'original' || (options.scope !== 'all' && !['body', 'opening'].includes(kind))
    ? [] : segments.filter(segment => options.scope !== 'dialogue' || segment.dialogue);
  const ids = new Set(eligible.map(segment => segment.id));
  if (!Array.isArray(projection.segmentIds) || new Set(projection.segmentIds).size !== projection.segmentIds.length
    || projection.segmentIds.some(id => !ids.has(id)) || !['to-chinese', 'from-chinese'].includes(projection.direction)
    || !['original', 'bilingual', 'translated'].includes(projection.view)
    || typeof projection.targetLanguage !== 'string' || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(projection.targetLanguage)
    || projection.direction === 'to-chinese' && projection.targetLanguage !== 'zh-CN'
    || projection.direction === 'from-chinese' && /^zh(?:-|$)/i.test(projection.targetLanguage)
    || projection.direction !== options.direction || projection.view !== options.view
    || projection.targetLanguage !== (options.direction === 'to-chinese' ? 'zh-CN' : options.targetLanguage))
    throw hostError('TRANSLATION_PROJECTION_INVALID', '翻译插件返回了不属于本原文的段或无效显示选项');
  const selected = new Set(projection.segmentIds);
  return segments.filter(segment => selected.has(segment.id));
}

export function createTranslationService({ dataRoot, market, credentialReference, fetchImpl,
  translation = process.env.RPH_TRANSLATION === 'on' ? 'on' : 'off', onDiagnostic, timeoutMs = 120_000, maxResponseBytes } = {}) {
  const settings = createTranslationSettings({ dataRoot, credentialReference }), cache = createTranslationCache({ dataRoot });
  const activation = activationFile(join(dataRoot, 'translation-plugin'));
  let flag = activation.read(flagOf(translation)), closed = false, generation = 0;
  let pages = new WeakMap();
  const pending = new Set();
  const read = () => ({ translation: closed ? 'off' : flag });
  const cancel = () => { generation++; pages = new WeakMap(); for (const controller of pending) controller.abort(); };
  const unsubscribe = market?.onTranslationRevoked?.(() => {
    cancel();
    return cache.drain();
  });
  const setFlag = input => {
    fields(input, ['translation'], 'TRANSLATION_FLAG_INVALID');
    const next = flagOf(input.translation);
    if (closed) return read();
    activation.save(next);
    if (next !== flag) { flag = next; if (flag === 'off') cancel(); }
    return read();
  };
  const inactive = text => ({ status: 'disabled', originalText: text, translatedText: null, displayText: text });

  async function translateText(input, parentSignal) {
    fields(input, ['text', 'kind', 'options'], 'TRANSLATION_INPUT_INVALID');
    if (typeof input.text !== 'string' || !['body', 'opening', 'worldbook', 'basic'].includes(input.kind ?? 'body'))
      throw hostError('TRANSLATION_INPUT_INVALID', '请提供字符串原文与有效预览类型');
    const originalText = input.text;
    if (flag === 'off' || closed) return inactive(originalText);
    const mine = generation, controller = new AbortController(); pending.add(controller);
    const signal = parentSignal ? AbortSignal.any([controller.signal, parentSignal]) : controller.signal;
    const deadline = createTranslationDeadline({ timeoutMs, signal });
    let resultOptions = {};
    try {
      const configured = await deadline.wait(() => settings.load()), options = translationOptions(input.options, configured.options);
      resultOptions = { direction: options.direction, targetLanguage: options.direction === 'to-chinese' ? 'zh-CN' : options.targetLanguage,
        view: options.view };
      const segments = translationSegments(originalText);
      if (!segments.length) return { status: 'unchanged', originalText, translatedText: null, displayText: originalText, ...resultOptions, segments: [] };
      if (market?.enabled === false) throw hostError('TRANSLATION_PLUGIN_NOT_ENABLED', '本地插件功能已关闭。请先开启本地插件功能，再启用翻译插件。');
      if (!market?.projectTranslation) throw hostError('TRANSLATION_PLUGIN_NOT_ENABLED', '请先在插件市场启用翻译插件。');
      const planned = await deadline.wait(() => market.projectTranslation({ kind: input.kind ?? 'body', text: originalText, segments, options }));
      const ownError = planned.errors.find(error => error.id === 'translation');
      if (ownError) throw Object.assign(hostError('TRANSLATION_PLUGIN_FAILED', `翻译插件执行失败：${ownError.code}`), { cause: ownError });
      const projection = planned.results.find(result => result.id === 'translation')?.projection;
      if (!projection) throw hostError('TRANSLATION_PLUGIN_NOT_ENABLED', '请先在插件市场启用翻译插件。');
      const selected = selectedProjection(projection, segments, options, input.kind ?? 'body');
      if (!selected.length || projection.view === 'original') return { status: 'unchanged', originalText,
        translatedText: null, displayText: originalText, ...resultOptions, segments: [] };
      if (!configured.provider) throw hostError('TRANSLATION_NOT_CONFIGURED', '未配置翻译服务。请在翻译设置中保存服务地址；OpenAI 兼容服务还需模型和 API Key。');
      const provider = createTranslationProvider({ row: configured.provider, credentialReference, fetchImpl, timeoutMs, maxResponseBytes });
      const sourceLanguage = projection.direction === 'from-chinese' ? 'zh-CN' : options.sourceLanguage;
      const translations = new Map(), translatedSegments = [];
      for (const segment of selected) {
        deadline.signal.throwIfAborted();
        const packet = { text: segment.text, ...configured.provider, sourceLanguage, targetLanguage: projection.targetLanguage };
        const translated = await deadline.wait(() => cache.translate(packet,
          () => provider.translate({ ...packet, signal: deadline.signal }),
          { enabled: options.cacheEnabled !== false, signal: deadline.signal }));
        translations.set(segment.id, translated.text);
        translatedSegments.push({ id: segment.id, textHash: translated.textHash, cached: translated.cached });
      }
      if (mine !== generation || closed) return inactive(originalText);
      const translatedText = applyTranslationSegments(originalText, segments, translations);
      return { status: 'translated', originalText, translatedText,
        parts: selected.map(({ id, start, end }) => ({ start, end, text: translations.get(id) })),
        displayText: projection.view === 'bilingual' ? `${originalText}\n\n${translatedText}` : translatedText,
        ...resultOptions, segments: translatedSegments };
    } catch (error) {
      if (mine !== generation || closed) return inactive(originalText);
      const safe = parentSignal?.aborted ? translationAbort(parentSignal, timeoutMs) : safeError(error);
      diagnose(onDiagnostic, safe);
      return { status: 'error', originalText, translatedText: null, displayText: originalText, ...resultOptions, error: issue(safe) };
    } finally { deadline.close(); pending.delete(controller); }
  }

  function originalSnapshot(snapshot) {
    if (!snapshot.messages.some(message => message.translation?.sourceText !== undefined)) return snapshot;
    return { ...snapshot, messages: snapshot.messages.map(message => {
      if (message.translation?.sourceText === undefined) return message;
      const { translation, displayText: _translated, ...original } = message;
      return translation.sourceHadDisplayText && !snapshot.stShellState ? { ...original, displayText: translation.sourceText } : original;
    }) };
  }

  async function automatic(input, row, deadline) {
    if (!row) return translateText(input, deadline.signal);
    if (row.result) return row.result;
    if (row.pending) return row.pending;
    row.controller = new AbortController();
    row.pending = translateText(input, AbortSignal.any([deadline.signal, row.controller.signal]));
    try {
      const result = await row.pending;
      // Enabling a missing plugin should make the next read work. An upstream
      // error, however, is not permission to send again on every refresh.
      if (!['TRANSLATION_PLUGIN_NOT_ENABLED', 'TRANSLATION_PLUGIN_PAUSED'].includes(result.error?.code)) row.result = result;
      return result;
    } finally {
      delete row.pending;
      delete row.controller;
    }
  }

  async function project(snapshot, signal) {
    if (!Array.isArray(snapshot?.messages)) return snapshot;
    snapshot = originalSnapshot(snapshot);
    if (flag === 'off' || closed) return snapshot;
    const mine = generation;
    const sources = displaySources(snapshot);
    const rows = signal && displayRows(pages, signal, snapshot, sources);
    if (signal && !rows) return snapshot;
    const deadline = createTranslationDeadline({ timeoutMs, signal });
    try {
      const messages = [];
      for (const message of snapshot.messages) {
        if (!finished(message)) { messages.push(message); continue; }
        const source = sources.get(message);
        if (source === undefined) {
          messages.push({ ...message, translation: { status: 'error', sourceText: message.text, sourceHadDisplayText: false,
            error: { code: 'TRANSLATION_DISPLAY_UNVERIFIED', message: '无法确认本楼可见正文，已保留原文，未请求翻译。' } } });
          continue;
        }
        if (!source) { messages.push(message); continue; }
        const row = rows?.get(message.messageId);
        const current = () => mine === generation && !signal?.aborted && (!rows || pages.get(signal).rows.get(message.messageId) === row);
        if (!current()) return snapshot;
        const result = await automatic({ text: source, kind: message.messageId === 'opening' ? 'opening' : 'body' }, row, deadline);
        if (!current()) return snapshot;
        // Keep existing offsets for an unchanged prose prefix followed solely
        // by a state envelope. Neither the planner nor provider needs the tail.
        const tail = snapshot.stShellState && message.text.length > source.length && message.text.startsWith(source)
          && hideProtocolBlocksOnly(message.text) === source ? message.text.slice(source.length) : '';
        const sourceText = source + tail;
        const sourceHadDisplayText = message.displayText !== undefined || sourceText !== message.text;
        const displayText = tail && result.view === 'bilingual' && result.parts
          ? sourceText + '\n\n' + result.translatedText + tail : result.displayText + tail;
        const translation = { status: result.status, ...(result.error ? { error: result.error } : {}),
          sourceText, sourceHadDisplayText,
          ...(result.parts && { parts: result.parts }),
          ...(result.targetLanguage ? { targetLanguage: result.targetLanguage, view: result.view } : {}) };
        messages.push({ ...message, displayText, translation });
      }
      return { ...snapshot, messages };
    } finally { deadline.close(); }
  }

  async function projectPreview(preview) {
    if (flag === 'off' || closed || !['opening', 'worldbook'].includes(preview?.kind)) return preview;
    const mine = generation;
    const deadline = createTranslationDeadline({ timeoutMs });
    const metadata = result => ({ status: result.status, ...(result.error ? { error: result.error } : {}),
      ...(result.targetLanguage ? { direction: result.direction, targetLanguage: result.targetLanguage, view: result.view } : {}) });
    try {
      if (preview.kind === 'opening') {
        const result = await translateText({ text: preview.text, kind: 'opening' }, deadline.signal);
        if (mine !== generation) return preview;
        return { ...preview, displayText: result.displayText, translation: metadata(result),
          diagnostics: [...(preview.diagnostics ?? []), ...(result.error ? [result.error] : [])] };
      }
      const entries = [], diagnostics = [...(preview.diagnostics ?? [])];
      for (const entry of preview.entries ?? []) {
        const content = await translateText({ text: entry.content, kind: 'worldbook' }, deadline.signal);
        if (mine !== generation) return preview;
        const title = typeof entry.title === 'string' ? await translateText({ text: entry.title, kind: 'worldbook' }, deadline.signal) : null;
        if (mine !== generation) return preview;
        entries.push({ ...entry, displayContent: content.displayText, ...(title ? { displayTitle: title.displayText } : {}),
          translation: metadata(content) });
        for (const result of [content, title]) if (result?.error) diagnostics.push(result.error);
      }
      return { ...preview, entries, diagnostics };
    } finally { deadline.close(); }
  }

  async function translateCardPreview(input) {
    fields(input, ['card', 'options'], 'TRANSLATION_INPUT_INVALID');
    if (!input.card || typeof input.card !== 'object' || Array.isArray(input.card))
      throw hostError('TRANSLATION_INPUT_INVALID', '请重新打开完整角色卡后再翻译。');
    const mine = generation, model = inspectCardSource(input.card), fieldsToRead = new Map();
    const add = (block, kind) => {
      if (typeof block.value === 'string' && block.value.trim() && !fieldsToRead.has(block.path)) fieldsToRead.set(block.path, { path: block.path, kind, text: block.value });
    };
    for (const block of model.groups.basic) for (const child of block.children) add(child, 'basic');
    for (const block of model.groups.character) for (const child of block.children) add(child, child.path.endsWith('.first_mes') ? 'opening' : 'basic');
    for (const block of model.groups.opening) add(block, 'opening');
    for (const block of model.groups.worldbook) for (const child of block.children)
      if (['content', 'comment', 'name', 'title'].includes(child.label)) add(child, 'worldbook');
    const deadline = createTranslationDeadline({ timeoutMs });
    try {
      const previews = [];
      for (const field of fieldsToRead.values()) {
        const result = await translateText({ text: field.text, kind: field.kind, options: input.options }, deadline.signal);
        if (mine !== generation) {
          const fields = Array.from(fieldsToRead.values(), item => ({ path:item.path, kind:item.kind, ...inactive(item.text) }));
          return { schema: 'card-translation-preview@1', readOnly: true, fields, diagnostics: model.diagnostics };
        }
        previews.push({ path: field.path, kind: field.kind, ...result });
      }
      return { schema: 'card-translation-preview@1', readOnly: true, fields: previews, diagnostics: model.diagnostics };
    } finally { deadline.close(); }
  }

  async function configure(save, input, credentialChanged = false) {
    const before = await settings.load();
    const next = await save(input);
    if (credentialChanged || !isDeepStrictEqual(before, await settings.load())) cancel();
    return { ...read(), ...next, cacheStats: await cache.stats() };
  }

  return Object.freeze({ read, setFlag, translateText: (input, { signal } = {}) => translateText(input, signal), project, projectPreview, translateCardPreview,
    async readSettings(input = {}) { fields(input, [], 'TRANSLATION_CONFIG_INVALID'); return { ...read(), ...await settings.read(), cacheStats: await cache.stats() }; },
    saveProvider(input) { return configure(settings.saveProvider, input, input?.key !== undefined); },
    saveOptions(input) { return configure(settings.saveOptions, input); },
    clearKey(input) { return configure(settings.clearKey, input, true); },
    async clearCache(input = {}) {
      fields(input, [], 'TRANSLATION_CONFIG_INVALID');
      cancel();
      await cache.drain();
      const cleared = await cache.clear();
      return { ...read(), ...cleared, cacheStats: { count: 0 } };
    },
    close() { closed = true; unsubscribe?.(); cancel(); },
  });
}
