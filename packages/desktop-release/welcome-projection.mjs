// 已准原入口和正常键盘首用的构建期投影。运行时不依赖历史候选目录。
export const enterWorkspaceLabels = Object.freeze({
  en: 'Continue to workspace', 'zh-CN': '先进入工作区', ja: 'ワークスペースへ進む',
  es: 'Continuar al espacio de trabajo', fr: 'Continuer vers l’espace de travail',
  de: 'Zum Arbeitsbereich', ru: 'Перейти в рабочую область', pt: 'Continuar para o espaço de trabalho',
});

export function projectWelcomeEntry(source, { typescript: ts } = {}) {
  if (typeof source !== 'string' || !ts?.createSourceFile || !ts?.forEachChild) throw new TypeError('welcome投影需要源码和TypeScript parser。');
  const fail = () => { throw Object.assign(new Error('原welcome入口或skip seam已变，拒绝不明投影'), { code: 'DESKTOP_WELCOME_SOURCE_CHANGED' }); };
  const ast = ts.createSourceFile('WelcomePage.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  if (ast.parseDiagnostics.length || source.includes('id="enter-workspace"')) fail();
  const entries = [], skips = [];
  function visit(node) {
    if (ts.isJsxElement(node)) {
      const id = node.openingElement.attributes.properties.find(attr => ts.isJsxAttribute(attr) && attr.name.getText(ast) === 'id');
      if (id?.initializer && ts.isStringLiteral(id.initializer) && id.initializer.text === 'entry-actions') entries.push(node);
    }
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'skip') skips.push(node);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  if (entries.length !== 1 || skips.length !== 1 || !skips[0].getText(ast).includes('await api.skip()')) fail();
  const entry = entries[0];
  if (!entry.openingElement.getText(ast).includes("hidden={page !== 'entry'}") ||
      !entry.getText(ast).includes('id="sign-in"') || !entry.getText(ast).includes('id="api-key"')) fail();
  const insertion = '\n        <p id="entry-error" className="key-error" role="alert" hidden={error === \'\'} style={{ top: \'auto\', bottom: \'calc(100% + 8px)\', margin: 0 }}>{error}</p>\n' +
    '        <button id="enter-workspace" className="back" type="button" disabled={busy} onClick={() => { void skip() }}>{(' +
    JSON.stringify(enterWorkspaceLabels) + ')[api.id]}</button>\n      ';
  const position = entry.closingElement.getStart(ast);
  const changes = [{ kind: 'entry-workspace-and-error', start: position, end: position, before: '', after: insertion }];
  for (const expectedId of ['sign-in', 'api-key']) {
    const buttons = [];
    const scan = node => {
      if (ts.isJsxOpeningElement(node) && node.tagName.getText(ast) === 'button') {
        const id = node.attributes.properties.find(attr => ts.isJsxAttribute(attr) && attr.name.getText(ast) === 'id');
        if (id?.initializer && ts.isStringLiteral(id.initializer) && id.initializer.text === expectedId) buttons.push(node);
      }
      ts.forEachChild(node, scan);
    };
    scan(entry);
    if (buttons.length !== 1) fail();
    const button = buttons[0];
    if (button.attributes.properties.some(attr => attr.name?.getText(ast) === 'disabled')) fail();
    const handlers = button.attributes.properties.filter(attr => attr.name?.getText(ast) === 'onClick');
    const expression = handlers[0]?.initializer?.expression;
    if (handlers.length !== 1 || !expression || !ts.isArrowFunction(expression) || !ts.isBlock(expression.body)) fail();
    if (!expression.body.getText(ast).startsWith("{ void api.analytics?.('auth_page_click',")) fail();
    const attrAt = handlers[0].getStart(ast), bodyAt = expression.body.getStart(ast) + 1;
    changes.push({ kind: `${expectedId}-pending-disabled`, start: attrAt, end: attrAt, before: '', after: 'disabled={busy} ' });
    changes.push({ kind: `${expectedId}-same-tick-guard`, start: bodyAt, end: bodyAt, before: '', after: ' if (busyRef.current) return;' });
  }
  changes.sort((a, b) => a.start - b.start);
  let result = source;
  for (const row of [...changes].reverse()) result = result.slice(0, row.start) + row.after + result.slice(row.end);
  const after = ts.createSourceFile('WelcomePage.tsx', result, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  if (after.parseDiagnostics.length) fail();
  return { source: result, insertion, position, changes, originalSkip: skips[0].getText(ast),
    originalEntry: entry.getText(ast), changedTarget: 'apps/desktop/src/client/WelcomePage.tsx' };
}

export const normalWelcomeCopy = Object.freeze({
  en: ['Your workspace for creating and playing', 'Explore local works first. Configure a model connection in the workspace.', 'Press Enter to open the workspace', 'Built on DeepSeek Harness'],
  'zh-CN': ['你的创作与游玩工作区', '无需 Key，先浏览本地作品；模型连接可在工作区设置。', '按 Enter 进入工作区', '基于 DeepSeek Harness'],
  ja: ['創作とプレイのワークスペース', 'まずローカル作品を閲覧。モデル接続はワークスペースで設定できます。', 'Enter でワークスペースへ', 'DeepSeek Harness を基盤に構築'],
  es: ['Tu espacio para crear y jugar', 'Explora obras locales. Configura un modelo en el espacio de trabajo.', 'Pulsa Enter para entrar', 'Basado en DeepSeek Harness'],
  fr: ['Votre espace de création et de jeu', 'Explorez les œuvres locales. Configurez un modèle dans l’espace de travail.', 'Appuyez sur Entrée pour continuer', 'Basé sur DeepSeek Harness'],
  de: ['Dein Arbeitsbereich zum Erstellen und Spielen', 'Lokale Werke erkunden. Eine Modellverbindung im Arbeitsbereich einrichten.', 'Enter öffnet den Arbeitsbereich', 'Basiert auf DeepSeek Harness'],
  ru: ['Пространство для творчества и игры', 'Просмотрите локальные работы. Подключите модель в рабочем пространстве.', 'Нажмите Enter, чтобы перейти', 'На основе DeepSeek Harness'],
  pt: ['Seu espaço para criar e jogar', 'Explore obras locais. Configure um modelo no espaço de trabalho.', 'Pressione Enter para continuar', 'Baseado no DeepSeek Harness'],
});

function changed() {
  throw Object.assign(new Error('第182版欢迎页或原挂载 seam 已变，拒绝未知投影'), { code: 'DESKTOP_WELCOME_KEYBOARD_SOURCE_CHANGED' });
}

export function projectWelcomeKeyboardFirstUse(source, { typescript: ts, normalKeyboardEntry = false } = {}) {
  if (typeof source !== 'string' || !ts?.createSourceFile || typeof normalKeyboardEntry !== 'boolean') throw new TypeError('欢迎页投影需要源码、parser和boolean选项');
  if (!normalKeyboardEntry) return { source, changes: [], selected: false };
  const ast = ts.createSourceFile('WelcomePage.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  if (ast.parseDiagnostics.length || source.includes('normalKeyboardEntry')) changed();
  const functions = new Map();
  function visit(node) { if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node.getText(ast)); ts.forEachChild(node, visit); }
  visit(ast);
  if (!functions.get('skip')?.includes('await api.skip()')) changed();
  const changes = [];
  let after = source;
  function replace(kind, before, replacement) {
    const start = after.indexOf(before);
    if (start < 0 || after.indexOf(before, start + before.length) >= 0) changed();
    after = after.slice(0, start) + replacement + after.slice(start + before.length);
    changes.push({ kind, before, after: replacement });
  }
  replace('optional-normal-prop', 'export function Welcome({ api }: { api: WelcomeApi }) {',
    'export function Welcome({ api, normalKeyboardEntry = false }: { api: WelcomeApi; normalKeyboardEntry?: boolean }) {');
  replace('normal-copy', '  const { messages: m } = api',
    '  const { messages: m } = api\n  const normalCopy = (' + JSON.stringify(normalWelcomeCopy) + ')[api.id]');
  replace('focus-refs', '  const focusEntry = useRef(false)',
    '  const focusEntry = useRef(false)\n  const workspaceButton = useRef<HTMLButtonElement>(null)\n  const initialWorkspaceFocus = useRef(normalKeyboardEntry)');
  replace('normal-title', '    document.title = m.welcomeTitle', "    document.title = normalKeyboardEntry ? 'Roleplay Harness' : m.welcomeTitle");
  replace('title-effect-deps', '  }, [api, m.welcomeTitle])', '  }, [api, m.welcomeTitle, normalKeyboardEntry])');
  replace('one-time-focus', '  useEffect(() => {\n    if (copyState',
    "  useEffect(() => {\n    if (!normalKeyboardEntry || !initialWorkspaceFocus.current || page !== 'entry' || busy || workspaceButton.current === null) return\n    initialWorkspaceFocus.current = false\n    workspaceButton.current.focus()\n  }, [normalKeyboardEntry, page, busy])\n\n  useEffect(() => {\n    if (copyState");
  replace('normal-surface-class', '<main className="welcome" aria-labelledby={heading}>', '<main className={normalKeyboardEntry && page === \'entry\' ? "welcome rph-welcome" : "welcome"} aria-labelledby={heading}>');
  replace('normal-brand', '<img className="brand" src="assets/welcome-brand.svg" alt={m.welcomeBrand} width="472" height="40" />',
    '<>{normalKeyboardEntry ? <div className="brand rph-brand">Roleplay Harness</div> : <img className="brand" src="assets/welcome-brand.svg" alt={m.welcomeBrand} width="472" height="40" />}</>');
  replace('normal-heading', '<h1 id="welcome-heading"><span>{m.welcomeTaglineBefore}</span><em>{m.welcomeTaglineBrand}</em><span>{m.welcomeTaglineAfter}</span></h1>',
    '<h1 id="welcome-heading">{normalKeyboardEntry ? normalCopy[0] : <><span>{m.welcomeTaglineBefore}</span><em>{m.welcomeTaglineBrand}</em><span>{m.welcomeTaglineAfter}</span></>}</h1>');
  replace('normal-description-credit', '<p id="welcome-description">{m.welcomeDescription}</p>',
    '<p id="welcome-description">{normalKeyboardEntry ? normalCopy[1] : m.welcomeDescription}</p>\n        {normalKeyboardEntry && <p className="rph-credit">{normalCopy[3]}</p>}');
  const entryStart = after.indexOf('      <div id="entry-actions"');
  const entryEnd = after.indexOf('      <div id="key-actions"', entryStart);
  if (entryStart < 0 || entryEnd < 0) changed();
  const originalEntry = after.slice(entryStart, entryEnd);
  if (!originalEntry.includes('className="back"') || !originalEntry.includes('disabled={busy}') || !originalEntry.includes('if (busyRef.current) return;')) changed();
  const primary = '        <button ref={workspaceButton} id="enter-workspace" className="primary" type="button" aria-describedby="workspace-keyboard-hint" disabled={busy} onClick={() => { void skip() }}>先进入工作区</button>\n';
  const translatedButton = originalEntry.match(/<button id="enter-workspace"[^\n]+<\/button>/)?.[0];
  if (!translatedButton) changed();
  const label = translatedButton.slice(translatedButton.indexOf('>{') + 1, translatedButton.lastIndexOf('</button>'));
  const normalEntry = '      <div id="entry-actions" className="actions rph-entry-actions" hidden={page !== \'entry\'}>\n' +
    primary.replace('先进入工作区', label) +
    '        <p id="workspace-keyboard-hint" className="rph-keyboard-hint">{normalCopy[2]}</p>\n' +
    '        <button id="sign-in" className="secondary" type="button" disabled={busy} onClick={() => { if (busyRef.current) return; void api.analytics?.(\'auth_page_click\', { button_name: \'sign_in\' }); void start() }}>{m.welcomeSignIn}</button>\n' +
    '        <button ref={keyButton} id="api-key" className="secondary" type="button" disabled={busy} onClick={() => { if (busyRef.current) return; void api.analytics?.(\'auth_page_click\', { button_name: \'api-key\' }); navigate(\'key\') }}>{m.welcomeApiKey}</button>\n' +
    '        <p id="entry-error" className="key-error" role="alert" hidden={error === \'\'} style={{ top: \'auto\', bottom: \'calc(100% + 8px)\', margin: 0 }}>{error}</p>\n' +
    '      </div>\n';
  replace('normal-action-order', originalEntry, '      {normalKeyboardEntry ? <>\n' + normalEntry + '      </> : <>\n' + originalEntry + '      </>}\n');
  const parsed = ts.createSourceFile('WelcomePage.tsx', after, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  if (parsed.parseDiagnostics.length) changed();
  const preserved = new Map();
  function scan(node) { if (ts.isFunctionDeclaration(node) && node.name) preserved.set(node.name.text, node.getText(parsed)); ts.forEachChild(node, scan); }
  scan(parsed);
  for (const name of ['navigate', 'showAccount', 'saveKey', 'skip', 'start', 'cancel', 'copyLink']) if (preserved.get(name) !== functions.get(name)) changed();
  return { source: after, changes, selected: true, originalSkip: functions.get('skip'), preservedFunctions: [...preserved.keys()].filter(name => name !== 'Welcome') };
}

export function projectNormalWelcomeMount(source, { normalKeyboardEntry = false } = {}) {
  if (typeof normalKeyboardEntry !== 'boolean') throw new TypeError('normalKeyboardEntry必须为boolean');
  if (!normalKeyboardEntry) return source;
  const before = '<Welcome api={window.dshWelcome} />';
  if (source.split(before).length !== 2) changed();
  return source.replace(before, '<Welcome api={window.dshWelcome} normalKeyboardEntry={true} />');
}

export const normalCss = '\n/* Roleplay Harness normal first-use projection. Authentication pages retain the original layout. */\n' +
  '.welcome.rph-welcome { grid-template-rows: 40px minmax(0, 1fr) 212px; padding-bottom: 28px; }\n' +
  '.rph-brand { text-align: center; font-family: var(--dsw-font-family-brand); font-size: 30px; font-weight: 500; line-height: 40px; }\n' +
  '.rph-welcome .tagline { max-width: 440px; white-space: normal; }\n' +
  '.rph-welcome .tagline h1 { color: var(--dsw-alias-label-primary); font-size: 24px; line-height: 32px; font-weight: 500; }\n' +
  '.rph-welcome #welcome-description { margin-top: 14px; font-size: 16px; line-height: 26px; }\n' +
  '.rph-welcome .tagline .rph-credit { margin-top: 16px; font-size: 14px; line-height: 22px; }\n' +
  '.rph-entry-actions { gap: 12px; }\n' +
  '.rph-keyboard-hint { margin: -6px 0 0; color: var(--dsw-alias-label-secondary); font-family: var(--dsw-font-family); font-size: 14px; line-height: 22px; text-align: center; }\n';
