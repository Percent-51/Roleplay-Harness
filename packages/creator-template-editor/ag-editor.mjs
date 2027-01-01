import { check } from '../../scripts/creator-project-store.mjs';
import { decodePointer } from '../../scripts/creator-document-profile.mjs';
import { lookupPublicMaterials } from '../harness-v1/agent-study/public-material-lookup.mjs';

const at = (doc, pointer) => decodePointer(pointer).reduce((value, key) => value?.[key], doc);
const text = { type: 'string', minLength: 1 };
const strings = { type: 'array', items: { type: 'string' } };
const fields = keys => keys.map(key => ({ fieldId: key, key }));
export function createAgEditor({ selectors: inputSelectors, templateVersion, descriptorVersion = '1' }) {
  // Capture registration values, not the caller's mutable configuration object.
  const selectors = Object.freeze(Object.fromEntries(['content', 'initial', 'public'].map(key => [key, inputSelectors[key]])));
  for (const key of ['content', 'initial', 'public']) decodePointer(selectors[key]);
  const descriptor = {
    contract: 'rpw-template-editor@1', descriptorId: 'ag-author-editor', descriptorVersion,
    adapterId: 'ag-six-role-editor', adapterVersion: '1', documentContract: 'ag-template-document-projection@1',
    buildAdapterId: 'ag-template-confirmed', template: { id: 'ag-template', version: templateVersion },
    layout: { pages: [
      { id: 'front', label: '前台', moduleIds: ['people', 'world', 'public'] },
      { id: 'judge', label: '判官', moduleIds: ['world', 'initial'] },
      { id: 'crew', label: '剧组', moduleIds: ['people', 'world'] },
      { id: 'historian', label: '史官', moduleIds: ['initial', 'public'] }
    ] },
    modules: [
      { moduleId: 'people', label: '人物', typeId: 'ag.people', typeVersion: '1', pointer: selectors.content + '/people', kind: 'collection', idField: 'id',
        schema: { type: 'array', minItems: 1, items: { type: 'object', additionalProperties: true,
          required: ['id', 'name', 'motive', 'oldPromise', 'knowledge'], properties: {
            id: text, name: text, motive: text, oldPromise: text, knowledge: strings, persona: text
          } } }, fields: [{ fieldId: 'id', key: 'id', readOnly: true }, ...fields(['name', 'motive', 'oldPromise', 'knowledge', 'persona'])] },
      { moduleId: 'world', label: '世界与叙事规则', typeId: 'ag.world', typeVersion: '1', pointer: selectors.content, kind: 'object', schema: { type: 'object',
        required: ['scene', 'location', 'rules', 'materials'], additionalProperties: true,
        properties: { scene: text, location: text, rules: { type: 'array', minItems: 1, items: text }, materials: strings } },
        fields: [...fields(['scene', 'location', 'rules']), { fieldId: 'materials', key: 'materials', readOnly: true }] },
      { moduleId: 'initial', label: '作品初始状态', typeId: 'ag.initial', typeVersion: '1', pointer: selectors.initial, kind: 'object', schema: { type: 'object',
        required: ['weather', 'day', 'place', 'people', 'knowledge', 'agreements'], additionalProperties: true,
        properties: { weather: text, day: { type: 'integer', minimum: 1 }, place: text,
          people: { type: 'object' }, knowledge: { type: 'object' }, agreements: { type: 'array' } } },
        fields: fields(['weather', 'day', 'place', 'people', 'knowledge', 'agreements']) },
      { moduleId: 'public', label: '公开设定资料', typeId: 'ag.public-materials', typeVersion: '1', pointer: selectors.public, kind: 'object', schema: { type: 'object', required: ['entries'],
        additionalProperties: true, properties: { entries: { type: 'array' } } }, fields: fields(['entries']) }
    ]
  };
  const adapter = {
    validate(document) {
      const content = at(document, selectors.content); const initial = at(document, selectors.initial);
      const publicMaterials = at(document, selectors.public);
      const ids = new Set(content.people.map(person => person.id));
      check(content.contract === 'agent-study-content@1' && initial.contract === 'agent-study-initial@1', 'EDITOR_AG_CONTRACT', 'ag content/initial contracts required');
      for (const person of content.people) {
        check(/^[A-Za-z0-9_-]+$/.test(person.id) && person.id !== '.' && person.id !== '..', 'EDITOR_AG_PERSON', 'invalid person ID');
        for (const key of ['name', 'motive', 'oldPromise', ...(Object.hasOwn(person, 'persona') ? ['persona'] : [])]) {
          check(person[key].trim() !== '', 'EDITOR_AG_PERSON', 'person text must not be blank');
        }
      }
      for (const key of ['scene', 'location']) check(content[key].trim() !== '', 'EDITOR_AG_WORLD', 'world text must not be blank');
      check(content.rules.every(rule => rule.trim() !== '') && initial.weather.trim() !== '' && initial.place.trim() !== '', 'EDITOR_AG_WORLD', 'rule/initial text must not be blank');
      for (const key of ['people', 'knowledge']) {
        check(Object.keys(initial[key]).length === ids.size && Object.keys(initial[key]).every(id => ids.has(id)),
          'EDITOR_AG_ASSOCIATION', 'content/initial person IDs must match');
      }
      for (const id of ids) {
        const row = initial.people[id];
        check(row && typeof row === 'object' && !Array.isArray(row) && typeof row.present === 'boolean' && Number.isFinite(row.trust),
          'EDITOR_AG_INITIAL', 'explicit present and finite trust required');
        check(Array.isArray(initial.knowledge[id]) && initial.knowledge[id].every(v => typeof v === 'string'),
          'EDITOR_AG_INITIAL', 'initial knowledge must be strings');
      }
      check(publicMaterials.contract === 'ag-public-materials@1' && publicMaterials.public === true, 'EDITOR_AG_PUBLIC', 'public material contract required');
      lookupPublicMaterials(publicMaterials, { query: 'validate-catalog' });
      for (const entry of publicMaterials.entries) {
        const ref = entry?.basisRef;
        const prefix = typeof ref === 'string' && ['content.json#', 'initial-state.json#'].find(p => ref.startsWith(p));
        check(Boolean(prefix) && at(prefix === 'content.json#' ? content : initial, ref.slice(prefix.length)) !== undefined,
          'EDITOR_REFERENCE', 'public basisRef must resolve');
      }
    },
    afterOperation({ document, module, before, operation }) {
      if (module.moduleId !== 'people') return [];
      const people = at(document, module.pointer); const changes = [];
      for (const entry of at(document, selectors.public).entries) {
        const match = /^content\.json#\/people\/(0|[1-9][0-9]*)(\/.*)?$/.exec(entry.basisRef);
        if (!match) continue;
        const old = before[Number(match[1])];
        check(old !== undefined, 'EDITOR_REFERENCE', 'old person reference missing');
        const index = people.findIndex(person => person.id === old.id);
        check(index >= 0, 'EDITOR_REFERENCE', 'remove the public reference before removing person ' + old.id);
        const next = 'content.json#/people/' + index + (match[2] ?? '');
        if (next !== entry.basisRef) {
          changes.push({ moduleId: 'public', entryId: entry.id, fieldId: 'basisRef', before: entry.basisRef, after: next, referencedItemId: old.id });
          entry.basisRef = next;
        }
      }
      return changes;
    },
    references(document, module) {
      return module.moduleId === 'people' ? at(document, selectors.public).entries
        .filter(entry => typeof entry.basisRef === 'string' && entry.basisRef.startsWith('content.json#/people/'))
        .map(entry => ({ entryId: entry.id, basisRef: entry.basisRef })) : [];
    }
  };
  return { descriptor, adapter };
}
