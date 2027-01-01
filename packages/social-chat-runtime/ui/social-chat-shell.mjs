import { createWidgetRegistry, escapeHtml as e } from './widgets.mjs';
import { publicationNotices } from '../../publication-guard/index.mjs';
import { canSeeSocialMessage } from '../moments.mjs';
import { projectIdleSummary } from '../idle-progress.mjs';
import { projectCardUnreadSummary } from '../active-card.mjs';

const list = value => Array.isArray(value) ? value : Object.values(value ?? {});
const visibleTo = (row, id) => !Array.isArray(row.visibleTo) || row.visibleTo.includes(id);
const roomAccess = (room, id) => room.memberIds?.includes(id) || room.kind === 'feed' && room.memberIds?.length === 0;
const person = (pack, id) => id === pack.player.id ? pack.player : pack.characters.find(row => row.id === id) ?? { id, name: '系统', avatar: '·' };
const nameOf = (pack, id) => person(pack, id).name;
const avatar = (actor, extra = '') => `<span class="sc-avatar ${extra}" aria-hidden="true">${e(actor.avatar || actor.name?.slice(0, 1) || '·')}</span>`;
const anonymous = message => message.kind === 'moment' && message.widgetPayload?.anonymous === true;
const messageName = (pack, message) => anonymous(message) ? '匿名同事' : nameOf(pack, message.senderId);

function timeLabel(timestamp) {
  const date = new Date(timestamp);
  return Number.isNaN(date.valueOf()) ? String(timestamp ?? '') : date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai', hour12: false });
}

function richText(text) {
  return e(text).replace(/@[\p{L}\p{N}_-]+/gu, mention => `<span class="sc-mention">${mention}</span>`).replace(/\r?\n/gu, '<br>');
}

function modelFor(pack, state) {
  const id = pack.player.id;
  const sourceRooms = state?.rooms === undefined ? pack.rooms : list(state.rooms);
  const rooms = sourceRooms.filter(room => roomAccess(room, id)).map(room => ({ ...pack.rooms.find(row => row.id === room.id), ...room }));
  const roomIds = new Set(rooms.map(room => room.id));
  const permissions = { rooms: Object.fromEntries(sourceRooms.map(room => [room.id, room])) };
  const messages = (state?.messages ?? pack.initialMessages ?? []).filter(row => roomIds.has(row.roomId) && canSeeSocialMessage(permissions, id, row));
  return { rooms, messages, variables: state?.variables ?? pack.initialVariables ?? {},
    idleSummaries: { ...(state?.idleSummaries ?? Object.fromEntries(rooms.flatMap(room => {
      const summary = state?.eventLog && projectIdleSummary(state, room.id, id);
      return summary ? [[room.id, summary]] : [];
    }))), ...Object.fromEntries(rooms.flatMap(room => {
      const summary = projectCardUnreadSummary(state, room.id, id);
      return summary?.roundCount > 0 ? [[room.id, summary]] : [];
    })), ...(state?.unreadSummaries ?? {}) },
    characterStates: state?.characterStates ?? {},
    notes: (state?.knowledgeNotes ?? []).filter(note => note.pinned === true && note.suppressed !== true && note.status !== 'suppressed' && note.knownBy?.includes(id)),
  };
}

function summary(pack, message) {
  if (!message) return '还没有消息';
  if (message.recalled) return `${messageName(pack, message)} 撤回了一条消息`;
  if (message.kind === 'widget') return `[互动] ${message.text || message.widgetPayload?.type || ''}`;
  return `${messageName(pack, message)}：${message.text ?? ''}`;
}

function unreadCount(room, messages, playerId) {
  const watermark = room.readWatermarks?.[playerId] ?? 0;
  return messages.filter((message, index) => message.senderId !== playerId && message.kind !== 'system' && (message.seq ?? index + 1) > watermark).length;
}

function statusOf(model, actorId) {
  const status = model.characterStates[actorId];
  return status?.online === true || status?.online === 'online' || status?.onlineState === 'online' ? 'online' : status?.online === false || status?.online === 'offline' || status?.onlineState === 'offline' ? 'offline' : 'unknown';
}

