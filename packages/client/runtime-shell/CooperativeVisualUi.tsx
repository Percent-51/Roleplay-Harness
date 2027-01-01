import { useEffect, useMemo, useRef, useState } from 'react';
import { createSurfaceRegistry } from './custom-ui/index.mjs';
import { createCooperativeVisualBinding, validateCooperativeVisualUi, visualUiScopeKey } from './cooperative-visual-ui.mjs';
import css from './cooperative-visual-ui.css';
import { applyTurnSurfacePatch } from './turn-resonance-consumer.mjs';
import { getTurnResonancePort } from './turn-resonance-transport.mjs';

/** Reconciles same-ID static declarations; mode switches do not add a second turn card. */
export function CooperativeVisualUi({ projection, play, visible = true }: any) {
  const checked = useMemo(() => {
    try { return { value: validateCooperativeVisualUi(projection, play), error: null }; }
    catch (error) { return { value: null, error }; }
  }, [projection, play.memoryScope, play.runtimeId, play.workId, play.sessionId]);
  const value = checked.value;
  if (!value) return checked.error ? <p role="alert">{checked.error.code}：{checked.error.message}</p> : null;
  return value.turnResonance ? <ResonanceVisualSession key={visualUiScopeKey(value.snapshot.scope)} value={value} visible={visible} />
    : <VisualUiSession key={visualUiScopeKey(value.snapshot.scope)} value={value} visible={visible} />;
}

function ResonanceVisualSession({ value, visible }: any) {
  const port = getTurnResonancePort(value.snapshot.scope);
  const [display, setDisplay] = useState<any>(() => port?.getSnapshot() ?? { ...applyTurnSurfacePatch(value, value.turnResonance), capability: value.turnResonance, busy: false });
  const [submitting, setSubmitting] = useState(false), [actionError, setActionError] = useState<any>(null);
  useEffect(() => port?.subscribe(setDisplay), [port]);
  useEffect(() => { if (!port) setDisplay({ ...applyTurnSurfacePatch(value, value.turnResonance), capability: value.turnResonance, busy: false }); }, [port, value]);
  const submit = async (event: any, action: any) => {
    event.preventDefault(); if (!port || submitting || display.busy) return;
    const form = new FormData(event.currentTarget), params = Object.fromEntries(Object.entries(action.params).map(([name, schema]: any) => [name, schema.enum[Number(form.get(name))]]));
    setSubmitting(true); setActionError(null);
    try { await port.action(action.actionId, params); } catch (cause) { setActionError(cause); }
    finally { setSubmitting(false); }
  };
  return <>
    <VisualUiSession value={display.projection} visible={visible} allowRollback />
    <section hidden={!visible} className="cooperative-visual-ui" data-region="turn-resonance-actions" aria-label="作品事件">
      {display.cards.map((card: any) => <article key={card.id} data-resonance-card={card.id}><h3>{card.id}</h3></article>)}
      <div className="cv-ui-controls">
        {display.capability.actions.map((action: any) => <form key={action.actionId} onSubmit={event => void submit(event, action)}>
          {Object.entries(action.params).map(([name, schema]: any) => <label key={name}>{name} <select name={name} style={{ minHeight: 44, font: 'inherit' }} disabled={!port || submitting || display.busy || !action.enabled}>
            {schema.enum.map((choice: any, index: number) => <option key={index} value={index}>{String(choice)}</option>)}
          </select> </label>)}
          <button type="submit" data-resonance-action={action.actionId} disabled={!port || submitting || display.busy || !action.enabled}>{action.label}</button>
        </form>)}
      </div>
      {display.status === 'ready' && <p role="status">本轮状态已结算，正文正在输出。</p>}
      {(display.error || actionError || !port) && <p role="alert">{display.error?.message ?? actionError?.message ?? '当前入口尚未连接作品事件。'} {port && <button type="button" onClick={() => void port.read()}>读取当前状态</button>}</p>}
    </section>
  </>;
}

