import { stStateLeaves } from '../../compatibility/st-compat/state-edit.mjs';

/** Host editor, explicitly distinct from an author's original variable UI. */
export function mountStVariableEditor({ document: doc, target, session, onDiagnostic = () => {} }) {
  const panel = doc.createElement('section'); panel.dataset.stVariableEditor = '';
  const style = doc.createElement('style'); style.textContent = '[data-st-variable-editor]{padding:16px;font:16px/1.5 var(--font-ui,system-ui)}[data-st-variable-editor] form{display:flex;align-items:end;flex-wrap:wrap;gap:8px;margin:16px 0}[data-st-variable-editor] label{display:grid;gap:6px;flex:1;min-width:140px;overflow-wrap:anywhere}[data-st-variable-editor] input{font:inherit;padding:8px;min-width:0;border:1px solid currentColor;border-radius:6px}[data-st-variable-editor] input[type=checkbox]{justify-self:start}[data-st-variable-editor] :focus-visible{outline:2px solid var(--accent,#2b7de9);outline-offset:2px}';
  const heading = doc.createElement('h3'); heading.textContent = '修改当前变量';
  const notice = doc.createElement('p'); notice.setAttribute('role', 'status');
  const list = doc.createElement('div'); panel.append(style, heading, notice, list); target.append(panel);
  let retired = false, busy = false; const rows = [];
  function render() {
    if (retired || busy) return;
    const snapshot = session.readPublicSnapshot(); list.replaceChildren(); rows.length = 0;
    for (const { path, value } of stStateLeaves(snapshot.state)) {
      const form = doc.createElement('form'), label = doc.createElement('label'), input = doc.createElement('input'), save = doc.createElement('button');
      label.textContent = path.join(' / '); input.setAttribute('aria-label', path.join(' / '));
      input.type = typeof value === 'boolean' ? 'checkbox' : typeof value === 'number' ? 'number' : 'text';
      if (typeof value === 'boolean') input.checked = value; else input.value = String(value ?? 'null');
      if (typeof value === 'number') input.step = 'any';
      save.type = 'submit'; save.textContent = '保存变量'; input.disabled = save.disabled = value === null;
      label.append(input); form.append(label, save); list.append(form); rows.push({ input, save, nullable: value === null });
      form.addEventListener('submit', event => {
        event.preventDefault(); if (retired || busy) return;
        const next = typeof value === 'boolean' ? input.checked : typeof value === 'number' ? Number(input.value) : input.value;
        if (typeof value === 'number' && (!input.value.trim() || !Number.isFinite(next))) { notice.textContent = '请输入有效数值'; return; }
        busy = true; for (const row of rows) row.save.disabled = true; notice.textContent = '正在保存变量…';
        let applied = false;
        Promise.resolve().then(() => session.editState({ expectedRevision: snapshot.revision, path, value: next })).then(receipt => {
          if (receipt?.status !== 'applied') throw Object.assign(new Error('变量提交未确认'), { code: 'ST_COMMIT_UNCONFIRMED' });
          applied = true; if (!retired) notice.textContent = '变量已保存，下一轮会读取新值';
        }).catch(error => { onDiagnostic(error); if (!retired) notice.textContent = `${error.code ?? 'ST_STATE_EDIT_FAILED'}：${error.message}`; })
          .finally(() => { busy = false; if (!retired) { if (applied) render(); else for (const row of rows) row.save.disabled = row.nullable; } });
      });
    }
  }
  render(); const unsubscribe = session.subscribeState(() => { if (!busy) render(); });
  return Object.freeze({ element: panel, async unmount() { retired = true; unsubscribe(); panel.remove(); } });
}
