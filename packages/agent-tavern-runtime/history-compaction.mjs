import { projectMachineHistory } from '../compatibility/play-display-regex.mjs';
import { randomUUID } from 'node:crypto';
import { historyScope, historySource, matchesCheckpoint, sealCheckpoint, canProjectHistory } from './history-proof.mjs';
import { isDeepStrictEqual } from 'node:util';
import { clone, failure, object } from './protocol.mjs';

// Reference: ElecKoi contributors, session-runtime.mjs / compactionRatio and
// packages/host/runtime/src/sessionRoleplayReplyEdit.ts / invalidateEditedCompactions
// (AGPL-3.0); flizzywine / dsh-tavern contributors, context-planner.js (AGPL-3.0).
// These AT JSON-save adapters are project code; no upstream source is copied.

/**
 * 完整请求达到已知模型窗口的高水位后，由 engine 调用本模块生成远古历史摘录。
 * 默认摘录保存原话首尾和实际 stateDelta；可选摘要器只总结新增区间，旧卷原样保留。
 * 原始楼层仍完整存档，需核对时使用
 * agent_tavern_search_history。省略段中的事实不在摘录中，不能据此补造细节。
 * 当前世界书、状态和最近 retainRecentTurns 轮不属于压缩范围。
 * 编辑、重试或分叉先按受影响楼层作废检查点；下一次达到高水位时重新生成。
 */
export const HISTORY_CHECKPOINT_FORMAT = 'agent-tavern-history-checkpoint/v1';
const omissionMarker = '…[省略]…';
const markerCharacters = Array.from(omissionMarker).length;
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u;
export function estimateHistoryTokens(text = '') {
  let units = 0;
  for (const char of text) units += cjk.test(char) ? 4 : char.length;
  return Math.ceil(units / 4);
}
export const HISTORY_SUMMARY_SECTIONS = ['剧情线与关键数值轨迹', '人物与称呼变化', '关系变化',
  '关键物品与状态', '未解伏笔与承诺', '当前场景'];

export const HISTORY_SUMMARY_INHERITED_MAX_TOKENS = 64000;

export function assertSummaryFinish(result) {
  for (const reason of [result?.finishReason, result?.finish_reason]) {
    if (reason != null && !['stop', 'end_turn', 'complete'].includes(reason))
      throw failure('HISTORY_SUMMARY_INVALID', '摘要未正常结束，保留原楼');
  }
}

export function capHistorySummaryRequestForInherited(request, { maxTokens = HISTORY_SUMMARY_INHERITED_MAX_TOKENS } = {}) {
  const measure = msgs => estimateHistoryTokens(JSON.stringify(msgs));
  if (!Array.isArray(request?.messages) || measure(request.messages) < maxTokens) return request;
  const messages = clone(request.messages);
  const userMsg = messages.find(m => m.role === 'user');
  if (!userMsg || typeof userMsg.content !== 'string') return request;
  let parsed;
  try { parsed = JSON.parse(userMsg.content); } catch { return request; }
  if (!Array.isArray(parsed?.turns)) return request;

  const compactTurns = (turns, perTurnChars, keepCount) => turns.slice(-keepCount).map(t => ({
    turnId: t.turnId,
    input: sourceExcerpt(String(t.input ?? ''), Math.min(120, perTurnChars)).text,
    text: sourceExcerpt(String(t.text ?? ''), perTurnChars).text,
    ...(t.stateDelta !== undefined ? { stateDelta: JSON.stringify(t.stateDelta).length > 160 ? { changedKeys: Object.keys(t.stateDelta ?? {}) } : t.stateDelta } : {}),
  }));

  const plans = [
    [600, parsed.turns.length],
    [360, parsed.turns.length],
    [220, parsed.turns.length],
    [140, parsed.turns.length],
  ];
  for (const [chars, keep] of plans) {
    userMsg.content = JSON.stringify({ coverage: 'excerpt', totalTurns: parsed.turns.length, turns: compactTurns(parsed.turns, chars, keep) });
    if (measure(messages) < maxTokens) return { ...request, messages };
  }
  return { ...request, messages };
}

