/**
 * Shared Batch 2 helpers for Desktop v17 and Mobile v27:
 *   1. Third-party Local Plugins ZIP install + review-confirmed enable / disable / uninstall
 *      (gated strictly by boot.capabilities.localPlugins; never auto-reinstalls on dropped receipt).
 *   2. ST / AT Direct-Play Recommendation (decoupled from card upgrade) & import warning formatter
 *      (including missing external worldbook notices).
 *   3. Unified Archive Audit result formatter (read-only audit + explicit confirmed repair).
 */
import { applyRemoteIntent } from './work-remote-access.mjs';
import { fileInput, stWorldbookInput } from './ecosystem-transport.mjs';
import { isUncertainReceiptError } from './operation-receipts.mjs';

export function isLocalPluginsSupported(api) {
  return Boolean(api?.getBoot?.()?.capabilities?.localPlugins && api?.localPlugins?.installZip);
}

export function isDirectPlayPreflightSupported(api) {
  return Boolean(api?.getBoot?.()?.capabilities?.directPlayRecommendation && typeof api?.preflightCardFile === 'function');
}

export function isArchiveAuditSupported(api) {
  return Boolean(api?.getBoot?.()?.capabilities?.archiveAudit && typeof api?.archive?.auditArchive === 'function');
}

export function formatLocalPluginReview(plugin) {
  if (!plugin || typeof plugin !== 'object') {
    return { title: '未知插件', permissions: [], capabilities: [], impact: '', hash: '' };
  }
  const rev = plugin.review && typeof plugin.review === 'object' ? plugin.review : {};
  const perms = Array.isArray(rev.permissions)
    ? rev.permissions
    : Array.isArray(plugin.permissions) ? plugin.permissions : [];
  const caps = Array.isArray(rev.capabilities)
    ? rev.capabilities
    : Array.isArray(plugin.capabilities) ? plugin.capabilities : [];
  const impact = String(
    rev.impact ||
    rev.summary ||
    (Array.isArray(rev.notes) ? rev.notes.join('；') : '') ||
    (perms.length
      ? `此插件申请使用「${perms.join('、')}」。插件在隔离环境中运行，无法读取你的 API 密钥或其他存档。`
      : '此插件未申请敏感权限，将在隔离环境中运行；请确认插件来源可信。')
  );
  return {
    title: `${plugin.name || plugin.id || '本地插件'}${plugin.version ? ` v${plugin.version}` : ''}`,
    permissions: perms.map((p) => String(p)),
    capabilities: caps.map((c) => String(c)),
    impact,
    hash: String(rev.digest || rev.hash || rev.reviewHash || '')
  };
}

export async function listLocalPluginsSafe(api) {
  if (!api?.localPlugins?.listPublic) return [];
  const res = await api.localPlugins.listPublic({});
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.plugins)) return res.plugins;
  if (Array.isArray(res?.items)) return res.items;
  return [];
}

export async function installLocalPluginZipSafe(api, file) {
  if (!isLocalPluginsSupported(api)) {
    throw new Error('当前环境暂不支持导入外部插件');
  }
  if (!file) throw new Error('请选择一个 .zip 插件包');
  try {
    const installed = await api.localPlugins.installZip(file);
    return { status: 'installed', plugin: installed };
  } catch (err) {
    if (isUncertainReceiptError(err) || err?.code === 'PLUGIN_OPERATION_FAILED') {
      const plugins = await listLocalPluginsSafe(api).catch(() => null);
      return {
        status: 'verify',
        plugins,
        error: new Error('未收到插件安装确认回执，已重新核对本机插件列表，请勿重复上传安装。')
      };
    }
    throw err;
  }
}

export async function enableLocalPluginWithReview(api, plugin) {
  if (!plugin?.id) throw new Error('缺少目标插件 ID');
  if (!plugin?.review || typeof plugin.review !== 'object') {
    throw new Error('未能读取此插件的权限清单，请刷新列表后再试。');
  }
  try {
    return await api.localPlugins.enable({ id: plugin.id, review: plugin.review });
  } catch (err) {
    if (err?.code === 'PLUGIN_REVIEW_CHANGED' || err?.code === 'PLUGIN_REVIEW_REQUIRED') {
      throw Object.assign(new Error('该插件权限清单已变化，已刷新审查信息，请重新核对后再确认启用。'), {
        code: err.code,
        refreshNeeded: true
      });
    }
    throw err;
  }
}

