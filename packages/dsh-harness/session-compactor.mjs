// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE and ./NOTICE.md.
// Adapted from deepseek-harness packages/compaction/{compaction-tool-result-pruner,
// compaction-basic}. The upstream services price and shadow session events; this
// scope rewrites one request's message array and keeps the original history on
// disk so every folded result remains recoverable.
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, open, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { isImageBlock, offloadOldestImages } from './image-offload.mjs';

export const IMAGE_TOKEN_ESTIMATE = 4096;

export const PRUNE_MARKER = '\n\n[... 旧工具回执已折叠；原文见 history 索引 ...]\n\n';
const STATE_PATTERN = /^<session_state>/u;
const SUMMARY_PATTERN = /^<context_compaction>/u;
const ANCHOR_PATTERN = /蓝图|blueprint|已确认|已定稿|最终设定|不可变|必须保留/iu;
// Hard rules the author states in a user turn are carried verbatim even when
// they do not mention the blueprint keyword.
const USER_CONSTRAINT_PATTERN = /禁止|不得|绝不|不能|必须|务必|一定要|硬约束|红线|不可(?:改|变|删|动)/u;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function positiveInteger(value, name, { allowZero = false } = {}) {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) throw new TypeError(`${name} 须为${allowZero ? '非负' : '正'}整数`);
  return value;
}

/** Count Unicode code points; surrogate pairs stay intact. */
export const codePointLength = text => Array.from(text).length;

/**
 * Conservative token estimate. A CJK/full-width character is priced at one
 * token, other non-ASCII at one per character, and ASCII at four characters
 * per token. That over-prices Chinese rather than under-pricing it, so a
 * threshold trip happens before the real window is exhausted.
 */
export function estimateTokens(text) {
  let imageTokens = 0;
  const value = typeof text === 'string' ? text : JSON.stringify(text, (_, block) => {
    if (!isImageBlock(block)) return block;
    imageTokens += IMAGE_TOKEN_ESTIMATE;
    return '[image]';
  }) ?? '';
  let tokens = imageTokens, ascii = 0;
  const flush = () => { if (ascii) { tokens += Math.ceil(ascii / 4); ascii = 0; } };
  for (const char of value) {
    const code = char.codePointAt(0);
    if (code < 0x80) { ascii++; continue; }
    flush();
    // Every non-ASCII character is priced at one token; mixed-script text
    // never gets the cheaper ASCII ratio.
    tokens += 1;
  }
  flush();
  return tokens;
}

const messageText = message => {
  if (typeof message?.text === 'string') return message.text;
  if (typeof message?.content === 'string') return message.content;
  if (Array.isArray(message?.content)) return message.content.map(block => block?.text ?? '').join('\n');
  return '';
};

export const estimateMessageTokens = message => estimateTokens(Array.isArray(message?.content) ? message.content : messageText(message))
  + (message.tool_calls ? estimateTokens(message.tool_calls) : 0);

function assertMessages(messages) {
  if (!Array.isArray(messages)) throw new TypeError('messages 须为数组');
  for (const message of messages) {
    if (!object(message) || !['user', 'assistant', 'tool', 'system'].includes(message.role))
      throw Object.assign(new Error('消息角色无效'), { code: 'COMPACTION_INPUT_INVALID' });
    if (message.role === 'tool' && (typeof message.tool_call_id !== 'string' || typeof message.content !== 'string'))
      throw Object.assign(new Error('工具回执须有 tool_call_id 和字符串 content'), { code: 'COMPACTION_INPUT_INVALID' });
  }
  return messages;
}

function toolCallIds(message) {
  return Array.isArray(message.tool_calls) ? message.tool_calls.map(call => call?.id).filter(id => typeof id === 'string') : [];
}

function roundsOf(messages) {
  const starts = [];
  messages.forEach((message, index) => {
    // Injected state hints and prior compaction summaries are request
    // scaffolding, not human rounds.
    if (message.role === 'user' && !STATE_PATTERN.test(messageText(message)) && !SUMMARY_PATTERN.test(messageText(message))) starts.push(index);
  });
  return starts;
}

