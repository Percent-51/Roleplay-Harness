import { createOriginalWorkshopDraft } from '../../runtime-adapters/native-editing/original-workshop-draft.mjs';

/** Full original-card drafts are retained by the shell, never reconstructed from editing DTOs. */
export function createOriginalCardWorkshopSessions(service) {
  let rows = [], disposed = false;
  const listeners = new Set(), pending = new Map();
  const emit = () => listeners.forEach(fn => fn());
  const key = scope => JSON.stringify([scope.runtimeId, scope.workId]);
  const ready = () => ['read', 'export'].every(method => typeof service?.[method] === 'function');
  return Object.freeze({
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    getSnapshot: () => rows,
    ready,
    async open(scope) {
      if (disposed || !ready() || !['rph', 'sillytavern'].includes(scope?.runtimeId) || !scope.workId) return;
      const id = key(scope), old = rows.find(row => row.id === id);
      if (old?.draft) return old;
      if (pending.has(id)) return pending.get(id);
      const row = { id, scope: { runtimeId: scope.runtimeId, workId: scope.workId }, phase: 'loading', error: null };
      rows = [...rows.filter(item => item.id !== id), row]; emit();
      const task = (async () => {
        try {
          const value = await Promise.resolve().then(() => service.read(row.scope));
          if (disposed) return;
          row.draft = createOriginalWorkshopDraft({ runtimeId: row.scope.runtimeId, card: value.card, preset: value.preset });
          row.pngAvailable = value.pngAvailable === true; row.phase = 'ready';
          row.savedDraftRevision = row.draft.snapshot().revision;
          row.savedRevision = value.revision;
          if (typeof service.save === 'function') row.save = async snapshot => {
            row.saving = true; rows = [...rows]; emit();
            try {
              const result = await service.save({ scope: row.scope, snapshot, expectedRevision: row.savedRevision });
              if (result?.saved !== true || !Number.isSafeInteger(result.revision))
                throw new Error('宿主未确认工作副本保存');
              row.savedRevision = result.revision; row.savedDraftRevision = snapshot.revision;
              row.saveReceipt = result;
              return result;
            } finally {
              row.saving = false;
              if (!disposed) { rows = [...rows]; emit(); }
            }
          };
          row.export = input => service.export({ scope: row.scope, ...input });
        } catch (error) { if (!disposed) { row.error = error; row.phase = 'error'; } }
        finally { pending.delete(id); if (!disposed) { rows = [...rows]; emit(); } }
        return row;
      })();
      pending.set(id, task); return task;
    },
    dispose() { disposed = true; listeners.clear(); },
  });
}
