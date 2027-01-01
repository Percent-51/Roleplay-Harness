import { actorHistory, isPublicText } from './turn-evidence.mjs';

// Index only routed perceptions. Neither the full input nor narrative is an actor source.
function grams(text) {
  const chars = Array.from(text.toLowerCase());
  const result = new Set();
  for (let i = 1; i < chars.length; i++) {
    const pair = chars[i - 1] + chars[i];
    if (/^[\p{L}\p{N}]{2}$/u.test(pair)) result.add(pair);
  }
  return result;
}

export function witnessIndex(db, trustedStatements) {
  const bootstrap = !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='witness_terms'").get();
  db.exec(`CREATE TABLE IF NOT EXISTS witness_terms(
    branch_id TEXT, actor_id TEXT, gram TEXT, turn_number INTEGER,
    source_id TEXT NOT NULL REFERENCES turns(turn_id) ON DELETE CASCADE, revision INTEGER NOT NULL,
    PRIMARY KEY(branch_id,actor_id,gram,turn_number)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS witnesses_by_source ON witness_terms(source_id)`);
  const add = db.prepare(`INSERT INTO witness_terms SELECT ?,?,value,?,?,? FROM json_each(?)`);
  const existing = db.prepare('SELECT * FROM witness_terms WHERE source_id=?');
  const occupied = db.prepare('SELECT 1 FROM witness_terms WHERE branch_id=? AND actor_id=? AND gram=? AND turn_number=?');
  function index(row, issues, repair = true) {
    const { branch_id: branch, turn_number: turn, turn_id: id, revision } = row;
    const actors = trustedStatements({turnId:id, actorResponses:JSON.parse(row.actors_json ?? '[]')});
    const byActor = new Map();
    for (const actor of actors) {
      if (!actor.actorId || !Array.isArray(actor.perceptions)) continue;
      const terms = byActor.get(actor.actorId) ?? new Set();
      for (const p of actor.perceptions) if (isPublicText(p.excerpt)) {
        for (const gram of grams(p.excerpt)) terms.add(gram);
      }
      byActor.set(actor.actorId, terms);
      if (actor.delivery && !actor.tradeSpeechWithheld && isPublicText(actor.delivery.text)) {
        const spoken = grams(actor.delivery.text);
        for (const id of [actor.actorId, ...actor.delivery.listeners.map(l => l.actorId)]) {
          const heard = byActor.get(id) ?? new Set();
          for (const gram of spoken) heard.add(gram);
          byActor.set(id,heard);
        }
      }
    }
    if (issues) for (const hit of existing.all(id)) {
      if (hit.branch_id !== branch || hit.turn_number !== turn || hit.revision !== revision || !byActor.get(hit.actor_id)?.delete(hit.gram)) {
        issues.push({code:'WITNESS_SOURCE_INVALID',turn,actorId:hit.actor_id});
      }
    }
    for (const [actorId, terms] of byActor) {
      if (!terms.size) continue;
      if (issues) issues.push({code:'WITNESS_GAP',turn,actorId,missing:terms.size});
      if (!repair) continue;
      // A bad link is not an empty slot. Report it, never rebind the existing row to a newer revision.
      const missing = issues ? [...terms].filter(g => !occupied.get(branch,actorId,g,turn)) : [...terms];
      if (missing.length) add.run(branch, actorId, turn, id, revision, JSON.stringify(missing));
    }
  }
  if (bootstrap) for (const row of db.prepare('SELECT branch_id,turn_number,turn_id,revision,actors_json FROM turns').iterate()) index(row);

  const postings = `SELECT w.turn_number FROM witness_terms w CROSS JOIN turns t ON t.turn_id=w.source_id
    AND t.revision=w.revision AND t.branch_id=w.branch_id AND t.turn_number=w.turn_number AND t.hidden_from_context=0
    WHERE w.branch_id=? AND w.actor_id=? AND w.gram=? AND w.turn_number<?`;
  // Read both ends of the same index range in one snapshot. These are pointers, not reading rights.
  const range = `${postings} AND w.turn_number>?`;
  const edges = db.prepare(`SELECT turn_number FROM (${range} ORDER BY w.turn_number ASC LIMIT 2)
    UNION SELECT turn_number FROM (${range} ORDER BY w.turn_number DESC LIMIT 2) ORDER BY turn_number`);
  function locateWitnessTurns(scope) {
    const { branchId, actorId, gram, beforeTurn } = scope ?? {};
    const afterTurn = Object.hasOwn(scope ?? {}, 'afterTurn') ? scope.afterTurn : 0;
    if (typeof branchId !== 'string' || !branchId.trim() || typeof actorId !== 'string' || !actorId.trim() ||
        typeof gram !== 'string' || !/^[\p{L}\p{N}]{2}$/u.test(gram) || gram !== gram.toLowerCase() ||
        !Number.isSafeInteger(beforeTurn) || !Number.isSafeInteger(afterTurn) ||
        afterTurn < 0 || beforeTurn <= afterTurn + 1) return [];
    const args = [branchId, actorId, gram, beforeTurn, afterTurn];
    return edges.all(...args, ...args).map(row => row.turn_number);
  }

  // A frequent gram alone is not a retrieval signal. Stop reading its posting list at the fourth hit.
  const locate = db.prepare(`${postings} ORDER BY w.turn_number DESC LIMIT 4`);
  const original = db.prepare('SELECT turn_id, actors_json FROM turns WHERE branch_id=? AND turn_number=?');
  function recall({branchId, actorId, query, beforeTurn, windowStart}, stopTerms) {
    if (!(windowStart > 1 && windowStart <= beforeTurn)) return [];
    const hits = new Map();
    for (const gram of grams(query)) {
      if (stopTerms.has(gram)) continue;
      const list = locate.all(branchId, actorId, gram, beforeTurn);
      if (list.length === 4) continue;
      for (const {turn_number: n} of list) {
        if (n >= windowStart) continue;
        hits.set(n, (hits.get(n) ?? 0) + 1 / list.length);
      }
    }
    const result = [];
    for (const [turn] of [...hits].sort((a,b) => b[1]-a[1] || b[0]-a[0]).slice(0,2)) {
      const row = original.get(branchId,turn);
      const actorResponses = trustedStatements({turnId:row.turn_id,actorResponses:JSON.parse(row.actors_json ?? '[]')});
      const own = actorHistory({actorResponses},actorId);
      if (!own) continue;
      const perceptions = own.perceptions.filter(p => isPublicText(p.excerpt));
      if (perceptions.length || own.heardSpeech || own.ownResponses.some(r => r.spoken)) result.push({turn, perceptions,
        ownResponses:own.ownResponses, ...(own.heardSpeech && {heardSpeech:own.heardSpeech})});
    }
    return result;
  }
  return {index, recall, locateWitnessTurns};
}
