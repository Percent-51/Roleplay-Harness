/** DOM host for the original declarative setup rules. No new setup evaluator. */
export function mountOpeningSetup({ window, root, runtime, setup, card, start, resize = () => {} }) {
  const doc = window.document, fields = new Map(setup.fields.filter(field => field.key).map(field => [field.key, field]));
  const values = runtime.openingSetupDefaults(setup), controls = new Map();
  let busy = false, templateDocument, observer;
  const panel = doc.createElement('section'); panel.className = 'dsh-opening-setup';
  for (const [name, value] of Object.entries(setup.style ?? {})) panel.style.setProperty(name, value);
  Object.assign(panel.style, { font: '16px/1.6 var(--dsh-opening-font,system-ui)', padding: '16px', boxSizing: 'border-box', width: '100%',
    color: 'var(--dsh-opening-text,CanvasText)', background: 'var(--dsh-opening-bg,Canvas)' });
  if (setup.theme?.accent) panel.style.setProperty('--fork-accent', setup.theme.accent);
  const frameStyle = root.getAttribute('style');
  // Keep the original greeting frame laid out and running behind the form.
  root.style.cssText += ';position:absolute;width:100%;opacity:0;pointer-events:none;';
  root.setAttribute('aria-hidden', 'true'); root.before(panel);
  const error = doc.createElement('p'); error.setAttribute('role', 'alert'); error.hidden = true;
  const startButton = doc.createElement('button'); startButton.type = 'button'; startButton.textContent = '开始';
  startButton.style.cssText = 'min-height:44px;padding:8px 20px;font:inherit';
  async function begin() {
    if (busy) return;
    busy = true; error.hidden = true; refresh();
    try { await start(runtime.openingSetupSubmission(setup, values)); }
    catch (failure) { busy = false; error.hidden = false; error.textContent = String(failure.message || failure).replace(/^开局设置：/, ''); refresh(); }
  }
  startButton.addEventListener('click', begin);
  function element(tag, text, parent, owner = doc) {
    const node = owner.createElement(tag); if (text != null) node.textContent = text; parent?.append(node); return node;
  }
  function fieldControl(field, owner = doc) {
    const box = owner.createElement('div'); box.className = 'dsh-opening-control'; box.style.cssText = 'margin-block:12px;overflow-wrap:anywhere';
    let control, budgetText, options;
    const label = element('label', field.label, box, owner); label.style.display = 'block';
    function change(next) { values[field.key] = next; busy = false; error.hidden = true; refresh(); }
    if (field.type === 'note') {
      label.remove();
      const parent = field.fold ? element('details', null, box, owner) : box;
      if (field.fold) element('summary', field.fold, parent, owner);
      element('p', field.text, parent, owner);
    } else if (field.type === 'group') {
      label.remove(); element('h3', field.label, box, owner);
      budgetText = element('p', '', box, owner); budgetText.setAttribute('role', 'status');
    } else if (field.type === 'name' || field.type === 'text') {
      control = owner.createElement(field.multiline ? 'textarea' : 'input');
      if (control.tagName === 'INPUT') control.type = 'text'; else control.rows = Number(field.multiline) || 3;
      control.maxLength = field.maxLength || (field.type === 'name' ? 40 : 200);
      control.placeholder = field.placeholder || (field.type === 'name' ? '你' : '未填写');
      control.value = values[field.key] || ''; label.append(control);
      control.addEventListener('input', () => change(control.value));
    } else if (field.type === 'toggle') {
      control = owner.createElement('input'); control.type = 'checkbox'; label.prepend(control);
      control.addEventListener('change', () => change(control.checked));
    } else if (field.type === 'slider') {
      control = owner.createElement('input'); control.type = 'range';
      control.min = field.min; control.max = field.max; control.step = field.step || 1;
      label.append(control); budgetText = element('output', '', label, owner);
      control.addEventListener('input', () => {
        const budget = runtime.openingSetupBudgets(setup, values, runtime.openingSetupVisible(setup, values)).get(field.key);
        const current = Number(values[field.key]) || field.min;
        const max = budget ? Math.min(field.max, current + Math.max(0, budget.left)) : field.max;
        change(Math.min(Number(control.value), max));
      });
    } else if (field.type === 'choice' || field.type === 'multi') {
      label.remove(); const group = element('fieldset', null, box, owner); element('legend', field.label, group, owner);
      group.style.cssText = 'border:0;padding:0;margin:0'; options = [];
      for (const option of runtime.openingSetupOptions(field)) {
        const optionLabel = element('label', null, group, owner); optionLabel.style.cssText = 'display:block;min-height:44px;cursor:pointer';
        const input = owner.createElement('input'); input.type = field.type === 'multi' ? 'checkbox' : 'radio';
        input.name = `setup-${field.key}`; optionLabel.append(input);
        const image = runtime.openingSetupImage(option.image, card);
        if (image) { const img = element('img', null, optionLabel, owner); img.src = image; img.alt = ''; img.loading = 'lazy'; img.style.maxWidth = '100%'; }
        element('span', option.label, optionLabel, owner);
        if (option.desc) element('p', option.desc, optionLabel, owner);
        input.addEventListener('change', () => change(field.type === 'choice' ? option.value : runtime.openingSetupOptions(field)
          .filter(item => item.value === option.value ? input.checked : (values[field.key] || []).includes(item.value)).map(item => item.value)));
        options.push({ option, input });
      }
    } else throw new Error(`DSHT_OPENING_SETUP_FIELD_UNSUPPORTED:${field.type}`);
    if (control) control.style.cssText = 'max-width:100%;box-sizing:border-box;font:inherit;min-height:32px';
    if (field.help) element('p', field.help, box, owner);
    const entry = { box, field, control, budgetText, options }; controls.set(field.key || field, entry); return box;
  }
  function refresh() {
    const shown = runtime.openingSetupVisible(setup, values), budgets = runtime.openingSetupBudgets(setup, values, shown);
    for (const [key, entry] of controls) {
      const { field, control, budgetText, options } = entry;
      entry.box.hidden = !shown.has(key);
      if (control) {
        control.disabled = busy;
        if (field.type === 'toggle') control.checked = Boolean(values[key]);
        else if (field.type === 'slider') control.value = Number(values[key]) || field.min;
        // Text inputs keep their caret while editing.
        else if (control.value !== String(values[key] || '')) control.value = values[key] || '';
      }
      if (options) for (const { option, input } of options) {
        input.disabled = busy;
        input.checked = field.type === 'multi' ? (values[key] || []).includes(option.value) : values[key] === option.value;
      }
      if (budgetText) { const budget = budgets.get(key);
        budgetText.textContent = field.type === 'slider' ? String(Number(values[key]) || field.min) : budget ? `剩余 ${budget.left} 点` : '';
        budgetText.toggleAttribute('data-over', Boolean(budget && budget.left < 0)); }
    }
    startButton.disabled = busy; startButton.textContent = busy ? '正在开局…' : '开始';
    if (templateDocument) {
      for (const node of templateDocument.querySelectorAll('dsh-value[key]')) {
        const key = node.getAttribute('key');
        node.textContent = (shown.has(key) ? runtime.openingTemplateValueText(fields.get(key), values[key], node.getAttribute('part')) : '') || node.getAttribute('fallback') || '';
      }
      for (const node of templateDocument.querySelectorAll('dsh-field[key]')) {
        const hidden = !shown.has(node.getAttribute('key')), scope = node.closest('[data-dsh-when]') || node;
        node.hidden = hidden; scope.hidden = hidden;
      }
      for (const button of templateDocument.querySelectorAll('dsh-start')) button.setAttribute('aria-disabled', String(busy));
      const height = Math.max(120, Math.ceil(templateDocument.documentElement.scrollHeight));
      template.style.height = `${height}px`;
    }
    resize();
  }
  let template;
  if (setup.template) {
    template = element('iframe', null, panel); template.title = setup.title || '开局设置';
    template.setAttribute('sandbox', 'allow-same-origin'); template.referrerPolicy = 'no-referrer';
    template.style.cssText = 'display:block;width:100%;height:480px;border:0';
    template.addEventListener('load', () => {
      templateDocument = template.contentDocument;
      if (!templateDocument?.body) return;
      runtime.adoptOpeningTemplateStyles(templateDocument, panel, doc);
      for (const slot of templateDocument.querySelectorAll('dsh-field[key]')) {
        const field = fields.get(slot.getAttribute('key'));
        if (field) slot.replaceChildren(fieldControl(field, templateDocument));
      }
      const starts = [...templateDocument.querySelectorAll('dsh-start')]; startButton.hidden = Boolean(starts.length);
      for (const button of starts) {
        button.setAttribute('role', 'button'); button.tabIndex = 0; button.addEventListener('click', begin);
        button.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); begin(); } });
      }
      if (window.ResizeObserver) { observer?.disconnect(); observer = new window.ResizeObserver(refresh); observer.observe(templateDocument.body); }
      refresh();
    });
    template.srcdoc = setup.template;
  } else {
    if (setup.title) element('h2', setup.title, panel);
    if (setup.intro) element('p', setup.intro, panel);
    const image = runtime.openingSetupImage(setup.theme?.image, card);
    if (image) { const img = element('img', null, panel); img.src = image; img.alt = ''; img.style.maxWidth = '100%'; }
    for (const field of setup.fields) panel.append(fieldControl(field));
  }
  panel.append(startButton, error); refresh();
  return { values, begin, refresh, panel, dispose() {
    observer?.disconnect(); panel.remove(); root.removeAttribute('aria-hidden');
    if (frameStyle === null) root.removeAttribute('style'); else root.setAttribute('style', frameStyle);
  } };
}
