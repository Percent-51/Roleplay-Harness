// Owner-private per-generation provenance. No source text, settings or permissions are captured.
const provenance = new WeakMap();
const arrayOwners = new WeakMap();
const contexts = new WeakMap();
const isObject = value => value !== null && (typeof value === 'object' || typeof value === 'function');
const scalar = value => typeof value === 'string' || typeof value === 'number' ? value : null;

export function createStNativePackingEvidence({ binding, resolveSource, onRecord } = {}) {
    if (!binding || typeof binding !== 'object') throw new TypeError('ST_PACKING_BINDING_REQUIRED');
    const state = { binding: structuredClone(binding), active: true, sources: [], events: [], errors: [], status: 'collecting', budget: null, next: 0 };
    const context = Object.freeze({
        read() {
            return structuredClone({ contract: 'st-native-packing-evidence@1', binding: state.binding,
                stage: 'native-packing', status: state.status, sourceInstalled: false,
                finalTransportMapping: 'unknown', summarySourceMapping: 'unknown',
                budget: state.budget, sources: state.sources, events: state.events });
        },
        readErrors: () => [...state.errors],
        retire() { state.active = false; state.status = 'retired'; },
    });
    contexts.set(context, { state, resolveSource, onRecord });
    return context;
}

function safely(context, action) {
    const owner = contexts.get(context);
    if (!owner || !owner.state.active) return;
    try { return action(owner); } catch (error) { owner.state.errors.push(error); }
}
function emit(owner, event) {
    owner.state.events.push(event);
    if (typeof owner.onRecord === 'function') {
        try {
            const result = owner.onRecord(structuredClone(event));
            if (isObject(result) && typeof result.then === 'function') Promise.resolve(result).catch(error => owner.state.errors.push(error));
        } catch (error) { owner.state.errors.push(error); }
    }
}
function sourceOf(context, object) {
    const entry = isObject(object) && provenance.get(object);
    return entry?.context === context ? entry.source : null;
}
function describe(source) {
    return source ? { candidateId: source.candidateId, sourceId: source.sourceId, sourceStatus: source.sourceStatus,
        swipeId: source.swipeId, recordRef: source.recordRef } :
        { candidateId: null, sourceId: null, sourceStatus: 'injected-or-untracked', swipeId: null, recordRef: null };
}
export function stPackingAssociateArray(array, context) {
    safely(context, () => { if (isObject(array)) arrayOwners.set(array, context); });
    return array;
}
export function stPackingContext(array) { return isObject(array) ? arrayOwners.get(array) : undefined; }
export function stPackingBindRow(context, object, row, conversionIndex) {
    safely(context, owner => {
        if (!isObject(object)) return;
        let supplied;
        if (typeof owner.resolveSource === 'function') supplied = owner.resolveSource(row);
        if (isObject(supplied) && typeof supplied.then === 'function') {
            // Conversion is synchronous: a pending resolution is not source evidence.
            Promise.resolve(supplied).catch(error => owner.state.errors.push(error));
            supplied = undefined;
        }
        const sourceId = scalar(supplied?.sourceId ?? row?.extra?.world_runtime_message_id);
        const source = { candidateId: ++owner.state.next, sourceId,
            sourceStatus: sourceId === null ? 'unknown' : 'identified',
            swipeId: scalar(supplied?.swipeId ?? row?.swipe_id), recordRef: scalar(supplied?.recordRef), conversionIndex };
        owner.state.sources.push(source);
        provenance.set(object, { context, source });
    });
}
export function stPackingInherit(target, original) {
    if (!isObject(target) || !isObject(original)) return target;
    const entry = provenance.get(original);
    if (entry) safely(entry.context, () => provenance.set(target, entry));
    return target;
}
export function stPackingMark(context, reason, object, details = {}) {
    safely(context, owner => emit(owner, { reason, ...describe(sourceOf(context, object)), ...structuredClone(details) }));
}
export function stPackingOmitTail(context, pool, index, gate, currentMessage) {
    safely(context, owner => {
        for (let tail = index; tail < pool.length; tail++) {
            emit(owner, { reason: 'budget-omitted', ...describe(sourceOf(context, pool[tail])), gate,
                evaluated: tail === index, tokens: tail === index ? currentMessage?.tokens ?? null : null });
        }
    });
}
export function stPackingRetain(context, original, nativeMessages, borrowedReasoningSource = null) {
    safely(context, owner => emit(owner, { reason: 'retained', ...describe(sourceOf(context, original)),
        nativeMessages: nativeMessages.map(message => ({ identifier: scalar(message.identifier), tokens: message.tokens })),
        borrowedReasoningSource: borrowedReasoningSource ? describe(sourceOf(context, borrowedReasoningSource)) : null }));
}
export function stPackingBudget(context, contextTokens, responseTokens, availableTokens) {
    safely(context, owner => { owner.state.budget = { contextTokens, responseTokens, availableTokens }; });
}
export function stPackingComplete(context, error = null) {
    safely(context, owner => { owner.state.status = error === null ? 'native-complete' : 'partial';
        if (error !== null) owner.state.errors.push(error); });
}


