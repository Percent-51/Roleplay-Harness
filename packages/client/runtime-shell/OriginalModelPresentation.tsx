// 由 project-original-models.mjs 从 OpenDesign 原模型设置模板生成。
import type { CSSProperties, FormEventHandler, ReactNode } from 'react';

export const originalModelTabs = [
          { key: "endpoints", label: "接口与密钥" },
          { key: "slots", label: "模型槽位" }
        ] as const;

export function OriginalModelTab({ id, label, selected, onSelect }: { id: string; label: string; selected: boolean; onSelect: () => void }) {
  return <button type="button" className="subtab-btn" role="tab" data-subtab={id} aria-selected={selected} onClick={onSelect}>{label}</button>;
}

export function OriginalModelSlots({ defaultApplicationAvailable = false, catalogAvailable = false }: { defaultApplicationAvailable?: boolean; catalogAvailable?: boolean } = {}) {
  return null;
}

export function OriginalConnectionForm({ status, onSubmit, providerOptions, providerId, onProvider, endpoint, endpointWritable, onEndpoint, keyStatus, keyWritable, secretDraft, onSecret, onDiscover, body, onReload, showSave = false, saveDisabled = true, saveLabel = '保存接口配置', busy = false }: { status?: ReactNode; onSubmit: FormEventHandler<HTMLFormElement>; providerOptions?: ReactNode; providerId: string; onProvider: (id: string) => void; endpoint?: string; endpointWritable?: boolean; onEndpoint: (value: string) => void; keyStatus?: string; keyWritable?: boolean; secretDraft: string; onSecret: (value: string) => void; onDiscover?: () => void; body?: ReactNode; onReload?: () => void; showSave?: boolean; saveDisabled?: boolean; saveLabel?: string; busy?: boolean }) {
  return (
        <form onSubmit={onSubmit} className="clean-panel od-stack" style={{ '--od-gap': '18px' } as CSSProperties}>
          {status}
          {providerOptions && <>
          <div className="form-field">
            <label className="form-label" htmlFor="set-model-provider">宿主模型接口</label>
            <select id="set-model-provider" className="form-select" value={providerId} disabled={busy} onChange={event => onProvider(event.target.value)}>
              {providerOptions}
            </select>
          </div>
          </>}
          {keyStatus && <>
          {endpoint !== undefined || onDiscover ? <>
          <div className="form-field">
            <label className="form-label" htmlFor={endpoint !== undefined ? "set-model-endpoint" : undefined}>接口地址 (API Endpoint)</label>
            <div className="od-row" style={{ gap: '8px', flexWrap: 'nowrap' }}>
              {endpoint !== undefined && <input id="set-model-endpoint" className="form-input" style={{ flex: 1 }} type="url" autoComplete="off" value={endpoint} onChange={event => onEndpoint(event.target.value)} readOnly={!endpointWritable} disabled={busy} />}
              {onDiscover && <button type="button" className="btn-secondary od-nowrap" disabled={busy} onClick={onDiscover}>获取模型列表</button>}
            </div>
          </div>
          </> : null}
          <div className="form-field">
            <label className="form-label" htmlFor={keyWritable ? "set-model-key" : undefined}>访问密钥 (API Key)</label>
            <span className="form-hint">{keyStatus}</span>
            {keyWritable && <input id="set-model-key" className="form-input" type="password" autoComplete="new-password" value={secretDraft} onChange={event => onSecret(event.target.value)} disabled={busy} placeholder="留空则保留原密钥" />}
          </div>
          </>}
          {body}
          {(onReload || showSave) && <>
          <div className="od-row" style={{ justifyContent: 'flex-end', gap: '8px' }}>
            {onReload && <button type="button" className="btn-secondary" disabled={busy} onClick={onReload}>重新读取设置</button>}
            {showSave && <button type="submit" className="btn-primary" disabled={saveDisabled}>{saveLabel}</button>}
          </div>
          </>}
        </form>
  );
}
