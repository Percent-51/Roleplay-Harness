import { registerModalSurface } from './modal-surface.mjs';
import { promptTokenCount } from './model-usage-summary.mjs';
import {
  REQUEST_INSPECTOR_ROLE_LABELS,
  normalizeInspectorCardScope,
  isComparableCall,
  formatLaneLabel,
  findComparablePreviousCalls,
  formatRequestDiffError,
  buildRequestDiffSummary,
} from './request-inspector-diff.mjs';
import {
  buildAtDryRunRequest,
  formatAtDryRunError,
} from './card-capabilities-v11.mjs';

const statusNames = { running: '发送中', completed: '完成', failed: '失败', cancelled: '已取消' };
const roleNames = REQUEST_INSPECTOR_ROLE_LABELS;
const pretty = value => JSON.stringify(value, null, 2);

function readMessages(body) {
  const rows = body.messages ?? body.input ?? [];
  const parts = body.system ? [`系统指令\n${typeof body.system === 'string' ? body.system : pretty(body.system)}`] : [];
  rows.forEach(({ role, content, ...fields }, i) => {
    const text = Array.isArray(content) ? content.map(block => block.text ?? pretty(block)).join('\n') : content;
    parts.push([`${i + 1} · ${role ?? fields.type}`, text, Object.keys(fields).length && pretty(fields)].filter(Boolean).join('\n'));
  });
  return parts.join('\n\n');
}

function callTitle(row) {
  if (row?.lane && typeof row.lane === 'object') {
    return [formatLaneLabel(row.lane), row.model, statusNames[row.state]].filter(Boolean).join(' · ');
  }
  const { role, actorId, phase, toolRound, httpRetryCount, emptyResponseRetry } = row?.callContext ?? {};
  return [roleNames[role] ?? role, actorId, phase, toolRound != null && `工具轮 ${toolRound}`,
    httpRetryCount && `重试 ${httpRetryCount}`, emptyResponseRetry && '空回重试', row?.model, statusNames[row?.state]].filter(Boolean).join(' · ');
}

function el(tag, attrs = {}, text = '') {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'className') node.className = v;
    else node.setAttribute(k, String(v));
  }
  if (text) node.textContent = text;
  return node;
}

