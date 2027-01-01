import { requireLwn } from './work.mjs';

const valid = value => typeof value === 'string' && value.trim() && value.isWellFormed() && !value.includes('\0');
const label = value => valid(value) && value === value.trim();
const unique = list => Array.isArray(list) && new Set(list).size === list.length;

// A name resolves only within this departure site. Null marks a name that cannot identify one destination.
function directory(site, sites, start, preview) {
  const names = new Map();
  const lengths = new Set();
  for (const id of site.near) {
    if (id === start) continue;
    const { name } = sites.get(id);
    names.set(name, names.has(name) ? null : id);
    lengths.add(name.length);
  }
  if (preview) {
    const ids = Object.freeze([...names.values()].filter(id => id !== null));
    return Object.freeze({ ...site, allows: (name, id) => names.get(name) === id, suggestions: () => ids });
  }
  const sample = [];
  for (const id of names.values()) {
    if (id !== null) sample.push(id);
    if (sample.length > 4) break;
  }
  const wide = sample.length > 4;
  const defaults = Object.freeze(sample.slice(0, 4));
  const sizes = [...lengths].sort((a, b) => b - a);
  return Object.freeze({ ...site,
    allows: (name, id) => names.get(name) === id,
    suggestions(query) {
      if (!wide) return defaults;
      const found = new Set();
      for (let i = 0; i < query.length && found.size < 4; i++) {
        for (const size of sizes) {
          if (i + size > query.length) continue;
          const id = names.get(query.slice(i, i + size));
          if (id === undefined) continue;
          if (id !== null) found.add(id);
          i += size - 1;
          break;
        }
      }
      return found.size ? found : defaults;
    },
  });
}

// Keep the map behind lookups. A turn needs only the current site and its outgoing names.
export function compilePlaces(raw, actors, present, publicRoutes, preview = false) {
  requireLwn(raw && label(raw.start) && Array.isArray(raw.sites)
    && Object.keys(raw).every(key => key === 'start' || key === 'sites'), 'LWN_PLACES');
  const { start } = raw;
  const sites = new Map();
  const positions = new Map();
  for (const row of raw.sites) {
    const { id, name, description, near = [] } = row ?? {};
    const occupants = id === start ? present : row?.present ?? [];
    const { residents, travelMinutes } = row ?? {};
    requireLwn(label(id) && !sites.has(id) && label(name) && name.length <= 80
      && Object.keys(row).every(key => ['id', 'name', 'description', 'near', 'present'].includes(key)
        || preview && (key === 'residents' || key === 'travelMinutes'))
      && (!Object.hasOwn(row, 'description') || valid(description)) && unique(near)
      && (!Object.hasOwn(row, 'present') || (id !== start && Array.isArray(row.present))), 'LWN_PLACES');
    if (Object.hasOwn(row, 'residents')) requireLwn(unique(residents) && residents.length
      && [...residents].every(person => actors.has(person)), 'LWN_PLACES');
    if (Object.hasOwn(row, 'travelMinutes')) requireLwn(travelMinutes && typeof travelMinutes === 'object'
      && !Array.isArray(travelMinutes) && Object.entries(travelMinutes).every(([to, n]) =>
        near.includes(to) && Number.isSafeInteger(n) && n > 0), 'LWN_PLACES');
    for (const actor of occupants) {
      requireLwn(actors.has(actor) && !positions.has(actor), 'LWN_PLACES');
      positions.set(actor, id);
    }
    sites.set(id, Object.freeze({ id, name, description,
      ...(residents && { residents: Object.freeze([...residents]) }),
      ...(travelMinutes && { travelMinutes: Object.freeze({ __proto__: null, ...travelMinutes }) }),
      present: Object.freeze([...occupants]), near: Object.freeze([...near]) }));
  }
  requireLwn(sites.has(start), 'LWN_PLACES');
  const snapshot = { start, sites: [...sites.values()] };
  for (const site of snapshot.sites) {
    const { id, near } = site;
    requireLwn(near.every(target => target !== id && sites.has(target)), 'LWN_PLACES');
    if (near.length) sites.set(id, directory(site, sites, start, preview));
  }
  const compiled = { snapshot, site: id => sites.get(id), position: id => positions.get(id) };
  if (publicRoutes === undefined) return compiled;
  requireLwn(Array.isArray(publicRoutes), 'LWN_PLACES');
  const routes = new Map();
  for (const route of publicRoutes) {
    const { from, to } = route ?? {};
    requireLwn(sites.has(from) && sites.has(to) && !sites.get(to).residents && Object.keys(route).length === 2
      && Object.hasOwn(route, 'from') && Object.hasOwn(route, 'to'), 'LWN_PLACES');
    if (!routes.has(from)) routes.set(from, new Set());
    requireLwn(!routes.get(from).has(to), 'LWN_PLACES');
    routes.get(from).add(to);
  }
  // Keep author order for both the revision and the fixed cast, independent of route declaration order.
  snapshot.publicRoutes = [];
  for (const { id: from, near } of snapshot.sites) {
    for (const to of near) if (routes.get(from)?.has(to)) snapshot.publicRoutes.push({ from, to });
  }
  requireLwn(snapshot.publicRoutes.length === publicRoutes.length, 'LWN_PLACES');
  const placed = [...positions.keys()];
  return { ...compiled, allowsTogether: (from, to) => routes.get(from)?.has(to) === true,
    occupants: (state, id) => placed.filter(actor => state.actors[actor]?.locationId === id) };
}

// Occupancy and access are separate. A private roster is never a list of
// people to render, dispatch to, or automatically bring along.
export function sharedPassage(work, from, to, party) {
  const residents = work.authoredSite?.(to)?.residents;
  if (!residents) return from === to || work.allowsTogether?.(from, to) === true;
  return (from === to || work.authoredSite(from)?.near.includes(to) === true) && !!party?.length
    && party.every(id => residents.includes(id));
}