function renderRooms(pack, model, activeId) {
  return `<div class="sc-work-head"><span class="sc-work-mark" aria-hidden="true">✳</span><div><span class="sc-eyebrow">社交世界</span><h1>${e(pack.title)}</h1></div></div><p class="sc-tagline">${e(pack.tagline)}</p><nav class="sc-room-nav" aria-label="聊天房间">${[['group', '群聊', '#'], ['dm', '私聊', '↗'], ['feed', '动态频道', '◉']].map(([kind, label, symbol]) => {
    const rooms = model.rooms.filter(room => room.kind === kind);
    return rooms.length ? `<section class="sc-room-section"><h2>${label}<span>${rooms.length}</span></h2>${rooms.map(room => {
      const rows = model.messages.filter(message => message.roomId === room.id), unread = unreadCount(room, rows, pack.player.id);
      const members = room.memberIds.filter(id => id !== pack.player.id);
      const online = members.some(id => statusOf(model, id) === 'online');
      return `<button type="button" class="sc-room-item ${room.id === activeId ? 'is-active' : ''}" data-room-id="${e(room.id)}" ${room.id === activeId ? 'aria-current="page"' : ''}><span class="sc-room-icon" aria-hidden="true">${kind === 'dm' ? e(person(pack, members[0]).avatar ?? symbol) : symbol}</span><span class="sc-room-copy"><span class="sc-room-name">${e(room.name)}</span><span class="sc-room-summary">${e(summary(pack, rows.at(-1)))}</span></span><span class="sc-room-meta">${unread ? `<span class="sc-unread-badge" aria-label="${unread} 条未读">${unread > 99 ? '99+' : unread}</span>` : ''}${kind === 'group' ? `<small>${room.memberIds.length} 人</small>` : ''}${online ? '<i class="sc-online-dot" aria-label="有成员在线"></i>' : ''}</span></button>`;
    }).join('')}</section>` : '';
  }).join('')}</nav><div class="sc-self">${avatar(pack.player)}<div><strong>${e(pack.player.name)}</strong><span>你的视角</span></div><span class="sc-self-symbol" aria-hidden="true">☾</span></div>`;
}

function receipt(pack, room, message) {
  if (message.senderId !== pack.player.id || anonymous(message)) return '';
  const read = room.memberIds.filter(id => id !== pack.player.id && Number.isFinite(message.seq) && (room.readWatermarks?.[id] ?? 0) >= message.seq);
  return read.length ? `<span class="sc-read-receipt">✓ ${read.length} 人已读</span>` : '';
}

function renderReactions(pack, rows, viewerId, hideNames = false) {
  const normalized = Array.isArray(rows) ? rows : Object.entries(rows ?? {}).map(([emoji, actors]) => ({ emoji, count: actors.length, actorId: actors[0] }));
  const visible = normalized.filter(row => visibleTo(row, viewerId));
  return visible.length ? `<div class="sc-reactions">${visible.map(row => `<span title="${e(hideNames ? '匿名互动' : nameOf(pack, row.actorId ?? row.senderId))}">${e(row.emoji ?? '♡')}${row.count ? `<small>${e(row.count)}</small>` : ''}</span>`).join('')}</div>` : '';
}

function renderMoment(pack, message) {
  const payload = message.widgetPayload ?? {};
  const comments = [...(payload.comments ?? []), ...(message.comments ?? [])].filter((row, index, all) => visibleTo(row, pack.player.id) && all.findIndex(other => other.id === row.id) === index);
  const runtimeReactions = message.reactions && Object.keys(message.reactions).length ? message.reactions : payload.reactions;
  const liked = message.reactions?.['♡']?.includes(pack.player.id) ?? false;
  const likes = message.reactions?.['♡']?.length ?? 0;
  return `<article class="sc-moment" data-moment-id="${e(message.id)}"><span class="sc-eyebrow">${anonymous(message) ? '匿名动态' : '校园与生活'}</span><p>${richText(message.text)}</p>${renderReactions(pack, runtimeReactions, pack.player.id, anonymous(message))}${comments.length ? `<div class="sc-moment-comments">${comments.map(comment => `<p><strong>${e(comment.anonymous || anonymous(message) ? '匿名同事' : nameOf(pack, comment.senderId ?? comment.authorId))}</strong><span>${richText(comment.text)}</span></p>`).join('')}</div>` : ''}<div class="sc-moment-actions"><button type="button" data-shell-action="like-moment" aria-pressed="${liked}">${liked ? '已赞' : '点赞'}${likes ? ` · ${likes}` : ''}</button><span>${message.visibleTo ? '部分好友可见' : '频道公开'}</span></div><form data-shell-form="comment" class="sc-comment-form"><input name="comment" aria-label="评论动态" placeholder="写条评论…" maxlength="4000"><button type="submit">评论</button></form></article>`;
}

