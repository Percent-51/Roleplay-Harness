// SPDX-License-Identifier: AGPL-3.0
// Shared client helpers for:
// 1) Offline Archive Migration, Library Rescue & Safe Mode (rph-0.2-api.md L243-260)
// 2) ST Historical Swipe Read-Only Browser & Atomic Fork (rph-0.2-api.md L320-327)

const sensitiveDataWarning = '源数据中检测到未清理的 API 密钥或凭据，已阻止导出或导入；请先检查源文件，切勿原样重试。';
export const MAINTENANCE_ERROR_MESSAGES = Object.freeze({
  TRANSFER_HOST_BUSY: '还有正在打开的故事或备份任务未结束，请先关闭故事窗口再操作。',
  TRANSFER_RECOVERY_REQUIRED: '上次备份或还原中途断开了，请先点一次「开启安全模式」自动清理未完成的步骤。',
  TRANSFER_SECRET: sensitiveDataWarning,
  TRANSFER_CONFIRM: '该操作会修改存档或本机数据，需要你明确确认后再执行。',
  TRANSFER_CONFLICT: '目标存档存在分支或版本冲突，请先重新检查并选择「保留双分支」或「先备份再替换」。',
  TRANSFER_STALE: '检查结果已过期或目标存档有新进展，请重新检查确认，不要直接重试。',
  TRANSFER_WORK: '待导入档案与本机已安装作品、版本或开局不匹配，请核对作品后再试。',
  TRANSFER_ST_SESSION: '酒馆存档损坏，未能备份整库。请保留原目录，先逐档导出仍能读取的进度。',
  TRANSFER_ST_COLLISION: '本机有损坏的酒馆存档与备份同名，未还原。请保留原目录，换用空目录核对备份。',
  TRANSFER_DENIED: '当前窗口没有离线维护权限，请关闭游玩窗口后通过本机维护工具发起。',
  TRANSFER_EXISTS: '目标导出文件已存在，请换用新文件名避免覆盖。',
  TRANSFER_INPUT: '请求参数或文件格式不合法，请重新选择文件后再试。',
  TRANSFER_FAILED: '存档迁移或备份未能完成，请检查目录权限与磁盘空间后再试。'
});

export function formatMaintenanceError(error) {
  const code = String(error?.code || error?.error?.code || '').trim();
  const mapped = MAINTENANCE_ERROR_MESSAGES[code];
  if (mapped) return mapped;
  return MAINTENANCE_ERROR_MESSAGES.TRANSFER_FAILED;
}

export function isSafeModeActive(bootstrap) {
  return bootstrap?.restoreStatus?.safeMode === true;
}

export function describeRestoreStatus(bootstrap) {
  const rs = bootstrap?.restoreStatus;
  if (!rs || typeof rs !== 'object') {
    return { safeMode: false, reasons: [], quarantinedCount: 0, summary: '' };
  }
  const safeMode = rs.safeMode === true;
  const reasons = Array.isArray(rs.reasons) ? rs.reasons.map(r => String(r)).filter(Boolean) : [];
  const quarantinedCount = Number.isSafeInteger(rs.quarantinedCount) ? rs.quarantinedCount : 0;
  const parts = [];
  if (reasons.length) parts.push(`触发原因：${reasons.join('、')}`);
  if (quarantinedCount > 0) parts.push(`已隔离异常项 ${quarantinedCount} 处`);
  parts.push('外部插件已暂停加载，排障完成后可在「设置 → 数据备份」退出安全模式');
  return {
    safeMode,
    reasons,
    quarantinedCount,
    summary: safeMode ? parts.join('；') : ''
  };
}

/**
 * Wraps a trusted shell maintenance proxy (invoking /api/rph-0.2/maintenance).
 * Never exposes bearer tokens, raw filesystem paths, or card objects to guest pages/models.
 */
