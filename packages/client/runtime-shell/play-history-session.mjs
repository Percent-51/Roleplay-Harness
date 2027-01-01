// SPDX-License-Identifier: AGPL-3.0
// A reading window owns no executable card state. Use only the host's text projection.
const LW = 'cooperative-rp-runtime';

export function draftKey(snapshot, fallback) {
  return snapshot?.sessionId ? JSON.stringify([snapshot.runtimeId, snapshot.workId, snapshot.sessionId,
    snapshot.opening?.id, snapshot.branchId, snapshot.memoryScope?.branchId]) : fallback;
}

function readingBinding(snapshot) {
  return snapshot?.protocol === 'lwn/v1' ? snapshot.historyBinding : snapshot?.archiveBinding;
}

function scopeKey(snapshot) {
  const { bindingId, scope } = readingBinding(snapshot) || {};
  return JSON.stringify([draftKey(snapshot), bindingId, scope?.workspaceId, scope?.runtimeId,
    scope?.workId, scope?.sessionId, scope?.branchId]);
}

export function createPlayNavigation() {
  let epoch = 0, identity, revision, reader;
  const invalidate = () => {
    epoch++;
    reader?.close();
    reader = null;
  };
  return {
    invalidate,
    attach(dialog) {
      reader?.close();
      reader = dialog;
    },
    bind(snapshot) {
      const next = scopeKey(snapshot);
      const changed = identity !== next;
      if (changed || revision !== snapshot?.revision) invalidate();
      identity = next;
      revision = snapshot?.revision;
      return changed;
    },
    capture() {
      const generation = epoch;
      return () => generation === epoch;
    }
  };
}

