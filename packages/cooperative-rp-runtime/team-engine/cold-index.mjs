// Index each revision, not just the latest identity: forks cannot inherit future aliases.
const pointKey = (locationId, localPoint) => 'p:' + JSON.stringify([locationId, localPoint ?? '']);
const lower = value => String(value ?? '').toLowerCase();
const searchable = (title, p) => lower([title, p.text ?? p.core?.identity, ...(p.tags ?? [])].join(' '));

function keys(kind, title, payload) {
  const terms = new Set();
  if (kind === 'roaming') {
    const actor = payload.runtime;
    if (actor) terms.add(pointKey(actor.locationId, actor.localPoint));
    for (const name of [payload.name, ...(payload.playerAliases ?? [])]) if (name) terms.add('n:' + lower(name));
  }
  if (kind !== 'history') {
    const text = searchable(title, payload);
    terms.add('t:' + lower(title));
    const chars = [...text];
    for (let i = 0; i < chars.length; i++) {
      terms.add('q:' + chars[i]);
      terms.add('q:' + chars.slice(i, i + 2).join(''));
    }
  }
  return terms;
}

const schema = `CREATE TABLE IF NOT EXISTS archive_terms (
      branch_id TEXT, kind TEXT, item_id TEXT, archived_at_turn INTEGER, term TEXT,
      PRIMARY KEY(branch_id,kind,item_id,archived_at_turn,term)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS archive_lookup ON archive_terms(branch_id,kind,term,archived_at_turn DESC,item_id);
      CREATE INDEX IF NOT EXISTS archive_recent ON archived_entry_versions(branch_id,kind,archived_at_turn DESC,item_id);
      CREATE INDEX IF NOT EXISTS archive_by_id ON archived_entry_versions(branch_id,item_id,archived_at_turn DESC);
      CREATE INDEX IF NOT EXISTS archive_by_term ON archive_terms(branch_id,term,archived_at_turn DESC);
      CREATE INDEX IF NOT EXISTS archive_all_recent ON archived_entry_versions(branch_id,archived_at_turn DESC);`;

export function validArchiveTerms(db) {
  const row = db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='archive_terms'").get();
  // SQLite removes IF NOT EXISTS when recording CREATE TABLE.
  const normalize = sql => sql.replace(/\s+/g, ' ').trim();
  return row && normalize(row.sql) === normalize(schema.split(';')[0].replace(' IF NOT EXISTS', ''));
}

function writeTerms(db, branch, kind, id, turn, title, payload) {
  db.prepare('DELETE FROM archive_terms WHERE branch_id=? AND kind=? AND item_id=? AND archived_at_turn=?').run(branch, kind, id, turn);
  db.prepare('INSERT INTO archive_terms SELECT ?,?,?,?,value FROM json_each(?)')
    .run(branch, kind, id, turn, JSON.stringify([...keys(kind, title, payload)]));
}

// The caller owns the transaction, including any branch remapping.
export function rebuildArchiveTerms(db) {
  db.exec(schema);
  db.exec('DELETE FROM archive_terms');
  for (const r of db.prepare('SELECT * FROM archived_entry_versions').iterate()) {
    writeTerms(db, r.branch_id, r.kind, r.item_id, r.archived_at_turn, r.title, JSON.parse(r.payload_json));
  }
}