export function buildHistorySummaryRequest(turns, { signal, auxiliarySlotMode = 'dedicated', maxAuxTokens = HISTORY_SUMMARY_INHERITED_MAX_TOKENS } = {}) {
  const req = { role: 'history-summary', signal, generation: { reasoningEffort: 'off' }, messages: [{ role: 'system', content:
    '只总结本卷新增的已发生历史，不续写、不猜测，不改变人物姓名、称呼、数值、来源与承诺。保留玩家随身携带的特殊物件原名与特征、明确立下的约定条款、关键数字与人名。按事实保留时间、地点、原因与结果、物品持有者和转移/损坏/修复/数量变化、数值变化轨迹、人物称呼及关系变动、所有未解伏笔与未履行约定；同样保留角色自己的拒绝、亏欠、承诺和改观；猜测标明是谁的看法，不作事实。已解决事项记录结果。每项标注原楼层ID以便检索；空段可留空。旧卷原样保留，不在本卷复述。只输出JSON对象，sections为恰好六个字符串，依次对应：' +
    HISTORY_SUMMARY_SECTIONS.join('、') + '。最后的当前场景最多三行。' },
  { role: 'user', content: JSON.stringify({ turns }) }] };
  return auxiliarySlotMode === 'inherited'
    ? capHistorySummaryRequestForInherited(req, { maxTokens: maxAuxTokens })
    : req;
}

/** false 关闭自动压缩；配置只决定高水位与保留范围，不推定模型窗口。 */
export function normalizeHistoryCompaction(options = {}) {
  if (options === false) return false;
  if (!object(options) || Object.keys(options).some(key =>
    !['thresholdRatio', 'retainRecentTurns', 'excerptCharacters', 'summarize'].includes(key)))
    throw failure('HISTORY_COMPACTION_INPUT', '历史压缩配置只接受thresholdRatio、retainRecentTurns、excerptCharacters和summarize');
  const normalized = { thresholdRatio: options.thresholdRatio ?? 0.8,
    retainRecentTurns: options.retainRecentTurns ?? 6, excerptCharacters: options.excerptCharacters ?? 240,
    ...(options.summarize === undefined ? {} : { summarize: options.summarize }) };
  if (normalized.summarize !== undefined && typeof normalized.summarize !== 'function')
    throw failure('HISTORY_COMPACTION_INPUT', 'summarize须为异步或同步摘要回调');
  if (typeof normalized.thresholdRatio !== 'number' || !Number.isFinite(normalized.thresholdRatio) ||
    normalized.thresholdRatio <= 0 || normalized.thresholdRatio > 1)
    throw failure('HISTORY_COMPACTION_INPUT', '历史压缩高水位比例须大于0且不超过1');
  if (!Number.isSafeInteger(normalized.retainRecentTurns) || normalized.retainRecentTurns < 1)
    throw failure('HISTORY_COMPACTION_INPUT', '历史压缩须保留至少1轮近期原文');
  if (!Number.isSafeInteger(normalized.excerptCharacters) || normalized.excerptCharacters < markerCharacters + 2)
    throw failure('HISTORY_COMPACTION_INPUT', '历史摘录字数须足够容纳首尾原话与省略标记');
  return normalized;
}

function sourceExcerpt(text, limit) {
  const characters = Array.from(text);
  if (characters.length <= limit) return { text, omitted: 0 };
  const retained = limit - markerCharacters, head = Math.ceil(retained / 2), tail = Math.floor(retained / 2);
  return { text: characters.slice(0, head).join('') + omissionMarker + characters.slice(-tail).join(''),
    omitted: characters.length - retained };
}

// The seal already binds the work revision, branch, source turns and each
// volume. Mark only summaries made from the writer's native history view.
const nativeAudience = 'native-assistant-prompt/v1';

export function historyAnswerText(turn, nativeProject) {
  return projectMachineHistory(nativeProject ? nativeProject(turn).text : turn.text);
}

function excerptSummary(sourceTurns, limit) {
  let omittedCharacters = 0;
  const turns = sourceTurns.map(turn => {
    const input = sourceExcerpt(turn.input, limit), text = sourceExcerpt(turn.text, limit);
    omittedCharacters += input.omitted + text.omitted;
    return { turnId: turn.id, inputExcerpt: input.text, textExcerpt: text.text,
      ...(turn.stateDelta === undefined ? {} : { stateDelta: clone(turn.stateDelta) }) };
  });
  return { kind: 'source-excerpts', turns, omittedCharacters };
}

