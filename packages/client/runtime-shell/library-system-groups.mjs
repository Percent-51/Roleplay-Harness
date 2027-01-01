import { OFFICIAL_RUNTIME_NAMES } from './official-runtime-names.mjs';

/** Library grouping only: aliases never replace the runtime identity used to open/save a work. */
export function librarySystemKey(runtimeId) {
  if (['dsh-tavern', 'agent-tavern-runtime'].includes(runtimeId)) return 'agent-tavern';
  return Object.hasOwn(OFFICIAL_RUNTIME_NAMES, runtimeId) ? runtimeId : 'unregistered';
}
export function groupLibraryWorks(works) {
  const groups = Object.entries(OFFICIAL_RUNTIME_NAMES).map(([key, label]) => ({ key, label, cards: [] }));
  const unregistered = { key: 'unregistered', label: '未登记', hint: '可能未就绪', cards: [] };
  const byKey = new Map(groups.map(group => [group.key, group]));
  byKey.set(unregistered.key, unregistered);
  for (const work of works) byKey.get(librarySystemKey(work.runtimeId)).cards.push(work);
  return unregistered.cards.length ? [...groups, unregistered] : groups;
}
