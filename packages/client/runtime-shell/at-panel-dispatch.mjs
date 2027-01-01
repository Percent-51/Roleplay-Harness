import { memoryV2ScopeKey } from '../../memory-service/v2/scope.mjs';
import { required, uiError } from './custom-ui/protocol.mjs';
import { panelWriteReceipt } from './original-card-ui.mjs';
import { authorizePanelSlash } from './panel-slash-authorization.mjs';
import { fillStaticDisplayDraft } from './static-display-host.mjs';
import { reviewOpening } from './opening-preview.mjs';

export const interactionCapabilities = Object.freeze(['card_iframe', 'auto_send_message', 'network_fetch']);
// Only non-billing default sandbox capabilities may auto-sync on card open.
// Cost-incurring auto_send_message and high-risk remote_script ALWAYS require explicit user action.
export const defaultAutoCapabilities = Object.freeze(['card_iframe', 'network_fetch']);
const sameCard = (left, right) => ['workspaceId', 'runtimeId', 'workId', 'cardRevision']
  .every(key => left?.[key] && left[key] === right?.[key]);

async function readInteraction(service, card) {
  const result = await service.read({ card });
  if (!sameCard(card, result?.card) || !result.grants)
    throw uiError('CUSTOM_UI_CAPABILITY_STALE', '授权回执不属于当前卡片版本');
  return result;
}

function validateCommandReceipt(receipt, workshop, sameRevision) {
  if (typeof receipt?.pipe !== 'string' || typeof receipt.trace !== 'string' ||
      typeof receipt.generated !== 'boolean' || typeof receipt.appended !== 'boolean')
    throw uiError('CUSTOM_UI_ACTION_UNKNOWN', '宿主未返回本次卡内动作的完成回执');
  if ((workshop || receipt.draftText !== undefined) &&
      (typeof receipt.draftText !== 'string' || receipt.generated || receipt.appended || !sameRevision))
    throw uiError('CUSTOM_UI_ACTION_UNKNOWN', '没有收到本次卡内行动的有效草稿');
}

// A default is not a new user decision. Only an explicit per-card change may override a refusal.
export async function syncInteractionGrants({ service, card, defaults, changes, current, publish }) {
  const read = async () => {
    try {
      const result = await readInteraction(service, card);
      if (current()) publish(result.grants);
      return result;
    } catch (error) {
      if (current()) publish({});
      throw error;
    }
  };
  let state = await read(), changed = false;
  for (const capability of interactionCapabilities) {
    if (!current()) break;
    const explicit = Object.hasOwn(changes ?? {}, capability);
    // A resource choice never authorizes networking for a card script.
    const access = state.cardCapabilities?.externalAccess;
    const allowDefault = defaultAutoCapabilities.includes(capability) &&
      !(capability === 'network_fetch' && access && access.effectiveMode !== 'standard');
    if (!explicit && (!defaults || !allowDefault || !state.decisions || Object.hasOwn(state.decisions, capability) ||
      state.inheritedDenials?.includes(capability) || state.grants[capability] === true)) continue;
    changed = true;
    try {
      await service.decide({ card, capability, allow: explicit ? changes[capability] : true });
    } finally {
      // Also reflect a partial update when approval or transport fails midway.
      state = await read();
    }
  }
  return changed;
}

