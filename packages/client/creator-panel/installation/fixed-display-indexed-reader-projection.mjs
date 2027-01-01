const fail = message => { throw Object.assign(new Error(message), { code: 'C01_FIXED_DISPLAY_INDEX_PROJECTION' }); };

/** Build-only 0.2 opt-in. Omitted usage returns the complete original reader unchanged. */
export function projectFixedDisplayIndexedReader(source, { typescript: ts, indexedFixedResources = false } = {}) {
  if (typeof indexedFixedResources !== 'boolean') fail('indexedFixedResources须boolean');
  if (!indexedFixedResources) return { source, before: source, edits: [], indexedFixedResources: false };
  const ast = ts.createSourceFile('fixed-display-evidence-reader.mjs', source, ts.ScriptTarget.Latest, true);
  if (ast.parseDiagnostics.length) fail('原reader存在语法诊断');
  const mapped = ast.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === 'mapped');
  const readdir = ast.statements.flatMap(node => ts.isVariableStatement(node) ? [...node.declarationList.declarations] : [])
    .filter(node => node.name.getText(ast) === 'readdirSync');
  if (mapped.length !== 1 || readdir.length !== 1 || !mapped[0].getText(ast).includes('fixedInventory().resources.find')) fail('原mapped/readdir接缝漂移');
  const mappedAfter = `function mapped(file) {
  const original = file instanceof URL ? fileURLToPath(file) : file;
  if (typeof original !== 'string') return file;
  const selectedValue = fixedResourceIndex().lookup(original);
  if (!selectedValue) return file;
  const target = path.resolve(directory, ...selectedValue.relative.split('/'));
  if (!path.relative(directory, target) || path.relative(directory, target).startsWith('..') || path.isAbsolute(path.relative(directory, target)))
    throw Object.assign(new Error('固定显示资源越出产品目录。'), { code: 'C01_FIXED_DISPLAY_RESOURCE' });
  return { target, row: selectedValue };
}`;
  const readdirAfter = `(file, ...args) => {
  const value = mapped(file);
  if (fixedInventory().normalDeploymentIdentity && value?.row?.directory) {
    const original = file instanceof URL ? fileURLToPath(file) : file;
    return fixedResourceIndex().entries(original).map(([name, directory]) => args[0]?.withFileTypes
      ? { name, isDirectory: () => directory, isFile: () => !directory, isSymbolicLink: () => false,
        isBlockDevice: () => false, isCharacterDevice: () => false, isFIFO: () => false, isSocket: () => false }
      : args[0]?.encoding === 'buffer' || args[0] === 'buffer' ? Buffer.from(name) : name);
  }
  return fs.readdirSync(value?.target ?? value, ...args);
}`;
  const injected = `import { createFixedDisplayResourceIndex } from './fixed-display-resource-index.mjs';\nlet addressIndex;\nconst fixedResourceIndex = () => addressIndex ??= createFixedDisplayResourceIndex(fixedInventory());\n`;
  const edits = [{ start: 0, end: 0, before: '', after: injected },
    { start: mapped[0].getStart(ast), end: mapped[0].end, before: mapped[0].getText(ast), after: mappedAfter },
    { start: readdir[0].initializer.getStart(ast), end: readdir[0].initializer.end, before: readdir[0].initializer.getText(ast), after: readdirAfter }];
  let projected = source;
  for (const edit of [...edits].reverse()) projected = projected.slice(0, edit.start) + edit.after + projected.slice(edit.end);
  if (ts.createSourceFile('indexed-reader.mjs', projected, ts.ScriptTarget.Latest, true).parseDiagnostics.length) fail('投影有语法诊断');
  return { source: projected, before: source, edits, indexedFixedResources: true };
}