function renderDiffPanelDom(container, diff) {
  container.replaceChildren();
  const vm = buildRequestDiffSummary(diff);

  const head = el('div', { className: 'rph-diff-head' });
  const laneTag = el('span', { className: 'rph-diff-chip', 'data-diff-lane': '' }, vm.laneLabel || '同岗位对比');
  const pair = el('span', { className: 'rph-diff-pair' }, `${vm.previousCallId.slice(-8)} → ${vm.callId.slice(-8)}`);
  head.append(laneTag, pair);
  container.append(head);

  // 1. Route changes
  const routeCard = el('div', {
    className: `rph-diff-card${vm.routeChanged ? ' is-highlight' : ''}`,
    'data-diff-route': vm.routeChanged ? 'changed' : 'same',
  });
  routeCard.append(el('div', { className: 'rph-diff-card-title' }, vm.routeChanged ? '路由已变更' : '路由与模型'));
  if (vm.routeChanged) {
    const changeList = el('div', { className: 'rph-diff-route-changes' });
    for (const line of vm.routeChanges) {
      changeList.append(el('span', { className: 'rph-diff-badge is-warn' }, line));
    }
    routeCard.append(changeList);
  }
  routeCard.append(el('div', { className: 'rph-diff-kv' }, `前次：${vm.routeBefore}`));
  routeCard.append(el('div', { className: 'rph-diff-kv' }, `当前：${vm.routeAfter}`));
  container.append(routeCard);

  // 2. Tokens & provider cache usage
  const tokenCard = el('div', { className: 'rph-diff-card', 'data-diff-tokens': '' });
  tokenCard.append(el('div', { className: 'rph-diff-card-title' }, 'Token 与供应商缓存用量'));
  const table = el('table', { className: 'rph-diff-table' });
  const thead = el('thead');
  const hrow = el('tr');
  for (const h of ['指标', '前次', '当前', '差值']) hrow.append(el('th', {}, h));
  thead.append(hrow);
  table.append(thead);
  const tbody = el('tbody');
  for (const row of vm.tokenRows) {
    const tr = el('tr', { 'data-token-unreported': row.unreported ? 'true' : 'false' });
    tr.append(
      el('td', {}, row.label),
      el('td', {}, row.beforeText),
      el('td', {}, row.afterText),
      el('td', {}, row.deltaText),
    );
    tbody.append(tr);
  }
  table.append(tbody);
  tokenCard.append(table);
  container.append(tokenCard);

  // 3. First difference & omitted image count
  const fdCard = el('div', { className: 'rph-diff-card', 'data-diff-first-diff': '' });
  fdCard.append(el('div', { className: 'rph-diff-card-title' }, '首个差异定位与图片摘要'));
  if (vm.firstDifference) {
    fdCard.append(el('div', { className: 'rph-diff-kv' },
      `最先变化位置：${vm.firstDifference.field}（第 ${vm.firstDifference.byteOffset} 字节处）`));
  } else {
    fdCard.append(el('div', { className: 'rph-diff-kv' }, '两次发送内容未发现文字差异'));
  }
  fdCard.append(el('div', { className: 'rph-diff-kv', 'data-diff-images': '' },
    `省略图片数：前次 ${vm.images.before} 张 → 当前 ${vm.images.after} 张`));
  fdCard.append(el('p', { className: 'rph-diff-note', 'data-diff-disclaimer': '' }, vm.disclaimer));
  container.append(fdCard);

  // 4. Added & removed plain-text segments
  const segWrap = el('div', { className: 'rph-diff-segments', 'data-diff-segments': '' });
  if (vm.partial) {
    segWrap.append(el('div', { className: 'rph-diff-warn', 'data-diff-partial-warning': '' }, vm.partialWarning));
  }
  const renderSide = (kind, title, side) => {
    const box = el('div', { className: `rph-diff-card rph-diff-side is-${kind}`, [`data-diff-${kind}`]: '' });
    const suffix = side.count > side.items.length ? `（展示前 ${side.items.length} 条）` : '';
    box.append(el('div', { className: 'rph-diff-card-title' }, `${title}：共 ${side.count} 段${suffix}`));
    if (!side.items.length) {
      box.append(el('div', { className: 'rph-diff-empty' }, '无变化段落'));
    } else {
      const list = el('ul', { className: 'rph-diff-list' });
      for (const item of side.items) {
        const li = el('li', { className: 'rph-diff-item' });
        if (item.role) li.append(el('span', { className: 'rph-diff-role' }, item.role));
        const txt = el('code', { className: 'rph-diff-text' });
        txt.textContent = item.text;
        li.append(txt);
        list.append(li);
      }
      box.append(list);
    }
    return box;
  };
  segWrap.append(
    renderSide('added', '新增段落', vm.added),
    renderSide('removed', '移除段落', vm.removed),
  );
  container.append(segWrap);
}

function renderDiffErrorDom(container, error) {
  container.replaceChildren();
  const code = typeof error === 'object' ? String(error?.code || '') : '';
  const box = el('div', { className: 'rph-diff-card is-error', 'data-diff-error': code || 'ERROR' });
  box.append(el('div', { className: 'rph-diff-card-title' }, code ? `无法对比（${code}）` : '无法对比'));
  box.append(el('div', { className: 'rph-diff-kv' }, formatRequestDiffError(error)));
  container.append(box);
}