export function coldIndex(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const fresh = !db.prepare("SELECT 1 FROM sqlite_master WHERE name='archive_terms'").get();
    if (fresh) {
      db.exec('INSERT OR IGNORE INTO archived_entry_versions SELECT * FROM archived_entries');
      rebuildArchiveTerms(db);
    } else db.exec(schema);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }

  const write = writeTerms.bind(null, db);

  function read({ branchId, kind, itemId, query = '', viewer = { role: 'chronicler' }, throughTurn = Number.MAX_SAFE_INTEGER,
    term, stats, budget = 64 }) {
    const q = lower(query);
    const args = [branchId];
    const where = ['branch_id=?'];
    if (kind) { where.push('kind=?'); args.push(kind); }
    if (itemId) { where.push('item_id=?'); args.push(itemId); }
    if (term) { where.push('term=?'); args.push(term); }
    where.push('archived_at_turn<=?'); args.push(throughTurn);
    const source = term ? 'archive_terms' : 'archived_entry_versions';
    // Limit the posting walk before the version check and before loading any payloads.
    const rows = db.prepare(`WITH hits AS MATERIALIZED (
        SELECT branch_id,kind,item_id,archived_at_turn FROM ${source} WHERE ${where.join(' AND ')}
        ORDER BY archived_at_turn DESC LIMIT ?)
      SELECT v.* FROM hits h CROSS JOIN archived_entry_versions v USING(branch_id,kind,item_id,archived_at_turn)
      WHERE h.archived_at_turn=(SELECT max(x.archived_at_turn) FROM archived_entry_versions x
        WHERE x.branch_id=h.branch_id AND x.kind=h.kind AND x.item_id=h.item_id AND x.archived_at_turn<=?)
      ORDER BY h.archived_at_turn DESC`).all(...args, budget, throughTurn);
    if (stats) stats.candidates = (stats.candidates ?? 0) + rows.length;
    const found = [];
    for (const r of rows) {
      const payload = JSON.parse(r.payload_json);
      if (q && !searchable(r.title, payload).includes(q)) continue;
      if (r.kind !== 'dynamic' && viewer.role !== 'chronicler') continue;
      if (!['arbiter', 'chronicler'].includes(viewer.role)) {
        const vis = payload.visibility ?? { scope: 'public' };
        if (!(vis.scope === 'public' || (vis.scope === 'player_only' && ['player', 'narrator'].includes(viewer.role))
          || (vis.scope === 'actors' && viewer.role === 'actor' && vis.actorIds?.includes(viewer.actorId)))) continue;
      }
      found.push({ kind: r.kind, itemId: r.item_id, title: r.title, payload, archivedAtTurn: r.archived_at_turn });
    }
    return found;
  }

  function search(options) {
    if (!options.query || options.itemId) return read({ ...options, budget: options.itemId ? 1 : 64 });
    const q = lower(options.query);
    const exact = read({ ...options, term: 't:' + q, budget: 16 });
    const rest = read({ ...options, term: 'q:' + [...q].slice(-2).join(''), budget: 48 });
    return exact.concat(rest.filter(row => !exact.some(e => e.itemId === row.itemId && e.kind === row.kind)));
  }

  function recall(branchId, state, input = '', arrival = false) {
    const scope = { branchId, kind: 'roaming', throughTurn: state.turn };
    const words = new Set();
    const text = lower(input);
    for (let i = 0; i < text.length; i++) {
      for (let j = i + 1; j <= Math.min(i + 40, text.length); j++) words.add('n:' + text.slice(i, j));
    }
    const hits = new Map();
    if (words.size) {
      const names = db.prepare(`SELECT w.value AS term FROM json_each(?) w WHERE EXISTS (
        SELECT 1 FROM archive_terms a INDEXED BY archive_lookup
        WHERE a.branch_id=? AND a.kind='roaming' AND a.term=w.value AND a.archived_at_turn<=?) LIMIT 8`)
        .all(JSON.stringify([...words]), branchId, state.turn);
      for (const { term } of names) {
        for (const row of read({ ...scope, term, budget: 4 })) hits.set(row.itemId, row.payload);
      }
    }
    // Do not rotate a packed room through the archive every turn. Explicit names take precedence.
    const seats = arrival ? state.present.length : Object.keys(state.roamingActors).length;
    if (seats + hits.size < 24) {
      const nearby = read({ ...scope, term: pointKey(state.locationId, state.localPoint), budget: 32 });
      for (const row of nearby) {
        if (seats + hits.size >= 24) break;
        if (!row.payload.runtime.contactPausedAt && !state.roamingActors[row.itemId]) hits.set(row.itemId, row.payload);
      }
    }
    for (const [id, payload] of hits) {
      if (Object.hasOwn(state.roamingActors, id) || state.actors[id]) continue;
      const { privateState, status, ...person } = payload;
      state.roamingActors[id] = person;
      person.runtime.lastRecallTurn = state.turn + 1;
      if (privateState?.knowledge) state.acquiredKnowledge.actors[id] = { ...privateState.knowledge, ...state.acquiredKnowledge.actors[id] };
      if (privateState?.reflections) state.reflections.actors[id] ??= privateState.reflections;
      if (person.runtime.locationId === state.locationId && (person.runtime.localPoint ?? '') === (state.localPoint ?? '')
        && !person.runtime.contactPausedAt && !state.present.includes(id)) state.present.push(id);
    }
  }

  return { write, search, recall };
}
