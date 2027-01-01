import { readFile } from 'node:fs/promises';
import { patchFrameReadyReporter } from './frame-ready-reporter.mjs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const roots = ['buildTavernFrameDocument', 'createTavernMessageFrameLifecycle',
  'installFrameStorageBridge', 'flushTavernSessionFramesBeforeGenerate', 'createTavernFrameSlashExecutor',
  'openingSetupDefaults', 'openingSetupVisible', 'openingSetupBudgets', 'openingSetupSubmission',
  'openingSetupOptions', 'openingSetupImage', 'openingTemplateValueText', 'adoptOpeningTemplateStyles',
  'startOpeningSetup', 'retainOpeningPreparation', 'installTavernTextColors', 'findTavernQuoteRanges',
  'mountTavernScriptLayer', 'tavernScriptLayers', 'buildCardStageContent', 'cardStageFrameProps', 'mountCardStageRegion'];

function children(node, visit, parent = null, key = null) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.type === 'string') visit(node, parent, key);
  for (const [name, value] of Object.entries(node)) {
    if (name === 'start' || name === 'end') continue;
    if (Array.isArray(value)) for (const child of value) children(child, visit, node, name);
    else if (value && typeof value === 'object') children(value, visit, node, name);
  }
}
function patternNames(pattern, target) {
  if (!pattern) return;
  if (pattern.type === 'Identifier') target.add(pattern.name);
  else if (pattern.type === 'RestElement') patternNames(pattern.argument, target);
  else if (pattern.type === 'AssignmentPattern') patternNames(pattern.left, target);
  else if (pattern.type === 'ArrayPattern') pattern.elements.forEach(p => patternNames(p, target));
  else if (pattern.type === 'ObjectPattern') pattern.properties.forEach(p => patternNames(p.value ?? p.argument, target));
}
function references(ast) {
  const bound = new Set();
  children(ast, node => {
    if (node.type === 'VariableDeclarator') patternNames(node.id, bound);
    if (/Function/.test(node.type) || node.type === 'ArrowFunctionExpression') {
      patternNames(node.id, bound); node.params.forEach(p => patternNames(p, bound));
    }
    if (node.type === 'CatchClause') patternNames(node.param, bound);
  });
  const names = new Set();
  children(ast, (node, parent, key) => {
    if (node.type !== 'Identifier' || bound.has(node.name)) return;
    if ((parent?.type === 'MemberExpression' || parent?.type === 'OptionalMemberExpression') && key === 'property' && !parent.computed) return;
    if ((parent?.type === 'Property' || parent?.type === 'MethodDefinition') && key === 'key' && !parent.computed) return;
    names.add(node.name);
  });
  return names;
}