function VisualUiSession({ value, visible, allowRollback = false }: any) {
  const hudSlot = useRef<HTMLDivElement>(null), inlineSlot = useRef<HTMLDivElement>(null), panelSlot = useRef<HTMLDivElement>(null);
  const controls = useRef({ hud: true, panel: false, visible });
  const [hud, setHud] = useState(true), [panel, setPanel] = useState(false), [error, setError] = useState<any>(null);
  controls.current = { hud, panel, visible };
  const latest = useRef(value); latest.current = value;
  const owner = useRef<any>(null);
  const requestReconcile = () => owner.current?.reconcile();
  useEffect(() => {
    let active = true, tail = Promise.resolve();
    let binding = createCooperativeVisualBinding(value); const records = new Map<string, any>();
    let registry: any;
    const report = (cause: any) => { if (active) setError(cause); };
    const reconcile = () => {
      tail = tail.then(async () => {
        if (!active || !registry) return;
        const projection = latest.current, flags = { ...controls.current };
        if (allowRollback && projection.snapshot.revision < binding.state.getSnapshot().revision) {
          await registry.dispose(); await binding.close(); records.clear();
          binding = createCooperativeVisualBinding(projection); await binding.state.connect();
          if (!active) { await binding.close(); return; }
          registry = createSurfaceRegistry({ document: hudSlot.current!.ownerDocument, state: binding.state, actionBridge: binding.actionBridge, onDiagnostic: report });
        }
        if (!binding.publish(projection)) return;
        const wanted = new Map<string, any>(projection.surfaces.map((row: any) => [row.id, row]));
        for (const [id, previous] of records) {
          const next = wanted.get(id);
          if (!next || JSON.stringify(previous.declaration) !== JSON.stringify(next)) {
            await registry.unregister(id); records.delete(id);
          }
        }
        if (!active) return;
        for (const declaration of wanted.values()) {
          let record = records.get(declaration.id);
          if (!record) { registry.register(declaration); record = { declaration, handle: null }; records.set(declaration.id, record); }
          const enabled = flags.visible && (declaration.kind === 'hud' ? flags.hud : declaration.kind === 'panel_stage' ? flags.panel : true);
          if (!enabled && record.handle) { await record.handle.unmount(); record.handle = null; }
          if (!active) return;
          if (enabled && !record.handle) {
            const target = declaration.kind === 'hud' ? hudSlot.current : declaration.kind === 'inline_card' ? inlineSlot.current : panelSlot.current;
            record.handle = registry.mount(declaration.id, target, { collapsed: false,
              ...(declaration.kind === 'panel_stage' ? { onClose: () => { record.handle = null; setPanel(false); } } : {}) });
          }
        }
        if (active) setError(null);
      }).catch(report);
    };
    owner.current = { reconcile };
    void binding.state.connect().then(() => {
      if (!active) return;
      registry = createSurfaceRegistry({ document: hudSlot.current!.ownerDocument, state: binding.state, actionBridge: binding.actionBridge, onDiagnostic: report });
      reconcile();
    }).catch(report);
    return () => {
      active = false; owner.current = null;
      // Remove frames synchronously; keep the existing cleanup Promise as the lifetime tail.
      const closing = registry?.dispose();
      void Promise.all([tail, closing]).then(() => binding.close()).catch(() => {});
    };
  }, []);
  useEffect(requestReconcile, [value, hud, panel, visible]);
  return <section className="cooperative-visual-ui" data-region="cooperative-visual-ui" hidden={!visible} aria-label="协作世界状态">
    <style>{css}</style><div className="cv-ui-controls" role="group" aria-label="协作状态显示">
      <button type="button" aria-pressed={hud} onClick={() => setHud(value => !value)}>常驻状态栏{hud ? ' · 已显示' : ''}</button>
      <button type="button" aria-pressed={panel} onClick={() => setPanel(value => !value)}>世界与档案{panel ? ' · 已打开' : ''}</button>
    </div>
    <div ref={hudSlot} data-cooperative-ui-slot="hud" />
    <div ref={inlineSlot} data-cooperative-ui-slot="inline_card" />
    <div ref={panelSlot} data-cooperative-ui-slot="panel_stage" />
    {error && <p role="alert">{error.code}：{error.message}</p>}
  </section>;
}
