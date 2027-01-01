import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const drift = message => Object.assign(new Error(message), { code: 'ST_HELPER_AUTHOR_SOURCE_DRIFT' });
function one(source, before, after) {
  if (typeof source !== 'string' || source.split(before).length !== 2) throw drift('Author-send source anchor missing or repeated');
  return source.replace(before, after);
}
function walk(node, visit, ancestors = []) {
  if (!node || typeof node !== 'object') return;
  visit(node, ancestors);
  for (const [key, value] of Object.entries(node)) if (!['start', 'end', 'loc'].includes(key)) {
    if (Array.isArray(value)) value.forEach(child => walk(child, visit, [...ancestors, node]));
    else if (value && typeof value === 'object') walk(value, visit, [...ancestors, node]);
  }
}

/** Compile only the two reviewed original registration bodies, never arbitrary onclick. */
export function reviewedPokemonAuthorInstallersCandidate(parse, scripts) {
  if (typeof parse !== 'function') throw drift('Installed AST parser is required');
  const originals = reviewedAuthorOriginals(scripts);
  const installers = {};
  for (const [kind, original] of Object.entries(originals)) {
    const ast = parse(original, { ecmaVersion: 'latest', sourceType: 'script' });
    const registration = ast.body[0]?.expression;
    if (ast.body.length !== 1 || registration?.type !== 'CallExpression'
      || original.slice(registration.callee.start, registration.callee.end) !== 'document.addEventListener'
      || registration.arguments[0]?.value !== 'DOMContentLoaded') throw drift('Reviewed original top-level registration changed');
    const seams = [], itemRegistrations = [];
    walk(ast, (node, ancestors) => {
      if (kind === 'purchase' && node.type === 'AssignmentExpression'
        && original.slice(node.left.start, node.left.end) === 'buyButton.onclick'
        && ancestors.some(a => a.type === 'FunctionDeclaration' && a.id?.name === 'renderShopPage')) seams.push(node.right);
      if (kind === 'battle-items' && node.type === 'CallExpression'
        && original.slice(node.callee.start, node.callee.end) === 'submenuControls.addEventListener'
        && node.arguments[0]?.value === 'click') seams.push(node.arguments[1]);
      if (kind === 'battle-items' && node.type === 'CallExpression' && node.callee?.name === 'showSubmenu'
        && ancestors.some(a => a.type === 'FunctionDeclaration' && a.id?.name === 'generateBagMenu')) itemRegistrations.push(node);
    });
    if (seams.length !== 1 || seams[0]?.type !== 'ArrowFunctionExpression') throw drift('Reviewed original handler missing or repeated');
    const handler = seams[0], control = kind === 'purchase' ? 'buyButton' : 'submenuControls';
    const edits = [{ start: handler.start, end: handler.end,
      text: `worldRuntimeHelperWrap(${JSON.stringify(kind)},${control},` + original.slice(handler.start, handler.end) + ')' }];
    // Register at the original point in head, but check parsed body only when
    // the original DOMContentLoaded callback is actually invoked.
    const initialize = registration.arguments[1];
    if (initialize?.type !== 'ArrowFunctionExpression') throw drift('Original initialization callback changed');
    edits.push({ start: initialize.start, end: initialize.start, text: 'worldRuntimeHelperInitialize(' },
      { start: initialize.end, end: initialize.end, text: ')' });
    if (kind === 'battle-items') {
      if (itemRegistrations.length !== 1 || original.slice(itemRegistrations[0].start, itemRegistrations[0].end) !== 'showSubmenu(menuHTML)')
        throw drift('Original item menu publication seam changed');
      edits.push({ start: itemRegistrations[0].start, end: itemRegistrations[0].end,
        text: 'worldRuntimeHelperRegisterItems(submenuControls,type,()=>showSubmenu(menuHTML))' });
    }
    let projected = original;
    for (const edit of edits.sort((a, b) => b.start - a.start)) projected = projected.slice(0, edit.start) + edit.text + projected.slice(edit.end);
    const installer = `(facade,worldRuntimeHelperWrap,worldRuntimeHelperRegisterItems,worldRuntimeHelperInitialize)=>{window.SillyTavernAPI=facade;\n${projected}\n}`;
    parse('(' + installer + ')', { ecmaVersion: 'latest', sourceType: 'script' });
    installers[kind] = installer;
  }
  return { originals, installers };
}

