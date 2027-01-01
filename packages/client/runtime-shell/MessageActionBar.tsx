import { useState } from 'react';
import type { ReactNode } from 'react';
import css from './message-actions.css';

export type MessageActionProps = { messageId: string; isUser: boolean; onCopy?: () => void;
  onEdit?: (button: HTMLButtonElement) => void; onDelete?: () => void; onRetry?: () => void; onFork?: () => void;
  forkLabel?: string; forkBlocked?: boolean; editActionId?: string; editLabel?: string; editBlocked?: boolean; mediaActions?: ReactNode };

/** Published targets and opaque callbacks only; this toolbar never modifies a message or a save. */
export function MessageActionBar({ messageId, isUser, onCopy, onEdit, onDelete, onRetry, onFork,
  forkLabel, forkBlocked = false, editActionId, editLabel, editBlocked = false, mediaActions }: MessageActionProps) {
  const [confirmFork, setConfirmFork] = useState(false);
  return <><style>{css}</style>
    <footer className={`msg-outer-bar message-actions ${isUser ? 'is-user' : 'is-assistant'}`} role="group"
      aria-label={isUser ? '玩家消息操作' : '助手消息操作'} data-message-actions={messageId}>
      {onEdit && <button type="button" className="msg-micro-btn" data-action="edit-msg" data-msg-id={messageId}
        data-play-action={editActionId} disabled={!onEdit || editBlocked} data-slice-unavailable={!onEdit ? 'true' : undefined}
        title={onEdit ? editLabel || '编辑这条消息' : '宿主未提供这条消息的编辑能力'}
        onClick={onEdit ? event => onEdit(event.currentTarget) : undefined}>编辑</button>}
      {onRetry && <button type="button" className="msg-micro-btn" data-action="retry-msg" data-msg-id={messageId}
        disabled={!onRetry || editBlocked} title={onRetry ? isUser ? '使用这条原输入重新提交' : '使用原输入重新生成这条回复' : '宿主未提供这一楼的重生成能力'}
        onClick={onRetry}>{isUser ? '重新提交此楼' : '重新生成'}</button>}
      {onFork && <button type="button" className="msg-micro-btn" data-action="fork-msg" data-msg-id={messageId}
        disabled={!onFork || forkBlocked} title={onFork ? '保留原线，从这里创建新分支' : '当前运行系统未提供分叉能力'}
        onClick={() => setConfirmFork(true)}>从这里分叉</button>}
      {onCopy && <button type="button" className="msg-micro-btn" data-action="copy-msg" data-msg-id={messageId}
        onClick={onCopy} title="复制这条消息的文字">复制</button>}
      {onDelete && <button type="button" className="msg-micro-btn" data-action="delete-msg" data-msg-id={messageId}
        disabled={editBlocked} onClick={onDelete} title="删除或回退到这条消息">删除 / 回退</button>}
      {mediaActions}
    </footer>
    {confirmFork && onFork && <div className="rph-banner" role="group" aria-label="确认准确楼分叉" data-message-id={messageId}>
      <p>{forkLabel || (isUser ? '保留原线，新分支停在此楼前并保留这条输入；不会自动生成。' : '保留原线，新分支包含此楼的正文与已保存状态。')}</p>
      <button type="button" className="btn-secondary" disabled={forkBlocked} onClick={() => setConfirmFork(false)}>取消分叉</button>
      <button type="button" className="btn-primary" disabled={forkBlocked} onClick={() => { setConfirmFork(false); onFork(); }}>确认从此楼分叉</button>
    </div>}
  </>;
}