/** 生成从第0轮到endExclusive之前的摘录，返回新检查点，不改session或原始楼层。 */
export function createHistoryCheckpoint(session, endExclusive, options = {}, { signal, nativeProject } = {}) {
  const config = normalizeHistoryCompaction(options);
  if (!config) throw failure('HISTORY_COMPACTION_INPUT', '历史压缩已关闭，不能生成检查点');
  if (!Number.isSafeInteger(endExclusive) || endExclusive < 1 ||
    endExclusive > session.turns.length - config.retainRecentTurns)
    throw failure('HISTORY_COMPACTION_RANGE', '历史检查点须覆盖已提交的早期楼层，并保留近期原文');
  const source = historySource(session, endExclusive, false);
  const previous = session.historyCheckpoints?.findLast(row => row.endTurn < endExclusive && canProjectHistory(session, row));
  if (previous?.endTurn === endExclusive - 1) return clone(previous);
  const incremental = !!config.summarize || !!previous;
  const startTurn = incremental && previous ? previous.endTurn + 1 : 0;
  const sourceTurns = session.turns.slice(startTurn, endExclusive);
  const checkpoint = { format: HISTORY_CHECKPOINT_FORMAT, id: randomUUID(), startTurn: 0, endTurn: endExclusive - 1,
    sourceScope: historyScope(session), sourceRevision: session.revision,
    sourceTurnIds: [...(previous?.sourceTurnIds ?? []), ...sourceTurns.map(turn => turn.id)],
    summary: excerptSummary(sourceTurns, config.excerptCharacters) };
  if (!incremental) return sealCheckpoint(checkpoint, source);
  const volumes = previous?.summary.kind === 'structured-volumes' ? clone(previous.summary.volumes) : previous ? [{
    startTurn: 0, endTurn: previous.endTurn, sourceTurnIds: previous.sourceTurnIds.slice(),
    summary: clone(previous.summary) }] : [];
  const append = (summary, error) => sealCheckpoint({ ...checkpoint, summary: { kind: 'structured-volumes', volumes: [...volumes, {
    startTurn, endTurn: endExclusive - 1, sourceTurnIds: sourceTurns.map(turn => turn.id), summary,
    ...(nativeProject && summary.kind === 'structured-summary' && { writerAudience: nativeAudience }),
    ...(error ? { error: { code: error.code ?? error.name, message: error.message } } : {}) }] } }, source);
  if (!config.summarize) return append(checkpoint.summary);
  return (async () => {
    try {
      signal?.throwIfAborted();
      const narrative = sourceTurns.map(turn => ({ ...sourceSnapshot(turn), text: historyAnswerText(turn, nativeProject) }));
      const request = buildHistorySummaryRequest(narrative, { signal });
      let summary = await config.summarize({ turns: clone(narrative), startTurn,
        endTurn: endExclusive - 1, request, signal });
      signal?.throwIfAborted();
      assertSummaryFinish(summary);
      if (typeof summary === 'string') {
        const fenced = summary.match(/```(?:json)?\s*([\s\S]*?)```/i);
        const body = fenced ? fenced[1].trim() : summary.trim();
        const start = body.indexOf('{'), end = body.lastIndexOf('}');
        summary = JSON.parse(start >= 0 && end > start ? body.slice(start, end + 1) : body);
      }
      const normalizedSummary = normalizeStructuredSummary(summary);
      if (!normalizedSummary) throw failure('HISTORY_SUMMARY_SHAPE', '摘要须返回六段sections，当前场景最多三行');
      return append({ kind: 'structured-summary', sections: normalizedSummary.sections });
    } catch (error) {
      signal?.throwIfAborted();
      if (error.name === 'AbortError' || error.code === 'REVISION_STALE') throw error;
      return append(checkpoint.summary, error);
    }
  })();
}

const sourceSnapshot = turn => ({ turnId: turn.id, input: turn.input, text: turn.text,
  ...(turn.stateDelta === undefined ? {} : { stateDelta: clone(turn.stateDelta) }) });
