// This private ledger shares the original source-store transaction. It never writes native history.
export function createContentReceiptLedger({ db, workspaceId, error, scopeKey, currentRows, existingOnly = false }) {
  if (typeof workspaceId !== 'string' || !workspaceId.trim()) throw error('MEMORY_CONTENT_SCOPE', '须绑定真实workspace');
  if (!existingOnly) db.exec(`CREATE TABLE IF NOT EXISTS memory_v2_workspace(workspace_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS memory_v2_content(
      scope TEXT NOT NULL, source_id TEXT NOT NULL, sequence INTEGER NOT NULL,
      revision INTEGER NOT NULL, domain TEXT NOT NULL, projection TEXT NOT NULL,
      active INTEGER NOT NULL, verified INTEGER NOT NULL, source_revision INTEGER NOT NULL,
      receipt TEXT NOT NULL, PRIMARY KEY(scope,source_id,sequence));
    CREATE TABLE IF NOT EXISTS memory_v2_scopes(scope TEXT PRIMARY KEY);`);
  const bindings = db.prepare('SELECT workspace_id FROM memory_v2_workspace').all();
  if (bindings.length > 1 || bindings.length === 1 && bindings[0].workspace_id !== workspaceId)
    throw error('MEMORY_CONTENT_SCOPE', '不能给另一workspace的原库追加标签');
  if (!bindings.length) {
    if (existingOnly) throw error('MEMORY_CONTENT_SCOPE', '已有内容账缺少原workspace绑定');
    db.prepare('INSERT INTO memory_v2_workspace VALUES (?)').run(workspaceId);
  }
  db.exec('CREATE TABLE IF NOT EXISTS memory_v2_repair_observations(scope TEXT NOT NULL, repair_id INTEGER NOT NULL, PRIMARY KEY(scope,repair_id));');
  const initialized = key => !!db.prepare('SELECT scope FROM memory_v2_scopes WHERE scope=?').get(key);
  const latest = key => {
    const map = new Map();
    // sequence而非revision决定最后transition；native撤权可保原revision。
    // 最新inactive/unverified也必须保留，不能回退旧有效内容。
    for (const row of db.prepare(`SELECT c.* FROM memory_v2_content c WHERE c.scope=?
      AND NOT EXISTS(SELECT 1 FROM memory_v2_content n WHERE n.scope=c.scope AND n.source_id=c.source_id AND n.sequence>c.sequence)
      ORDER BY c.source_id,c.sequence`).all(key)) map.set(row.source_id, row);
    return map;
  };
  const projection = (source, lifecycleId) => ({ text: source.text, speaker: source.speaker,
    kind: source.kind, audience: source.audience, lifecycleId });
  const sameContent = (a, b) => ['text', 'speaker', 'kind', 'audience'].every(key => a[key] === b[key]);
  const insert = row => db.prepare('INSERT INTO memory_v2_content VALUES (?,?,?,?,?,?,?,?,?,?)').run(
    row.scope, row.source_id, row.sequence, row.revision, row.domain, row.projection,
    row.active, row.verified, row.source_revision, row.receipt);
  const save = row => {
    const previous = db.prepare('SELECT sequence FROM memory_v2_content WHERE scope=? AND source_id=? AND sequence=?').get(row.scope, row.source_id, row.sequence);
    if (!previous) return insert(row);
    db.prepare('UPDATE memory_v2_content SET revision=?,domain=?,projection=?,active=?,verified=?,source_revision=?,receipt=? WHERE scope=? AND source_id=? AND sequence=?').run(
      row.revision, row.domain, row.projection, row.active, row.verified, row.source_revision, row.receipt,
      row.scope, row.source_id, row.sequence);
  };
  const nativeEvidence = (sources, evidence) => {
    if (evidence === undefined) return null;
    if (!Array.isArray(evidence) || evidence.length !== sources.length)
      throw error('MEMORY_CONTENT_EVIDENCE', '逐来源完整native证据须一对一');
    const found = new Map();
    for (const row of evidence) {
      if (!row || Object.keys(row).sort().join(',') !== 'lifecycleId,nativeReceipt,sourceId'
        || typeof row.sourceId !== 'string' || !row.sourceId.trim() || found.has(row.sourceId)
        || typeof row.lifecycleId !== 'string' || !row.lifecycleId.trim())
        throw error('MEMORY_CONTENT_EVIDENCE', '来源生命周期须来自稳定native identity');
      const receipt = row.nativeReceipt;
      if (receipt !== null && (!receipt || Object.keys(receipt).sort().join(',') !== 'identity,kind,revision'
        || typeof receipt.kind !== 'string' || !receipt.kind.trim() || typeof receipt.identity !== 'string' || !receipt.identity.trim()
        || !Number.isSafeInteger(receipt.revision) || receipt.revision < 0))
        throw error('MEMORY_CONTENT_EVIDENCE', 'native revision只能使用实际非负数值回执');
      found.set(row.sourceId, structuredClone(row));
    }
    if (sources.some(row => !found.has(row.sourceId))) throw error('MEMORY_CONTENT_EVIDENCE', '证据来源与完整已保存集合不同');
    return found;
  };
  const receiptFor = (sourceId, sourceRevision, sequence, evidence, extra, initialization = false) => ({
    format: 'memory-source-content-receipt@1', sourceId, sourceRevision, sequence, initialization,
    native: evidence === undefined ? null : { lifecycleId: evidence.lifecycleId, receipt: evidence.nativeReceipt },
    origin: evidence?.nativeReceipt ? 'native-numeric-receipt' : 'source-store-transaction', ...extra,
  });
  const revokeRow = (key, previous, reason) => {
    if (!previous.active) return;
    const sequence = previous.sequence + 1;
    if (!Number.isSafeInteger(sequence)) throw error('MEMORY_CONTENT_REVISION', '内容transition序号耗尽');
    const revision = previous.domain === 'native' ? previous.revision : sequence;
    save({ ...previous, scope: key, sequence, revision, active: 0, verified: 0,
      receipt: JSON.stringify(receiptFor(previous.source_id, previous.source_revision, sequence, undefined, { reason })) });
  };
  return Object.freeze({
    validateEvidence: nativeEvidence,
    observeRepairs(scope, intents) {
      const key = scopeKey(scope);
      if (!initialized(key)) return;
      const observed = new Set(db.prepare('SELECT repair_id FROM memory_v2_repair_observations WHERE scope=?').all(key).map(row => row.repair_id));
      for (const intent of intents) {
        if (observed.has(intent.repairId)) continue;
        this.saved(scope, intent.sources, undefined, { repairIds: [intent.repairId], observedOnly: true });
        db.prepare('INSERT INTO memory_v2_repair_observations VALUES (?,?)').run(key, intent.repairId);
      }
    },
    initialize(scope) {
      const key = scopeKey(scope);
      if (initialized(key)) return { status: 'initialized', added: 0 };
      const rows = currentRows(key), newest = new Map();
      for (const row of rows) newest.set(row.source_id, row);
      for (const row of newest.values()) {
        if (!row.active) continue;
        const source = JSON.parse(row.payload);
        insert({ scope: key, source_id: row.source_id, sequence: 0, revision: 0, domain: 'unbound',
          projection: JSON.stringify(projection(source, null)), active: 1, verified: 0, source_revision: row.revision,
          receipt: JSON.stringify(receiptFor(row.source_id, row.revision, 0, undefined, { reason: 'v2-baseline-initialization' }, true)) });
      }
      db.prepare('INSERT INTO memory_v2_scopes VALUES (?)').run(key);
      return { status: 'needs-native-evidence', added: [...newest.values()].filter(row => row.active).length };
    },
    saved(scope, sources, evidence, { repairIds = [], observedOnly = false } = {}) {
      const key = scopeKey(scope);
      if (!initialized(key)) return;
      const proofs = nativeEvidence(sources, evidence), previous = latest(key), v1 = new Map();
      for (const row of currentRows(key)) v1.set(row.source_id, row);
      const ids = new Set(sources.map(row => row.sourceId));
      for (const [id, row] of previous) if (!ids.has(id)) revokeRow(key, row, 'saved-source-removed');
      for (const source of sources) {
        const prior = previous.get(source.sourceId), proof = proofs?.get(source.sourceId), old = prior && JSON.parse(prior.projection);
        const content = projection(source, proof?.lifecycleId ?? old?.lifecycleId ?? null);
        const contentChanged = !!prior && (!prior.active || !sameContent(old, content)
          || old.lifecycleId !== null && old.lifecycleId !== content.lifecycleId);
        const sequence = prior ? prior.sequence + (contentChanged ? 1 : 0) : 0;
        if (!Number.isSafeInteger(sequence)) throw error('MEMORY_CONTENT_REVISION', '内容transition序号耗尽');
        const domain = prior?.domain !== 'unbound' && prior ? prior.domain : proof?.nativeReceipt ? 'native' : proof ? 'source-store' : 'unbound';
        let revision = prior?.revision ?? 0, verified = !!proof;
        const pendingNativeTransition = contentChanged || prior && JSON.parse(prior.receipt).pendingNativeTransition === true;
        if (domain === 'native') {
          if (!proof?.nativeReceipt) verified = false;
          else if (pendingNativeTransition && proof.nativeReceipt.revision <= revision)
            throw error('MEMORY_CONTENT_REVISION', '真实内容/恢复transition缺少新的native数值回执');
          else if (prior?.domain === 'native' && !pendingNativeTransition && proof.nativeReceipt.revision !== revision) {
            // A newer unrelated head is evidence metadata, not a content revision.
            if (proof.nativeReceipt.revision < revision) throw error('MEMORY_CONTENT_REVISION', 'native回执倒退');
          } else revision = proof.nativeReceipt.revision;
        } else if (domain === 'source-store') {
          if (proof?.nativeReceipt) throw error('MEMORY_CONTENT_REVISION', '不能把本store内容版本静默换成native版本域');
          revision = sequence;
        }
        const stored = v1.get(source.sourceId);
        if (!observedOnly && (!stored || stored.payload !== JSON.stringify(source))) throw error('MEMORY_CONTENT_EVIDENCE', '内容回执必须和原保存事务当前payload一致');
        const sourceRevision = observedOnly ? prior?.source_revision ?? 0 : stored.revision;
        const priorReceipt = prior && JSON.parse(prior.receipt);
        const baselineReceipt = priorReceipt?.baselineReceipt ?? (priorReceipt?.initialization ? priorReceipt : undefined);
        save({ scope: key, source_id: source.sourceId, sequence, revision, domain,
          projection: JSON.stringify(content), active: 1,
          verified: verified ? 1 : 0, source_revision: sourceRevision,
          receipt: JSON.stringify(receiptFor(source.sourceId, sourceRevision, sequence, proof,
            { reason: observedOnly ? 'saved-repair-transition-observed' : contentChanged ? 'saved-content-transition' : 'saved-content-verified', repairIds: [...repairIds],
              ...(baselineReceipt ? { baselineReceipt } : {}),
              ...(domain === 'native' ? { pendingNativeTransition: pendingNativeTransition && !verified } : {}) }, !prior || prior.domain === 'unbound')) });
      }
    },
    reconcile(scope, sources) {
      const key = scopeKey(scope); if (!initialized(key)) return;
      const now = new Map(sources.map(source => [source.sourceId, source]));
      for (const row of latest(key).values()) {
        const source = now.get(row.source_id), old = JSON.parse(row.projection);
        if (!source || !sameContent(old, source)) revokeRow(key, row, 'current-content-revoked');
      }
    },
    retire(scope, reason) {
      const key = scopeKey(scope); if (!initialized(key)) return;
      for (const row of latest(key).values()) revokeRow(key, row, reason);
    },
    read(scope) {
      const key = scopeKey(scope), identity = { workspaceId, ...scope };
      if (!initialized(key)) return { format: 'memory-source-content-snapshot@1', status: 'uninitialized', scope: identity, items: [] };
      const rows = new Map(); for (const row of currentRows(key)) rows.set(row.source_id, row);
      const items = [];
      for (const entry of latest(key).values()) {
        if (!entry.active) continue;
        const original = rows.get(entry.source_id), source = original && JSON.parse(original.payload), content = JSON.parse(entry.projection);
        if (!entry.verified || !original || !original.active || original.revision !== entry.source_revision || !sameContent(content, source))
          return { format: 'memory-source-content-snapshot@1', status: 'needs-native-evidence', scope: identity, items: [] };
        if (source.audience !== 'public-narrative') continue;
        items.push({ ...source, ref: { ...identity, sourceId: entry.source_id, revision: entry.revision }, active: true,
          sourceRevision: original.revision, contentReceipt: JSON.parse(entry.receipt) });
      }
      const eligible = new Set(items.map(row => row.sourceId));
      for (const [id, row] of rows) if (row.active && JSON.parse(row.payload).audience === 'public-narrative' && !eligible.has(id))
        return { format: 'memory-source-content-snapshot@1', status: 'needs-native-evidence', scope: identity, items: [] };
      return { format: 'memory-source-content-snapshot@1', status: 'ready', scope: identity, items: structuredClone(items) };
    },
    history(scope) {
      const key = scopeKey(scope);
      return db.prepare('SELECT * FROM memory_v2_content WHERE scope=? ORDER BY source_id,sequence').all(key)
        .map(row => ({ sourceId: row.source_id, sequence: row.sequence, revision: row.revision, domain: row.domain,
          active: !!row.active, verified: !!row.verified, projection: JSON.parse(row.projection), receipt: JSON.parse(row.receipt) }));
    },
  });
}
