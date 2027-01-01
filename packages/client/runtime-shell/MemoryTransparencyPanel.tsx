import { useEffect, useId, useRef, useState } from 'react';
import styles from './MemoryTransparencyPanel.css';

export type MemoryPanelScope = { workspaceId: string; runtimeId: string; workId: string; sessionId: string; branchId: string };
export type MemorySourceRef = MemoryPanelScope & { sourceId: string; revision: number };
type SourceMatch = { kind: string; term?: string; speaker?: string; displayName?: string; queryName?: string; keySource?: string; field?: string;
  category?: string; queryRole?: string; frameKind?: string; meaning?: string; frameSpan?: { start: number; end: number; text: string };
  wordingKind?: string; structureSpan?: { start: number; end: number; text: string }; operatorSpan?: { start: number; end: number; text: string };
  rawWrapperSpan?: { start: number; end: number; text: string }; slots?: { slot: string; start: number; end: number; text: string }[];
  aliases?: string[]; matchedAlias?: string;
  via?: MemorySourceRef | MemorySourceRef[]; spans?: { start: number; end: number; text: string }[] };
type Source = { ref: MemorySourceRef; active: boolean; audience: string; text: string; speaker: string; kind: string; order: number;
  provenance: Record<string, unknown>; matches?: SourceMatch[] };
export type MemoryPanelControl = { scope: MemoryPanelScope; enabled: boolean; globalEnabled: boolean; sessionEnabled: boolean;
  globalRevision: number; sessionRevision: number; blocked: string[]; clearedThrough: { sourceId: string; revision: number }[] };
type Budget = { budgetMode?: 'accurate' | 'estimated'; addedTokens: number; maxAddedTokens: number;
  addedBytes?: number; maxAddedBytes?: number; preparedAddedTokens?: number; preparedAddedBytes?: number;
  elapsedMs: number; maxLatencyMs: number; preparedElapsedMs?: number; validationElapsedMs?: number;
  estimator?: { name: string; version: string; model: string; serializer: string } };
type RecallCoverage = { mode: 'partial-history'; reason: 'recall-budget'; completeTimeline: false;
  notice: '本轮预算内选录部分历史原文；不能据此判断全部、最早最新或当前有效。' };
type Turn = { turnId: string; scope: MemoryPanelScope; status: 'prepared' | 'dispatched' | 'skipped' | 'completed' | 'failed' | 'cancelled';
  used: boolean; items: Source[]; recallCoverage?: RecallCoverage; trigger: { kind: string; source: string } | null; budget: Budget | null;
  sdkUsage: { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null }; reason: string | null };
export type MemoryPanelDto = { format: 'memory-v2-control-panel@1'; control: MemoryPanelControl;
  recall: { format: 'memory-v2-transparency@1'; scope: MemoryPanelScope; turn: Turn | null } };