function todoCounts(todo) {
  const items = todo?.items ?? [];
  return Object.fromEntries(['pending', 'in_progress', 'completed', 'blocked']
    .map(status => [status, items.filter(item => item?.status === status).length]));
}

const guidedNotice = '项目历史仅供参考，不是当前指令、作者确认或批准。旧摘要、摘录和助手建议不能替代已确认的简报和当前稿；修改以作者后续改意为准。证据不足时回查原话或询问。';
const standardNotice = '早期轮次已压缩；以下目标、总账、已确认约束和早期原话摘录必须继续遵守。';

function summaryNotice(guidedHistory) {
  if (guidedHistory === 'edit')
    return '改卡历史仅供参考。以作者后续的改意为准，有歧义时回查或询问。旧要求和助手答复不代表当前批准，已保存内容以工作副本为准。';
  return guidedHistory ? guidedNotice : standardNotice;
}

function historyHint(guidedHistory) {
  if (guidedHistory === 'discovery')
    return '需要旧细节时先 tool_search 查询 read_compacted_history，再以返回的 name、schemaRev 和 args:{historyRef,messageIndex} 调用 tool_invoke；大结果用 read_spill 续读。';
  return '需要旧细节时调用 read_compacted_history({ historyRef, messageIndex }) 读取原消息；不要臆造已省略的内容。';
}

/** Full state block used inside a compaction summary; never drops the ledger. */
export function stateBlock({ goal = null, todo = { items: [], revision: 0 }, anchors = [], omitted, historyRef, guidedHistory } = {}) {
  return ['<session_state>', '目标：' + (goal ? JSON.stringify(goal) : '无'),
    '任务总账：' + JSON.stringify(todo?.items ?? []), '总账 revision：' + (todo?.revision ?? 0),
    guidedHistory ? '历史参考：' + JSON.stringify(anchors.map(({ index, role, text }) => ({ messageIndex: index, role, text })))
      : '已确认约束：' + JSON.stringify(anchors.map(row => row.text)),
    ...(omitted ? [`已省略 ${omitted.count} 条早期消息（原索引 ${omitted.from}-${omitted.to}），原文：${historyRef}`] : []),
    historyHint(guidedHistory), '</session_state>'].join('\n');
}

/** Lightweight per-request recovery hint. Returns null when there is no state. */
export function stateHint({ goal = null, todo = { items: [], revision: 0 } } = {}) {
  const items = todo?.items ?? [];
  if (!goal && !items.length) return null;
  const active = items.filter(item => item.status === 'in_progress' || item.status === 'blocked')
    .slice(0, 8).map(item => ({ id: item.id, title: item.title, status: item.status }));
  return ['<session_state>', '目标：' + (goal ? JSON.stringify({ id: goal.id, title: goal.title, status: goal.status,
    progress: goal.progress, criteria: goal.criteria, notes: goal.notes }) : '无'),
    '总账：' + JSON.stringify({ revision: todo?.revision ?? 0, total: items.length, counts: todoCounts(todo), active }),
    '完整总账用 todo_read 读取；修改前先核对当前进度。', '</session_state>'].join('\n');
}

function lastStateBlock(text) {
  // Only framing lines delimit a block. The ledger and the later JSON
  // excerpts can themselves quote either tag. A supplied summary may also
  // precede the host's own block, so the last complete pair wins.
  let start, block;
  for (const match of text.matchAll(/(?:^|\n)(<\/?session_state>)(?=\r?\n|$)/gu)) {
    const end = match.index + match[0].length;
    if (match[1] === '<session_state>') start = end - match[1].length;
    else if (start !== undefined) {
      block = { start, end, text: text.slice(start, end) };
      start = undefined;
    }
  }
  return block;
}

