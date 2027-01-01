import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent, ReactNode } from 'react';
import { workKey } from './controller.mjs';
import { runtimeLabel } from './runtime-registry.mjs';

type Work = { runtimeId: string; workId: string; title: string; description?: string; coverUrl?: string };
type Track = { id: string; title: string; group: string; cards: Work[] };
const TAU = Math.PI * 2;
const workGroups = (works: Work[], runtimeIds: string[], recent: string[], mode: string, max: number) => {
  const byKey = new Map(works.map(work => [workKey(work), work]));
  const played = new Set(recent);
  const groups = mode === 'system'
    ? runtimeIds.map(id => ({ id, title: runtimeLabel(id) || id, cards: works.filter(work => work.runtimeId === id) }))
    : [{ id: 'played', title: '最近打开', cards: recent.flatMap(key => byKey.has(key) ? [byKey.get(key)!] : []) },
      { id: 'unplayed', title: '暂无打开记录', cards: works.filter(work => !played.has(workKey(work))) }];
  return groups.filter(group => group.cards.length).map(group => ({ ...group,
    tracks: Array.from({ length: Math.ceil(group.cards.length / max) }, (_, part): Track => ({
      id: `${group.id}:${part}`, group: group.id, title: group.title, cards: group.cards.slice(part * max, (part + 1) * max),
    })),
  }));
};

