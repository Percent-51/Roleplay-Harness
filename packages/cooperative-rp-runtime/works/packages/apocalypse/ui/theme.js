// 复用用户自有 game/ui/theme.js 的七日色温插值与 WCAG 对比度选择；
// 视觉层 v2：明暗随宿主（data-host-theme / data-rph-theme-mode / prefers-color-scheme），末日进度仅染色温不翻转明暗。
export const OUTBREAK_MINUTE = 10080;
export const GAME_START = Date.UTC(2033, 9, 9, 19, 0);
const darkQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;

export function currentMode(root = globalThis.document?.documentElement) {
  if (root?.dataset?.hostTheme === 'dark' || root?.dataset?.rphThemeMode === 'dark') return 'dark';
  if (root?.dataset?.hostTheme === 'light' || root?.dataset?.rphThemeMode === 'light') return 'light';
  return darkQuery?.matches ? 'dark' : 'light';
}

export function calendarTime(minute = 0) {
  const date = new Date(GAME_START + minute * 60000);
  const pad = value => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} 周${'日一二三四五六'[date.getUTCDay()]} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

export function countdown(minute = 0) {
  if (minute >= OUTBREAK_MINUTE) return `末世第 ${Math.floor((minute - OUTBREAK_MINUTE) / 1440) + 1} 天`;
  const remaining = OUTBREAK_MINUTE - minute;
  return `距爆发 ${Math.floor(remaining / 1440)}天${String(Math.floor(remaining % 1440 / 60)).padStart(2, '0')}时`;
}

const STOPS = [
  { at: 0, bg: '#eef6fd', panel: '#ffffff', secondary: '#e3effa', accent: '#216ab5', land: '#f4f7ed', water: '#9fcfee' },
  { at: 0.35, bg: '#eef0f6', panel: '#fafaff', secondary: '#e6e6f1', accent: '#61538f', land: '#efece9', water: '#b2c3df' },
  { at: 0.65, bg: '#eddadd', panel: '#fae9e7', secondary: '#e5c9cf', accent: '#a32e48', land: '#e8c2bb', water: '#b799ac' },
  { at: 0.85, bg: '#4d202b', panel: '#69323e', secondary: '#592430', accent: '#b92540', land: '#dca49e', water: '#774756' },
  { at: 1, bg: '#19090f', panel: '#301019', secondary: '#45151f', accent: '#bf2440', land: '#d68f90', water: '#542638' }
];

function channels(hex) {
  return [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
}

function mix(start, end, amount) {
  const final = channels(end);
  return '#' + channels(start).map((value, index) => Math.round(value + (final[index] - value) * amount).toString(16).padStart(2, '0')).join('');
}

function luminance(color) {
  return channels(color).map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }).reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);
}

