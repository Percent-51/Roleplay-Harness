// SPDX-License-Identifier: AGPL-3.0
// Audited public surfaces of the bundled 4.0.0 dossier. Never resolve this
// profile from an installed package's self-reported ID or UI configuration.
import { readFileSync } from 'node:fs';

export const dossierStage = Object.freeze({
  workId: 'apocalypse-edge-v3', version: '4.0.0',
  files: ['index.html', 'bridge.js', 'panel.js', 'theme.js', 'panel.css', 'map.js', 'map-worker.js',
    'admin-style.js', 'known-danger.js', 'assets/ui/body-silhouette.svg',
    'assets/vendor/maplibre-gl-5.6.2/maplibre-gl.js', 'assets/vendor/maplibre-gl-5.6.2/maplibre-gl.css',
    ...['world-regions', 'ocean-dividers', 'ne_110m_admin_0_countries', 'china-national', 'china-provinces-detail',
      'china-city-regions-detail', 'map-labels'].map(id => `assets/geo/${id}.geojson`)],
  imageIds: Object.freeze(['cover', 'campus_auditorium', 'player_campus_dormitory']),
  openings: [
    { id:'auditorium-rebirth-eve', anchorId:'concert', historyId:'original', minute:1140, time:0 },
    { id:'dorm-quiet-dusk', anchorId:'return', historyId:'inferred-return', minute:1170, time:30 },
  ],
  requiredFields: ['body_summary', 'body_injuries', 'carried_items'],
  preferences: { activeTab:['body','notes','map','loop'], draftNote:'string', themeLock:'boolean',
    themeChoice:['calm','warning','blood'], fontSize:['normal','large'], mapFilter:['all','current'] },
  aliases: { 'original-bridge.js':'bridge.js' },
  defaults: { carriedClueIds:[] },
});

export function adaptDossierAsset(name, bytes) {
  if (name === 'bridge.js') return readFileSync(new URL('./apocalypse-anchor-bridge.mjs', import.meta.url));
  if (name === 'map.js') {
    // Both campus locations use the original city's default centre. Exclude
    // the full campaign coordinate catalogue from the leased module itself.
    const source = bytes.toString('utf8');
    const start = source.indexOf('const LOCATION_COORDS = {');
    const end = source.indexOf('export function storyPosition');
    if (start < 0 || end <= start) throw new Error('地图版本不匹配');
    return Buffer.from(source.slice(0,start) + 'const LOCATION_COORDS = {};\n' + source.slice(end));
  }
  if (name === 'index.html') {
    // Do not flash the standard opening's time or countdown before the handshake.
    return Buffer.from(bytes.toString('utf8').replace(/(<(?:span|time) id="(?:calendar|countdown)">)[^<]*/g, '$1'));
  }
  return bytes;
}