export type MemoryPanelService = {
  read(): Promise<MemoryPanelDto>;
  setGlobalEnabled(input: { enabled: boolean; expectedRevision: number }): Promise<MemoryPanelControl>;
  setSessionEnabled(input: { enabled: boolean; expectedRevision: number }): Promise<MemoryPanelControl>;
  setBlocked(input: { ref: MemorySourceRef; blocked: boolean; expectedRevision: number }): Promise<MemoryPanelControl>;
  clear(input: { expectedRevision: number }): Promise<MemoryPanelControl>;
};
const scopeFields = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'] as const;
const sameScope = (left: MemoryPanelScope, right: MemoryPanelScope) => scopeFields.every(key => typeof left?.[key] === 'string' && left[key] === right?.[key]);
const validScope = (scope: MemoryPanelScope) => scopeFields.every(key => typeof scope?.[key] === 'string' && Boolean(scope[key].trim()));
const revision = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
function validateControl(value: MemoryPanelControl, scope?: MemoryPanelScope) {
  if (!validScope(value?.scope) || (scope && !sameScope(value.scope, scope)) || !revision(value?.globalRevision) || !revision(value?.sessionRevision)
    || ['enabled', 'globalEnabled', 'sessionEnabled'].some(key => typeof value?.[key as keyof MemoryPanelControl] !== 'boolean')
    || value.enabled !== (value.globalEnabled && value.sessionEnabled) || !Array.isArray(value.blocked)
    || value.blocked.some(id => typeof id !== 'string') || !Array.isArray(value.clearedThrough)
    || value.clearedThrough.some(row => typeof row?.sourceId !== 'string' || !revision(row.revision))) throw new Error('MEMORY_PANEL_SCOPE');
  return value;
}
function validateDto(value: MemoryPanelDto) {
  const control = validateControl(value?.control);
  if (value.format !== 'memory-v2-control-panel@1' || value.recall?.format !== 'memory-v2-transparency@1'
    || !sameScope(control.scope, value.recall.scope) || (value.recall.turn && (!sameScope(control.scope, value.recall.turn.scope)
      || !Array.isArray(value.recall.turn.items) || value.recall.turn.items.some(item => !sameScope(item?.ref, control.scope)
        || typeof item.ref.sourceId !== 'string' || !revision(item.ref.revision) || item.audience !== 'public-narrative'
        || typeof item.text !== 'string' || typeof item.speaker !== 'string')))) throw new Error('MEMORY_PANEL_SCOPE');
  return value;
}
const statuses: Record<Turn['status'], string> = { prepared: '已准备，尚未发送', dispatched: '已随本轮发送', completed: '本轮已完成',
  failed: '本轮失败', cancelled: '本轮已取消', skipped: '本轮未使用增强' };
const reasons: Record<string, string> = { 'latency-budget': '主动耗时预算用尽', 'baseline-sufficient': '原摘要或近期记录已满足本次要求',
  'baseline-source-covered': '准备时匹配原话已在原输入中，未重复追加',
  'current-context-task': '本次使用当前上下文', 'no-specific-memory-need': '本次没有明确远期回忆需求',
  'no-match': '没有匹配的原话来源', disabled: '记忆增强已关闭', 'control-disabled': '记忆增强已关闭',
  'memory-disabled': '记忆增强已关闭', 'no-eligible-sources': '当前没有可用的公开来源',
  'no-anchor-match': '没有匹配的原话来源', 'recall-budget-exhausted': '匹配来源未通过本轮追加预算',
  'query-role-unavailable': '本次查询缺少所需角色证明', 'role-class-budget': '同角色原话组超出本轮条数预算',
  'no-direct-role-speech-act': '没有该角色可用的原话来源' };
const partialHistoryNotice = '本轮预算内选录部分历史原文；不能据此判断全部、最早最新或当前有效。';
function hasPartialHistoryCoverage(turn: Turn) {
  const coverage = turn.recallCoverage;
  return turn.items.length > 0 && coverage?.mode === 'partial-history' && coverage.reason === 'recall-budget'
    && coverage.completeTimeline === false && coverage.notice === partialHistoryNotice;
}
const kinds: Record<string, string> = { 'exact-quote': '核对原话', 'past-detail': '回忆过去细节', 'identity-trace': '追溯身份变化' };
const sourceLabels: Record<string, string> = { 'trusted-host-intent': '宿主明确回忆意图', 'literal-query-cue': '玩家输入中的明确回忆线索' };
const triggerLabel = (trigger: NonNullable<Turn['trigger']>) => trigger.kind === 'context-search' && trigger.source === 'host-admitted-model-query'
  ? '本轮模型主动检索 · 宿主准入的模型检索'
  : `${kinds[trigger.kind] ?? trigger.kind} · ${sourceLabels[trigger.source] ?? trigger.source}`;