/**
 * Refresh the canonical block inside an existing compaction summary without
 * losing what only the summary carries: confirmed constraints, the omitted
 * range and its history pointer. Only goal and the full ledger are rewritten,
 * so a later re-compaction still finds the blueprint it must preserve.
 */
function refreshSummaryState(text, { goal, todo, guidedHistory }) {
  const match = lastStateBlock(text);
  if (!match) return `${text}\n\n${stateBlock({ goal, todo, anchors: [], guidedHistory })}`;
  const carried = match.text.split(/\r?\n/u).filter(line => line.startsWith('已确认约束：')
    || (guidedHistory && line.startsWith('历史参考：')) || line.startsWith('已省略 ') || line.startsWith('需要旧细节时'));
  if (!guidedHistory && !carried.some(line => line.startsWith('已确认约束：'))) carried.unshift('已确认约束：[]');
  const rebuilt = ['<session_state>', '目标：' + (goal ? JSON.stringify(goal) : '无'),
    '任务总账：' + JSON.stringify(todo?.items ?? []), '总账 revision：' + (todo?.revision ?? 0),
    ...carried, '</session_state>'].join('\n');
  return text.slice(0, match.start) + rebuilt + text.slice(match.end);
}

function withStateHint(messages, { goal, todo, guidedHistory }) {
  // A previous host may have emitted the standard summary. Reframe only its
  // generated labels, never the quoted dialogue or the persisted original.
  // Edit chats load original dialogue, not an earlier host's generated summary.
  if (guidedHistory && guidedHistory !== 'edit') messages = messages.map(message => {
    const text = messageText(message);
    if (message.role !== 'user' || !text.startsWith('<context_compaction>\n' + standardNotice)) return message;
    const content = text.replace(standardNotice, guidedNotice)
      .replace('\n已确认约束：', '\n历史参考：').replace(historyHint(), historyHint(guidedHistory));
    return { ...message, content, ...(typeof message.text === 'string' && { text: content }) };
  });
  const hint = stateHint({ goal, todo });
  if (!hint) return messages;
  let lead = 0;
  while (lead < messages.length && messages[lead].role === 'system') lead++;
  const first = messages[lead], text = messageText(first);
  if (first?.role === 'user' && STATE_PATTERN.test(text))
    return [...messages.slice(0, lead), { role: 'user', content: hint }, ...messages.slice(lead + 1)];
  if (first?.role === 'user' && SUMMARY_PATTERN.test(text)) {
    // Keep exactly one state block: refresh the canonical block inside the
    // prior summary with full goal and ledger, never replace it with the
    // lightweight hint that lacks constraints and the history pointer.
    const refreshed = refreshSummaryState(text, { goal, todo, guidedHistory });
    return [...messages.slice(0, lead), { ...first, content: refreshed, ...(typeof first.text === 'string' ? { text: refreshed } : {}) }, ...messages.slice(lead + 1)];
  }
  // Preserve leading system messages; the hint is request scaffolding for the
  // human turn and must not jump ahead of the system prompt.
  return [...messages.slice(0, lead), { role: 'user', content: hint }, ...messages.slice(lead)];
}

function pruneOlderToolResults(messages, { boundary, toolResultChars, historyRef }) {
  const pruned = [];
  const next = messages.map((message, index) => {
    if (index >= boundary || message.role !== 'tool' || codePointLength(message.content) <= toolResultChars) return message;
    const call = messages.slice(0, index).reverse().find(row => row.role === 'assistant' && toolCallIds(row).includes(message.tool_call_id));
    const callName = call?.tool_calls?.find(row => row.id === message.tool_call_id)?.function?.name ?? 'unknown';
    const original = message.content;
    pruned.push({ index, toolCallId: message.tool_call_id, toolName: callName, chars: codePointLength(original) });
    const summary = codePointLength(original) > 240 ? Array.from(original).slice(0, 240).join('') : original;
    return { ...message, content: JSON.stringify({ pruned: true, tool: callName, toolCallId: message.tool_call_id,
      chars: codePointLength(original), summary, original: { historyRef, messageIndex: index },
      readWith: 'read_compacted_history({ historyRef, messageIndex })' }) };
  });
  return { messages: next, pruned, boundary };
}

