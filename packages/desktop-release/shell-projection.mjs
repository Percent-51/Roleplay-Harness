import { win32 } from 'node:path';

/** 在构建时投影原 Desktop 的外部协议；内部 SCHEME 与 IPC 保持原样。 */
export function projectDesktopMainSource(source, { typescript, externalProtocol = 'roleplay-harness' } = {}) {
  if (externalProtocol !== 'roleplay-harness') {
    throw Object.assign(new TypeError('Desktop 外部协议必须为 roleplay-harness。'), {
      code: 'DESKTOP_EXTERNAL_PROTOCOL_INVALID',
    });
  }
  if (typeof source !== 'string' || !typescript?.createSourceFile || !typescript?.forEachChild) {
    throw new TypeError('Desktop 源码投影需要源码文本和 TypeScript parser。');
  }

  const ts = typescript;
  const file = ts.createSourceFile('desktop-main.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const changed = message => Object.assign(new Error(`Desktop 源码结构已改变：${message}`), {
    code: 'DESKTOP_SHELL_SOURCE_CHANGED',
  });
  if (file.parseDiagnostics.length) throw changed('原 main.ts 存在语法诊断。');

  const registrations = [];
  const comparisons = new Map([['dsh://open', []], ['dsh://open/', []]]);
  const identifier = (node, name) => ts.isIdentifier(node) && node.text === name;
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && identifier(node.expression.expression, 'app')
      && identifier(node.expression.name, 'setAsDefaultProtocolClient')) {
      registrations.push(node);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
      && identifier(node.left, 'url') && ts.isStringLiteral(node.right)
      && comparisons.has(node.right.text)) {
      comparisons.get(node.right.text).push(node.right);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);

  const registration = registrations[0];
  if (registrations.length !== 1 || registration.arguments.length !== 1
    || !ts.isStringLiteral(registration.arguments[0]) || registration.arguments[0].text !== 'dsh') {
    throw changed('需要唯一 app.setAsDefaultProtocolClient(\'dsh\') 调用。');
  }
  for (const [text, nodes] of comparisons) {
    if (nodes.length !== 1) throw changed(`需要唯一 url === ${JSON.stringify(text)} 比较。`);
  }

  const targets = [
    { kind: 'protocol-registration', node: registration.arguments[0], text: externalProtocol },
    { kind: 'open-url', node: comparisons.get('dsh://open')[0], text: `${externalProtocol}://open` },
    { kind: 'open-url-trailing-slash', node: comparisons.get('dsh://open/')[0], text: `${externalProtocol}://open/` },
  ];
  const changes = targets.map(({ kind, node, text }) => {
    const start = node.getStart(file);
    const end = node.getEnd();
    const before = source.slice(start, end);
    const quote = before[0];
    if ((quote !== "'" && quote !== '"') || before.at(-1) !== quote) {
      throw changed('协议目标不再是普通字符串字面量。');
    }
    return { kind, start, end, before, after: `${quote}${text}${quote}` };
  }).sort((left, right) => left.start - right.start);
  let projected = source;
  for (const change of [...changes].reverse()) {
    projected = projected.slice(0, change.start) + change.after + projected.slice(change.end);
  }
  return { source: projected, changes };
}

