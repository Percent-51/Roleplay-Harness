import { loadGeography, buildAdminStyle, applyAdminPalette } from './admin-style.js';
import { projectKnownDanger } from './known-danger.js';
import { alignOpaqueWorkerOrigin } from './map-worker.js';

const LOCATION_COORDS = {
  jingdu_project_research_site: [116.4, 39.9],
  jingdu_ruins_crater_edge: [116.32, 39.86],
  central_strategic_bunker: [116.18, 40.02],
  jinmen_nuclear_power_coast: [117.78, 38.98],
  zhubi_walled_satellite_city: [120.85, 37.38],
  west_provincial_highway_checkpoint: [121.08, 37.45],
  coastal_airport_supply_island: [121.95, 37.68],
  yanhai_port_shipyard: [121.48, 37.56],
  yanhai_cold_chain_logistics: [121.46, 37.54],
  yanhai_thermal_power_grid: [121.52, 37.52],
  yanhai_ordnance_arsenal: [121.22, 37.38],
  suburban_prison_fortress: [121.34, 37.62],
  suburban_controller_factory: [121.26, 37.58],
};

export function storyPosition(location) {
  return LOCATION_COORDS[location?.id] ?? [121.4, 37.5];
}

export async function createOfflineMap({ container, frame, palette, onPin, onStatus }) {
  const geography = await loadGeography();
  await alignOpaqueWorkerOrigin(globalThis.maplibregl);
  const map = new globalThis.maplibregl.Map({
    container, style: buildAdminStyle(geography, palette), center: storyPosition(frame.location), zoom: 7,
    attributionControl: { compact: true }, renderWorldCopies: false,
  });
  let current = frame;
  let currentPalette = palette;
  let pinMode = false;
  let markers = [];
  let labels = [];
  let previousLocation = current.location.id;
  map.addControl(new globalThis.maplibregl.NavigationControl({ showCompass: false }), 'top-left');
  map.on('error', event => { container.dataset.error = event.error.message; onStatus(`离线地图：${event.error.message}`, true); });
  map.on('click', event => { if (pinMode) onPin({ lon: event.lngLat.lng, lat: event.lngLat.lat }); });

  function mark(position, text, className, title = text) {
    const element = document.createElement('span');
    element.className = `map-marker ${className}`;
    element.textContent = text;
    element.title = title;
    markers.push(new globalThis.maplibregl.Marker({ element }).setLngLat(position).addTo(map));
  }

  function drawLabels() {
    for (const label of labels) label.remove();
    labels = [];
    const zoom = map.getZoom();
    const level = zoom < 4.5 ? 'country' : zoom < 6 ? 'region' : 'city';
    const bounds = map.getBounds();
    const visible = geography['map-labels'].features.filter(feature => feature.properties.level === level && bounds.contains(feature.geometry.coordinates));
    // Keep place names off the player, notes and hazard markers, even at world scale.
    const occupied = markers.map(marker => map.project(marker.getLngLat()));
    for (const feature of visible) {
      if (labels.length >= 70) break;
      const point = map.project(feature.geometry.coordinates);
      if (occupied.some(p => Math.abs(point.x - p.x) < 76 && Math.abs(point.y - p.y) < 28)) continue;
      occupied.push(point);
      const element = document.createElement('span');
      element.className = 'map-label';
      element.textContent = feature.properties.name;
      labels.push(new globalThis.maplibregl.Marker({ element }).setLngLat(feature.geometry.coordinates).addTo(map));
    }
  }

  function draw() {
    if (!map.isStyleLoaded()) return;
    for (const marker of markers) marker.remove();
    markers = [];
    mark(storyPosition(current.location), current.location.name, 'player', `${current.location.name} · 大致位置`);
    for (const pin of current.uiState.pins || []) {
      if (current.uiState.mapFilter === 'current' && pin.cycle !== current.cycle) continue;
      mark([pin.lon, pin.lat], pin.note, 'pin', `第 ${pin.cycle} 世 · ${pin.gameTime} · ${pin.note}`);
    }
    const danger = projectKnownDanger(current.aiState.known_danger_zones);
    map.getSource('danger').setData(danger);
    for (const feature of danger.features) {
      const zone = feature.properties;
      mark([zone.lon, zone.lat], zone.name, `danger ${zone.state}`, `${zone.state === 'rumor' ? '传闻' : '已证实'} · ${zone.note || ''}`);
    }
    applyAdminPalette(map, currentPalette);
    drawLabels();
  }
  map.on('load', () => { container.dataset.ready = 'true'; draw(); });
  map.on('moveend', drawLabels);
  return {
    update(next, nextPalette) {
      current = next;
      currentPalette = nextPalette;
      if (previousLocation !== next.location.id) { previousLocation = next.location.id; map.jumpTo({ center: storyPosition(next.location), zoom: 7 }); }
      draw();
    },
    resize: () => map.resize(),
    locate: () => map.jumpTo({ center: storyPosition(current.location), zoom: 7 }),
    world: () => map.jumpTo({ center: [105, 30], zoom: 1.8 }),
    setPinMode(value) { pinMode = value; container.toggleAttribute('data-picking', value); map.getCanvas().style.cursor = value ? 'crosshair' : ''; },
    inspect: () => ({ ready: map.isStyleLoaded(), sources: Object.keys(map.getStyle().sources), danger: projectKnownDanger(current.aiState.known_danger_zones).features.length }),
  };
}