export function createArchiveMaintenanceClient(proxy) {
  // The mobile client can initialise before the private WebMessage ports exist.
  // The environment marker is not a capability: only the installed shell can open a picker.
  const android = !proxy && globalThis.navigator?.userAgent?.split(' ').includes('RPHFullApp/1');
  if (android) return Object.freeze({
    available: true,
    openNative(action) {
      const shell = globalThis.RPHAndroidShell;
      if (typeof shell?.openMaintenance !== 'function')
        throw Object.assign(new Error('手机文件服务尚未就绪，请稍候再试。'), { code: 'EXPORT_NOT_READY' });
      shell.openMaintenance(action);
    },
  });
  const invoke = async (method, input = {}) => {
    if (!proxy || typeof proxy.invoke !== 'function') {
      throw Object.assign(
        new Error('当前处于在线游玩窗口，离线迁移与整库还原须退出故事窗口后通过本机维护工具执行。'),
        { code: 'MAINTENANCE_UNAVAILABLE' }
      );
    }
    const res = await proxy.invoke(method, input);
    if (res && typeof res === 'object' && res.ok === false) {
      throw Object.assign(new Error(formatMaintenanceError(res.error)), { code: res.error?.code || 'TRANSFER_FAILED' });
    }
    return res && typeof res === 'object' && Object.hasOwn(res, 'value') ? res.value : res;
  };
  return Object.freeze({
    available: Boolean(proxy && typeof proxy.invoke === 'function'),
    exportSession: () => invoke('exportSession', {}),
    backupLibrary: () => invoke('backupLibrary', {}),
    preflightSession: () => invoke('preflightSession', {}),
    importSession({ preflightId, confirm, strategy } = {}) {
      if (!preflightId || typeof preflightId !== 'string') {
        throw Object.assign(new Error('请先执行导入预检获取 preflightId。'), { code: 'TRANSFER_INPUT' });
      }
      if (confirm !== true) {
        throw Object.assign(new Error('导入存档需要明确确认。'), { code: 'TRANSFER_CONFIRM' });
      }
      const payload = { preflightId, confirm: true };
      if (strategy === 'keep-both-branch' || strategy === 'replace-with-pre-snapshot') {
        payload.strategy = strategy;
      }
      return invoke('importSession', payload);
    },
    rollbackSnapshot({ snapshotId, confirm } = {}) {
      if (!snapshotId || typeof snapshotId !== 'string') {
        throw Object.assign(new Error('缺少可回滚的快照编号。'), { code: 'TRANSFER_INPUT' });
      }
      if (confirm !== true) {
        throw Object.assign(new Error('回滚快照需要明确确认。'), { code: 'TRANSFER_CONFIRM' });
      }
      return invoke('rollbackSnapshot', { snapshotId, confirm: true });
    },
    restoreLibrary({ confirm } = {}) {
      if (confirm !== true) {
        throw Object.assign(new Error('整库还原会替换受管数据，需要明确确认。'), { code: 'TRANSFER_CONFIRM' });
      }
      return invoke('restoreLibrary', { confirm: true });
    },
    prepareSafeMode({ force = false, pluginFailure = false } = {}) {
      return invoke('prepareSafeMode', {
        ...(force ? { force: true } : {}),
        ...(pluginFailure ? { pluginFailure: true } : {})
      });
    },
    clearSafeMode({ confirm } = {}) {
      if (confirm !== true) {
        throw Object.assign(new Error('退出安全启动需要明确确认。'), { code: 'TRANSFER_CONFIRM' });
      }
      return invoke('clearSafeMode', { confirm: true });
    }
  });
}

// --- ST Historical Swipe Read-Only Browser & Atomic Fork (rph-0.2-api.md L320-327) ---

export const ST_SWIPE_HISTORY_ERRORS = Object.freeze({
  TURN_NOT_FOUND: '这一楼还没有保存、不是角色回复或已被移除，无法查看历史回复。',
  ST_SWIPE_INPUT: '所选回复版本无效，请刷新列表后再试。',
  ST_HISTORY_CHECKPOINT_REQUIRED: '这版旧回复未保存当时的状态快照，仅支持阅读原文，无法由此开新分支。',
  PLAY_ACTION_STALE: '存档刚刚有新变化，请重新打开历史回复列表。',
  PLAY_SCOPE_INVALID: '当前存档或分支已切换，请返回原存档后再试。',
  PLAY_ARCHIVE_RETIRED: '当前存档连接已更新，请重新打开该存档。',
  TURN_BUSY: '这一楼正在生成、结算、编辑或开新分支，请稍候完成后再试。'
});