function viewTabs(model, view) {
  return model.rooms.some(room => room.kind === 'feed') ? `<nav class="sc-view-tabs" aria-label="聊天与朋友圈"><button type="button" data-shell-action="view-chat" aria-pressed="${view !== 'moments'}">聊天</button><button type="button" data-shell-action="view-moments" aria-pressed="${view === 'moments'}">朋友圈</button></nav>` : '';
}

function renderFeed(pack, model, room, options) {
  const feeds = model.rooms.filter(row => row.kind === 'feed');
  const rows = model.messages.filter(row => row.kind === 'moment' && !row.recalled && feeds.some(feed => feed.id === row.roomId)).toSorted((a, b) => (b.seq ?? 0) - (a.seq ?? 0));
  const groups = model.rooms.filter(row => row.kind === 'group');
  return `<header class="sc-chat-header"><div><h2>朋友圈</h2><p class="sc-feed-subtitle">群友的近况，与你可见的故事</p></div><div class="sc-header-actions"><button type="button" class="sc-icon-button" data-shell-action="toggle-sidebar" aria-label="展开或收起房间信息" aria-expanded="${!options.sidebarCollapsed}">☷</button></div></header>${viewTabs(model, 'moments')}<div class="sc-message-stream sc-feed-stream" role="log" aria-label="朋友圈动态" tabindex="0">${rows.length ? rows.map(message => `<div class="sc-message" data-message-id="${e(message.id)}">${avatar(anonymous(message) ? { avatar: '◌' } : person(pack, message.senderId))}<div class="sc-message-content"><div class="sc-message-byline"><strong>${e(messageName(pack, message))}</strong><time>${e(timeLabel(message.timestamp))}</time></div>${renderMoment(pack, message)}</div></div>`).join('') : '<div class="sc-empty"><strong>还没有动态</strong><p>分享此刻，或稍后再来看看。</p></div>'}</div><form class="sc-composer sc-moment-composer" data-shell-form="post-moment"><div class="sc-moment-options"><label>发布到<select name="feedRoomId">${feeds.map(feed => `<option value="${e(feed.id)}">${e(feed.name)}</option>`).join('')}</select></label><label>可见范围<select name="visibilityMode"><option value="public">频道公开</option><option value="groups" ${groups.length ? '' : 'disabled'}>指定群</option><option value="friends">指定好友</option></select></label></div><div class="sc-audience-groups" hidden><label>选择群<select name="audienceRoomId">${groups.map(group => `<option value="${e(group.id)}" ${group.id === room.id ? 'selected' : ''}>${e(group.name)}</option>`).join('')}</select></label></div><fieldset class="sc-audience-friends" hidden><legend>只有选中的好友可见（未选则仅自己）</legend>${pack.characters.filter(actor => feeds.some(feed => !feed.memberIds.length || feed.memberIds.includes(actor.id))).map(actor => `<label><input type="checkbox" name="friendId" value="${e(actor.id)}">${e(actor.name)}</label>`).join('')}</fieldset><textarea name="message" rows="2" aria-label="动态内容" placeholder="分享此刻的想法…"></textarea><div class="sc-composer-bottom"><span class="sc-action-status" role="status" aria-live="polite"></span><button type="submit" class="sc-send-button">发布动态</button></div></form>`;
}

function renderMessage(pack, model, room, message, previous, registry) {
  if (message.recalled) return `<div class="sc-recalled" data-message-id="${e(message.id)}">${e(messageName(pack, message))} 撤回了一条消息<span>${e(timeLabel(message.timestamp))}</span></div>`;
  if (message.kind === 'system') return `<div class="sc-system-message" data-message-id="${e(message.id)}">${e(message.text)}</div>`;
  const own = message.senderId === pack.player.id && !anonymous(message);
  const compact = previous && !previous.recalled && previous.kind === 'text' && (message.kind ?? 'text') === 'text' && previous.senderId === message.senderId;
  // 引用只在本房间的玩家可见消息中查找，撤回原话永不作为引用展示。
  const quoted = message.replyToId && model.messages.find(row => row.id === message.replyToId && row.roomId === room.id);
  let body;
  if (message.kind === 'widget') {
    const payload = message.widgetPayload ?? {};
    const declared = room.customWidgets?.find(row => row.id === payload.id);
    body = registry.render({ ...declared, ...payload, title: declared?.title ?? payload.title ?? message.text, config: payload.config ?? declared?.config ?? {} }, { roomId: room.id, messageId: message.id });
  } else if (message.kind === 'moment') body = renderMoment(pack, message);
  else body = `<div class="sc-bubble">${quoted ? `<blockquote class="sc-reply"><strong>${e(messageName(pack, quoted))}</strong><span>${e(quoted.recalled ? '已撤回一条消息' : quoted.text)}</span></blockquote>` : ''}${richText(message.text)}</div>`;
  return `<div class="sc-message ${own ? 'is-own' : ''} ${compact ? 'is-compact' : ''}" data-message-id="${e(message.id)}">${compact ? '<span class="sc-avatar-spacer"></span>' : avatar(anonymous(message) ? { name: '匿名同事', avatar: '◌' } : person(pack, message.senderId))}<div class="sc-message-content">${compact ? '' : `<div class="sc-message-byline"><strong>${e(messageName(pack, message))}</strong><time datetime="${e(message.timestamp)}">${e(timeLabel(message.timestamp))}</time></div>`}${body}${message.kind !== 'moment' ? renderReactions(pack, message.reactions, pack.player.id) : ''}${receipt(pack, room, message)}</div></div>`;
}

