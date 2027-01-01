// 由 project-original-island-popovers.mjs 从 OpenDesign 原输入岛浮层生成。
import type { CSSProperties, ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';

export const originalModelArrow = {"open":"<svg class=\"od-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.75\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m6 9 6 6 6-6\"/></svg>","closed":"<svg class=\"od-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.75\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m18 15-6-6-6 6\"/></svg>"};
export const islandToolIds = ['tool-branch', 'tool-card-script'] as const;

export function OriginalIslandTool({ panel, cardScript, runtimeName, hasPlay, onOpenSaves, savesState, savedRows, hasSaves, savesBusy, onReloadSaves, onCreateBranch, branchDescription }: { panel: string; cardScript?: ReactNode; runtimeName?: string; hasPlay: boolean; onOpenSaves: () => void; savesState?: 'idle' | 'loading' | 'ready' | 'error'; savedRows?: ReactNode; hasSaves?: boolean; savesBusy?: boolean; onReloadSaves?: () => void; onCreateBranch?: () => void; branchDescription?: string }) {
  if (panel === 'tool-card-script') return <>{cardScript ?? null}</>;
  if (panel === 'tool-branch') return (
<div className="od-stack" style={{ "--od-gap": "10px" } as CSSProperties}>
          <div className="od-row" style={{ "justifyContent": "space-between" } as CSSProperties}>
            <strong style={{ "fontSize": "13px" } as CSSProperties}>剧情分支存档线</strong>
            {onCreateBranch && <button type="button" className="btn-secondary" style={{ "minHeight": "44px", "padding": "0 8px", "fontSize": "12px" } as CSSProperties} disabled={savesBusy} onClick={onCreateBranch} aria-describedby="tool-branch-availability"><svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg><span>新建分叉</span></button>}
          </div>
          <div className="od-stack" style={{ "--od-gap": "4px" } as CSSProperties}>
            <p id="tool-branch-availability" role="status">{onCreateBranch ? branchDescription ?? '保存当前档后创建并进入新分支；原线保留，不会自动生成。' : savesState === undefined ? '当前客户端尚未连接剧情分叉。' : '当前底座未提供分叉；以下为当前作品已有存档。'}</p>
            {savesState !== undefined && (hasPlay ? <>
              {(savesState === 'idle' || savesState === 'loading') && <p className="rph-session-status" role="status">正在读取当前作品存档…</p>}
              {savesState === 'error' && <div className="rph-session-error" role="alert">
                <span>读取当前作品存档失败。</span>
                {onReloadSaves && <button type="button" className="btn-secondary" disabled={savesBusy} onClick={onReloadSaves}>重试</button>}
              </div>}
              {savesState === 'ready' && (hasSaves ? <div className="story-pop-saves-list">{savedRows}</div> : <p className="rph-session-status" role="status">当前作品暂无可继续的存档。</p>)}
            </> : <p className="rph-session-status" role="status">当前尚未打开作品会话。</p>)}
{hasPlay && <button type="button" className="menu-item-btn" onClick={onOpenSaves}>
                <div className="od-field od-fill">
                  <span style={{ "fontSize": "13px", "fontWeight": "500" } as CSSProperties}>查看当前作品存档</span>
                  <span style={{ "fontSize": "11px", "color": "var(--text-muted)" } as CSSProperties}>从存档列表继续，不创建分叉</span>
                </div>
              </button>}
          </div>
        </div>
  );
  return null;
}

export function OriginalModelQuick({ onSettings, service, selection, onSelect, turnMode = 'auto', onTurnMode }: { onSettings: () => void; service?: any;
  selection?: { provider: string; model: string } | null; onSelect?: (value: { provider: string; model: string } | null) => void;
  turnMode?: string; onTurnMode?: (mode: string) => void }) {
  const [catalog, setCatalog] = useState<any>(null), [loading, setLoading] = useState(false), [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const load = async (initial = false) => {
    if ((!initial && loading) || typeof service?.readCatalog !== 'function') return;
    const token = ++generation.current; setLoading(true); setError(null);
    try {
      const result = await service.readCatalog();
      if (token !== generation.current) return;
      if (result?.ok !== true) { setCatalog(null); setError(result?.message || result?.error?.message || '模型目录未读出，请重新读取。'); return; }
      if (!Array.isArray(result.value) && !Array.isArray(result.value?.groups)) {
        setCatalog(null); setError('宿主未返回有效模型目录，请重新读取。'); return;
      }
      setCatalog(result.value);
    } catch (error: any) { if (token === generation.current) { setCatalog(null); setError(error?.message || '模型目录未读出，请重新读取。'); } }
    finally { if (token === generation.current) setLoading(false); }
  };
  useEffect(() => {
    generation.current++; setCatalog(null); setLoading(false); setError(null);
    void load(true);
    return () => { generation.current++; };
  }, [service]);
  const options = (Array.isArray(catalog) ? catalog.map((row: any) => ({
    provider: row.provider, model: row.model, label: `${row.provider} / ${row.model}`,
  })) : (catalog?.groups ?? []).flatMap((group: any) => (group.models ?? []).map((model: any) => ({
    provider: group.id, model: model.id, label: `${group.name || group.id} / ${model.name || model.id}`,
  })))).filter((row: any) => typeof row.provider === 'string' && row.provider && typeof row.model === 'string' && row.model
    && (!Array.isArray(catalog?.routableProviders) || catalog.routableProviders.includes(row.provider)));
  const defaultRoute = catalog?.defaultRoute ?? catalog?.default;
  const effective = selection ?? defaultRoute;
  const bound = effective && options.some((row: any) => row.provider === effective.provider && row.model === effective.model);
  const available = typeof service?.readCatalog === 'function';
  const directoryFailed = !options.length && !!catalog?.failures?.length;
  return (
<div className="od-stack" style={{ "--od-gap": "14px" } as CSSProperties}>
            {onTurnMode && <div className="form-field">
              <label className="form-label" htmlFor="quick-turn-mode">下一次行动的运行档位</label>
              <select id="quick-turn-mode" className="form-select" value={turnMode} onChange={event => onTurnMode(event.target.value)}>
                <option value="auto">自动（默认）</option><option value="fast">轻快</option><option value="standard">标准</option><option value="deep">深度</option>
              </select><p>仅作用于此会话的后续行动，不改变正在运行的这一轮或永久默认。</p>
            </div>}
            {onSelect && available && <div className="form-field">
              <label className="form-label" htmlFor="quick-model-select">下一轮对话模型</label>
              <select id="quick-model-select" className="form-select" disabled={!onSelect || loading || !options.length || !!error}
                value={selection ? JSON.stringify(selection) : ''} onChange={event => onSelect?.(event.target.value ? JSON.parse(event.target.value) : null)}>
                <option value="">{loading ? '正在读取模型…' : catalog === null ? '模型目录未确认' : directoryFailed ? '模型目录读取失败' : !options.length ? '尚未配置模型' : defaultRoute ? '继承主模型' : '选择已配置模型'}</option>
                {selection && !options.some((row: any) => row.provider === selection.provider && row.model === selection.model)
                  && <option value={JSON.stringify(selection)}>{selection.provider} / {selection.model}（原选择不可用）</option>}
                {options.map((row: any) => <option key={JSON.stringify([row.provider, row.model])} value={JSON.stringify({ provider: row.provider, model: row.model })}>{row.label}</option>)}
              </select>
              {typeof service?.readCatalog === 'function' && <button type="button" className="btn-secondary" disabled={loading} onClick={() => void load()}>{loading ? '正在读取…' : '读取已配置模型'}</button>}
              <p role="status">{loading ? '正在读取模型目录…' : error ? '模型目录未确认。' : !available ? '当前宿主未提供模型目录。'
                : catalog === null ? '模型目录未确认。' : directoryFailed ? '未能读取可用模型，请重新读取。' : !options.length ? '尚未配置模型'
                : bound ? `已绑定：${effective.provider} / ${effective.model}` : selection ? '原选择不可用，请重新选择模型。' : '请选择已配置模型。'}</p>
              <p>选择作用于下一条发送，不改变正在生成的回复。</p>
              {(catalog?.failures ?? []).map((failure: any) => <p role="alert" key={failure.id}>{failure.name || failure.id}：{failure.message}</p>)}
              {error && <p role="alert">{error}</p>}
            </div>}
            <div className="form-field">
              <div className="od-row" style={{ "justifyContent": "space-between" } as CSSProperties}>
                <span className="form-label">采样温度 (Temperature)</span>
                <span className="od-nowrap" style={{ "fontSize": "12px", "color": "var(--accent)", "fontFamily": "var(--font-mono)" } as CSSProperties} id="quick-temp-val">—</span>
              </div>
            </div>
            <button type="button" className="btn-secondary" onClick={onSettings}>打开模型与密钥设置</button>
          </div>
  );
}

// 菜单行、选中粗体与勾选图标直接来自 OpenDesign tool-branch 原模板。
export function OriginalIslandSaveRow({ sessionId, name, meta, active, busy, onChoose }: { sessionId: string; name: string; meta: string; active: boolean; busy: boolean; onChoose: () => void }) {
  return (
<button type="button" className="menu-item-btn" data-action="island-switch-save" data-session-id={sessionId} aria-current={active ? "true" : undefined} disabled={busy} onClick={onChoose}>
                <div className="od-field od-fill">
                  <span style={{ "fontSize": "13px", "fontWeight": active ? "600" : "400" } as CSSProperties}>{name}</span>
                  <span style={{ "fontSize": "11px", "color": "var(--text-muted)" } as CSSProperties}>{meta}</span>
                </div>
                {active && <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>}
              </button>
  );
}