const validSections = summary => object(summary) && Array.isArray(summary.sections) && summary.sections.length === 6 &&
  summary.sections.every(row => typeof row === 'string') && summary.sections[5].split('\n').length <= 3;

function normalizeStructuredSummary(summary) {
  if (!object(summary)) return null;
  let sections = null;
  if (Array.isArray(summary.sections) && summary.sections.length === 6) {
    sections = summary.sections.map(row => (typeof row === 'string' ? row : row == null ? '' : JSON.stringify(row)));
  } else if (HISTORY_SUMMARY_SECTIONS.every(key => typeof summary[key] === 'string')) {
    sections = HISTORY_SUMMARY_SECTIONS.map(key => summary[key]);
  }
  if (!sections) return null;
  const sceneLines = sections[5].split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  sections[5] = sceneLines.slice(0, 3).join('\n');
  const candidate = { sections };
  return validSections(candidate) ? candidate : null;
}

const MAX_EXCERPT_STATE_DELTA_CHARS = 240;
function compactExcerptForModel(summary, session, startTurn, nativeProject) {
  if (summary?.kind !== 'source-excerpts' || !Array.isArray(summary.turns)) return summary;
  // Use the same recent-floor budget for a large first extract as for uncompressed dialogue.
  const archived = Math.max(0, summary.turns.length - normalizeHistoryCompaction().retainRecentTurns);
  let changed = archived > 0;
  const turns = summary.turns.slice(archived).map((row, index) => {
    // Project before excerpting: a split JSON object cannot be classified safely from its head/tail.
    const turn = session?.turns[startTurn + archived + index];
    if (turn?.settled && turn.id === row.turnId && (nativeProject || turn.text.includes('<<<'))) {
      const text = historyAnswerText(turn, nativeProject);
      if (text !== turn.text) {
        const limit = Math.max(markerCharacters + 2, Array.from(row.textExcerpt).length);
        row = { ...row, textExcerpt: sourceExcerpt(text, limit).text };
        changed = true;
      }
    }
    if (!row || row.stateDelta === undefined) return row;
    const serialized = JSON.stringify(row.stateDelta);
    if (serialized.length <= MAX_EXCERPT_STATE_DELTA_CHARS) return row;
    changed = true;
    const keys = object(row.stateDelta) ? Object.keys(row.stateDelta) : [];
    return { ...row, stateDelta: { changedKeys: keys, omittedChars: serialized.length } };
  });
  return changed ? { ...summary, turns, ...(archived && { archivedEarlierTurns: archived }) } : summary;
}

