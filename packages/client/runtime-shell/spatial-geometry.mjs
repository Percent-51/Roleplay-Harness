// Spatial gallery pose math aligned 1:1 with frozen OpenDesign app.js (lines 1187-1256).
// Pure functions only — zero demo entities, zero DOM mutation.

export function workKey(work) {
  return JSON.stringify([work.runtimeId, work.workId]);
}

export function getGridLayoutMetrics(total, vw) {
  const safeW = Math.max(360, vw - 48);
  const isMobile = vw < 768;
  const isDesktop5 = vw >= 1024;
  const gapX = isMobile ? 12 : isDesktop5 ? 16 : 18;
  const gapY = isMobile ? 12 : 14;
  let cols;
  let colW;
  if (isDesktop5) {
    cols = 5;
    colW = Math.max(176, Math.min(232, Math.floor((safeW - gapX * 4) / 5)));
  } else {
    colW = isMobile ? 168 : 206;
    cols = Math.max(2, Math.min(4, Math.floor((safeW + gapX) / (colW + gapX))));
  }
  const cardH = Math.round(colW * 1.333);
  const rows = Math.max(1, Math.ceil(Math.max(1, total) / cols));
  const totalH = rows * cardH + Math.max(0, rows - 1) * gapY;
  return { colW, gapX, gapY, cardH, cols, rows, totalH };
}

export function computeGridPose(index, total, vw, vh, scrollY = 0) {
  const { colW, gapX, gapY, cardH, cols, rows, totalH } = getGridLayoutMetrics(total, vw);
  const col = index % cols;
  const row = Math.floor(index / cols);
  const itemsInRow = row === rows - 1 ? total - row * cols : cols;
  const rowWidth = itemsInRow * colW + (itemsInRow - 1) * gapX;
  const startX = -rowWidth * 0.5 + colW * 0.5;
  // Phones give the first row a little breathing room above it so the 3:4 cover
  // is never clipped by the section padding.
  const topPad = vw < 768 ? 40 : 16;
  const topOrigin = Math.max(-vh * 0.5 + cardH * 0.5 + topPad, -totalH * 0.5 + cardH * 0.5);
  const x = startX + col * (colW + gapX);
  const y = topOrigin + row * (cardH + gapY) - scrollY;
  // The phone grid column is already 168px, so 1:1 scale fills the two columns.
  // Desktop keeps the original collector-card scale.
  const scale = vw < 768 ? 1 : Math.min(1.06, Math.max(0.76, colW / 232));
  return { x, y, z: 0, rotX: 0, rotY: 0, rotZ: 0, scale, opacity: 1 };
}

export function computeCylinderPose(groupIdx, totalGroups, slotIdx, slotsPerOrbit, orbitPos, vw, cameraZoom, cameraPanY, isHighlighted, hasHighlight) {
  const compact = vw < 768 ? 0.72 : vw < 980 ? 0.84 : vw < 1180 ? 0.92 : 1;
  const effectiveSlots = Math.max(1, slotsPerOrbit);
  const ringSlots = Math.max(4, effectiveSlots);
  const angleStep = (Math.PI * 2) / ringSlots;
  if (hasHighlight && !isHighlighted) {
    return { x: 0, y: 0, z: -320, rotX: 0, rotY: 0, rotZ: 0, scale: 0.4, opacity: 0 };
  }
  const activeTotalGroups = hasHighlight ? 1 : Math.max(1, totalGroups);
  const activeGroupIdx = hasHighlight ? 0 : groupIdx;
  const tierTheta = (slotIdx - orbitPos * 0.5) * angleStep;
  const radius = Math.max(210, Math.min(360, 140 + ringSlots * 24)) * compact * cameraZoom;
  const baseScale = (activeTotalGroups >= 3 ? 0.62 : activeTotalGroups === 2 ? 0.72 : 0.88) * cameraZoom;
  const tierGapY = (activeTotalGroups >= 3 ? 216 : 244) * compact * cameraZoom;
  const tierCenterOffset = (activeGroupIdx - (activeTotalGroups - 1) * 0.5) * tierGapY + cameraPanY;
  const cosT = Math.cos(tierTheta);
  const normFront = (cosT + 1) * 0.5;
  const x = Math.sin(tierTheta) * radius;
  const z = (cosT - 1) * radius * 0.82;
  const y = tierCenterOffset;
  const rotY = (tierTheta * 180) / Math.PI;
  const scale = baseScale * (0.86 + normFront * 0.14);
  const opacity = Math.max(0.32, 0.4 + normFront * 0.6);
  return { x, y, z, rotX: 0, rotY, rotZ: 0, scale, opacity };
}