export function formatStSwipeHistoryError(error) {
  const code = String(error?.code || '').trim();
  const mapped = ST_SWIPE_HISTORY_ERRORS[code];
  if (mapped) return mapped;
  const msg = String(error?.message || '').trim();
  return msg || '历史回复读取失败，请稍后重试。';
}

export function buildStSwipeBinding(snapshot, messageId) {
  const bindingId = snapshot?.archiveBinding?.bindingId;
  const scope = snapshot?.archiveBinding?.scope;
  const cardRevision = snapshot?.cardUiIdentity?.cardRevision;
  const expectedRevision = snapshot?.revision !== undefined && snapshot?.revision !== null
    ? String(snapshot.revision).trim()
    : '';
  if (!bindingId || !scope || typeof scope !== 'object' || !cardRevision || !expectedRevision || !messageId) {
    return null;
  }
  return {
    bindingId: String(bindingId),
    scope: {
      workspaceId: String(scope.workspaceId || ''),
      runtimeId: String(scope.runtimeId || ''),
      workId: String(scope.workId || ''),
      sessionId: String(scope.sessionId || ''),
      branchId: String(scope.branchId || '')
    },
    cardRevision: String(cardRevision),
    expectedRevision,
    messageId: String(messageId)
  };
}

export function maintenanceChoices(preflight) {
  if (!preflight?.conflict || !Array.isArray(preflight.choices)) return [];
  return ['keep-both-branch', 'replace-with-pre-snapshot'].filter(key => preflight.choices.includes(key));
}

export function describePreflight(pf) {
  const parts = [];
  const describe = (label, summary) => {
    if (!summary) return;
    if (summary.active != null) parts.push(`${label}活动分支：${summary.active}`);
    const count = Array.isArray(summary.branches) ? summary.branches.length : summary.branches;
    if (Number.isInteger(count)) parts.push(`${label}分支：${count}`);
  };
  describe('本地', pf.current);
  describe('来档', pf);
  if (pf.memoryRows != null) parts.push(`记忆条数：${pf.memoryRows}`);
  if (pf.mediaMessages != null) parts.push(`媒体消息：${pf.mediaMessages}`);
  if (pf.stageCoverage === 'legacy-unknown')
    parts.push('旧版增强酒馆单档未包含作者面板进度。如需保留，请先取消，在原机用新版重新导出，或使用整库备份。');
  else if (pf.stageCoverage === 'complete') parts.push(`来档面板数据库：${pf.stageDatabases} 个`);
  return parts.join(' · ');
}

export function maintenanceOptions(preflight, name) {
  const choices = maintenanceChoices(preflight);
  return choices.map(value => `<label><input type="radio" name="${name}" value="${value}">
    ${value === 'keep-both-branch' ? '保留双方进度，另建分支或存档' : '先备份当前进度，再替换'}</label>`).join('') || '当前没有可用策略，请重新预检。';
}

export const offlineGuide = '当前窗口未连接离线维护工具。请退出故事窗口，通过本机维护工具选择存档或备份文件。';

function confirmReplacement(message) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'modal-dialog';
    dialog.dataset.maintConfirm = '';
    dialog.innerHTML = '<form method="dialog" class="modal-body"><p></p><div class="maint-confirm-actions"><button class="btn-secondary" value="cancel" autofocus>取消</button><button class="btn-primary" value="confirm">确认替换</button></div></form>';
    dialog.style.cssText = 'max-width:min(32rem,92vw);overflow-wrap:anywhere';
    const description = dialog.querySelector('p');
    description.style.whiteSpace = 'pre-line';
    description.textContent = message;
    dialog.setAttribute('aria-label', '确认替换本地数据');
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === 'confirm');
    };
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector('[value="cancel"]').focus();
  });
}

