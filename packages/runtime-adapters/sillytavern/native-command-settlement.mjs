const once = (source, before, after) => {
  if(source.split(before).length!==2)throw Object.assign(Error('Fixed ST regeneration anchor moved: '+before),{code:'ST_UNIFIED_SOURCE_DRIFT'});
  return source.replace(before,after);
};
const splitFunction = (source, declaration) => {
  const start=source.indexOf(declaration), end=source.indexOf('\n}',start)+2;
  if(start<0||end<=start||source.lastIndexOf(declaration)!==start)throw Object.assign(Error('Fixed ST regeneration function moved: '+declaration),{code:'ST_UNIFIED_SOURCE_DRIFT'});
  return source.slice(start,end);
};

// Run before the existing command-outcome service projects slash-commands.js.
export function projectStDeferredRegenerationSlash(source){
  const callback=splitFunction(source,'async function regenerateChatCallback(');
  const managedController='    const worldRuntimeController = args?._abortController;\n    const worldRuntimeDeferred = worldRuntimeDeferredRegeneration.get(worldRuntimeController);';
  const resolveIfAborted='        if (worldRuntimeDeferred && worldRuntimeController.signal.aborted) { outerResolve(); return; }';
  let patched=once(callback,'    const shouldAwait = isTrueBoolean(args?.await);',`    const shouldAwait = isTrueBoolean(args?.await);\n${managedController}`);
  patched=once(patched,'    const outerPromise = new Promise((outerResolve) => setTimeout(async () => {',
    `    const outerPromise = new Promise((outerResolve) => setTimeout(async () => {\n${resolveIfAborted}`);
  patched=once(patched,'        if (selected_group) {',`${resolveIfAborted}\n\n        if (selected_group) {`);
  patched=once(patched,"            innerResolve(Generate('regenerate'));",`            if (worldRuntimeDeferred && worldRuntimeController.signal.aborted) { innerResolve(); return; }
            innerResolve(Generate('regenerate'));`);
  patched=once(patched,'        await innerPromise;\n    }',`        await innerPromise;
    } else if (worldRuntimeDeferred) {
        // Preserve the default command's non-blocking position in the original pipe.
        worldRuntimeDeferred.push(outerPromise.then(() => null, error => ({ error })));
    }`);
  source=once(source,callback,patched);

  const entry=splitFunction(source,'async function executeSlashCommandsOnChatInput(');
  const call=/^        result = await executeSlashCommandsWithOptions\(text, \{\n[\s\S]*?^        \}\);$/mu.exec(entry)?.[0];
  if(!call)throw Object.assign(Error('Fixed ST command dispatch moved'),{code:'ST_UNIFIED_SOURCE_DRIFT'});
  // Keep the original abort controller/UI alive through settlement, including
  // when a later command in the same pipe fails. Its original error takes priority.
  const wrapped=`        const worldRuntimeController = commandsFromChatInputAbortController;
        const worldRuntimeDeferred = options.worldRuntimeTrackDeferredRegeneration === true ? [] : null;
        if (worldRuntimeDeferred) worldRuntimeDeferredRegeneration.set(worldRuntimeController, worldRuntimeDeferred);
        let worldRuntimeDeferredResults;
        try {
${call.split('\n').map(line=>'    '+line).join('\n')}
        } finally {
            if (worldRuntimeDeferred?.length) worldRuntimeDeferredResults = await Promise.all(worldRuntimeDeferred);
            if (worldRuntimeDeferred) worldRuntimeDeferredRegeneration.delete(worldRuntimeController);
        }
        const worldRuntimeDeferredFailure = worldRuntimeDeferredResults?.find(Boolean);
        if (worldRuntimeDeferredFailure && !result?.isError) {
            const error = worldRuntimeDeferredFailure.error;
            const signal = worldRuntimeController.signal;
            if (!(signal.aborted && (error === signal.reason || error?.name === 'AbortError'))) throw error;
        }`;
  return once(source,'export '+entry,'const worldRuntimeDeferredRegeneration = new WeakMap();\n\nexport '+once(entry,call,wrapped));
}

