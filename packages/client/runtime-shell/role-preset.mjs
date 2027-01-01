import { roleModelSlots } from './model-slot-inheritance.mjs';
import { modelKey, selectionOf } from './role-model-client.mjs';
import { registerModalSurface } from './modal-surface.mjs';
import { saveExportBlob } from './file-export.mjs';

const format = 'rph-role-preset/v1';
const slotsFor = scene => roleModelSlots.filter(slot => slot.scene === scene);

export function exportRolePreset(scene, overrides) {
  const aliases = new Map();
  const roles = slotsFor(scene).map(({ id }) => {
    const selection = overrides[id];
    if (!selection) return { id, follow: true };
    const key = JSON.stringify([selection.provider, selection.model]);
    if (!aliases.has(key)) aliases.set(key, `M${aliases.size + 1}`);
    return { id, model: aliases.get(key) };
  });
  if (!roles.length) throw new Error('当前引擎没有可导出的独立岗位。');
  return { format, roles };
}

export function readRolePreset(scene, text) {
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new Error('岗位方案不是有效的 JSON 文件。'); }
  if (data?.format !== format || Object.keys(data).length !== 2 || !Array.isArray(data.roles) || !data.roles.length)
    throw new Error(`请选择 ${format} 格式的岗位方案。`);
  const slots = slotsFor(scene), seen = new Set();
  return data.roles.map(row => {
    const slot = slots.find(item => item.id === row?.id);
    if (!slot) throw new Error('方案含当前引擎不支持的岗位，请核对引擎和版本。');
    if (seen.has(slot.id)) throw new Error(`方案重复指定了${slot.label}。`);
    seen.add(slot.id);
    if (Object.keys(row).length !== 2 || !(row.follow === true || typeof row.model === 'string' && /^M[1-9]\d*$/.test(row.model)))
      throw new Error(`${slot.label}只能选择跟随或指定模型别名。`);
    return { id: slot.id, label: slot.label, alias: row.model };
  });
}

export function rolePresetControls(scene, mobile = false) {
  if (!slotsFor(scene).length) return '';
  const style = mobile ? 'm-pill-btn' : 'btn-secondary';
  return `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
    <button type="button" class="${style}" data-action="export-role-preset" data-scene="${scene}">导出岗位方案</button>
    <button type="button" class="${style}" data-action="import-role-preset" data-scene="${scene}">导入岗位方案</button>
    <span style="font-size:13px;color:var(--text-secondary)">仅分享本引擎的分工，导入时再选本机模型。</span>
  </div>`;
}

