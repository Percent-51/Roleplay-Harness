// 改造自用户自有 game/ui/map/admin-style.js：只保留本地概略轮廓与经纬网，无瓦片、sprite 或在线字形。
export const GEO_FILES = ['world-regions', 'ocean-dividers', 'ne_110m_admin_0_countries', 'china-national', 'china-provinces-detail', 'china-city-regions-detail', 'map-labels'];

export async function loadGeography() {
  const entries = await Promise.all(GEO_FILES.map(async name => {
    const response = await fetch(new URL(`assets/geo/${name}.geojson`, import.meta.url));
    if (!response.ok) throw new Error(`本地地图文件未能读取：${name}（${response.status}）`);
    return [name, await response.json()];
  }));
  return Object.fromEntries(entries);
}

export function buildAdminStyle(data, palette) {
  const countries = { type: 'FeatureCollection', features: [
    ...data.ne_110m_admin_0_countries.features.filter(feature => !['CHN', 'TWN'].includes(feature.properties.ADM0_A3)),
    ...data['china-national'].features,
  ] };
  const source = features => ({ type: 'geojson', data: features });
  return {
    version: 8,
    sources: {
      countries: { ...source(countries), attribution: 'Natural Earth · 公有领域' },
      regions: source(data['world-regions']),
      oceans: source(data['ocean-dividers']),
      coarseGrid: source(data['china-provinces-detail']),
      fineGrid: source(data['china-city-regions-detail']),
      danger: source({ type: 'FeatureCollection', features: [] }),
    },
    layers: [
      { id: 'ocean', type: 'background', paint: { 'background-color': palette.water } },
      { id: 'land', type: 'fill', source: 'countries', paint: { 'fill-color': palette.land } },
      { id: 'world-regions', type: 'line', source: 'regions', maxzoom: 2.5, filter: ['==', ['get', 'kind'], 'boundary'], paint: { 'line-color': palette.boundary, 'line-width': 0.8 } },
      { id: 'ocean-dividers', type: 'line', source: 'oceans', maxzoom: 2.5, paint: { 'line-color': palette.boundary, 'line-dasharray': [3, 3], 'line-opacity': 0.5 } },
      { id: 'country-borders', type: 'line', source: 'countries', paint: { 'line-color': palette.boundary, 'line-width': 1 } },
      { id: 'regional-grid', type: 'line', source: 'coarseGrid', minzoom: 4.5, paint: { 'line-color': palette.boundary, 'line-width': 0.9, 'line-dasharray': [4, 4], 'line-opacity': 0.55 } },
      { id: 'local-grid', type: 'line', source: 'fineGrid', minzoom: 6, paint: { 'line-color': palette.boundary, 'line-width': 0.65, 'line-dasharray': [2, 5], 'line-opacity': 0.38 } },
      { id: 'danger-confirmed', type: 'line', source: 'danger', filter: ['==', ['get', 'state'], 'confirmed'], paint: { 'line-color': '#bc2940', 'line-width': 2.5 } },
      { id: 'danger-rumor', type: 'line', source: 'danger', filter: ['==', ['get', 'state'], 'rumor'], paint: { 'line-color': '#bc2940', 'line-width': 2, 'line-dasharray': [3, 3] } },
    ],
  };
}

export function applyAdminPalette(map, palette) {
  if (!map?.isStyleLoaded()) return;
  map.setPaintProperty('ocean', 'background-color', palette.water);
  map.setPaintProperty('land', 'fill-color', palette.land);
  for (const id of ['world-regions', 'ocean-dividers', 'country-borders', 'regional-grid', 'local-grid']) map.setPaintProperty(id, 'line-color', palette.boundary);
}