/** Source snapshots stay in the save, never in the compacted model surface. */
export function historyCheckpointMessages(checkpoint, { maxRecentVolumes = 6, session, nativeProject } = {}) {
  // Older prose summaries have no span map. A changed answer rules out both
  // the prose and its derived headline. Never edit or re-summarize that volume.
  function needsSource(volume) {
    if (!nativeProject || volume.summary.kind !== 'structured-summary' || volume.writerAudience === nativeAudience) return false;
    for (let i = volume.startTurn; i <= volume.endTurn; i++) {
      const turn = session.turns[i];
      if (nativeProject(turn).text !== turn.text) return true;
    }
    return false;
  }
  function visible(volume) {
    if (!needsSource(volume)) return compactExcerptForModel(volume.summary, session, volume.startTurn, nativeProject);
    const { retainRecentTurns, excerptCharacters } = normalizeHistoryCompaction();
    const start = Math.max(volume.startTurn, volume.endTurn + 1 - retainRecentTurns);
    const summary = excerptSummary(session.turns.slice(start, volume.endTurn + 1), excerptCharacters);
    if (start > volume.startTurn) summary.archivedEarlierTurns = start - volume.startTurn;
    return compactExcerptForModel(summary, session, start, nativeProject);
  }
  if (checkpoint.summary.kind !== 'structured-volumes') return [{ role: 'system', content:
    '早期历史原话摘录检查点：省略段未供给，核对细节用agent_tavern_search_history；当前世界书与状态优先。\n' +
    JSON.stringify({ startTurn: checkpoint.startTurn, endTurn: checkpoint.endTurn, summary: visible(checkpoint) }) }];
  const volumes = checkpoint.summary.volumes;
  if (volumes.length <= maxRecentVolumes) {
    return volumes.map(volume => ({ role: 'system', content:
      '早期历史分卷摘要：只记录已发生事实，核对原话用agent_tavern_search_history；当前世界书与状态优先。\n' +
      JSON.stringify({ startTurn: volume.startTurn, endTurn: volume.endTurn, summary: visible(volume) }) }));
  }
  // 远期目录只保留最近16卷的线索；更早卷只提供总跨度，完整原文仍按工具回查。
  const olderCount = volumes.length - maxRecentVolumes;
  const archivedEarlierVolumes = Math.max(0, olderCount - 16);
  const recent = volumes.slice(-maxRecentVolumes);
  const archiveIndex = volumes.slice(archivedEarlierVolumes, olderCount).map(v => needsSource(v) ? {
    turns: v.startTurn + '-' + v.endTurn, hint: '按楼层查阅原话',
  } : ({
    turns: `${v.startTurn}-${v.endTurn}`,
    headline: v.summary?.kind === 'structured-summary'
      ? String(v.summary.sections?.[0] ?? '').slice(0, 96)
      : `原话摘录(${v.sourceTurnIds?.length ?? 0}轮)`,
    ...(v.summary?.kind === 'structured-summary' && v.summary.sections?.[4]
      ? { hooks: String(v.summary.sections[4]).slice(0, 80) } : {}),
  }));
  if (archivedEarlierVolumes) archiveIndex.unshift({
    archivedEarlierVolumes,
    turnRange: `${volumes[0].startTurn}-${volumes[archivedEarlierVolumes - 1].endTurn}`,
    hint: '更早轮次已完整归档，核对原话与细节请调用 agent_tavern_search_history',
  });
  return [
    { role: 'system', content: '远期历史分卷索引（共 ' + olderCount + ' 卷，核对原文与旧细节请用 agent_tavern_search_history）：\n' + JSON.stringify(archiveIndex) },
    ...recent.map(volume => ({ role: 'system', content:
      '近期历史分卷摘要：只记录已发生事实，核对原话用agent_tavern_search_history；当前世界书与状态优先。\n' +
      JSON.stringify({ startTurn: volume.startTurn, endTurn: volume.endTurn, summary: visible(volume) }) })),
  ];
}

/** 覆盖受影响楼层或其后楼层的旧摘要立即作废；更早摘要及原话不变。 */
export function invalidateHistoryCheckpoints(session, changedTurnIndex) {
  if (!Number.isSafeInteger(changedTurnIndex) || changedTurnIndex < 0)
    throw failure('HISTORY_COMPACTION_RANGE', '作废历史检查点需要非负楼层索引');
  if (session.historyCheckpoints === undefined) return;
  session.historyCheckpoints = session.historyCheckpoints.flatMap(row => {
    if (row.endTurn < changedTurnIndex) return [row];
    if (row.summary.kind !== 'structured-volumes') return [];
    const volumes = row.summary.volumes.filter(volume => volume.endTurn < changedTurnIndex);
    if (!volumes.length) return [];
    const endTurn = volumes.at(-1).endTurn;
    const retained = { ...row, endTurn, sourceTurnIds: row.sourceTurnIds.slice(0, endTurn + 1),
      summary: { kind: 'structured-volumes', volumes } };
    return [row.sourceHash ? sealCheckpoint(retained, historySource(session, endTurn + 1, false)) : retained];
  });
  if (!session.historyCheckpoints.length) delete session.historyCheckpoints;
}

