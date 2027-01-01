import { memorySourceLabels as qualifiedSourceLabels } from '../memory-service/v2/archive.mjs';
import { templateRanges } from '../compatibility/st-compat/legacy-workshop-card/ui-template-updates.mjs';
import { findUpdateMarkupBlocks } from '../compatibility/st-compat/mvu-update-markup.mjs';
import { machineHistoryRanges, projectMachineHistory, staticDraftRanges } from '../compatibility/play-display-regex.mjs';

const planningTags = 'rw-private|thinking|think|analysis|plan|planning|intent|actions|act';
const planNames = new Set(planningTags.split('|'));
const contextTags = 'rw-status|rw-route|ui_template_updates|datablock|state_tracking|secrecy_check|knowledge_profile|npc_relation_state|offscreen_world_clock|offscreen_npc_inference|recovery_gate|narrative_pacing';
// Emphasis changes typography, not the source of the surrounding sentence.
const inlineStyle = /<\/?(?:b|strong|i|em|u|s|small|mark|span|font|sub|sup)(?=[\s/>])(?:[^'"<>]|'[^']*'|"[^"]*")*>/iu;
const regions = new RegExp(`<(${planningTags}|${contextTags})\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>|【(?:行动|建议行动|选项|支线邀请)：[\\s\\S]*?】|<a\\b[^>]*(?:kr-act-btn|triggerSlash)[^>]*>[\\s\\S]*?<\\/a>|<div\\b[^>]*class=["']kr-ui-box["'][^>]*>[\\s\\S]*$|^\\[(?:自检|私有|规划|计划)\\][^\\r\\n]*|(${inlineStyle.source})|<[^>]+>`, 'gimu');
const futureOrConditional = /(?:打算|计划|准备(?:去|做|要)|想要|承诺|约好|建议|应当|应该|可以(?:去|问|做|指路)|如果|假如|要是|若(?:想|要|有|是)|(?:明天|明日|下周).*(?:去|做|帮|到))|\b(?:will|shall|would|intend|plan|promise|should|could|if)\b/iu;

// Keep literal UTF-16 offsets, including the boundaries of a surrounding plan.
function maskRegions(message, blocks, blank = false) {
  if (!blocks.length) return message;
  const parts = [];
  let cursor = 0;
  for (const { start, end } of blocks) {
    if (start < cursor) continue;
    parts.push(message.slice(cursor, start), blank ? ' '.repeat(end - start) : '<' + ' '.repeat(end - start - 2) + '>');
    cursor = end;
  }
  return parts.join('') + message.slice(cursor);
}

const updateTag = /<\s*(?:update(?:variable)?|variableupdate)\b/iu;
const patchTag = /<\s*json_?patch\b/iu;
const templateTag = /<ui_template_updates(?=\s|>)/iu;

// Both formats can quote the other's delimiters. The first complete outer
// block owns its contents. Hide real commands before locating templates again:
// a quoted opening tag could otherwise take the next real template's end.
function closedTemplates(text) {
  const options = { protectExamples: true, lineFences: true };
  const { blocks } = templateRanges(text, options);
  const hasUpdate = updateTag.test(text), hasPatch = patchTag.test(text);
  if (!hasUpdate && !hasPatch) return blocks;
  const candidates = blocks.concat(hasUpdate ? findUpdateMarkupBlocks(text, 'update') : [],
    hasPatch ? findUpdateMarkupBlocks(text, 'patch') : []);
  const commands = [];
  let end = 0;
  for (const block of candidates.sort((a, b) => a.start - b.start)) {
    if (block.start < end || block.closed === false) continue;
    end = block.end;
    // Only the MVU reader labels its spans with closed.
    if (block.closed) commands.push(block);
  }
  return commands.length ? templateRanges(maskRegions(text, commands), options).blocks : blocks;
}

// Do not let tag-shaped JSON values open or close a region in adjacent prose.
function regionView(message, { machine, templates = false } = {}) {
  let view = message;
  function hide(blocks) {
    if (machine) for (const { start, end, closed } of blocks) {
      if (closed === false) machine.unfinished = true;
      else machine.ranges.push({ start, end });
    }
    view = maskRegions(view, blocks);
  }
  hide(machineHistoryRanges(message));
  if (templates && templateTag.test(view)) hide(closedTemplates(view));
  if (updateTag.test(view)) hide(findUpdateMarkupBlocks(view, 'update'));
  if (patchTag.test(view)) hide(findUpdateMarkupBlocks(view, 'patch'));
  return view;
}

function markedPlan([token, tag]) {
  return planNames.has(tag?.toLocaleLowerCase()) || token.startsWith('【') || token.startsWith('[')
    || /^<a\b/iu.test(token) && /<\/a>$/iu.test(token);
}

// Only declared regions, not the classifier's reading of free prose. Keep
// original offsets: a control can sit inside a plan or repeat a spoken line.
export function actionPlanRanges(text) {
  return markedRanges(regionView(text), staticDraftRanges(text));
}

// Evidence requires uninterrupted prose. A machine value may itself contain
// a button or a plan delimiter; scan for those only outside the data.
export function nonNarrativeRanges(text, { includeContextBlocks = false } = {}) {
  const machine = { ranges: [], unfinished: false };
  const view = regionView(text, { machine, templates: true });
  // An unfinished update masks the tail for labelling only. It must not
  // erase a complete draft control that the original text still contains.
  const controls = machine.unfinished ? maskRegions(text, mergeRanges(machine.ranges)) : view;
  return markedRanges(view, staticDraftRanges(controls), machine.ranges, includeContextBlocks);
}

function markedRanges(text, ranges, machine = [], includeContextBlocks = false) {
  if (!/[<【\[]/u.test(text)) return ranges;
  const view = maskRegions(text, ranges);
  const controls = ranges.length;
  for (const match of view.matchAll(regions)) {
    // The first capture is a complete, declared plan or context block.
    // Only whole-reply references require the additional context exclusion.
    if (markedPlan(match) || (includeContextBlocks && match[1]))
      ranges.push({ start: match.index, end: match.index + match[0].length });
  }
  if (!machine.length && (!controls || ranges.length === controls)) return ranges;
  for (const range of machine) ranges.push(range);
  return mergeRanges(ranges);
}

function mergeRanges(ranges) {
  const merged = [];
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && range.start < last.end) last.end = Math.max(last.end, range.end);
    else merged.push(range);
  }
  return merged;
}

// Clear only the search cues. Keep the original window and word boundaries;
// markup inside a machine value must not open or close a plan in the prose.
export function withoutDraftActions(text) {
  return maskRegions(text, actionPlanRanges(regionView(text)), true);
}

// Keep the existing history projection. Only an actual omission between two
// visible parts can join a word. Offsets belong to this projected turn alone.
export function nativeHistoryReply(source) {
  const reply = projectMachineHistory(source);
  if (reply === source) return { reply };
  const cuts = [];
  let removed = 0;
  for (const { start, end } of machineHistoryRanges(source)) {
    const at = start - removed;
    if (at > 0 && at < reply.length && at !== cuts.at(-1)) cuts.push(at);
    removed += end - start;
  }
  return { reply, cuts };
}

// The separators cost no space in the history window or in the writer's prompt.
export function separateHistoryWords(text, cuts, limit) {
  let from = limit ? Math.max(0, text.length - limit) : 0;
  if (!cuts?.length) return from ? text.slice(from) : text;
  const parts = [];
  for (const at of cuts) {
    if (at <= from) continue;
    parts.push(text.slice(from, at));
    from = at;
  }
  parts.push(text.slice(from));
  return parts.join('\n');
}

// Classify whole regions before slicing; a plan may start outside the window.
export function narrativeSearchText(text, pair) {
  if (pair?.cuts?.length && pair.reply !== text) return '';
  return separateHistoryWords(maskRegions(text, nonNarrativeRanges(text), true), pair?.cuts);
}

/** AT read-time projection: retain literal records without promoting plans to events. */
export function memorySourceLabels(text, { kind, boundary, paired = false, assistant = paired, displayFrom } = {}) {
  if (kind === 'entity_registry' || kind === 'relationship_impression') return text ? [{ label: 'context', text }] : [];
  const labels = [];
  let sourcePart;
  const add = (label, fragment) => {
    if (!fragment) return;
    const previous = labels.at(-1);
    if (previous?.label === label && previous.sourcePart === sourcePart) previous.text += fragment;
    else labels.push({ label, text: fragment, ...(sourcePart && { sourcePart }) });
  };
  const statement = (fragment, emit) => {
    const text = fragment.trim();
    if (!text) return emit(labels.at(-1)?.label ?? 'context', fragment);
    if (/^正文\s*[:：]$/u.test(text)) return emit('context', fragment);
    if (futureOrConditional.test(text)) return emit('plan', fragment);
    // Sharing a free-form note is not evidence that its author carried out an errand.
    if (kind === 'player_note') return emit('context', fragment);
    // A weekday is not a future tense. Keep an undated errand as context
    // rather than asserting either an appointment or a completed action.
    const day = /(?<!上)周[一二三四五六日天]/u.exec(text);
    const action = day && text.slice(day.index + day[0].length);
    const uncertain = action && /[去做帮到]/u.test(action) && !action.includes('已经');
    emit(uncertain ? 'context' : 'fact', fragment);
  };
  const prose = (value, emit = add) => {
    // The shared qualifier keeps heard/guess and literal sentence boundaries.
    // Split merged fact spans again so an intent cannot label neighbouring events.
    for (const row of qualifiedSourceLabels(value, { preserveAttribution: true })) {
      if (row.label !== 'fact') { emit(row.label, row.text); continue; }
      let offset = 0;
      for (const match of row.text.matchAll(/\r?\n|[。！？!?；;]|\.(?=\s|$)/gu)) {
        const end = match.index + match[0].length;
        statement(row.text.slice(offset, end), emit);
        offset = end;
      }
      statement(row.text.slice(offset), emit);
    }
  };
  function labelMessage(message, reply = false) {
    const inline = [];
    let offset = 0;
    function paragraph(end) {
      if (!inline.length) return prose(message.slice(offset, end));
      let plain = '', cursor = offset;
      for (const tag of inline) {
        plain += message.slice(cursor, tag.start);
        cursor = tag.end;
      }
      plain += message.slice(cursor, end);
      // Map the continuous reading back to the original UTF-16 offsets. No
      // markup is lost, and an attribute cannot supply a speaker or a date.
      cursor = offset;
      let index = 0;
      prose(plain, (label, part) => {
        let stop = cursor + part.length;
        while (index < inline.length && inline[index].start < stop) {
          const tag = inline[index++];
          add(label, message.slice(cursor, tag.start));
          add('context', message.slice(tag.start, tag.end));
          cursor = tag.end;
          stop += tag.end - tag.start;
        }
        add(label, message.slice(cursor, stop));
        cursor = stop;
      });
      add('context', message.slice(cursor, end));
      inline.length = 0;
    }
    const view = regionView(message, { templates: true });
    const drafts = reply ? staticDraftRanges(view) : [];
    const starts = drafts.length ? new Set(drafts.map(range => range.start)) : undefined;
    for (const match of maskRegions(view, drafts).matchAll(regions)) {
      if (match[2]) {
        inline.push({ start: match.index, end: match.index + match[0].length });
        continue;
      }
      paragraph(match.index);
      const planning = starts?.has(match.index) || markedPlan(match) || /^<a\b/iu.test(match[0]);
      offset = match.index + match[0].length;
      add(planning ? 'plan' : 'context', message.slice(match.index, offset));
    }
    paragraph(message.length);
  }
  if (boundary) {
    if (paired) sourcePart = 'player';
    labelMessage(text.slice(0, boundary));
    if (paired) sourcePart = 'assistant';
  }
  labelMessage(text.slice(boundary, displayFrom), assistant);
  if (displayFrom !== undefined) add('context', text.slice(displayFrom));
  return labels;
}

export const MEMORY_SOURCE_INSTRUCTION = '记忆来源硬约束：memory.items及记忆读取工具的sourceLabels给出逐字原文。contentSource为player-over-ai的是玩家修订，merged-diary是合并资料，两者都不作当时原话。标有sourcePart时，player是当时输入，assistant是当时答文。fact指发生过的行动、对话或已确认事实；问过不证明前提成立，请求、承诺和履行分开核对，留意后来的更正。heard是明确听闻，guess是明确推测；plan是未选行动、规划、未来意图或条件假设，context是历史状态、格式、档案或时态不明的资料。plan/context不能证明玩家已经问过、选择过、做过或现状如此。不许改写来源或互换标签，保留转述、条件和不确定限定。fact不等于当前角色亲眼见过；不得编造听人说、亲见、转述者或获知时间，heard/guess不得升级成事实。只引用对应原文与sourceMessageId已有内容，不得把相邻事实拼成原文没有的承诺、玩家发言或经历；近期对话同样遵守。可不提来源，不能编造来源。目录预览仅用于查找，需要引用时读取完整条目。';
