export const ST_HELPER_MESSAGE_RUNTIME_REVISION = 'helper-message-runtime-mdg6fk-group-source-r2';

const marker = 'ST_HELPER_MESSAGE_RUNTIME';
const drift = message => Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' });

function unique(source, anchor, name, variant = 'Mdg6FK') {
  if (source.indexOf(anchor) < 0 || source.indexOf(anchor) !== source.lastIndexOf(anchor)) {
    throw drift(`${variant} unified-browser-runtime ${name} anchor missing or repeated`);
  }
}

function block(name, body, indent = '') {
  return `${indent}/* ${marker}:${name}:begin */\n${body}\n${indent}/* ${marker}:${name}:end */\n`;
}

/**
 * 纯文本投影；调用者供应只读 Mdg6FK 或已知 group source 原全文，不读取或启动 runtime。
 * 保留原 install 参数、attach/identity 顺序、play 的 persist 与 host ready 门。
 * group source 只在 single-only locate 提交 Helper binding，不改变原群 scope。
 * 同 URL 的三个导出只提供快照、同步变更订阅和 Helper 撤权；不暴露 managed token。
 * subscribe 不重放当前值：消费者先订阅，再使用 getter 读取当前快照。
 * 回调异常以原 Error 在 microtask 中报告，不改变已提交身份或原 close 的结算。
 */
