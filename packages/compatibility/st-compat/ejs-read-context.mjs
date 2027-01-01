// Derived from zonde306/ST-Prompt-Template, commit d6f520d149aba146305b0b781ddd691d449c28d2.
// Source supplied by flizzywine/dsh-tavern; AGPL-3.0, see vendor/ejs-sandbox/LICENSE.plugin-reference.
// Original authors: zonde306 and ST-Prompt-Template contributors.
// Changes: TypeScript annotations removed; host reads supplied as per-turn JSON, no host writes.
// Recent-message getters are retained from upstream src/function/ejs.ts:prepareContext.
// 参考/复用自：DSH JSON guest 接头与原 variables.ts/chat.ts；差异见 docs/st-ejs-read-api-20261201.md。
export function createEjsReadContext(data, expandWorldbookContent = value => value, { owned = false, onLocalWrite, findEntry } = {}) {
  // Copies also protect callers using this context directly outside QuickJS.
  if (!owned) data = _.cloneDeep(data);
  const { variableScopes, messages, ...locals } = data;
  const variables =
    data.variables ??
    Object.assign({}, variableScopes?.global, variableScopes?.initial, variableScopes?.local, variableScopes?.message);
  function messageVariables(row) {
    if (row.variables != null) return row.variables;
    if (row.data == null) return undefined;
    // A new greeting has only the chosen draft's data, not a table of visited drafts.
    const slot = row.swipe_id ?? 0;
    const count = row.swipeCount ?? row.swipes?.length;
    if (!Number.isSafeInteger(slot) || slot < 0 || (count != null && slot >= count)) return undefined;
    return { [slot]: row.data };
  }
  const chat = (messages ?? []).map((row) => ({
    ...row,
    mes: row.content,
    is_user: row.role === 'user',
    is_system: row.role === 'system',
    variables: messageVariables(row),
  }));
  const extension_settings = {
    variables: {
      global: variableScopes?.global,
    },
  };
  const chat_metadata = {
    variables: variableScopes?.local,
  };
  const settings = {
    debug_enabled: false,
  };
  const STATE = {
    cacheVars: variables,
    initialVariables: variableScopes?.initial,
  };
  // A render has one captured turn: noCache reloads that input, not an external store.
  const precacheVariables = () => STATE.cacheVars;
  // The owner already applies the native prompt regex and macro pass to content.
  const processMessage = (row) => row?.mes ?? '';
  const console = {
    debug() {},
    warn() {},
  };
  const context = {
    ...locals,
    variables,
    runID: 1,
    message_id: data.message_id ?? chat.length - 1,
    swipe_id: data.swipe_id,
    get lastUserMessageId() {
      return chat.findLastIndex((msg) => msg.is_user);
    },
    get lastUserMessage() {
      return chat.findLast((msg) => msg.is_user)?.mes ?? '';
    },
    get lastCharMessageId() {
      return chat.findLastIndex((msg) => !msg.is_user && !msg.is_system);
    },
    get lastCharMessage() {
      return chat.findLast((msg) => !msg.is_user && !msg.is_system)?.mes ?? '';
    },
    get lastMessageId() {
      return chat.length - 1;
    },
  };
  function get(obj, key, defaults) {
    if (key == null) return obj;
    return _.get(obj, key, defaults);
  }
  function optionsConverter(options) {
    if (typeof options === 'string') {
      switch (options) {
        case 'old':
        case 'new':
        case 'fullcache':
          return {
            results: options,
          };
        case 'nx':
        case 'xx':
        case 'nxs':
        case 'xxs':
        case 'n':
          return {
            flags: options,
          };
        case 'cache':
        case 'global':
        case 'local':
        case 'message':
        case 'initial':
          return {
            scope: options,
            inscope: options,
            outscope: options,
          };
      }
    }
    if (typeof options === 'boolean') {
      return {
        dryRun: options,
      };
    }
    return options;
  }
  function evalMessageFilter(filter, msgid, swipeid, getter = false) {
    let message_id = -1;
    if (filter?.id !== undefined) {
      message_id = filter.id > -1 ? filter.id : chat.length + filter.id;
    } else if (filter?.role !== undefined) {
      message_id = chat.findLastIndex(
        (msg) =>
          (msg.is_system === (filter.role === 'system') ||
            msg.is_user === (filter.role === 'user') ||
            (!msg.is_system && !msg.is_user && filter.role === 'assistant') ||
            filter.role === 'any') &&
          (!getter || msg.variables?.[msg.swipe_id ?? 0] != null),
      );
    } else if (msgid === undefined) {
      message_id = chat.findLastIndex((msg) => !getter || msg.variables?.[msg.swipe_id ?? 0] != null);
    } else {
      if (msgid > chat.length) msgid = chat.length - 1;
      else if (msgid < 0) msgid = chat.length + msgid;
      message_id = msgid;
      if (getter) {
        message_id = chat.slice(0, msgid + 1).findLastIndex((msg) => msg.variables?.[msg.swipe_id ?? 0] != null);
      }
    }
    if (message_id < 0 || message_id >= chat.length) {
      console.warn(`No message found for filter: ${filter}`);
      return [undefined, undefined];
    }
    let swipe_id = 0;
    if (filter?.swipe_id !== undefined) swipe_id = filter.swipe_id;
    else if (swipeid !== undefined) swipe_id = swipeid;
    else swipe_id = chat[message_id]?.swipe_id || 0;
    if (swipe_id < 0) swipe_id = (chat[message_id]?.swipeCount ?? chat[message_id]?.swipes?.length ?? 0) + swipe_id;
    if (chat[message_id]?.swipes?.[swipe_id] === undefined) {
      console.debug(`No swipe found for filter: ${filter}`);
      return [message_id, swipe_id];
    }
    if (settings.debug_enabled)
      console.debug(`Found message ${message_id} with swipe ${swipe_id} for filter: ${filter}`);
    return [message_id, swipe_id];
  }
  function getVariable(key, options = {}) {
    options = optionsConverter(options);
    const { noCache } = options;
    if (noCache || this?.runID === undefined) {
      precacheVariables(this?.message_id);
      if (settings.debug_enabled) {
        console.debug(`[Prompt Template] reload variables cache:`);
        console.debug(STATE.cacheVars);
      }
    }
    let result = null;
    const { index, scope, defaults, withMsg } = options;
    switch (scope || 'cache') {
      case 'global':
        if (index != null) {
          const data = JSON.parse(get(extension_settings.variables.global, key, '{}') || '{}');
          const idx = Number(index);
          return get(data, Number.isNaN(idx) ? index : idx, defaults);
        }
        result = get(extension_settings.variables.global, key, defaults);
        return options.clone ? _.cloneDeep(result) : result;
      case 'local':
        if (!chat_metadata.variables) return defaults;
        if (index != null) {
          const data = JSON.parse(get(chat_metadata.variables, key, '{}') || '{}');
          const idx = Number(index);
          return get(data, Number.isNaN(idx) ? index : idx, defaults);
        }
        result = get(chat_metadata.variables, key, defaults);
        return options.clone ? _.cloneDeep(result) : result;
      case 'message':
        if (withMsg) {
          const [message_id, swipe_id] = evalMessageFilter(withMsg, this?.message_id, this?.swipe_id, true);
          if (message_id !== undefined && swipe_id !== undefined) {
            if (!chat[message_id]?.variables?.[swipe_id]) return defaults;
            if (index != null) {
              const data = JSON.parse(get(chat[message_id].variables[swipe_id], key, '{}') || '{}');
              const idx = Number(index);
              return get(data, Number.isNaN(idx) ? index : idx, defaults);
            }
            result = get(chat[message_id].variables[swipe_id], key, defaults);
            return options.clone ? _.cloneDeep(result) : result;
          }
          return defaults;
        } else {
          if (index != null) {
            const data = JSON.parse(get(STATE.cacheVars, key, '{}') || '{}');
            const idx = Number(index);
            return get(data, Number.isNaN(idx) ? index : idx, defaults);
          }
          result = get(STATE.cacheVars, key, defaults);
          return options.clone ? _.cloneDeep(result) : result;
        }
      case 'initial':
        if (index != null) {
          const data = JSON.parse(get(STATE.initialVariables, key, '{}') || '{}');
          const idx = Number(index);
          return get(data, Number.isNaN(idx) ? index : idx, defaults);
        }
        result = get(STATE.initialVariables, key, defaults);
        return options.clone ? _.cloneDeep(result) : result;
    }
    if (index != null) {
      const data = JSON.parse(get(STATE.cacheVars, key, '{}') || '{}');
      const idx = Number(index);
      return get(data, idx, defaults);
    }
    return get(STATE.cacheVars, key, defaults);
  }
  function getChatMessage(idx, role) {
    const messages = Object.entries(chat)
      .map(([id, obj]) => ({
        ...obj,
        id: Number(id),
      }))
      .filter(
        (x) =>
          !role ||
          (role === 'user' && x.is_user) ||
          (role === 'system' && x.is_system) ||
          (role === 'assistant' && !x.is_user && !x.is_system),
      );
    return processMessage(messages[idx > -1 ? idx : messages.length + idx]);
  }
  function getChatMessages(startOrCount = chat.length, endOrRole, role) {
    if (endOrRole == null) {
      if (startOrCount > 0) {
        return Object.entries(chat)
          .map(([idx, obj]) => ({
            ...obj,
            id: Number(idx),
          }))
          .slice(0, startOrCount)
          .map(processMessage);
      } else if (startOrCount < 0) {
        return Object.entries(chat)
          .map(([idx, obj]) => ({
            ...obj,
            id: Number(idx),
          }))
          .slice(startOrCount)
          .map(processMessage);
      }
    } else if (typeof endOrRole === 'string') {
      if (startOrCount > 0) {
        return Object.entries(chat)
          .map(([idx, obj]) => ({
            ...obj,
            id: Number(idx),
          }))
          .filter(
            (x) =>
              (endOrRole === 'user' && x.is_user) ||
              (endOrRole === 'system' && x.is_system) ||
              (endOrRole === 'assistant' && !x.is_user && !x.is_system),
          )
          .slice(0, startOrCount)
          .map(processMessage);
      } else if (startOrCount < 0) {
        return Object.entries(chat)
          .map(([idx, obj]) => ({
            ...obj,
            id: Number(idx),
          }))
          .filter(
            (x) =>
              (endOrRole === 'user' && x.is_user) ||
              (endOrRole === 'system' && x.is_system) ||
              (endOrRole === 'assistant' && !x.is_user && !x.is_system),
          )
          .slice(startOrCount)
          .map(processMessage);
      }
    } else if (typeof endOrRole === 'number') {
      if (startOrCount > 0) {
        return Object.entries(chat)
          .map(([idx, obj]) => ({
            ...obj,
            id: Number(idx),
          }))
          .filter(
            (x) =>
              !role ||
              (role === 'user' && x.is_user) ||
              (role === 'system' && x.is_system) ||
              (role === 'assistant' && !x.is_user && !x.is_system),
          )
          .slice(startOrCount, endOrRole)
          .map(processMessage);
      } else if (startOrCount < 0) {
        return Object.entries(chat)
          .map(([idx, obj]) => ({
            ...obj,
            id: Number(idx),
          }))
          .filter(
            (x) =>
              !role ||
              (role === 'user' && x.is_user) ||
              (role === 'system' && x.is_system) ||
              (role === 'assistant' && !x.is_user && !x.is_system),
          )
          .slice(startOrCount, endOrRole)
          .map(processMessage);
      }
    }
    return [];
  }
  function matchChatMessages(pattern, options = {}) {
    const messages = getChatMessages(options.start ?? -2, options.end, options.role);
    if (!Array.isArray(pattern)) pattern = [pattern];
    return messages.some((x) => (options.and ? pattern.every((y) => x.match(y)) : pattern.some((y) => x.match(y))));
  }
  const requireMessages = (api) => {
    if (!messages) throw new Error('ST_EJS_CONTEXT_UNSUPPORTED: ' + api + ' 缺少 messages 聊天快照');
  };
  const getvar = (key, options = {}) => {
    const converted = optionsConverter(options);
    const scope = converted.scope || 'cache';
    if (['global', 'local', 'initial'].includes(scope) &&
      (scope === 'local' ? chat_metadata.variables === undefined : variableScopes?.[scope] === undefined))
      throw new Error('ST_EJS_CONTEXT_UNSUPPORTED: getvar 缺少 variableScopes.' + scope);
    if (scope === 'message' && converted.withMsg) requireMessages('getMessageVar');
    return getVariable.call(context, key, options);
  };
  // ST-Prompt-Template variables.ts:setVariable / ejs.ts:prepareContext.
  // Only disposable guest tables are writable; there is no host save callback.
  function permitsVariableWrite(key, options, cached, path) {
    switch (options.flags) {
      case 'nx': return !_.has(cached, path);
      case 'xx': return _.has(cached, path);
      case 'nxs': return getVariable.call(context, key, options) === undefined;
      case 'xxs': return getVariable.call(context, key, options) !== undefined;
      default: return true;
    }
  }
  function mergeVariable(previous, value) {
    if ((previous === undefined || Array.isArray(previous)) && Array.isArray(value))
      return _.concat(previous ?? [], value);
    return _.mergeWith(_.cloneDeep(previous ?? {}), value, (_, next) => Array.isArray(next) ? next : undefined);
  }
  // A local setter can store the same array in two otherwise independent
  // tables. Only a shared ancestor of the *written path* carries a mutation
  // across tables. Assigning the root itself breaks the link.
  function sharedLocalRoot(target, key) {
    let local = chat_metadata.variables;
    if (!onLocalWrite || !local || local === target || typeof key === 'string' && Object.hasOwn(target, key)) return;
    const path = _.toPath(key);
    for (let i = 0; i < path.length - 1; i++) {
      if (!Object.hasOwn(target, path[i]) || !Object.hasOwn(local, path[i])) return;
      target = target[path[i]];
      local = local[path[i]];
      if (!target || !local || typeof target !== 'object' || typeof local !== 'object') return;
      if (target === local) return path[0];
    }
  }
  const setvar = (key, value, options = {}) => {
    const converted = optionsConverter(options);
    const { index, merge, results } = converted;
    const scope = converted.scope || 'message';
    let table = STATE.cacheVars;
    let message, slot, localKey;
    if (scope === 'message' && converted.withMsg) {
      requireMessages('setvar');
      const [id, swipe] = evalMessageFilter(converted.withMsg, context.message_id, context.swipe_id);
      if (id === undefined || swipe === undefined) return undefined;
      message = chat[id];
      slot = swipe;
    } else if (scope === 'global' || scope === 'initial') {
      table = variableScopes?.[scope];
      if (table === undefined) throw new Error('ST_EJS_CONTEXT_UNSUPPORTED: setvar 缺少 variableScopes.' + scope);
    } else if (!['cache', 'message', 'local'].includes(scope)) {
      throw new Error('ST_EJS_CONTEXT_UNSUPPORTED: setvar 未支持 scope ' + scope);
    }

    // Test the original scopes before allocating a missing local table or swipe.
    let cached = STATE.cacheVars, path = key;
    if (index != null) {
      cached = JSON.parse(get(STATE.cacheVars, key, '{}'));
      const number = Number(index);
      path = Number.isNaN(number) ? index : number;
    }
    if (!permitsVariableWrite(key, converted, cached, path)) return undefined;
    const previous = results === 'old' || merge ? get(cached, path) : undefined;
    const next = merge ? mergeVariable(previous, value) : value;

    if (slot !== undefined) {
      message.variables ??= [];
      table = message.variables[slot] ??= {};
    } else if (scope === 'local') {
      chat_metadata.variables ??= {};
      table = chat_metadata.variables;
      // Lodash uses an existing literal key before parsing paths. Resolve it before unset removes it.
      localKey = typeof key === 'string' && Object.hasOwn(table, key) ? key : _.toPath(key)[0];
    }
    const write = (target, record) => {
      const shared = sharedLocalRoot(target, key);
      if (next === undefined) _.unset(record, path);
      else _.set(record, path, next);
      if (index != null) _.set(target, key, JSON.stringify(record));
      if (shared !== undefined && shared !== localKey) onLocalWrite(shared, chat_metadata.variables);
    };
    if (table !== STATE.cacheVars) write(table, index == null ? table : JSON.parse(get(table, key, '{}') || '{}'));
    write(STATE.cacheVars, cached);
    if (scope === 'local') onLocalWrite?.(localKey, table);
    if (results === 'old') return previous;
    if (results === 'fullcache') return STATE.cacheVars;
    return next;
  };
  // Read only the books captured by this request owner. Entry templates run in
  // the same disposable guest. Matching, including RegExp, stays inside it.
  // API behavior: ST-Prompt-Template ejs.ts:boundedReadWorldinfo (AGPL-3.0).
  const getwi = async function (bookOrTitle, titleOrData, extra = {}) {
    if (!data.worldbooks) throw new Error('ST_EJS_CONTEXT_UNSUPPORTED: getwi 缺少 worldbooks 快照');
    const titleOnly = titleOrData === undefined || _.isPlainObject(titleOrData);
    const title = titleOnly ? bookOrTitle : titleOrData;
    const books = titleOnly ? data.worldbooks : data.worldbooks.filter(book => book.name === bookOrTitle);
    let found, owner;
    for (const book of books) {
      const matches = (comment, id) => comment === title || id === title ||
        typeof title !== 'number' && String(comment).match(title);
      found = findEntry ? findEntry(book, matches, title, !titleOnly) : book.entries.find(row =>
        matches(row.comment ?? row.title ?? row.name ?? '', row.uid ?? row.sourceId ?? row.id));
      if (found) { owner = book; break; }
      if (titleOnly && typeof title === 'number') break;
    }
    if (!found) return '';
    const world_info = { ...found, world: owner.name, uid: found.uid ?? found.sourceId ?? found.id };
    return this.evalTemplate(expandWorldbookContent(found.content ?? ''), { ...(titleOnly ? titleOrData : extra), world_info });
  };
  const getVariables = (options = {}) => {
    const type = options.type ?? 'chat';
    if (type === 'message') {
      requireMessages('getVariables');
      const [id, swipe] = evalMessageFilter({ id: options.message_id ?? -1 }, undefined, undefined, true);
      return _.cloneDeep(chat[id]?.variables?.[swipe] ?? {});
    }
    const scope = type === 'chat' ? 'local' : type;
    if (scope === 'local' ? chat_metadata.variables === undefined : variableScopes?.[scope] === undefined)
      throw new Error('ST_EJS_CONTEXT_UNSUPPORTED: getVariables 缺少 variableScopes.' + scope);
    return _.cloneDeep(scope === 'local' ? chat_metadata.variables : variableScopes[scope]);
  };
  const scoped =
    (scope) =>
    (key, options = {}) => {
      if (scope !== 'message' && (scope === 'local' ? chat_metadata.variables === undefined : variableScopes?.[scope] === undefined))
        throw new Error(
          'ST_EJS_CONTEXT_UNSUPPORTED: ' +
            (scope === 'global' ? 'getGlobalVar' : 'getLocalVar') +
            ' 缺少 variableScopes.' +
            scope,
        );
      return getvar(key, {
        ...options,
        scope,
      });
    };
  return Object.assign(context, {
    getvar,
    setvar,
    setLocalVar: (key, value, options = {}) => setvar(key, value, { ...options, scope: 'local' }),
    getwi,
    getWorldInfo: getwi,
    getVariables,
    getLocalVar: scoped('local'),
    getGlobalVar: scoped('global'),
    getMessageVar: scoped('message'),
    getChatMessage: (...args) => {
      requireMessages('getChatMessage');
      return getChatMessage(...args);
    },
    getChatMessages: (...args) => {
      requireMessages('getChatMessages');
      return getChatMessages(...args);
    },
    matchChatMessages: (...args) => {
      requireMessages('matchChatMessages');
      return matchChatMessages(...args);
    },
  });
}
