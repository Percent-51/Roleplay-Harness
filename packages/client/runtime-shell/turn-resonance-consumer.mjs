import { fields, object, safeJson, privateKey, uiError } from './custom-ui/protocol.mjs';

const id = value => typeof value === 'string' && value.trim().length > 0;
const fail = () => { throw uiError('TURN_SURFACE_INVALID', '状态补丁与当前会话或结算不一致。'); };
const scalar = value => value === null || ['boolean', 'string'].includes(typeof value) || typeof value === 'number' && Number.isFinite(value);
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The only path accepted here is a relative public-value-tree path, never a filesystem path. */
export function validateTurnResonanceCapability(input, projection, play, validateProjection) {
  fields(input, ['version', 'workVersion', 'actions', 'cards', 'turn']);
  if (input.version !== 1 || !id(input.workVersion) || play.runtimeId !== 'cooperative-rp-runtime'
    || !Array.isArray(input.actions) || !Array.isArray(input.cards)) fail();
  const ids = new Set();
  const actions = input.actions.map(row => {
    fields(row, ['actionId', 'label', 'params', 'enabled']);
    if (!id(row.actionId) || ids.has(row.actionId) || !id(row.label) || !object(row.params) || typeof row.enabled !== 'boolean') fail();
    ids.add(row.actionId);
    for (const [name, rule] of Object.entries(row.params)) {
      fields(rule, ['enum']);
      if (!id(name) || privateKey(name) || !Array.isArray(rule.enum) || !rule.enum.length || rule.enum.some(value => !scalar(value))) fail();
    }
    return safeJson(row, true);
  });
  const cards = safeJson(input.cards, true);
  if (cards.some(row => !id(row.id) || Object.keys(row).length !== 1) || new Set(cards.map(row => row.id)).size !== cards.length) fail();
  let turn = null;
  if (input.turn !== null) {
    const row = input.turn;
    fields(row, ['status', 'requestId', 'surfacePatch']);
    if (!id(row.requestId) || !['unsettled', 'ready', 'committed', 'revoked'].includes(row.status)
      || row.requestId !== play.generation?.runId || row.status === 'ready' && !Object.hasOwn(row, 'surfacePatch')
      || !['ready', 'committed'].includes(row.status) && Object.hasOwn(row, 'surfacePatch')
      || row.status === 'ready' && !['running', 'cancelling'].includes(play.generation.state)
      || row.status === 'revoked' && !['error', 'cancelled'].includes(play.generation.state)) fail();
    turn = { status: row.status, requestId: row.requestId };
    if (row.surfacePatch) {
      const patch = row.surfacePatch;
      fields(patch, ['settlementId', 'requestId', 'baseRevision', 'revision', 'workId', 'workVersion', 'instanceId', 'stateChanges', 'values', 'surfaces', 'cards', 'deterministic']);
      if (patch.requestId !== row.requestId || patch.workId !== play.workId || patch.instanceId !== play.sessionId || patch.workVersion !== input.workVersion
        || !Number.isSafeInteger(patch.baseRevision) || patch.baseRevision < 0 || patch.revision !== patch.baseRevision + 1
        || patch.settlementId !== JSON.stringify([play.sessionId, row.requestId, patch.revision])
        || patch[row.status === 'ready' ? 'baseRevision' : 'revision'] !== projection.snapshot.revision
        || !Array.isArray(patch.stateChanges) || !Array.isArray(patch.surfaces) || !Array.isArray(patch.cards)) fail();
      const stateChanges = patch.stateChanges.map(change => {
        fields(change, ['path', 'op', 'before', 'value']);
        if (!Array.isArray(change.path) || !change.path.length || change.path.some(segment => !(typeof segment === 'string' && id(segment) && !privateKey(segment)
          || Number.isSafeInteger(segment) && segment >= 0)) || !['replace', 'remove'].includes(change.op)
          || change.op === 'replace' !== Object.hasOwn(change, 'value') || change.op === 'remove' && Object.hasOwn(change, 'value')) fail();
        const { path, ...rest } = change;
        return { path: safeJson(path, true), ...safeJson(rest, true) };
      });
      const wire = { ...patch }; delete wire.stateChanges;
      const sanitized = safeJson(wire, true);
      const surfaceIds = new Set();
      sanitized.surfaces = patch.surfaces.map(change => {
        fields(change, ['op', 'id', 'surface']);
        const surfaceId = change.op === 'remove' ? change.id : change.surface?.id;
        if (!id(surfaceId) || surfaceIds.has(surfaceId)) fail(); surfaceIds.add(surfaceId);
        if (change.op === 'remove' && Object.keys(change).length === 2) return { op: 'remove', id: surfaceId };
        if (change.op !== 'upsert' || Object.keys(change).length !== 2) fail();
        const checked = validateProjection({ snapshot: { scope: projection.snapshot.scope, revision: patch.revision, values: patch.values }, surfaces: [change.surface] }, play);
        return { op: 'upsert', surface: checked.surfaces[0] };
      });
      const cardIds = new Set();
      for (const change of sanitized.cards) {
        fields(change, ['id', 'op']);
        if (!id(change.id) || !['show', 'hide'].includes(change.op) || cardIds.has(change.id)) fail(); cardIds.add(change.id);
      }
      const at = (tree, path) => path.reduce((value, segment) => value && Object.hasOwn(value, segment) ? value[segment] : undefined, tree);
      for (const change of stateChanges) {
        if (!equal(at(patch.values, change.path), change.op === 'remove' ? undefined : change.value)
          || row.status === 'ready' && !equal(at(projection.snapshot.values, change.path), change.before)) fail();
      }
      if (sanitized.deterministic) {
        const amount = rows => rows.map(({ id, value }) => ({ id, value }));
        const left = sanitized.deterministic, right = sanitized.values.deterministic;
        if (!right || !equal(amount(left.gauges), amount(right.gauges)) || !equal(amount(left.derived), amount(right.derived))
          || !equal(amount(left.flags.filter(row => row.value)), right.flags.map(({ id }) => ({ id, value: true })))) fail();
      }
      if (row.status === 'committed' && !equal(patch.values, projection.snapshot.values)) fail();
      turn.surfacePatch = { ...sanitized, stateChanges };
    }
  }
  return { version: 1, workVersion: input.workVersion, actions, cards, turn };
}

export function applyTurnSurfacePatch(committed, capability) {
  const patch = capability.turn?.status === 'ready' ? capability.turn.surfacePatch : null;
  if (!patch) return { projection: committed, cards: capability.cards, status: capability.turn?.status ?? 'idle' };
  const surfaces = new Map(committed.surfaces.map(row => [row.id, row]));
  for (const change of patch.surfaces) {
    if (change.op === 'remove') surfaces.delete(change.id); else surfaces.set(change.surface.id, change.surface);
  }
  const cards = new Map(capability.cards.map(row => [row.id, row]));
  for (const change of patch.cards) { if (change.op === 'hide') cards.delete(change.id); else cards.set(change.id, { id: change.id }); }
  return { projection: { snapshot: { scope: committed.snapshot.scope, revision: patch.revision, values: patch.values }, surfaces: [...surfaces.values()] },
    cards: [...cards.values()], status: 'ready' };
}
