import { escapeHtml as esc } from './fixes.mjs';
import { guidedTrialOptions, workshopCanEdit, workshopCardUiData } from '../v17-desktop-ui/workshop-session.mjs';
import { trialChoice, trialOpenings } from '../v17-desktop-ui/workshop-trial.mjs';
import { atRuleNames } from '../v17-desktop-ui/at-rules.mjs';
import { adoptionId, adoptionStatus, canUpdateOriginalWork } from '../v17-desktop-ui/workshop-adoption-history.mjs';
import { renderSyncConflictsHtml, renderSyncDiffRowHtml, summarizeProposalDiff } from '../v17-desktop-ui/workshop-sync-diff.mjs';
import { computeAdoptDisabledReason } from '../v17-desktop-ui/workshop-run-recovery.mjs';

export const workshopPermissions = [
  { id: 'ask_all', label: '每次询问', sub: '每处修改都先给你确认。' },
  { id: 'tiered', label: '分级确认', sub: '作者备注可自动保存，正文和设定先确认。' },
  { id: 'auto_draft', label: '自动写草稿', sub: '只改本稿。新卡可在核对简报后一次授权制作。' }
];

function diffRows(diff, viewState = null) {
  return (diff || []).map((row, rowIndex) => renderSyncDiffRowHtml(row, {
    rowIndex,
    variant: 'mobile',
    viewState,
    bookPageAction: 'sandbox-sync-book-page',
    textPageAction: 'sandbox-sync-text-page',
    esc
  })).join('');
}

function renderGuidance(draft, agent, questions, inConversation = false) {
  if (agent?.autoDraftRunning) return '<button type="button" class="m-btn-primary" data-action="ws-auto-draft">查看进度或停止</button>';
  const { authoring, generation } = draft;
  if (!authoring || generation.complete) return '';
  if (authoring.canEditManually) return `<span>采纳前请先补齐：${esc(generation.title)}</span>`;
  if (questions?.some(row => row.status === 'pending')) return inConversation
    ? '<span>请先回答或跳过上面的问题。</span>'
    : '<button type="button" class="m-btn-secondary" data-action="open-ws-agent">返回对话，回答或跳过提问</button>';
  const waiting = agent?.busy || agent?.proposals?.length;
  const automatic = agent?.permission === 'auto_draft' && !waiting;
  const review = '<button type="button" class="m-btn-primary" data-action="ws-auto-draft">核对并自动制作</button>';
  if (authoring.phase === 'draft') return `
    <span>第 ${generation.step} / 4 块 · ${esc(generation.title)}</span>
    ${waiting ? '' : automatic ? review : `<button type="button" class="m-btn-primary" data-action="ws-next-block">继续制作：${esc(generation.title)}</button>`}`;
  const fields = { topic: '题材', relationships: '角色关系', worldRules: '世界规则', playStyle: '玩法' };
  const recorded = Object.entries(fields).filter(([key]) => authoring.decisions[key]);
  return `${recorded.length ? `<strong>创作简报</strong>${recorded.map(([key, label]) =>
    `<div>${label}：${esc(authoring.decisions[key])}</div>`).join('')}` : '<span>先聊聊你想做的角色、世界和玩法。</span>'}
    ${authoring.phase === 'review' && !waiting ? automatic ? review : '<button type="button" class="m-btn-primary" data-action="ws-confirm-brief">确认简报，逐块制作</button>' : ''}`;
}

export function inspectWorldbookSelection(proposal) {
  if (!proposal || !proposal.worldbookSelection) {
    return { eligible: false, incomplete: false, entryCount: 0, entries: [], reason: '' };
  }
  const sel = proposal.worldbookSelection;
  const entryCount = sel.entryCount;
  const incompleteReason = '世界书条目差异不完整，暂不提供分条筛选，请整批核对或退回修改。';
  if (!Number.isInteger(entryCount) || entryCount <= 1 || !Array.isArray(proposal.diff)) {
    return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
  }
  const mapEntry = (after, entryNumber, diffIndex) => {
    const rawKeys = Array.isArray(after.keywords)
      ? after.keywords
      : (Array.isArray(after.keys) ? after.keys : (Array.isArray(after.key) ? after.key : []));
    const keys = rawKeys.filter(Boolean).map(String);
    const rawContent = typeof after.text === 'string'
      ? after.text
      : (typeof after.content === 'string' ? after.content : '');
    const content = rawContent.trim();
    return {
      entryNumber,
      diffIndex,
      title: String(after.title || after.comment || after.name || `条目 #${entryNumber}`),
      keys,
      preview: content.slice(0, 90),
      truncated: content.length > 90,
      after
    };
  };

  if (sel.kind === 'append') {
    const firstIndex = sel.firstIndex;
    if (!Number.isInteger(firstIndex) || firstIndex < 0) {
      return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
    }
    if (proposal.diff.length !== 1) {
      return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
    }
    const row = proposal.diff[0];
    if (!Array.isArray(row?.path)) {
      return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
    }
    const isStPath = row.path.length === 2 && row.path[0] === 'worldbook' && row.path[1] === 'entries';
    const isAtPath = row.path.length === 1 && row.path[0] === 'worldbook';
    if (!isStPath && !isAtPath) {
      return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
    }
    const rows = Array.isArray(row.after)
      ? row.after
      : (row.before === undefined && isAtPath && Array.isArray(row.after?.entries) ? row.after.entries : null);
    if (!Array.isArray(rows)) {
      return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
    }
    if (row.before === undefined) {
      if (firstIndex !== 0) {
        return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
      }
    } else if (!Array.isArray(row.before) || row.before.length !== firstIndex) {
      return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
    }
    // 严格等长校验：禁止把多余未核对的尾部条目当作已选
    if (rows.length !== firstIndex + entryCount) {
      return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
    }
    const slice = rows.slice(firstIndex, firstIndex + entryCount);
    if (slice.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
      return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
    }
    const entries = slice.map((after, i) => mapEntry(after, i + 1, firstIndex + i));
    return { eligible: true, incomplete: false, kind: 'append', firstIndex, entryCount, entries, reason: '' };
  }

  const byIndex = new Map();
  for (const row of proposal.diff) {
    if (!Array.isArray(row?.path) || row.path[0] !== 'worldbook' || row.path[1] !== 'entries') continue;
    if (row.path.length !== 3) {
      return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
    }
    const key = row.path[2];
    if (typeof key !== 'string' || !/^(?:0|[1-9]\d*)$/.test(key)) {
      return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
    }
    const idx = Number(key);
    if (!Number.isSafeInteger(idx) || idx < 0 || idx >= entryCount || byIndex.has(idx)) {
      return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
    }
    const after = row.after;
    if (!after || typeof after !== 'object' || Array.isArray(after)) {
      return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
    }
    byIndex.set(idx, after);
  }
  if (byIndex.size !== entryCount) {
    return { eligible: false, incomplete: true, entryCount: 0, entries: [], reason: incompleteReason };
  }
  const entries = [];
  for (let i = 0; i < entryCount; i += 1) {
    entries.push(mapEntry(byIndex.get(i), i + 1, i));
  }
  return { eligible: true, incomplete: false, entryCount, entries, reason: '' };
}

