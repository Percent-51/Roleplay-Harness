// 由 project-original-workshop-fields.mjs 从 OpenDesign 原编辑、世界书与专用面板生成。
import { useState } from 'react';
import type { CSSProperties } from 'react';

type WorkbenchFields = { scopeKey?: string; getWorldbookFields?: () => WorldbookField[]; current: boolean; busy: boolean; status: string; getField: (id: string) => { available: boolean; editable: boolean; value: string }; setField: (id: string, value: string) => void };
type FieldProps = { workbench?: WorkbenchFields; onOpenAssistant?: () => void; page: string; tab: string; label: string; title?: string; description?: string; advanced: boolean; onToggleAdvanced: () => void };

function OriginalEditor({ label, title, description, workbench, onOpenAssistant }: FieldProps) {
  const absent = { available: false, editable: false, value: '' };
  const persona = workbench?.getField('description') ?? absent;
  const opening = workbench?.getField('first_mes') ?? absent;
  return (
<section className="clean-panel od-stack" style={{ "--od-gap": "16px" } as CSSProperties}>
            <div className="od-row" style={{ "justifyContent": "space-between" } as CSSProperties}>
              <strong style={{ "fontSize": "16px" } as CSSProperties}>{title ? title + " · " + label : label}</strong>
              {onOpenAssistant && <button type="button" className="btn-primary" data-action="save-workshop-card" disabled={workbench?.busy} onClick={onOpenAssistant} aria-describedby="workshop-editor-status">{workbench?.current ? '继续预览与确认' : '在制作助手读取原卡'}</button>}
            </div>
            <p id="workshop-editor-status" role="status">{workbench?.status ?? '作品标题与简介来自目录；原卡字段读取与保存尚未接入。'}</p>

            <div className="form-field">
              <label className="form-label" htmlFor="ws-edit-title">作品标题</label>
              <input id="ws-edit-title" className="form-input" type="text" value={title ?? ""} readOnly />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="ws-edit-synopsis">作品简介</label>
              <textarea id="ws-edit-synopsis" className="form-textarea" style={{ "minHeight": "70px" } as CSSProperties} value={description ?? ""} readOnly />
            </div>

              {persona.available && <div className="form-field">
                <label className="form-label" htmlFor="ws-edit-persona">角色核心设定 (Persona)</label>
                <textarea id="ws-edit-persona" className="form-textarea" value={persona.value} readOnly={!persona.editable} onChange={event => workbench?.setField('description', event.target.value)} />
              </div>}
              {opening.available && <div className="form-field">
                <label className="form-label" htmlFor="ws-edit-firstmes">主开场白 (First Message)</label>
                <textarea id="ws-edit-firstmes" className="form-textarea" value={opening.value} readOnly={!opening.editable} onChange={event => workbench?.setField('first_mes', event.target.value)} />
              </div>}
          </section>
  );
}

type WorldbookField = { fieldId: string; pointer: string; impact: string; available: boolean; editable: boolean; value: string };

function OriginalWorldbookRow({ entry, open, onToggle, onChange, onOpenAssistant, busy }: { entry: WorldbookField; open: boolean; onToggle: () => void; onChange: (value: string) => void; onOpenAssistant?: () => void; busy: boolean }) {
  return (
                <div style={{ "borderBottom": "1px solid var(--border-subtle)" } as CSSProperties}>
                  <div className="list-row" style={{ "borderBottom": "0" } as CSSProperties}>
                    <button type="button" className="od-field od-fill" style={{ "textAlign": "left" } as CSSProperties} data-action="toggle-wb-drawer" data-wb-id={entry.fieldId} aria-expanded={open} onClick={onToggle}>
                      <span style={{ "fontSize": "14px", "fontWeight": "600" } as CSSProperties}>[正文] {entry.impact || entry.fieldId}</span>
                      <span style={{ "fontSize": "12px", "color": "var(--text-muted)" } as CSSProperties}>触发配置与启用状态未读取</span>
                    </button>
                    <div className="od-row od-fixed" style={{ "--od-gap": "12px" } as CSSProperties}>
                      <button type="button" className="icon-btn" data-action="toggle-wb-drawer" data-wb-id={entry.fieldId} aria-label={open ? "收起正文" : "展开正文"} onClick={onToggle}>{open ? <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg> : <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>}</button>
                    </div>
                  </div>
                  <div className="fold-content" style={{ "background": "var(--bg-surface)" } as CSSProperties} hidden={!open}>
                    <div className="od-stack" style={{ "--od-gap": "12px" } as CSSProperties}>
                      <div className="form-field">
                        <label className="form-label" htmlFor={`wb-body-${entry.fieldId}`}>注入内容 / 替换模板</label>
                        <textarea id={`wb-body-${entry.fieldId}`} className="form-textarea" style={{ "minHeight": "80px" } as CSSProperties} value={entry.value} disabled={!entry.available} readOnly={!entry.editable} onChange={event => onChange(event.target.value)} />
                      </div>
                      <div className="od-row" style={{ "justifyContent": "flex-end" } as CSSProperties}>
                        {onOpenAssistant && <button type="button" className="btn-primary" data-action="save-wb-entry" data-wb-id={entry.fieldId} disabled={busy} onClick={onOpenAssistant}>继续预览与确认</button>}
                      </div>
                    </div>
                  </div>
                </div>
  );
}

function OriginalWorldbookFields({ workbench, onOpenAssistant, label }: FieldProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const entries = workbench?.current ? (workbench.getWorldbookFields?.() ?? []).filter(entry => entry.available) : [];
  return (
<div className="od-stack" style={{ "--od-gap": "16px" } as CSSProperties}>
          <div className="od-row" style={{ "justifyContent": "space-between" } as CSSProperties}>
            <span style={{ "fontSize": "13px", "color": "var(--text-secondary)" } as CSSProperties}>仅显示当前工作副本已公开的世界书正文；点击条目展开。</span>
          </div>
          
    {!entries.length ? <div className="list-card"><div className="list-row"><div className="od-field od-fill">
      <strong>{label}</strong><span role="status">{workbench?.current ? '此作者项目未提供完整世界书。ST 与旧卡请在世界书标签编辑完整工作副本；Agent-Tavern 的任意位置与深度仅原生。' : workbench?.status ?? '先在制作助手定位当前作品并读取独立工作副本。'}</span>
      {onOpenAssistant && <button type="button" className="btn-secondary" disabled={workbench?.busy} onClick={onOpenAssistant}>前往制作助手</button>}
    </div></div></div> : <div className="list-card">
      {entries.map(entry => <OriginalWorldbookRow key={entry.fieldId} entry={entry} open={openId === entry.fieldId}
        onToggle={() => setOpenId(previous => previous === entry.fieldId ? null : entry.fieldId)}
        onChange={value => workbench?.setField(entry.fieldId, value)} onOpenAssistant={onOpenAssistant} busy={Boolean(workbench?.busy)} />)}
    </div>}
  </div>);
}

export function OriginalWorkshopFields(props: FieldProps) {
  const { page, tab } = props;
  if (tab === 'worldbook') return <OriginalWorldbookFields key={props.workbench?.scopeKey ?? 'unread'} {...props} />;
  if (page === 'coop' || ['regex', 'uitemplate', 'mvu', 'guide', 'preset', 'triggers'].includes(tab)) return null;
  return <OriginalEditor {...props} />;
}
