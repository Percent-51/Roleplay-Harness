import { createStoryMemory } from './story-memory.mjs';
import { randomUUID } from 'node:crypto';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';

export const CURRENT_ARCHIVE_METHODS = Object.freeze(['list','create','update','suppress','restore','search','currentContext','directory','readByIds','archiveDiaries','undoDiaryArchive','deduplicateArchive','listDeduplications','undoDeduplication','exportMemories','importMemories']);
/** Authority is issued from the original saved session, never a browser-supplied scope. */
export function createCurrentArchiveIssuer02({ openArchive, assertAccess, onRetire, readPlayPreference }) {
  let current, reading;
  let issued = 0, selected = 0;
  // Record order before any I/O; a failed open must not revoke a working view.
  const beginProjection = method => ({ order: ++issued,
    selects: ['playOpen', 'playFork', 'switchBranch'].includes(method) });
  const canProject = (ticket, key) => {
    if (ticket.order < selected) return false;
    const active = reading?.key ?? current?.bindingKey;
    return ticket.selects || !active || key === active;
  };
  const clear = () => {
    (reading ?? current)?.display?.abort();
    if (current) onRetire?.(current.scope.sessionId);
    current = undefined;
    reading = undefined;
  };
  const retired = () => { throw hostError('PLAY_ARCHIVE_RETIRED', '档案绑定已退休，请打开当前会话'); };
  const check = row => { if (current !== row) retired(); assertAccess('archive', row.scope); };
  const options = (value = {}, extra = []) => { fields(value, ['view','actorId','cycle', ...extra]); return value; };
  const serviceFor = row => Object.freeze({
    auditArchive(input) {
      check(row); fields(input,['repair','confirmed','auditId']);
      if (typeof row.archive.auditArchive !== 'function') throw hostError('MEMORY_ARCHIVE_ACCESS','当前存档未提供校勘');
      if (input.repair === undefined || input.repair === false) {
        const report = row.archive.auditArchive();
        row.audit = { id:randomUUID(), report:JSON.stringify(report) };
        return { ...report, auditId:row.audit.id };
      }
      if (input.repair !== true || input.confirmed !== true || !input.auditId)
        throw hostError('MEMORY_ARCHIVE_CONFIRMATION_REQUIRED','请先查看体检结果，再确认修复');
      if (row.audit?.id !== input.auditId || row.audit.report !== JSON.stringify(row.archive.auditArchive()))
        throw hostError('MEMORY_ARCHIVE_AUDIT_STALE','请重新检查当前档案');
      delete row.audit;
      return row.archive.auditArchive({ repair:true });
    },
    list(input = {}) {
      check(row);
      const page = row.archive.list(options(input,['kind','query','includeSuppressed','limit','offset','presentation']));
      return row.projectList ? row.projectList(page) : page;
    },
    ...(typeof row.archive.archiveDiaries === 'function' ? {
      archiveDiaries(input) { check(row); fields(input,['cycle','beforeTime']); return row.archive.archiveDiaries(input); },
    } : {}),
    ...(typeof row.archive.undoDiaryArchive === 'function' ? {
      undoDiaryArchive(id) { check(row); return row.archive.undoDiaryArchive(id); },
    } : {}),
    ...(typeof row.archive.deduplicateArchive === 'function' ? {
      deduplicateArchive(input = {}) { check(row); return row.archive.deduplicateArchive(options(input, ['dedupMode', 'similarityThreshold'])); },
    } : {}),
    ...(typeof row.archive.listDeduplications === 'function' ? {
      listDeduplications(input = {}) { check(row); return row.archive.listDeduplications(options(input)); },
    } : {}),
    ...(typeof row.archive.undoDeduplication === 'function' ? {
      undoDeduplication(id, view = {}) { check(row); return row.archive.undoDeduplication(id, options(view)); },
    } : {}),
    ...(typeof row.archive.exportMemories === 'function' ? {
      exportMemories() { check(row); return row.archive.exportMemories(); },
    } : {}),
    ...(typeof row.archive.importMemories === 'function' ? {
      importMemories(payload) { check(row); return row.archive.importMemories(payload); },
    } : {}),
    create(input, view = {}) { check(row); fields(input,['kind','title','text','pinned']); return row.archive.create(input,options(view)); },
    update(id, patch, view = {}) { check(row); fields(patch,['title','text','pinned','status']); return row.archive.update(id,patch,options(view)); },
    suppress(id, view = {}) { check(row); return row.archive.suppress(id,options(view)); },
    restore(id, view = {}) { check(row); return row.archive.restore(id,options(view)); },
    async search(input = {}) { check(row); const result = await row.archive.search(options(input,['query','purpose','route','signal'])); check(row); return result; },
    currentContext(view = {}) { check(row); if (!row.scene) throw hostError('HOST_02_BINDING','当前档案尚未提供现场'); return row.archive.currentContext(row.scene,options(view)); },
    directory(view = {}) { check(row); return row.archive.directory(options(view)); },
    readByIds(input, view = {}) { check(row); fields(input,['ids','signal']); return row.archive.readByIds(input,options(view)); },
  });
  return Object.freeze({
    beginProjection,
    // A receipt can outlive its page. Never authorize a new automatic translation
    // for it, even if the same save has since been opened again.
    displaySignal(snapshot) {
      const active = reading ?? current;
      const binding = reading ? snapshot.historyBinding : snapshot.archiveBinding;
      if (!active || binding?.bindingId !== active.bindingId) return;
      active.display ??= new AbortController();
      return active.display.signal;
    },
    // A history-only lease must never resolve through scope(), service(), memory() or capture().
    projectLwn(snapshot, ticket = beginProjection('playOpen')) {
      const key = memoryV2ScopeKey(snapshot.memoryScope);
      if (!canProject(ticket, key)) return snapshot;
      if (ticket.selects) selected = ticket.order;
      if (reading?.key !== key) {
        clear();
        reading = { key, scope: Object.freeze({ ...snapshot.memoryScope }), bindingId: randomUUID() };
        reading.openingId = snapshot.opening?.id ?? snapshot.openingId;
      }
      return { ...snapshot, historyBinding: { bindingId: reading.bindingId, scope: reading.scope } };
    },
    composerTarget(bindingId) {
      const owner = reading ?? current;
      if (!owner || owner.bindingId !== bindingId || (!reading && owner.scope.runtimeId === 'cooperative-rp-runtime')) retired();
      assertAccess('archive', owner.scope);
      return { scope: owner.scope, openingId: owner.openingId ?? null };
    },
    historyScope(bindingId) {
      if (!reading || reading.bindingId !== bindingId) retired();
      assertAccess('archive', reading.scope);
      return reading.scope;
    },
    async project(snapshot, admission) {
      if (!snapshot?.memoryScope) return snapshot;
      const ticket = admission ?? beginProjection('playOpen');
      const key = memoryV2ScopeKey(snapshot.memoryScope);
      if (!canProject(ticket, key)) return snapshot;
      const supported = ['agent-tavern','cooperative-rp-runtime','sillytavern'].includes(snapshot.runtimeId);
      const bound = supported ? await openArchive(snapshot) : undefined;
      if (!canProject(ticket, key)) {
        // Direct archive callers require a live lease. RPC callers still need the original receipt.
        if (!admission) retired();
        return snapshot;
      }
      if (bound && memoryV2ScopeKey(bound.scope) !== key) retired();
      if (ticket.selects) selected = ticket.order;
      if (reading || current && current.bindingKey !== key) clear();
      if (!bound) return snapshot;
      if (current?.memory && current.archive !== bound.archive) clear();
      if (!current) current = { ...bound, readPlayPreference, bindingKey:key, bindingId:randomUUID() };
      else Object.assign(current,bound);
      if (current.storyState && !current.memory && ['sillytavern','agent-tavern'].includes(current.scope.runtimeId)) {
        const owner = current;
        current.memory = createStoryMemory(owner, () => check(owner));
      }
      current.openingId = snapshot.opening?.id ?? snapshot.openingId;
      return { ...snapshot, archiveBinding: { bindingId:current.bindingId, scope:current.scope, bindingKey:current.bindingKey,
        ...current.memory?.describe(), capabilities: { presentation: true },
        methods:CURRENT_ARCHIVE_METHODS.filter(method=>(method!=='currentContext'||current.scene) &&
          (!['archiveDiaries','undoDiaryArchive','deduplicateArchive','listDeduplications','undoDeduplication','exportMemories','importMemories'].includes(method)||typeof current.archive[method]==='function')) } };
    },
    maintenanceTarget() {
      if (!current) return;
      check(current);
      const { workspaceId, runtimeId, workId, sessionId } = current.scope;
      return { workspaceId, runtimeId, workId, sessionId,
        ...(runtimeId === 'cooperative-rp-runtime' && { openingId: current.openingId }) };
    },
    // A frame may outlive its provisioning request. Only retain a revocation
    // check for this binding, not the principal or a service for another archive.
    capture(scope) {
      const owner = current;
      if (!owner || owner.bindingKey !== memoryV2ScopeKey(scope)) return undefined;
      check(owner);
      return () => { if (current !== owner) retired(); };
    },
    scope(bindingId) { if (!current || bindingId !== current.bindingId) retired(); check(current); return current.scope; },
    memory(method, input) {
      if (!current?.memory || current.bindingId !== input.bindingId) retired();
      return current.memory.execute(method, input);
    },
    service(bindingId) { if (!current || bindingId !== current.bindingId) retired(); check(current); return serviceFor(current); },
    retire(input, ticket = beginProjection('playClose')) {
      if (ticket.order < selected) return;
      const active = reading ?? current;
      if (!input || !active || ['runtimeId','workId','sessionId'].every(key => active.scope[key] === input[key])) {
        selected = ticket.order;
        clear();
      }
    },
  });
}
