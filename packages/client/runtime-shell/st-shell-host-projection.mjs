import { clearPanelCaches, revokePanelResources } from './st-panel-memory.mjs';
import { uncertainOperationError } from './saved-play-operation.mjs';
import { dispatchStCommand } from '../../compatibility/st-compat/slash-commands.mjs';
import { literalPanelSend } from '../../compatibility/st-compat/panel-slash-commands.mjs';
import { projectAuthorAppHistory } from '../../compatibility/st-compat/bridge/author-app-history.mjs';
import { panelHistorySource } from '../../compatibility/play-display-regex.mjs';
import { readAuthorPath } from '../../compatibility/st-compat/author-state-map.mjs';
import { privateKey } from './custom-ui/protocol.mjs';
const scopeKeys = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const targetKeys = ['runtimeId', 'workId', 'sessionId'];
const forbiddenPathKeys = new Set(['__proto__', 'constructor', 'prototype']);
const hasText = value => typeof value === 'string' && value.length > 0;
function footerAuthKey(value, supplied) {
  if (!supplied) return '';
  return JSON.stringify([
    value?.cardGrants?.card_iframe !== false,
    value?.cardCapabilities?.states?.panel_dynamic_code ?? null,
    value?.cardCapabilities?.resourceEpoch ?? null,
    supplied.compiled?.authorScripts?.enabled === true,
    supplied.cardIdentity?.cardRevision ?? null,
    supplied.compiled?.sessionTemplate?.id ?? null,
    Object.hasOwn(supplied.compiled?.sessionTemplate ?? {}, 'boundDocument')
      ? supplied.compiled.sessionTemplate.boundDocument?.ticket ?? null
      : '__absent__',
  ]);
}
function validBoundPaths(paths, state, fields) {
  if (!Array.isArray(paths) || !paths.length) return false;
  const allowed = new Set(Array.isArray(fields) ? fields : []);
  for (const p of paths) {
    if (!hasText(p)) return false;
    const parts = p.split('.');
    if (parts.some(key => !key || forbiddenPathKeys.has(key) || privateKey(key))) return false;
    if (!allowed.has(parts[0])) return false;
    if (parts.length > 1 && state && Object.hasOwn(state, p)) return false;
    if (readAuthorPath(state, parts) === undefined) return false;
  }
  return true;
}

// Only an otherwise empty opening can use this status in place of a blank
// frame. Never replace a filtered story, a mounted widget or a stored message.
function commentOnlyOpening(row, state) {
  if (row.id !== 'opening' || row.authorPanel || row.authorScripts?.present || state.authorState ||
      state.compiled?.sessionTemplate || state.compiled?.surfaces?.length || state.compiled?.authorScripts?.present) return false;
  const opening = state.snapshot.messages[0];
  if (opening?.id !== row.id || opening.role !== 'assistant' || !row.html || row.html !== opening.content) return false;
  const source = row.html.trim();
  return source.startsWith('<!--') && !source.replace(/<!--[\s\S]*?-->/g, '').trim();
}

function issuedPanel(state, messageId, index) {
  if (!Number.isSafeInteger(index) || index < 0 || state?.snapshot?.messages?.find(row => row.id === messageId)?.role !== 'assistant') return;
  const first = state.display.find(row => row.id === messageId)?.authorPanel;
  return index ? first?.additionalPanels?.[index - 1] : first;
}

// Keep the original rule outside the mutable display copy. A later, identical
// snapshot may arrive with a rule disabled or with its source withdrawn.
function literalFrameRules(value) {
  const rules = new Map(), state = value.stShellState;
  if (!state?.compiled?.cardUi?.iframe || state.compiled.authorScripts?.enabled !== true ||
      value.cardGrants?.card_iframe === false || !Array.isArray(value.displayRules)) return rules;
  const seen = new Set();
  for (const rule of value.displayRules) {
    if (seen.has(rule.id)) { rules.delete(rule.id); continue; }
    seen.add(rule.id);
    const source = rule.replaceString ?? rule.replacement;
    if (!rule.id || rule.disabled || typeof source !== 'string' || !source.includes('.srcdoc')) continue;
    rules.set(rule.id, source);
  }
  return rules;
}

function ownsMessagePanel(state, source) {
  if (!source?.sourceEntryId || source.cardRevision !== state.cardIdentity?.cardRevision) return false;
  const issued = issuedPanel(state, source.messageId, source.panelIndex);
  return issued?.sourceEntryId === source.sourceEntryId && !issued.stageAppId && !issued.workshopOpening;
}

// Only the trusted play projection knows both the public switch targets and
// the original opening. Never infer slots from a panel's text or its request.
function openingPicker(value) {
  const state = value.stShellState, control = value.messageMutation;
  const message = state.snapshot.messages[0], row = value.messages?.[0];
  if (state.scope.runtimeId !== 'sillytavern' || state.snapshot.messages.length !== 1 ||
      message.id !== 'opening' || message.role !== 'assistant' || message.is_hidden ||
      value.messages?.length !== 1 || row.messageId !== message.id || row.role !== 'assistant' || row.hiddenFromContext ||
      !state.compiled?.cardUi?.iframe || state.compiled.authorScripts?.enabled !== true || value.cardGrants?.card_iframe === false ||
      control?.running !== false || control.editor || control.confirmation ||
      !control.targets.some(item => item.messageId === message.id && item.kinds.includes('swipe')) ||
      !value.actions?.some(item => item.actionId === 'message:swipe')) return;
  const { swipeId, swipeCount } = row;
  if (Number.isSafeInteger(swipeId) && Number.isSafeInteger(swipeCount) && swipeCount > 1 && swipeId >= 0 && swipeId < swipeCount)
    return Object.freeze({ swipeId, swipeCount });
}

/** A reading surface can leave ST altogether while its last projection remains live. */
export function isCurrentStAction(card, active, next, expectedRevision) {
  const scope = active?.memoryScope;
  const receipt = next?.commandReceipt;
  const panelSend = receipt?.appended === true || receipt?.appended === false && receipt.generated === true &&
    typeof receipt.afterRequestId === 'string' && receipt.afterRequestId.length > 0;
  const atWrite = scope?.runtimeId === 'agent-tavern' && active.stShellState?.displayOnly === true && next?.stShellState?.displayOnly === true &&
    (next.variableReceipt?.status === 'applied' && next.variableReceipt.revision === next.stShellState.snapshot?.revision ||
      panelSend && ownsMessagePanel(active.stShellState, receipt.panelSource));
  return (scope?.runtimeId === 'sillytavern' || atWrite) && targetKeys.every(key => card?.[key] === scope[key] && active[key] === scope[key] && next?.[key] === scope[key]) &&
    scopeKeys.every(key => scope[key] && active.stShellState?.scope?.[key] === scope[key] && next.memoryScope?.[key] === scope[key] && next.stShellState?.scope?.[key] === scope[key]) &&
    active.stShellState.cardIdentity?.cardRevision === next.stShellState.cardIdentity?.cardRevision &&
    active.stShellState.snapshot?.revision === expectedRevision && String(expectedRevision) === active.revision && Number(card.sessionRevision) === expectedRevision &&
    Number.isSafeInteger(next.stShellState.snapshot?.revision) && String(next.stShellState.snapshot.revision) === next.revision && next.stShellState.snapshot.revision > expectedRevision;
}

