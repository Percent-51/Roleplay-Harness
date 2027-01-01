const kinds = { observed: '亲见', heard: '听闻', belief: '推断', private: '私知' };
const pageSize = 40;
const range = ({ startLine, endLine }) => `第 ${startLine}–${endLine} 行`;
const scopeOf = ({ runtimeId, workId, sessionId }) => ({ runtimeId, workId, sessionId });

function readTxt(file) {
  if (!/^.+\.txt$/iu.test(file.name) || !file.size) throw new Error('请选择非空的 TXT 文件。');
  if (file.size > 20 * 1024 * 1024) throw new Error('TXT 文件不能超过 20 MiB。');
  return new Promise((resolve, reject) => {
    const reader = new window.FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    reader.onerror = () => reject(new Error('无法读取文件，请检查文件是否仍在本机。'));
    reader.readAsDataURL(file);
  });
}

function splitNames(raw) {
  return String(raw || '').split(/[,，、]/u).map(s => s.trim()).filter(Boolean);
}

// The author page owns its DOM and trial independently of the active card and play session.
export function createNovelWorkshop({ api, esc, onWorkSaved, onOpenWork } = {}) {
  const root = document.createElement('div');
  root.className = 'novel-workshop';
  root.innerHTML = `<div class="novel-feedback"><span role="status" aria-live="polite"></span>
    <button type="button" class="btn-secondary" data-novel="cancel" hidden>取消生成</button></div>
    <fieldset class="novel-desk" aria-label="小说项目"></fieldset>`;
  const find = selector => root.querySelector(selector);
  const desk = find('fieldset'), feedback = find('[role="status"]'), cancel = find('[data-novel="cancel"]');
  const button = (action, label, primary = false, disabled = false) =>
    `<button type="button" class="btn-${primary ? 'primary' : 'secondary'}" data-novel="${action}" ${disabled ? 'disabled' : ''}>${esc(label)}</button>`;
  let projects = [], project, preview, chapters, offset, trial, pending, disposed = false, started = false;
  let visit = 0;
  let operation;

  // Author hand-edit & formal LW compose state (ephemeral, never mutates saved project silently)
  let lastRejectedProposal = null;
  let handEditOpen = false;
  let handEditFacts = [];
  let composeOpen = false;
  let composeForm = null;
  let composePreview = null;
  let savedWorkReceipt = null;

  function leftPage(startedAt) {
    if (!disposed && visit === startedAt) return false;
    tell('已离开小说页，本次操作未提交。');
    return true;
  }

  function tell(text, failed = false) {
    feedback.textContent = text;
    feedback.classList.toggle('is-error', failed);
  }

  // Closing takes over the desk from an in-flight question or read, including its eventual error.
  async function run(label, task, closing = false) {
    if (disposed || (operation && (!closing || operation.closing))) return;
    const owner = operation = { closing };
    const current = () => !disposed && operation === owner;
    const previous = document.activeElement;
    desk.disabled = true;
    desk.setAttribute('aria-busy', 'true');
    tell(label);
    try { await task(current); }
    catch (error) {
      if (!current()) return;
      if (trial && error.code === 'WORKSHOP_TRIAL_MISSING') {
        leaveTrial();
        tell('这次试问已结束。请重新打开项目，从已审稿开始新一局。', true);
      } else {
        if (closing && pending) renderTrial();
        tell(error.message, true);
      }
    } finally {
      if (!current()) return;
      operation = null;
      desk.disabled = false;
      desk.removeAttribute('aria-busy');
      if (!disposed && desk.isConnected && document.activeElement === document.body) {
        const target = desk.contains(previous) ? previous : find('#novel-question') ?? find('#novel-projects');
        target?.focus({ preventScroll: true });
      }
    }
  }

  function review(draft, editable) {
    const byId = new Map(draft.facts.map(fact => [fact.id, fact]));
    const revised = new Set(draft.facts.map(fact => fact.supersedes));
    const heading = editable ? '待核对' : `已审稿 · 第 ${draft.revision} 版`;
    const mode = draft.continueFrom ? `续接第 ${draft.continueFrom} 版` : '独立起点';
    return `<section class="novel-review" aria-label="${heading}">
      <div class="novel-row"><h3>${heading}</h3><span>${mode} · ${range(draft)} · ${esc(draft.names.join('、'))}</span>
      ${editable ? '' : `${button('openTrial', `试问第 ${draft.revision} 版`, true)}${button('toggleCompose', composeOpen ? '收起作品编排' : '编排为正式活世界')}`}</div>
      ${draft.continueFrom ? '<p>下列是本段事实。试问会带上此前连续各段的已审记忆，不会自动改判前段事实。</p>' : ''}
      ${editable ? '<p>逐条核对谁知道什么。只保存勾选的事实，未选项会一并舍弃。若个别行号偏差，可拒绝后点「手校补录」直接修正行号，不必重跑模型。</p>' : ''}
      <ol>${draft.facts.map((fact, index) => {
        const prior = byId.get(fact.supersedes);
        const heardTag = fact.heardFrom ? ` · 来源：${esc(fact.heardFrom)}` : '';
        return `<li><label>${editable ? `<input type="checkbox" data-fact="${index}">` : ''}
          <span><strong>${esc(fact.viewers.join('、'))} · ${kinds[fact.kind] || esc(fact.kind)}${heardTag}${revised.has(fact.id) ? '（后有改判）' : ''}</strong>
          <span class="novel-text">${esc(fact.text)}</span></span></label>
          ${prior ? `<p>改判前 · 第 ${prior.line} 行：${esc(prior.text)}</p>` : ''}
          <blockquote><button type="button" data-novel="evidence" data-draft="${editable ? 'proposal' : 'approved'}" data-line="${fact.line}" aria-label="对照第 ${fact.line} 行原文">第 ${fact.line} 行</button> ${esc(fact.excerpt)}</blockquote></li>`;
      }).join('')}</ol>
      ${editable ? `<div class="novel-row novel-decide">${button('confirm', '确认选用（0）', true, true)}${button('reject', '拒绝整份提案')}</div>` : ''}
    </section>`;
  }

  const timepoints = () => project?.approved ? [...(project.history ?? []), project.approved] : [];
  const selectedDraft = () => {
    const list = timepoints();
    const sel = find('#novel-timepoint');
    return list.find(draft => draft.revision === Number(sel?.value)) || project?.approved;
  };

  function collectApprovedNames(atRev) {
    const names = new Set();
    for (const draft of timepoints()) {
      if (atRev != null && draft.revision > atRev) continue;
      for (const n of draft.names || []) if (n) names.add(n);
    }
    return [...names];
  }

  function chainRevisionsFor(atRev) {
    const map = new Map(timepoints().map(d => [d.revision, d]));
    const set = new Set();
    let cur = map.get(atRev);
    while (cur && !set.has(cur.revision)) {
      set.add(cur.revision);
      cur = cur.continueFrom ? map.get(cur.continueFrom) : null;
    }
    return set;
  }

  function ensureComposeForm(atRev) {
    const targetRev = atRev ?? selectedDraft()?.revision ?? project?.revision;
    if (composeForm && composeForm.projectId === project?.projectId) {
      if (atRev != null && composeForm.atRevision !== targetRev) {
        composeForm.atRevision = targetRev;
        composePreview = null;
      }
      return composeForm;
    }
    const baseTitle = String(project?.name || '小说改编世界').replace(/\.txt$/i, '');
    const names = collectApprovedNames(targetRev);
    const defaultLocs = [{ id: 'scene_1', name: '开场地点' }, { id: 'scene_2', name: '相邻场景' }];
    composeForm = {
      projectId: project?.projectId,
      atRevision: targetRev,
      includeRevisions: [],
      title: `${baseTitle} · 第 ${targetRev} 版`,
      premise: '',
      playerIdentity: '',
      opening: '',
      locations: defaultLocs,
      cast: (names.length ? names : ['人物甲']).map(name => ({
        name,
        identity: '',
        locationId: defaultLocs[0].id,
        voice: ''
      }))
    };
    composePreview = null;
    savedWorkReceipt = null;
    return composeForm;
  }

  function renderComposePanel() {
    if (!composeOpen || !project?.approved) return '';
    const form = ensureComposeForm();
    const list = timepoints();
    const inChain = chainRevisionsFor(form.atRevision);
    const extraRevs = list.filter(d => d.revision < form.atRevision && !inChain.has(d.revision));
    const wp = composePreview?.workPackage;
    const castCount = Array.isArray(wp?.actors) ? wp.actors.length : (Array.isArray(wp?.cast) ? wp.cast.length : form.cast.length);
    const locCount = Array.isArray(wp?.locations) ? wp.locations.length : form.locations.length;
    return `<section class="novel-compose" aria-label="编排为正式活世界作品">
      <div class="novel-row"><h3>编排为独立 LW 作品</h3><span>只取已审时点，正式作品与小说项目彻底解耦</span></div>
      <div class="novel-compose-grid">
        <label>故事时点（主链终点）
          <select class="form-select" id="novel-compose-rev">${list.slice().reverse().map(d =>
            `<option value="${d.revision}" ${d.revision === form.atRevision ? 'selected' : ''}>第 ${d.revision} 版 · 截至第 ${d.endLine} 行</option>`
          ).join('')}</select>
        </label>
        <label>作品名称
          <input class="form-input" id="novel-compose-title" value="${esc(form.title)}" placeholder="例如：山谷夜访 / 白屋的两次报时">
        </label>
      </div>
      ${extraRevs.length ? `<div class="novel-compose-extra">
        <span class="novel-sub-label">可选并入更早独立链（按原文先后不重叠）：</span>
        <div class="novel-row">${extraRevs.map(d => `
          <label class="novel-check"><input type="checkbox" data-compose-inc="${d.revision}" ${form.includeRevisions.includes(d.revision) ? 'checked' : ''}><span>第 ${d.revision} 版（${range(d)}）</span></label>
        `).join('')}</div>
      </div>` : ''}
      <label>公开舞台前提（所有玩家可见，不写私密剧透）
        <textarea class="form-textarea" id="novel-compose-premise" rows="2" placeholder="简述此时此地的公开背景与来访情境">${esc(form.premise)}</textarea>
      </label>
      <label>开场玩家公开身份（可选 · 所有在场演员一眼能认出的来人身份，不写秘密动机）
        <input class="form-input" id="novel-compose-player-id" value="${esc(form.playerIdentity)}" placeholder="例如：新来的同门 / 独立调查人（留空则不自动推断）">
      </label>
      <label>开场白
        <textarea class="form-textarea" id="novel-compose-opening" rows="3" placeholder="写一段进入这个时点时的第一幕开场白">${esc(form.opening)}</textarea>
      </label>
      <div class="novel-sub-block">
        <div class="novel-row"><strong>舞台地点（首项为开场地点，默认可步行互通）</strong>${button('composeAddLoc', '+ 添加地点')}</div>
        <div class="novel-rows-list">${form.locations.map((loc, idx) => `
          <div class="novel-inline-row" data-loc-idx="${idx}">
            <input class="form-input" data-compose-loc="id" data-idx="${idx}" value="${esc(loc.id)}" placeholder="地点ID，如 hall">
            <input class="form-input" data-compose-loc="name" data-idx="${idx}" value="${esc(loc.name)}" placeholder="地点名，如 门厅">
            ${form.locations.length > 1 ? `<button type="button" class="btn-secondary" data-novel="composeDelLoc" data-idx="${idx}">删</button>` : ''}
          </div>
        `).join('')}</div>
      </div>
      <div class="novel-sub-block">
        <div class="novel-row"><strong>登场人物（按原著人名一人一项）</strong>${button('composeAddCast', '+ 添加人物')}</div>
        <div class="novel-rows-list">${form.cast.map((c, idx) => `
          <div class="novel-cast-row" data-cast-idx="${idx}">
            <input class="form-input" data-compose-cast="name" data-idx="${idx}" value="${esc(c.name)}" placeholder="原著人名">
            <input class="form-input" data-compose-cast="identity" data-idx="${idx}" value="${esc(c.identity)}" placeholder="公开身份（如：管家）">
            <select class="form-select" data-compose-cast="locationId" data-idx="${idx}">${form.locations.map(loc =>
              `<option value="${esc(loc.id)}" ${c.locationId === loc.id ? 'selected' : ''}>${esc(loc.name || loc.id)}</option>`
            ).join('')}</select>
            <input class="form-input" data-compose-cast="voice" data-idx="${idx}" value="${esc(c.voice || '')}" placeholder="说话语气（可选）">
            ${form.cast.length > 1 ? `<button type="button" class="btn-secondary" data-novel="composeDelCast" data-idx="${idx}">删</button>` : ''}
          </div>
        `).join('')}</div>
      </div>
      <div class="novel-row">
        ${button('previewCompose', '1. 预览作品编排（不写入）', !composePreview)}
        ${button('saveComposedWork', '2. 另存为独立 LW 作品', Boolean(composePreview), !composePreview)}
      </div>
      ${composePreview ? `<div class="novel-compose-preview" role="region" aria-label="编排预览">
        <strong>编排预览已就绪 · 涵盖版本：${esc((composePreview.revisions || [form.atRevision]).map(r => `第 ${r} 版`).join('、'))}</strong>
        <p>作品：${esc(wp?.title || form.title)} · 地点 ${locCount} 处 · 登场人物 ${castCount} 位${form.playerIdentity.trim() ? ` · 来人公开身份「${esc(form.playerIdentity.trim())}」` : ' · 未设公开来人身份'}。来源原句不会写入正式作品。</p>
      </div>` : ''}
      ${savedWorkReceipt ? `<div class="novel-compose-receipt" role="status">
        <span>已另存为独立 LW 作品「${esc(savedWorkReceipt.title)}」（ID：${esc(savedWorkReceipt.workId)}），后续继续拆书不会覆盖此作品。</span>
        ${onOpenWork ? button('playSavedWork', '立即打开游玩', true) : ''}
      </div>` : ''}
    </section>`;
  }

  function renderHandEditPanel() {
    if (!project || project.proposal) return '';
    return `<section class="novel-handedit" aria-label="作者手校与补录">
      <div class="novel-row">
        <strong>作者手校 / 补录事实（不调用模型）</strong>
        <div class="novel-row">
          ${lastRejectedProposal ? button('loadRejectedHandEdit', '载入上次被拒提案修正行号') : ''}
          ${button('toggleHandEdit', handEditOpen ? '收起手校' : '展开手校')}
        </div>
      </div>
      ${handEditOpen ? `
        <p>用于修正个别引文错行或补录作者亲自摘出的事实，提交后仍须逐字核验与逐条确认，不会覆盖旧审批记录。</p>
        <div class="novel-rows-list">${handEditFacts.map((f, idx) => `
          <div class="novel-handedit-item" data-hf-idx="${idx}">
            <div class="novel-inline-row">
              <input class="form-input" data-hf-field="viewers" data-idx="${idx}" value="${esc((f.viewers || []).join('、'))}" placeholder="知情人（顿号分隔）">
              <select class="form-select" data-hf-field="kind" data-idx="${idx}">
                ${Object.entries(kinds).map(([k, lbl]) => `<option value="${k}" ${f.kind === k ? 'selected' : ''}>${lbl}</option>`).join('')}
              </select>
              <input class="form-input" data-hf-field="heardFrom" data-idx="${idx}" value="${esc(f.heardFrom || '')}" placeholder="消息来源（听闻必填/可选）">
              <input class="form-input" type="number" min="1" max="${project.lineCount}" data-hf-field="line" data-idx="${idx}" value="${esc(f.line ?? '')}" placeholder="原著行号">
            </div>
            <input class="form-input" data-hf-field="text" data-idx="${idx}" value="${esc(f.text || '')}" placeholder="事实表述（人物此刻知道什么）">
            <div class="novel-inline-row">
              <input class="form-input" data-hf-field="excerpt" data-idx="${idx}" value="${esc(f.excerpt || '')}" placeholder="逐字原文摘录（须存在于上方指定行）">
              <button type="button" class="btn-secondary" data-novel="handEditDelRow" data-idx="${idx}">删</button>
            </div>
          </div>
        `).join('')}</div>
        <div class="novel-row">
          ${button('handEditAddRow', '+ 添加一条事实')}
          ${button('submitPropose', '提交手校待审稿（不调模型）', true, handEditFacts.length === 0)}
        </div>
      ` : ''}
    </section>`;
  }

  function approvedReview() {
    const cur = project.approved;
    return `<label>查看已审时点<select class="form-select" id="novel-timepoint">${timepoints().reverse().map(draft =>
      `<option value="${draft.revision}" ${cur && draft.revision === cur.revision ? 'selected' : ''}>第 ${draft.revision} 版 · 截至第 ${draft.endLine} 行 · ${draft.continueFrom ? `续接第 ${draft.continueFrom} 版` : '独立起点'}</option>`
    ).join('')}</select></label><div data-approved>${review(cur, false)}</div>${renderComposePanel()}`;
  }

  function renderDirectory() {
    const visible = chapters.slice(offset, offset + pageSize);
    find('#novel-titles').innerHTML = `<option value="">${visible.length ? `目录 ${offset + 1}–${offset + visible.length} / ${chapters.length}` : '没有匹配的标题'}</option>` +
      visible.map((chapter, i) => `<option value="${offset + i}">${esc(chapter.title)} · ${range(chapter)}</option>`).join('');
    find('[data-novel="prev"]').disabled = offset === 0;
    find('[data-novel="next"]').disabled = offset + pageSize >= chapters.length;
  }

  function sourceForm() {
    const draft = project.proposal ?? project.approved;
    const next = project.approved?.endLine + 1;
    return `<section class="novel-source" aria-label="选段原文">
      <h3>${esc(project.name)}</h3><p>${project.lineCount} 行 · ${esc(project.sourceEncoding)} · ${project.chapterCount} 个目录标题</p>
      ${project.approved ? `<label>提取方式<select class="form-select" id="novel-mode">
        <option value="new">另起独立选段，保留旧时点</option>
        <option value="continue" ${project.proposal?.continueFrom ? 'selected' : ''} ${next > project.lineCount ? 'disabled' : ''}>${next > project.lineCount ? '已到原文末行' : `续接第 ${project.revision} 版，从第 ${next} 行开始`}</option>
      </select></label>` : ''}
      ${project.chapterCount ? `<label>查找卷或章节<input class="form-input" type="search" id="novel-search" placeholder="输入标题关键词"></label>
        <div class="novel-row">${button('prev', '上一页')}<select class="form-select" id="novel-titles" aria-label="按原文标题定位"></select>${button('next', '下一页')}</div>` : ''}
      <div class="novel-row novel-range">
        <label>起始行<input class="form-input" type="number" min="1" max="${project.lineCount}" id="novel-start" value="${draft?.startLine ?? 1}"></label>
        <label>结束行<input class="form-input" type="number" min="1" max="${project.lineCount}" id="novel-end" value="${draft?.endLine ?? Math.min(20, project.lineCount)}"></label>
        ${button('preview', '本机预览')}
      </div>
      <p>单次可选 1–200 行（约 6,000 字以内）。</p>
      <div class="novel-lines" tabindex="0" role="region" aria-label="选段预览" hidden></div>
      <label>追踪人物<input class="form-input" id="novel-names" value="${esc(draft?.names.join('、'))}" placeholder="选段内的 1–6 人，用顿号或逗号分隔"></label>
      <label class="novel-check"><input type="checkbox" id="novel-direct"><span>快速直出（跳过推理思考，仅对支持关闭推理的模型生效）</span></label>
      <p data-selection>先预览，再将所选原文和人名发给当前模型提取事实。</p>
      ${project.proposal ? '<p>重新提取成功后，将替换当前待审提案。</p>' : ''}
      ${button('extract', '仅发送选段和人名', true, true)}
    </section>`;
  }

  function renderProjectList() {
    find('#novel-projects').innerHTML = `<option value="">选择本机项目（${projects.length}）</option>` + projects.map(p =>
      `<option value="${esc(p.projectId)}" ${project?.projectId === p.projectId ? 'selected' : ''}>${esc(p.name)} · 第 ${p.revision} 版</option>`).join('');
  }

  function renderProject() {
    preview = null;
    desk.innerHTML = `<div class="novel-row novel-projects">
      <input type="file" accept=".txt" id="novel-file" aria-label="选择本地 TXT" hidden>
      ${button('import', '导入全本 TXT', !project)}
      <select class="form-select" id="novel-projects" aria-label="打开小说项目"></select>
      ${button('refresh', '刷新列表')}${project ? button('reload', '重新打开项目') : ''}</div>
      ${project ? `<div class="novel-columns">${sourceForm()}<div class="novel-reviews">
        ${project.proposal ? review(project.proposal, true) : ''}
        ${renderHandEditPanel()}
        ${project.approved ? approvedReview() : ''}
        ${!project.proposal && !project.approved ? '<h3>人物此刻知道什么？</h3><p>预览一段原文并提取事实后，在这里逐句核对，再用已审稿试问人物或编排为正式活世界作品。</p>' : ''}
      </div></div>` : '<p>选择一个本机项目，或导入 UTF-8 / GB18030 的 TXT 文件（至多 20 MiB）。全本只在本机建索引，选择片段后才可发送给模型。</p>'}`;
    renderProjectList();
    if (project?.chapterCount) {
      chapters = project.chapters;
      offset = 0;
      renderDirectory();
    }
    if (project?.approved) syncMode();
  }

  function showProject(row) {
    const changedProject = project?.projectId !== row?.projectId;
    project = row;
    if (changedProject) {
      lastRejectedProposal = null;
      handEditOpen = false;
      handEditFacts = [];
      composeOpen = false;
      composeForm = null;
      composePreview = null;
      savedWorkReceipt = null;
    }
    const { projectId, name, revision } = row;
    projects = [{ projectId, name, revision }, ...projects.filter(p => p.projectId !== projectId)];
    renderProject();
    root.scrollTop = 0;
  }

  function refresh() {
    return run('正在读取本机项目…', async () => {
      ({ projects } = await api.workshop('novelList', {}));
      renderProjectList();
      tell(`本机有 ${projects.length} 个小说项目。`);
    });
  }

  function openProject(projectId) {
    if (!projectId) return;
    return run('正在打开项目…', async () => {
      find('#novel-projects').value = project?.projectId ?? '';
      showProject(await api.workshop('novelRead', { projectId }));
      tell(project.proposal ? '已打开待审提案，请重新核对每一条。' : `已打开 ${project.name}。`);
    });
  }

  function importBook(file) {
    return run('正在本机建立行索引和目录…', async () => {
      const startedAt = visit;
      const base64 = await readTxt(file);
      if (leftPage(startedAt)) return;
      try {
        showProject(await api.workshop('novelImport', { name: file.name, base64 }));
        tell('已在本机建好索引。按目录定位，或直接输入起止行。');
      } catch (error) {
        if (error.code !== 'RPH_02_NO_RECEIPT') throw error;
        throw new Error('未确认是否已导入，请先刷新列表核对是否已创建项目。');
      }
    });
  }

  function invalidatePreview() {
    if (preview) tell('选段已更改，请重新预览。');
    preview = null;
    find('.novel-lines').hidden = true;
    find('[data-novel="extract"]').disabled = true;
    find('[data-selection]').textContent = '行号已变，请先在本机预览新选段。';
  }

  function locate({ startLine, endLine }) {
    find('#novel-start').value = startLine;
    find('#novel-end').value = endLine;
    invalidatePreview();
    tell(endLine - startLine >= 200 ? '本章超过 200 行，请缩小行号范围。' : `已定位到${range({ startLine, endLine })}。`);
  }

  const continuing = () => find('#novel-mode')?.value === 'continue';
  function syncMode() {
    find('#novel-start').readOnly = continuing();
    if (project.chapterCount) find('#novel-titles').disabled = continuing();
    find('[data-novel="extract"]').textContent = continuing() ? '续提下一段 · 仅发送选段和人名' : '另起选段 · 仅发送选段和人名';
  }

  function changeMode() {
    syncMode();
    const startLine = project.approved.endLine + 1;
    locate(continuing() ? { startLine, endLine: Math.min(project.lineCount, startLine + 19) } : project.approved);
    find('#novel-names').value = continuing() ? '' : project.approved.names.join('、');
    tell(continuing() ? `续接第 ${project.revision} 版。请调整结束行，预览后只填本段出现的人名。` : '另起独立选段。此前已审时点仍可试问。');
  }

  function previewRange(evidence) {
    return run('正在本机读取原文…', async () => {
      // Comparing an earlier source must not silently change the author's extraction mode or range.
      const draft = evidence && (evidence.draft === 'proposal' ? project.proposal : selectedDraft());
      const startLine = draft?.startLine ?? find('#novel-start').valueAsNumber;
      const endLine = draft?.endLine ?? find('#novel-end').valueAsNumber;
      if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine < 1 || endLine > project.lineCount ||
        endLine < startLine || endLine - startLine >= 200) throw new Error(`请在第 1–${project.lineCount} 行内连续选择 1–200 行。`);
      const result = await api.workshop('novelPreview', { projectId: project.projectId, startLine, endLine });
      const lines = find('.novel-lines');
      lines.hidden = false;
      lines.innerHTML = result.lines.map(({ number, text }) => `<div ${number === Number(evidence?.line) ? 'class="is-evidence"' : ''}><span>${number}</span><span>${esc(text)}</span></div>`).join('');
      lines.scrollTop = 0;
      lines.querySelector('.is-evidence')?.scrollIntoView?.({ block: 'nearest' });
      const matches = startLine === find('#novel-start').valueAsNumber && endLine === find('#novel-end').valueAsNumber;
      preview = matches ? result : null;
      find('[data-selection]').textContent = matches ? `将${range(result)}（共 ${result.lines.length} 行）和人名发给当前模型提取事实。`
        : `正在对照${range(result)}的原文。提取前请重新预览上方选段。`;
      find('[data-novel="extract"]').disabled = !matches;
      tell(`仅在本机预览${range(result)}。`);
    });
  }

  const selected = () => Array.from(desk.querySelectorAll('[data-fact]:checked'), box => project.proposal.facts[box.dataset.fact].id);
  function decide(action) {
    const extracting = action === 'extract', confirming = action === 'confirm', rejecting = action === 'reject';
    return run(extracting ? '正在提取选段事实…' : '正在处理提案…', async () => {
      const { projectId, revision: expectedRevision, proposal } = project;
      const input = { projectId, expectedRevision };
      const headers = {};
      if (extracting) {
        const names = splitNames(find('#novel-names').value);
        if (!preview || !names.length || names.length > 6 || new Set(names).size !== names.length ||
            names.some(name => !preview.lines.some(line => line.text.includes(name))))
          throw new Error('请填写预览原文中出现的 1–6 个不同人名，用顿号或逗号分隔。');
        Object.assign(input, { startLine: preview.startLine, endLine: preview.endLine, names, requestId: crypto.randomUUID() });
        if (find('#novel-direct')?.checked) input.direct = true;
        if (continuing()) input.continueFrom = expectedRevision;
      } else {
        input.proposalId = proposal.proposalId;
        if (rejecting && proposal) {
          lastRejectedProposal = JSON.parse(JSON.stringify(proposal));
        }
        if (confirming) {
          input.factIds = selected();
          const startedAt = visit;
          headers['x-desktop02-approval'] = await api.requestApproval({ kind: 'agent-proposal', sessionId: projectId, proposalId: input.proposalId });
          if (leftPage(startedAt)) return;
        }
      }
      try {
        showProject(await api.workshop(extracting ? 'novelExtract' : confirming ? 'novelConfirm' : 'novelReject', input, headers));
        tell(extracting ? `已提取 ${project.proposal.facts.length} 条，请逐条核对。` : confirming ?
          `已保存第 ${project.revision} 版，本段 ${project.approved.facts.length} 条。` : '已拒绝待审提案（可点「载入上次被拒提案修正行号」手校提交）。');
      } catch (error) {
        if (error.code !== 'RPH_02_NO_RECEIPT') throw error;
        try { showProject(await api.workshop('novelRead', { projectId })); }
        catch { throw new Error('保存结果未确认，也未能重新读取项目。请重新打开项目核对，避免重复提交。'); }
        tell('保存结果未确认，已读回本机最新项目，请核对结果。', true);
      }
    });
  }

  function submitHandEditPropose() {
    return run('正在提交手校事实并核验原句…', async () => {
      const startLine = Number(find('#novel-start')?.value);
      const endLine = Number(find('#novel-end')?.value);
      const names = splitNames(find('#novel-names')?.value);
      if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || endLine < startLine) {
        throw new Error('请先在左侧填好有效的起止行号。');
      }
      if (!names.length || names.length > 6) throw new Error('请先在左侧填写 1–6 个追踪人名。');
      const facts = handEditFacts.map((f, idx) => {
        const viewers = splitNames(Array.isArray(f.viewers) ? f.viewers.join('、') : f.viewers);
        const line = Number(f.line);
        const text = String(f.text || '').trim();
        const excerpt = String(f.excerpt || '').trim();
        if (!viewers.length || !Number.isInteger(line) || !text || !excerpt) {
          throw new Error(`第 ${idx + 1} 条手校事实缺少知情人、行号、表述或原文摘录。`);
        }
        return {
          ...(f.id ? { id: f.id } : {}),
          viewers,
          kind: f.kind || 'observed',
          ...(String(f.heardFrom || '').trim() ? { heardFrom: String(f.heardFrom).trim() } : {}),
          ...(f.supersedes ? { supersedes: f.supersedes } : {}),
          line,
          text,
          excerpt
        };
      });
      const input = {
        projectId: project.projectId,
        expectedRevision: project.revision,
        startLine,
        endLine,
        names,
        ...(continuing() ? { continueFrom: project.revision } : {}),
        facts
      };
      const updated = await api.workshop('novelPropose', input);
      handEditOpen = false;
      handEditFacts = [];
      showProject(updated);
      tell(`手校待审稿已生成（共 ${project.proposal?.facts?.length ?? facts.length} 条），请逐条确认选用。`);
    });
  }

  function runPreviewCompose() {
    return run('正在编排作品预览（无写入）…', async () => {
      const form = ensureComposeForm();
      const title = form.title.trim();
      const premise = form.premise.trim();
      const opening = form.opening.trim();
      const playerIdentity = form.playerIdentity.trim();
      const locations = form.locations.map(l => ({ id: String(l.id || '').trim(), name: String(l.name || '').trim() })).filter(l => l.id && l.name);
      const cast = form.cast.map(c => ({
        name: String(c.name || '').trim(),
        identity: String(c.identity || '').trim(),
        locationId: String(c.locationId || '').trim(),
        ...(String(c.voice || '').trim() ? { voice: String(c.voice).trim() } : {})
      })).filter(c => c.name);
      if (!title || !premise || !opening) throw new Error('请填写作品名称、公开舞台前提与开场白。');
      if (!locations.length) throw new Error('请至少填写一个有效地点。');
      if (!cast.length || cast.some(c => !c.identity || !c.locationId)) throw new Error('请为每位登场人物填写公开身份与初始地点。');
      const input = {
        projectId: project.projectId,
        expectedRevision: project.revision,
        atRevision: form.atRevision,
        ...(form.includeRevisions.length ? { includeRevisions: [...form.includeRevisions].sort((a, b) => a - b) } : {}),
        title,
        premise,
        ...(playerIdentity ? { playerIdentity } : {}),
        opening,
        locations,
        cast
      };
      composePreview = await api.workshop('novelCompose', input);
      savedWorkReceipt = null;
      renderProject();
      tell('编排预览已生成（尚未写入）。核对无误后点击「另存为独立 LW 作品」。');
    });
  }

  function runSaveComposedWork() {
    return run('正在另存为独立 LW 作品…', async () => {
      if (!composePreview?.workPackage) throw new Error('请先点击「预览作品编排」。');
      if (!api?.cardUpgrade?.saveLwWork) throw new Error('当前暂不支持保存为活世界作品。');
      const receipt = await api.cardUpgrade.saveLwWork({ workPackage: composePreview.workPackage });
      const workId = receipt?.workId || receipt?.work?.id || receipt?.id || '';
      savedWorkReceipt = {
        workId,
        title: receipt?.title || composePreview.workPackage.title || composeForm?.title || '新 LW 作品',
        receipt
      };
      if (typeof onWorkSaved === 'function') {
        try { await onWorkSaved(savedWorkReceipt); } catch {}
      }
      renderProject();
      tell(`已另存为独立 LW 作品「${savedWorkReceipt.title}」，可随时在作品库打开游玩。`);
    });
  }

  function renderTrial(draft = '') {
    desk.innerHTML = `<section class="novel-trial">
      <div class="novel-row"><h3>独立试问 · 第 ${trial.trial.sourceRevision} 版</h3><span>第 ${trial.turnCount} 轮</span>
        ${button('read', pending ? '查询本次结果' : '刷新对话')}${button('close', '关闭试问')}</div>
      <div class="novel-log" role="log" aria-label="试问对话" tabindex="0">${trial.messages.map(message =>
        `<article><strong>${message.role === 'user' ? '你' : '场景'}</strong><div class="novel-text">${esc(message.text)}</div></article>`).join('')}</div>
      <label>向人物提问<textarea class="form-textarea" id="novel-question" placeholder="你是刚到场的访客。试着问问他们看见了什么。" ${pending ? 'readonly' : ''}>${esc(pending?.text ?? draft)}</textarea></label>
      <div class="novel-row">${button('send', '发送试问', true, !!pending)}<span>使用当前模型，仅限本次试问。</span></div></section>`;
    const log = find('.novel-log');
    log.scrollTop = log.scrollHeight;
    cancel.hidden = !pending;
    cancel.disabled = false;
  }

  function leaveTrial() {
    trial = pending = null;
    cancel.hidden = true;
    renderProject();
  }

  function openTrial() {
    return run('正在创建独立试问…', async () => {
      const startedAt = visit;
      const source = { runtimeId: 'cooperative-rp-runtime', workId: project.projectId };
      const atRevision = selectedDraft().revision;
      const opened = await api.workshopTrial.open(source, { expectedRevision: project.revision,
        ...(atRevision !== project.revision && { atRevision }) });
      if (disposed || visit !== startedAt) return release(opened);
      trial = opened;
      renderTrial();
      tell(`已打开已审稿 · 第 ${trial.trial.sourceRevision} 版，对话不会写入正式存档。`);
    });
  }

  function updateTrial(snapshot) {
    trial = snapshot;
    const outcome = snapshot.requestOutcome;
    const draft = pending && outcome?.outcome === 'completed' ? '' : find('#novel-question').value;
    if (!pending) tell('已刷新对话。');
    else if (outcome?.state === 'terminal' || outcome?.state === 'not-accepted') {
      pending = null;
      const status = snapshot.chronicler?.status;
      if (outcome.outcome === 'completed') tell(status && status !== 'settled' ? `已收到答复，记录状态：${status}。` : '已收到答复。');
      else tell(outcome.outcome === 'cancelled' ? '本次试问已取消。' : outcome.state === 'not-accepted' ? '本次试问未能开始，请稍后重试。' : '本次试问未完成。', true);
    } else tell(outcome?.state === 'accepted' ? '仍在生成，请稍后查询。' : '结果尚不明确，请查询本次结果，不要重复发送。');
    renderTrial(draft);
  }

  async function readTrial(current) {
    const snapshot = await api.play.read({ ...scopeOf(trial), ...(pending && { requestId: pending.requestId }) });
    if (current()) updateTrial(snapshot);
  }

  function send() {
    return run('正在等待答复…', async current => {
      const text = find('#novel-question').value.trim();
      if (!text) throw new Error('请先写下想问的问题。');
      pending = { requestId: crypto.randomUUID(), text };
      cancel.hidden = false;
      cancel.disabled = false;
      try {
        const snapshot = await api.play.submit({ ...scopeOf(trial), ...pending });
        if (current()) updateTrial(snapshot);
      }
      catch (error) {
        if (!current() || error.code === 'WORKSHOP_TRIAL_MISSING') throw error;
        renderTrial();
        await readTrial(current);
        if (current() && trial.requestOutcome?.outcome === 'failed') tell(error.message, true);
      }
    });
  }

  function cancelRequest(request) {
    request.cancelling ??= api.play.cancel({ ...scopeOf(trial), runId: request.requestId }).catch(error => {
      request.cancelling = null;
      throw error;
    });
    return request.cancelling;
  }

  async function stop() {
    const request = pending;
    if (!request || cancel.disabled) return;
    cancel.disabled = true;
    tell('正在请求取消…');
    try {
      await cancelRequest(request);
      if (pending === request && !operation?.closing) tell('已请求取消，等待确认完成。');
    } catch (error) {
      if (pending === request && !operation?.closing) { cancel.disabled = false; tell(error.message, true); }
    }
  }

  async function release(snapshot) {
    const receipt = await api.workshopTrial.close(scopeOf(snapshot), { keepalive: true });
    if (receipt?.closed !== true) throw new Error('未能确认关闭，请重试。');
  }

  function closeTrial() {
    if (!trial || disposed) return false;
    void run('正在关闭试问…', async current => {
      cancel.disabled = true;
      if (pending) await cancelRequest(pending);
      if (!current()) return;
      operation.releasing = true;
      await release(trial);
      if (!current()) return;
      leaveTrial();
      tell('已关闭试问。');
    }, true);
    return true;
  }

  // pagehide cannot await a cancel round trip. The host's close aborts and drains its own active turn.
  function pageHide() {
    visit++;
    if (!trial) return;
    if (!operation?.releasing) void release(trial).catch(error => console.warn('关闭小说试问失败', error.code));
    operation = null;
    desk.disabled = false;
    desk.removeAttribute('aria-busy');
    leaveTrial();
    tell('已离开试问，可从已审稿重新开始。');
  }
  window.addEventListener('pagehide', pageHide);

  root.addEventListener('input', ({ target }) => {
    if (target.id === 'novel-start' || target.id === 'novel-end') invalidatePreview();
    if (target.id === 'novel-search') {
      const query = target.value.trim().toLowerCase();
      chapters = query ? project.chapters.filter(chapter => chapter.title.toLowerCase().includes(query)) : project.chapters;
      offset = 0;
      renderDirectory();
    }
    if (composeForm) {
      if (target.id === 'novel-compose-title') { composeForm.title = target.value; composePreview = null; }
      else if (target.id === 'novel-compose-premise') { composeForm.premise = target.value; composePreview = null; }
      else if (target.id === 'novel-compose-player-id') { composeForm.playerIdentity = target.value; composePreview = null; }
      else if (target.id === 'novel-compose-opening') { composeForm.opening = target.value; composePreview = null; }
      else if (target.dataset.composeLoc) {
        const idx = Number(target.dataset.idx);
        if (composeForm.locations[idx]) composeForm.locations[idx][target.dataset.composeLoc] = target.value;
        composePreview = null;
      } else if (target.dataset.composeCast) {
        const idx = Number(target.dataset.idx);
        if (composeForm.cast[idx]) composeForm.cast[idx][target.dataset.composeCast] = target.value;
        composePreview = null;
      }
      const saveBtn = find('[data-novel="saveComposedWork"]');
      if (saveBtn && !composePreview) saveBtn.disabled = true;
    }
    if (target.dataset.hfField) {
      const idx = Number(target.dataset.idx);
      const row = handEditFacts[idx];
      if (row) {
        const f = target.dataset.hfField;
        row[f] = f === 'viewers' ? splitNames(target.value) : (f === 'line' ? Number(target.value) : target.value);
      }
    }
  });
  root.addEventListener('change', ({ target }) => {
    if (target.id === 'novel-file' && target.files.length) {
      const file = target.files[0];
      target.value = '';
      void importBook(file);
    }
    if (target.id === 'novel-projects') {
      if (target.value) void openProject(target.value);
      else target.value = project?.projectId ?? '';
    }
    if (target.id === 'novel-titles' && target.value) locate(chapters[target.value]);
    if (target.id === 'novel-mode') changeMode();
    if (target.id === 'novel-timepoint') find('[data-approved]').innerHTML = review(selectedDraft(), false);
    if (target.id === 'novel-compose-rev' && composeForm) {
      composeForm.atRevision = Number(target.value);
      composeForm.includeRevisions = composeForm.includeRevisions.filter(r => r < composeForm.atRevision && !chainRevisionsFor(composeForm.atRevision).has(r));
      composePreview = null;
      renderProject();
    }
    if (target.hasAttribute('data-compose-inc') && composeForm) {
      const rev = Number(target.dataset.composeInc);
      composeForm.includeRevisions = target.checked
        ? [...new Set([...composeForm.includeRevisions, rev])]
        : composeForm.includeRevisions.filter(r => r !== rev);
      composePreview = null;
      const saveBtn = find('[data-novel="saveComposedWork"]');
      if (saveBtn) saveBtn.disabled = true;
    }
    if (target.dataset.composeCast && composeForm) {
      const idx = Number(target.dataset.idx);
      if (composeForm.cast[idx]) composeForm.cast[idx][target.dataset.composeCast] = target.value;
      composePreview = null;
      const saveBtn = find('[data-novel="saveComposedWork"]');
      if (saveBtn) saveBtn.disabled = true;
    }
    if (target.dataset.hfField === 'kind') {
      const idx = Number(target.dataset.idx);
      if (handEditFacts[idx]) handEditFacts[idx].kind = target.value;
    }
    if (target.hasAttribute('data-fact')) {
      const confirm = find('[data-novel="confirm"]'), count = selected().length;
      confirm.disabled = count === 0;
      confirm.textContent = `确认选用（${count}）`;
    }
  });
  root.addEventListener('click', event => {
    const control = event.target.closest('[data-novel]');
    if (!control || control.disabled || disposed) return;
    const action = control.dataset.novel;
    if (action === 'cancel') return void stop();
    if (desk.disabled) return;
    switch (action) {
      case 'import': find('#novel-file').click(); break;
      case 'refresh': void refresh(); break;
      case 'reload': void openProject(project.projectId); break;
      case 'prev': case 'next': offset += action === 'prev' ? -pageSize : pageSize; renderDirectory(); break;
      case 'preview': void previewRange(); break;
      case 'evidence': void previewRange(control.dataset); break;
      case 'extract': case 'confirm': case 'reject': void decide(action); break;
      case 'openTrial': void openTrial(); break;
      case 'send': void send(); break;
      case 'read': void run('正在读取试问…', readTrial); break;
      case 'close': closeTrial(); break;
      case 'toggleCompose':
        composeOpen = !composeOpen;
        if (composeOpen) ensureComposeForm(selectedDraft()?.revision);
        renderProject();
        break;
      case 'composeAddLoc': {
        const f = ensureComposeForm();
        f.locations.push({ id: `scene_${f.locations.length + 1}`, name: '' });
        composePreview = null;
        renderProject();
        break;
      }
      case 'composeDelLoc': {
        const f = ensureComposeForm();
        const idx = Number(control.dataset.idx);
        if (f.locations.length > 1) {
          f.locations.splice(idx, 1);
          const fallbackId = f.locations[0].id;
          for (const c of f.cast) if (!f.locations.some(l => l.id === c.locationId)) c.locationId = fallbackId;
          composePreview = null;
          renderProject();
        }
        break;
      }
      case 'composeAddCast': {
        const f = ensureComposeForm();
        f.cast.push({ name: '', identity: '', locationId: f.locations[0]?.id || 'scene_1', voice: '' });
        composePreview = null;
        renderProject();
        break;
      }
      case 'composeDelCast': {
        const f = ensureComposeForm();
        const idx = Number(control.dataset.idx);
        if (f.cast.length > 1) {
          f.cast.splice(idx, 1);
          composePreview = null;
          renderProject();
        }
        break;
      }
      case 'previewCompose': void runPreviewCompose(); break;
      case 'saveComposedWork': void runSaveComposedWork(); break;
      case 'playSavedWork':
        if (savedWorkReceipt?.workId && typeof onOpenWork === 'function') {
          void onOpenWork(savedWorkReceipt);
        }
        break;
      case 'toggleHandEdit':
        handEditOpen = !handEditOpen;
        if (handEditOpen && !handEditFacts.length) {
          handEditFacts.push({ viewers: [], kind: 'observed', heardFrom: '', line: Number(find('#novel-start')?.value) || 1, text: '', excerpt: '' });
        }
        renderProject();
        break;
      case 'loadRejectedHandEdit':
        if (lastRejectedProposal?.facts?.length) {
          handEditFacts = lastRejectedProposal.facts.map(f => ({
            id: f.id,
            viewers: Array.isArray(f.viewers) ? [...f.viewers] : [],
            kind: f.kind || 'observed',
            heardFrom: f.heardFrom || '',
            supersedes: f.supersedes,
            line: f.line,
            text: f.text || '',
            excerpt: f.excerpt || ''
          }));
          handEditOpen = true;
          renderProject();
          if (lastRejectedProposal.startLine) find('#novel-start').value = lastRejectedProposal.startLine;
          if (lastRejectedProposal.endLine) find('#novel-end').value = lastRejectedProposal.endLine;
          if (Array.isArray(lastRejectedProposal.names)) find('#novel-names').value = lastRejectedProposal.names.join('、');
          tell(`已载入上次被拒提案的 ${handEditFacts.length} 条事实，修正行号或摘录后即可免模型提交核验。`);
        }
        break;
      case 'handEditAddRow':
        handEditFacts.push({ viewers: [], kind: 'observed', heardFrom: '', line: Number(find('#novel-start')?.value) || 1, text: '', excerpt: '' });
        renderProject();
        break;
      case 'handEditDelRow':
        handEditFacts.splice(Number(control.dataset.idx), 1);
        renderProject();
        break;
      case 'submitPropose': void submitHandEditPropose(); break;
    }
  });
  return {
    show(container) {
      if (root.parentNode !== container) container.replaceChildren(root);
      if (!started) { started = true; renderProject(); void refresh(); }
    },
    leave() { visit++; },
    closeTrial,
    dispose() {
      window.removeEventListener('pagehide', pageHide);
      disposed = true;
      pageHide();
    },
  };
}
