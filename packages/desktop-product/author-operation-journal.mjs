import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createAtomicJsonFile, hostError } from './batch1-02-host-support.mjs';
import { checkedPath } from './rph-0.2-real-host-files.mjs';

// The fingerprint binds retries to one payload without persisting another copy of private materials.
export const revisionOf = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const queues = new Map();
export function serializeAuthorWrite(key, run) {
  const task = (queues.get(key) ?? Promise.resolve()).then(run);
  const tail = task.catch(() => {});
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return task;
}

export function authorJournal(root, reconcile) {
  const nameOf = id => Buffer.from(id).toString('hex') + '.json';
  async function fileFor(id) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(id))
      throw hostError('OPERATION_ID', '请提供唯一操作编号');
    return createAtomicJsonFile({ file: await checkedPath(join(root, nameOf(id))) });
  }
  async function resolve(file, row) {
    if (row.receipt) return row.receipt;
    const receipt = await reconcile?.(row.intent);
    if (receipt) {
      await file.change(() => ({ value: { ...row, receipt } }));
      return receipt;
    }
    const { operationId, workId, expectedRevision } = row.intent;
    return { operationId, workId, expectedRevision, state: 'unknown' };
  }
  return {
    // Enumeration must never reconcile an outstanding write. Read only atomically published records.
    async *records() {
      let names;
      try { names = await readdir(await checkedPath(root)); }
      catch (error) { if (error.code === 'ENOENT') return; throw error; }
      for (const name of names) {
        if (!/^(?:[a-f0-9]{2})+\.json$/.test(name)) continue;
        const id = Buffer.from(name.slice(0, -5), 'hex').toString();
        if (name !== nameOf(id)) continue;
        const file = await fileFor(id);
        const invalid = () => hostError('OPERATION_INVALID', '操作记录不完整，请核对原操作号');
        const row = await file.read().catch(error => { throw error instanceof SyntaxError ? invalid() : error; });
        if (row?.intent?.operationId !== id) throw invalid();
        yield row;
      }
    },
    async read(operationId, match) {
      const file = await fileFor(operationId);
      return serializeAuthorWrite(join(root, operationId), async () => {
        const row = await file.read();
        if (row && match && row.binding !== revisionOf([match.method, match.input]))
          throw hostError('OPERATION_CONFLICT', '操作编号已用于其他内容');
        return row ? resolve(file, row) : { operationId, state: 'not-found' };
      });
    },
    async run(method, input, prepare) {
      const { operationId } = input, file = await fileFor(operationId);
      const binding = revisionOf([method, input]);
      return serializeAuthorWrite(join(root, operationId), async () => {
        const prior = await file.read();
        if (prior) {
          if (prior.binding !== binding) throw hostError('OPERATION_CONFLICT', '操作编号已用于其他内容');
          const result = await resolve(file, prior);
          if (result.state === 'completed') return result;
          if (result.state === 'failed') throw hostError(result.code, '操作未执行，请重新核对');
          throw Object.assign(hostError('OPERATION_UNKNOWN', '操作结果待核实'), { unknown: true });
        }
        const { target, write } = await prepare();
        const intent = { operationId, method, ...target };
        await file.change(() => ({ value: { binding, intent } }));
        let receipt;
        try {
          const bindRevision = async revision => {
            if (intent.revision === revision) return;
            intent.revision = revision;
            await file.change(() => ({ value: { binding, intent } }));
          };
          receipt = { ...await write(bindRevision), operationId, state: 'completed' };
        } catch (error) {
          if (error.beforeWrite) {
            await file.change(() => ({ value: { binding, intent, receipt: { operationId, state: 'failed', code: error.code } } }));
          } else error.unknown = true;
          throw error;
        }
        try { await file.change(() => ({ value: { binding, intent, receipt } })); }
        catch { throw Object.assign(hostError('OPERATION_UNKNOWN', '写入完成，回执待核实'), { committed: true, unknown: true }); }
        return receipt;
      });
    },
  };
}
