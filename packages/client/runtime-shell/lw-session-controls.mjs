// SPDX-License-Identifier: AGPL-3.0
// Shared v1.1 Living-World same-save branch management, per-actor model overrides,
// turn context-hiding, and full-branch story-book scope helpers (rph-0.2-api.md L259-275).

export function isFormalLwSnapshot(snapshot) {
  return Boolean(
    snapshot &&
    snapshot.runtimeId === 'cooperative-rp-runtime' &&
    snapshot.protocol === 'lw-work/v1' &&
    typeof snapshot.workId === 'string' && snapshot.workId.trim() &&
    typeof snapshot.sessionId === 'string' && snapshot.sessionId.trim() &&
    typeof snapshot.branchId === 'string' && snapshot.branchId.trim() &&
    typeof snapshot.opening?.id === 'string' && snapshot.opening.id.trim()
  );
}

/**
 * Strictly extracts canonical LW session scope S from playOpen/playRead top-level fields.
 * NEVER uses composite memoryScope.branchId.
 */
export function buildLwSessionScope(snapshot) {
  if (!isFormalLwSnapshot(snapshot)) return null;
  return {
    runtimeId: 'cooperative-rp-runtime',
    workId: snapshot.workId.trim(),
    sessionId: snapshot.sessionId.trim(),
    branchId: snapshot.branchId.trim(),
    openingId: snapshot.opening.id.trim(),
  };
}

export function getLwExpectedRevision(snapshot) {
  if (!snapshot || snapshot.revision === undefined || snapshot.revision === null) return '';
  return String(snapshot.revision).trim();
}

export function isLwChroniclerBusy(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  if (snapshot.lwChronicler?.status === 'pending') return true;
  if (snapshot.generation?.state === 'running' || snapshot.generation?.state === 'cancelling') return true;
  return false;
}

export function extractLwEligibleActors(snapshot, overrideMap = {}) {
  const seen = new Map();
  const add = (id, name) => {
    const cleanId = String(id || '').trim();
    if (!cleanId || cleanId === 'player') return;
    if (!seen.has(cleanId)) {
      seen.set(cleanId, { id: cleanId, name: String(name || cleanId).trim() || cleanId });
    } else if (name && seen.get(cleanId).name === cleanId) {
      seen.get(cleanId).name = String(name).trim();
    }
  };
  const ingestObjectMap = (obj) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v === 'object') {
        add(v.actorId || v.id || k, v.name || v.displayName || v.label || k);
      } else {
        add(k, typeof v === 'string' && v.trim() ? v : k);
      }
    }
  };
  ingestObjectMap(snapshot?.lwFrame?.characters);
  ingestObjectMap(snapshot?.characters);
  const candidates = [
    ...(Array.isArray(snapshot?.actors) ? snapshot.actors : []),
    ...(Array.isArray(snapshot?.lwFrame?.actors) ? snapshot.lwFrame.actors : []),
    ...(Array.isArray(snapshot?.lwFrame?.characters) ? snapshot.lwFrame.characters : []),
    ...(Array.isArray(snapshot?.lwFrame?.present) ? snapshot.lwFrame.present : []),
    ...(Array.isArray(snapshot?.lwUi?.actors) ? snapshot.lwUi.actors : []),
    ...(Array.isArray(snapshot?.lwActors) ? snapshot.lwActors : []),
  ];
  for (const item of candidates) {
    if (typeof item === 'string') add(item, item);
    else if (item && typeof item === 'object') {
      const id = item.actorId || item.id;
      const name = item.name || item.displayName || item.label || id;
      if (id) add(id, name);
    }
  }
  if (overrideMap && typeof overrideMap === 'object') {
    for (const actorId of Object.keys(overrideMap)) add(actorId, actorId);
  }
  return [...seen.values()];
}

export function formatLwBranchMeta(branch) {
  if (!branch || typeof branch !== 'object') return '';
  const parts = [];
  if (branch.parentBranchId) {
    parts.push(`分叉自 ${branch.parentBranchId}${branch.forkTurn != null ? ` 第 ${branch.forkTurn} 轮` : ''}`);
  } else {
    parts.push('主时间线');
  }
  if (Number.isFinite(Number(branch.turnCount))) {
    parts.push(`${Number(branch.turnCount)} 轮`);
  }
  if (branch.updatedAt) {
    const d = new Date(branch.updatedAt);
    if (!Number.isNaN(d.getTime())) {
      parts.push(d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
    }
  }
  return parts.join(' · ');
}

export function formatLwSessionControlError(error, { actionLabel = '操作' } = {}) {
  const code = String(error?.code || '').trim();
  switch (code) {
    case 'TURN_BUSY':
      return '当前回合仍在生成、场记整理或恢复中（TURN_BUSY），请等待本轮结束后再操作。';
    case 'REVISION_CONFLICT':
      return '当前分支修订已更新（REVISION_CONFLICT），已重新读取最新状态，请核对后再确认。';
    case 'LW_TURN_MISMATCH':
      return '目标楼层与当前分支不一致（LW_TURN_MISMATCH），请刷新当前分支后再试。';
    case 'LW_BRANCH_MISMATCH':
      return '当前活动分支已变化（LW_BRANCH_MISMATCH），已重新核对最新分支。';
    case 'BRANCH_NOT_FOUND':
      return '目标分支不存在或已移除（BRANCH_NOT_FOUND），已刷新分支列表。';
    case 'LW_ACTOR_UNKNOWN':
      return '所选角色不在当前支线可选演员范围内（LW_ACTOR_UNKNOWN），请核对角色列表。';
    case 'LW_MODEL_UNKNOWN':
      return '所选模型通道未登记或已撤权（LW_MODEL_UNKNOWN），不会自动回落；请重选可用通道或清空覆写。';
    case 'LW_MODEL_CONFLICT':
      return '模型通道配置发生冲突（LW_MODEL_CONFLICT），请关闭并重开当前存档刷新通道表后再试。';
    case 'RPH_02_NO_RECEIPT':
    case 'REQUEST_OUTCOME_UNKNOWN':
      return `${actionLabel}请求中断且未收回执，已优先向宿主核对当前活动分支，切勿自动重试。`;
    default:
      return String(error?.publicMessage || error?.message || `${actionLabel}未完成，请核对当前分支状态后重试。`);
  }
}
