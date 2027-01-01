import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fields, hostError, required } from './batch1-02-host-support.mjs';
import { workshopNativeState } from './workshop-native-state.mjs';
import { workshopTemplateState } from './workshop-template-state.mjs';

const stale = () => hostError('WORKSHOP_COPY_STALE', '作品来源或工作稿已变化，请重新读取并核对初值。');

async function readOnlyReason(workingCards, scope, current, basis) {
  if (current.generation || !basis) return '当前稿件没有可核对的正式底本。';
  if (scope.runtimeId === 'sillytavern') {
    if (!current.stOrigin || current.stOrigin !== basis.source.origin) return '当前稿件与原卡来源不符。';
  } else {
    if (current.card.id !== scope.workId || current.sourceChanged || !current.sourceRevision)
      return '当前稿件与正式作品修订不符。';
    // read() can include the live revision even when an older draft never recorded its source.
    if (current.revision > 0) {
      const stored = await workingCards.readStored(scope);
      if (stored?.revision !== current.revision) throw stale();
      if (!stored.sourceRevision) return '旧工作稿没有记录正式底本修订。';
    }
  }
}

// Host-local like card inspection: no native file identity or whole card crosses this RPC.
export function createWorkshopCardState({ workingCards, captureDraftBasis, authorize }) {
  const editions = new Map();
  return async input => {
    const read = input?.action === 'read';
    fields(input, read ? ['scope', 'action'] : ['scope', 'action', 'expectedRevision', 'cardRevision', 'change']);
    const { scope, action, expectedRevision, change } = input;
    fields(scope, ['runtimeId', 'workId']);
    required(scope.workId, 'workId');
    if (!['agent-tavern', 'sillytavern'].includes(scope.runtimeId) || !['read', 'preview', 'save'].includes(action))
      throw hostError('WORKSHOP_STATE_FIELD', '请选择已有的 AT 或 ST 作品和初值操作。');
    if (!read) fields(change, ['paths', 'value'], 'WORKSHOP_STATE_FIELD');
    const key = JSON.stringify([scope.runtimeId, scope.workId]);
    authorize(scope, action);
    const basis = await captureDraftBasis(scope);
    let atSource;
    const current = await workingCards.read(scope, { includePng: false, onAtSource(source) { atSource = source; } });
    const { revision } = current;
    const reason = await readOnlyReason(workingCards, scope, current, basis);
    const convert = change => scope.runtimeId === 'agent-tavern'
      ? workshopNativeState(current, change, reason ? undefined : atSource)
      : workshopTemplateState(current, change);
    const verifyStateBasis = async () => {
      if (!isDeepStrictEqual(basis, await captureDraftBasis(scope))) throw stale();
      authorize(scope, action);
    };
    const previous = editions.get(key);
    const same = previous?.revision === revision && isDeepStrictEqual(previous.basis, basis);
    if (read) {
      const model = convert();
      if (reason) {
        model.fields = model.fields.map(field => ({ ...field, editable: false, reason }));
        model.diagnostics.push({ code: 'WORKSHOP_STATE_UNBOUND', message: reason });
      }
      await verifyStateBasis();
      const cardRevision = same ? previous.id : randomUUID();
      editions.set(key, { id: cardRevision, revision, basis });
      return { revision, cardRevision, fields: model.fields, diagnostics: model.diagnostics };
    }
    if (reason || !same || previous.id !== input.cardRevision || expectedRevision !== revision) throw stale();
    const { card, fields: items, diagnostics, preview } = convert(change);
    if (action === 'preview') {
      await verifyStateBasis();
      return { revision, cardRevision: previous.id, fields: items, diagnostics, preview };
    }
    if (isDeepStrictEqual(card, current.card)) {
      await verifyStateBasis();
      return { saved: false, draftOnly: true, revision };
    }
    const saved = await workingCards.save({ scope, expectedRevision, initialSource: current,
      snapshot: { card, preset: current.preset } }, { verifyStateBasis });
    return { saved: saved.saved, draftOnly: true, revision: saved.revision };
  };
}
