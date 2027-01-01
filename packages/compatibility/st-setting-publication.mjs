import { createPublicationGuard } from '../publication-guard/index.mjs';
import { narrativeSentences } from '../publication-guard/sentences.mjs';
import { settingEnabled, updateProvisionalEntities } from '../publication-guard/setting.mjs';
import { applyStRegex } from './st-shell-semantics.mjs';
import { workshopRegexRules } from './st-compat/regex/index.mjs';
import { messageVariableMacros } from './st-compat/message-variable-macros.mjs';
import { stClockMacros } from './st-compat/macros.mjs';

/** Only a new ST branch changes the owner of already published discoveries.
 * The cut (including a selected swipe) is authoritative, not the parent's head. */
export function forkStSetting(snapshot, saved, target) {
  const source = saved.scope, origin = snapshot.forkOrigin;
  const { records } = saved.nativeSave, head = records[0].chat_metadata.rph_st_shell;
  const cycle = head.cycle ?? 1;
  if (source.runtimeId !== 'sillytavern' || source.sessionId === target.sessionId ||
      source.branchId !== source.sessionId || target.branchId !== target.sessionId ||
      ['workspaceId', 'runtimeId', 'workId'].some(key => source[key] !== target[key]) ||
      origin?.sourceSessionId !== source.sessionId || origin.messageId !== snapshot.messages.at(-1)?.id ||
      String(origin.revision) !== String(head.revision) || snapshot.revision !== head.revision ||
      (snapshot.cycle ?? 1) !== cycle) return snapshot;

  const assistants = new Set(), dimensions = Object.keys(source);
  function rebind(point) {
    if (!Array.isArray(point?.provisionalEntities) || (point.cycle ?? 1) !== cycle) return point;
    return { ...point, provisionalEntities: point.provisionalEntities.map(row =>
      row.status === 'provisional' && row.origin === 'improvised' && row.cycle === cycle &&
      assistants.has(row.sourceMessageId) && dimensions.every(key => row.scope?.[key] === source[key])
        ? { ...row, scope: { ...target } } : row) };
  }
  const messages = snapshot.messages.map((message, index) => {
    const next = { ...message }, record = records[index + 1];
    if (message.settlementCheckpoint) next.settlementCheckpoint = rebind(message.settlementCheckpoint);
    // Advance the source frontier only after the pre-turn checkpoint.
    if (message.role === 'assistant' && record?.extra?.world_runtime_message_id === message.id &&
        (record.extra.role ?? (record.is_user ? 'user' : record.is_system ? 'system' : 'assistant')) === 'assistant')
      assistants.add(message.id);
    if (message.historyCheckpoint) next.historyCheckpoint = rebind(message.historyCheckpoint);
    if (Array.isArray(message.swipe_info)) next.swipe_info = message.swipe_info.map((slot, index) => {
      const point = slot?.extra?.historyCheckpoint;
      return point && index < message.swipes?.length
        ? { ...slot, extra: { ...slot.extra, historyCheckpoint: rebind(point) } } : slot;
    });
    return next;
  });
  return { ...rebind(snapshot), messages };
}

/** 标签和控制块独立保留；正文范围可直接回写，不对 HTML 做全局替换。 */
function textRanges(text, dialect) {
  const tokens = /<UpdateVariable\b[^>]*>[\s\S]*?<\/UpdateVariable\s*>|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->|<\/?[A-Za-z][^>]*>/gi;
  const protectedRanges = [...text.matchAll(tokens)].map(match => ({ start: match.index, end: match.index + match[0].length }));
  if (dialect) {
    let at = text.indexOf(dialect.marker);
    while (at >= 0) {
      const end = text.indexOf(dialect.endMarker, at + dialect.marker.length);
      if (end < 0) throw new Error('SETTING_PROTOCOL_RANGE：变量控制块未结束');
      protectedRanges.push({ start: at, end: end + dialect.endMarker.length });
      at = text.indexOf(dialect.marker, end + dialect.endMarker.length);
    }
  }
  const ranges = []; let cursor = 0;
  for (const row of protectedRanges.sort((a, b) => a.start - b.start)) {
    if (row.start > cursor) ranges.push({ start: cursor, end: row.start, text: text.slice(cursor, row.start) });
    cursor = Math.max(cursor, row.end);
  }
  if (cursor < text.length) ranges.push({ start: cursor, end: text.length, text: text.slice(cursor) });
  return ranges;
}
const compact = text => text.replace(/\s/gu, '');

function textView(raw, dialect) {
  let text = '', cursor = 0; const mappings = [];
  for (const range of textRanges(raw, dialect)) {
    const gap = raw.slice(cursor, range.start);
    if (/<\/?(?:br|p|div|section|details|summary|plot|\w+_status|UpdateVariable)\b/iu.test(gap) ||
      dialect && gap.includes(dialect.marker)) text += '\n';
    mappings.push({ start: range.start, end: range.end, viewStart: text.length, viewEnd: text.length + range.text.length });
    text += range.text; cursor = range.end;
  }
  return { text, mappings };
}

