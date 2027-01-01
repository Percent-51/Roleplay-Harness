import { enforceHotLimits } from '../setting-library/tools.mjs';
import { coldIndex } from './cold-index.mjs';
import { isEntryEligible } from '../setting-library/resolver.mjs';
import { validRoster } from '../work-package/schema.mjs';
import { bindAnchorCompilation } from './multi-anchor.mjs';
// Living-World v3：基于 Node 24 原生 node:sqlite 的原子持久化与 revision fence 存储。
// 吸收：dsh-tavern 单一权威时间线/revision fence/operation 生命周期、AT 分叉与编辑回滚、NextTavern 带来源锚点笔记。

import { openSqlite } from '../../storage-port/sqlite-file.mjs';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { hash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createInitialRuntimeState, applyRebirthReset, applyWorldEventCommit, applyDynamicEntrySupersede } from '../setting-library/index.mjs';
import { isCurrentKnowledgeVerified, presentAtLocation } from '../setting-library/resolver.mjs';
import {
  createInitialLedgerState,
  createInitialUiState,
  applyLedgerRebirth,
  applyUiStateRebirth,
  applyLedgerChanges,
  evaluateWorkAction,
  projectWorkUiFrame,
} from '../work-package/ledger-and-ui.mjs';
import { normalizeDifficultyMode } from './presets.mjs';
import { actorHistory, isPublicText, witnessedText } from './turn-evidence.mjs';
import { witnessIndex } from './witness-index.mjs';
import { createCommitmentBook } from './commitments.mjs';

/**
 * 阶梯式硬切窗口（吸收 NextTavern ARCHITECTURE.md）：
 * 不超过 maxWindow 时从第 1 轮完整保留；超出时按 stepTrim 整块向前跃迁，
 * 避免传统滑动窗口每轮切头导致整段历史提示词缓存连续击穿。
 */
export function selectSteppedWindowTurns(allTurns, { maxWindow = 20, stepTrim = 10 } = {}) {
  const total = allTurns.length;
  if (total <= maxWindow) return { startIndex: 0, omittedCount: 0, turns: allTurns };
  const steps = Math.floor((total - maxWindow - 1) / stepTrim) + 1;
  const startIndex = Math.min(steps * stepTrim, total);
  return {
    startIndex,
    omittedCount: startIndex,
    turns: allTurns.slice(startIndex),
  };
}

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

// 存档选择器只读旧版已有的表和列。按分支索引取最后一楼，不反序列化历史快照。
function saveSummary(db) {
  const row = db.prepare(`SELECT branch_id AS branchId, revision, updated_at AS updatedAt,
    (SELECT value FROM meta WHERE key='workId') AS workId,
    (SELECT value FROM meta WHERE key='openingId') AS openingId,
    (SELECT value FROM meta WHERE key='lwRules') AS lwRules,
    COALESCE((SELECT MAX(turn_number) FROM turns WHERE branch_id=b.branch_id), 0) AS turnCount
    FROM branches b WHERE branch_id=COALESCE((SELECT value FROM meta WHERE key='activeBranchId'), 'main')`).get();
  if (!row?.workId) throw fail('LW_SESSION_INVALID', '存档缺少作品或当前分支，无法续玩。');
  if (row.lwRules !== null && !['living', 'classic'].includes(row.lwRules)) {
    throw fail('LW_RULES_INVALID', '存档使用了无法识别的活世界规则。');
  }
  const label = db.prepare("SELECT json_extract(value,'$.raw.openings[0].label') AS label FROM meta WHERE key='anchorBase'").get();
  if (label) row.anchorLabel = label.label;
  return row;
}

export function readTeamSaveSummary(filename) {
  const db = openSqlite(filename, { readOnly: true });
  try { return saveSummary(db); }
  finally { db.close(); }
}

// A spread copy or proxy may return different rows even with the same database.
// Keep both the reader and its opaque identity off the public store object.
const stampReaders = new WeakMap();

/** Only equal, defined stamps permit reusing a verified read. See store-change-stamp.md. */
export function readTeamStoreChangeStamp(store) {
  return stampReaders.get(store)?.();
}