function renderAtDryRunResultDom(container, result) {
  container.replaceChildren();
  const cache = result?.cache && typeof result.cache === 'object' ? result.cache : null;
  const staticPrefixBytes = result?.staticPrefixBytes ?? cache?.staticPrefixBytes ?? null;
  const ctx = result?.contextSelection && typeof result.contextSelection === 'object' ? result.contextSelection : null;
  const wb = result?.worldbook && typeof result.worldbook === 'object' ? result.worldbook : null;
  const messages = Array.isArray(result?.messages) ? result.messages : [];

  const summaryCard = el('div', { className: 'rph-diff-card', 'data-at-dry-run-cache': '' });
  summaryCard.append(el('div', { className: 'rph-diff-card-title' }, '发前内容组装与固定前缀统计'));
  if (staticPrefixBytes != null) {
    summaryCard.append(el('div', { className: 'rph-diff-kv' }, `固定前缀大小：${staticPrefixBytes} B`));
  }
  if (cache) {
    const pairs = Object.entries(cache)
      .filter(([k]) => k !== 'staticPrefixBytes')
      .map(([k, v]) => {
        if (k === 'staticShare' && Number.isFinite(v)) return `固定前缀占比：${(v * 100).toFixed(1)}%`;
        return `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`;
      });
    if (pairs.length) summaryCard.append(el('div', { className: 'rph-diff-kv' }, pairs.join(' · ')));
  }
  summaryCard.append(el('p', { className: 'rph-diff-note', 'data-at-dry-run-disclaimer': '' },
    '说明：以上仅为本地发前组装统计，不代表模型服务商的实际计费或缓存命中；本次模拟预览不扣费、不写入存档，也不会传入卡片脚本。'));
  container.append(summaryCard);

  if (ctx) {
    const ctxCard = el('div', { className: 'rph-diff-card', 'data-at-dry-run-context': '' });
    ctxCard.append(el('div', { className: 'rph-diff-card-title' }, '上下文选取（contextSelection）'));
    const code = el('code', { className: 'rph-diff-text' });
    code.textContent = pretty(ctx);
    ctxCard.append(code);
    container.append(ctxCard);
  }

  if (wb) {
    const wbCard = el('div', { className: 'rph-diff-card', 'data-at-dry-run-worldbook': '' });
    const hits = Array.isArray(wb.hits) ? wb.hits : [];
    const deferred = Array.isArray(wb.deferred) ? wb.deferred : [];
    const notDelivered = Array.isArray(wb.notDelivered) ? wb.notDelivered : [];
    wbCard.append(el('div', { className: 'rph-diff-card-title' },
      `世界书命中：命中 ${hits.length} 条 · 延迟 ${deferred.length} 条 · 未送达 ${notDelivered.length} 条`));
    const renderWbGroup = (label, items, attr) => {
      const box = el('div', { className: 'rph-diff-kv', [attr]: String(items.length) });
      box.append(el('div', { className: 'rph-diff-card-title' }, `${label}（${items.length}）`));
      if (!items.length) {
        box.append(el('div', { className: 'rph-diff-empty' }, '无'));
      } else {
        const ul = el('ul', { className: 'rph-diff-list' });
        for (const item of items) {
          const li = el('li', { className: 'rph-diff-item' });
          const title = item?.title || item?.comment || item?.id || item?.key || '条目';
          const posParts = [];
          if (item?.position !== undefined) posParts.push(`位置 ${item.position}`);
          if (item?.messageIndex !== undefined) posParts.push(`消息 #${item.messageIndex}`);
          if (item?.reason) posParts.push(`原因 ${item.reason}`);
          li.append(el('span', { className: 'rph-diff-role' }, posParts.join(' · ') || label));
          const txt = el('code', { className: 'rph-diff-text' });
          txt.textContent = typeof item === 'string' ? item : [title, item?.content || item?.text || ''].filter(Boolean).join('\n');
          li.append(txt);
          ul.append(li);
        }
        box.append(ul);
      }
      wbCard.append(box);
    };
    renderWbGroup('命中条目（hits）', hits, 'data-wb-hits');
    renderWbGroup('延迟条目（deferred）', deferred, 'data-wb-deferred');
    renderWbGroup('未送达条目（notDelivered）', notDelivered, 'data-wb-not-delivered');
    container.append(wbCard);
  }

  const msgCard = el('div', { className: 'rph-diff-card', 'data-at-dry-run-messages': String(messages.length) });
  msgCard.append(el('div', { className: 'rph-diff-card-title' }, `拟发主笔首包消息（共 ${messages.length} 条）`));
  if (!messages.length) {
    msgCard.append(el('div', { className: 'rph-diff-empty' }, '无消息'));
  } else {
    const list = el('ul', { className: 'rph-diff-list' });
    messages.forEach((msg, idx) => {
      const li = el('li', { className: 'rph-diff-item' });
      li.append(el('span', { className: 'rph-diff-role' }, `#${idx + 1} · ${msg?.role || 'unknown'}`));
      const txt = el('code', { className: 'rph-diff-text' });
      const content = Array.isArray(msg?.content)
        ? msg.content.map(b => b?.text ?? pretty(b)).join('\n')
        : String(msg?.content ?? '');
      txt.textContent = content;
      li.append(txt);
      list.append(li);
    });
    msgCard.append(list);
  }
  container.append(msgCard);
}

