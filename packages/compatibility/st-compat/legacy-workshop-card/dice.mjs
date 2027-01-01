import { legacyWorkshopError } from './variables.mjs';

export function rollLegacyWorkshopDice({ notation, seed, cursor = 0 } = {}) {
  const match = /^(\d*)[dD](\d+)([+-]\d+)?$/.exec(notation ?? '');
  const count = Number(match?.[1] || 1), sides = Number(match?.[2]), modifier = Number(match?.[3] ?? 0);
  if (!match || !Number.isSafeInteger(count) || count < 1 || count > 1000 || !Number.isSafeInteger(sides) || sides < 1 || sides > 0x100000000 || !Number.isSafeInteger(modifier))
    throw legacyWorkshopError('LEGACY_WORKSHOP_DICE', '骰式须为有效NdM±K');
  if (!['string', 'number'].includes(typeof seed) || typeof seed === 'string' && !seed || typeof seed === 'number' && !Number.isSafeInteger(seed) || !Number.isSafeInteger(cursor) || cursor < 0)
    throw legacyWorkshopError('LEGACY_WORKSHOP_SEED', '骰子须有显式种子和非负游标');
  let base = 2166136261;
  for (const c of String(seed)) base = Math.imul(base ^ c.charCodeAt(0), 16777619) >>> 0;
  const sample = at => {
    let value = (base + Math.imul(at + 1, 0x9e3779b9)) >>> 0;
    value = Math.imul(value ^ value >>> 16, 0x21f0aaad);
    value = Math.imul(value ^ value >>> 15, 0x735a2d97);
    return (value ^ value >>> 15) >>> 0;
  };
  const rolls = [], startCursor = cursor;
  const limit = Math.floor(0x100000000 / sides) * sides;
  for (let i = 0; i < count; i++) {
    let value;
    do { value = sample(cursor++); } while (value >= limit);
    rolls.push(value % sides + 1);
  }
  const total = rolls.reduce((sum, value) => sum + value, modifier);
  if (!Number.isSafeInteger(total)) throw legacyWorkshopError('LEGACY_WORKSHOP_DICE', '骰子总和超出安全整数');
  return { notation, seed, cursor: startCursor, nextCursor: cursor, rolls, modifier, total, rng: 'legacy-workshop-counter32/v1' };
}

export function evaluateLegacyWorkshopDice(compiled, id, options) {
  const declaration = compiled.dice.find(row => row.id === id);
  if (!declaration) throw legacyWorkshopError('LEGACY_WORKSHOP_DICE_UNDECLARED', '卡片未声明该骰子', { id });
  return { ...rollLegacyWorkshopDice({ ...options, notation: declaration.notation }), id, source: 'author-rule', sourcePath: declaration.sourcePath };
}
