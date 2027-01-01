import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

/** Control metadata only. Never store messages, models, cookies or a second chat. */
export function createPlayJournal({ controlRoot }) {
  if (!controlRoot) throw new TypeError('Explicit owned controlRoot required');
  const root = resolve(controlRoot);
  const bindingFile = join(root, 'unified-play-binding.json');
  const requestsFile = join(root, 'unified-play-requests.json');
  const requestKey = (binding, requestId) => JSON.stringify([binding.workId, binding.sessionId, requestId]);
  async function read(path) {
    try { return JSON.parse(await readFile(path, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function write(path, value) {
    await mkdir(root, { recursive: true });
    const previous = await read(path);
    // Retain every overwritten metadata version for recovery, including null.
    if (previous !== null) await writeFile(`${path}.before-${randomUUID()}`, JSON.stringify(previous), { flag: 'wx' });
    const temp = `${path}.pending-${randomUUID()}`;
    await writeFile(temp, JSON.stringify(value), { flag: 'wx' });
    await rename(temp, path);
  }
  return { readBinding: () => read(bindingFile), writeBinding: value => write(bindingFile, value),
    readRequest: async (binding, id) => (await read(requestsFile))?.[requestKey(binding, id)] ?? null,
    async writeRequest(binding, id, value) {
      const requests = await read(requestsFile) ?? {};
      requests[requestKey(binding, id)] = value;
      await write(requestsFile, requests);
    } };
}
