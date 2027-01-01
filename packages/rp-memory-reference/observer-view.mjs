/**
 * rp-memory-reference / observer-view：观察者读取索引、角色化检索与读取。
 *
 * 授权单位是“显式关系 + 获准来源”：
 * - observed：观察关系指向的来源；
 * - told：告知关系指向的 statement 来源（不是 about 底层来源）；
 * - believed：只在对象已由 observation/telling 授权时标注，不扩大读取范围。
 *
 * 角色可见输出不包含 aboutSourceRef、无权证据引用、拒绝计数或维护者诊断。
 */

import {
  MEMORY_SCHEMA_VERSION,
  compareIds,
  contentHashOf,
  fail
} from './source-index.mjs';

const KNOWLEDGE_RANK = Object.freeze({ observed: 0, told: 1, believed: 2 });
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const MAX_QUERY_LENGTH = 200;

function knowledgeIdOf(entry) {
  if (entry.type === 'observed') return entry.observationId;
  if (entry.type === 'told') return entry.tellingId;
  return entry.beliefId;
}

function compareKnowledge(left, right) {
  const rankDiff = KNOWLEDGE_RANK[left.type] - KNOWLEDGE_RANK[right.type];
  if (rankDiff !== 0) return rankDiff;
  return compareIds(knowledgeIdOf(left), knowledgeIdOf(right));
}

/**
 * 构建 observerId -> sourceId -> { sourceRef, knowledge[] } 的读取索引。
 * 只在构造期调用一次；索引不写回输入，也不对外暴露可变引用。
 */
export function buildAccessIndex(relations) {
  const access = new Map();

  const ensureEntry = (observerId, sourceRef) => {
    let byObserver = access.get(observerId);
    if (byObserver === undefined) {
      byObserver = new Map();
      access.set(observerId, byObserver);
    }
    let entry = byObserver.get(sourceRef.sourceId);
    if (entry === undefined) {
      entry = { sourceRef, knowledge: [] };
      byObserver.set(sourceRef.sourceId, entry);
    }
    return entry;
  };

  for (const observation of relations.observations) {
    const entry = ensureEntry(observation.observerId, observation.sourceRef);
    entry.knowledge.push({
      type: 'observed',
      observationId: observation.observationId,
      observedAt: observation.clock
    });
  }

  for (const telling of relations.tellings) {
    const entry = ensureEntry(telling.recipientId, telling.statementSourceRef);
    entry.knowledge.push({
      type: 'told',
      tellingId: telling.tellingId,
      tellerId: telling.tellerId,
      toldAt: telling.clock
    });
  }

  for (const belief of relations.beliefs) {
    const byObserver = access.get(belief.holderId);
    // 构造期已检查 object 必须已由观察/告知授权；这里仍不猜、不补。
    const entry = byObserver === undefined ? undefined : byObserver.get(belief.objectSourceRef.sourceId);
    if (entry === undefined) continue;
    const item = {
      type: 'believed',
      beliefId: belief.beliefId,
      basis: belief.basis,
      since: belief.clock,
      evidenceRefs: belief.evidenceRefs
    };
    if (belief.confidence !== undefined) item.confidence = belief.confidence;
    entry.knowledge.push(item);
  }

  for (const byObserver of access.values()) {
    const sourceIdSet = new Set(byObserver.keys());
    for (const entry of byObserver.values()) {
      entry.sourceIdSet = sourceIdSet;
      entry.knowledge.sort(compareKnowledge);
    }
  }
  return access;
}

export function isRegisteredObserver(access, observerId) {
  return access.has(observerId);
}

export function canReadSource(access, observerId, sourceId) {
  const byObserver = access.get(observerId);
  return byObserver !== undefined && byObserver.has(sourceId);
}

/**
 * 角色可见视图标识：覆盖该观察者已授权来源及其角色可见知情身份，不含全库指纹。
 * 无权来源变化不改变它；获准来源改正文/修订或观察/告知/信念身份变化会改变它。
 */
export function viewIdOf({ snapshot, observerId, byObserver }) {
  const sources = [];
  for (const [sourceId, entry] of byObserver) {
    const source = snapshot.sourcesById.get(sourceId);
    if (source === undefined) continue;
    sources.push({
      sourceId,
      revision: source.revision,
      contentHash: source.contentHash,
      knowledge: roleKnowledgeOf(entry)
    });
  }
  sources.sort((left, right) => compareIds(left.sourceId, right.sourceId));
  return contentHashOf({
    schema: 'rp-memory-reference-role-view/2',
    instanceId: snapshot.identity.instanceId,
    branchId: snapshot.identity.branchId,
    policyVersion: snapshot.identity.policyVersion,
    observerId,
    sources
  });
}