function renderConversation(pack, model, room, registry, options) {
  if (options.view === 'moments') return renderFeed(pack, model, room, options);
  const rows = model.messages.filter(message => message.roomId === room.id);
  const widgetIds = new Set(rows.filter(row => !row.recalled && row.kind === 'widget').map(row => row.widgetPayload?.id));
  const configured = (room.customWidgets ?? []).filter(widget => !widgetIds.has(widget.id));
  const typing = (room.typingActorIds ?? []).filter(id => id !== pack.player.id && room.memberIds.includes(id));
  const idle = model.idleSummaries[room.id];
  const idleIds = new Set(idle?.messageIds ?? []);
  let idleRendered = false;
  const stream = rows.map((message, index) => {
    if (!idleIds.has(message.id)) return renderMessage(pack, model, room, message, rows[index - 1], registry);
    if (idleRendered) return '';
    idleRendered = true;
    const originals = rows.filter(row => idleIds.has(row.id));
    return `<details class="sc-idle-summary" data-idle-summary="${e(idle.id)}"><summary><strong>${idle.kind === 'card-unread' ? `该会话有${e(idle.roundCount)}条新消息` : `你不在时，群里聊了${e(idle.roundCount)}轮`}</strong>${idle.items.map(item => `<span class="sc-idle-excerpt">${e(nameOf(pack, item.actorId))}：${e(item.text)}</span>`).join('')}<span class="sc-idle-expand">展开${originals.length}条原话 · ${e(timeLabel(idle.from))}–${e(timeLabel(idle.to))}</span></summary><div class="sc-idle-originals">${originals.map((row, i) => renderMessage(pack, model, room, row, originals[i - 1], registry)).join('')}</div></details>`;
  }).join('');
  return `<header class="sc-chat-header"><div><span class="sc-eyebrow">${room.kind === 'dm' ? '私聊' : room.kind === 'feed' ? '动态频道' : '群聊'} · ${e(room.topic)}</span><h2>${e(room.name)}</h2></div><div class="sc-header-actions"><span class="sc-perspective">${options.debug === true ? '调试 · ' : ''}${options.preview ? '离线预览 · ' : ''}${e(pack.player.name)}的视角</span><button type="button" class="sc-icon-button" data-shell-action="toggle-sidebar" aria-label="展开或收起房间信息" aria-expanded="${!options.sidebarCollapsed}">☷</button></div><div class="sc-avatar-strip" aria-label="房间成员">${room.memberIds.slice(0, 6).map(id => avatar(person(pack, id))).join('')}<span>${room.memberIds.length} 位成员</span></div></header>${room.pinnedNotice ? `<details class="sc-pinned-notice"><summary><span aria-hidden="true">⌁</span>群公告<span>${e(room.pinnedNotice)}</span></summary><p>${richText(room.pinnedNotice)}</p></details>` : ''}<div class="sc-message-stream" role="log" aria-label="${e(room.name)}的消息" tabindex="0"><div class="sc-stream-start"><span>此刻，故事发生在这里</span></div>${configured.map(widget => `<div class="sc-room-widget">${registry.render(widget, { roomId: room.id })}</div>`).join('')}${rows.length ? stream : `<div class="sc-empty"><strong>还没有人开口</strong><p>${e(room.description || '发一条消息，或静观群聊。')}</p></div>`}${typing.length ? `<div class="sc-typing" aria-live="polite"><span class="sc-typing-dots"><i></i><i></i><i></i></span>${e(typing.map(id => nameOf(pack, id)).join('、'))} 正在输入...</div>` : ''}</div><form class="sc-composer" data-shell-form="send"><div class="sc-composer-tools"><details class="sc-mention-menu"><summary aria-label="选择提及成员">@ <span>提及</span></summary><div>${room.memberIds.filter(id => id !== pack.player.id).map(id => `<button type="button" data-shell-action="mention" data-mention-name="${e(nameOf(pack, id))}">${avatar(person(pack, id))}${e(nameOf(pack, id))}</button>`).join('')}</div></details><span>Enter 发送 · Shift + Enter 换行</span></div><textarea name="message" rows="2" aria-label="消息内容" placeholder="${room.kind === 'feed' ? '分享此刻的想法…' : `发消息到${e(room.name)}…`}"></textarea><div class="sc-composer-bottom"><span class="sc-action-status" role="status" aria-live="polite"></span><button type="button" class="sc-observe-button" data-shell-action="observe">静观群聊 <span aria-hidden="true">◷</span></button><button type="submit" class="sc-send-button">发送 <span aria-hidden="true">↗</span></button></div></form>`;
}