/** 存档边界核对检查点来源及原话摘录；旧但仍有效的sourceRevision可以继续使用。 */
export function validateHistoryCheckpoints(session) {
  if (session.historyCheckpoints === undefined) return;
  if (!Array.isArray(session.historyCheckpoints)) throw failure('SAVE_INVALID', '历史检查点需要数组');
  for (const checkpoint of session.historyCheckpoints) {
    if (!object(checkpoint) || Object.keys(checkpoint).some(key =>
      !['format', 'id', 'startTurn', 'endTurn', 'sourceTurnIds', 'sourceRevision', 'summary', 'sourceHash', 'sourceScope'].includes(key)) ||
      checkpoint.format !== HISTORY_CHECKPOINT_FORMAT || typeof checkpoint.id !== 'string' || !checkpoint.id.trim() ||
      checkpoint.startTurn !== 0 || !Number.isSafeInteger(checkpoint.endTurn) || checkpoint.endTurn < 0 ||
      checkpoint.endTurn >= session.turns.length || !Number.isSafeInteger(checkpoint.sourceRevision) ||
      checkpoint.sourceRevision < 0 || checkpoint.sourceRevision > session.revision ||
      !Array.isArray(checkpoint.sourceTurnIds) || checkpoint.sourceTurnIds.length !== checkpoint.endTurn + 1 ||
      checkpoint.sourceTurnIds.some((id, index) => id !== session.turns[index].id))
      throw failure('SAVE_INVALID', '历史检查点范围、修订或来源楼层无效');
    if (checkpoint.sourceHash !== undefined && !matchesCheckpoint(session, checkpoint, false))
      throw failure('SAVE_INVALID', '历史检查点与本分支原文或摘要不符');
    const summary = checkpoint.summary;
    if (summary?.kind === 'structured-volumes') {
      if (!Array.isArray(summary.volumes) || !summary.volumes.length) throw failure('SAVE_INVALID', '历史摘要卷需要非空数组');
      let start = 0;
      for (const volume of summary.volumes) {
        const expectedSlice = session.turns.slice(start, volume.endTurn + 1);
        const matchesSource = Array.isArray(volume.sourceTurnIds)
          ? isDeepStrictEqual(volume.sourceTurnIds, expectedSlice.map(turn => turn.id))
          : Array.isArray(volume.sourceTurns)
            && isDeepStrictEqual(volume.sourceTurns, expectedSlice.map(sourceSnapshot));
        if (volume.startTurn !== start || !Number.isSafeInteger(volume.endTurn) || volume.endTurn < start ||
          volume.endTurn > checkpoint.endTurn || !matchesSource)
          throw failure('SAVE_INVALID', '历史摘要卷范围或原文来源已经变化');
        if (volume.summary?.kind === 'structured-summary') {
          if (!validSections(volume.summary)) throw failure('SAVE_INVALID', '历史摘要卷须为六段结构化摘要');
        } else {
          validateExcerptSummary(volume.summary, session.turns.slice(start, volume.endTurn + 1));
        }
        start = volume.endTurn + 1;
      }
      if (start !== checkpoint.endTurn + 1) throw failure('SAVE_INVALID', '历史摘要卷没有覆盖检查点范围');
      continue;
    }
    validateExcerptSummary(summary, session.turns.slice(0, checkpoint.endTurn + 1));
  }
}

function validateExcerptSummary(summary, sources) {
    if (!object(summary) || Object.keys(summary).some(key => !['kind', 'turns', 'omittedCharacters'].includes(key)) ||
      summary.kind !== 'source-excerpts' || !Array.isArray(summary.turns) || summary.turns.length !== sources.length ||
      !Number.isSafeInteger(summary.omittedCharacters) || summary.omittedCharacters < 0)
      throw failure('SAVE_INVALID', '历史检查点摘录结构无效');
    let omittedCharacters = 0;
    for (const [index, row] of summary.turns.entries()) {
      const source = sources[index];
      if (!object(row) || Object.keys(row).some(key => !['turnId', 'inputExcerpt', 'textExcerpt', 'stateDelta'].includes(key)) ||
        row.turnId !== source.id || typeof row.inputExcerpt !== 'string' || typeof row.textExcerpt !== 'string' ||
        !isDeepStrictEqual(row.stateDelta, source.stateDelta))
        throw failure('SAVE_INVALID', '历史检查点摘录来源或状态增量无效');
      for (const [excerpt, text] of [[row.inputExcerpt, source.input], [row.textExcerpt, source.text]]) {
        const expected = sourceExcerpt(text, Array.from(excerpt).length);
        if (expected.text !== excerpt) throw failure('SAVE_INVALID', '历史检查点摘录与当前楼层原话不一致');
        omittedCharacters += expected.omitted;
      }
    }
    if (summary.omittedCharacters !== omittedCharacters)
      throw failure('SAVE_INVALID', '历史检查点省略字数与原话摘录不一致');
}