function readNonNegInt(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

const LOCAL_WORLDBOOK_ERROR_MESSAGES = Object.freeze({
  CARD_LOCAL_WORLDBOOK_MISSING: '角色卡声明了本地压缩世界书，但缺少数据包或承载正则，无法解析。',
  CARD_LOCAL_WORLDBOOK_LIMIT: '角色卡的本地压缩世界书体积或条目数超出限制，无法解析。',
  CARD_LOCAL_WORLDBOOK_CONFLICT: '角色卡的本地压缩世界书版本、数据包或条目编号冲突，无法解析。',
  CARD_LOCAL_WORLDBOOK_DATA: '角色卡的本地压缩世界书数据损坏或格式无效，无法解析。',
  CARD_LOCAL_WORLDBOOK_COUNT: '角色卡声明的世界书条目数与实际解包数量不符，无法解析。',
  CARD_LOCAL_WORLDBOOK_INTEGRITY: '角色卡的本地压缩世界书校验和不一致，无法解析。',
  CARD_LOCAL_WORLDBOOK_DECLARATION: '角色卡的本地压缩世界书声明头无效，无法解析。'
});

export function formatDirectPlayRecommendation(preflight) {
  if (!preflight || typeof preflight !== 'object') return null;
  const { runtimeId } = preflight;
  if (!['sillytavern', 'agent-tavern'].includes(runtimeId)) return null;
  const engineLabel = runtimeId === 'agent-tavern' ? 'Agent-Tavern（长篇主力）' : 'SillyTavern（原卡直玩）';
  const features = preflight.features && typeof preflight.features === 'object' ? preflight.features : {};
  const featureChips = [];
  if (features.interactive) featureChips.push('含交互面板');
  if (features.dynamicState) featureChips.push('含动态状态栏');
  if (features.scripts) featureChips.push('含扩展脚本');
  const worldbookTotal = readNonNegInt(preflight.preview?.worldbookEntries);
  const worldbookEnabled = readNonNegInt(features.worldbookEntries);
  let worldbookChip = null;
  if (worldbookTotal !== null && worldbookEnabled !== null) {
    if (worldbookTotal > 0 || worldbookEnabled > 0) {
      worldbookChip = worldbookTotal !== worldbookEnabled
        ? `世界书 ${worldbookTotal} 条（启用 ${worldbookEnabled} 条）`
        : `世界书 ${worldbookTotal} 条`;
    }
  } else if (worldbookTotal !== null) {
    worldbookChip = worldbookTotal > 0 ? `世界书 ${worldbookTotal} 条` : null;
  } else if (worldbookEnabled !== null) {
    worldbookChip = worldbookEnabled > 0 ? `世界书 ${worldbookEnabled} 条` : null;
  }
  if (worldbookChip) featureChips.push(worldbookChip);
  return {
    runtimeId,
    engineLabel,
    reason: String(preflight.reason || '').trim(),
    compatibility: Array.isArray(preflight.compatibility)
      ? preflight.compatibility.map((x) => (typeof x === 'string' ? x : (x?.message || x?.note || ''))).filter(Boolean)
      : (typeof preflight.compatibility === 'string' && preflight.compatibility.trim() ? [preflight.compatibility.trim()] : []),
    featureChips,
    worldbookTotal,
    worldbookEnabled
  };
}

export function extractStructuredImportWarnings(receipt) {
  if (!receipt || typeof receipt !== 'object') return [];
  const out = [];
  const seen = new Set();
  const rawList = [
    ...(Array.isArray(receipt.importWarnings) ? receipt.importWarnings : []),
    ...(Array.isArray(receipt.warnings) ? receipt.warnings : [])
  ];
  for (const w of rawList) {
    if (typeof w === 'string' && w.trim()) {
      const msg = w.trim();
      if (!seen.has(msg)) { seen.add(msg); out.push({ code: 'IMPORT_WARNING', name: '', file: '', required: false, message: msg }); }
    } else if (w && typeof w === 'object') {
      const code = String(w.code || '').trim();
      const name = String(w.name || '').trim();
      const file = String(w.file || '').trim();
      const required = Boolean(w.required);
      let message = String(w.message || w.detail || '').trim();
      if (!message && (code === 'CARD_WORLDBOOK_MISSING' || /worldbook/i.test(code))) {
        const label = file ? `缺 ${file} 文件` : (name ? `缺外挂世界书「${name}」` : '缺少外挂世界书文件');
        message = `未随卡导入外挂世界书（${label}），不影响已配置的其他世界书。`;
      }
      if (!message && code) message = code;
      const dedupKey = `${code}:${file}:${message}`;
      if (message && !seen.has(dedupKey)) {
        seen.add(dedupKey);
        out.push({ code, name, file, required, message });
      }
    }
  }
  const missingFiles = Array.isArray(receipt.dependencyHealth?.missingFiles)
    ? receipt.dependencyHealth.missingFiles
    : Array.isArray(receipt.missingWorldbooks) ? receipt.missingWorldbooks : [];
  for (const mf of missingFiles) {
    const file = String(mf || '').trim();
    if (!file) continue;
    const message = `缺少外部关联文件/世界书：${file}`;
    const dedupKey = `MISSING_FILE:${file}`;
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      out.push({ code: 'CARD_WORLDBOOK_MISSING', name: file.replace(/\.json$/i, ''), file, required: false, message });
    }
  }
  return out;
}

