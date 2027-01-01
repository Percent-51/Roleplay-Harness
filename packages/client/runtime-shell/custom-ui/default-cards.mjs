export const DEFAULT_CARD_TYPES = Object.freeze(['status', 'inventory', 'messages']);
export const DEFAULT_CARD_CSS = `
*{box-sizing:border-box}body{margin:0;padding:12px;font:16px/1.55 var(--cu-font);color:var(--cu-text);background:transparent}
.cu-card{margin:0;background:var(--cu-surface);border:1px solid var(--cu-border);border-radius:var(--cu-radius);padding:20px;box-shadow:var(--cu-shadow);min-width:0}
.cu-card h3{margin:0;font-size:18px;line-height:1.35;font-weight:650;text-wrap:balance}.cu-card p{margin:0;overflow-wrap:anywhere}
.cu-heading{display:flex;align-items:center;gap:10px;margin-bottom:16px}.cu-icon{width:24px;height:24px;flex:none;stroke:var(--cu-accent);stroke-width:1.8;fill:none;stroke-linecap:round;stroke-linejoin:round}
.cu-place{font-size:22px;font-weight:650;line-height:1.4;overflow-wrap:anywhere}.cu-time{color:var(--cu-secondary);margin-top:4px!important}
.cu-facts{display:flex;align-items:baseline;justify-content:space-between;gap:16px;padding-top:16px;margin-top:16px;border-top:1px solid var(--cu-border)}
.cu-number{font-variant-numeric:tabular-nums;font-size:20px;font-weight:650}.cu-muted{color:var(--cu-secondary)}
.cu-vitals{display:grid;gap:12px;margin-top:16px}.cu-vital-label{display:flex;justify-content:space-between;gap:12px;margin-bottom:4px}
.cu-card progress{appearance:none;display:block;width:100%;height:6px;border:none;border-radius:6px;overflow:hidden;background:var(--cu-soft)}
.cu-card progress::-webkit-progress-bar{background:var(--cu-soft)}.cu-card progress::-webkit-progress-value{background:var(--cu-accent)}.cu-card progress::-moz-progress-bar{background:var(--cu-accent)}
.cu-list{list-style:none;margin:0;padding:0;display:grid;gap:0}.cu-item{display:grid;grid-template-columns:34px minmax(0,1fr) auto;align-items:center;gap:12px;padding:12px 0;border-top:1px solid var(--cu-border)}
.cu-item:first-child{border-top:0;padding-top:0}.cu-item:last-child{padding-bottom:0}.cu-item strong{font-weight:600;overflow-wrap:anywhere}.cu-item p{font-size:14px;color:var(--cu-secondary)}
.cu-count{font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--cu-secondary)}.cu-message{padding:12px 0;border-top:1px solid var(--cu-border)}.cu-message:first-child{border-top:0;padding-top:0}
.cu-message p{margin-top:4px;color:var(--cu-secondary)}.cu-message strong{font-weight:600}.cu-unread{margin-left:auto;color:var(--cu-accent);font-variant-numeric:tabular-nums;white-space:nowrap}
.cu-action{display:block;width:100%;margin-top:16px;min-height:44px;padding:10px 16px;border:1px solid var(--cu-border);border-radius:10px;color:var(--cu-accent);background:var(--cu-soft);font:inherit;font-weight:600;cursor:pointer;transition:background 160ms ease-out}
.cu-action:hover{background:var(--cu-hover)}.cu-action:disabled{cursor:wait;opacity:.7}.cu-action:focus-visible{outline:2px solid var(--cu-accent);outline-offset:3px}.cu-feedback{margin-top:8px!important;color:var(--cu-secondary)}
.cu-card ::selection{color:var(--cu-text);background:var(--cu-soft)}.cu-card{scrollbar-width:thin;scrollbar-color:var(--cu-accent) transparent}
@media(max-width:360px){body{padding:8px}.cu-card{padding:16px}.cu-place{font-size:20px}.cu-item{gap:8px;grid-template-columns:28px minmax(0,1fr) auto}}
@media(prefers-reduced-motion:reduce){.cu-action{transition:none}}
`;