export function historyInput(snapshot) {
  const { bindingId, scope } = readingBinding(snapshot) || {};
  if (!bindingId || !scope || snapshot.revision == null || scope.sessionId !== snapshot.sessionId ||
      scope.workId !== snapshot.workId || scope.runtimeId !== snapshot.runtimeId) return null;
  const input = { bindingId, scope, expectedRevision: String(snapshot.revision) };
  if (snapshot.protocol === 'lwn/v1') {
    if (scope.runtimeId !== LW || !scope.branchId || scope.branchId !== snapshot.branchId ||
        !['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].every(key => scope[key] && scope[key] === snapshot.memoryScope?.[key])) return null;
  } else if (scope.runtimeId === LW) {
    if (!snapshot.opening?.id || !snapshot.branchId) return null;
    Object.assign(input, { openingId: snapshot.opening.id, branchId: snapshot.branchId });
  }
  return input;
}

export function supportsHistory(caps, method, snapshot) {
  return Array.isArray(caps?.[method]) && caps[method].includes(snapshot?.runtimeId) && Boolean(historyInput(snapshot));
}

export function readingButtons(caps, snapshot, className) {
  return [['historyPage', '按轮回看'], ['branchTree', '存档与分支']].map(([method, label]) =>
    supportsHistory(caps, method, snapshot) ? `<button type="button" class="${className}" data-action="play-read-archive" data-read-method="${method}">${label}</button>` : '').join('');
}

function verifyHeader(input, value) {
  const { runtimeId, workId, sessionId, branchId } = input.scope;
  if (value?.runtimeId !== runtimeId || value.workId !== workId || value.sessionId !== sessionId ||
      value.branchId !== (input.branchId ?? branchId) || value.openingId !== (input.openingId ?? null)) {
    throw Object.assign(new Error('当前档案已变化'), { code: 'PLAY_SCOPE_INVALID' });
  }
  if (value.revision !== input.expectedRevision) throw Object.assign(new Error('请重新读取原档'), { code: 'REVISION_STALE' });
}

export function createHistoryWindow(play, snapshot, current) {
  const input = historyInput(snapshot);
  const pages = [];
  let busy = false;
  return {
    async load(direction) {
      if (!current() || busy || !input) return;
      const first = pages[0], last = pages.at(-1);
      const before = direction === 'before';
      if (first && !(before ? first.hasMoreBefore : last.hasMoreAfter)) return;
      const cursor = !first ? {} : before ? { beforeTurn: first.firstTurn } : { afterTurn: last.lastTurn };
      busy = true;
      try {
        const page = await play.historyPage({ ...input, ...cursor, limit: 30 });
        if (!current()) return;
        verifyHeader(input, page);
        if (before) pages.unshift(page); else pages.push(page);
        if (pages.length > 3) {
          if (before) pages.pop(); else pages.shift();
        }
        const rows = new Map();
        // A window is bound to exactly one identity, even if two saves reuse message IDs.
        for (const part of pages) for (const row of part.messages) {
          rows.set(JSON.stringify([row.turnNumber, row.messageId]), row);
        }
        return { messages: [...rows.values()], first: pages[0], last: pages.at(-1) };
      } finally { busy = false; }
    }
  };
}

export function openArchiveReader({ play, snapshot, method, select, reload, onError }) {
  const input = historyInput(snapshot);
  if (!input) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'modal-dialog';
  dialog.dataset.archiveReader = method;
  dialog.style.cssText = 'width:min(46rem,94vw);max-height:88dvh;overflow:auto;overflow-wrap:anywhere';
  dialog.innerHTML = '<div class="modal-body"><button type="button" class="btn-secondary">返回游玩</button><h3></h3><section></section></div>';
  dialog.querySelector('.modal-body').style.overflow = 'visible';
  const body = dialog.querySelector('section');
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  play.navigation.attach(dialog);
  const valid = play.navigation.capture();
  const current = () => valid() && dialog.open;
  document.body.append(dialog);
  dialog.showModal();
  const title = dialog.querySelector('h3');
  title.textContent = '正在读取…';
  const button = (label, run) => {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'btn-secondary';
    node.style.cssText = 'display:block;white-space:normal;max-width:100%;overflow-wrap:anywhere';
    node.textContent = label;
    node.onclick = run;
    body.append(node);
    return node;
  };
  const fail = error => {
    if (!current()) return;
    body.replaceChildren();
    title.textContent = '暂时无法读取，请返回游玩后重试。';
    if (['REVISION_STALE', 'PLAY_ARCHIVE_RETIRED', 'PLAY_SCOPE_INVALID'].includes(error.code)) {
      title.textContent = '存档已经变化，请先刷新当前进度。';
      button('重新读取当前存档', () => { dialog.close(); void reload().catch(onError); });
    }
  };
  if (method === 'branchTree') {
    void play.branchTree(input).then(tree => {
      if (!current()) return;
      verifyHeader(input, tree);
      title.textContent = '存档与分支';
      const seen = new Set();
      for (const row of tree.branches) {
        const key = JSON.stringify([row.sessionId, row.branchId]);
        if (seen.has(key)) continue;
        seen.add(key);
        const parent = row.parentSessionId || row.parentBranchId
          ? `${row.parentSessionId ?? '—'} / ${row.parentBranchId ?? '—'} · 第 ${row.forkTurn ?? '—'} 轮` : '未记录';
        const swipe = row.forkSwipeId == null ? '' : ` · 候选 #${row.forkSwipeId + 1}`;
        const node = button(`${row.active ? '当前 · ' : ''}${row.sessionId} / ${row.branchId} · ${row.turnCount ?? '—'} 轮 · 来源：${parent}${swipe} · 修订 ${row.revision ?? "未记录"} · 保存于 ${row.updatedAt ?? "未记录"}`, () => {
          if (!current()) return;
          dialog.close();
          void select(row).catch(onError);
        });
        node.dataset.branchKey = key;
        node.disabled = row.active || (snapshot.runtimeId === LW && (row.sessionId !== snapshot.sessionId || row.openingId !== (input.openingId ?? null)));
      }
    }).catch(fail);
    return;
  }
  const reader = createHistoryWindow(play, snapshot, current);
  async function draw(direction) {
    try {
      const result = await reader.load(direction);
      if (!result || !current()) return;
      const top = dialog.getBoundingClientRect().top;
      const anchor = [...body.querySelectorAll('article')].find(node => {
        const rect = node.getBoundingClientRect();
        return rect.bottom > top && rect.top < top + dialog.clientHeight;
      });
      const offset = anchor?.getBoundingClientRect().top;
      body.replaceChildren();
      title.textContent = `按轮回看 · 共 ${result.last.totalTurns} 轮（只读）`;
      if (result.first.hasMoreBefore) button('更早的轮次', () => draw('before')).dataset.page = 'before';
      let retained;
      for (const row of result.messages) {
        const article = document.createElement('article');
        article.dataset.historyKey = JSON.stringify([row.turnNumber, row.messageId]);
        article.style.whiteSpace = 'pre-wrap';
        article.textContent = `第 ${row.turnNumber} 轮 · ${row.role === 'user' ? '玩家' : '回复'}${row.hiddenFromContext ? '（已隐藏）' : ''}\n${row.text}`;
        if (article.dataset.historyKey === anchor?.dataset.historyKey) retained = article;
        body.append(article);
      }
      if (result.last.hasMoreAfter) button('更晚的轮次', () => draw('after')).dataset.page = 'after';
      if (retained) dialog.scrollTop += retained.getBoundingClientRect().top - offset;
      else dialog.scrollTop = direction === 'after' ? dialog.scrollHeight : 0;
    } catch (error) { fail(error); }
  }
  void draw();
}