export function extractImportWarnings(receipt) {
  return warningLabels(extractStructuredImportWarnings(receipt));
}

function warningLabels(warnings) {
  return warnings.map((item) => {
    if (item.code === 'CARD_WORLDBOOK_MISSING' && item.file && !item.message.includes(item.file)) {
      return `${item.message}（缺 ${item.file} 文件）`;
    }
    return /^[A-Z][A-Z0-9_]+$/.test(item.message) ? '部分内容未能导入，请检查原文件。' : item.message;
  });
}

export function formatArchiveAuditSummary(audit) {
  if (!audit || typeof audit !== 'object') return null;
  const issues = Array.isArray(audit.issues) ? audit.issues : [];
  const repaired = Array.isArray(audit.repaired) ? audit.repaired : [];
  const sourceProof = String(audit.sourceProof || 'unknown');
  const sourceProofNote = sourceProof === 'unavailable'
    ? '当前源分支/归档来源证明不可用（unavailable），本次校勘无法判断已删来源条目，仅检查可达索引与一致性。'
    : sourceProof === 'verified' || sourceProof === 'available'
      ? '源分支记录可核验，已完成完整归档与断链校勘。'
      : `来源证明状态：${sourceProof}`;
  return {
    auditId: String(audit.auditId || ''),
    checked: Number(audit.checked || 0),
    sourceProof,
    sourceProofNote,
    issues,
    repaired
  };
}

// A decision belongs to the exact file reviewed, not to the file name or queue position.
const reviewedBackups = new WeakMap();
const reviewedStates = new WeakMap();
const AT_AUTHOR_STATE_PROTOCOLS = ['MVU', 'merge', 'mainModel'];
const importsInProgress = new WeakMap();

export async function inspectDirectPlay(api, file) {
  const unavailable = { state: 'unavailable', message: '宿主未提供推荐，请手动选择引擎。' };
  if (!isDirectPlayPreflightSupported(api)) return unavailable;
  try {
    const result = await api.preflightCardFile(file);
    const recommendation = formatDirectPlayRecommendation(result);
    if (!recommendation) return { state: 'request-error', message: '没有有效的推荐引擎，请手动选择。' };
    const review = { state: 'ready', recommendation,
      ...(result.preview && { preview: result.preview }),
      ...(result.remoteScriptDomains?.length && { remoteScriptDomains: result.remoteScriptDomains }),
      ...(result.remoteInspectionUnavailable && { remoteInspectionUnavailable: true }) };
    if (result.nativeCard === true && result.runtimeId === 'agent-tavern') {
      review.nativeCard = true;
      review.requiredConfirmations = result.requiredConfirmations;
      if (result.workshopSemantics) review.workshopSemantics = result.workshopSemantics;
      reviewedBackups.set(review, file);
    } else if (result.atAuthorState) {
      const { review: binding, ...choice } = result.atAuthorState;
      if (choice.available === true && binding?.importId && binding.proof &&
          AT_AUTHOR_STATE_PROTOCOLS.includes(choice.protocol) && Array.isArray(choice.openingIndices) && Array.isArray(choice.groupOpeningIndices)) {
        Object.freeze(choice.openingIndices);
        Object.freeze(choice.groupOpeningIndices);
        review.atAuthorState = Object.freeze(choice);
        reviewedStates.set(review, { file, choice: review.atAuthorState, binding });
      } else if (choice.available === false) review.atAuthorState = choice;
    }
    return review;
  } catch (error) {
    if (error?.unsupported) return unavailable;
    if (error?.code && Object.hasOwn(LOCAL_WORLDBOOK_ERROR_MESSAGES, error.code)) {
      return { state: 'parse-error', code: error.code, message: LOCAL_WORLDBOOK_ERROR_MESSAGES[error.code] };
    }
    if (['CARD_IMPORT_JSON', 'CARD_IMPORT_INPUT', 'CARD_UPGRADE_INVALID_INPUT', 'CARD_IMPORT_FORMAT'].includes(error?.code)) {
      return { state: 'parse-error', message: '无法解析角色卡，请核对文件或手动选择。' };
    }
    return { state: 'request-error', message: '推荐请求失败，请重试或手动选择。' };
  }
}

