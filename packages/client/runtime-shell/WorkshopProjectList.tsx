import { Fragment } from 'react';

export type CorruptedDraft = { projectId: string; error: { code: string; message: string; retryable: false } };

/** 宿主明确报告的关闭坏稿只作诊断；此处不提供项目操作入口。 */
export function WorkshopDraftDiagnostics({ drafts }: { drafts: CorruptedDraft[] }) {
  if (drafts.length === 0) return null;
  return <div className="od-ws-draft-diagnostics" role="group" aria-label="关闭草稿诊断" data-region="od-ws-draft-list-diagnostics">
    <p role="status">有 {drafts.length} 份关闭草稿暂不能续写</p>
    <ul>{drafts.map(draft => <li key={draft.projectId} data-draft-diagnostic={draft.projectId}>
      <p>项目 <code>{draft.projectId}</code> · <code>{draft.error.code}</code></p>
      <p>{draft.error.message}</p>
    </li>)}</ul>
  </div>;
}

/** 只展示宿主项目列表；打开/核对仍归原 Workshop owner。 */
export function WorkshopProjectList({ projects, projectId, busy, runtimeId, caps, service, draftResumeReady,
  isConfirmedColdEdit, appliedReadInput, onSelect, onReadApplied }: any) {
  return <div className="od-ws-project-list" role="group" aria-label="已有工坊项目">
    {projects.filter((item: any) => item.resumable !== true || draftResumeReady).map((item: any) => {
      const confirmedEdit = isConfirmedColdEdit(item);
      const pending = service.hasPendingColdOpen?.(item.projectId);
      const pendingAppliedRead = service.getPendingAppliedCopyRead?.(item.projectId);
      const canShowAppliedRead = runtimeId === 'dsh-tavern' && item.resumable !== true
        && (item.confirmedEdit === true || Boolean(pendingAppliedRead));
      return <Fragment key={item.projectId}>
        <button type="button" data-ws-action={item.resumable === true ? 'resume-draft' : 'select-project'} data-project-id={item.projectId}
          className={`od-ws-project-item${projectId === item.projectId ? ' is-selected' : ''}`}
          disabled={busy || (confirmedEdit ? !caps.appliedCopyRead || !service.canReadAppliedCopy?.(appliedReadInput(item))
            : item.resumable === true ? pending : item.cold === true && (!caps.confirmedProjectOpen || pending))}
          title={confirmedEdit ? !caps.appliedCopyRead ? '当前宿主未挂载成功副本核对'
            : !service.canReadAppliedCopy?.(appliedReadInput(item)) ? '此项目未公告可核对的完整确认头' : '核对工作副本，不会打开试玩存档'
            : item.cold === true && !caps.confirmedProjectOpen ? '当前宿主未挂载已确认项目冷开' : undefined}
          onClick={() => void onSelect(item)}>
          <strong>{item.title || item.projectId}</strong>
          {item.resumable === true && <span className="od-ws-flag-pill">继续编辑草稿</span>}
          {item.readOnly === true && <span className="od-ws-flag-pill">已确认 · 只读</span>}
          <code>{item.projectId}</code>
        </button>
        {canShowAppliedRead && <button type="button" className="mrs-quiet" data-ws-action="read-applied-copy" data-project-id={item.projectId}
          disabled={busy || !caps.appliedCopyRead || !service.canReadAppliedCopy?.(service.getPendingAppliedCopyRead?.(item.projectId) ?? { projectId: item.projectId, checkpoint: item.checkpoint })}
          title={!caps.appliedCopyRead ? '当前宿主未挂载成功副本核对' : !item.checkpoint && !service.getPendingAppliedCopyRead?.(item.projectId) ? '此项目未公告完整确认头，暂不能核对副本' : undefined}
          onClick={() => void onReadApplied(item)}>{service.getPendingAppliedCopyRead?.(item.projectId) ? '核对上次结果' : '核对已应用副本'}</button>}
      </Fragment>;
    })}
  </div>;
}
