import { assertStJson, stError } from '../st-shell-semantics.mjs';
import { escapeDisplayHtml } from '../play-display-regex.mjs';
import { authorAssetSpans } from '../html-author-panels.mjs';
const bad = () => stError('ST_AUTHOR_STATE_DECLARATION', '作者状态提交须有显式作品映射');
const pathOk = path => Array.isArray(path) && path.length && path.every(key => typeof key === 'string' && key && !['__proto__','constructor','prototype'].includes(key));
const indexKey = /^(?:0|[1-9]\d*)$/;
export function readAuthorPath(value, path) {
  for (const key of path) {
    if (value == null || !(typeof value === 'object' || typeof value === 'string' && indexKey.test(key)) ||
        !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

// Bind a subscript while the loop alias still exists. The frame only knows
// absolute dot paths and checks for a complete literal key before walking them.
function indexedField(field, scope) {
  if (!field.includes('[') || Object.hasOwn(scope, field)) return field;
  const path = [];
  let parent = scope;
  const invalid = () => Object.assign(stError('ST_AUTHOR_STATE_BINDING', '原模板下标绑定无效'), { field });
  for (const part of field.split('.')) {
    const [key, ...indices] = part.split('[');
    if (!pathOk([key])) throw invalid();
    if (parent != null && Object.hasOwn(parent, part)) {
      path.push(part);
      parent = parent[part];
      continue;
    }
    path.push(key);
    parent = readAuthorPath(parent, [key]);
    for (const suffix of indices) {
      const index = suffix.slice(0, -1);
      if (!suffix.endsWith(']') || !indexKey.test(index) ||
          !(typeof parent === 'string' || Array.isArray(parent))) throw invalid();
      path.push(index);
      parent = readAuthorPath(parent, [index]);
    }
  }
  const normalized = path.join('.');
  if (normalized !== field && Object.hasOwn(scope, normalized)) throw invalid();
  return normalized;
}
export function compileAuthorStateMap(original, declaration) {
  if (declaration === undefined) return null;
  assertStJson(declaration);
  if (!declaration || Object.keys(declaration).some(key => !['id','templatePath','stateRoot','applyStateFunction','buttons','authorStateMap'].includes(key)) ||
    typeof declaration.id !== 'string' || !declaration.id || !pathOk(declaration.templatePath) ||
    !/^[A-Za-z_$][\w$]*$/.test(declaration.stateRoot) || !/^[A-Za-z_$][\w$]*$/.test(declaration.applyStateFunction) ||
    !Array.isArray(declaration.buttons) || !declaration.buttons.length || declaration.buttons.some(id => typeof id !== 'string' || !/^[\w-]+$/.test(id)) ||
    !declaration.authorStateMap || !Object.keys(declaration.authorStateMap).length) throw bad();
  const destinations=[];
  for (const [local, formal] of Object.entries(declaration.authorStateMap)) {
    if (!pathOk(local.split('.')) || !pathOk(formal)) throw bad();
    if (destinations.some(path => path.slice(0,formal.length).join('\0') === formal.join('\0') || formal.slice(0,path.length).join('\0') === path.join('\0'))) throw bad();
    destinations.push(formal);
  }
  const template=readAuthorPath(original,declaration.templatePath);
  if (typeof template?.htmlTemplate !== 'string' || template.enabled === false || template.disabled) throw bad();
  return { ...structuredClone(declaration), title: template.name ?? declaration.id, html: template.htmlTemplate, css: template.css ?? '' };
}

/** Original data placeholders, not script intent. Values are escaped even inside attributes. */
export function renderAuthorStateTemplate(source, values, { preserveBindings = false, displayBindings } = {}) {
  const scripts=[];
  const markup=source.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,script=>{const marker=`\uE000AUTHOR_SCRIPT_${scripts.length}\uE001`;scripts.push({marker,script});return marker;});
  const lookup=(field,scope) => Object.hasOwn(scope,field) ? scope[field] : readAuthorPath(scope,field.split('.'));
  // Keep literal keys as single segments until the frame path is emitted.
  const qualify=(field,scope,paths) => {
    if (Object.hasOwn(scope,field)) return Object.hasOwn(paths,field) ? paths[field] : [field];
    const [root,...tail]=field.split('.');
    return Object.hasOwn(paths,root) ? [...paths[root],...tail] : [root,...tail];
  };
  const ambiguous = (segments, path) => segments.length > 1 &&
    (Object.hasOwn(values, path) || segments.some(key => key.includes('.')));
  const retained = segments => {
    const path = segments.join('.') || 'this';
    if (segments.length) {
      // The frame checks a whole root key first, then walks dot-separated keys.
      if (ambiguous(segments, path))
        throw Object.assign(stError('ST_AUTHOR_STATE_BINDING','原模板绑定无法从根数据定位'),{field:path});
      displayBindings?.leaf(path, true);
    }
    return `{{${path}}}`;
  };
  // Parse blocks before reading any row. Even an empty or skipped branch must close correctly.
  function parse() {
    const parts = [], stack = [];
    let target = parts, cursor = 0, inRow = false;
    const invalid = () => { throw stError('ST_AUTHOR_STATE_BINDING','原模板块结构或条件无效'); };
    const starts = /\{\{\s*(?:[#/]|else(?=\s|\}\}))/g;
    const token = /\{\{\s*([^{}]*?)\s*\}\}/y;
    let start;
    while ((start = starts.exec(markup))) {
      token.lastIndex = start.index;
      const match = token.exec(markup);
      if (!match) invalid();
      if (start.index > cursor) target.push(markup.slice(cursor, start.index));
      cursor = starts.lastIndex = token.lastIndex;
      const text = match[1];
      const opening = /^#(each|if|unless)\s+(@first|[\p{L}\p{N}_.$-]+)(?:\s+as\s+([\p{L}\p{N}_$]+))?$/u.exec(text);
      if (opening) {
        const [, kind, field, name] = opening;
        if (!pathOk(field.split('.')) || (name && !pathOk([name]))) invalid();
        if (kind === 'each' ? field === '@first' : !inRow || name) invalid();
        const block = { kind, field, name, yes: [], no: [] };
        target.push(block);
        stack.push({ block, parent: target, inRow, from: cursor });
        target = block.yes;
        if (kind === 'each') inRow = true;
      } else {
        const frame = stack.at(-1);
        if (!frame) invalid();
        const { block } = frame;
        if (block.kind === 'each' && target === block.yes) block.source = markup.slice(frame.from, start.index);
        if (text === 'else' && target === block.yes) target = block.no;
        else if (text === '/' + block.kind) target = stack.pop().parent;
        else invalid();
        inRow = frame.inRow;
      }
    }
    if (stack.length) invalid();
    if (cursor < markup.length) target.push(markup.slice(cursor));
    return parts;
  }
  function condition(field, scope, paths) {
    if (field === '@first') return scope['@index'] === 0;
    const root = Object.hasOwn(scope, field) ? field : field.split('.')[0];
    const invalid = () => Object.assign(stError('ST_AUTHOR_STATE_BINDING','原模板条件须为行内布尔值或有限数字'), { field });
    if (!Object.hasOwn(paths, root) || !paths[root].length) throw invalid();
    const segments = qualify(field, scope, paths);
    const path = segments.join('.');
    if (ambiguous(segments, path)) throw invalid();
    const value = lookup(field, scope);
    if (typeof value !== 'boolean' && !Number.isFinite(value)) throw invalid();
    // Each already tracks this row. A condition is not a writable display leaf.
    displayBindings?.condition?.(path, value);
    return Boolean(value);
  }
  // Preserve the enumerable fields of object spread without invoking skipped getters.
  function slots(value) {
    const fields = Object.create(null);
    for (const key of Object.keys(value)) fields[key] = Object.getOwnPropertyDescriptor(value, key);
    return fields;
  }
  const render=(blocks,scope,paths,rowContext) => {
    let output='';
    for (const block of blocks) {
      if (typeof block === 'string') { output+=interpolate(block); continue; }
      const { kind, field, name, yes, no } = block;
      if (kind !== 'each') {
        const selected = condition(field, scope, paths) === (kind === 'if');
        output += render(selected ? yes : no, scope, paths, rowContext);
        continue;
      }
      const parts=field.split('.'), collection=qualify(field,scope,paths);
      const root=collection.join('.') || 'this';
      const invalid = () => Object.assign(stError('ST_AUTHOR_STATE_BINDING','原模板each绑定不是数组或对象'),{field});
      if (!pathOk(root.split('.'))) throw invalid();
      // Prefer a literal dotted key. A missing member is distinct from walking
      // through an explicitly null or scalar parent, which is a binding error.
      let items=scope;
      for (const key of Object.hasOwn(scope,field) ? [field] : parts) {
        if (items === undefined) break;
        if (items === null || typeof items!=='object') throw invalid();
        items=Object.hasOwn(items,key) ? items[key] : undefined;
      }
      if (items === undefined && displayBindings) displayBindings.leaf(root, false);
      else if (items === null || typeof items!=='object') throw invalid();
      const entries=items === undefined ? [] : Object.entries(items);
      displayBindings?.collection(root, items);
      const inherited = entries.length ? Object.getOwnPropertyDescriptors(scope) : null;
      const rows=entries.map(([key,item],index)=>{
        if (!Array.isArray(items) && !pathOk(key.split('.'))) throw invalid();
        const implicit = !name && item && typeof item==='object';
        const locals = { this:item, '@key':key, '@index':index, '@number':index+1 };
        if (name) locals[name]=item;
        const child=Object.create(null, { ...inherited, ...(implicit ? slots(item) : {}), ...Object.getOwnPropertyDescriptors(locals) });
        const segments = [...collection,key], path = segments.join('.');
        const childPaths={...paths,this:segments};
        if (name) childPaths[name]=segments;
        else if (implicit) for (const local of Object.keys(item)) {
          if (local !== 'this') childPaths[local]=[...segments,local];
        }
        const objectRow = implicit && !Array.isArray(item);
        const textRow = Array.isArray(items) && typeof item === 'string';
        if (!displayBindings || !(objectRow || textRow)) return render(yes,child,childPaths);
        const row = { name, path, missing: false };
        const rendered = render(yes,child,childPaths,row);
        if (!textRow || !row.missing) return rendered;
        // Keep the scalar once as text, never as a partially bound author action.
        const text = preserveBindings ? retained(segments) : escapeDisplayHtml(item).replaceAll('{', '&#123;');
        return index ? ' ' + text : text;
      });
      displayBindings?.repeat?.(root,items,rows,block.source);
      output+=entries.length ? rows.join('') : render(no,scope,paths,rowContext?.name ? undefined : rowContext);
    }
    return output;

    // Only scan this scope's original text, never a child's rendered rows.
    function interpolate(segment) {
      return segment.replace(/\{\{\s*([\p{L}\p{N}_.$@-]+(?:\[(?:0|[1-9]\d*)\](?:\.[\p{L}\p{N}_.$@-]+)?)*)\s*\}\}/gu, bind);
    }
    function bind(_whole, expression) {
      const field = indexedField(expression, scope);
      const segments = qualify(field,scope,paths);
      const value=lookup(field,scope), path=segments.join('.') || 'this';
      if (field !== expression && path !== field && Object.hasOwn(values, path))
        throw Object.assign(stError('ST_AUTHOR_STATE_BINDING','原模板下标路径与完整键冲突'),{field:expression});
      if (value === undefined) {
        const dot=field.lastIndexOf('.'), parent=dot > 0 && lookup(field.slice(0,dot),scope);
        const leaf=field.slice(dot+1);
        // Only after the usual row and outer scope lookup has failed. A bare
        // field in an unaliased object row has a known parent, just like this.x.
        if (rowContext && !rowContext.name && dot < 0 && field !== 'root' && !field.includes('@') && pathOk([field])) {
          rowContext.missing = true;
          displayBindings.leaf(`${rowContext.path}.${field}`, false);
          return '';
        }
        if (rowContext?.name && dot > 0 && field.slice(0,dot) === rowContext.name && pathOk([leaf])) {
          rowContext.missing = true;
          displayBindings.leaf(path, false);
          return '';
        }
        const indexable = typeof parent === 'string' || Array.isArray(parent);
        if (!displayBindings || (indexable ? !indexKey.test(leaf) : !parent || typeof parent !== 'object') ||
          ['__proto__','constructor','prototype'].includes(leaf))
          throw Object.assign(stError('ST_AUTHOR_STATE_BINDING',`原模板缺少绑定：${field}`),{field});
        displayBindings.leaf(path, false);
        return '';
      }
      if (preserveBindings && !field.startsWith('@')) return retained(segments);
      if (!field.startsWith('@') && path !== 'this') displayBindings?.leaf(path, true);
      return escapeDisplayHtml(value !== null && typeof value==='object' ? JSON.stringify(value) : String(value ?? ''));
    }
  };
  const blocks = parse();
  const initial = Object.create(null, { ...slots(values), this: { value: values } });
  let result=render(blocks,initial,{this:[]});
  for(const {marker,script} of scripts)result=result.replaceAll(marker,()=>script);
  return result;
}

// The nested page calls this synchronously. Pass only pure helpers into its
// closure: no host, history, template text or author code travels with it.
function makeFixedRenderer(assetSpans, escape, validPath) {
  const invalid = () => { throw Object.assign(new Error('固定内页的模板绑定无效'), { code: 'ST_AUTHOR_STATE_BINDING' }); };
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const path = field => {
    const keys = field.split('.');
    if (!validPath(keys) || !/^[\p{L}\p{N}_.$@-]+$/u.test(field)) invalid();
    return keys;
  };

  // Parse the original once. In particular, never pass a rendered loop row
  // through the outer loop's placeholder parser a second time.
  function parse(source) {
    const parts = [], stack = [];
    let target = parts, cursor = 0;
    function bindings(from, to, attribute = false) {
      const text = source.slice(from, to);
      let offset = 0;
      for (const match of text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)) {
        if (match.index > offset) target.push(text.slice(offset, match.index));
        const field = match[1];
        const each = /^#each\s+(\S+)(?:\s+as\s+([\p{L}\p{N}_$]+))?$/u.exec(field);
        if (each) {
          if (attribute || each[2] && !validPath([each[2]])) invalid();
          const block = { keys: path(each[1]), alias: each[2], rows: [] };
          target.push(block);
          stack.push({ block, parent: target });
          target = block.rows;
        } else if (field === 'else' || field === '/each') {
          const frame = stack.at(-1);
          if (attribute || !frame) invalid();
          if (field === '/each') target = stack.pop().parent;
          else if (frame.block.empty) invalid();
          else target = frame.block.empty = [];
        } else target.push({ keys: path(field) });
        offset = match.index + match[0].length;
      }
      if (offset < text.length) target.push(text.slice(offset));
    }
    for (const { start, end } of assetSpans(source)) {
      bindings(cursor, start);
      const tag = source.slice(start, end);
      cursor = start;
      // Only quoted display values are slots. Skip an entire attribute even
      // when an event handler or CSS contains something that looks like one.
      if (/^<[a-z]/i.test(tag) && !/^<(?:script|style|textarea|title)\b/i.test(tag) && tag.includes('{{')) {
        for (const attr of tag.matchAll(/\s+([^\s"'<>\/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|[^\s>]+)/gd)) {
          const span = attr.indices[2] ?? attr.indices[3];
          if (!span || !/^(?:alt|title|data-[\w:-]+|aria-[\w-]+)$/i.test(attr[1]) &&
              !(attr[1].toLowerCase() === 'src' && /^<img\b/i.test(tag))) continue;
          target.push(source.slice(cursor, start + span[0]));
          bindings(start + span[0], start + span[1], true);
          cursor = start + span[1];
        }
      }
      target.push(source.slice(cursor, end));
      cursor = end;
    }
    bindings(cursor, source.length);
    if (stack.length) invalid();
    return parts;
  }

  function render(parts, scope, row) {
    let output = '';
    for (const part of parts) {
      if (typeof part === 'string') { output += part; continue; }
      const { keys, rows, alias } = part;
      const local = row && keys.length === 1 && !keys[0].startsWith('@') && keys[0] !== 'this';
      let value = local ? row : scope;
      for (const key of keys) {
        if (!object(value) && !Array.isArray(value)) invalid();
        value = Object.hasOwn(value, key) ? value[key] : undefined;
      }
      if (rows) {
        if (value !== undefined && !object(value) && !Array.isArray(value)) invalid();
        const entries = Object.entries(value ?? {});
        if (!entries.length) output += render(part.empty ?? [], scope, row);
        for (const [index, [key, item]] of entries.entries()) {
          if (!object(item) || !validPath(key.split('.'))) invalid();
          const child = { ...scope, ...(alias ? { [alias]: item } : item), this: item,
            '@key': key, '@index': index, '@number': index + 1 };
          output += render(rows, child, alias ? undefined : item);
        }
      } else if (value === undefined && local) continue;
      else if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) output += escape(value);
      else invalid();
    }
    return output;
  }
  return function renderFixedChildTemplate(source, values) {
    if (typeof source !== 'string' || !object(values)) invalid();
    return render(parse(source), { ...values, this: values });
  };
}

export const renderFixedChildTemplate = makeFixedRenderer(authorAssetSpans, escapeDisplayHtml, pathOk);
export function fixedChildTemplateSource() {
  return `(${makeFixedRenderer})(${authorAssetSpans}, ${escapeDisplayHtml}, ${pathOk})`;
}

/** All differences are evidence; only explicitly mapped paths enter the host state. */
export function diffAuthorState(before, after, path=[], rows=[]) {
  if (JSON.stringify(before) === JSON.stringify(after)) return rows;
  if (before && after && typeof before === 'object' && typeof after === 'object' && !Array.isArray(before) && !Array.isArray(after)) {
    for (const key of new Set([...Object.keys(before),...Object.keys(after)])) diffAuthorState(before[key],after[key],[...path,key],rows);
  } else rows.push({ path, ...(before === undefined ? {} : { before }), ...(after === undefined ? { removed:true } : { value:after }) });
  return rows;
}
export function applyAuthorStateDiff(state, declaration, input) {
  if (input.declarationId !== declaration?.id || !Array.isArray(input.changes)) throw stError('ST_AUTHOR_STATE_MAP','作者状态提交声明不符');
  assertStJson(input.changes);
  const next=structuredClone(state), applied=[], unmapped=[], seen=new Set();
  for (const change of input.changes) {
    const identity=JSON.stringify(change.path);
    if (!pathOk(change.path) || Object.keys(change).some(key=>!['path','before','value','removed'].includes(key)) || seen.has(identity)) throw stError('ST_AUTHOR_STATE_DIFF','作者状态差异无效');
    seen.add(identity);
    const formal=Object.entries(declaration.authorStateMap).find(([local])=>JSON.stringify(local.split('.'))===identity)?.[1];
    if (!formal) { unmapped.push(structuredClone(change)); continue; }
    if (change.removed || !Object.hasOwn(change,'value')) throw stError('ST_AUTHOR_STATE_DIFF','映射变量删除尚未接入');
    let parent=next;
    for(const key of formal.slice(0,-1)) {
      if (!parent || typeof parent !== 'object' || !Object.hasOwn(parent,key)) throw stError('ST_AUTHOR_STATE_MAP','正式映射父路径不存在');
      parent=parent[key];
    }
    parent[formal.at(-1)]=structuredClone(change.value); applied.push({localPath:change.path,path:formal,value:change.value});
  }
  return { state:next,applied,unmapped };
}
