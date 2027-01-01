import { readFile } from 'node:fs/promises';
import { dirname, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const entry = 'packages/client/creator-panel/installation/fixed-display-router-entry.mjs';

/** Read-only build intake: all literal source dependencies and precise unresolved executable edges. */
export async function inspectFixedDisplaySourceGraph({ typescript: ts, readSource = readFile }) {
  const seen = new Set(), files = [], dynamic = [], missing = [], external = [];
  async function visit(path) {
    if (seen.has(path)) return;
    seen.add(path);
    let source;
    try { source = await readSource(path, 'utf8'); }
    catch (error) { missing.push({ path: relative(root, path).replaceAll('\\', '/'), code: error.code }); return; }
    const relativePath = relative(root, path).replaceAll('\\', '/');
    files.push({ path: relativePath, bytes: Buffer.byteLength(source) });
    const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const pending = [];
    function record(literal, node) {
      if (!ts.isStringLiteralLike(literal)) {
        dynamic.push({ path: relativePath, line: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1,
          expression: node.getText(ast) }); return;
      }
      const spec = literal.text;
      if (spec.startsWith('node:')) return;
      if (spec.startsWith('.')) pending.push(resolve(dirname(path), spec));
      else if (spec.startsWith('file:')) pending.push(fileURLToPath(spec));
      else external.push({ path: relativePath, specifier: spec });
    }
    function walk(node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier)
        record(node.moduleSpecifier, node);
      else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
        || ts.isIdentifier(node.expression) && node.expression.text === 'require')) record(node.arguments[0], node);
      ts.forEachChild(node, walk);
    }
    walk(ast);
    for (const target of pending) {
      if (isAbsolute(target)) await visit(target);
    }
  }
  await visit(resolve(root, entry));
  return { format: 'c01-fixed-display-source-intake@1', entry, files, dynamic, missing, external,
    buildComplete: dynamic.length === 0 && missing.length === 0 && external.length === 0 };
}
