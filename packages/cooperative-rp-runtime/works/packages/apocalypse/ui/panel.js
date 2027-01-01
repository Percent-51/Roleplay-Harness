import { createBridge } from './bridge.js';
import { applyTheme, calendarTime, watchThemeMode } from './theme.js';
import { createOfflineMap } from './map.js';

const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
const uid = () => `entry-${Date.now()}-${++entrySequence}`;
let entrySequence = 0;
let frame = null;
let theme = null;
let activeTab = 'body';
let category = '杂记';
let filter = '全部';
let noteSearch = '';
let mapView = null;
let mapLoading = null;
let pinMode = false;
let pendingPin = null;
let reviewCycle = null;
let lastNotes = '';
let lastArchive = '';
let rebirthBusy = false;

function status(message, error = false) { $('status').textContent = message; $('status').classList.toggle('error', error); }
function perform(task) { Promise.resolve().then(task).catch(error => status(error.message, true)); }
const bridge = createBridge({ onFrame: receiveFrame, onStatus: status });

function duration(minute) { return `${Math.floor(minute / 1440)}天${Math.floor(minute % 1440 / 60)}时${Math.floor(minute % 60)}分`; }
function stamp(current = frame) { return { cycle: current.cycle, gameTime: calendarTime(current.time), location: current.location.name }; }
function applyPreferences() {
  const state = frame.uiState;
  const minute = state.themeLock ? ({ calm:0, warning:6552, blood:10080 }[state.themeChoice] ?? 0) : frame.time;
  theme = applyTheme(minute);
  document.documentElement.dataset.fontSize = state.fontSize;
  $('theme-choice').value = state.themeLock ? state.themeChoice : 'auto';
  $('font-size').value = state.fontSize;
}

function showTab(tab, persist = true) {
  activeTab = tab;
  for (const button of document.querySelectorAll('[data-tab]')) {
    const selected = button.dataset.tab === tab;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    $(button.dataset.tab).hidden = !selected;
  }
  if (tab === 'map') perform(ensureMap);
  if (tab === 'loop') showArt($('cover'), 'cover');
  if (persist && frame?.uiState.activeTab !== tab) perform(() => bridge.save({ activeTab: tab }));
}

const bodyRegions = [
  ['头颈部','body-head'], ['胸部','body-chest'], ['腹部','body-abdomen'], ['骨盆','body-pelvis'],
  ['左肩','body-shoulder left'], ['右肩','body-shoulder right'], ['左上臂','body-upper-arm left'], ['右上臂','body-upper-arm right'],
  ['左前臂','body-forearm left'], ['右前臂','body-forearm right'], ['左手','body-hand left'], ['右手','body-hand right'],
  ['左大腿','body-thigh left'], ['右大腿','body-thigh right'], ['左膝','body-knee left'], ['右膝','body-knee right'],
  ['左小腿','body-shin left'], ['右小腿','body-shin right'], ['左脚','body-foot left'], ['右脚','body-foot right'],
];
const parentParts = { 胸部:'躯干', 腹部:'躯干', 骨盆:'躯干', 左肩:'左臂', 左上臂:'左臂', 左前臂:'左臂', 左手:'左臂', 右肩:'右臂', 右上臂:'右臂', 右前臂:'右臂', 右手:'右臂', 左大腿:'左腿', 左膝:'左腿', 左小腿:'左腿', 左脚:'左腿', 右大腿:'右腿', 右膝:'右腿', 右小腿:'右腿', 右脚:'右腿' };
const tones = { 健康:'healthy', 轻伤:'minor', 中伤:'moderate', 失能:'disabled', 舒适:'comfortable', 偏低:'low', 告急:'urgent', 崩溃:'critical' };
function injuryRecords(name) {
  const records = frame.aiState.body_injuries;
  const keys = name === '头颈部' ? ['头颈部','头部','颈部'] : [name];
  const own = keys.filter(key => records[key]).map(key => ({ name:key, record:records[key] }));
  if (own.length) return own;
  const overall = parentParts[name];
  if (records[overall]) return [{ name:`${overall}（整体记录，未细分）`, record:records[overall] }];
  if (records.全身) return [{ name:'全身（整体记录，未细分）', record:records.全身 }];
  return [];
}
function injuryLevel(records) {
  const levels = ['健康','轻伤','中伤','失能'];
  return records.reduce((highest, entry) => Math.max(highest, levels.indexOf(entry.record.level ?? entry.record)), 0);
}
function renderBody() {
  const ai = frame.aiState;
  const levels = ['健康','轻伤','中伤','失能'];
  if (!$('body-figure').children.length) $('body-figure').innerHTML = bodyRegions.map(([name, style]) => `<button class="body-part ${style}" type="button" data-part="${name}" aria-haspopup="dialog" aria-label="${name}"></button>`).join('');
  for (const button of $('body-figure').children) {
    const level = levels[injuryLevel(injuryRecords(button.dataset.part))];
    for (const tone of ['healthy','minor','moderate','disabled']) button.classList.remove(tone);
    button.classList.add(tones[level]);
    button.setAttribute('aria-label', `${button.dataset.part} · ${level}`);
  }
  const slots = { hunger:'饥饿', thirst:'口渴', fatigue:'疲劳', disease:'疾病', pain:'疼痛' };
  $('body-slots').innerHTML = Object.entries(slots).map(([key,name]) => `<div class="body-slot ${tones[ai.body_status[key]]}"><span>${name}</span><b>${escape(ai.body_status[key])}</b></div>`).join('');
  $('aftereffects').textContent = ai.body_aftereffects.join('、') || '无可见记录';
  $('infection').textContent = `感染可见档：${ai.visible_infection}`;
  $('items').innerHTML = ai.carried_items.map(item => `<li><span>${escape(typeof item === 'string' ? item : item.name)}</span><small>${escape(item.note || '')}</small></li>`).join('') || '<li class="hint">暂无记录</li>';
  const urgent = /告急|崩溃|失能/.test(ai.body_summary) || Object.values(ai.body_status).some(value => ['告急','崩溃'].includes(value)) || Object.values(ai.body_injuries).some(value => value.level === '失能');
  $('body-shortcut').textContent = `身体 · ${ai.body_summary}${urgent ? ' · 需留意' : ''}`;
  $('body-shortcut').classList.toggle('urgent', urgent);
}

