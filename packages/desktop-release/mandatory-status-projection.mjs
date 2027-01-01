const EXPECTED_PRODUCT_SENDER = "assertProductSender = (event: IpcMainInvokeEvent): BrowserWindow => {\n    assertDesktopSender(event, ['app'])\n    if (mainWindow === undefined || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents\n      || event.senderFrame === null || event.senderFrame !== mainWindow.webContents.mainFrame) {\n      throw new Error('dsh desktop: rejected IPC from an unowned renderer')\n    }\n    return mainWindow\n  }";
const EXPECTED_POLICY_BRANCH = "if (policyConfig !== undefined) {\n    if (policyConfig.authentication === 'feishu-test') {\n      policyAuth = new DesktopPolicyTestAuth(policyConfig.origin, policyConfig.allowedAuthOrigins, locale,\n        () => mandatoryUI?.confirmationWindow ?? currentDialogWindow(),\n        (event) => { console.info(`desktop policy authentication: ${event}`); updateJournal?.action(`policy-login-${event}`) })\n    }\n    if (!['win32', 'darwin'].includes(process.platform) || !['x64', 'arm64'].includes(process.arch)) throw new Error('desktop policy: unsupported platform')\n    let wasBlocking = false\n    mandatoryPolicy = new DesktopMandatoryUpdatePolicy(policyConfig, {\n      platform: process.platform as 'win32' | 'darwin', arch: process.arch as 'x64' | 'arm64',\n      get channel() { return updates.selectedChannel },\n      bundledDshVersion: app.isPackaged ? readDesktopRuntime(resources.dsh).release.version : app.getVersion(),\n    }, (state) => {\n      if (state.error !== 'authentication-required') policyAuthenticationQueued = false\n      if (state.blocking) {\n        for (const controller of ordinaryDialogs) controller.abort()\n        if (!wasBlocking) updateDialog.cancel()\n      }\n      mandatoryUI?.sync()\n      if (state.blocking && !wasBlocking) void updateSchedule.check(false, true).catch((error: unknown) => { console.error(error) })\n      wasBlocking = state.blocking\n    }, policyAuth?.request, () => desktopClientMetadata(locale.id))\n    const policy = mandatoryPolicy\n    mandatoryUI = new DesktopMandatoryUpdateWindow({\n      overlays: updateOverlays,\n      preload: fileURLToPath(new URL('./preload-mandatory.cjs', import.meta.url)), locale,\n      allowedPageOrigins: policyConfig.allowedPageOrigins, parent: () => mainWindow,\n      policy: () => policy.state, update: () => updates.state,\n      refresh: async () => {\n        if (channelState?.error !== undefined) await showConfigurationError()\n        if (channelState?.error === undefined) await Promise.all([checkPolicyManually(), updateSchedule.check(true)])\n      },\n      download: downloadUpdate, install: version => updates.install(version),\n    })\n    void mandatoryPolicy.check('launch').then((state) => {\n      if (app.isPackaged && state.error === 'authentication-required' && !isQuitting()) queuePolicyAuthentication()\n    }).catch((error: unknown) => { console.error(error) })\n  }";
const EXPECTED_WINDOW_IMPORT = "import { DesktopMandatoryUpdateWindow } from './mandatory-update-window.ts'";

function fail(message) {
  throw Object.assign(new Error(message), { code: 'DESKTOP_MANDATORY_STATUS_SOURCE' });
}

/** 无政策只答原状态查询；有政策原owner、权限、action与启动链不变。 */
export function projectDesktopMandatoryStatusSource(source, { typescript: ts } = {}) {
  if (typeof source !== 'string' || !ts?.createSourceFile) fail('mandatory status: source and TypeScript parser are required');
  const file = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  if (file.parseDiagnostics.length !== 0) fail('mandatory status: invalid TypeScript source');
  const nodes = [];
  const visit = node => { nodes.push(node); ts.forEachChild(node, visit); };
  visit(file);
  const one = (rows, label) => {
    if (rows.length !== 1) fail('mandatory status: missing or duplicate ' + label);
    return rows[0];
  };
  const scope = node => {
    let parent = node.parent;
    while (parent && !ts.isFunctionDeclaration(parent)) parent = parent.parent;
    return parent?.name?.text;
  };
  if (file.statements.some(node => ts.isImportDeclaration(node) && node.moduleSpecifier.text === './mandatory-update-ipc.ts')
    || nodes.some(node => ts.isCallExpression(node) && node.expression.getText(file) === 'ipcMain.handle'
      && node.arguments[0] && (node.arguments[0].getText(file) === 'MANDATORY_IPC.status'
        || (ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === 'dsh-desktop:mandatory-status')))) {
    fail('mandatory status: status registration already present');
  }
  const windowImport = one(file.statements.filter(node => ts.isImportDeclaration(node)
    && node.moduleSpecifier.text === './mandatory-update-window.ts'), 'mandatory window import');
  if (windowImport.getText(file) !== EXPECTED_WINDOW_IMPORT) fail('mandatory status: original window import drift');
  const sender = one(nodes.filter(node => ts.isVariableDeclaration(node) && node.name.getText(file) === 'assertProductSender'), 'product sender');
  if (scope(sender) !== 'main' || sender.getText(file) !== EXPECTED_PRODUCT_SENDER) fail('mandatory status: original product sender drift');
  const config = one(nodes.filter(node => ts.isVariableDeclaration(node) && node.name.getText(file) === 'policyConfig'), 'policy config');
  if (scope(config) !== 'main' || config.initializer?.getText(file) !== 'resolveDesktopPolicyConfig(policyInput, !app.isPackaged)') {
    fail('mandatory status: original policy resolver drift');
  }
  const configured = one(nodes.filter(node => ts.isIfStatement(node)
    && node.expression.getText(file) === 'policyConfig !== undefined'), 'configured policy branch');
  if (scope(configured) !== 'main' || configured.elseStatement !== undefined
    || configured.getText(file) !== EXPECTED_POLICY_BRANCH) fail('mandatory status: original configured policy branch drift');
  const lf = String.fromCharCode(10);
  const crlf = String.fromCharCode(13, 10);
  const nl = source.includes(crlf) ? crlf : lf;
  const disabled = [
    ' else {',
    '    ipcMain.handle(MANDATORY_IPC.status, (event): MandatoryUpdateView => {',
    '      assertProductSender(event)',
    '      return { locale, policy: { blocking: false, checking: false }, update: updates.state, deferred: false }',
    '    })',
    '  }',
  ].join(nl);
  const edits = [
    { seam: 'mandatory-view-and-ipc-import', start: windowImport.getStart(file), end: windowImport.end,
      before: windowImport.getText(file),
      after: "import { DesktopMandatoryUpdateWindow, type MandatoryUpdateView } from './mandatory-update-window.ts'" + nl
        + "import { MANDATORY_IPC } from './mandatory-update-ipc.ts'" },
    { seam: 'unconfigured-status-only', start: configured.end, end: configured.end, before: '', after: disabled },
  ];
  let projected = source;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    projected = projected.slice(0, edit.start) + edit.after + projected.slice(edit.end);
  }
  const after = ts.createSourceFile('main.ts', projected, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  if (after.parseDiagnostics.length !== 0) fail('mandatory status: projection produced invalid TypeScript');
  return { source: projected, edits };
}