export function projectStHelperMessageRuntimeSourceCandidate(source) {
  if (typeof source !== 'string' || source.includes(marker) || source.includes('getStHelperMessageBinding')) {
    throw drift('Mdg6FK unified-browser-runtime source missing or already projected');
  }
  const install = "export function installStUnifiedBrowserRuntime({ st, getContext, renderer, document,\n  managed, installMemory = null, fetchImpl = globalThis.fetch, delay = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {";
  const anchors = {
    module: 'let installed = null;\n',
    controller: '  let identity = null, stopped = false, polling = null, memoryInstallation = null;\n',
    commit: '      await renderer.attach({ workId: input.workId, sessionId: input.sessionId });\n      identity = { workId: input.workId, sessionId: input.sessionId };\n',
    close: "      stopped = true;\n      return { status: 'closed' };",
    runtime: '  const runtime = {\n    play,',
    exports: 'export async function closeStUnifiedFromNative(command) { return installed ? installed.closeFromNative(command) : null; }\n',
  };
  const groupController = '  let identity = null, stopped = false, polling = null, memoryInstallation = null, groupScope = null;\n';
  const groupCommit = '      await attachRenderer({ workId: input.workId, sessionId: input.sessionId });\n      identity = { workId: input.workId, sessionId: input.sessionId };\n';
  const group = source.includes(groupController);
  // The old controller must not accept an appended group-only fragment merely
  // because its own necessary anchors still occur once. Check both directions.
  const groupOnly = [groupCommit,
    '  function matchesGroup(context, scope) {\n',
    '  function groupVerifier(scope) {\n',
    '  function attachRenderer(input) {\n',
    '  function assertGroupCommand(command) {\n',
    '      if (groupScope) return groupVerifier(groupScope)();\n',
    '    async openGroupFromNative(command, { openGroup, persistPointer }) {\n',
    '      if (command.group || groupScope) {\n',
    '      identity = null; groupScope = null;\n',
    'export async function openStUnifiedGroupFromNative(command, native) {\n',
  ];
  if (!group && groupOnly.some(anchor => source.includes(anchor))) {
    throw drift('Mdg6FK unified-browser-runtime mixes known group-only source anchors');
  }
  if (group) {
    if (source.includes(anchors.controller) || source.includes(anchors.commit)) {
      throw drift('Known group unified-browser-runtime mixes single-only source anchors');
    }
    anchors.controller = groupController;
    anchors.commit = groupCommit;
    // 只认这份原 group 分派/提交/清理合同，不用宽 regex 吞未知 source。
    const groupAnchors = {
      identity: `  function matchesGroup(context, scope) {
    if (context.groupId !== scope.groupId || context.chatId !== scope.sessionId) return false;
    const group = context.groups?.find(item => item.id === scope.groupId);
    return group?.chat_id === scope.sessionId && Array.isArray(group.chats) && group.chats.includes(scope.sessionId);
  }
  function readIdentity(context) {
    if (groupScope) return matchesGroup(context, groupScope) ? groupScope.identity : {};
    return { workId: context.groupId ? undefined : context.characters[context.characterId]?.avatar, sessionId: context.chatId };
  }
`,
      renderer: `  function groupVerifier(scope) {
    return createSt119GroupSaveVerifier({ groupId: scope.groupId, sessionId: scope.sessionId,
      persistPointer: scope.persistPointer, getContext, fetchImpl });
  }
  function attachRenderer(input) {
    const scope = groupScope;
    return scope ? renderer.attach(input, context => matchesGroup(context, scope)) : renderer.attach(input);
  }
`,
      command: `  function assertGroupCommand(command) {
    if (!groupScope || command.group?.groupId !== groupScope.groupId || command.group?.sessionId !== groupScope.sessionId) {
      throw fail('ST_PLAY_NATIVE_IDENTITY', 'Managed native command does not match the located group');
    }
    bound(command);
  }
`,
      save: `      if (!identity) throw fail('ST_PLAY_IDENTITY', 'ST browser runtime is not bound');
      if (groupScope) return groupVerifier(groupScope)();
      const memory = memoryInstallation && await memoryInstallation;
`,
      open: `    async openGroupFromNative(command, { openGroup, persistPointer }) {
      const { groupId, sessionId } = command.group;
      if (groupScope || identity || installMemory || !groupId || command.workId !== \`st-group:\${groupId}\` ||
          command.sessionId !== sessionId || typeof openGroup !== 'function' || typeof persistPointer !== 'function') {
        throw fail('ST_PLAY_NATIVE_IDENTITY', 'Original ST private group command or execution mode does not match');
      }
      const located = await openGroup(command.group);
      const scope = { groupId, sessionId, persistPointer, identity: { workId: command.workId, sessionId } };
      if (located?.groupId !== groupId || located.sessionId !== sessionId || !matchesGroup(getContext(), scope)) {
        throw fail('ST_PLAY_NATIVE_IDENTITY', 'Original ST did not locate the exact group session');
      }
      groupScope = scope;
      const evidence = await groupVerifier(scope)();
      return { ...scope.identity, ...evidence };
    },
`,
      close: `    async closeFromNative(command) {
      if (command.group || groupScope) {
        assertGroupCommand(command);
        if (!identity) {
          await groupVerifier(groupScope)();
          if (!await st.closeCurrentChat()) throw fail('ST_PLAY_CLOSE_UNCONFIRMED', 'Original ST refused to detach its current group chat');
          groupScope = null; stopped = true;
          return { status: 'closed' };
        }
      }
      if (!identity) return null; // Original close still owns a not-yet-bound realm.
      bound(command);
      const result = await play.playClose(command);
      identity = null; groupScope = null;
      return result;
    },
`,
      export: `export async function openStUnifiedGroupFromNative(command, native) {
  if (!installed) throw fail('ST_PLAY_BINDING_REQUIRED', 'Managed ST group requires the installed unified runtime');
  return installed.openGroupFromNative(command, native);
}
`,
    };
    for (const [name, anchor] of Object.entries(groupAnchors)) unique(source, anchor, `group ${name}`, 'Known group');
  }
  unique(source, install, 'install contract');
  for (const [name, anchor] of Object.entries(anchors)) unique(source, anchor, name, group ? 'Known group' : 'Mdg6FK');

  let projected = source.replace(anchors.module, anchors.module + block('subscribers',
    'const stHelperMessageSubscribers = new Set();'));
  projected = projected.replace(anchors.controller, anchors.controller + block('controller', `  const helperManagedDocumentId = managed.id;
  let helperMessageBinding = null, helperRetired = false, helperRevision = 0;
  function getHelperMessageBinding() {
${group ? '    if (groupScope) return null;\n' : ''}    return helperMessageBinding && Object.freeze({ ...helperMessageBinding });
  }
  function notifyHelperMessageBinding() {
    const revision = ++helperRevision;
    for (const subscriber of [...stHelperMessageSubscribers]) {
      if (revision !== helperRevision) return; // 回调撤权后不再通知过期的提交。
      if (!stHelperMessageSubscribers.has(subscriber)) continue;
      try { subscriber.callback(getHelperMessageBinding()); }
      catch (error) { queueMicrotask(() => { throw error; }); }
    }
  }
  function commitHelperMessageBinding() {
    helperMessageBinding = Object.freeze({ workId: identity.workId, sessionId: identity.sessionId,
      managedDocumentId: helperManagedDocumentId, retired: helperRetired });
    notifyHelperMessageBinding();
  }
  function retireHelperMessageBinding() {
    if (helperRetired) return;
    helperRetired = true; // pagehide 在 attach 等待中也不能被后续提交重新授权。
    if (!helperMessageBinding) return;
    helperMessageBinding = Object.freeze({ ...helperMessageBinding, retired: true });
    notifyHelperMessageBinding();
  }`, '  '));
  projected = projected.replace(anchors.commit, anchors.commit + block('commit',
    group ? '      if (!groupScope) commitHelperMessageBinding();' : '      commitHelperMessageBinding();', '      '));
  projected = projected.replace(anchors.close, '      stopped = true;\n' + block('retire',
    '      retireHelperMessageBinding();', '      ') + "      return { status: 'closed' };");
  projected = projected.replace(anchors.runtime, '  const runtime = {\n' + block('runtime',
    '    getHelperMessageBinding,\n    retireHelperMessageBinding,', '    ') + '    play,');
  return projected.replace(anchors.exports, anchors.exports + block('exports', `export function getStHelperMessageBinding() {
  return installed ? installed.getHelperMessageBinding() : null;
}
export function subscribeStHelperMessageBinding(callback) {
  if (typeof callback !== 'function') throw new TypeError('Helper message binding subscriber must be a function');
  const subscriber = { callback };
  stHelperMessageSubscribers.add(subscriber);
  return () => { stHelperMessageSubscribers.delete(subscriber); };
}
export function retireStHelperMessageBinding() {
  installed?.retireHelperMessageBinding();
}`));
}
