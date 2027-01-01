import { createPlayLearning } from './play-learning.mjs';
import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { isDeepStrictEqual } from 'node:util';
import { createLwTrainerService } from '../lw-trainer-plugin/index.mjs';
import { createPersonalMemoryService } from '../memory-service/personal/index.mjs';
import { normalizeDifficultyMode } from '../cooperative-rp-runtime/team-engine/presets.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';

export const LW_TRAINER_RPC_METHODS = Object.freeze(['readSettings', 'saveSettings', 'readDifficulty', 'setDifficulty',
  'readState', 'applyPatch', 'undoAudit', 'queueFateDirective']);
export const PERSONAL_MEMORY_RPC_METHODS = Object.freeze(['readSettings', 'saveSettings', 'list', 'create', 'update', 'remove', 'listTrash', 'restoreFromTrash', 'curate', 'learn', 'confirmLearn', 'toWritingPreset']);

/** 第三批宿主契约：RPC envelope 与已验收后端分开；会话、桌面显式全局设置优先于预设和存档推荐。
 * 游玩偏好只在正文发包时组装；命运干涉只交付开启后的下一轮 engine.play。
 * 参考/复用自：本工程 lw-trainer-plugin、memory-service/personal、team-engine（许可 AGPL-3.0）。
 */
