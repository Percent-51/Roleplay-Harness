import { isDeepStrictEqual } from 'node:util';
import { PACK_FORMAT } from '../agent-tavern-runtime/pack.mjs';
import { applyStDisplayRegex } from '../compatibility/st-compat/regex/index.mjs';
import { displayHostMacros, expandHostMacros } from '../compatibility/st-compat/display-host-macros.mjs';
import { applyWorkshopRegex } from '../compatibility/workshop-semantics.mjs';
import { fields, hostError, object, required } from './batch1-02-host-support.mjs';
import { findCardBlock, sourcePath } from './card-inspection-model.mjs';

const versionFields = ['expectedRevision', 'expectedSourceRevision', 'cardRevision'];
const stale = () => hostError('WORKSHOP_COPY_STALE', '作品或草稿版本已变化，请保留修改并重新读取正则');
const unsupported = () => hostError('WORKSHOP_AT_REGEX_ONLY', '当前 AT 自省仅支持显示正则，不从规则推断 UI 模板或变量');
const denied = () => hostError('WORKSHOP_AT_REGEX_DENIED', '宿主未批准这次正则草稿修改');

// Match renderLegacyPlayDisplay: a present, empty compatibility list is authoritative too.
function describe(pack) {
  const legacy = pack.stCompatibility?.regexScripts !== undefined;
  const containerPath = legacy ? 'stCompatibility.regexScripts' : 'displayRules';
  const rules = legacy ? pack.stCompatibility.regexScripts : pack.displayRules;
  if (!Array.isArray(rules) || !rules.every(object)) throw hostError('CARD_REGEX_SHAPE', '当前作品正则列表格式无效');
  const workshop = Boolean(pack.workshopSemantics?.enabled || pack.stCompatibility?.worldbook?.groupIsCategory);
  const diagnostics = [];
  const blocks = rules.map((rule, index) => {
    const path = containerPath + '[' + index + ']';
    const label = rule.scriptName || rule.name || '未命名正则 ' + (index + 1);
    // The workshop engine prefers original names, while the client reads mapped names first.
    const mirrors = new Map();
    const key = (original, mapped) => {
      if (!Object.hasOwn(rule, mapped)) return workshop ? original : undefined;
      if (Object.hasOwn(rule, original)) {
        if (rule[original] !== rule[mapped]) {
          diagnostics.push({ code: 'CARD_REGEX_ALIAS_CONFLICT', path, message: original + ' 与 ' + mapped + ' 不一致，暂不可改此字段' });
          return undefined;
        }
        mirrors.set(mapped, original);
      }
      return mapped;
    };
    const find = key('regex', 'findRegex'), replacement = key('replacement', 'replaceString');
    const passive = rule.cleanRoomUi?.renderMode === 'passive-static-fallback';
    const editable = k => !passive && (k === find || k === replacement) && typeof rule[k] === 'string';
    const field = k => path + '.' + k;
    const children = Object.keys(rule).map(k => {
      const childPath = sourcePath([...containerPath.split('.'), index, k]);
      return { kind: 'regex', blockId: 'regex:' + childPath, path: childPath, label: k, value: rule[k],
        editable: editable(k), meta: { present: true, mirror: mirrors.get(k) }, children: [] };
    });
    return { kind: 'regex', blockId: 'regex:' + path, path, label, value: rule, editable: false, children,
      meta: { containerPath, entryIndex: index, entryId: rule.id, findPath: editable(find) ? field(find) : undefined,
        replacementPath: editable(replacement) ? field(replacement) : undefined,
        enabled: workshop && rule.disabled !== undefined ? !rule.disabled : !rule.disabled && rule.enabled !== false,
        minDepth: rule.minDepth, maxDepth: rule.maxDepth, placement: rule.placement, passive } };
  });
  return { containerPath, workshop, diagnostics, groups: { regex: blocks } };
}

function preview(pack, model, input, random) {
  const { input: text = '', depth = 0, phase = 'display', placement = 2 } = input;
  if (phase !== 'display' || placement !== 2 || typeof text !== 'string' || !Number.isSafeInteger(depth) || depth < 0)
    throw hostError('CARD_PREVIEW_INPUT', '请提供角色显示文本与非负整数深度');
  const blocks = model.groups.regex, active = blocks.filter(block => !block.meta.passive);
  const rules = active.map(block => block.value), diagnostics = [...model.diagnostics];
  const macros = displayHostMacros({ rules, text, char: pack.characters[0].name, user: input.macros?.user,
    random: random ?? (() => { throw hostError('CARD_PREVIEW_RANDOM_REQUIRED', '随机宏需要显式随机供件'); }),
    onWarning: warning => diagnostics.push(warning) });
  const source = expandHostMacros(text, macros);
  const projection = model.workshop ? applyWorkshopRegex(source, rules, { channel: 'display', depth, macros })
    : applyStDisplayRegex(source, rules, { depth, macros });
  const results = blocks.map(block => ({ path: block.path, name: block.label, trace: [] }));
  for (const row of projection.trace) {
    const index = active[row.ruleIndex].meta.entryIndex;
    results[index].trace.push({ ...row, ruleIndex: index });
    if (row.disposition === 'invalid-regex') results[index].error = { code: 'CARD_REGEX_INVALID', message: row.error };
  }
  return { text: projection.text, rules: results, diagnostics, mode: 'source-text' };
}

