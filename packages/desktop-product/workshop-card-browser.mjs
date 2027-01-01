import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { describeCardBrowser, readCardPath } from '../client/runtime-shell/workshop-card-browser-model.mjs';
import { workshopEditDiff } from './workshop-edit-card-policy.mjs';
import { describeOriginalWorldbooks } from './workshop-card-source-model.mjs';
import { createCardCollectionEntry } from '../runtime-adapters/native-editing/card-collection-entry/traditional.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';

/** Raw field writes use the existing working-copy owner and the Agent's diff/undo record. */
export function createWorkshopCardBrowser({ workingCards }) {
  const read = async scope => {
    const source = await workingCards.read(scope, { includePng: false }), stored = await workingCards.readStored(scope);
    return { card: source.card, revision: source.revision, ...(stored?.edit ? { edit: {
      summary: stored.edit.summary, diff: stored.edit.diff, canUndo: stored.revision === stored.edit.revision,
    } } : {}) };
  };
  return Object.freeze({
    read,
    async save({ scope, expectedRevision, changes, appendWorldbook }) {
      if (!Array.isArray(changes) || !changes.length && !appendWorldbook) throw hostError('WORKSHOP_COPY_INPUT', '请先修改一处字段。');
      const before = await workingCards.read(scope), next = structuredClone(before.card);
      const editable = Object.values(describeCardBrowser(before.card)).flatMap(block => block.rows.flatMap(row => row.fields)).filter(field => !field.readonly);
      const write = (target, path, value) => {
        for (const key of path.slice(0, -1)) {
          if (!Object.hasOwn(target, key)) Object.defineProperty(target, key, { value: {}, writable: true, enumerable: true, configurable: true });
          target = target[key];
        }
        Object.defineProperty(target, path.at(-1), { value: structuredClone(value), writable: true, enumerable: true, configurable: true });
      };
      for (const change of changes) {
        fields(change, ['path', 'encoded', 'value']);
        const field = editable.find(item => isDeepStrictEqual(item.path, change.path) && isDeepStrictEqual(item.encoded, change.encoded));
        if (!field) throw hostError('WORKSHOP_COPY_INPUT', '该字段不在当前卡的可编辑内容中，请重新读取。');
        if (field.encoded) {
          const schema = JSON.parse(readCardPath(next, field.path)); write(schema, field.encoded, change.value);
          write(next, field.path, JSON.stringify(schema, null, 2));
        } else write(next, field.path, change.value);
      }
      const fieldDiff = workshopEditDiff(before.card, [...new Set(changes.map(change => change.path[0]))]
        .map(id => ({ id, value: next[id] }))).map(item => {
          let parent = before.card;
          const path = item.path.map(key => { const segment = Array.isArray(parent) ? Number(key) : key; parent = parent?.[segment]; return segment; });
          return { ...item, path };
        });
      let addedPath, additionDiff = [];
      if (appendWorldbook) {
        fields(appendWorldbook, ['path']);
        const book = describeOriginalWorldbooks(next).find(book => !book.error && isDeepStrictEqual(book.path, appendWorldbook.path));
        if (!book) throw hostError('WORKSHOP_COPY_INPUT', '请选择当前卡的世界书容器。');
        const entry = createCardCollectionEntry({ runtimeId: scope.runtimeId, fieldId: 'worldbook', existingValue: { entries: book.entries } });
        entry.comment = '新世界书条目';
        const path = [...book.path, ...(book.wrapped ? ['entries'] : [])];
        write(next, book.path, book.wrapped ? { ...book.value, entries: [...book.entries, entry] } : [...book.entries, entry]);
        addedPath = [...path, book.entries.length];
        additionDiff = workshopEditDiff(book.entries, [{ id: String(book.entries.length), value: entry }])
          .map(item => ({ ...item, path: [...path, Number(item.path[0]), ...item.path.slice(1)] }));
      }
      const diff = [...fieldDiff, ...additionDiff];
      if (!diff.length) return { ...await read(scope), saved: false };
      await workingCards.save({ scope, expectedRevision, snapshot: { card: next,
        ...(before.preset === undefined ? {} : { preset: before.preset }) }, edit: { batchId: randomUUID(),
        summary: `手动修改 ${diff.length} 处字段`, diff, before: { card: before.card,
          ...(before.preset === undefined ? {} : { preset: before.preset }) } } });
      return { ...await read(scope), saved: true, ...(addedPath ? { addedPath } : {}) };
    },
    async undo(input) { await workingCards.undoEdit(input); return read(input.scope); },
  });
}