/** Slice unchanged official declaration bodies, not its UI apply or page boot. */
export async function extractFrameRuntime({ sourceRoot, requestedRoots = roots }) {
  const plugin = join(resolve(sourceRoot), 'tavern-plugin');
  const require = createRequire(join(plugin, 'package.json'));
  const { parse } = require('acorn');
  const text = await readFile(join(plugin, 'lib/client.js'), 'utf8');
  const tree = parse(text, { ecmaVersion: 'latest', sourceType: 'script' });
  let factory;
  children(tree, node => {
    if (node.type === 'Property' && node.key?.name === 'factory' &&
        ['ArrowFunctionExpression', 'FunctionExpression'].includes(node.value.type)) factory = node.value;
  });
  if (!factory) throw new Error('DSHT_OFFICIAL_CLIENT_FACTORY_CHANGED');
  const declarations = new Map(), order = [];
  for (const statement of factory.body.body) {
    if (statement.type === 'FunctionDeclaration' && statement.id) {
      declarations.set(statement.id.name, { ast: statement, source: text.slice(statement.start, statement.end) });
      order.push(statement.id.name);
    } else if (statement.type === 'VariableDeclaration') {
      for (const declaration of statement.declarations) {
        if (declaration.id.type !== 'Identifier') continue;
        declarations.set(declaration.id.name, { ast: declaration,
          source: `${statement.kind} ${text.slice(declaration.start, declaration.end)};` });
        order.push(declaration.id.name);
      }
    }
  }
  const selected = new Set();
  function select(name) {
    if (selected.has(name)) return;
    const declaration = declarations.get(name);
    if (!declaration) throw new Error(`DSHT_OFFICIAL_FRAME_EXPORT_MISSING:${name}`);
    selected.add(name);
    for (const reference of references(declaration.ast)) if (declarations.has(reference)) select(reference);
  }
  requestedRoots.forEach(select);
  const initializers = [];
  if (selected.has('createTavernHelperScriptRuntime')) {
    for (const statement of factory.body.body) {
      const assignment = statement.type === 'ExpressionStatement' && statement.expression;
      if (assignment?.type !== 'AssignmentExpression' || assignment.left?.object?.name !== 'applyTavernVariableReceipt' ||
          !['indexApi', 'turnFields'].includes(assignment.left.property?.name)) continue;
      for (const reference of references(statement)) if (declarations.has(reference)) select(reference);
      initializers.push(text.slice(statement.start, statement.end));
    }
    if (initializers.length !== 2) throw new Error('DSHT_SCRIPT_INDEX_INITIALIZERS_CHANGED');
  }
  // Keep the original report inputs until the same native request succeeds.
  // Ordinary play still coalesces for 1000ms; close retries failed original
  // keys before a newer pending report, without changing the Gal channel.
  const lifecycle = selected.has('createTavernMessageFrameLifecycle') && declarations.get('createTavernMessageFrameLifecycle');
  const seam = 'update: update, snapshot: snapshot,';
  if (lifecycle && lifecycle.source.split(seam).length !== 2) throw new Error('DSHT_FRAME_FLUSH_SEAM_CHANGED');
  function reportSeam(before, after) {
    if (!lifecycle) return;
    if (lifecycle.source.split(before).length !== 2) throw new Error('DSHT_FRAME_REPORT_SEAM_CHANGED');
    lifecycle.source = lifecycle.source.replace(before, after);
  }
  reportSeam('let pendingRuntime = null;', `let pendingRuntime = null;
      const runtimeFlights = new Set(), failedRuntimeReports = new Map();
      let runtimeReportSequence = 0;
      function runtimeReport(runtime, input, current) {
        return {args:{turn:input.turn, partIndex:input.partIndex, runtime}, target:input.sessionId, current};
      }
      function sendRuntimeReport(report) {
        const key = JSON.stringify([report.args, report.target]), sequence = ++runtimeReportSequence;
        const task = Promise.resolve().then(function () { return invoke("captureDisplayRuntime", report.args, report.target); }).then(
          function (result) {
            if (!failedRuntimeReports.has(key) || failedRuntimeReports.get(key).sequence < sequence) failedRuntimeReports.delete(key);
            return result;
          }, function (error) {
            failedRuntimeReports.set(key, {report, error, sequence}); throw error;
          }).finally(function () { runtimeFlights.delete(task); });
        runtimeFlights.add(task); return task;
      }`);
  reportSeam('invoke("captureDisplayRuntime", { turn: props.turn, partIndex: props.partIndex, runtime: { capturedAt: Date.now(), mvuViewUsed: true } }, props.sessionId).then(function (result) {',
    'sendRuntimeReport(runtimeReport({ capturedAt: Date.now(), mvuViewUsed: true }, requestProps, current)).then(function (result) {');
  const timerReport = `pendingRuntime = Object.assign({}, data.runtime, { layout: Object.assign({}, data.runtime?.layout, {
                        availableHeight: sourceDocument.layout?.available, reason: sourceDocument.sizing?.mode === "content" ? "content" : sourceDocument.layout?.reason || "content",
                        mode: sourceDocument.sizing?.mode || "legacy", source: sourceDocument.sizing?.source || "legacy"
                    }) });`;
  reportSeam(timerReport, `pendingRuntime = runtimeReport(Object.assign({}, data.runtime, { layout: Object.assign({}, data.runtime?.layout, {
                        availableHeight: sourceDocument.layout?.available, reason: sourceDocument.sizing?.mode === "content" ? "content" : sourceDocument.layout?.reason || "content",
                        mode: sourceDocument.sizing?.mode || "legacy", source: sourceDocument.sizing?.source || "legacy"
                    }), panelId: requestProps.panelId || "", placement: requestProps.placement || (requestProps.persistent ? "sidebar" : "message") }), requestProps, current);`);
  reportSeam('if (current()) invoke("captureDisplayRuntime", { turn: requestProps.turn, partIndex: requestProps.partIndex, runtime: Object.assign({}, runtime, { panelId: requestProps.panelId || "", placement: requestProps.placement || (requestProps.persistent ? "sidebar" : "message") }) }, requestProps.sessionId).catch(function () {});',
    'if (runtime && runtime.current()) sendRuntimeReport(runtime).catch(function () {});');
  if (lifecycle) lifecycle.source = lifecycle.source.replace(seam, `${seam}
    flushRuntime: async function () {
      if (runtimeTimer !== null) hostWindow.clearTimeout(runtimeTimer);
      runtimeTimer = null;
      while (runtimeFlights.size) await Promise.allSettled(Array.from(runtimeFlights));
      for (const failure of Array.from(failedRuntimeReports.values())) {
        if (!failure.report.current()) throw failure.error;
        await sendRuntimeReport(failure.report);
      }
      while (pendingRuntime || runtimeFlights.size) {
        const report = pendingRuntime; pendingRuntime = null;
        if (report && report.current()) await sendRuntimeReport(report);
        while (runtimeFlights.size) await Promise.allSettled(Array.from(runtimeFlights));
        if (failedRuntimeReports.size) throw failedRuntimeReports.values().next().value.error;
      }
    },`);
  function adapt(name, before, after) {
    const declaration = selected.has(name) && declarations.get(name);
    if (!declaration) return;
    if (declaration.source.split(before).length !== 2) throw new Error(`DSHT_SCRIPT_SAVE_SEAM_CHANGED:${name}`);
    declaration.source = declaration.source.replace(before, after);
  }
  // Saving is a host boundary, not a replacement scheduler. Keep the official
  // lease/event/recovery code; pause new claims only when no delivery is active.
  adapt('createTavernScriptExecutionModule', 'let foreground = true;', 'let foreground = true; let saving = false;');
  adapt('createTavernScriptExecutionModule', 'if (!lease || !runtime || !input || !input.sessionId || !hasScriptRuntime(input.view)) return;',
    'if (saving || options.canRunWork && !options.canRunWork() || !lease || !runtime || !input || !input.sessionId || !hasScriptRuntime(input.view)) return;');
  adapt('createTavernScriptExecutionModule', 'if (!active || !runtime || !input) return Promise.resolve();',
    'if (saving || options.canRunWork && !options.canRunWork() || !active || !runtime || !input) return Promise.resolve();');
  adapt('createTavernScriptExecutionModule', 'sync: sync, dispose: dispose,', `sync: sync, dispose: dispose,
    pauseForSave: function () {
      if (delivery || claimBusy || (runtime && runtime.inspect().busy)) throw Object.assign(new Error('原脚本事件仍在执行'), {code:'DSHT_BUSY'});
      saving = true;
    },
    flushForSave: function () { return runtime ? runtime.flushForSave() : Promise.resolve(); },
    releaseForSave: function () {
      if (!saving) return Promise.reject(new Error('DSHT_SCRIPT_SAVE_NOT_PAUSED'));
      return lease ? invoke('releaseTavernHelperRuntime', {runtimeId:lease.id}, lease.sessionId, {keepalive:true}) : Promise.resolve({released:true});
    },
    resumeAfterSave: function () { saving = false; void claimWork(); },`);
  adapt('createTavernScriptExecutionModule', 'sync: sync, dispose: dispose,',
    "sync: sync, dispose: dispose, disposeAfterSave: function () { if (!saving) throw new Error('DSHT_SCRIPT_SAVE_NOT_PAUSED'); lease = null; dispose(); },");
  adapt('createTavernHelperScriptRuntime', 'flushCompatibilityDiagnostics: function () {', `flushForSave: async function () {
      if (pendingEvents.size || Array.from(records.values()).some(function (record) { return record.helperGenerations && record.helperGenerations.size; }))
        throw Object.assign(new Error('原Helper事件／生成仍在执行'), {code:'DSHT_BUSY'});
      await Promise.all(Array.from(records.values()).map(function (record) { return record.rpcTail || Promise.resolve(); }));
      await Promise.all(Array.from(records.values()).map(flushCompatibility));
      if (pendingEvents.size) throw Object.assign(new Error('原Helper事件仍在执行'), {code:'DSHT_BUSY'});
    },
    flushCompatibilityDiagnostics: function () {`);
  adapt('createTavernHelperScriptRuntime', 'frameCount: record && !record.frameDisposed ? 1 : 0,',
    'busy: pendingEvents.size > 0 || Array.from(records.values()).some(function (item) { return Boolean(item.helperGenerations && item.helperGenerations.size); }), frameCount: record && !record.frameDisposed ? 1 : 0,');
  adapt('releaseTavernHostJQueryHandlers', 'const sessionId = frameWindow.frameElement?.__dshTavernSessionId;',
    `const sessionId = frameWindow.frameElement?.__dshTavernSessionId;
      if (sessionId && typeof host.__dshTavernScriptPeerWindows === 'function') {
        for (const peer of host.__dshTavernScriptPeerWindows(sessionId)) addDocument(peer, peer.document);
      }`);
  adapt('mountCardStageRegion', 'function mountCardStageRegion(container, initialProps)',
    'function mountCardStageRegion(container, initialProps, options)');
  adapt('mountCardStageRegion', 'createTavernMessageFrameLifecycle(initialProps);',
    'createTavernMessageFrameLifecycle(initialProps, options);');
  adapt('mountCardStageRegion', 'update(props) { lifecycle.update(props); },', `update(props) { lifecycle.update(props); },
    snapshot() { return lifecycle.snapshot(); },
    flushRuntime() { return lifecycle.flushRuntime(); },
    acceptsReady(source, token) { return Array.from(frames.values()).some(function (entry) {
      return entry.doc.token === token && entry.node.contentWindow === source;
    }); },`);
  if (selected.has('buildTavernFrameDocument')) {
    const document = declarations.get('buildTavernFrameDocument');
    document.source = patchFrameReadyReporter(document.source);
  }
  const source = [...order.filter(name => selected.has(name)).map(name => declarations.get(name).source), ...initializers].join('\n');
  // Runtime primitives must have no dependency on a full host ModuleLoader or
  // whole client UI. Stop on evidence of such a dependency; never stub it.
  const requiring = [...selected].filter(name => /\brequire\s*\(/.test(declarations.get(name).source) &&
    !(name === 'bubbleCharacter' && selected.has('figureResolution') &&
      declarations.get(name).source.includes("typeof figureResolution !== 'undefined' ? figureResolution : require(")));
  if (requiring.length) throw new Error(`DSHT_FRAME_REQUIRES_HOST_MODULE:${requiring.join(',')}`);
  if (lifecycle && !selected.has('clipExportTransport')) throw new Error('DSHT_FRAME_TRANSPORT_SEAM_MISSING');
  return { source: `// AGPL-3.0; dsh-tavern c8f31d6/3.3.0 declarations, local save seams documented.\n${source}\nexport { ${requestedRoots.join(', ')} };\n` +
    (selected.has('clipExportTransport') ? `export function configureFrameRuntime(options) { clipExportTransport = options.rpc; }\n` : '') +
    (selected.has('forkFrameStorage') ? `export async function flushFrameStorage() { if (await forkFrameStorage.flush() !== true) throw new Error('DSHT_FRAME_STORAGE_NOT_SAVED'); }\n` : ''),
    declarations: order.filter(name => selected.has(name)), roots: requestedRoots };
}
