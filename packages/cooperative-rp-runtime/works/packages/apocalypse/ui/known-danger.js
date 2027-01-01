// 仅投影已经进入玩家可见 AI 现场状态的危险区；不读取幕后世界书。
export function projectKnownDanger(zones = []) {
  const features = [];
  for (const zone of zones) {
    if (!Number.isFinite(zone.lon) || !Number.isFinite(zone.lat) || Math.abs(zone.lon) > 180 || Math.abs(zone.lat) > 85
        || !['confirmed', 'rumor'].includes(zone.state) || !['exact', 'approximate'].includes(zone.precision)) continue;
    const radius = Number.isFinite(zone.radiusKm) && zone.radiusKm > 0 ? zone.radiusKm : (zone.precision === 'exact' ? 0.2 : 3);
    const dy = radius / 111.32;
    const dx = dy / Math.cos(zone.lat * Math.PI / 180);
    const ring = [[zone.lon-dx,zone.lat-dy],[zone.lon+dx,zone.lat-dy],[zone.lon+dx,zone.lat+dy],[zone.lon-dx,zone.lat+dy],[zone.lon-dx,zone.lat-dy]];
    features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { ...zone } });
  }
  return { type: 'FeatureCollection', features };
}
