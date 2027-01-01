import { promisify, isDeepStrictEqual } from 'node:util';
import { gunzip } from 'node:zlib';

// Fixed ST 1.19.0 uses bodyParser.json({ limit: '500mb' }). Apply the same
// limit to inflated JSON; native's gzip request must be forwarded unmodified.
const nativeJsonLimit = 500 * 1024 * 1024;
const inflate = promisify(gunzip);
const groupGet = '/api/chats/group/get';
const groupSave = '/api/chats/group/save';
const groupEdit = '/api/groups/edit';
const groupManagement = new Set(['/api/groups/create', '/api/groups/delete', '/api/chats/group/import', '/api/chats/group/delete',
  '/api/chats/rename', '/api/chats/delete', '/api/chats/save']);
const deny = (status, code) => ({ deny: { status, code } });
const isRow = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));

function groupSettings(value) {
  const { chat_id, date_last_chat, ...settings } = value;
  return settings;
}

/** Layer on the original managed-document gate, never replace it.
 * Owner retains known group lease identities through their drain, and isCurrent
 * validates the live lease against that document before or after any await.
 * Lease is owner-authored: { groupId, sessionId, records, allowedGroupEdit }.
 */
export function createSt119GroupProxyGuard({ findGroupLease, isCurrent, maxBodyBytes = nativeJsonLimit }) {
  const verified = new WeakSet();
  const inspectNativeProxy = async (request, url) => {
    const target = url.pathname.toLowerCase().replace(/\/$/u, '');
    if (request.method !== 'POST' || ![groupGet, groupSave, groupEdit].includes(target) && !groupManagement.has(target)) return;
    const lease = findGroupLease(request.headers['x-managed-document']);
    if (!lease) return; // original character and native management documents
    if (groupManagement.has(target)) return deny(409, 'managed-group-edit-outside-play');
    if (url.pathname !== target) return deny(409, 'managed-group-route');
    if (!isCurrent(lease)) return deny(409, 'managed-group-lease-expired');
    if (target !== groupGet && !verified.has(lease)) return deny(409, 'managed-group-read-not-verified');

    const encoding = request.headers['content-encoding'] ?? 'identity';
    if (encoding !== 'identity' && encoding !== 'gzip') return deny(415, 'managed-group-encoding');
    if (Number(request.headers['content-length']) > maxBodyBytes) return deny(413, 'managed-group-body-limit');
    let size = 0;
    const chunks = [];
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > maxBodyBytes) return deny(413, 'managed-group-body-limit');
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks, size);
    let input;
    try {
      const json = encoding === 'gzip' ? await inflate(body, { maxOutputLength: maxBodyBytes }) : body;
      input = JSON.parse(json.toString('utf8'));
    } catch (error) {
      if (error.code === 'ERR_BUFFER_TOO_LARGE') return deny(413, 'managed-group-body-limit');
      return deny(400, 'managed-group-body-invalid');
    }
    if (!isCurrent(lease)) return deny(409, 'managed-group-lease-expired');
    if (!isRow(input)) return deny(400, 'managed-group-body-invalid');
    if (target === groupEdit) {
      if (input.id !== lease.groupId || input.chat_id !== lease.sessionId) return deny(409, 'managed-group-identity');
      if (!Number.isFinite(input.date_last_chat) || !lease.allowedGroupEdit ||
          !isDeepStrictEqual(groupSettings(input), groupSettings(lease.allowedGroupEdit))) {
        return deny(409, 'managed-group-edit-outside-play');
      }
    } else if (input.id !== lease.sessionId) return deny(409, 'managed-group-identity');
    else if (target === groupSave && (input.force || !Array.isArray(input.chat) || !input.chat[0]?.chat_metadata?.integrity)) {
      return deny(409, 'managed-group-save-not-native');
    }

    const plan = { body, stillCurrent: () => isCurrent(lease) };
    if (target !== groupGet || verified.has(lease)) return plan;
    return { ...plan, observeNativeRead(result) {
      if (result.statusCode !== 200 || (result.headers['content-encoding'] ?? 'identity') !== 'identity') return;
      const responseChunks = [];
      let responseSize = 0;
      result.on('data', chunk => {
        responseSize += chunk.length;
        if (responseSize <= maxBodyBytes) responseChunks.push(chunk);
        else responseChunks.length = 0;
      });
      result.once('end', () => {
        if (!result.complete || !isCurrent(lease) || responseSize > maxBodyBytes) return;
        let records;
        try { records = JSON.parse(Buffer.concat(responseChunks, responseSize).toString('utf8')); }
        catch { return; }
        if (Array.isArray(records) && records.length && isDeepStrictEqual(records, lease.records)) verified.add(lease);
      });
    } };
  };
  return Object.assign(inspectNativeProxy, { hasVerifiedRead: lease => Boolean(lease) && verified.has(lease) && isCurrent(lease) });
}