function renderInfo(pack, model, room) {
  const labels = { chatty: '话多', balanced: '适度发言', terse: '惜字如金', lurker: '潜水', burst: '连发短句', single: '单条气泡', mixed: '灵活气泡' };
  const notes = model.notes.filter(note => !note.roomId || note.roomId === room.id);
  const lore = (pack.initialLore ?? []).filter(row => row.visibleTo === 'all' || row.visibleTo?.includes(pack.player.id));
  return `<header class="sc-info-header"><span class="sc-eyebrow">房间信息</span><button type="button" class="sc-icon-button" data-shell-action="toggle-sidebar" aria-label="收起房间信息">×</button></header><section class="sc-info-section"><h2>在这个房间 <span>${room.memberIds.length}</span></h2><ul class="sc-members">${room.memberIds.map(id => {
    const actor = person(pack, id), status = statusOf(model, id);
    return `<li>${avatar(actor)}<div><strong>${e(actor.name)}${id === pack.player.id ? '<small>你</small>' : ''}</strong><span>${e(actor.habits ? `${labels[actor.habits.verbosity]} · ${labels[actor.habits.bubbleStyle]}` : '故事参与者')}</span></div><i class="sc-status-dot is-${status}" aria-label="${status === 'online' ? '在线' : status === 'offline' ? '离线' : '在线状态未知'}"></i></li>`;
  }).join('')}</ul></section><section class="sc-info-section sc-variable-panel"><h2>故事状态 <span aria-hidden="true">◴</span></h2>${(pack.variableDefs ?? []).filter(def => def.visibleToPlayer !== false && model.variables[def.key] !== undefined).map(def => {
    const value = model.variables[def.key];
    const ratio = def.kind === 'number' && Number.isFinite(value) && def.max > (def.min ?? 0) ? Math.min(100, Math.max(0, (value - (def.min ?? 0)) / (def.max - (def.min ?? 0)) * 100)) : null;
    return `<div class="sc-variable" data-variable-key="${e(def.key)}"><div><span>${e(def.label)}</span><strong>${e(typeof value === 'boolean' ? value ? '是' : '否' : value)}</strong></div>${ratio === null ? '' : `<div class="sc-meter" role="meter" aria-label="${e(def.label)}" aria-valuenow="${e(value)}" aria-valuemin="${e(def.min ?? 0)}" aria-valuemax="${e(def.max)}"><i style="width:${ratio}%"></i></div>`}</div>`;
  }).join('')}</section><section class="sc-info-section sc-memory-panel"><h2>置顶记忆 <span aria-hidden="true">⌁</span></h2>${notes.length ? notes.map(note => `<article class="sc-memory-card"><strong>${e(note.title ?? '记住这件事')}</strong><p>${e(note.text ?? note.content)}</p></article>`).join('') : lore.slice(0, 2).map(row => `<article class="sc-memory-card"><strong>${e(row.title)}</strong><p>${e(row.summary)}</p></article>`).join('') || '<p class="sc-muted">还没有置顶记忆。</p>'}</section><p class="sc-info-foot">${e(room.description)}</p>`;
}

