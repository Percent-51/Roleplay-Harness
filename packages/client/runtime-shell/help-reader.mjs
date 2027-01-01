import showdown from '../../compatibility/st-compat/vendor/showdown.mjs';
import { BUILTIN_HELP } from './builtin-help.mjs';
import { registerModalSurface } from './modal-surface.mjs';

// Parse off-document. Only typography and links to another bundled guide enter the live DOM.
function guideArticle(doc, markdown, guide) {
  const template = doc.createElement('template');
  template.innerHTML = markdown.makeHtml(guide.text);
  const article = doc.createElement('article');
  article.setAttribute('aria-label', guide.title);
  article.tabIndex = 0;
  function copy(source, parent) {
    for (const node of source.childNodes) {
      if (node.nodeType === 3) { parent.append(node.data); continue; }
      if (node.nodeType !== 1) continue;
      const tag = node.localName;
      if (tag === 'a') {
        const target = BUILTIN_HELP.find(row => row.source === node.getAttribute('href'));
        if (!target) { parent.append(node.textContent); continue; }
        const link = doc.createElement('button');
        link.type = 'button'; link.dataset.related = target.id; link.textContent = node.textContent;
        parent.append(link);
      } else if (['h1', 'h2', 'h3', 'p', 'strong', 'em', 'ul', 'ol', 'li', 'br', 'code', 'pre'].includes(tag)) {
        const element = doc.createElement(tag);
        copy(node, element);
        parent.append(element);
      }
    }
  }
  copy(template.content, article);
  return article;
}

const layout = `<style>
  #help-reader{box-sizing:border-box;margin:auto;padding:0;width:min(760px,96vw);height:min(820px,92dvh);max-width:96vw;max-height:92dvh;overflow:hidden;border:1px solid var(--border-subtle);border-radius:18px;color:var(--text-primary);background:var(--bg-elevated,var(--bg-base));font:15px/1.7 var(--font-ui,system-ui);box-shadow:0 16px 72px #12294330}
  #help-reader[open]{display:flex;flex-direction:column}#help-reader::backdrop{background:var(--scrim,#0e182c68)}#help-reader [hidden]{display:none!important}
  #help-reader header{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid var(--border-subtle)}
  #help-reader header strong{font-size:17px;flex:1;line-height:1.4}#help-reader button{cursor:pointer;color:inherit;font:inherit;background:transparent;border:0}
  #help-reader header button{padding:6px 12px;border-radius:10px;background:var(--bg-surface);min-height:40px}
  #help-reader section{display:flex;flex-direction:column;min-height:0;padding:16px clamp(16px,4vw,30px) 0}
  #help-reader [role=search]{display:flex;gap:6px}#help-reader [data-clear]{padding:4px 8px;color:var(--text-secondary);border-radius:8px}
  #help-reader input{flex:1;min-width:0;box-sizing:border-box;min-height:44px;padding:10px 14px;color:inherit;background:var(--bg-base);border:1px solid var(--border-strong);border-radius:10px;font:inherit;font-size:16px}
  #help-reader [role=status]{margin-top:10px;color:var(--text-secondary);font-size:14px}
  #help-reader nav,#help-reader article{overflow:auto;overscroll-behavior:contain;min-height:0;overflow-wrap:anywhere;scrollbar-gutter:stable}
  #help-reader nav{padding-bottom:14px}#help-reader nav button{display:block;text-align:left;width:100%;padding:14px 8px;border-bottom:1px solid var(--border-subtle)}
  #help-reader nav strong{display:block;font-size:16px}#help-reader nav small{display:block;color:var(--text-secondary);font-size:14px;line-height:1.55;margin-top:4px;white-space:normal}
  #help-reader button:is(:hover,:focus-visible){background:var(--bg-hover)}#help-reader mark,#help-reader [data-hit]{color:inherit;background:var(--accent-soft);border-radius:4px}
  #help-reader article{padding:20px clamp(18px,4vw,38px) 32px;user-select:text;font-size:16px;line-height:1.85}
  #help-reader article :is(h1,h2,h3){line-height:1.45;margin:1.5em 0 .5em;font-weight:650}#help-reader article h1{font-size:1.35em;margin-top:0}#help-reader article h2{font-size:1.18em}#help-reader article h3{font-size:1.05em}
  #help-reader article :is(p,ol,ul){margin:.85em 0}#help-reader article :is(ol,ul){padding-left:1.5em}#help-reader li+li{margin-top:.45em}
  #help-reader pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--bg-base);padding:12px;border-radius:10px;line-height:1.55}#help-reader code{font-size:.9em}
  #help-reader article button{padding:0;color:var(--accent);text-decoration:underline;text-underline-offset:3px}
  @media(max-width:520px){#help-reader{width:100vw;max-width:100vw;height:100dvh;max-height:100dvh;border:0;border-radius:0;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}#help-reader header{padding:8px 12px}}
</style>
<header><button type="button" data-back hidden>返回</button><strong>使用指南</strong><button type="button" data-close aria-label="关闭使用指南">关闭</button></header>
<section><div role="search"><input type="search" aria-label="搜索全部指南" placeholder="搜索全部指南，例如：写作预设" maxlength="100"><button type="button" data-clear hidden>清空</button></div>
<div role="status"></div><nav aria-label="指南目录"></nav></section>`;

