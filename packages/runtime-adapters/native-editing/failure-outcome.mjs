const reference = value => value !== null && (typeof value === 'object' || typeof value === 'function');
const ownFlag = (value, key) => reference(value) && Object.getOwnPropertyDescriptor(value, key)?.value === true;

/** Private lifetime metadata. Frozen original failures are never replaced to attach outcome flags. */
export function createNativeEditingFailureOutcome() {
  const committed = new WeakSet(), unknown = new WeakSet();
  const remember = (collection, error, flag) => {
    if (!reference(error)) return;
    collection.add(error);
    // Preserve the old mutable Error surface where legal, but metadata is authoritative.
    const descriptor = Object.getOwnPropertyDescriptor(error, flag);
    if (descriptor ? Object.hasOwn(descriptor, 'value') && descriptor.writable : Object.isExtensible(error)) {
      Object.defineProperty(error, flag, { value: true, writable: true, configurable: descriptor?.configurable ?? true,
        enumerable: descriptor?.enumerable ?? true });
    }
  };
  return Object.freeze({
    markCommitted: error => remember(committed, error, 'committed'),
    markUnknown: error => remember(unknown, error, 'unknown'),
    isCommittedFailure: error => reference(error) && (committed.has(error) || ownFlag(error, 'committed')),
    isUnknownFailure: error => reference(error) && (unknown.has(error) || ownFlag(error, 'unknown')),
  });
}