const starIcon = '<svg class="note-star" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-label="星标"><path d="m12 2 3 6.1 6.7 1-4.8 4.7 1.1 6.7-6-3.2-6 3.2 1.1-6.7L2.3 9.1l6.7-1z"/></svg>';
function renderNotes(force = false) {
  const signature = JSON.stringify([frame.uiState.notes, frame.uiState.links, frame.uiState.carriedClueIds, filter, noteSearch]);
  if (!force && signature === lastNotes) return;
  lastNotes = signature;
  const opened = [...$('note-list').querySelectorAll('details[open]')].map(card => card.dataset.id);
  const notes = frame.uiState.notes.filter(note => (filter === '全部' || (filter === '星标' ? note.starred : note.category === filter)) && `${note.title}\n${note.text}`.toLowerCase().includes(noteSearch.toLowerCase()));
  $('note-list').innerHTML = notes.slice().reverse().map(note => `<details class="note-card" data-id="${escape(note.id)}"><summary><span class="note-title">${note.starred ? starIcon : ''}${escape(note.title)}</span><span class="note-meta">${escape(note.category)} · 第 ${note.cycle} 世 · ${escape(note.gameTime)} · ${escape(note.location)}</span></summary><div class="note-editor"><input name="title" aria-label="便签标题" value="${escape(note.title)}"><textarea name="text" aria-label="便签正文" rows="3">${escape(note.text)}</textarea><select name="category" aria-label="便签分类">${['人物','线索','事件','杂记'].map(value => `<option${value === note.category ? ' selected' : ''}>${value}</option>`).join('')}</select><label><input type="checkbox" name="starred" ${note.starred ? 'checked' : ''}>星标</label>${note.starred ? `<label><input type="checkbox" name="carried" ${frame.uiState.carriedClueIds.includes(note.id) ? 'checked' : ''}>随本轮思路带入</label>` : ''}<div class="relations"></div><div class="editor-actions"><button type="button" data-note-action="delete">删除便签</button><button type="button" data-note-action="save">保存修改</button></div></div></details>`).join('') || '<p class="hint">暂无记录</p>';
  for (const card of $('note-list').children) if (opened.includes(card.dataset.id)) card.open = true;
}

