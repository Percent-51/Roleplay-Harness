import css from './play-navigation.css';

export function PlayBreadcrumbs({ title, sessionName, sessionId, onLibrary }: {
  title: string; sessionName: string; sessionId: string; onLibrary: () => void;
}) {
  return <><style>{css}</style><nav className="play-breadcrumbs" aria-label="游玩位置" data-region="play-breadcrumbs">
    <ol><li><button type="button" data-action="play-breadcrumb-library" onClick={onLibrary}>作品库</button></li>
      <li><span>{title}</span></li><li><span aria-current="page" title={sessionId}>当前会话：{sessionName}</span></li></ol>
  </nav></>;
}
