const EXPECTED_SHORTCUTS = "windowsDevToolsShortcuts: MenuItemConstructorOptions[] = [\n    { role: 'toggleDevTools', visible: false },\n    devToolsF12Shortcut,\n  ]";
const EXPECTED_F12 = "devToolsF12Shortcut: MenuItemConstructorOptions = { role: 'toggleDevTools', visible: false, accelerator: 'F12' }";
const EXPECTED_MENU = "refreshApplicationMenu = (): void => {\n    Menu.setApplicationMenu(Menu.buildFromTemplate(process.platform === 'win32'\n      ? windowsDevToolsShortcuts : [{\n        label: darwin ? app.name : currentDesktopLocale().messages.application,\n        submenu: [...applicationItems(), devToolsF12Shortcut],\n      }, ...platformMenus()]))\n    tray?.relabel()\n  }";
const INSERTION = "\n    { role: 'quit', accelerator: 'Ctrl+Q', visible: false, acceleratorWorksWhenHidden: true },";

function changed(message) {
  return Object.assign(new Error(`Desktop退出快捷键源码结构已改变：${message}`), { code: 'DESKTOP_SHELL_SOURCE_CHANGED' });
}

/** 正常Windows构建显式选择；只添加原菜单quit角色，不新增退出控制流。 */
export function projectDesktopQuitShortcutSource(source, { typescript: ts } = {}) {
  if (typeof source !== 'string' || !ts?.createSourceFile || !ts?.forEachChild) {
    throw changed('需要完整源码与TypeScript parser。');
  }
  const file = ts.createSourceFile('desktop-main.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  if (file.parseDiagnostics.length) throw changed('输入有语法诊断。');
  const nodes = [];
  const visit = node => { nodes.push(node); ts.forEachChild(node, visit); };
  visit(file);
  const declaration = name => {
    const matches = nodes.filter(node => ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name);
    if (matches.length !== 1) throw changed(`需要唯一${name}。`);
    return matches[0];
  };
  const shortcuts = declaration('windowsDevToolsShortcuts');
  const f12 = declaration('devToolsF12Shortcut');
  const menu = declaration('refreshApplicationMenu');
  if (shortcuts.getText(file) !== EXPECTED_SHORTCUTS || f12.getText(file) !== EXPECTED_F12
    || menu.getText(file) !== EXPECTED_MENU) throw changed('原两项或Windows菜单消费位置漂移。');
  const block = shortcuts.parent.parent.parent;
  if (!ts.isBlock(block) || f12.parent.parent.parent !== block || menu.parent.parent.parent !== block) {
    throw changed('原菜单不在同一作用域。');
  }
  const references = nodes.filter(node => ts.isIdentifier(node) && node.text === 'windowsDevToolsShortcuts');
  if (references.length !== 2 || references[0] !== shortcuts.name || references[1].getStart(file) < menu.getStart(file)
    || references[1].end > menu.end) throw changed('Windows数组存在额外消费者。');
  const array = shortcuts.initializer;
  if (!ts.isArrayLiteralExpression(array) || array.elements.length !== 2) throw changed('需要原准确二项数组。');
  const position = array.elements[1].end + 1;
  if (source[array.elements[1].end] !== ',') throw changed('原数组末项分隔符漂移。');
  const projected = source.slice(0, position) + INSERTION + source.slice(position);
  if (ts.createSourceFile('desktop-main.ts', projected, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS).parseDiagnostics.length) {
    throw changed('投影后有语法诊断。');
  }
  return { source: projected, changes: [{ kind: 'normal-quit-keyboard-entry', start: position, end: position, before: '', after: INSERTION }] };
}