export function createHelpReader(doc) {
  let current;
  function close() {
    if (!current) return;
    current.dialog.close();
    current.dialog.remove();
    current = undefined;
  }
  function back() {
    if (!current) return false;
    if (!current.previous()) close();
    return true;
  }
  function open() {
    if (current) return;
    const dialog = doc.createElement('dialog');
    dialog.id = 'help-reader'; dialog.setAttribute('aria-label', '使用指南');
    dialog.innerHTML = layout;
    const home = dialog.querySelector('section'), nav = dialog.querySelector('nav');
    const search = dialog.querySelector('input'), clear = dialog.querySelector('[data-clear]'), status = dialog.querySelector('[role=status]');
    const title = dialog.querySelector('header strong'), previousButton = dialog.querySelector('[data-back]');
    const markdown = new showdown.Converter({ noHeaderId: true, literalMidWordUnderscores: true });
    const guides = BUILTIN_HELP.map(guide => ({ ...guide, article: guideArticle(doc, markdown, guide) }));
    const history = [];
    let reading;

    function show(guide, target) {
      reading?.article.remove();
      reading = guide;
      home.hidden = Boolean(guide); previousButton.hidden = !guide;
      title.textContent = guide?.title ?? '使用指南';
      if (!guide) return;
      const article = guide.article;
      article.querySelector('[data-hit]')?.removeAttribute('data-hit');
      dialog.append(article);
      article.focus({ preventScroll: true }); article.scrollTop = 0;
      if (target) {
        target.dataset.hit = '';
        target.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    }
    function follow(button, guide, target) {
      history.push({ guide: reading, button, scroll: (reading?.article ?? nav).scrollTop,
        target: reading?.article.querySelector('[data-hit]') });
      show(guide, target);
    }
    function previous() {
      const page = history.pop();
      if (!page) return false;
      show(page.guide, page.target);
      (reading?.article ?? nav).scrollTop = page.scroll;
      page.button.focus({ preventScroll: true });
      return true;
    }
    function add(guide, label, preview, target) {
      const button = doc.createElement('button');
      button.type = 'button'; button.dataset.guide = guide.id;
      const heading = doc.createElement('strong'), snippet = doc.createElement('small');
      heading.textContent = label; snippet.append(preview);
      button.append(heading, snippet);
      button.onclick = () => follow(button, guide, target);
      nav.append(button);
    }
    function list() {
      const query = search.value.trim().toLowerCase();
      clear.hidden = !search.value;
      nav.replaceChildren(); nav.scrollTop = 0;
      const hits = [];
      for (const guide of guides) {
        if (!query) {
          const summary = guide.article.querySelector('h1').textContent.split('：').at(-1);
          add(guide, guide.title, summary);
          continue;
        }
        let section = '';
        for (const block of guide.article.querySelectorAll('h1,h2,h3,p,li,pre')) {
          const heading = block.matches('h1,h2,h3');
          const text = block.matches('h1') && guide.title.toLowerCase().includes(query) ? guide.title : block.textContent.trim();
          if (heading) section = block.matches('h1') ? '' : text;
          const index = text.toLowerCase().indexOf(query);
          if (index < 0) continue;
          const label = !heading && section ? `${guide.title} · ${section}` : guide.title;
          const excerpt = doc.createDocumentFragment(), match = doc.createElement('mark');
          match.textContent = text.slice(index, index + query.length);
          const start = Math.max(0, index - 22), end = index + query.length;
          excerpt.append(start ? '…' : '', text.slice(start, index), match, text.slice(end, end + 40), end + 40 < text.length ? '…' : '');
          hits.push({ guide, label, excerpt, block, heading });
        }
      }
      hits.sort((a, b) => b.heading - a.heading);
      for (const hit of hits) add(hit.guide, hit.label, hit.excerpt, hit.block);
      status.textContent = !query ? '全部主题' : hits.length ? `找到 ${hits.length} 处内容` : '没找到相关内容，试试更短的关键词。';
    }

    current = { dialog, previous };
    previousButton.onclick = back;
    clear.onclick = () => { search.value = ''; list(); search.focus(); };
    dialog.querySelector('[data-close]').onclick = close;
    dialog.onclick = event => {
      event.stopPropagation();
      const link = event.target.closest('[data-related]');
      if (link) follow(link, guides.find(guide => guide.id === link.dataset.related));
    };
    dialog.oncancel = event => { event.preventDefault(); back(); };
    dialog.onkeydown = event => {
      event.stopPropagation();
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); back(); }
    };
    search.oninput = list;
    list();
    registerModalSurface(dialog, { doc, variant: 'reader', onBack: back });
    doc.body.append(dialog); dialog.showModal();
  }
  return { open, back, close };
}
