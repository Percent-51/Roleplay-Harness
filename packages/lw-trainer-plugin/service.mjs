import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const LW_TRAINER_DEFAULTS = Object.freeze({ enabled: false });
const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor']);
const fail = (code, message) => Object.assign(new Error(message), { code });

// 玩家可提交 JSON 数值/对象。NaN 会被 stringify 静默变成 null，原型键可能改变 State 语义，必须先拒绝。
function assertJson(value, path = 'value', ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object' || ancestors.has(value)) throw fail('LW_TRAINER_INVALID', `${path} 须为有限、无循环的 JSON 值`);
  const proto = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) {
    throw fail('LW_TRAINER_INVALID', `${path} 须为普通 JSON 对象`);
  }
  ancestors.add(value);
  if (Array.isArray(value) && Object.keys(value).length !== value.length) {
    throw fail('LW_TRAINER_INVALID', `${path} 须为完整 JSON 数组`);
  }
  for (const key of Reflect.ownKeys(value)) {
    if (Array.isArray(value) && key === 'length') continue;
    if (typeof key !== 'string' || forbiddenKeys.has(key)) throw fail('LW_TRAINER_INVALID', `${path} 含非法键`);
    if (Array.isArray(value) && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)) {
      throw fail('LW_TRAINER_INVALID', `${path} 含非 JSON 数组字段`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw fail('LW_TRAINER_INVALID', `${path}.${key} 不是 JSON 数据字段`);
    assertJson(descriptor.value, `${path}.${key}`, ancestors);
  }
  ancestors.delete(value);
}

function object(value, name, allowedKeys = null) {
  assertJson(value, name);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail('LW_TRAINER_INVALID', `${name} 须为对象`);
  if (allowedKeys && Object.keys(value).some(key => !allowedKeys.includes(key))) throw fail('LW_TRAINER_INVALID', `${name} 含越权键`);
  return value;
}

function text(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw fail('LW_TRAINER_INVALID', `${name} 须为非空字符串`);
  return value.trim();
}

function scopeValue(input) {
  if (typeof input === 'string') return text(input, 'scope');
  object(input, 'scope', ['runtimeId', 'workId', 'sessionId', 'branchId', 'scene']);
  if (input.scene !== undefined && input.scene !== 'lw') throw fail('LW_TRAINER_SCOPE_DENIED', '控制台仅支持 Living-World');
  return {
    runtimeId: text(input.runtimeId, 'scope.runtimeId'),
    workId: text(input.workId, 'scope.workId'),
    sessionId: text(input.sessionId, 'scope.sessionId'),
    branchId: text(input.branchId ?? 'main', 'scope.branchId'),
  };
}

function ledgerPatch(input) {
  object(input, 'patch', ['set', 'delta']);
  const patch = {};
  for (const op of ['set', 'delta']) {
    if (input[op] === undefined) continue;
    object(input[op], `patch.${op}`);
    for (const [key, value] of Object.entries(input[op])) {
      if (op === 'delta' && (typeof value !== 'number' || !Number.isFinite(value))) throw fail('LW_TRAINER_INVALID', `patch.delta.${key} 须为有限数字`);
    }
    patch[op] = structuredClone(input[op]);
  }
  if (Object.values(patch).every(fields => Object.keys(fields).length === 0)) throw fail('LW_TRAINER_INVALID', 'patch 不能为空');
  return patch;
}

