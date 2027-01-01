// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE.
// Adapted from packages/ptc-runtime and core/tool-registry-ptc: SDK, RPC,
// explicit inspection and cancellation. Node globals are deliberately not copied.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createContext, Script } from 'node:vm';

const READ_TOOLS = new Set(['list_attachments', 'doc_outline', 'fs_read', 'fs_grep', 'read_spill',
  'read_reference_card', 'search_reference_worldbook', 'session_search', 'session_event_search',
  'session_event_read', 'team_task_list', 'team_task_get', 'job_list', 'job_output', 'get_goal', 'todo_read']);
const fail = (code, message) => Object.assign(new Error(message), { code, recoverableTool: true });
const integer = (value, name) => {
  if (!Number.isSafeInteger(value) || value < 1 || value > 2147483647) throw new TypeError(`${name} 须为正整数`);
  return value;
};
function prefix(text, bytes) {
  const buffer = Buffer.from(text);
  let end = Math.min(bytes, buffer.length);
  if (end < buffer.length) while (end > 0 && (buffer[end] & 0xc0) === 0x80) end--;
  return buffer.subarray(0, end).toString('utf8');
}
function typeOf(schema = {}) {
  if (schema.enum) return schema.enum.map(value => JSON.stringify(value)).join(' | ');
  if (schema.type === 'object') return `{ ${Object.entries(schema.properties ?? {}).map(([key, value]) =>
    `${JSON.stringify(key)}${schema.required?.includes(key) ? '' : '?'}: ${typeOf(value)}`).join('; ')} }`;
  if (schema.type === 'array') return `Array<${typeOf(schema.items)}>`;
  return ({ string: 'string', integer: 'number', number: 'number', boolean: 'boolean', null: 'null' })[schema.type] ?? 'unknown';
}

/**
 * 宿主选择只读能力：未知工具须有 allowedToolNames 或 readOnly:true / readOnlyHint
 * 声明，已知写入工具始终拒绝；白名单只能由宿主配置，不能由脚本扩充。
 * run_code 返回 {output,toolCalls,truncated}；output 是 JSON 文本，只包含
 * inspect 快照、console.log 捕获与显式返回值，截断后是带标记的文本。
 * code 使用 JavaScript async 函数体；describeSdk 的 TS 类型用于说明参数。
 * 每次运行独占可终止的 Worker + VM，跨 VM 边界只传 JSON 字符串。
 */