export function createTeamStore({ filename = ':memory:', library = null, work = null, defaultBranchId = 'main', lwRules }) {
  const compiled = work;
  work = bindAnchorCompilation(compiled);
  const effectiveLibrary = library ?? work?.library;
  if (!effectiveLibrary?.index) throw fail('STORE_INVALID_LIBRARY', 'createTeamStore 需要已校验的设定库或编译后的作品包');
  library = effectiveLibrary;
  if (filename !== ':memory:') {
    mkdirSync(dirname(filename), { recursive: true });
  }
  const db = openSqlite(filename);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  // Bounded, demand-paged working set for the posting trees and source lookups during long games.
  db.exec('PRAGMA cache_size = -16384;');
  const commitments = createCommitmentBook(db, work, ({ branchId, turnNumber }) => {
    const row = db.prepare(`SELECT turn_id, revision, input_text, narrative_text, actors_json, trace_json FROM turns
      WHERE branch_id=? AND turn_number=?`).get(branchId, turnNumber);
    if (!row) return null;
    return { revision: row.revision, inputText: row.input_text, narrativeText: row.narrative_text,
      paidTrade: JSON.parse(row.trace_json ?? '{}')?.ledgerReceipt?.paidTrade,
      actorResponses: trustedStatements({ turnId: row.turn_id, actorResponses: JSON.parse(row.actors_json ?? '[]') }) };
  });

  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lw_foreground (
      branch_id TEXT PRIMARY KEY, attempt_id TEXT NOT NULL, fg_revision INTEGER NOT NULL,
      ui_revision INTEGER NOT NULL, payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS difficulty_settings (
      scope TEXT PRIMARY KEY,
      mode TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS branches (
      branch_id TEXT PRIMARY KEY,
      parent_branch_id TEXT,
      fork_turn INTEGER,
      revision INTEGER NOT NULL,
      fg_revision INTEGER NOT NULL DEFAULT 0,
      state_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS turns (
      turn_id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL,
      turn_number INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      input_text TEXT NOT NULL,
      narrative_text TEXT NOT NULL,
      tier TEXT NOT NULL,
      arbiter_json TEXT,
      actors_json TEXT,
      trace_json TEXT,
      state_snapshot_json TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(branch_id, turn_number)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS lw_submit_receipt ON turns(branch_id, json_extract(trace_json, '$.submitRequestId'))
      WHERE json_extract(trace_json, '$.submitRequestId') IS NOT NULL;
    CREATE TABLE IF NOT EXISTS chronicle_notes (
      note_id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL,
      turn_number INTEGER NOT NULL,
      visibility TEXT NOT NULL,
      actor_id TEXT,
      summary TEXT NOT NULL,
      source_turn_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      superseded_by TEXT,
      superseded_at_turn INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS background_ops (
      op_id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL,
      expected_revision INTEGER NOT NULL,
      status TEXT NOT NULL,
      detail_json TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archived_entries (
      branch_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      item_id TEXT NOT NULL,
      title TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      archived_at_turn INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(branch_id, kind, item_id)
    );
    CREATE INDEX IF NOT EXISTS archived_entries_branch_turn ON archived_entries(branch_id, archived_at_turn);
    CREATE TABLE IF NOT EXISTS archived_entry_versions (
      branch_id TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL, title TEXT NOT NULL,
      payload_json TEXT NOT NULL, archived_at_turn INTEGER NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY(branch_id, kind, item_id, archived_at_turn)
    );
  `);

  // 兼容旧版 SQLite 存档：平滑补齐新增列
  const branchCols = new Set(db.prepare('PRAGMA table_info(branches)').all().map(c => c.name));
  if (!branchCols.has('actor_models_json')) db.exec("ALTER TABLE branches ADD COLUMN actor_models_json TEXT NOT NULL DEFAULT '{}'");
  if (!branchCols.has('fg_revision')) {
    db.exec('ALTER TABLE branches ADD COLUMN fg_revision INTEGER NOT NULL DEFAULT 0;');
    db.exec('UPDATE branches SET fg_revision = revision;');
  }
  if (!branchCols.has('ui_revision')) {
    db.exec('ALTER TABLE branches ADD COLUMN ui_revision INTEGER NOT NULL DEFAULT 0;');
  }
  if (!branchCols.has('cycle_origin_state_json')) {
    db.exec('ALTER TABLE branches ADD COLUMN cycle_origin_state_json TEXT;');
  }
  const turnCols = new Set(db.prepare('PRAGMA table_info(turns)').all().map(c => c.name));
  if (!turnCols.has('hidden_from_context')) db.exec('ALTER TABLE turns ADD COLUMN hidden_from_context INTEGER NOT NULL DEFAULT 0');
  db.exec('CREATE INDEX IF NOT EXISTS hidden_turns ON turns(branch_id,turn_number) WHERE hidden_from_context=1');
  // Keep the wire schema unchanged: old and new saves must still merge into one library.
  const stamp = (branch, id, n, revision, input, text) => JSON.stringify([branch, id,
    hash('sha256', JSON.stringify([library.world.id, branch, id, n, revision, input, text]))]);
  db.function('lw_stamp', { directOnly: true }, stamp);
  db.function('lw_matches', { directOnly: true }, (proof, branch, id, n, revision, input, text) => {
    if (typeof proof !== 'string') return 0;
    if (proof === stamp(branch, id, n, revision, input, text)) return 1;
    // A keep-both import namespaces both IDs with the same transfer ID. Only accept
    // that mapping, never an ordinary change of branch with unchanged text.
    const transfer = /^import-([\da-f-]{36})-\d+$/u.exec(branch);
    if (!transfer || !id.startsWith('import-' + transfer[1] + ':')) return 0;
    const [originalBranch, originalId] = JSON.parse(proof);
    return Number(id.endsWith(':' + originalId) && proof === stamp(originalBranch, originalId, n, revision, input, text));
  });
  const validSource = alias => `lw_matches(json_extract(${alias}.trace_json,'$.historyProof'),${alias}.branch_id,
    ${alias}.turn_id,${alias}.turn_number,${alias}.revision,${alias}.input_text,${alias}.narrative_text)`;
  const reseal = `UPDATE turns SET trace_json=json_set(COALESCE(trace_json,'{}'),'$.historyProof',
    lw_stamp(branch_id,turn_id,turn_number,revision,input_text,narrative_text))`;
  if (!db.prepare("SELECT 1 FROM meta WHERE key='historyProofVersion'").get()) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(reseal + " WHERE json_extract(trace_json,'$.historyProof') IS NULL");
      db.exec("INSERT INTO meta(key,value) VALUES('historyProofVersion','1'); COMMIT");
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function publicTrace(json) {
    if (!json) return null;
    const trace = JSON.parse(json);
    delete trace.historyProof;
    return Object.keys(trace).length ? trace : null;
  }
  // Never persist the verification cursor. A reopened or externally replaced save must prove its own rows.
  const verifiedThrough = new Map();
  const dataVersion = db.prepare('PRAGMA data_version');
  let generation = dataVersion.get().data_version;
  if (!turnCols.has('state_snapshot_json')) {
    db.exec('ALTER TABLE turns ADD COLUMN state_snapshot_json TEXT;');
  }
  const noteCols = new Set(db.prepare('PRAGMA table_info(chronicle_notes)').all().map(c => c.name));
  if (!noteCols.has('status')) {
    db.exec("ALTER TABLE chronicle_notes ADD COLUMN status TEXT NOT NULL DEFAULT 'active';");
  }
  if (!noteCols.has('superseded_by')) {
    db.exec('ALTER TABLE chronicle_notes ADD COLUMN superseded_by TEXT;');
  }
  if (!noteCols.has('superseded_at_turn')) {
    db.exec('ALTER TABLE chronicle_notes ADD COLUMN superseded_at_turn INTEGER;');
  }
  if (!db.prepare('PRAGMA table_info(background_ops)').all().some(c => c.name === 'turn_number')) db.exec('ALTER TABLE background_ops ADD COLUMN turn_number INTEGER;');
  const backgroundCols = new Set(db.prepare('PRAGMA table_info(background_ops)').all().map(c => c.name));
  if (!backgroundCols.has('source_turn_id')) {
    db.exec('ALTER TABLE background_ops ADD COLUMN source_turn_id TEXT;');
    // 旧存档用笔记来源或当前轮次的 revision/时间确认身份，不能把上一世同轮号记录认成本世成功。
    db.exec(`UPDATE background_ops AS op SET source_turn_id = (
      SELECT t.turn_id FROM turns t WHERE t.branch_id = op.branch_id
        AND (t.turn_number = op.turn_number OR op.op_id LIKE 'chron-' || t.turn_number || '-%')
        AND (EXISTS (SELECT 1 FROM chronicle_notes n WHERE n.branch_id = t.branch_id
          AND n.source_turn_id = t.turn_id AND substr(n.note_id, 1, length(op.op_id) + 6) = op.op_id || ':note:')
          OR (op.expected_revision >= t.revision AND op.updated_at >= t.created_at))
      LIMIT 1) WHERE op.status = 'settled';`);
  }
  if (!backgroundCols.has('settlement_mode')) db.exec("ALTER TABLE background_ops ADD COLUMN settlement_mode TEXT NOT NULL DEFAULT 'full';");

  const cold = coldIndex(db);
  const now = () => new Date().toISOString();

  // 冷条目与热态在同一事务落盘；过期 revision 不得留下幽灵归档。
  function archiveEntry({ branchId = getActiveBranchId(), kind, itemId, title, payload, archivedAtTurn }) {
    cold.write(branchId, kind, itemId, archivedAtTurn, title, payload);
    db.prepare(`INSERT INTO archived_entry_versions VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(branch_id, kind, item_id, archived_at_turn) DO UPDATE SET title=excluded.title,
      payload_json=excluded.payload_json, updated_at=excluded.updated_at`)
      .run(branchId, kind, itemId, title, JSON.stringify(payload), archivedAtTurn, now());
    db.prepare(`INSERT INTO archived_entries VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(branch_id, kind, item_id) DO UPDATE SET title=excluded.title,
      payload_json=excluded.payload_json, archived_at_turn=excluded.archived_at_turn, updated_at=excluded.updated_at`)
      .run(branchId, kind, itemId, title, JSON.stringify(payload), archivedAtTurn, now());
  }

  function flushArchives(branchId, state) {
    for (const item of state.pendingArchives ?? []) archiveEntry({ branchId, ...item });
    if (state.pendingArchives?.some(item => item.kind === 'roaming')) inheritActorBindings(branchId, branchId, state);
    delete state.pendingArchives;
  }

  // 仅用于判断能否省去查档工具，不取正文；真正查询仍须按分支、时点和知情权检查。
  function hasArchivedEntries(branchId, kind) {
    return Boolean(db.prepare('SELECT 1 FROM archived_entries WHERE branch_id = ? AND kind = ? LIMIT 1').get(branchId, kind));
  }

  function readArchivedEntries({ branchId = getActiveBranchId(), ...options } = {}) {
    return cold.search({ branchId, ...options });
  }

  function recallRoaming(branchId, state, input, arrival) {
    if (!hasArchivedEntries(branchId, 'roaming')) return;
    cold.recall(branchId, state, input, arrival);
    if (state.reflections?.actors) for (const row of legacyImpressions.all(branchId, state.turn)) {
      delete state.reflections.actors[row.actor_id];
    }
  }

  // 初始化或校验已有存档绑定身份（严禁拿不同作品静默覆盖旧存档）
  const existingWorkId = db.prepare('SELECT value FROM meta WHERE key = ?').get('workId')?.value;
  if (existingWorkId && existingWorkId !== library.world.id) {
    db.close();
    throw fail('WORK_MISMATCH', `存档绑定作品 ${existingWorkId} 与当前作品 ${library.world.id} 不符`);
  }
  const savedBase = db.prepare("SELECT value FROM meta WHERE key='anchorBase'").get()?.value;
  if ((existingWorkId && savedBase !== work?.anchorBase) || (work?.anchor && (!work.anchorBase || work.library !== library))) {
    db.close();
    throw fail('LW_ANCHOR_MISMATCH', '存档的时间底本或控制角色不一致，请按原档恢复。');
  }
  const existingOpeningId = db.prepare("SELECT value FROM meta WHERE key='openingId'").get()?.value;
  if (existingOpeningId && work?.opening?.id && existingOpeningId !== work.opening.id) {
    db.close();
    throw fail('LW_OPENING_INVALID', '存档与作品开局不一致。');
  }
  // 二字词是中文笔记检索的最小常用单位；一字查询单独保留。倒排只筛候选，
  // 不以分词器近似代替下游原有的子串、频率、时效和可见性判定。
  function noteGrams(summary) {
    const text = Array.from(summary.toLowerCase());
    const grams = new Set(text);
    for (let i = 1; i < text.length; i++) grams.add(text[i - 1] + text[i]);
    return grams;
  }
  function indexNote(branchId, id, summary) {
    insertTerms.run(branchId, id, JSON.stringify([...noteGrams(summary)]));
  }
  let insertTerms, witnesses, excludedSpeakers;
  // 早期版本换场时把上一场的整段输入交给了抵达后才见到的人。只隔离缺少感知标注、
  // 在前一切点不在场的到达方发言；原楼、原笔记和已确认的旧场答复均不改写。
  try {
    db.exec('BEGIN IMMEDIATE');
    if (!noteCols.has('source_revision')) db.exec(`ALTER TABLE chronicle_notes ADD COLUMN source_revision INTEGER;
      UPDATE chronicle_notes SET source_revision=(SELECT revision FROM turns t WHERE t.turn_id=chronicle_notes.source_turn_id
        AND t.branch_id=chronicle_notes.branch_id AND t.turn_number=chronicle_notes.turn_number) WHERE status!='invalidated'`);
    const bootstrapNotes = !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='note_terms'").get();
    db.exec(`CREATE INDEX IF NOT EXISTS notes_recent ON chronicle_notes(branch_id, turn_number DESC);
      CREATE INDEX IF NOT EXISTS notes_by_source ON chronicle_notes(branch_id, source_turn_id, visibility, actor_id);
      CREATE INDEX IF NOT EXISTS ops_by_source ON background_ops(branch_id, source_turn_id, status, settlement_mode);
      CREATE TABLE IF NOT EXISTS note_terms(
        branch_id TEXT NOT NULL, gram TEXT NOT NULL, note_id TEXT NOT NULL REFERENCES chronicle_notes(note_id) ON DELETE CASCADE,
        PRIMARY KEY(branch_id, gram, note_id)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS note_terms_source ON note_terms(note_id);`);
    insertTerms = db.prepare('INSERT INTO note_terms(branch_id, note_id, gram) SELECT ?, ?, value FROM json_each(?)');
    if (bootstrapNotes) for (const row of db.prepare("SELECT branch_id, note_id, summary FROM chronicle_notes WHERE status!='invalidated'").iterate()) {
      indexNote(row.branch_id, row.note_id, row.summary);
    }
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='legacy_arrivals'").get()) db.exec(`
      CREATE TABLE legacy_arrivals(turn_id TEXT NOT NULL, actor_id TEXT NOT NULL, PRIMARY KEY(turn_id, actor_id));
      INSERT INTO legacy_arrivals
      SELECT DISTINCT t.turn_id, speaker.value ->> '$.actorId'
      FROM turns t JOIN turns prev ON prev.branch_id=t.branch_id AND prev.turn_number=t.turn_number-1,
        json_each(t.actors_json) speaker
      WHERE speaker.value ->> '$.actorId' IS NOT NULL AND json_type(speaker.value,'$.perceptions') IS NULL
        AND json_type(prev.state_snapshot_json,'$.present')='array'
        AND t.state_snapshot_json ->> '$.locationId' <> prev.state_snapshot_json ->> '$.locationId'
        AND EXISTS (SELECT 1 FROM json_each(t.state_snapshot_json,'$.present') WHERE value=speaker.value ->> '$.actorId')
        AND NOT EXISTS (SELECT 1 FROM json_each(prev.state_snapshot_json,'$.present') WHERE value=speaker.value ->> '$.actorId');`);
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='legacy_impressions'").get()) db.exec(`
      CREATE TABLE legacy_impressions(branch_id TEXT NOT NULL, actor_id TEXT NOT NULL, first_turn INTEGER NOT NULL,
        last_turn INTEGER NOT NULL, PRIMARY KEY(branch_id, actor_id));
      INSERT INTO legacy_impressions
        SELECT t.branch_id, l.actor_id, MIN(t.turn_number), b.state_json ->> '$.turn'
        FROM legacy_arrivals l JOIN turns t ON t.turn_id=l.turn_id JOIN branches b ON b.branch_id=t.branch_id
        GROUP BY t.branch_id, l.actor_id;`);
    excludedSpeakers = db.prepare('SELECT actor_id FROM legacy_arrivals WHERE turn_id=?');
    witnesses = witnessIndex(db, trustedStatements);
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    db.close(); throw error;
  }
  // 旧印象没有逐句来源，不能凭相似度判断哪一句可信。只隔离受影响人物的旧桶，
  // 原始切点仍可审计，新楼从过滤后的笔记重新积累，不永久封禁这个角色。
  const legacyImpressions = db.prepare('SELECT actor_id FROM legacy_impressions WHERE branch_id=? AND ? BETWEEN first_turn AND last_turn');
  const legacyPlayerDiary = db.prepare(`SELECT 1 FROM turns WHERE branch_id=? AND turn_number=?
    AND json_extract(trace_json, '$.playerNoteSource') IS NULL`);
  function stateForUse(branchId, json) {
    const state = JSON.parse(json);
    state.present = presentAtLocation(state);
    if (state.reflections?.actors) for (const row of legacyImpressions.all(branchId, state.turn)) {
      delete state.reflections.actors[row.actor_id];
    }
    const diary = state.reflections?.player;
    if ((diary?.anchors?.length || diary?.recent?.length || diary?.length) && legacyPlayerDiary.get(branchId, state.turn)) {
      state.reflections.player = { anchors: [], recent: [] };
    }
    return state;
  }
  function trustedStatements(turn) {
    if (!turn.actorResponses.some(row => !Array.isArray(row.perceptions))) return turn.actorResponses;
    const excluded = new Set(excludedSpeakers.all(turn.turnId).map(row => row.actor_id));
    return turn.actorResponses.filter(row => !excluded.has(row.actorId));
  }
  if (!existingWorkId) {
    const initState = createInitialRuntimeState(library);
    if (work) {
      initState.ledger = createInitialLedgerState(work);
      initState.uiState = createInitialUiState(work);
      initState.pendingUiReport = null;
      initState.pendingUiReceipts = [];
    }
    const initJson = JSON.stringify(initState);
    db.exec('BEGIN IMMEDIATE');
    try {
      const putMeta = db.prepare('INSERT INTO meta(key, value) VALUES (?, ?)');
      putMeta.run('workId', library.world.id);
      if (work?.anchorBase) putMeta.run('anchorBase', work.anchorBase);
      putMeta.run('workVersion', library.world.version);
      putMeta.run('activeBranchId', defaultBranchId);
      if (work?.opening?.id) putMeta.run('openingId', work.opening.id);
      if (lwRules !== undefined) putMeta.run('lwRules', lwRules);
      if (work?.manifest) putMeta.run('defaultDifficultyMode', work.manifest.defaultDifficultyMode ?? 'relaxed');
      db.prepare(`
        INSERT INTO branches(branch_id, parent_branch_id, fork_turn, revision, fg_revision, ui_revision, state_json, cycle_origin_state_json, updated_at)
        VALUES (?, NULL, NULL, ?, ?, 0, ?, ?, ?)
      `).run(defaultBranchId, initState.revision, initState.revision, initJson, initJson, now());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      db.close();
      throw error;
    }
  }
  // 旧档与仅传设定库的入口不补写推荐，也不借用当前版本作品的默认值。
  const defaultDifficultyMode = db.prepare("SELECT value FROM meta WHERE key = 'defaultDifficultyMode'").get()?.value ?? 'hardcore';

  function getActiveBranchId() {
    return db.prepare('SELECT value FROM meta WHERE key = ?').get('activeBranchId')?.value ?? defaultBranchId;
  }

  function listBranches() {
    return db.prepare(`SELECT branch_id AS branchId,parent_branch_id AS parentBranchId,fork_turn AS forkTurn,
      CAST(revision AS TEXT) AS revision,updated_at AS updatedAt,
      COALESCE((SELECT MAX(turn_number) FROM turns WHERE branch_id=b.branch_id),0) AS turnCount
      FROM branches b ORDER BY rowid`).all();
  }

  function activateBranch({ branchId, expectedRevision, targetBranchId }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (branchId !== getActiveBranchId()) throw fail('LW_BRANCH_MISMATCH', '活动分支已改变');
      const current = readBranch(branchId);
      if (String(current.revision) !== expectedRevision) throw fail('REVISION_CONFLICT', '当前分支已更新');
      if (readForeground(current)) throw fail('TURN_BUSY', '请先处理未完成的回合');
      if (!db.prepare('SELECT 1 FROM branches WHERE branch_id=?').get(targetBranchId))
        throw fail('BRANCH_NOT_FOUND', '本档当前开局中没有该分支');
      db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES ('activeBranchId',?)").run(targetBranchId);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function findSubmission(branchId, requestId) {
    const select = `SELECT turn_id AS turnId,turn_number AS turnNumber,
      json_extract(trace_json,'$.submitRequestId') AS requestId FROM turns WHERE branch_id=?`;
    return requestId === undefined ? db.prepare(`${select} ORDER BY turn_number DESC LIMIT 1`).get(branchId)
      : db.prepare(`${select} AND json_extract(trace_json,'$.submitRequestId')=?`).get(branchId, requestId);
  }

  function readForeground({ branchId, fgRevision, uiRevision }) {
    const row = db.prepare('SELECT payload FROM lw_foreground WHERE branch_id=? AND fg_revision=? AND ui_revision=?')
      .get(branchId, fgRevision, uiRevision);
    return row && JSON.parse(row.payload);
  }

  function writeForeground(row, expectedId) {
    const { id, branchId, fgRevision, uiRevision } = row;
    const result = db.prepare(`INSERT INTO lw_foreground(branch_id,attempt_id,fg_revision,ui_revision,payload)
      SELECT branch_id,?,?,?,? FROM branches WHERE branch_id=? AND COALESCE(fg_revision,revision)=? AND COALESCE(ui_revision,0)=?
      ON CONFLICT(branch_id) DO UPDATE SET attempt_id=excluded.attempt_id,fg_revision=excluded.fg_revision,
        ui_revision=excluded.ui_revision,payload=excluded.payload
      WHERE attempt_id=? OR fg_revision<>excluded.fg_revision OR ui_revision<>excluded.ui_revision`)
      .run(id, fgRevision, uiRevision, JSON.stringify(row), branchId, fgRevision, uiRevision, expectedId ?? null);
    return result.changes === 1;
  }

  function clearForeground(branchId, id) {
    db.prepare('DELETE FROM lw_foreground WHERE branch_id=? AND attempt_id=?').run(branchId, id);
  }

  function readBranch(branchId = getActiveBranchId()) {
    const row = db.prepare('SELECT * FROM branches WHERE branch_id = ?').get(branchId);
    if (!row) throw fail('BRANCH_NOT_FOUND', `不存在分支：${branchId}`);
    return {
      branchId: row.branch_id,
      parentBranchId: row.parent_branch_id,
      forkTurn: row.fork_turn,
      revision: row.revision,
      fgRevision: row.fg_revision ?? row.revision,
      uiRevision: row.ui_revision ?? 0,
      state: stateForUse(branchId, row.state_json),
      cycleOriginState: row.cycle_origin_state_json ? JSON.parse(row.cycle_origin_state_json) : null,
      updatedAt: row.updated_at,
    };
  }

  function readState(branchId = getActiveBranchId()) {
    return readBranch(branchId).state;
  }

  function readSessionDifficultyMode(branchId = getActiveBranchId()) {
    readBranch(branchId);
    const row = db.prepare('SELECT mode FROM difficulty_settings WHERE scope = ?').get(`session:${branchId}`);
    return row ? normalizeDifficultyMode(row.mode) : null;
  }

  function getDifficultyMode({ scope = 'session', branchId = getActiveBranchId() } = {}) {
    if (scope !== 'session' && scope !== 'global') throw fail('LW_DIFFICULTY_SCOPE_INVALID', 'scope 须为 session 或 global');
    if (scope === 'session') {
      const sessionMode = readSessionDifficultyMode(branchId);
      if (sessionMode !== null) return sessionMode;
    }
    const row = db.prepare('SELECT mode FROM difficulty_settings WHERE scope = ?').get('global');
    return normalizeDifficultyMode(row?.mode ?? defaultDifficultyMode);
  }

  function setDifficultyMode(mode, { scope = 'session', branchId = getActiveBranchId() } = {}) {
    normalizeDifficultyMode(mode);
    if (scope !== 'session' && scope !== 'global') throw fail('LW_DIFFICULTY_SCOPE_INVALID', 'scope 须为 session 或 global');
    if (scope === 'session') readBranch(branchId);
    db.prepare('INSERT INTO difficulty_settings(scope, mode) VALUES (?, ?) ON CONFLICT(scope) DO UPDATE SET mode = excluded.mode')
      .run(scope === 'global' ? 'global' : `session:${branchId}`, mode);
    return mode;
  }

  /** Trainer 仍使用作品字段与既有硬账执行器，不接受任意 State 路径。 */
  function applyTrainerLedgerPatch({ branchId = getActiveBranchId(), actorOrTarget, patch }) {
    if (!work || actorOrTarget !== 'world') {
      return { ok: false, code: 'TRAINER_TARGET_DENIED', message: '当前 Store 只支持作品声明的 world 硬账' };
    }
    const branch = readBranch(branchId);
    const fields = work.ledger?.fields ?? {};
    const keys = [...new Set([...Object.keys(patch?.set ?? {}), ...Object.keys(patch?.delta ?? {})])];
    if (keys.some(key => !Object.hasOwn(fields, key) || fields[key].mode === 'ai')) {
      return { ok: false, code: 'TRAINER_FIELD_DENIED', message: '只能修改作品声明的硬账字段' };
    }
    const before = structuredClone(branch.state.ledger ?? {});
    const applied = applyLedgerChanges(work, before, patch);
    if (!applied.ok) return applied;
    const state = { ...branch.state, ledger: applied.ledger, trainerAssisted: true, revision: branch.revision + 1 };
    db.prepare('UPDATE branches SET revision = ?, fg_revision = ?, state_json = ?, updated_at = ? WHERE branch_id = ?')
      .run(state.revision, state.revision, JSON.stringify(state), now(), branchId);
    return { ok: true, before, after: structuredClone(applied.ledger), trainerAssisted: true };
  }

  function restoreTrainerLedger({ branchId = getActiveBranchId(), actorOrTarget, before, after }) {
    if (!work || actorOrTarget !== 'world') {
      return { ok: false, code: 'TRAINER_TARGET_DENIED', message: '当前 Store 只支持作品声明的 world 硬账' };
    }
    const current = readState(branchId).ledger ?? {};
    const changed = Object.keys(after).filter(key => !isDeepStrictEqual(before[key], after[key]));
    if (changed.some(key => !isDeepStrictEqual(current[key], after[key]))) {
      return { ok: false, code: 'TRAINER_UNDO_CONFLICT', message: '修改过的字段已被后续操作改变，不能覆盖回撤' };
    }
    const set = Object.fromEntries(changed.map(key => [key, before[key]]));
    return applyTrainerLedgerPatch({ branchId, actorOrTarget, patch: { set } });
  }

  function readActorModelBindings(branchId = getActiveBranchId()) {
    const row = db.prepare('SELECT actor_models_json FROM branches WHERE branch_id=?').get(branchId);
    if (!row) throw fail('BRANCH_NOT_FOUND', `不存在分支：${branchId}`);
    let bindings;
    try { bindings = JSON.parse(row.actor_models_json); }
    catch { throw fail('LW_MODEL_INVALID', '存档演员通道配置无法解析'); }
    if (!bindings || typeof bindings !== 'object' || Array.isArray(bindings)) throw fail('LW_MODEL_INVALID', '存档演员通道映射无效');
    return bindings;
  }

  // Never transfer an absent roaming actor's grant to a future reuse of its ID.
  function inheritActorBindings(source, target, state) {
    const bindings = readActorModelBindings(source);
    for (const id of Object.keys(bindings)) {
      if (!library.index.charactersById.has(id) && !Object.hasOwn(state.roamingActors ?? {}, id)) delete bindings[id];
    }
    db.prepare('UPDATE branches SET actor_models_json=? WHERE branch_id=?').run(JSON.stringify(bindings), target);
  }

  function changeContext({ branchId, expectedRevision }, change) {
    if (typeof branchId !== 'string' || !branchId || !Number.isSafeInteger(expectedRevision))
      throw fail('LW_CONTEXT_INPUT', '须指定分支与当前修订');
    db.exec('BEGIN IMMEDIATE');
    try {
      const branch = readBranch(branchId);
      if (branch.revision !== expectedRevision) throw fail('REVISION_CONFLICT', '分支已变化，请刷新后重试');
      if (readForeground(branch)) throw fail('TURN_BUSY', '有待恢复的生成，不能更改上下文');
      const changed = change();
      const revision = changed ? bumpRevision(branchId, false) : branch.revision;
      db.exec('COMMIT');
      return { branchId, revision, changed };
    } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
  }

  function saveActorModelBindings(options, bindings) {
    return changeContext(options, () => {
      const json = JSON.stringify(bindings);
      return db.prepare('UPDATE branches SET actor_models_json=? WHERE branch_id=? AND actor_models_json<>?')
        .run(json, options.branchId, json).changes === 1;
    });
  }

  function setTurnHiddenFromContext(options) {
    const { branchId, turnNumber, hiddenFromContext, turnId } = options;
    if (!Number.isSafeInteger(turnNumber) || turnNumber < 1 || typeof hiddenFromContext !== 'boolean')
      throw fail('LW_CONTEXT_INPUT', '隐藏楼层需要正整数楼号和布尔值');
    return changeContext(options, () => {
      const row = db.prepare('SELECT turn_id, hidden_from_context FROM turns WHERE branch_id=? AND turn_number=?').get(branchId, turnNumber);
      if (!row || (turnId !== undefined && turnId !== row.turn_id)) throw fail('TURN_NOT_FOUND', '当前分支没有该楼');
      if (Boolean(row.hidden_from_context) === hiddenFromContext) return false;
      db.prepare('UPDATE turns SET hidden_from_context=? WHERE turn_id=?').run(Number(hiddenFromContext), row.turn_id);
      verifiedThrough.delete(branchId);
      return true;
    });
  }

  function hasHiddenTurns(branchId) {
    return !!db.prepare('SELECT 1 FROM turns WHERE branch_id=? AND hidden_from_context=1 LIMIT 1').get(branchId);
  }

  // Reading and book export never need the cast's private statements or request traces.
  function readStoryHead(branchId) {
    return db.prepare(`SELECT revision, COALESCE((SELECT MAX(turn_number) FROM turns WHERE branch_id=?),0) AS turnCount
      FROM branches WHERE branch_id=?`).get(branchId, branchId);
  }
  function readStoryTurns({ branchId = getActiveBranchId(), limit = -1, beforeTurn = Number.MAX_SAFE_INTEGER } = {}) {
    return db.prepare(`SELECT turn_id AS turnId, turn_number AS turnNumber, input_text AS inputText,
      narrative_text AS narrativeText, hidden_from_context AS hiddenFromContext FROM turns
      WHERE branch_id=? AND turn_number<? ORDER BY turn_number DESC LIMIT ?`).all(branchId, beforeTurn, limit).reverse();
  }

  function readRecentTurns({ branchId = getActiveBranchId(), limit = 12, beforeTurn = Number.MAX_SAFE_INTEGER, contextOnly = false } = {}) {
    const rows = db.prepare(`
      SELECT turn_id, branch_id, turn_number, revision, input_text, narrative_text, tier, hidden_from_context,
        arbiter_json, actors_json, trace_json, created_at
      FROM turns WHERE branch_id = ? AND turn_number < ? ${contextOnly ? 'AND hidden_from_context=0' : ''} ORDER BY turn_number DESC LIMIT ?
    `).all(branchId, beforeTurn, limit);
    return rows.reverse().map(r => ({
      ...(r.hidden_from_context && { hiddenFromContext: true }),
      turnId: r.turn_id,
      branchId: r.branch_id,
      turnNumber: r.turn_number,
      revision: r.revision,
      inputText: r.input_text,
      narrativeText: r.narrative_text,
      tier: r.tier,
      arbiter: r.arbiter_json ? JSON.parse(r.arbiter_json) : null,
      actorResponses: r.actors_json ? JSON.parse(r.actors_json) : [],
      trace: publicTrace(r.trace_json),
      createdAt: r.created_at,
    }));
  }

  /**
   * 按阶梯式窗口读取当前世次的正史楼层，保障连续 10–20 轮对话历史前缀 100% 字节稳定。
   */
  function readSteppedTurns({ branchId = getActiveBranchId(), maxWindow = 20, stepTrim = 10, ledgerTraceOnly = false } = {}) {
    const total = db.prepare(`SELECT COALESCE(MAX(turn_number), 0) -
      (SELECT count(*) FROM turns WHERE branch_id=? AND hidden_from_context=1) AS total
      FROM turns WHERE branch_id=?`).get(branchId, branchId).total;
    let startIndex = total <= maxWindow ? 0 : Math.min((Math.floor((total - maxWindow - 1) / stepTrim) + 1) * stepTrim, total);
    if (ledgerTraceOnly && startIndex) {
      const cut = db.prepare(`SELECT turn_number AS n FROM turns WHERE branch_id=? AND hidden_from_context=0
        ORDER BY turn_number DESC LIMIT 1 OFFSET ?`).get(branchId, total - startIndex).n;
      const version = dataVersion.get().data_version;
      if (version !== generation) { verifiedThrough.clear(); generation = version; }
      let through = verifiedThrough.get(branchId) ?? 0;
      const pending = db.prepare(`SELECT turn_number,${validSource('turns')} AS verified FROM turns
        WHERE branch_id=? AND turn_number>? AND turn_number<=? AND hidden_from_context=0
        ORDER BY turn_number LIMIT ?`);
      while (through < cut) {
        const block = pending.all(branchId, through, cut, stepTrim);
        const blocked = block.find(row => !row.verified ||
          readChroniclerState({ branchId, turnNumber: row.turn_number }).status === 'failed');
        if (blocked || !block.length) {
          // Keep the incomplete block verbatim. Never grow the prompt without bound.
          const oldest = db.prepare(`SELECT turn_number FROM turns WHERE branch_id=? AND hidden_from_context=0
            ORDER BY turn_number DESC LIMIT 1 OFFSET ?`).get(branchId, maxWindow + stepTrim);
          if (!blocked || oldest && blocked.turn_number <= oldest.turn_number)
            throw fail('HISTORY_SOURCE_PENDING', '旧楼原文或场记还不能核实，已保留原文，请先核对存档或补记。');
          startIndex = Math.max(0, total - maxWindow - stepTrim);
          break;
        }
        through = block.at(-1).turn_number;
        verifiedThrough.set(branchId, through);
      }
    }
    const rows = db.prepare(`
      SELECT turn_id, branch_id, turn_number, revision, input_text, narrative_text, tier,
        arbiter_json, actors_json, ${ledgerTraceOnly ? `CASE WHEN json_type(trace_json,'$.ledgerReceipt')='object'
          THEN json_object('ledgerReceipt',json_extract(trace_json,'$.ledgerReceipt'),
            'sceneScope',json_extract(trace_json,'$.sceneScope'),
            'advanceMinutes',json_extract(trace_json,'$.advanceMinutes'))
          ELSE json_object('ledgerChanges',json_extract(trace_json,'$.ledgerChanges'),
            'ledgerRejected',json_extract(trace_json,'$.ledgerRejected'),
            'sceneScope',json_extract(trace_json,'$.sceneScope'),
            'advanceMinutes',json_extract(trace_json,'$.advanceMinutes')) END` : 'trace_json'} AS trace_json, created_at
      FROM turns WHERE branch_id = ? AND hidden_from_context=0 ORDER BY turn_number DESC LIMIT ?
    `).all(branchId, total - startIndex).reverse().map(r => ({
      turnId: r.turn_id,
      branchId: r.branch_id,
      turnNumber: r.turn_number,
      revision: r.revision,
      inputText: r.input_text,
      narrativeText: r.narrative_text,
      tier: r.tier,
      arbiter: r.arbiter_json ? JSON.parse(r.arbiter_json) : null,
      actorResponses: r.actors_json ? JSON.parse(r.actors_json) : [],
      trace: publicTrace(r.trace_json),
      createdAt: r.created_at,
    }));
    return { startIndex, omittedCount: startIndex, turns: rows };
  }

  function readTurnByNumber({ branchId = getActiveBranchId(), turnNumber }) {
    const r = db.prepare('SELECT * FROM turns WHERE branch_id = ? AND turn_number = ?').get(branchId, turnNumber);
    if (!r) return null;
    return {
      ...(r.hidden_from_context && { hiddenFromContext: true }),
      turnId: r.turn_id,
      branchId: r.branch_id,
      turnNumber: r.turn_number,
      revision: r.revision,
      inputText: r.input_text,
      narrativeText: r.narrative_text,
      tier: r.tier,
      arbiter: r.arbiter_json ? JSON.parse(r.arbiter_json) : null,
      actorResponses: r.actors_json ? JSON.parse(r.actors_json) : [],
      trace: publicTrace(r.trace_json),
      createdAt: r.created_at,
    };
  }

  function readVisibleTurn({ branchId = getActiveBranchId(), turnNumber, viewer, beforeTurn = Number.MAX_SAFE_INTEGER }) {
    if (!Number.isSafeInteger(turnNumber) || turnNumber < 1 || turnNumber >= beforeTurn) return null;
    if (viewer?.role === 'actor') {
      const row = db.prepare('SELECT turn_id, actors_json FROM turns WHERE branch_id=? AND turn_number=? AND hidden_from_context=0').get(branchId, turnNumber);
      if (!row) return null;
      const actorResponses = trustedStatements({ turnId: row.turn_id, actorResponses: JSON.parse(row.actors_json ?? '[]') });
      const own = actorHistory({ actorResponses }, viewer.actorId);
      return own && { turnNumber, ...own };
    }
    if (!['narrator', 'arbiter', 'chronicler', 'player'].includes(viewer?.role)) return null;
    const row = db.prepare('SELECT input_text, narrative_text, actors_json, hidden_from_context FROM turns WHERE branch_id=? AND turn_number=?').get(branchId, turnNumber);
    if (row?.hidden_from_context && viewer.role !== 'player') return null;
    if (!row) return null;
    const narrativeText = viewer.role === 'player' ? row.narrative_text
      : witnessedText(row.narrative_text, JSON.parse(row.actors_json ?? '[]') ?? []);
    return { turnNumber, playerInput: row.input_text, narrativeText, ...(row.hidden_from_context && { hiddenFromContext: true }) };
  }

  // 仅准备主笔的公开切窗线索；缺口、旧修订、已被推翻的笔记不充当摘要。
  function narratorSources({ branchId, from, through }) {
    return db.prepare(`SELECT t.turn_id, t.turn_number, t.revision, n.note_id, n.summary
      FROM turns t CROSS JOIN chronicle_notes n ON n.branch_id=t.branch_id AND n.source_turn_id=t.turn_id
        AND n.turn_number=t.turn_number AND n.source_revision=t.revision
      WHERE t.branch_id=? AND t.hidden_from_context=0 AND t.turn_number BETWEEN ? AND ? AND n.visibility IN ('player','public') AND n.status='active'
        AND ${validSource('t')}
        AND (n.visibility='public' OR instr(t.narrative_text, n.summary)>0)
        AND EXISTS (SELECT 1 FROM background_ops op WHERE op.branch_id=t.branch_id AND op.source_turn_id=t.turn_id
          AND op.status='settled' AND op.settlement_mode='full')
      ORDER BY t.turn_number, n.rowid`).all(branchId, from, through);
  }

  function readTurnState({ branchId = getActiveBranchId(), turnNumber }) {
    const row = db.prepare('SELECT state_snapshot_json FROM turns WHERE branch_id = ? AND turn_number = ?').get(branchId, turnNumber);
    return row?.state_snapshot_json ? stateForUse(branchId, row.state_snapshot_json) : null;
  }

  /**
   * 当后台场记在当前前台回合读取快照后、提交前落账时，把前台确定性字段合并到最新库态，
   * 绝不拿旧整包覆盖后台刚落账的 dynamicEntries / roamingActors / attitudes / growthLog / reflections / acquiredKnowledge。
   */
  function mergeForegroundOntoLatest(latestState, fgState, baseState = null, goals = []) {
    if (work?.scheduleGoals && baseState && latestState.time !== baseState.time) {
      const combinedTime = fgState.time + latestState.time - baseState.time;
      const day = Math.floor(combinedTime / 1440);
      for (const ch of library.characters.fixed) {
        const actor = fgState.actors[ch.id];
        const pending = actor?.pendingGoal ?? baseState.actors[ch.id]?.pendingGoal;
        const crossed = ch.schedule.some(s => s.goal && combinedTime >= day * 1440 + s.atMinute
          && !actor.scheduleDone.includes(`${s.id}@d${day}`));
        if (crossed || pending || (actor?.lastGoal && day !== Math.floor(fgState.time / 1440))) {
          throw fail('REVISION_CONFLICT', '即时操作改变了当班时刻，请按最新作品时间重试');
        }
      }
    }
    for (const { actorId, clockId } of goals) {
      const dependencies = state => {
        const actor = state.actors[actorId];
        return [state.time, state.phase, state.locationId, actor.locationId, actor.condition, actor.scheduleDone,
          actor.pendingGoal, actor.activeStageId, actor.activeOverlays, state.clocks[clockId]];
      };
      if (!isDeepStrictEqual(dependencies(baseState), dependencies(latestState))) {
        throw fail('REVISION_CONFLICT', '人物决定所依据的时刻、班次或局势已改变，请按最新状态重试');
      }
    }
    const merged = structuredClone(latestState);
    merged.time = baseState ? latestState.time + (fgState.time - baseState.time) : fgState.time;
    if (!baseState || fgState.phase !== baseState.phase) merged.phase = fgState.phase;
    merged.locationId = fgState.locationId;
    if (fgState.localPoint) merged.localPoint = fgState.localPoint;
    else delete merged.localPoint;
    merged.present = [...(fgState.present ?? [])];
    if (fgState.contactVersion) merged.contactVersion = fgState.contactVersion;
    if (baseState && fgState.locationId === baseState.locationId) {
      // 只合入后台真正新增的席位，不从同址全员推断接触。
      for (const id of latestState.present) {
        if (baseState.present.includes(id) || merged.present.includes(id)) continue;
        const actor = fgState.actors[id] ?? fgState.roamingActors?.[id]?.runtime;
        const prior = baseState.actors[id] ?? baseState.roamingActors?.[id]?.runtime;
        if (actor?.contactPausedAt === fgState.locationId && prior?.contactPausedAt !== fgState.locationId) continue;
        merged.present.push(id);
      }
    }
    merged.completedEvents = [...new Set([...(latestState.completedEvents ?? []), ...(fgState.completedEvents ?? [])])];
    merged.triggeredOnce = [...new Set([...(latestState.triggeredOnce ?? []), ...(fgState.triggeredOnce ?? [])])];
    merged.cooldowns = { ...(latestState.cooldowns ?? {}), ...(fgState.cooldowns ?? {}) };

    // 主笔只补了一句现场征兆时，不得把场记刚消解的危机连同旧进度一起写回。
    for (const [cid, fgClk] of Object.entries(fgState.clocks ?? {})) {
      const baseClk = baseState?.clocks?.[cid];
      if (isDeepStrictEqual(baseClk, fgClk)) continue;
      const def = library.index.clocksById.get(cid);
      if (baseClk && def?.warningAt) {
        const latest = merged.clocks[cid];
        if (fgClk.warning && isDeepStrictEqual({ ...baseClk, warning: fgClk.warning }, fgClk)) {
          if (latest.current > 0 && !latest.completedOnce && isDeepStrictEqual(latest.cause, fgClk.cause)) {
            latest.warning = { ...fgClk.warning, minute: merged.time };
          }
          continue;
        }
        if (!isDeepStrictEqual(baseClk, latest)) {
          throw fail('REVISION_CONFLICT', '写作期间风险进度已改变，请按最新局势重试');
        }
        if (fgClk.completedOnce && !baseClk.completedOnce) {
          const event = library.index.entriesById.get(def.onCompleteEventId);
          const gate = state => [state.time, state.phase, state.locationId, state.cooldowns?.[event.id],
            state.triggeredOnce.includes(event.id), ...[...event.requires, ...event.blocks].map(id => state.completedEvents.includes(id)),
            ...Object.keys(event.requiresLedger ?? {}).map(key => state.ledger?.[key]),
            ...Object.keys(event.requiresClocks ?? {}).map(id => state.clocks[id]?.current)];
          if (!isDeepStrictEqual(gate(baseState), gate(latestState))) {
            throw fail('REVISION_CONFLICT', '写作期间事件条件已改变，请按最新局势重试');
          }
        }
      }
      merged.clocks[cid] = structuredClone(fgClk);
    }

    // 合并固定人物的前台位置与日程完成标记，保留后台成长/态度记录
    merged.actors = merged.actors ?? {};
    for (const [id, fgActor] of Object.entries(fgState.actors ?? {})) {
      if (!merged.actors[id]) {
        merged.actors[id] = structuredClone(fgActor);
      } else {
        const baseActor = baseState?.actors?.[id];
        for (const key of ['pendingGoal', 'lastGoal', 'contactPausedAt', 'localPoint', 'knownNames']) {
          if (isDeepStrictEqual(baseActor?.[key], fgActor[key])) continue;
          if (fgActor[key]) merged.actors[id][key] = structuredClone(fgActor[key]);
          else delete merged.actors[id][key];
        }
        if (!baseState || fgActor.locationId !== baseActor?.locationId) {
          merged.actors[id].locationId = fgActor.locationId;
        }
        merged.actors[id].scheduleDone = [...new Set([...(merged.actors[id].scheduleDone ?? []), ...(fgActor.scheduleDone ?? [])])];
        const day = Math.floor(merged.time / 1440);
        merged.actors[id].scheduleDone = merged.actors[id].scheduleDone.filter(key => {
          const match = String(key).match(/@d(\d+)$/u);
          return !match || Number(match[1]) >= day;
        });
        if (fgActor.activeStageId !== baseActor?.activeStageId) {
          merged.actors[id].activeStageId = fgActor.activeStageId;
          merged.actors[id].stageHistory = structuredClone(fgActor.stageHistory);
        }
        if (fgActor.condition !== undefined && fgActor.condition !== baseActor?.condition) {
          merged.actors[id].condition = fgActor.condition;
        }
      }
    }

    // 按真实 runtime.locationId 合并前台路人移动，保留后台新建路人与新补档；新落脚在当前地点的后台路人并入 present
    merged.roamingActors = merged.roamingActors ?? {};
    for (const [id, fgRoam] of Object.entries(fgState.roamingActors ?? {})) {
      if (!merged.roamingActors[id] && fgRoam.runtime.lastRecallTurn === fgState.turn) {
        merged.roamingActors[id] = structuredClone(fgRoam);
        if (fgState.reflections?.actors?.[id]) merged.reflections.actors[id] = structuredClone(fgState.reflections.actors[id]);
      }
      const targetRoam = merged.roamingActors[id];
      if (!targetRoam?.runtime || !fgRoam?.runtime) continue;
      const baseLoc = baseState?.roamingActors?.[id]?.runtime?.locationId;
      const fgLoc = fgRoam.runtime.locationId;
      if (fgRoam.playerAliases) targetRoam.playerAliases = structuredClone(fgRoam.playerAliases);
      if (fgRoam.runtime.knownNames) targetRoam.runtime.knownNames = structuredClone(fgRoam.runtime.knownNames);
      if (fgRoam.runtime.localPoint) targetRoam.runtime.localPoint = fgRoam.runtime.localPoint;
      else delete targetRoam.runtime.localPoint;
      if (fgRoam.runtime.contactPausedAt) targetRoam.runtime.contactPausedAt = fgRoam.runtime.contactPausedAt;
      else delete targetRoam.runtime.contactPausedAt;
      if (!baseState ? fgLoc !== targetRoam.runtime.locationId : fgLoc !== baseLoc) {
        targetRoam.runtime.locationId = fgLoc;
      }
      for (const key of ['interactionCount', 'lastInteractionAtMinute', 'lastInteractionAtTurn', 'lastPresentAtMinute']) {
        if (fgRoam.runtime[key] !== undefined) targetRoam.runtime[key] = Math.max(targetRoam.runtime[key] ?? 0, fgRoam.runtime[key]);
      }
      if (fgRoam.tier === 'recurring') {
        targetRoam.tier = 'recurring';
        targetRoam.growth ??= structuredClone(fgRoam.growth);
        targetRoam.runtime.attitudes.player ??= structuredClone(fgRoam.runtime.attitudes.player);
      }
    }
    for (const [id, old] of Object.entries(baseState?.roamingActors ?? {})) {
      if (fgState.roamingActors?.[id] || !isDeepStrictEqual(merged.roamingActors[id], old)) continue;
      const pending = fgState.pendingArchives?.find(row => row.kind === 'roaming' && row.itemId === id);
      if (pending && (!isDeepStrictEqual(merged.reflections?.actors?.[id], baseState.reflections?.actors?.[id])
        || !isDeepStrictEqual(merged.acquiredKnowledge?.actors?.[id], baseState.acquiredKnowledge?.actors?.[id]))) continue;
      delete merged.roamingActors[id];
      delete merged.reflections?.actors?.[id];
      delete merged.acquiredKnowledge?.actors?.[id];
    }
    merged.present = presentAtLocation(merged);

    // 合并玩家当轮前台获知条目，保留后台场记写入的全部玩家与演员知情权
    merged.acquiredKnowledge = merged.acquiredKnowledge ?? { player: {}, actors: {} };
    for (const target of ['player', ...Object.keys(fgState.acquiredKnowledge?.actors ?? {})]) {
      const source = target === 'player' ? fgState.acquiredKnowledge.player : fgState.acquiredKnowledge.actors[target];
      const dest = target === 'player' ? (merged.acquiredKnowledge.player ??= {}) : (merged.acquiredKnowledge.actors[target] ??= {});
      for (const [id, record] of Object.entries(source ?? {})) {
        if (!dest[id] || (!isCurrentKnowledgeVerified(dest[id]) && isCurrentKnowledgeVerified(record))) dest[id] = structuredClone(record);
        dest[id].sameSceneInjections = Math.max(dest[id].sameSceneInjections ?? 0, record.sameSceneInjections ?? 0);
        if (record.lastInjectionAtTurn !== undefined) dest[id].lastInjectionAtTurn = Math.max(dest[id].lastInjectionAtTurn ?? 0, record.lastInjectionAtTurn);
      }
    }
    merged.dynamicEntries ??= {};
    for (const [id, entry] of Object.entries(baseState?.dynamicEntries ?? {})) {
      if (!fgState.dynamicEntries?.[id] && isDeepStrictEqual(merged.dynamicEntries[id], entry)) delete merged.dynamicEntries[id];
    }
    for (const [id, entry] of Object.entries(fgState.dynamicEntries ?? {})) {
      const latest = merged.dynamicEntries[id];
      if (!latest || isDeepStrictEqual(latest, baseState?.dynamicEntries?.[id])) merged.dynamicEntries[id] = structuredClone(entry);
      else latest.lastHitAtTurn = Math.max(latest.lastHitAtTurn ?? 0, entry.lastHitAtTurn ?? 0);
    }
    merged.pendingArchives = (fgState.pendingArchives ?? []).filter(item => item.kind === 'dynamic'
      ? !merged.dynamicEntries[item.itemId] : item.kind !== 'roaming' || !merged.roamingActors[item.itemId]);
    merged.sceneTraces = mergeChangedKeys(latestState.sceneTraces, fgState.sceneTraces, baseState?.sceneTraces);
    merged.lastMaintenanceDay = Math.max(latestState.lastMaintenanceDay ?? 0, fgState.lastMaintenanceDay ?? 0);
    return merged;
  }

  // 以回合读到的基态为准，只覆盖前景真正修改的键；JSON 字段整体作为一个硬账字段。
  function mergeChangedKeys(latest, foreground, base, { ledger = false } = {}) {
    const merged = structuredClone(latest ?? {});
    const keys = new Set([...Object.keys(base ?? {}), ...Object.keys(foreground ?? {})]);
    for (const key of keys) {
      const foregroundHas = Object.hasOwn(foreground ?? {}, key);
      const baseHas = Object.hasOwn(base ?? {}, key);
      const changed = foregroundHas !== baseHas || !isDeepStrictEqual(foreground?.[key], base?.[key]);
      if (!changed) continue;
      const concurrentChange = Object.hasOwn(latest ?? {}, key) !== baseHas
        || !isDeepStrictEqual(latest?.[key], base?.[key]);
      if (ledger && concurrentChange && work?.ledger?.fields?.[key]?.mode === 'hard') {
        throw fail('CONCURRENT_LEDGER_CONFLICT', `前景与已落盘操作同时修改硬账字段 ${key}，已拒绝失效前景提交`);
      }
      if (foregroundHas) merged[key] = structuredClone(foreground[key]);
      else delete merged[key];
    }
    return merged;
  }

  function commitForegroundTurn({
    branchId = getActiveBranchId(),
    expectedRevision,
    expectedFgRevision = expectedRevision,
    expectedUiRevision = null,
    uiStateModified = false,
    pendingReportCleared = false,
    consumedReceiptIds = [],
    turnId,
    inputText,
    narrativeText,
    tier,
    arbiter,
    actorResponses,
    nextState,
    baseState = null,
    trace,
  }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const branch = readBranch(branchId);
      const onlyBackgroundAdvanced = branch.revision !== expectedRevision
        && branch.revision > expectedRevision && branch.fgRevision === expectedFgRevision;
      if (branch.revision !== expectedRevision && !onlyBackgroundAdvanced) {
        db.exec('ROLLBACK');
        throw fail('REVISION_CONFLICT', `前景提交版本冲突：期望 ${expectedRevision}，实际 ${branch.revision}`);
      }
      const nextRevision = branch.revision + 1;
      const lastTurn = db.prepare('SELECT MAX(turn_number) AS m FROM turns WHERE branch_id = ?').get(branchId)?.m ?? 0;
      const turnNumber = lastTurn + 1;
      const uiAdvancedConcurrently = expectedUiRevision !== null && branch.uiRevision !== expectedUiRevision;
      const committedState = onlyBackgroundAdvanced || uiAdvancedConcurrently
        ? mergeForegroundOntoLatest(branch.state, nextState, baseState, trace?.scheduleGoals)
        : structuredClone(nextState);
      if (baseState) {
        if (nextState.ledger !== undefined) committedState.ledger = mergeChangedKeys(branch.state.ledger, nextState.ledger, baseState.ledger, { ledger: true });
        if (nextState.uiState !== undefined) committedState.uiState = mergeChangedKeys(branch.state.uiState, nextState.uiState, baseState.uiState);
      } else if (uiAdvancedConcurrently && !uiStateModified) {
        committedState.uiState = structuredClone(branch.state.uiState);
      }
      const consumed = new Set(consumedReceiptIds);
      committedState.pendingUiReceipts = (branch.state.pendingUiReceipts ?? []).filter(r => !consumed.has(r.receiptId));
      if ((branch.state.pendingUiReceipts ?? []).length > 0) {
        committedState.pendingUiReport = [...committedState.pendingUiReceipts].reverse()
          .find(r => r.report !== undefined && r.report !== null)?.report ?? null;
      } else if (pendingReportCleared && (!uiAdvancedConcurrently
        || isDeepStrictEqual(branch.state.pendingUiReport, baseState?.pendingUiReport))) {
        committedState.pendingUiReport = null;
      } else {
        committedState.pendingUiReport = structuredClone(branch.state.pendingUiReport ?? null);
      }
      committedState.revision = nextRevision;
      if (branch.state.trainerAssisted || nextState.trainerAssisted) committedState.trainerAssisted = true;
      committedState.turn = turnNumber;
      commitments.expire(branchId, turnNumber, committedState.time);
      if (onlyBackgroundAdvanced || uiAdvancedConcurrently) {
        enforceHotLimits(committedState, new Set((actorResponses ?? []).map(row => row.actorId)));
      }
      flushArchives(branchId, committedState);
      const snapshotJson = JSON.stringify(committedState);

      const actorJson = JSON.stringify(actorResponses ?? []);
      db.prepare(`
        INSERT INTO turns(turn_id, branch_id, turn_number, revision, input_text, narrative_text, tier, arbiter_json, actors_json, trace_json, state_snapshot_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        turnId,
        branchId,
        turnNumber,
        nextRevision,
        inputText,
        narrativeText,
        tier,
        arbiter ? JSON.stringify(arbiter) : null,
        actorJson,
        JSON.stringify({ ...trace, historyProof: stamp(branchId, turnId, turnNumber, nextRevision, inputText, narrativeText) }),
        snapshotJson,
        now(),
      );

      witnesses.index({ branch_id: branchId, turn_id: turnId, turn_number: turnNumber, revision: nextRevision, actors_json: actorJson });
      db.prepare('UPDATE branches SET revision = ?, fg_revision = ?, state_json = ?, updated_at = ? WHERE branch_id = ?')
        .run(nextRevision, nextRevision, snapshotJson, now(), branchId);

      db.prepare('DELETE FROM lw_foreground WHERE branch_id=?').run(branchId);
      db.exec('COMMIT');
      return { branchId, turnId, turnNumber, revision: nextRevision, state: committedState };
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw err;
    }
  }

  /**
   * 场记（后台）受控提交：严格核对 revision fence，版本一旦变动自动 discarded，不写脏新状态。
   * 落账成功时推进 revision（但不改动 fg_revision），既防止被下一轮前台静默覆盖，也不打断并行读取的前台合理合并。
   */
  function commitChroniclerUpdate({
    branchId = getActiveBranchId(),
    expectedRevision,
    opId,
    turnNumber,
    sourceTurnId,
    nextState,
    baseState = null,
    notes = [],
    supersededNoteIds = [],
    heardThisTurn = [],
    commitmentEvents = [],
    detail = null,
    historical = false,
  }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const branch = readBranch(branchId);
      if (branch.revision !== expectedRevision) {
        db.prepare(`
          INSERT OR REPLACE INTO background_ops(op_id, branch_id, expected_revision, status, detail_json, updated_at, turn_number, source_turn_id, settlement_mode)
          VALUES (?, ?, ?, 'discarded', ?, ?, ?, ?, ?)
        `).run(opId, branchId, expectedRevision, JSON.stringify({ reason: 'revision_fence', actualRevision: branch.revision }), now(),
          turnNumber, sourceTurnId ?? null, historical ? 'notes_only' : 'full');
        db.exec('COMMIT');
        return { status: 'discarded', reason: 'revision_fence', expectedRevision, actualRevision: branch.revision };
      }

      const nextRevision = branch.revision + 1;
      let persistedState = structuredClone(nextState);
      if (historical) {
        // 晚轮重算只补历史笔记及知情权，不回滚已推进的地点、时钟或人物状态。
        persistedState = structuredClone(branch.state);
        for (const target of ['player', ...Object.keys(nextState.acquiredKnowledge?.actors ?? {})]) {
          const source = target === 'player' ? nextState.acquiredKnowledge?.player : nextState.acquiredKnowledge?.actors?.[target];
          const dest = target === 'player' ? persistedState.acquiredKnowledge.player : (persistedState.acquiredKnowledge.actors[target] ??= {});
          for (const [id, record] of Object.entries(source ?? {})) {
            if (!dest[id] || (!isCurrentKnowledgeVerified(dest[id]) && isCurrentKnowledgeVerified(record))) dest[id] = structuredClone(record);
          }
        }
      }
      // 保留期间玩家可能通过 saveUiState 写入的最新 UI 自治抽屉状态与实时硬账，避免后台场记覆盖面板改动
      if (branch.state.uiState !== undefined) {
        persistedState.uiState = structuredClone(branch.state.uiState);
      }
      if (branch.state.pendingUiReport !== undefined) {
        persistedState.pendingUiReport = structuredClone(branch.state.pendingUiReport);
      }
      persistedState.pendingUiReceipts = structuredClone(branch.state.pendingUiReceipts ?? []);
      if (baseState && !historical) {
        // 即时动作同样可推进时间与事件：场记不能拿启动前的世界字段覆盖已经结清的效果。
        persistedState.time = branch.state.time + (nextState.time - baseState.time);
        if (branch.state.phase !== baseState.phase) persistedState.phase = branch.state.phase;
        persistedState.completedEvents = [...new Set([...(branch.state.completedEvents ?? []), ...(nextState.completedEvents ?? [])])];
        persistedState.triggeredOnce = [...new Set([...(branch.state.triggeredOnce ?? []), ...(nextState.triggeredOnce ?? [])])];
      }
      if (work?.ledger?.fields && branch.state.ledger && persistedState.ledger) {
        for (const [k, def] of Object.entries(work.ledger.fields)) {
          if (def.mode === 'hard' && Object.prototype.hasOwnProperty.call(branch.state.ledger, k)) {
            persistedState.ledger[k] = structuredClone(branch.state.ledger[k]);
          }
        }
      }
      persistedState.revision = nextRevision;
      persistedState.turn = branch.state.turn; // 后台结算绝不虚增回合号
      flushArchives(branchId, persistedState);
      const persistedJson = JSON.stringify(persistedState);
      db.prepare('UPDATE branches SET revision = ?, state_json = ?, updated_at = ? WHERE branch_id = ?')
        .run(nextRevision, persistedJson, now(), branchId);
      // 同步刷新本轮切点快照，使分叉继承该轮已验收的后台状态
      if (!historical) {
        // 场记按原楼工作。等待期间新面板记录只属于实时分支，不倒灌入分叉切点。
        const snapshot = { ...nextState, turn: turnNumber, revision: nextRevision, pendingArchives: undefined };
        db.prepare('UPDATE turns SET state_snapshot_json = ? WHERE branch_id = ? AND turn_number = ?')
          .run(JSON.stringify(snapshot), branchId, turnNumber);
      }
      // 仅补记也可能首次核准听闻。与结算共用版本核对和事务，按真实楼层身份更新，分叉沿用 trace。
      if (heardThisTurn.length) db.prepare(`
        UPDATE turns SET trace_json = json_set(COALESCE(trace_json, '{}'), '$.heardThisTurn', json(?))
        WHERE branch_id = ? AND turn_number = ? AND turn_id = ?
      `).run(JSON.stringify(heardThisTurn), branchId, turnNumber, sourceTurnId);

      const narrativeCauses = detail?.clockChanges?.flatMap(c => c.narrativeEvidence ?? []) ?? [];
      if (!historical && commitmentEvents.length) {
        const turn = readTurnByNumber({ branchId, turnNumber });
        if (turn?.turnId !== sourceTurnId) throw fail('TURN_NOT_FOUND', '约定必须来自当前提交的楼层');
        const decisions = commitments.settle({ ...turn, time: nextState.time, locationId: nextState.locationId,
          ledgerReceipt: turn.trace?.ledgerReceipt }, commitmentEvents, turn.trace?.activeCommitments ?? []);
        for (const { id, status } of decisions) {
          if (status === 'active') narrativeCauses.push(commitments.lookup(branchId, id).replyQuote);
          if (status === 'released') narrativeCauses.push(commitments.lookup(branchId, id).evidence.replyQuote);
        }
        if (persistedState.time > nextState.time) commitments.expire(branchId, turnNumber + 1, persistedState.time);
        detail = { ...detail, commitments: decisions };
      }
      if (!historical && narrativeCauses.length) db.prepare(`
        UPDATE turns SET trace_json = json_set(COALESCE(trace_json, '{}'), '$.narrativeCauses', json(?))
        WHERE branch_id = ? AND turn_number = ? AND turn_id = ?
      `).run(JSON.stringify([...new Set(narrativeCauses)]), branchId, turnNumber, sourceTurnId);

      // 先归档被新现实替代的旧笔记（记录 superseded_at_turn 供历史分叉精确还原）
      let notesSuperseded = 0;
      const playerIndex = notes.findIndex(n => (n.visibility ?? 'player') === 'player');
      const defaultSupersededBy = playerIndex >= 0 ? `${opId}:note:${playerIndex}` : sourceTurnId;
      for (const rawItem of !historical && Array.isArray(supersededNoteIds) ? supersededNoteIds : []) {
        const nid = typeof rawItem === 'string' ? rawItem.trim() : String(rawItem?.noteId ?? rawItem?.id ?? '').trim();
        if (!nid) continue;
        const by = typeof rawItem === 'object' && rawItem?.supersededBy ? String(rawItem.supersededBy) : defaultSupersededBy;
        const info = db.prepare(`
          UPDATE chronicle_notes SET status = 'superseded', superseded_by = ?, superseded_at_turn = ?
          WHERE branch_id = ? AND note_id = ? AND status = 'active'
        `).run(by, turnNumber, branchId, nid);
        if (info?.changes > 0) notesSuperseded += info.changes;
      }

      const source = notes.length && db.prepare('SELECT revision FROM turns WHERE branch_id=? AND turn_number=? AND turn_id=?')
        .get(branchId, turnNumber, sourceTurnId);
      if (notes.length && !source) throw fail('TURN_NOT_FOUND', '场记笔记的来源楼与分支不匹配');
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        const existing = db.prepare(`SELECT note_id, status FROM chronicle_notes WHERE branch_id = ? AND source_turn_id = ?
          AND visibility = ? AND actor_id IS ? AND summary = ?`).get(branchId, sourceTurnId, n.visibility ?? 'player', n.actorId ?? null, n.summary);
        // 新场记独立提交相同笔记，仍须沿用后续楼对它的取代关系，只能在旧切点读到。
        if (existing?.status === 'invalidated') {
          db.prepare("UPDATE chronicle_notes SET status='superseded',source_revision=? WHERE note_id=?").run(source.revision, existing.note_id);
          indexNote(branchId, existing.note_id, n.summary);
        }
        if (existing) continue;
        db.prepare(`
          INSERT OR REPLACE INTO chronicle_notes(note_id, branch_id, turn_number, visibility, actor_id, summary, source_turn_id, source_revision, status, superseded_by, superseded_at_turn, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, NULL, ?)
        `).run(
          `${opId}:note:${i}`,
          branchId,
          turnNumber,
          n.visibility ?? 'player',
          n.actorId ?? null,
          n.summary,
          sourceTurnId,
          source.revision,
          now(),
        );
        indexNote(branchId, `${opId}:note:${i}`, n.summary);
      }

      db.prepare(`
        INSERT OR REPLACE INTO background_ops(op_id, branch_id, expected_revision, status, detail_json, updated_at)
        VALUES (?, ?, ?, 'settled', ?, ?)
      `).run(opId, branchId, expectedRevision, JSON.stringify(detail ?? {}), now());
      const settlementMode = historical ? 'notes_only' : 'full';
      db.prepare('UPDATE background_ops SET turn_number = ?, source_turn_id = ?, settlement_mode = ? WHERE op_id = ?')
        .run(turnNumber, sourceTurnId, settlementMode, opId);

      db.exec('COMMIT');
      return { status: 'settled', settlementMode, revision: nextRevision, state: persistedState, notesAdded: notes.length, notesSuperseded,
        ...(detail?.commitments ? { commitments: detail.commitments } : {}) };
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw err;
    }
  }

  // 派生印象不是第二笔场记。只更新已消费的桶，分别从实时分支和原楼切点取基态。
  function commitReflections({ branchId, turnNumber, sourceTurnId, expectedRevision, reflections, updated }) {
    if (!updated.player && !updated.actors.length) return { status: 'unchanged' };
    db.exec('BEGIN IMMEDIATE');
    try {
      const branch = readBranch(branchId);
      const source = db.prepare('SELECT turn_id, state_snapshot_json FROM turns WHERE branch_id=? AND turn_number=?').get(branchId, turnNumber);
      if (branch.revision !== expectedRevision || branch.state.turn !== turnNumber || source?.turn_id !== sourceTurnId
          || !hasChroniclerSettlement({ branchId, turnNumber })) {
        db.exec('ROLLBACK');
        return { status: 'discarded', reason: 'revision_fence' };
      }
      const revision = branch.revision + 1;
      const patch = state => {
        state.reflections ??= { player: [], actors: {} };
        state.reflections.actors ??= {};
        if (updated.player) {
          state.reflections.player = reflections.player;
          state.pendingDiaryChars = 0;
        }
        for (const actorId of updated.actors) {
          const runtime = state.actors[actorId] ?? state.roamingActors?.[actorId]?.runtime;
          if (!runtime) continue;
          state.reflections.actors[actorId] = reflections.actors[actorId];
          runtime.unconsolidatedNotesCount = 0;
        }
        if (updated.player) for (const id of updated.obsoleteDynamicIds ?? []) {
          if (state.dynamicEntries?.[id]?.status !== 'active') continue;
          const result = applyDynamicEntrySupersede(library, state, { id });
          if (result.ok) state = result.state;
        }
        state.revision = revision;
        return JSON.stringify(state);
      };
      if (updated.player) for (const id of updated.obsoleteNoteIds) {
        db.prepare(`UPDATE chronicle_notes SET status='superseded', superseded_by=?, superseded_at_turn=?
          WHERE branch_id=? AND note_id=? AND status='active' AND visibility IN ('public','player')`)
          .run(sourceTurnId, turnNumber, branchId, id);
      }
      db.prepare('UPDATE branches SET revision=?, state_json=?, updated_at=? WHERE branch_id=?')
        .run(revision, patch(branch.state), now(), branchId);
      db.prepare('UPDATE turns SET state_snapshot_json=? WHERE branch_id=? AND turn_number=?')
        .run(patch(stateForUse(branchId, source.state_snapshot_json)), branchId, turnNumber);
      db.exec('COMMIT');
      return { status: 'settled', revision, player: updated.player, actors: updated.actors };
    } catch (error) {
      db.exec('ROLLBACK'); throw error;
    }
  }

  function recordBackgroundFailure({ branchId = getActiveBranchId(), expectedRevision, opId, error, turnNumber = null, sourceTurnId = null, historical = false }) {
    if (!historical) verifiedThrough.delete(branchId);
    db.prepare(`
      INSERT OR REPLACE INTO background_ops(op_id, branch_id, expected_revision, status, detail_json, updated_at, turn_number, source_turn_id, settlement_mode)
      VALUES (?, ?, ?, 'failed', ?, ?, ?, ?, ?)
    `).run(opId, branchId, expectedRevision, JSON.stringify({ message: String(error?.message ?? error) }), now(), turnNumber, sourceTurnId,
      historical ? 'notes_only' : 'full');
  }

  function hasChroniclerSettlement({ branchId = getActiveBranchId(), turnNumber }) {
    return Boolean(db.prepare(`SELECT 1 FROM background_ops op JOIN turns t ON t.turn_id = op.source_turn_id
      WHERE op.branch_id = ? AND t.branch_id = op.branch_id AND t.turn_number = ? AND op.status = 'settled'
      AND op.settlement_mode = 'full' LIMIT 1`).get(branchId, turnNumber));
  }

  // Live reads and activated forks must agree even for receipts predating source_turn_id.
  const missingFullReceipt = `EXISTS (SELECT 1 FROM background_ops op
    WHERE op.branch_id=t.branch_id AND op.source_turn_id=t.turn_id AND op.status IN ('failed','discarded') AND op.settlement_mode='full')
    OR EXISTS (SELECT 1 FROM background_ops op WHERE op.branch_id=t.branch_id AND op.source_turn_id IS NULL
      AND op.op_id GLOB 'chron-'||t.turn_number||'-????????' AND op.expected_revision=t.revision AND op.updated_at>=t.created_at
      AND op.settlement_mode='full' AND (op.status='failed' OR (op.status='discarded' AND json_extract(op.detail_json,'$.reason')='revision_fence')))`;

  function readChroniclerState({ branchId = getActiveBranchId(), turnNumber }) {
    if (turnNumber === undefined) {
      turnNumber = db.prepare('SELECT MAX(turn_number) AS n FROM turns WHERE branch_id=?').get(branchId).n;
      if (turnNumber === null) return null;
    }
    const turn = db.prepare(`SELECT turn_id, json_extract(trace_json, '$.requiresChronicler') AS required
      FROM turns WHERE branch_id=? AND turn_number=?`).get(branchId, turnNumber);
    if (!turn) throw fail('TURN_NOT_FOUND', '当前分支没有指定楼层');
    const target = { turnId: turn.turn_id, turnNumber };
    if (hasChroniclerSettlement({ branchId, turnNumber })) return { ...target, status: 'settled', settlementMode: 'full' };
    const missing = turn.required || db.prepare(`SELECT 1 FROM turns t WHERE t.turn_id=? AND (${missingFullReceipt})`).get(turn.turn_id);
    const notes = db.prepare(`SELECT 1 FROM background_ops WHERE branch_id=? AND source_turn_id=?
      AND status='settled' AND settlement_mode='notes_only' LIMIT 1`).get(branchId, turn.turn_id);
    return { ...target, status: missing ? 'failed' : 'unknown', ...(notes ? { settlementMode: 'notes_only' } : {}) };
  }

  function beginNarrativeRewrite({ branchId = getActiveBranchId(), turnNumber }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const turn = readTurnByNumber({ branchId, turnNumber });
      if (!turn) throw fail('TURN_NOT_FOUND', `不存在轮次：${turnNumber}`);
      if (turn.hiddenFromContext) throw fail('LW_TURN_HIDDEN', '请先恢复该楼，再重写正文');
      // 重写将替换原楼 revision。先把由旧回执核实的缺账固定到楼，后续失败或重启仍可完整补算。
      if (!turn.trace?.requiresChronicler && readChroniclerState({ branchId, turnNumber }).status === 'failed') {
        db.prepare(`UPDATE turns SET trace_json=json_set(COALESCE(trace_json,'{}'),'$.requiresChronicler',1)
          WHERE turn_id=?`).run(turn.turnId);
      }
      const revision = bumpRevision(branchId, false);
      db.exec('COMMIT');
      return { revision, turn };
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* 已回滚 */ }
      throw error;
    }
  }

  function rewriteNarrative({ branchId = getActiveBranchId(), turnNumber, narrativeText, expectedRevision }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const branch = readBranch(branchId);
      if (branch.revision !== expectedRevision) throw fail('REVISION_CONFLICT', '重写正文期间版本已改变');
      const turn = readTurnByNumber({ branchId, turnNumber });
      if (turn.trace?.narrativeCauses?.some(text => !narrativeText.includes(text)))
        throw fail('REWRITE_REQUIRED_CAUSE', '这次重写删去了已发生事实的唯一依据，请保留原句');
      const offered = turn.trace?.offeredSigns ?? turn.trace?.deliveredSigns ?? [];
      if (offered.length) {
        // 作者可以在发新版时更换征兆用词。旧楼依照原来实际交给主笔的同序片段复核。
        const original = turn.trace.offeredSigns && turn.trace.narratorInput
          ? JSON.parse(turn.trace.narratorInput).nearbySigns : null;
        const delivered = offered.filter((id, i) => {
          const excerpt = original?.length === offered.length ? original[i] : library.index.clocksById.get(id)?.warningAt?.excerpt;
          if (!excerpt) throw fail('REWRITE_REQUIRED_SIGN', '缺少原楼征兆原句，无法核对本次重写');
          return narrativeText.includes(excerpt);
        });
        const previous = turn.trace.deliveredSigns ?? [];
        if (!isDeepStrictEqual(delivered, previous)) {
          if (turnNumber !== branch.state.turn)
            throw fail('REWRITE_REQUIRED_SIGN', '已有后续剧情，请保留原楼的征兆，或从该楼分叉后再改写');
          const snapshot = readTurnState({ branchId, turnNumber });
          for (const id of offered) {
            if (delivered.includes(id) === previous.includes(id)) continue;
            const warning = { turn: turnNumber, minute: snapshot.time, locationId: snapshot.locationId };
            for (const state of [snapshot, branch.state]) {
              const clock = state.clocks[id];
              if (delivered.includes(id) && clock.current > 0 && clock.cause?.turn <= turnNumber) clock.warning = warning;
              else if (clock.warning?.turn === turnNumber) delete clock.warning;
            }
          }
          db.prepare('UPDATE branches SET state_json = ? WHERE branch_id = ?').run(JSON.stringify(branch.state), branchId);
          db.prepare(`UPDATE turns SET state_snapshot_json=?, trace_json=json_set(trace_json, '$.deliveredSigns', json(?))
            WHERE branch_id=? AND turn_number=?`).run(JSON.stringify(snapshot), JSON.stringify(delivered), branchId, turnNumber);
        }
      }
      db.prepare('UPDATE turns SET narrative_text = ?, revision = ? WHERE branch_id = ? AND turn_number = ?')
        .run(narrativeText, expectedRevision, branchId, turnNumber);
      db.prepare(reseal + ' WHERE turn_id=?').run(turn.turnId);
      verifiedThrough.delete(branchId);
      // A narrative-only edit retains the exact routed perceptions in actors_json.
      db.prepare(`UPDATE witness_terms SET revision=? WHERE source_id=? AND revision=? AND branch_id=? AND turn_number=?`)
        .run(expectedRevision, turn.turnId, turn.revision, branchId, turnNumber);
      // 历史重写使原文派生的玩家桶失效。分支和从这一楼起的切点都不能带回旧印象。
      db.prepare(`UPDATE branches SET state_json=json_set(state_json,'$.reflections.player',json('{"anchors":[],"recent":[]}')) WHERE branch_id=?`)
        .run(branchId);
      db.prepare(`UPDATE turns SET state_snapshot_json=json_set(state_snapshot_json,'$.reflections.player',json('{"anchors":[],"recent":[]}'))
        WHERE branch_id=? AND turn_number>=? AND json_type(state_snapshot_json,'$.reflections.player') IS NOT NULL`)
        .run(branchId, turnNumber);
      // 被后续楼层替代过的旧笔记也来自失效原文，不能在回退到替代前时复活。
      db.prepare("DELETE FROM chronicle_notes WHERE branch_id=? AND turn_number=? AND status='active'").run(branchId, turnNumber);
      const invalidated = db.prepare(`UPDATE chronicle_notes SET status='invalidated'
        WHERE branch_id=? AND turn_number=? AND status='superseded' RETURNING note_id`).all(branchId, turnNumber);
      for (const { note_id } of invalidated) db.prepare('DELETE FROM note_terms WHERE note_id=?').run(note_id);
      db.exec('COMMIT');
      return readTurnByNumber({ branchId, turnNumber });
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* 已回滚 */ }
      throw error;
    }
  }

  /**
   * 显式推进 revision（编辑/重试/分叉时调用，自动让在途旧场记撞上 revision fence 失效）。
   */
  function bumpRevision(branchId = getActiveBranchId(), ownTransaction = true) {
    if (ownTransaction) db.exec('BEGIN IMMEDIATE');
    try {
      const branch = readBranch(branchId);
      const nextRev = branch.revision + 1;
      branch.state.revision = nextRev;
      db.prepare('UPDATE branches SET revision = ?, fg_revision = ?, state_json = ?, updated_at = ? WHERE branch_id = ?')
        .run(nextRev, nextRev, JSON.stringify(branch.state), now(), branchId);
      if (ownTransaction) db.exec('COMMIT');
      return nextRev;
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* noop */ }
      throw err;
    }
  }

  /**
   * 分叉世界线：严格按切点快照恢复状态与笔记有效性，绝不把切点之后的未来事实带回过去；
   * 同时重映射复制楼层与笔记的来源引用，并递增源分支 revision 废弃悬挂后台。
   */
  function branchFromTurn({ fromBranchId = getActiveBranchId(), turnNumber, newBranchId, activate = false }) {
    if (!newBranchId) throw fail('INVALID_BRANCH', 'newBranchId 不能为空');
    db.exec('BEGIN IMMEDIATE');
    try {
      const source = readBranch(fromBranchId);
      if (!Number.isSafeInteger(turnNumber) || turnNumber < 0 || turnNumber > source.state.turn)
        throw fail('TURN_NOT_FOUND', '当前分支没有指定分叉楼层');
      const exists = db.prepare('SELECT branch_id FROM branches WHERE branch_id = ?').get(newBranchId);
      if (exists) throw fail('BRANCH_EXISTS', `分支已存在：${newBranchId}`);

      const inheritedTurns = db.prepare('SELECT COUNT(*) n FROM turns WHERE branch_id=? AND turn_number<=?')
        .get(fromBranchId, turnNumber).n;

      const nextSourceRev = source.revision + 1;
      source.state.revision = nextSourceRev;
      db.prepare('UPDATE branches SET revision = ?, fg_revision = ?, state_json = ?, updated_at = ? WHERE branch_id = ?')
        .run(nextSourceRev, nextSourceRev, JSON.stringify(source.state), now(), fromBranchId);

      // 严格从切点楼层的 state_snapshot_json 精确恢复历史状态；第 0 轮优先使用本世起点快照（保留轮回跨世状态）
      let newState;
      let newOriginState;
      if (!inheritedTurns) {
        if (source.cycleOriginState) {
          newState = structuredClone(source.cycleOriginState);
        } else {
          newState = createInitialRuntimeState(library);
          if (work) {
            newState.ledger = createInitialLedgerState(work);
            newState.uiState = createInitialUiState(work);
            newState.pendingUiReport = null;
            newState.pendingUiReceipts = [];
          }
        }
        newOriginState = structuredClone(newState);
      } else {
        const lastCopied = db.prepare(`SELECT state_snapshot_json FROM turns WHERE branch_id=? AND turn_number<=?
          ORDER BY turn_number DESC LIMIT 1`).get(fromBranchId, turnNumber);
        if (!lastCopied.state_snapshot_json) {
          db.exec('ROLLBACK');
          throw fail('SNAPSHOT_MISSING', `第 ${turnNumber} 轮缺少历史切点快照（旧版存档），拒绝复制未来状态伪造分叉`);
        }
        newState = stateForUse(fromBranchId, lastCopied.state_snapshot_json);
        newOriginState = source.cycleOriginState ? structuredClone(source.cycleOriginState) : structuredClone(newState);
      }
      newState.revision = 0;
      newState.turn = inheritedTurns;
      newState.pendingUiReceipts = (newState.pendingUiReceipts ?? []).map(r => ({ ...r, receiptId: randomUUID(), branchId: newBranchId, revision: 0, uiRevision: 0 }));
      db.prepare(`
        INSERT INTO branches(branch_id, parent_branch_id, fork_turn, revision, fg_revision, ui_revision, state_json, cycle_origin_state_json, updated_at)
        VALUES (?, ?, ?, 0, 0, 0, ?, ?, ?)
      `).run(newBranchId, fromBranchId, turnNumber, JSON.stringify(newState), JSON.stringify(newOriginState), now());
      inheritActorBindings(fromBranchId, newBranchId, newState);

      db.prepare(`INSERT INTO legacy_impressions SELECT ?, actor_id, first_turn, MIN(last_turn, ?)
        FROM legacy_impressions WHERE branch_id=? AND first_turn<=?`).run(newBranchId, turnNumber, fromBranchId, turnNumber);
      commitments.fork(fromBranchId, newBranchId, turnNumber);
      db.prepare('INSERT INTO archive_terms SELECT ?,kind,item_id,archived_at_turn,term FROM archive_terms WHERE branch_id=? AND archived_at_turn<=?')
        .run(newBranchId, fromBranchId, turnNumber);
      db.prepare(`INSERT INTO archived_entry_versions SELECT ?, kind, item_id, title, payload_json, archived_at_turn, updated_at
        FROM archived_entry_versions WHERE branch_id = ? AND archived_at_turn <= ?`).run(newBranchId, fromBranchId, turnNumber);
      db.prepare(`INSERT INTO archived_entries SELECT v.* FROM archived_entry_versions v WHERE v.branch_id = ?
        AND v.archived_at_turn = (SELECT MAX(x.archived_at_turn) FROM archived_entry_versions x
          WHERE x.branch_id = v.branch_id AND x.kind = v.kind AND x.item_id = v.item_id)`).run(newBranchId);
      // Keep IDs opaque, including nested forks. Maps exist only inside this transaction;
      // neither full traces nor posting lists cross the SQLite/JS boundary.
      db.exec(`CREATE TEMP TABLE fork_turn(old TEXT PRIMARY KEY, mapped TEXT, n INTEGER, rev INTEGER) WITHOUT ROWID;
        CREATE TEMP TABLE fork_note(old TEXT PRIMARY KEY, mapped TEXT, restore INTEGER) WITHOUT ROWID;`);
      const args = { from: fromBranchId, dest: newBranchId, cut: turnNumber };
      db.prepare(`INSERT INTO fork_turn SELECT turn_id, :dest||':'||turn_id, turn_number, revision
        FROM turns WHERE branch_id=:from AND turn_number<=:cut`).run(args);
      db.prepare(`INSERT INTO fork_note SELECT note_id, :dest||':'||note_id,
        status='superseded' AND (superseded_at_turn IS NULL OR superseded_at_turn>:cut)
        FROM chronicle_notes WHERE branch_id=:from AND turn_number<=:cut AND status!='invalidated'`).run(args);
      db.prepare(`INSERT INTO turns(turn_id,branch_id,turn_number,revision,input_text,narrative_text,tier,
          arbiter_json,actors_json,trace_json,state_snapshot_json,created_at,hidden_from_context)
        SELECT f.mapped, :dest, f.n, f.rev, t.input_text, t.narrative_text, t.tier,
          t.arbiter_json, t.actors_json, t.trace_json, t.state_snapshot_json, t.created_at, t.hidden_from_context
        FROM turns t JOIN fork_turn f ON f.old=t.turn_id WHERE t.branch_id=:from AND t.turn_number<=:cut
        ORDER BY t.turn_number`).run(args);
      if (db.prepare(`SELECT 1 FROM turns WHERE branch_id=? AND turn_number<=? AND NOT ${validSource('turns')} LIMIT 1`)
        .get(fromBranchId, turnNumber)) throw fail('HISTORY_SOURCE_CHANGED', '分叉来源与已存原文不符');
      db.prepare(reseal + ' WHERE branch_id=?').run(newBranchId);
      verifiedThrough.delete(newBranchId);
      db.exec(`INSERT INTO legacy_arrivals SELECT f.mapped, l.actor_id FROM legacy_arrivals l JOIN fork_turn f ON f.old=l.turn_id;`);
      db.prepare(`INSERT INTO witness_terms SELECT ?, w.actor_id, w.gram, f.n, f.mapped, f.rev
        FROM witness_terms w CROSS JOIN fork_turn f ON w.source_id=f.old AND w.turn_number=f.n AND w.revision=f.rev
        WHERE w.branch_id=? AND w.turn_number<=? ORDER BY w.actor_id,w.gram,w.turn_number`)
        .run(newBranchId, fromBranchId, turnNumber);
      db.prepare(`INSERT INTO background_ops(op_id,branch_id,expected_revision,status,detail_json,updated_at,turn_number,source_turn_id,settlement_mode)
        SELECT :dest||':'||op.op_id,:dest,op.expected_revision,'settled',op.detail_json,op.updated_at,f.n,f.mapped,op.settlement_mode
        FROM fork_turn f CROSS JOIN background_ops op ON op.source_turn_id=f.old WHERE op.branch_id=:from AND op.status='settled'`)
        .run({ from: fromBranchId, dest: newBranchId });
      // Only unresolved full settlements inherit the retry marker. Old receipts may lack source_turn_id.
      if (activate) db.prepare(`UPDATE turns SET trace_json=json_set(COALESCE(trace_json,'{}'),'$.requiresChronicler',1)
        WHERE turn_id IN (SELECT f.mapped FROM fork_turn f JOIN turns t ON t.turn_id=f.old
          WHERE NOT EXISTS (SELECT 1 FROM background_ops WHERE branch_id=:from AND source_turn_id=f.old
            AND status='settled' AND settlement_mode='full') AND (
            json_extract(t.trace_json,'$.requiresChronicler') OR ${missingFullReceipt}))`)
        .run({ from: fromBranchId });
      db.prepare(`INSERT INTO chronicle_notes(note_id,branch_id,turn_number,visibility,actor_id,summary,source_turn_id,
          source_revision,status,superseded_by,superseded_at_turn,created_at)
        SELECT m.mapped,:dest,n.turn_number,n.visibility,n.actor_id,n.summary,COALESCE(src.mapped,n.source_turn_id),
          n.source_revision,CASE WHEN m.restore THEN 'active' ELSE n.status END,
          CASE WHEN NOT m.restore AND n.superseded_by!='' THEN COALESCE(sn.mapped,st.mapped,n.superseded_by) END,
          CASE WHEN NOT m.restore THEN n.superseded_at_turn END,n.created_at
        FROM chronicle_notes n JOIN fork_note m ON m.old=n.note_id LEFT JOIN fork_turn src ON src.old=n.source_turn_id
          LEFT JOIN fork_note sn ON sn.old=n.superseded_by LEFT JOIN fork_turn st ON st.old=n.superseded_by
        WHERE n.branch_id=:from AND n.turn_number<=:cut ORDER BY n.turn_number DESC,n.rowid`).run(args);
      db.prepare(`INSERT INTO note_terms SELECT ?, p.gram, m.mapped FROM note_terms p
        CROSS JOIN fork_note m ON m.old=p.note_id WHERE p.branch_id=? ORDER BY p.gram,p.note_id`).run(newBranchId, fromBranchId);
      db.exec('DROP TABLE temp.fork_note; DROP TABLE temp.fork_turn;');
      if (activate) db.prepare("INSERT OR REPLACE INTO meta(key,value) VALUES ('activeBranchId',?)").run(newBranchId);
      db.exec('COMMIT');
      return { branchId: newBranchId, inheritedTurns, sourceRevision: nextSourceRev };
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* noop */ }
      throw err;
    }
  }

  const NOTE_STOP_TERMS = new Set(['我们', '你们', '他们', '自己', '这个', '那个', '什么', '怎么', '可以', '已经', '现在', '准备', '继续', '一下', '一起', '还是', '没有', '不是', '时候', '地方', '顺便', '玩家', '目前', '进行', '觉得', '东西', '事情']);

  function extractNoteQueryTerms(q) {
    const terms = new Set();
    for (const tok of q.split(/[\s,，、。；;：:?!？！（）()【】\[\]「」“”"'/·]+/)) {
      if (tok.length < 2) continue;
      if (!NOTE_STOP_TERMS.has(tok)) terms.add(tok);
      const cjkRuns = tok.match(/[\u4e00-\u9fff]{3,}/g) ?? [];
      for (const run of cjkRuns) {
        for (let i = 0; i <= run.length - 2; i += 1) {
          const bg = run.slice(i, i + 2);
          if (!NOTE_STOP_TERMS.has(bg)) terms.add(bg);
        }
      }
    }
    return [...terms];
  }

  // Synchronous, connection-local scorer. Keep the exact JS case folding, UTF-16 lengths,
  // non-overlapping frequencies and decay; SQLite keeps only K rowids in its ordered queue.
  let noteRank;
  db.function('lw_note_rank', { directOnly: true }, (summary, turn, visibility) => noteRank(summary, turn, visibility));

  function searchNotes({ branchId = getActiveBranchId(), query = '', viewer = { role: 'narrator' }, limit = 8, minScore = 20, includeSuperseded = false, beforeTurn, onQuery } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1) return [];
    const q = String(query ?? '').trim().toLowerCase();
    const terms = q ? extractNoteQueryTerms(q) : [];
    const sourceGuard = `NOT EXISTS (SELECT 1 FROM legacy_arrivals l WHERE l.turn_id=chronicle_notes.source_turn_id
      AND l.actor_id=chronicle_notes.actor_id AND chronicle_notes.visibility IN ('actor','listener'))`;
    const params = [];
    let from = 'chronicle_notes';
    if (q) {
      // Every exact substring contains its first gram. CROSS JOIN fixes the selective index lookup before the note fetch.
      const grams = [...new Set([q, ...terms].map(t => Array.from(t).slice(0, 2).join('')))];
      from = `(SELECT DISTINCT p.note_id AS hit FROM json_each(?) g CROSS JOIN note_terms p
        WHERE p.branch_id=? AND p.gram=g.value) selected CROSS JOIN chronicle_notes ON note_id=selected.hit`;
      params.push(JSON.stringify(grams), branchId);
    }
    // 旧版场记可把幕后演员的话概括成玩家见闻。旧档原样保留，只召回仍有同一分支原文可证的玩家笔记。
    const playerSource = `EXISTS (SELECT 1 FROM turns t WHERE t.turn_id=chronicle_notes.source_turn_id
      AND t.hidden_from_context=0
      AND t.branch_id=chronicle_notes.branch_id AND t.turn_number=chronicle_notes.turn_number AND t.revision=chronicle_notes.source_revision
      AND (visibility!='player' OR instr(t.narrative_text,chronicle_notes.summary)>0))`;
    const filters = [sourceGuard, `(${playerSource})`, 'branch_id=?', "status!='invalidated'"]; params.push(branchId);
    if (beforeTurn !== undefined) {
      filters.push("turn_number<? AND (status='active' OR superseded_at_turn>=?)"); params.push(beforeTurn, beforeTurn);
    } else if (!includeSuperseded) filters.push("status='active'");
    if (viewer.role === 'actor') {
      filters.push("(visibility='public' OR (visibility IN ('actor','listener') AND actor_id=?))"); params.push(viewer.actorId ?? null);
    } else if (['arbiter', 'chronicler'].includes(viewer.role)) filters.push("visibility!='listener'");
    else filters.push("visibility IN ('public','player')");
    const selection = `FROM ${from} WHERE ${filters.join(' AND ')}`;
    const toItem = r => ({
      noteId: r.note_id,
      turnNumber: r.turn_number,
      visibility: r.visibility === 'listener' ? 'actor' : r.visibility,
      actorId: r.actor_id,
      summary: r.summary,
      sourceTurnId: r.source_turn_id,
      ...(includeSuperseded ? { status: r.status ?? 'active', supersededBy: r.superseded_by ?? null } : {}),
    });
    let candidates = 0;
    if (!q) {
      const visible = db.prepare(`SELECT chronicle_notes.* ${selection}
        ORDER BY turn_number DESC, chronicle_notes.rowid ASC`).iterate(...params);
      const recent = [];
      for (const row of visible) {
        candidates++;
        if (['actor','listener'].includes(row.visibility) && !isPublicText(row.summary)) continue;
        recent.push(toItem(row)); if (recent.length === limit) break;
      }
      onQuery?.({ candidates }); return recent;
    }
    const currentTurn = beforeTurn !== undefined ? beforeTurn - 1 : db.prepare('SELECT MAX(turn_number) AS n FROM turns WHERE branch_id = ?').get(branchId).n ?? 0;
    const threshold = q.length > 10 ? Math.max(minScore, 24) : 12;
    noteRank = (summary, turn, visibility) => {
      candidates++;
      if ((visibility === 'actor' || visibility === 'listener') && !isPublicText(summary)) return null;
      const s = summary.toLowerCase();
      let score = s.includes(q) ? 100 : 0;
      for (const t of terms) {
        let at = s.indexOf(t);
        if (at < 0) continue;
        let frequency = 1;
        while ((at = s.indexOf(t, at + t.length)) >= 0) frequency++;
        score += (t.length >= 3 ? 22 : 12) * (1 + Math.log(frequency));
      }
      score /= Math.sqrt(1 + s.length / 240);
      // Decay never increases a score. Don't parse anchor markers for impossible hits.
      if (score < threshold) return null;
      if (!/里程碑|\[anchor\]|\[锚点\]|【锚点】/iu.test(summary)) {
        score *= 0.7 + 0.3 * Math.exp(-Math.max(0, currentTurn - turn) / 80);
      }
      return score >= threshold ? score : null;
    };
    let hits;
    try {
      hits = db.prepare(`WITH best AS MATERIALIZED (
        SELECT chronicle_notes.rowid AS rid, turn_number AS n, lw_note_rank(summary,turn_number,visibility) AS score
        ${selection} ORDER BY score DESC,n DESC,rid LIMIT ?
      ) SELECT detail.* FROM best CROSS JOIN chronicle_notes detail ON detail.rowid=best.rid
        WHERE best.score IS NOT NULL ORDER BY best.score DESC,best.n DESC,best.rid`).all(...params, limit);
    } finally { noteRank = undefined; }
    onQuery?.({ candidates });
    return hits.map(toItem);
  }

  function auditMemory({branchId = getActiveBranchId(), repair = false} = {}) {
    const issues = [];
    db.exec(repair ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const branch = db.prepare('SELECT parent_branch_id FROM branches WHERE branch_id=?').get(branchId);
      if (!branch) throw fail('BRANCH_NOT_FOUND', '校勘分支不存在');
      if (branch.parent_branch_id && !db.prepare('SELECT 1 FROM branches WHERE branch_id=?').get(branch.parent_branch_id)) {
        issues.push({code:'BRANCH_LINK_BROKEN', parent:branch.parent_branch_id});
      }
      const terms = db.prepare('SELECT gram FROM note_terms WHERE branch_id=? AND note_id=?');
      const notes = db.prepare(`SELECT n.*, t.revision AS current_revision FROM chronicle_notes n LEFT JOIN turns t
        ON t.branch_id=n.branch_id AND t.turn_number=n.turn_number AND t.turn_id=n.source_turn_id
        WHERE n.branch_id=? AND n.status!='invalidated'`);
      for (const row of notes.iterate(branchId)) {
        const ref = {turn:row.turn_number, noteId:row.note_id};
        if (row.current_revision == null || row.current_revision !== row.source_revision) {
          issues.push({...ref, code:row.current_revision == null ? 'NOTE_LINK_BROKEN' : 'NOTE_REVISION_STALE'});
          continue;
        }
        const missing = noteGrams(row.summary);
        for (const {gram} of terms.iterate(branchId, row.note_id)) missing.delete(gram);
        if (!missing.size) continue;
        issues.push({...ref, code:'NOTE_INDEX_GAP', missing:missing.size});
        if (repair) insertTerms.run(branchId, row.note_id, JSON.stringify([...missing]));
      }
      const turns = db.prepare('SELECT branch_id, turn_number, turn_id, revision, actors_json FROM turns WHERE branch_id=?');
      const broken = db.prepare(`SELECT DISTINCT w.turn_number, w.actor_id FROM witness_terms w LEFT JOIN turns t
        ON t.turn_id=w.source_id AND w.branch_id=t.branch_id AND t.turn_number=w.turn_number
        WHERE w.branch_id=? AND t.turn_id IS NULL`);
      for (const hit of broken.iterate(branchId)) issues.push({code:'WITNESS_LINK_BROKEN',turn:hit.turn_number,actorId:hit.actor_id});
      for (const row of turns.iterate(branchId)) witnesses.index(row, issues, repair);
      db.exec('COMMIT');
      return {branchId, issues};
    } catch (error) {
      db.exec('ROLLBACK'); throw error;
    }
  }

  function readBackgroundOps(branchId = getActiveBranchId()) {
    return db.prepare('SELECT * FROM background_ops WHERE branch_id = ? ORDER BY updated_at ASC').all(branchId).map(r => ({
      opId: r.op_id,
      expectedRevision: r.expected_revision,
      status: r.status,
      settlementMode: r.settlement_mode,
      detail: r.detail_json ? JSON.parse(r.detail_json) : null,
    }));
  }

  /**
   * 通用轮回重置：开新世次并按规则保留玩家已验证前世事实、降权印象、丢弃猜测，NPC 与本世楼层归零。
   */
  function rebirth({ branchId = getActiveBranchId(), maxRetainedFacts = 12 } = {}) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const branch = readBranch(branchId);
      const reset = applyRebirthReset(library, branch.state, { maxRetainedFacts });
      if (branch.state.trainerAssisted) reset.state.trainerAssisted = true;
      if (work) {
        reset.state.ledger = applyLedgerRebirth(work, branch.state.ledger);
        const eventIds = [];
        for (const [key, { rebirthRoster }] of Object.entries(work.ledger.fields)) {
          const ids = reset.state.ledger[key];
          if (!rebirthRoster || !validRoster(library, rebirthRoster, ids)) continue;
          if (rebirthRoster.requiredEvent && !branch.state.completedEvents.includes(rebirthRoster.requiredEvent)) continue;
          for (const id of ids) {
            if (!Object.hasOwn(rebirthRoster.events, id)) continue;
            const node = library.index.entriesById.get(rebirthRoster.events[id]);
            if (isEntryEligible(node, reset.state).ok) eventIds.push(node.id);
          }
        }
        if (eventIds.length) reset.state = applyWorldEventCommit(library, reset.state, { eventIds, bumpTurn: false }).state;
        reset.state.uiState = applyUiStateRebirth(work, branch.state.uiState);
        reset.state.pendingUiReport = null;
        reset.state.pendingUiReceipts = [];
      }
      const resetJson = JSON.stringify(reset.state);
      inheritActorBindings(branchId, branchId, reset.state);
      commitments.reset(branchId);
      db.prepare('DELETE FROM legacy_arrivals WHERE turn_id IN (SELECT turn_id FROM turns WHERE branch_id=?)').run(branchId);
      db.prepare('DELETE FROM legacy_impressions WHERE branch_id=?').run(branchId);
      db.prepare('DELETE FROM turns WHERE branch_id = ?').run(branchId);
      db.prepare('DELETE FROM chronicle_notes WHERE branch_id = ?').run(branchId);
      db.prepare('DELETE FROM archive_terms WHERE branch_id = ?').run(branchId);
      db.prepare('DELETE FROM archived_entries WHERE branch_id = ?').run(branchId);
      db.prepare('DELETE FROM archived_entry_versions WHERE branch_id = ?').run(branchId);
      db.prepare('UPDATE branches SET revision = ?, fg_revision = ?, ui_revision = 0, state_json = ?, cycle_origin_state_json = ?, updated_at = ? WHERE branch_id = ?')
        .run(reset.state.revision, reset.state.revision, resetJson, resetJson, now(), branchId);
      db.exec('COMMIT');
      return {
        branchId,
        cycle: reset.cycle,
        revision: reset.state.revision,
        retainedSummary: reset.retainedSummary,
        state: reset.state,
      };
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* noop */ }
      throw err;
    }
  }

  /**
   * 0 模型输出当前或历史任意一轮的视角安全屏幕投影帧（兼容 ST/AT 面板的 variableState / stat_data）。
   */
  function readUiFrame({ branchId = getActiveBranchId(), turnNumber = null, customActionHandlers = null } = {}) {
    const branch = readBranch(branchId);
    let snapState;
    let effectiveTurn;
    let effectiveRevision;
    let effectiveUiRevision = branch.uiRevision;
    if (turnNumber !== null && turnNumber !== undefined) {
      const targetTurn = Number(turnNumber);
      if (targetTurn === 0) {
        if (branch.cycleOriginState) {
          snapState = branch.cycleOriginState;
        } else {
          snapState = createInitialRuntimeState(library);
          if (work) {
            snapState.ledger = createInitialLedgerState(work);
            snapState.uiState = createInitialUiState(work);
            snapState.pendingUiReport = null;
            snapState.pendingUiReceipts = [];
          }
        }
        effectiveTurn = 0;
        effectiveRevision = snapState.revision ?? 0;
        effectiveUiRevision = 0;
      } else {
        const row = db.prepare('SELECT turn_number, revision, state_snapshot_json FROM turns WHERE branch_id = ? AND turn_number = ?')
          .get(branchId, targetTurn);
        if (!row || !row.state_snapshot_json) {
          throw fail('SNAPSHOT_MISSING', `分支 ${branchId} 第 ${turnNumber} 轮不存在历史状态快照`);
        }
        snapState = stateForUse(branchId, row.state_snapshot_json);
        effectiveTurn = row.turn_number;
        effectiveRevision = row.revision;
      }
    } else {
      snapState = branch.state;
      effectiveTurn = snapState.turn ?? 0;
      effectiveRevision = branch.revision;
    }
    const targetWork = work ?? {
      manifest: { id: library.world.id },
      opening: { id: 'default' },
      library,
      ledger: { fields: {} },
      actions: [],
      ui: { templates: [], projection: {} },
      initialLedger: {},
    };
    return projectWorkUiFrame(targetWork, snapState, {
      branchId,
      turnNumber: effectiveTurn,
      revision: effectiveRevision,
      uiRevision: effectiveUiRevision,
      customActionHandlers,
    });
  }

  /**
   * 0 模型静默保留通道：供重 UI 作品在两次 AI 回合之间随时原地存档。
   * 仅推进独立的 ui_revision（绝不改动剧情主 revision / fg_revision），
   * 从而既支持 UI 乐观锁防并发踩踏，又绝不误杀在途后台场记或打断正在流式生成的前景！
   */
  function saveUiState({
    branchId = getActiveBranchId(),
    patch = null,
    replace = false,
    ledgerChanges = null,
    pendingReport = undefined,
    expectedUiRevision = null,
    expectedRevision = null,
    receiptId = null,
    customActionHandlers = null,
  } = {}) {
    if (patch !== null && (typeof patch !== 'object' || Array.isArray(patch))) {
      throw fail('UI_STATE_INVALID', 'saveUiState.patch 必须是键值对象或 null');
    }
    if (ledgerChanges !== null && (typeof ledgerChanges !== 'object' || Array.isArray(ledgerChanges))) {
      throw fail('UI_LEDGER_INVALID', 'saveUiState.ledgerChanges 必须是 { delta?, set? } 对象或 null');
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const branch = readBranch(branchId);
      if (expectedUiRevision !== null && expectedUiRevision !== undefined && branch.uiRevision !== expectedUiRevision) {
        db.exec('ROLLBACK');
        throw fail('UI_REVISION_CONFLICT', `UI 静默存档版本冲突：期望 uiRevision=${expectedUiRevision}，实际 ${branch.uiRevision}`);
      }
      if (expectedRevision !== null && expectedRevision !== undefined && branch.revision !== expectedRevision) {
        db.exec('ROLLBACK');
        throw fail('REVISION_CONFLICT', `UI 静默存档剧情版本冲突：期望 revision=${expectedRevision}，实际 ${branch.revision}`);
      }
      const nextState = structuredClone(branch.state);
      const receiptRequest = structuredClone({ patch, replace, ledgerChanges, ...(pendingReport !== undefined ? { pendingReport } : {}) });
      const requestedReceiptId = receiptId ?? (typeof pendingReport?.receiptId === 'string' ? pendingReport.receiptId : null);
      const existingReceipt = requestedReceiptId
        ? (nextState.pendingUiReceipts ?? []).find(r => r.receiptId === requestedReceiptId)
        : null;
      if (existingReceipt) {
        if (!isDeepStrictEqual(existingReceipt.request, receiptRequest)) {
          throw fail('UI_RECEIPT_CONFLICT', `回执 ${requestedReceiptId} 已绑定其他提交内容，拒绝复用`);
        }
        db.exec('COMMIT');
        return {
          branchId, revision: branch.revision, uiRevision: branch.uiRevision,
          receiptId: existingReceipt.receiptId, uiState: nextState.uiState,
          ledgerChanges: existingReceipt.changes, pendingUiReport: nextState.pendingUiReport ?? null,
          uiFrame: readUiFrame({ branchId, customActionHandlers }),
        };
      }
      let appliedLedgerChanges = [];
      if (ledgerChanges && work) {
        // 统一实时改账校验：仅允许改写作品已声明的 mode==='hard' 硬账字段，越界或余额不足整笔原子回滚
        const fields = work.ledger?.fields ?? {};
        for (const k of [...Object.keys(ledgerChanges.delta ?? {}), ...Object.keys(ledgerChanges.set ?? {})]) {
          if (fields[k] && fields[k].mode !== 'hard') {
            db.exec('ROLLBACK');
            throw fail('UI_LEDGER_NOT_HARD', `字段 ${k} 非硬账字段，不能通过实时改账写入`);
          }
        }
        const applied = applyLedgerChanges(work, nextState.ledger ?? {}, {
          delta: ledgerChanges.delta ?? {},
          set: ledgerChanges.set ?? {},
        });
        if (!applied.ok) {
          db.exec('ROLLBACK');
          const reason = applied.rejected.map(r => r.message).join('；');
          throw fail('UI_LEDGER_REJECTED', reason || '实时硬账变更未通过校验');
        }
        nextState.ledger = applied.ledger;
        appliedLedgerChanges = applied.changes;
      }
      const hasExistingUi = nextState.uiState && typeof nextState.uiState === 'object';
      const baseUi = hasExistingUi ? nextState.uiState : createInitialUiState(work);
      if (patch !== null) {
        nextState.uiState = replace ? structuredClone(patch) : { ...baseUi, ...structuredClone(patch) };
      } else {
        nextState.uiState = baseUi;
      }
      if (pendingReport !== undefined) {
        nextState.pendingUiReport = pendingReport === null ? null : structuredClone(pendingReport);
        if (typeof pendingReport?.source === 'string' && pendingReport.source && Array.isArray(pendingReport.playerLoopNotes)) {
          // 手记是整份快照。只撤下同源旧手记，保留回执身份、已结算账务与其他报告。
          for (const receipt of nextState.pendingUiReceipts ?? []) {
            if (receipt.report?.source === pendingReport.source && Array.isArray(receipt.report.playerLoopNotes)) {
              delete receipt.report;
            }
          }
        }
        if (pendingReport === null) {
          // 显式清空报告仍保留已结清账务身份，避免后续消费把旧报告重新恢复。
          nextState.pendingUiReceipts = (nextState.pendingUiReceipts ?? []).map(({ report, ...receipt }) => receipt);
        }
      }
      const nextUiRev = branch.uiRevision + 1;
      const hasReceipt = ledgerChanges !== null || (pendingReport !== undefined && pendingReport !== null);
      const effectiveReceiptId = hasReceipt ? (requestedReceiptId ?? randomUUID()) : null;
      if (hasReceipt) {
        nextState.pendingUiReceipts = [...(nextState.pendingUiReceipts ?? []), {
          receiptId: effectiveReceiptId,
          settled: ledgerChanges !== null,
          changes: structuredClone(appliedLedgerChanges),
          request: receiptRequest,
          ...(pendingReport !== undefined && pendingReport !== null ? { report: structuredClone(pendingReport) } : {}),
          branchId,
          revision: branch.revision,
          uiRevision: nextUiRev,
        }];
      }
      db.prepare('UPDATE branches SET ui_revision = ?, state_json = ?, updated_at = ? WHERE branch_id = ?')
        .run(nextUiRev, JSON.stringify(nextState), now(), branchId);
      db.exec('COMMIT');
      const uiFrame = readUiFrame({ branchId, customActionHandlers });
      return {
        branchId,
        revision: branch.revision,
        uiRevision: nextUiRev,
        receiptId: effectiveReceiptId,
        uiState: nextState.uiState,
        ledgerChanges: appliedLedgerChanges,
        pendingUiReport: nextState.pendingUiReport ?? null,
        uiFrame,
      };
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* noop */ }
      throw err;
    }
  }

  /** 声明式即时动作：条件、硬账、事件及已结清回执在同一事务中生效，不启动模型回合。 */
  function executeImmediateAction({
    branchId = getActiveBranchId(), actionId, input = {},
    expectedUiRevision = null, expectedRevision = null, customActionHandlers = null,
  } = {}) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const branch = readBranch(branchId);
      if (expectedUiRevision !== null && branch.uiRevision !== expectedUiRevision) {
        throw fail('UI_REVISION_CONFLICT', `UI 即时动作版本冲突：期望 ${expectedUiRevision}，实际 ${branch.uiRevision}`);
      }
      if (expectedRevision !== null && branch.revision !== expectedRevision) {
        throw fail('REVISION_CONFLICT', `即时动作剧情版本冲突：期望 ${expectedRevision}，实际 ${branch.revision}`);
      }
      const declared = work?.actions?.find(a => a.id === actionId);
      if (!declared) throw fail('ACTION_NOT_FOUND', `未声明的作品动作：${actionId}`);
      if (!declared.immediate) throw fail('ACTION_NOT_IMMEDIATE', `动作 ${actionId} 未声明 immediate:true`);
      const evaluated = evaluateWorkAction(work, branch.state, actionId, { input, customActionHandlers });
      if (!evaluated.ok) throw fail(evaluated.code, evaluated.reason);
      for (const change of evaluated.changes) {
        if (work.ledger.fields[change.key]?.mode !== 'hard') {
          throw fail('UI_LEDGER_NOT_HARD', `字段 ${change.key} 非硬账字段，不能通过即时动作写入`);
        }
      }
      const nextState = applyWorldEventCommit(library, branch.state, {
        eventIds: evaluated.emitEvents,
        advanceMinutes: evaluated.advanceMinutes,
        bumpTurn: false,
      }).state;
      nextState.ledger = structuredClone(evaluated.nextLedger);
      const nextUiRev = branch.uiRevision + 1;
      const receiptId = randomUUID();
      const receipt = {
        receiptId, settled: true, changes: structuredClone(evaluated.changes),
        branchId, revision: branch.revision, uiRevision: nextUiRev, actionId,
        report: { actionId, receipt: evaluated.receipt },
      };
      nextState.pendingUiReceipts = [...(nextState.pendingUiReceipts ?? []), receipt];
      nextState.pendingUiReport = structuredClone(receipt.report);
      // 即时动作发生在上一楼切点之后，分叉回该楼时不能提前继承过期。
      commitments.expire(branchId, branch.state.turn + 1, nextState.time);
      db.prepare('UPDATE branches SET ui_revision = ?, state_json = ?, updated_at = ? WHERE branch_id = ?')
        .run(nextUiRev, JSON.stringify(nextState), now(), branchId);
      db.exec('COMMIT');
      return {
        ok: true, actionId, receiptId, receipt: evaluated.receipt, branchId,
        revision: branch.revision, uiRevision: nextUiRev,
        ledgerChanges: evaluated.changes, pendingUiReport: nextState.pendingUiReport,
        uiFrame: readUiFrame({ branchId, customActionHandlers }),
      };
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw err;
    }
  }

  function close() {
    stampReaders.delete(store);
    db.close();
  }

  const store = {
    ...(work?.anchor && { anchorWork: work, anchorCompilation: compiled }),
    findSubmission,
    stageOrigins(branchId, turnId) {
      const row = db.prepare("SELECT json_extract(trace_json,'$.stageOrigins') AS origins FROM turns WHERE branch_id=? AND turn_id=?")
        .get(branchId, turnId);
      return row?.origins ? JSON.parse(row.origins) : undefined;
    },
    hasSubmission: (branchId, requestId) => Boolean(requestId && findSubmission(branchId, requestId)),
    getActiveBranchId, listBranches, activateBranch,
    readSaveSummary: () => saveSummary(db),
    // 诊断入口热转正式续玩时，账本、内存库和已挂载分支不变，只撤掉实验日程及其配套动作。
    useClassicWork() {
      if (work?.scheduleGoals) work = Object.freeze({ ...work, scheduleGoals: false,
        actions: work.actions.filter(action => !action.relievesClockId) });
      return work;
    },
    readBranch,
    readForeground, writeForeground, clearForeground,
    readState,
    getDifficultyMode,
    setDifficultyMode,
    readSessionDifficultyMode,
    applyTrainerLedgerPatch,
    restoreTrainerLedger,
    readRecentTurns, readStoryTurns, readStoryHead,
    readActorModelBindings, saveActorModelBindings, setTurnHiddenFromContext, hasHiddenTurns,
    readSteppedTurns,
    activeCommitments: ({ branchId = getActiveBranchId(), ...scope } = {}) => commitments.select({ ...scope, branchId }),
    projectActiveCommitments: ({ branchId = getActiveBranchId(), ...scope }) => commitments.projectActive({ ...scope, branchId }),
    readCommitmentForViewer: ({ branchId = getActiveBranchId(), ...scope }) => commitments.readForViewer({ ...scope, branchId }),
    readCommitment: ({ branchId = getActiveBranchId(), id }) => commitments.lookup(branchId, id),
    readTurnState,
    archiveEntry,
    hasArchivedEntries,
    readArchivedEntries,
    recallRoaming,
    countArchivedEntries: (kind, branchId = getActiveBranchId()) => db.prepare(
      'SELECT count(*) AS n FROM archived_entries WHERE branch_id=? AND kind=?').get(branchId, kind).n,
    beginNarrativeRewrite,
    rewriteNarrative,
    hasChroniclerSettlement,
    readChroniclerState,
    readTurnByNumber,
    readVisibleTurn,
    narratorSources,
    trustedStatements,
    readUiFrame,
    saveUiState,
    executeImmediateAction,
    commitForegroundTurn,
    commitChroniclerUpdate,
    commitReflections,
    recordBackgroundFailure,
    bumpRevision,
    branchFromTurn,
    rebirth,
    searchNotes,
    auditMemory,
    recallWitness: scope => witnesses.recall(scope, NOTE_STOP_TERMS),
    locateWitnessTurns: witnesses.locateWitnessTurns,
    readBackgroundOps,
    close,
  };
  const methods = Object.entries(store).filter(([, value]) => typeof value === 'function');
  let totalChanges, lastWrites, lastVersion, changeStamp;
  stampReaders.set(store, () => {
    for (const [name, original] of methods) {
      if (Object.getOwnPropertyDescriptor(store, name)?.value !== original) {
        stampReaders.delete(store);
        return undefined;
      }
    }
    if (db.isTransaction) return undefined;
    // data_version only accounts for commits from other connections.
    totalChanges ??= db.prepare('SELECT total_changes() AS writes');
    const { writes } = totalChanges.get();
    const { data_version: version } = dataVersion.get();
    if (writes !== lastWrites || version !== lastVersion) {
      lastWrites = writes;
      lastVersion = version;
      changeStamp = Symbol();
    }
    return changeStamp;
  });
  return store;
}