export function hasReviewedAtAuthorState(item, runtimeId) {
  if (runtimeId !== 'agent-tavern' || !item || typeof item !== 'object') return false;
  if (item.preflight?.nativeCard === true) return false;
  const reviewed = reviewedStates.get(item.preflight);
  if (!reviewed) return false;
  const file = Object.hasOwn(item, 'rawFile') ? item.rawFile : item.file;
  if (!file || reviewed.file !== file) return false;
  if (reviewed.choice !== item.preflight.atAuthorState) return false;
  if (!AT_AUTHOR_STATE_PROTOCOLS.includes(reviewed.choice?.protocol)) return false;
  return item.atBackupConfirmation === undefined && item.stWorldbookFile === undefined &&
    item.files === undefined && item.sourceMetadata === undefined;
}

function authorStateReview(item, runtimeId) {
  if (item.atAuthorStateConfirmation === undefined) return;
  const reviewed = reviewedStates.get(item.preflight);
  if (runtimeId !== 'agent-tavern' || !reviewed || reviewed.file !== item.rawFile ||
      reviewed.choice !== item.atAuthorStateConfirmation || reviewed.choice !== item.preflight.atAuthorState ||
      item.atBackupConfirmation !== undefined || item.stWorldbookFile !== undefined ||
      item.files !== undefined || item.sourceMetadata !== undefined)
    throw Object.assign(new Error('请重新核对这份作品的原作变量更新。'), { code: 'CARD_AUTHOR_STATE_REVIEW' });
  return reviewed;
}

function confirmedState(receipt, reviewed) {
  if (!reviewed) return true;
  const { binding, choice } = reviewed;
  const state = receipt?.atAuthorState;
  return receipt?.importId === binding.importId && receipt.workId === binding.importId &&
    receipt.runtimeId === 'agent-tavern' && state?.enabled === true && state.protocol === choice.protocol &&
    ['openingIndices', 'groupOpeningIndices'].every(key => Array.isArray(state[key]) &&
      state[key].length === choice[key].length && state[key].every((index, i) => index === choice[key][i]));
}

async function importSelectedCard(api, item, runtimeId, reviewed) {
  const { rawFile, preflight, atBackupConfirmation: confirmed } = item;
  if (reviewed) {
    const source = await fileInput(rawFile);
    if (authorStateReview(item, runtimeId) !== reviewed)
      throw Object.assign(new Error('本次原作变量选择已取消。'), { code: 'CARD_AUTHOR_STATE_REVIEW' });
    return api.cardImport('import', { ...source, runtimeId, authorState: { enabled: true }, atAuthorStateReview: reviewed.binding });
  }
  if (confirmed === undefined) return item.stWorldbookFile === undefined
    ? api.importCardFile(rawFile, runtimeId)
    : api.cardImport('import', await stWorldbookInput(rawFile, runtimeId, item));
  if (item.stWorldbookFile !== undefined || item.files !== undefined || item.sourceMetadata !== undefined)
    throw Object.assign(new Error('作品备份已包含设定，请勿另配来源或世界书'), { code: 'CARD_WORLDBOOK_CONFLICT' });
  const required = preflight?.requiredConfirmations;
  if (runtimeId !== 'agent-tavern' || !rawFile || reviewedBackups.get(preflight) !== rawFile ||
      !Array.isArray(required) || !confirmed || typeof confirmed !== 'object' || Array.isArray(confirmed) ||
      Object.keys(confirmed).length !== required.length || required.some(key =>
        !['authorState', 'workshopSemantics'].includes(key) || !Object.hasOwn(confirmed, key) || confirmed[key] !== true))
    throw Object.assign(new Error('请重新核对这份 AT 备份需要确认的规则'), { code: 'CARD_BACKUP_CONFIRMATION' });
  return api.cardImport('import', { ...await fileInput(rawFile), runtimeId,
    ...(required.includes('authorState') && { authorState: { enabled: true } }),
    ...(required.includes('workshopSemantics') && { workshopSemantics: preflight.workshopSemantics }) });
}

