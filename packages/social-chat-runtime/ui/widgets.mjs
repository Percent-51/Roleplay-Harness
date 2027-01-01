/** 所有内置组件只插入转义文本，数值样式只使用归一化数字。 */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/gu, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

const count = value => Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;
const configOf = widget => widget.config ?? widget;
const attrs = widget => `data-widget-id="${escapeHtml(widget.id)}" data-widget-type="${escapeHtml(widget.type)}"`;
const heading = (symbol, title, label) => `<header class="sc-widget-heading"><span class="sc-widget-symbol" aria-hidden="true">${symbol}</span><div><span class="sc-eyebrow">${escapeHtml(label)}</span><h3>${escapeHtml(title)}</h3></div></header>`;

export function renderPollWidget(widget) {
  const config = configOf(widget), options = Array.isArray(config.options) ? config.options : [];
  const total = options.reduce((sum, option) => sum + count(option.votes), 0);
  return `<section class="sc-widget sc-poll" ${attrs({ ...widget, type: 'poll' })}>${heading('▥', widget.title ?? config.title ?? '群投票', config.anonymous ? '匿名投票' : '群投票')}<div class="sc-poll-options">${options.map((option, index) => {
    const votes = count(option.votes), percent = total ? Math.round(votes / total * 100) : 0;
    return `<button type="button" class="sc-poll-option" data-widget-action="vote" data-option-id="${escapeHtml(option.id ?? index)}" ${config.closed ? 'disabled' : ''} aria-label="${escapeHtml(option.label)}，${votes}票"><span class="sc-poll-fill" style="width:${percent}%"></span><span class="sc-poll-label">${escapeHtml(option.label)}</span><span class="sc-poll-count">${votes} <small>票</small></span></button>`;
  }).join('')}</div><footer>${total} 人已投票<span>${config.closed ? '投票已结束' : '点击选项投票'}</span></footer></section>`;
}

export function renderNoticeWidget(widget) {
  const config = configOf(widget);
  return `<section class="sc-widget sc-notice" ${attrs({ ...widget, type: 'notice' })}>${heading('⌁', widget.title ?? config.title ?? '群公告', '置顶公告')}<p class="sc-notice-content">${escapeHtml(config.content ?? config.text)}</p><footer><span>${escapeHtml(config.author ?? config.publisher ?? '群管理员')}</span><time>${escapeHtml(config.timestamp ?? config.time ?? '')}</time></footer></section>`;
}

export function renderRedPacketWidget(widget) {
  const config = configOf(widget), total = count(config.totalCount), claimed = count(config.claimedCount);
  const exhausted = ['claimed', 'exhausted', 'empty'].includes(config.status) || total > 0 && claimed >= total;
  return `<section class="sc-widget sc-red-packet ${exhausted ? 'is-exhausted' : ''}" ${attrs({ ...widget, type: 'red_packet' })}>${heading('🧧', widget.title ?? config.title ?? '拼手气红包', config.sender ?? '群红包')}<p>${escapeHtml(config.greeting ?? '给今天一点好心情。')}</p><button type="button" class="sc-packet-claim" data-widget-action="claim-red-packet" ${exhausted ? 'disabled' : ''}>${exhausted ? '已领完' : '领取红包'}<span aria-hidden="true">↗</span></button><footer><span>${exhausted ? '已领完' : '待领取'}${total ? ` · ${Math.min(claimed, total)}/${total} 已领` : ''}</span><span>${config.amount === undefined ? '' : `${escapeHtml(config.currency ?? '¥')}${escapeHtml(config.amount)}`}</span></footer></section>`;
}

export function renderRoleBadgeWidget(widget) {
  const config = configOf(widget);
  return `<section class="sc-widget sc-role-badge" ${attrs({ ...widget, type: 'role_badge' })}>${heading('◇', widget.title ?? config.title ?? '身份牌', config.faction ?? '身份信息')}<strong class="sc-role-name">${escapeHtml(config.role ?? config.name ?? '身份待定')}</strong><p>${escapeHtml(config.description ?? config.text)}</p>${config.tags?.length ? `<div class="sc-tags">${config.tags.map(tag => `<span>${escapeHtml(tag)}</span>`).join('')}</div>` : ''}</section>`;
}

/** 自定义 renderer 是受信代码；上下文提供同一转义函数。未知类型显式报错。 */
export function createWidgetRegistry() {
  const renderers = new Map([
    ['poll', renderPollWidget], ['notice', renderNoticeWidget],
    ['red_packet', renderRedPacketWidget], ['role_badge', renderRoleBadgeWidget],
  ]);
  const registry = {
    register(type, rendererFn) {
      if (typeof type !== 'string' || !type.trim() || typeof rendererFn !== 'function')
        throw new TypeError('组件注册需要非空 type 和 rendererFn 函数');
      renderers.set(type, rendererFn);
      return registry;
    },
    has: type => renderers.has(type),
    types: () => [...renderers.keys()],
    render(widget, context = {}) {
      const renderer = renderers.get(widget?.type);
      if (!renderer) throw new TypeError(`未注册的社交组件类型：${widget?.type}`);
      const html = renderer(widget, { ...context, escapeHtml });
      if (typeof html !== 'string') throw new TypeError('组件 rendererFn 必须返回 HTML 字符串');
      return html;
    },
  };
  return registry;
}
