import { legacyStorageKey } from '../../compatibility/legacy-template-namespace.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = value => JSON.parse(JSON.stringify(value));
const error = (code, message) => Object.assign(new Error(message), { code });
const read = (value, path) => path.reduce((node, key) => node != null && Object.hasOwn(node, key) ? node[key] : undefined, value);
let nextId = 0;

export function originalCardBodyPath(card) { return object(card.data) ? ['data'] : []; }

/** Real RPH import precedence, including both copies emitted by its original exporter. */
export function originalUiTemplatePaths(card) {
  const base = originalCardBodyPath(card), candidates = [
    [...base, 'uiTemplates'], [...base, 'ui_templates'], ['uiTemplates'], ['ui_templates'],
    ...[base, []].flatMap(path => ['ui_templates', legacyStorageKey('ui', 'templates')].map(key => [...path, 'extensions', key])),
  ];
  return candidates.filter((path, index) => candidates.findIndex(other => JSON.stringify(other) === JSON.stringify(path)) === index
    && Array.isArray(read(card, path)));
}

/** Browser-safe, memory-only work copy. No owner/save/settings or filesystem dependency. */
export function createOriginalWorkshopDraft({ runtimeId, card, preset } = {}) {
  if (!['rph', 'sillytavern'].includes(runtimeId) || !object(card)) throw error('ORIGINAL_CARD_INPUT', '请选择完整的原卡 JSON');
  if (preset !== undefined && (runtimeId !== 'sillytavern' || !object(preset))) throw error('ORIGINAL_PRESET_INPUT', '预设必须是独立 SillyTavern 预设 JSON');
  let state = { card: clone(card), ...(preset !== undefined ? { preset: clone(preset) } : {}) }, revision = 0;
  const set = (target, path, value) => {
    if (!path.length || path.some(key => typeof key !== 'string' || ['__proto__', 'prototype', 'constructor'].includes(key)))
      throw error('ORIGINAL_DRAFT_PATH', '草稿字段路径无效');
    let node = target;
    for (const key of path.slice(0, -1)) {
      if (!Object.hasOwn(node, key)) Object.defineProperty(node, key, { value: {}, writable: true, enumerable: true, configurable: true });
      if (!object(node[key])) throw error('ORIGINAL_DRAFT_SHAPE', '原字段不是对象，请先在完整 JSON 中核对结构');
      node = node[key];
    }
    Object.defineProperty(node, path.at(-1), { value: clone(value), writable: true, enumerable: true, configurable: true });
  };
  const api = {
    id: `original-workshop-${++nextId}`, runtimeId,
    snapshot: () => ({ runtimeId, revision, ...clone(state) }),
    /** Explicit field replacement within a draft only; full JSON editors retain unknown keys. */
    replaceSection({ target = 'card', path, value }) {
      if (!['card', 'preset'].includes(target) || !state[target]) throw error('ORIGINAL_DRAFT_TARGET', '尚未选择该原文件');
      const next = clone(state); set(next[target], path, value); state = next; ++revision; return api.snapshot();
    },
    updateUiTemplate({ path, index, patch }) {
      if (runtimeId !== 'rph' || !object(patch)) throw error('ORIGINAL_TEMPLATE_INPUT', '模板修改必须是原卡元数据对象');
      const paths = originalUiTemplatePaths(state.card), selected = paths.find(candidate => JSON.stringify(candidate) === JSON.stringify(path));
      const rows = selected && read(state.card, selected);
      if (!rows || !object(rows[index])) throw error('ORIGINAL_TEMPLATE_INPUT', '请选择原卡已有模板');
      const next = clone(state), updated = clone(rows); updated[index] = { ...updated[index], ...clone(patch) };
      // Original RPH export duplicates templates in extensions; keep equal mirrors in step.
      for (const candidate of paths) if (JSON.stringify(read(state.card, candidate)) === JSON.stringify(rows)) set(next.card, candidate, updated);
      state = next; ++revision; return api.snapshot();
    },
    addUiTemplate({ path } = {}) {
      if (runtimeId !== 'rph') throw error('ORIGINAL_TEMPLATE_INPUT', '此卡不支持独立 UI 模板');
      const paths = originalUiTemplatePaths(state.card), selected = path ?? paths[0] ?? [...originalCardBodyPath(state.card), 'uiTemplates'];
      const rows = read(state.card, selected) ?? [];
      if (!Array.isArray(rows)) throw error('ORIGINAL_TEMPLATE_INPUT', '原模板容器不是数组');
      let n = rows.length + 1; while (rows.some(row => row?.id === `ui-template-${n}`)) ++n;
      const updated = [...clone(rows), { id: `ui-template-${n}`, name: '新 UI 模板', htmlTemplate: '', enabled: true, scope: 'character' }];
      const next = clone(state); set(next.card, selected, updated);
      for (const candidate of paths) if (JSON.stringify(read(state.card, candidate)) === JSON.stringify(rows)) set(next.card, candidate, updated);
      state = next; ++revision; return api.snapshot();
    },
  };
  return Object.freeze(api);
}

export function readOriginalDraftSection(snapshot, target, path) { return clone(read(snapshot[target], path) ?? null); }
