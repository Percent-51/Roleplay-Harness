import { readFile } from 'node:fs/promises';
import { QuickJS, JSException } from './vendor/ejs-sandbox/quickjs-wasi/index.js';
import { assertStJson } from '../st-shell-semantics.mjs';
import { createEjsReadContext } from './ejs-read-context.mjs';
import { WORLD_INFO_FIELDS_SOURCE, worldInfoJson, worldInfoLookupJson, worldInfoNumbersJson } from './worldbook/ejs-world-info.mjs';
import { ST_MACRO_SANDBOX_SOURCE } from './macros.mjs';

const engineFile = new URL('./vendor/ejs-sandbox/ejs.js', import.meta.url);
const wasmFile = new URL('./vendor/ejs-sandbox/quickjs-wasi/quickjs.wasm', import.meta.url);
const lodashFile = new URL('./vendor/ejs-sandbox/lodash.min.js', import.meta.url);
// Ordinary file URLs are consumed by the existing static source-intake graph.
// 参考/复用自：完整上游 EJS 与 quickjs-wasi；逐件许可见 NOTICE.md。
export const EJS_STATIC_RESOURCES = Object.freeze([
  engineFile, wasmFile, lodashFile,
  new URL('./vendor/ejs-sandbox/LICENSE.lodash', import.meta.url),
  new URL('./vendor/ejs-sandbox/NOTICE.md', import.meta.url),
  new URL('./vendor/ejs-sandbox/LICENSE.upstream', import.meta.url),
  new URL('./vendor/ejs-sandbox/LICENSE.plugin-reference', import.meta.url),
  new URL('./vendor/ejs-sandbox/LICENSE.quickjs-ng', import.meta.url),
  new URL('./vendor/ejs-sandbox/quickjs-wasi/LICENSE', import.meta.url),
  new URL('./vendor/ejs-sandbox/quickjs-wasi/package.json', import.meta.url),
]);

export function compileEjsTemplateGrant(value) {
  if (value === undefined) return { enabled: false };
  if (!value || Array.isArray(value) || typeof value.enabled !== 'boolean' || Object.keys(value).some(key => key !== 'enabled'))
    throw Object.assign(new Error('EJS 模板须逐卡声明 enabled 布尔值'), { code: 'ST_EJS_DECLARATION' });
  return { enabled: value.enabled };
}

let assets;
const load = () => assets ??= Promise.all([
  readFile(engineFile, 'utf8'),
  readFile(wasmFile).then(bytes => WebAssembly.compile(bytes)),
  readFile(lodashFile, 'utf8'),
]);
export const hasEjsTemplate = source => typeof source === 'string' && source.includes('<%');

