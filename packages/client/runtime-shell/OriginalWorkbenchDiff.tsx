// 由 project-original-workbench-diff.mjs 从 OpenDesign 原制作差异模板生成。
import { useId, useState } from 'react';
import type { ReactNode } from 'react';

export function OriginalWorkbenchDiff({ summary, bindingDigest, children, actions }: { summary: string; bindingDigest?: string; children: ReactNode; actions?: ReactNode }) {
  const [open, setOpen] = useState(true);
  const bodyId = useId();
  return (
                    <div className="ws-tool-diff-box" data-region="od-ws-diff-preview" data-binding-digest={bindingDigest}>
                      <button type="button" className="ws-tool-diff-head" onClick={() => setOpen(value => !value)} aria-expanded={open} aria-controls={bodyId}>
                        <span>{summary}</span>
                        <svg className="od-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{open ? <path d="m18 15-6-6-6 6"/> : <path d="m6 9 6 6 6-6"/>}</svg>
                      </button>
                      <div className="ws-tool-diff-body" id={bodyId} hidden={!open} style={open ? undefined : { display: "none" }}>
                        {children}
                        {actions && <>
                        <div className="ws-diff-actions">
                          {actions}
                        </div>
                        </>}
                      </div>
                    </div>
  );
}

export function OriginalWorkbenchDiffField({ fieldId, label, before, after }: { fieldId: string; label: string; before: string; after: string }) {
  return (
    <div className="od-stack" style={{ gap: '8px' }} data-diff-field={fieldId}>
                        <strong style={{ fontSize: 12, color: "var(--text-muted)" }}>{label}</strong>
                        <div className="ws-diff-line is-del" style={{ overflowWrap: "anywhere" }} aria-label="修改前">- {before}</div>
                        <div className="ws-diff-line is-add" style={{ overflowWrap: "anywhere" }} aria-label="修改后">+ {after}</div>
    </div>
  );
}
