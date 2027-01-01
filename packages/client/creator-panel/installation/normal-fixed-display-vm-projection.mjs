/** 只用于normal fixed-display构建，不改变canonical factory省略选域合同。 */
export function projectNormalFixedDisplayVmFactory(source, { typescript: ts } = {}) {
  const fail = message => { throw Object.assign(new Error(`normal fixed-display VM: ${message}`), { code: 'NORMAL_FIXED_DISPLAY_VM_SOURCE' }); };
  if (typeof source !== 'string' || !ts?.createSourceFile) fail('需要完整source与TypeScript parser');
  const ast = ts.createSourceFile('code-snapshot.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (ast.parseDiagnostics.length) fail('source存在语法诊断');
  const factories = ast.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === 'createCodeSnapshotFactory');
  if (factories.length !== 1) fail('需要唯一原factory');
  const factory = factories[0];
  if (factory.parameters.length !== 1 || factory.parameters[0].getText(ast) !== '{ manifest, snapshot, verifiedCode, executionDomain }') fail('原factory参数漂移');
  if (ast.statements.some(node => ts.isImportDeclaration(node) && node.moduleSpecifier.text === './code-snapshot-vm.mjs')) fail('VM import已存在');
  const contracts = ast.statements.filter(node => ts.isImportDeclaration(node)
    && node.moduleSpecifier.text === './contracts.mjs' && node.importClause?.namedBindings?.getText(ast) === '{ ContractError }');
  if (contracts.length !== 1) fail('原contracts import接点漂移');
  const parameter = factory.parameters[0];
  const edits = [
    { kind: 'normal-vm-import', start: contracts[0].end, end: contracts[0].end, before: '', after: "\nimport { createCodeSnapshotVmDomain } from './code-snapshot-vm.mjs';" },
    { kind: 'normal-vm-default', start: parameter.getStart(ast), end: parameter.end,
      before: parameter.getText(ast), after: '{ manifest, snapshot, verifiedCode, executionDomain = createCodeSnapshotVmDomain() }' },
  ];
  let projected = source;
  for (const row of [...edits].reverse()) projected = projected.slice(0, row.start) + row.after + projected.slice(row.end);
  const next = ts.createSourceFile('normal-code-snapshot.mjs', projected, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (next.parseDiagnostics.length) fail('投影存在语法诊断');
  let inverse = projected;
  for (const [index, row] of [...edits.entries()].reverse()) {
    const shift = edits.slice(0, index).reduce((sum, earlier) => sum + earlier.after.length - earlier.before.length, 0);
    const start = row.start + shift;
    inverse = inverse.slice(0, start) + row.before + inverse.slice(start + row.after.length);
  }
  if (inverse !== source) fail('投影非唯一两差额');
  return { source: projected, before: source, edits, selection: 'normal-default-vm', canonicalDefaultChanged: false };
}