function checkMappedText(compiled, raw, { dialect, visible, input } = {}) {
  const view = textView(raw, dialect);
  const sentences = narrativeSentences(view.text).filter(row => visible === undefined || compact(visible).includes(compact(row.text)));
  const spansFor = sentence => view.mappings.filter(row => row.viewStart < sentence.end && row.viewEnd > sentence.start).map(row => ({
    start: row.start + Math.max(0, sentence.start - row.viewStart), end: row.start + Math.min(row.viewEnd - row.viewStart, sentence.end - row.viewStart),
  }));
  const surfaces = sentences.map((sentence, index) => ({ id: `st:${index}`, actorId: 'player', text: sentence.text, sourceRanges: spansFor(sentence) }));
  const checked = createPublicationGuard({ pack: compiled, allowEmpty: true }).run({ draft: { surfaces },
    authority: { settingSources: compiled.settingSources, input } });
  const edits = surfaces.flatMap((surface, index) => {
    const replacement = checked.draft.surfaces[index].text;
    if (replacement === surface.text) return [];
    return surface.sourceRanges.map((range, index) => ({ ...range, text: index ? '' : replacement }));
  }).sort((a, b) => a.start - b.start);
  let final = '', cursor = 0;
  for (const edit of edits) { final += raw.slice(cursor, edit.start) + edit.text; cursor = edit.end; }
  return { text: final + raw.slice(cursor), audit: checked.audit };
}

/** 状态宏被手动更新后，重新核对显示文本；不改变量或作者模板结构。 */
export function guardStDisplayText(compiled, text) {
  if (!settingEnabled(compiled)) return { text, audit: [] };
  return checkMappedText(compiled, text);
}

export function guardStSetting({ onRuleError, compiled, snapshot, scope, input, text, data, now, macros, requestId,
  rules = compiled.rules, cacheable = true, joinContinuation, regeneratedMessageId }) {
  if (!settingEnabled(compiled)) return { text };
  const audit = [];
  const workshopRules = workshopRegexRules(compiled);
  const failed = error => audit.push({ type: 'publication_guard.failed_open', check: 'setting', stage: 'st_projection', message: error.message });
  try {
    const displayMacros = Object.assign(stClockMacros(now), macros, messageVariableMacros(rules, data));
    // Match as the player reads it, but map edits only into the new segment.
    const projection = raw => applyStRegex(joinContinuation ? joinContinuation(raw) : raw, rules, {
      onRuleError, channel: 'display', isUser: false, depth: 0, workshopRules, macros: displayMacros });
    const visible = textView(projection(text).text).text;
    const original = checkMappedText(compiled, text, { dialect: compiled.dialect, visible, input });
    audit.push(...original.audit);
    const finalText = original.text, projected = projection(finalText), displayed = checkMappedText(compiled, projected.text, { input });
    audit.push(...displayed.audit); const displayText = displayed.text;
    if (displayText !== projected.text) audit.push({ type: 'publication_guard.coverage_gap', check: 'setting',
      stage: 'display_source_mapping', message: '显示正则新增文本已压制；不能准确映回原控制块，原变量保持。' });
    const replay = typeof requestId === 'string' && snapshot.settingRequestIds?.includes(requestId);
    const turn = snapshot.messages.filter(row => row.role === 'user').length + (joinContinuation ? 0 : 1);
    function register(published, sourceMessageId, continuedFrom) {
      const provisionalEntities = replay ? structuredClone(snapshot.provisionalEntities ?? []) : updateProvisionalEntities({
        previous: snapshot.provisionalEntities, text: published, input, sources: compiled.settingSources,
        scope, cycle: snapshot.cycle ?? 1, turn, sourceMessageId, continuedFrom,
      });
      return { provisionalEntities, ...(typeof requestId === 'string' ? {
        settingRequestIds: [...new Set([...(snapshot.settingRequestIds ?? []), requestId])],
      } : {}) };
    }
    if (joinContinuation) {
      // The owner already compares these two live views before accepting a
      // continuation. Do not render the author's templates again for discovery.
      return { text: finalText, audit, finishContinuation(before, after, messageId) {
        try { return register(after, messageId, before); }
        catch (error) { failed(error); return {}; }
      } };
    }
    return { text: finalText, audit, ...register(textView(displayText).text, regeneratedMessageId ?? `assistant-${snapshot.revision + 1}`),
      publicationDisplay: { text: displayText, depth: 0, appliedRuleIds: projected.appliedRuleIds,
        ...(!cacheable && { cacheable: false }) } };
  } catch (error) {
    failed(error);
    return { text, audit };
  }
}
