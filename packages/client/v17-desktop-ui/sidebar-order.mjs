const key = 'rph:desktop-nav-order';

export function installSidebarOrder(root) {
  const list = root.querySelector?.('.app-sidebar .nav-list');
  const win = list?.ownerDocument.defaultView;
  if (!win?.matchMedia) return;
  const desktop = win.matchMedia('(min-width: 768px)');
  const groups = () => [...list.children].filter(node => node.dataset.navGroup && node.dataset.navGroup !== 'more');
  const original = groups();
  const byId = new Map(original.map(node => [node.dataset.navGroup, node]));
  const fixed = list.querySelector('[data-nav-group="more"]');
  let saved = original;
  try {
    const ids = JSON.parse(win.localStorage.getItem(key));
    if (Array.isArray(ids)) saved = [...new Set([...ids.map(id => byId.get(id)).filter(Boolean), ...original])];
  } catch { /* Local preferences may be unavailable in this context. */ }

  function arrange(nodes) {
    for (const group of nodes) list.insertBefore(group, fixed);
  }
  function save() {
    saved = groups();
    try { win.localStorage.setItem(key, JSON.stringify(saved.map(node => node.dataset.navGroup))); }
    catch { /* Keep the order for this session. */ }
  }
  const buttons = new Map(original.map(group => {
    const button = group.querySelector(':scope > .nav-btn');
    return [button, button.title];
  }));
  let drag;
  let suppressClick = false;
  function updateMode() {
    cancel();
    arrange(desktop.matches ? saved : original);
    for (const [button, title] of buttons) {
      button.title = desktop.matches ? title + ' · 长按拖动排序，Alt + ↑ / ↓ 移动，Alt + Home 还原' : title;
    }
  }
  function start(event) {
    suppressClick = false;
    const button = event.target.closest?.('.nav-btn');
    if (!desktop.matches || !buttons.has(button) || event.button !== 0 || event.isPrimary === false || drag) return;
    const group = button.parentElement;
    drag = { group, pointer: event.pointerId, x: event.clientX, y: event.clientY, active: false };
    drag.timer = win.setTimeout(() => {
      drag.active = true;
      group.classList.add('is-reordering');
      suppressClick = true;
    }, 320);
  }
  function move(event) {
    if (!drag || drag.pointer !== event.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 7) cancel();
      return;
    }
    event.preventDefault();
    const box = list.getBoundingClientRect();
    if (event.clientY < box.top + 18) list.scrollTop -= 14;
    if (event.clientY > box.bottom - 18) list.scrollTop += 14;
    const before = groups().find(group => {
      if (group === drag.group) return false;
      const rect = group.getBoundingClientRect();
      return event.clientY < rect.top + rect.height / 2;
    }) || fixed;
    if (drag.group.nextElementSibling !== before) list.insertBefore(drag.group, before);
  }
  function finish(event) {
    if (!drag || drag.pointer !== event.pointerId) return;
    if (drag.active) save();
    cancel();
  }
  function cancel() {
    if (!drag) return;
    win.clearTimeout(drag.timer);
    drag.group.classList.remove('is-reordering');
    if (drag.active) arrange(saved);
    drag = null;
  }
  function click(event) {
    if (!suppressClick || !event.detail) return;
    suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function keydown(event) {
    if (event.key === 'Escape' && drag) return cancel();
    if (!desktop.matches || !event.altKey || drag || !buttons.has(event.target)) return;
    const nodes = groups();
    const i = nodes.indexOf(event.target.parentElement);
    const delta = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (!delta && event.key !== 'Home') return;
    event.preventDefault();
    if (delta && !nodes[i + delta]) return;
    if (delta) [nodes[i], nodes[i + delta]] = [nodes[i + delta], nodes[i]];
    arrange(delta ? nodes : original);
    save();
    event.target.focus();
  }
  updateMode();
  const listeners = [[desktop,'change',updateMode], [list,'pointerdown',start], [list,'click',click],
    [win,'pointermove',move], [win,'pointerup',finish], [win,'pointercancel',cancel],
    [win,'blur',event => { if (event.target === win) cancel(); }], [win,'keydown',keydown]];
  for (const [target, name, handler] of listeners) target.addEventListener(name, handler, true);
  return () => {
    cancel();
    for (const [target, name, handler] of listeners) target.removeEventListener(name, handler, true);
  };
}