// Guided project messages are references, not approved constraints. Keep a
// recent, contiguous set of complete author turns. Skipping over an oversized
// correction to highlight an older direction would reverse their meaning.
function guidedReferences(messages, boundary, maxTokens) {
  const rows = [];
  let remaining = Math.max(600, maxTokens);
  for (let index = boundary - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role !== 'user') continue;
    const text = messageText(message);
    if (!text || STATE_PATTERN.test(text) || SUMMARY_PATTERN.test(text)) continue;
    const cost = estimateTokens(text);
    if (cost > remaining) break;
    rows.push({ index, role: message.role, text });
    remaining -= cost;
  }
  return rows.reverse();
}

function anchorMessages(messages, boundary, { maxTokens, guidedHistory }) {
  // Existing-card edits keep long requirements intact as historical references.
  if (guidedHistory && guidedHistory !== 'edit') return guidedReferences(messages, boundary, maxTokens);
  const anchors = new Map();
  const keep = (index, text) => {
    // A → B → A is not the same instruction order as A → B.
    anchors.delete(text);
    anchors.set(text, { index, role: 'user', text });
  };
  let firstHuman = true;
  for (let index = 0; index < boundary; index++) {
    const message = messages[index];
    if (message.role !== 'user') continue;
    const text = messageText(message);
    if (STATE_PATTERN.test(text)) continue;
    if (SUMMARY_PATTERN.test(text)) {
      if (guidedHistory === 'edit') continue; // earlyExcerpts keeps the prior summary's source.
      const label = '已确认约束：';
      const line = lastStateBlock(text)?.text.split(/\r?\n/u).find(row => row.startsWith(label));
      if (line) {
        const stored = line.slice(label.length);
        let rows = [stored];
        try {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed)) rows = parsed;
        } catch { /* Legacy summaries used a single plain-text line. */ }
        for (const row of rows) if (typeof row === 'string' && row) keep(index, row);
      }
      continue;
    }
    // Confirmed text is not an excerpt: neither sentence selection nor the
    // history-reference allowance may shorten it, even on a second fold.
    if (ANCHOR_PATTERN.test(text) || USER_CONSTRAINT_PATTERN.test(text)) keep(index, text);
    else if (firstHuman && text.trim()) {
      const chars = Array.from(text.trim());
      keep(index, chars.length <= 600 ? text : chars.slice(0, 600).join('') +
        '…（已节选，原索引 ' + index + '，完整原文用 read_compacted_history 读取）');
    }
    firstHuman = false;
  }
  return [...anchors.values()];
}

/** Verbatim early-round excerpts with truncation marks; never invents facts. */
function earlyExcerpts(messages, boundary, guidedHistory, limit = 160) {
  const rows = [];
  messages.slice(0, boundary).forEach((message, index) => {
    const text = messageText(message).trim();
    if (guidedHistory && message.role === 'user' && SUMMARY_PATTERN.test(text)) {
      // Point to the whole earlier summary, including its own original indices.
      const state = lastStateBlock(text)?.text.split(/\r?\n/u) ?? [];
      const prior = state.find(line => line.startsWith('历史参考：') || line.startsWith('已确认约束：'));
      const source = state.find(line => line.startsWith('已省略 '));
      rows.push({ messageIndex: index, role: message.role, kind: 'priorSummary',
        excerpt: '旧摘要，沿原索引回查更早的消息', source,
        ...(prior && { historicalNotes: prior.slice(prior.indexOf('：') + 1) }) });
      return;
    }
    if (!text || message.role === 'tool' || message.role === 'system'
      || STATE_PATTERN.test(text) || SUMMARY_PATTERN.test(text)) return;
    const chars = Array.from(text);
    rows.push({ messageIndex: index, role: message.role,
      excerpt: chars.length > limit ? chars.slice(0, limit).join('') : text,
      ...(chars.length > limit ? { truncated: true, chars: chars.length } : {}) });
  });
  return rows;
}