// This factory is evaluated only inside QuickJS. Its closure owns the captured
// inputs and functions; the host gets a callable handle, never guest objects.
function guestRenderer(data, macroContext, display, keys, readRow, draw, readWorldInfo, readOrder, readNumbers) {
  globalThis.console ??= { log() {}, info() {}, debug() {}, warn() {}, error() {} };
  const parse = JSON.parse, stringify = JSON.stringify;
  if (draw && !display) {
    const rollPool = Object.freeze(function (count, second, phase) {
      const pre = arguments.length === 3 && second === null && phase === 'PRE';
      if (!pre && arguments.length !== 1)
        throw new Error("ST_ROLL_POOL_ARGUMENT: 仅支持 rollPool(count) 或 rollPool(count, null, 'PRE')");
      if (typeof count !== 'number' || count % 1 !== 0 || count < 1 || count > 64)
        throw new Error('ST_ROLL_POOL_ARGUMENT: 骰子数量须为 1–64 的整数');
      return parse(draw(count, pre ? 1 : 0));
    });
    Object.defineProperty(globalThis, 'MvuHelper', { value: Object.freeze({ rollPool }) });
  }
  let findEntry;
  if (readRow || readOrder) {
    const book = data.worldbooks[0], bookName = book.name, loaded = Object.create(null);
    const define = Object.defineProperty, descriptor = Object.getOwnPropertyDescriptor;
    const replace = value => define(book, 'entries', { value, enumerable: true, writable: true, configurable: true });
    let originals = readNumbers && !readRow ? book.entries.slice() : undefined;
    // Direct array access materializes the original data shape. Preserve even
    // nested edits made via world_info before that first access.
    const materialize = () => {
      const rows = parse(readRow(-1));
      for (const i in loaded) rows[i] = loaded[i];
      if (readNumbers) originals = rows.slice();
      replace(rows);
      return rows;
    };
    if (readRow) define(book, 'entries', { get: materialize, set: replace, enumerable: true, configurable: true });
    let ranked, numbers;
    const loadRow = slot => loaded[slot] ??= parse(readRow(slot));
    const localEntry = (row, omitted) => ({ ...row, ...worldInfoFields(row, omitted) });
    function byNumber(rows, indexed, uid, named, live) {
      if (!numbers) {
        numbers = parse(readNumbers());
        numbers.merged = new Set(numbers.merged);
      }
      let external;
      const source = indexed ? keys : originals;
      for (let slot = 0; slot < source.length; slot++) {
        const row = source[slot];
        if (!row || (indexed ? row[1] : row.uid ?? row.sourceId ?? row.id) !== uid) continue;
        if (!live(slot)) continue;
        if (numbers.merged.has(slot)) external ??= slot;
        else return localEntry(indexed ? loadRow(slot) : row, numbers.omitted?.[slot]);
      }
      const alias = numbers.aliases[uid];
      if (alias === null) return;
      if (alias === undefined) {
        if (!named && external !== undefined) return indexed ? loadRow(external) : source[external];
        return;
      }
      const [slot, raw] = alias;
      const row = indexed ? loadRow(slot) : rows[slot];
      // A text edit is live. A different row in this slot cannot inherit the
      // original row's roster number, even when both rows have no explicit ID.
      if (!indexed && (!row || row !== originals?.[slot] || row.sourceBook !== undefined || (row.uid ?? row.id ?? null) !== raw)) return;
      return { ...localEntry(row, numbers.omitted?.[slot]), uid };
    }
    findEntry = (owner, matches, title, named) => {
      if (readOrder && (owner !== book || named && owner.name !== bookName)) return;
      const indexed = owner === book && readRow && descriptor(book, 'entries')?.get === materialize;
      const rows = indexed ? keys : owner.entries;
      const match = indexed ? ([comment, id]) => matches(comment, id)
        : row => matches(row.comment ?? row.title ?? row.name ?? '', row.uid ?? row.sourceId ?? row.id);
      if (!readOrder) {
        const slot = rows.findIndex(match);
        if (slot >= 0) return indexed ? loadRow(slot) : rows[slot];
        return;
      }
      // A guest can edit a row in place or move it. Its book and rank belong
      // to the original object, not the current slot or a mutable sourceBook.
      const source = indexed ? keys : originals;
      if (!source) return;
      let present;
      const live = slot => indexed || rows[slot] === source[slot] || (present ??= new Set(rows)).has(source[slot]);
      if (typeof title === 'number') return byNumber(rows, indexed, title, named, live);
      ranked ??= parse(readOrder());
      const find = slots => slots.find(slot => live(slot) && match(source[slot]));
      const slot = find(ranked.local);
      if (slot !== undefined) return localEntry(indexed ? loadRow(slot) : source[slot], ranked.omitted?.[slot]);
      const fallback = named ? undefined : find(ranked.merged);
      if (fallback !== undefined) return indexed ? loadRow(fallback) : source[fallback];
    };
  }
  const definitions = Object.create(null);
  const localChanges = new Map();
  const context = createEjsReadContext(data, text => {
    if (!macroContext) return text;
    return evaluateStMacros(text, macroContext.macros, { ...macroContext,
      variables: data.variableScopes?.local ?? macroContext.variables });
  }, {
    owned: true, // JSON.parse already allocated a private copy in this VM.
    findEntry,
    onLocalWrite: !macroContext ? undefined : (key, table) => {
      if (!key) return;
      // Null on the wire is a deletion, not the value of a present key.
      // Apply the macro's coercion before reducing a guest object to text.
      const value = Object.hasOwn(table, key) ? table[key] : undefined;
      if (value === undefined) localChanges.set(key, null);
      else if (typeof value === 'object') {
        const shown = value === null || Array.isArray(value) ? localMacroValue(value) : value;
        localChanges.set(key, Number.isFinite(shown) ? shown : String(shown));
      } else localChanges.set(key, value);
    },
  });
  if (readWorldInfo) {
    const world = data.worldbooks[0].name;
    context.getWorldInfoData = async (name = world) => name === world ? parse(readWorldInfo()) : [];
  }
  const include = () => { throw new Error('ST_EJS_CONTEXT_UNSUPPORTED: include 未获文件或模板读取能力'); };
  if (display) {
    delete context.setvar;
    delete context.setLocalVar;
  } else {
    context.define = (name, value, merge = false) => {
      const path = typeof name === 'string' ? _.toPath(name) : [];
      if (!path.length || path.some(key => !key || ['__proto__', 'prototype', 'constructor'].includes(key)) ||
          path[0] in context || ['world_info', 'evalTemplate', 'include', 'print', 'locals'].includes(path[0]))
        throw new Error('ST_EJS_CONTEXT_UNSUPPORTED: define 名称无效或覆盖保留接口');
      const previous = _.get(definitions, path);
      if (merge && Array.isArray(previous) && Array.isArray(value)) value = [...previous, ...value];
      if (merge && _.isPlainObject(previous) && _.isPlainObject(value)) {
        value = _.mergeWith({}, previous, value, (_, next) => Array.isArray(next) ? next : undefined);
      }
      _.set(definitions, path, value);
      return previous;
    };
  }
  async function evaluate(text, extra = {}) {
    const locals = Object.assign(Object.create(definitions), this, extra);
    locals.getwi = context.getwi.bind(locals);
    locals.getWorldInfo = locals.getwi;
    locals.evalTemplate = evaluate.bind(locals);
    // ST-Prompt-Template async client defaults, zonde306 and contributors
    // (AGPL-3.0; see vendor/ejs-sandbox/LICENSE.plugin-reference).
    const fn = ejs.compile(text, { client: true, compileDebug: true, async: true,
      outputFunctionName: 'print', _with: true, localsName: 'locals' });
    return String(await fn.call(locals, locals, display ? undefined : value => value, include));
  }
  return async (source, options) => {
    const { extra, selection } = parse(options);
    if (macroContext && selection) macroContext.selection = selection;
    const text = await evaluate.call(context, source, extra);
    const changes = [...localChanges];
    localChanges.clear();
    return stringify({ text, macroSelection: macroContext?.selection, changes });
  };
}

