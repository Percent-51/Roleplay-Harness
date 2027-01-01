import { originalCardBodyPath } from '../../runtime-adapters/native-editing/original-workshop-draft.mjs';
import { nativeCardFields } from './native-card-editor-view.mjs';

export const originalBasicFieldIds = ['name', 'description', 'first_mes', 'mes_example', 'creator_notes'];
const stFieldIds = [...originalBasicFieldIds, 'personality', 'scenario', 'alternateGreetings'];
const keyOf = id => id === 'alternateGreetings' ? 'alternate_greetings' : id;

export function describeOriginalBasicFields(card, runtimeId) {
  const base = originalCardBodyPath(card), body = base.length ? card.data : card;
  return (runtimeId === 'sillytavern' ? stFieldIds : originalBasicFieldIds).map(id => {
    const key = keyOf(id), present = Object.hasOwn(body, key), value = body[key];
    return { id, key, path: [...base, key], label: id === 'name' ? '卡名' : id === 'creator_notes' ? '创作者备注' : nativeCardFields[id].label,
      present, value, supported: !present || (id === 'alternateGreetings' ? Array.isArray(value) && value.every(item => typeof item === 'string') : typeof value === 'string') };
  });
}

/** Only the retained complete draft is changed; no native-card Save is used. */
export function changeOriginalBasicField(draft, id, value) {
  const card = draft.snapshot().card, field = describeOriginalBasicFields(card, draft.runtimeId).find(row => row.id === id);
  if (!field || !field.supported || (id === 'alternateGreetings' ? !Array.isArray(value) || !value.every(item => typeof item === 'string') : typeof value !== 'string'))
    throw new Error('基本字段须保持原文本或备选开场文本数组，请核对原卡。');
  const result = draft.replaceSection({ path: field.path, value });
  if (field.path.length > 1 && (draft.runtimeId === 'sillytavern' && id !== 'alternateGreetings'
    || Object.hasOwn(card, field.key) && JSON.stringify(card[field.key]) === JSON.stringify(field.value)))
    return draft.replaceSection({ path: [field.key], value });
  return result;
}