/** 将固定 NSIS 模板的三条构建路径投影到本次产物，不写上游模板。 */
export function projectInstallerTemplate(source, { installerSourceDir, installerBuildDir, restartBannerFile } = {}) {
  if (typeof source !== 'string') throw new TypeError('安装器模板投影需要源码文本。');
  function buildPath(value) {
    if (typeof value !== 'string' || /[\r\n"\0]/u.test(value)
      || !win32.isAbsolute(value) || win32.parse(value).root.length <= 1) {
      throw Object.assign(new TypeError('安装器构建路径必须为不含换行或双引号的 Windows 绝对路径。'), {
        code: 'DESKTOP_INSTALLER_PATH_INVALID',
      });
    }
    return win32.normalize(value);
  }
  const targets = [
    {
      kind: 'restart-banner-file',
      before: '!include "${__FILEDIR__}\\restart-banner.nsh"',
      after: `!include "${buildPath(restartBannerFile)}"`,
    },
    {
      kind: 'installer-source-directory',
      before: '!define INSTALLER_SOURCE_DIR "${__FILEDIR__}\\..\\installer"',
      after: `!define INSTALLER_SOURCE_DIR "${buildPath(installerSourceDir)}"`,
    },
    {
      kind: 'installer-build-directory',
      before: '!define /ifndef INSTALLER_BUILD_DIR "${__FILEDIR__}\\..\\.desktop-build\\targets\\win-x64\\installer-ui"',
      after: `!define /ifndef INSTALLER_BUILD_DIR "${buildPath(installerBuildDir)}"`,
    },
  ];
  const lines = [...source.matchAll(/[^\r\n]+/gu)];
  const changes = targets.map(({ kind, before, after }) => {
    const matches = lines.filter(line => line[0] === before);
    if (matches.length !== 1) {
      throw Object.assign(new Error(`安装器模板结构已改变：需要唯一 ${kind} 模板行。`), {
        code: 'DESKTOP_SHELL_SOURCE_CHANGED',
      });
    }
    return { kind, start: matches[0].index, end: matches[0].index + before.length, before, after };
  }).sort((left, right) => left.start - right.start);
  let projected = source;
  for (const change of [...changes].reverse()) {
    projected = projected.slice(0, change.start) + change.after + projected.slice(change.end);
  }
  return { source: projected, changes };
}

function projectionAst(source, typescript, name) {
  if (typeof source !== 'string' || !typescript?.createSourceFile) throw new TypeError('Desktop退出投影需要源码与TypeScript parser。');
  const ts = typescript;
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const changed = message => Object.assign(new Error(`Desktop退出源码结构已改变：${message}`), { code: 'DESKTOP_SHELL_SOURCE_CHANGED' });
  if (file.parseDiagnostics.length) throw changed('输入有语法诊断。');
  const all = [];
  const visit = node => { all.push(node); ts.forEachChild(node, visit); };
  visit(file);
  const one = (predicate, label) => { const nodes = all.filter(predicate); if (nodes.length !== 1) throw changed(`需要唯一${label}。`); return nodes[0]; };
  const text = node => node.getText(file);
  const exact = (node, expected, label) => { if (text(node) !== expected) throw changed(`${label}漂移。`); return node; };
  const edits = [];
  const edit = (node, after, kind) => edits.push({ kind, start: node.getStart(file), end: node.end, before: text(node), after });
  const insert = (position, after, kind) => edits.push({ kind, start: position, end: position, before: '', after });
  const replace = (start, end, after, kind) => edits.push({ kind, start, end, before: source.slice(start, end), after });
  const finish = () => {
    edits.sort((a, b) => a.start - b.start);
    for (let i = 1; i < edits.length; i++) if (edits[i].start < edits[i - 1].end) throw changed('投影目标重叠。');
    let projected = source;
    for (const row of [...edits].reverse()) projected = projected.slice(0, row.start) + row.after + projected.slice(row.end);
    if (ts.createSourceFile(name, projected, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS).parseDiagnostics.length) throw changed('投影后有语法诊断。');
    return { source: projected, changes: edits };
  };
  return { ts, file, one, text, exact, edit, insert, replace, finish, changed };
}

/** 正常退出先产品pre-stop，成功才执行原finishQuit完整副作用正文。 */
export function projectDesktopQuitSource(source, { typescript } = {}) {
  const p = projectionAst(source, typescript, 'desktop-main.ts');
  const { ts, one, text, edit, insert, exact, changed } = p;
  const variable = name => one(node => ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name, name);
  const backend = variable('backend');
  if (!ts.isNewExpression(backend.initializer) || text(backend.initializer.expression) !== 'DesktopBackendController') throw changed('backend原controller构造漂移。');
  insert(backend.parent.parent.getStart(p.file), 'let productStopHost: DesktopHostProcess | undefined\n  let productQuitPending: Promise<void> | undefined\n  ', 'quit-pending-owner');
  const host = one(node => ts.isVariableDeclaration(node) && node.name?.text === 'host'
    && node.pos > backend.pos && node.end < backend.end, 'backend host');
  if (!ts.isNewExpression(host.initializer) || text(host.initializer.expression) !== 'DesktopHostProcess'
    || !text(backend).includes(text(host))) throw changed('backend原Host构造漂移。');
  insert(host.parent.parent.end, '\n    productStopHost = host', 'quit-host-owner');
  const quit = variable('finishQuit');
  if (!ts.isArrowFunction(quit.initializer) || !ts.isBlock(quit.initializer.body) || text(quit.initializer.type) !== 'void') throw changed('finishQuit类型漂移。');
  const body = quit.initializer.body;
  exact(body.statements[0], 'quitting = true', 'finishQuit首副作用');
  exact(body.statements[1], 'shuttingDown = true', 'finishQuit第二副作用');
  const required = ['quitConfirmation.dispose', 'backend.close', 'platformView.dispose', 'disposeFileDrag', 'mainWindow.hide', 'welcomeWindow.hide'];
  for (const seam of required) one(node => ts.isCallExpression(node) && text(node.expression) === seam
    && node.pos > body.pos && node.end < body.end && node.arguments.length === 0, `finishQuit ${seam}`);
  const calls = [];
  const visit = node => { if (ts.isCallExpression(node) && text(node.expression) === 'finishQuit') calls.push(node); ts.forEachChild(node, visit); };
  visit(p.file);
  if (calls.length !== 3 || calls.some(node => node.arguments.length)) throw changed('全部三个正常finishQuit入口漂移。');
  const original = source.slice(body.getStart(p.file) + 1, body.end - 1);
  edit(quit.initializer, `(): void => {
    if (productQuitPending !== undefined) return
    const task = (async () => {
      try {
        const observedHost = productStopHost
        if (observedHost !== undefined && !observedHost.hasOwnedChild && productStopHost === observedHost) productStopHost = undefined
        if (productStopHost !== undefined) await productStopHost.prepareProductStop()
      } catch (error: unknown) {
        console.error(error)
        if (!enteredWorkspace && !recovery.active) {
          try { await showWelcome() }
          catch (welcomeRecoveryError: unknown) { console.error('Welcome restoration after product stop rejection failed:', welcomeRecoveryError) }
        }
        await ordinaryMessageBox({ type: 'error', title: 'Roleplay Harness',
          message: locale.id === 'zh-CN' ? '保存退出失败，窗口保持打开。请处理未完成操作后再次退出。' : 'Save and exit failed. The window remains open; retry after completing pending operations.',
          detail: error instanceof Error ? error.message : String(error) }).catch((failure: unknown) => { console.error(failure) })
        return
      }
${original}
    })()
    productQuitPending = task
    void task.finally(() => { if (productQuitPending === task) productQuitPending = undefined }).catch((error: unknown) => { console.error(error) })
  }`, 'quit-before-side-effects');
  return p.finish();
}

/** X 只选择退出入口；保存、Host ACK、Job 排空仍由原 finishQuit 持有。 */
export function projectDesktopWindowCloseSource(source, { typescript } = {}) {
  const p = projectionAst(source, typescript, 'desktop-main.ts');
  const { ts, one, text, exact, edit, insert, changed } = p;
  const pending = one(node => ts.isVariableDeclaration(node) && node.name?.text === 'productQuitPending', 'productQuitPending');
  exact(pending, 'productQuitPending: Promise<void> | undefined', '原保存单飞 owner');
  insert(pending.parent.parent.end, '\n  let windowClosePending: Promise<void> | undefined', 'window-close-decision-owner');
  const close = one(node => ts.isCallExpression(node) && text(node.expression) === 'window.on'
    && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === 'close', '主窗口 close');
  const callback = close.arguments[1];
  if (!ts.isArrowFunction(callback) || !ts.isBlock(callback.body)) throw changed('主窗口 close callback 漂移。');
  exact(callback.body, `{
      if (quitting || shellInstallerOwnsQuit || sessionEnding) return
      event.preventDefault()
      if (updateDialog.isOpen) { updateDialog.focus(); return }
      const hide = (): void => {
        if (!quitting && !shellInstallerOwnsQuit && !sessionEnding && !window.isDestroyed()) hideMainWindow(window)
      }
      if (backgroundNotice === undefined) hide()
      else backgroundNotice.close(hide)
    }`, '原主窗口隐藏入口');
  edit(callback.body, `{
      if (quitting || shellInstallerOwnsQuit || sessionEnding) return
      event.preventDefault()
      if (updateDialog.isOpen) { updateDialog.focus(); return }
      if (windowClosePending !== undefined || productQuitPending !== undefined) return
      const task = (async () => {
        const choice = await ordinaryMessageBox({ type: 'question', title: 'Roleplay Harness',
          message: locale.id === 'zh-CN' ? '关闭窗口前，请选择：' : 'Before closing the window, choose:',
          detail: locale.id === 'zh-CN' ? '保存并退出会等待保存完成；最小化会保留当前会话和后台任务。' : 'Save and exit waits for saving; minimize keeps the current session and background tasks running.',
          buttons: locale.id === 'zh-CN' ? ['保存并退出', '最小化', '取消'] : ['Save and exit', 'Minimize', 'Cancel'],
          defaultId: 2, cancelId: 2, noLink: true }, window)
        if (quitting || shellInstallerOwnsQuit || sessionEnding || window.isDestroyed()) return
        if (choice.response === 0) finishQuit()
        else if (choice.response === 1) window.minimize()
      })()
      windowClosePending = task
      void task.finally(() => { if (windowClosePending === task) windowClosePending = undefined })
        .catch((error: unknown) => { console.error(error) })
    }`, 'window-close-choice');
  const comment = '// Closing hides: the page and the Host keep running, and the next show resumes the same document.';
  const commentStart = source.lastIndexOf(comment, close.getStart(p.file));
  if (commentStart < 0 || source.slice(commentStart + comment.length, close.getStart(p.file)).trim()) throw changed('主窗口 close 注释位置漂移。');
  // 只改与新行为直接相邻的旧注释，不触碰其余 main 正文。
  p.replace(commentStart, commentStart + comment.length, '// Closing asks once; save and exit joins the original checkpoint/ACK quit chain.', 'window-close-comment');
  const finish = one(node => ts.isVariableDeclaration(node) && node.name?.text === 'finishQuit', 'finishQuit');
  if (!ts.isArrowFunction(finish.initializer) || !ts.isBlock(finish.initializer.body)) throw changed('原 finishQuit 漂移。');
  exact(finish.initializer.body.statements[0], 'if (productQuitPending !== undefined) return', '原退出单飞门');
  const task = one(node => ts.isVariableDeclaration(node) && node.name?.text === 'task'
    && node.pos > finish.pos && node.end < finish.end, '原 finishQuit task');
  const saveTry = one(node => ts.isTryStatement(node) && node.pos > task.pos && node.end < task.end
    && text(node.tryBlock).includes('await productStopHost.prepareProductStop()'), '原保存 try');
  const originalSave = source.slice(saveTry.tryBlock.getStart(p.file) + 1, saveTry.tryBlock.end - 1);
  if (!originalSave.includes('await productStopHost.prepareProductStop()')) throw changed('原产品保存门缺失。');
  edit(saveTry.tryBlock, `{
        const waiting = new AbortController()
        const timer = setTimeout(() => {
          const parent = currentDialogWindow()
          if (parent === undefined) return
          void updateDialog.show(parent, { type: 'info', title: 'Roleplay Harness',
            message: locale.id === 'zh-CN' ? '仍在保存中，窗口将保持打开。' : 'Still saving. The window will remain open.',
            buttons: locale.id === 'zh-CN' ? ['继续等待', '强制退出'] : ['Keep waiting', 'Force quit'],
            defaultId: 0, cancelId: 0, signal: waiting.signal }).then((choice: { response?: number } | undefined) => {
              if (choice?.response === 1) {
                quitting = true
                if (typeof app.exit === 'function') app.exit(1)
                else process.exit(1)
              }
            }).catch((error: unknown) => { console.error(error) })
        }, 30_000)
        try {
${originalSave}
        } finally { clearTimeout(timer); waiting.abort() }
      }`, 'save-wait-notification');
  const errorCopy = one(node => ts.isStringLiteral(node) && node.text === '保存退出失败，窗口保持打开。请处理未完成操作后再次退出。'
    && node.pos > finish.pos && node.end < finish.end, '原保存失败提示');
  edit(errorCopy, "'保存未完成，请重试。窗口保持打开。'", 'save-error-copy');
  const beforeQuit = one(node => ts.isCallExpression(node) && text(node.expression) === 'app.on'
    && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === 'before-quit', 'before-quit');
  const prevent = one(node => ts.isExpressionStatement(node) && text(node) === 'event.preventDefault()'
    && node.pos > beforeQuit.pos && node.end < beforeQuit.end, 'before-quit preventDefault');
  insert(prevent.end, '\n    if (windowClosePending !== undefined || productQuitPending !== undefined) { updateDialog.focus(); return }', 'join-open-close-or-save');
  return p.finish();
}

/** 原child parser/control同通道识别product-stop，拒绝前不设置stopping。 */
export function projectDesktopHostProcessSource(source, { typescript } = {}) {
  const p = projectionAst(source, typescript, 'host-process.ts');
  const { ts, one, text, edit, insert, exact, changed } = p;
  const named = (kind, name) => one(node => kind(node) && node.name?.text === name, name);
  const events = named(ts.isTypeAliasDeclaration, 'DesktopHostEvent');
  edit(events.type, `${text(events.type)} | {
  readonly type: 'product-stop'
  readonly requestId: number
  readonly error?: string
  readonly diagnostic?: string
  readonly failure?: { readonly name: string; readonly message: string; readonly stack?: string; readonly code?: string; readonly stopEvidence?: unknown }
}`, 'product-stop-response-type');
  const parser = named(ts.isFunctionDeclaration, 'isDesktopHostEvent');
  const defaultCase = one(node => ts.isDefaultClause(node) && node.getStart(p.file) > parser.pos && node.end < parser.end, 'IPC parser default');
  exact(defaultCase, 'default:\n      return false', 'IPC parser unknown默认拒绝');
  insert(defaultCase.getStart(p.file), `case 'product-stop': {
      const failure = candidate.failure
      return Number.isSafeInteger(candidate.requestId)
        && (candidate.error === undefined || typeof candidate.error === 'string')
        && (candidate.diagnostic === undefined || typeof candidate.diagnostic === 'string')
        && (failure === undefined || (typeof failure === 'object' && failure !== null
          && 'name' in failure && typeof failure.name === 'string' && 'message' in failure && typeof failure.message === 'string'
          && (!('stack' in failure) || typeof failure.stack === 'string') && (!('code' in failure) || typeof failure.code === 'string')))
    }
    `, 'product-stop-parser');
  const reject = one(node => ts.isExpressionStatement(node) && text(node) === 'request?.reject(new Error(message.error))', 'IPC错误分支');
  edit(reject, `request?.reject(message.type === 'product-stop'
          ? Object.assign(new Error(message.error), message.failure ?? {}, { diagnostic: message.diagnostic })
          : new Error(message.error))`, 'product-stop-original-error');
  const control = named(ts.isMethodDeclaration, 'control');
  const request = control.parameters[0];
  if (request.name.text !== 'request' || !text(request.type).includes("readonly type: 'quit-inspection'")) throw changed('原control请求union漂移。');
  edit(request.type, `${text(request.type)} | { readonly type: 'product-stop' }`, 'product-stop-control-request');
  const timer = one(node => ts.isExpressionStatement(node) && text(node) === 'timer = setTimeout(abort, deadlineMs)', 'control deadline');
  edit(timer, "timer = setTimeout(abort, request.type === 'product-stop' ? Math.max(deadlineMs, 60_000) : deadlineMs)", 'product-stop-hard-deadline');
  const abort = one(node => ts.isVariableDeclaration(node) && node.name?.text === 'abort'
    && node.pos > control.pos && node.end < control.end, 'control abort');
  insert(abort.parent.parent.getStart(p.file), `const disconnect = (): void => {
      this.controlRequests.get(requestId)?.reject(new Error(\`${'${operation}'}: Host disconnected\`))
    }
    `, 'product-stop-disconnect-reject');
  const requestStore = one(node => ts.isExpressionStatement(node)
    && text(node) === 'this.controlRequests.set(requestId, { resolve, reject })', 'control request store');
  insert(requestStore.end, "\n        if (request.type === 'product-stop') child.once('disconnect', disconnect)", 'product-stop-disconnect-listen');
  const cleanup = one(node => ts.isExpressionStatement(node) && text(node) === 'this.controlRequests.delete(requestId)', 'control request cleanup');
  insert(cleanup.getStart(p.file), "if (request.type === 'product-stop') child.removeListener('disconnect', disconnect)\n      ", 'product-stop-disconnect-cleanup');
  const stopping = one(node => ts.isPropertyDeclaration(node) && node.name?.text === 'stopping', 'Host stopping状态');
  exact(stopping, 'private stopping = false', 'Host stopping');
  insert(stopping.end, '\n  private productStopPending: Promise<void> | undefined\n  private productStopPrepared = false', 'product-stop-pending');
  const child = one(node => ts.isPropertyDeclaration(node) && node.name?.text === 'child', 'Host owned child');
  exact(child, 'private child: ChildProcess | undefined', 'Host child ownership');
  insert(child.end, '\n  get hasOwnedChild(): boolean { return this.child !== undefined }', 'product-stop-owned-child');
  const stop = named(ts.isMethodDeclaration, 'stop');
  exact(stop.body.statements[0], 'const child = this.child', 'stop child');
  exact(stop.body.statements[1], 'if (child === undefined) return', 'stop未创建child');
  exact(stop.body.statements[2], 'this.stopping = true', 'stop首状态副作用');
  insert(stop.getStart(p.file), `async prepareProductStop(): Promise<void> {
    if (this.productStopPrepared) return
    if (this.productStopPending !== undefined) return this.productStopPending
    const task = (async () => {
      const response = await this.control({ type: 'product-stop' }, 0, 'desktop product stop: timed out', 'desktop product stop')
      if (response.type !== 'product-stop') throw new Error('desktop product stop: Host answered with a different control response')
      this.productStopPrepared = true
    })()
    this.productStopPending = task
    try { await task } finally { if (this.productStopPending === task) this.productStopPending = undefined }
  }

  `, 'prepare-product-stop-method');
  const start = named(ts.isMethodDeclaration, 'start');
  const spawn = one(node => ts.isCallExpression(node) && text(node.expression) === 'spawn'
    && node.pos > start.pos && node.end < start.end, 'normal Host spawn');
  if (spawn.arguments.length !== 3 || text(spawn.arguments[0]) !== 'this.node'
    || !ts.isArrayLiteralExpression(spawn.arguments[1])) throw changed('normal Host spawn参数漂移。');
  const argv = spawn.arguments[1];
  const expose = argv.elements[0];
  exact(expose, "'--expose-internals'", 'normal Host首argv');
  if (argv.elements.some(node => ts.isStringLiteral(node) && node.text === '--experimental-vm-modules')) {
    throw changed('normal Host VM旗已存在，不能重复投影。');
  }
  insert(expose.end, ",\n      '--experimental-vm-modules'", 'normal-host-vm-argv');

  return p.finish();
}


