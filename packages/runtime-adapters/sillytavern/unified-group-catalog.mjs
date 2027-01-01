import path from 'node:path';
import { lstat, readFile } from 'node:fs/promises';

const prefix = 'st-group:';
const fail = (code, message) => Object.assign(new Error(message), { code, retryable: false });
const fileId = value => typeof value === 'string' && value.length > 0 && value !== '.' && value !== '..' && !/[\\/\x00-\x1f<>:"|?*]/u.test(value);
const row = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Read-only group catalog for the dedicated, managed ST default-user profile.
 * The caller still owns the document lease and original open/confirm path. */
export function createSt119GroupCatalog({ api, dataRoot }) {
  const directory = path.resolve(dataRoot, 'default-user', 'group chats');
  async function groups() {
    const values = await api.post('/api/groups/all', {});
    if (!Array.isArray(values) || values.some(g => !row(g) || !fileId(g.id) || typeof g.name !== 'string' ||
      !Array.isArray(g.chats) || g.chats.some(id => !fileId(id))) || new Set(values.map(g => g.id)).size !== values.length) {
      throw fail('ST_NATIVE_SHAPE', 'ST native group list or session membership is invalid');
    }
    return values;
  }
  async function getGroup(workId) {
    const groupId = typeof workId === 'string' && workId.startsWith(prefix) ? workId.slice(prefix.length) : null;
    if (!fileId(groupId)) throw fail('ST_INVALID_ID', 'Expected a native ST group workId');
    const all = await groups();
    const group = all.find(g => g.id === groupId);
    if (!group) throw fail('ST_WORK_NOT_FOUND', 'ST target group does not exist');
    return { group, all };
  }
  async function sessionFile(sessionId) {
    const file = path.join(directory, `${sessionId}.jsonl`);
    try {
      const info = await lstat(file);
      return info.isFile() ? { file, updatedAt: info.mtime.toISOString() } : null;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }
  async function readGroupSession({ workId, sessionId }) {
    if (!fileId(sessionId)) throw fail('ST_INVALID_ID', 'Invalid ST group sessionId');
    const { group, all } = await getGroup(workId);
    if (!group.chats.includes(sessionId)) throw fail('ST_SESSION_NOT_FOUND', 'ST session is not listed in the selected native group');
    const key = sessionId.toLowerCase();
    if (all.some(other => other !== group && other.chats.some(id => id.toLowerCase() === key))) {
      throw fail('ST_GROUP_SESSION_AMBIGUOUS', 'ST selected group chat file is claimed by more than one group');
    }
    const found = await sessionFile(sessionId);
    if (!found) throw fail('ST_SESSION_NOT_FOUND', 'ST group session has no original JSONL');
    const text = await readFile(found.file, 'utf8');
    let records;
    try { records = text.split(/\r?\n/u).filter(line => line.trim()).map(line => JSON.parse(line)); }
    catch { throw fail('ST_SESSION_INVALID', 'ST group session contains malformed JSONL'); }
    // Original ST accepts nonempty legacy chats without a metadata header.
    // Do not synthesize an integrity field or change the saved transcript here.
    const nativeRow = value => row(value) && (Object.hasOwn(value, 'chat_metadata') || typeof value.mes === 'string');
    if (!records.length || !records.every(nativeRow) || records.slice(1).some(record => Object.hasOwn(record, 'chat_metadata'))) {
      throw fail('ST_SESSION_INVALID', 'ST group session is missing native chat rows');
    }
    return { group, snapshot: { workId, groupId: group.id, sessionId, records } };
  }
  return {
    async listWorks() {
      return (await groups()).map(g => ({ workId: prefix + g.id, title: g.name, canEdit: false }));
    },
    async listSessions({ workId }) {
      const { group } = await getGroup(workId);
      const sessions = await Promise.all([...new Set(group.chats)].map(async sessionId => {
        const found = await sessionFile(sessionId);
        return found && { workId, sessionId, title: sessionId, updatedAt: found.updatedAt };
      }));
      return sessions.filter(Boolean);
    },
    async readSession(input) { return (await readGroupSession(input)).snapshot; },
    readGroupSession,
  };
}