// Keep the receipt on its queue item. A failed read must never turn into another import.
export async function importCardOnce(api, item, runtimeId) {
  const active = importsInProgress.get(item);
  if (active) {
    if (active.file !== item.rawFile || active.runtimeId !== runtimeId)
      throw Object.assign(new Error('请先核对正在导入的作品。'), { code: 'CARD_IMPORT_PENDING' });
    return active.promise;
  }
  const promise = importOrRead(api, item, runtimeId);
  importsInProgress.set(item, { file: item.rawFile, runtimeId, promise });
  try { return await promise; }
  finally { importsInProgress.delete(item); }
}

async function importOrRead(api, item, runtimeId) {
  const reviewed = authorStateReview(item, runtimeId);
  if (!item.receipt) {
    try {
      item.receipt = await importSelectedCard(api, item, runtimeId, reviewed);
    } catch (error) {
      if (!isUncertainReceiptError(error) && !['ECOSYSTEM_NO_RECEIPT', 'REQUEST_ABORTED'].includes(error?.code)) throw error;
    }
    if (!confirmedState(item.receipt, reviewed)) {
      const { importId } = reviewed.binding;
      item.receipt = { status: 'pending-library', importId, workId: importId, runtimeId };
    }
    item.receipt ??= { status: 'pending-library' };
  }
  const initial = item.receipt;
  if (initial.status === 'pending-library' && initial.importId) {
    try {
      const latest = await api.cardImport('read', { importId: initial.importId });
      if (latest?.importId === initial.importId && latest.runtimeId === runtimeId &&
          (!initial.workId || initial.workId === latest.workId) && confirmedState(latest, reviewed)) {
        item.receipt = { ...initial, ...latest };
      }
    } catch {
      // The next explicit check retries only the read.
    }
  }
  const receipt = item.receipt;
  const book = receipt.stWorldbook;
  if (item.stWorldbookFile !== undefined && (book?.id !== item.stWorldbookFile?.name ||
      !Number.isSafeInteger(book?.entryCount) || book.entryCount < 1)) {
    item.receipt = { ...receipt, status: 'pending-library' };
    return item.receipt;
  }
  if (receipt.status !== 'committed' || receipt.runtimeId !== runtimeId || !receipt.workId ||
      !confirmedState(receipt, reviewed)) {
    return { ...receipt, status: 'pending-library' };
  }
  return receipt;
}

export async function importCardQueue(api, queue) {
  const remaining = [], results = [];
  for (const item of queue) {
    let status = 'skipped', detail = '请单独确认', missingBook = false, wbSummary = '';
    if (item.rawFile && !item.isArchiveZip && !item.isLwPackage && ['agent-tavern', 'sillytavern'].includes(item.selectedEngine)) {
      try {
        const receipt = await importCardOnce(api, item, item.selectedEngine);
        const warnings = extractStructuredImportWarnings(receipt);
        missingBook = warnings.some(row => row.code === 'CARD_WORLDBOOK_MISSING');
        wbSummary = receipt.status === 'committed' && receipt.stWorldbook?.id
          ? `已导入外挂世界书：${receipt.stWorldbook.id}（${receipt.stWorldbook.entryCount} 条）`
          : '';
        status = receipt.status === 'pending-library' ? 'pending' : warnings.length ? 'warning' : 'committed';
        detail = [wbSummary, ...warningLabels(warnings)].filter(Boolean).join('；') || (status === 'pending' ? '请先核对书架，避免重复导入。' : '已入库');
        if (status !== 'pending' && item.remoteChecked && !item.remoteIntentApplied) {
          item.remoteIntentApplied = true;
          const notice = await applyRemoteIntent(api, receipt, item.preflight, true);
          if (notice) { status = 'warning'; detail = [notice, wbSummary, ...warningLabels(warnings)].filter(Boolean).join('；'); }
        }
      } catch (error) {
        status = 'failed';
        detail = ['CARD_WORLDBOOK_INVALID', 'CARD_WORLDBOOK_CONFLICT', 'CARD_BACKUP_CONFIRMATION', 'CARD_AUTHOR_STATE_REVIEW', 'CARD_IMPORT_PENDING', 'CARD_PAYLOAD_CONFLICT',
          'CARD_RUNTIME_SELECTION', 'AT_RULES_APPROVAL', 'AUTHOR_STATE_INVALID', 'WORKSHOP_SEMANTICS_INVALID'].includes(error?.code)
          ? error.message : '请检查文件格式和所选引擎后重试。';
      }
    }
    if (['pending', 'skipped', 'failed'].includes(status)) remaining.push(item);
    results.push({ fileName: item.fileName, status, detail, missingBook, wbSummary,
      ...(!['pending', 'skipped', 'failed'].includes(status) && item.receipt?.atAuthorState && { atAuthorState: item.receipt.atAuthorState }) });
  }
  return { results, remaining };
}
