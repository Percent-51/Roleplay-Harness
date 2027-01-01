export const ST_DOM_SELECTORS = Object.freeze(['#send_textarea', '#send_but', '.mes_text', '.mes', '.mes_block']);

export function compileStDomAliasDeclaration(declaration) {
  if (declaration === undefined) return Object.freeze([]);
  if (!declaration || Object.keys(declaration).some(key => key !== 'selectors') || !Array.isArray(declaration.selectors) ||
    declaration.selectors.some(selector => !ST_DOM_SELECTORS.includes(selector)) || new Set(declaration.selectors).size !== declaration.selectors.length)
    throw Object.assign(new Error('ST DOM 别名声明须列出受支持且不重复的 selectors'), { code: 'ST_API_DOM_DECLARATION' });
  return Object.freeze([...declaration.selectors]);
}

/** Serialized into the existing independent bridge. No shell Window or DOM is passed. */
export function installStDomAliases({ selectors, document: doc, input, button, readMessages, send, report }) {
  const names = ['#send_textarea', '#send_but', '.mes_text', '.mes', '.mes_block'];
  const unsupported = selector => { throw Object.assign(new Error(`该选择器未支持：${selector}`), { code: 'ST_API_DOM_SELECTOR_UNSUPPORTED' }); };
  const readonly = () => { throw Object.assign(new Error('消息别名只读，不能修改消息'), { code: 'ST_API_DOM_READONLY' }); };
  const check = selector => { if (!selectors.includes(selector)) unsupported(selector); };
  const submitted = () => { const task = send(); void task.catch(report); return task; };
  const inputNode = Object.freeze({ id: 'send_textarea', tagName: 'TEXTAREA', nodeType: 1, ownerDocument: doc,
    get value() { check('#send_textarea'); return input.value; }, set value(value) { check('#send_textarea'); input.value = String(value ?? ''); },
    dispatchEvent(event) { check('#send_textarea'); return input.dispatchEvent(event); },
    focus() { check('#send_textarea'); input.focus(); }, blur() { check('#send_textarea'); input.blur(); } });
  const sendNode = Object.freeze({ id: 'send_but', tagName: 'BUTTON', nodeType: 1, ownerDocument: doc,
    get disabled() { check('#send_but'); return button.disabled; }, click() { check('#send_but'); return submitted(); },
    dispatchEvent(event) { check('#send_but'); if (event.type !== 'click') unsupported(`事件 ${event.type}`); submitted(); return true; } });
  let query;
  const messageNode = (selector, id) => {
    check(selector);
    const row = () => {
      check(selector); const value = readMessages(selector).find(row => row.message_id === id);
      if (!value) throw Object.assign(new Error('当前会话没有该楼层'), { code: 'ST_API_MESSAGE_ID' });
      return value;
    };
    const node = {
      nodeType: 1, tagName: 'DIV', className: selector.slice(1), ownerDocument: doc,
      get textContent() { return row().message; }, get innerText() { return row().message; },
      getAttribute(name) { const value = row(); if (name === 'mesid') return String(id); if (name === 'is_user') return String(value.role === 'user');
        if (name === 'class') return selector.slice(1); unsupported(`属性 ${name}`); },
      querySelector(name) { return this.querySelectorAll(name)[0] ?? null; },
      querySelectorAll(name) {
        if (!['.mes', '.mes_block', '.mes_text'].includes(name)) unsupported(name); check(name);
        const order = ['.mes', '.mes_block', '.mes_text'];
        return Object.freeze(order.indexOf(name) > order.indexOf(selector) ? [messageNode(name, id)] : []);
      },
      closest(name) { if (!['.mes', '.mes_block', '.mes_text'].includes(name)) unsupported(name); check(name);
        return ['.mes', '.mes_block', '.mes_text'].indexOf(name) <= ['.mes', '.mes_block', '.mes_text'].indexOf(selector) ? messageNode(name, id) : null; },
      setAttribute: readonly, removeAttribute: readonly, append: readonly, appendChild: readonly, remove: readonly,
      replaceChildren: readonly, insertAdjacentHTML: readonly,
    };
    return new Proxy(node, { set: readonly, defineProperty: readonly, deleteProperty: readonly,
      get(target, key, receiver) { if (key === 'innerHTML' || key === 'outerHTML' || key === 'style' || key === 'classList') unsupported(`属性 ${String(key)}`);
        return Reflect.get(target, key, receiver); } });
  };
  query = selector => {
    const parts = String(selector).split(',').map(value => value.trim());
    for (const part of parts) if (!names.includes(part)) unsupported(part); else check(part);
    return Object.freeze(parts.flatMap(part => part === '#send_textarea' ? [inputNode] : part === '#send_but' ? [sendNode]
      : readMessages(part).map(row => messageNode(part, row.message_id))));
  };
  const wrap = nodes => {
    const result = { length: nodes.length, ...Object.fromEntries(nodes.map((node, i) => [i, node])),
      get(index) { return index === undefined ? [...nodes] : nodes[index < 0 ? nodes.length + index : index]; },
      eq(index) { const node = this.get(index); return wrap(node ? [node] : []); }, first() { return this.eq(0); }, last() { return this.eq(-1); },
      val(value) { if (nodes.some(node => node !== inputNode)) unsupported('val'); if (arguments.length === 0) return nodes[0]?.value;
        for (const node of nodes) node.value = value; return result; },
      text(value) { if (arguments.length) readonly(); return nodes.map(node => node.textContent ?? '').join(''); },
      attr(name, value) { if (arguments.length > 1) readonly(); return nodes[0]?.getAttribute(name); },
      prop(name, value) { if (arguments.length > 1) readonly(); return nodes[0]?.[name]; },
      trigger(event) { if (event === 'click') { for (const node of nodes) { if (node !== sendNode) unsupported('click'); node.click(); } }
        else if (event === 'input') for (const node of nodes) { if (node !== inputNode) unsupported('input'); node.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true })); }
        else unsupported(`事件 ${event}`); return result; },
      click() { return this.trigger('click'); }, focus() { for (const node of nodes) { if (node !== inputNode) unsupported('focus'); node.focus(); } return result; },
      each(callback) { nodes.forEach((node, i) => callback.call(node, i, node)); return result; },
      find(selector) { return wrap(nodes.flatMap(node => [...node.querySelectorAll(selector)])); },
      closest(selector) { return wrap([...new Set(nodes.map(node => node.closest(selector)).filter(Boolean))]); },
      html: readonly, append: readonly, remove: readonly, empty: readonly,
      [Symbol.iterator]: () => nodes[Symbol.iterator](),
    };
    return Object.freeze(result);
  };
  const install = (target, strict) => {
    const one = target.querySelector.bind(target), all = target.querySelectorAll.bind(target), byId = target.getElementById.bind(target);
    const alias = selector => String(selector).split(',').some(part => names.includes(part.trim()));
    Object.defineProperties(target, {
      querySelector: { configurable: true, value(selector) { if (alias(selector)) return query(selector)[0] ?? null;
        const node = one(selector); if (!node && strict) unsupported(selector); return node; } },
      querySelectorAll: { configurable: true, value(selector) { if (alias(selector)) return query(selector);
        const nodes = all(selector); if (!nodes.length && strict) unsupported(selector); return nodes; } },
      getElementById: { configurable: true, value(id) { if (names.includes('#' + id)) return query('#' + id)[0] ?? null;
        const node = byId(id); if (!node && strict) unsupported('#' + id); return node; } },
    });
  };
  install(doc, true);
  return Object.freeze({ query: selector => wrap(query(selector)), installCard: cardDocument => install(cardDocument, false) });
}