export function createLwTrainerService({ dataRoot, filename, now = Date.now } = {}) {
  filename ??= dataRoot ? join(dataRoot, 'lw-trainer-plugin', 'trainer.sqlite') : ':memory:';
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = openSqlite(filename);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS trainer_settings (id INTEGER PRIMARY KEY CHECK(id = 1), payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS trainer_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, kind TEXT NOT NULL,
      payload TEXT NOT NULL, created_at INTEGER NOT NULL, undone_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS trainer_audit_scope ON trainer_audit_log(scope, id);
    CREATE TABLE IF NOT EXISTS trainer_fate_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, payload TEXT NOT NULL,
      created_at INTEGER NOT NULL, consumed_at INTEGER
    );
  `);
  db.prepare('INSERT OR IGNORE INTO trainer_settings(id, payload) VALUES (1, ?)').run(JSON.stringify(LW_TRAINER_DEFAULTS));
  const clock = () => {
    const at = now();
    if (!Number.isSafeInteger(at)) throw fail('LW_TRAINER_INVALID', 'now 须返回毫秒时间戳');
    return at;
  };
  const readSettings = () => JSON.parse(db.prepare('SELECT payload FROM trainer_settings WHERE id = 1').get().payload);
  const requireEnabled = () => {
    if (!readSettings().enabled) throw fail('LW_TRAINER_DISABLED', '风灵月影控制台未开启');
  };
  const transaction = action => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  const insertAudit = (scope, kind, payload, at) => Number(db.prepare(
    'INSERT INTO trainer_audit_log(scope, kind, payload, created_at) VALUES (?, ?, ?, ?)'
  ).run(JSON.stringify(scope), kind, JSON.stringify(payload), at).lastInsertRowid);
  const decodeLog = row => ({ id: row.id, scope: JSON.parse(row.scope), kind: row.kind,
    ...JSON.parse(row.payload), createdAt: row.created_at, ...(row.undone_at !== null ? { undoneAt: row.undone_at } : {}) });
  let pending = Promise.resolve();
  let inFlight = 0;
  const serialized = action => {
    inFlight += 1;
    const result = pending.then(async () => {
      try { return await action(); } finally { inFlight -= 1; }
    });
    pending = result.catch(() => {});
    return result;
  };

  return Object.freeze({
    filename,
    readSettings,
    saveSettings(patch) {
      object(patch, 'settings', ['enabled']);
      if (patch.enabled !== undefined && typeof patch.enabled !== 'boolean') throw fail('LW_TRAINER_INVALID', 'enabled 须为布尔值');
      const settings = { ...readSettings(), ...patch };
      db.prepare('UPDATE trainer_settings SET payload = ? WHERE id = 1').run(JSON.stringify(settings));
      return settings;
    },
    applyLedgerPatch({ scope, actorOrTarget, patch, reason, applyToState }) {
      return serialized(async () => {
        requireEnabled();
        scope = scopeValue(scope);
        actorOrTarget = text(actorOrTarget, 'actorOrTarget');
        patch = ledgerPatch(patch);
        if (reason !== undefined) reason = text(reason, 'reason');
        if (typeof applyToState !== 'function') throw fail('LW_TRAINER_INVALID', 'applyToState 须为合法 State owner 回调');
        const result = await applyToState({ scope, actorOrTarget, patch, trainerAssisted: true });
        if (result?.ok === false) return result;
        object(result, 'State receipt');
        if (result.ok !== true || !Object.hasOwn(result, 'before') || !Object.hasOwn(result, 'after')) throw fail('LW_TRAINER_INVALID', 'State owner 须返回 { ok: true, before, after }');
        const { before, after } = structuredClone(result);
        const auditId = transaction(() => insertAudit(scope, 'ledger_patch', { actorOrTarget, patch, before, after, reason: reason ?? null }, clock()));
        return { ok: true, auditId, trainerAssisted: true, before, after };
      });
    },
    undoAudit(auditId, { restoreState } = {}) {
      return serialized(async () => {
        if (!Number.isSafeInteger(auditId) || auditId < 1) throw fail('LW_TRAINER_INVALID', 'auditId 须为正整数');
        const row = db.prepare('SELECT * FROM trainer_audit_log WHERE id = ?').get(auditId);
        if (!row || row.kind !== 'ledger_patch' || row.undone_at !== null) throw fail('LW_TRAINER_UNDO_INVALID', '该修改不存在或已撤销');
        const latest = db.prepare("SELECT id FROM trainer_audit_log WHERE scope = ? AND kind = 'ledger_patch' AND undone_at IS NULL ORDER BY id DESC LIMIT 1").get(row.scope);
        if (latest.id !== auditId) throw fail('LW_TRAINER_UNDO_ORDER', '只能撤销当前会话最近一次修改');
        if (typeof restoreState !== 'function') throw fail('LW_TRAINER_INVALID', 'restoreState 须为合法 State owner 回调');
        const log = decodeLog(row);
        const result = await restoreState({ scope: log.scope, actorOrTarget: log.actorOrTarget,
          before: structuredClone(log.before), after: structuredClone(log.after), auditId, trainerAssisted: true });
        if (result?.ok === false) return result;
        object(result, 'restoreState receipt');
        if (result.ok !== true || !Object.hasOwn(result, 'before') || !Object.hasOwn(result, 'after')) {
          throw fail('LW_TRAINER_INVALID', 'restoreState 须返回 { ok: true, before, after }');
        }
        const { before, after } = structuredClone(result);
        const undoAuditId = transaction(() => {
          const at = clock();
          db.prepare('UPDATE trainer_audit_log SET undone_at = ? WHERE id = ?').run(at, auditId);
          return insertAudit(log.scope, 'ledger_undo', { actorOrTarget: log.actorOrTarget, undoOf: auditId,
            before, after, reason: '撤销数值修改' }, at);
        });
        return { ok: true, auditId: undoAuditId, undoOf: auditId, trainerAssisted: true, before, after };
      });
    },
    queueFateDirective({ scope, text: directiveText, tone }) {
      requireEnabled();
      scope = scopeValue(scope);
      const directive = { scope, text: text(directiveText, 'text'), ...(tone !== undefined ? { tone: text(tone, 'tone') } : {}) };
      const at = clock();
      const id = Number(db.prepare('INSERT INTO trainer_fate_queue(scope, payload, created_at) VALUES (?, ?, ?)')
        .run(JSON.stringify(scope), JSON.stringify(directive), at).lastInsertRowid);
      return { ok: true, id, ...directive, createdAt: at };
    },
    peekFateDirectives(input) {
      const scope = scopeValue(input);
      if (!readSettings().enabled) return [];
      const rows = db.prepare('SELECT * FROM trainer_fate_queue WHERE scope = ? AND consumed_at IS NULL ORDER BY id').all(JSON.stringify(scope));
      return rows.map(row => ({ id: row.id, ...JSON.parse(row.payload), createdAt: row.created_at }));
    },
    ackFateDirectives(input, ids) {
      const scope = scopeValue(input);
      const idList = Array.isArray(ids) ? ids.filter(id => Number.isSafeInteger(id) && id > 0) : [];
      if (!idList.length) return [];
      return transaction(() => {
        const at = clock();
        const acked = [];
        for (const id of idList) {
          const row = db.prepare('SELECT * FROM trainer_fate_queue WHERE id = ? AND scope = ? AND consumed_at IS NULL').get(id, JSON.stringify(scope));
          if (!row) continue;
          const directive = JSON.parse(row.payload);
          db.prepare('UPDATE trainer_fate_queue SET consumed_at = ? WHERE id = ?').run(at, row.id);
          const auditId = insertAudit(scope, 'fate_directive', { directiveId: row.id, text: directive.text, tone: directive.tone ?? null,
            before: { consumed: false }, after: { consumed: true }, reason: '一次性命运干涉已交付下一轮' }, at);
          acked.push({ id: row.id, ...directive, auditId, trainerAssisted: true, consumedAt: at });
        }
        return acked;
      });
    },
    consumeFateDirectives(input) {
      const scope = scopeValue(input);
      if (!readSettings().enabled) return [];
      return transaction(() => {
        const rows = db.prepare('SELECT * FROM trainer_fate_queue WHERE scope = ? AND consumed_at IS NULL ORDER BY id').all(JSON.stringify(scope));
        const at = clock();
        return rows.map(row => {
          const directive = JSON.parse(row.payload);
          db.prepare('UPDATE trainer_fate_queue SET consumed_at = ? WHERE id = ?').run(at, row.id);
          const auditId = insertAudit(scope, 'fate_directive', { directiveId: row.id, text: directive.text, tone: directive.tone ?? null,
            before: { consumed: false }, after: { consumed: true }, reason: '一次性命运干涉已交付下一轮' }, at);
          return { id: row.id, ...directive, auditId, trainerAssisted: true, consumedAt: at };
        });
      });
    },
    readSessionAudit(input) {
      const scope = scopeValue(input);
      const key = JSON.stringify(scope);
      const counts = db.prepare('SELECT kind, COUNT(*) AS count FROM trainer_audit_log WHERE scope = ? GROUP BY kind').all(key);
      const count = kind => counts.find(row => row.kind === kind)?.count ?? 0;
      const patchCount = count('ledger_patch');
      const directiveCount = count('fate_directive');
      return { assisted: patchCount + directiveCount > 0, patchCount, directiveCount,
        recentLogs: db.prepare('SELECT * FROM trainer_audit_log WHERE scope = ? ORDER BY id DESC LIMIT 20').all(key).map(decodeLog) };
    },
    close() {
      if (inFlight) throw fail('LW_TRAINER_BUSY', '请先等待在途修改或撤销完成');
      db.close();
    },
  });
}
