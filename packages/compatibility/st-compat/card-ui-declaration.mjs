const fail = message => Object.assign(new Error(message), { code: 'ST_CARD_UI_DECLARATION' });

/** An author/host declaration, never inferred from model output or HTML. */
export function compileCardUiDeclaration(source, supplied) {
  const declaration = supplied ?? source.extensions?.cardUi;
  if (declaration !== undefined && (!declaration || typeof declaration.iframe !== 'boolean' ||
    Object.keys(declaration).some(key => key !== 'iframe'))) throw fail('cardUi 须只声明 iframe 布尔值');
  return { iframe: declaration?.iframe === true };
}
