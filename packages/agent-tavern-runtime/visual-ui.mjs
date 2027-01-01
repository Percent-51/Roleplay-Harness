import { isDeepStrictEqual } from 'node:util';
import { compileDisplayTemplate, escapeDisplayHtml as escape } from '../compatibility/play-display-regex.mjs';
import { currentNode } from './store.mjs';
import { hudDifferenceType } from './pack.mjs';
import { clone } from './protocol.mjs';
import { visibleOptions } from './action-catalog.mjs';
import { publicationNotices } from '../publication-guard/index.mjs';

const stateText = value => value !== null && typeof value === 'object' ? JSON.stringify(value) : value;

function differenceRows(pack, state) {
  const hud = pack.ui.hud;
  if (!hud?.differences?.length) return [];
  const listed = new Set(hud.fields);
  const rows = [];
  for (const [index, row] of hud.differences.entries()) {
    const type = hudDifferenceType(pack, listed, row);
    if (!type || !Object.hasOwn(state, row.left) || !Object.hasOwn(state, row.right)) continue;
    const left = state[row.left], right = state[row.right];
    const valid = type === 'integer' ? Number.isSafeInteger : Number.isFinite;
    if (!valid(left) || !valid(right)) continue;
    const delta = left - right;
    if (!valid(delta)) continue;
    rows.push({ index, label: row.label, left: row.left, right: row.right, value: row.floorZero ? Math.max(0, delta) : delta });
  }
  return rows;
}
/** Calendar labels remain author-owned; the display clock reads the current hour. */
function displayState(state) {
  const values = clone(state);
  if (typeof state.timeDisplay === 'string' && typeof state.hourDisplay === 'string') {
    const hour = state.hourDisplay.padStart(2, '0');
    values.timeDisplay = /\d{1,2}:\d{2}/.test(state.timeDisplay)
      ? state.timeDisplay.replace(/\d{1,2}(?=:\d{2})/, hour)
      : `${state.timeDisplay} · ${hour}:00`;
  }
  return values;
}
const css = 'section{font:16px/1.65 var(--font-ui,system-ui);color:var(--text-primary,#322b25);padding:12px}h2{font-size:20px;margin:0 0 12px}h3{font-size:17px}dl{display:grid;grid-template-columns:minmax(6em,1fr) 2fr;gap:8px 16px}dt{color:var(--text-secondary,#62594f)}dd{margin:0;font-variant-numeric:tabular-nums}li{margin:8px 0}small{font-size:14px;color:var(--text-secondary,#62594f)}';
/** Static, script-free surfaces; the host turns option records into ordinary player input. */
export function projectVisualUi({ pack, session, archive = { items: [] }, deliveryStatus, showActionChoices = true } = {}) {
  const { chapter, beat } = currentNode(pack, session), turn = session.turns.at(-1);
  const options = showActionChoices ? visibleOptions(pack, session, turn) : [];
  const statusLabels = { writing: '正在写正文', continuing: '正文正在续写，已读内容保留', delivered: '正文已交付', cancelled: '已停止本次输出', failed: '本次输出未完成' };
  const activeStatus = deliveryStatus?.sessionId === session.sessionId && deliveryStatus.branchId === session.branchId && deliveryStatus.revision === session.revision
    ? statusLabels[deliveryStatus.state] : null;
  const fields = pack.ui.hud?.fields ?? Object.keys(pack.stateSchema);
  const displayValues = displayState(session.state);
  const hudDifferences = differenceRows(pack, session.state);
  const differences = hudDifferences.map(row => '<dt>' + escape(row.label) + '</dt><dd>' + row.value + '</dd>').join('');
  const values = fields.filter(key => Object.hasOwn(pack.stateSchema, key))
    .map(key => `<dt>${escape(pack.stateSchema[key].label ?? key)}</dt><dd>${escape(stateText(displayValues[key]))}</dd>`).join('');
  const changes = turn?.settled ? Object.keys(pack.stateSchema).filter(key => {
    const before = turn.before.state[key], after = turn.after.state[key];
    return before !== null && typeof before === 'object' ? !isDeepStrictEqual(before, after) : before !== after;
  })
    .map(key => ({ key, label: pack.stateSchema[key].label ?? key, before: turn.before.state[key], after: turn.after.state[key] })) : [];
  const notices = publicationNotices(pack, turn?.publicationAudit).map(notice => `<small role="status">${escape(notice)}</small>`).join('');
  const content = {
    hud: `<section><h2>${escape(chapter.title)}</h2><p>${escape(beat.title)}</p>${notices}<dl>${differences}${values}</dl></section>`,
    inline_card: `<section>${activeStatus ? `<p role="status">${escape(activeStatus)}</p>` : ''}<h2>${turn?.settled ? '接下来，你想……' : '故事等待你的行动'}</h2>${options.length ? `<ol>${options.map(row => `<li><strong>${escape(row.label)}</strong><br><small>${escape(row.input)}</small></li>`).join('')}</ol>` : ''}${changes.length ? `<h3>本回合变化</h3><ul>${changes.map(row => `<li>${escape(row.label)}：${escape(stateText(row.before))} → ${escape(stateText(row.after))}</li>`).join('')}</ul>` : ''}</section>`,
    panel_stage: `<section><h2>${escape(pack.title)}</h2><ol>${pack.chapters.map((row, index) => `<li><strong>${escape(row.title)}${index === session.progress.chapter ? ' · 当前幕' : ''}</strong><p>${escape(row.outline)}</p></li>`).join('')}</ol><h3>本分支档案</h3>${archive.items.length ? `<ul>${archive.items.map(row => `<li><strong>${escape(row.title)}</strong><p>${escape(row.summary)}</p></li>`).join('')}</ul>` : '<p>暂无已保存的档案。</p>'}</section>`,
  };
  const titles = { hud: '灯下近况', inline_card: '下一步', panel_stage: '故事与档案' };
  const surfaces = Object.entries(content).map(([kind, html]) => {
    const declaration = pack.ui[kind] ?? {};
    const custom = compileDisplayTemplate({ html: declaration.html ?? '', css: declaration.css ?? '', initialState: displayValues });
    return { id: `agent-tavern-${kind}`, kind, title: declaration.title ?? titles[kind], html: custom.html + html, css: css + '\n' + custom.css, actions: [] };
  });
  return { revision: session.revision, sessionId: session.sessionId, branchId: session.branchId, turnId: turn?.id ?? null,
    state: clone(session.state), displayValues, progress: clone(session.progress), options,
    ...(hudDifferences.length && { hudDifferences }),
    optionIndices: options.map(option => turn.options.findIndex(row => row.label === option.label && row.input === option.input)),
    deliveryStatus: activeStatus ? deliveryStatus.state : null,
    outlineStatus: { mode: pack.storyMode ?? 'scripted', completed: pack.storyMode === 'open' ? false : session.progress.completed }, changes, surfaces };
}
