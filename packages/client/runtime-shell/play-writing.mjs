import { splitPreset } from './preset-splitter.mjs';
import { PRESET_FORMAT, validateWritingPreset, validateWritingSpecification, naturalWritingLabel, writingLabel } from '../../writing-presets/specification.mjs';
import { targetLengthLabel } from '../../agent-tavern-runtime/target-length.mjs';
import { registerModalSurface } from './modal-surface.mjs';
import { saveExportBlob } from './file-export.mjs';

export { naturalWritingLabel, writingLabel, QUICK_WRITING_PRESETS } from '../../writing-presets/specification.mjs';

export function canChooseWritingPreset(runtimeIds, snapshot) {
  const runtimeId = snapshot?.memoryScope?.runtimeId;
  return !snapshot?.trial?.isolated && runtimeIds?.includes(runtimeId) &&
    (runtimeId !== 'cooperative-rp-runtime' || snapshot.protocol === 'lw-work/v1');
}

// Persist the file revision alongside the list. A session selection changes that revision too.
export async function setAtWritingDefault(api, presetId, revision) {
  const result = revision ? await api.engineConfig.activateWritingPreset({ presetId, expectedRevision: revision })
    : await api.writingPresets.setPlayer(presetId);
  if (result?.playerPresetId !== presetId) throw new Error('未收到全局默认预设的保存回执。');
  return result;
}

// Textareas expose LF even for imported CRLF. Keep untouched multi-line rules verbatim.
const sourceText = new WeakMap();
function fillText(field, value) {
  field.value = value;
  sourceText.set(field, { value, displayed: field.value });
}
function readText(field) {
  const source = sourceText.get(field);
  return field.value === source.displayed ? source.value : field.value;
}

function writingOptions(get) {
  const inputs = get('[data-fields]'), json = get('[data-json]'), raw = get('[data-extra]');
  const toggle = get('[data-toggle-json]');
  const language = get('[data-language]'), custom = get('[data-custom-language]');
  language.onchange = () => { custom.hidden = language.value !== 'custom'; };
  const ranges = { targetLength: '正文字数', paragraphs: '段落数' };
  const rules = { required: '保留', forbidden: '避免' };
  function addRule(list, label, text = '') {
    const row = document.createElement('div'), rule = document.createElement('textarea');
    rule.rows = 2; fillText(rule, text); rule.setAttribute('aria-label', label);
    const remove = document.createElement('button');
    remove.textContent = '移除'; remove.onclick = () => row.remove();
    row.className = 'writing-row'; row.append(rule, remove); list.append(row);
    return rule;
  }
  for (const [key, label] of Object.entries(rules)) {
    get(`[data-add="${key}"]`).onclick = () => addRule(get(`[data-list="${key}"]`), label).focus();
  }
  function display(extra, asJson = false) {
    json.hidden = !asJson; inputs.hidden = asJson;
    toggle.textContent = asJson ? '返回表单' : '编辑 JSON';
    if (asJson) { raw.value = JSON.stringify(extra, null, 2); return; }
    for (const key of Object.keys(ranges)) for (const end of ['min', 'max']) {
      get(`[name="${key}.${end}"]`).value = extra[key]?.[end] ?? '';
    }
    const lang = extra.outputLanguage ?? 'follow_card';
    language.value = ['follow_card', 'zh-CN', 'en'].includes(lang) ? lang : 'custom';
    language.dataset.declared = String(extra.outputLanguage !== undefined);
    custom.value = language.value === 'custom' ? lang : '';
    language.onchange();
    fillText(get('[data-style]'), extra.style ?? '');
    get('[data-agency]').value = extra.agency ?? 'agency-flow';
    get('[data-world-resistance]').value = extra.worldResistance ?? 'work-default';
    get('[data-adult-literary]').checked = extra.adultLiterary === true;
    for (const [key, label] of Object.entries(rules)) {
      const list = get(`[data-list="${key}"]`);
      list.replaceChildren(); list.dataset.declared = String(Object.hasOwn(extra, key));
      for (const value of extra[key] ?? []) addRule(list, label, value);
    }
  }
  function read() {
    if (!json.hidden) {
      const extra = JSON.parse(raw.value || '{}');
      if (extra && Object.hasOwn(extra, 'guide')) throw new Error('写作要求请填入上方文本框。');
      return validateWritingSpecification(extra, { partial: true });
    }
    const extra = {};
    const agency = get('[data-agency]').value;
    const resistance = get('[data-world-resistance]').value;
    if (agency) extra.agency = agency;
    if (resistance !== 'work-default') extra.worldResistance = resistance;
    if (get('[data-adult-literary]').checked) extra.adultLiterary = true;
    if (language.value !== 'follow_card' || language.dataset.declared === 'true')
      extra.outputLanguage = language.value === 'custom' ? custom.value : language.value;
    for (const [key, label] of Object.entries(ranges)) {
      const bounds = {};
      for (const end of ['min', 'max']) {
        const value = get(`[name="${key}.${end}"]`).value.trim();
        if (!value) continue;
        if (!/^\d+$/.test(value) || Number(value) < 1 || !Number.isSafeInteger(Number(value))) throw new Error(`${label}请填正整数。`);
        bounds[end] = Number(value);
      }
      if (!Object.keys(bounds).length) continue;
      if (key === 'paragraphs' && !(bounds.min && bounds.max)) throw new Error('请同时填写最少和最多段数，或都留空。');
      if (bounds.min > bounds.max) throw new Error(`${label}的下限不能大于上限。`);
      extra[key] = bounds;
    }
    const style = readText(get('[data-style]'));
    if (style.trim()) extra.style = style;
    for (const [key, label] of Object.entries(rules)) {
      const list = get(`[data-list="${key}"]`);
      const rows = [...list.querySelectorAll('textarea')].map(readText);
      if (rows.some(row => !row.trim())) throw new Error(`请填写或移除空白的「${label}」条目。`);
      // An explicit empty list overrides inherited rules, unlike an absent field.
      if (rows.length || list.dataset.declared === 'true') extra[key] = rows;
    }
    return extra;
  }
  return { display, read, switchView: () => display(read(), json.hidden) };
}