/** Inert execution HTML only. Keep all bytes outside the exact original inline. */
export function projectPokemonAuthorHtmlCandidate(content, Parser, originals) {
  const fail = message => Object.assign(new Error(message), { code: 'ST_HELPER_AUTHOR_SOURCE_DRIFT' });
  const tree = new Parser().parseFromString(content, 'text/html');
  const scripts = [...tree.querySelectorAll('script:not([src])')].filter(script => script.textContent.trim());
  const selected = scripts.filter(script => Object.values(originals).includes(script.textContent));
  if (!selected.length) {
    if (scripts.some(script => script.textContent.includes('sendGameActionRequest'))) throw fail('Unknown original author-send inline is not reviewed');
    return { content, kind: null };
  }
  if (selected.length !== 1 || scripts.length !== 1 || content.split(selected[0].textContent).length !== 2)
    throw fail('Reviewed original author inline is missing or ambiguous');
  const kind = Object.keys(originals).find(key => originals[key] === selected[0].textContent);
  return { kind, content: content.replace(selected[0].textContent, '/* world-runtime-pokemon-author-inline:' + kind + ' */') };
}

/** Owner-private binder: a fixed predefine installer receives the wrapper, never an arbitrary caller. */
export function bindPokemonAuthorSendCandidate(owners, child, documentId, kind, installer, credential, originals) {
  const fail = message => Object.assign(new Error(message), { code: 'ST_HELPER_AUTHOR_SOURCE_DRIFT' });
  if (!credential || credential.documentId !== documentId || credential.kind !== kind || !Object.hasOwn(originals, kind)
    || credential.original !== originals[kind] || typeof installer !== 'function'
    || Function.prototype.toString.call(installer) !== credential.installer)
    throw fail('Only the parent-prepared exact original document and installer may bind');
  const witnesses = new WeakMap(), reviewedItems = new Map(), retiredItems = new WeakMap(), EventConstructor = child.Event;
  const document = child.document;
  // Original sendMessage disables controls before the accepted-save wait.
  // Only that boolean attribute is excluded; original class/item/message/text
  // and all other attributes must match the actual publication and click.
  const signature = control => JSON.stringify({ attributes: [...control.attributes].filter(a => a.name !== 'disabled')
    .map(a => [a.name, a.value]).sort((a, b) => a[0].localeCompare(b[0])), text: control.textContent });
  const publicationMarkup = delegate => {
    const clone = delegate.cloneNode(true);
    for (const control of clone.querySelectorAll('[disabled]')) control.removeAttribute('disabled');
    return clone.innerHTML;
  };
  const delegateAttributes = delegate => JSON.stringify([...delegate.attributes]
    .map(a => [a.name, a.value]).sort((a, b) => a[0].localeCompare(b[0])));
  let itemPublication = null;
  function sameOriginalItem(witness) {
    return witness.control.ownerDocument === document && witness.delegate.ownerDocument === document
      && eventTargetMatches(witness) && (kind === 'purchase' || (signature(witness.control) === witness.signature
        && witness.control.getAttribute('data-message') === witness.text));
  }
  const eventTargetMatches = witness => witness.target.ownerDocument === document
    && witness.target.closest('button') === witness.control;
  const allowReviewedControlRefresh = event => {
    const witness = witnesses.get(event), retired = witness && retiredItems.get(witness.control);
    return kind === 'battle-items' && !!retired && event === witness.event && event.target === witness.target
      && !event.target.isConnected && !witness.control.isConnected && child.document === document
      && sameOriginalItem(witness) && retired.signature === witness.signature && retired.text === witness.text
      && retired.publication === itemPublication && retired.publication.delegate === witness.delegate
      && witness.delegate.isConnected && witness.delegate.id === 'submenu-controls'
      && delegateAttributes(witness.delegate) === retired.publication.attributes
      && witness.delegate.innerHTML === retired.publication.html
      && [...reviewedItems].every(([control, original]) => control.isConnected && witness.delegate.contains(control)
        && control.ownerDocument === document && signature(control) === original.signature);
  };
  const handle = owners.bindAuthorSend(child, documentId, event => {
    const witness = witnesses.get(event);
    if (!witness || event !== witness.event || event.target !== witness.target || child.document !== document
      || !sameOriginalItem(witness) || !witness.control.isConnected) return false;
    if (kind === 'purchase') return witness.control.onclick === witness.wrapper
      && witness.control.matches('#page-shop .item-button') && event.target.closest('button') === witness.control;
    return witness.delegate.isConnected && witness.delegate.id === 'submenu-controls'
      && reviewedItems.get(witness.control)?.signature === witness.signature && witness.delegate.contains(witness.control) && event.target.closest('button') === witness.control
      && witness.control.matches('button.submenu-btn[data-item-type="items"][data-item-name][data-message]')
      && !witness.control.classList.contains('disabled');
  }, kind === 'battle-items' ? allowReviewedControlRefresh : null);
  const facade = Object.freeze({ sendMessage: handle.sendMessage });
  const wrap = (tag, delegate, original) => {
    if (tag !== kind || delegate?.ownerDocument !== child.document || typeof original !== 'function'
      || (tag === 'purchase' ? !delegate.matches('button.item-button') : delegate.id !== 'submenu-controls'))
      throw fail('Reviewed original control registration changed');
    function wrapper(event) {
      const control = event?.target?.closest?.('button');
      if (event instanceof EventConstructor && event.type === 'click' && event.isTrusted === true && control?.ownerDocument === child.document
        && !control.disabled && (tag === 'purchase' ? control === delegate && delegate.onclick === wrapper
          : reviewedItems.get(control)?.signature === signature(control) && delegate.contains(control) && control.matches('button.submenu-btn[data-item-type="items"][data-item-name][data-message]')
            && !control.classList.contains('disabled')))
        witnesses.set(event, { event, target: event.target, control, delegate, wrapper,
          signature: signature(control), text: control.getAttribute('data-message') });
      return handle.runReviewedClick(event, () => original.call(this, event));
    }
    return wrapper;
  };
  const registerItems = (delegate, type, publish) => {
    if (kind !== 'battle-items' || delegate?.ownerDocument !== document || delegate.id !== 'submenu-controls'
      || typeof publish !== 'function')
      throw fail('Only the original item menu publication may register controls');
    // Capture BEFORE original innerHTML replacement: a prior external removal
    // or replacement cannot be laundered into an original refresh witness.
    const before = type === 'items' && itemPublication?.delegate === delegate
      && delegateAttributes(delegate) === itemPublication.attributes
      && publicationMarkup(delegate) === itemPublication.markup
      && [...reviewedItems].every(([control, original]) => control.isConnected && delegate.contains(control)
        && control.ownerDocument === document && signature(control) === original.signature) ? [...reviewedItems] : [];
    const value = publish();
    const publication = { delegate, html: delegate.innerHTML, markup: publicationMarkup(delegate), attributes: delegateAttributes(delegate) };
    reviewedItems.clear();
    if (type === 'items') for (const control of delegate.querySelectorAll('button.submenu-btn[data-item-type="items"][data-item-name][data-message]'))
      reviewedItems.set(control, { signature: signature(control), text: control.getAttribute('data-message') });
    itemPublication = publication;
    for (const [control, original] of before) if (!control.isConnected && control.ownerDocument === document
      && signature(control) === original.signature) retiredItems.set(control, { ...original, publication });
    return value;
  };
  const initialize = original => {
    if (typeof original !== 'function') throw fail('Original initialization callback is required');
    return function(event) {
      try {
        // Reuse the original owner's existing capture/assert path, without raw
        // worldbook IO, a second send handle, or a new owner API.
        owners.bindWorldbooks(child, documentId);
        const scripts = [...child.document.querySelectorAll('script:not([src])')].filter(s => s.textContent.trim());
        if (credential.original !== originals[kind] || child.document.querySelector('meta[name="world-runtime-helper-document"]')?.content !== documentId
          || child.document.querySelector('meta[name="world-runtime-helper-author"]')?.content !== kind
          || scripts.length !== 1 || scripts[0].textContent !== '/* world-runtime-pokemon-author-inline:' + kind + ' */')
          throw fail('Parsed original author body marker or reviewed source is missing or ambiguous');
      } catch (error) { handle.dispose(); throw error; }
      return original.call(this, event);
    };
  };
  try { installer(facade, wrap, registerItems, initialize); }
  catch (error) { handle.dispose(); throw error; }
  child.addEventListener('pagehide', () => handle.dispose(), { once: true });
  return facade;
}

