import { copy, fail, list, text } from './protocol.mjs';

// Combine trusted calculators over one original state and tool; keep each child contract.
export function combineAdoptedWorkPrograms({ id, version, programs }) {
  text(id, 'combinedUpdates.id');text(version, 'combinedUpdates.version');
  if (!Array.isArray(programs) || !programs.length) fail('WORK_UPDATE_INVALID', '须有受信采用程序组件');
  const components = [...programs];
  const owners = new Map(), identities = new Set(), actors = Object.create(null), updates = [];
  for (const program of components) {
    const d = program?.declaration;
    if (!d || !Array.isArray(d.updates) || !d.actors || typeof program.forActor !== 'function' ||
        typeof program.validate !== 'function' || typeof program.begin !== 'function') fail('WORK_UPDATE_INVALID', '采用程序组件不完整');
    text(d.id, 'component.id');text(d.version, 'component.version');
    if (identities.has(d.id)) fail('WORK_UPDATE_INVALID', '采用程序组件身份重复');identities.add(d.id);
    for (const update of d.updates) {
      if (owners.has(update.id)) fail('WORK_UPDATE_INVALID', '采用程序更新身份重复');
      owners.set(update.id, program);updates.push(copy(update));
    }
    for (const [actorId, selected] of Object.entries(d.actors)) actors[actorId] = [...(actors[actorId] ?? []), ...copy(selected)];
  }
  return {
    declaration: copy({ id, version, updates, actors, components: components.map(p => p.declaration) }),
    forActor: actorId => components.flatMap(p => p.forActor(actorId)),
    validate(actorId, values, proposal, materials) {
      const seen = new Set();
      for (const row of list(values, 'proposal.workProgramUpdates')) {
        const owner = owners.get(row.id);
        if (!owner || seen.has(row.id)) fail('WORK_UPDATE_DENIED', '须有不同的受权更新身份');
        owner.validate(actorId, [row], proposal, materials);seen.add(row.id);
      }
      return copy(values);
    },
    begin(options) {
      const owner = owners.get(options.update?.id);
      if (!owner) fail('WORK_UPDATE_DENIED', '未声明此采用程序更新');
      return owner.begin(options);
    },
  };
}
