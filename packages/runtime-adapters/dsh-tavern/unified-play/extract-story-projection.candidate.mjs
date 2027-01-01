import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { extractSingleGalScriptRuntime } from './extract-gal-script-runtime.candidate.mjs';

const extraRoots = ['renderTavernProjection', 'projectionPartsOf', 'galParagraphCount', 'pluginTextPosition',
  'tavernMarkdownLabels', 'tavernCodeLabels', 'TAVERN_STORY_TRANSCRIPT_LABELS', 'isPlayMode',
  'useTavernPluginMedia', 'createTavernPluginTextContext', 'tavernProjectionForTurn',
  'tavernLatestProjectionTurn', 'TavernPluginMediaItem', 'mountTavernLegacyMessage'];

/** Exact current StoryTranscript content expressions, in the one existing
 * native factory. Do not substitute assistant-renderer's different options. */
export async function extractStoryProjectionRuntime({ sourceRoot, galRoots }) {
  const plugin = join(resolve(sourceRoot), 'tavern-plugin');
  const original = await readFile(join(plugin, 'lib/client.js'), 'utf8');
  const { parse } = createRequire(join(plugin, 'package.json'))('acorn');
  const tree = parse(original, { ecmaVersion: 'latest', sourceType: 'script' });
  const matches = [];
  function walk(node, visit) {
    if (!node || typeof node !== 'object') return;
    visit(node);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(item => walk(item, visit));
      else if (value && typeof value === 'object') walk(value, visit);
    }
  }
  walk(tree, node => { if (node.type === 'FunctionExpression' && node.id?.name === 'StoryTranscriptRow') matches.push(node); });
  if (matches.length !== 1) throw new Error('DSHT_STORY_ROW_SOURCE');
  const row = matches[0], declarations = new Map();
  for (const statement of row.body.body) if (statement.type === 'VariableDeclaration') {
    for (const declaration of statement.declarations) {
      const names = declaration.id.type === 'Identifier' ? [declaration.id.name] :
        declaration.id.elements?.filter(Boolean).map(node => node.name);
      for (const name of names || []) declarations.set(name, { statement, declaration });
    }
  }
  let legacyGreeting;
  walk(tree, node => { if (node.type === 'FunctionDeclaration' && node.id?.name === 'StoryLegacyGreeting') legacyGreeting = node; });
  if (!legacyGreeting) throw new Error('DSHT_STORY_LEGACY_GREETING_SOURCE');
  const legacyGreetingSource = original.slice(legacyGreeting.start, legacyGreeting.end);
  const names = ['row', 'renderRound', 'floorNo', 'floorCount', 'deferHtml', 'projectionTurn', 'playView',
    'mediaSessionId', 'pluginMedia', 'pluginText', 'sharedProjection', 'projection', 'trustedCardMode', 'helper',
    'helperMessageId', 'scriptLayer', 'rendered', 'legacyGreeting', 'greetingSource', 'bodyNode', 'trailingMedia', 'pluginMediaNode'];
  const statement = name => {
    const found = declarations.get(name); if (!found) throw new Error(`DSHT_STORY_DECLARATION:${name}`);
    return original.slice(found.statement.start, found.statement.end);
  };
  const rendered = declarations.get('rendered')?.declaration.init;
  const options = rendered?.type === 'ConditionalExpression' && rendered.consequent?.arguments?.[1];
  if (options?.type !== 'ObjectExpression') throw new Error('DSHT_STORY_OPTIONS_SOURCE');
  const optionsSource = original.slice(options.start, options.end);
  if (options.properties.some(node => ['voiceAuto', 'interrupted', 'forkStageSource', 'mentions'].includes(node.key?.name)))
    throw new Error('DSHT_STORY_OPTIONS_CHANGED');
  let projectionFunction;
  walk(tree, node => { if (node.type === 'FunctionDeclaration' && node.id?.name === 'renderTavernProjection') projectionFunction = node; });
  const markdown = [];
  walk(projectionFunction, node => {
    if (node.type === 'VariableDeclarator' && node.id?.name === 'renderMarkdown') markdown.push(node.init);
  });
  if (markdown.length !== 1) throw new Error('DSHT_STORY_MARKDOWN_SOURCE');
  const markdownReturn = markdown[0].body.body.find(node => node.type === 'ReturnStatement');
  const props = markdownReturn?.argument?.arguments?.[1];
  if (props?.type !== 'ObjectExpression') throw new Error('DSHT_STORY_MARKDOWN_PROPS_SOURCE');
  const markdownPropsSource = original.slice(props.start, props.end);
  const roots = [...new Set([...galRoots.filter(name => !['configureFrameRuntime', 'flushFrameStorage'].includes(name)), ...extraRoots])];
  const combined = await extractSingleGalScriptRuntime({ sourceRoot, galRoots: roots });
  const contentSource = `function UnifiedStoryProjection(props) {\nconst h = React.createElement;\n` +
    `const labels = props.labels || TAVERN_STORY_TRANSCRIPT_LABELS;\nconst renderProjection = renderTavernProjection;\n` +
    names.map(name => (name === 'legacyGreeting' ? 'const rawBody = rendered;\n' : '') + statement(name)).join('\n') +
    '\nreturn h(React.Fragment, null, bodyNode, pluginMediaNode);\n}';
  const optionsFunction = `function storyProjectionOptions(props, {pluginText, deferHtml}) {\n` +
    'const labels = props.labels || TAVERN_STORY_TRANSCRIPT_LABELS;\n' +
    ['row', 'projectionTurn', 'trustedCardMode', 'helper', 'helperMessageId', 'scriptLayer'].map(statement).join('\n') +
    `\nreturn ${optionsSource};\n}`;
  const propsFunction = `function storyMarkdownProps(projection, options, index, text, key, offset = 0) {\n` +
    `const parts = projectionPartsOf(projection); const part = parts[index];\nreturn ${markdownPropsSource};\n}`;
  const before = `\nreturn {${combined.roots.join(',')}};\n}\n`;
  const returned = [...combined.roots, 'UnifiedStoryProjection', 'storyProjectionOptions', 'storyMarkdownProps'];
  // The original nested greeting shares createFeature's h binding. Preserve
  // its complete body and supply that same React.createElement closure.
  const inserted = `const StoryLegacyGreeting = (() => { const h = React.createElement; return ${legacyGreetingSource}; })();\n` +
    `${contentSource}\n${optionsFunction}\n${propsFunction}`;
  const after = `\n${inserted}\nreturn {${returned.join(',')}};\n}\n`;
  if (combined.source.split(before).length !== 2) throw new Error('DSHT_STORY_FACTORY_RETURN');
  const source = combined.source.replace(before, after);
  if (source.replace(after, before) !== combined.source) throw new Error('DSHT_STORY_FACTORY_REVERSE');
  parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  return { ...combined, source, roots: returned, storyProjection: {
    path: 'StoryTranscriptRow content + plugin media, not assistant-renderer options',
    originalDeclarations: names.map(name => ({ name, source: statement(name) })),
    optionsSource, markdownPropsSource, legacyGreetingSource, extraRoots, insertedSource: inserted,
    sameFactoryReturnSeam: { before, after }, reversedToCombinedExact: true,
  } };
}
