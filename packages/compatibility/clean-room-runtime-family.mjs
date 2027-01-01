export function isWorkshopSource(card) {
  const source = card.data ?? card.character ?? card;
  return Object.keys(source.extensions ?? {}).some(key => {
    const [namespace, family] = key.split('_', 2);
    return namespace === 'rp' && family === 'hub';
  });
}

/** Resolve the dialect before normalisation; a CC carrier is not an ecosystem identity. */
export function resolveCardRuntimeFamily(original, { family } = {}) {
  const source = original?.data ?? original?.character ?? original;
  const declared = source?.extensions?.runtime_environment?.family;
  const supported = ['st-card', 'declarative-card'];
  for (const value of [family, declared]) if (value !== undefined && !supported.includes(value))
    throw Object.assign(new Error('卡片运行方言未定义'), { code: 'CARD_RUNTIME_FAMILY' });
  if (family && declared && family !== declared)
    throw Object.assign(new Error('导入选择与卡片声明的运行方言冲突'), { code: 'CARD_RUNTIME_FAMILY_CONFLICT' });
  return family ?? declared ?? 'st-card';
}
