import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const modulePath = 'packages/runtime-adapters/native-editing/st-chat-integration/';
const exact = (body, before, after) => {
  const first = body.indexOf(before);
  if (first < 0 || body.indexOf(before, first + before.length) >= 0) throw new Error(`固定接点必须唯一: ${before.slice(0, 100)}`);
  return body.slice(0, first) + after + body.slice(first + before.length);
};

/** Pure build-time source selection. Never reads user settings, writes vendor, or starts a child. */
export function supplyStTrustedChatChildSource({ trustedSource, editingSource, vendorRoot, managedServiceSource,
  trustedFormatterSource = null } = {}) {
  if (trustedSource?.contract !== 'st-trusted-chat-source@1' || trustedSource.targets?.length !== 6 || trustedSource.files?.length !== 19
    || !editingSource?.nativeDistributionOverlay?.files || typeof managedServiceSource !== 'string') throw new TypeError('完整r2/原editing/ManagedService冻结输入必需');
  const files = new Map(editingSource.nativeDistributionOverlay.files.map(item => [item.path, { path: item.path, body: item.body ?? item.source, origin: item.origin }]));
  for (const item of trustedSource.files) files.set(item.path, { ...item });
  const get = key => { const item = files.get(key); if (typeof item?.body !== 'string') throw new Error(`完整发行源缺失: ${key}`); return item.body; };
  const put = (key, body) => files.set(key, { path: key, body, origin: 'st-trusted-chat-child-fixed@1' });
  const local = key => fs.readFileSync(path.join(here, key), 'utf8');
  put('src/native-editing/private-ipc.mjs', local('private-ipc.mjs'));
  put('src/native-editing/chat-child-runtime.mjs', local('child-runtime.mjs').replaceAll("'../st-authority/", "'./"));
  let formatterImport = '', formatterInput = 'null';
  if (trustedFormatterSource !== null) {
    if (trustedFormatterSource.contract !== 'st-native-trusted-formatter-source@1' || typeof trustedFormatterSource.body !== 'string') throw new TypeError('显式trusted Node formatter静态供件必需');
    put('src/native-editing/trusted-formatter.mjs', trustedFormatterSource.body);
    formatterImport = "const { formatter } = await import('./src/native-editing/trusted-formatter.mjs');\n"; formatterInput = 'formatter';
  }
  const initialization = `// Fixed trusted chat bootstrap: only the same owned child receives this binding.\nif (Object.hasOwn(process.env, 'RPH_ST_TRUSTED_CHAT_BINDING_V1')) {\n    const { readStNativeEditingBinding, validateStNativeEditingBinding } = await import('./src/native-editing/child-bootstrap.mjs');\n    const binding = validateStNativeEditingBinding(JSON.parse(process.env.RPH_ST_TRUSTED_CHAT_BINDING_V1));\n    if (JSON.stringify(binding) !== JSON.stringify(readStNativeEditingBinding(process.env))) throw new Error('ST trusted chat/editing binding conflict');\n    const { sync: writeAtomic } = await import('write-file-atomic');\n    const { initializeStTrustedChatChild } = await import('./src/native-editing/chat-child-runtime.mjs');\n    ${formatterImport}initializeStTrustedChatChild({ binding, writeAtomic, formatter: ${formatterInput} });\n}\n\n`;
  put('server.js', exact(get('server.js'), "\ntry {\n    await import('./src/server-main.js');", `\n${initialization}try {\n    await import('./src/server-main.js');`));
  let main = fs.readFileSync(path.join(vendorRoot, 'src/server-main.js'), 'utf8');
  main = "import { stChatCaptureRawBody, stChatAuthenticatedMiddleware } from './native-editing/chat-child-runtime.mjs';\n" + main;
  main = exact(main, "app.use(bodyParser.json({ limit: '500mb' }));", "app.use(bodyParser.json({ limit: '500mb', verify: stChatCaptureRawBody }));");
  main = exact(main, 'app.use(requireLoginMiddleware);', 'app.use(requireLoginMiddleware);\napp.use(stChatAuthenticatedMiddleware);'); put('src/server-main.js', main);
  const require = createRequire(path.join(vendorRoot, 'package.json'));
  const { parse } = require('acorn');
  let backend = get('src/endpoints/backends/chat-completions.js');
  const ast = parse(backend, { ecmaVersion: 'latest', sourceType: 'module' }), replacements = [];
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'CallExpression' && node.callee?.name === 'stChatProviderStart') {
      const arrow = node.arguments[1], fetch = arrow?.body;
      if (arrow?.type !== 'ArrowFunctionExpression' || fetch?.type !== 'CallExpression' || fetch.callee?.name !== 'fetch') throw new Error('原十四fetch接点AST不匹配');
      replacements.push({ start: fetch.callee.start, end: fetch.callee.end, body: 'stChatObservedFetch.bind(null, request, fetch)' });
    }
    for (const [key, value] of Object.entries(node)) if (!['start', 'end'].includes(key)) { if (Array.isArray(value)) value.forEach(visit); else if (value && typeof value === 'object') visit(value); }
  };
  visit(ast); if (replacements.length !== 14) throw new Error('原十四provider fetch完整性不匹配');
  for (const change of replacements.sort((a, b) => b.start - a.start)) backend = backend.slice(0, change.start) + change.body + backend.slice(change.end);
  put('src/endpoints/backends/chat-completions.js', "import { stChatObservedFetch } from '../../native-editing/chat-child-runtime.mjs';\n" + backend);
  let chats = "import { stChatCommittedSaved } from '../native-editing/chat-child-runtime.mjs';\n" + get('src/endpoints/chats.js');
  chats = exact(chats, '    stChatMutation([filePath],()=>tryWriteFileSync(filePath, jsonlData));', '    const committed = stChatMutation([filePath],()=>tryWriteFileSync(filePath, jsonlData));\n    if (committed !== false) await stChatCommittedSaved(filePath);'); put('src/endpoints/chats.js', chats);
  let managed = managedServiceSource;
  managed = exact(managed, 'export class ManagedService {', "export class ManagedService {\n  static trustedChatContract = 'st-trusted-chat-managed-service@1';");
  managed = exact(managed, 'inspectNativeProxy, spawnImpl = spawn })', 'inspectNativeProxy, stChatConnector, spawnImpl = spawn })');
  managed = exact(managed, 'onViewRequest, inspectNativeProxy, spawnImpl });', 'onViewRequest, inspectNativeProxy, stChatConnector, spawnImpl });');
  managed = exact(managed, '    let finishNative;\n    try {', '    let finishNative, chatHandle, chatForwarding = false;\n    try {\n      chatHandle = this.stChatConnector?.beginHandle(request);');
  managed = exact(managed, '      const upstream = http.request(', '      const chatPreparation = this.stChatConnector && await this.stChatConnector.prepare(request, url, plan);\n      const upstream = http.request(');
  managed = exact(managed, '        method: request.method,\n        headers:', '        method: request.method,\n        ...(chatPreparation && { agent: false }),\n        headers:');
  managed = exact(managed, "        result.once('end', () => finishNative?.());\n        result.once('error', () => finishNative?.());", "        result.once('end', () => { finishNative?.(); this.stChatConnector?.finishHandle(chatHandle); });\n        result.once('error', error => { finishNative?.(); this.stChatConnector?.finishHandle(chatHandle, error); });\n        result.once('aborted', () => this.stChatConnector?.finishHandle(chatHandle, Object.assign(new Error('ST native response aborted'), { code: 'ST_CHAT_FORWARD_ABORTED' })));" );
  managed = exact(managed, "      upstream.on('error', () => { finishNative?.();", "      chatForwarding = true;\n      upstream.on('error', error => { this.stChatConnector?.finishHandle(chatHandle, error); finishNative?.();");
  managed = exact(managed, '        if (!response.writableEnded && !storageRequest) upstream.destroy();', '        if (!response.writableEnded && !storageRequest) {\n          this.stChatConnector?.finishHandle(chatHandle, Object.assign(new Error(\'ST original forwarding cancelled\'), { code: \'ST_CHAT_FORWARD_CANCELLED\' }));\n          upstream.destroy();\n        }');
  managed = exact(managed, '      if (plan?.body) upstream.end(plan.body);', '      if (chatPreparation) {\n        await this.stChatConnector.send({ request, upstream, ...chatPreparation, service: this });\n      } else if (plan?.body) upstream.end(plan.body);');
  managed = exact(managed, '    } catch {\n      finishNative?.();', '    } catch (error) {\n      this.stChatConnector?.finishHandle(chatHandle, error);\n      finishNative?.();');
  managed = exact(managed, "      response.end('ST_MANAGED_PROXY_ERROR');\n    }\n  }", "      response.end('ST_MANAGED_PROXY_ERROR');\n    } finally {\n      if (!chatForwarding) this.stChatConnector?.finishHandle(chatHandle);\n    }\n  }");
  managed = exact(managed, '    this.state = \'stopped\';\n    if (this.server)', "    this.stChatConnector?.beginRetire();\n    await this.stChatConnector?.flush();\n    this.state = 'stopped';\n    if (this.server)");
  managed = exact(managed, '    if (this.child) {\n      const child = this.child;', '    await this.stChatConnector?.retire();\n    if (this.child) {\n      const child = this.child;');
  const targets = new Map(editingSource.moduleSources.map(item => [item.path, { target: item.path, body: item.source, origin: item.origin }]));
  for (const target of trustedSource.targets) targets.set(target.target, { ...target });
  targets.set('packages/runtime-adapters/sillytavern/managed-service.mjs', { target: 'packages/runtime-adapters/sillytavern/managed-service.mjs', body: managed });
  for (const file of ['private-ipc.mjs', 'parent-connector.mjs', 'service-factory.mjs']) targets.set(modulePath + file, { target: modulePath + file, body: local(file) });
  const output = { contract: 'st-trusted-chat-child-integration@1', runtimeId: 'sillytavern', version: '1.19.0', targets: [...targets.values()], files: [...files.values()],
    licenses: trustedSource.licenses ?? editingSource.nativeDistributionOverlay.licenses,
    capabilities: { fixedChildBootstrap: true, sameChildPrivateIpc: true, authenticatedRawClaim: true, actualProviderCaller: true, atomicSavedCallback: true, actualFormatter: !!trustedFormatterSource, completion: !!trustedFormatterSource },
    inputs: { trusted: trustedSource.contract, editing: editingSource.contract },
    sourceChanges: { providerFetchCount: 14, authenticatedAfterLogin: true, atomicSavedAfterCommit: true },
  };
  // Parse generated execution modules now, not at service startup.
  for (const item of output.files) if (/\.(?:m?js)$/.test(item.path)) parse(item.body, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true });
  for (const item of output.targets) if (/\.mjs$/.test(item.target)) parse(item.body, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true });
  return Object.freeze(output);
}
