// Pure shared helper for formatting AT/ST archive preflight stage coverage notices.
// Consumes ONLY explicit backend fields (`stageCoverage`, `stageDatabases`). Never infers.

/**
 * Format an explicit archive preflight notice for `stageCoverage` / `stageDatabases`.
 * Returns `null` when neither field is explicitly provided.
 */
export function formatAtArchiveStageNotice(preflight) {
  if (!preflight || typeof preflight !== 'object') return null;
  const hasCoverage = preflight.stageCoverage === 'complete' || preflight.stageCoverage === 'legacy-unknown';
  const hasCount = Number.isInteger(preflight.stageDatabases) && preflight.stageDatabases >= 0;
  if (!hasCoverage && !hasCount) return null;

  const count = hasCount ? preflight.stageDatabases : null;
  const countLabel = count !== null ? `随包面板对象库：${count} 个` : '随包面板对象库：未提供';

  if (preflight.stageCoverage === 'legacy-unknown') {
    return {
      severity: 'warning',
      coverage: 'legacy-unknown',
      stageDatabases: count,
      countLabel,
      title: '旧版 AT 单档缺少面板进度清单',
      detail: '随包面板对象库数量显示为 0 不能说明原档没有面板进度。建议保留源机另行导出或使用整库备份；若本机目标已有进度或残留，系统将仅允许「保留双方进度，另建分支或存档」。'
    };
  }

  if (preflight.stageCoverage === 'complete') {
    return {
      severity: 'info',
      coverage: 'complete',
      stageDatabases: count,
      countLabel,
      title: 'AT 面板进度预检',
      detail: count === 0
        ? '该包已包含完整面板进度清单，未附带面板对象库。'
        : `该包已包含完整面板进度清单（${count} 个对象库），将按分支重绑导入。`
    };
  }

  return {
    severity: 'info',
    coverage: 'st-stage',
    stageDatabases: count,
    countLabel,
    title: 'ST 面板数据预检',
    detail: count === 0
      ? '该包未附带面板对象库。'
      : `该包附带 ${count} 个面板对象库（图册与本地键值）。`
  };
}