export function createThirdWaveServices({ dataRoot, resolveLwSession, play, writingPresets, summarize } = {}) {
  const trainer = createLwTrainerService({ dataRoot });
  let db;
  try {
    // 后端未暴露待消费队列读取；宿主只读其原表，不另建命运队列或审计账。
    db = openSqlite(trainer.filename);
    db.exec('CREATE TABLE IF NOT EXISTS desktop_lw_difficulty (scope TEXT PRIMARY KEY, mode TEXT NOT NULL)');
    const personal = createPersonalMemoryService({ dataRoot });
    const pending = new Set();
    let closed = false;
    const track = promise => {
      pending.add(promise);
      void promise.then(() => pending.delete(promise), () => pending.delete(promise));
      return promise;
    };
    const globalMode = () => {
      const row = db.prepare('SELECT mode FROM desktop_lw_difficulty WHERE scope = ?').get('global');
      return row ? normalizeDifficultyMode(row.mode) : null;
    };
    const readDifficultyForStore = (store, branchId, presetMode) => {
      const sessionMode = store.readSessionDifficultyMode(branchId);
      const global = globalMode();
      const mode = sessionMode ?? global ?? presetMode ?? store.getDifficultyMode({ scope: 'global' });
      return { mode, sessionMode, globalMode: global };
    };
    const session = async (input, extra = []) => {
      fields(input, ['workId', 'sessionId', 'branchId', ...extra]);
      const row = await resolveLwSession(input);
      row.store.readBranch(row.scope.branchId);
      return row;
    };
    const readPending = scope => db.prepare('SELECT id, payload, created_at FROM trainer_fate_queue WHERE scope = ? AND consumed_at IS NULL ORDER BY id')
      .all(JSON.stringify(scope)).map(row => ({ id: row.id, ...JSON.parse(row.payload), createdAt: row.created_at }));
    const lwTrainer = Object.freeze({
      readSettings(input = {}) { fields(input, []); return trainer.readSettings(); },
      saveSettings(input) { return trainer.saveSettings(input); },
      async readDifficulty(input) {
        try {
          const row = await session(input);
          return readDifficultyForStore(row.store, row.scope.branchId, row.presetDifficultyMode);
        } catch (error) {
          if (error?.code === 'LW_WORK_INVALID') {
            const global = globalMode();
            return { mode: global ?? 'hardcore', sessionMode: null, globalMode: global, legacyWork: true };
          }
          throw error;
        }
      },
      async setDifficulty(input) {
        const row = await session(input, ['mode', 'scope']);
        const mode = normalizeDifficultyMode(input.mode), scope = input.scope ?? 'session';
        if (!['session', 'global'].includes(scope)) throw hostError('LW_DIFFICULTY_SCOPE_INVALID', 'scope 须为 session 或 global');
        if (scope === 'session') row.store.setDifficultyMode(mode, { branchId: row.scope.branchId });
        else db.prepare('INSERT INTO desktop_lw_difficulty(scope, mode) VALUES (?, ?) ON CONFLICT(scope) DO UPDATE SET mode = excluded.mode').run('global', mode);
        return { mode, scope };
      },
      async readState(input) {
        try {
          const row = await session(input);
          return { enabled: trainer.readSettings().enabled, difficultyMode: readDifficultyForStore(row.store, row.scope.branchId, row.presetDifficultyMode).mode,
            audit: trainer.readSessionAudit(row.scope), pendingDirectives: readPending(row.scope),
            editableFields: Object.entries(row.work.ledger?.fields ?? {}).filter(([, field]) => field.mode !== 'ai')
              .map(([key, field]) => ({ key, ...field, value: row.store.readState(row.scope.branchId).ledger?.[key] })) };
        } catch (error) {
          if (error?.code === 'LW_WORK_INVALID') {
            return { enabled: trainer.readSettings().enabled, difficultyMode: globalMode() ?? 'hardcore',
              audit: { recentLogs: [] }, pendingDirectives: [], editableFields: [], legacyWork: true };
          }
          throw error;
        }
      },
      applyPatch(input) {
        return track((async () => {
          const row = await session(input, ['actorOrTarget', 'patch', 'reason']);
          await row.engine.flush(row.scope.branchId);
          return trainer.applyLedgerPatch({ scope: row.scope, actorOrTarget: input.actorOrTarget, patch: input.patch, reason: input.reason,
            applyToState: change => row.store.applyTrainerLedgerPatch({ branchId: row.scope.branchId, actorOrTarget: change.actorOrTarget, patch: change.patch }) });
        })());
      },
      undoAudit(input) {
        return track((async () => {
          const row = await session(input, ['auditId']);
          await row.engine.flush(row.scope.branchId);
          return trainer.undoAudit(input.auditId, { restoreState: change => {
            if (!isDeepStrictEqual(change.scope, row.scope)) throw hostError('LW_TRAINER_SCOPE_DENIED', '审计不属于当前活世界会话');
            return row.store.restoreTrainerLedger({ branchId: row.scope.branchId, actorOrTarget: change.actorOrTarget, before: change.before, after: change.after });
          } });
        })());
      },
      async queueFateDirective(input) {
        const row = await session(input, ['text', 'tone']);
        return trainer.queueFateDirective({ scope: row.scope, text: input.text, tone: input.tone });
      },
    });
    db.exec('CREATE TABLE IF NOT EXISTS desktop_play_preferences (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL CHECK(enabled IN (0,1)))');
    const learning = createPlayLearning({ db, personal, play, writingPresets, summarize });
    const personalMemory = Object.freeze({
      ...learning.rpc,
      readSettings(input = {}) {
        fields(input, [], 'PERSONAL_MEMORY_INPUT');
        return { applyPlayerMemoryToPlay: db.prepare('SELECT enabled FROM desktop_play_preferences WHERE id=1').get()?.enabled !== 0 };
      },
      saveSettings(input) {
        fields(input, ['applyPlayerMemoryToPlay'], 'PERSONAL_MEMORY_INPUT');
        if (typeof input.applyPlayerMemoryToPlay !== 'boolean') throw hostError('PERSONAL_MEMORY_INPUT', '请选择是否在游玩中使用个人偏好');
        db.prepare('INSERT OR REPLACE INTO desktop_play_preferences VALUES(1,?)').run(Number(input.applyPlayerMemoryToPlay));
        return personalMemory.readSettings();
      },
      list(input = {}) { fields(input, ['category', 'query']); return { entries: personal.list(input) }; },
      create(input) { fields(input, ['category', 'title', 'text', 'tags', 'source']); return { entry: personal.create(input) }; },
      update(input) {
        fields(input, ['id', 'title', 'text', 'category', 'tags']);
        const { id, ...patch } = input, { trashId, ...entry } = personal.update(id, patch);
        return { entry, trashId };
      },
      remove(input) { fields(input, ['id']); const { trashId } = personal.remove(input.id); return { removed: true, trashId }; },
      listTrash(input = {}) { fields(input, []); return { items: personal.listTrash() }; },
      restoreFromTrash(input) {
        fields(input, ['trashId']);
        const { trashId, restoredFromTrashId, ...entry } = personal.restoreFromTrash(input.trashId);
        return { entry, previousTrashId: trashId ?? null };
      },
      curate(input = {}) {
        fields(input, ['maxEntries', 'similarityThreshold', 'apply']);
        const { proposals, applied } = personal.curate(input);
        return { proposals, applied, mergedCount: applied.reduce((count, item) => count + item.replacedIds.length - 1, 0),
          conflicts: proposals.filter(item => item.type === 'conflict') };
      },
    });
    return Object.freeze({ lwTrainer, personalMemory, readDifficultyForStore,
      peekFateDirectives: scope => trainer.peekFateDirectives(scope),
      ackFateDirectives: (scope, ids) => trainer.ackFateDirectives(scope, ids),
      consumeFateDirectives: scope => trainer.consumeFateDirectives(scope),
      personalMemoryService: personal, learning,
      async drain() { await Promise.allSettled([...pending]); },
      close() { if (closed) return; trainer.close(); db.close(); closed = true; },
    });
  } catch (error) { db?.close(); trainer.close(); throw error; }
}