export function createSandboxedEjsRenderer({ timeLimitMs = 1200, memoryLimit = 32 * 1024 * 1024 } = {}) {
  if (!Number.isSafeInteger(timeLimitMs) || timeLimitMs <= 0 || !Number.isSafeInteger(memoryLimit) || memoryLimit < 1024 * 1024)
    throw new TypeError('EJS 执行限额无效');

  function createSession(data, { macroContext, signal, preparedBook, rollPool, mainBook } = {}, display = false) {
    signal?.throwIfAborted();
    assertStJson(data);
    if (macroContext !== undefined) assertStJson(macroContext);
    let inputJson = JSON.stringify({ data, macroContext });
    let vm, invoke, cpuStarted, timedOut = false, closed = false, running = false;
    let entryId, renderIndex = 0;
    function close() {
      closed = true;
      inputJson = undefined;
      signal?.removeEventListener('abort', close);
      if (running) return; // The owning render releases outstanding handles first.
      invoke?.dispose(); invoke = undefined;
      vm?.dispose(); vm = undefined;
    }
    function check() {
      signal?.throwIfAborted();
      if (closed) throw Object.assign(new Error('模板请求已结束'), { code: 'ST_EJS_CLOSED' });
    }
    function interrupted() {
      if (cpuStarted !== undefined) {
        const cpu = process.threadCpuUsage(cpuStarted);
        if (cpu.user + cpu.system > timeLimitMs * 1000) timedOut = true;
      }
      return timedOut || closed || signal?.aborted === true;
    }
    async function start() {
      const [engine, wasm, lodash] = await load();
      check();
      vm = await QuickJS.create({ wasm, memoryLimit, interruptHandler: interrupted });
      check();
      vm.evalCode(engine, 'upstream-ejs.js').dispose();
      vm.evalCode(lodash, 'upstream-lodash.js').dispose();
      cpuStarted = process.threadCpuUsage();
      const factory = vm.evalCode(`((input, index, readRow, draw, readWorldInfo, readOrder, readNumbers) => {
        ${macroContext === undefined ? '' : ST_MACRO_SANDBOX_SOURCE}
        ${mainBook && !display ? WORLD_INFO_FIELDS_SOURCE : ''}
        ${createEjsReadContext.toString()}
        const { data, macroContext } = JSON.parse(input);
        return (${guestRenderer.toString()})(data, macroContext, ${display}, index && JSON.parse(index), readRow, draw, readWorldInfo, readOrder, readNumbers);
      })`, 'request-ejs.js');
      try {
        invoke = vm.withScope(scope => {
          const index = preparedBook ? vm.newString(preparedBook.index) : vm.undefined;
          const read = preparedBook ? vm.newFunction('readRow', id => {
            if (!id?.isNumber) throw 'ST_EJS_CONTEXT_UNSUPPORTED: 无效条目';
            return vm.newString(preparedBook.read(id.toNumber()));
          }) : vm.undefined;
          const draw = rollPool && !display ? vm.newFunction('draw', (n, phase) => {
            const count = n?.isNumber && n.toNumber();
            if (!Number.isInteger(count) || count < 1 || count > 64 || !phase?.isNumber || ![0, 1].includes(phase.toNumber()))
              throw 'ST_ROLL_POOL_ARGUMENT: 无效的骰池请求';
            const dice = rollPool.draw(count, phase.toNumber() ? 'PRE' : 'default', entryId, renderIndex);
            return vm.newString(JSON.stringify(dice));
          }) : vm.undefined;
          // No guest arguments cross this boundary. For a mutable overlay the
          // existing input JSON, not the live overlay or a guest edit, is authoritative.
          const input = inputJson;
          const snapshotRows = () => mainBook.rows ??= JSON.parse(input).data.worldbooks[0].entries;
          const info = mainBook && !display ? vm.newFunction('readWorldInfo', () =>
            vm.newString(worldInfoJson(mainBook, data.worldbooks[0].name, snapshotRows))) : vm.undefined;
          const order = mainBook && !display ? vm.newFunction('readOrder', () =>
            vm.newString(worldInfoLookupJson(mainBook, snapshotRows))) : vm.undefined;
          const numbers = mainBook && !display ? vm.newFunction('readNumbers', () =>
            vm.newString(worldInfoNumbersJson(mainBook, snapshotRows))) : vm.undefined;
          return scope.escape(vm.callFunction(factory, vm.undefined, vm.newString(input), index, read, draw, info, order, numbers));
        });
        inputJson = undefined;
      } finally { factory.dispose(); }
    }
    async function render(source, { extra = {}, selection } = {}) {
      check();
      if (running) throw new Error('同一模板请求须按顺序执行');
      running = true;
      let template, options, promise;
      try {
        if (typeof source !== 'string') throw new TypeError('EJS 原文无效');
        assertStJson(extra);
        if (selection !== undefined) assertStJson(selection);
        if (!hasEjsTemplate(source)) return { ok: true, text: source, original: source };
        if (!vm) await start();
        else cpuStarted = process.threadCpuUsage();
        check();
        entryId = extra.world_info?.uid ?? null;
        renderIndex++;
        template = vm.newString(source);
        options = vm.newString(JSON.stringify({ extra, selection }));
        vm.withScope(scope => {
          promise = scope.escape(vm.callFunction(invoke, vm.undefined, template, options));
          vm.executePendingJobs(); // release owned callback results after the guest takes its copies
        });
        if (promise.promiseState === 0)
          throw new Error('ST_EJS_CONTEXT_UNSUPPORTED: 模板 Promise 未完成；沙箱没有外部异步任务接头');
        const settled = await vm.resolvePromise(promise);
        if (settled.error) throw new JSException(settled.error);
        const result = JSON.parse(settled.value.consume(value => value.toString()));
        check();
        if (timedOut) throw new Error('interrupted');
        return { ok: true, text: result.text, original: source,
          ...(macroContext && { macroSelection: result.macroSelection }),
          ...(result.changes.length && { localChanges: result.changes }) };
      } catch (cause) {
        closed = true;
        if (cause instanceof JSException) cause.handle.dispose();
        signal?.throwIfAborted();
        const code = cause.message.match(/ST_EJS_CONTEXT_UNSUPPORTED|ST_ROLL_POOL_(?:ARGUMENT|LIMIT)/)?.[0];
        const error = { code: timedOut ? 'ST_EJS_TIMEOUT' : code ?? (cause.name === 'SyntaxError' ? 'ST_EJS_SYNTAX' : 'ST_EJS_RUNTIME'),
          message: cause.message, name: cause.name };
        return { ok: false, original: source, text: `${source}\n\n[EJS 错误 ${error.code}: ${error.message}]`, error };
      } finally {
        cpuStarted = undefined;
        promise?.dispose(); options?.dispose(); template?.dispose();
        running = false;
        if (closed) close();
      }
    }
    signal?.addEventListener('abort', close, { once: true });
    return Object.freeze({ render, close });
  }
  return Object.freeze({
    prepareBook(rows) {
      assertStJson(rows);
      const index = JSON.stringify(rows.map(row => {
        const comment = row.comment ?? row.title ?? row.name ?? '', id = row.uid ?? row.sourceId ?? row.id;
        return id === undefined ? [comment] : [comment, id];
      }));
      return Object.freeze({ index, read(i) {
        if (i === -1) return JSON.stringify(rows);
        if (!Number.isSafeInteger(i) || i < 0 || i >= rows.length) throw 'ST_EJS_CONTEXT_UNSUPPORTED: 无效条目';
        return JSON.stringify(rows[i]);
      } });
    },
    createPromptSession(data = {}, options) { return createSession(data, options); },
    async render(source, data = {}, { destination = 'prompt', macroContext, signal } = {}) {
      if (typeof source !== 'string' || !['prompt', 'display'].includes(destination)) throw new TypeError('EJS 原文或用途无效');
      if (!hasEjsTemplate(source)) return { ok: true, text: source, original: source };
      const session = createSession(data, { macroContext, signal }, destination === 'display');
      try {
        const { localChanges, ...result } = await session.render(source);
        return result;
      } finally { session.close(); }
    },
  });
}
