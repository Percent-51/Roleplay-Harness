import { useEffect, useState } from 'react';
export function PlayArchiveExport({ sessions, busy, onExport, completeWork = false }: { sessions: Array<{ sessionId: string; title?: string }>; busy: boolean;
  onExport: (sessionIds?: string[]) => unknown; completeWork?: boolean }) {
  const [selected, setSelected] = useState<string[]>([]);
  const ids = sessions.map(row => row.sessionId).join('\n');
  useEffect(() => setSelected(previous => previous.filter(id => sessions.some(row => row.sessionId === id))), [ids]);
  if (completeWork) return <button type="button" className="btn-secondary" disabled={busy} onClick={() => onExport()}
    data-action="export-current-save" title="先保存退出，再导出原卡与全部聊天分支">保存退出并导出完整作品 ZIP</button>;
  return <><button type="button" className="btn-secondary" disabled={busy} onClick={()=>onExport()}
    data-action="export-current-save">{busy?'正在处理存档…':'导出当前完整存档'}</button>
  {sessions.length > 0 && <details className="rph-play-diag"><summary>批量导出此作品存档</summary>
    <fieldset disabled={busy} style={{ border: 0, padding: 0 }}><legend>选择会话 / 分支</legend>
      {sessions.map(row => <label key={row.sessionId} style={{ display: 'block', padding: '8px 0' }}>
        <input type="checkbox" checked={selected.includes(row.sessionId)} onChange={event => setSelected(previous => event.target.checked
          ? [...previous, row.sessionId] : previous.filter(id => id !== row.sessionId))} /> {row.title || row.sessionId}
      </label>)}
      <button type="button" className="btn-secondary" disabled={!selected.length} onClick={() => onExport(selected)}>导出所选完整存档</button>
    </fieldset>
  </details>}</>;
}

/** Only the public fixed-runtime declaration is displayed; no reader readiness is inferred. */
export function ArchiveRuntimeRequirements({ archive, deliveryState = 'requested' }: { archive: any; deliveryState?: string }) {
  const dependency = archive?.runtimeDependency;
  const runtime = dependency?.runtime;
  const safeToken = (value: unknown) => typeof value === 'string' && /^[a-z0-9][a-z0-9._+-]{0,63}$/i.test(value);
  const version = runtime?.id === 'sillytavern' && safeToken(runtime.version) ? runtime.version : null;
  const plugins = Array.isArray(dependency?.plugins) ? dependency.plugins.filter((row: any) => safeToken(row?.id) && safeToken(row?.version)) : [];
  return <div className="rph-banner" role="status" data-region="archive-runtime-requirements">
    <div className="rph-banner-body">
      <strong>{deliveryState === 'saved' ? '存档已保存退出，完整 ZIP 已保存到本地文件' : deliveryState === 'requested' ? '存档已保存退出，已请求浏览器下载完整 ZIP' : '存档已保存退出，完整 ZIP 已生成但文件尚未保存'}</strong>
      <span>{deliveryState === 'saved' ? '文件写入已完成。' : deliveryState === 'requested' ? '请在浏览器下载列表确认保存。' : '请重试下载或直接保存到本地文件。'}作品数据与全部聊天分支由原存档工具打包。</span>
      <span>{version ? `运行要求：SillyTavern ${version}` : '此存档需要匹配的 SillyTavern 固定运行环境。'}
        {plugins.length ? `；${plugins.map((row: any) => `${row.id} ${row.version}`).join('、')}` : ''}</span>
      <span>本页面没有检查恢复环境或挂回游玩。恢复时环境匹配只表示原读取器匹配；环境缺失或不兼容时保留数据与原错误，不宣告可玩。</span>
    </div>
  </div>;
}
