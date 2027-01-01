/**
 * Shared portable backup restore / export receipt formatter (v17 + v27).
 * Ensures partial restores, draftOnly outcomes, pending/conflict items,
 * preferenceRestore failures, and HTTP 400 export errors are never shown
 * as unqualified full success.
 */

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function asCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function firstText(...values) {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

export const PORTABLE_ZIP_SCOPE_NOTE =
  '便携包 (.zip) 仅包含作品、游戏快照与可迁移界面偏好；不含 API 密钥、全局信任、引擎预设、作者应用独立数据库或活世界整库，请勿仅凭 .zip 删除原机数据。';

export const MACHINE_MIGRATION_GUIDE =
  '整机换机请先保留原库、保存编辑并排空任务：Windows 使用桌面「离线维护 → 整库备份… / 还原整库…」（.rphx，同工作区替换不合并、先另备目标、未加密、不含密钥或全局信任）；Android 原生使用「备份与修复 → 导出整库维护快照 / 从维护快照还原」。';

/**
 * Format an `exportPortableBackupZip` receipt honestly so users never mistake
 * a portable `.zip` for a full-machine `.rphx` backup.
 */
export function formatPortableExportReceipt(result) {
  if (!result || typeof result !== 'object' || Object.keys(result).length === 0) {
    return {
      op: 'export',
      level: 'warn',
      partial: true,
      draftOnly: false,
      unconfirmed: true,
      headline: '未收到完整的导出回执，请核对目标文件后再决定',
      details: [PORTABLE_ZIP_SCOPE_NOTE],
      toast: '未收到完整的导出回执，请核对目标文件后再决定。',
      at: Date.now()
    };
  }
  if (result.status === 'cancelled') {
    return null;
  }
  if (result.delivered === false) {
    const reason = firstText(result.message, result.reason, result.status && result.status !== 'saved' ? result.status : '');
    return {
      op: 'export',
      level: 'error',
      partial: false,
      draftOnly: false,
      unconfirmed: false,
      headline: '便携包 (.zip) 导出未成功，未确认已保存文件',
      details: [
        reason ? `返回状态：${reason}。` : '导出未完成或文件未被保存，请保留原机数据后重试。',
        PORTABLE_ZIP_SCOPE_NOTE
      ],
      toast: reason
        ? `便携包 (.zip) 导出未成功（${reason}），请保留原机数据。`
        : '便携包 (.zip) 导出未成功，请保留原机数据后重试。',
      at: Date.now()
    };
  }
  if (result.delivered !== true || result.status !== 'saved') {
    return {
      op: 'export',
      level: 'warn',
      partial: true,
      draftOnly: false,
      unconfirmed: true,
      headline: '导出状态待核实，请先检查目标文件是否存在且完整',
      details: [
        '系统未收到明确的保存完成回执（delivered: true, status: "saved"），请勿推定导出成功。',
        PORTABLE_ZIP_SCOPE_NOTE
      ],
      toast: '导出状态待核实，请先检查保存的文件后再决定，勿删原机数据。',
      at: Date.now()
    };
  }
  const metaParts = [];
  if (typeof result.filename === 'string' && result.filename.trim()) metaParts.push(`文件名：${result.filename.trim()}`);
  if (Number.isFinite(result.byteLength) && result.byteLength >= 0) metaParts.push(`大小：${result.byteLength} 字节`);
  return {
    op: 'export',
    level: 'ok',
    partial: false,
    draftOnly: false,
    unconfirmed: false,
    headline: '已发起便携包 (.zip) 导出（不含引擎预设 / 作者独立库 / 活世界整库）',
    details: [
      ...(metaParts.length ? [metaParts.join(' · ')] : []),
      'Windows 浏览器下载只负责发起保存，请实际核对已落盘文件；Android 由系统文件选择器确认。',
      '包内仅含作品、游戏快照与可迁移界面偏好，已剔除 API 密钥。',
      '整机换机请保留原机并使用桌面「离线维护 → 整库备份…」（.rphx）或 Android「备份与修复 → 导出整库维护快照」。'
    ],
    toast: '已发起便携包 (.zip) 导出，请核对已保存文件（仅含作品、快照与可迁移界面偏好，不含引擎预设、作者独立库或活世界整库）',
    at: Date.now()
  };
}

/**
 * Summarize a `restorePortableBackupZip` backend receipt together with its
 * optional preflight `inspected` payload.
 */
export function summarizePortableRestoreReceipt(restored, inspected = null) {
  if (!restored || typeof restored !== 'object' || Object.keys(restored).length === 0) {
    return {
      op: 'restore',
      level: 'warn',
      partial: true,
      draftOnly: false,
      unconfirmed: true,
      headline: '未读到完整的恢复回执，请刷新作品库与设置核对',
      details: ['后端未返回可核实的恢复明细，系统不推定已完整成功，请勿盲目重复导入。'],
      conflictCount: 0,
      pendingCount: 0,
      preferenceStatus: 'unknown',
      toast: '未读到完整的恢复回执，请刷新作品库与设置核对，勿盲目重复导入。',
      at: Date.now()
    };
  }
  const r = restored;
  const insp = inspected && typeof inspected === 'object' ? inspected : {};

  const conflicts = asArray(r.conflicts);
  const pending = asArray(r.pending);
  const workMappings = asArray(r.restoredWorkMappings);
  const prefRestore = r.preferenceRestore && typeof r.preferenceRestore === 'object'
    ? r.preferenceRestore
    : null;
  const prefStatus = prefRestore?.status ? String(prefRestore.status) : '';
  const prefReason = prefRestore?.reason ? String(prefRestore.reason).trim() : '';
  const prefFailed = prefStatus === 'failed';
  const prefSkipped = prefStatus === 'skipped';
  const prefSkippedBenign = prefSkipped && prefReason === 'no-preferences';
  const hasPrefSignal = Boolean(
    insp?.preferences ||
    insp?.hasPreferences ||
    (prefRestore && prefStatus && prefStatus !== 'none' && !prefSkippedBenign)
  );

  // Never substitute preflight inspection counts for actual accepted restored counts.
  const restoredWorks = asCount(
    r.restoredCount ??
    r.worksRestored ??
    (workMappings.length > 0 ? workMappings.length : 0)
  );
  const restoredSessions = asCount(
    r.sessionsRestored ??
    r.restoredSessionsCount ??
    (Array.isArray(r.sessions) ? r.sessions.length : undefined) ??
    (Array.isArray(r.restoredSessionIds) ? r.restoredSessionIds.length : 0)
  );

  const hasFormalRestored = workMappings.length > 0 || restoredWorks > 0 || restoredSessions > 0;
  const partial = Boolean(
    r.partial === true ||
    conflicts.length > 0 ||
    pending.length > 0 ||
    (prefFailed && hasPrefSignal) ||
    (prefSkipped && !prefSkippedBenign && hasPrefSignal)
  );
  const draftOnly = Boolean(r.draftOnly === true);

  const details = [];
  if (workMappings.length > 0) {
    details.push(`已恢复作品映射 ${workMappings.length} 项`);
  } else if (restoredWorks > 0) {
    details.push(`已恢复作品 ${restoredWorks} 部`);
  }
  if (restoredSessions > 0) {
    details.push(`已恢复存档 ${restoredSessions} 份`);
  }
  if (conflicts.length > 0) {
    details.push(`存在冲突 ${conflicts.length} 项（已保留现有数据或生成副本）`);
  }
  if (pending.length > 0) {
    details.push(`待确认/未落盘 ${pending.length} 项`);
  }
  if (prefStatus === 'completed') {
    details.push('可迁移界面偏好已同步恢复（不含引擎预设与密钥）');
  } else if (prefFailed) {
    const reason = firstText(prefRestore?.message, prefRestore?.reason, prefRestore?.code, '请前往设置检查');
    details.push(`偏好设置恢复失败（${reason}）`);
  } else if (prefSkippedBenign) {
    details.push('备份包内无偏好设置，未改动当前配置');
  } else if (prefSkipped) {
    const reason = firstText(prefRestore?.message, prefRestore?.reason, prefRestore?.code);
    details.push(reason ? `偏好设置已跳过（${reason}）` : '偏好设置已跳过，未覆盖当前配置');
  }

  let level = 'ok';
  let headline = '便携包内内容已恢复（不含引擎预设 / 作者独立库 / 活世界整库）';
  if (draftOnly && hasFormalRestored) {
    level = 'warn';
    headline = '便携备份已部分恢复（含已正式恢复项，其余仍为草稿态或待处理）';
  } else if (draftOnly && partial) {
    level = 'warn';
    headline = '便携备份仅部分恢复，且仅保存为草稿态';
  } else if (draftOnly) {
    level = 'warn';
    headline = '便携备份仅恢复为草稿态，尚未覆盖正式作品或存档';
  } else if (partial) {
    level = 'warn';
    headline = '便携备份已部分恢复，请核对未完成或冲突项';
  }

  if (details.length === 0) {
    details.push(partial ? '部分内容未完成恢复，请在作品库与设置中核对。' : '同名内容已按保留副本规则处理。');
  }
  details.push('整机换机请保留原机并使用桌面「离线维护 → 还原整库…」（.rphx）核对完整数据。');

  const toast = partial || draftOnly
    ? `${headline}：${details.join('；')}`
    : `${headline}（${details.join('；')}）`;

  return {
    op: 'restore',
    level,
    partial,
    draftOnly,
    headline,
    details,
    conflictCount: conflicts.length,
    pendingCount: pending.length,
    preferenceStatus: prefStatus || 'none',
    toast,
    at: Date.now()
  };
}

/**
 * Format an error thrown by `exportPortableBackupZip` so HTTP 400 or structured
 * backend messages surface clearly to the user instead of failing silently.
 */
export function formatPortableExportError(error) {
  const status = Number(error?.status ?? error?.httpStatus ?? error?.cause?.status ?? 0);
  const code = firstText(error?.code, error?.errorCode, error?.cause?.code);
  const rawMessage = typeof error === 'string'
    ? error.trim()
    : firstText(error?.message, error?.error, error?.detail, error?.cause?.message);

  const details = [];
  if (status >= 400) details.push(`HTTP ${status}`);
  if (code) details.push(code);

  let headline = '导出便携备份失败';
  if (status === 400) {
    headline = '导出便携备份请求被拒绝（HTTP 400）';
  } else if (status === 401 || status === 403) {
    headline = '当前权限不允许导出便携备份';
  }

  const body = rawMessage || '后端未返回具体原因，请稍后重试或检查馆藏作品状态。';
  const fullDetail = details.length > 0 ? `${body}（${details.join(' / ')}）` : body;

  return {
    op: 'export',
    level: 'error',
    partial: false,
    draftOnly: false,
    status: status || 0,
    code,
    headline,
    details: [fullDetail],
    toast: `${headline}：${fullDetail}`,
    at: Date.now()
  };
}

/**
 * Format an error thrown during `inspectPortableBackupZip` or
 * `restorePortableBackupZip` into the same inline status object shape.
 */
export function formatPortableRestoreError(error) {
  const status = Number(error?.status ?? error?.httpStatus ?? error?.cause?.status ?? 0);
  const code = firstText(error?.code, error?.errorCode, error?.cause?.code);
  const rawMessage = typeof error === 'string'
    ? error.trim()
    : firstText(error?.message, error?.error, error?.detail, error?.cause?.message);
  const details = [];
  if (status >= 400) details.push(`HTTP ${status}`);
  if (code) details.push(code);
  const headline = '导入恢复便携备份失败';
  const body = rawMessage || '后端未返回具体原因，请确认 .zip 备份包完整后重试。';
  const fullDetail = details.length > 0 ? `${body}（${details.join(' / ')}）` : body;

  return {
    op: 'restore',
    level: 'error',
    partial: false,
    draftOnly: false,
    status: status || 0,
    code,
    headline,
    details: [fullDetail],
    toast: `${headline}：${fullDetail}`,
    at: Date.now()
  };
}

/**
 * Escape minimal HTML characters for safe inline status banner rendering.
 */
function escHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Render an inline status banner for settings / backup sheets.
 */
export function renderPortableBackupStatusHTML(status, esc = escHtml) {
  if (!status || typeof status !== 'object' || !status.headline) return '';
  const level = status.level === 'error' ? 'error' : (status.level === 'warn' ? 'warn' : 'ok');
  const bg = level === 'error'
    ? 'rgba(220, 68, 68, 0.10)'
    : level === 'warn'
      ? 'rgba(217, 138, 22, 0.12)'
      : 'rgba(22, 163, 74, 0.10)';
  const border = level === 'error'
    ? 'rgba(220, 68, 68, 0.35)'
    : level === 'warn'
      ? 'rgba(217, 138, 22, 0.40)'
      : 'rgba(22, 163, 74, 0.32)';
  const details = asArray(status.details).filter(Boolean);
  return `<div class="portable-backup-status is-${esc(level)}" role="${level === 'error' ? 'alert' : 'status'}" data-backup-op-status="${esc(status.op || 'unknown')}" data-backup-op-level="${esc(level)}" style="padding:10px 12px;border-radius:10px;border:1px solid ${border};background:${bg};font-size:12.5px;line-height:1.5;display:flex;flex-direction:column;gap:4px;">
    <strong>${esc(status.headline)}</strong>
    ${details.map((line) => `<span style="color:var(--text-secondary);">${esc(line)}</span>`).join('')}
  </div>`;
}
