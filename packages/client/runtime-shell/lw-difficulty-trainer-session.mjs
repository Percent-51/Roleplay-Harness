/**
 * Zero-DOM session controller for Living-World 3-tier dynamic difficulty
 * and optional plg-lw-trainer (hard-ledger patch / audit undo / fate directive).
 * Shared between Desktop v17 and Mobile v27.
 */

export const LW_DIFFICULTY_LABELS = Object.freeze({
  hardcore: '铁面硬核',
  relaxed: '平衡故事',
  protagonist: '主角光环',
});

export function createLwDifficultyTrainerSession(api) {
  const state = {
    enabled: false,
    difficultyMode: 'hardcore',
    audit: { assisted: false, patchCount: 0, directiveCount: 0, recentLogs: [] },
    pendingDirectives: [],
    editableFields: [],
    loading: false,
  };

  async function refresh(scope) {
    if (!scope?.workId || !api?.lwTrainer?.readState) return state;
    state.loading = true;
    try {
      const res = await api.lwTrainer.readState({
        workId: scope.workId,
        sessionId: scope.sessionId || 'main',
        ...(scope.branchId ? { branchId: scope.branchId } : {}),
      });
      if (res) {
        state.enabled = Boolean(res.enabled);
        state.difficultyMode = res.difficultyMode || state.difficultyMode;
        state.audit = res.audit || state.audit;
        state.pendingDirectives = Array.isArray(res.pendingDirectives) ? res.pendingDirectives : [];
        state.editableFields = Array.isArray(res.editableFields) ? res.editableFields : [];
      }
    } finally {
      state.loading = false;
    }
    return state;
  }

  async function setEnabled(enabled) {
    const res = await api.lwTrainer.saveSettings({ enabled: Boolean(enabled) });
    state.enabled = Boolean(res?.enabled ?? enabled);
    return state;
  }

  async function setDifficulty(scope, mode, targetScope = 'session') {
    const res = await api.lwTrainer.setDifficulty({
      workId: scope.workId,
      sessionId: scope.sessionId || 'main',
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
      mode,
      scope: targetScope,
    });
    state.difficultyMode = res?.mode || mode;
    return res;
  }

  async function applyPatch(scope, { actorOrTarget = 'world', patch, reason }) {
    const res = await api.lwTrainer.applyPatch({
      workId: scope.workId,
      sessionId: scope.sessionId || 'main',
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
      actorOrTarget,
      patch,
      ...(reason ? { reason } : {}),
    });
    if (res?.ok !== false) await refresh(scope);
    return res;
  }

  async function undoAudit(scope, auditId) {
    const res = await api.lwTrainer.undoAudit({
      workId: scope.workId,
      sessionId: scope.sessionId || 'main',
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
      auditId,
    });
    await refresh(scope);
    return res;
  }

  async function queueFateDirective(scope, { text, tone = '自然巧合' }) {
    const res = await api.lwTrainer.queueFateDirective({
      workId: scope.workId,
      sessionId: scope.sessionId || 'main',
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
      text,
      tone,
    });
    await refresh(scope);
    return res;
  }

  return Object.freeze({
    state,
    refresh,
    setEnabled,
    setDifficulty,
    applyPatch,
    undoAudit,
    queueFateDirective,
  });
}