/** A persistent Helper may outlive a render, but never its save, branch or card version. */
export function createAtPanelDispatch({ mounted, current, service, action, apply, publishGrants, document: doc, notify }) {
  const card = { ...mounted.cardUiIdentity }, scope = { ...mounted.memoryScope };
  const matches = play => play?.runtimeId === 'agent-tavern' && sameCard(card, play.cardUiIdentity) &&
    ['workspaceId', 'runtimeId', 'workId'].every(key => card[key] === scope[key]) &&
    ['runtimeId', 'workId', 'sessionId'].every(key => play[key] === scope[key]) &&
    memoryV2ScopeKey(play.memoryScope) === memoryV2ScopeKey(scope) &&
    play.visualUi?.snapshot && memoryV2ScopeKey(play.visualUi.snapshot.scope) === memoryV2ScopeKey(scope) &&
    Number.isSafeInteger(play.visualUi.snapshot.revision) && String(play.visualUi.snapshot.revision) === play.revision;
  return async ({ actionId, payload, requestId, expectedRevision, scope: origin, signal }) => {
    const source = current();
    const check = () => {
      if (signal?.aborted || !matches(source) || current() !== source || source.visualUi.snapshot.revision !== expectedRevision ||
          (origin && memoryV2ScopeKey(origin) !== memoryV2ScopeKey(scope)))
        throw uiError('ORIGINAL_UI_SCOPE', '卡内动作所属存档、分支或保存头已变化');
    };
    check();
    required(requestId, 'requestId');
    const helper = payload?.api && (!actionId || actionId === 'original-helper:api');
    const inventory = ['original-ui:preview-inventory', 'original-ui:apply-inventory', 'original-ui:cancel-inventory'].includes(actionId);
    if (!helper && !inventory && actionId !== 'original-ui:command') throw uiError('ORIGINAL_UI_ACTION', '未声明的卡内动作');
    const box = doc.querySelector('#island-textarea, #m-play-input');
    let edited = Boolean(box?.value);
    const markEdited = () => { edited = true; };
    const checkGrant = async () => {
      const { grants } = await readInteraction(service, card);
      check();
      publishGrants(grants);
      if (grants.card_iframe !== true) throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '卡内面板授权已撤销');
    };
    box?.addEventListener('input', markEdited);
    try {
      if (!helper && !inventory) await authorizePanelSlash({ play: source, command: payload.command, binding: { service },
        confirm: text => { check(); return doc.defaultView.confirm(text); } });
      check();
      await checkGrant();
      const { runtimeId, workId, sessionId } = source;
      const next = await action({ runtimeId, workId, sessionId, requestId, actionId: helper ? 'original-helper:api' : actionId,
        payload: { ...payload, expectedRevision } });
      check();
      if (!matches(next) || next.cardSourceFamily !== source.cardSourceFamily || next.visualUi.snapshot.revision < expectedRevision)
        throw uiError('ORIGINAL_UI_SCOPE', '卡内动作回执不属于当前保存头');
      if (inventory) {
        if (actionId !== 'original-ui:apply-inventory') {
          if (next.visualUi.snapshot.revision !== expectedRevision) throw uiError('PLAY_ACTION_STALE', '底栏已变化，请重新核对');
          if (actionId === 'original-ui:cancel-inventory' && next.inventoryCancelled !== payload.proposalId)
            throw uiError('ORIGINAL_UI_ACTION', '未取得取消换装回执，请重新打开物品核对');
          return next.inventoryProposal;
        }
        if (next.inventoryApplied !== requestId || next.visualUi.snapshot.revision !== expectedRevision + 1)
          throw uiError('ORIGINAL_UI_ACTION', '未取得换装回执，请重开存档核对');
        apply(next);
        return { status: 'completed', result: '' };
      }
      const receipt = next.commandReceipt, workshop = source.cardSourceFamily === 'legacy-workshop';
      if (helper) {
        if (!next.helperReadState) throw uiError('ORIGINAL_HELPER_WRITE', '宿主未返回 Helper 写入后的状态');
      } else validateCommandReceipt(receipt, workshop, next.visualUi.snapshot.revision === expectedRevision);
      await checkGrant();
      if (helper) {
        const result = panelWriteReceipt(source, next, payload.templateId);
        apply(next);
        return result;
      }
      if (receipt.draftText !== undefined) {
        if (edited || !box?.isConnected || box.value || !fillStaticDisplayDraft(doc, receipt.draftText)) {
          const message = '已保留你的输入。请先处理当前草稿，再点击卡内按钮。';
          notify(message);
          throw uiError('ORIGINAL_UI_DRAFT_BUSY', message);
        }
        const { draftText, openingProposal, ...rest } = receipt;
        if (openingProposal && await reviewOpening(doc, openingProposal, signal)) {
          await checkGrant();
          const saved = await action({ runtimeId, workId, sessionId, actionId: 'original-ui:adopt-opening',
            requestId: doc.defaultView.crypto.randomUUID(), payload: { proposalId: openingProposal.id, expectedRevision } });
          check();
          if (!matches(saved) || saved.visualUi.snapshot.revision !== expectedRevision + 1 || saved.commandReceipt?.adoptedOpening !== openingProposal.id)
            throw uiError('ORIGINAL_UI_ACTION', '未取得本次建档回执，请重新打开当前存档核对');
          apply(saved);
          notify('已写入本档开局，草稿尚未发送。');
        } else {
          check();
          apply({ ...next, commandReceipt: rest });
        }
      } else apply(next);
      return { status: 'completed', ...(workshop ? {} : { result: receipt.pipe }) };
    } finally {
      box?.removeEventListener('input', markEdited);
    }
  };
}
