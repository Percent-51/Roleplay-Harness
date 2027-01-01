import { computeCylinderPose, computeGridPose } from './spatial-geometry.mjs';
import { nextOriginalGalleryStep, snapOriginalGalleryOrbit, adjustOriginalGalleryZoom, resetOriginalGalleryView } from './original-gallery-step.mjs';

// Presentation-only extraction of frozen app.js: updateSpatialFrame (1709-1983),
// pointer/wheel/tilt (3913-4090). Original parameters, no prototype state/data.
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const poseFields = ['x', 'y', 'z', 'rotX', 'rotY', 'rotZ', 'scale', 'opacity'];
const easeOutQuint = t => 1 - Math.pow(1 - clamp(t, 0, 1), 5);
const easeInOutCubic = t => { const x = clamp(t, 0, 1); return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const lerpPose = (a, b, t) => Object.fromEntries(poseFields.map(k => [k, a[k] + (b[k] - a[k]) * t]));

export function resetWorkCardTilt(card) {
  if (!card) return;
  card.classList.remove('is-tilting');
  for (const [key, value] of Object.entries({ 'tilt-x': '0deg', 'tilt-y': '0deg', 'hover-z': '0px',
    'shadow-x': '0px', 'shadow-y': card.matches('.inspect-unified-card') ? '28px' : '22px',
    'foil-shift': '50%', 'glare-x': '50%', 'glare-y': '26%' })) card.style.setProperty(`--${key}`, value);
}

export function createWorksSpatialMotion({ host, viewport, world, inspectPanel, window: win = globalThis.window,
  document: doc = host.ownerDocument, onFocus = () => {}, onCollapse = () => {}, onCamera = () => {}, onLongPress = () => {} }) {
  let input = null, raf = null, lastTs = 0, disposed = false, previousFormation = null, pendingDeal = false;
  let orbitPos = 0, targetPos = 0, velocity = 0, cameraZoom = 1, targetZoom = 1, panY = 0, targetPanY = 0;
  let morphStart = null, dealStart = null, dim = 0, drag = null, hold = null, suppressUntil = 0;
  let inspectFrame = null, inspectKey = null;
  let lastOrbitInput = null, lastZoomInput = null;
  const poses = new Map(), morphFrom = new Map(), expandMap = new Map();
  const media = win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reduced = () => Boolean(media?.matches);
  const active = () => !disposed && input?.active && !doc.hidden && input.items.length > 0;
  const now = () => win.performance.now();
  const stop = () => { if (raf !== null) win.cancelAnimationFrame(raf); raf = null; lastTs = 0; };
  const resetTilts = () => host.querySelectorAll('.spatial-card, .inspect-unified-card').forEach(resetWorkCardTilt);
  const endDrag = () => { drag = null; viewport.classList.remove('is-dragging'); };
  const clearHold = () => { if (hold?.timer != null) win.clearTimeout(hold.timer); hold = null; };
  const slots = () => new Map([...world.querySelectorAll('.spatial-card-slot')].map(el => [el.getAttribute('data-card-id'), el]));
  const schedule = () => { if (active() && raf === null) raf = win.requestAnimationFrame(frame); };

  function syncInspect(key) {
    if (!inspectPanel || key === inspectKey) return;
    inspectKey = key;
    if (inspectFrame !== null) win.cancelAnimationFrame(inspectFrame);
    inspectFrame = null;
    if (!key) {
      inspectPanel.classList.remove('is-open');
      inspectPanel.hidden = true;
      return;
    }
    inspectPanel.hidden = false;
    if (inspectPanel.classList.contains('is-open')) return;
    if (reduced() || doc.hidden) { inspectPanel.classList.add('is-open'); return; }
    inspectFrame = win.requestAnimationFrame(() => {
      if (inspectKey !== key || disposed) return;
      inspectFrame = null;
      // Other layout effects have shown the works view by now. Commit its closed pose first.
      inspectPanel.getBoundingClientRect();
      inspectPanel.classList.add('is-open');
    });
  }

  function frame(ts) {
    raf = null;
    if (!active()) return;
    const dtFactor = (lastTs ? Math.min(48, ts - lastTs) : 16.67) / 16.67;
    lastTs = ts;
    const reduce = reduced();
    let more = false;
    if (reduce) { if (!drag) orbitPos = targetPos; velocity = 0; cameraZoom = targetZoom; panY = targetPanY; }
    else if (drag) more = true;
    else if (Math.abs(velocity) > .0012) {
      orbitPos += velocity * dtFactor; velocity *= Math.pow(.91, dtFactor);
      targetPos = Math.round(orbitPos + velocity * 7); more = true;
    } else {
      velocity = 0;
      if (Math.abs(targetPos - orbitPos) > .0008) {
        orbitPos += (targetPos - orbitPos) * (1 - Math.pow(.8, dtFactor)); more = true;
      } else orbitPos = targetPos;
    }
    if (drag || Math.abs(velocity) > .0012) {
      const index = ((Math.round(orbitPos) % input.items.length) + input.items.length) % input.items.length;
      const key = input.items[index]?.key;
      if (key && key !== input.focusedKey) onFocus(key);
    }
    const camRate = reduce ? 1 : 1 - Math.pow(.78, dtFactor);
    if (Math.abs(targetZoom - cameraZoom) > .001) { cameraZoom += (targetZoom - cameraZoom) * camRate; more = !reduce || more; }
    else cameraZoom = targetZoom;
    if (Math.abs(targetPanY - panY) > .25) { panY += (targetPanY - panY) * camRate; more = !reduce || more; }
    else panY = targetPanY;
    const targetDim = input.expandedKey ? 1 : 0;
    if (Math.abs(targetDim - dim) > .0018) { dim += (targetDim - dim) * (reduce ? 1 : 1 - Math.pow(.76, dtFactor)); more = !reduce || more; }
    else dim = targetDim;
    const mt = reduce || morphStart === null ? 1 : clamp((ts - morphStart) / 520, 0, 1);
    if (mt < 1) more = true; else morphStart = null;
    const dealActive = !reduce && dealStart !== null && ts - dealStart < 620 + 110;
    if (dealActive) more = true; else dealStart = null;
    const mounted = slots();
    input.items.forEach((item, i) => {
      const slot = mounted.get(item.key); if (!slot) return;
      let pose = input.formation === 'grid'
        ? computeGridPose(i, input.items.length, input.vw, input.vh, input.scrollY)
        : computeCylinderPose(item.groupIdx, input.totalGroups, item.slotIdx, item.slotsPerOrbit,
          orbitPos, input.vw, cameraZoom, panY, true, input.hasCategoryFocus === true);
      if (mt < 1 && morphFrom.has(item.key)) {
        const eased = easeInOutCubic(mt); pose = lerpPose(morphFrom.get(item.key), pose, eased);
        pose.z += Math.sin(eased * Math.PI) * 48;
      }
      if (dealActive) {
        const order = ((i - orbitPos) % input.items.length + input.items.length) % input.items.length;
        const progress = easeOutQuint((ts - dealStart - Math.min(6, order) * 20) / (620 - 60));
        pose = lerpPose({ x: 24, y: 36 - i * 2.5, z: -390 - i * 16, rotX: 28,
          rotY: (i - (input.items.length - 1) * .5) * 2.4,
          rotZ: (i - (input.items.length - 1) * .5) * 5.2, scale: .54, opacity: .08 }, pose, progress);
        pose.y += Math.sin(progress * Math.PI) * -32;
      }
      const targetExpand = item.key === input.expandedKey ? 1 : 0;
      let expanded = expandMap.get(item.key) || 0;
      if (Math.abs(targetExpand - expanded) > .0015) {
        expanded += (targetExpand - expanded) * (reduce ? 1 : 1 - Math.pow(.74, dtFactor)); more = !reduce || more;
      } else expanded = targetExpand;
      expandMap.set(item.key, expanded);
      const recede = dim * (1 - expanded);
      pose.z -= 88 * recede; pose.scale *= 1 - .06 * recede; pose.opacity *= 1 - .62 * recede;
      if (expanded > .001) {
        const heroScale = Math.min(1.06, Math.max(.82, (input.vh - 80) / 408)) * (input.vw < 640 ? .88 : 1);
        pose = lerpPose(pose, { x: 0, y: -8, z: 180, rotX: 0, rotY: 0, rotZ: 0, scale: heroScale, opacity: 0 }, expanded);
        pose.opacity = Math.max(0, 1 - expanded * 1.45);
      }
      poses.set(item.key, pose);
      slot.style.zIndex = String(Math.round(500 + pose.z + expanded * 400));
      slot.style.opacity = pose.opacity.toFixed(3);
      slot.style.pointerEvents = pose.opacity < .08 ? 'none' : 'auto';
      slot.style.transform = `translate3d(${pose.x.toFixed(2)}px, ${pose.y.toFixed(2)}px, ${pose.z.toFixed(2)}px) rotateX(${pose.rotX.toFixed(2)}deg) rotateY(${pose.rotY.toFixed(2)}deg) rotateZ(${pose.rotZ.toFixed(2)}deg) scale(${pose.scale.toFixed(3)})`;
      slot.style.willChange = more ? 'transform, opacity' : 'auto';
    });
    if (more && !reduce) schedule(); else lastTs = 0;
  }

  function publishCamera() {
    onCamera({ orbit: targetPos, zoom: targetZoom });
    schedule();
  }

  function snapToVisibleCard(key, immediate = false) {
    if (!active()) return false;
    const index = input.items.findIndex(item => item.key === key);
    if (index < 0) return false;
    targetPos = snapOriginalGalleryOrbit(orbitPos, index, input.items.length);
    velocity = 0;
    if (immediate || reduced()) orbitPos = targetPos;
    publishCamera();
    return true;
  }

  function update(next, { snapToFocus = false } = {}) {
    if (next.inWorks && !input?.inWorks) pendingDeal = true;
    if (!next.inWorks) { pendingDeal = false; dealStart = null; }
    if (next.formation !== previousFormation && previousFormation !== null) {
      morphFrom.clear(); for (const [key, pose] of poses) morphFrom.set(key, { ...pose });
      morphStart = now(); resetTilts();
      if (hold?.timer != null) clearHold();
      endDrag();
    }
    if (next.orbit !== lastOrbitInput) { targetPos = next.orbit; lastOrbitInput = next.orbit; }
    if (next.zoom !== lastZoomInput) { targetZoom = next.zoom; lastZoomInput = next.zoom; }
    previousFormation = next.formation; input = next;
    // Occlusion pauses motion, not the selected work's inspect/launch controls.
    syncInspect(next.active ? next.expandedKey : null);
    const keySet = new Set(next.items.map(item => item.key));
    for (const map of [poses, expandMap, morphFrom]) for (const key of map.keys()) if (!keySet.has(key)) map.delete(key);
    if (!active()) { stop(); endDrag(); clearHold(); resetTilts(); velocity = 0; return; }
    if (hold?.timer != null && (next.selectMode || !keySet.has(hold.key))) clearHold();
    if (pendingDeal) {
      pendingDeal = false;
      dim = 0;
      expandMap.clear();
      resetTilts();
      dealStart = reduced() ? null : now();
      snapToVisibleCard(next.focusedKey, true);
    } else if (snapToFocus) {
      resetTilts();
      snapToVisibleCard(next.focusedKey);
    }
    schedule();
  }

  function pointerMove(e) {
    if (hold?.timer != null && e.pointerId === hold.id
      && (Math.abs(e.clientX - hold.x) > 6 || Math.abs(e.clientY - hold.y) > 6)) clearHold();
    if (drag && e.pointerId === drag.id) {
      const time = now(), dx = e.clientX - drag.x, dy = e.clientY - drag.y, dt = Math.max(8, time - drag.ts);
      drag.x = e.clientX; drag.y = e.clientY; drag.ts = time; drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.moved > 8 && input.expandedKey) onCollapse();
      const delta = -dx * (2.6 / Math.max(360, input.vw));
      orbitPos += delta; targetPos = Math.round(orbitPos);
      velocity = reduced() ? 0 : clamp(delta / dt * 16.67, -.75, .75);
      targetPanY = clamp(targetPanY + dy * .85, -360, 360); schedule(); return;
    }
    if (reduced() || doc.hidden || !host.contains(e.target)) return;
    const card = e.target.closest?.('.inspect-unified-card') || (active() ? e.target.closest?.('.spatial-card') : null);
    if (!card) return;
    const rect = card.getBoundingClientRect(); if (!rect.width || !rect.height) return;
    const x = clamp((e.clientX - rect.left) / rect.width, 0, 1), y = clamp((e.clientY - rect.top) / rect.height, 0, 1);
    const inspect = card.matches('.inspect-unified-card'), hero = Boolean(card.closest('.is-expanded-hero'));
    const maxDeg = inspect ? 3.2 : hero ? 6.5 : 15.5;
    card.classList.add('is-tilting');
    const values = { 'tilt-x': `${((.5 - y) * maxDeg * 2).toFixed(2)}deg`,
      'tilt-y': `${((x - .5) * maxDeg * 2).toFixed(2)}deg`,
      'glare-x': `${(x * 100).toFixed(1)}%`, 'glare-y': `${(y * 100).toFixed(1)}%`,
      'foil-shift': `${(18 + x * 64 + (.5 - y) * 18).toFixed(1)}%` };
    if (!inspect) values['hover-z'] = hero ? '18px' : '12px';
    if (inspect || hero) {
      values['shadow-x'] = `${((.5 - x) * (inspect ? 14 : 28)).toFixed(1)}px`;
      values['shadow-y'] = `${(26 + (.5 - y) * (inspect ? 10 : 20)).toFixed(1)}px`;
    }
    for (const [key, value] of Object.entries(values)) card.style.setProperty(`--${key}`, value);
  }
  function pointerOut(e) {
    const card = e.target.closest?.('.inspect-unified-card, .spatial-card');
    if (card && !card.contains(e.relatedTarget)) resetWorkCardTilt(card);
  }
  function pointerDown(e) {
    if (!active() || e.button !== 0 || e.isPrimary === false) return;
    clearHold();
    // A new physical press cannot be the compatibility click of the last gesture.
    suppressUntil = 0;
    const trigger = e.target.closest?.('.spatial-card-trigger');
    const key = trigger?.getAttribute('data-card-id');
    if (!input.selectMode && key && world.contains(trigger) && input.items.some(item => item.key === key)) {
      const pressed = { id: e.pointerId, x: e.clientX, y: e.clientY, key, timer: null };
      hold = pressed;
      // OpenDesign's native 450 ms card hold enters the existing multi-select, not inspection.
      pressed.timer = win.setTimeout(() => {
        if (hold !== pressed || !active() || input.selectMode || !world.contains(trigger)) return clearHold();
        pressed.timer = null;
        endDrag();
        velocity = 0;
        onLongPress(key);
      }, 450);
    }
    if (input.formation === 'grid' || input.items.length <= 1
      || e.target.closest?.('.is-expanded-hero, #works-inspect-panel, #works-3d-camera-hud')) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, ts: now(), moved: 0 };
    velocity = 0; viewport.classList.add('is-dragging'); resetTilts();
  }
  function pointerUp(e) {
    if (hold && (e.pointerId === undefined || e.pointerId === hold.id)) {
      if (hold.timer === null) suppressUntil = now() + 450;
      clearHold();
    }
    if (!drag || (e.pointerId !== undefined && e.pointerId !== drag.id)) return;
    if (drag.moved > 7) suppressUntil = now() + 180;
    endDrag(); targetPos = Math.round(orbitPos + velocity * 7);
    onCamera({ orbit: targetPos, zoom: targetZoom }); schedule();
  }
  function wheel(e) {
    if (hold?.timer != null) clearHold();
    if (!active() || input.formation === 'grid' || e.target.closest?.('#works-inspect-panel')) return;
    e.preventDefault(); if (input.expandedKey) onCollapse();
    if (e.ctrlKey || e.metaKey) targetPanY = clamp(targetPanY - e.deltaY * .55, -360, 360);
    else if (e.altKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const delta = e.altKey ? (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) : e.deltaX;
      velocity = clamp(velocity + clamp(delta * .0022, -.42, .42), -.65, .65);
      targetPos = Math.round(orbitPos + velocity * 8);
    } else targetZoom = clamp(targetZoom - e.deltaY * .0018, .55, 1.45);
    onCamera({ orbit: targetPos, zoom: targetZoom }); schedule();
  }
  function click(e) { if (e.detail !== 0 && now() < suppressUntil) { e.preventDefault(); e.stopImmediatePropagation(); } }
  function visibility() {
    syncInspect(input?.active ? input.expandedKey : null);
    if (doc.hidden) { stop(); endDrag(); clearHold(); resetTilts(); velocity = 0; } else if (input) update(input);
  }
  function blur() { endDrag(); clearHold(); resetTilts(); velocity = 0; targetPos = Math.round(orbitPos); schedule(); }
  function motionPreference() {
    if (reduced()) {
      dealStart = null;
      if (inspectFrame !== null) {
        win.cancelAnimationFrame(inspectFrame); inspectFrame = null;
        inspectPanel.classList.add('is-open');
      }
    }
    resetTilts(); schedule();
  }
  const listeners = [[win, 'pointermove', pointerMove], [host, 'pointerout', pointerOut],
    [viewport, 'pointerdown', pointerDown], [win, 'pointerup', pointerUp], [win, 'pointercancel', pointerUp],
    [viewport, 'wheel', wheel, { passive: false }], [world, 'click', click, true], [doc, 'visibilitychange', visibility], [win, 'blur', blur]];
  for (const [target, type, callback, options] of listeners) target.addEventListener(type, callback, options);
  media?.addEventListener?.('change', motionPreference);
  return { update, snapToCard(key, immediate = false) {
    return (immediate || input?.formation === 'cylinder') && snapToVisibleCard(key, immediate);
  }, step(stepDelta, focusedKey) {
    if (!active() || drag || input.items.length <= 1) return null;
    const focusIndex = input.items.findIndex(item => item.key === focusedKey);
    const next = nextOriginalGalleryStep(targetPos, stepDelta, input.items, focusIndex);
    targetPos = next.targetPos;
    velocity = next.velocity;
    if (reduced()) orbitPos = targetPos;
    publishCamera();
    return next.key;
  }, adjustZoom(direction) {
    targetZoom = adjustOriginalGalleryZoom(targetZoom, direction);
    publishCamera();
  }, resetCamera() {
    const view = resetOriginalGalleryView();
    targetZoom = view.zoom; targetPanY = view.panY;
    publishCamera();
  }, dispose() {
    disposed = true; stop(); syncInspect(null); endDrag(); clearHold(); resetTilts();
    for (const [target, type, callback, options] of listeners) target.removeEventListener(type, callback, options);
    media?.removeEventListener?.('change', motionPreference);
  } };
}