/** 角色可见知识：去掉 about 链，信念证据只保留 holder 自己也可读的来源。 */
function roleKnowledgeOf(accessEntry) {
  return accessEntry.knowledge.map((item) => {
    if (item.type === 'observed') {
      return {
        type: 'observed',
        observationId: item.observationId,
        observedAt: item.observedAt
      };
    }
    if (item.type === 'told') {
      return {
        type: 'told',
        tellingId: item.tellingId,
        tellerId: item.tellerId,
        toldAt: item.toldAt
      };
    }
    const evidence = item.evidenceRefs
      .filter((ref) => accessEntry.sourceIdSet.has(ref.sourceId))
      .map((ref) => ({ ...ref }))
      .sort((left, right) => compareIds(left.sourceId, right.sourceId)
        || compareIds(left.revision, right.revision));
    const believed = {
      type: 'believed',
      beliefId: item.beliefId,
      basis: item.basis,
      since: item.since,
      evidence
    };
    if (item.confidence !== undefined) believed.confidence = item.confidence;
    return believed;
  });
}

function baseSourceView(snapshot, source, accessEntry) {
  return {
    sourceRef: {
      instanceId: snapshot.identity.instanceId,
      branchId: snapshot.identity.branchId,
      sourceId: source.sourceId,
      revision: source.revision
    },
    sourceId: source.sourceId,
    revision: source.revision,
    contentHash: source.contentHash,
    text: source.text,
    clock: source.clock,
    knowledge: roleKnowledgeOf(accessEntry)
  };
}

export function normalizeQuery(rawQuery) {
  if (typeof rawQuery !== 'string') fail('memory_query_invalid', 'type');
  const query = rawQuery.trim();
  if (query.length === 0) fail('memory_query_invalid', 'empty');
  if (query.length > MAX_QUERY_LENGTH) fail('memory_query_invalid', 'too-long');
  const terms = [...new Set(query.toLowerCase().split(/\s+/u).filter((term) => term.length > 0))];
  if (terms.length === 0) fail('memory_query_invalid', 'empty');
  return { query, terms };
}

export function normalizeLimit(limit) {
  if (limit === undefined) return DEFAULT_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    fail('memory_input_invalid', 'limit');
  }
  return limit;
}

function matchSource(source, terms) {
  const haystack = [source.text, ...source.keywords, ...source.entities]
    .join('\n')
    .toLowerCase();
  const matchedTerms = terms.filter((term) => haystack.includes(term));
  return matchedTerms;
}

/**
 * 在观察者获准范围内检索。
 * 返回完整原文单元与来源身份；不返回无权来源的任何信息。
 */
export function searchAuthorized({ snapshot, observerId, viewId, byObserver, query, limit }) {
  const { query: normalizedQuery, terms } = normalizeQuery(query);
  const resolvedLimit = normalizeLimit(limit);

  const scored = [];
  for (const [sourceId, entry] of byObserver) {
    const source = snapshot.sourcesById.get(sourceId);
    if (source === undefined) continue;
    const matchedTerms = matchSource(source, terms);
    if (matchedTerms.length === 0) continue;
    scored.push({ source, accessEntry: entry, matchedTerms });
  }

  scored.sort((left, right) => {
    const scoreDiff = right.matchedTerms.length - left.matchedTerms.length;
    if (scoreDiff !== 0) return scoreDiff;
    const idDiff = compareIds(left.source.sourceId, right.source.sourceId);
    if (idDiff !== 0) return idDiff;
    return compareIds(left.source.revision, right.source.revision);
  });

  const hits = scored.slice(0, resolvedLimit).map(({ source, accessEntry: entry, matchedTerms }) => ({
    ...baseSourceView(snapshot, source, entry),
    matchedTerms: [...matchedTerms],
    score: matchedTerms.length
  }));

  return {
    observerId,
    query: normalizedQuery,
    terms,
    hits,
    notFound: hits.length === 0,
    trace: {
      tool: 'search',
      viewId,
      observerId,
      resultCount: hits.length
    }
  };
}

export function readAuthorized({ snapshot, observerId, viewId, source, accessEntry }) {
  return {
    available: true,
    observerId,
    source: baseSourceView(snapshot, source, accessEntry),
    trace: {
      tool: 'read',
      viewId,
      observerId,
      available: true
    }
  };
}