/** Presentation only: selecting a card reads its existing sessions via RuntimeShell. */
export function WorksStage({ works, runtimeIds, recent, query, setQuery, choose, details, artwork, busy, loading, empty, visible, seed }: {
  works: Work[]; runtimeIds: string[]; recent: string[]; query: string; setQuery: (value: string) => void;
  choose: (work: Work) => void; details: ReactNode; artwork: (work: Work) => ReactNode; busy: boolean; loading: boolean; empty: string; visible: boolean;
  seed?: { work: Work; key: number };
}) {
  const [formation, setFormation] = useState<'rings' | 'cylinder'>('rings');
  const [groupBy, setGroupBy] = useState('system');
  const [highlight, setHighlight] = useState('');
  const [turns, setTurns] = useState<Record<string, number>>({});
  const [preview, setPreview] = useState<Work>();
  const [width, setWidth] = useState(360);
  const stage = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const titleId = useId();
  const drag = useRef<{ id: number; track: string; start: number; last: number; el: HTMLDivElement; moving: boolean }>();
  const suppressClick = useRef(false);
  const seeded = useRef(false);
  const groups = workGroups(works, runtimeIds, recent, groupBy, formation === 'cylinder' ? 12 : 14);
  const tracks = groups.flatMap(group => group.tracks);
  // Each ring bank contains a different category per lane; very large categories get continuation banks.
  const banks = Array.from({ length: Math.max(0, ...groups.map(group => group.tracks.length)) },
    (_, bank) => groups.flatMap(group => group.tracks[bank] ? [group.tracks[bank]] : []));
  const active = preview ? works.find(work => workKey(work) === workKey(preview)) ?? preview : undefined;
  useLayoutEffect(() => {
    if (!seed || seeded.current || busy) return;
    const work = works.find(work => workKey(work) === workKey(seed.work));
    if (work) { seeded.current = true; setPreview(work); choose(work); }
  }, [seed, works, busy, choose]);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el || !visible) return;
    const resize = () => { if (el.clientWidth) setWidth(el.clientWidth); };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    const wheel = (event: WheelEvent) => {
      const group = (event.target as Element).closest<HTMLElement>('[data-orbit-group]');
      if (!group || event.ctrlKey || event.metaKey) return;
      const value = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (!value) return;
      event.preventDefault();
      const rate = event.deltaMode === 0 ? .0032 : event.deltaMode === 1 ? .06 : .32;
      rotate(group.dataset.orbitGroup!, Math.max(-.7, Math.min(.7, value * rate)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { observer.disconnect(); el.removeEventListener('wheel', wheel); };
  }, [visible]);

  useLayoutEffect(() => { if (active && visible) close.current?.focus({ preventScroll: true }); }, [active && workKey(active), visible]);
  useLayoutEffect(() => { if (!visible) setPreview(undefined); }, [visible]);

  function rotate(track: string, amount: number) {
    setTurns(prev => ({ ...prev, [track]: (prev[track] ?? 0) + amount }));
  }
  function dismiss() {
    setPreview(undefined);
    if (trigger.current?.isConnected && !trigger.current.disabled) trigger.current.focus({ preventScroll: true });
    else search.current?.focus({ preventScroll: true });
  }
  function startDrag(event: PointerEvent<HTMLDivElement>) {
    suppressClick.current = false;
    if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest('.works-inspect-panel')) return;
    const track = (event.target as Element).closest<HTMLElement>('[data-orbit-group]')?.dataset.orbitGroup;
    if (track) drag.current = { id: event.pointerId, track, el: event.currentTarget, start: event.clientX, last: event.clientX, moving: false };
  }
  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId || !event.buttons) return;
    if (!d.moving && Math.abs(event.clientX - d.start) < 7) return;
    if (!d.moving) { d.moving = true; d.el.setPointerCapture(d.id); }
    suppressClick.current = true;
    rotate(d.track, (event.clientX - d.last) / Math.max(80, width * .22));
    d.last = event.clientX;
  }
  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id === event.pointerId) drag.current = undefined;
  }
  function tilt(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== 'mouse' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    const el = dialog.current;
    el?.style.setProperty('--glare-x', `${x * 100}%`);
    el?.style.setProperty('--glare-y', `${y * 100}%`);
    el?.style.setProperty('--foil-shift', `${(1 - x) * 100}%`);
    el?.style.setProperty('--tilt-x', `${(0.5 - y) * 14}deg`);
    el?.style.setProperty('--tilt-y', `${(x - 0.5) * 17}deg`);
  }
  function resetTilt() {
    const style = dialog.current?.style;
    for (const name of ['--glare-x', '--glare-y', '--foil-shift', '--tilt-x', '--tilt-y']) style?.removeProperty(name);
  }
  function trackLayer(track: Track, lane: number, lanes: number) {
    const circular = formation === 'rings';
    const slots = Math.max(8, track.cards.length);
    const focused = track.group === highlight;
    const dimmed = highlight && !focused;
    const step = TAU / slots;
    const extent = Math.min(480, width * .42);
    const radius = circular ? extent * (1 - lane * .205) : extent;
    const depth = circular ? radius * (width < 490 ? .67 : .60) : Math.min(50, width * .095);
    const normal = radius * 2 * Math.sin(step / 2);
    // Cushion measured as the chord minus card width: cylinder reserves at least 30% of card width.
    const cardWidth = circular ? Math.min(144, normal * 1.17) : Math.min(140, normal / 1.30);
    const lift = focused ? -Math.min(16, cardWidth * .1) : 0;
    return <div key={track.id} className={`works-orbit ${focused ? 'is-orbit-highlighted' : dimmed ? 'is-orbit-dimmed' : ''}`}
      data-orbit-group={track.id} data-slots={slots} data-radius={radius} data-card-width={cardWidth} data-phase={turns[track.id] ?? 0}
      style={{ '--radius': `${radius}px`, '--depth': `${depth}px`, '--lift': `${lift}px`, '--track-height': `${Math.ceil((circular ? extent * 1.24 : depth * 2) + cardWidth * 1.5 + 58)}px` } as CSSProperties}>
      <svg className="works-orbit-track" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><ellipse cx="50" cy="50" rx="49.5" ry="49" vectorEffect="non-scaling-stroke" /></svg>
      {Array.from({ length: slots }, (_, index) => {
        const work = track.cards[index];
        const frontAngle = circular ? Math.PI / 2 : 0;
        const angle = index * step + frontAngle + (turns[track.id] ?? 0) + (circular ? lane * .16 : 0);
        const face = circular ? Math.sin(angle) : Math.cos(angle);
        const x = (circular ? Math.cos(angle) : Math.sin(angle)) * radius;
        const y = face * depth + lift;
        const lean = circular ? Math.cos(angle) * 19 + (face < 0 ? 10 : -10) : 0;
        const yaw = circular ? -Math.cos(angle) * 15 : Math.sin(angle) * 48;
        const scale = (0.78 + (face + 1) * .11) * (focused ? 1.04 : 1);
        const pose = { '--x': `${x}px`, '--y': `${y}px`, '--w': `${cardWidth}px`, '--lean': `${lean}deg`, '--yaw': `${yaw}deg`, '--size': scale,
          zIndex: (focused ? 300 : 0) + 100 + Math.round(face * 70) + (lanes - lane), '--face': face < -.35 ? .78 : 1 } as CSSProperties;
        const isActive = active && work && workKey(active) === workKey(work);
        return work ? <button key={workKey(work)} type="button" className="spatial-card spatial-card-slot" data-work-id={work.workId} data-runtime={work.runtimeId}
          style={pose} title={work.title} aria-label={`${work.title} · ${track.title === runtimeLabel(work.runtimeId) ? track.title : runtimeLabel(work.runtimeId)}`} aria-pressed={Boolean(isActive)}
          aria-disabled={busy || undefined} onFocus={event => {
            if (face < .52 && !active && event.currentTarget.matches(':focus-visible')) rotate(track.id, frontAngle - angle);
          }} onClick={event => {
            if (busy || (event.detail > 0 && suppressClick.current)) return;
            if (isActive) { dismiss(); return; }
            trigger.current = event.currentTarget;
            setPreview(work);
            choose(work);
          }}><span className="spatial-card-shell">{artwork(work)}<span className="spatial-card-plate">{work.title}</span><i className="work-card-rim" /></span></button>
          : <span key={`ghost-${index}`} className="spatial-card-slot spatial-card--ghost" style={pose} aria-hidden="true"><span className="spatial-card-shell"><i className="work-card-rim" /></span></span>;
      })}
    </div>;
  }

  return <section className="works-view-panel" aria-label="作品画廊" onKeyDown={event => {
    if (event.key === 'Escape' && active) { event.stopPropagation(); dismiss(); }
  }}>
    {active?.coverUrl && <div className="works-ambient-backdrop" aria-hidden="true"><img src={active.coverUrl} alt="" referrerPolicy="no-referrer" /><span className="works-ambient-scrim" /></div>}
    <header className="works-header">
      <div className="works-header-row-top">
        <div className="works-header-controls-left">
          <div className="works-group-switch" role="group" aria-label="分类维度">
            {[['system', '运行系统'], ['recent', '最近游玩']].map(([value, label]) => <button key={value} type="button" aria-pressed={groupBy === value} onClick={() => { setGroupBy(value); setHighlight(''); setTurns({}); }}>{label}</button>)}
          </div>
          <div className="works-view-toggle" role="group" aria-label="作品视图切换">
            {([['rings', '同心牌环'], ['cylinder', '分层圆柱']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={formation === value} onClick={() => { setFormation(value); setTurns({}); }}>{label}</button>)}
          </div>
        </div>
        <label className="works-search">检索<input ref={search} type="search" value={query} placeholder="作品名称或简介…" onChange={event => setQuery(event.target.value)} /></label>
      </div>
      <div className="works-header-row-pills" role="group" aria-label="分类聚焦">
        {groups.length > 1 && <button type="button" aria-pressed={!highlight} onClick={() => setHighlight('')}>全部</button>}
        {groups.map(group => <button key={group.id} type="button" aria-pressed={highlight === group.id} onClick={() => setHighlight(current => current === group.id ? '' : group.id)}>{group.title} <span>{group.cards.length}</span></button>)}
      </div>
    </header>
    <div className="works-3d-arena" data-formation={formation}>
      <div ref={stage} className="works-3d-viewport" aria-label="作品三维空间舞台" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={finishDrag} onPointerCancel={finishDrag} onClick={event => {
        if (active && !suppressClick.current && !(event.target as Element).closest('button')) dismiss();
      }}>
        {!tracks.length && <p className="works-stage-empty" role="status">{empty}</p>}
        {formation === 'rings' ? banks.map((bank, index) => <div key={index} className="works-3d-world" style={{ minHeight: Math.ceil(Math.min(480, width * .42) * 1.24 + Math.min(144, width * .32) * 1.5 + 44) }}>
          {bank.map((track, lane) => trackLayer(track, lane, bank.length))}</div>)
          : tracks.map(track => <div key={track.id} className="works-cylinder-tier"><p className="orbit-ring-label">{track.title}</p>{trackLayer(track, 0, 1)}</div>)}
      </div>
      {active && <><div className="works-inspect-scrim" aria-hidden="true" /><section className="works-inspect-panel" role="dialog" aria-labelledby={titleId} ref={dialog}>
        <div className="inspect-unified-card" key={workKey(active)}>
          <div className="inspect-unified-cover" onPointerMove={tilt} onPointerLeave={resetTilt}>
            <button type="button" className="works-preview-cover" aria-label="收回这张牌" onClick={dismiss}>
              <span className="works-preview-foil-card">{artwork(active)}<i className="work-card-foil" /><i className="work-card-prism" /><i className="work-card-rim" /></span>
            </button>
          </div>
          <div className="inspect-unified-body" aria-busy={loading}>
            <div className="works-preview-top"><span id={titleId}>{active.title}</span><button ref={close} type="button" aria-label="关闭作品预览" onClick={dismiss}>×</button></div>
            {details}
          </div>
        </div>
      </section></>}
    </div>
  </section>;
}