export function createPtcRunner({ tools = {}, allowedToolNames, maxToolCalls = 60,
  timeoutMs = 30000, maxOutputBytes = 12000 } = {}) {
  integer(maxToolCalls, 'maxToolCalls'); integer(timeoutMs, 'timeoutMs'); integer(maxOutputBytes, 'maxOutputBytes');
  if (maxOutputBytes < 64) throw new TypeError('maxOutputBytes 须至少为 64，容纳截断标记');
  if (allowedToolNames !== undefined && (!Array.isArray(allowedToolNames) || allowedToolNames.some(name => typeof name !== 'string')))
    throw new TypeError('allowedToolNames 须为字符串数组');
  const allowed = allowedToolNames === undefined ? undefined : new Set(allowedToolNames);
  const selected = Object.fromEntries(Object.entries(tools).filter(([name, tool]) => {
    const readOnly = tool?.readOnly ?? tool?.annotations?.readOnlyHint;
    if (readOnly === false || /(^|_)(write|save|create|update|delete|remove|kill|start|execute|run|edit|patch|apply|approve)(_|$)/u.test(name)) return false;
    return (typeof tool === 'function' || typeof tool?.execute === 'function')
      && (allowed ? allowed.has(name) : READ_TOOLS.has(name) || readOnly === true);
  }));
  const names = Object.keys(selected).sort();
  const describeSdk = () => [
    'run_code({code, timeoutMs?}) 执行 JS async 函数体；只读工具通过 await tools.name(args) 调用，可 Promise.all 并发。',
    '中间数据留在脚本内；inspect(value,label?) 和 console.log 捕获精选输出，return 返回最终值。禁止 Node 全局、导入、网络和动态代码生成。',
    `最多 ${maxToolCalls} 次工具调用，默认 ${timeoutMs}ms，输出预算 ${maxOutputBytes} UTF-8 字节。`,
    'declare function inspect(value: unknown, label?: string): void;',
    'declare const tools: {', ...names.map(name => `  ${JSON.stringify(name)}(args: ${typeOf(selected[name].parameters)}): Promise<${typeOf(selected[name].output)}>;`), '};',
  ].join('\n');
  const runCode = async ({ code, timeoutMs: requested } = {}, { signal } = {}) => {
    if (typeof code !== 'string') throw fail('PTC_INPUT_INVALID', 'code 须为 JavaScript 函数体字符串');
    const deadline = requested === undefined ? timeoutMs : integer(requested, 'timeoutMs');
    signal?.throwIfAborted();
    const controller = new AbortController();
    const worker = new Worker(new URL(import.meta.url), { workerData: { ptc: true, code, names, maxToolCalls, deadline,
      maxOutputBytes }, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 256 } });
    let calls = 0, timer, onAbort;
    try {
      return await new Promise((resolve, reject) => {
        let settled = false;
        const stop = (error, value) => {
          if (settled) return;
          settled = true; controller.abort(error ?? fail('PTC_RUN_ENDED', '脚本执行已结束'));
          error ? reject(error) : resolve({ ...value, toolCalls: calls });
        };
        timer = setTimeout(() => stop(fail('PTC_TIMEOUT', `PTC 脚本在 ${deadline}ms 后超时`)), deadline);
        onAbort = () => stop(signal.reason);
        signal?.addEventListener('abort', onAbort, { once: true });
        if (signal?.aborted) onAbort();
        worker.on('error', error => stop(error));
        worker.on('exit', code => { if (!settled) stop(fail('PTC_WORKER_EXIT', `PTC 执行线程提前退出：${code}`)); });
        worker.on('message', message => {
          if (settled) return;
          if (message.type === 'done') return stop(null, message.value);
          if (message.type === 'fatal') return stop(fail(message.code, message.message));
          if (message.type !== 'call') return;
          if (++calls > maxToolCalls) return stop(fail('PTC_TOOL_LIMIT', `PTC 工具调用超过 ${maxToolCalls} 次，已熔断`));
          const tool = selected[message.name];
          if (!tool) return stop(fail('PTC_TOOL_DENIED', `PTC 未授权工具：${message.name}`));
          void Promise.resolve().then(() => {
            controller.signal.throwIfAborted();
            const execute = typeof tool === 'function' ? tool : tool.execute.bind(tool);
            return execute(JSON.parse(message.args), { signal: controller.signal });
          }).then(value => {
            if (!settled) worker.postMessage({ id: message.id, ok: true, value: JSON.stringify(value ?? null) });
          }).catch(error => {
            if (!settled) worker.postMessage({ id: message.id, ok: false, error: {
              name: error?.name ?? 'Error', code: error?.code, message: error?.message ?? String(error) } });
          });
        });
      });
    } finally {
      clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
      controller.abort(); await worker.terminate();
    }
  };
  const run_code = Object.assign(runCode, { description: describeSdk(), parameters: { type: 'object',
    properties: { code: { type: 'string' }, timeoutMs: { type: 'integer', minimum: 1 } }, required: ['code'], additionalProperties: false } });
  return Object.freeze({ describeSdk, run_code, tools: Object.freeze({ run_code }) });
}

