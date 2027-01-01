import { useEffect, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { OriginalInspectCard, OriginalInspectCheck, OriginalInspectLaunch } from './OriginalInspectCard.tsx';
import { describeOriginalCardContents, playerDetailReadinessMessage } from './work-detail-contents.mjs';
import contentsCss from './work-detail-contents.css';
import { useWorkDetailsMore } from './WorkDetailsMore.tsx';
import type { WorkDetailsHistoryHost } from './WorkDetailsMore.tsx';
import { sessionProgress, progressText } from './library-progress.mjs';

type Props = {
  card: Omit<ComponentProps<typeof OriginalInspectCard>, 'footer'>;
  contentsService?: { read(scope: { runtimeId: string; workId: string }): Promise<any> };
  contentsScope?: { runtimeId: string; workId: string };
  historyHost?: WorkDetailsHistoryHost;
  onResumeDraft?: (draftId: string) => void;
  launchFeedback?: ReactNode;
  saves: {
    loading: boolean;
    error: string | null | undefined;
    emptyHint: string;
    items: { id: string; label: string; meta: string; chosen: boolean }[];
    unavailableItems?: { id: string; label: string; message: string }[];
    progress?: ReturnType<typeof sessionProgress>;
  };
  actions: {
    onRetry: () => void;
    onChooseSession: (id: string) => void;
    onLaunch: () => void;
    launchDisabled: boolean;
    launchLabel: string;
    onNew?: () => void;
    newDisabled: boolean;
    onRemove?: () => Promise<void>;
    removeDisabled?: boolean;
    removeReason?: string;
  };
};

export function OpenDesignWorkInspectView({ card, saves, actions, launchFeedback, contentsService, contentsScope, historyHost, onResumeDraft }: Props) {
  const more = useWorkDetailsMore({ host: historyHost, workId: contentsScope?.workId ?? card.cardKey, identityKey: card.cardKey, onResume: onResumeDraft,
    onRemove: actions.onRemove, removeDisabled: actions.removeDisabled, removeReason: actions.removeReason });
  const [explanationKey, setExplanationKey] = useState<string | null>(null);
  const [contentRead, setContentRead] = useState<any>(null), [readAttempt, setReadAttempt] = useState(0);
  const currentRead = contentRead?.key === card.cardKey && contentRead?.service === contentsService ? contentRead : null;
  const details = currentRead?.value;
  useEffect(() => {
    if (card.mode !== 'works' || !contentsService || !contentsScope) return;
    let current = true;
    setContentRead({ key: card.cardKey, service: contentsService, phase: 'loading' });
    void contentsService.read(contentsScope).then(result => {
      const value = result.contents ?? describeOriginalCardContents(result.card);
      if (current) setContentRead({ key: card.cardKey, service: contentsService, phase: 'ready', value });
    }).catch(cause => { if (current) setContentRead({ key: card.cardKey, service: contentsService, phase: 'error', error: cause?.message ?? String(cause) }); });
    return () => { current = false; };
  }, [card.mode, card.cardKey, contentsService, contentsScope?.runtimeId, contentsScope?.workId, readAttempt]);
  const missingOpening = card.mode === 'works' && details?.missingOpening;
  const missing = card.mode === 'works' ? details?.missing ?? [] : [];
  const damaged = missingOpening || missing.length > 0;
  const availability = damaged ? { ...card.availability, state: 'damaged', label: '损坏/缺件',
    message: missing.length ? `无法加载：${missing.map(playerDetailReadinessMessage).join('；')}` : '无法加载：缺 开场文本', canOpen: false, externalRuntime: false } : card.availability;
  const contentCheckPending = card.mode === 'works' && contentsService && currentRead?.phase !== 'ready';
  const count = (value: number | null | undefined, unit: string) => value == null ? '未知' : `${value} ${unit}`;
  const contents = <section className="work-contents" data-region="work-contents" aria-label="这张卡有什么">
    <style>{contentsCss}</style>
    <dl><div><dt>人物</dt><dd>{count(details?.characters, '人')}</dd></div>
      <div><dt>世界书</dt><dd>{count(details?.worldbook, '条')}</dd></div>
      <div><dt>正则</dt><dd>{count(details?.regex, '条')}</dd></div>
      <div title="按卡内声明统计，包含嵌套项。"><dt>变量</dt><dd>{details?.variables === 0 ? '无变量' : count(details?.variables, '项')}</dd></div>
      <div><dt>脚本</dt><dd>{details?.scriptDetected === true ? '需要脚本' : details?.scriptDetected === false && !missing.length ? '未检测到' : '未知'}</dd></div>
      {details && Object.hasOwn(details, 'rules') && <div><dt>规则</dt><dd>{count(details.rules, '条')}</dd></div>}
      {details && Object.hasOwn(details, 'facts') && <div><dt>事实</dt><dd>{count(details.facts, '条')}</dd></div>}</dl>
    {!contentsService && <p role="status">暂时无法读取这张卡的完整内容。</p>}
    {contentCheckPending && <p role="status">{currentRead?.phase === 'error' ? `未能读取卡片内容：${currentRead.error}` : '正在读取卡片内容…'}</p>}
    {currentRead?.phase === 'error' && <button type="button" className="btn-secondary" onClick={() => setReadAttempt(value => value + 1)}>重新读取卡片</button>}
    {missingOpening && <p role="alert">无法加载：缺 开场文本。请到工坊补上开场文本后再开始。</p>}
    {missing.length > 0 && <p role="alert" data-region="work-contents-missing">{availability.message}</p>}
  </section>;
  const external = card.mode === 'works' && availability?.externalRuntime;
  const progress = progressText(saves.progress ?? sessionProgress(null));
  return <OriginalInspectCard {...card} more={card.mode === 'works' ? more.trigger : undefined} availability={availability} contents={<>{contents}{card.mode === 'works' && more.contents}</>} footer={<>
    <div className="inspect-panel-meta-line">
      <span>运行底座：{card.systemName}</span>
      <span>·</span>
      <span>{availability?.label ?? (card.isReady ? '底座已就绪' : '底座未就绪')}</span>
    </div>
    {card.mode === 'works' && availability && <p data-region="work-readiness-description">{playerDetailReadinessMessage(availability.message)}</p>}
    {card.mode === 'works' && <section data-region="work-progress-summary" aria-label="所选存档进度摘要">
      <span className="inspect-section-label">进度摘要 · 所选存档</span>
      {saves.loading ? <p role="status">正在读取存档统计…</p> : saves.error ? <p role="alert">{saves.error}</p> :
        <dl className="inspect-panel-meta-line"><div><dt>轮数</dt><dd>{progress.turns}</dd></div>
          <div><dt>消息</dt><dd>{progress.messages}</dd></div><div><dt>{progress.timeLabel}</dt><dd>{progress.lastTime}</dd></div>
          <div><dt>当前进度</dt><dd>{progress.progress}</dd></div></dl>}
    </section>}
    {external && <details className="work-runtime-explanation" data-region="work-runtime-explanation" open={explanationKey === card.cardKey}
      onToggle={event => { if (event.currentTarget.open !== (explanationKey === card.cardKey)) setExplanationKey(event.currentTarget.open ? card.cardKey : null); }}>
      <summary>运行说明</summary><p>完整游玩需要原运行环境。本包的开场查看不提供后续发送与生成；请在原运行环境继续游玩，角色卡仍保留。</p>
    </details>}
    {(availability?.canOpen ?? card.isReady) ? (
      <div className="inspect-panel-greetings">
        <span className="inspect-section-label">已有存档会话{!saves.loading && !saves.error && `（${saves.items.length}）`}</span>
        {saves.loading && <p className="rph-session-status" role="status">正在读取已有会话…</p>}
        {saves.error && (
          <div className="rph-session-error" role="alert">
            <span>{saves.error}</span>
            <button type="button" className="btn-secondary" onClick={actions.onRetry}>重试</button>
          </div>
        )}
        {!saves.loading && !saves.error && saves.items.length === 0 && (
          <p className="rph-session-status">{saves.emptyHint}</p>
        )}
        {!saves.loading && saves.items.length > 0 && (
          <div className="greeting-pill-list" role="radiogroup" aria-label="选择已有会话">
            {saves.items.map(row => (
              <button
                key={row.id}
                type="button"
                className={`greeting-pill-btn${row.chosen ? ' is-selected' : ''}`}
                data-action="select-real-session"
                data-session-id={row.id}
                aria-pressed={row.chosen}
                onClick={() => actions.onChooseSession(row.id)}
              >
                <span className="od-truncate">{row.label}</span>
                <span className="story-pop-save-meta">{row.meta}</span>
                {row.chosen && <OriginalInspectCheck />}
              </button>
            ))}
          </div>
        )}
        {!saves.loading && (saves.unavailableItems ?? []).map(row => <div key={row.id} data-region="unavailable-session" data-session-id={row.id}>
          <p><span>{row.label}</span> · 未能恢复</p>
          <p role="status">{row.message}</p>
        </div>)}
      </div>
    ) : (
      <div className="inspect-missing-box">
        {availability?.message ? card.mode === 'works' ? playerDetailReadinessMessage(availability.message) : availability.message : <>运行系统 <strong>{card.systemName}</strong> 当前未就绪，暂不能进入游玩。请在「扩展 → 运行系统」查看状态。</>}
      </div>
    )}
    {launchFeedback}
    <div className="rph-inspect-actions-row">
      {(external || !damaged && ((availability?.canOpen ?? card.isReady) || ['needs-runtime', 'checking'].includes(availability?.state ?? '')))
        && <OriginalInspectLaunch cardKey={card.cardKey} disabled={!external && (actions.launchDisabled || Boolean(contentCheckPending))} onLaunch={external ? () => setExplanationKey(card.cardKey) : actions.onLaunch} label={external ? '查看运行说明' : card.mode === 'works' && ['playable','damaged'].includes(availability?.state ?? '') && !saves.items.length ? '开始游玩' : actions.launchLabel} />}
      {card.mode === 'works' && card.onWorkshop && <button type="button" className="btn-secondary" data-action="edit-card-workshop" onClick={card.onWorkshop} title={card.workshopLabel}>改卡（工坊）</button>}
      {actions.onNew && (
        <button type="button" className="btn-secondary rph-inspect-new-btn" data-action="launch-card-new"
          disabled={actions.newDisabled || Boolean(damaged || contentCheckPending)} onClick={actions.onNew}>新开会话</button>
      )}
    </div>
  </>} />;
}
