/** 构建期修正常Desktop的一次明确恢复动作；不改变bootstrap一般PARTIAL门。 */
export function projectDesktopProfileRecoverySource(source, { typescript } = {}) {
  if (typeof source !== 'string' || !typescript?.createSourceFile || !typescript?.forEachChild) {
    throw new TypeError('Desktop恢复投影需要源码文本与TypeScript parser。');
  }
  const ts = typescript;
  const file = ts.createSourceFile('project-manager.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const changed = message => Object.assign(new Error(`Desktop恢复源码结构已改变：${message}`), { code: 'DESKTOP_SHELL_SOURCE_CHANGED' });
  if (file.parseDiagnostics.length) throw changed('原project-manager存在语法诊断。');
  const classes = file.statements.filter(node => ts.isClassDeclaration(node) && node.name?.text === 'DesktopProjectManager');
  if (classes.length !== 1) throw changed('需要唯一DesktopProjectManager。');
  const methods = classes[0].members.filter(node => ts.isMethodDeclaration(node) && node.name?.getText(file) === 'disableAllPlugins');
  if (methods.length !== 1) throw changed('需要唯一disableAllPlugins。');
  const method = methods[0];
  const originalBody = "{\n    return this.withLock(() => sanitizeProfile('dsh', this.paths.profile, WEB_PROFILE.bundles))\n  }";
  if (method.parameters.length !== 0 || method.type?.getText(file) !== 'Promise<string | undefined>'
    || !method.modifiers?.some(node => node.kind === ts.SyntaxKind.AsyncKeyword)
    || method.body?.getText(file).replaceAll('\r\n', '\n') !== originalBody) {
    throw changed('disableAllPlugins锁内原sanitize调用漂移。');
  }
  const imports = file.statements.filter(node => ts.isImportDeclaration(node)
    && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === '@deepseek-ai/dsh-app-boot');
  const bindings = imports[0]?.importClause?.namedBindings;
  if (imports.length !== 1 || !bindings || !ts.isNamedImports(bindings)
    || !['initProfile', 'sanitizeProfile'].every(name => bindings.elements.some(node => node.name.text === name && node.propertyName === undefined))) {
    throw changed('需要原app-boot的initProfile／sanitizeProfile准确来源。');
  }
  const bundles = [];
  const visit = node => {
    if (ts.isVariableDeclaration(node) && node.name?.getText(file) === 'WEB_PROFILE') bundles.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (bundles.length !== 1 || bundles[0].initializer?.getText(file) !== 'PROFILE_TEMPLATES.web as ProfileTemplate') {
    throw changed('原WEB_PROFILE来源漂移。');
  }
  const before = source.slice(method.body.getStart(file), method.body.end);
  const after = `{
    return this.withLock(() => {
      const bundles = [...WEB_PROFILE.bundles, '@world-runtime/desktop-release']
      const backupPath = sanitizeProfile('dsh', this.paths.profile, bundles)
      initProfile(this.paths.profile, bundles)
      return backupPath
    })
  }`;
  const change = { kind: 'explicit-profile-recovery', start: method.body.getStart(file), end: method.body.end, before, after };
  const projected = source.slice(0, change.start) + after + source.slice(change.end);
  if (ts.createSourceFile('project-manager.ts', projected, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS).parseDiagnostics.length) {
    throw changed('投影后存在语法诊断。');
  }
  return { source: projected, changes: [change] };
}