// The host bridge is captured only by realm-authored closures and erased before
// user code. It accepts primitive strings and returns no host object or function.
if (!isMainThread && workerData?.ptc) {
  const { code, names, maxToolCalls, deadline, maxOutputBytes } = workerData;
  const started = Date.now();
  const bridge = text => { parentPort.postMessage(JSON.parse(text)); };
  Object.setPrototypeOf(bridge, null); Object.freeze(bridge);
  const context = createContext(Object.assign(Object.create(null), { __bridge: bridge }), {
    codeGeneration: { strings: false, wasm: false }, microtaskMode: 'afterEvaluate', name: 'PTC read-only realm' });
  const execute = source => new Script(source, { filename: 'ptc-program.js' }).runInContext(context, {
    timeout: Math.max(1, deadline - (Date.now() - started)) });
  const report = error => parentPort.postMessage({ type: 'fatal',
    code: error.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ? 'PTC_TIMEOUT' : error.code ?? 'PTC_SCRIPT_ERROR', message: error.message });
  try {
    const internals = execute(`(() => {
      const send = __bridge; delete globalThis.__bridge;
      const encode = JSON.stringify.bind(JSON), decode = JSON.parse.bind(JSON);
      const pending = new Map(); const inspections = [], logs = [];
      let sequence = 0, calls = 0, outputSize = 0, clipped = false;
      const error = (code, message) => Object.assign(new Error(message), {code});
      const capture = (target, value) => {
        const text = encode(value);
        if (outputSize + text.length > ${maxOutputBytes}) {
          clipped = true;
          const remaining = ${maxOutputBytes} - outputSize;
          if (remaining <= 64) return;
          const selected = Object.hasOwn(value,'value') ? value.value : value;
          const source = typeof selected === 'string' ? selected : encode(selected);
          let preview = source.slice(0,remaining - 64);
          const last = preview.charCodeAt(preview.length - 1);
          if (last >= 0xd800 && last <= 0xdbff) preview = preview.slice(0,-1);
          const partial = Object.hasOwn(value,'label') ? {label:value.label,value:preview,truncated:true} : {preview,truncated:true};
          outputSize += encode(partial).length; target.push(partial); return;
        }
        outputSize += text.length; target.push(decode(text));
      };
      const table = Object.create(null);
      for (const name of ${JSON.stringify(names)}) table[name] = Object.freeze(args => {
        if (++calls > ${maxToolCalls}) {
          send(encode({type:'fatal',code:'PTC_TOOL_LIMIT',message:'PTC 工具调用超过 ${maxToolCalls} 次，已熔断'}));
          throw error('PTC_TOOL_LIMIT','PTC 工具调用已熔断');
        }
        const json = encode(args === undefined ? {} : args);
        const id = ++sequence;
        return new Promise((resolve,reject) => {
          pending.set(id,{resolve,reject}); send(encode({type:'call',id,name,args:json}));
        });
      });
      Object.freeze(table);
      const tools = new Proxy(table,{get(target,key) {
        if (typeof key === 'symbol') return undefined;
        if (!Object.hasOwn(target,key)) throw error('PTC_TOOL_DENIED','PTC 未授权工具：'+key);
        return target[key];
      },set(){throw error('PTC_TOOL_DENIED','tools 为只读对象');}});
      Object.defineProperty(globalThis,'tools',{value:tools});
      Object.defineProperty(globalThis,'inspect',{value:Object.freeze((value,label) => capture(inspections,{label:label ?? null,value}))});
      Object.defineProperty(globalThis,'console',{value:Object.freeze({log:Object.freeze((...values) => capture(logs,values))})});
      const receive = Object.freeze(text => {
        const message = decode(text), item = pending.get(message.id);
        if (!item) return; pending.delete(message.id);
        if (message.ok) item.resolve(decode(message.value));
        else {
          const failure = new Error(message.error.message);
          Object.defineProperty(failure,'name',{value:message.error.name});
          if (message.error.code !== undefined) failure.code = message.error.code;
          item.reject(failure);
        }
      });
      const finish = Object.freeze(value => {
        send(encode({type:'result',value:encode({inspections,logs,result:value ?? null}),clipped}));
      });
      const failed = Object.freeze(e => send(encode({type:'fatal',code:e.code ?? 'PTC_SCRIPT_ERROR',message:e.message ?? String(e)})));
      const blockedGlobals = ['process','require','fs','child' + '_process','fetch','Function','eval','WebAssembly'];
      for (const name of blockedGlobals) {
        Object.defineProperty(globalThis,name,{configurable:false,get(){throw error('PTC_SANDBOX_DENIED','PTC 禁止访问 '+name);}});
      }
      for (const value of [Object,Array,Map,Set,RegExp,Promise,Error,TypeError,String,Number,Boolean]) {
        Object.freeze(value.prototype); Object.freeze(value);
      }
      Object.freeze(JSON); Object.freeze(Math);
      const allowedGlobals = new Set(['globalThis','Infinity','NaN','undefined','tools','inspect','console',
        'JSON','Math','Array','Object','Map','Set','RegExp','Promise','Error','TypeError','String','Number','Boolean',
        ...blockedGlobals]);
      for (const key of Object.getOwnPropertyNames(globalThis)) if (!allowedGlobals.has(key)) delete globalThis[key];
      return {receive,finish,failed};
    })()`);
    // Completion is intercepted in the worker; no realm values cross to parent.
    parentPort.on('message', message => {
      try {
        context.__receiver = internals.receive;
        execute(`(() => { const receive = __receiver; delete globalThis.__receiver; receive(${JSON.stringify(JSON.stringify(message))}); })()`);
      } catch (error) { report(error); }
    });
    const forward = parentPort.postMessage.bind(parentPort);
    parentPort.postMessage = message => {
      if (message.type !== 'result') return forward(message);
      const marker = '\n[输出已按 UTF-8 字节预算截断]';
      const truncated = message.clipped || Buffer.byteLength(message.value) > maxOutputBytes;
      const output = truncated ? prefix(message.value, maxOutputBytes - Buffer.byteLength(marker)) + marker : message.value;
      forward({ type: 'done', value: { output, truncated } });
    };
    // Compile the guest in a distinct lexical scope, then erase the temporary
    // bindings before invoking it. Guest code cannot name the RPC closures.
    const guest = execute(`(async () => { 'use strict';\n${code}\n})`);
    context.__guest = guest; context.__finish = internals.finish; context.__failed = internals.failed;
    execute(`(() => { const guest = __guest, finish = __finish, failed = __failed;
      delete globalThis.__guest; delete globalThis.__finish; delete globalThis.__failed;
      guest().then(finish,failed); })()`);
  } catch (error) { report(error); }
}