function playerReport(state) {
  const selected = state.notes.filter(note => note.starred && state.carriedClueIds.includes(note.id));
  return { source:'apocalypse_player_notes', playerLoopNotes:selected.map(note => ({ id:note.id, cycle:note.cycle, title:note.title, text:note.text })), summary:'玩家当前选择的私密备忘，以 playerLoopNotes 最新清单为准；不是人物已经获知的事实。' };
}

async function saveNotes(makePatch) {
  if (bridge.capabilities().panel) return bridge.save(makePatch);
  return bridge.save(makePatch, playerReport);
}

function renderPins() {
  $('map-filter').textContent = frame.uiState.mapFilter === 'current' ? '仅看本世' : '全部轮回';
  const pins = frame.uiState.pins.filter(pin => frame.uiState.mapFilter !== 'current' || pin.cycle === frame.cycle);
  $('pin-list').innerHTML = pins.map(pin => `<div class="pin-row"><span>${escape(pin.note)}<small>第 ${pin.cycle} 世 · ${escape(pin.gameTime)}</small></span><button type="button" data-delete-pin="${escape(pin.id)}" aria-label="删除图钉 ${escape(pin.note)}">删除</button></div>`).join('') || '<p class="hint" >暂无图钉</p>';
}

function renderLoops() {
  $('loop-title').textContent = `第 ${frame.cycle} 世`;
  $('loop-stats').textContent = `本世已存活 ${duration(frame.time)}`;
  if (reviewCycle !== frame.cycle) {
    reviewCycle = frame.cycle;
    $('loop-review').value = frame.uiState.loopArchive.find(entry => entry.cycle === frame.cycle)?.review || '';
  }
  const signature = JSON.stringify(frame.uiState.loopArchive);
  if (signature === lastArchive) return;
  lastArchive = signature;
  const opened = [...$('archive-list').querySelectorAll('details[open]')].map(entry => entry.dataset.cycle);
  $('archive-list').innerHTML = frame.uiState.loopArchive.filter(entry => entry.cycle < frame.cycle).reverse().map(entry => `<details class="archive-entry" data-cycle="${entry.cycle}"><summary>第 ${entry.cycle} 世 · 存活 ${escape(entry.duration)}</summary><p>${escape(entry.review || '未留备注')}</p>${entry.clues.length ? `<ul>${entry.clues.map(clue => `<li>${escape(clue.title)}：${escape(clue.text)}</li>`).join('')}</ul>` : ''}<textarea aria-label="第 ${entry.cycle} 世备注" rows="3">${escape(entry.review)}</textarea><button type="button" data-archive-edit="${entry.cycle}">保存备注</button></details>`).join('') || '<p class="hint">还没有过往档案。</p>';
  for (const entry of $('archive-list').children) if (opened.includes(entry.dataset.cycle)) entry.open = true;
}

async function ensureMap() {
  if (mapView) { mapView.resize(); return; }
  if (!frame || mapLoading) return;
  mapLoading = createOfflineMap({ container:$('map-canvas'), frame, palette:theme.map, onPin:position => {
    pendingPin = position;
    $('pin-note').value = '';
    $('pin-detail').showModal();
    $('pin-note').focus();
  }, onStatus:status });
  try { mapView = await mapLoading; mapView.update(frame, theme.map); mapView.setPinMode(pinMode); }
  finally { mapLoading = null; }
}

// A delayed lease must never paint the previous location over the current one.
async function showArt(image, assetId) {
  const id = bridge.capabilities().images ? assetId : null;
  if (image.dataset.assetId === id) return;
  image.hidden = true;
  if (image.src) URL.revokeObjectURL(image.src);
  image.removeAttribute('src');
  delete image.dataset.assetId;
  if (!id) return;
  image.dataset.assetId = id;
  let url;
  try {
    url = await bridge.image(id);
    if (!url) return;
    const decoded = new Image();
    decoded.src = url;
    await decoded.decode();
    if (image.dataset.assetId !== id || image.src) return;
    image.src = url;
    image.hidden = false;
  } catch (error) {
    if (image.dataset.assetId === id && error.message !== 'STAGE_DENIED') status('插画加载失败：' + error.message, true);
  } finally {
    if (url && image.src !== url) URL.revokeObjectURL(url);
  }
}

