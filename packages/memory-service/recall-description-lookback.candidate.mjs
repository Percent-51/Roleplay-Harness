import { isDeepStrictEqual } from 'node:util';
import { readCurrentMemorySources } from './current-sources.mjs';
import { memoryError } from './index.mjs';

const fields = ['runtimeId', 'workId', 'sessionId', 'branchId'];
const normalize = value => value.normalize('NFKC').toLowerCase();
const empty = () => ({ items: [], usedChars: 0 });
const terms = '[\\p{Script=Han}]{2,24}';
const object = '(?:东西|物件|道具|工具|装置|器具|物品|家伙)';
const determiner = '(?:哪|那|这)(?:一)?(?:个|件|样|把|台)';
const purposeQuestion = new RegExp(`(?:${determiner}(?:原先|负责|曾(?:经)?)?(?:用来|能)(?<before>${terms}?)的${object}|用来(?<after>${terms}?)的${determiner}${object})`, 'gu');
const purposeStatement = new RegExp(`^(?<name>[\\p{Script=Han}]{2,12}?)(?:也是|可以|是|曾经|也|曾)?(?:用来|负责)(?<purpose>${terms}?)(?:的)?$`, 'u');
const denial = /(?:不能|不再|并非|不是|并不|从未|本来不|没有|未曾)/u;
const jointName = /(?:然后|有人|曾说|听说|说过|也说|想用|表示|与|和|及|或|都|也|可以|正确|不|没|非)/u;

function description(query) {
  const matches = [...normalize(query).matchAll(purposeQuestion)].map(({ groups }) => groups.before ?? groups.after);
  return matches.length ? [...new Set(matches)] : null;
}

function extractStatements(rows) {
  const definitions = new Map(), exclusions = [];
  for (const row of rows) {
    // A comma could belong to a condition ("如果获准，铜鼓用来…")
    // or attribution. A suffix detached at that comma is not an assertion.
    for (const fragment of normalize(row.text).split(/[\n。？?！!;；]/u)) {
      const clause = fragment.trim();
      if (denial.test(clause)) { exclusions.push(clause); continue; }
      const parsed = purposeStatement.exec(clause)?.groups;
      if (!parsed || jointName.test(parsed.name)) continue;
      const definitionsForPurpose = definitions.get(parsed.purpose) ?? new Map();
      // Name recognition remains deliberately scoped to written definitions.
      // Take the first eligible witness in native chronology for each pair.
      if (!definitionsForPurpose.has(parsed.name)) definitionsForPurpose.set(parsed.name, row.ref);
      definitions.set(parsed.purpose, definitionsForPurpose);
    }
  }
  return { definitions, exclusions };
}

function choose(rows, purpose, limit, maxChars) {
  const { definitions, exclusions } = extractStatements(rows);
  const matches = definitions.get(purpose);
  if (matches?.size !== 1) return null;
  const [[name, anchor]] = matches;
  // Substring lookback cannot separate a known longer name if its text would
  // also be returned for the short name. Don't guess between either object.
  if ([...definitions.values()].some(entities => [...entities.keys()].some(value => value !== name && value.includes(name)))) return null;
  if (exclusions.some(clause => clause.includes(name) && clause.includes(purpose))) return null;
  const items = rows.filter(row => normalize(row.text).includes(name));
  const usedChars = items.reduce((total, row) => total + row.text.length, 0);
  if (items.length < 2 || items.length > limit || usedChars > maxChars) return null;
  return { anchor, items, usedChars };
}

/** Trusted source selection after the host's existing current-source check.
 * undefined: ordinary question; null: recognized question, insufficient evidence. */
export function selectWrittenPurpose({ scope, query, readRows, limit, maxChars }) {
  const requested = description(query);
  return requested === null ? undefined : selectPurposeFromRows(scope, requested, readRows, limit, maxChars);
}

function selectPurposeFromRows(scope, requested, readRows, limit, maxChars) {
  if (requested.length !== 1) return null;
  const rows = readRows().filter(row => row.active === true && row.audience === 'public-narrative'
    && row.kind === 'narrative' && fields.every(key => row.ref[key] === scope[key]))
    .sort((a, b) => a.order - b.order || a.sourceId.localeCompare(b.sourceId));
  return choose(rows, requested[0], limit, maxChars);
}

/** Navigation for a model locator: only definitions supported by a complete
 * same-scope evidence group enter. This creates no new facts or source rights. */
export function writtenPurposeNavigation({ scope, query, readRows, limit, maxChars }) {
  const requested = description(query);
  if (requested === null) return null;
  if (requested.length !== 1) return { purpose: null, candidates: [] };
  const rows = readRows().filter(row => row.active === true && row.audience === 'public-narrative'
    && row.kind === 'narrative' && fields.every(key => row.ref[key] === scope[key]))
    .sort((a, b) => a.order - b.order || a.sourceId.localeCompare(b.sourceId));
  const { definitions } = extractStatements(rows);
  const candidates = [];
  for (const purpose of definitions.keys()) {
    const group = choose(rows, purpose, limit, maxChars);
    if (!group) continue;
    const [[name]] = definitions.get(purpose);
    candidates.push({ id: candidates.length, name, purpose, ref: group.anchor });
  }
  return { purpose: requested[0], candidates };
}

export function selectCurrentWrittenPurposeGroup({ scope, purpose, readRows, limit, maxChars }) {
  return selectPurposeFromRows(scope, [purpose], readRows, limit, maxChars);
}

/** Offline candidate for finding a named object using a use already stated in
 * its saved narrative. This is not an inference engine or a new source. For
 * nonempty results the original owner must consume assertCurrent within its
 * dispatch lease, followed by its existing authorization and source gates. */
export async function recallByWrittenPurpose({ service, scope, query, audience, reconcileNative, limit = 6, maxChars = 5000 }) {
  const ordinary = service.search(scope, { query, audience, limit, maxChars });
  const requested = description(query);
  if (!requested) return ordinary;
  if (requested.length !== 1) return empty();
  const identity = Object.freeze({ ...scope });
  const select = async () => {
    const current = await readCurrentMemorySources({ service, scope: identity, reconcileNative });
    return selectPurposeFromRows(identity, requested, () => current, limit, maxChars);
  };
  const selected = await select();
  if (!selected) return empty();
  const prepared = structuredClone(selected);
  return { items: selected.items, usedChars: selected.usedChars, async assertCurrent() {
    if (!isDeepStrictEqual(prepared, await select())) {
      throw memoryError('MEMORY_LOOKBACK_CHANGED', '对象定位或原文回查已改变，请明确重新准备当前请求');
    }
  } };
}
