import { isDeepStrictEqual as equal } from 'node:util';
import { mappedTopTemplate } from '../compatibility/clean-room-card-mapper.mjs';

// Never deserialize a claim from an imported pack. The local library binds
// its own record to each version; normalizing a pack creates a new identity.
const bindings = new WeakMap();
const inputs = pack => ({ templates: pack.ui?.author_templates, rules: pack.displayRules,
  originalRules: pack.stCompatibility?.regexScripts, workshop: pack.workshopSemantics,
  grouped: pack.stCompatibility?.worldbook?.groupIsCategory });

function bind(pack, index) {
  if (!Number.isSafeInteger(index) || !pack.displayRules?.[index]) return;
  // Normalized packs are deeply frozen. Only unnormalized historical rows
  // need a separate snapshot to detect a mutation before adoption.
  bindings.set(pack, { index, version: pack.version,
    inputs: Object.isFrozen(pack) ? undefined : structuredClone(inputs(pack)) });
}

export function bindImportedOpening(pack, source, rules, declarations) {
  if (declarations.length !== 1) return;
  const matches = rules.flatMap((rule, i) => mappedTopTemplate(rule, source) === declarations[0] ? [i] : []);
  if (matches.length === 1) bind(pack, matches[0]);
}

export function openingRuleIndex(pack) {
  const link = bindings.get(pack);
  if (link && link.version === pack.version && (!link.inputs || equal(link.inputs, inputs(pack)))) return link.index;
}

export function copyOpeningSource(from, to) {
  const index = openingRuleIndex(from);
  if (index !== undefined && equal(inputs(from), inputs(to))) bind(to, index);
}

export function libraryOpeningSource(pack) {
  const index = openingRuleIndex(pack);
  return index === undefined ? {} : { openingSource: { version: pack.version, index } };
}

export function loadOpeningSource(pack, source) {
  if (source?.version === pack.version) bind(pack, source.index);
}