export function unavailableRead({ observerId, viewId }) {
  return {
    available: false,
    reason: 'not-available',
    observerId,
    trace: {
      tool: 'read',
      viewId,
      observerId,
      available: false
    }
  };
}

function candidateIdOf(viewId, sourceRef) {
  const digest = contentHashOf({ viewId, sourceRef });
  return `mem:${digest.slice('sha256:'.length, 'sha256:'.length + 24)}`;
}

export function candidatesAuthorized({ snapshot, observerId, viewId, byObserver, query, limit }) {
  const result = searchAuthorized({ snapshot, observerId, viewId, byObserver, query, limit });
  const candidates = result.hits.map((hit) => ({
    candidateId: candidateIdOf(viewId, hit.sourceRef),
    sourceRef: hit.sourceRef,
    text: hit.text,
    knowledge: hit.knowledge,
    matchedTerms: hit.matchedTerms,
    score: hit.score,
    basis: {
      observerId,
      viewId,
      policyVersion: snapshot.identity.policyVersion
    }
  }));
  return {
    observerId,
    candidates,
    trace: {
      tool: 'candidates',
      viewId,
      observerId,
      resultCount: candidates.length
    }
  };
}

/**
 * 维护者总览：包含全部原文、about 链与完整证据。
 * `audience` 是显式标记，不是访问控制；调用方不得把它当角色 material packet。
 */
export function maintainerOverview({ snapshot }) {
  const access = snapshot.access;

  const observers = [];
  for (const [observerId, byObserver] of access) {
    const knowledgeCounts = { observed: 0, told: 0, believed: 0 };
    const readableSourceIds = [];
    for (const [sourceId, entry] of byObserver) {
      readableSourceIds.push(sourceId);
      for (const item of entry.knowledge) knowledgeCounts[item.type] += 1;
    }
    readableSourceIds.sort(compareIds);
    observers.push({ observerId, readableSourceIds, knowledgeCounts });
  }
  observers.sort((left, right) => compareIds(left.observerId, right.observerId));

  const warnings = [];
  for (const source of snapshot.sources) {
    let readers = 0;
    for (const byObserver of access.values()) {
      if (byObserver.has(source.sourceId)) readers += 1;
    }
    if (readers === 0) warnings.push({ code: 'unread_source', detail: source.sourceId });
  }
  for (const telling of snapshot.relations.tellings) {
    if (telling.aboutSourceRef === null) continue;
    if (!canReadSource(access, telling.tellerId, telling.aboutSourceRef.sourceId)) {
      warnings.push({ code: 'teller_without_about_access', detail: telling.tellingId });
    }
  }
  for (const belief of snapshot.relations.beliefs) {
    const filtered = belief.evidenceRefs.some(
      (ref) => !canReadSource(access, belief.holderId, ref.sourceId)
    );
    if (filtered) warnings.push({ code: 'belief_evidence_filtered', detail: belief.beliefId });
  }

  return {
    audience: 'maintainer-only',
    schema: MEMORY_SCHEMA_VERSION,
    scope: {
      instanceId: snapshot.identity.instanceId,
      branchId: snapshot.identity.branchId,
      policyVersion: snapshot.identity.policyVersion,
      scopeHash: snapshot.scopeHash,
      sourceCount: snapshot.sources.length,
      relationCount: snapshot.relations.observations.length
        + snapshot.relations.tellings.length
        + snapshot.relations.beliefs.length
    },
    sources: snapshot.sources.map((source) => ({
      sourceRef: {
        instanceId: snapshot.identity.instanceId,
        branchId: snapshot.identity.branchId,
        sourceId: source.sourceId,
        revision: source.revision
      },
      text: source.text,
      clock: source.clock,
      contentHash: source.contentHash,
      keywords: [...source.keywords],
      entities: [...source.entities]
    })),
    observations: snapshot.relations.observations.map((entry) => ({ ...entry, sourceRef: { ...entry.sourceRef } })),
    tellings: snapshot.relations.tellings.map((entry) => ({
      ...entry,
      statementSourceRef: { ...entry.statementSourceRef },
      aboutSourceRef: entry.aboutSourceRef === null ? null : { ...entry.aboutSourceRef }
    })),
    beliefs: snapshot.relations.beliefs.map((entry) => ({
      ...entry,
      objectSourceRef: { ...entry.objectSourceRef },
      evidenceRefs: entry.evidenceRefs.map((ref) => ({ ...ref }))
    })),
    observers,
    warnings
  };
}

export { DEFAULT_LIMIT, MAX_LIMIT };
