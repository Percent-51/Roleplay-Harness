// Host-owned renderer ancestry only. No native receipt/ref or dispatch authority.
const owners = new WeakMap(), handles = new WeakMap(), nodes = new WeakMap(), arrays = new WeakMap(), attempts = new WeakMap();
const EMPTY = Object.freeze([]);
const object = value => value !== null && (typeof value === 'object' || typeof value === 'function');
const own = (value, key) => object(value) ? Object.getOwnPropertyDescriptor(value, key) : null;
function data(value, key) { const d = own(value, key); return d && 'value' in d ? d.value : undefined; }
function readText(node, info) {
    let value = data(node, info.field);
    if (info.block !== null) {
        if (!Array.isArray(value) || data(value, String(info.block)) !== info.textObject) return undefined;
        value = data(info.textObject, 'text');
    }
    return value;
}
function valid(node) {
    const info = nodes.get(node);
    if (!info) return null;
    if (data(info.row, 'mes') !== info.rawText) { nodes.delete(node); return null; }
    if (readText(node, info) !== info.value) { nodes.delete(node); return null; }
    return info;
}
function copy(target, info, field, value, block = null, textObject = null, start = info.start) {
    nodes.set(target, { ...info, field, value, block, textObject, start });
    return target;
}
export function createStBaselineLineageOwner({ readCurrent, onPrepared } = {}) {
    if (typeof readCurrent !== 'function' || typeof onPrepared !== 'function') throw new TypeError('ST_LINEAGE_OWNER_CALLBACKS_REQUIRED');
    const owner = Object.freeze({ contract: 'st-baseline-lineage-owner@1' });
    owners.set(owner, { readCurrent, onPrepared });
    return owner;
}
export function stLineageIsOwner(owner) { return owners.has(owner); }
export function stLineageBegin(owner, input) {
    if (!owners.has(owner) || input.dryRun) return null;
    const callbacks = owners.get(owner), current = callbacks.readCurrent(input);
    if (!current || !object(current.operation) || !object(current.document) || !object(current.request)
        || current.chat !== input.chat || current.signal !== input.signal || typeof current.assertCurrent !== 'function'
        || current.assertCurrent() !== true || current.signal?.aborted) return null;
    const handle = Object.freeze({}), roots = new WeakMap();
    for (const row of input.chat) {
        const raw = data(row, 'mes');
        if (object(row) && typeof raw === 'string' && raw.length) roots.set(row, raw);
    }
    handles.set(handle, { callbacks, input, current: { ...current }, roots });
    return handle;
}
export function stLineageRoot(handle, target, row) {
    const state = handles.get(handle), raw = state?.roots.get(row);
    // Only the explicit original Generate map can root. Never search IDs/text.
    if (raw !== undefined && data(row, 'mes') === raw && data(target, 'mes') === raw)
        nodes.set(target, { handle, row, rawText: raw, field: 'mes', value: raw, start: 0, block: null, textObject: null });
    return target;
}
export function stLineageInherit(target, source, targetField = 'content', sourceField = 'content') {
    const info = valid(source);
    if (!info || info.field !== sourceField) return target;
    const value = data(target, targetField);
    if (info.block === null) {
        if (typeof value === 'string' && value === info.value) copy(target, info, targetField, value);
    } else if (Array.isArray(value) && data(value, String(info.block)) === info.textObject)
        copy(target, info, targetField, info.value, info.block, info.textObject);
    return target;
}
export function stLineageFormat(target, source, prefix) {
    const info = valid(source), value = data(target, 'content');
    if (!info || info.field !== 'mes' || typeof prefix !== 'string' || typeof value !== 'string') return target;
    if (value === prefix + info.value) copy(target, info, 'content', value, null, null, info.start + prefix.length);
    return target;
}
export function stLineageToTextArray(node, originalText) {
    const info = nodes.get(node), content = data(node, 'content');
    if (info?.field === 'content' && info.block === null && info.value === originalText
        && Array.isArray(content) && data(content, 'length') === 1 && data(data(content, '0'), 'type') === 'text' && data(data(content, '0'), 'text') === originalText)
        copy(node, info, 'content', originalText, 0, data(content, '0'));
    return node;
}
export function stLineageAssociate(array, context) {
    const handle = handles.has(context) ? context : arrays.get(context);
    if (Array.isArray(array) && handle) arrays.set(array, handle);
    return array;
}
export function stLineageAttempt(messages, signal) {
    const handle = arrays.get(messages);
    if (!handle) return null;
    const attempt = Object.freeze({});
    attempts.set(attempt, { handle, signal, used: false });
    return attempt;
}
function currentHandle(state, signal) {
    if (state.current.signal?.aborted || signal?.aborted) return false;
    const now = state.callbacks.readCurrent(state.input);
    return now && now.operation === state.current.operation && now.document === state.current.document
        && now.request === state.current.request && now.chat === state.current.chat && now.signal === state.current.signal
        && now.assertCurrent() === true;
}
// Inspect descriptors, never evaluate serialization accessors during observation.
function hasSerializationHook(node) {
    for (let current = node; object(current); current = Object.getPrototypeOf(current)) {
        if (own(current, 'toJSON')) return true;
    }
    return false;
}
function safeMessage(node) {
    try {
        const proto = Object.getPrototypeOf(node);
        return (proto === Object.prototype || proto === null) && !hasSerializationHook(node);
    } catch { return false; }
}
function captureShape(value) {
    const entries = [], seen = new WeakSet();
    function visit(node) {
        if (!object(node) || seen.has(node)) return;
        seen.add(node);
        if (hasSerializationHook(node)) throw new Error('ST_LINEAGE_UNOBSERVABLE_SERIALIZATION');
        const prototype = Object.getPrototypeOf(node), keys = Reflect.ownKeys(node), values = [], descriptors = [];
        for (const key of keys) {
            const descriptor = own(node, key);
            if (!descriptor || !('value' in descriptor)) throw new Error('ST_LINEAGE_UNOBSERVABLE_SHAPE');
            values.push(descriptor.value); descriptors.push(descriptor); visit(descriptor.value);
        }
        entries.push({ node, prototype, keys, values, descriptors });
    }
    try { visit(value); return entries; } catch { return null; }
}
function sameShape(entries) {
    if (entries === null) return false;
    try {
        return entries.every(({ node, prototype, keys, values, descriptors }) => {
            if (Object.getPrototypeOf(node) !== prototype || hasSerializationHook(node)) return false;
            const now = Reflect.ownKeys(node);
            return now.length === keys.length && now.every((key, i) => {
                if (key !== keys[i]) return false;
                const descriptor = own(node, key), original = descriptors[i];
                return descriptor && 'value' in descriptor && Object.is(descriptor.value, values[i])
                    && descriptor.enumerable === original.enumerable && descriptor.configurable === original.configurable
                    && descriptor.writable === original.writable;
            });
        });
    } catch { return false; }
}
export function stLineageSerialize(generateData, attempt) {
    const action = attempts.get(attempt);
    if (!action) return JSON.stringify(generateData);
    if (action.used) throw new Error('ST_LINEAGE_ATTEMPT_ALREADY_SERIALIZED');
    action.used = true;
    const state = handles.get(action.handle), messageArray = data(generateData, 'messages');
    const arrayHandle = arrays.get(messageArray);
    const shape = captureShape(generateData);
    let status = 'pending', spans = EMPTY, encodedBody = null, asyncCallbackError = null;
    const publication = Object.freeze({ attempt,
        get status() { return status; }, get spans() { return spans; }, get encodedBody() { return encodedBody; }, get asyncCallbackError() { return asyncCallbackError; } });
    const snapshots = [];
    if (Array.isArray(messageArray) && arrayHandle === action.handle) {
        for (let index = 0; index < data(messageArray, 'length'); index++) {
            const node = data(messageArray, String(index)), info = valid(node);
            snapshots.push(info && info.handle === action.handle && safeMessage(node)
                ? { node, info: { ...info }, role: data(node, 'role'), name: data(node, 'name') } : null);
        }
    }
    try {
        const callbackResult = state.callbacks.onPrepared(publication, generateData);
        if (callbackResult && typeof callbackResult.then === 'function') {
            // Refuse synchronously, but own the rejected return and preserve its original Error privately.
            Promise.resolve(callbackResult).catch(error => { asyncCallbackError = error; });
            throw new TypeError('ST_LINEAGE_PREPARED_CALLBACK_MUST_BE_SYNC');
        }
        // This is the original request's sole actual serialization.
        encodedBody = JSON.stringify(generateData);
        let encoded = null;
        // Successful stringify may return undefined. Observation cannot turn that original send into failure.
        if (typeof encodedBody === 'string') {
            try { encoded = JSON.parse(encodedBody); } catch { /* Unknown observation, original body is unchanged. */ }
        }
        const eligible = sameShape(shape) && currentHandle(state, action.signal) && data(generateData, 'messages') === messageArray
            && arrays.get(messageArray) === action.handle;
        if (eligible && encoded && Array.isArray(encoded.messages)) {
            const resolved = [];
            snapshots.forEach((snapshot, index) => {
                if (!snapshot || data(messageArray, String(index)) !== snapshot.node) return;
                const { node, info } = snapshot, live = valid(node), result = encoded.messages[index];
                if (!live || readText(node, info) !== info.value || data(node, 'role') !== snapshot.role || data(node, 'name') !== snapshot.name) return;
                const content = result?.content, text = info.block === null ? content : content?.[info.block]?.text;
                if (text !== info.value || text.slice(info.start, info.start + info.rawText.length) !== info.rawText) return;
                const path = info.block === null ? ['messages', index, 'content'] : ['messages', index, 'content', info.block, 'text'];
                resolved.push(Object.freeze({ row: info.row, rawText: info.rawText, messageIndex: index,
                    path: Object.freeze(path), start: info.start, end: info.start + info.rawText.length }));
            });
            spans = Object.freeze(resolved);
        }
        status = 'finalized';
        return encodedBody;
    } catch (error) { status = 'failed'; throw error; }
}
