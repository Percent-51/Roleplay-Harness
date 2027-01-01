import { failure } from './protocol.mjs';
import { writerLore } from './writer-isolation.mjs';
import { measureTargetLength, targetLengthLabel } from './target-length.mjs';
import { BUILTIN_WRITING_PRESETS } from '../writing-presets/specification.mjs';

const STYLE_SUMMARY = BUILTIN_WRITING_PRESETS.find(row => row.id === 'immersive-prose').specification.guide;

export function numericTargetParagraphs(target, paragraphLength) {
  const selectedBound = target.max === undefined ? 'min' : 'max';
  const selectedLength = target[selectedBound];
  if (paragraphLength?.max !== undefined) {
    const max = Math.max(paragraphLength.min ?? 1, Math.min(150, paragraphLength.max));
    const typical = Math.max(1, paragraphLength.min ?? 1, Math.floor(max * .9));
    const min = Math.max(1, paragraphLength.min ?? Math.floor(max * .8));
    const lower = Math.max(1, Math.ceil(selectedLength / max));
    const upper = Math.max(lower, Math.ceil(selectedLength / typical));
    return { originalBounds: { ...target }, selectedBound, selectedLength,
      charactersPerParagraph: { min, max, typical }, authorParagraphLength: { ...paragraphLength },
      formula: 'ceil(selectedLength / max)–ceil(selectedLength / typical)',
      paragraphs: { min: lower, max: upper }, typicalParagraphs: upper,
      estimatedLength: { min: lower * min, max: upper * max } };
  }
  const count = Math.max(1, Math.round(selectedLength / 150));
  return { originalBounds: { ...target }, selectedBound, selectedLength, charactersPerParagraph: { min: 130, max: 160, typical: 150 },
    formula: 'max(1, round(selectedLength / 150))', paragraphs: { min: count, max: count },
    estimatedLength: { min: count * 130, max: count * 160 } };
}

const NUMBER = String.raw`\d+(?:\.\d+)?`;
const LOWER = String.raw`(?:≥|>=|不少于|不得少于|不低于|不得低于|至少|不短于|下限\s*[:：]?)`;
const UPPER = String.raw`(?:≤|<=|不超过|不得超过|最多|至多|上限\s*[:：]?)`;
const EXPR = String.raw`(?:(?:${LOWER}|${UPPER})\s*${NUMBER}|${NUMBER}\s*(?:–|—|-|~|～|到|至)\s*${NUMBER}|${NUMBER})`;
const numeric = (value, ratio) => ratio ? Number(value) / 100 : Number(value);
function bounds(expression, suffix, ratio = false, context = expression) {
  const values = expression.match(/\d+(?:\.\d+)?/gu)?.map(value => numeric(value, ratio)) ?? [];
  const comparisons = [...context.matchAll(new RegExp(`${LOWER}|${UPPER}`, 'gu'))];
  const comparison = comparisons.at(-1)?.[0] ?? '';
  const min = new RegExp(LOWER, 'u').test(comparison) || /以上/u.test(suffix);
  const max = new RegExp(UPPER, 'u').test(comparison) || /以内|以下/u.test(suffix);
  const result = values.length === 2 ? { min: values[0], max: values[1] } : min ? { min: values[0] } : max ? { max: values[0] } : { min: values[0], max: values[0] };
  if (Object.values(result).some(value => !Number.isFinite(value) || (ratio ? value < 0 || value > 1 : !Number.isSafeInteger(value) || value < 1)) || result.min > result.max) return null;
  return result;
}

export function resolveWorldbookNumericTargets(pack, hostValue) {
  const value = hostValue === undefined ? pack?.worldbookNumericTargets : hostValue;
  if (value === undefined) return false;
  if (typeof value !== 'boolean') throw failure('WORLDBOOK_NUMERIC_TARGETS_INVALID', '常驻数字抽取开关需要布尔值');
  return value;
}