export function openWritingPresets(api, { memoryScope: scope, workId, sessionId }, onLibrary) {
  if (document.getElementById('play-writing')) return;
  const binding = { scope, workId, sessionId };
  const dialog = document.createElement('dialog');
  dialog.id = 'play-writing';
  dialog.setAttribute('aria-labelledby', 'play-writing-title');
  dialog.innerHTML = `<style>
    #play-writing{box-sizing:border-box;width:min(580px,94vw);max-width:94vw;max-height:90dvh;overflow:auto;overscroll-behavior:contain;margin:auto;padding:clamp(14px,3vw,24px);font:14px/1.55 var(--font-ui,system-ui)}
    #play-writing [hidden]{display:none}
    #play-writing header,#play-writing footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap}#play-writing h2{font-size:18px;flex:1;margin:0}
    #play-writing fieldset{min-width:0;padding:0;border:0;margin:0;display:grid;gap:12px}#play-writing label{display:grid;gap:4px;min-width:0}
    #play-writing :is(input,select,textarea,button){box-sizing:border-box;min-width:0;max-width:100%;min-height:40px;color:inherit;background:var(--bg-surface,transparent);font:inherit;padding:7px 10px;border:1px solid var(--border-strong,#9b9ea5);border-radius:10px}
    #play-writing :is(input,textarea,select){width:100%}#play-writing textarea{resize:vertical;user-select:text}
    #play-writing button,#play-writing summary{cursor:pointer}#play-writing [data-apply]{margin-left:auto;background:var(--accent,#295b94);color:var(--accent-fg,white);border-color:transparent}
    #play-writing p,#play-writing pre{overflow-wrap:anywhere;white-space:pre-wrap;margin:10px 0;user-select:text}#play-writing pre{font:inherit;line-height:1.65;max-height:34dvh;overflow:auto;padding:12px;border-radius:10px}
    #play-writing [role=status]{color:var(--text-secondary)}#play-writing [role=alert]{color:var(--danger,#be4336)}#play-writing :disabled{opacity:.55;cursor:default}
    #play-writing :is([data-editor],[data-fields],[data-list],[data-share]):not([hidden]){display:grid;gap:10px;min-width:0}
    #play-writing .writing-row{display:flex;align-items:center;gap:8px;min-width:0}
    #play-writing .writing-row :is(input,textarea){flex:1;min-width:0}
    #play-writing [data-list]:empty{display:none}#play-writing [data-toggle-json]{justify-self:start;border:none;color:var(--text-secondary);text-decoration:underline;text-underline-offset:3px}
    #play-writing [data-save]{background:var(--accent,#295b94);color:var(--accent-fg,white);border-color:transparent}
    @media(max-width:540px){#play-writing :is(input,textarea,select){font-size:16px}}
  </style><header><h2 id="play-writing-title">本档写作预设</h2><button data-close>关闭</button></header>
    <p role="status" aria-live="polite">正在读取本档选择…</p>
    <fieldset disabled hidden><label>下轮正文<select data-choice></select></label>
      <section data-preview><pre></pre></section>
      <section data-editor hidden>
        <section data-routing hidden></section>
        <label>副本名称<input data-name></label><label>写作要求<textarea data-guide rows="5" placeholder="例如：像两人隔桌聊天，用对白推进，不替我做决定。"></textarea></label>
        <section data-fields>
          <details><summary>进阶微调 · 玩家主权与世界基调</summary>
            <label>代写尺度<select data-agency><option value="agency-zero">绝对零代写 · 原味手操</option><option value="agency-sensory">感官反馈 · 轻快对戏</option><option value="agency-flow">顺势接戏 · 省心畅读</option><option value="agency-director">导演扩写 · 省力追番</option></select></label>
            <label>世界现实阻力<select data-world-resistance><option value="work-default">跟随作品原味</option><option value="gentle">轻松顺遂</option><option value="grounded">现实因果</option><option value="harsh">高压硬核</option></select></label>
            <label><span><input type="checkbox" data-adult-literary> 成年人直白文学模式</span><small>仅在剧情自然进入成年人亲密情节时生效，默认关闭。</small></label>
          </details>
          <div class="writing-row" role="group" aria-label="正文字数">正文字数<input name="targetLength.min" inputmode="numeric" aria-label="最少字数" placeholder="不限">至<input name="targetLength.max" inputmode="numeric" aria-label="最多字数" placeholder="不限"></div>
          <div class="writing-row" role="group" aria-label="段落数量">段落数量<input name="paragraphs.min" inputmode="numeric" aria-label="最少段数" placeholder="不限">至<input name="paragraphs.max" inputmode="numeric" aria-label="最多段数" placeholder="不限"></div>
          <label ${scope.runtimeId === 'agent-tavern' ? '' : 'hidden'}>正文语言<select data-language><option value="follow_card">跟随原作</option><option value="zh-CN">简体中文</option><option value="en">English</option><option value="custom">自定义</option></select><input data-custom-language hidden maxlength="64" placeholder="语言名称"></label>
          <label>文风<textarea data-style rows="2" placeholder="例如：语气克制，多用短句。"></textarea></label>
          <div>保留</div><div data-list="required"></div><button data-add="required">＋ 添加保留项</button>
          <div>避免</div><div data-list="forbidden"></div><button data-add="forbidden">＋ 添加避免项</button>
        </section>
        <label data-json hidden>附加规范 · JSON<textarea data-extra rows="10" spellcheck="false"></textarea></label>
        <button data-toggle-json>编辑 JSON</button>
      </section>
      <section data-share hidden><label><span></span><textarea rows="6" spellcheck="false"></textarea></label><button data-preview-text>预览文本</button></section>
      <footer><input hidden type="file" accept=".json,application/json"><button data-import>导入</button><button data-export>导出</button>
        <button data-paste hidden>粘贴导入</button>
        <button data-edit>修改副本</button><button data-save hidden>另存副本</button><button data-cancel hidden>取消修改</button><button data-apply>应用到本档</button></footer>
    </fieldset>`;
  const get = selector => dialog.querySelector(selector);
  const field = get('fieldset'), choice = get('select'), status = get('p'), file = get('input[type=file]');
  const close = get('[data-close]');
  const options = writingOptions(get), share = get('[data-share]'), sharedText = share.querySelector('textarea');
  const android = Boolean(globalThis.RPHAndroidShell);
  let state, current;
  const say = (message, error = false) => {
    status.setAttribute('role', error ? 'alert' : 'status'); status.textContent = message;
    if (error) dialog.scrollTop = 0;
  };
  const active = () => state.source === 'session' ? state.presetId ?? ':off' : ':inherit';
  const selected = () => state.entries.find(entry => entry.id === choice.value);
  const following = '跟随全局默认和作品';
  function preview() {
    share.hidden = true; get('[data-paste]').hidden = !android;
    const entry = selected();
    const spec = entry?.specification;
    const zeroLongConflict = spec?.agency === 'agency-zero' && (spec?.targetLength?.max ?? 0) >= 1500;
    get('pre').textContent = spec ? [spec.guide, `玩家主权：${({ 'agency-zero': '绝对零代写 · 原味手操', 'agency-sensory': '感官反馈 · 轻快对戏', 'agency-flow': '顺势接戏 · 省心畅读', 'agency-director': '导演扩写 · 省力追番' })[spec.agency] ?? '顺势接戏 · 省心畅读'}`, spec.worldResistance && spec.worldResistance !== 'work-default' && `世界现实阻力：${({ gentle: '轻松顺遂', grounded: '现实因果', harsh: '高压硬核' })[spec.worldResistance]}`, spec.adultLiterary && '成年人直白文学模式：开启', scope.runtimeId === 'agent-tavern' && spec.outputLanguage && `正文语言：${({ follow_card: '跟随原作', 'zh-CN': '简体中文', en: 'English' })[spec.outputLanguage] ?? spec.outputLanguage}`, spec.style && `文风：${spec.style}`,
      spec.paragraphs && `段落：${targetLengthLabel(spec.paragraphs)} 段`,
      ...['required', 'forbidden'].flatMap(key => (spec[key] ?? []).map(text => `${key === 'required' ? '保留' : '避免'}：${text}`))
    ].filter(Boolean).join('\n') : choice.value === ':off' ? '不额外指定写作要求。原作自身的规则和文风仍然保留。'
      : choice.value === ':new' ? '从一段写作要求开始。' : '随默认设置变化。只影响之后生成的正文，不改已有楼层。';
    get('[data-export]').hidden = !entry;
    get('[data-edit]').hidden = !entry && choice.value !== ':new';
    get('[data-edit]').textContent = entry ? '修改副本' : '开始编写';
    get('[data-apply]').hidden = choice.value === ':new';
    get('[data-apply]').disabled = active() === choice.value;
    say(`${current}${zeroLongConflict ? '。提示：完全不碰玩家动作时，强行写长容易变成景物注水；可改用轻快高交互或顺势低承诺延伸。' : ''}`);
  }
  function edit(entry, imported = false) {
    get('[data-routing]').hidden = true;
    const { guide = '', ...extra } = entry?.specification ?? {};
    get('[data-name]').value = entry ? `${entry.name} · ${imported ? '导入' : '副本'}` : '';
    fillText(get('[data-guide]'), guide);
    options.display(extra);
    share.hidden = get('[data-paste]').hidden = true;
    get('[data-editor]').hidden = get('[data-save]').hidden = get('[data-cancel]').hidden = false;
    get('[data-preview]').hidden = get('[data-apply]').hidden = get('[data-edit]').hidden = get('[data-export]').hidden = get('[data-import]').hidden = true;
    choice.disabled = true;
    dialog.scrollTop = 0;
    say(`${imported ? '导入预览' : '编写副本'} · 另存后再应用，不覆盖原预设。`);
  }
  function show(entryId) {
    choice.disabled = false;
    get('[data-editor]').hidden = get('[data-save]').hidden = get('[data-cancel]').hidden = true;
    get('[data-preview]').hidden = get('[data-import]').hidden = false;
    choice.replaceChildren(new Option(following, ':inherit'), new Option(naturalWritingLabel, ':off'),
      ...state.entries.map(entry => new Option(writingLabel(entry), entry.id)), new Option('＋ 新建写作预设', ':new'));
    choice.value = active();
    current = choice.selectedOptions[0].textContent;
    if (active() === ':inherit' && state.preset) current += `（${writingLabel(state.preset)}）`;
    if (entryId) choice.value = entryId;
    field.hidden = false; preview();
    dialog.scrollTop = 0;
  }
  async function perform(action) {
    field.disabled = close.disabled = true;
    try { await action(); }
    catch (error) { say(error instanceof SyntaxError ? 'JSON 格式有误，请检查文件或附加规范。' : error.message, true); }
    finally { field.disabled = close.disabled = false; }
  }
  const read = async () => { state = await api.writingPresets.read(binding); };
  async function refreshLibrary() {
    const library = await api.engineConfig.listWritingPresets();
    if (library) onLibrary(library);
  }
  choice.onchange = preview;
  get('[data-edit]').onclick = () => edit(selected());
  get('[data-toggle-json]').onclick = () => perform(() => {
    options.switchView(); say('编写副本 · 另存后再应用，不覆盖原预设。');
    get(get('[data-json]').hidden ? '[name="targetLength.min"]' : '[data-extra]').scrollIntoView({ block: 'nearest' });
  });
  get('[data-cancel]').onclick = () => show(choice.value);
  function showText(value, readOnly) {
    share.hidden = false; sharedText.value = value; sharedText.readOnly = readOnly;
    share.querySelector('span').textContent = readOnly ? '长按复制写作预设' : '粘贴写作预设 JSON';
    get('[data-preview-text]').hidden = readOnly; sharedText.focus();
  }
  function importText(text) {
    const raw = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (raw?.format === PRESET_FORMAT) return edit(validateWritingPreset(raw), true);
    const { blocks, skipped, omitted, preset } = splitPreset(raw, scope.runtimeId);
    if (preset) throw new Error('请在引擎设置的 ST 预设中导入，以保留完整编排和采样参数。');
    const lw = scope.runtimeId === 'cooperative-rp-runtime';
    if (!blocks.length) throw new Error('没有可用的写作模块。跳过：' + skipped.join('、'));
    const guide = blocks.filter(row => !row.folded).map(row => row.content).join('\n\n');
    edit({ name: raw.name || '社区预设', specification: { guide } }, true);
    const panel = get('[data-routing]');
    panel.hidden = false;
    panel.replaceChildren();
    const folded = blocks.filter(row => row.folded);
    const exclusions = [...skipped];
    for (const { name, macros, scripts } of omitted) {
      if (macros) exclusions.push(`${name} / {{…}} × ${macros}`);
      if (scripts) exclusions.push(`${name} / <%…%> × ${scripts}`);
    }
    const summary = document.createElement('p');
    summary.textContent = (lw ? '已自动提取文风与表达规范供主笔使用；为保护多角色物理隔离与世界硬账，自动跳过全知托管与软记账指令。'
      : folded.length ? '已由 AT 后台自动接管（默认折叠）：' + folded.map(row => row.name).join('、') : '已提取启用的写作规范。')
      + (exclusions.length ? ' 跳过：' + exclusions.join('、') : '');
    panel.append(summary);
    for (const row of folded) {
      const details = document.createElement('details'), title = document.createElement('summary');
      const body = document.createElement('p'), add = document.createElement('button');
      title.textContent = row.name;
      body.textContent = row.content;
      add.type = 'button'; add.textContent = '加入写作要求';
      add.onclick = () => {
        const input = get('[data-guide]');
        input.value = [input.value, row.content].filter(Boolean).join('\n\n');
        add.disabled = true; add.textContent = '已加入';
      };
      details.append(title, body, add); panel.append(details);
    }
  }
  get('[data-paste]').onclick = () => showText('', false);
  get('[data-preview-text]').onclick = () => perform(() => importText(sharedText.value));
  get('[data-import]').onclick = () => file.click();
  file.onchange = () => {
    const source = file.files[0]; file.value = '';
    if (source) void perform(async () => importText(await source.text()));
  };
  get('[data-export]').onclick = () => {
    const entry = selected();
    if (!entry) return;
    const json = JSON.stringify(entry, null, 2);
    if (android && typeof globalThis.RPHAndroidExport?.save !== 'function') return showText(json, true);
    void perform(async () => {
      const res = await saveExportBlob(new Blob([json], { type: 'application/json;charset=utf-8' }), `${entry.id}.writing.json`, 'application/json;charset=utf-8');
      if (res.status === 'saved') say(`已导出写作预设「${entry.name}」。`);
    });
  };
  get('[data-save]').onclick = () => perform(async () => {
    const entry = validateWritingPreset({ format: PRESET_FORMAT, id: `personal-${crypto.randomUUID()}`, name: get('[data-name]').value,
      specification: { guide: readText(get('[data-guide]')), ...options.read() } });
    const saved = await api.writingPresets.save(entry);
    if (saved?.id !== entry.id) throw new Error('没有收到保存回执，请关闭后重新核对。');
    state.entries.push(saved); show(saved.id);
    say(`已另存「${saved.name}」。应用后才会改变本档。`);
    await refreshLibrary();
  });
  get('[data-apply]').onclick = () => perform(async () => {
    const id = choice.value;
    await api.writingPresets.selectSession({ ...binding, ...(id === ':inherit' ? { inherit: true } : { presetId: id === ':off' ? null : id }) });
    await read(); show();
    if (active() !== id) throw new Error('当前选择已变化，请核对本档写作预设。');
    say(`已应用：${current}。下轮正文生效。`);
    await refreshLibrary();
  });
  close.onclick = () => dialog.close();
  dialog.oncancel = event => { if (close.disabled) event.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  registerModalSurface(dialog, {
    variant: 'sheet',
    canClose: () => !close.disabled,
    onBack: () => {
      if (!get('[data-editor]').hidden && !close.disabled) { show(choice.value); return true; }
      return false;
    },
  });
  document.body.append(dialog); dialog.showModal();
  void perform(async () => { await read(); show(); });
}
