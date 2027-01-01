import { createHash } from 'node:crypto';
import { resolve, relative, isAbsolute, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const fail = message => { throw Object.assign(new Error(message), { code: 'C01_FIXED_DISPLAY_DEPLOYMENT' }); };
export const evidenceIdentity = bytes => ({ bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });

// Windows 绝对坐标用于跨包标识，写入清单时始终用正斜线，与部署盘无关。
const virtualRoot = posix.join('C:/', '__rph_fixed_source__');

/** These coordinates are source identities, never a host deployment directory. */
export function createPortableEvidenceCoordinates(roots, exactSources = []) {
  exactSources = [...new Set(exactSources.map(source => source.startsWith('file:') ? fileURLToPath(source) : source))];
  const ordered = roots.map(([name, root]) => [name, resolve(root)]).sort((a, b) => b[1].length - a[1].length);
  function locator(input) {
    const url = input.startsWith('file:');
    const value = url ? fileURLToPath(input) : input;
    if (!isAbsolute(value)) return input;
    const exactIndex = exactSources.findIndex(source => resolve(source) === resolve(value));
    if (exactIndex >= 0) {
      const result = `${virtualRoot}/external-sources/${exactIndex}/${value.split(/[\\/]/u).at(-1)}`;
      return url ? pathToFileURL(result).href : result;
    }
    for (const [name, root] of ordered) {
      const rel = relative(root, resolve(value));
      if (rel === '..' || rel.startsWith('..\\') || rel.startsWith('../') || isAbsolute(rel)) continue;
      const result = `${virtualRoot}/${name}${rel ? '/' + rel.replaceAll('\\', '/') : ''}`;
      return url ? pathToFileURL(result).href : result;
    }
    fail('固定来源没有明确产品身份：' + value);
  }
  function text(source) {
    let after = source;
    for (const original of exactSources) {
      const target = locator(original);
      for (const [before, replacement] of [[JSON.stringify(original).slice(1, -1), JSON.stringify(target).slice(1, -1)],
        [original.replaceAll('\\', '/'), target], [pathToFileURL(original).href, pathToFileURL(target).href]])
        after = after.split(before).join(replacement);
    }
    for (const [name, root] of ordered) {
      const target = `${virtualRoot}/${name}`;
      for (const [before, replacement] of [
        [JSON.stringify(root).slice(1, -1), JSON.stringify(target.replaceAll('/', '\\')).slice(1, -1)],
        [root.replaceAll('\\', '/'), target],
        [pathToFileURL(root).href, pathToFileURL(target).href],
      ]) after = after.split(before).join(replacement);
    }
    return after;
  }
  return { locator, text };
}

/** Dependency pins are transformed before the enclosing evidence gets its new identity. */
export function projectPortableEvidenceRows(rows, coordinates, typescript) {
  const originals = new Map(rows.map(row => [evidenceIdentity(Buffer.from(row.source)).sha256, row]));
  const done = new Map(), visiting = new Set();
  function visit(row) {
    if (done.has(row.path)) return done.get(row.path);
    if (visiting.has(row.path)) fail('固定证据 identity 依赖有环：' + row.path);
    visiting.add(row.path);
    const raw = Buffer.from(row.source), audit = evidenceIdentity(raw);
    const textual = /\.(?:mjs|cjs|js|json|ts|html|css)$/u.test(row.path);
    let source = textual ? coordinates.text(raw.toString('utf8')) : raw;
    const dependencies = [];
    if (textual) {
      for (const [hash, other] of originals) {
        if (other === row || !source.includes(hash)) continue;
        const dependency = visit(other);
        if (dependency.deployment.sha256 === hash) continue;
        dependencies.push({ path: other.path, audit: dependency.audit, deployment: dependency.deployment });
        source = projectEvidencePinReferences(source, row.path, [dependency], typescript);
      }
    }
    const bytes = Buffer.from(source), result = { ...row, source: bytes, audit, deployment: evidenceIdentity(bytes), dependencies };
    done.set(row.path, result); visiting.delete(row.path); return result;
  }
  return rows.map(visit);
}

export function projectEvidencePinReferences(source, file, rows, ts) {
  const pins = new Map(rows.filter(row => row.audit.sha256 !== row.deployment.sha256).map(row => [row.audit.sha256, row]));
  if (file.endsWith('.json')) {
    const value = JSON.parse(source);
    function visit(node) {
      if (!node || typeof node !== 'object') return;
      for (const [key, child] of Object.entries(node)) {
        const row = typeof child === 'string' && pins.get(child);
        if (row) {
          node[key] = row.deployment.sha256;
          const stem = key.replace(/sha256$/iu, '');
          const byteKey = Object.keys(node).find(name => name.toLowerCase() === (stem + 'bytes').toLowerCase());
          if (byteKey && node[byteKey] === row.audit.bytes) node[byteKey] = row.deployment.bytes;
        } else visit(child);
      }
    }
    visit(value); return JSON.stringify(value, null, 2) + '\n';
  }
  if (!/\.(?:[cm]?js|ts)$/u.test(file)) return source;
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (ast.parseDiagnostics.length) fail('证据源码有语法错误：' + file);
  const edits = new Map();
  const edit = (node, value) => edits.set(node.getStart(ast), { start: node.getStart(ast), end: node.end, value });
  function walk(node) {
    if (ts.isStringLiteralLike(node) && pins.has(node.text)) {
      const row = pins.get(node.text); edit(node, JSON.stringify(row.deployment.sha256));
      if (ts.isPropertyAssignment(node.parent) && ts.isObjectLiteralExpression(node.parent.parent)) {
        const name = node.parent.name.getText(ast).replace(/^['"]|['"]$/gu, '').replace(/sha256$/iu, '');
        const sibling = node.parent.parent.properties.find(child => ts.isPropertyAssignment(child)
          && child.name.getText(ast).toLowerCase() === (name + 'bytes').toLowerCase());
        if (sibling && ts.isNumericLiteral(sibling.initializer) && +sibling.initializer.text === row.audit.bytes) edit(sibling.initializer, String(row.deployment.bytes));
      } else if (ts.isVariableDeclaration(node.parent)) {
        const name = node.parent.name.getText(ast).replace(/_?SHA256$/iu, '');
        function bytesVariable(child) {
          if (ts.isVariableDeclaration(child) && child.name.getText(ast).replace(/_?BYTES$/iu, '') === name
            && /BYTES$/iu.test(child.name.getText(ast)) && child.initializer && ts.isNumericLiteral(child.initializer)
            && +child.initializer.text === row.audit.bytes) edit(child.initializer, String(row.deployment.bytes));
          ts.forEachChild(child, bytesVariable);
        }
        bytesVariable(ast);
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(ast);
  for (const row of [...edits.values()].sort((a, b) => b.start - a.start)) source = source.slice(0, row.start) + row.value + source.slice(row.end);
  return source;
}
