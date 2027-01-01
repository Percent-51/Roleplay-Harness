// Shared A3-265 (9e46fde) AT external-card "按原作更新变量" opt-in contract helper for Desktop v17 & Mobile v27.
// Strictly aligns with packages/desktop-product/docs/rph-0.2-api.md#L230-L235:
// - Never clones or fabricates `atAuthorStateConfirmation`; always binds the exact `item.preflight.atAuthorState` object.
// - Never accepts bare `true`, card-name memory, cross-item reuse, or mixing with `atBackupConfirmation`.
// - Clears confirmation on cancel, file/source/companion change, re-preflight, or engine switch.
// - Formats 0-based `openingIndices` & `groupOpeningIndices` accurately without overstating scope.

import { hasReviewedAtAuthorState } from '../runtime-shell/batch2-clients.mjs';

const VALID_PROTOCOLS = new Set(['MVU', 'merge', 'mainModel']);

function normalizeIndexList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    if (Number.isSafeInteger(raw) && raw >= 0 && !seen.has(raw)) {
      seen.add(raw);
      out.push(raw);
    }
  }
  return out.sort((a, b) => a - b);
}

/**
 * 仅在当前目标引擎为 agent-tavern、非原生备份、且 item 通过 batch2-clients WeakMap 预检登记时开放勾选。
 */
export function canOfferAtAuthorState(runtimeId, item) {
  return hasReviewedAtAuthorState(item, runtimeId);
}

/**
 * 清除队列项上的 AT 原作变量更新确认（用于取消、换文件、换引擎、换配套材料或重做预检）。
 */
export function clearAtAuthorStateConfirmation(item) {
  if (item && typeof item === 'object' && Object.hasOwn(item, 'atAuthorStateConfirmation')) {
    delete item.atAuthorStateConfirmation;
  }
  return item;
}

/**
 * 按当前选择把本次预检原对象写入 item.atAuthorStateConfirmation；
 * 绝不克隆、绝不接受裸 true、绝不跨项复用、绝不混用 atBackupConfirmation。
 */
export function applyAtAuthorStateSelection(item, { runtimeId, enabled = false } = {}) {
  if (!item || typeof item !== 'object') return false;
  if (enabled !== true || !canOfferAtAuthorState(runtimeId, item)) {
    clearAtAuthorStateConfirmation(item);
    return false;
  }
  // 严格挂载 item.preflight.atAuthorState 原对象引用
  item.atAuthorStateConfirmation = item.preflight.atAuthorState;
  return true;
}

/**
 * 判断队列项是否持有与当前预检完全同源的原对象确认。
 */
export function isAtAuthorStateSelected(item, runtimeId) {
  if (!item || typeof item !== 'object') return false;
  if (!canOfferAtAuthorState(runtimeId, item)) return false;
  return item.atAuthorStateConfirmation === item.preflight.atAuthorState;
}

/**
 * 将 0 基 openingIndices / groupOpeningIndices 转为准确人话范围描述，
 * 绝不把仅含单个开场的作品误写为「全部开场」。
 */
export function formatAtAuthorStateScope(atAuthorState, { openingCount = null, groupOpeningCount = null } = {}) {
  const openings = normalizeIndexList(atAuthorState?.openingIndices);
  const groupOpenings = normalizeIndexList(atAuthorState?.groupOpeningIndices);
  const parts = [];

  if (openings.length > 0) {
    const isAllNormal = Number.isSafeInteger(openingCount)
      && openingCount > 0
      && openings.length === openingCount
      && openings.every((v, i) => v === i);
    if (isAllNormal) {
      parts.push(openingCount === 1 ? '第 1 个普通开场' : `全部 ${openingCount} 个普通开场`);
    } else {
      const nums = openings.map((i) => `第 ${i + 1} 个`).join('、');
      parts.push(`仅${nums}普通开场`);
    }
  }

  if (groupOpenings.length > 0) {
    const isAllGroup = Number.isSafeInteger(groupOpeningCount)
      && groupOpeningCount > 0
      && groupOpenings.length === groupOpeningCount
      && groupOpenings.every((v, i) => v === i);
    if (isAllGroup) {
      parts.push(groupOpeningCount === 1 ? '第 1 个群聊开场' : `全部 ${groupOpeningCount} 个群聊开场`);
    } else {
      const nums = groupOpenings.map((i) => `第 ${i + 1} 个`).join('、');
      parts.push(`仅${nums}群聊开场`);
    }
  }

  if (!parts.length) {
    return '未声明具体开场范围（以导入回执为准）';
  }
  return parts.join('；');
}

export function formatAtAuthorStateProtocol(protocol) {
  const raw = String(protocol || '').trim();
  if (raw === 'MVU') return 'MVU 协议';
  if (raw === 'merge') return 'merge 协议';
  if (raw === 'mainModel') return 'mainModel（主笔末块更新）协议';
  return VALID_PROTOCOLS.has(raw) ? raw : (raw || '原作状态协议');
}