function receiveFrame(next, capabilities, bindingChanged) {
  const previousCycle = frame?.cycle;
  const firstFrame = !frame;
  frame = next;
  applyPreferences();
  $('cycle-stamp').textContent = '第 ' + frame.cycle + ' 世';
  $('calendar').textContent = calendarTime(frame.time);
  $('countdown').textContent = frame.location.name;
  showArt($('scene'), frame.location.id);
  if (!capabilities.images || activeTab === 'loop') showArt($('cover'), 'cover');
  if (firstFrame || bindingChanged) {
    $('quick-note').value = frame.uiState.draftNote;
    showTab(frame.uiState.activeTab, false);
  }
  if (previousCycle && previousCycle !== frame.cycle) {
    $('quick-note').value = frame.uiState.draftNote;
    rebirthBusy = false;
    $('rebirth').disabled = false;
    status(`已开启第 ${frame.cycle} 世`);
    if (frame.uiState.carriedClueIds.length) perform(() => saveNotes({}));
  }
  renderBody(); renderNotes(); renderPins(); renderLoops();
  mapView?.update(frame, theme.map);
  if (firstFrame) status('已连接当前存档');
}

document.querySelector('.tabs').addEventListener('click', event => { if (event.target.dataset.tab) showTab(event.target.dataset.tab); });
document.querySelector('.tabs').addEventListener('keydown', event => {
  const tabs = ['body','notes','map','loop'];
  const index = tabs.indexOf(activeTab);
  const next = event.key === 'ArrowRight' ? tabs[(index+1)%4] : event.key === 'ArrowLeft' ? tabs[(index+3)%4] : event.key === 'Home' ? 'body' : event.key === 'End' ? 'loop' : null;
  if (next) { event.preventDefault(); showTab(next); $(`tab-${next}`).focus(); }
});
$('body-shortcut').addEventListener('click', () => showTab('body'));
$('settings-toggle').addEventListener('click', () => { $('settings').hidden = !$('settings').hidden; $('settings-toggle').setAttribute('aria-expanded', String(!$('settings').hidden)); });
watchThemeMode(() => { if (frame) { applyPreferences(); mapView?.update(frame, theme.map); } });
document.addEventListener('keydown', event => { if (event.key === 'Escape') { $('settings').hidden = true; $('settings-toggle').setAttribute('aria-expanded','false'); } });
$('theme-choice').addEventListener('change', event => perform(() => bridge.save({ themeLock:event.target.value !== 'auto', themeChoice:event.target.value === 'auto' ? 'calm' : event.target.value })));
$('font-size').addEventListener('change', event => perform(() => bridge.save({ fontSize:event.target.value })));
$('body-expand').addEventListener('click', () => { const expanded = document.querySelector('.body-stage').classList.toggle('expanded'); $('body-expand').textContent = expanded ? '收起' : '放大'; $('body-expand').setAttribute('aria-pressed',String(expanded)); });
$('body-figure').addEventListener('click', event => {
  const name = event.target.dataset.part;
  if (!name || !frame) return;
  $('body-detail-title').textContent = name;
  const records = injuryRecords(name);
  $('body-detail-text').textContent = records.map(entry => `${entry.name} · ${entry.record.level ?? entry.record}\n${entry.record.symptom || '有记录的伤势'}`).join('\n\n') || '健康 · 无可见异常';
  $('body-detail').showModal();
});
$('body-detail-close').addEventListener('click', () => $('body-detail').close());
$('quick-category').addEventListener('click', event => {
  if (!event.target.dataset.category) return;
  category = event.target.dataset.category;
  for (const button of $('quick-category').children) button.setAttribute('aria-pressed', String(button.dataset.category === category));
});
$('quick-note').addEventListener('change', event => { const draftNote = event.target.value; perform(() => bridge.save({ draftNote })); });
function saveQuickNote() {
  const text = $('quick-note').value.trim();
  if (!text || !frame) return;
  const note = { id:uid(), title:text.split('\n')[0].slice(0,60), text, category, starred:false, ...stamp() };
  $('quick-save').disabled = true;
  perform(async () => {
    try { await bridge.save(state => ({ notes:[...state.notes,note], draftNote:'' })); if ($('quick-note').value.trim() === text) $('quick-note').value = ''; }
    finally { $('quick-save').disabled = false; }
  });
}
$('quick-save').addEventListener('click', saveQuickNote);
$('quick-note').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); saveQuickNote(); } });
$('excerpt').addEventListener('click', () => {
  if (!frame?.latestNarrative?.trim()) { status('当前还没有可摘录的公开正文，先写下自己的观察也可以'); return; }
  $('quick-note').value = frame.latestNarrative;
  $('quick-note').focus();
  status('已摘录最新一轮公开正文，按回车存为便签');
});
$('note-filter').addEventListener('click', event => { if (!event.target.dataset.filter) return; filter = event.target.dataset.filter; for (const button of $('note-filter').children) button.setAttribute('aria-pressed',String(button.dataset.filter === filter)); renderNotes(true); });
$('note-search').addEventListener('input', event => { noteSearch = event.target.value; renderNotes(true); });