export async function runMaintenance(state, client, action, selected, render, confirm = confirmReplacement) {
  if (state.busy) return;
  state.busy = true;
  state.lastErrorCode = state.lastError = state.lastStatus = '';
  const pf = state.preflight;
  try {
    if (!client?.available) { state.lastError = offlineGuide; return; }
    if (client.openNative) {
      // Confirmation, conflict choice and final status belong to the native dialog.
      client.openNative(action);
      return;
    }
    if (action === 'maint-import-session' && (!pf || (pf.conflict && !maintenanceChoices(pf).includes(selected)))) {
      state.lastError = pf ? '请明确选择本次预检允许的冲突处理方式。' : '请先重新预检。';
      return;
    }
    // Local cancellations keep the plan. Once dispatched, even a failed import consumes it.
    if (action !== 'maint-restore-library' && action !== 'maint-rollback-snapshot') state.preflight = null;
    render();
    switch (action) {
      case 'maint-preflight-session': {
        state.preflight = await client.preflightSession();
        state.lastStatus = state.preflight.conflict ? '存在冲突，请选择处理方式。' : '预检完成，无冲突。';
        break;
      }
      case 'maint-import-session': {
        const receipt = await client.importSession({ preflightId: pf.preflightId, confirm: true, ...(pf.conflict ? { strategy: selected } : {}) });
        state.lastSnapshotId = receipt.snapshotId || '';
        state.lastStatus = '存档导入成功';
        break;
      }
      case 'maint-export-session':
      case 'maint-backup-library': {
        const result = await (action === 'maint-export-session' ? client.exportSession() : client.backupLibrary());
        state.lastStatus = `已导出 ${result.files} 个文件，${result.bytes} 字节。明文包请勿公开分享。`;
        break;
      }
      case 'maint-restore-library': {
        if (!await confirm(`【当前本机数据】现有的全部作品、对话存档、记忆与偏好将被替换（会自动留存一份还原前快照）。
【即将导入的备份】使用所选备份包的内容，不会改动你本机已填好的 API 密钥。
确定要用这份备份替换当前书架吗？`)) return;
        state.preflight = null;
        const receipt = await client.restoreLibrary({ confirm: true });
        state.lastSnapshotId = receipt.snapshotId || '';
        state.lastStatus = receipt.retainedUnreadableSt
          ? `已还原备份中的 ${receipt.files} 个文件。本机另有 ${receipt.retainedUnreadableSt} 个损坏的酒馆存档留在原处，未修复。请保留原件。`
          : `整库还原完成（共 ${receipt.files} 个文件）`;
        break;
      }
      case 'maint-rollback-snapshot': {
        const snapshotId = state.lastSnapshotId;
        if (!snapshotId || !await confirm(`【当前本机数据】本次导入或还原涉及的数据将被恢复为操作前的状态。
【还原目标】操作前自动留存的快照（${snapshotId}）。
确定撤销这次导入或还原吗？`)) return;
        state.preflight = null;
        await client.rollbackSnapshot({ snapshotId, confirm: true });
        state.lastSnapshotId = '';
        state.lastStatus = `已撤销上次变更，恢复至快照 ${snapshotId}`;
        break;
      }
      case 'maint-prepare-safe-mode': {
        const result = await client.prepareSafeMode({ force: true });
        state.lastStatus = `安全模式体检完成，已隔离 ${result.quarantinedCount} 项异常。`;
        break;
      }
      case 'maint-clear-safe-mode':
        await client.clearSafeMode({ confirm: true });
        state.lastStatus = '已退出安全模式，下次启动将恢复正常模式。';
        break;
    }
  } catch (error) {
    state.lastErrorCode = Object.hasOwn(MAINTENANCE_ERROR_MESSAGES, error.code) ? error.code : '';
    state.lastError = error.code === 'EXPORT_NOT_READY' ? error.message :
      error.code ? formatMaintenanceError(error) : '结果待核实，请检查本机数据与快照，勿重复提交。';
  } finally {
    state.busy = false;
    render();
  }
}