export function describeAtAuthorStateProtocolNote(protocol) {
  const raw = String(protocol || '').trim();
  if (raw === 'mainModel') {
    return '仅此文件经本人显式勾选后，本楼主笔按原书末块直接更新变量，未写字段保留、后台不代写；不启用作者脚本，也不保证原卡面板展示。';
  }
  return '勾选后仅本次新导入的 AT 作品允许作者指令更新原作声明范围内的状态，不影响旧档，也不开启脚本、联网、公式或记忆权限。';
}

/**
 * 根据 committed 或同号 read 回执判定实际生效状态；
 * 绝不以勾选态或 pending-library 推断已启用。
 */
export function describeAtAuthorStateReceipt(receipt, { openingCount = null, groupOpeningCount = null } = {}) {
  if (!receipt || typeof receipt !== 'object') {
    return {
      status: 'unknown',
      enabled: false,
      summary: '未读到本次导入的确认回执，不能据此判定「按原作更新变量」已生效，请按原导入号核对。'
    };
  }
  if (receipt.status === 'pending-library' || receipt.pending === true) {
    return {
      status: 'pending',
      enabled: false,
      summary: '导入仍在待入库核对中（pending-library），需待正式登记回执确认后才可判定是否启用。'
    };
  }
  const actual = receipt.atAuthorState;
  if (!actual || typeof actual !== 'object') {
    return {
      status: 'unconfirmed',
      enabled: false,
      summary: '回执未包含原作变量更新生效字段，按默认轻量导入处理，不推定已启用。'
    };
  }
  if (actual.enabled !== true) {
    return {
      status: 'disabled',
      enabled: false,
      summary: '本次导入未启用「按原作更新变量」（保持轻量导入，不改旧档）。'
    };
  }
  const proto = formatAtAuthorStateProtocol(actual.protocol);
  const scope = formatAtAuthorStateScope(actual, { openingCount, groupOpeningCount });
  return {
    status: 'enabled',
    enabled: true,
    protocol: actual.protocol || '',
    openingIndices: normalizeIndexList(actual.openingIndices),
    groupOpeningIndices: normalizeIndexList(actual.groupOpeningIndices),
    summary: `已启用按原作更新变量（${proto} · 生效范围：${scope}）；仅影响本次新导入作品。`
  };
}

/**
 * 将 CARD_AUTHOR_STATE_REVIEW 等核验错误转为人话提示（严禁自动降级成未授权导入）。
 */
export function formatAtAuthorStateError(error) {
  const code = String(error?.code || '').trim();
  if (code === 'CARD_AUTHOR_STATE_REVIEW') {
    return '原文件与本次预检核对已不一致（CARD_AUTHOR_STATE_REVIEW），已阻止导入且不会自动降级；请重新选择原文件并再次预检确认。';
  }
  return String(error?.message || '原作变量更新核验未通过，请重新核对原文件后再导入。');
}

/**
 * 渲染双端共用的 AT 外卡「按原作更新变量」可选区块（默认关，仅 AT + available===true 显示）。
 */
export function renderAtAuthorStateOptInHTML(item, {
  runtimeId = '',
  esc = (s) => String(s ?? ''),
  mobile = false,
  actionAttr = 'toggle-at-author-state',
  itemIdAttr = '',
  openingCount = null,
  groupOpeningCount = null
} = {}) {
  if (!canOfferAtAuthorState(runtimeId, item)) return '';
  const info = item.preflight.atAuthorState;
  const checked = isAtAuthorStateSelected(item, runtimeId);
  const proto = formatAtAuthorStateProtocol(info.protocol);
  const protoNote = describeAtAuthorStateProtocolNote(info.protocol);
  const scope = formatAtAuthorStateScope(info, { openingCount, groupOpeningCount });
  const itemAttr = itemIdAttr ? ` data-import-item-id="${esc(itemIdAttr)}"` : '';
  return `
    <div class="${mobile ? 'm-card-group' : 'import-at-author-state-box'}" data-at-author-state-optin style="padding:10px 12px;border-radius:10px;border:1px solid var(--border-subtle);background:var(--bg-surface);display:flex;flex-direction:column;gap:6px;">
      <label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;font-size:12.5px;line-height:1.5;">
        <input type="checkbox" data-action="${esc(actionAttr)}"${itemAttr} ${checked ? 'checked' : ''} style="margin-top:3px;">
        <span>
          <strong>按原作更新变量（可选，默认关闭）</strong>
          <span style="display:block;font-size:11.5px;color:var(--text-secondary);margin-top:2px;">
            检测到 ${esc(proto)} · 生效范围：${esc(scope)}。${esc(protoNote)}
          </span>
        </span>
      </label>
    </div>
  `;
}