async function updateNote(card, action) {
  const id = card.dataset.id;
  const next = { title:card.querySelector('[name=title]').value, text:card.querySelector('[name=text]').value, category:card.querySelector('[name=category]').value, starred:card.querySelector('[name=starred]').checked };
  const carried = next.starred && Boolean(card.querySelector('[name=carried]')?.checked);
  await saveNotes(state => ({
    ...(action === 'delete' && state.links ? { links: state.links.filter(link => !link.ends.includes(id)) } : {}),
    notes:action === 'delete' ? state.notes.filter(note => note.id !== id) : state.notes.map(note => note.id === id ? { ...note,...next } : note),
    carriedClueIds:action === 'delete' || !carried ? state.carriedClueIds.filter(key => key !== id) : [...new Set([...state.carriedClueIds,id])],
  }));
}
$('note-list').addEventListener('click', event => { const action = event.target.dataset.noteAction; if (action) { const card = event.target.closest('.note-card'); perform(() => updateNote(card,action)); } });
$('note-list').addEventListener('change', event => { if (['starred','carried'].includes(event.target.name)) { const card = event.target.closest('.note-card'); perform(() => updateNote(card,'save')); } });
$('map-locate').addEventListener('click', () => mapView?.locate());
$('map-world').addEventListener('click', () => mapView?.world());
$('map-add-pin').addEventListener('click', () => { pinMode = !pinMode; $('map-add-pin').setAttribute('aria-pressed',String(pinMode)); mapView?.setPinMode(pinMode); $('map-hint').textContent = pinMode ? '点按地图，留下一个图钉' : '故事地点为概略位置 · 虚线网格不是行政边界'; });
$('map-filter').addEventListener('click', () => perform(() => bridge.save(state => ({ mapFilter:state.mapFilter === 'current' ? 'all' : 'current' }))));
$('pin-cancel').addEventListener('click', () => $('pin-detail').close());
function savePin() {
  if (!pendingPin) return;
  const note = $('pin-note').value.trim();
  if (!note) { status('给这个图钉留一句备注'); $('pin-note').focus(); return; }
  const pin = { id:uid(), ...pendingPin, note, ...stamp() };
  perform(async () => { await bridge.save(state => ({ pins:[...state.pins,pin] })); $('pin-detail').close(); pendingPin = null; });
}
$('pin-save').addEventListener('click', savePin);
$('pin-note').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); savePin(); } });
$('pin-list').addEventListener('click', event => { const id = event.target.dataset.deletePin; if (id) perform(() => bridge.save(state => ({ pins:state.pins.filter(pin => pin.id !== id) }))); });