/** Node SSR / 浏览器纯渲染；不修改 pack 或 state，也不显示隐藏房间与秘密。 */
export function renderSocialChatHtml({ pack, state, activeRoomId, widgetRegistry = createWidgetRegistry(), options = {} }) {
  const model = modelFor(pack, state);
  const selected = activeRoomId ?? state?.activeRoomId;
  const room = selected ? model.rooms.find(row => row.id === selected) : model.rooms[0];
  if (!room) throw new RangeError('玩家没有目标房间的访问权限');
  let conversation = renderConversation(pack, model, room, widgetRegistry, options);
  const publicationAudit = (state?.eventLog ?? []).filter(row => row.type === 'model_proposal_diagnostic' && row.payload?.action === 'publicationGuard').map(row => row.payload.raw);
  const notices = publicationNotices(pack, publicationAudit).map(notice => `<small class="sc-perspective" role="status">${e(notice)}</small>`).join('');
  if (notices) conversation = conversation.replace('</header>', `</header>${notices}`);
  if (options.view !== 'moments') conversation = conversation.replace('</header>', `</header>${viewTabs(model, 'chat')}`);
  return `<div class="sc-shell ${options.sidebarCollapsed ? 'is-sidebar-collapsed' : ''}" data-runtime-id="social-chat-runtime" data-active-room-id="${e(room.id)}" data-view="${options.view ?? 'chat'}"><aside class="sc-left" data-shell-region="rooms">${renderRooms(pack, model, room.id)}</aside><main class="sc-center" data-shell-region="conversation">${conversation}</main><aside class="sc-right" data-shell-region="info" aria-label="房间信息">${renderInfo(pack, model, room)}</aside></div>`;
}