function contrast(first, second) {
  const values = [luminance(first), luminance(second)].sort((left, right) => right - left);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function readableText(backgrounds) {
  const score = (color) => Math.min(...backgrounds.map((bg) => contrast(color, bg)));
  const preferred = ['#102238', '#fff6f3'].sort((a, b) => score(b) - score(a))[0];
  if (score(preferred) >= 4.5) return preferred;
  return ['#000000', '#ffffff'].sort((a, b) => score(b) - score(a))[0];
}

export function getTheme(minute = 0, mode = currentMode()) {
  const progress = Math.max(0, Math.min(1, Number.isFinite(minute) ? minute / OUTBREAK_MINUTE : 0));
  const stopIndex = STOPS.findIndex((stop) => stop.at >= progress);
  const end = STOPS[stopIndex];
  const start = STOPS[Math.max(0, stopIndex - 1)];
  const amount = start === end ? 0 : (progress - start.at) / (end.at - start.at);
  const palette = Object.fromEntries(['bg', 'panel', 'secondary', 'accent', 'land', 'water'].map((key) => [key, mix(start[key], end[key], amount)]));
  // Surfaces converge smoothly around middle luminance, before text is chosen.
  // This keeps a shared foreground readable without letting it drive background jumps.
  const distance = Math.abs(luminance(palette.bg) - 0.179);
  const spread = Math.max(0, Math.min(1, (distance - 0.015) / 0.10));
  const separation = spread * spread * (3 - 2 * spread);
  for (const key of ['panel', 'secondary']) palette[key] = mix(palette.bg, palette[key], separation);
  const surfaces = [palette.bg, palette.panel, palette.secondary];
  const text = readableText(surfaces);
  const mutedCandidate = mix(palette.panel, text, 0.82);
  const muted = Math.min(...surfaces.map((surface) => contrast(mutedCandidate, surface))) >= 4.5 ? mutedCandidate : text;
  const emphasis = Math.min(...surfaces.map((surface) => contrast(palette.accent, surface))) >= 4.5 ? palette.accent : text;
  const colors = {
    bg: palette.bg, panel: palette.panel, 'panel-2': palette.secondary,
    line: mix(palette.panel, text, 0.24), text, muted, dim: muted,
    accent: palette.accent, 'accent-soft': emphasis, 'accent-text': readableText([palette.accent]),
    gold: emphasis, input: palette.panel, hover: palette.secondary,
    'map-water': palette.water, 'map-land': palette.land,
    'body-healthy': mix('#34846f', '#76b5a5', progress),
    'body-minor': mix('#aa7c26', '#d6aa5e', progress),
    'body-moderate': mix('#b45032', '#e88a65', progress),
    'body-disabled': mix('#9e233b', '#df516d', progress),
    'doom-glow': `rgba(160, 0, 30, ${(progress ** 3 * 0.24).toFixed(3)})`
  };
  return {
    progress, colors, scheme: luminance(text) < 0.5 ? 'light' : 'dark',
    map: mode === 'dark' ? {
      background: mix('#0f1215', '#1a0a0e', progress * 0.6),
      land: mix('#1a2026', '#2a1418', progress * 0.5),
      water: mix('#0f1a24', '#1c0f17', progress * 0.5),
      boundary: mix('#3b5568', '#8a3443', progress),
      text: '#c3ccd6', halo: '#0f1215'
    } : {
      background: palette.bg, land: palette.land, water: palette.water,
      boundary: mix('#456f94', '#742334', progress),
      text: '#162c40', halo: palette.land
    }
  };
}

export function applyTheme(minute, root = document.documentElement) {
  const mode = currentMode(root);
  const theme = getTheme(minute, mode);
  const hostDark = mode === 'dark';
  const colors = { ...theme.colors };
  let scheme = theme.scheme;
  if (hostDark && luminance(colors.bg) > 0.22) {
    const progress = theme.progress;
    const bg = progress >= 0.55 ? '#1c1218' : '#111722';
    const panel = progress >= 0.55 ? '#261820' : '#192232';
    const panel2 = progress >= 0.55 ? '#312029' : '#212d42';
    const accent = progress >= 0.55 ? '#e05b74' : '#4e9af1';
    const accentSoft = progress >= 0.55 ? '#f2778e' : '#63a8f7';
    Object.assign(colors, {
      bg,
      panel,
      'panel-2': panel2,
      line: progress >= 0.55 ? 'rgba(232, 168, 184, 0.24)' : 'rgba(148, 184, 224, 0.22)',
      text: '#e6edf8',
      muted: '#97aac2',
      dim: '#97aac2',
      accent,
      'accent-soft': accentSoft,
      'accent-text': '#0b1220',
      gold: accentSoft,
      input: panel,
      hover: panel2,
    });
    scheme = 'dark';
  }
  for (const [name, value] of Object.entries(colors)) root.style.setProperty(`--${name}`, value);
  root.style.removeProperty('color-scheme');
  root.dataset.themeMode = mode;
  root.style.setProperty('--doom-p', theme.progress.toFixed(3));
  root.dataset.theme = theme.progress >= 1 ? 'outbreak' : theme.progress > 0 ? 'warning' : 'calm';
  root.dataset.doomProgress = String(theme.progress);
  return { ...theme, colors, scheme };
}

export function watchThemeMode(onChange, root = globalThis.document?.documentElement) {
  if (!root) return () => {};
  const notify = () => {
    const mode = currentMode(root);
    root.dataset.themeMode = mode;
    onChange?.(mode);
  };
  darkQuery?.addEventListener?.('change', notify);
  let observer = null;
  if (typeof MutationObserver === 'function') {
    observer = new MutationObserver(notify);
    observer.observe(root, { attributes: true, attributeFilter: ['data-host-theme', 'data-rph-theme-mode'] });
  }
  return () => {
    darkQuery?.removeEventListener?.('change', notify);
    observer?.disconnect();
  };
}
if (globalThis.document?.documentElement) {
  document.documentElement.dataset.themeMode = currentMode();
  watchThemeMode();
}
