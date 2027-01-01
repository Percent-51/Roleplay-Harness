import { registerModalSurface } from './modal-surface.mjs';

const scopeKeys = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];

/** A player reader, independent of the author's document and script grants. */
export function createPlayWorldbook(read, current) {
  let active;
  function binding() {
    const { card, snapshot } = current() ?? {};
    const scope = snapshot?.memoryScope;
    const identity = snapshot?.stShellState?.cardIdentity ?? snapshot?.cardUiIdentity;
    if (!read || !card || !scope || !identity?.cardRevision || !['agent-tavern', 'sillytavern'].includes(scope.runtimeId) ||
        !['runtimeId', 'workId', 'sessionId'].every(key => scope[key] === card[key] && scope[key] === snapshot[key]) ||
        !['runtimeId', 'workspaceId', 'workId'].every(key => identity[key] === scope[key])) return;
    return { scope: { ...scope }, cardRevision: identity.cardRevision };
  }
  function close() {
    if (!active) return;
    const { dialog } = active;
    active = undefined; dialog.close(); dialog.remove();
  }
  function replyKey() {
    const reply = current()?.snapshot?.messages?.findLast(row => row.role === 'assistant');
    return reply && JSON.stringify([reply.messageId, reply.swipeId, reply.revisions?.length]);
  }
  function sync() {
    const now = binding();
    if (active && (!now || active.cardRevision !== now.cardRevision || scopeKeys.some(key => now.scope[key] !== active.scope[key]) ||
      active.recent && active.reply !== replyKey())) close();
    return Boolean(now);
  }
  function open() {
    close();
    const source = binding();
    if (!source) return;
    const dialog = document.createElement('dialog');
    active = { ...source, dialog };
    dialog.id = 'play-worldbook';
    dialog.setAttribute('aria-labelledby', 'play-worldbook-title');
    dialog.innerHTML = `<style>
      #play-worldbook{box-sizing:border-box;margin:auto;padding:clamp(14px,3vw,26px);width:min(760px,96vw);max-width:96vw;height:min(810px,92dvh);max-height:92dvh;font:15px/1.6 var(--font-ui,system-ui)}
      #play-worldbook[open]{display:flex;flex-direction:column;gap:12px}#play-worldbook [hidden]{display:none!important}
      #play-worldbook :is(header,form,footer){display:flex;gap:8px;align-items:center}#play-worldbook h2{font-size:19px;margin:0 auto 0 0}
      #play-worldbook :is(input,select,button){min-width:0;min-height:40px;font:inherit;color:inherit;background:var(--bg-surface,transparent);border:1px solid var(--border-subtle,#9faebd);border-radius:10px;padding:5px 10px}
      #play-worldbook button{cursor:pointer}#play-worldbook :disabled{opacity:.45;cursor:default}
      #play-worldbook form{flex-wrap:wrap}#play-worldbook select{max-width:36%}#play-worldbook input[type=search]{flex:1 1 150px}#play-worldbook [type=submit]{background:var(--accent,#2864b7);color:var(--accent-fg,white);border-color:transparent}
      #play-worldbook [role=group]{display:flex;flex-basis:100%;gap:8px;border-bottom:1px solid var(--border-subtle,#bbc4d2)}
      #play-worldbook [data-book-mode]{border:0;border-radius:0;border-bottom:3px solid transparent}#play-worldbook [data-book-mode][aria-pressed=true]{border-color:var(--accent,#2864b7);font-weight:650}
      #play-worldbook small,#play-worldbook [role=status]{display:block;font-size:13px;color:var(--text-secondary,#59677b);overflow-wrap:anywhere}
      #play-worldbook :is(section,article){min-height:0;flex:1;overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere}
      #play-worldbook [data-entry]{display:block;width:100%;padding:13px 6px;text-align:left;border:0;border-radius:0;border-bottom:1px solid var(--border-subtle,#bbc4d2)}
      #play-worldbook [data-entry]:hover,#play-worldbook [data-entry]:focus-visible{background:color-mix(in srgb,var(--accent,#2864b7) 8%,transparent)}
      #play-worldbook [data-entry] strong{display:block;line-height:1.55;margin-bottom:4px}#play-worldbook footer{justify-content:space-between}
      #play-worldbook [type=number]{width:4.5em;padding:4px 6px;text-align:center}#play-worldbook article{user-select:text;line-height:1.85}#play-worldbook h3{margin:0 0 6px;font-size:18px}#play-worldbook p{margin:14px 0 0;white-space:pre-wrap}
      @media(max-width:520px){#play-worldbook select{flex-basis:100%;max-width:100%}#play-worldbook :is(input,select){font-size:16px}#play-worldbook footer{gap:4px}#play-worldbook footer button{padding-inline:7px}}
    </style>
    <header><h2 id="play-worldbook-title">当前作品世界书</h2><button data-close type="button">关闭</button></header>
    <form><div role="group" aria-label="查阅范围"><button type="button" data-book-mode="all" aria-pressed="true">全书</button><button type="button" data-book-mode="recent" aria-pressed="false">本轮引用</button></div>
      <select aria-label="分类" hidden></select><input type="search" aria-label="搜索标题或正文" placeholder="搜索标题或正文"><button type="submit">搜索</button></form>
    <div role="status"></div><section aria-label="世界书目录"></section>
    <footer hidden><button data-prev>上一页</button><label>第 <input type="number" min="1" aria-label="页码"> / <span></span> 页</label><button data-next>下一页</button></footer>
    <button data-back hidden>返回目录</button><article tabindex="0" hidden><h3></h3><small></small><p></p></article>`;
    const find = selector => dialog.querySelector(selector);
    const form = find('form'), search = find('[type=search]'), category = find('select'), status = find('[role=status]');
    const list = find('section'), detail = find('article'), back = find('[data-back]'), footer = find('footer');
    const previous = find('[data-prev]'), next = find('[data-next]'), page = find('[type=number]');
    let generation = 0, offset = 0, pageSize, query = '', recent = false, listStatus, savedTop, selected;
    function showList() {
      ++generation; form.hidden = list.hidden = false; detail.hidden = back.hidden = true;
      footer.hidden = Number(page.max) <= 1; status.textContent = listStatus;
      selected?.focus({ preventScroll: true }); list.scrollTop = savedTop;
    }
    async function request(params, receive) {
      const sequence = ++generation;
      const live = () => sequence === generation && sync() && active?.dialog === dialog;
      if (!live()) return;
      status.textContent = '读取中…';
      try {
        const result = await read({ ...source, ...params });
        if (live()) receive(result);
      } catch (error) {
        if (live()) status.textContent = error.message || '无法读取当前作品世界书';
      }
    }
    const headingParts = row => [...new Set([row.name, row.title, row.subtitle, row.era].filter(Boolean))];
    function showDetail(button, index) {
      savedTop = list.scrollTop; selected = button;
      list.hidden = form.hidden = footer.hidden = true; back.hidden = false; back.focus();
      request({ index }, row => {
        status.textContent = row.category;
        const parts = headingParts(row);
        find('h3').textContent = parts.join(' · ');
        find('article small').textContent = [parts.includes(row.comment) ? '' : row.comment, row.enabled ? '' : '已停用'].filter(Boolean).join(' · ');
        find('p').textContent = row.content; detail.hidden = false; detail.scrollTop = 0;
      });
    }
    function describeList({ recorded, total, categories }) {
      if (recent && !recorded) return '暂无本轮引用记录';
      if (total) return `${total.toLocaleString()} 条 · ${recent ? '本轮发给主笔的原书条目 · ' : ''}可能含剧透`;
      if (categories.length) return '未找到匹配的条目';
      return recent ? '本轮没有可查阅的直接引用' : '本作品没有可查阅的世界书条目';
    }
    function load(start) {
      const filter = category.selectedIndex > 0 ? category.value : undefined;
      list.replaceChildren(); footer.hidden = true;
      request({ query, category: filter, offset: start, ...(recent && { recent: true }) }, result => {
        if (recent && typeof result.recorded !== 'boolean') throw new Error('无法确认本轮引用记录');
        const { total, items, categories } = result;
        offset = start; pageSize = result.pageSize;
        category.replaceChildren(new Option('全部分类', ''));
        for (const { name, count } of categories) category.add(new Option(`${name || '未分类'} (${count})`, name, false, name === filter));
        category.hidden = categories.length <= 1 && !categories[0]?.name;
        listStatus = describeList(result);
        status.textContent = listStatus;
        for (const row of items) {
          const button = document.createElement('button'); button.dataset.entry = row.index;
          const heading = document.createElement('strong'), excerpt = document.createElement('small');
          heading.textContent = headingParts(row).join(' · ');
          excerpt.textContent = [row.enabled ? '' : '已停用', row.category, row.excerpt].filter(Boolean).join(' · ');
          button.append(heading, excerpt); button.onclick = () => showDetail(button, row.index); list.append(button);
        }
        list.scrollTop = 0;
        page.max = Math.ceil(total / pageSize); page.value = offset / pageSize + 1; find('footer span').textContent = page.max;
        footer.hidden = total <= pageSize; previous.disabled = !offset; next.disabled = offset + pageSize >= total;
      });
    }
    const modes = form.querySelectorAll('[data-book-mode]');
    for (const button of modes) button.onclick = () => {
      const nextRecent = button.dataset.bookMode === 'recent';
      if (recent === nextRecent) return;
      recent = nextRecent;
      active.recent = recent; active.reply = replyKey();
      for (const mode of modes) mode.setAttribute('aria-pressed', String(mode === button));
      category.replaceChildren(); category.hidden = true;
      query = search.value.trim(); load(0);
    };
    form.onsubmit = event => { event.preventDefault(); query = search.value.trim(); load(0); };
    search.onsearch = () => { if (!search.value && query) { query = ''; load(0); } };
    category.onchange = () => { query = search.value.trim(); load(0); };
    previous.onclick = () => load(offset - pageSize); next.onclick = () => load(offset + pageSize);
    page.onchange = () => {
      if (page.value && page.validity.valid) load((page.valueAsNumber - 1) * pageSize);
      else page.value = offset / pageSize + 1;
    };
    page.onkeydown = event => { if (event.key === 'Enter') page.blur(); };
    back.onclick = showList; find('[data-close]').onclick = close;
    active.back = () => { if (back.hidden) close(); else showList(); };
    dialog.oncancel = event => { event.preventDefault(); active.back(); };
    dialog.onkeydown = event => event.stopPropagation();
    registerModalSurface(dialog, {
      variant: 'reader',
      onBack: () => {
        if (!back.hidden) { showList(); return true; }
        return false;
      },
    });
    document.body.append(dialog); dialog.showModal(); load(0);
  }
  return { open, close, sync, back() { if (!active) return false; active.back(); return true; } };
}