/** Read-only remote of the host session; no browser runtime or second composer. */
export function createStShellHostProjection({ onDiagnostic = () => {}, dispatchAction, dispatchCard, onAction, confirmGeneratedOpening, confirmPanelTurn, confirmPanelBook, confirmFooterState } = {}) {
  let current, openingLiteral, openingProgram, panelAppend, openingReview, openingSwipe;
  let selectingOpening = false;
  let frameRules = new Map();
  let footerGrantGeneration = 0;
  let lastFooterAuthKey = '';
  const listeners = new Set(), displayListeners = new Set();
  const grantListeners = new Set();
  let publication, historyPublished = false;
  function invalidatePublication() {
    historyPublished = false;
    publication?.abort();
    publication = undefined;
  }
  const acceptAction = (value, source, notification = null) => {
    if (current !== source || targetKeys.some(key => value[key] !== source.scope[key]) ||
      value.stShellState?.cardIdentity?.cardRevision !== source.cardIdentity?.cardRevision)
      throw Object.assign(new Error('操作期间已切换存档或版本，请在原会话核对'), { code: 'ST_ACTION_SCOPE_CHANGED', unknown: true });
    const before = source.snapshot.revision;
    if (!Number.isSafeInteger(value.stShellState?.snapshot?.revision) || value.stShellState.snapshot.revision < before)
      throw Object.assign(new Error('宿主未确认操作后的修订号'), { code: 'ST_COMMIT_UNCONFIRMED', unknown: true });
    acceptInternal(value, notification);
    if (current.snapshot.revision > before) {
      try { onAction?.(value, before); } catch (error) { onDiagnostic(error); }
    }
  };
  // The text can remove its own form. Let the author's immediate continuation
  // write the opening snapshot before notifying either frontend to remount.
  const finishLocalOpening = (source, saved, proposalId) => {
    let finished = false;
    return async value => {
      if (finished || current !== source) throw Object.assign(new Error('开场已变化，请重开核对。'), { code: 'ST_OPENING_STALE' });
      finished = true;
      let latest = saved;
      try {
        if (value === undefined) return;
        const scope = source.scope, { runtimeId, workId, sessionId, branchId } = scope;
        const expectedRevision = saved.stShellState.snapshot.revision;
        const next = await dispatchAction({ runtimeId, workId, sessionId, branchId,
          requestId: globalThis.crypto.randomUUID(), actionId: 'st-card-variable-write',
          payload: { domain: 'message', messageId: 0, mode: 'replace', expectedRevision,
            value: structuredClone(value), openingContinuation: proposalId } });
        const receipt = next.variableReceipt;
        if (receipt?.status !== 'applied' || receipt.domain !== 'message' || receipt.revision !== expectedRevision + 1 ||
            receipt.revision !== next.stShellState?.snapshot?.revision || !scopeKeys.every(key => next.memoryScope?.[key] === scope[key]))
          throw Object.assign(new Error('开场正文已存，请重开核对第 0 楼变量。'), { code: 'ST_COMMIT_UNCONFIRMED', unknown: true });
        latest = next;
        return structuredClone(next.stShellState.snapshot.variableDomains.messages[0]);
      } finally {
        if (current === source) acceptAction(latest, source);
      }
    };
  };
  // A single approval is valid for only the operation whose complete proposal
  // the player saw. A staged panel callback cannot use the save approval.
  async function reviewWrite({ receipt, cardTitle, frameSignal, localArgs, turn }) {
    const stale = () => Object.assign(new Error('开场已变化，请在原档核对。'), { code: 'ST_OPENING_STALE' });
    const local = localArgs !== undefined;
    const hasLocalSetup = local && typeof receipt?.setupId === 'string' && receipt.setupId.length > 0;
    const denied = () => Object.assign(
      new Error(hasLocalSetup ? '已保留第 0 楼原正文，此前已保存的建档变量仍在。' : '没有同意本次写入，原档未变。'),
      { code: 'ST_OPENING_DENIED' }
    );
    const confirm = turn ? confirmPanelTurn : confirmGeneratedOpening;
    if (!dispatchAction || !confirm) throw denied();
    const { generationId, expectedRevision, cardRevision, messageId, panelIndex, sourceEntryId, scope } = receipt;
    const { runtimeId, workId, sessionId, branchId } = scope;
    const assertCurrent = () => {
      const panel = issuedPanel(current, messageId, panelIndex);
      if (runtimeId !== 'sillytavern' || messageId !== 'opening' || !panel || (panel.sourceEntryId ?? null) !== sourceEntryId ||
          current.cardIdentity?.cardRevision !== cardRevision || current.snapshot.messages.length !== 1 ||
          String(current.snapshot.revision) !== expectedRevision || !scopeKeys.every(key => current.scope[key] === scope[key])) throw stale();
    };
    if (openingReview || frameSignal.aborted) throw stale();
    assertCurrent();
    const review = openingReview = new AbortController();
    const cancel = () => review.abort();
    frameSignal.addEventListener('abort', cancel, { once: true });
    const target = turn ? 'panel-turn' : local ? 'local-opening' : 'generated-opening';
    const send = (verb, extra) => dispatchAction({ runtimeId, workId, sessionId, branchId,
      actionId: 'st-' + verb + '-' + target,
      requestId: globalThis.crypto.randomUUID(), payload: { expectedRevision,
        ...(local ? { setupId: receipt.setupId } : { generationId }), ...extra } });
    let proposalId, submitted = false;
    try {
      if (turn) {
        await turn.checkPanelTurn();
        if (review.signal.aborted) throw stale();
      }
      const preview = await send('preview', turn ? { args: turn.args, stageId: turn.stageId } : local ? { args: localArgs } : undefined);
      const offer = turn ? preview.panelTurn : local ? preview.localOpening : preview.generatedOpening;
      if (!offer?.proposalId || offer.text !== receipt.text || !Array.isArray(offer.changes) ||
          turn && !['stage', 'commit'].includes(offer.phase) ||
          !scopeKeys.every(key => preview.memoryScope?.[key] === scope[key]) || preview.revision !== expectedRevision) throw stale();
      proposalId = offer.proposalId;
      assertCurrent();
      if (review.signal.aborted) throw stale();
      const confirmation = await confirm({ ...offer, ...(local && { localOpening: true }), cardTitle, signal: review.signal });
      if (turn && confirmation === null && !review.signal.aborted) {
        assertCurrent();
        turn.onDeclined?.(offer.phase);
      }
      if (typeof confirmation !== 'string' || !confirmation) throw denied();
      if (turn) await turn.checkPanelTurn();
      assertCurrent();
      if (review.signal.aborted) throw stale();
      const source = current;
      submitted = true;
      const saved = await send('adopt', { proposalId, confirmation });
      if (turn && offer.phase === 'stage') {
        assertCurrent();
        if (review.signal.aborted || saved.stagedPanelTurn !== proposalId || saved.revision !== expectedRevision ||
            !scopeKeys.every(key => saved.memoryScope?.[key] === scope[key])) throw stale();
        return proposalId;
      }
      const savedId = turn ? saved.adoptedPanelTurn : local ? saved.adoptedLocalOpening : saved.adoptedGeneratedOpening;
      if (savedId !== proposalId || saved.stShellState?.snapshot?.revision !== Number(expectedRevision) + 1 ||
          !scopeKeys.every(key => saved.memoryScope?.[key] === scope[key]))
        throw Object.assign(new Error('请回原存档核对本次保存结果。'), { code: 'ST_COMMIT_UNCONFIRMED', unknown: true });
      if (local && !frameSignal.aborted) return finishLocalOpening(source, saved, proposalId);
      acceptAction(saved, source);
    } finally {
      frameSignal.removeEventListener('abort', cancel);
      if (openingReview === review) openingReview = undefined;
      if (proposalId && !submitted && !review.signal.aborted) {
        try { await send('discard', { proposalId }); } catch (error) { onDiagnostic(error); }
      }
    }
  }
  const messageIndex = (domains, id) => {
    const messages = domains?.messages ?? [];
    const raw = id === 'latest' || id === undefined ? messages.length - 1 : Number(id);
    const index = raw < 0 ? messages.length + raw : raw;
    if (!Number.isSafeInteger(index) || !messages[index])
      throw Object.assign(new Error('当前会话没有该楼层'), { code: 'ST_API_MESSAGE_ID' });
    return index;
  };
  const session = Object.freeze({
    clearPanelCaches: () => clearPanelCaches(session),
    get scope() { return current?.scope ?? {}; },
    get cardIdentity() { return current?.cardIdentity; },
    get atDisplayOnly() { return current?.scope.runtimeId === 'agent-tavern' && current.displayOnly === true; },
    get openingProgram() { return openingProgram; },
    get openingSwipe() { return openingSwipe; },
    get footerGrantGeneration() { return footerGrantGeneration; },
    async readFooterDocument(issued) {
      if (typeof dispatchCard !== 'function' || !current || session.atDisplayOnly || current.scope.runtimeId !== 'sillytavern' ||
          current.compiled?.cardUi?.iframe !== true || current.compiled?.authorScripts?.enabled !== true) {
        throw Object.assign(new Error('当前底栏未获准装配'), { code: 'CUSTOM_UI_CAPABILITY_DENIED' });
      }
      const currentTemplate = current.compiled?.sessionTemplate;
      if (!currentTemplate || !issued || currentTemplate.id !== issued.id || currentTemplate.placement !== 'bottom' ||
          !Number.isSafeInteger(currentTemplate.characterBinding?.slot) || currentTemplate.characterBinding.slot < 0 ||
          !Object.hasOwn(currentTemplate, 'boundDocument')) {
        throw Object.assign(new Error('底栏或绑定书已变化，请重新打开'), { code: 'ST_STAGE_APP_STALE' });
      }
      if (!currentTemplate.boundDocument || !hasText(currentTemplate.boundDocument.ticket) ||
          issued.boundDocument?.ticket !== currentTemplate.boundDocument.ticket) {
        if (currentTemplate.boundDocument?.ticket === null) {
          throw Object.assign(new Error('当前底栏未获准装配'), { code: 'CUSTOM_UI_CAPABILITY_DENIED' });
        }
        throw Object.assign(new Error('底栏或绑定书已变化，请重新打开'), { code: 'ST_STAGE_APP_STALE' });
      }
      const scope = structuredClone(current.scope);
      const cardRevision = current.cardIdentity?.cardRevision;
      if (!scopeKeys.every(key => hasText(scope[key])) || !hasText(cardRevision)) {
        throw Object.assign(new Error('当前存档范围无效'), { code: 'ST_API_SCOPE' });
      }
      const expectedRevision = String(current.snapshot.revision);
      const templateId = currentTemplate.id;
      const slot = currentTemplate.characterBinding.slot;
      const ticket = currentTemplate.boundDocument.ticket;
      const fields = Array.isArray(currentTemplate.characterBinding.fields) ? [...currentTemplate.characterBinding.fields] : [];
      const startGen = footerGrantGeneration;
      const reply = await dispatchCard({
        runtimeId: scope.runtimeId,
        workId: scope.workId,
        sessionId: scope.sessionId,
        method: 'readFooterDocument',
        args: [{ scope, cardRevision, expectedRevision, templateId, slot, ticket }],
      });
      if (!current || !scopeKeys.every(key => current.scope?.[key] === scope[key]) ||
          current.cardIdentity?.cardRevision !== cardRevision || footerGrantGeneration !== startGen ||
          current.compiled?.cardUi?.iframe !== true || current.compiled?.authorScripts?.enabled !== true ||
          current.compiled?.sessionTemplate?.id !== templateId ||
          current.compiled?.sessionTemplate?.characterBinding?.slot !== slot ||
          current.compiled?.sessionTemplate?.boundDocument?.ticket !== ticket) {
        throw Object.assign(new Error('底栏或绑定书已变化，请重新打开'), { code: 'ST_STAGE_APP_STALE' });
      }
      if (String(current.snapshot.revision) !== expectedRevision) {
        throw Object.assign(new Error('底栏所属快照已变化，请重新读取'), { code: 'PLAY_ACTION_STALE' });
      }
      const doc = reply?.value;
      if (!doc || doc.ticket !== ticket || doc.expectedRevision !== expectedRevision ||
          doc.templateId !== templateId || doc.slot !== slot) {
        throw Object.assign(new Error('底栏页面回执与当前档不一致'), { code: 'ST_STAGE_APP_STALE' });
      }
      if (!hasText(doc.html) || !validBoundPaths(doc.paths, current.snapshot.state, fields)) {
        throw Object.assign(new Error('本档无法读取同版底栏页面或指定的展示值'), { code: 'ST_FOOTER_DOCUMENT_UNAVAILABLE' });
      }
      return { html: doc.html, paths: [...doc.paths] };
    },
    ownsPanel(messageId, panel, index = 0, purpose) {
      const issued = issuedPanel(current, messageId, index);
      if (!issued) return false;
      if (purpose === 'fixed-history') return historyPublished && current.scope.runtimeId === 'sillytavern' &&
        current.compiled?.cardUi?.iframe === true && current.compiled?.authorScripts?.enabled === true &&
        Boolean(issued.fixedHistory) && issued.html === panel.html && !issued.grouped && !issued.stateTemplate &&
        JSON.stringify(issued.fixedHistory) === JSON.stringify(panel.fixedHistory) &&
        ownsMessagePanel(current, { messageId, panelIndex: index, sourceEntryId: panel.sourceEntryId, cardRevision: current.cardIdentity.cardRevision });
      if (purpose === 'fixed-draft') return current.scope.runtimeId === 'sillytavern' &&
        current.snapshot.messages.at(-1)?.id === messageId && !current.snapshot.messages.at(-1).is_hidden &&
        current.compiled?.cardUi?.iframe === true && current.compiled?.authorScripts?.enabled === true &&
        typeof dispatchAction === 'function' && Boolean(issued.fixedDraft) && issued.html === panel.html &&
        JSON.stringify(issued.fixedDraft) === JSON.stringify(panel.fixedDraft) &&
        ownsMessagePanel(current, { messageId, panelIndex: index, sourceEntryId: panel.sourceEntryId, cardRevision: current.cardIdentity.cardRevision });
      if (purpose === 'opening-swipe' || purpose === 'local-opening') return Boolean(issued.sourceEntryId) &&
        (purpose === 'opening-swipe' ? Boolean(openingSwipe) : current.scope.runtimeId === 'sillytavern' &&
          typeof confirmGeneratedOpening === 'function' && current.snapshot.messages.length === 1 &&
          !issued.resources?.some(item => item.kind === 'remote-document')) &&
        typeof dispatchAction === 'function' && messageId === 'opening' && !issued.grouped && !issued.workshopOpening &&
        !issued.stageAppId && !issued.stateTemplate && issued.sourceEntryId === panel.sourceEntryId && issued.html === panel.html;
      if (purpose === 'literal-document') {
        const row = current.display.find(item => item.id === messageId);
        return !issued.grouped && !issued.workshopOpening && !issued.stageAppId && !issued.stateTemplate &&
          !current.snapshot.messages.find(item => item.id === messageId).is_hidden &&
          frameRules.has(issued.sourceEntryId) && issued.sourceEntryId === panel.sourceEntryId &&
          row.appliedRuleIds?.filter(id => id === issued.sourceEntryId).length === 1 &&
          frameRules.get(issued.sourceEntryId) === issued.html && issued.html === panel.html;
      }
      if (purpose === 'stage-frame') return issued.stageAppId === panel.stageAppId && issued.html === panel.html &&
        (issued.sourceEntryId ?? null) === (panel.sourceEntryId ?? null);
      if (purpose === 'panel-send') return typeof dispatchAction === 'function' && issued.html === panel.html &&
        ownsMessagePanel(current, { messageId, panelIndex: index, sourceEntryId: panel.sourceEntryId, cardRevision: current.cardIdentity.cardRevision });
      if (purpose === 'opening-program') return Boolean(openingProgram) && messageId === 'opening' && index === 0 &&
        issued.html === panel.html && issued.sourceEntryId === panel.sourceEntryId;
      if (purpose === 'message-create') return typeof dispatchAction === 'function' &&
        !issued.grouped && !issued.workshopOpening && !issued.stageAppId && issued.html === panel.html &&
        issued.sourceEntryId === panel.sourceEntryId && (session.atDisplayOnly ? Boolean(issued.sourceEntryId)
          : current.scope.runtimeId === 'sillytavern' && current.command === true);
      if (purpose === 'variable-write') return session.atDisplayOnly && issued.html === panel.html && issued.stageAppId === panel.stageAppId &&
        (issued.sourceEntryId ?? null) === (panel.sourceEntryId ?? null);
      const bound = purpose === 'resource' ? Boolean(issued?.resources?.length) && JSON.stringify(issued.resources) === JSON.stringify(panel.resources)
        : panel.grouped === true && issued?.grouped === true || panel.workshopOpening === true &&
        issued?.workshopOpening === true && messageId === 'opening' && typeof openingLiteral === 'string';
      return bound && issued.sourceEntryId === panel.sourceEntryId && issued.html === panel.html;
    },
    get openingLiteral() { return openingLiteral; },
    get compiled() { return current?.compiled; },
    async readWorldbook(name) {
      const source = current;
      if (!dispatchCard || !source?.compiled.book?.name || name !== source.compiled.book.name)
        throw Object.assign(new Error('当前会话未提供此世界书'), { code: 'ST_API_SCOPE' });
      const { runtimeId, workId, sessionId } = source.scope;
      const reply = await dispatchCard({ runtimeId, workId, sessionId, method: 'getWorldbook', args: [name], valueOnly: true });
      if (!scopeKeys.every(key => current.scope[key] === source.scope[key]) || current.cardIdentity?.cardRevision !== source.cardIdentity?.cardRevision ||
        current.compiled.book?.name !== name || !Array.isArray(reply?.value))
        throw Object.assign(new Error('世界书回执与当前会话不一致'), { code: 'ST_API_SCOPE' });
      return reply.value;
    },
    bindPanelBook(panel, panelIndex, { container, attached, verify }) {
      if (!confirmPanelBook || !current?.compiled.book?.name || current.snapshot.revision < 1 ||
          !session.ownsPanel('opening', panel, panelIndex, 'local-opening')) return;
      const { scope, cardIdentity, snapshot, compiled } = current;
      const { runtimeId, workId, sessionId, branchId } = scope;
      const expectedRevision = String(snapshot.revision), name = compiled.book.name;
      const source = { panelIndex, sourceEntryId: panel.sourceEntryId, cardRevision: cardIdentity.cardRevision };
      publication ??= new AbortController();
      const { signal } = publication;
      const reader = new AbortController();
      const close = () => reader.abort();
      const isCurrent = () => !signal.aborted && !reader.signal.aborted && attached() && current.snapshot.revision === snapshot.revision &&
        scopeKeys.every(key => current.scope[key] === scope[key]) && name === current.compiled.book?.name &&
        cardIdentity.cardRevision === current.cardIdentity?.cardRevision && session.ownsPanel('opening', panel, panelIndex, 'local-opening');
      const send = (verb, extra) => dispatchAction({ runtimeId, workId, sessionId, branchId, requestId: globalThis.crypto.randomUUID(),
        actionId: 'st-' + verb + '-panel-book', payload: { expectedRevision, ...extra } });
      const stale = () => Object.assign(new Error('请重新打开本档，读取当前资料后再核对。'), { code: 'PLAY_ACTION_STALE' });
      let visible, reviewing = false;
      return {
        close,
        read(rows) {
          // Initial page scripts can finish reading before the ready event.
          if (signal.aborted || reader.signal.aborted || reviewing) return;
          visible = new Map();
          for (const row of rows) {
            if (row.enabled === false && typeof row.name === 'string' && typeof row.content === 'string')
              visible.set(row.uid, { name: row.name, content: row.content });
          }
        },
        async request(args, revision) {
          if (!isCurrent() || reviewing || !visible || revision !== snapshot.revision || !Array.isArray(args) ||
              args.length !== 2 || args[0] !== name || !Array.isArray(args[1]) ||
              !args[1].every(entry => visible.has(entry?.uid))) throw stale();
          reviewing = true;
          let proposalId, submitted = false;
          try {
            await verify();
            if (!isCurrent()) throw stale();
            const preview = await send('preview', { source, name, entries: args[1] });
            const offer = preview.panelBook;
            if (!isCurrent() || preview.revision !== expectedRevision || !scopeKeys.every(key => scope[key] === preview.memoryScope?.[key]) ||
                !Array.isArray(offer?.changes)) throw stale();
            if (!offer.changes.length) return;
            proposalId = offer.proposalId;
            if (!proposalId || !offer.changes.every(item => visible.get(item.uid)?.name === item.name &&
                visible.get(item.uid)?.content === item.before)) throw stale();
            signal.addEventListener('abort', close, { once: true });
            const confirmation = await confirmPanelBook({ ...offer, container, cardTitle: panel.cardTitle,
              bookName: name, signal: reader.signal, isCurrent });
            if (!isCurrent()) throw stale();
            if (!confirmation) throw Object.assign(new Error('未确认保存本次资料笔记。'), { code: 'ST_CAPABILITY_DENIED' });
            await verify();
            if (!isCurrent()) throw stale();
            const from = current;
            submitted = true;
            const saved = await send('adopt', { proposalId, confirmation }).catch(cause => {
              if (uncertainOperationError(cause) || cause.code === 'PLAY_ARCHIVE_RETIRED' || cause.saveState === 'unknown')
                throw Object.assign(new Error('请回原存档核对本次笔记。'), { code: 'ST_COMMIT_UNCONFIRMED', unknown: true, cause });
              throw cause;
            });
            if (saved?.adoptedPanelBook !== proposalId || saved.stShellState?.snapshot?.revision !== snapshot.revision + 1 ||
                saved.revision !== String(snapshot.revision + 1) ||
                !scopeKeys.every(key => saved.memoryScope?.[key] === scope[key]))
              throw Object.assign(new Error('请回原存档核对本次笔记。'), { code: 'ST_COMMIT_UNCONFIRMED', unknown: true });
            acceptAction(saved, from);
            return saved.revision;
          } finally {
            reviewing = false;
            if (proposalId) {
              // A new note needs a fresh read, never another pass through the same timer.
              signal.removeEventListener('abort', close);
              close();
              if (!submitted) {
                try { await send('discard', { proposalId }); } catch (error) { onDiagnostic(error); }
              }
            }
          }
        },
      };
    },
    get authorState() { return current?.authorState; },
    get cardBridge() { return current?.cardBridge; },
    get supportsStateEdit() { return current?.stateEdit === true && typeof dispatchAction === 'function'; },
    readSnapshot: () => structuredClone(current.snapshot),
    // A local page is a reader of this particular publication. Its approval
    // must not survive a change followed by switching back to identical text.
    bindHistory(messageId, panel, panelIndex) {
      if (!session.ownsPanel(messageId, panel, panelIndex, 'fixed-history')) return;
      publication ??= new AbortController();
      const { signal } = publication;
      return { signal, read() {
        if (signal.aborted || !session.ownsPanel(messageId, panel, panelIndex, 'fixed-history')) return;
        const messages = current.snapshot.messages, end = messages.findIndex(row => row.id === messageId);
        if (end < 0 || messages.findLastIndex(row => row.id === messageId) !== end) return;
        const readable = messages.slice(0, end + 1).map(row => {
          if (row.is_hidden || !['user', 'assistant'].includes(row.role) || typeof row.content !== 'string') return null;
          return { id: row.id, role: row.role, content: row.role === 'assistant' ? panelHistorySource(row.content) : row.content };
        });
        return projectAuthorAppHistory(readable, { messageId, panelIndex });
      } };
    },
    readPublicSnapshot: () => ({ revision: current.snapshot.revision, state: structuredClone(current.snapshot.state) }),
    subscribeState(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    subscribeDisplay(listener) { displayListeners.add(listener); return () => displayListeners.delete(listener); },
    displayMessage(message) {
      const row = current.display.find(row => row.id === message.id);
      if (!row) throw Object.assign(new Error('正文不属于当前 ST 会话'), { code: 'ST_SESSION_MESSAGE' });
      const view = structuredClone(row);
      if (commentOnlyOpening(row, current)) {
        view.html = '<p role="status" data-st-opening-placeholder>这个开场只有注释，没有可显示的正文。请尝试其他开场，或查看作者的启动说明。</p>';
      }
      return view;
    },
    readCardVariables(options = {}) {
      const domains = current?.snapshot?.variableDomains;
      if (!domains) throw Object.assign(new Error('当前宿主未公开卡片变量'), { code: 'ST_API_VARIABLES' });
      if (options.type === 'chat' || options.type === 'character') return structuredClone(domains[options.type] ?? {});
      if (options.type === 'script') return structuredClone(domains.script?.[options.script_id] ?? {});
      if (options.type === 'message') return structuredClone((domains.messages ?? [])[messageIndex(domains, options.message_id)]);
      throw Object.assign(new Error('不开放的变量作用域：' + options.type), { code: 'ST_COMMAND_SCOPE' });
    },
    ...(typeof dispatchAction !== 'function' ? {} : {
    async selectOpening(panel, index, swipeId, expectedRevision) {
      const source = current, picker = openingSwipe;
      if (selectingOpening || !session.ownsPanel('opening', panel, index, 'opening-swipe') ||
          source.snapshot.revision !== expectedRevision)
        throw Object.assign(new Error('开场已变化，请重新打开面板'), { code: 'PLAY_ACTION_STALE' });
      if (!Number.isSafeInteger(swipeId) || swipeId < 0 || swipeId >= picker.swipeCount)
        throw Object.assign(new Error('没有这个开场'), { code: 'ST_SWIPE_INPUT' });
      if (swipeId === picker.swipeId) return;
      const { runtimeId, workId, sessionId, branchId } = source.scope;
      selectingOpening = true;
      try {
        const value = await dispatchAction({ runtimeId, workId, sessionId, branchId, requestId: globalThis.crypto.randomUUID(),
          actionId: 'message:swipe', payload: { messageId: 'opening', swipeId, expectedRevision } });
        if (!scopeKeys.every(key => value?.memoryScope?.[key] === source.scope[key] && value.stShellState?.scope?.[key] === source.scope[key]) ||
            value.messages?.length !== 1 || value.messages[0].messageId !== 'opening' || value.messages[0].swipeId !== swipeId ||
            value.messages[0].swipeCount !== picker.swipeCount || !(value.stShellState.snapshot?.revision > expectedRevision))
          throw Object.assign(new Error('未确认切换后的开场，请在原存档核对'), { code: 'ST_COMMIT_UNCONFIRMED', unknown: true });
        acceptAction(value, source);
      } finally { selectingOpening = false; }
    },
    async sendPanelMessage(command, expectedRevision, panelSource) {
      const source = current;
      if (!session.atDisplayOnly || !ownsMessagePanel(source, panelSource) || expectedRevision !== source.snapshot.revision)
        throw Object.assign(new Error('原面板或存档已变化，请重新打开本档'), { code: 'AT_PANEL_SOURCE' });
      // The frozen source object belongs to one mounted frame. A second frame
      // with identical attributes cannot continue the first frame's submission.
      const followUp = command === '/trigger' && panelAppend?.panelSource === panelSource &&
        panelAppend.revision === expectedRevision ? panelAppend : undefined;
      const send = literalPanelSend(command);
      if (!send && !followUp) throw Object.assign(new Error('当前面板仅支持单条玩家输入及其发送'), { code: 'ST_COMMAND_UNSUPPORTED' });
      const appends = !followUp, generates = followUp ? true : send.trigger;
      const requestId = followUp?.triggerRequestId ?? globalThis.crypto.randomUUID();
      panelAppend = undefined;
      const { panelIndex, sourceEntryId } = panelSource;
      const { runtimeId, workId, sessionId, branchId } = source.scope;
      const value = await dispatchAction({ runtimeId, workId, sessionId, branchId, requestId,
        actionId: 'original-ui:command', payload: { expectedRevision, templateId: `message-panel-${panelIndex}:${sourceEntryId}`, command, panelSource,
          ...(followUp && { afterRequestId: followUp.requestId }) } });
      const receipt = value?.commandReceipt;
      if (current !== source || value?.stShellState?.displayOnly !== true ||
          !scopeKeys.every(key => value.memoryScope?.[key] === source.scope[key] && value.stShellState.scope?.[key] === source.scope[key]) ||
          !['messageId', 'panelIndex', 'sourceEntryId', 'cardRevision'].every(k => receipt?.panelSource?.[k] === panelSource[k]) ||
          receipt?.appended !== appends || receipt.generated !== generates || typeof receipt.pipe !== 'string' ||
          followUp && receipt.afterRequestId !== followUp.requestId ||
          !(value.stShellState?.snapshot?.revision > expectedRevision))
        throw Object.assign(new Error('未收到本次面板行动的确认，请在原存档核对'), { code: 'ST_COMMIT_UNCONFIRMED', unknown: true });
      acceptAction(value, source);
      if (receipt.appended && !receipt.generated && typeof receipt.triggerRequestId === 'string' && receipt.triggerRequestId)
        panelAppend = { requestId, triggerRequestId: receipt.triggerRequestId, panelSource, revision: value.stShellState.snapshot.revision };
      return receipt.pipe;
    },
    async reviewFooterState({ item, mountId, templateId, slot, container, attached, verify, frameSignal, onPreviewAccepted }) {
      if (!dispatchAction || !confirmFooterState || !current?.cardIdentity || session.atDisplayOnly)
        throw Object.assign(new Error('本页不支持保存底栏调整。'), { code: 'ST_CAPABILITY_DENIED' });
      const { scope, snapshot, cardIdentity, compiled } = current;
      const { runtimeId, workId, sessionId, branchId } = scope;
      const { field, before, value } = item;
      const expectedRevision = String(snapshot.revision), { cardRevision } = cardIdentity;
      const template = compiled.sessionTemplate;
      publication ??= new AbortController();
      const signal = AbortSignal.any([frameSignal, publication.signal]);
      const stale = () => Object.assign(new Error('底栏已变化，请先重读本档。'), { code: 'PLAY_ACTION_STALE' });
      const isCurrent = () => !signal.aborted && attached() && scopeKeys.every(k => current.scope[k] === scope[k]) &&
        current.cardIdentity?.cardRevision === cardRevision && current.snapshot.revision === item.expectedRevision &&
        current.compiled.sessionTemplate?.id === templateId && current.compiled.sessionTemplate.characterBinding?.slot === slot;
      if (!isCurrent() || !template.characterBinding.fields.includes(field)) throw stale();
      const send = (verb, extra) => dispatchAction({ runtimeId, workId, sessionId, branchId,
        requestId: globalThis.crypto.randomUUID(), actionId: 'st-' + verb + '-footer-state',
        payload: { expectedRevision, mountId, ...extra } });
      const same = result => scopeKeys.every(k => result?.memoryScope?.[k] === scope[k]) &&
        result.stShellState?.cardIdentity?.cardRevision === cardRevision;
      let proposalId, submitted = false;
      try {
        if (!await verify() || !isCurrent()) throw stale();
        const preview = await send('preview', { cardRevision, templateId, slot, field, before, value });
        const offer = preview?.footerState;
        if (!same(preview) || preview.revision !== expectedRevision || !Array.isArray(offer?.changes) ||
            !Array.isArray(offer.omitted)) throw stale();
        proposalId = offer.proposalId;
        if (!isCurrent()) throw stale();
        if (!offer.changes.length) {
          onPreviewAccepted?.({ status: 'unchanged', revision: expectedRevision, proposalId });
          return { status: 'unchanged', revision: expectedRevision, omitted: offer.omitted };
        }
        if (!proposalId) throw stale();
        onPreviewAccepted?.({ status: 'proposed', revision: expectedRevision, proposalId });
        const confirmation = await confirmFooterState({ ...offer, container, signal, isCurrent,
          cardTitle: compiled.card.data.name, templateTitle: template.title });
        if (!isCurrent()) throw stale();
        if (!confirmation) return { status: 'declined', revision: expectedRevision, omitted: offer.omitted };
        if (!await verify() || !isCurrent()) throw stale();
        const source = current;
        submitted = true;
        const saved = await send('adopt', { proposalId, confirmation });
        const revision = snapshot.revision + 1;
        if (!same(saved) || saved.adoptedFooterState !== proposalId || saved.revision !== String(revision) ||
            saved.stShellState.snapshot?.revision !== revision || !offer.changes.every(({ path, after }) =>
              path.slice(1).reduce((v, k) => v?.[k], saved.stShellState.snapshot.state) === after))
          throw Object.assign(new Error('请重开本档核对底栏调整。'), { code: 'ST_COMMIT_UNCONFIRMED' });
        acceptAction(saved, source);
        return { status: 'saved', revision: saved.revision, omitted: offer.omitted };
      } catch (error) {
        if (submitted && (uncertainOperationError(error) || error.code === 'ST_COMMIT_UNCONFIRMED' ||
            error.code === 'PLAY_ARCHIVE_RETIRED' || ['unknown', 'saved'].includes(error.saveState)))
          throw Object.assign(new Error('请重开本档核对底栏，勿重复保存。'), { code: 'ST_COMMIT_UNCONFIRMED', unknown: true, cause: error });
        throw error;
      } finally {
        if (proposalId && !submitted) {
          try { await send('discard', { proposalId }); } catch (error) { onDiagnostic(error); }
        }
      }
    },
    async inventoryAction(actionId, payload, expectedRevision) {
      const source = current, { workId, runtimeId, sessionId } = source.scope;
      const requestId = globalThis.crypto.randomUUID(), preview = actionId === 'original-ui:preview-inventory';
      if (expectedRevision !== source.snapshot.revision || preview && payload.templateId !== source.compiled.sessionTemplate?.id)
        throw Object.assign(new Error('底栏已变化，请重新核对'), { code: 'PLAY_ACTION_STALE' });
      const result = await dispatchAction({ workId, runtimeId, sessionId, requestId, actionId,
        payload: { ...payload, expectedRevision, ...(preview && { messageId: source.snapshot.messages.at(-1).id }) } });
      const apply = actionId === 'original-ui:apply-inventory';
      if (current !== source || apply && result.inventoryApplied !== requestId ||
          actionId === 'original-ui:cancel-inventory' && result.inventoryCancelled !== payload.proposalId ||
          result.stShellState.snapshot.revision !== expectedRevision + Number(apply) ||
          !scopeKeys.every(key => result.memoryScope?.[key] === source.scope[key]))
        throw Object.assign(new Error('未取得换装回执，请重开存档核对'), { code: 'ST_COMMIT_UNCONFIRMED' });
      if (apply) acceptAction(result, source);
      return result.inventoryProposal;
    },
    reviewGeneratedOpening(receipt, cardTitle, frameSignal, localArgs) {
      return reviewWrite({ receipt, cardTitle, frameSignal, localArgs });
    },
    reviewPanelTurn({ receipt, cardTitle, frameSignal, args, stageId, checkPanelTurn, onDeclined }) {
      return reviewWrite({ receipt, cardTitle, frameSignal, turn: { args, stageId, checkPanelTurn, onDeclined } });
    },
    async reviewOpening(panel, draft, confirm) {
      if (!current?.openingReview || !session.ownsPanel('opening', panel)) return;
      const source = current, { workId, runtimeId, sessionId } = source.scope;
      const expectedRevision = source.snapshot.revision;
      const send = async (actionId, payload) => {
        const result = await dispatchAction({ runtimeId, workId, sessionId, actionId, requestId: globalThis.crypto.randomUUID(),
          payload: { ...payload, expectedRevision } });
        if (current !== source || !scopeKeys.every(key => source.scope[key] === result.memoryScope?.[key]) ||
            result.stShellState?.cardIdentity?.cardRevision !== source.cardIdentity.cardRevision)
          throw Object.assign(new Error('已切换存档或作品版本，请在原档核对建档结果'), { code: 'ST_ACTION_SCOPE_CHANGED' });
        return result;
      };
      const result = await send('st-preview-opening', { draft, sourceEntryId: panel.sourceEntryId,
        displayRevision: source.compiled.definition.displayRevision, cardRevision: source.cardIdentity.cardRevision });
      const offer = result.openingProposal;
      if (!offer || !await confirm(offer)) return;
      if (current !== source) throw Object.assign(new Error('开局已变化，请重新核对'), { code: 'PLAY_ACTION_STALE' });
      const saved = await send('st-adopt-opening', { proposalId: offer.id });
      if (saved.adoptedOpening !== offer.id || saved.stShellState.snapshot.revision !== expectedRevision + 1)
        throw Object.assign(new Error('开局写入未确认，请重新打开当前存档核对'), { code: 'ST_COMMIT_UNCONFIRMED' });
      acceptAction(saved, source);
    },
    async writeCardVariables(value, options = {}, mode = 'replace', panelSource, openingSource, expectedRevisionOverride) {
      const domain = options.type;
      const at = session.atDisplayOnly;
      if (at) {
        if (!['chat', 'message'].includes(domain) || Object.keys(options).some(key => key !== 'type' && !(domain === 'message' && key === 'message_id')))
          throw Object.assign(new Error('AT 原卡面板只可写当前聊天或消息变量'), { code: 'ST_COMMAND_SCOPE' });
        const issued = panelSource && issuedPanel(current, panelSource.messageId, panelSource.panelIndex);
        if (!issued || !panelSource.cardRevision || panelSource.cardRevision !== current.cardIdentity?.cardRevision ||
            panelSource.sourceEntryId !== (issued.sourceEntryId ?? null) || !current.scope.branchId)
          throw Object.assign(new Error('当前楼层未签发此面板或版本已变化'), { code: 'AT_PANEL_SOURCE' });
        if (current.compiled?.authorScripts?.enabled !== true || current.compiled?.cardUi?.iframe !== true)
          throw Object.assign(new Error('卡内面板未获当前作品授权'), { code: 'CUSTOM_UI_CAPABILITY_DENIED' });
      }
      // A card session never reaches cross-card global variables.
      if (domain === 'global' || domain === 'globals' || Object.hasOwn(options, 'global'))
        throw Object.assign(new Error('不开放跨卡 global 变量；斜杠变量只作用于当前作品的当前会话'), { code: 'ST_COMMAND_SCOPE' });
      if (!['chat', 'character', 'message', 'script'].includes(domain))
        throw Object.assign(new Error('不开放的变量作用域：' + domain), { code: 'ST_COMMAND_SCOPE' });
      if (!['replace', 'merge'].includes(mode)) throw Object.assign(new Error('变量写入方式无效'), { code: 'ST_COMMAND_INPUT' });
      if (domain === 'script' && (typeof options.script_id !== 'string' || !options.script_id))
        throw Object.assign(new Error('脚本变量写入须给出 script_id'), { code: 'ST_COMMAND_INPUT' });
      if (expectedRevisionOverride !== undefined && expectedRevisionOverride !== current.snapshot.revision)
        throw Object.assign(new Error('面板读取变量后会话已变化，请刷新后重试'), { code: 'PLAY_ACTION_STALE' });
      const source = current, scope = structuredClone(current.scope);
      const expectedRevision = expectedRevisionOverride !== undefined ? expectedRevisionOverride : current.snapshot.revision;
      const messageId = domain === 'message' ? messageIndex(current.snapshot.variableDomains, options.message_id) : undefined;
      const requestId = globalThis.crypto.randomUUID();
      const written = await dispatchAction({ runtimeId: scope.runtimeId, workId: scope.workId, sessionId: scope.sessionId,
        ...((at || openingSource) && { branchId: scope.branchId }),
        actionId: 'st-card-variable-write', requestId,
        payload: { domain, ...(domain === 'message' ? { messageId } : {}), ...(domain === 'script' ? { scriptId: options.script_id } : {}),
          ...(at && { panelSource: { ...panelSource } }),
          ...(openingSource && { openingSource }),
          value: structuredClone(value), mode, expectedRevision } });
      if (!scopeKeys.every(key => current?.scope?.[key] === scope[key] && written?.memoryScope?.[key] === scope[key]))
        throw Object.assign(new Error('变量写入回执不属于当前会话，请在原会话核对'), { code: 'ST_ACTION_SCOPE_CHANGED', unknown: true });
      const receipt = written.variableReceipt;
      if (receipt?.status !== 'applied' || receipt.domain !== domain || !Number.isSafeInteger(receipt.revision) ||
        receipt.revision <= expectedRevision || receipt.revision !== written.stShellState?.snapshot?.revision)
        throw Object.assign(new Error('宿主未确认变量写入'), { code: 'ST_COMMIT_UNCONFIRMED', unknown: true });
      const chatWriteNotification = !at && !openingSource && domain === 'chat'
        && receipt.revision === expectedRevision + 1 && !written.stShellState?.received
        ? Object.freeze({ kind: 'chat-variable-write', fromRevision: expectedRevision, toRevision: receipt.revision, domain: 'chat' })
        : null;
      let historicalMessageWriteNotification = null;
      if (!at && !openingSource && domain === 'message'
        && source.scope?.runtimeId === 'sillytavern'
        && receipt.revision === expectedRevision + 1 && !written.stShellState?.received) {
        const beforeMessages = source.snapshot?.messages;
        const afterMessages = written.stShellState?.snapshot?.messages;
        if (Array.isArray(beforeMessages) && Array.isArray(afterMessages)
          && beforeMessages.length === afterMessages.length
          && Number.isSafeInteger(messageId) && messageId >= 0 && messageId < beforeMessages.length - 1) {
          const beforeRow = beforeMessages[messageId];
          const afterRow = afterMessages[messageId];
          const lastIdx = beforeMessages.length - 1;
          const lastBefore = beforeMessages[lastIdx];
          const lastAfter = afterMessages[lastIdx];
          const swipeId = beforeRow?.swipe_id ?? 0;
          if (beforeRow && afterRow && lastBefore && lastAfter
            && beforeRow.role === 'assistant' && afterRow.role === 'assistant'
            && beforeRow.is_hidden !== true && afterRow.is_hidden !== true
            && typeof beforeRow.id === 'string' && beforeRow.id.length > 0 && beforeRow.id !== 'opening'
            && beforeRow.id === afterRow.id && beforeRow.content === afterRow.content
            && Number.isSafeInteger(swipeId) && swipeId >= 0 && swipeId === (afterRow.swipe_id ?? 0)
            && lastBefore.id === lastAfter.id && lastBefore.content === lastAfter.content
            && (lastBefore.swipe_id ?? 0) === (lastAfter.swipe_id ?? 0)) {
            historicalMessageWriteNotification = Object.freeze({
              kind: 'historical-message-variable-write',
              domain: 'message',
              messageIndex: messageId,
              messageId: beforeRow.id,
              swipeId,
              fromRevision: expectedRevision,
              toRevision: receipt.revision
            });
          }
        }
      }
      const writeNotification = chatWriteNotification ?? historicalMessageWriteNotification;
      acceptAction(written, source, writeNotification);
      const domains = written.stShellState.snapshot.variableDomains;
      if (openingSource) {
        if (receipt.setupId !== requestId || receipt.revision !== expectedRevision + 1)
          throw Object.assign(new Error('聊天档已写入，未确认本次建档来源。'), { code: 'ST_OPENING_STALE' });
        return { value: structuredClone(domains.chat), receipt: { ...openingSource, scope, messageId: 'opening',
          setupId: requestId, expectedRevision: String(receipt.revision) } };
      }
      return domain === 'message' ? structuredClone(domains.messages[messageId])
        : domain === 'script' ? structuredClone(domains.script?.[options.script_id] ?? {})
        : structuredClone(domains[domain] ?? {});
    },
    async submitAuthorStateDiff(input) {
      if (!current?.authorState) throw Object.assign(new Error('作品未声明作者状态映射'), {code:'ST_ACTION_UNSUPPORTED'});
      const source=current, scope=structuredClone(current.scope);
      const value=await dispatchAction({runtimeId:scope.runtimeId,workId:scope.workId,sessionId:scope.sessionId,
        actionId:'st-author-state-diff',requestId:globalThis.crypto.randomUUID(),payload:structuredClone(input)});
      if (!scopeKeys.every(key=>current?.scope?.[key] === scope[key] && value?.memoryScope?.[key] === scope[key]))
        throw Object.assign(new Error('作者提交回执不属于当前会话'),{code:'ST_ACTION_SCOPE_CHANGED',unknown:true});
      const receipt=value.authorStateReceipt;
      if (!['applied','unchanged'].includes(receipt?.status) || receipt.revision !== value.stShellState?.snapshot?.revision ||
        receipt.status === 'applied' && receipt.revision <= input.expectedRevision)
        throw Object.assign(new Error('宿主未确认作者状态提交'),{code:'ST_COMMIT_UNCONFIRMED',unknown:true});
      acceptAction(value, source); return structuredClone(receipt);
    }, async command(command, { expectedRevision: issuedRevision } = {}) {
      if (session.atDisplayOnly) throw Object.assign(new Error('AT 原卡面板不支持执行 ST 命令'), { code: 'ST_COMMAND_UNSUPPORTED' });
      if (!current?.command) throw Object.assign(new Error('当前宿主未接入斜杠命令'), { code: 'ST_COMMAND_UNSUPPORTED' });
      const source = current, scope = structuredClone(current.scope), expectedRevision = current.snapshot.revision;
      if (issuedRevision !== undefined && issuedRevision !== expectedRevision)
        throw Object.assign(new Error('命令的会话版本已变化，请重新读取'), { code: 'ST_COMMAND_STALE' });
      // Variable chains stay on the session capability: the assembly only
      // forwards write/read through the dedicated actions, not st.command.
      if (/^\s*\/(?:set|get)(?:global)?var(?:\s|$)/i.test(command)) {
        const receipt = await dispatchStCommand(session, command, { expectedRevision });
        if (!scopeKeys.every(key => current?.scope?.[key] === scope[key]))
          throw Object.assign(new Error('命令回执不属于当前会话，请在原会话核对'), { code: 'ST_ACTION_SCOPE_CHANGED', unknown: true });
        if (receipt?.status !== 'applied' || typeof receipt.pipe !== 'string' || receipt.revision !== current?.snapshot?.revision)
          throw Object.assign(new Error('宿主未确认变量命令结果'), { code: 'ST_COMMIT_UNCONFIRMED', unknown: true });
        return structuredClone(receipt);
      }
      const value = await dispatchAction({ runtimeId: scope.runtimeId, workId: scope.workId, sessionId: scope.sessionId,
        actionId: 'st.command', requestId: globalThis.crypto.randomUUID(), payload: { command, expectedRevision } });
      if (!scopeKeys.every(key => current?.scope?.[key] === scope[key] && value?.memoryScope?.[key] === scope[key]))
        throw Object.assign(new Error('命令回执不属于当前会话，请在原会话核对'), { code: 'ST_ACTION_SCOPE_CHANGED', unknown: true });
      const receipt = value.commandReceipt;
      if (receipt?.status !== 'applied' || typeof receipt.pipe !== 'string' || typeof receipt.generated !== 'boolean' || typeof receipt.appended !== 'boolean' ||
        receipt.revision !== value.stShellState?.snapshot?.revision ||
        (receipt.generated || receipt.appended ? receipt.revision <= expectedRevision : receipt.revision !== expectedRevision))
        throw Object.assign(new Error('宿主未确认命令结果'), { code: 'ST_COMMIT_UNCONFIRMED', unknown: true });
      acceptAction(value, source); return structuredClone(receipt);
    }, async editState(input) {
      if (!session.supportsStateEdit) throw Object.assign(new Error('当前宿主仍为只读投影'), { code: 'ST_ACTION_UNSUPPORTED' });
      const source = current, scope = structuredClone(current.scope);
      const value = await dispatchAction({ runtimeId: scope.runtimeId, workId: scope.workId, sessionId: scope.sessionId,
        actionId: 'st-state-edit', requestId: globalThis.crypto.randomUUID(), payload: structuredClone(input) });
      if (!scopeKeys.every(key => current?.scope?.[key] === scope[key]))
        throw Object.assign(new Error('编辑结果返回前已切换会话，请在原会话核对'), { code: 'ST_ACTION_SCOPE_CHANGED', unknown: true });
      if (!scopeKeys.every(key => value?.memoryScope?.[key] === scope[key]) || !value.stShellState?.stateEdit ||
        !Number.isSafeInteger(value.stShellState.snapshot?.revision) || value.stShellState.snapshot.revision <= input.expectedRevision)
        throw Object.assign(new Error('宿主未确认变量编辑'), { code: 'ST_COMMIT_UNCONFIRMED', unknown: true });
      acceptAction(value, source);
      return { status: 'applied', revision: value.stShellState.snapshot.revision, path: structuredClone(input.path), value: structuredClone(input.value) };
    } }),
  });
  const projection = Object.freeze({ session, onPanelGrantRevoked(listener) {
    grantListeners.add(listener);
    return () => grantListeners.delete(listener);
  }, revokePanelGrant(card, capability) {
    // A workshop preview has no play session. Invalidate it before checking the active save.
    for (const listener of grantListeners) { try { listener(card, capability); } catch (error) { onDiagnostic(error); } }
    if (!current?.cardIdentity || !['workspaceId','runtimeId','workId','cardRevision'].every(key => current.cardIdentity[key] === card?.[key])) return;
    if (capability === 'auto_send_message' || capability === 'card_iframe') panelAppend = undefined;
    if (capability === 'panel.generate' || capability === 'card_iframe') openingReview?.abort();
    if (capability === 'panel_dynamic_code' || capability === 'card_iframe') {
      footerGrantGeneration++;
      invalidatePublication();
    }
    if (capability === 'network_fetch' || capability === 'remote_script') revokePanelResources(session);
    else if (capability === 'card_iframe') { openingSwipe = undefined; frameRules.clear(); clearPanelCaches(session); }
  }, accept(value) {
    return acceptInternal(value, null);
  } });
  function acceptInternal(value, notification = null) {
    const supplied = value?.stShellState;
    if (!supplied) {
      footerGrantGeneration++; lastFooterAuthKey = '';
      invalidatePublication(); openingReview?.abort(); panelAppend = undefined; openingProgram = undefined;
      openingSwipe = undefined; frameRules.clear(); clearPanelCaches(session); return;
    }
    if (!value.memoryScope || !scopeKeys.every(key => supplied.scope?.[key] === value.memoryScope[key]) ||
      !(supplied.scope.runtimeId === 'sillytavern' || supplied.scope.runtimeId === 'agent-tavern' && supplied.displayOnly === true &&
        value.runtimeId === 'agent-tavern' && supplied.cardIdentity?.cardRevision === value.cardUiIdentity?.cardRevision) || String(supplied.snapshot?.revision) !== value.revision ||
      !Array.isArray(supplied.snapshot.messages) || !Array.isArray(supplied.display))
      throw Object.assign(new Error('ST 公开投影与当前会话不一致'), { code: 'INVALID_RUNTIME_REPLY' });
    const same = current && scopeKeys.every(key => current.scope[key] === supplied.scope[key]);
    if (same && current.snapshot.revision > supplied.snapshot.revision) return;
    const unchangedRevision = same && current.snapshot.revision === supplied.snapshot.revision;
    const panel = supplied.display.find(row => row.id === 'opening')?.authorPanel;
    const range = panel?.openingProgramRange;
    let program;
    if (supplied.scope.runtimeId === 'sillytavern' && supplied.compiled?.sessionTemplate &&
        supplied.compiled.cardUi?.iframe && supplied.compiled.authorScripts?.enabled && value.cardGrants?.card_iframe !== false &&
        supplied.snapshot.messages[0]?.id === 'opening' && supplied.snapshot.messages[0].role === 'assistant' &&
        Array.isArray(range) && range.length === 2 && range.every(Number.isSafeInteger) &&
        range[0] >= 0 && range[0] < range[1] && range[1] <= panel.html.length) {
      const literal = panel.html.slice(...range);
      const footer = supplied.compiled.sessionTemplate.id;
      program = openingProgram?.literal === literal && openingProgram.footer === footer && openingProgram.source === panel.sourceEntryId
        ? openingProgram : Object.freeze({ literal, footer, source: panel.sourceEntryId });
    }
    const originals = panel?.workshopOpening ? value.displayRules?.filter(rule => rule.id === panel.sourceEntryId) : null;
    const rule = originals?.length === 1 && !originals[0].disabled ? originals[0] : null;
    const literal = rule?.replaceString ?? rule?.replacement;
    const nextFrames = literalFrameRules(value);
    const framesChanged = frameRules.size !== nextFrames.size || [...frameRules].some(([id, html]) => nextFrames.get(id) !== html);
    const displayChanged = same && (framesChanged || literal !== openingLiteral || current.cardIdentity?.cardRevision !== supplied.cardIdentity?.cardRevision ||
      JSON.stringify(current.display) !== JSON.stringify(supplied.display));
    if (!unchangedRevision || displayChanged || value.cardGrants?.card_iframe === false) openingReview?.abort();
    const publishHistory = value.cardGrants?.card_iframe !== false &&
      (!value.cardCapabilities || value.cardCapabilities.states?.panel_dynamic_code === 'allowed');
    if (!unchangedRevision || displayChanged || !publishHistory ||
        current.compiled?.authorScripts?.enabled !== supplied.compiled?.authorScripts?.enabled) {
      invalidatePublication();
    }
    if (!same || openingProgram !== program || current.cardIdentity?.cardRevision !== supplied.cardIdentity?.cardRevision ||
        current.compiled?.authorScripts?.enabled !== supplied.compiled?.authorScripts?.enabled ||
        value.cardGrants?.card_iframe === false)
      clearPanelCaches(session);
    else if ((value.cardGrants ?? supplied.compiled?.cardGrants)?.network_fetch === false) revokePanelResources(session);
    if (!unchangedRevision || current.cardIdentity?.cardRevision !== supplied.cardIdentity?.cardRevision ||
        value.cardGrants?.card_iframe === false || value.cardGrants?.auto_send_message === false) panelAppend = undefined;
    if (!same) { listeners.clear(); displayListeners.clear(); }
    const nextFooterAuthKey = footerAuthKey(value, supplied);
    if (!same || nextFooterAuthKey !== lastFooterAuthKey) {
      footerGrantGeneration++;
      lastFooterAuthKey = nextFooterAuthKey;
    }
    const { received, ...state } = supplied;
    const canNotify = same && current.cardIdentity?.cardRevision === supplied.cardIdentity?.cardRevision &&
      value.cardGrants?.card_iframe !== false && supplied.compiled?.authorScripts?.enabled !== false;
    let verifiedNotification = null;
    if (same && canNotify && !received
      && current.cardIdentity?.cardRevision === supplied.cardIdentity?.cardRevision
      && current.snapshot.revision === notification?.fromRevision
      && supplied.snapshot.revision === notification?.toRevision
      && notification.toRevision === notification.fromRevision + 1) {
      if (notification.kind === 'chat-variable-write' && notification.domain === 'chat') {
        verifiedNotification = Object.freeze({
          kind: 'chat-variable-write',
          fromRevision: notification.fromRevision,
          toRevision: notification.toRevision,
          domain: 'chat'
        });
      } else if (notification.kind === 'historical-message-variable-write'
        && notification.domain === 'message'
        && current.scope?.runtimeId === 'sillytavern') {
        const beforeMessages = current.snapshot?.messages;
        const afterMessages = supplied.snapshot?.messages;
        const msgIdx = notification.messageIndex;
        if (Array.isArray(beforeMessages) && Array.isArray(afterMessages)
          && beforeMessages.length === afterMessages.length
          && Number.isSafeInteger(msgIdx) && msgIdx >= 0 && msgIdx < beforeMessages.length - 1) {
          const beforeRow = beforeMessages[msgIdx];
          const afterRow = afterMessages[msgIdx];
          const lastIdx = beforeMessages.length - 1;
          const lastBefore = beforeMessages[lastIdx];
          const lastAfter = afterMessages[lastIdx];
          const swipeId = beforeRow?.swipe_id ?? 0;
          if (beforeRow && afterRow && lastBefore && lastAfter
            && beforeRow.role === 'assistant' && afterRow.role === 'assistant'
            && beforeRow.is_hidden !== true && afterRow.is_hidden !== true
            && typeof beforeRow.id === 'string' && beforeRow.id.length > 0 && beforeRow.id !== 'opening'
            && beforeRow.id === afterRow.id && beforeRow.id === notification.messageId
            && beforeRow.content === afterRow.content
            && Number.isSafeInteger(swipeId) && swipeId >= 0
            && swipeId === (afterRow.swipe_id ?? 0) && swipeId === notification.swipeId
            && lastBefore.id === lastAfter.id && lastBefore.content === lastAfter.content
            && (lastBefore.swipe_id ?? 0) === (lastAfter.swipe_id ?? 0)) {
            verifiedNotification = Object.freeze({
              kind: 'historical-message-variable-write',
              domain: 'message',
              messageIndex: msgIdx,
              messageId: beforeRow.id,
              swipeId,
              fromRevision: notification.fromRevision,
              toRevision: notification.toRevision
            });
          }
        }
      }
    }
    current = structuredClone(state);
    historyPublished = publishHistory;
    openingSwipe = openingPicker(value);
    frameRules = nextFrames;
    openingProgram = program;
    openingLiteral = literal;
    // Display changes have their own notification; unchanged state must preserve editor drafts.
    if (displayChanged) for (const listener of displayListeners) { try { listener(); } catch (error) { onDiagnostic(error); } }
    if (unchangedRevision) return;
    for (const listener of listeners) { try { listener(session.readPublicSnapshot(), canNotify ? received : null, verifiedNotification); } catch (error) { onDiagnostic(error); } }
  }
  return projection;
}
