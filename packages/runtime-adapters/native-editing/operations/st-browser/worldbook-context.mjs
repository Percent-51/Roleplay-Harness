const fail = (code, message) => Object.assign(new Error(message), { code });

/** Explicit fixed-world-info source seam; the same-child writer owns CAS/commit. */
export function createStOperationWorldbookContext({ commitAndReadBack }) {
  if (typeof commitAndReadBack !== 'function') throw new TypeError('same-child original worldbook CAS writer required');
  let active = null, receipt = null, attempted = false;
  return Object.freeze({
    async run(input, callback) {
      if (active) throw fail('ST_OPERATION_BUSY', '原世界书已有操作');
      if (typeof input?.assertCurrent !== 'function' || typeof callback !== 'function') throw new TypeError('trusted current document and original save callback required');
      input.assertCurrent(); active = input; receipt = null; attempted = false;
      try { return await callback(); } finally { active = null; }
    },
    async commit(name, native) {
      if (!active) return false;
      const input = active;
      input.assertCurrent();
      if (name !== input.target.name) throw fail('ST_OPERATION_BOOK_SCOPE', '原写入世界书不同于本笔目标');
      if (attempted) throw fail('ST_OPERATION_BOOK_REPEATED', '同笔原世界书不可二次保存');
      attempted = true;
      receipt = await commitAndReadBack({ scope: input.scope, target: input.target, expectedRevision: input.expectedRevision, native: structuredClone(native) });
      input.assertCurrent();
      return true;
    },
    readReceipt() { return receipt; },
  });
}
