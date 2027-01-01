import { mkdir, readFile, open, rename, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { pathAt } from '../../archive-transfer/bundle.mjs';

const invalid = () => Object.assign(new Error('本机凭据文件损坏'), { code: 'ANDROID_CREDENTIAL_STORAGE' });
async function readCredentials(file) {
  let bytes;
  try { bytes = await readFile(file); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
  if (!isUtf8(bytes)) throw invalid();
  let value;
  try { value = JSON.parse(bytes); }
  catch (error) { if (error instanceof SyntaxError) throw invalid(); throw error; }
  if (!value || Array.isArray(value) || typeof value !== 'object'
    || Object.values(value).some(secret => typeof secret !== 'string')) throw invalid();
  return value;
}

// Called only by the native safe-start action, under the offline data-root lock.
export async function quarantineDamagedCredentials(root) {
  const file = pathAt(root, 'credentials/local.json');
  try { await readCredentials(file); return; }
  catch (error) { if (error.code !== 'ANDROID_CREDENTIAL_STORAGE') throw error; }
  const name = 'credentials/damaged-' + randomUUID() + '.json';
  await rename(file, pathAt(root, name));
  return name;
}

/** 应用 UID 私有存储；引用与 process/machine 语义由原凭据 owner 管理。 */
export function createLocalCredentialStore({ dataRoot }) {
  const directory = join(dataRoot, 'credentials'), file = join(directory, 'local.json');
  let queue = Promise.resolve();
  const serialized = operation => {
    const task = queue.then(operation);
    queue = task.then(() => undefined, () => undefined);
    return task;
  };
  const read = () => readCredentials(file);
  async function write(value) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700);
    const temporary = join(directory, 'local-' + randomUUID() + '.tmp');
    const handle = await open(temporary, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(value) + '\n', 'utf8'); await handle.sync(); }
    finally { await handle.close(); }
    await rename(temporary, file);
    await chmod(file, 0o600);
  }
  return Object.freeze({
    assertReadable: () => serialized(async () => { await read(); }),
    read: target => serialized(async () => (await read())[target] ?? null),
    write: (target, secret) => serialized(async () => {
      const value = await read(); value[target] = secret; await write(value);
    }),
    delete: target => serialized(async () => {
      const value = await read();
      if (Object.hasOwn(value, target)) { delete value[target]; await write(value); }
    }),
  });
}
