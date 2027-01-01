const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function mountYunyangSelectionUi({ window, root, controller }) {
  const question = (row, index, state) => `<fieldset><legend>${esc(row.title)}</legend>${row.options.map((option, optionIndex) => `<label><input type="radio" name="${esc(row.id)}" data-question-index="${index}" value="${optionIndex}" ${state.answers[index] === optionIndex ? 'checked' : ''} ${state.busy || state.confirmation ? 'disabled' : ''}>${esc(option)}</label>`).join('')}</fieldset>`;
  function paint() {
    const state = controller.getSnapshot();
    const pages = state.form?.pages;
    const form = state.form ? Array.isArray(pages) && pages.length && pages.every(row => Array.isArray(row) && row.every(item => typeof item === 'string'))
      ? pages.map(([title, hint], pageIndex) => `<section><h3>${esc(title)}</h3><p>${esc(hint)}</p>${state.form.questions.flatMap((row, index) => row.page === pageIndex + 1 ? [question(row, index, state)] : []).join('')}</section>`).join('')
      : state.form.questions.map((row, index) => question(row, index, state)).join('') : '<button data-selection-read>读取原问卷</button>';
    root.innerHTML = `<h2>原开局问卷</h2>${form}<button data-selection-preview ${!state.form || state.busy || state.confirmation ? 'disabled' : ''}>查看原三候选</button>${(state.preview?.candidates ?? []).map(row => `<section><h3>${esc(row.name ?? row.id)}</h3><p>${esc(row.id)}</p><button data-selection-confirm="${esc(row.id)}" ${row.id !== 'C11' || state.busy || state.confirmation ? 'disabled' : ''}>${row.id === 'C11' ? '确认本批C11' : '本批开场未准'}</button></section>`).join('')}${state.unknown ? `<button data-selection-recover ${!controller.canRecover() || state.busy ? 'disabled' : ''}>只读核对原创建确认</button>` : ''}${state.confirmed ? `<section><h3>原档已确认</h3><p>进入这份原档后，由你明确发送自然首幕。</p><label>原开场输入<textarea readonly data-selection-opening>${esc(state.confirmed.openingInput)}</textarea></label></section>` : ''}<p role="status">${esc(state.error?.message ?? (state.unknown ? controller.canRecover() ? '创建回执未知，保原答案，不再创建。' : '原创建确认只读查询尚未接入' : ''))}</p>`;
  }
  function click(event) { const node = event.target.closest('button'); if (!node || node.disabled) return;
    if (node.hasAttribute('data-selection-read')) void controller.read();
    if (node.hasAttribute('data-selection-preview')) void controller.preview();
    if (node.dataset.selectionConfirm) void controller.confirm(node.dataset.selectionConfirm);
    if (node.hasAttribute('data-selection-recover')) void controller.recover(); }
  function change(event) { if (event.target.dataset.questionIndex) controller.setAnswer(Number(event.target.dataset.questionIndex), Number(event.target.value)); }
  root.addEventListener('click', click); root.addEventListener('change', change); const release = controller.subscribe(paint); paint();
  return { dispose() { release(); root.removeEventListener('click', click); root.removeEventListener('change', change); } };
}
