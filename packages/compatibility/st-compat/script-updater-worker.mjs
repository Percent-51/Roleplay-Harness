import { parentPort, workerData } from 'node:worker_threads';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { QuickJS, Intrinsics } from './vendor/ejs-sandbox/quickjs-wasi/index.js';

// Compiled separately from the card. Only the worker holds the dispatch handle.
function install(json, generationType) {
  'use strict';
  const { Object, Array, JSON, Number, Promise, Error, Set, String, Math } = globalThis;
  const { messages, variables, canGenerate } = JSON.parse(json);
  const hooks = [], proposals = [];
  const events = { MESSAGE_RECEIVED: 'message_received', GENERATION_ENDED: 'generation_ended' };
  let running = false, current = variables, fault, intent, resolveModel, updating = false;
  function fail(code = 'ST_SCRIPT_PATCH') {
    fault ??= code;
    throw new Error(code);
  }
  function freeze(value) {
    if (value && typeof value === 'object') for (const item of Object.values(value)) freeze(item);
    return Object.freeze(value);
  }
  freeze(messages);
  const register = (event, handler) => {
    if (running || !Object.values(events).includes(event) || typeof handler !== 'function') fail('ST_SCRIPT_UNSUPPORTED');
    if (!hooks.some(h => h.handler === handler)) hooks.push({ event, handler });
    if (hooks.length > 16) fail('ST_SCRIPT_LIMIT');
  };
  const last = messages.at(-1).message_id;
  const getChatMessages = (range = '0-', ...extra) => {
    if (extra.length || typeof range !== 'string' && !Number.isSafeInteger(range)) fail('ST_SCRIPT_UNSUPPORTED');
    const text = String(range).replaceAll('{{lastMessageId}}', String(last)).replaceAll('{{messageId}}', String(last));
    const match = /^(-?\d+)(?:-(-?\d+)?)?$/.exec(text);
    if (!match) fail('ST_SCRIPT_UNSUPPORTED');
    const index = i => i < 0 ? last + 1 + i : i;
    const start = index(Number(match[1])), end = text.endsWith('-') ? last : index(Number(match[2] ?? match[1]));
    return Object.freeze(messages.filter(m => m.message_id >= Math.min(start, end) && m.message_id <= Math.max(start, end)));
  };
  // Reject non-JSON before serialization (NaN, getters and omitted keys must not
  // be normalized into apparently valid writes). The parent checks paths again.
  function copy(value, shape) {
    if (shape === null || typeof shape !== 'object') {
      if (typeof shape !== typeof value || (shape === null && value !== null) ||
          (typeof value === 'number' && !Number.isFinite(value))) fail();
      return value;
    }
    if (!value || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length ||
        Object.getOwnPropertyNames(value).length !== Object.keys(shape).length) fail();
    const result = {};
    for (const key of Object.keys(shape)) {
      const prop = Object.getOwnPropertyDescriptor(value, key);
      if (!prop?.enumerable || !Object.hasOwn(prop, 'value')) fail();
      result[key] = copy(prop.value, shape[key]);
    }
    return result;
  }
  function update(fn, options, ...extra) {
    if (extra.length || options !== undefined && (options?.type !== 'message' ||
        Object.keys(options).some(key => !['type', 'message_id'].includes(key)) ||
        ![undefined, 'latest', last, -1].includes(options.message_id))) fail();
    if (!running || updating || typeof fn !== 'function') fail();
    if (proposals.length >= 16) fail('ST_SCRIPT_LIMIT');
    updating = true;
    function save(value) {
      try {
        current = copy(value, variables);
        proposals.push(current);
        if (JSON.stringify(proposals).length > 65536) fail('ST_SCRIPT_LIMIT');
        updating = false;
        return copy(current, variables);
      } catch { fail(); }
    }
    try {
      const draft = copy(current, variables), result = fn(draft);
      if (result instanceof Promise) return result.then(value => save(value === undefined ? draft : value), () => fail());
      return save(result === undefined ? draft : result);
    } catch { fail(); }
  }
  const api = { events, tavern_events: events, ...events, eventOn: register, eventOnce: register, getChatMessages,
    updateVariablesWith: update,
    replaceVariables: (value, ...args) => value !== undefined && !(value instanceof Promise) ? update(() => value, ...args) : fail() };
  if (canGenerate) api.generateRaw = (...args) => {
    if (!running || intent !== undefined) fail('ST_SCRIPT_GENERATE_LIMIT');
    if (args.length !== 1) fail('ST_SCRIPT_GENERATE_DENIED');
    try {
      intent = JSON.stringify(args[0]);
      if (!intent || intent.length > 32768) fail('ST_SCRIPT_GENERATE_LIMIT');
    } catch { fail('ST_SCRIPT_GENERATE_DENIED'); }
    return new Promise(resolve => { resolveModel = resolve; });
  };
  delete globalThis.eval;
  delete globalThis.Function;
  delete Math.random;
  for (const item of [Object, Array, JSON, Number, Promise, Error, Set, Math, String, Boolean, (function () {}).constructor]) {
    if (item.prototype) Object.freeze(item.prototype);
    Object.freeze(item);
  }
  for (const [name, value] of Object.entries(api)) Object.defineProperty(globalThis, name, { value: freeze(value) });
  return (action, text) => {
    if (action === 'start') {
      running = true;
      return (async () => {
        if (!hooks.length) fail('ST_SCRIPT_UNSUPPORTED');
        for (const name of Object.values(events)) for (const hook of hooks) {
          if (hook.event !== name) continue;
          if (name === events.MESSAGE_RECEIVED) await hook.handler(last, generationType);
          else await hook.handler(last);
        }
      })();
    }
    if (action === 'resume') { resolveModel(text); resolveModel = undefined; return; }
    if (fault) return JSON.stringify({ code: fault });
    if (updating && !resolveModel) return JSON.stringify({ code: 'ST_SCRIPT_PENDING' });
    return resolveModel ? JSON.stringify({ intent }) : JSON.stringify({ proposals });
  };
}

