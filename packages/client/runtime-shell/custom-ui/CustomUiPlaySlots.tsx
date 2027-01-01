import { useEffect, useRef, useState } from 'react';
import { createSurfaceRegistry } from './index.mjs';
import slotsCss from './custom-ui-play-slots.css';

const defaults = [
  { id: 'rph-default-status', kind: 'inline_card', title: '当前状态', defaultCard: 'status' },
  { id: 'rph-default-inventory', kind: 'hud', title: '随身物品', defaultCard: 'inventory' },
  { id: 'rph-default-messages', kind: 'panel_stage', title: '消息面板', defaultCard: 'messages' },
];

function SurfaceSlot({ registry, declarations, kind, enabled, onClose, onError }: any) {
  const slot = useRef<HTMLDivElement>(null), tail = useRef(Promise.resolve());
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!registry || !enabled) return;
    let active = true; const handles: any[] = [];
    setPending(true);
    void tail.current.then(() => {
      if (!active) return;
      for (const declaration of declarations.filter((row: any) => row.kind === kind)) {
        handles.push(registry.mount(declaration.id, slot.current, { collapsed: kind === 'hud', ...(kind === 'panel_stage' ? { onClose } : {}) }));
      }
      setPending(false);
    }).catch(error => { if (active) { setPending(false); onError(error); } });
    return () => {
      active = false;
      const previous = tail.current;
      // Unmount now; a later reopen waits the accepted action's complete tail.
      tail.current = Promise.all([previous, ...handles.map(handle => handle.unmount())]).then(() => undefined);
    };
  }, [registry, declarations, kind, enabled, onClose, onError]);
  return <div ref={slot} data-custom-ui-slot={kind} aria-busy={pending && enabled}>
    {pending && enabled && <p role="status">正在准备作品界面…</p>}
  </div>;
}

/** Optional surfaces augment, never replace, ordinary bubbles or original card frames.
 * 三种形态：流内面板（inline_card）/ 可折叠悬浮 HUD（hud）/ 全画幅接管层（panel_stage，带一键退回纯文字）。 */
export function CustomUiPlaySlots({ binding, play, visible = true, onRegistered, onPlainText }: any) {
  const [registry, setRegistry] = useState<any>(null), [error, setError] = useState<any>(null);
  const [hud, setHud] = useState(false), [panel, setPanel] = useState(false);
  const same = binding && play?.memoryScope && ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].every(key => binding.scope[key] === play.memoryScope[key]);
  const declarations = binding?.surfaces?.length ? binding.surfaces : defaults;
  const closePanel = useRef(() => setPanel(false)).current;
  useEffect(() => {
    setError(null); setHud(false); setPanel(false);
    if (!same) { setRegistry(null); return; }
    let active = true, owned: any;
    void binding.state.connect().then(() => {
      if (!active) return;
      owned = createSurfaceRegistry({ document, window, state: binding.state, actionBridge: binding.actionBridge, onDiagnostic: setError });
      for (const declaration of declarations) owned.register(declaration);
      onRegistered?.(declarations.map((row: any) => row.id));
      setRegistry(owned);
    }).catch(error => { if (active) setError(error); });
    return () => {
      active = false; setRegistry(null);
      onRegistered?.([]);
      void (async () => { await owned?.dispose(); await binding.close(); })().catch(error => { if (active) setError(error); });
    };
  }, [binding, same, declarations]);
  // 作品没有提供界面数据时不放占位卡；正文照常显示。
  if (!play || !binding || !same) return null;
  const hasHud = declarations.some((row: any) => row.kind === 'hud'), hasPanel = declarations.some((row: any) => row.kind === 'panel_stage');
  return <section data-region="custom-ui-play-slots" aria-label="作品可视化" hidden={!visible}>
    <style>{slotsCss}</style>
    <SurfaceSlot registry={registry} declarations={declarations} kind="inline_card" enabled={visible} onError={setError} />
    {hasHud && <div id="rph-custom-hud" className="cu-play-hud" data-open={hud}>
      <button type="button" className="cu-play-hud-toggle" data-action="toggle-custom-hud" aria-expanded={hud} aria-controls="rph-custom-hud-body"
        onClick={() => setHud(value => !value)}>{hud ? '收起' : '状态'}</button>
      <div id="rph-custom-hud-body" hidden={!hud}><SurfaceSlot registry={registry} declarations={declarations} kind="hud" enabled={visible && hud} onError={setError} /></div>
    </div>}
    {hasPanel && !panel && <div className="cu-play-controls"><button type="button" data-action="toggle-custom-panel" aria-pressed={false} aria-controls="rph-custom-panel"
      onClick={() => setPanel(true)}>打开全画幅界面</button></div>}
    {hasPanel && <div id="rph-custom-panel" className="cu-play-stage" hidden={!panel} role="dialog" aria-label="作品全画幅界面">
      <div className="cu-play-stage-bar">
        <button type="button" onClick={closePanel}>关闭界面</button>
        {onPlainText && <button type="button" data-action="custom-ui-plain-text" onClick={() => { closePanel(); onPlainText(); }}>退回纯文字</button>}
      </div>
      <SurfaceSlot registry={registry} declarations={declarations} kind="panel_stage" enabled={visible && panel} onClose={closePanel} onError={setError} />
    </div>}
    {error && <p role="alert">{/^CUSTOM_UI_[A-Z_]+$/.test(error.code ?? '') ? error.code : 'CUSTOM_UI_ACTION_FAILED'}：作品界面操作未完成，请在主界面核对结果。</p>}
  </section>;
}