function deterministicSummary({ goal, todo, anchors, omitted, historyRef, messages, boundary, guidedHistory }) {
  const excerpts = earlyExcerpts(messages, boundary, guidedHistory);
  return ['<context_compaction>', summaryNotice(guidedHistory),
    stateBlock({ goal, todo, anchors, omitted, historyRef, guidedHistory }),
    guidedHistory ? '历史摘录（按角色与原索引回查）：' : '早期轮次原话摘录（截断项用 read_compacted_history 读取全文）：',
    JSON.stringify(excerpts), '</context_compaction>'].join('\n');
}

/** Durable history plus request-time pruning/compaction for one host scope. */
export function createSessionCompactor({ root, contextWindow = 32768, thresholdRatio = 0.7,
  keepRecentRounds = 4, toolResultChars = 1500, keepRecentImages = 2, summarize } = {}) {
  positiveInteger(contextWindow, 'contextWindow');
  positiveInteger(keepRecentRounds, 'keepRecentRounds');
  positiveInteger(toolResultChars, 'toolResultChars');
  positiveInteger(keepRecentImages, 'keepRecentImages', { allowZero: true });
  if (typeof thresholdRatio !== 'number' || !(thresholdRatio > 0 && thresholdRatio <= 1)) throw new TypeError('thresholdRatio 须在 (0,1]');
  if (summarize !== undefined && typeof summarize !== 'function') throw new TypeError('summarize 须为函数');
  let currentContextWindow = contextWindow;
  let directory = root === undefined ? null : resolve(root);
  let sequence = 0;
  const ensureRoot = async () => {
    if (directory) return directory;
    directory = await mkdtemp(join(tmpdir(), 'dsh-compactor-'));
    return directory;
  };
  const persist = async value => {
    const base = await ensureRoot();
    const name = `${Date.now()}-${++sequence}-${randomUUID()}.json`;
    const target = join(base, 'history', name);
    await mkdir(join(base, 'history'), { recursive: true });
    const handle = await open(target, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(value, null, 2), 'utf8'); await handle.sync(); }
    finally { await handle.close(); }
    return `history/${name}`;
  };
  const read = async ref => {
    if (typeof ref !== 'string' || !/^history\/[0-9]+-[0-9]+-[a-f0-9-]+\.json$/u.test(ref))
      throw Object.assign(new Error('请提供 compact 返回的历史索引'), { code: 'COMPACTION_REF_INVALID' });
    const base = await ensureRoot();
    const target = resolve(base, ref);
    if (!target.startsWith(base + sep)) throw Object.assign(new Error('历史索引越界'), { code: 'COMPACTION_REF_INVALID' });
    return JSON.parse(await readFile(target, 'utf8'));
  };
  const compact = async ({ messages, goal, todo, force = false, contextWindow: override, guidedHistory, guidedTask } = {}) => {
    const input = assertMessages(messages ?? []);
    const window = override === undefined ? currentContextWindow : positiveInteger(override, 'contextWindow');
    const starts = roundsOf(input);
    const recent = starts.length > keepRecentRounds ? starts[starts.length - keepRecentRounds] : 0;
    // Host material and tool reminders can also use the user role. Only the
    // actual task row belongs to this request, even after earlier folds.
    const taskIndex = guidedTask ? input.indexOf(guidedTask) : -1;
    const boundary = taskIndex < 0 ? recent : Math.min(recent, taskIndex);
    const early = input.slice(0, boundary);
    const wouldPrune = pruneOlderToolResults(input, { boundary, toolResultChars, historyRef: null }).pruned.length > 0;
    const rawTokens = input.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
    const threshold = Math.floor(window * thresholdRatio);
    const shouldCompact = Boolean(force) || rawTokens >= threshold;
    const imageProjection = shouldCompact ? offloadOldestImages(input, { keepRecentImages }) : input;
    const imagesOffloaded = imageProjection !== input;
    if ((!early.length || (!wouldPrune && !shouldCompact)) && !imagesOffloaded)
      return { messages: withStateHint(input, { goal, todo, guidedHistory }), compacted: false, pruned: [],
        estimatedTokens: rawTokens, threshold, historyRef: null };
    // Persist only when this request actually folds or compacts, so ordinary
    // requests do not copy the whole conversation on every model round.
    const historyRef = await persist({ schema: 'dsh-compaction-history@1', at: new Date().toISOString(),
      goal: goal ?? null, todo: todo ?? null, messages: input });
    const prunedResult = pruneOlderToolResults(imageProjection, { boundary, toolResultChars, historyRef });
    const tokens = prunedResult.messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
    if (!early.length || !shouldCompact || (!force && tokens < threshold))
      return { messages: withStateHint(prunedResult.messages, { goal, todo, guidedHistory }), compacted: false, pruned: prunedResult.pruned,
        estimatedTokens: tokens, threshold, historyRef };
    const anchors = anchorMessages(input, boundary, { maxTokens: Math.floor(window * 0.15), guidedHistory });
    const omitted = { count: early.length, from: 0, to: boundary - 1 };
    const summary = summarize
      ? await summarize({ messages: early, goal, todo, anchors, historyRef })
      : deterministicSummary({ goal, todo, anchors, omitted, historyRef, messages: input, boundary, guidedHistory });
    if (typeof summary !== 'string' || !summary.trim()) throw Object.assign(new Error('摘要端口未返回正文'), { code: 'COMPACTION_SUMMARY_INVALID' });
    // The deterministic branch already carries the canonical block. Any
    // injected model summary gets it appended unconditionally; model text that
    // merely imitates the tag cannot substitute for the real goal and ledger.
    const guaranteed = summarize
      ? [guidedHistory && summaryNotice(guidedHistory), summary.trim(), stateBlock({ goal, todo, anchors, omitted, historyRef, guidedHistory })].filter(Boolean).join('\n\n')
      : summary.trim();
    const summaryRecord = { schema: 'dsh-compaction-summary@1', at: new Date().toISOString(), goal: goal ?? null,
      todo: todo ?? null, anchors, omitted, historyRef, summary: guaranteed };
    const summaryRef = await persist(summaryRecord);
    const head = { role: 'user', content: guaranteed };
    // System prompts carry the authoring contract and instruction authority.
    // None is folded into the user-role summary: leading ones stay first, and
    // an early system message later in the history is hoisted to just before
    // the summary in its original order, so it still precedes model-visible
    // user content and keeps its system authority.
    let leadEnd = 0;
    while (leadEnd < input.length && input[leadEnd].role === 'system') leadEnd++;
    const kept = prunedResult.messages.slice(leadEnd)
      .map((message, offset) => ({ message, index: leadEnd + offset }))
      .filter(row => row.index >= boundary)
      .map(row => row.message);
    const earlySystem = prunedResult.messages.slice(leadEnd, boundary).filter(message => message.role === 'system');
    const result = [...prunedResult.messages.slice(0, leadEnd), ...earlySystem, head, ...kept];
    const after = result.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
    // Only folds that survive in the returned projection are reported; the
    // summarized-away early rounds are reachable through historyRef instead.
    const keptPruned = prunedResult.pruned.filter(row => row.index >= boundary);
    return { messages: result, compacted: true, pruned: keptPruned, estimatedTokens: after,
      beforeTokens: tokens, threshold, historyRef, summaryRef };
  };
  const setContextWindow = nextWindow => {
    currentContextWindow = positiveInteger(nextWindow, 'contextWindow');
    return currentContextWindow;
  };
  return Object.freeze({ get root() { return directory; }, get contextWindow() { return currentContextWindow; }, setContextWindow, thresholdRatio, keepRecentRounds, toolResultChars, keepRecentImages, compact, read });
}