export function projectStDeferredRegenerationScript(source){
  const entry=splitFunction(source,'async function processCommands(');
  return once(source,entry,once(entry,'        clearChatInput: true,',
    '        clearChatInput: true,\n        worldRuntimeTrackDeferredRegeneration: true,'));
}

function projectEntry(source, slashProjector) {
  const entryImport=`import { projectStDeferredRegenerationScript, ${slashProjector} } from './project-regeneration-settlement.mjs';\n`;
  return entryImport+once(once(source,'}), slashCommandSource);',`}), ${slashProjector}(slashCommandSource));`),
    'projectStNativeCommandOutcomeScriptSourceCandidate(projectSt119NativeRowIdentitySourceCandidate(scriptSource))',
    'projectStDeferredRegenerationScript(projectStNativeCommandOutcomeScriptSourceCandidate(projectSt119NativeRowIdentitySourceCandidate(scriptSource)))');
}
export const projectStDeferredRegenerationEntry = source => projectEntry(source, 'projectStDeferredRegenerationSlash');

// The wider candidate shares the same per-command completion list; it does not
// wrap native generation or Swipe globally, and does not change ordinary ST.
export function projectStDeferredPlayerSlash(source) {
  const controller = '    const worldRuntimeController = args?._abortController;\n    const worldRuntimeDeferred = worldRuntimeDeferredRegeneration.get(worldRuntimeController);';
  const shouldAwait = '    const shouldAwait = isTrueBoolean(args?.await);';
  const record = `
    } else if (worldRuntimeDeferred) {
        worldRuntimeDeferred.push(outerPromise.then(() => null, error => ({ error })));
    }`;
  for (const [name, schedule, dispatch, wait, resolve] of [
    ['continueChatCallback', '    const outerPromise = new Promise(async (resolve, reject) => {',
      '        try {\n            // Prevent infinite recursion', '        await outerPromise;', 'resolve'],
    ['swipeChatCallback', '    const outerPromise = new Promise((outerResolve) => setTimeout(async () => {',
      '        outerResolve(Promise.resolve(swipe(', '        const innerPromise = await outerPromise;\n        await innerPromise;', 'outerResolve'],
  ]) {
    const callback = splitFunction(source, `async function ${name}(`);
    const cancel = `        if (worldRuntimeDeferred && worldRuntimeController.signal.aborted) { ${resolve}(); return; }`;
    let patched = once(callback, shouldAwait, `${shouldAwait}\n${controller}`);
    patched = once(patched, schedule, `${schedule}\n${cancel}`);
    patched = once(patched, dispatch, `${cancel}\n\n${dispatch}`);
    patched = once(patched, `    if (shouldAwait) {\n${wait}\n    }`, `    if (shouldAwait) {\n${wait}${record}`);
    source = once(source, callback, patched);
  }
  return projectStDeferredRegenerationSlash(source);
}

export const projectStDeferredPlayerEntry = source => projectEntry(source, 'projectStDeferredPlayerSlash');

