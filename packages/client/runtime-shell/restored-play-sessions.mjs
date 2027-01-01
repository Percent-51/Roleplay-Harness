const fields = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && !!value.trim();
const invalid = message => { throw Object.assign(new Error(message), { code: 'RESTORE_REPLY_INVALID', unknown: true }); };

// A directory warning has no session identity. It must never become a resume
// target, even if an adapter tries to add a work or session key to it.
export function isSessionDirectoryWarning(row, runtimeId) {
  if (!object(row) || row.draftOnly !== true || row.canResume !== false || !id(row.title)) return false;
  const keys = ['code', 'title', 'draftOnly', 'canResume'];
  if (row.code === 'ST_SESSION_UNREADABLE') {
    if (runtimeId !== 'sillytavern' || !Number.isSafeInteger(row.count) || row.count < 1) return false;
    keys.push('count');
  } else if (row.code !== 'PREVIEW_SESSION_UNREADABLE') return false;
  return Object.keys(row).every(key => keys.includes(key));
}

export const hasSessionWarningCode = row => row?.code === 'ST_SESSION_UNREADABLE' || row?.code === 'PREVIEW_SESSION_UNREADABLE';

/** A catalog entry is not a resume target when its owner explicitly reports draftOnly. */
export function partitionResumeSessions(rows, work) {
  const fail = () => { throw Object.assign(new Error('会话列表身份或恢复状态无效。'), {
    code: 'INVALID_RUNTIME_REPLY', publicMessage: '会话列表身份或恢复状态无效，请重新读取原目录。',
  }); };
  if (!Array.isArray(rows)) fail();
  const seen = new Set(), sessions = [], unavailableSessions = [];
  for (const row of rows) {
    if (hasSessionWarningCode(row)) {
      if (!isSessionDirectoryWarning(row, work.runtimeId)) fail();
      unavailableSessions.push(row);
      continue;
    }
    if (!object(row) || !id(row.sessionId) || row.workId !== work.workId || seen.has(row.sessionId)
      || (Object.hasOwn(row, 'runtimeId') && row.runtimeId !== work.runtimeId)
      || ['draftOnly', 'canResume'].some(key => Object.hasOwn(row, key) && typeof row[key] !== 'boolean')) fail();
    seen.add(row.sessionId);
    (row.draftOnly === true || row.canResume === false ? unavailableSessions : sessions).push(row);
  }
  return { sessions, unavailableSessions };
}

/** File restoration and native-session registration are separate, observable results. */
export function restoredSessionFeedback(row) {
  const restored = row.nativeRestored === true;
  const prefix = restored ? '作品数据已恢复，但未能恢复原会话，暂不能继续。'
    : '原生恢复未完成或尚未确认，暂不能继续；请保留原 ZIP 并核对恢复结果。';
  const status = row.requiredRuntime?.status;
  const suffix = status === 'missing' ? '缺少匹配的运行环境。'
    : status === 'incompatible' ? '运行环境不兼容。'
      : status === 'satisfied' ? '读取器依赖已匹配，仍需登记原生存档后才能续玩。'
        : '原会话尚未接回正式游玩。';
  return `${prefix}${suffix}${restored ? '可在作品库确认新建能力后明确重新开始；不会自动新开。' : ''}`;
}