function patchRule(pack, model, { rulePath, changes }) {
  const block = model.groups.regex.find(row => row.path === rulePath);
  if (!block || !Array.isArray(changes) || !changes.length) throw hostError('CARD_BLOCK_INPUT', '请指定一条已读取的正则和修改字段');
  const card = structuredClone(pack), target = (card.stCompatibility?.regexScripts ?? card.displayRules)[block.meta.entryIndex];
  const seen = new Set(), diff = [];
  for (const change of changes) {
    fields(change, ['path', 'value']);
    const child = block.children.find(entry => entry.path === change.path);
    if (!child?.editable || seen.has(change.path) || typeof change.value !== 'string')
      throw hostError('CARD_BLOCK_READONLY', '请只修改同条正则的查找或替换文本，每个字段仅提交一次');
    seen.add(change.path);
    if (child.value === change.value) continue;
    for (const key of [child.label, child.meta.mirror].filter(Boolean)) {
      diff.push({ path: rulePath + '.' + key, before: target[key], after: change.value, structural: true });
      target[key] = change.value;
    }
  }
  return { card, diff };
}

export function createAtRegexInspection({ workingCards, authorizeAtRegexWrite, cardRevision, query, random }) {
  async function load(input, write = false) {
    fields(input.scope, ['runtimeId', 'workId']);
    const scope = { runtimeId: 'agent-tavern', workId: required(input.scope.workId, 'workId') };
    if (!workingCards) throw hostError('CARD_SOURCE_UNAVAILABLE', '宿主未提供当前 AT 工作副本');
    const current = await workingCards.read(scope, { includePng: false }), pack = current.card;
    if (pack?.format !== PACK_FORMAT || pack.id !== scope.workId || current.generation || !Number.isSafeInteger(current.revision))
      throw hostError('CARD_SOURCE_INPUT', '请读取指定的已入库 AT 作品或其工作副本');
    const { revision, sourceChanged = false } = current;
    let sourceRevision = current.sourceRevision ?? null;
    // read() also spreads the live registration onto unbound historical drafts.
    // A live revision alone cannot establish which original that draft came from.
    if (revision > 0) {
      const stored = await workingCards.readStored(scope);
      if (stored?.revision !== revision) throw stale();
      if (stored.sourceRevision === undefined) sourceRevision = null;
    }
    const identity = { scope, revision, sourceRevision, version: pack.version, sourceChanged,
      source: revision === 0 ? 'published' : 'draft', cardRevision: cardRevision(scope, { ...current, sourceRevision }) };
    if ((write || versionFields.some(k => input[k] !== undefined)) && (input.expectedRevision !== revision ||
        input.expectedSourceRevision !== sourceRevision || input.cardRevision !== identity.cardRevision)) throw stale();
    if (write && (sourceChanged || typeof sourceRevision !== 'string' || !sourceRevision)) throw stale();
    const model = describe(pack);
    if (sourceRevision === null) model.diagnostics.push({ code: 'WORKSHOP_AT_UNBOUND', message: '未绑定正式底本，只能读取和预览' });
    return { current, model, header: { schema: 'card-inspection@1', ...identity, containerPath: model.containerPath } };
  }
  return {
    async inspectCard(input) {
      fields(input, ['scope', 'section', 'query', 'filter', 'offset', 'limit', ...versionFields]);
      if (input.section !== 'regex') throw unsupported();
      const { model, header } = await load(input);
      return { ...header, counts: { regex: model.groups.regex.length }, diagnostics: model.diagnostics, ...query(model, input) };
    },
    async readBlock(input) {
      fields(input, ['scope', 'path', ...versionFields]);
      const { model, header } = await load(input), block = findCardBlock(model, input.path);
      if (!block) throw hostError('CARD_BLOCK_PATH', '当前 AT 正则源没有该路径');
      return { ...header, block, diagnostics: model.diagnostics };
    },
    async previewCard(input) {
      if (input.kind !== 'regex') throw unsupported();
      fields(input, ['scope', 'kind', 'input', 'phase', 'placement', 'depth', 'macros', ...versionFields]);
      if (input.macros !== undefined) fields(input.macros, ['user']);
      const { model, header, current } = await load(input);
      const result = { ...header, schema: 'card-preview@1', kind: 'regex', readOnly: true, diagnostics: [] };
      try { return { ...result, ...preview(current.card, model, input, random) }; }
      catch (error) { return { ...result, errors: [{ code: error.code ?? 'CARD_PREVIEW_FAILED', message: error.message }] }; }
    },
    async writeBlocks(input) {
      fields(input, ['scope', 'rulePath', 'changes', ...versionFields]);
      if (typeof authorizeAtRegexWrite !== 'function') throw denied();
      const { current, model, header } = await load(input, true);
      const { scope, revision } = header;
      const { card, diff } = patchRule(current.card, model, input);
      if (!diff.length) return { ...header, saved: false, diff };
      const changes = diff.map(({ path, after }) => ({ path, value: after }));
      if (await authorizeAtRegexWrite(structuredClone({ scope, current, changes })) !== true) throw denied();
      const latest = await load(input, true);
      if (!isDeepStrictEqual(latest.current.card, current.card)) throw stale();
      const receipt = await workingCards.save({ scope, expectedRevision: revision, initialSource: current,
        snapshot: { card, ...(current.preset === undefined ? {} : { preset: current.preset }) } });
      return { schema: header.schema, scope, ...receipt, draftOnly: true, version: card.version, diff };
    },
  };
}
