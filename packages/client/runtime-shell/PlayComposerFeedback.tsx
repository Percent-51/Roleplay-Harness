export function PlayComposerFeedback({ draft, cancelNotice }: { draft: string; cancelNotice: string | null }) {
  const count = Array.from(draft).length;
  return <div className="od-stack" data-region="play-composer-feedback"
    style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '8px', gap: '4px' }}>
    <div id="play-composer-help">Enter 发送 · Shift+Enter 换行 · 草稿在本机暂存</div>
    <div id="play-composer-count" aria-live={count > 4000 ? 'polite' : 'off'}>
      {count > 4000 ? `太长了，分几次发（当前 ${count.toLocaleString('zh-CN')} 字）` : `${count.toLocaleString('zh-CN')} 字`}
    </div>
    {cancelNotice && <p role="status" data-region="play-composer-cancel-notice" style={{ margin: 0 }}>{cancelNotice}</p>}
  </div>;
}
