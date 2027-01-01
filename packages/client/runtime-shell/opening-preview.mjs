import { registerModalSurface } from './modal-surface.mjs';

// Only the host receipt supplies these values. The editable composer is never parsed as state.
export async function reviewOpening(doc, proposal, signal) {
  const dialog = createDialog(doc);
  renderOpening(doc, dialog, proposal);
  return (await present(doc, dialog, signal)) === 'adopt';
}

function createDialog(doc) {
  const dialog = doc.createElement('dialog');
  dialog.id = 'at-opening-preview';
  dialog.setAttribute('aria-labelledby', 'at-opening-title');
  dialog.innerHTML = `<style>
    #at-opening-preview {box-sizing:border-box;width:min(630px,94vw);max-height:90dvh;margin:auto;padding:clamp(16px,3vw,26px);font:15px/1.55 var(--font-ui,system-ui);overflow-wrap:anywhere}
    #at-opening-preview[open] {display:flex;flex-direction:column;gap:12px}
    #at-opening-preview :is(h2,p) {margin:0} #at-opening-preview h2 {font-size:19px}
    #at-opening-preview section {overflow:auto;min-height:80px;overscroll-behavior:contain}
    #at-opening-preview details {padding:8px 0;border-top:1px solid var(--border-subtle,#aaa6)}
    #at-opening-preview summary {cursor:pointer;font-size:14px}
    #at-opening-preview pre {white-space:pre-wrap;overflow-wrap:anywhere;padding:8px 10px;border-radius:8px;font:13px/1.5 var(--font-mono,monospace)}
    #at-opening-preview form {display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end}
    #at-opening-preview button {min-height:42px;font:inherit;color:inherit;border:1px solid var(--border-subtle,#aaa);border-radius:10px;padding:7px 12px;background:var(--bg-surface,transparent);cursor:pointer}
    #at-opening-preview button[value=adopt] {background:var(--accent,#2968ba);color:var(--accent-fg,white);border-color:transparent}
  </style>
  <h2 id="at-opening-title">把表单结果写入这个开局？</h2><p></p>
  <section aria-label="开局变量"></section>
  <p>写入后立即保存，不会自动发送。之后修改输入框里的文字不会更改已保存的属性。</p>
  <form method="dialog"><button value="draft" autofocus>只填草稿</button><button value="adopt">写入开局并填草稿</button></form>`;
  return dialog;
}

function renderOpening(doc, dialog, proposal) {
  const { fields, guards, summary } = proposal;
  const changed = fields.filter(field => field.changed).length;
  dialog.querySelector('p').textContent = `${summary} · 共 ${fields.length} 项，${changed} 项有变化`;
  const list = dialog.querySelector('section');
  const conditions = doc.createElement('p');
  conditions.textContent = '已核对：' + guards.map(g => `${g.path} = ${JSON.stringify(g.expected)}`).join('、');
  list.append(conditions);
  for (const { path, before, value, changed } of fields) {
    const row = doc.createElement('details'), title = doc.createElement('summary'), content = doc.createElement('pre');
    const display = JSON.stringify(value);
    title.textContent = `${path} · ${changed ? display.length > 64 ? display.slice(0, 64) + '…' : display : '不变'}`;
    content.textContent = changed ? `原值：${JSON.stringify(before)}\n新值：${display}` : display;
    row.append(title, content); list.append(row);
  }
}

export function reviewInventory(doc, proposal, signal) {
  const dialog = createDialog(doc);
  dialog.dataset.inventoryPreview = '';
  dialog.querySelector('h2').textContent = proposal.title;
  dialog.querySelector('p').textContent = '这次换装会移动以下物品：';
  const list = dialog.querySelector('section');
  list.setAttribute('aria-label', '物品去向');
  for (const text of proposal.changes) {
    const row = doc.createElement('p'); row.textContent = text; list.append(row);
  }
  dialog.querySelector('section + p').textContent = '保存到当前楼，不发送消息，也不消耗模型额度。';
  dialog.querySelector('[value=adopt]').textContent = '保存换装';
  const cancel = doc.createElement('button'); cancel.value = 'cancel'; cancel.textContent = '取消';
  dialog.querySelector('form').prepend(cancel);
  return present(doc, dialog, signal);
}

function present(doc, dialog, signal) {
  return new Promise(resolve => {
    const abort = () => dialog.close('cancel');
    dialog.addEventListener('close', () => {
      signal?.removeEventListener('abort', abort);
      dialog.remove(); resolve(dialog.returnValue);
    }, { once: true });
    registerModalSurface(dialog, { doc, variant: 'confirm' });
    doc.body.append(dialog); dialog.showModal();
    signal?.addEventListener('abort', abort, { once: true });
  });
}