/** Applied after message/runtime + settlement, on the same installed runtime module. */
export function projectStHelperAuthorSendRuntimeSourceCandidate(source) {
  const marker = '/* world-runtime-helper-author-runtime-r1 */';
  if (typeof source !== 'string' || source.includes(marker) || !source.includes('ST_HELPER_MESSAGE_RUNTIME:')
    || !source.includes('ST_HELPER_MESSAGE_SETTLEMENT:')) throw drift('Exact double runtime postimage is required once');
  // The original static canonical module inventory has no author-core route.
  // Embed the actual reviewed core, including its own lexical ACTION/fail,
  // in one private factory scope instead of widening that inventory or imports.
  const core = readFileSync(new URL('./unified-helper-author-send.candidate.mjs', import.meta.url), 'utf8');
  if (!core.startsWith("export const ST_HELPER_AUTHOR_SEND_REVISION = 'helper-author-send-local-r1';")
    || core.split('export function createStHelperAuthorSendCandidate(').length !== 2
    || core.match(/^export /gmu)?.length !== 2 || /^import /mu.test(core)) throw drift('Reviewed original core module contract changed');
  const embeddedCore = core.replace(/^export /gmu, '');
  const controller = '  const play = createSillyTavernUnifiedPlay({ native });';
  let output = one(source, controller, `  const helperAuthorSend = (()=>{
${embeddedCore}
return createStHelperAuthorSendCandidate({getPlay:()=>play});
})();
  const play = createSillyTavernUnifiedPlay({ native: helperAuthorSend.decorateNative(native) });`);
  const runtime = '  const runtime = {\n';
  const group = source.includes('  let identity = null, stopped = false, polling = null, memoryInstallation = null, groupScope = null;\n');
  output = one(output, runtime, runtime + `    getHelperAuthorSend() { return ${group ? 'groupScope ? null : ' : ''}helperAuthorSend; },\n`);
  return `${output}
export function getStHelperAuthorSend() { return installed ? installed.getHelperAuthorSend() : null; }
${marker}
`;
}

