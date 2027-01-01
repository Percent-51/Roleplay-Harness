import { useEffect, useId, useRef, useState } from 'react';
import guideCss from './quick-start-guide.css';
import { QUICK_START_KEY, QUICK_START_STEPS, advanceQuickStartProgress,
  readQuickStartProgress, shouldOpenQuickStart } from './first-launch-guide.mjs';

type Progress = { version: number; step: number; dismissed: boolean; completed: boolean };
type Props = {
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  inSettings?: boolean;
  navigate: (target: 'settings' | 'works') => unknown | Promise<unknown>;
  onImport?: (trigger: HTMLButtonElement) => unknown | Promise<unknown>;
  modelConfigured?: boolean;
  credentialRetention?: 'process';
  cardImported?: boolean;
  reopenToken?: number;
  visible?: boolean;
};

/** Modeless directions only; model/card facts and real destination actions belong to the host. */
export function QuickStartGuide({ storage, inSettings = false, navigate, onImport, modelConfigured, credentialRetention,
  cardImported, reopenToken = 0, visible = true }: Props) {
  const titleId = useId();
  const [initial] = useState(() => readQuickStartProgress(storage));
  const [progress, setProgress] = useState<Progress>(initial.progress);
  const progressRef = useRef(progress);
  const [mode, setMode] = useState<'expanded' | 'collapsed' | 'closed'>(() =>
    shouldOpenQuickStart(initial.progress, modelConfigured) ? 'expanded' : 'closed');
  const autoDecided = useRef(modelConfigured !== undefined);
  const [readError, setReadError] = useState(Boolean(initial.error));
  const [saveError, setSaveError] = useState(false);
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const actionEpoch = useRef(0);
  const actionGuard = useRef(false);
  const lastReopen = useRef(reopenToken);
  const remember = (next: Progress) => {
    progressRef.current = next;
    setProgress(next);
    try { storage.setItem(QUICK_START_KEY, JSON.stringify(next)); setSaveError(false); setReadError(false); }
    catch { setSaveError(true); }
  };
  const retireAction = () => { actionEpoch.current++; actionGuard.current = false; setBusy(false); setActionError(''); };
  const reopen = () => {
    retireAction(); autoDecided.current = true;
    remember(advanceQuickStartProgress(progressRef.current, { modelConfigured, cardImported }));
    setMode('expanded');
  };
  const close = (completed = false) => {
    retireAction(); autoDecided.current = true;
    remember({ ...progressRef.current, dismissed: true, ...(completed ? { completed: true, step: 2 } : {}) });
    setMode('closed');
  };
  useEffect(() => {
    const next = advanceQuickStartProgress(progressRef.current, { modelConfigured, cardImported });
    if (next !== progressRef.current) remember(next);
    if (!autoDecided.current && modelConfigured !== undefined) {
      autoDecided.current = true;
      setMode(shouldOpenQuickStart(progressRef.current, modelConfigured) ? 'expanded' : 'closed');
    }
  }, [modelConfigured, cardImported]);
  useEffect(() => {
    if (lastReopen.current !== reopenToken) { lastReopen.current = reopenToken; reopen(); }
  }, [reopenToken]);
  useEffect(() => () => { actionEpoch.current++; actionGuard.current = false; }, []);

  const current = QUICK_START_STEPS[progress.step];
  const launch = async (trigger: HTMLButtonElement) => {
    if (actionGuard.current || current.target === 'import' && !onImport) return;
    const epoch = ++actionEpoch.current;
    actionGuard.current = true; setBusy(true); setActionError('');
    try {
      const accepted = await (current.target === 'import' ? onImport!(trigger)
        : navigate(current.target as 'settings' | 'works'));
      if (actionEpoch.current !== epoch) return;
      if (accepted === false) { setActionError('页面还未打开，请处理当前操作后再试。'); return; }
      remember({ ...progressRef.current, dismissed: true });
      setMode('collapsed');
    } catch (error) {
      if (actionEpoch.current === epoch) setActionError(error instanceof Error ? error.message : String(error));
    } finally {
      if (actionEpoch.current === epoch) { actionGuard.current = false; setBusy(false); }
    }
  };
  const selectStep = (step: number) => {
    setActionError(''); remember({ ...progressRef.current, step });
  };
  if (!visible) return null;
  return <>
    <style>{guideCss}</style>
    {inSettings && <button type="button" className="rph-guide-help btn-secondary" data-action="reopen-quick-start"
      onClick={reopen}>再看看引导</button>}
    {saveError && mode !== 'expanded' && <p className="rph-guide-storage-note" role="status">引导进度未能保存，下次可能再次提示。</p>}
    {mode === 'collapsed' && <div className="rph-guide-resume" aria-label="继续首次使用引导">
      <button type="button" className="btn-secondary" onClick={reopen}>继续引导 · 第 {progress.step + 1} 步</button>
      <button type="button" className="rph-guide-close" onClick={() => close()}>先跳过</button>
    </div>}
    {mode === 'expanded' && <aside className="rph-quick-start" role="dialog" aria-modal="false" aria-labelledby={titleId}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
      <header><p className="rph-guide-eyebrow">第一次来？从这里开始</p>
        <button type="button" onClick={() => close()} className="rph-guide-close">先跳过</button></header>
      <nav className="rph-guide-steps" aria-label="上手步骤">
        {QUICK_START_STEPS.map((item, index) => <button key={item.target} type="button" disabled={busy}
          aria-current={index === progress.step ? 'step' : undefined} onClick={() => selectStep(index)}>
          <span aria-hidden="true">{index + 1}</span>{item.title}
        </button>)}
      </nav>
      <h2 id={titleId}>{current.title}</h2>
      {progress.step === 0 && modelConfigured === undefined && <p role="status" data-region="quick-start-model-uncertain">看起来还没配置，要不要先看一下</p>}
      <p>{current.text}{progress.step === 0 && credentialRetention === 'process'
        ? ' Key 只在本次运行有效，重启后需要再填一次。' : ''}</p>
      {progress.step === 0 && <p className="rph-guide-note">可以先浏览；开始游玩前会提醒你配置模型。</p>}
      {current.target === 'import' && !onImport && <p className="rph-guide-note" role="status">导入入口还未接通，请从作品库的导入按钮进入。</p>}
      {readError && <p role="status">上次引导进度未能读取；可以从当前步骤继续或跳过。</p>}
      {saveError && <p role="status">引导进度未能保存，其它操作不受影响。</p>}
      {actionError && <p role="alert">{actionError}</p>}
      <p className="rph-guide-progress">第 {progress.step + 1} 步，共 3 步</p>
      <div className="rph-guide-actions">
        <button type="button" className="btn-primary" disabled={busy || current.target === 'import' && !onImport}
          onClick={event => { void launch(event.currentTarget); }}>{busy ? '正在打开…' : current.action}</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => {
          if (progress.step === 2) close(true); else selectStep(progress.step + 1);
        }}>{progress.step === 2 ? '完成引导' : '下一步'}</button>
      </div>
    </aside>}
  </>;
}