let timedOut = false;
async function run() {
  const wasm = await WebAssembly.compile(await readFile(new URL('./vendor/ejs-sandbox/quickjs-wasi/quickjs.wasm', import.meta.url)));
  let deadline = performance.now() + 1200, jobs = 0, unhandled = 0;
  const interruptHandler = () => (timedOut ||= performance.now() >= deadline);
  const limits = { wasm, memoryLimit: 32 * 1024 * 1024, interruptHandler };
  // Only compile source in the first runtime. No eval intrinsic in the runtime
  // executing the resulting bytecode, including Function constructors.
  const compiler = await QuickJS.create(limits);
  let bootstrap, program;
  try {
    bootstrap = compiler.compile(`(${install.toString()})`);
    program = compiler.compile(workerData.source);
  } finally { compiler.dispose(); }
  const vm = await QuickJS.create({ ...limits,
    intrinsics: Intrinsics.JSON | Intrinsics.PROMISE | Intrinsics.REGEXP | Intrinsics.MAP_SET,
    onUnhandledRejection: (_, __, handled) => { unhandled += handled ? -1 : 1; } });
  try {
    using init = vm.evalBytecode(bootstrap);
    using input = vm.newString(workerData.input);
    using generationType = vm.newString(workerData.generationType);
    using dispatch = vm.callFunction(init, vm.undefined, input, generationType);
    using loaded = vm.evalBytecode(program);
    const call = (name, data = '') => {
      using action = vm.newString(name), text = vm.newString(data);
      return vm.callFunction(dispatch, vm.undefined, action, text);
    };
    using done = call('start');
    const qjs = vm._getExports();
    for (;;) {
      while (qjs.qjs_is_job_pending()) {
        if (++jobs > 256) return { code: 'ST_SCRIPT_LIMIT' };
        if (qjs.qjs_execute_pending_job() < 0) return { code: 'ST_SCRIPT_RUNTIME' };
      }
      using output = call('read');
      const text = output.toString();
      if (interruptHandler()) return { code: 'ST_SCRIPT_TIMEOUT' };
      if (Buffer.byteLength(text) > 65536) return { code: 'ST_SCRIPT_LIMIT' };
      const result = JSON.parse(text);
      if (result.code) return result;
      if (unhandled || done.promiseState === 2 || loaded.promiseState === 2) return { code: 'ST_SCRIPT_RUNTIME' };
      if (!result.intent) return done.promiseState === 1 && loaded.promiseState !== 0 ? result : { code: 'ST_SCRIPT_PENDING' };
      const paused = performance.now();
      parentPort.postMessage(result);
      const [reply] = await once(parentPort, 'message');
      deadline += performance.now() - paused;
      using resumed = call('resume', reply);
    }
  } finally { vm.dispose(); }
}

try { parentPort.postMessage(await run()); }
catch { parentPort.postMessage({ code: timedOut ? 'ST_SCRIPT_TIMEOUT' : 'ST_SCRIPT_RUNTIME' }); }
