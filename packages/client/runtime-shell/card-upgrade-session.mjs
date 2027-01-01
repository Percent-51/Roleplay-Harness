/**
 * Zero-DOM 3-step wizard controller for Workshop Legacy ST Card Upgrade (老卡一键重构 / 升维).
 * Shared between Desktop v17 and Mobile v27.
 * Strictly aligned with rph-0.2-api.md Batch 1:
 *   - previewUpgrade({ sourceWorkId, target, groups?, sdkVersion? }) -> { previewToken, workId, target, report, ... }
 *   - adoptUpgrade({ operationId, previewToken, confirmed: true })
 *   - createLwWork({ operationId, workPackage }) / saveEditableLwWork({ operationId, workId, expectedRevision, workPackage })
 *   - readOperation({ operationId }) for dropped-receipt / cross-restart verification
 * Never mutates the original ST card; always adopts as a brand-new work.
 */
import { isAndroidExportEnvironment, saveExportBlob } from './file-export.mjs';
import {
  clearPendingOperation,
  createOperationId,
  isUncertainReceiptError,
  loadPendingOperation,
  reconcilePendingOperation,
  savePendingOperation
} from './operation-receipts.mjs';

export function createCardUpgradeSession(api, { storage } = {}) {
  const state = {
    open: false,
    step: 1, // 1: analyze | 2: choose target | 3: preview & adopt
    busy: false,
    cardId: '',
    sourceWorkId: '',
    cardTitle: '',
    rawCard: null,
    analysis: null,
    target: 'agent-tavern', // 'agent-tavern' | 'living-world'
    useModel: false,
    preview: null,
    adopted: null,
    pendingOperationId: '',
    reconcilePending: false,
    error: '',
  };

  function pendingOpKey() {
    const token = state.preview?.previewToken || state.sourceWorkId || state.cardId || 'upgrade';
    return `cardUpgrade:${state.target}:${token}`;
  }

  async function start(cardMeta, rawCard) {
    if (!rawCard || typeof rawCard !== 'object') throw new Error('未能读取原卡结构，请先打开工坊工作副本');
    if (!api?.cardUpgrade?.analyze) throw new Error('当前环境尚未接入宿主老卡体检接口');
    state.open = true;
    state.step = 1;
    state.busy = true;
    state.cardId = cardMeta?.id || '';
    state.sourceWorkId = cardMeta?.workId || '';
    state.cardTitle = cardMeta?.title || rawCard?.data?.name || '角色卡';
    state.rawCard = rawCard;
    state.preview = null;
    state.adopted = null;
    state.pendingOperationId = '';
    state.reconcilePending = false;
    state.error = '';
    try {
      const analysis = await api.cardUpgrade.analyze({ card: rawCard });
      state.analysis = analysis;
      state.target = analysis?.recommendation === 'upgrade-to-lw' ? 'living-world' : 'agent-tavern';
      return analysis;
    } catch (err) {
      state.error = err?.message || '角色卡体检失败';
      throw err;
    } finally {
      state.busy = false;
    }
  }

  async function generatePreview({ target, useModel, modelSelection, groups, sdkVersion } = {}) {
    if (target) state.target = target;
    if (typeof useModel === 'boolean') state.useModel = useModel;
    const canHostPreview = Boolean(api?.cardUpgrade?.previewUpgrade && state.sourceWorkId && !state.useModel);
    if (!canHostPreview && !api?.cardUpgrade?.preview) {
      throw new Error('当前环境尚未接入宿主老卡升维接口');
    }
    state.busy = true;
    state.error = '';
    state.adopted = null;
    state.reconcilePending = false;
    try {
      let res;
      if (canHostPreview) {
        res = await api.cardUpgrade.previewUpgrade({
          sourceWorkId: state.sourceWorkId,
          target: state.target,
          ...(Array.isArray(groups) ? { groups } : {}),
          ...(sdkVersion ? { sdkVersion } : {})
        });
      } else {
        res = await api.cardUpgrade.preview({
          card: state.rawCard,
          target: state.target,
          useModel: Boolean(state.useModel),
          ...(modelSelection ? { modelSelection } : {}),
        });
      }
      state.preview = res;
      state.step = 3;
      const savedPending = loadPendingOperation(pendingOpKey(), { storage });
      state.pendingOperationId = savedPending?.operationId || '';
      state.reconcilePending = Boolean(state.pendingOperationId);
      return res;
    } catch (err) {
      state.error = err?.message || '生成升维预览失败';
      throw err;
    } finally {
      state.busy = false;
    }
  }

  async function reconcileAdopt() {
    const key = pendingOpKey();
    const opId = state.pendingOperationId || loadPendingOperation(key, { storage })?.operationId || '';
    if (!opId || !api?.cardUpgrade?.readOperation) {
      return { status: 'none', adopted: state.adopted };
    }
    state.busy = true;
    state.error = '';
    try {
      const checked = await reconcilePendingOperation({
        key,
        operationId: opId,
        storage,
        readOperation: (id) => api.cardUpgrade.readOperation({ operationId: id })
      });
      if (checked.status === 'completed') {
        state.adopted = {
          target: checked.receipt?.runtimeId === 'cooperative-rp-runtime' ? 'living-world' : state.target,
          receipt: checked.receipt
        };
        state.pendingOperationId = '';
        state.reconcilePending = false;
        return { status: 'completed', adopted: state.adopted };
      }
      if (checked.status === 'failed') {
        state.pendingOperationId = '';
        state.reconcilePending = false;
        state.error = checked.receipt?.error?.message || '上次另建未生效，可重新确认采用。';
        return { status: 'failed', adopted: null };
      }
      state.reconcilePending = true;
      state.error = '宿主仍在处理或尚未确认该笔操作，请稍后再核对作品库，切勿盲目重复提交。';
      return { status: checked.status, adopted: null };
    } finally {
      state.busy = false;
    }
  }

  async function adoptAsNewWork() {
    if (!state.preview) throw new Error('请先生成升维预览');
    state.busy = true;
    state.error = '';
    const key = pendingOpKey();
    const existingPending = loadPendingOperation(key, { storage });
    const operationId = existingPending?.operationId || state.pendingOperationId || createOperationId('cu');
    state.pendingOperationId = operationId;
    savePendingOperation(key, {
      operationId,
      kind: 'cardUpgrade.adopt',
      meta: { target: state.preview.target || state.target, sourceWorkId: state.sourceWorkId }
    }, { storage });
    try {
      // Batch 1 formal contract: previewToken -> adoptUpgrade({ operationId, previewToken, confirmed: true })
      if (state.preview.previewToken && api?.cardUpgrade?.adoptUpgrade) {
        const receipt = await api.cardUpgrade.adoptUpgrade({
          operationId,
          previewToken: state.preview.previewToken,
          confirmed: true
        });
        clearPendingOperation(key, operationId, { storage });
        state.pendingOperationId = '';
        state.reconcilePending = false;
        state.adopted = {
          target: receipt?.runtimeId === 'cooperative-rp-runtime' ? 'living-world' : (state.preview.target || state.target),
          receipt
        };
        return state.adopted;
      }
      if (state.preview.target === 'agent-tavern' && (state.preview.card || state.preview.pack)) {
        const res = await api.cardImport('import', {
          format: 'json',
          runtimeId: 'agent-tavern',
          payload: state.preview.card || state.preview.pack,
        });
        clearPendingOperation(key, operationId, { storage });
        state.pendingOperationId = '';
        state.reconcilePending = false;
        state.adopted = { target: 'agent-tavern', receipt: res };
        return state.adopted;
      }
      if (state.preview.target === 'living-world' && state.preview.workPackage) {
        const saved = api?.cardUpgrade?.createLwWork
          ? await api.cardUpgrade.createLwWork({ operationId, workPackage: state.preview.workPackage })
          : await api.cardUpgrade.saveLwWork({ workPackage: state.preview.workPackage });
        clearPendingOperation(key, operationId, { storage });
        state.pendingOperationId = '';
        state.reconcilePending = false;
        state.adopted = { target: 'living-world', receipt: saved };
        return state.adopted;
      }
      clearPendingOperation(key, operationId, { storage });
      state.pendingOperationId = '';
      throw new Error('升维产物缺少可入库内容');
    } catch (err) {
      if (isUncertainReceiptError(err) && api?.cardUpgrade?.readOperation) {
        const checked = await reconcilePendingOperation({
          key,
          operationId,
          storage,
          readOperation: (id) => api.cardUpgrade.readOperation({ operationId: id })
        });
        if (checked.status === 'completed') {
          state.pendingOperationId = '';
          state.reconcilePending = false;
          state.adopted = {
            target: checked.receipt?.runtimeId === 'cooperative-rp-runtime' ? 'living-world' : (state.preview.target || state.target),
            receipt: checked.receipt
          };
          return state.adopted;
        }
        state.reconcilePending = true;
        state.error = '未收到宿主确认回执，新作品可能已入库；请点击「核对入库结果」或检查作品库，切勿盲目重复创建。';
        throw new Error(state.error);
      }
      clearPendingOperation(key, operationId, { storage });
      state.pendingOperationId = '';
      state.reconcilePending = false;
      state.error = err?.code === 'CARD_UPGRADE_STALE'
        ? '预览令牌已失效，请重新点击「生成升维预览」后再采用。'
        : (err?.message || '入库为新作品失败');
      throw err;
    } finally {
      state.busy = false;
    }
  }

  async function saveEditableLwWork({ workId, expectedRevision, workPackage, editable = true } = {}) {
    if (editable === false) {
      throw Object.assign(new Error('该 Living-World 作品当前为只读状态，禁止原位覆写，请使用另建新作品。'), {
        code: 'LW_WORK_READONLY'
      });
    }
    if (!workId || !workPackage) throw new Error('缺少可保存的 Living-World 作品内容');
    const key = `lwWorkSave:${workId}`;
    const existing = loadPendingOperation(key, { storage });
    const operationId = existing?.operationId || createOperationId('lws');
    savePendingOperation(key, { operationId, kind: 'cardUpgrade.saveEditableLwWork', meta: { workId } }, { storage });
    try {
      const receipt = api?.cardUpgrade?.saveEditableLwWork
        ? await api.cardUpgrade.saveEditableLwWork({ operationId, workId, expectedRevision, workPackage })
        : await api.cardUpgrade.saveLwWork({ workPackage });
      clearPendingOperation(key, operationId, { storage });
      return receipt;
    } catch (err) {
      if (isUncertainReceiptError(err) && api?.cardUpgrade?.readOperation) {
        const checked = await reconcilePendingOperation({
          key,
          operationId,
          storage,
          readOperation: (id) => api.cardUpgrade.readOperation({ operationId: id })
        });
        if (checked.status === 'completed') return checked.receipt;
      } else {
        clearPendingOperation(key, operationId, { storage });
      }
      throw err;
    }
  }

  async function exportLwJsonBlob() {
    if (!state.preview?.workPackage) {
      return { status: 'cancelled', bytes: 0, fileName: '' };
    }
    if (!isAndroidExportEnvironment() && typeof globalThis.document === 'undefined') {
      return { status: 'cancelled', bytes: 0, fileName: '' };
    }
    const content = JSON.stringify(state.preview.workPackage, null, 2);
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const fileName = `${state.preview.workPackage.manifest?.id || state.preview.workPackage.world?.id || state.preview.workPackage.id || 'upgraded-lw-work'}.lw-work.json`;
    return saveExportBlob(blob, fileName, 'application/json;charset=utf-8');
  }

  return Object.freeze({
    state,
    start,
    generatePreview,
    adoptAsNewWork,
    reconcileAdopt,
    saveEditableLwWork,
    exportLwJsonBlob
  });
}