/** Only writer-visible, enabled constant sources; injectedIds is the selector's actual result. */
export function extractWorldbookNumericTargets(pack, { injectedIds } = {}) {
  const publicIds = new Set(writerLore(pack).map(row => row.id));
  const rows = pack.stCompatibility?.worldbook.entries ?? pack.worldbook;
  const candidates = [];
  for (const [entryIndex, row] of rows.entries()) {
    if (!publicIds.has(row.id) || row.constant !== true || row.enabled === false || row.disabled || row.disable ||
      injectedIds && !injectedIds.has(row.id)) continue;
    const original = row.content ?? row.text;
    if (typeof original !== 'string') continue;
    const text = original.replace(/\*\*|__|`/gu, '').replace(/\\n/gu, '\n');
    const title = row.comment ?? row.title ?? '', position = row.extensions?.position ?? row.position ?? null;
    const priority = /最高硬约束/u.test(title) ? 2 : ['after_char', 'after', 1].includes(position) ? 1 : 0;
    const patterns = [
      ['targetLength', new RegExp(String.raw`(?:正文(?:总字数|字数|长度|篇幅|主体|叙事|部分|纯叙事篇幅)?|每轮(?:AI)?回复(?:正文(?:部分|叙事)?)?(?:字数|长度|篇幅)?|单轮(?:正文)?|一轮|总篇幅|篇幅|字数)(?:[\t ]|[：:，,（）()|]|[\p{Script=Han}]){0,18}?(${EXPR})\s*(?:字(?:符)?)(\s*(?:以上|以下|以内))?`, 'gu')],
      ['targetLength', new RegExp(String.raw`输出\s*(${EXPR})\s*字(\s*(?:以上|以下|以内))?\s*正文`, 'gu')],
      ['paragraphLength', new RegExp(String.raw`(?:每段|单段|每个自然段)[^\n；;。]{0,35}?(${EXPR})\s*字(\s*(?:以上|以下|以内))?`, 'gu')],
      ['paragraphs', new RegExp(String.raw`(?:正文|主体|自然段|分段|段落)(?:\s|[：:，,]){0,8}(${EXPR})\s*(?:个自然段|个段落|段)(\s*(?:以上|以下|以内))?`, 'gu')],
      ['dialogueRatio', new RegExp(String.raw`(?:角色对话|人物对话|对话)(?:字数)?(?:占比|比例|字数占比|约)[^\n；;。%％]{0,48}?(${EXPR})\s*[%％](\s*(?:以上|以下|以内))?`, 'gu')],
    ];
    const paragraphSpans = [];
    for (const [metric, pattern] of patterns.filter(([metric]) => metric === 'paragraphLength')) for (const match of text.matchAll(pattern)) paragraphSpans.push([match.index, match.index + match[0].length]);
    for (const [metric, pattern] of patterns) for (const match of text.matchAll(pattern)) {
      if (metric === 'targetLength' && paragraphSpans.some(([start, end]) => match.index >= start && match.index < end)) continue;
      if (metric === 'targetLength' && /每段|单段|最长.{0,4}段|一段|有没有|是否|够\s*\d|正文用|正文仍|正文不出现/u.test(match[0])) continue;
      const value = bounds(match[1], match[2] ?? '', metric === 'dialogueRatio', match[0]);
      if (!value) continue;
      const lineStart = Math.max(text.lastIndexOf('\n', match.index), text.lastIndexOf('。', match.index), text.lastIndexOf('；', match.index)) + 1;
      const before = text.slice(lineStart, match.index), clause = text.slice(lineStart, text.indexOf('\n', match.index) < 0 ? text.length : text.indexOf('\n', match.index));
      const condition = metric === 'dialogueRatio' && /对话场景|进入对话|场景为人物对话/u.test(before + match[0]) ? 'dialogue-scene' : undefined;
      let notPromoted;
      // A bounded column in a record layout (name=...|正文(<=50字)|...) is not a story limit.
      if (metric === 'targetLength') {
        const rest = text.slice(match.index + match[0].length);
        const column = before.trimEnd().endsWith('|') && /[\p{L}\d_]\s*=\s*[^|\n]+\|/u.test(before) &&
          /^[ \t]*[)）]?[ \t]*\|/u.test(rest);
        const emptyColumn = /^[ \t]*、[\p{L}\d_]+可空[（(]留竖线[）)]且[ \t]*(?:≤|<=)[ \t]*\d+[ \t]*字/u.test(rest);
        if (column || emptyColumn) notPromoted = 'component-not-full-body';
      }
      if (metric === 'targetLength' && /当.{0,30}时|若|进入.{0,20}场景|日常交涉|交涉与心理战|重大事件|重要剧情|结局演出|常规日常|非色情|简短交互|跨度|跨月/u.test(before + match[0])) notPromoted = 'unresolved-scene-condition';
      if (metric === 'targetLength' && /正文内容必须包含|正文.*(?:评价|标签|选项).{0,8}\d|无视正文字数/u.test(before + match[0])) notPromoted = 'component-not-full-body';
      if (metric === 'targetLength' && /不计.*标点|除去标点|不含标点/u.test(clause)) notPromoted = 'unsupported-count-unit';
      if (/示例|例如|反例|不合格/u.test(before)) notPromoted = 'example-or-check';
      candidates.push({ metric, bounds: value, ...(condition ? { condition } : {}), entryId: row.id, sourceId: row.sourceId ?? row.id,
        title, position, entryIndex, offset: match.index, excerpt: match[0], priority,
        specificity: metric === 'targetLength' && /正文/u.test(match[0]) ? 1 : 0,
        ...(notPromoted ? { notPromoted } : {}) });
    }
  }
  const selected = {}, conflicts = [];
  for (const metric of ['targetLength', 'paragraphs', 'paragraphLength', 'dialogueRatio']) {
    const eligible = candidates.filter(row => row.metric === metric && !row.notPromoted).sort((a, b) =>
      b.priority - a.priority || b.specificity - a.specificity ||
      Object.keys(b.bounds).length - Object.keys(a.bounds).length ||
      (a.bounds.max ?? a.bounds.min) - (b.bounds.max ?? b.bounds.min) ||
      (a.bounds.min ?? 0) - (b.bounds.min ?? 0) || a.entryIndex - b.entryIndex || a.offset - b.offset);
    if (!eligible.length) continue;
    selected[metric] = eligible[0];
    for (const other of eligible.slice(1)) if (JSON.stringify(other.bounds) !== JSON.stringify(eligible[0].bounds) || other.condition !== eligible[0].condition)
      conflicts.push({ metric, chosen: eligible[0].entryId, rejected: other.entryId,
        chosenOffset: eligible[0].offset, rejectedOffset: other.offset,
        chosenPosition: eligible[0].position, rejectedPosition: other.position,
        chosenBounds: eligible[0].bounds, rejectedBounds: other.bounds,
        chosenCondition: eligible[0].condition ?? null, rejectedCondition: other.condition ?? null,
        reason: eligible[0].priority !== other.priority ? eligible[0].priority === 2 ? 'highest-hard-constraint' : 'after-char' :
          eligible[0].specificity !== other.specificity || Object.keys(eligible[0].bounds).length !== Object.keys(other.bounds).length ? 'most-specific' :
            JSON.stringify(eligible[0].bounds) !== JSON.stringify(other.bounds) ? 'shortest-target' : 'source-order' });
  }
  return { selected, candidates, conflicts };
}

const ratioLabel = value => value.min === undefined ? `不超过${value.max * 100}%` : value.max === undefined ? `不少于${value.min * 100}%` : `${value.min * 100}–${value.max * 100}%`;
export function buildWorldbookNumericRequest(request, { pack, worldbookNumericTargets, targetLength } = {}) {
  if (!resolveWorldbookNumericTargets(pack, worldbookNumericTargets)) return request;
  const injectedIds = pack.stCompatibility ? new Set((request.worldbookTrace ?? []).filter(row => Number.isInteger(row.messageIndex)).map(row => row.entryId)) : undefined;
  const audit = extractWorldbookNumericTargets(pack, { injectedIds }), selected = audit.selected;
  if (!Object.keys(selected).length) return request;
  const applied = {}, overridden = [];
  for (const [metric, candidate] of Object.entries(selected)) {
    const override = metric === 'targetLength' ? targetLength !== undefined || request.targetLength !== undefined :
      metric === 'paragraphs' && request.writingPreset?.specification.paragraphs !== undefined;
    if (override) overridden.push({ metric, reason: 'explicit-structured-target-or-preset' });
    else applied[metric] = { ...candidate.bounds, ...(candidate.condition ? { condition: candidate.condition } : {}) };
  }
  const conversion = applied.targetLength && !request.writingPreset?.specification.paragraphs ? numericTargetParagraphs(applied.targetLength, applied.paragraphLength) : null;
  if (conversion) {
    if (applied.paragraphs) overridden.push({ metric: 'derivedParagraphs', bounds: conversion.paragraphs, reason: 'author-paragraph-target-preserved' });
    else applied.paragraphs = conversion.paragraphs;
  }
  const instructions = [];
  if (conversion && !conversion.authorParagraphLength) instructions.push('笔法摘要：' + STYLE_SUMMARY);
  if (applied.paragraphs) instructions.push(`正文${applied.paragraphs.min === applied.paragraphs.max ? applied.paragraphs.min : targetLengthLabel(applied.paragraphs)}个自然段${conversion?.typicalParagraphs && !selected.paragraphs ? `，通常${conversion.typicalParagraphs}段` : ''}，段间留空行。`);
  if (applied.paragraphLength) instructions.push(`单段${targetLengthLabel(applied.paragraphLength)}字。`);
  if (conversion?.authorParagraphLength) instructions.push('每段围绕一个新动作或新观察自然展开，以两句完整短句承接，不把一句话拆成多个段落；人物台词仍按原卡语言能力与句长执行。');
  if (applied.dialogueRatio) instructions.push(`${applied.dialogueRatio.condition ? '进入对话场景时，' : ''}人物对白字数占正文${ratioLabel(applied.dialogueRatio)}。`);
  const index = request.messages.findIndex(row => row.role === 'system' && row.content.startsWith('你是本故事唯一主笔。'));
  if (index < 0) throw failure('WORLDBOOK_NUMERIC_SYSTEM_REQUIRED', '常驻数字目标需要唯一主笔system消息');
  const formatInstruction = '篇幅只计算剧情正文。若原作要求时间戳、状态块或界面数据，这些显示协议不属于正文段数，仍按作者指定的位置和格式交付，不另加面板，也不改变结算权限。';
  const addition = instructions.length ? '\n常驻数字换算写作指导（正文篇幅与段落组织按本段执行；人设、事实、原显示协议与玩家选择不变）：\n' + instructions.join('\n') + (conversion ? '\n' + formatInstruction : '') : '';
  const shortParagraphs = !!conversion?.authorParagraphLength && !!(pack.stCompatibility || pack.settingInjection);
  const messages = addition ? request.messages.map((row, at) => at === index ? { ...row,
    content: row.content + (shortParagraphs ? '' : addition) } : row) : request.messages;
  if (shortParagraphs && addition) {
    const playerIndex = messages.findLastIndex(row => row.role === 'user');
    messages.splice(playerIndex < 0 ? messages.length : playerIndex, 0, { role: 'system', content: addition.trim() });
    conversion.injection = 'before-player-context';
  }
  const totalBytes = messages.reduce((sum, row) => sum + Buffer.byteLength(row.content), 0);
  const staticPrefixBytes = (request.cache?.staticPrefixBytes ?? 0) + (index === 0 && request.cache?.staticPrefixBytes > 0 ? Buffer.byteLength(messages[index].content) - Buffer.byteLength(request.messages[index].content) : 0);
  const { targetLength: extractedTarget, ...paragraphIndicators } = applied;
  return { ...request, messages, ...(extractedTarget ? { targetLength: extractedTarget } : {}),
    ...(Object.keys(paragraphIndicators).length ? { paragraphIndicators } : {}),
    worldbookNumericAudit: { ...audit, applied, overridden, ...(conversion ? { conversion } : {}) },
    cache: { ...request.cache, staticPrefixBytes, dynamicBytes: totalBytes - staticPrefixBytes, staticShare: staticPrefixBytes / totalBytes } };
}

export function measureWorldbookNumericTargets(text, indicators = {}) {
  const paragraphs = text.replace(/\r\n?/gu, '\n').split(/\n[\t ]*\n(?:[\t ]*\n)*/gu).map(row => row.trim()).filter(Boolean);
  const lengths = paragraphs.map(row => measureTargetLength(row).actualLength), actualLength = measureTargetLength(text).actualLength;
  const dialogueLength = [...text.matchAll(/「([^」]*)」|『([^』]*)』|“([^”]*)”|"([^"\n]*)"/gu)]
    .reduce((sum, row) => sum + measureTargetLength(row.slice(1).find(value => value !== undefined)).actualLength, 0);
  const within = (actual, target) => target ? (target.min === undefined || actual >= target.min) && (target.max === undefined || actual <= target.max) : null;
  return { unit: 'unicode-non-whitespace', paragraphCount: paragraphs.length, paragraphLengths: lengths,
    paragraphsWithinTarget: within(paragraphs.length, indicators.paragraphs),
    everyParagraphWithinTarget: indicators.paragraphLength ? lengths.every(value => within(value, indicators.paragraphLength)) : null,
    dialogueLength, dialogueRatio: actualLength ? dialogueLength / actualLength : 0,
    dialogueWithinTarget: indicators.dialogueRatio?.condition ? null : within(actualLength ? dialogueLength / actualLength : 0, indicators.dialogueRatio),
    ...(indicators.dialogueRatio?.condition ? { dialogueCondition: indicators.dialogueRatio.condition } : {}) };
}
