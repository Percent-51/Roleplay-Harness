import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { resolve, join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const fail = (code, message, details = {}) => Object.assign(new Error(message), { code, ...details });
const script = fileURLToPath(new URL('./windows-credential-manager.ps1', import.meta.url));

/** Windows Credential Manager chooses its own location; no application Key file. */
export function createWindowsCredentialStore({ executable, platform = process.platform } = {}) {
  if (platform !== 'win32') throw fail('MODEL_SYSTEM_CREDENTIAL_UNAVAILABLE', '记住这台机器需要 Windows 系统凭据。');
  if (executable === undefined) {
    const root = process.env.SystemRoot || process.env.windir;
    if (!root || !isAbsolute(root)) throw fail('MODEL_SYSTEM_CREDENTIAL_UNAVAILABLE', '无法定位 Windows 系统目录。');
    executable = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  }
  const invoke = (operation, target, value) => new Promise((accept, reject) => {
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      // Windows PowerShell can write its module cache relative to cwd when the
      // local profile is unavailable. Installed and portable hosts own TEMP.
      { cwd: tmpdir(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.setEncoding('utf8'); child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.resume(); // OS error text can contain secrets; only the structured Win32 code crosses this boundary.
    child.once('error', error => reject(fail('MODEL_SYSTEM_CREDENTIAL_FAILED', '系统凭据操作未完成。', { operation, systemCode: error.code })));
    child.stdin.on('error', () => {}); // close handles failed native execution, without exposing the submitted data.
    child.once('close', status => {
      let result;
      try { result = JSON.parse(output); } catch { output = ''; reject(fail('MODEL_SYSTEM_CREDENTIAL_FAILED', '系统凭据回执无效。', { operation })); return; }
      output = '';
      if (status !== 0 || result.ok !== true) reject(fail('MODEL_SYSTEM_CREDENTIAL_FAILED', '系统凭据操作未完成。', { operation, win32Code: result.win32Code }));
      else accept(result.value);
    });
    child.stdin.end(JSON.stringify({ operation, target, ...(value === undefined ? {} : { value }) }));
  });
  return Object.freeze({ read: target => invoke('read', target), write: (target, value) => invoke('write', target, value), delete: target => invoke('delete', target) });
}

/** Secret values stay in this closure; consumers receive only metadata or authorized headers. */
export function createWindowsCredentialReference({ dataRoot, store = createWindowsCredentialStore(), catalogScope }) {
  const namespace = 'RoleplayHarness/local/' + Buffer.from(resolve(dataRoot).toLowerCase()).toString('base64url') + '/'
    + (catalogScope === undefined ? '' : 'catalog/' + catalogScope + '/');
  const target = reference => namespace + Buffer.from(reference).toString('base64url');
  const values = new Map(), generations = new Map(); let closed = false, queue = Promise.resolve();
  const check = () => { if (closed) throw fail('MODEL_CREDENTIALS_DISPOSED', '本次运行的凭据已清除'); };
  const serialized = operation => {
    const task = queue.then(() => { check(); return operation(); });
    queue = task.then(() => undefined, () => undefined); return task;
  };
  const load = async reference => {
    check();
    if (!values.has(reference)) {
      const value = await store.read(target(reference)); check();
      if (!values.has(reference)) values.set(reference, { value, retention: value ? 'machine' : 'process' });
    }
    return values.get(reference);
  };
  return Object.freeze({ retention: 'process',
    describe: reference => serialized(async () => { const row = await load(reference); return { configured: Boolean(row.value), credentialRetention: row.retention }; }),
    // Node-only plugin consumers resolve through the same serialized credential owner.
    get: reference => serialized(async () => (await load(reference)).value),
    set(reference, value, retention = 'process') {
      if (typeof reference !== 'string' || !reference.trim()) throw new TypeError('凭据引用名不可为空。');
      if (typeof value !== 'string' || !/^[\x21-\x7e]+$/.test(value) || value.length < 3)
        throw new TypeError('请输入有效的 API Key。');
      if (!['process', 'machine'].includes(retention)) throw new TypeError('密钥保留方式无效。');
      const generation = generations.get(reference) ?? 0;
      return serialized(async () => {
        if ((generations.get(reference) ?? 0) !== generation) throw fail('MODEL_CREDENTIAL_RETIRED', '密钥提交已被清除操作取消。');
        if (retention === 'machine') await store.write(target(reference), value);
        else await store.delete(target(reference));
        if ((generations.get(reference) ?? 0) !== generation) throw fail('MODEL_CREDENTIAL_RETIRED', '密钥提交已被清除操作取消。');
        check(); values.set(reference, { value, retention });
      });
    },
    clear(reference) {
      check(); generations.set(reference, (generations.get(reference) ?? 0) + 1);
      values.set(reference, { value: null, retention: 'process' });
      return serialized(async () => { await store.delete(target(reference)); check(); values.set(reference, { value: null, retention: 'process' }); });
    },
    dispose() { closed = true; values.clear(); },
    withAuthorizedRequest({ reference, init }, send) {
      return serialized(async () => {
        const row = await load(reference); check();
        if (!row.value) throw fail('MODEL_NOT_CONFIGURED', '请填写密钥');
        const headers = new Headers(init.headers); headers.set('authorization', `Bearer ${row.value}`);
        // Do not hold the credential queue until the network request ends.
        return { response: send({ ...init, headers }) };
      }).then(({ response }) => response);
    },
  });
}