// New cumulative entry consumer; existing entry/source contracts stay unchanged.
// parse is the retained ST Acorn parser, supplied by the assembling owner.
export function projectStDeferredPlayerCumulativeEntry(source, { parse } = {}) {
  const fail = message => { throw Object.assign(Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' }); };
  if (typeof source !== 'string' || typeof parse !== 'function' || source.includes('projectStDeferredRegenerationScript') || source.includes('projectStDeferredPlayerSlash')) {
    fail('Unprojected current ST entry and retained parser are required');
  }
  let ast;
  try { ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); }
  catch { fail('Current ST entry cannot be parsed'); }
  const scripts = [], services = [];
  const id = (node, name) => node?.type === 'Identifier' && node.name === name;
  function walk(node, parents = []) {
    if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
    if (node.type === 'CallExpression') {
      const owner = parents.findLast(parent => ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(parent.type));
      if (id(node.callee, 'projectStNativeCommandOutcomeScriptSourceCandidate')) scripts.push({ node, parents, owner });
      if (id(node.callee, 'wrapStNativeCommandOutcomeExecutionServiceFactoryCandidate')) services.push({ node, owner });
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(child => walk(child, [...parents, node]));
      else if (value && typeof value === 'object') walk(value, [...parents, node]);
    }
  }
  walk(ast);
  if (scripts.length !== 1 || services.length !== 1) fail('Current ST script/service calls are missing or repeated');
  const script = scripts[0], service = services[0];
  const ownerName = script.owner?.id?.name;
  if (!['createStUnifiedAdapterCandidate', 'createStUnifiedNativeContentAdapterCandidate'].includes(ownerName) || script.owner !== service.owner) {
    fail('Current ST script and slash supply must share the original adapter factory');
  }
  const property = script.parents.findLast(parent => parent.type === 'Property');
  const execution = service.node.arguments[0], config = execution?.arguments?.[0];
  const expectedExecution = ownerName === 'createStUnifiedAdapterCandidate' ? 'createSt119ExecutionServiceFactory' : 'createSt119NativeContentExecutionServiceFactoryCandidate';
  const scriptKey = node => id(node, 'scriptSource') || (node?.type === 'Literal' && node.value === 'scriptSource');
  const properties = config?.type === 'ObjectExpression' ? config.properties.filter(node => node.type === 'Property' && scriptKey(node.key)) : [];
  const serviceMember = node => node?.type === 'MemberExpression' && !node.computed && id(node.object, 'options') && id(node.property, 'serviceFactory');
  const originalServiceSpread = node => {
    const expr = node.argument, props = expr?.right?.properties;
    return expr?.type === 'LogicalExpression' && expr.operator === '&&' && serviceMember(expr.left) && expr.right?.type === 'ObjectExpression' &&
      props.length === 1 && props[0].type === 'Property' && !props[0].computed && id(props[0].key, 'serviceFactory') && serviceMember(props[0].value);
  };
  if (!id(property?.key, 'scriptSource') || property.computed || property.shorthand || script.node.arguments.length !== 1 ||
    service.node.arguments.length !== 2 || !id(service.node.arguments[1], 'slashCommandSource') || !script.parents.includes(service.node)) {
    fail('Current ST source/slash service expression changed');
  }
  if (!id(execution?.callee, expectedExecution) || config?.type !== 'ObjectExpression' || !config.properties.includes(property) ||
    properties.length !== 1 || properties[0] !== property || config.properties.some(node => node.type === 'SpreadElement' && !originalServiceSpread(node)) ||
    config.properties.some(node => node.type === 'Property' && node.computed)) {
    fail('Current ST script must be the unique effective execution configuration property');
  }
  const value = property.value;
  const nativeValue = value?.type === 'CallExpression' && id(value.callee, 'projectUnconfiguredHordeStartup') &&
    value.arguments.length === 1 && value.arguments[0] === script.node;
  if (ownerName === 'createStUnifiedAdapterCandidate' ? value !== script.node : !nativeValue) {
    fail('Current ST outcome result must supply the effective script value through its original path');
  }
  const edits = [
    { node: script.node, value: `projectStDeferredRegenerationScript(${source.slice(script.node.start, script.node.end)})` },
    { node: service.node.arguments[1], value: 'projectStDeferredPlayerSlash(slashCommandSource)' },
  ].sort((a, b) => b.node.start - a.node.start);
  let projected = source;
  for (const { node, value } of edits) projected = projected.slice(0, node.start) + value + projected.slice(node.end);
  return "import { projectStDeferredRegenerationScript, projectStDeferredPlayerSlash } from './project-regeneration-settlement.mjs';\n" + projected;
}