/** Restore is already committed: an unreadable receipt must not cause another write. */
export function validateRestoredPlayReceipt(value) {
  if (!object(value) || !Array.isArray(value.restored) || !Array.isArray(value.conflicts)) invalid('恢复已返回，但结果无法核对；请保留原 ZIP 与恢复记录。');
  if (Object.hasOwn(value, 'draftOnly') && typeof value.draftOnly !== 'boolean') invalid('恢复状态无法核对。');
  let sessions, pending;
  if (Object.hasOwn(value, 'sessions')) {
    if (!Array.isArray(value.sessions)) invalid('恢复的存档身份无法核对。');
    const seen = new Set();
    sessions = value.sessions.map(row => {
      if (!object(row) || !object(row.scope) || Object.keys(row.scope).length !== fields.length
        || !fields.every(key => id(row[key]) && row.scope[key] === row[key]) || typeof row.canResume !== 'boolean'
        || (Object.hasOwn(row, 'draftOnly') && (typeof row.draftOnly !== 'boolean' || row.draftOnly && row.canResume))) invalid('恢复的存档范围无法核对。');
      const key = JSON.stringify(fields.map(field => row[field]));
      if (seen.has(key)) invalid('恢复结果包含重复存档。');
      seen.add(key);
      const scope = Object.fromEntries(fields.map(field => [field, row[field]]));
      return { ...scope, scope, canResume: row.canResume,
        ...(Object.hasOwn(row, 'draftOnly') ? { draftOnly: row.draftOnly } : {}) };
    });
  }
  if (Object.hasOwn(value, 'pending')) {
    if (!Array.isArray(value.pending)) invalid('恢复的待接入状态无法核对。');
    pending = value.pending.map(row => {
      if (!object(row) || !id(row.workId) || !id(row.runtimeId) || !id(row.reason)) invalid('恢复的待接入作品无法核对。');
      if (['draftOnly', 'nativeRestored'].some(key => Object.hasOwn(row, key) && typeof row[key] !== 'boolean')
        || Object.hasOwn(row, 'sessionId') && !id(row.sessionId)
        || Object.hasOwn(row, 'registrationError') && (!object(row.registrationError) || !id(row.registrationError.code))) invalid('恢复的待接入状态无法核对。');
      const required = row.requiredRuntime;
      if (required !== undefined && (!object(required) || !['missing', 'incompatible', 'satisfied'].includes(required.status))) invalid('存档运行依赖状态无法核对。');
      return { workId: row.workId, runtimeId: row.runtimeId, reason: row.reason,
        ...Object.fromEntries(['draftOnly', 'nativeRestored', 'sessionId'].filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]])),
        ...(row.registrationError ? { registrationError: { code: row.registrationError.code } } : {}),
        ...(required ? { requiredRuntime: { status: required.status,
          ...(id(required.error?.code) ? { error: { code: required.error.code } } : {}) } } : {}) };
    });
  }
  return { restored: value.restored, conflicts: value.conflicts,
    ...(sessions ? { sessions } : {}), ...(pending ? { pending } : {}),
    ...(Object.hasOwn(value, 'draftOnly') ? { draftOnly: value.draftOnly } : {}) };
}

/** Read the real catalog after restore; never infer a session from the portable directory. */
export async function readRestoredPlaySessions(receipt, library) {
  const targets = [], works = new Map(), sessions = new Map();
  for (const target of receipt.sessions ?? []) {
    if (!target.canResume || target.draftOnly === true) continue;
    if (!works.has(target.runtimeId)) works.set(target.runtimeId, await library.listWorks({ runtimeId: target.runtimeId }));
    const rows = works.get(target.runtimeId);
    if (!Array.isArray(rows)) throw new Error('恢复后的作品目录未确认，请重新读取。');
    const work = rows.find(row => row.workId === target.workId);
    if (!work) throw new Error('恢复的作品尚未出现在正式目录，请重新读取；不会重复恢复。');
    const key = JSON.stringify([target.runtimeId, target.workId]);
    if (!sessions.has(key)) sessions.set(key, await library.listSessions({ runtimeId: target.runtimeId, workId: target.workId }));
    const saved = sessions.get(key);
    const available = partitionResumeSessions(saved, target).sessions;
    if (!available.some(row => row.sessionId === target.sessionId))
      throw new Error('恢复的存档尚未出现在正式目录，请重新读取；不会用其它存档代替。');
    targets.push({ ...target, title: work.title ?? target.workId });
  }
  return targets;
}