function presetDialog(title) {
  const dialog = document.createElement('dialog');
  dialog.id = 'role-preset';
  dialog.setAttribute('aria-labelledby', 'role-preset-title');
  dialog.innerHTML = `<style>
    #role-preset{box-sizing:border-box;width:min(540px,94vw);max-width:94vw;max-height:90dvh;margin:auto;padding:clamp(16px,3vw,24px);font:15px/1.55 var(--font-ui,system-ui)}
    #role-preset[open]{display:flex;flex-direction:column;gap:14px}#role-preset [hidden]{display:none}
    #role-preset h2{font-size:19px;margin:0}#role-preset section{min-height:0;overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere}#role-preset label{display:grid;gap:6px;margin-top:14px}
    #role-preset small{display:block;font-size:13px;color:var(--text-secondary)}#role-preset footer{display:flex;justify-content:flex-end;gap:10px}
    #role-preset :is(select,button,textarea){box-sizing:border-box;min-width:0;min-height:42px;border:1px solid var(--border-strong,#939aa5);color:inherit;background:var(--bg-surface,transparent);border-radius:10px;padding:7px 12px;font:inherit}
    #role-preset :is(select,textarea){width:100%;font-size:16px}#role-preset textarea{user-select:text}
    #role-preset button{cursor:pointer}#role-preset [data-apply]{background:var(--accent,#285b94);color:var(--accent-fg,white);border-color:transparent}#role-preset :disabled{opacity:.5;cursor:default}
  </style><h2 id="role-preset-title"></h2><section></section><div role="status" aria-live="polite"></div>
    <footer><button data-close>取消</button><button data-apply disabled>应用方案</button></footer>`;
  dialog.querySelector('h2').textContent = title;
  const close = dialog.querySelector('[data-close]'), apply = dialog.querySelector('[data-apply]');
  close.onclick = () => dialog.close();
  dialog.oncancel = event => { if (close.disabled) event.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  dialog.onkeydown = event => event.stopPropagation();
  registerModalSurface(dialog, { variant: 'sheet', canClose: () => !close.disabled });
  document.body.append(dialog);
  return { dialog, close, apply, body: dialog.querySelector('section'), status: dialog.querySelector('[role=status]') };
}

function previewRoles(roles, current, { editor, choices, refresh, notify }) {
  const { dialog, body, close, apply, status } = presetDialog('核对岗位方案');
  body.textContent = '应用后，本机此引擎的所有存档从下轮起都使用新分配。只改下列岗位，同一别名共用一个模型。';
  const groups = new Map(), selectors = new Map(), models = choices();
  for (const row of roles) {
    if (!groups.has(row.alias)) groups.set(row.alias, []);
    groups.get(row.alias).push(row);
  }
  function update() {
    const left = [...selectors.values()].filter(select => !select.value).length;
    apply.disabled = Boolean(left);
    status.textContent = !left ? `将应用到 ${roles.length} 个岗位，尚未保存。` : !models.length
      ? '本机没有可用模型，请先到设置中配置。' : `还需选择 ${left} 个本机模型。`;
  }
  for (const [alias, members] of groups) {
    const label = document.createElement('label'), heading = document.createElement('strong');
    heading.textContent = `${alias || '恢复跟随'} · ${members.map(r => r.label).join('、')}`;
    label.append(heading);
    for (const { id, label: name } of members) {
      const before = current[id], line = document.createElement('small');
      line.textContent = `${name}当前：${before ? `${before.model} · ${before.provider}` : '跟随'}`;
      label.append(line);
    }
    if (alias) {
      const select = document.createElement('select');
      select.dataset.alias = alias;
      select.add(new Option('选择本机模型', ''));
      for (const choice of models) {
        const { provider, model } = selectionOf(choice.key);
        const from = choice.providerName && choice.providerName !== provider ? `${choice.providerName} (${provider})` : provider;
        select.add(new Option(`${model} · ${from}`, choice.key));
      }
      select.onchange = update;
      selectors.set(alias, select); label.append(select);
    }
    body.append(label);
  }
  update();
  let needsRefresh = false;
  dialog.addEventListener('close', () => { if (needsRefresh) refresh(); });
  apply.onclick = async () => {
    const changes = roles.map(({ id, alias }) => [id, alias ? selectors.get(alias).value : '']);
    const available = choices();
    if (changes.some(([, key]) => key && available.filter(row => row.key === key).length !== 1)) {
      status.textContent = '本机模型目录已变化，请取消并重新导入。'; return;
    }
    close.disabled = apply.disabled = true;
    for (const select of selectors.values()) select.disabled = true;
    status.textContent = '保存中…';
    needsRefresh = true;
    try {
      await editor.applyPreset(changes, current);
      dialog.close(); notify('岗位方案已应用，下轮生效。');
    } catch (error) {
      status.textContent = error.message;
      close.disabled = false;
    }
  };
  dialog.showModal();
}

export function useRolePreset(action, scene, options) {
  const { editor, download, notify } = options;
  if (document.getElementById('role-preset')) return;
  if (action === 'export-role-preset') {
    void editor.read().then(async current => {
      const data = exportRolePreset(scene, current);
      if (globalThis.RPHAndroidShell && typeof globalThis.RPHAndroidExport?.save === 'function') {
        const res = await saveExportBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' }), `${scene}.roles.json`, 'application/json;charset=utf-8');
        if (res.status === 'saved') notify('已导出岗位方案 JSON。');
        return;
      }
      if (!globalThis.RPHAndroidShell) return download(`${scene}.roles.json`, data);
      // Fallback when native export bridge is not present: select and share JSON as text.
      const { dialog, body, close, apply, status } = presetDialog('导出岗位方案');
      const text = document.createElement('textarea');
      text.readOnly = true; text.rows = 8; text.value = JSON.stringify(data, null, 2); body.append(text);
      apply.hidden = true; close.textContent = '关闭'; status.textContent = '长按复制。手机上可直接粘贴导入，电脑上请存为 .json 文件。';
      dialog.showModal(); text.select();
    }).catch(error => notify(error.message));
    return;
  }
  const picker = document.createElement('input');
  picker.type = 'file'; picker.accept = '.json,application/json';
  let paste;
  const preview = async text => {
    const roles = readRolePreset(scene, text);
    const current = await editor.read();
    if (paste) {
      if (!paste.dialog.open) return;
      paste.dialog.close(); paste.dialog.remove();
    }
    previewRoles(roles, current, options);
  };
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    try {
      if (file.size > 65536) throw new Error('岗位方案超过 64 KB，请核对文件。');
      await preview(await file.text());
    } catch (error) { if (paste) paste.status.textContent = error.message; else notify(error.message); }
  };
  if (!globalThis.RPHAndroidShell) return picker.click();
  paste = presetDialog('导入岗位方案');
  const text = document.createElement('textarea'), choose = document.createElement('button');
  text.rows = 6; text.maxLength = 65536; text.placeholder = '在这里粘贴岗位方案 JSON';
  choose.textContent = '选择 JSON 文件'; choose.onclick = () => picker.click();
  paste.body.append(text, choose);
  paste.apply.textContent = '预览';
  text.oninput = () => { paste.apply.disabled = !text.value.trim(); };
  paste.apply.onclick = async () => {
    try { await preview(text.value); } catch (error) { paste.status.textContent = error.message; }
  };
  paste.dialog.showModal();
}