const metric = (value: number | undefined) => typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('zh-CN') : '未报告';
const sdkMetric = (value: number | null | undefined) => value === null || value === undefined ? '未报告／无法准确归因' : metric(value);
const quote = (value?: string) => typeof value === 'string' && value.length ? `“${value}”` : '未报告';
const aliasNames = (match: SourceMatch) => match.aliases?.length ? match.aliases.map(name => quote(name)).join('／') : '未报告';
const relatedSources = (match: SourceMatch) => {
  const refs = match.via ? Array.isArray(match.via) ? match.via : [match.via] : [];
  return refs.length ? refs.map(ref => `${ref.sourceId} · 修订 ${ref.revision}`).join('；') : '未报告';
};
function validRoleSpeechActMatch(match: SourceMatch, item: Source) {
  return match.keySource === 'snapshot-query-roles' && ['name-instruction', 'future-boundary-statement'].includes(match.category ?? '')
    && ['query-speaker', 'interlocutor'].includes(match.queryRole ?? '') && typeof match.speaker === 'string'
    && Boolean(match.speaker.trim()) && match.speaker === item.speaker && Array.isArray(match.spans) && match.spans.length > 0
    && match.spans.every(span => Number.isSafeInteger(span?.start) && Number.isSafeInteger(span?.end)
      && span.start >= 0 && span.end > span.start && span.end <= item.text.length && item.text.slice(span.start, span.end) === span.text);
}
function validSelfDescribedMatch(match: SourceMatch, item: Source) {
  const exactSpan = (span: SourceMatch['frameSpan']) => Number.isSafeInteger(span?.start) && Number.isSafeInteger(span?.end)
    && span!.start >= 0 && span!.end > span!.start && span!.end <= item.text.length && item.text.slice(span!.start, span!.end) === span!.text;
  return match.meaning === 'raw-frame-relevance-not-native-direct-speaker-recipient-or-valid-promise'
    && match.keySource === 'snapshot-query-roles' && ['query-speaker', 'interlocutor'].includes(match.queryRole ?? '')
    && ['self-described-explanation', 'self-described-position'].includes(match.frameKind ?? '')
    && typeof match.speaker === 'string' && Boolean(match.speaker.trim()) && match.speaker === item.speaker
    && exactSpan(match.frameSpan) && Array.isArray(match.spans) && match.spans.length > 0 && match.spans.every(exactSpan);
}
function validNameStructureMatch(match: SourceMatch, item: Source) {
  const exactSpan = (span: SourceMatch['structureSpan']) => Number.isSafeInteger(span?.start) && Number.isSafeInteger(span?.end)
    && span!.start >= 0 && span!.end > span!.start && span!.end <= item.text.length && item.text.slice(span!.start, span!.end) === span!.text;
  const slots = match.slots;
  const expected = match.wordingKind === 'raw-label-request-wording' ? ['label-wording']
    : match.wordingKind === 'raw-earlier-later-name-wording' ? ['earlier-wording', 'later-wording'] : null;
  return match.meaning === 'structural-raw-topic-not-native-direct-inner-speaker-current-name-or-update-group'
    && match.keySource === 'snapshot-query-roles' && ['query-speaker', 'interlocutor'].includes(match.queryRole ?? '')
    && typeof match.speaker === 'string' && Boolean(match.speaker.trim()) && match.speaker === item.speaker
    && exactSpan(match.structureSpan) && exactSpan(match.operatorSpan)
    && match.operatorSpan!.start >= match.structureSpan!.start && match.operatorSpan!.end <= match.structureSpan!.end
    && (match.rawWrapperSpan === undefined || exactSpan(match.rawWrapperSpan))
    && expected !== null && Array.isArray(slots) && slots.length === expected.length
    && slots.every(slot => slot !== null && typeof slot === 'object' && !Array.isArray(slot) && typeof slot.slot === 'string')
    && expected.every(slot => slots.filter(row => row.slot === slot).length === 1)
    && slots.every(slot => exactSpan(slot) && slot.start >= match.structureSpan!.start && slot.end <= match.structureSpan!.end);
}
function matchExplanation(match: SourceMatch, item: Source) {
  switch (match.kind) {
    case 'lexical-anchor': return `正文命中：${quote(match.term)}`;
    case 'role-name-structure-language': return validNameStructureMatch(match, item)
      ? `按本次${match.queryRole === 'query-speaker' ? '查询作者' : '单一接收者'}找到名称相关字面结构；原作者ID ${match.speaker}；${match.wordingKind === 'raw-label-request-wording'
        ? `称呼字面：${quote(match.slots!.find(slot => slot.slot === 'label-wording')!.text)}`
        : `先前字面：${quote(match.slots!.find(slot => slot.slot === 'earlier-wording')!.text)}；后续字面：${quote(match.slots!.find(slot => slot.slot === 'later-wording')!.text)}`}`
      : `未识别检索理由：${match.kind}`;
    case 'role-self-described-speech-language': return validSelfDescribedMatch(match, item)
      ? `原文字面相关：本人${match.frameKind === 'self-described-explanation' ? '说明' : '表态'}框架${quote(match.frameSpan!.text)}；按本次${match.queryRole === 'query-speaker' ? '查询作者' : '单一接收者'}限定原作者ID ${match.speaker}`
      : `未识别检索理由：${match.kind}`;
    case 'role-lexical-filter': return match.keySource === 'snapshot-query-roles'
      && ['query-speaker', 'interlocutor'].includes(match.queryRole ?? '') && typeof match.speaker === 'string'
      && Boolean(match.speaker.trim()) && match.speaker === item.speaker
      ? `正文命中后，按本次${match.queryRole === 'query-speaker' ? '查询作者' : '单一接收者'}筛选说话者ID ${match.speaker}`
      : `未识别检索理由：${match.kind}`;
    case 'role-speech-act-key': return validRoleSpeechActMatch(match, item)
      ? `按本次${match.queryRole === 'query-speaker' ? '查询作者' : '单一接收者'}找到${match.category === 'name-instruction' ? '本人称呼指令' : '未来行为边界'}原句；说话者ID ${match.speaker}`
      : `未识别检索理由：${match.kind}`;
    case 'metadata-speaker-anchor': return match.keySource === 'snapshot-speaker-directory' && match.field === 'speaker'
      && [match.displayName, match.queryName, match.speaker].every(value => typeof value === 'string' && value.trim())
      ? `按公开人名${quote(match.displayName)}找到说话者ID ${match.speaker}`
      : `按说话者字段命中：${quote(match.speaker)}（speaker）`;
    case 'explicit-alias-source': return `本条报告明确别称：${aliasNames(match)}；关联来源：${relatedSources(match)}`;
    case 'explicit-alias-match': return `通过明确别称关联：${aliasNames(match)}；关联来源：${relatedSources(match)}`;
    case 'bounded-explicit-alias-chain': return `有限两跳别称关联：${aliasNames(match)}；关联来源：${relatedSources(match)}`;
    default: return `未识别检索理由：${match.kind}`;
  }
}
function sourceText(item: Source) {
  const spans = (item.matches ?? []).filter(match => ['lexical-anchor', 'explicit-alias-source', 'explicit-alias-match'].includes(match.kind)
      || match.kind === 'role-speech-act-key' && validRoleSpeechActMatch(match, item)
      || match.kind === 'role-self-described-speech-language' && validSelfDescribedMatch(match, item)
      || match.kind === 'role-name-structure-language' && validNameStructureMatch(match, item))
    .flatMap(match => match.kind === 'role-name-structure-language' ? [match.structureSpan!, match.operatorSpan!, ...match.slots!, ...(match.rawWrapperSpan ? [match.rawWrapperSpan] : [])]
      : match.kind === 'role-self-described-speech-language' ? [match.frameSpan!, ...match.spans!] : match.spans ?? []).filter(span => Number.isSafeInteger(span.start) && Number.isSafeInteger(span.end)
      && span.start >= 0 && span.end > span.start && span.end <= item.text.length && item.text.slice(span.start, span.end) === span.text)
    .sort((left, right) => left.start - right.start || left.end - right.end);
  const ranges: { start: number; end: number }[] = [];
  for (const span of spans) {
    const previous = ranges.at(-1);
    if (previous && span.start <= previous.end) previous.end = Math.max(previous.end, span.end);
    else ranges.push({ start: span.start, end: span.end });
  }
  let from = 0;
  return <>{ranges.map(range => {
    const plain = item.text.slice(from, range.start); from = range.end;
    return <span key={range.start}>{plain}<mark>{item.text.slice(range.start, range.end)}</mark></span>;
  })}{item.text.slice(from)}</>;
}

