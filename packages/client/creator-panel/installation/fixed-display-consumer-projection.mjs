import { dirname, relative } from 'node:path';

/** Normal-build only. Original callers remain untouched and keep their old defaults. */
export function projectFixedDisplayConsumerImports(source, { typescript: ts, path, conditionTarget, routerTarget } = {}) {
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true), edits = [];
  const targets = new Map([['./condition-preview-provider.mjs',conditionTarget],['./c01-fidelity-host-bridge.mjs',routerTarget]]);
  for (const node of ast.statements) if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && targets.has(node.moduleSpecifier.text)) {
    const spec = node.moduleSpecifier, value = relative(dirname(path), targets.get(spec.text)).replaceAll('\\','/');
    edits.push({start:spec.getStart(ast),end:spec.end,before:spec.getText(ast),after:JSON.stringify(value.startsWith('.')?value:'./'+value)});
  }
  if (edits.length !== 2 || ast.parseDiagnostics.length) throw Object.assign(new Error('须准确两个原query消费import。'),{code:'C01_FIXED_DISPLAY_CONSUMER'});
  let after=source;
  for(const edit of [...edits].sort((a,b)=>b.start-a.start))after=after.slice(0,edit.start)+edit.after+after.slice(edit.end);
  return {source:after,edits,originalCallersModified:false};
}