/** Self-contained DOM renderer, also embedded verbatim in the sandbox; all data goes through textContent. */
export function renderDefaultCard(doc, kind, values = {}, options = {}) {
  if (!values || typeof values !== 'object') values = {};
  const create = (tag, className, text) => {
    const node = doc.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = String(text); return node;
  };
  const icon = type => {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'cu-icon'); svg.setAttribute('aria-hidden', 'true');
    const paths = { status: 'M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0ZM9 10a3 3 0 1 0 6 0 3 3 0 0 0-6 0',
      inventory: 'M5 7h14v14H5ZM8 7V4h8v3M5 11h14M10 11v3h4v-3', messages: 'M7 2h10v20H7ZM7 6h10M7 18h10M10 10h4M10 13h4' };
    const path = doc.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', paths[type] ?? paths.inventory); svg.append(path); return svg;
  };
  const root = create('article', 'cu-card'), heading = create('header', 'cu-heading');
  root.dataset.card = kind; heading.append(icon(kind), create('h3', '', { status: '此刻', inventory: '随身物品', messages: '手机消息' }[kind] ?? '状态'));
  root.append(heading);
  if (kind === 'status') {
    const location = typeof values.location === 'string' ? values.location : values.location?.name;
    root.append(create('p', 'cu-place', location || '地点尚未同步'));
    const time = typeof values.time === 'string' || typeof values.time === 'number' ? values.time : values.time?.label;
    root.append(create('p', 'cu-time', time === undefined || time === null ? '时间尚未同步' : time));
    const facts = create('div', 'cu-facts'), amount = typeof values.money === 'number' ? values.money : values.money?.amount;
    facts.append(create('span', 'cu-muted', '余额'), create('span', 'cu-number', Number.isFinite(amount) ?
      `${amount.toLocaleString('zh-CN')}${typeof values.money?.currency === 'string' ? ` ${values.money.currency}` : ''}` : '尚未同步'));
    root.append(facts);
    const vitals = create('div', 'cu-vitals');
    for (const [key, vital] of Object.entries(values.status ?? {})) {
      if (!vital || !Number.isFinite(vital.value) || !Number.isFinite(vital.max) || vital.max <= 0) continue;
      const row = create('div'), label = create('div', 'cu-vital-label');
      label.append(create('span', '', vital.label || key), create('span', 'cu-count', `${vital.value} / ${vital.max}`));
      const bar = create('progress'); bar.max = vital.max; bar.value = Math.max(0, Math.min(vital.max, vital.value)); bar.setAttribute('aria-label', vital.label || key);
      row.append(label, bar); vitals.append(row);
    }
    if (vitals.children.length) root.append(vitals);
  } else if (kind === 'inventory') {
    const items = Array.isArray(values.inventory) ? values.inventory : values.inventory?.items;
    if (!Array.isArray(items)) root.append(create('p', 'cu-muted', '物品尚未同步'));
    else if (!items.length) root.append(create('p', 'cu-muted', '背包空着'));
    else {
      const list = create('ul', 'cu-list');
      for (const item of items) {
        const row = create('li', 'cu-item'), description = create('div'); description.append(create('strong', '', typeof item === 'string' ? item : item?.name || '未命名物品'));
        if (typeof item?.description === 'string') description.append(create('p', '', item.description));
        row.append(icon('inventory'), description, create('span', 'cu-count', Number.isFinite(item?.quantity) ? `× ${item.quantity}` : '数量未登记')); list.append(row);
      }
      root.append(list);
    }
  } else if (kind === 'messages') {
    const data = values.messages, items = Array.isArray(data) ? data : data?.items;
    const unread = Number.isSafeInteger(data?.unreadCount) && data.unreadCount >= 0 ? data.unreadCount :
      Array.isArray(items) && items.every(item => typeof item?.unread === 'boolean') ? items.filter(item => item.unread).length : null;
    if (unread !== null) heading.append(create('span', 'cu-unread', unread ? `${unread} 条未读` : '没有未读'));
    else heading.append(create('span', 'cu-muted cu-unread', '未读数未同步'));
    if (!Array.isArray(items)) root.append(create('p', 'cu-muted', '消息尚未同步'));
    else if (!items.length) root.append(create('p', 'cu-muted', '暂时没有消息'));
    else for (const item of items.slice(0, 3)) {
      const row = create('section', 'cu-message'); row.append(create('strong', '', item?.title || item?.sender || '消息'), create('p', '', item?.text || item?.preview || ''));
      if (item?.unread === true) row.setAttribute('aria-label', '未读消息'); root.append(row);
    }
    if (options.actions?.includes('open_messages') && typeof options.onAction === 'function') {
      const button = create('button', 'cu-action', '查看消息'), feedback = create('p', 'cu-feedback'); button.type = 'button'; feedback.setAttribute('role', 'status');
      const actionState = options.actionState ?? {};
      const refresh = () => { button.disabled = actionState.pending === true; button.textContent = button.disabled ? '正在打开' : '查看消息'; feedback.textContent = actionState.message ?? ''; };
      refresh();
      button.addEventListener('click', async () => {
        if (actionState.pending) return; actionState.pending = true; actionState.message = ''; refresh();
        try { await options.onAction('open_messages', {}); actionState.message = '消息已打开'; }
        catch (error) { actionState.message = error?.unknown ? '结果未确认，请回到主界面核对' : '未能打开，请在主界面检查连接'; }
        finally { actionState.pending = false; refresh(); options.onActionStateChange?.(); }
      }); root.append(button, feedback);
    }
  }
  return root;
}
