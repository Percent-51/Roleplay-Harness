// Only direct HUD bindings are comparable. The visual renderer can also compose
// a clock from two fields; the stored template is not that displayed value.
function visibleScalar(state, key) {
  if (!state || !Object.hasOwn(state, key)) return false;
  if (key === 'timeDisplay' && typeof state.timeDisplay === 'string' && typeof state.hourDisplay === 'string') return false;
  return ['string', 'number', 'boolean'].includes(typeof state[key]);
}

// The caller supplies the selected opening and a turn from the bound generation.
// Never use today's values as replacements for a missing checkpoint.
export function projectAtTurnStateChanges({ pack, session, turn }) {
  const changes = [];
  const fields = pack.ui.hud?.fields;
  const sameVersion = turn.cardVersion === undefined ? !session.cardSync : turn.cardVersion === session.packVersion;
  if (!sameVersion || session.packVersion !== pack.version || (pack.cardOrigin?.family ?? 'native') !== 'native' ||
      pack.stCompatibility || pack.authorState?.namespaced || !fields?.length) return { status: 'unavailable', changes };
  if (!turn.settled) return { status: 'not-settled', changes };
  const before = turn.before?.state, after = turn.after?.state;
  if (!before) return { status: 'before-unavailable', changes };
  let compared = false;
  for (const key of new Set(fields)) {
    if (!Object.hasOwn(pack.stateSchema, key)) continue;
    const rule = pack.stateSchema[key];
    if (!['integer', 'number', 'boolean', 'string', 'enum'].includes(rule.type) ||
        !visibleScalar(session.state, key) || !visibleScalar(before, key) || !visibleScalar(after, key)) continue;
    compared = true;
    if (before[key] !== after[key]) changes.push({ key, label: rule.label ?? key, before: before[key], after: after[key] });
  }
  return { status: changes.length ? 'changed' : compared ? 'unchanged' : 'unavailable', changes };
}
