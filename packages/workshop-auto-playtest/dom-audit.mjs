/** 在页面内执行，不写入 DOM，也不执行卡片文本。 */
export function auditTrialDom(profile) {
  const issues = [], semantics = [], documents = [], hitPoints = [];
  function inspect(doc, framePath = []) {
    const win = doc.defaultView;
    const width = doc.documentElement.clientWidth || win.innerWidth;
    const height = doc.documentElement.clientHeight || win.innerHeight;
    const rects = [], textRows = [];
    let mediaCount = 0;
    const styleOf = el => win.getComputedStyle(el);
    const selectorOf = el => {
      const parts = [];
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        const siblings = node.parentElement ? [...node.parentElement.children].filter(s => s.tagName === node.tagName) : [node];
        parts.unshift(`${node.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(node) + 1})`);
      }
      return parts.join(' > ');
    };
    const color = value => {
      const nums = String(value).match(/[\d.]+/g)?.map(Number);
      return nums?.length >= 3 ? [nums[0], nums[1], nums[2], nums[3] ?? 1] : [255, 255, 255, 1];
    };
    const background = el => {
      const layers = [];
      for (let node = el; node; node = node.parentElement) layers.push(color(styleOf(node).backgroundColor));
      let rgb = [255, 255, 255];
      for (const [r, g, b, a] of layers.reverse()) rgb = [r, g, b].map((c, i) => c * a + rgb[i] * (1 - a));
      return rgb;
    };
    const luminance = rgb => rgb.map(c => c / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
      .reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
    const add = (type, el, extra = {}) => issues.push({ type, framePath, selector: el ? selectorOf(el) : null, ...extra });
    const active = framePath.length === 0 && profile;
    const shown = el => {
      for (let node = el; node; node = node.parentElement) {
        const style = styleOf(node);
        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || Number(style.opacity) === 0) return false;
      }
      return true;
    };
    const visibleRect = el => {
      const r = el?.getBoundingClientRect();
      if (r?.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < width && r.top < height && shown(el)) return r;
    };
    const checkTarget = (kind, selector, el, point, sampleEdges = false) => {
      const r = visibleRect(el);
      if (!r || el.matches(':disabled,[aria-disabled="true"],[inert]')) {
        add(`${kind}-unavailable`, el, { selector }); return;
      }
      const points = point ? [point] : (sampleEdges ? [.5, .12, .88] : [.5]).map(fraction => ({
        x: r.left + r.width * fraction, y: r.top + r.height / 2,
      }));
      for (const { x, y } of points) {
        const hit = doc.elementFromPoint(x, y);
        if (!hit || !el.contains(hit)) {
          add(`${kind}-occluded`, el, { selector, x, y, blocker: hit ? selectorOf(hit) : null }); return;
        }
        hitPoints.push({ kind, selector, x, y });
      }
    };
    if (active) {
      const { stageSelector, hostComposer, composerSelector, overlaySelectors = [], panelSelector, portraitSelector, regions } = active;
      if (stageSelector && !visibleRect(doc.querySelector(stageSelector))) add('stage-unavailable', null, { selector: stageSelector });
      if (hostComposer === 'docked' || active.composerOpen || !hostComposer && composerSelector) {
        const input = composerSelector && doc.querySelector(composerSelector);
        if (!composerSelector) add('composer-selector-missing', doc.documentElement);
        else checkTarget('composer', composerSelector, input?.readOnly ? null : input, null, true);
      }
      for (const selector of overlaySelectors) checkTarget('overlay', selector, doc.querySelector(selector), null, true);
      if (panelSelector) {
        const panel = doc.querySelector(panelSelector);
        if (!visibleRect(panel)) add('panel-unavailable', panel, { selector: panelSelector });
        else for (const button of panel.querySelectorAll('button,[role="button"],input[type="button"],input[type="submit"]')) {
          if (button.matches(':disabled,[aria-disabled="true"]') || button.closest('[inert]') || !visibleRect(button)) continue;
          checkTarget('button', selectorOf(button), button);
        }
      }
      if (portraitSelector || regions) {
        const portrait = portraitSelector && doc.querySelector(portraitSelector);
        const box = visibleRect(portrait);
        if (!box || !Object.keys(regions ?? {}).length) add('portrait-unavailable', portrait, { selector: portraitSelector });
        else for (const [key, region] of Object.entries(regions)) {
          const selector = region?.selector ?? `${portraitSelector} [data-name="${win.CSS.escape(key)}"]`;
          const zone = doc.querySelector(selector);
          const rect = region?.rect;
          const [x, y, w, h] = Array.isArray(rect) ? rect : [];
          const actual = zone?.getBoundingClientRect();
          if (rect?.length !== 4 || ![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 || y + h > 1 ||
              actual && (actual.left < box.left - .5 || actual.top < box.top - .5 || actual.right > box.right + .5 || actual.bottom > box.bottom + .5)) {
            add('hotspot-out-of-bounds', zone, { selector, region: key, rect }); continue;
          }
          checkTarget('hotspot', selector, zone, { x: box.left + box.width * (x + w / 2), y: box.top + box.height * (y + h / 2) });
        }
      }
    }
    const scrollWidth = Math.max(doc.documentElement.scrollWidth, doc.body?.scrollWidth ?? 0);
    let rightmost = width, overflowSource = doc.documentElement;
    for (const el of doc.querySelectorAll('*')) {
      const style = styleOf(el), rect = el.getBoundingClientRect();
      const tag = el.tagName.toLowerCase();
      const sized = rect.width > 0 && rect.height > 0;
      if (profile && ['img', 'canvas', 'video'].includes(tag) && shown(el)) {
        if (!sized) add('zero-size-media', el, { width: rect.width, height: rect.height });
        if (tag === 'img' && el.complete && !el.naturalWidth) add('broken-image', el);
        if (tag === 'img' && !el.complete && visibleRect(el)) add('image-pending', el);
        if (tag === 'video' && el.error) add('broken-video', el);
      }
      if (!sized || !shown(el)) continue;
      const inViewport = rect.right > 0 && rect.bottom > 0 && rect.left < width && rect.top < height;
      const selector = selectorOf(el);
      if (scrollWidth > width && rect.right > rightmost) { rightmost = rect.right; overflowSource = el; }
      if (el.scrollWidth > el.clientWidth && el.clientWidth > 0 && !['html', 'body'].includes(tag)) {
        add('element-horizontal-overflow', el, { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, tag });
      }
      if (tag === 'iframe') {
        if (rect.left < 0) add('iframe-left-clipped', el, { left: rect.left, width: rect.width });
        if (active?.frame && el === doc.querySelector(active.frame.selector)) {
          add('frame-not-audited', el, { selector: active.frame.selector });
        } else try {
          if (!el.contentDocument?.defaultView) throw new Error('无法读取子框架');
          inspect(el.contentDocument, [...framePath, selector]);
        } catch (error) { add('iframe-unreadable', el, { message: error.message }); }
      }
      if (inViewport && ['img', 'canvas', 'video', 'svg', 'iframe'].includes(tag)) {
        if (tag !== 'img' || (el.complete && el.naturalWidth > 0)) { mediaCount++; rects.push(rect); }
      }
      const nodes = [...el.childNodes].filter(node => node.nodeType === 3 && node.textContent.trim());
      const ownText = nodes.map(node => node.textContent.trim()).join(' ');
      if (inViewport && !['script', 'template'].includes(tag) && ownText) {
        textRows.push(ownText);
        for (const node of nodes) {
          const range = doc.createRange?.();
          if (range?.getClientRects) { range.selectNodeContents(node); rects.push(...range.getClientRects()); }
          else rects.push(rect);
        }
        const fg = color(style.color), bg = background(el);
        const rgb = fg.slice(0, 3).map((c, i) => c * fg[3] + bg[i] * (1 - fg[3]));
        const a = luminance(rgb), b = luminance(bg), contrast = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        if (contrast < 3 && !(profile && el.closest(':disabled,[aria-disabled="true"],[inert]'))) {
          add('low-contrast-text', el, { text: ownText, contrast: Number(contrast.toFixed(2)), foreground: rgb, background: bg });
        }
        const leaks = ownText.match(/<\/?(?:style|think|gametxt)\b[^>]*>|\$__META_EXTENSIBLE__\$/gi);
        if (leaks) add('code-leak', el, { text: ownText, markers: leaks });
      }
      if (inViewport && ['style', 'think', 'gametxt'].includes(tag)) add('code-leak', el, { markers: [`<${tag}>`], text: el.textContent });
      if (inViewport && (['button', 'a', 'input', 'textarea', 'select', 'form'].includes(tag)
        || ['button', 'textbox', 'link'].includes(el.getAttribute('role')) || el.hasAttribute('onclick'))) {
        semantics.push({ selector, framePath, tag, role: el.getAttribute('role') || tag,
          text: (el.getAttribute('aria-label') || el.innerText || el.textContent || '').trim(),
          type: el.getAttribute('type'), name: el.getAttribute('name'), placeholder: el.getAttribute('placeholder'),
          disabled: Boolean(el.disabled), value: 'value' in el ? el.value : undefined,
          rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height } });
      }
    }
    if (scrollWidth > width) add('horizontal-overflow', overflowSource, { scrollWidth, clientWidth: width });
    let blankSamples = 0, whiteSamples = 0;
    const samples = 16 * 12;
    for (let row = 0; row < 12; row++) for (let col = 0; col < 16; col++) {
      const x = width * (col + .5) / 16, y = height * (row + .5) / 12;
      const occupied = rects.some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
      if (!occupied) {
        blankSamples++;
        const el = doc.elementFromPoint?.(x, y) || doc.body || doc.documentElement;
        if (background(el).every(c => c >= 245)) whiteSamples++;
      }
    }
    const blank = textRows.length === 0 && mediaCount === 0;
    const report = { framePath, width, height, scrollWidth: doc.documentElement.scrollWidth,
      text: textRows.join('\n'), visibleTextLength: textRows.join('').length, mediaCount,
      blankAreaRatio: blankSamples / samples, whiteAreaRatio: whiteSamples / samples, blank };
    documents.push(report);
    if (blank) add('blank-page', null, { whiteAreaRatio: report.whiteAreaRatio });
    if (blank && report.whiteAreaRatio >= .9) add('white-screen', null, { whiteAreaRatio: report.whiteAreaRatio });
  }
  inspect(document);
  if (profile?.frame && !issues.some(row => row.type === 'frame-not-audited')) {
    issues.push({ type: 'frame-unavailable', selector: profile.frame.selector, framePath: [] });
  }
  return { ok: true, url: location.href, ...documents.find(row => row.framePath.length === 0), documents, issues, semantics,
    ...(profile && { hitPoints }) };
}

export function createDomAuditScript(profile) {
  return `(${auditTrialDom.toString()})(${profile ? JSON.stringify(profile) : ''})`;
}
