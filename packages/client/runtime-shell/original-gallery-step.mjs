// 由 project-original-gallery-step.mjs 投影 OpenDesign stepWorksOrbit 与环绕函数。
function wrapSignedDelta(rawDelta, count) {
  if (count <= 1) return 0;
  let d = ((rawDelta % count) + count) % count;
  if (d > count / 2) d -= count;
  return d;
}

function modIndex(val, count) {
  if (count <= 0) return 0;
  return ((Math.round(val) % count) + count) % count;
}

export function nextOriginalGalleryStep(targetPos, stepDelta, filtered, focusIndex) {
  const count = filtered.length;
  // 检视到目标卡、筛选和鼠标聚焦不一定改相机；步进以当前可见作品为准。
  const spatialStage = { targetPos: focusIndex < 0 ? targetPos : Math.round(targetPos) + wrapSignedDelta(focusIndex - Math.round(targetPos), count), velocity: 0 };
  const baseIdx = Math.round(spatialStage.targetPos);
  const nextPos = baseIdx + stepDelta;
  const nextCard = filtered[modIndex(nextPos, count)];
  spatialStage.targetPos = nextPos;
  spatialStage.velocity = 0;
  return { targetPos: spatialStage.targetPos, velocity: spatialStage.velocity, key: nextCard.key };
}

// 继续投影原 snapOrbitToCardIndex 与三项视角控件；状态权仍在实际运动层。
export function snapOriginalGalleryOrbit(orbitPos, targetIdx, count) {
  const spatialStage = { orbitPos };
  const delta = wrapSignedDelta(targetIdx - spatialStage.orbitPos, count);
  spatialStage.targetPos = spatialStage.orbitPos + delta;
  spatialStage.velocity = 0;
  return spatialStage.targetPos;
}

export function adjustOriginalGalleryZoom(zoom, direction) {
  return direction > 0 ? Math.min(1.45, +(zoom + 0.15).toFixed(2)) : Math.max(0.55, +(zoom - 0.15).toFixed(2));
}

export function resetOriginalGalleryView() {
  const spatialStage = {};
  spatialStage.targetZoom = 1;
  spatialStage.targetPanY = 0;
  return { zoom: spatialStage.targetZoom, panY: spatialStage.targetPanY };
}