async function saveArchive() {
  const current = frame;
  const review = $('loop-review').value;
  return bridge.save(state => {
    const entry = { cycle:current.cycle, survivalMinutes:current.time, duration:duration(current.time), review, gameTime:calendarTime(current.time), clues:state.notes.filter(note => note.starred && state.carriedClueIds.includes(note.id)).map(({ id,title,text }) => ({ id,title,text })) };
    return { loopArchive:[...state.loopArchive.filter(item => item.cycle !== current.cycle),entry].sort((a,b) => a.cycle-b.cycle) };
  });
}
$('archive-save').addEventListener('click', () => perform(saveArchive));
$('archive-list').addEventListener('click', event => {
  const cycle = Number(event.target.dataset.archiveEdit);
  if (!cycle) return;
  const review = event.target.closest('.archive-entry').querySelector('textarea').value;
  perform(() => bridge.save(state => ({ loopArchive:state.loopArchive.map(entry => entry.cycle === cycle ? { ...entry,review } : entry) })));
});
$('assist-review').addEventListener('click', () => perform(async () => {
  if (!frame?.latestNarrative?.trim() && bridge.capabilities().panel) { status('还没有可用于复盘的公开正文'); return; }
  if (!bridge.capabilities().llmAssist) { status('当前宿主暂未开放辅助模型通道，可直接手写或直接开启下一世'); return; }
  $('assist-review').disabled = true;
  $('assist-cancel').hidden = false;
  const cycle = frame.cycle;
  const original = $('loop-review').value;
  status('正在根据公开正文草拟复盘…');
  try {
    const text = await bridge.assist([{ role:'system', content:'只根据玩家提供的可见正文，草拟3–5条简短复盘；区分亲眼证实与玩家猜测，不补幕后秘密，不编造死亡原因。只输出可编辑的复盘文本。' }, { role:'user', content:JSON.stringify({ cycle, narrative:frame.latestNarrative || '' }) }]);
    if (frame.cycle !== cycle) { status('已进入新一世，旧复盘不再写入'); return; }
    if ($('loop-review').value === original) $('loop-review').value = text;
    else $('loop-review').value += `\n\n${text}`;
    status('草稿已填入，可编辑后保存档案');
  } finally { $('assist-review').disabled = false; $('assist-cancel').hidden = true; }
}));
$('assist-cancel').addEventListener('click', () => bridge.cancelAssist());
$('rebirth').addEventListener('click', () => perform(async () => {
  if (rebirthBusy) return;
  rebirthBusy = true;
  $('rebirth').disabled = true;
  try {
    await saveArchive();
    if (!(bridge.capabilities().rebirth ?? bridge.capabilities().ack)) { status('本世档案已保存；当前宿主暂未开放轮回通道，请在桌面端重开'); rebirthBusy = false; $('rebirth').disabled = false; return; }
    bridge.cancelAssist();
    status('本世档案已保存，正在开启下一轮回…');
    const next = await bridge.rebirth();
    status(`已开启第 ${next.cycle} 世，本世档案已保存`);
  } catch (error) { rebirthBusy = false; $('rebirth').disabled = false; throw error; }
}));

// A link has one identity, regardless of which end the player opens.
$('note-list').addEventListener('toggle', ({ target }) => {
  if (!target.open || !target.classList.contains('note-card')) return;
  const note = frame.uiState.notes.find(row => row.id === target.dataset.id);
  if (note) target.querySelector('.relations').innerHTML = linkEditor(note);
}, true);
function linkEditor(note) {
  const { links, notes } = frame.uiState;
  if (!links || notes.length < 2) return '';
  const adjacent = new Map(links.filter(link => link.ends.includes(note.id))
    .map(link => [link.ends.find(id => id !== note.id), link.id]));
  const other = notes.filter(row => row.id !== note.id);
  const free = other.filter(row => !adjacent.has(row.id));
  const linked = other.filter(row => adjacent.has(row.id)).map(row =>
    `<div class="related"><button data-jump="${escape(row.id)}">↔ ${escape(row.title)}</button><button data-unlink="${escape(adjacent.get(row.id))}">解除</button></div>`);
  return linked.join('') + (free.length ? `<div class="related"><select name="link" aria-label="关联条目">${free.map(row =>
    `<option value="${escape(row.id)}">${escape(row.category)} · ${escape(row.title)}</option>`).join('')}</select><button data-link>关联</button></div>` : '');
}
$('note-list').addEventListener('click', e => {
  const card = e.target.closest('.note-card');
  if (!card) return;
  const { jump, unlink, link } = e.target.dataset;
  if (jump) {
    filter = '全部'; noteSearch = ''; $('note-search').value = '';
    $('note-filter').querySelector('[data-filter="全部"]').click();
    const target = [...$('note-list').children].find(el => el.dataset.id === jump);
    if (target) { target.open = true; target.scrollIntoView({ block: 'center' }); }
  } else if (unlink) perform(() => bridge.save(state => ({ links: state.links.filter(row => row.id !== unlink) })));
  else if (link !== undefined) {
    const ends = [card.dataset.id, card.querySelector('[name=link]').value].sort();
    perform(() => bridge.save(state => ({ links: state.links.some(row => row.ends.every((id,i) => id === ends[i]))
      ? state.links : [...state.links, { id: uid(), ends }] })));
  }
});
