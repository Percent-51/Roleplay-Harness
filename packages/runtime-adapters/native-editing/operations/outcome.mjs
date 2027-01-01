const weakKey = value => value !== null && ['object', 'function'].includes(typeof value);

/** Node/browser private metadata: immutable Error identity is never changed. */
export function createNativeOperationOutcome() {
  const committed = new WeakSet(), applied = new WeakSet(), unknown = new WeakSet();
  const operations = new Map();
  const flag = (set, error) => weakKey(error) && set.has(error);
  const mark = (set, error) => { if (weakKey(error)) set.add(error); return error; };
  return Object.freeze({
    markCommitted: error => mark(committed, error), markApplied: error => mark(applied, error),
    markUnknown: error => mark(unknown, error),
    isCommittedFailure: error => flag(committed, error), isAppliedFailure: error => flag(applied, error),
    isUnknownFailure: error => flag(unknown, error),
    recordOperationFailure(operationId,error,facts) {
      if(typeof operationId!=='string'||!operationId)throw new TypeError('original operationId required');
      const value=Object.freeze({applied:facts?.applied===true,committed:facts?.committed===true,unknown:facts?.unknown===true});
      operations.set(operationId,{error,value});
      if(value.applied)mark(applied,error);if(value.committed)mark(committed,error);if(value.unknown)mark(unknown,error);
      return error;
    },
    readOperationFailure(operationId,error) {const record=operations.get(operationId);return record&&Object.is(record.error,error)?record.value:null;},
    inherit(error, source) {
      if (source?.isCommittedFailure?.(error) === true) mark(committed, error);
      if (source?.isAppliedFailure?.(error) === true) mark(applied, error);
      if (source?.isUnknownFailure?.(error) === true) mark(unknown, error);
      return error;
    },
  });
}