/** 委派事件；仅重绘改变的区域，状态与业务提交仍由宿主拥有。 */
export function mountSocialChatShell(containerEl, { pack, getState = () => undefined, onSendMessage, onSwitchRoom, onAutonomousTick, onStopAutonomous, onPostMoment, onLikeMoment, onCommentMoment, onWidgetAction, widgetRegistry = createWidgetRegistry() }) {
  if (!containerEl?.addEventListener || !containerEl?.ownerDocument) throw new TypeError('需要可挂载的 DOM 容器');
  const initialState = getState();
  let activeRoomId = initialState?.activeRoomId ?? modelFor(pack, initialState).rooms[0]?.id;
  let sidebarCollapsed = containerEl.ownerDocument.defaultView?.matchMedia?.('(max-width: 1150px)').matches ?? false, destroyed = false, pending = false, status = '';
  const drafts = new Map(), positions = new Map();
  let view = 'chat', pendingKind = null, activeOperation = null;
  const draftKey = () => view === 'moments' ? 'moments' : activeRoomId;
  const textarea = () => containerEl.querySelector('textarea[name="message"]');
  const stream = () => containerEl.querySelector('.sc-message-stream');

  function remember() {
    const input = textarea(), log = stream();
    if (input) drafts.set(draftKey(), input.value);
    if (log) positions.set(activeRoomId, { top: log.scrollTop, atEnd: log.scrollHeight - log.scrollTop - log.clientHeight < 40 });
  }

  function render() {
    if (destroyed) return;
    remember();
    const focused = containerEl.ownerDocument.activeElement === textarea();
    const selection = focused ? [textarea().selectionStart, textarea().selectionEnd] : null;
    const state = getState(), rooms = modelFor(pack, state).rooms;
    if (!rooms.some(room => room.id === activeRoomId)) activeRoomId = rooms[0]?.id;
    const html = renderSocialChatHtml({ pack, state, activeRoomId, widgetRegistry, options: { sidebarCollapsed, view } });
    const next = containerEl.ownerDocument.createElement('div');
    next.innerHTML = html;
    const current = containerEl.querySelector('.sc-shell'), candidate = next.firstElementChild;
    if (!current) containerEl.replaceChildren(candidate);
    else {
      current.className = candidate.className;
      current.setAttribute('data-active-room-id', activeRoomId);
      current.setAttribute('data-view', view);
      for (const region of ['rooms', 'conversation', 'info']) {
        const oldRegion = current.querySelector(`[data-shell-region="${region}"]`), newRegion = candidate.querySelector(`[data-shell-region="${region}"]`);
        if (oldRegion.innerHTML !== newRegion.innerHTML) oldRegion.innerHTML = newRegion.innerHTML;
      }
    }
    const input = textarea(), log = stream(), position = positions.get(activeRoomId);
    input.value = drafts.get(draftKey()) ?? '';
    if (focused) { input.focus(); input.setSelectionRange(...selection); }
    if (log) log.scrollTop = !position || position.atEnd ? log.scrollHeight : position.top;
    containerEl.querySelector('.sc-action-status').textContent = status;
    for (const button of containerEl.querySelectorAll('.sc-send-button, .sc-observe-button, [data-widget-action], .sc-comment-form button, [data-shell-action="like-moment"]')) button.disabled = (pending && !(pendingKind === 'observe' && button.matches('.sc-send-button'))) || button.hasAttribute('disabled');
    const observe = containerEl.querySelector('.sc-observe-button');
    if (observe && pendingKind === 'observe') { observe.disabled = false; observe.textContent = '停止唠嗑'; }
    containerEl.querySelector('.sc-composer').setAttribute('aria-busy', String(pending));
  }

  async function perform(callback, payload, kind) {
    if (pending || destroyed) return;
    if (typeof callback !== 'function') { status = '该操作尚未连接运行器。'; render(); return; }
    const sendingText = kind === 'send' || kind === 'post' ? payload.text : null;
    pending = true; pendingKind = kind; status = kind === 'send' ? '正在发送…' : '正在处理…'; render();
    try {
      await callback(payload);
      if (destroyed) return;
      const key = kind === 'post' ? 'moments' : payload.roomId;
      if (sendingText !== null && (drafts.get(key) ?? '').trim() === sendingText) {
        drafts.set(key, '');
        if (draftKey() === key) textarea().value = '';
      }
      status = '';
    } catch (error) { status = error?.message ?? String(error); }
    finally { pending = false; pendingKind = null; if (!destroyed) render(); }
  }

  async function click(event) {
    const target = event.target.closest?.('[data-room-id], [data-shell-action], [data-widget-action]');
    if (!target || !containerEl.contains(target)) return;
    if (target.dataset.roomId) {
      const id = target.dataset.roomId;
      if (id === activeRoomId) return;
      if (pending) return;
      remember();
      pending = true; status = '正在切换…'; render();
      try { if (onSwitchRoom) await onSwitchRoom(id); }
      catch (error) { pending = false; status = error?.message ?? String(error); render(); return; }
      if (destroyed) return;
      pending = false; activeRoomId = id; status = '';
      view = 'chat';
      // 切换前旧输入已保存；先移走以免 render 把它记到新房间。
      containerEl.querySelector('[data-shell-region="conversation"]').replaceChildren();
      render();
    } else if (['view-chat', 'view-moments'].includes(target.dataset.shellAction)) {
      if (pending) return;
      remember(); view = target.dataset.shellAction === 'view-moments' ? 'moments' : 'chat';
      containerEl.querySelector('[data-shell-region="conversation"]').replaceChildren(); render();
    } else if (target.dataset.shellAction === 'toggle-sidebar') { sidebarCollapsed = !sidebarCollapsed; render(); }
    else if (target.dataset.shellAction === 'mention') {
      const input = textarea(), start = input.selectionStart, end = input.selectionEnd, mention = `@${target.dataset.mentionName} `;
      input.setRangeText(mention, start, end, 'end'); input.focus(); drafts.set(activeRoomId, input.value);
      target.closest('details').open = false;
    } else if (target.dataset.shellAction === 'observe') {
      if (pendingKind === 'observe') onStopAutonomous?.();
      else activeOperation = perform(onAutonomousTick, { roomId: activeRoomId }, 'observe');
    } else if (target.dataset.shellAction === 'like-moment') void perform(onLikeMoment, { messageId: target.closest('[data-moment-id]').dataset.momentId }, 'like');
    else if (target.dataset.widgetAction) {
      const widget = target.closest('[data-widget-id]');
      void perform(onWidgetAction, { roomId: activeRoomId, widgetId: widget?.dataset.widgetId, type: widget?.dataset.widgetType, action: target.dataset.widgetAction,
        ...(target.dataset.optionId === undefined ? {} : { optionId: target.dataset.optionId }),
        ...(target.closest('[data-message-id]') ? { messageId: target.closest('[data-message-id]').dataset.messageId } : {}) }, 'widget');
    }
  }

  function submit(event) {
    if (event.target.matches?.('[data-shell-form="comment"]')) {
      event.preventDefault(); const input = event.target.querySelector('input[name="comment"]');
      if (input.value.trim()) void perform(onCommentMoment, { messageId: event.target.closest('[data-moment-id]').dataset.momentId, text: input.value.trim() }, 'comment');
      return;
    }
    if (event.target.matches?.('[data-shell-form="post-moment"]')) {
      event.preventDefault(); const form = event.target, text = textarea().value.trim();
      if (!text) return;
      const mode = form.elements.visibilityMode.value;
      const visibility = mode === 'groups' ? { mode, roomIds: [form.elements.audienceRoomId.value] }
        : mode === 'friends' ? { mode, actorIds: [...form.querySelectorAll('[name="friendId"]:checked')].map(input => input.value) } : { mode };
      void perform(onPostMoment, { roomId: form.elements.feedRoomId.value, text, visibility }, 'post'); return;
    }
    if (!event.target.matches?.('[data-shell-form="send"]')) return;
    event.preventDefault();
    const text = textarea().value.trim();
    if (text && pendingKind === 'observe') {
      onStopAutonomous?.(); const roomId = activeRoomId;
      void activeOperation?.then(() => perform(onSendMessage, { roomId, text }, 'send'));
    } else if (text) void perform(onSendMessage, { roomId: activeRoomId, text }, 'send');
  }
  function keydown(event) {
    if (event.target === textarea() && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault(); event.target.form.requestSubmit();
    }
  }
  const input = event => { if (event.target === textarea()) drafts.set(draftKey(), event.target.value); };
  const change = event => {
    if (event.target.name !== 'visibilityMode') return;
    containerEl.querySelector('.sc-audience-groups').hidden = event.target.value !== 'groups';
    containerEl.querySelector('.sc-audience-friends').hidden = event.target.value !== 'friends';
  };
  containerEl.addEventListener('click', click);
  containerEl.addEventListener('submit', submit);
  containerEl.addEventListener('keydown', keydown);
  containerEl.addEventListener('input', input);
  containerEl.addEventListener('change', change);
  render();
  return { update: render, render, get activeRoomId() { return activeRoomId; }, destroy() {
    destroyed = true;
    containerEl.removeEventListener('click', click); containerEl.removeEventListener('submit', submit);
    containerEl.removeEventListener('keydown', keydown); containerEl.removeEventListener('input', input);
    containerEl.removeEventListener('change', change); onStopAutonomous?.();
    containerEl.replaceChildren();
  } };
}