export function MemoryTransparencyPanel({ service, bindingKey, expectedScope }: { service: MemoryPanelService; bindingKey: string; expectedScope?: MemoryPanelScope }) {
  const uid = useId(), epoch = useRef(0), pending = useRef<object | null>(null), copyVersion = useRef(0);
  const [dto, setDto] = useState<MemoryPanelDto>();
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [errorCode, setErrorCode] = useState('');
  const [notice, setNotice] = useState(''), [needsRead, setNeedsRead] = useState(false), [confirmClear, setConfirmClear] = useState(false);
  const [copyState, setCopyState] = useState<{ ref: MemorySourceRef; state: 'copied' | 'failed' }>();
  const run = async (action: (current: () => boolean) => Promise<void>) => {
    if (pending.current) return;
    const token = {}, generation = epoch.current; pending.current = token; setBusy(true);
    const current = () => pending.current === token && epoch.current === generation;
    try { await action(current); }
    catch (failure) {
      if (current()) {
        const code = (failure as { code?: unknown })?.code;
        setErrorCode(typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,95}$/.test(code) ? code : 'MEMORY_PANEL_ACTION');
        setError('记忆状态未能确认。请重新读取后再决定，不会自动重复操作。'); setNeedsRead(true); setConfirmClear(false);
      }
    } finally { if (current()) { pending.current = null; setBusy(false); } }
  };
  const read = () => void run(async current => {
    const next = validateDto(await service.read());
    if (expectedScope && !sameScope(next.control.scope, expectedScope)) throw new Error('MEMORY_PANEL_SCOPE');
    if (current()) { copyVersion.current++; setDto(next); setError(''); setErrorCode(''); setNotice(''); setNeedsRead(false); setConfirmClear(false); setCopyState(undefined); }
  });
  useEffect(() => {
    epoch.current++; pending.current = null; setDto(undefined); setError(''); setErrorCode(''); setNotice(''); setNeedsRead(false); setConfirmClear(false); setCopyState(undefined);
    read();
    return () => { epoch.current++; pending.current = null; };
  }, [service, bindingKey, expectedScope?.workspaceId, expectedScope?.runtimeId, expectedScope?.workId, expectedScope?.sessionId, expectedScope?.branchId]);
  const mutate = (action: (control: MemoryPanelControl) => Promise<MemoryPanelControl>, message: string) => {
    if (!dto || needsRead || pending.current) return;
    const before = dto;
    void run(async current => {
      setNotice(''); setError(''); setErrorCode('');
      const control = validateControl(await action(before.control), before.control.scope);
      if (current()) { setDto({ ...before, control }); setNotice(message); setConfirmClear(false); }
    });
  };
  const copyText = async (item: Source) => {
    const generation = epoch.current, version = copyVersion.current;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('COPY_UNAVAILABLE');
      await navigator.clipboard.writeText(item.text);
      if (epoch.current === generation && copyVersion.current === version) setCopyState({ ref: item.ref, state: 'copied' });
    } catch { if (epoch.current === generation && copyVersion.current === version) setCopyState({ ref: item.ref, state: 'failed' }); }
  };
  const control = dto?.control, turn = dto?.recall.turn, locked = busy || needsRead;
  const budget = turn?.budget, blocked = new Set(control?.blocked ?? []), cleared = new Map(control?.clearedThrough.map(row => [row.sourceId, row.revision]) ?? []);
  return <section className="mtp-panel" aria-label="记忆增强与本轮来源" aria-busy={busy}>
    <style>{styles}</style>
    <header className="mtp-header"><div><h2>记忆增强与本轮来源</h2><p>只补充需要的原话，原存档和原摘要保持不变。</p></div>
      <button type="button" disabled={busy} onClick={read}>重新读取</button></header>
    {busy && <p role="status">正在读取或保存记忆状态…</p>}
    {error && <div className="mtp-error" role="alert"><p>{error}</p><span>{errorCode}</span></div>}
    {notice && <p role="status">{notice}</p>}
    {control && <>
      <section className="mtp-controls" aria-label="记忆使用范围">
        <h3>{control.enabled ? '增强已开启' : '增强已关闭'}</h3>
        <label><input type="checkbox" checked={control.globalEnabled} disabled={locked} onChange={event => mutate(
          current => service.setGlobalEnabled({ enabled: event.target.checked, expectedRevision: current.globalRevision }), '工作空间开关已保存。')} />
          <span>本工作空间允许记忆增强</span></label>
        <label><input type="checkbox" checked={control.sessionEnabled} disabled={locked} onChange={event => mutate(
          current => service.setSessionEnabled({ enabled: event.target.checked, expectedRevision: current.sessionRevision }), '本会话开关已保存。')} />
          <span>本会话使用记忆增强</span></label>
        <p className="mtp-hint">两项都开启才使用；关闭不会删除历史。</p>
        <dl className="mtp-scope"><div><dt>底座</dt><dd>{control.scope.runtimeId}</dd></div><div><dt>作品</dt><dd>{control.scope.workId}</dd></div>
          <div><dt>存档／分支</dt><dd>{control.scope.sessionId}／{control.scope.branchId}</dd></div></dl>
      </section>
      <section className="mtp-turn" aria-label="本轮召回记录"><h3>{turn ? statuses[turn.status] ?? '未知本轮状态' : '尚无本轮召回记录'}</h3>
        {turn ? <>
          <p>{turn.used ? '本轮已额外追加原话来源。' : turn.status === 'prepared' ? '增强原话已准备，尚未额外追加发送。' : '本轮未额外追加原话来源。'}</p>
          {turn.reason && <p>原因：{reasons[turn.reason] ?? turn.reason}</p>}
          {turn.trigger && <p>触发：{triggerLabel(turn.trigger)}</p>}
          {budget ? <dl className="mtp-budget">
            <div><dt>{budget.budgetMode === 'estimated' ? '估计新增' : '本地准确新增'}Token</dt><dd>{metric(budget.addedTokens)}／{metric(budget.maxAddedTokens)}</dd></div>
            <div><dt>追加正文UTF-8字节占用</dt><dd>{metric(budget.addedBytes)}{budget.maxAddedBytes !== undefined && <>／{metric(budget.maxAddedBytes)}</>}</dd></div>
            {budget.preparedAddedTokens !== undefined && <div><dt>{budget.budgetMode === 'estimated' ? '准备阶段估计新增' : '准备阶段准确新增'}Token</dt><dd>{metric(budget.preparedAddedTokens)}</dd></div>}
            {budget.preparedAddedBytes !== undefined && <div><dt>准备阶段正文UTF-8字节</dt><dd>{metric(budget.preparedAddedBytes)}</dd></div>}
            <div><dt>准备／最终复核耗时</dt><dd>{metric(budget.preparedElapsedMs)}／{metric(budget.validationElapsedMs)} 毫秒</dd></div>
            <div><dt>累计主动耗时</dt><dd>{metric(budget.elapsedMs)}／{metric(budget.maxLatencyMs)} 毫秒</dd></div>
          </dl> : <p className="mtp-hint">本轮没有报告准备预算。</p>}
          {budget && !turn.used && <p className="mtp-hint">字节与Token是本地追加预算占用；本轮未发送额外增强原话，不作为实际SDK消耗。</p>}
          {budget?.estimator && <p className="mtp-hint">估计器：{budget.estimator.name} {budget.estimator.version} · {budget.estimator.model} · {budget.estimator.serializer}</p>}
          <h4>SDK实际增量</h4><dl className="mtp-sdk"><div><dt>输入Token</dt><dd>{sdkMetric(turn.sdkUsage?.inputTokens)}</dd></div>
            <div><dt>输出Token</dt><dd>{sdkMetric(turn.sdkUsage?.outputTokens)}</dd></div><div><dt>合计Token</dt><dd>{sdkMetric(turn.sdkUsage?.totalTokens)}</dd></div></dl>
          <p className="mtp-hint">仅显示可准确归因的增量，不用完整请求总量代替，也不推算费用。</p>
          <h4>本轮选录原话</h4>
          {hasPartialHistoryCoverage(turn) && <p className="mtp-hint mtp-coverage">{partialHistoryNotice}</p>}
          {turn.items.length ? <ol className="mtp-sources">{turn.items.map(item => {
            const isBlocked = blocked.has(item.ref.sourceId), isCleared = item.ref.revision <= (cleared.get(item.ref.sourceId) ?? -1);
            return <li key={JSON.stringify([item.ref.sourceId, item.ref.revision])}>
              <div className="mtp-source-head"><strong>{item.speaker}</strong><span>{isBlocked ? '已屏蔽' : isCleared ? '已清除当前修订' : '公开原话'}</span></div>
              <p className="mtp-source-text">{sourceText(item)}</p><p className="mtp-hint">来源：{item.ref.sourceId} · 修订 {item.ref.revision} · {item.kind}</p>
              <div className="mtp-source-reasons"><strong>为什么选录这条</strong>
                {item.matches?.length ? <ul>{item.matches.map((match, index) => <li key={index}>{matchExplanation(match, item)}</li>)}</ul>
                  : <p className="mtp-hint">未报告逐条检索理由</p>}</div>
              <div className="mtp-source-actions"><button type="button" disabled={busy} onClick={() => void copyText(item)}>
                {copyState && sameScope(copyState.ref, item.ref) && copyState.ref.sourceId === item.ref.sourceId && copyState.ref.revision === item.ref.revision
                  ? copyState.state === 'copied' ? '已复制' : '复制不可用' : '复制原话'}</button>
                <button type="button" disabled={locked} onClick={() => mutate(current => service.setBlocked({ ref: item.ref, blocked: !isBlocked,
                  expectedRevision: current.sessionRevision }), isBlocked ? '此来源屏蔽已解除；清除记录仍保留。' : '此来源已屏蔽。')}>{isBlocked ? '解除屏蔽' : '屏蔽此来源'}</button></div>
            </li>;
          })}</ol> : <p className="mtp-hint">本轮没有选录原话。</p>}
        </> : <p className="mtp-hint">正常游玩出现明确回忆需求后，可在这里核对来源和预算。</p>}
      </section>
      <section className="mtp-clear" aria-label="清除本会话可选记忆"><h3>清除本会话记忆</h3><p>只清除当前可选记忆修订，不删除原宿主消息、作品或存档。</p>
        {confirmClear ? <div className="mtp-confirm"><p id={`${uid}-confirm`}>确认清除当前会话的可选记忆？之后真正保存的新修订仍可重新进入。</p>
          <button type="button" disabled={locked} aria-describedby={`${uid}-confirm`} onClick={() => mutate(current => service.clear({ expectedRevision: current.sessionRevision }), '本会话可选记忆已清除，原历史保持。')}>确认清除本会话记忆</button>
          <button type="button" disabled={busy} onClick={() => setConfirmClear(false)}>取消</button></div>
          : <button type="button" disabled={locked} onClick={() => setConfirmClear(true)}>清除本会话可选记忆…</button>}
      </section>
    </>}
  </section>;
}