// Both clients open this outside the play surface so a streaming redraw cannot destroy the reader.
export function openPlayRequestInspector(api, memoryScope, options = {}) {
  const card = normalizeInspectorCardScope(memoryScope)
    || { runtimeId: memoryScope?.runtimeId, workId: memoryScope?.workId, sessionId: memoryScope?.sessionId, branchId: memoryScope?.branchId };
  const capabilities = api?.getBoot?.()?.capabilities;
  const canDiff = typeof options.canDiff === 'boolean'
    ? options.canDiff
    : capabilities?.requestInspectorDiff === true;
  const canAtDryRun = Boolean(
    card.runtimeId === 'agent-tavern' && (
      typeof options.canAtDryRun === 'boolean'
        ? options.canAtDryRun
        : capabilities?.atDryRun === true
    )
  );
  const canInspect = !capabilities || capabilities.requestInspector === true;
  if (!canInspect && !canAtDryRun) return;
  const getDryRunSnapshot = typeof options.getDryRunSnapshot === 'function' ? options.getDryRunSnapshot : () => null;
  const rpc = (method, extra = {}) => {
    if (typeof api?.requestInspector?.[method] === 'function') {
      return api.requestInspector[method]({ card, ...extra });
    }
    return api.rpc('requestInspector', method, { card, ...extra });
  };
  const inspectDryRun = (payload) => {
    if (typeof api?.atDryRun?.inspect === 'function') return api.atDryRun.inspect(payload);
    return api.rpc('atDryRun', 'inspect', payload);
  };
  const dialog = document.createElement('dialog');
  dialog.id = 'play-requests';
  dialog.setAttribute('aria-label', '实际请求');
  dialog.innerHTML = `<style>
    #play-requests{box-sizing:border-box;width:min(880px,95vw);max-width:95vw;height:min(850px,92dvh);max-height:92dvh;padding:clamp(12px,3vw,24px);margin:auto;font:14px/1.55 var(--font-ui,system-ui);overflow:hidden}
    #play-requests[open]{display:flex;flex-direction:column;gap:10px}
    #play-requests header{display:flex;align-items:center;gap:8px;flex-wrap:wrap}#play-requests strong{font-size:18px;margin-right:auto}
    #play-requests :is(select,button){min-width:0;max-width:100%;min-height:36px;border:1px solid var(--border-subtle,#bac4ce);background:var(--bg-surface,transparent);color:inherit;border-radius:10px;font:inherit;padding:5px 10px;cursor:pointer}
    #play-requests :disabled{opacity:.55;cursor:default}
    #play-requests [data-record]:enabled,#play-requests [data-action="diff-prev"]:enabled{color:var(--accent,#2864b7);border-color:currentColor}#play-requests small{font-size:13px;color:var(--text-muted,#576b83);overflow-wrap:anywhere}
    #play-requests pre{flex:1;min-height:60px;overflow:auto;overscroll-behavior:contain;padding:14px;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;text-align:left;user-select:text;font:13.5px/1.7 var(--font-mono,ui-monospace,monospace);border-radius:10px;color:inherit}
    #play-requests [data-call]{flex:1 1 230px}
    #play-requests .rph-diff-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 8px;border:1px solid var(--border-subtle,#bac4ce);border-radius:10px;background:var(--bg-surface,transparent)}
    #play-requests .rph-diff-bar select{flex:1 1 170px}
    #play-requests .rph-lane-pill,#play-requests .rph-diff-chip{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:12px;border:1px solid var(--border-subtle,#bac4ce);background:var(--bg-elevated,transparent);color:var(--text-muted,#576b83);max-width:100%;overflow-wrap:anywhere}
    #play-requests [data-diff-panel]{flex:1;min-height:60px;overflow:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:10px;padding:2px 0;text-align:left}
    #play-requests .rph-diff-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
    #play-requests .rph-diff-pair{font:12px/1.4 var(--font-mono,ui-monospace,monospace);color:var(--text-muted,#576b83)}
    #play-requests .rph-diff-card{padding:10px 12px;border-radius:10px;border:1px solid var(--border-subtle,#bac4ce);background:var(--bg-surface,transparent);display:flex;flex-direction:column;gap:6px}
    #play-requests .rph-diff-card.is-highlight{border-color:var(--accent,#2864b7)}
    #play-requests .rph-diff-card.is-error{border-color:#c64343}
    #play-requests .rph-diff-card-title{font-weight:600;font-size:13.5px}
    #play-requests .rph-diff-route-changes{display:flex;flex-wrap:wrap;gap:6px}
    #play-requests .rph-diff-badge.is-warn{display:inline-flex;padding:2px 8px;border-radius:6px;font-size:12px;border:1px solid var(--accent,#2864b7);color:var(--accent,#2864b7)}
    #play-requests .rph-diff-kv{font-size:13px;overflow-wrap:anywhere}
    #play-requests .rph-diff-note{margin:4px 0 0;font-size:12px;color:var(--text-muted,#576b83);overflow-wrap:anywhere}
    #play-requests .rph-diff-warn{padding:8px 10px;border-radius:8px;border:1px solid var(--accent,#2864b7);font-size:12.5px;overflow-wrap:anywhere}
    #play-requests .rph-diff-table{width:100%;border-collapse:collapse;font-size:12.5px;table-layout:fixed}
    #play-requests .rph-diff-table :is(th,td){padding:5px 6px;border-bottom:1px solid var(--border-subtle,#bac4ce);text-align:left;overflow-wrap:anywhere}
    #play-requests .rph-diff-table th{color:var(--text-muted,#576b83);font-weight:500}
    #play-requests .rph-diff-segments{display:flex;flex-direction:column;gap:8px}
    #play-requests .rph-diff-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
    #play-requests .rph-diff-item{display:flex;align-items:flex-start;gap:6px;flex-wrap:wrap;padding:6px 8px;border-radius:8px;border:1px solid var(--border-subtle,#bac4ce)}
    #play-requests .rph-diff-role{font-size:11.5px;padding:1px 6px;border-radius:6px;border:1px solid var(--border-subtle,#bac4ce);color:var(--text-muted,#576b83);flex:none}
    #play-requests .rph-diff-text{font:12.5px/1.55 var(--font-mono,ui-monospace,monospace);white-space:pre-wrap;overflow-wrap:anywhere;flex:1 1 180px;user-select:text}
    #play-requests .rph-diff-empty{font-size:12.5px;color:var(--text-muted,#576b83)}
    #play-requests .rph-inspector-tabs{display:flex;gap:8px;flex-wrap:wrap}
    #play-requests .rph-inspector-tab.is-active{color:var(--accent,#2864b7);border-color:currentColor;font-weight:600}
    #play-requests [data-at-dry-run-panel]{flex:1;min-height:60px;overflow:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:10px;text-align:left}
    #play-requests .rph-dryrun-form{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end}
    #play-requests .rph-dryrun-form textarea{flex:1 1 240px;min-height:54px;max-height:140px;padding:8px 10px;border-radius:10px;border:1px solid var(--border-subtle,#bac4ce);background:var(--bg-surface,transparent);color:inherit;font:inherit;resize:vertical}
    #play-requests [data-live-panel],#play-requests [data-live-actions]{display:contents}
    #play-requests [hidden]{display:none}
    </style><header><strong>模型实收内容检查</strong><span data-live-actions><button data-record disabled>读取中</button><button data-refresh>刷新</button></span><button data-close>关闭</button></header>
    <div class="rph-inspector-tabs" data-inspector-tabs ${canAtDryRun && canInspect ? '' : 'hidden'}><button type="button" class="rph-inspector-tab is-active" data-inspector-tab="live">已发请求记录</button><button type="button" class="rph-inspector-tab" data-inspector-tab="dry-run">发前模拟预览（不扣费）</button></div>
    <div data-live-panel>
    <small data-live-hint>仅记录本存档当前分支，可能包含剧透内容。关闭窗口仍会记录，停止或退出后自动清空。最多保留最近 64 笔（≤16 MB），不含图片原图。</small>
    <header data-live-controls hidden><select data-call aria-label="选择操作与岗位"></select><select data-format aria-label="查看方式"><option value="messages">消息顺序</option><option value="json">完整 JSON</option><option value="details">调用明细</option></select></header>
    <div class="rph-diff-bar" data-diff-bar hidden><span class="rph-lane-pill" data-lane-badge></span><button type="button" data-action="diff-prev">对比上一轮差异</button><select data-diff-previous aria-label="选择对比的更早同岗位请求"></select><button type="button" data-action="diff-close" hidden>返回正文</button></div>
    <small role="status" data-live-status></small><pre tabindex="0"></pre><section data-diff-panel tabindex="0" hidden></section>
    </div>
    <section data-at-dry-run-panel hidden>
      <small>不扣费模拟本轮实际会发给模型的内容（对话上下文、世界书命中与未送达情况、固定前缀统计），不调用模型、不扣费、不写入存档。</small>
      <div class="rph-dryrun-form">
        <textarea data-at-dry-run-input placeholder="输入拟发送的测试台词（非空）…"></textarea>
        <button type="button" data-action="run-at-dry-run">生成模拟预览</button>
      </div>
      <div data-at-dry-run-error hidden></div>
      <div data-at-dry-run-result></div>
    </section>`;
  const find = selector => dialog.querySelector(selector);
  const toggle = find('[data-record]'), refresh = find('[data-refresh]'), calls = find('[data-call]');
  const format = find('[data-format]'), status = find('[data-live-status]'), text = find('pre');
  const livePanel = find('[data-live-panel]'), liveActions = find('[data-live-actions]'), liveControls = find('[data-live-controls]');
  const diffBar = find('[data-diff-bar]'), laneBadge = find('[data-lane-badge]');
  const diffPrevBtn = find('[data-action="diff-prev"]'), diffPrevSelect = find('[data-diff-previous]');
  const diffCloseBtn = find('[data-action="diff-close"]'), diffPanel = find('[data-diff-panel]');
  const tabLiveBtn = find('[data-inspector-tab="live"]'), tabDryRunBtn = find('[data-inspector-tab="dry-run"]');
  const dryRunPanel = find('[data-at-dry-run-panel]'), dryRunInput = find('[data-at-dry-run-input]');
  const dryRunBtn = find('[data-action="run-at-dry-run"]'), dryRunError = find('[data-at-dry-run-error]');
  const dryRunResult = find('[data-at-dry-run-result]');
  let generation = 0, dryGeneration = 0, enabled, rows = [], json = null;
  const selected = () => rows.find(row => row.callId === calls.value);

  function exitDiffMode() {
    diffPrevBtn.disabled = diffPrevSelect.disabled = false;
    diffPanel.hidden = true;
    diffCloseBtn.hidden = true;
    text.hidden = false;
  }

  function syncDiffToolbar() {
    const row = selected();
    const comparable = Boolean(canDiff && row && isComparableCall(row));
    diffBar.hidden = !comparable;
    if (!comparable) {
      diffPrevSelect.replaceChildren();
      laneBadge.textContent = '';
      return;
    }
    laneBadge.textContent = formatLaneLabel(row.lane);
    const prevValue = diffPrevSelect.value;
    diffPrevSelect.replaceChildren();
    diffPrevSelect.append(new Option('自动：上一可比轮次', ''));
    const candidates = findComparablePreviousCalls(rows, row.callId);
    for (const cand of candidates) {
      const stamp = cand.startedAt ? new Date(cand.startedAt).toLocaleTimeString() : '';
      const tag = (cand.roundId || cand.callId || '').slice(-6);
      const label = [stamp, tag, cand.model].filter(Boolean).join(' · ');
      diffPrevSelect.append(new Option(label, cand.callId));
    }
    if (prevValue && candidates.some(c => c.callId === prevValue)) {
      diffPrevSelect.value = prevValue;
    }
  }

  function display() {
    exitDiffMode();
    if (format.value === 'details') text.textContent = pretty(selected());
    else if (selected()?.oversized) text.textContent = '请求超过 16 MiB，未保存正文。可切换到调用明细。';
    else if (json) text.textContent = format.value === 'json' ? pretty(JSON.parse(json)) : readMessages(JSON.parse(json));
    text.scrollTop = 0;
  }

  async function runDiff(explicitPrevId) {
    const row = selected();
    if (!canDiff || !row || !isComparableCall(row)) return;
    const id = ++generation;
    const previousCallId = explicitPrevId !== undefined
      ? (explicitPrevId || undefined)
      : (diffPrevSelect.value || undefined);
    text.hidden = true;
    diffPanel.hidden = false;
    diffCloseBtn.hidden = false;
    diffPrevBtn.disabled = diffPrevSelect.disabled = true;
    diffPanel.replaceChildren(el('div', { className: 'rph-diff-empty' }, '正在计算同岗位差异…'));
    try {
      const result = await rpc('diff', {
        callId: row.callId,
        ...(previousCallId ? { previousCallId } : {}),
      });
      if (id !== generation) return;
      renderDiffPanelDom(diffPanel, result);
      diffPanel.scrollTop = 0;
    } catch (error) {
      if (id !== generation) return;
      renderDiffErrorDom(diffPanel, error);
    } finally {
      if (id === generation) diffPrevBtn.disabled = diffPrevSelect.disabled = false;
    }
  }

  async function read() {
    const id = ++generation, row = selected();
    json = null;
    syncDiffToolbar();
    exitDiffMode();
    if (!row) return;
    const usage = row.usage || {};
    const prompt = promptTokenCount(row);
    const hit = prompt > 0 && usage.cacheReadTokens != null ? (100 * usage.cacheReadTokens / prompt).toFixed(1) + '%' : '—';
    const time = ms => ms == null ? '—' : `${(ms / 1000).toFixed(2)}s`;
    status.textContent = `${row.provider} / ${row.api} · 首字 ${time(row.firstTextMs)} · 耗时 ${time(row.elapsedMs)} · 输入 ${prompt ?? '—'} / 输出 ${usage.outputTokens ?? '—'} / 推理 ${usage.reasoningTokens ?? '—'} Token · 缓存读取 ${usage.cacheReadTokens ?? '—'} / 创建 ${usage.cacheWriteTokens ?? '—'} · 命中率 ${hit}${row.errorCode ? ` · ${row.errorCode}` : ''}`;
    text.textContent = '正在读取…';
    try {
      const data = await rpc('read', { callId: row.callId });
      if (id === generation) { json = data.json; display(); }
    } catch (error) { if (id === generation) text.textContent = error.message; }
  }

  async function load(method) {
    const id = ++generation;
    const old = calls.value;
    liveControls.hidden = diffBar.hidden = true;
    exitDiffMode();
    diffPanel.replaceChildren();
    diffPrevSelect.replaceChildren();
    calls.replaceChildren();
    text.textContent = status.textContent = '';
    rows = [];
    json = null;
    enabled = undefined;
    toggle.hidden = false;
    toggle.textContent = '读取中';
    toggle.disabled = refresh.disabled = calls.disabled = true;
    try {
      const data = await rpc(method);
      if (id !== generation) return;
      enabled = data.enabled;
      rows = data.calls;
      toggle.textContent = enabled ? '停止并清空' : '开始记录';
      const groups = new Map();
      for (const row of rows.toReversed()) {
        const key = row.roundId ?? row.callId;
        if (!groups.has(key)) {
          const group = document.createElement('optgroup');
          group.label = `${new Date(row.startedAt).toLocaleTimeString()} · ${key.slice(-8)}`;
          calls.append(group); groups.set(key, group);
        }
        groups.get(key).append(new Option(callTitle(row), row.callId));
      }
      if (rows.some(row => row.callId === old)) calls.value = old;
      liveControls.hidden = !rows.length;
      if (!rows.length) {
        status.textContent = enabled ? '记录中' : '记录已关闭';
        text.textContent = enabled ? '关闭此窗口，发送一条消息后再回来查看。' : '开始记录后，可查看每个岗位实际发出的消息、工具和生成参数。';
      }
    } catch (error) {
      if (id === generation) {
        enabled = undefined;
        status.textContent = error.message;
      }
      return;
    } finally {
      if (id === generation) {
        refresh.disabled = calls.disabled = false;
        toggle.hidden = toggle.disabled = enabled === undefined;
      }
    }
    if (rows.length) await read();
  }

  function switchTab(nextTab) {
    const isDry = canAtDryRun && (nextTab === 'dry-run' || !canInspect);
    tabLiveBtn.classList.toggle('is-active', !isDry);
    tabDryRunBtn.classList.toggle('is-active', isDry);
    livePanel.hidden = liveActions.hidden = isDry;
    dryRunPanel.hidden = !isDry;
    if (!isDry && generation === 0) void load('list');
  }

  async function runAtDryRun() {
    if (!canAtDryRun) return;
    dryRunError.hidden = true;
    dryRunError.replaceChildren();
    let req;
    try {
      req = buildAtDryRunRequest(getDryRunSnapshot(), dryRunInput.value);
    } catch (error) {
      const box = el('div', { className: 'rph-diff-card is-error', 'data-at-dry-run-error-code': error?.code || 'INVALID' });
      box.append(el('div', { className: 'rph-diff-kv' }, formatAtDryRunError(error)));
      dryRunError.replaceChildren(box);
      dryRunError.hidden = false;
      dryRunResult.replaceChildren();
      return;
    }
    const id = ++dryGeneration;
    dryRunBtn.disabled = true;
    dryRunResult.replaceChildren(el('div', { className: 'rph-diff-empty' }, '正在执行本地零扣费干跑…'));
    try {
      const result = await inspectDryRun(req);
      if (id !== dryGeneration) return;
      renderAtDryRunResultDom(dryRunResult, result);
      dryRunPanel.scrollTop = 0;
    } catch (error) {
      if (id !== dryGeneration) return;
      const code = String(error?.code || 'ERROR');
      dryRunResult.replaceChildren();
      const box = el('div', { className: 'rph-diff-card is-error', 'data-at-dry-run-error-code': code });
      box.append(el('div', { className: 'rph-diff-card-title' }, `干跑未完成（${code}）`));
      box.append(el('div', { className: 'rph-diff-kv' }, formatAtDryRunError(error)));
      dryRunError.replaceChildren(box);
      dryRunError.hidden = false;
    } finally {
      if (id === dryGeneration) dryRunBtn.disabled = false;
    }
  }

  toggle.onclick = () => {
    if (enabled !== undefined) void load(enabled ? 'stop' : 'start');
  };
  refresh.onclick = () => load('list');
  calls.onchange = read;
  format.onchange = display;
  diffPrevBtn.onclick = () => void runDiff();
  diffPrevSelect.onchange = () => void runDiff(diffPrevSelect.value || undefined);
  diffCloseBtn.onclick = () => display();
  if (tabLiveBtn) tabLiveBtn.onclick = () => switchTab('live');
  if (tabDryRunBtn) tabDryRunBtn.onclick = () => switchTab('dry-run');
  dryRunInput.oninput = () => {
    dryGeneration++;
    dryRunError.hidden = true;
    dryRunResult.replaceChildren();
    dryRunBtn.disabled = false;
  };
  if (dryRunBtn) dryRunBtn.onclick = () => void runAtDryRun();
  find('[data-close]').onclick = () => dialog.close();
  dialog.onkeydown = event => event.stopPropagation();
  dialog.onclose = () => { generation++; dryGeneration++; dialog.remove(); };
  registerModalSurface(dialog, { variant: 'reader' });
  document.body.append(dialog);
  if (canAtDryRun && typeof options.initialText === 'string') dryRunInput.value = options.initialText;
  switchTab(options.initialTab);
  dialog.showModal();
}