export function normalizeWorldbookKeepNumbers(selected, entryCount) {
  if (!Number.isInteger(entryCount) || entryCount < 1) return [];
  const out = new Set();
  for (const raw of (selected || [])) {
    const n = Number(raw);
    if (Number.isSafeInteger(n) && n >= 1 && n <= entryCount) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

export function evaluateWorldbookProposalDecision(proposal, { wbSelectPending = false, wbSelectUncertain = false } = {}) {
  const pending = Boolean(wbSelectPending || proposal?.wbSelectPending);
  const uncertain = Boolean(wbSelectUncertain || proposal?.wbSelectUncertain);
  const info = inspectWorldbookSelection(proposal);
  if (pending) {
    return {
      mode: 'pending',
      eligible: info.eligible,
      entryCount: info.entryCount,
      keepEntryNumbers: [],
      canApprove: false,
      canSelectSubset: false,
      canReject: true,
      canRefresh: true,
      reason: '世界书条目筛选正在处理中，请等待结果或先重新核对，暂不可批准原提案。'
    };
  }
  if (uncertain) {
    return {
      mode: 'uncertain',
      eligible: info.eligible,
      entryCount: info.entryCount,
      keepEntryNumbers: [],
      canApprove: false,
      canSelectSubset: false,
      canReject: true,
      canRefresh: true,
      reason: '世界书筛选回执未明，请先重新读取核对当前待审与草稿状态，或退回修改；暂不可批准。'
    };
  }
  if (!info.eligible) {
    return {
      mode: 'ineligible',
      eligible: false,
      entryCount: 0,
      keepEntryNumbers: [],
      canApprove: true,
      canSelectSubset: false,
      canReject: true,
      canRefresh: true,
      reason: ''
    };
  }
  const defaultAll = Array.from({ length: info.entryCount }, (_, i) => i + 1);
  const keepEntryNumbers = normalizeWorldbookKeepNumbers(
    Array.isArray(proposal?.selectedWorldbookEntries) ? proposal.selectedWorldbookEntries : defaultAll,
    info.entryCount
  );
  if (keepEntryNumbers.length === 0) {
    return {
      mode: 'none',
      eligible: true,
      entryCount: info.entryCount,
      keepEntryNumbers,
      canApprove: false,
      canSelectSubset: false,
      canReject: true,
      canRefresh: true,
      reason: '已取消全部世界书条目，无法批准或筛选；请至少保留 1 条，或直接退回修改。'
    };
  }
  if (keepEntryNumbers.length < info.entryCount) {
    return {
      mode: 'subset',
      eligible: true,
      entryCount: info.entryCount,
      keepEntryNumbers,
      canApprove: false,
      canSelectSubset: true,
      canReject: true,
      canRefresh: true,
      reason: `当前仅保留 ${keepEntryNumbers.length}/${info.entryCount} 条世界书，请先点击「仅保留所选条目并重审」生成新提案，核对差异后再批准。`
    };
  }
  return {
    mode: 'all',
    eligible: true,
    entryCount: info.entryCount,
    keepEntryNumbers,
    canApprove: true,
    canSelectSubset: false,
    canReject: true,
    canRefresh: true,
    reason: ''
  };
}

export function hasWorldbookReduction(proposal) {
  const red = proposal?.worldbookReduction;
  if (!red || typeof red !== 'object') return false;
  const before = Number(red.beforeCount);
  const after = Number(red.afterCount);
  return Number.isFinite(before) && Number.isFinite(after) && before > after;
}

export function evaluateProposalBatchApproval(proposals, { wbSelectPending = false, wbSelectUncertain = false } = {}) {
  const pending = Boolean(wbSelectPending);
  const uncertain = Boolean(wbSelectUncertain);
  const list = Array.isArray(proposals) ? proposals : [];
  if (pending) {
    return { canApprove: false, mode: 'pending', proposalId: '', reason: '世界书条目筛选正在处理中，暂不可批准或绕过提交。' };
  }
  if (uncertain) {
    return { canApprove: false, mode: 'uncertain', proposalId: '', reason: '世界书筛选回执未明，请先重新读取核对或退回修改，暂不可批准。' };
  }
  if (!list.length) {
    return { canApprove: false, mode: 'empty', proposalId: '', reason: '请先选择要处理的提案。' };
  }
  for (const item of list) {
    const d = evaluateWorldbookProposalDecision(item, { wbSelectPending: pending, wbSelectUncertain: uncertain });
    if (!d.canApprove) {
      return { canApprove: false, mode: d.mode, proposalId: item?.proposalId || item?.id || '', reason: d.reason };
    }
  }
  if (list.length > 1) {
    const reducing = list.find(hasWorldbookReduction);
    if (reducing) {
      return {
        canApprove: false,
        mode: 'worldbook-reduction-batch',
        proposalId: reducing?.proposalId || reducing?.id || '',
        reason: '包含世界书条目删减的提案禁止与其他提案批量批准，请取消其他勾选后单独核对确认。'
      };
    }
  }
  return { canApprove: true, mode: 'ready', proposalId: '', reason: '' };
}

export function buildProposalIdentitySignature(proposals) {
  return (Array.isArray(proposals) ? proposals : [])
    .filter(row => row && (row.proposalId || row.id))
    .map(row => `${row.proposalId || row.id}@${Number.isInteger(row.revision) ? row.revision : ''}`)
    .sort()
    .join(',');
}

export function renderWorldbookSelectionBlock(proposal, escapeFn = esc, opts = {}) {
  const info = inspectWorldbookSelection(proposal);
  if (!info.eligible) {
    if (!info.incomplete) return '';
    return `<div class="m-ws-wb-select-fallback" data-wb-select-fallback role="status" style="font-size:12px;color:var(--text-muted);margin:6px 0;">${escapeFn(info.reason)}</div>`;
  }
  const decision = evaluateWorldbookProposalDecision(proposal, opts);
  const defaultAll = Array.from({ length: info.entryCount }, (_, i) => i + 1);
  const keep = Array.isArray(proposal.selectedWorldbookEntries)
    ? normalizeWorldbookKeepNumbers(proposal.selectedWorldbookEntries, info.entryCount)
    : defaultAll;
  const keepSet = new Set(keep);
  const keepCount = keep.length;
  const isAll = decision.mode === 'all';
  const isNone = decision.mode === 'none';
  const isSubset = decision.mode === 'subset';
  const isBlocked = decision.mode === 'pending' || decision.mode === 'uncertain';
  const controlsDisabled = isBlocked;
  const pid = escapeFn(proposal.proposalId || '');
  const revAttr = Number.isInteger(proposal.revision) ? String(proposal.revision) : '';
  return `<div class="m-ws-wb-select" data-wb-select data-proposal-id="${pid}" data-entry-count="${info.entryCount}" data-wb-mode="${decision.mode}" style="margin:6px 0 8px;padding:8px;border:1px solid var(--border-subtle);border-radius:10px;background:var(--bg-elevated);display:flex;flex-direction:column;gap:6px;">
    <div style="font-size:12px;font-weight:600;">按条筛选世界书（已保留 ${keepCount}/${info.entryCount} 条，书头自动保留不参与勾选）</div>
    ${info.entries.map(entry => `<label class="m-diff-item m-ws-wb-entry-row" data-wb-entry-row="${entry.entryNumber}" style="padding:6px 8px;border:1px solid var(--border-subtle);border-radius:8px;">
      <input type="checkbox" data-ws-wb-entry="${entry.entryNumber}" data-proposal-id="${pid}" data-expected-revision="${escapeFn(revAttr)}" ${keepSet.has(entry.entryNumber) ? 'checked' : ''} ${controlsDisabled ? 'disabled' : ''}>
      <div class="m-diff-item-main">
        <strong>#${entry.entryNumber} ${escapeFn(entry.title)}</strong>
        ${entry.keys.length ? `<div style="font-size:11.5px;color:var(--text-muted);">关键词：${escapeFn(entry.keys.join('、'))}</div>` : ''}
        ${entry.preview ? `<div style="font-size:11.5px;color:var(--text-muted);line-height:1.4;">${escapeFn(entry.preview)}${entry.truncated ? '…' : ''}</div>` : ''}
      </div>
    </label>`).join('')}
    ${isBlocked ? `<div data-wb-select-hint role="status" style="font-size:12px;color:var(--text-muted);">${escapeFn(decision.reason)}</div>
      <button type="button" class="m-btn-secondary" data-action="ws-wb-select-entries" data-proposal-id="${pid}" data-expected-revision="${escapeFn(revAttr)}" disabled>仅保留所选条目并重审</button>` : ''}
    ${isNone ? `<div data-wb-select-hint role="status" style="font-size:12px;color:var(--danger, #c62828);">${escapeFn(decision.reason)}</div>
      <button type="button" class="m-btn-secondary" data-action="ws-wb-select-entries" data-proposal-id="${pid}" data-expected-revision="${escapeFn(revAttr)}" disabled>仅保留所选条目并重审</button>` : ''}
    ${isAll ? `<div data-wb-select-hint style="font-size:12px;color:var(--text-muted);">当前为全选，请直接使用下方「批准所选」保存整份提案。</div>` : ''}
    ${isSubset ? `<div data-wb-select-hint role="status" style="font-size:12px;color:var(--text-muted);">${escapeFn(decision.reason)}</div>
      <button type="button" class="m-btn-secondary" data-action="ws-wb-select-entries" data-proposal-id="${pid}" data-expected-revision="${escapeFn(revAttr)}">仅保留所选条目并重审（${keepCount}/${info.entryCount}）</button>` : ''}
    ${proposal.wbSelectNotice ? `<div data-wb-select-notice role="status" style="font-size:12px;color:var(--text-muted);">${escapeFn(proposal.wbSelectNotice)}</div>` : ''}
    ${proposal.wbSelectError ? `<div data-wb-select-error role="alert" style="font-size:12px;color:var(--danger, #c62828);">${escapeFn(proposal.wbSelectError)}</div>` : ''}
  </div>`;
}

export function getMatchedWorkshopApplication(card, draft, agent) {
  if (!card?.projectId || !agent?.applicationState) return '';
  const appState = agent.applicationState;
  if (typeof appState.text !== 'string' || !appState.text.trim()) return '';
  if (appState.projectId !== card.projectId) return '';
  if (!agent.sessionId || appState.sessionId !== agent.sessionId) return '';
  if (!Number.isInteger(draft?.revision) || !Number.isInteger(appState.revision) || appState.revision !== draft.revision) return '';
  return appState.text.trim();
}

export function renderDraftActions(state, card) {
  const draft = state.host.workshop[card.id];
  const stPage = card?.runtimeId === 'sillytavern' && !card.projectId ? state.stWbPages?.[card.id] : null;
  if (!draft && !(card?.runtimeId === 'sillytavern' && !card.projectId)) return '';
  const { generation, sourceChanged } = draft || {};
  const hasHydratedRevision = Boolean(draft || (stPage && stPage.revision !== undefined));
  const revision = Math.max(Number(draft?.revision || 0), Number(stPage?.revision || 0));
  const agent = state.host.agents[card.id];
  const pending = agent?.proposals?.length;
  const rollback = state.wsPendingRollbackByCard[card.id];
  const receipt = state.host.adoptions[card.id];
  const guidedApplicationText = getMatchedWorkshopApplication(card, draft, agent);
  const openings = trialOpenings(draft?.card);
  const trial = trialChoice(card, draft, state.workshopTrialChoice);
  const adoptDisabled = Boolean((card.projectId && (!workshopCanEdit(card, draft) || !generation?.complete)) || draft?.saveError);
  const adoptDisabledReason = adoptDisabled ? computeAdoptDisabledReason({
    busy: Boolean(agent?.busy),
    guided: Boolean(card.projectId && !workshopCanEdit(card, draft)),
    projectId: card.projectId || '',
    generationComplete: card.projectId ? Boolean(generation?.complete) : true,
    incompleteStepTitle: generation?.title || '',
    awaitingProposals: Boolean(pending),
    canEdit: workshopCanEdit(card, draft),
    saveError: draft?.saveError || ''
  }) : '';
  const exportDisabled = Boolean(agent?.busy || draft?.dirty || draft?.saveError);
  return `<section class="m-card-group m-ws-draft" aria-label="当前草稿" data-trial-edition="${esc(trial?.key ?? '')}">
    <div class="m-ws-draft-head"><strong>${hasHydratedRevision ? `草稿 · 第 ${revision} 版` : '草稿 · 待读取'}</strong>
      <button type="button" class="m-pill-btn" data-action="ws-refresh-draft">重新读取</button>
    </div>
    ${(() => {
      const c = draft?.conflict;
      if (!c) return draft?.saveError ? `<span role="alert">保存失败：${esc(draft.saveError)}</span>` : '';
      const code = c.code || 'WORKSHOP_COPY_STALE';
      const isAt = card.runtimeId === 'agent-tavern';
      if (c.readError) {
        return `<div class="m-perm-notice" role="alert" data-ws-conflict data-conflict-code="${esc(code)}" style="flex-direction:column;align-items:stretch;gap:6px;">
          <span>草稿有冲突 · 读取最新草稿失败：${esc(c.readError)}。你的本地修改已完整保留。</span>
          <button type="button" class="m-btn-secondary" data-action="ws-conflict-retry-read">重新读取最新草稿</button>
        </div>`;
      }
      if (code === 'NATIVE_EDIT_CONFLICT' || c.serverSourceChanged) {
        return `<div class="m-perm-notice" role="alert" data-ws-conflict data-conflict-code="NATIVE_EDIT_CONFLICT" style="flex-direction:column;align-items:stretch;gap:6px;">
          <span>原作品已更新，不能直接覆盖。你的本地修改已保留。</span>
          <button type="button" class="m-btn-secondary" data-action="ws-conflict-use-server">重新读取正式原作与最新草稿</button>
        </div>`;
      }
      if (isAt && c.atDiff) {
        const choices = c.fieldChoices || {};
        const unresolved = c.atDiff.conflicts.filter(item => !item.unpatchable && !choices[item.key]);
        const unpatchable = c.atDiff.conflicts.filter(item => item.unpatchable);
        const canPatch = c.serverRevision != null && unresolved.length === 0 && !unpatchable.length && !c.atDiff.hasNonText;
        return `<div class="m-perm-notice" role="alert" data-ws-conflict data-conflict-code="${esc(code)}" style="flex-direction:column;align-items:stretch;gap:8px;">
          <span>AT 草稿有冲突：本地第 ${esc(c.baseRevision ?? '?')} 版，服务端第 ${esc(c.serverRevision ?? '?')} 版。你的本地修改已完整保留。</span>
          ${c.atDiff.hasNonText || unpatchable.length ? '<span style="font-size:12px;">含世界书/正则等非单字段改动，无法整卡覆写，请先载入服务端最新草稿核对。</span>' : ''}
          ${c.atDiff.conflicts.map(item => {
            const picked = choices[item.key] || '';
            return `<div data-conflict-field="${esc(item.key)}" style="border:1px solid var(--border-subtle);border-radius:8px;padding:8px;background:var(--bg-elevated);display:flex;flex-direction:column;gap:6px;">
              <strong style="font-size:12.5px;">${esc(item.label)}（两端均已改动）</strong>
              <div style="font-size:12px;"><b>本地：</b>${esc(item.local || '（空）')}</div>
              <div style="font-size:12px;"><b>服务端：</b>${esc(item.server || '（空）')}</div>
              ${item.unpatchable ? '' : `<div class="m-grid-2">
                <button type="button" class="${picked === 'server' ? 'm-btn-primary' : 'm-btn-secondary'}" data-action="ws-conflict-pick-field" data-field-key="${esc(item.key)}" data-choice="server">采用服务端</button>
                <button type="button" class="${picked === 'local' ? 'm-btn-primary' : 'm-btn-secondary'}" data-action="ws-conflict-pick-field" data-field-key="${esc(item.key)}" data-choice="local">保留我的修改</button>
              </div>`}
            </div>`;
          }).join('')}
          <div class="m-grid-2">
            <button type="button" class="m-btn-primary" data-action="ws-conflict-keep-local" ${canPatch ? '' : 'disabled'}>按字段合并保存</button>
            <button type="button" class="m-btn-secondary" data-action="ws-conflict-use-server">放弃本地载入最新</button>
          </div>
        </div>`;
      }
      return `<div class="m-perm-notice" role="alert" data-ws-conflict data-conflict-code="${esc(code)}" style="flex-direction:column;align-items:stretch;gap:6px;">
        <span>草稿有冲突：${esc(c.message || '服务端草稿已被更新')}。你的本地修改已保留。</span>
        <div class="m-grid-2">
          <button type="button" class="m-btn-primary" data-action="ws-conflict-keep-local" ${c.serverRevision == null && isAt ? 'disabled' : ''}>${isAt ? '按字段合并保存' : '保留本地修改'}</button>
          <button type="button" class="m-btn-secondary" data-action="ws-conflict-use-server">放弃本地载入最新</button>
        </div>
      </div>`;
    })()}
    ${guidedApplicationText ? `<div class="m-ws-application-state" data-guided-application-state role="status" style="font-size:12px;color:var(--text-muted);line-height:1.45;">${esc(guidedApplicationText)}</div>` : ''}
    ${card.projectId ? renderGuidance(draft, agent, state.wsInteractionsByCard?.[card.id]) : ''}
    ${sourceChanged ? '<span>原作已改版。这份草稿可另建作品，不能覆盖原作。</span>' : ''}
    ${agent?.autoDraftRunning ? '' : rollback ? '<button type="button" class="m-btn-secondary" data-action="open-ws-sub" data-sub="versions">核对待确认的回滚</button>' :
      pending ? `<button type="button" class="m-btn-secondary" data-action="open-ws-agent">先核对 ${pending} 项提案</button>` : `
      ${card.projectId ? `<label class="m-ws-draft-head">本次试玩<select class="m-select" data-guided-engine aria-label="试玩引擎">${guidedTrialOptions(trial?.engine ?? card.targetRuntime)}</select></label>` : ''}
      ${openings.length > 1 ? `<label class="m-ws-draft-head">试玩开场白<select class="m-select" data-trial-opening>
        ${openings.map((label, index) => `<option value="${index}"${trial.opening === String(index) ? ' selected' : ''}>${label}</option>`).join('')}
      </select></label>` : ''}
      <div class="m-grid-2">
        <button type="button" class="m-btn-secondary" data-action="open-sandbox-play" data-card-id="${esc(card.id)}" ${card.projectId && !revision ? 'disabled' : ''}>${card.projectId ? `隔离试玩 · 第 ${esc(revision)} 版` : (revision > 0 ? `隔离试玩 · 草稿第 ${esc(revision)} 版` : '隔离试玩 · 原作底本')}</button>
        <button type="button" class="m-btn-primary" data-action="ws-adopt-new" ${adoptDisabled ? `disabled title="${esc(adoptDisabledReason)}"` : ''}>预览与采纳</button>
      </div>
      ${adoptDisabled && adoptDisabledReason ? `<span data-ws-adopt-reason style="font-size:11.5px;color:var(--text-muted);line-height:1.45;">${esc(adoptDisabledReason)}</span>` : ''}
      ${!card.projectId && hasHydratedRevision && !draft?.conflict ? `
      <div class="m-grid-2">
        <button type="button" class="m-btn-secondary" data-action="export-card-json" data-card-id="${esc(card.id)}"${revision > 0 ? ` data-expected-revision="${esc(revision)}"` : ''} ${exportDisabled ? 'disabled' : ''}>导出草稿 JSON</button>
        <button type="button" class="m-btn-secondary" data-action="export-card-png" data-card-id="${esc(card.id)}"${revision > 0 ? ` data-expected-revision="${esc(revision)}"` : ''} ${exportDisabled ? 'disabled' : ''}>导出草稿 PNG</button>
      </div>
      ${draft?.dirty ? `<span data-ws-export-dirty-hint style="font-size:11.5px;color:var(--text-muted);line-height:1.45;">当前有未保存修改，请先保存草稿后再导出。</span>` : ''}
      ` : ''}
      ${state.host.atRulesEnabled && card.runtimeId === 'sillytavern' && !card.projectId && !generation ?
        `<button type="button" class="m-btn-secondary" data-action="workshop-review-at-rules" aria-haspopup="dialog" ${agent?.busy || draft?.saveError ? 'disabled' : ''}>核对规则后另建 AT 作品</button>` : ''}`}
    ${card.projectId && revision > 0 && !agent?.autoDraftRunning ? `
      <button type="button" class="m-btn-secondary" data-action="export-card-json" data-card-id="${esc(card.id)}" data-purpose="private" data-expected-revision="${esc(revision)}" ${agent?.busy ? 'disabled' : ''}>私人备份 JSON</button>
      <div style="font-size:11.5px;color:var(--text-muted);line-height:1.45;" data-private-backup-hint>仅导出当前查看的已保存版本（第 ${esc(revision)} 版）；待批提案不会自动批准，作者备注等私人内容会随文件保留。</div>
    ` : ''}
    ${receipt ? `<button type="button" class="m-cell" data-action="ws-show-adoption"><span class="m-cell-main">
      <span class="m-cell-title">${receipt.mode === 'update' ? '已更新原作' : '已另建作品'} · ${esc(receipt.title)}</span>
      <span class="m-cell-sub">来自草稿 · 第 ${esc(receipt.sourceRevision ?? receipt.draftRevision ?? '')} 版 · 查看采纳结果</span></span></button>` : ''}
  </section>`;
}

export function renderAgentReview(state, card) {
  const agent = state.host.agents[card.id];
  const proposals = agent?.proposals || [];
  const draft = state.host.workshop[card.id];
  if (!draft) return '';
  const guidedApplicationText = getMatchedWorkshopApplication(card, draft, agent);
  return `<div class="m-pad m-ws-review">
    ${guidedApplicationText ? `<div class="m-ws-application-state" data-guided-application-state role="status" style="font-size:12px;color:var(--text-muted);line-height:1.45;">${esc(guidedApplicationText)}</div>` : ''}
    ${card.projectId && (agent?.autoDraftRunning || !draft.generation?.complete) ? `<section class="m-card-group m-ws-draft" aria-label="新卡制作">${renderGuidance(draft, agent, state.wsInteractionsByCard?.[card.id], true)}</section>` : ''}
    ${proposals.length ? (() => {
      const checkedProposals = proposals.filter(row => row.checked !== false);
      const wbOpts = { wbSelectPending: Boolean(agent?.wbSelectPending), wbSelectUncertain: Boolean(agent?.wbSelectUncertain) };
      const batchDecision = evaluateProposalBatchApproval(checkedProposals, wbOpts);
      const proposalRevs = buildProposalIdentitySignature(checkedProposals);
      const liveIds = new Set(proposals.map(row => row?.proposalId).filter(Boolean));
      return `<section class="m-card-group m-ws-draft" aria-label="待核对提案">
      <strong>待核对 · ${proposals.length} 项</strong>
      ${proposals.map(proposal => {
        const wbInfo = inspectWorldbookSelection(proposal);
        const wbBlock = renderWorldbookSelectionBlock(proposal, esc, wbOpts);
        const diffSummary = summarizeProposalDiff(proposal.diff || []);
        const overviewParts = [diffSummary.changeBreakdownText || diffSummary.summaryText, diffSummary.coupledImpactHint].filter(Boolean);
        const overviewHtml = proposal.diff?.length
          ? `<div class="m-ws-proposal-overview" data-ws-proposal-overview style="font-size:11.5px;color:var(--text-muted);margin:3px 0;">${esc(overviewParts.join(' · '))}</div>`
          : '';
        const orderHintHtml = typeof proposal.approveAfter === 'string' && proposal.approveAfter && liveIds.has(proposal.approveAfter)
          ? `<div class="m-ws-approve-order-hint" data-ws-approve-order-hint role="status" style="font-size:11.5px;color:var(--text-muted);margin:3px 0;">同批关联修改，两项一起勾选批准时建议先增后改（以实际批准结果为准）。</div>`
          : '';
        const wbReductionWarn = hasWorldbookReduction(proposal)
          ? `<div class="m-ws-wb-reduction-warn" data-ws-wb-reduction-warning role="alert" style="font-size:12px;color:var(--danger, #b45309);margin:4px 0;">世界书条目将从 ${esc(proposal.worldbookReduction.beforeCount)} 条缩减为 ${esc(proposal.worldbookReduction.afterCount)} 条（减少 ${esc(Number(proposal.worldbookReduction.beforeCount) - Number(proposal.worldbookReduction.afterCount))} 条），禁止与其他提案批量代批，请核对差异后单独确认。</div>`
          : '';
        if (wbInfo.eligible || wbInfo.incomplete) {
          return `<div class="m-diff-item" data-ws-proposal-card="${esc(proposal.proposalId)}">
            <div class="m-diff-item-main">
              <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
                <input type="checkbox" data-ws-proposal="${esc(proposal.proposalId)}" ${proposal.checked !== false ? 'checked' : ''}>
                <strong>${esc(proposal.summary)}</strong>
              </label>
              ${overviewHtml}
              ${orderHintHtml}
              ${wbReductionWarn}
              ${proposal.blueprint ? `<div class="m-ws-blueprint" style="white-space:pre-wrap;line-height:1.55;">${esc(proposal.blueprint.blueprint || '')}${Array.isArray(proposal.blueprint.checklist) && proposal.blueprint.checklist.length ? `<ul style="margin:6px 0 0;padding-left:18px;">${proposal.blueprint.checklist.map(item => `<li>${esc(typeof item === 'string' ? item : item?.label || item?.text || item?.title || JSON.stringify(item))}</li>`).join('')}</ul>` : ''}</div>` : ''}
              ${wbBlock}
              ${diffRows(proposal.diff || [], state.wsDiffViewState)}
            </div>
          </div>`;
        }
        return `<label class="m-diff-item">
          <input type="checkbox" data-ws-proposal="${esc(proposal.proposalId)}" ${proposal.checked !== false ? 'checked' : ''}>
          <div class="m-diff-item-main"><strong>${esc(proposal.summary)}</strong>
            ${overviewHtml}
            ${orderHintHtml}
            ${wbReductionWarn}
            ${proposal.blueprint ? `<div class="m-ws-blueprint" style="white-space:pre-wrap;line-height:1.55;">${esc(proposal.blueprint.blueprint || '')}${Array.isArray(proposal.blueprint.checklist) && proposal.blueprint.checklist.length ? `<ul style="margin:6px 0 0;padding-left:18px;">${proposal.blueprint.checklist.map(item => `<li>${esc(typeof item === 'string' ? item : item?.label || item?.text || item?.title || JSON.stringify(item))}</li>`).join('')}</ul>` : ''}</div>` : ''}
            ${proposal.wbSelectNotice ? `<div data-wb-select-notice role="status" style="font-size:12px;color:var(--text-muted);margin:4px 0;">${esc(proposal.wbSelectNotice)}</div>` : ''}
            ${diffRows(proposal.diff || [], state.wsDiffViewState)}
          </div>
        </label>`;
      }).join('')}
      ${!batchDecision.canApprove && batchDecision.reason ? `<div class="m-ws-approve-guard" data-ws-approve-guard="${batchDecision.mode}" role="status" style="font-size:12px;color:var(--text-muted);">${esc(batchDecision.reason)}</div>` : ''}
      <input id="m-ws-feedback" class="m-text-input" placeholder="告诉 AI 哪处不满意或想保留什么（拒绝或打回重改时可用）">
      <div class="m-grid-2">
        <button type="button" class="m-btn-secondary" data-action="ws-diff-reject">拒绝所选</button>
        <button type="button" class="m-btn-primary" data-action="ws-apply-diff" data-proposal-revs="${esc(proposalRevs)}" ${batchDecision.canApprove ? '' : 'disabled'}>批准所选</button>
      </div>
      ${wbOpts.wbSelectPending || wbOpts.wbSelectUncertain ? `<button type="button" class="m-btn-secondary" data-action="ws-refresh-draft">重新核对待审状态</button>` : ''}
      <button type="button" class="m-btn-secondary" data-action="ws-diff-revise">打回重改</button>
    </section>`;
    })() : ''}
    ${agent?.busy ? '<span role="status">正在处理草稿…</span>' : ''}
    <div class="m-ws-draft-head"><span>草稿 · 第 ${draft.revision} 版 · 仅保存到工坊</span>
      ${agent?.edit?.canUndo && !proposals.length ? `<button type="button" class="m-pill-btn" data-action="ws-undo" data-expected-revision="${esc(agent.edit.revision ?? draft.revision)}"${card.projectId && agent.edit.proposalId ? ` data-expected-proposal-id="${esc(agent.edit.proposalId)}"` : ''}${card.projectId && Number.isInteger(agent.edit.beforeRevision) ? ` data-expected-before-revision="${esc(agent.edit.beforeRevision)}"` : ''}>撤回上一批修改</button>` : ''}
      <button type="button" class="m-pill-btn is-accent" data-action="nav-back">查看草稿</button>
    </div>
    ${agent?.lastUndo?.proposalId ? `<div class="m-ws-last-undo" style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">最近已撤回：${esc(agent.lastUndo.beforeRevision)} → ${esc(agent.lastUndo.revision)} 版</div>` : ''}
  </div>`;
}

function renderSyncConflicts(conflicts, choices, isUndo, viewState = null) {
  return renderSyncConflictsHtml(conflicts, choices, {
    variant: 'mobile',
    target: isUndo ? 'undo' : 'apply',
    viewState,
    choiceAction: 'sandbox-sync-choice',
    bookPageAction: 'sandbox-sync-book-page',
    textPageAction: 'sandbox-sync-text-page',
    esc
  });
}

export function renderWorkshopSheet(type, payload) {
  if (type === 'ws-wb-import-preview') {
    const { card, filename = '', expectedRevision = 0, result } = payload || {};
    const ok = Boolean(result?.ok && Array.isArray(result.entries) && result.entries.length > 0);
    const summary = result?.summary || null;
    const titles = Array.isArray(summary?.sampleTitles) ? summary.sampleTitles : [];
    const remaining = ok ? Math.max(0, result.entries.length - titles.length) : 0;
    return `<div class="m-ws-draft" data-ws-wb-import-preview data-card-id="${esc(card?.id || '')}" data-expected-revision="${esc(expectedRevision)}">
      <strong>导入世界书预览 · ${esc(card?.title || '当前作品')}（草稿第 ${esc(expectedRevision)} 版）</strong>
      ${filename ? `<span style="font-size:12px;color:var(--text-muted);">文件：${esc(filename)}</span>` : ''}
      ${!ok ? `<div class="m-perm-notice" role="alert">${esc(result?.error || '未找到可导入的世界书条目，未修改当前工作稿。')}</div>` : `
        <div style="font-size:12.5px;">共 <strong>${esc(summary.totalCount)}</strong> 条有效条目（启用 ${esc(summary.enabledCount)} 条，常驻 ${esc(summary.constantCount)} 条）${result.skippedCount ? `，跳过无效项 ${esc(result.skippedCount)} 条` : ''}。</div>
        ${summary.unresolvedLinkCount > 0 ? `<div style="font-size:12px;color:var(--text-muted);" data-ws-wb-unresolved-links>已跳过 ${esc(summary.unresolvedLinkCount)} 处重复或缺失目标的书内关联，避免误连到已有旧条目。</div>` : ''}
        <div style="font-size:12px;color:var(--text-muted);">确认后将追加到当前作品草稿末尾，不会覆盖已有条目，也不会自动修改正式作品或旧存档。</div>
        <ul style="margin:4px 0;padding-left:18px;font-size:12px;">
          ${titles.map((t) => `<li>${esc(t)}</li>`).join('')}
          ${remaining > 0 ? `<li style="color:var(--text-muted);">…另余 ${esc(remaining)} 条</li>` : ''}
        </ul>
        <button type="button" class="m-btn-primary" data-action="ws-wb-import-confirm" data-card-id="${esc(card?.id || '')}" data-expected-revision="${esc(expectedRevision)}">确认导入 ${esc(summary.totalCount)} 条到草稿</button>
      `}
      <button type="button" class="m-btn-secondary" data-action="close-sheet">取消，不做任何修改</button>
    </div>`;
  }
  if (type === 'ws-review') {
    const { card, draft, canUpdateSt, stHead, stHeadError, effectiveRevision, adoptUnknown, adoptError, projectAdoptions = [], adoptionSavesByOp = {} } = payload;
    const at = card.runtimeId === 'agent-tavern';
    const canUpdateAt = at && canUpdateOriginalWork(card);
    const data = workshopCardUiData(draft.card);
    const preferAt = at || card.targetRuntime === 'agent-tavern';
    const effRev = Math.max(Number(effectiveRevision ?? draft.revision ?? 0), 0);
    const hasStHead = Boolean(stHead && Number.isInteger(stHead.revision) && stHead.revision >= 0);
    const updateBlocked = Boolean(payload.updatePending || payload.checkingUpdate || payload.updateError || draft.sourceChanged);
    const canConfirmStUpdate = Boolean(canUpdateSt && effRev >= 1 && hasStHead && !adoptUnknown && !updateBlocked);
    return `<div class="m-ws-draft">
      <strong>《${esc(data.name)}》 · 草稿 · 第 ${esc(effRev || draft.revision)} 版</strong>
      ${data.description ? `<div>${esc(data.description)}</div>` : ''}
      ${data.scenario ? `<div>场景：${esc(data.scenario)}</div>` : ''}
      ${data.first_mes ? `<details><summary>开场白</summary><div>${esc(data.first_mes)}</div></details>` : ''}
      <span>${card.worldbook.length} 条世界书 · 采纳后旧存档仍按原版本游玩。</span>
      ${canUpdateSt && hasStHead ? `<span>正式版：第 ${esc(stHead.revision)} 版${stHead.version ? `（${esc(stHead.version)}）` : ''}。更新原作仅影响之后新开的存档，不会自动改写已有旧档。</span>` : ''}
      ${canUpdateSt && !hasStHead && stHeadError ? `<span role="alert">未能读取 ST 正式版本：${esc(stHeadError)}</span>` : ''}
      ${payload.updateError ? `<div role="alert">尚未核对当前版本：${esc(payload.updateError)}
        <button type="button" class="m-pill-btn" data-action="ws-adoption-refresh">重新核对版本</button></div>` : ''}
      ${draft.sourceChanged ? '<span>原作已另行修改，请保留这份草稿并另建作品。</span>' : ''}
      ${canUpdateSt && effRev < 1 ? `<span>请先保存草稿后再更新 ST 原作。</span>` : ''}
      ${adoptUnknown ? `<div class="m-perm-notice" role="alert" style="flex-direction:column;align-items:stretch;gap:6px;">
        <span>${esc(adoptError || '未收到更新回执，结果待核实。请勿重复提交，先核实正式头状态。')}</span>
        <button type="button" class="m-btn-secondary" data-action="ws-adopt-reconcile">核实正式头状态</button>
      </div>` : ''}
      ${projectAdoptions.length || payload.adoptionError ? `<div class="m-perm-notice" data-ws-project-adoptions style="flex-direction:column;align-items:stretch;gap:6px;">
        <strong>${card.projectId ? '本项目的另建记录' : '本稿的采用记录'}（${projectAdoptions.length}）</strong>
        ${payload.adoptionError ? `<span role="alert">${esc(payload.adoptionError)}</span>` : ''}
        <button type="button" class="m-pill-btn" data-action="ws-adoption-refresh">刷新记录</button>
        ${projectAdoptions.map(row => {
          const id = adoptionId(row), update = row.mode === 'update';
          const rtLabel = row.targetRuntimeId === 'agent-tavern' ? 'AT' : 'ST';
          const saves = adoptionSavesByOp[id];
          return `<div data-ws-adoption-row="${esc(id)}" data-ws-adoption-state="${esc(row.state)}" style="display:flex;flex-direction:column;gap:4px;overflow-wrap:anywhere;">
            <span>草稿第 ${esc(row.expectedRevision)} 版 · ${rtLabel} · ${update ? '更新' : '另建'} · <strong>${esc(adoptionStatus(row.state, row.mode))}</strong> · …${esc(id.slice(-8))}</span>
            ${row.state === 'completed' && row.workId
              ? `<button type="button" class="m-pill-btn" data-action="ws-adoption-list-saves" data-op-id="${esc(id)}">选择旧档继续</button>`
              : `<button type="button" class="m-pill-btn" data-action="ws-adoption-read" data-op-id="${esc(id)}">${update ? '核对更新状态' : '核对另建状态'}</button>`}
            ${saves ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${saves.loading ? '<span>正在读取已有存档…</span>'
                : saves.error ? `<span role="alert">${esc(saves.error)}</span>`
                : !saves.sessions?.length ? '<span>此作品还没有存档，未自动新建。</span>'
                : saves.sessions.map(s => `<button type="button" class="m-pill-btn is-primary" data-action="ws-adoption-open-save" data-op-id="${esc(id)}" data-session-id="${esc(s.sessionId)}" ${s.canResume === false ? 'disabled' : ''}>${s.canResume === false ? '暂不可继续' : '续玩'} ${esc(s.title || s.sessionId.slice(0, 10))}</button>`).join('')}
            </div>` : ''}
          </div>`;
        }).join('')}
        ${projectAdoptions.some(row => row.mode !== 'update' && (row.state === 'unknown' || row.state === 'not-found')) ? payload.allowAnother
          ? '<span>已允许再建一份。请选择目标引擎。</span>'
          : '<button type="button" class="m-btn-secondary" data-action="ws-adoption-allow">上次可能已成功，仍允许另建另一份</button>' : ''}
      </div>` : ''}
      ${!at ? `<button type="button" class="${preferAt ? 'm-btn-secondary' : 'm-btn-primary'}" data-action="ws-adopt-confirm" data-mode="create" data-runtime="sillytavern" ${adoptUnknown ? 'disabled' : ''}>另建 ST 作品</button>` : ''}
      <button type="button" class="${preferAt ? 'm-btn-primary' : 'm-btn-secondary'}" data-action="ws-adopt-confirm" data-mode="create" data-runtime="agent-tavern" ${adoptUnknown ? 'disabled' : ''}>另建 AT 作品（Beta）</button>
      ${canUpdateAt && !draft.sourceChanged && draft.sourceRevision !== undefined ? `<button type="button" class="m-btn-secondary" data-action="ws-adopt-confirm" data-mode="update" data-runtime="agent-tavern" ${updateBlocked ? 'disabled' : ''}>确认更新 AT 原作（Beta，仅影响新档）</button>` : ''}
      ${canUpdateSt ? `<button type="button" class="m-btn-secondary" data-action="ws-adopt-confirm" data-mode="update" data-runtime="sillytavern" ${canConfirmStUpdate ? '' : 'disabled'}>确认更新 ST 原作（仅影响新档）</button>` : ''}
      ${!canUpdateAt && !canUpdateSt ? '<span>这份草稿可另建作品，原来的存档保持不变。</span>' : ''}
    </div>`;
  }
  if (type === 'ws-adopted') {
    const { receipt, canSyncOrigin } = payload;
    return `<div class="m-ws-draft">
      <strong>${receipt.mode === 'update' ? '已更新原作' : '已另建作品'} · ${esc(receipt.title)}</strong>
      <span>${receipt.runtimeId === 'agent-tavern' ? 'AT · Beta' : 'ST'} · ${esc(receipt.workId)} · ${esc(receipt.version)}</span>
      ${receipt.ruleGroups?.length ? `<span>已启用${esc(atRuleNames(receipt.ruleGroups))}</span>` : ''}
      <span>旧存档未改动。</span>
      <button type="button" class="m-btn-primary" data-action="ws-play-adopted">用采纳版本开新局</button>
      ${canSyncOrigin ? '<button type="button" class="m-btn-secondary" data-action="open-sandbox-sync-sheet">查看原存档同步差异</button>' : ''}
    </div>`;
  }
  const { preview, scope, title, mode = 'apply', choices = {}, conflicts: undoConflicts, currentVersion, viewState = null } = payload;
  const isUndo = mode === 'undo';
  const conflicts = isUndo ? (undoConflicts || []) : (preview?.conflicts || []);
  const allChosen = conflicts.every(c => choices?.[c.id] === 'local' || choices?.[c.id] === 'incoming');
  const diff = isUndo ? [] : (preview?.diff || []);
  const blocks = isUndo ? [] : (preview?.blocks || []);
  const fromVer = isUndo ? currentVersion : preview?.currentVersion;
  return `<div class="m-ws-draft">
    <strong>仅此存档 · ${esc(title)}</strong>
    <span>${esc(scope.sessionId)} / ${esc(scope.branchId)}</span>
    <span>${isUndo ? `从 ${esc(fromVer)} 撤回同步至同步前版本` : `从 ${esc(fromVer)} 换为 ${esc(preview.source.workId)} · ${esc(preview.source.version)}`}</span>
    ${diff.length ? `<strong>改动：${esc(blocks.join('、'))}</strong>${diffRows(diff, viewState)}` : ''}
    ${conflicts.length ? `<strong>待确认冲突（${conflicts.length} 项）</strong>
      <span>请逐项选择保留本档或${isUndo ? '恢复同步前' : '采用新版'}，全部选齐后才能提交。</span>
      ${renderSyncConflicts(conflicts, choices, isUndo, viewState)}` : ''}
    ${isUndo
      ? `<button type="button" class="m-btn-primary" data-action="sandbox-sync-undo-confirm" ${allChosen ? '' : 'disabled'}>确认撤回同步</button>`
      : (diff.length || conflicts.length
        ? `<button type="button" class="m-btn-primary" data-action="sandbox-sync-apply" ${allChosen ? '' : 'disabled'}>确认同步到此存档</button>`
        : '<span>版本内容一致，无需同步。</span>')}
    <button type="button" class="m-btn-secondary" data-action="close-sheet">取消</button>
  </div>`;
}