/** 独立预览只嵌入渲染片段，不把创作者秘密或原始存档序列化给浏览器。 */
export function buildStandalonePreviewHtml({ pack, state, cssText = '' }) {
  const model = modelFor(pack, state), first = model.rooms[0];
  if (!first) throw new RangeError('玩家没有可预览的房间');
  const frames = Object.fromEntries(model.rooms.map(room => [room.id, renderSocialChatHtml({ pack, state, activeRoomId: room.id, options: { preview: true } })]));
  if (model.rooms.some(room => room.kind === 'feed')) frames.__moments = renderSocialChatHtml({ pack, state, activeRoomId: first.id, options: { view: 'moments', preview: true } });
  const data = JSON.stringify(frames).replace(/</gu, '\\u003c').replace(/\u2028/gu, '\\u2028').replace(/\u2029/gu, '\\u2029');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${e(pack.title)} · 社交预览</title><style>html,body{margin:0;height:100%;}${cssText.replace(/</gu, '\\3c ')}</style></head><body><div id="social-preview">${frames[first.id]}</div><script type="module">
const frames = ${data};
const root = document.getElementById('social-preview');
const drafts = new Map();
let collapsed = matchMedia('(max-width: 1150px)').matches;
root.firstElementChild.classList.toggle('is-sidebar-collapsed', collapsed);
root.querySelector('[aria-expanded]').setAttribute('aria-expanded', String(!collapsed));
const active = () => root.firstElementChild.dataset.activeRoomId;
const input = () => root.querySelector('textarea');
const feedback = () => { root.querySelector('.sc-action-status').textContent = '离线预览：发送、投票和静观群聊需连接运行器。'; };
root.addEventListener('click', event => {
  const target = event.target.closest('[data-room-id], [data-shell-action], [data-widget-action]');
  if (!target) return;
  if (target.dataset.roomId) { drafts.set(active(), input().value); root.innerHTML = frames[target.dataset.roomId]; input().value = drafts.get(active()) || ''; }
  else if (target.dataset.shellAction === 'view-moments') { drafts.set(active(), input().value); root.innerHTML = frames.__moments; }
  else if (target.dataset.shellAction === 'view-chat') { root.innerHTML = frames[active()]; input().value = drafts.get(active()) || ''; }
  else if (target.dataset.shellAction === 'toggle-sidebar') collapsed = !collapsed;
  else if (target.dataset.shellAction === 'mention') { input().setRangeText('@' + target.dataset.mentionName + ' ', input().selectionStart, input().selectionEnd, 'end'); input().focus(); target.closest('details').open = false; }
  else feedback();
  root.firstElementChild.classList.toggle('is-sidebar-collapsed', collapsed);
  root.querySelector('[aria-expanded]').setAttribute('aria-expanded', String(!collapsed));
});
root.addEventListener('submit', event => { event.preventDefault(); feedback(); });
root.addEventListener('keydown', event => { if (event.target === input() && event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); feedback(); } });
</script></body></html>`;
}
