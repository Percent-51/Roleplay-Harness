// The parser is supplied by the already verified source loader. Source is data only.
export function createSourceFrame({ parser, html, token, nonce, binding, actions }) {
  const tree = parser.parse(html);
  const blocked = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed',
    'link', 'base', 'meta', 'svg', 'math', 'audio', 'video', 'source', 'track']);
  const urlAttrs = new Set(['src', 'srcset', 'href', 'poster', 'action', 'formaction',
    'data', 'background', 'xlink:href', 'srcdoc']);
  function clean(node) {
    if (Array.isArray(node.attrs)) node.attrs = node.attrs.filter(a => !a.name.startsWith('on') && !urlAttrs.has(a.name));
    if (['button', 'input', 'select', 'textarea'].includes(node.tagName)) {
      node.attrs.push({ name: 'disabled', value: '' });
    }
    if (Array.isArray(node.childNodes)) {
      node.childNodes = node.childNodes.filter(n => !blocked.has(n.tagName));
      for (const child of node.childNodes) clean(child);
    }
    if (node.content) clean(node.content);
  }
  clean(tree);
  const serialized = parser.serialize(tree);
  // JSON is embedded only in our trusted script. Escape HTML script terminators.
  const json = v => JSON.stringify(v).replaceAll('<', '\\u003c');
  const script = `const binding=${json(binding)};const token=${json(token)};const actions=${json(actions)};
parent.postMessage({contract:'creator-panel-iframe-ready@1',token},'*');
const bar=document.createElement('nav');bar.setAttribute('aria-label','Actions');
for(const action of actions){const b=document.createElement('button');b.type='button';b.textContent=action.label;
b.addEventListener('click',()=>parent.postMessage({contract:'iframe-host-message@1',type:'self-send',requestId:crypto.randomUUID(),selectionId:action.id,binding},'*'));bar.append(b);}document.body.append(bar);`;
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'none'; connect-src 'none'; font-src 'none'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
  // The policy precedes every source token, including source <head> content.
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"></head><body>${serialized}<script nonce="${nonce}">${script}</script></body></html>`;
}
