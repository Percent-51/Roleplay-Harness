import { applySavedPerson } from './session-state.mjs';
import { createSaveController } from './save-lifecycle.mjs';
import { createEditBuffer } from './edit-buffer.mjs';

(() => {
  'use strict';
  const token = document.querySelector('meta[name="author-token"]').content;
  const $ = id => document.getElementById(id);
  const person = $('person'), motive = $('motive'), current = $('current-motive'), save = $('save'), discard = $('discard');
  const status = $('status'), editState = $('edit-state'), summary = $('impact-summary'), roleList = $('role-list'), candidate = $('candidate');
  const pendingSummary = $('pending-summary'), pendingList = $('pending-list');
  const exportButton = $('export'), exportStatus = $('export-status');
  const buffer = createEditBuffer();
  let state = null;
  let pending = false;
  let exporting = false;
  let exportResult = null;
  let exportError = null;
  const isBusy = () => pending || exporting;
  const roleNames = { front: '前台', curator: '馆长', crew: '剧组', historian: '史官' };
  const setStatus = (text, kind = '') => { status.textContent = text; status.dataset.kind = kind; };
  const savedPerson = id => state?.people.find(item => item.id === id);
  const dirty = () => Boolean(state && savedPerson(person.value) && buffer.isDirty(person.value, savedPerson(person.value).motive));
  const dirtyAny = () => Boolean(state && state.people.some(item => buffer.isDirty(item.id, item.motive)));
  const renderCandidate = () => {
    const currentCandidate = state?.current;
    candidate.textContent = currentCandidate?.candidatePath
      ? `候选路径：${currentCandidate.candidatePath}\nSHA-256：${currentCandidate.candidateSha256 || currentCandidate.contentSha256}（未应用）`
      : '当前仍是固定源；尚未保存候选。';
  };
  const renderExport = () => {
    if (!exportButton) return;
    const reason = !state?.current ? '先保存一个候选后才能导出。' : exporting ? '正在导出…' : pending ? '保存进行中…' : dirtyAny() ? '存在本页未保存编辑；请先保存或放弃，导出只使用已保存候选。' : '';
    exportButton.disabled = Boolean(reason);
    const success = exportResult ? `上次成功（未应用/未试玩）：${exportResult.outDir}\n源 revision ${exportResult.sourceRevision} · SHA-256 ${exportResult.sourceCandidateSha256}` : '';
    const failure = exportError ? `本次导出失败：${exportError.code || 'EXPORT_FAILED'}：${exportError.message}\n部分产物：${exportError.partialOutDir || '无（未分配或未生成）'}；未自动删除，可用新目录重试。` : '';
    exportStatus.textContent = failure || success || reason || '可导出当前已保存候选；导出不等于安装、应用或试玩。';
  };
  const renderPending = () => {
    if (!state || !pendingList) return;
    const rows = state.people.filter(item => buffer.isDirty(item.id, item.motive));
    pendingSummary.textContent = rows.length ? `${rows.length} 人尚有本页未保存修改；以下是最近已保存与本页输入的完整对照。` : '没有待保存修改。';
    pendingList.replaceChildren(...rows.map(item => {
      const article = document.createElement('article'); article.className = 'pending-item';
      const heading = document.createElement('h3'); heading.textContent = `${item.name}（${item.id}）`;
      const savedLabel = document.createElement('p'); savedLabel.className = 'pending-label'; savedLabel.textContent = '最近已保存';
      const saved = document.createElement('pre'); saved.textContent = item.motive;
      const draftLabel = document.createElement('p'); draftLabel.className = 'pending-label'; draftLabel.textContent = '本页未保存';
      const draft = document.createElement('pre'); draft.textContent = buffer.get(item.id, item.motive);
      const continueButton = document.createElement('button'); continueButton.type = 'button'; continueButton.className = 'continue-edit'; continueButton.textContent = '继续编辑此人'; continueButton.dataset.person = item.id; continueButton.disabled = pending;
      continueButton.addEventListener('click', () => { if (pending) return; person.value = item.id; showPerson(); motive.focus(); });
      article.append(heading, savedLabel, saved, draftLabel, draft, continueButton); return article;
    }));
  };
  const refreshMarks = () => {
    if (!state) return;
    for (const option of person.options) {
      const item = state.people.find(entry => entry.id === option.value);
      if (item) option.textContent = `${item.name}（${item.id}）${buffer.isDirty(item.id, item.motive) ? ' · 未保存' : ''}`;
    }
    const item = savedPerson(person.value);
    if (item) current.textContent = item.motive;
    editState.textContent = dirty() ? '未保存编辑（仅本页）' : '已保存';
    discard.disabled = pending || exporting || !dirty();
    renderPending(); renderExport();
  };
  const showPerson = () => {
    if (!state || isBusy()) return;
    const item = savedPerson(person.value) || state.people[0];
    person.value = item.id;
    motive.value = buffer.get(item.id, item.motive);
    current.textContent = item.motive;
    refreshMarks();
  };
  const renderMaterials = () => {
    roleList.replaceChildren();
    if (!state?.materials) { summary.textContent = '当前仍是固定源；保存后显示实际投影差异。'; return; }
    const changed = Object.entries(state.materials.roles).filter(([, rows]) => rows.length);
    summary.textContent = changed.length ? `本次累计影响：${changed.map(([role]) => roleNames[role] || role).join('、')}` : '当前候选与固定源一致，四职责材料无差异。';
    for (const [role, rows] of Object.entries(state.materials.roles)) {
      const details = document.createElement('details'); details.className = 'role';
      const summaryEl = document.createElement('summary'); summaryEl.append((roleNames[role] || role) + ' ');
      const idEl = document.createElement('span'); idEl.className = 'role-id'; idEl.textContent = role; summaryEl.append(idEl);
      details.append(summaryEl);
      const pre = document.createElement('pre');
      pre.textContent = rows.length ? rows.map(row => `${row.path}\n  旧：${String(row.before)}\n  新：${String(row.after)}`).join('\n\n') : '无变化';
      details.append(pre); roleList.append(details);
    }
  };
  const render = () => {
    person.replaceChildren(...state.people.map(item => {
      const option = document.createElement('option'); option.value = item.id;
      option.textContent = `${item.name}（${item.id}）${buffer.isDirty(item.id, item.motive) ? ' · 未保存' : ''}`;
      return option;
    }));
    showPerson(); renderMaterials(); renderCandidate();
    if (state.cumulative.length) summary.textContent += `；累计修改：${state.cumulative.map(x => x.name).join('、')}`;
  };
  const load = async () => {
    try {
      const response = await fetch('/api/state', { headers: { 'x-author-token': token } });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message || 'state failed');
      state = body; render();
      setStatus(`已载入：修订 ${state.revision}${state.basedOn === 'saved-candidate' ? '（基于已保存候选）' : ''}，applied:false。`, 'ok');
    } catch (error) { setStatus(`读取失败：${error.message}`, 'error'); }
  };
  const saveController = createSaveController({
    request: async payload => {
      const response = await fetch('/api/save', { method: 'POST', headers: { 'content-type': 'application/json', 'x-author-token': token }, body: JSON.stringify(payload) });
      const body = await response.json();
      if (!response.ok) throw new Error(`${body.code || 'SAVE_FAILED'}：${body.message || '保存失败'}`);
      return body;
    },
    onPending: isPending => {
      pending = isPending; save.disabled = isPending; person.disabled = isPending; motive.disabled = isPending;
      refreshMarks();
      if (isPending) setStatus('正在保存新候选…');
    },
    onSuccess: (body, payload) => {
      state.revision = body.revision;
      state.current = { candidatePath: body.candidatePath, candidateSha256: body.candidateSha256, contentSha256: body.candidateSha256 };
      state.cumulative = body.cumulative;
      applySavedPerson({ people: state.people, personId: payload.personId, motive: payload.motive });
      buffer.clear(payload.personId);
      if (payload.personId === person.value) motive.value = payload.motive;
      state.materials = { modifiedPeople: body.modifiedPeople, roles: Object.fromEntries(Object.entries(body.roles).map(([role, value]) => [role, value.differences || value])) };
      setStatus(`已保存修订 ${body.revision}（未应用）。当前人物本步${body.changed ? '有' : '无'}文本变化。`, 'ok');
      exportResult = null; exportError = null;
      renderMaterials(); renderCandidate(); refreshMarks();
      if (body.cumulative.length) summary.textContent += `；累计修改：${body.cumulative.map(x => x.name).join('、')}`;
    },
    onError: error => { setStatus(`未保存：${error.message}。原候选和输入保留。`, 'error'); }
  });
  exportButton.addEventListener('click', async () => {
    if (!state?.current || dirtyAny() || isBusy()) return;
    exporting = true; exportError = null; exportButton.disabled = true; person.disabled = true; motive.disabled = true; save.disabled = true; discard.disabled = true;
    exportStatus.textContent = '正在导出已保存候选…';
    try {
      const response = await fetch('/api/export', { method: 'POST', headers: { 'content-type': 'application/json', 'x-author-token': token }, body: JSON.stringify({ expectedRevision: state.revision, expectedCandidateSha256: state.current.candidateSha256 || state.current.contentSha256 }) });
      const body = await response.json();
      if (!response.ok) { const error = new Error(body.message || '导出失败'); error.code = body.code; error.partialOutDir = body.partialOutDir; throw error; }
      exportResult = body; exportError = null;
      setStatus(`已导出当前已保存候选（未应用）。源 revision ${body.sourceRevision}。`, 'ok');
    } catch (error) { exportError = { code: error.code || 'EXPORT_FAILED', message: error.message, partialOutDir: error.partialOutDir ?? null }; setStatus(`导出失败：${error.message}。原候选和输入保留。`, 'error'); }
    finally { exporting = false; person.disabled = false; motive.disabled = false; save.disabled = false; refreshMarks(); }
  });
  person.addEventListener('change', showPerson);
  motive.addEventListener('input', () => { if (!state || isBusy()) return; buffer.set(person.value, motive.value); refreshMarks(); });
  discard.addEventListener('click', () => { if (!state || isBusy() || !dirty()) return; buffer.discard(person.value); showPerson(); setStatus('已放弃当前人物的本页未保存编辑。', 'ok'); });
  $('editor').addEventListener('submit', async event => {
    event.preventDefault();
    if (!state || exporting) return;
    const value = motive.value;
    if (!value.trim()) { setStatus('请填写非空的新动机。', 'error'); motive.focus(); return; }
    const result = await saveController.save({ personId: person.value, motive: value, expectedRevision: state.revision });
    if (result.duplicate) setStatus('保存正在进行，请等待完成；没有发出第二次请求。', 'error');
  });
  load();
})();
