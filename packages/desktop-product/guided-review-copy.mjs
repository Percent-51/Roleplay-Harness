import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { hasCardConnectionValue } from '../compatibility/clean-room-card-mapper.mjs';
import { normalizeTargetScope } from '../dsh-harness/workshop-scope.mjs';
import { createAtomicJsonFile, fields, hostError } from './batch1-02-host-support.mjs';
import { checkedPath } from './rph-0.2-real-host-files.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const invalid = () => hostError('AGENT_REVIEW_STORAGE', '无法核实上一份未批准内容，请保留当前稿并核对原项目。');

function contents(value) {
  const { revision, summary, changes } = value;
  if (!Number.isSafeInteger(revision) || revision < 0 || typeof summary !== 'string' ||
      !Array.isArray(changes) || !changes.length || hasCardConnectionValue(changes)) throw invalid();
  for (const change of changes) {
    fields(change, ['id', 'value', 'delete', 'comment'], 'AGENT_REVIEW_STORAGE');
    if (typeof change.id !== 'string' || !change.id || Object.hasOwn(change, 'value') === (change.delete === true) ||
        change.comment !== undefined && typeof change.comment !== 'string') throw invalid();
  }
  return { revision, summary, changes, status: 'unapproved' };
}

// Only the owning guided port supplies the identity and current working-copy revision.
// The separate file is not an approval journal: it can never issue a write or a ticket.
export function createGuidedReviewCopies({ root, workspaceId }) {
  async function storage({ kind, runtimeId, workId }) {
    if (kind !== 'workshop' || runtimeId !== 'sillytavern' || typeof workId !== 'string' || !uuid.test(workId)) throw invalid();
    const path = await checkedPath(join(root, 'guided-cards', workId, 'review-copy.json'));
    const file = createAtomicJsonFile({ file: path });
    const identity = { schema:'guided-review@1', workspaceId, runtimeId, workId };
    const check = row => {
      if (row !== undefined && !isDeepStrictEqual(row?.identity, identity)) throw invalid();
      return row;
    };
    return { identity, read: async () => check(await file.read()), change: fn => file.change(row => fn(check(row))) };
  }
  return {
    async save(scope, targetScope, { revision, proposal }, historyLength, { preserveCurrent = false } = {}) {
      if (!Number.isSafeInteger(historyLength) || historyLength < 1) throw invalid();
      const file = await storage(scope);
      const payload = contents({ revision, summary:proposal.summary, changes:proposal.changes });
      const copyId = randomUUID();
      return file.change(previous => {
        if (preserveCurrent && previous && !previous.retired && previous.historyLength === historyLength &&
            previous.payload?.revision === revision) return { value:previous, result:null };
        return { value: { identity:file.identity, copyId, targetScope, historyLength, payload }, result:copyId };
      });
    },
    async read(scope, revision, historyLength, targetScope) {
      const row = await (await storage(scope)).read();
      if (row === undefined || row.retired === true) return null;
      if (typeof row.copyId !== 'string' || !uuid.test(row.copyId) || !row.payload || !row.targetScope) throw invalid();
      const original = normalizeTargetScope(row.targetScope);
      if (row.payload.revision !== revision || row.historyLength !== historyLength ||
          targetScope?.mode === 'section' && !isDeepStrictEqual(original, targetScope)) return null;
      return { copyId:row.copyId, copy:contents(row.payload) };
    },
    async retire(scope, copyId) {
      const file = await storage(scope);
      await file.change(row => {
        if (!row || row.copyId !== copyId) throw invalid();
        return { value:{ identity:file.identity, retired:true } };
      });
    },
  };
}