export const POKEMON_AUTHOR_WORK_ID = '--_1.png';

// Private replay only. Identify the two reviewed handlers in the caller's enabled scripts.
// Neither a card filename nor a recognized function name authorizes any other source.
const pins = {
  purchase: '87830a2de6c041bbab0c308b70bdca2c509aefad97831e34ddd9d461702460df94acd3ddc2835b6b77a09136d56b5742',
  'battle-items': '394dbb3ca2cb6c59f5fe2926b717bc3e0871dbdb151e0c347604b425ecbd97a4d417b0f6e8fa5cd27433ab763da99c5c',
};
export function reviewedAuthorOriginals(scripts) {
  if (!Array.isArray(scripts)) throw drift('Explicit original author scripts required');
  const found = new Map();
  for (const script of scripts) {
    if (typeof script !== 'string') throw drift('Original script text required');
    const pin = createHash('sha384').update(script).digest('hex');
    if (!Object.values(pins).includes(pin)) continue;
    if (found.has(pin)) throw drift('Ambiguous original author script');
    found.set(pin, script);
  }
  return Object.freeze(Object.fromEntries(Object.entries(pins).map(([kind, pin]) => {
    if (!found.has(pin)) throw drift('Missing or changed original author script: ' + kind);
    return [kind, found.get(pin)];
  })));
}
