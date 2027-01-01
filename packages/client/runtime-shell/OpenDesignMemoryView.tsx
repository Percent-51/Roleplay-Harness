import type { ReactNode, Ref } from 'react';
import { mascotEmptySrc } from './mascot-empty-data.mjs';
import { OriginalMemoryEmpty } from './OriginalServicesPresentation.tsx';

type Props = {
  scope: { session: { runtime: string; title: string; id: string } | null; ready: boolean; access: boolean; unavailable: string;
    badge: { text: string; cls: string } | null };
  memory: { busy: boolean; error: { message: string; code?: string } | null; status: { enabled: boolean } | null;
    sourceEmpty: boolean; allCount: number; matchedCount: number; filter: string; keyword: string; rows: ReactNode };
  searchRef: Ref<HTMLInputElement>;
  actions: { onPlay: () => void; onReadCurrent: () => void; onToggle: () => void; onRead: () => void;
    onAccess: () => void; onSources: () => void; onFilter: (value: string) => void; onClear: () => void };
};

export function OpenDesignMemoryView({ scope, memory, searchRef, actions }: Props) {
  return <section className="multi-runtime-shell od-memory" aria-label={scope.access ? '补录与授权' : '当前会话公开叙事来源'} aria-busy={memory.busy}>
    <div className="od-memory-body">
      {scope.session && <p className="od-memory-scope"><span>{scope.session.runtime}</span> <strong>{scope.session.title}</strong> · 会话 {scope.session.id}{' '}
        {scope.badge && <span className={`od-memory-status-badge ${scope.badge.cls}`}>{scope.badge.text}</span>}
      </p>}
      {!scope.ready ? <OriginalMemoryEmpty art={mascotEmptySrc} alt="小堡打开汉堡包包查看记忆"
        title={scope.unavailable} action={{ label: '返回游玩', onClick: actions.onPlay }} /> : memory.error ? <div className="memory-card od-mem-alert-card">
        <p role="alert">{memory.error.message}{memory.error.code && <>（{memory.error.code}）</>}</p>
        <button type="button" disabled={memory.busy} onClick={actions.onReadCurrent}>读取当前会话</button>
      </div> : !memory.status || scope.access ? <div className="memory-card od-mem-access-card">
        <p role="status">{memory.busy ? '正在确认记忆请求…' : memory.status ? (memory.status.enabled ? '记忆增强已开启，按需查原档，可能增加等待和用量。' : '记忆增强已关闭，使用原生记忆并保留原端设置。') : '尚未读取当前会话的记忆增强状态。'}</p>
        <p className="od-mem-hint">开关只影响当前档的公开叙事增强；关闭不会取消当前生成或改变原端记忆设置。</p>
        {memory.status ? <button type="button" role="switch" aria-label="记忆增强" aria-checked={memory.status.enabled} data-memory-action="toggle-enhancement"
          className={memory.status.enabled ? undefined : 'mrs-primary'} disabled={memory.busy} onClick={actions.onToggle}>
          {memory.status.enabled ? '关闭记忆增强' : '开启记忆增强'}
        </button> : <button type="button" className="mrs-primary" disabled={memory.busy} onClick={actions.onRead}>读取授权状态</button>}
      </div> : !memory.status.enabled ? <OriginalMemoryEmpty art={mascotEmptySrc} alt="小堡查看未授权记忆"
        title="当前档的记忆增强已关闭，使用原生记忆。" action={{ label: '查看增强开关', onClick: actions.onAccess }} />
        : <div className="memory-list">
        <div className="od-mem-toolbar">
          <button type="button" disabled={memory.busy} onClick={actions.onSources}>读取记忆来源</button>
          {memory.allCount > 0 && <div className="od-mem-search-wrap">
            <input ref={searchRef} type="search" className="od-mem-search-input" aria-label="筛选已读取记忆来源"
              placeholder="筛选说话人或记忆内容…" value={memory.filter} onChange={event => actions.onFilter(event.target.value)} />
            {memory.keyword && <button type="button" className="od-mem-clear-btn" onClick={actions.onClear}>清空</button>}
            <span className="od-mem-count" aria-live="polite">{memory.keyword ? `匹配 ${memory.matchedCount} / ${memory.allCount}` : `共 ${memory.allCount} 条`}</span>
          </div>}
        </div>
        {memory.busy && <p role="status">正在读取记忆来源…</p>}
        {!memory.busy && memory.sourceEmpty && <OriginalMemoryEmpty art={mascotEmptySrc} alt="小堡翻开空的汉堡包包"
          title="当前会话暂无公开叙事来源。" />}
        {!memory.busy && memory.allCount > 0 && memory.matchedCount === 0 && <OriginalMemoryEmpty art={mascotEmptySrc} alt="小堡未找到匹配记忆"
          title={`未找到匹配“${memory.filter.trim()}”的记忆来源`} action={{ label: '清空筛选', onClick: actions.onClear }} />}
        {memory.rows}
      </div>}
    </div>
  </section>;
}
