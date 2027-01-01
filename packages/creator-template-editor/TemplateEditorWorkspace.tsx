import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AuthorEditorView } from './AuthorEditorSection';
import { openRemoteEditorPort } from './editor-remote-port.mjs';
import { createAuthorEditorController } from './author-editor-controller.mjs';
import { EDITOR_PUBLIC_ERRORS } from './editor-remote-contract.mjs';
import authorEditorCss from './author-editor.css';
type Props = { rpc?: (input: any) => Promise<any>; projectId: string | null; checkpoint: any; connected: boolean; busy: boolean; children: ReactNode; onClosed?: () => any };
const subscribeNone = () => () => {};
const emptySnapshot = Object.freeze({ operations: [], state: null, busy: false, viewStale: false });
const readEmpty = () => emptySnapshot;

// Only owns the editor view/grant. The existing projectPort retains the project lifecycle.
export function TemplateEditorWorkspace({ rpc, projectId, checkpoint, connected, busy, children, onClosed }: Props) {
  const [active, setActive] = useState<any>(null); const [opening, setOpening] = useState(false); const [failure, setFailure] = useState<string | null>(null);
  const owner = useRef({ alive: true, epoch: 0, active: null as any });
  const rpcRef = useRef(rpc); rpcRef.current = rpc;
  const snapshot: any = useSyncExternalStore(active?.controller.subscribe ?? subscribeNone, active?.controller.getSnapshot ?? readEmpty, active?.controller.getSnapshot ?? readEmpty);
  useEffect(() => {
    const owned = owner.current; owned.alive = true;
    return () => { owned.alive = false; owned.epoch++; const current = owned.active; owned.active = null;
      if (current) { current.controller.dispose(); void current.port.release().catch(() => {}); } };
  }, []);
  const open = async () => {
    if (!rpcRef.current || !projectId || !checkpoint || opening || active) return;
    const owned = owner.current; const epoch = ++owned.epoch; const call = rpcRef.current; setOpening(true); setFailure(null);
    try {
      const port = await openRemoteEditorPort({ query: { templateEditor: call }, projectId, expected: checkpoint });
      if (!owned.alive || epoch !== owned.epoch) { await port.release(); return; }
      const controller = createAuthorEditorController({ port }); const current = { port, controller }; owned.active = current; setActive(current);
      await controller.load();
    } catch (error: any) {
      if (owned.alive && epoch === owned.epoch) setFailure(EDITOR_PUBLIC_ERRORS[error?.code] ?? EDITOR_PUBLIC_ERRORS.EDITOR_ACTION_FAILED);
    } finally { if (owned.alive && epoch === owned.epoch) setOpening(false); }
  };
  const closeLocked = snapshot.busy || snapshot.operations.length > 0 || snapshot.state?.proposal || ['commit_unknown', 'saving', 'model_pending'].includes(snapshot.state?.status);
  const close = async () => {
    if (!active || closeLocked) return; const owned = owner.current; setFailure(null);
    try { await active.port.release(); active.controller.dispose(); owned.active = null; setActive(null); await onClosed?.(); }
    catch (error: any) { if (owned.alive) setFailure(EDITOR_PUBLIC_ERRORS[error?.code] ?? EDITOR_PUBLIC_ERRORS.EDITOR_ACTION_FAILED); }
  };
  if (!rpc) return <>{children}</>;
  return <section data-region="template-editor-workspace" className="rpw-author-editor">
    <style data-style="rpw-author-editor">{authorEditorCss}</style>
    {failure && <p role="alert">{failure}</p>}
    {active ? <>
      <AuthorEditorView controller={active.controller} />
      <button type="button" data-action="close-template-editor" disabled={Boolean(closeLocked) || opening} onClick={() => void close()}>关闭模块编辑</button>
      {closeLocked && <p>请先确认或放弃当前修改；保存结果未知时，先核对保存结果。</p>}
    </> : <>
      <button type="button" data-action="open-template-editor" disabled={!connected || busy || opening || !projectId || !checkpoint} onClick={() => void open()}>
        {opening ? '正在打开模块编辑…' : '打开模块编辑'}
      </button>
      {children}
    </>}
  </section>;
}
