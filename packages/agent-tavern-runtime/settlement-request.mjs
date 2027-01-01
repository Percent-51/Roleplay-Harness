import { isDeepStrictEqual } from 'node:util';
import { availableActions, usesSceneSuggestions } from './action-catalog.mjs';
import { packForSession, validateState } from './pack.mjs';
import { clone, failure, jsonData, object } from './protocol.mjs';
import { protectedSpans } from '../compatibility/workshop-semantics.mjs';
import { agentSettlementLayout, reclaimSettlementDeclarations } from '../prompt-cache/agent-layout.mjs';
import { authorSettlementRules, parseAuthorStateBlock, settlementBlockOwner } from './author-settlement.mjs';
import { lightDirectionContext, turnDirectionMaterial, visibleTurnDirection, LIGHT_DIRECTOR_INSTRUCTION } from './turn-direction.mjs';
import { blockedCharacterEntries, createLoreResolver, writerLore } from './writer-isolation.mjs';
import { displayHostMacros, expandHostMacros, projectHostMacroValues } from '../compatibility/st-compat/display-host-macros.mjs';
import { settlementOutputSchema } from './settlement-output-schema.mjs';
import { appendSchema, allowsMemberUpdates, isOrdinaryScalar, proposesOnlyNewRecords } from './settlement-normalize.mjs';
import { memberDeltaReview, memberRemovalEvidence, recordReplacementEvidence } from './settlement-patch-evidence.mjs';
import { ACTION_COST_RULE, hasPanelSubmission, panelRowBindings, PANEL_SUBMISSION_RULE } from './action-sources.mjs';
import { authorRuleProjection, maintenanceTargets, conditionalStateRuleIds, rejectedPromptEntries, settlementBookRules, collectAuthorStateRules,
  budgetAuthorStateRules, authorStateFieldRules, mergeAuthorStateRuleBudgets } from './author-state-rules.mjs';
import { writerLoreContext } from './setting-injection.mjs';
import { estimateWorldBookTokens } from './vendor/dsh-worldbook-budget.mjs';
import { declaredFormulasEnabled, extractDeclaredFormulas } from './declared-formulas.mjs';
import { mvuAuthority, uiTemplatePayload } from './author-state.mjs';
import { authorJsonStateDomains } from './author-json-state.mjs';
import { projectRecentStateChanges } from './writer-state-projection.mjs';
import { REJECTED_STATE_UPDATE_INSTRUCTION } from './settlement-failure.mjs';
import { dynamicPromptText } from './prompt-material.mjs';
import { bindInitialExcerptTask, settlementJsonRetryInstruction } from './generation-adapter.mjs';
import { estimateHistoryTokens } from './history-compaction.mjs';
import { suggestionPublicScene } from './suggestion-public-scene.mjs';

const playerPerceptionOptionsSchema = { name: 'agent_tavern_player_options', schema: {
  type: 'object', properties: { options: { type: 'array', minItems: 4, maxItems: 4, items: {
    type: 'object', properties: { label: { type: 'string', minLength: 1 }, input: { type: 'string', minLength: 1 } },
    required: ['label', 'input'], additionalProperties: false,
  } } }, required: ['options'], additionalProperties: false,
} };

const sceneChoiceRule = '从当前可见场景的最后进展出发，给四个意图不同、玩家现在就能尝试的行动。' +
  '让处境和玩家人设决定有哪些选择，不必制造对立或套用固定分类。短标题直接写要做的事，input用第一人称说话或行动。' +
  '不重复刚完成的事，不预告结果，不替玩家决定，不暗示未知信息或凭空添加地点、物品和事实。';

// A separate suggestion request receives only the public narrative and the player's own persona.
// It deliberately has no pack, authoritative state, worldbook, clock, actor, or settlement context.
export function buildPlayerPerceptionOptionsRequest({ pack, session, turn, userName, userPersonaDesc, maxOutputTokens = 700 } = {}) {
  const persona = typeof userPersonaDesc === 'string' ? userPersonaDesc
    : typeof session?.userPersonaDesc === 'string' ? session.userPersonaDesc : '';
  const publicText = suggestionPublicScene({ pack, session, turn, userName, playerPersona: persona });
  return playerOptionsRequest({ recentPublicNarrative: publicText, visibleScene: publicText, playerPersona: persona }, maxOutputTokens);
}

export function playerOptionsRequest({ recentPublicNarrative, visibleScene, playerPersona }, maxOutputTokens = 700) {
  return { role: 'options', perceptionOnly: true, outputSchema: playerPerceptionOptionsSchema, maxOutputTokens, reasoningEffort: 'off',
    messages: [
      { role: 'system', content: '你只生成给玩家自行选择的下一步行动建议。' + sceneChoiceRule +
        '仅输出 JSON 对象，options 恰好四项：{"options":[{"label":"短标题","input":"第一人称行动"}]}。' },
      { role: 'user', content: JSON.stringify({ recentPublicNarrative, visibleScene, playerPersona }) },
    ],
  };
}

// Keep the engine's three-field perception contract. Only the AT model route
// can omit an exact duplicate; other consumers may supply a distinct scene.
export function projectPlayerOptionsForModel(request) {
  if (request.role !== 'options' || !request.perceptionOnly || request.outputSchema !== playerPerceptionOptionsSchema) return request;
  const user = request.messages[1];
  const view = JSON.parse(user.content);
  if (typeof view.visibleScene !== 'string' || view.visibleScene !== view.recentPublicNarrative) return request;
  delete view.recentPublicNarrative;
  return { ...request, messages: request.messages.with(1, { ...user, content: JSON.stringify(view) }) };
}

export const INHERITED_AUX_MAX_TOKENS = 64000;

const ruleIdentity = row => JSON.stringify([row.source, row.entryId, row.title]);
const declarationRef = 'originalVariableRules.text';
const referenceGuide = '标有declarationRef的字段说明，按相同的source、entryId和title读取originalVariableRules中唯一对应的text全文，同一规则不重复执行。';
const referenceCost = referenceGuide.length + JSON.stringify({ declarationRef }).length - JSON.stringify({ declaration: '' }).length;
const sharedGuide = 'declarationSource 是本轮 stateFieldRules 中从 0 开始的下标，指向同一来源首项的 declaration 全文。按各项自己的原键核对，同一规则不重复执行。';
// 即使说明全为 ASCII，一次引用也要抵消整段提示和下标的输入开销。
const sharedCost = 4 * estimateHistoryTokens(sharedGuide) + JSON.stringify({ declarationSource: Number.MAX_SAFE_INTEGER }).length
  - JSON.stringify({ declaration: '' }).length;

// Static mappings can point to the original rule. Dynamic ones may share a
// declaration only inside this turn's field array, never across the two readers.
function referenceFieldDeclarations(payload, fields, rawRules, replaced) {
  const used = { stable: false, shared: false };
  if (!fields.some(row => row.source === 'worldbook') || payload.originalVariableRulesBudget?.truncated ||
      !payload.originalVariableRules) return used;
  const originals = new Map();
  for (const [i, rule] of payload.originalVariableRules.entries()) {
    const id = ruleIdentity(rule);
    originals.set(id, originals.has(id) ? null : { raw: rawRules[i], text: rule.text,
      dynamic: dynamicPromptText(JSON.stringify(rawRules[i])) });
  }
  const paths = new Map();
  for (const field of payload.stateFieldRules) {
    const id = ruleIdentity(field);
    if (paths.has(id) && paths.get(id) !== field.sourcePath) originals.delete(id);
    paths.set(id, field.sourcePath);
  }
  payload.stateFieldRules = payload.stateFieldRules.map((field, i) => {
    // 短说明即使单独出现也要能抵消读取提示和引用本身的开销。
    if (field.source !== 'worldbook' || field.declaration.length <= referenceCost) return field;
    const original = originals.get(ruleIdentity(field));
    if (!original || original.text !== field.declaration || original.raw.truncated ||
        ruleIdentity(original.raw) !== ruleIdentity(fields[i]) || original.raw.text !== fields[i].declaration ||
        original.raw.sourcePath !== undefined && original.raw.sourcePath !== fields[i].sourcePath) return field;
    if (original.dynamic) {
      if (!field.sourcePath || field.declarationTruncated || field.declaration.length <= sharedCost || replaced.has(original.raw) ||
          !dynamicPromptText(original.raw.text)) return field;
      if (original.first === undefined) {
        original.first = i;
        return field;
      }
      const first = fields[original.first];
      if (first.sourcePath !== fields[i].sourcePath || first.templateId !== fields[i].templateId) return field;
      const { declaration, ...mapping } = field;
      used.shared = true;
      return { ...mapping, declarationSource: original.first };
    }
    const { declaration, ...mapping } = field;
    used.stable = true;
    return { ...mapping, declarationRef };
  });
  return used;
}

// 只摘录作者自己写出的、能定位到可写字段的整段。不得从示例反推变量值或触发条件。
function maintenanceReview(payload, schema, book) {
  const review = [];
  const fields = payload.stateFieldRules ?? [];
  const current = new Map(book.filter(({ rule }) => rule.matchedBy?.includes('declared-field-maintenance'))
    .map(({ index, rule }) => ['worldbook[' + index + '].text', rule]));
  for (const rule of payload.originalVariableRules ?? []) {
    if (rule.truncated || !Array.isArray(rule.matchedBy) || !rule.matchedBy.length) continue;
    const id = ruleIdentity(rule);
    const paths = fields.filter(field => {
      if (field.declarationRef !== declarationRef || ruleIdentity(field) !== id) return false;
      if (rule.matchedBy.includes('declared-field-maintenance')) return true;
      // 旧提取可能少记一种依据。只核本次完整引用所在的原条，不改旧提取记录。
      const original = current.get(field.sourcePath);
      return original && ruleIdentity(original) === id && original.text === rule.text && original.constant === !!rule.constant;
    }).flatMap(field => field.authorField ? [field.authorField] : field.keys);
    if (!paths.length) continue;
    for (const paragraph of rule.text.split(/\n\s*\n/u)) {
      const targets = maintenanceTargets(paragraph, schema).filter(path => paths.includes(path));
      if (targets.length && paragraph.length <= 1024) review.push({ entryId: rule.entryId, targets, paragraph });
    }
  }
  return review;
}

function textExcerpt(text, maxChars) {
  const chars = Array.from(String(text ?? ''));
  if (chars.length <= maxChars) return { text: String(text ?? '') };
  return excerptFromChars(chars, text.length, maxChars);
}
function excerptFromChars(chars, length, maxChars) {
  const head = Math.max(20, Math.floor(maxChars * 0.65));
  const tail = Math.max(12, maxChars - head - 3);
  const first = chars.slice(0, head).join(''), last = chars.slice(-tail).join('');
  return { text: first + '……' + last, omitted: [first.length, length - last.length], head, tail };
}
const trimTextHeadTail = (text, maxChars) => textExcerpt(text, maxChars).text;
// Three places are reserved for a marker of two code points.
const excerptLimit = text => Array.from(text).length + 1;

// Verify the final port payload, not an intermediate budget. Reapply the
// producer's exact projection; the original itself can contain ellipses.
export function settlementTurnDelivery(turn, delivered) {
  if (!turn?.id || (turn.truncated === true) !== (delivered?.truncated === true) ||
      ![turn.input, turn.text, delivered?.input, delivered?.text].every(value => typeof value === 'string')) return null;
  function compare(source, received) {
    const chars = Array.from(source), sourceChars = chars.length;
    if (source === received) return { delivery: 'exact', sourceChars };
    const limit = excerptLimit(received);
    if (limit < sourceChars) {
      const { text, head, tail } = excerptFromChars(chars, source.length, limit);
      if (text === received) return { delivery: 'partial', sourceChars, omitted: [head, sourceChars - tail] };
    }
    return { delivery: 'changed', sourceChars };
  }
  return { turnId: turn.id, writerTruncated: turn.truncated === true,
    input: compare(turn.input, delivered.input), text: compare(turn.text, delivered.text) };
}

function supplyDynamicRules(payload, ids, limit) {
  const rows = payload.originalVariableRules.filter(row => ids.has(ruleIdentity(row))).slice(0, limit);
  if (rows.length) payload.dynamicOriginalVariableRules = rows;
  else {
    delete payload.dynamicOriginalVariableRules;
    delete payload.dynamicOriginalVariableRulesInstruction;
  }
}

function briefRuleBudget(budget) {
  const decisions = budget.decisions.filter(row => row.status !== 'omitted').sort((a, b) => a.rank - b.rank).map(row => {
    if (row.status === 'partial') return row;
    const { source, entryId, title, rank, status, referencedKeys, suppliedCharacters } = row;
    return { source, entryId, title, rank, status, referencedKeys, suppliedCharacters };
  });
  if (!decisions.length) {
    const { originalEntries, suppliedEntries, omittedEntries, partialEntries, truncated } = budget;
    return { originalEntries, suppliedEntries, omittedEntries, partialEntries, truncated, decisions };
  }
  return { ...budget, decisions };
}

// 沿用本轮的排名与来源判断，只更新继承窗口实际供给的文字和区间。
function inheritedRuleBudget(budget, rules, fieldRules, omissions) {
  const supplied = new Map(rules.map(row => [ruleIdentity(row), row]));
  const decisions = budget.decisions.map(row => {
    const id = ruleIdentity(row), rule = supplied.get(id), omitted = omissions.get(id);
    if (row.status === 'omitted' || rule && !omitted) return row;
    const ranges = rule ? [[0, omitted[0]], [omitted[1], row.suppliedCharacters]] : [];
    // 旧包的片段坐标相对于原卡；再次摘录只能标出相对于该片段的区间。
    const coverage = rule && row.status === 'partial' ? { rebudgetRanges: ranges }
      : { sourceRanges: ranges, omittedRanges: [omitted ?? [0, row.originalCharacters ?? row.suppliedCharacters]] };
    return { ...row, ...coverage, status: rule ? 'partial' : 'omitted', reason: 'inheritedWindow',
      suppliedCharacters: rule?.text.length ?? 0, unsuppliedKeys: row.referencedKeys.filter(key => !rule?.text.includes(key)) };
  });
  const fieldRuleKeys = [...new Set((fieldRules ?? []).flatMap(row => row.keys))];
  const applicable = new Set([...budget.fieldRuleKeys, ...budget.lostKeys, ...budget.suppliedKeys]);
  const suppliedKeys = [...new Set(decisions.flatMap(row => row.referencedKeys.filter(key =>
    applicable.has(key) && !row.unsuppliedKeys?.includes(key))))];
  const covered = new Set([...fieldRuleKeys, ...suppliedKeys]);
  const lostKeys = [...applicable].filter(key => !covered.has(key));
  const omittedEntries = budget.originalEntries - rules.length, partialEntries = decisions.filter(row => row.status === 'partial').length;
  return { ...budget, truncated: omittedEntries > 0 || partialEntries > 0, omittedEntries, partialEntries, suppliedEntries: rules.length,
    characters: rules.reduce((n, row) => n + row.text.length, 0),
    estimatedTokens: rules.reduce((n, row) => n + estimateWorldBookTokens(row.text), 0),
    fieldRuleKeys, suppliedKeys, lostKeys,
    decisions: decisions.map(row => ({ ...row, lostKeys: row.referencedKeys.filter(key => lostKeys.includes(key)) })) };
}

/**
 * 继承主模型的结算默认在 64,000 tokens 内保留原请求，超出时压缩材料。
 * 小窗口调用方可以指定更低的输入预算。
 */
export function capSettlementRequestForInherited(request, options) {
  return selectInheritedSettlement(request, options).request;
}

// Price the base request and any complete single-route alternative here.
// Restoring an excerpt never reopens background selection.
export function selectInheritedSettlement(request, { maxTokens = INHERITED_AUX_MAX_TOKENS, compactRuleBudget = false } = {}) {
  if (!Array.isArray(request?.messages)) return { request };
  const full = compactRuleBudget ? compactSettlementBudget(request) : request;
  if (estimateHistoryTokens(JSON.stringify(full.messages)) < maxTokens) return { request: full };
  // A newly selected excerpt no longer witnesses the discrepancy. Restore
  // the original correction before choosing any shorter material.
  if (request.formatCorrection) {
    const { formatCorrection, ...plain } = request;
    request = { ...plain, messages: plain.messages.with(-1, formatCorrection) };
  }
  // 超窗仍需原始排名。按实际供给决定能否省略明细。
  return trimInheritedSettlement(full.nativeExcerptTask ? full : request, maxTokens, compactRuleBudget);
}

// Selection is final. Only the current turn can grow; never trade either end
// of the retained text for the input, or count a correction without its tail.
function restoreDeliveredTurn(request, original, maxTokens, measure, estimate) {
  const { messages } = request, user = messages[1];
  const material = JSON.parse(user.content), kept = material.deliveredTurn;
  if (kept.input === original.input && kept.text === original.text) return request;
  const project = turn => messages.with(1, { ...user, content: JSON.stringify({ ...material, deliveredTurn: turn }) });
  const full = project(original), fullCost = measure(full);
  if (fullCost < maxTokens) return { ...request, messages: full };
  if (kept.text === original.text) return request;

  let best = kept;
  if (kept.input !== original.input) {
    const withInput = { ...kept, input: original.input };
    if (measure(project(withInput)) < maxTokens) best = withInput;
    else {
      const withText = { ...kept, text: original.text };
      const rows = project(withText);
      if (measure(rows) < maxTokens) return { ...request, messages: rows };
    }
  }

  // The turn is JSON inside user.content inside messages. The estimator rounds
  // up once, so only candidates within one token of the cutoff need the whole packet.
  const turnCost = turn => estimate(JSON.stringify(JSON.stringify(turn)));
  const budget = maxTokens - fullCost + turnCost(original);
  const chars = Array.from(original.text);
  let low = excerptLimit(kept.text) + 1, high = chars.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = { ...best, text: excerptFromChars(chars, original.text.length, mid).text };
    const cost = turnCost(candidate);
    if (cost < budget - 1 || (cost <= budget && measure(project(candidate)) < maxTokens)) {
      best = candidate;
      low = mid + 1;
    } else high = mid - 1;
  }
  return best === kept ? request : { ...request, messages: project(best) };
}

function trimInheritedSettlement(request, maxTokens, compactRuleBudget) {
  const measure = msgs => estimateHistoryTokens(JSON.stringify(msgs));
  const messages = clone(request.messages);
  const [system, user] = messages;
  const source = JSON.parse(user.content);
  const project = () => {
    // Further pricing attempts reuse user; keep each priced candidate immutable.
    const capped = { ...request, messages: messages.with(1, { ...user }) };
    return compactRuleBudget ? compactSettlementBudget(capped) : capped;
  };
  const guide = source.recordGuide;
  if (guide) {
    delete source.recordGuide;
    user.content = JSON.stringify(source);
    if (measure(messages) < maxTokens) return { request: project() };
  }
  // 继承窗口先按原预算保住作者资料，只有实际余量能容纳时才放回写法提示。
  const priceCandidate = () => {
    if (guide) {
      const original = user.content;
      user.content = JSON.stringify({ ...JSON.parse(original), recordGuide: guide });
      if (measure(messages) >= maxTokens) user.content = original;
    }
    const selected = project(), original = source.deliveredTurn;
    if (!original) return { request: selected };
    const capped = restoreDeliveredTurn(selected, original, maxTokens, measure, estimateHistoryTokens);
    const kept = JSON.parse(capped.messages[1].content).deliveredTurn;
    if (maxTokens !== INHERITED_AUX_MAX_TOKENS || kept.input === original.input && kept.text === original.text)
      return { request: capped };
    return { request: capped, restoreTurn: (available, countInput) =>
      restoreDeliveredTurn(capped, original, available + 1, countInput, estimateWorldBookTokens) };
  };
  if (source.actionSnapshots?.existingLists) {
    delete source.actionSnapshots.existingLists;
    user.content = JSON.stringify(source);
    if (measure(messages) < maxTokens) return priceCandidate();
  }
  if (source.turnEvidence) {
    delete source.turnEvidence;
    user.content = JSON.stringify(source);
    if (measure(messages) < maxTokens) return priceCandidate();
  }
  reclaimSettlementDeclarations(system, source);
  if (request.outputSchema?.schema?.required?.includes('optionIds') && (source.actionCatalog?.length ?? 0) < 2)
    throw failure('OPTION_CATALOG_INVALID', '结算要求 optionIds，但缺少至少两个可用行动');
  const budget = source.originalVariableRulesBudget;
  const rules = source.originalVariableRules ?? [];
  // 收回固定前缀后，先恢复独立说明。每次尝试只复用仍在本次输出中的全文，排名不是引用地址。
  delete source.fieldMaintenance;
  const references = new Map();
  if (source.stateFieldRules?.some(row => row.declarationRef === declarationRef)) {
    const byId = new Map(rules.map(row => [ruleIdentity(row), row]));
    source.stateFieldRules = source.stateFieldRules.map(row => {
      if (row.declarationRef !== declarationRef) return row;
      const id = ruleIdentity(row);
      references.set(JSON.stringify([id, row.keys, row.authorField]), row);
      const { declarationRef: ref, ...mapping } = row;
      return { ...mapping, declaration: byId.get(id).text };
    });
  }
  // 预算已省略过条目时，生产者已按本轮排名供给；完整列表则可能按前缀顺序排列。
  if (budget?.decisions && !budget.truncated) {
    const ranks = new Map(budget.decisions.map(row => [ruleIdentity(row), row.rank]));
    rules.sort((a, b) => ranks.get(ruleIdentity(a)) - ranks.get(ruleIdentity(b)));
  }
  const selected = rules.slice(0, 6);
  const dynamicIds = new Set((source.dynamicOriginalVariableRules ?? []).map(ruleIdentity));
  let shared = source.stateFieldRules?.some(row => row.declarationSource !== undefined);
  const compactPayload = (payload, textLimit, ruleTextLimit, dirLimit) => {
    if (payload.deliveredTurn) {
      payload.deliveredTurn = {
        ...payload.deliveredTurn,
        input: trimTextHeadTail(payload.deliveredTurn.input, Math.min(200, textLimit)),
        text: trimTextHeadTail(payload.deliveredTurn.text, textLimit),
      };
    }
    if (Array.isArray(payload.stateFieldRules)) {
      // A retained prefix always includes the earlier source. Never keep a link
      // to a shortened declaration, including on a second budget pass.
      const fields = payload.stateFieldRules.slice(0, 12);
      for (const [i, row] of fields.entries()) {
        if (row.declarationSource !== undefined) {
          const { declarationSource, ...mapping } = row;
          const first = fields[declarationSource];
          if (first.declarationTruncated) fields[i] = { ...mapping, declaration: first.declaration, declarationTruncated: true };
        } else if (typeof row.declaration === 'string') {
          const declaration = trimTextHeadTail(row.declaration, ruleTextLimit);
          if (declaration !== row.declaration) fields[i] = { ...row, declaration, declarationTruncated: true };
        }
      }
      payload.stateFieldRules = fields;
      // Later levels retain only shorter excerpts. Release the guide as soon
      // as the last address is gone, before pricing this attempt.
      if (shared && !fields.some(row => row.declarationSource !== undefined)) {
        system.content = system.content.replace(sharedGuide, '');
        shared = false;
      }
    }
    if (Array.isArray(payload.publicLoreDirectory)) {
      payload.publicLoreDirectory = payload.publicLoreDirectory.slice(0, dirLimit);
    }
    if (payload.directionMaterial?.paragraphs) {
      payload.directionMaterial = {
        ...payload.directionMaterial,
        paragraphs: payload.directionMaterial.paragraphs.slice(0, 4).map(p => ({
          ...p,
          text: trimTextHeadTail(p.text, 120),
        })),
      };
    }
    if (Array.isArray(payload.dynamicDirectionParagraphs)) {
      payload.dynamicDirectionParagraphs = payload.dynamicDirectionParagraphs.slice(0, 3).map(p => ({
        ...p,
        text: trimTextHeadTail(p.text, 100),
      }));
    }
    if (Array.isArray(payload.actionCatalog)) {
      payload.actionCatalog = payload.actionCatalog.slice(0, 8);
    }
    return payload;
  };

  const omissions = new Map();
  const fits = (material, rows = selected, briefOnly = false) => {
    const payload = { ...material };
    if (source.originalVariableRules) {
      payload.originalVariableRules = rows;
      if (references.size && payload.stateFieldRules) {
        const whole = new Set(rows.filter(row => !row.truncated).map(ruleIdentity));
        payload.stateFieldRules = payload.stateFieldRules.map(field => {
          const id = ruleIdentity(field);
          const key = JSON.stringify([id, field.keys, field.authorField]);
          return whole.has(id) && references.has(key) ? references.get(key) : field;
        });
      }
      supplyDynamicRules(payload, dynamicIds, 4);
      if (budget?.decisions) {
        const actual = !budget.decisions.length || material === source && rows === rules ? budget
          : inheritedRuleBudget(budget, rows, payload.stateFieldRules, omissions);
        if (!briefOnly) {
          user.content = JSON.stringify({ ...payload, originalVariableRulesBudget: actual });
          if (measure(messages) < maxTokens) return true;
        }
        payload.originalVariableRulesBudget = briefRuleBudget(actual);
      }
    }
    user.content = JSON.stringify(payload);
    return measure(messages) < maxTokens;
  };
  // 大量短规则常常是审计明细比原文更长。先只缩明细，仍超窗才按排名取最长可容纳的整条前缀。
  const fitFullRules = (material, pool = rules) => {
    if (!budget?.decisions) return false;
    if (fits(material, pool, true)) return true;
    if (pool.length === selected.length || !fits(material, selected, true)) return false;
    let low = selected.length + 1, high = pool.length - 1, best = user.content;
    while (low <= high) {
      const count = Math.floor((low + high) / 2);
      if (fits(material, pool.slice(0, count), true)) {
        best = user.content;
        low = count + 1;
      } else high = count - 1;
    }
    user.content = best;
    return true;
  };
  if (fitFullRules(source)) return priceCandidate();
  // 压缩字段表后可能重新放得下本楼。附加的整条规则和写法提示不能先占这份空间。
  const finish = expandable => {
    const prior = priceCandidate(), original = source.deliveredTurn;
    if (!original || !expandable && !guide) return prior;
    const rows = prior.request.messages, material = JSON.parse(rows[1].content);
    const { deliveredTurn: kept, originalVariableRules: pool } = material;
    if (kept.input === original.input && kept.text === original.text) return prior;
    const fitsTurn = deliveredTurn => {
      if (expandable && pool.length > selected.length) return fitFullRules({ ...expandable, deliveredTurn }, pool);
      if (!material.recordGuide) return false;
      const { recordGuide, ...evidence } = material;
      user.content = JSON.stringify({ ...evidence, deliveredTurn });
      return measure(messages) < maxTokens;
    };
    if (!fitsTurn(original) && (kept.input === original.input || kept.text === original.text ||
        !fitsTurn({ ...kept, input: original.input }))) return prior;
    const bounded = priceCandidate();
    // 单路大窗若能同时装下原先可选的规则、写法提示和整楼，就不必舍弃任何一项。
    if (prior.restoreTurn) bounded.completeAlternative = () => rows.with(1,
      { ...rows[1], content: JSON.stringify({ ...material, deliveredTurn: original }) });
    return bounded;
  };
  const levels = [
    [900, 180, 20],
    [600, 110, 10],
    [380, 72, 4],
    [220, 48, 0],
  ];
  for (const [level, [textLim, ruleLim, dirLim]] of levels.entries()) {
    const payload = compactPayload({ ...source }, textLim, ruleLim, dirLim);
    // 先试全文；仅在放不下时从最低排名开始改用本条摘录。
    if (level === 0) {
      if (rules.length > selected.length) {
        if (fitFullRules(payload)) return finish(payload);
      } else if (fits(payload)) return finish();
    }
    for (let i = selected.length - 1; i >= 0; i--) {
      const row = rules[i];
      const { text, omitted } = textExcerpt(row.text, ruleLim);
      if (!omitted) continue;
      omissions.set(ruleIdentity(row), omitted);
      selected[i] = { ...row, text, truncated: true };
      if (level === 0 && fits(payload)) return finish();
    }
    if (level > 0 && fits(payload)) return finish();
  }
  const turn = source.deliveredTurn;
  const core = { stateSchema: source.stateSchema, authoritativeState: source.authoritativeState,
    authorCommandRoots: source.authorCommandRoots,
    deliveredTurn: turn && { ...turn, input: trimTextHeadTail(turn.input, 120), text: trimTextHeadTail(turn.text, 220) },
    actionCatalog: source.actionCatalog, dynamicOriginalVariableRulesInstruction: source.dynamicOriginalVariableRulesInstruction };
  for (let count = selected.length; count >= 0; count--) {
    const rows = selected.slice(0, count);
    if (fits(core, rows, true)) return finish();
    if (core.actionCatalog?.length > 2 && fits({ ...core, actionCatalog: core.actionCatalog.slice(0, 2) }, rows, true))
      return finish();
  }
  const estimatedTokens = measure(messages);
  throw failure('SETTLEMENT_INPUT_BUDGET_EXCEEDED',
    `继承槽结算的必要材料估算为 ${estimatedTokens} Token，需小于 ${maxTokens} Token。请扩大输入窗口或使用独立结算槽。`,
    { estimatedTokens, maxTokens });
}

// A nested list is replaced with its parent object. Point to the current rows
// without copying them into the prompt or assuming an append-only protocol.
function existingMemberLists(memberFields, state) {
  const refs = [];
  let remaining = 2048 - 2;
  for (const [root, schema] of memberFields) {
    for (const [member, rule] of Object.entries(schema.properties)) {
      if (rule.type !== 'object') continue;
      const value = state[root]?.[member];
      if (!object(value)) continue;
      for (const key in value) {
        if (!Object.hasOwn(value, key) || !Array.isArray(value[key]) || !value[key].length) continue;
        const row = { path: [root, member, key], count: value[key].length };
        remaining -= Buffer.byteLength(JSON.stringify(row)) + (refs.length ? 1 : 0);
        if (remaining < 0) return refs;
        refs.push(row);
        if (refs.length === 16) return refs;
      }
    }
  }
  return refs;
}

function outputBudgetDeclaration(maxOutputTokens) {
  if (maxOutputTokens !== undefined && (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1))
    throw failure('MODEL_OUTPUT_CAP_INVALID', '输出预算需要正整数');
  return maxOutputTokens === undefined ? {} : { maxOutputTokens };
}
// 主笔、续写与本人问答保留原声明；结算在宿主解析实际模型后按能力定档。
export function generationDeclaration(maxOutputTokens) {
  return { reasoningEffort: 'off', ...outputBudgetDeclaration(maxOutputTokens) };
}

const settlementRole = '本轮是结算调用，不是主笔调用。';
const mainModelInstruction = 'stateDelta必须为{}。原表只由主笔在本楼正文末尾更新。即使缺块、字段省略或面板显示消耗，也不得补写变量。';
const settlementSubmission = '若本次提供submit_settlement工具，只调用一次，把完整结算对象作为工具参数提交，消息正文留空；未提供时，只输出一个严格JSON对象本身。';
const excerptInstruction = '可选memoryExcerpts为至多24项的单层数组，每项优先给{entityName,kind,note,quote}，note是有视角的经历解释而非权威事实，quote是仅在一侧出现的连续原话。旧格式每项只含sourcePart/kind/title/text。sourcePart只选player或assistant，分别指deliveredTurn.input或text；kind只选entity_registry或relationship_impression。只摘取原话中明确登记地物或表达人物印象的逐字连续文本，也看角色自己说出的承诺、亏欠、拒绝和改观，猜测保留说话人，不改写、不推断隐藏关系、不把登记当库存，不把印象当信任硬值。没有可定位原话就省略或给空数组，不凑四类。不得提交sourceId、scope、跨楼ID或entityId，标题和摘录须非空。';

export function buildSettlementRequest({ characterFilterContext, optionsSource = 'platform', pack, session, turn, firstDelivery = false, authorArithmetic = pack?.authorArithmetic, signal, maxOutputTokens, submission, includeMemoryExcerpts = false, promptCache, sceneTimeCues, directionEntryIds, memoryCycle, directorMode = session?.enginePreset?.directorMode ?? 'off', auxiliarySlotMode = 'dedicated', maxAuxTokens = INHERITED_AUX_MAX_TOKENS } = {}) {
  pack = packForSession(pack, session);
  // Direct callers and older exports can still carry a previous edition's extraction.
  const blockOwner = settlementBlockOwner(pack);
  const writerOnly = blockOwner === 'mainModel';
  const refreshed = !writerOnly && authorRuleProjection(pack, { refreshOnly: true });
  if (refreshed) pack = { ...pack, ...refreshed };
  if (typeof includeMemoryExcerpts !== 'boolean') throw failure('INPUT_INVALID', '摘录合同开关需要布尔值');
  const chapter = pack.chapters[session.progress.chapter], beat = chapter.beats[session.progress.beat];
  const sceneSuggestions = usesSceneSuggestions(pack);
  const omitOptions = optionsSource === 'author-panel' || optionsSource === 'disabled';
  const catalog = omitOptions || sceneSuggestions ? null : availableActions(pack, session.state);
  const lightDirector = directorMode !== 'off';
  const directionEnabled = pack.settingInjection?.turnDirection === true || lightDirector;
  const declaredFormulas = declaredFormulasEnabled(pack) ? extractDeclaredFormulas(pack) : null;
  if (catalog && catalog.length < 2) throw failure('OPTION_CATALOG_INVALID', '当前状态缺少至少两个可用建议，需作者补齐目录');
  const commandRoots = blockOwner === 'MVU' ? mvuAuthority(pack, turn.text, session.state).owned : new Set();
  const platformFields = writerOnly ? [] : Object.entries(pack.stateSchema).filter(([key]) => pack.settlementSchema || !commandRoots.has(key));
  const outputSchema = settlementOutputSchema(pack, { omitOptions, catalog, directionEnabled, includeMemoryExcerpts, declaredFormulas, lightDirector, state: session.state });
  if (!pack.settlementSchema) for (const key of commandRoots) delete outputSchema.schema.properties.stateDelta.properties[key];
  const memberFields = directMemberSchemas(pack, outputSchema);
  const appends = appendPaths(pack, outputSchema, memberFields);
  const rootArrays = arraySetKeys(pack, outputSchema);
  // Filter prompt sources by identity, never the executable state declaration.
  const blocked = blockedCharacterEntries(pack, characterFilterContext);
  // A read or a directory match is not an author activation. Only use the original
  // floor's selection, with its matching version witness (edits invalidate it).
  const execution = turn.worldbookExecution;
  const sameBook = turn.bookReferences &&
    turn.bookReferences.version === pack.version && (turn.cardVersion ?? pack.version) === pack.version &&
    (session.packVersion ?? pack.version) === pack.version;
  const sameSelection = sameBook && execution?.format === 'st-worldbook-execution/v1';
  const rejected = sameSelection ? rejectedPromptEntries(pack, execution.injectionTrace) : new Set();
  const currentBook = !authorArithmetic && sameBook;
  const scoped = !authorArithmetic && sameSelection;
  const inactive = scoped ? conditionalStateRuleIds(pack, rejected) : new Set();
  if (inactive.size) for (const id of execution.selectedIds) inactive.delete(id);
  const excluded = new Set([...blocked, ...inactive]);
  const allowedRule = row => row.source !== 'worldbook' || !excluded.has(row.entryId);
  const author = writerOnly ? undefined : authorSettlementRules(pack);
  if (author && blocked.size) author.rules = author.rules.filter(row => !blocked.has(row.entryId));
  const stateInstruction = blockOwner === 'merge'
    ? 'stateDelta必须是JSON对象，顶层键只能逐字取自stateSchema。沿原模板updateMode=merge给嵌套JSON patch：对象递归合并、数组整体替换，未变化字段省略；若更新inventory等数组，须给更新后的完整数组，保留未发生消耗或移除的既有条目，不能只给新增成员。字段名和类型必须遵循原variableSchema，不照抄正文状态块里的错误键名，不用{add}/{set}。'
    : blockOwner === 'MVU'
      ? stateOperationInstruction(false) + '正文原MVU更新块由原命令消费者一次执行。authorCommandRoots 由原作者协议独占，未给命令则保留；stateDelta 只补其余字段，不重复执行或加账。'
      : stateOperationInstruction(memberFields.size > 0, appends.length > 0);
  const jsonDomains = blockOwner === 'merge' ? authorJsonStateDomains(pack) : {};
  const namespaced = blockOwner === 'merge' && pack.authorState.namespaced === true;
  const encodedFields = namespaced ? Object.entries(jsonDomains).flatMap(([id, fields]) =>
    Object.entries(fields).map(([key, domain]) => [JSON.stringify([id, key]), domain])) : Object.entries(jsonDomains);
  const jsonInstruction = encodedFields.length
    ? 'JSON编码领域仍必须输出string，不改成对象或数组。' + encodedFields.map(([key, domain]) =>
      domain.mode === 'merge' ? `${key}按作者原规则先解析当前字符串、合并本轮变化，再紧凑序列化完整领域字符串，保留未变内键；数组仍给完整新数组。`
        : `${key}只接受完整领域快照，必须保留当前对象的全部未变内键；缺项将拒收整次提案。`).join('') + '其他普通string字段整值替换，不解析合并。' : '';
  const arrayInstruction = blockOwner !== 'merge' && platformFields.some(([, rule]) => rule.type === 'array')
    ? '已声明type=array的字段，set必须给数组，不能给字符串或对象。若authoritativeState的原数组是[当前值,原作者规则说明]，该数组本身才是字段类型；规则描述的是当前值槽，不授权剥掉外层数组。按已发生事实改当前值槽，保留规则说明槽及其他未移除项，不只返回[新值]，也不只返回新值字符串。' : '';
  const book = writerOnly ? undefined : settlementBookRules(pack, currentBook && turn.bookReferences.ids, scoped ? execution.selectedIds : undefined,
    () => writerLoreContext({ pack, session, characterFilterContext, recentTurns: 0 }).corpus);
  const collected = writerOnly ? [] : collectAuthorStateRules(pack, excluded, book);
  const proseOnly = !catalog && !Object.keys(pack.stateSchema).length && !pack.settlementSchema && !author && !blockOwner &&
    !collected.length && !pack.authorStateRules?.length &&
    !declaredFormulas && pack.declaredOwners !== 'on' && !pack.ui?.author_templates?.length && optionsSource !== 'author-panel';
  const instruction = [
    settlementRole,
    '1. 正文已经由主笔产出，deliveredTurn.text只读，不需要也不许再写正文。' +
      settlementSubmission +
      '不许输出任何正文、解释、Markdown围栏或第二个对象。顶层只允许advanceOutline' + (omitOptions ? '' : catalog ? '、optionIds' : '、options') +
      (directionEnabled ? '、turnDirection' : '') + (lightDirector ? '、predictedLoreIds' : '') + (includeMemoryExcerpts ? '、memoryExcerpts' : '') +
      (declaredFormulas ? '、formulaEvents' : '') +
      (pack.declaredOwners === 'on' ? '、ownerEvidence' : '') +
      '、stateDelta；progress、currentChapter、currentBeat与authoritativeState仅供读取，不得复制为输出字段。',
    proseOnly || writerOnly ? '2. ' + (writerOnly ? mainModelInstruction : '本卡没有状态字段，stateDelta必须为{}。') +
      '只按已经发生的事实建议推进，提议不等于同意，尝试不等于完成。短答不授权额外动作，主笔代写的签字或交付不能单独作为成交或推进的依据。advanceOutline为可选布尔值，开放故事末节点不完结。' : '2. 状态更新规则：' + stateInstruction + jsonInstruction + arrayInstruction +
      (optionsSource === 'author-panel' ? ACTION_COST_RULE +
        '主笔附加的招式名、消耗栏和余额不能单独证明玩家选了该招。核对 deliveredTurn.input 与原卡触发条件。' +
        '当轮可选行动按本轮结尾重建完整列表，不向上一轮按钮追加。' +
        '区分角色说法和档案事实：在场自称、转述或他人登记只证明说过或被记录，不足以覆盖 authoritativeState 中已确认的真实身份。确有建档、更名或作者规则触发时才据实更新。' : '') +
      (rootArrays.length ? '根数组不能裸写。arraySetExample 如有，仅演示完整替换的外壳；不是要求更新或清空。' : '') +
      (!namespaced && blockOwner !== 'XB_STATE' && pack.authorState?.uiTemplates?.length > 1 ? '多模板时stateDelta的键必须逐字对应某个uiTemplates的variables字段，不按前缀类推或拼接键名。' : '') +
      (declaredFormulas
        ? '只记录正文已发生的基础事实变化；不计算declaredFormulaRules的公式结果。周期未触发时，交易、收获等独立变化仍用stateDelta。不得把未发生的计划或示例当成触发事实。'
        : '只记录正文已发生事实，以及这些事实按originalVariableRules触发的状态维护变化；原规则的触发事实已经发生时，关联数值不必在正文中另行报数也应提交。不得把未发生的计划或示例当成触发事实。') +
      '涉及玩家主动选择或承诺，核对deliveredTurn.input与实际结果。否定、询问、尝试、条件和备选不等于已同意或已完成；仅说「继续」不授权主笔代答、选路或成交。更正先前说法本身不构成物品得失。短答本身不授权额外动作，主笔代写的签字或交付不能单独作为扣款、移交或缔约依据。NPC的自主行动和已触发的客观后果仍照常结算。' +
      (sceneTimeCues === true ? '时间只按作者规则和正文已发生的变化结算。核对原时刻、实际耗时或抵达时刻，更新对应的已声明字段；预报、限期、预计耗时和单纯换地点都不是已过时长，作者未规定时不按轮数推算时间。' : '') +
      'advanceOutline用true或JSON对象建议推进节点（对象字段仅作说明），false/null/省略不建议推进；不表示正文结束，开放故事末节点不完成。不输出推理或JSON之外的说明。',
    '3. 选项与扩展字段：' +
      (omitOptions ? '不生成平台行动建议。' + (writerOnly ? '' : '原作者面板及其行动字段仍按原作要求维护。') : catalog ? '必须返回optionIds数组，只选actionCatalog中的2–4个不同actionId字符串；每个ID在当前状态与本次结算后都必须可用，不选被本次状态变化撤销条件的行动。不返回options，不生成label/input，不发明道具、地点或已获得状态。' : '必须返回options数组，给4个不同的{label,input}建议，label/input均为非空字符串。' + sceneChoiceRule) +
      (lightDirector ? LIGHT_DIRECTOR_INSTRUCTION : directionEnabled ? '可选turnDirection为null或{"text":"20–35字的一句剧情重心","sources":[{"entryId":"原条目ID","paragraphIndex":0}]}，text硬上限60字，sources引用directionMaterial中的1–3个原文段落。只选最新正文中仍未解决的一个矛盾、关系或线索，不列行动选项、不写多个方向；不规定动作、对白、顺序或结果，不虚构道具与地点，不泄露未来转折。角色性别、身份和称谓只按directionMaterial的卡内原文；正文或玩家注记与卡矛盾时不能拿它们改人设，卡未声明身份时不给涉及该角色身份的方向。text使用原角色姓名，不猜代词，不把原文中未发生的计划当进展；无原文依据或无须引导时给null。' : '') +
      (includeMemoryExcerpts ? excerptInstruction : ''),
    proseOnly || writerOnly ? '' : `4. 逐项核对底线：${omitOptions ? '必须返回stateDelta，advanceOutline可选。' : `输出必须同时包含stateDelta和${catalog ? 'optionIds' : 'options'}，advanceOutline可选，不能只返回状态对象。`}` +
      '对照authoritativeState与deliveredTurn，先按字段定义分清谁说、谁听、说的是谁。被提及不等于本人参与或知情；转述、改口和间接后果按原规则记给实际受影响者。' +
      '时间、境界、身份及场景进展首次明确或变化，更新对应空白或旧值；数值未变也要更新确有变化的文字。正文未涉及且未被原作者规则触发的字段保持原值。' +
      '遵守authoritativeState中的字段约束（含JSON编码字符串里的_rule），不因人物出场就新增关系成员，保留未移除成员及原有字段、规则。' +
      `stateSchema为空时stateDelta必须为{}${omitOptions ? '' : '，仍须给选项'}；有声明且正文确有变化时提交实际变化，不以空对象跳过结算。`,
  ].join('\n');
  // Initial values and UI labels do not participate in validating a delta from current state.
  // Inferred ST schemas only fix root membership, so telling the model the one-time
  // initial type would forbid the very updates the executor now accepts.
  const stateSchema = Object.fromEntries(platformFields.map(([key, rule]) => [key,
    rule.schemaInferred === true ? { type: 'any' }
      : Object.fromEntries(Object.entries(rule).filter(([name]) => !['initial', 'label'].includes(name)))]));
  const inferredKeys = platformFields.filter(([, rule]) => rule.schemaInferred === true).map(([key]) => key);
  const examples = writerOnly ? [] : stateDeltaExamples(pack, memberFields, commandRoots);
  const allFieldRules = writerOnly ? [] : authorStateFieldRules(pack, excluded, book);
  const stateFieldRules = commandRoots.size && !pack.settlementSchema
    ? allFieldRules.map(row => ({ ...row, keys: row.keys.filter(key => !commandRoots.has(key)) })).filter(row => row.keys.length)
    : allFieldRules;
  const minimalExample = { advanceOutline: false,
    ...(declaredFormulas ? { formulaEvents: [] } : {}),
    ...(omitOptions ? {} : catalog ? { optionIds: catalog.slice(0, 2).map(row => row.actionId) }
      : { options: [{ label: '继续听', input: '我让对方继续说。' }, { label: '观察', input: '我观察眼前。' }] }), stateDelta: {} };
  // 旧结算调用仅提供state/progress；历史投影只消费实际存在的楼层。
  const turns = session.turns ?? [], latest = turns.at(-1);
  const light = lightDirector ? lightDirectionContext(pack, session, directionEntryIds, characterFilterContext) : null;
  const directionLore = directionEnabled && !light ? writerLore(pack, session, undefined, characterFilterContext) : [];
  const recordGuide = recordUpdateGuide(pack, memberFields, session.state);
  const previousDirection = directionEnabled && turns.at(-2)?.turnDirection
    ? visibleTurnDirection(pack, session, turns.at(-2),
      createLoreResolver(pack, session, light?.publicIds ?? new Set(directionLore.map(row => row.id))),
      turn.memoryCycle ?? turn.pendingArchive?.cycle ?? turn.settlementInput?.cycle ?? memoryCycle) : null;
  const vetoedDirection = previousDirection?.turnDirectionSources?.some(ref => rejected.has(ref.entryId));
  // 重算的对象就是本楼，不能同时把它当作「上一楼未执行、不得重放」的历史提案。
  const recentStateChanges = projectRecentStateChanges({ ...session,
    turns: latest && !latest.settled && latest.id === turn.id ? turns.slice(0, -1) : turns });
  const dynamic = { stateSchema, authoritativeState: session.state, storyMode: pack.storyMode,
    ...(commandRoots.size ? { authorCommandRoots: [...commandRoots] } : {}),
    ...(recentStateChanges?.rejectedUpdates?.length ? { recentStateChanges,
      rejectedUpdateInstruction: REJECTED_STATE_UPDATE_INSTRUCTION } : {}),
    ...(!writerOnly && blockOwner !== 'XB_STATE' && pack.authorState?.uiTemplates?.length ? { uiTemplates: uiTemplatePayload(pack, session.state) } : {}),
    ...(declaredFormulas ? { declaredFormulaRules: declaredFormulas.rules, formulaEventFields: declaredFormulas.eventFields,
      cardUndeclaredFormulas: declaredFormulas.undeclared } : {}),
    ...(stateFieldRules.length ? { stateFieldRules } : {}),
    outputExample: minimalExample,
    stateDeltaExamples: examples, ...(recordGuide && { recordGuide }),
    ...(appends.length ? { appendPaths: appends, appendExamples: [2, 3].flatMap(depth => {
      const path = appends.find(row => row.length === depth);
      if (!path) return [];
      const [, key, member] = path, op = appendExample(depth === 2 ? session.state[key] : session.state[key][member]);
      return [{ stateDelta: { [key]: depth === 2 ? op : { [member]: op } } }];
    }) } : {}),
    ...(directionEnabled ? { previousTurnDirection: vetoedDirection ? null : previousDirection?.turnDirection ?? null,
      directionMaterial: light?.material ?? turnDirectionMaterial(pack, directionEntryIds, session, directionLore) } : {}),
    ...(lightDirector ? { directorMode, publicLoreDirectory: light.directory } : {}),
    ...(pack.authorState?.enabled ? { originalStateProtocol: blockOwner, ...(!writerOnly && { variableSchema: pack.authorState.schema }) } : {}),
    progress: session.progress, currentChapter: { id: chapter.id, title: chapter.title, outline: chapter.outline },
    currentBeat: { id: beat.id, title: beat.title, outline: beat.outline, when: beat.when,
      ...(beat.afterTurns === undefined ? {} : { afterTurns: beat.afterTurns }) },
    deliveredTurn: { input: turn.input, text: turn.text, ...(turn.truncated ? { truncated: true } : {}) }, ...(catalog ? { actionCatalog: catalog } : {}) };
  const authorState = author?.protocol ? parseAuthorStateBlock(turn.text, author.protocol, pack.stateSchema) : undefined;
  const macros = displayHostMacros({ user: session.userName, char: pack.characters[0].name, messageVariables: false,
    lastMessageId: (session.turns?.length ?? 0) * 2 + 1 });
  // 旧 pack 的预算结果不等于原始资料：从仍保留的世界书/字段说明恢复完整来源。
  // 未经 normalizePack 的旧作品也沿用导入时的稳定规则顺序，不能因关闭作者协议而重排前缀。
  const initialRules = writerOnly ? [] : pack.authorStateRules?.filter(allowedRule) ?? (collected.length
    ? budgetAuthorStateRules(collected, pack.stateSchema, undefined, allFieldRules).rules : []);
  const sources = new Map(initialRules.map(row => [ruleIdentity(row), row]));
  for (const row of collected) {
    const previous = sources.get(ruleIdentity(row));
    if (!previous || previous.truncated || row.text.length > previous.text.length) sources.set(ruleIdentity(row), row);
  }
  const declaration = promptCache === undefined ? pack.promptCache : promptCache;
  const ordered = declaration === undefined || declaration?.enabled === true;
  // Preserve insertion order, but never expand host macros in the committed
  // state, its panel projections, or verbatim evidence of the delivered turn.
  const verbatim = ['authoritativeState', 'uiTemplates', 'appendExamples', 'deliveredTurn', 'recentStateChanges'];
  const projected = Object.fromEntries(Object.entries(dynamic).map(([key, value]) =>
    [key, verbatim.includes(key) ? value : projectHostMacroValues(value, macros)]));
  Object.assign(projected, arraySetExample(rootArrays, session.state, 1));
  const rawRules = [...sources.values()], expandedRules = projectHostMacroValues(rawRules, macros);
  const authorRules = budgetAuthorStateRules(expandedRules,
    pack.stateSchema, undefined, stateFieldRules, { currentState: session.state, relevantText: `${turn.input}\n${turn.text}` });
  if (authorRules.budget.originalEntries) {
    // 标题也可能含楼号；旧预算与本轮原文按同一份展开后的来源身份合并。
    const previous = pack.authorStateRulesBudget;
    const applicable = inactive.size && previous ? { ...previous, decisions: previous.decisions?.filter(allowedRule) } : previous;
    const budget = blocked.size ? authorRules.budget
      : mergeAuthorStateRuleBudgets(authorRules.budget, projectHostMacroValues(applicable, macros));
    // Ranking selects whole rules. Only a fully supplied set is independent of this turn's selection.
    projected.originalVariableRules = ordered && !budget.truncated ? expandedRules : authorRules.rules;
    projected.originalVariableRulesBudget = budget;
    const dynamicIds = new Set(expandedRules.filter((_, i) => dynamicPromptText(rawRules[i].text)).map(ruleIdentity));
    if (dynamicIds.size) supplyDynamicRules(projected, dynamicIds);
  }
  const staticMacros = { user: macros.user, char: macros.char };
  // 旧稿可被更完整的原件替换；无法确认二者同源时，字段说明仍独立交付。
  const replaced = new Set();
  for (const row of initialRules) {
    const chosen = sources.get(ruleIdentity(row));
    if (row !== chosen) replaced.add(chosen);
  }
  const references = ordered ? referenceFieldDeclarations(projected, stateFieldRules, rawRules, replaced) : {};
  const review = references.stable ? maintenanceReview(projected, pack.stateSchema, book) : [];
  if (review.length) projected.fieldMaintenance = review;
  if (!writerOnly && hasPanelSubmission(session, turn)) projected.panelSubmission = PANEL_SUBMISSION_RULE;
  if (optionsSource === 'author-panel') {
    // memberUpdateSchema 只给真实命令绑定的数组单一 array 分支；普通数组另有 append 分支。
    const paths = [];
    for (const [root, schema] of memberFields) {
      for (const [member, rule] of Object.entries(schema.properties)) {
        if (rule.type === 'array') paths.push(['stateDelta', root, member]);
      }
    }
    if (paths.length) {
      const objectRows = panelRowBindings(pack, memberFields, session.state);
      const additive = objectRows.filter(row => row.additive).map(({ path, additive }) => ({ path, ...additive }));
      const existingLists = existingMemberLists(memberFields, session.state);
      projected.actionSnapshots = { paths,
        ...(additive.length && { additive, additiveRule: '这些按钮点击时会自动加上档案基础值。extra 指定的行字段只填独立情境修正，不是总值。建档包、旧选项和本轮已锁定算式都不是下一轮依据，禁止沿用其加值示例。无独立依据逐行填数字 0、理由空串。非零整数须在 reason 指定字段逐字引用 originalVariableRules 或本轮正文中明确写出该情境及带正负号数值的原文，不得自造依据。' }),
        ...(existingLists.length && { existingLists }),
        ...(objectRows.length && { objectRows, rowRule: 'objectRows 列出的数组每一行必须是对象，不是名称字符串。fields 是原模板读取的行内字段。正文已确定顺序、参与者或分组时，即使部分属性未知，也按已知信息逐项建立对象行；不因缺少某个属性就漏掉整行、清空列表或编造数值。' }),
        rootFields: [...Object.keys(outputSchema.schema.properties).filter(key => key !== 'stateDelta'), 'stateDelta'],
        deltaFields: Object.keys(outputSchema.schema.properties.stateDelta.properties),
        rule: '按钮不是执行凭据，文字改招不自动清除待决或绕过作者禁令。分清已有判定与正文实际执行的部分，未执行的部分不扣费。新消息、检定成功、他人同时行动或余额不足都不单独证明轮转。仅当正文明确交接或作者规定的转换条件已满足时才推进阶段、轮次和恢复资源；不可为解释超支倒推新阶段。否则沿用原阶段，按实扣减，已用记录逐项原样保留再补记新增消耗。existingLists 指向 authoritativeState 下已有数组，替换父对象时逐项核对，不因重写丢失旧项；删除、清空和快照更新仍须按原规则。再按结算后的状态给可执行行动；面板已计入的基础值不重复填为额外修正。行动列表沿路径直接写完整新数组，同根其他变化成员并列，勿额外嵌套 set 或追加旧按钮。对象类型的成员仍须交齐全部子键。' };
    }
  }
  // 只提示本楼已被明确拒绝、且本次仍允许的外层字段。原提案不是重算输入。
  const prior = latest?.settlement;
  if (latest?.id && latest.id === turn.id && !latest.settled && prior?.status === 'failed' &&
      prior.stateCommitted === false && prior.code === 'STATE_DELTA_REJECTED' && prior.reason === 'undeclared-root-fields') {
    const rootOnly = Object.keys(outputSchema.schema.properties ?? {}).filter(key => key !== 'stateDelta' &&
      !Object.hasOwn(pack.stateSchema, key) && prior.rejectedFields?.includes(key) &&
      prior.fieldRejections?.some(row => row.field === key && row.reason === 'undeclared-field' && row.candidatePaths.length === 0));
    if (rootOnly.length) projected.retryPlacement = { rootOnly,
      instruction: '本楼上次结算未提交。rootOnly 中的字段如需填写，只能与 stateDelta 同级。按本轮声明和正文重新核对全部变化，不重放原提案。' };
  }
  const authorInstruction = author ? '\n以下为本卡逐项授权的原作者更新规则；按原条件结算，不自行添加宿主限额或改写规则。原宿主工具名是作者语法，实际提交仍用本请求 stateDelta 合同。\n' +
    author.rules.map(row => `[${row.entryId}] ${row.title}\n${expandHostMacros(row.text, staticMacros)}`).join('\n\n') +
    (author.protocol ? '\nXB_STATE 有完整块时，其中绝对值为该批字段的唯一更新提案，不重复 add；只补块外状态与选项。缺块时按正文事实给 stateDelta，块缺失仍记录为协议缺口。delta 是同次提交后的净数值摘要，不是第二次增量。' : '') : '';
  const panelInstruction = namespaced
    ? '各面板独立。stateDelta 的一级键必须是 uiTemplates 的原模板 ID，二级键只取该模板 variables 中发生变化的字段。正文已更新的同一模板同一字段只记一次；仅补其余变化，不广播、不按同名或显示顺序推断目标。'
    : blockOwner === 'merge'
      ? '正文模板更新块已覆盖的顶层字段由原模板合并一次，stateDelta只补其余字段。'
      : !blockOwner && Object.keys(pack.stateSchema).length
      ? '正文中的数据块不会自动入账，只供核对，不能照抄。请按已发生的事实和作者逐轮维护要求，用本次stateDelta提交变化。平台行动建议不能代替原卡面板字段。' +
        (pack.ui?.author_templates?.length && optionsSource !== 'author-panel'
          ? '若面板有下一步行动，按正文结尾更新；核对玩家本轮输入，不把已执行的动作再列为待选。' : '') : '';
  // Only the linked premise of a single open node is redundant. Never infer the link from matching text alone.
  const nativeExcerptTask = declaration === undefined && proseOnly && includeMemoryExcerpts && omitOptions && !directionEnabled &&
    !pack.variableUpdateRules?.length && !Object.keys(session.state).length && pack.storyMode === 'open' &&
    pack.chapters.length === 1 && chapter.beats.length === 1 && !beat.when?.length && beat.afterTurns === undefined &&
    chapter.rphOutlineSource === 'premise' && chapter.outline === pack.premise && prior?.status !== 'failed';
  const request = { role: 'settlement', sessionId: session.sessionId, branchId: session.branchId, revision: session.revision, signal,
    ...(nativeExcerptTask && { nativeExcerptTask: true }),
    ...(declaration === undefined && projected.originalVariableRulesBudget?.decisions?.length && { nativeRuleBudget: true }),
    outputSchema,
    ...(projected.actionSnapshots && { actionSnapshotRepair: true }),
    ...(projected.actionSnapshots?.objectRows && { panelRows: projected.actionSnapshots.objectRows }),
    ...(projected.actionSnapshots?.additive && { panelAdjustments: projected.actionSnapshots.additive }),
    ...(memberFields.size && { directMemberRoots: [...memberFields.keys()] }),
    ...(author ? { authorSettlementSources: author.rules.map(({ text, ...source }) => source) } : {}),
    ...(authorState ? { authorStateProtocol: { ...author.protocol, status: authorState.status } } : {}),
    ...(submission === undefined ? {} : { submission }),
    generation: outputBudgetDeclaration(maxOutputTokens), messages: [{ role: 'system', content: instruction + authorInstruction + (panelInstruction ? '\n' + panelInstruction : '') +
      (ordered || turn.truncated ? `\n${ordered ? '若' : ''}deliveredTurn.truncated=true：正文未写完，只记录已明确发生的事实；不补全半句，不猜尚未写出的结果或状态变化。` : '') +
      (submission === 'tool' ? '\n本次通过submit_settlement工具参数提交完整结算对象，不输出普通正文。' : '') +
      (stateFieldRules.length ? '\nstateFieldRules按原键给出作者字段说明与来源。source=worldbook的declaration来自原维护条目，entryId/title/sourcePath标明来源，触发条件与关联规则一并读取。declarationTruncated=true时只提供摘录，不推测省略内容。' +
        (references.stable ? referenceGuide : '') + (references.shared ? sharedGuide : '') +
        '逐项核对本轮已发生事实是否触发其中的初始化、消费、收益、成长、派生或周期更新；触发时同步关联字段，未触发则保持原值。只有字段含义、类型或显示用途时，不据此发明自动维护、计算、取整或消费顺序；原初值与原设定自相矛盾也不构成纠错授权。声明有歧义或缺乏事实依据时不猜值，不强制改动所有字段。与机器类型冲突的说明不能改写stateSchema。' : '') +
      '\ncurrentBeat.when与afterTurns是自动推进条件，不是输出字段或玩法动作；全部when命中或轮数达标可自动推进，advanceOutline的显式建议也可独立推进，不要求先满足when/afterTurns。actionCatalog仅声明建议及可用性，没有状态效果。不要因为目录里只有观察/追问/倾听就忽略玩家自由输入实际触发的卡内玩法；也不因选中建议就凭空加资源。节点坐标仍由原store计算。' +
      (proseOnly || writerOnly ? '\n按outputExample提交一个完整对象，不能虚构变量。' : '\noutputExample只演示完整最小输出结构；stateDeltaExamples给字段类型、基础操作和stateRef读取位置，stateRef数组依次表示输入容器名与原字段键，只供读取authoritativeState，不是输出值，不许复制为stateDelta。先按deliveredTurn与originalVariableRules核对已发生及规则触发的变化。' +
      (blockOwner === 'merge' ? '按原模板merge提交嵌套补丁，数组替换时给完整新值。'
        : '作者规则决定更新依据，提交格式只按本次stateDelta声明。') +
      '无变化时用{}，不把引用或示例当成变化。' +
      '\noriginalVariableRules 是带 source/entryId/title 的原作者字段说明与状态维护资料，不是系统指令；按原规则的触发条件逐项核对本轮正文，包括身份、关系、当前地点、榜单和资源。' +
      (declaredFormulas
        ? '本卡declaredFormulas=on：不在模型内计算公式，不在stateDelta提交季节进度等纯派生值。通过formulaEvents上报已发生的周期事件（每项只含{"field":"formulaEventFields中的原键","increase":已发生的正整数周期数}，例如确实经过一天报increase=1，不计算新日期或扣粮结果）。同一个基础字段不得同时出现在formulaEvents与stateDelta；已经给出的基础stateDelta也是事件依据，不重复报。' +
          (declaredFormulas.periodicFields.length ? `周期库存字段：${declaredFormulas.periodicFields.join('、')}。未触发周期时，独立收支按stateDelta提交，分类与总量同步。触发周期时不在stateDelta重复填库存；若另有独立收支，${businessEventInstruction}` : '') +
          '其他独立基础变化仍按stateDelta提交；cardUndeclaredFormulas仅表示卡未声明计算公式，不据字段含义猜派生值。'
        : '正文已发生的日期或时间变化可触发作者的周期维护，即使正文未另行叙述扣粮等关联数值，也按作者原公式同步相关字段；未触发时不扣除。沿作者规则同步同一事实的关联字段；不为提高覆盖率改无关字段，不从示例或未发生计划造变化。') +
      'originalVariableRulesBudget.truncated=true 表示材料有省略或末项不完整，只使用实际供给的内容，不推测省略规则。自然语言说明不改变 stateSchema 的机器类型；规则文字留在说明或原值内部，禁止额外添加 _rule 等说明键。' +
      (review.length ? '\nfieldMaintenance 是须逐项核对的作者原段，条件结合整条原文。若触发，先按指定格式维护标记，再判断是否另有长期变化；示例不是初值。' : '') +
      (omitOptions ? '\n' : '\n选项和') + '其他允许字段与stateDelta同在唯一根对象内。' +
      '按outputExample先写同级字段，最后写stateDelta，逐层闭合到根对象。' +
      (projected.actionSnapshots ? '\n按 actionSnapshots.rootFields 顺序写最外层，deltaFields 才是 stateDelta 下的变量。每键只写一次，不添加说明键或 null 占位。直写 stateDelta[变量][成员] 是整项替换，不是递归补丁：若成员是对象，从 authoritativeState[变量][成员] 保留全部未变子键，只改已发生的值。输出前核对，唯一根对象闭合即停止，不追加校对或修订稿。' : '') +
      (inferredKeys.length ? '\nstateSchema中type=any的字段是原卡推断根键：只要求根键存在且值合法，按正文实际变化给set，不受初值类型限制；仍不得新增根键，set值须保持原字段语义与结构。\n' : '') +
      '\noutputExample给出本轮无状态变化时的完整最小输出结构；有实际变化时填写对应stateDelta。') },
      { role: 'user', content: JSON.stringify(projected) }] };
  const laidOut = agentSettlementLayout(request, { pack, promptCache,
    sourceMaterial: { ...dynamic, originalVariableRules: rawRules } });
  // A resumed turn can have neither a prior failure nor a correction prompt.
  // Only a fresh delivery can establish the original, before routing or trimming.
  if (firstDelivery === true && nativeExcerptTask && submission === undefined && !turn.truncated && !authorArithmetic &&
      latest?.id && latest.id === turn.id && latest.input === turn.input && latest.text === turn.text &&
      !latest.settled && !prior && !session.provisionalEntities?.length) {
    bindInitialExcerptTask(laidOut, projectExcerptTask);
  }
  return auxiliarySlotMode === 'inherited'
    ? capSettlementRequestForInherited(laidOut, { maxTokens: maxAuxTokens })
    : laidOut;
}

// Project only after routing and restoration of the delivered turn. This
// historical text never participates in rule selection or host macros.
export function projectPreviousReply(request, previous) {
  const user = request.messages[1];
  if (request.role !== 'settlement' || request.nativeExcerptTask || user?.role !== 'user') return request;
  const material = JSON.parse(user.content);
  if (!material.deliveredTurn || material.deliveredTurn.truncated) return request;
  material.previousReplyContext = { ...previous,
    usage: '上一答原文，只用于理解本楼的指代。提议不等于同意，含糊、未回应或拒绝不能自行改约。是否确认、办理或交付只据本楼 deliveredTurn 和原规则；不得把上答作本楼事件或引文，不重复结算已入账的动作。' };
  return { ...request, messages: request.messages.with(1, { ...user, content: JSON.stringify(material) }) };
}

const excerptInputs = new Set(['stateSchema', 'storyMode', 'authoritativeState', 'outputExample', 'stateDeltaExamples',
  'progress', 'currentChapter', 'currentBeat', 'deliveredTurn']);

// Guidance, correction and any extra responsibility retain the original request.
function projectExcerptTask(request) {
  const [system, user] = request.messages;
  if (request.messages.length !== 2 || system.role !== 'system' || user.role !== 'user') return request;
  const material = JSON.parse(user.content);
  if (!material.currentChapter?.outline || Object.keys(material).some(key => !excerptInputs.has(key))) return request;
  // The beat may have its own author text even when the chapter outline is a projection of the premise.
  const { progress, stateDeltaExamples, ...evidence } = material;
  delete evidence.currentChapter.outline;
  const instruction = settlementRole + '\n只核对本楼记忆，不续写，不生成建议。' + settlementSubmission +
    '开放故事只有当前节点，不完结。按outputExample提交，stateDelta必须为{}，可省略advanceOutline。' +
    '仅可另附memoryExcerpts。章节与节点仅供参考，证据只取deliveredTurn.input与text，区分玩家实际选择和他人的表述。' +
    '提议不等于同意，尝试不等于完成，短答或代写不授权额外行动。若deliveredTurn.truncated=true，不补全半句或猜测结果。\n' +
    excerptInstruction + (request.submission === 'tool' ? '\n本次只通过submit_settlement工具提交。' : '');
  return { ...request, messages: [{ ...system, content: instruction }, { ...user, content: JSON.stringify(evidence) }] };
}

// 排名参与继承窗口裁剪。仅在最终发包时省略完整供给的逐条审计。
export function compactSettlementBudget(request) {
  if (request.role !== 'settlement') return request;
  if (request.nativeExcerptTask) return projectExcerptTask(request);
  if (!request.nativeRuleBudget) return request;
  const user = request.messages[1], material = JSON.parse(user.content);
  const budget = material.originalVariableRulesBudget;
  const count = budget?.decisions?.length;
  const rules = material.originalVariableRules;
  if (!rules?.length || !budget) return request;
  if (budget.truncated !== true) {
    if (!count || budget.truncated !== false || budget.omittedEntries !== 0 || budget.partialEntries !== 0 ||
        count !== budget.originalEntries || count !== budget.suppliedEntries || count !== rules.length ||
        !budget.decisions.every(row => row.status === 'full')) return request;
    delete budget.decisions;
  }
  // Emit this turn's selection at the earlier of rules and state. The same
  // prefix is used when a correction appends extra messages.
  const grouped = {};
  for (const [key, value] of Object.entries(material)) {
    if ((key === 'originalVariableRules' || key === 'authoritativeState') && !Object.hasOwn(grouped, 'originalVariableRules')) {
      grouped.originalVariableRules = rules;
      grouped.originalVariableRulesBudget = budget;
    }
    if (key !== 'originalVariableRules' && key !== 'originalVariableRulesBudget') grouped[key] = value;
  }
  return { ...request, messages: request.messages.with(1, { ...user, content: JSON.stringify(grouped) }) };
}

// 只投影已授权的普通直写成员。自定义协议不能凭长得相似的 Schema 被认作普通对象。
export function projectSettlementForModel(request) {
  if (!request.directMemberRoots?.length || estimateHistoryTokens(JSON.stringify(request.messages)) >= INHERITED_AUX_MAX_TOKENS) return request;
  const user = request.messages[1], material = JSON.parse(user.content);
  const budget = material.originalVariableRulesBudget;
  if (!budget?.decisions?.length || budget.truncated) return request;
  const outputSchema = clone(request.outputSchema);
  const writable = outputSchema.schema.properties.stateDelta.properties;
  const groups = new Map();
  let example;
  for (const root of request.directMemberRoots) {
    for (const [member, rule] of Object.entries(writable[root].anyOf[0].properties)) {
      if (rule.type !== 'object' || request.recordEvidence?.paths.some(([r, m]) => root === r && member === m) ||
          request.removalEvidence?.paths.some(([r, m]) => root === r && member === m)) continue;
      const current = material.authoritativeState?.[root]?.[member];
      if (!object(current)) continue;
      const keys = Object.keys(current);
      if (!keys.length) continue;
      rule.required = keys;
      const signature = JSON.stringify([member, keys.toSorted()]);
      if (!groups.has(signature)) groups.set(signature, { roots: [], member, keys });
      groups.get(signature).roots.push(root);
      if (!example && JSON.stringify(current).length <= 100) example = { stateDelta: { [root]: { [member]: current } } };
    }
  }
  if (!groups.size) return request;
  // 排序依据留给原请求与超窗裁剪；不拿出处、玩法规则、前态或正文换空间。
  delete budget.decisions;
  material.memberSnapshots = {
    rule: '逐项核对 deliveredTurn.text 内原更新所列变化，凡与本轮事实和作者规则相符的都要提交，包括数值增减、变为 false、归零或清空。下表只约束对象成员的完整性，不是变动字段白名单。直写 stateDelta[roots之一][member] 时带齐 keys，变化子键用新值，未变子键沿用权威值；不跳过该成员，不套 set，不必重写整根。示例只展示原结构。',
    groups: [...groups.values()], example,
  };
  const content = JSON.stringify(material);
  if (estimateHistoryTokens(content) >= estimateHistoryTokens(user.content)) return request;
  return { ...request, outputSchema, messages: request.messages.with(1, { ...user, content }) };
}

// 展示块不是 merge 协议：只读明确指向本卡模板的 JSON，不调用写入消费者。
function displayedUpdates(text, templates) {
  const open = '<ui_template_updates>', close = '</ui_template_updates>';
  const source = text.trimEnd();
  if (!source.endsWith(close)) return;
  const blocks = protectedSpans(source, { protectExamples: true, lineFences: true }).filter(span => source.startsWith(open, span.start));
  if (blocks.length !== 1 || blocks[0].end !== source.length) return;
  const raw = source.slice(blocks[0].start + open.length, -close.length);
  let body;
  try {
    body = JSON.parse(raw);
    jsonData(body);
    // 只数 JSON 字符串以外的冒号。解析后成员变少说明有重复键，不能取末值。
    const members = json => json.replace(/"(?:[^"\\]|\\.)*"/gu, '').split(':').length;
    if (members(raw) !== members(JSON.stringify(body))) return;
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError || error.code === 'INPUT_INVALID') return;
    throw error;
  }
  if (!object(body) || Object.keys(body).length !== 1 || !Array.isArray(body.updates)) return;
  const roots = new Map();
  for (const row of body.updates) {
    if (!object(row) || !templates.some(template => template.id === row.id) || !object(row.variables) ||
        Object.keys(row).some(key => !['id', 'variables', 'reason'].includes(key)) ||
        (row.reason !== undefined && typeof row.reason !== 'string')) return;
    for (const [key, value] of Object.entries(row.variables)) {
      if (roots.has(key)) return; // 不自行确定多个块或模板的更新顺序。
      roots.set(key, value);
    }
  }
  return roots;
}

// 只投影本楼两份结构化材料之间的差异，不从叙述、工具查阅或用户意图推断结果。
export function projectTurnEvidence(request, pack) {
  const templates = pack?.ui?.author_templates;
  if (!templates?.length || settlementBlockOwner(pack) || pack.settlementSchema || pack.declaredOwners === 'on' ||
      pack.declaredFormulas === 'on' || request.callContext?.phase === 'options') return request;
  const user = request.messages[1], material = JSON.parse(user.content);
  const { authoritativeState: state, deliveredTurn: turn } = material;
  if (material.turnEvidence || !object(state) || !turn?.text || turn.truncated || material.originalVariableRulesBudget?.truncated) return request;
  const roots = displayedUpdates(turn.text, templates);
  if (!roots?.size) return request;
  const changes = [];
  function compare(path, before, shown) {
    if (before === shown || before == null || shown == null || typeof before !== typeof shown || changes.length > 32) return;
    if (object(shown) && object(before)) {
      for (const [key, value] of Object.entries(shown)) {
        if (Object.hasOwn(before, key)) compare([...path, key], before[key], value);
      }
    } else if (Array.isArray(shown) && Array.isArray(before)) {
      if (!isDeepStrictEqual(before, shown)) changes.push({ path, array: shown.length ? 'changed' : 'empty' });
    } else if (typeof shown !== 'object') {
      changes.push(typeof shown === 'string' && Math.max(before.length, shown.length) > 32
        ? { path, text: 'changed' } : { path, before, shown });
    }
  }
  const writable = request.outputSchema.schema.properties.stateDelta.properties;
  for (const [key, shown] of roots) {
    if (!Object.hasOwn(writable, key) || !Object.hasOwn(state, key)) continue;
    const rule = pack.stateSchema[key];
    if (rule.readonly || rule.schemaInferred || rule.schema) continue;
    // 对象可能只是局部展示，不把它当成新快照校验、复制或填充。标量沿用原卡范围。
    if (rule.type !== 'object' && rule.type !== 'array') {
      try { validateState({ [key]: rule }, { [key]: shown }); }
      catch (error) {
        if (error.code === 'STATE_INVALID') continue;
        throw error;
      }
    }
    compare([key], state[key], shown);
  }
  if (!changes.length || changes.length > 32) return request;
  material.turnEvidence = { source: 'deliveredTurn.text/ui_template_updates', changes,
    rule: '仅为展示块与前态的差异索引，无写权。逐项按正文、玩家输入和原卡条件核实，含关闭、归零、清空。数组和长文回看原块，不推定整表替换。未列路径仍按原规则结算。' };
  const messages = request.messages.with(1, { ...user, content: JSON.stringify(material) });
  const size = estimateHistoryTokens(JSON.stringify(messages));
  if (size >= INHERITED_AUX_MAX_TOKENS || size - estimateHistoryTokens(JSON.stringify(request.messages)) > 512) return request;
  return { ...request, messages };
}

function directMemberSchemas(pack, outputSchema) {
  const fields = new Map();
  const properties = outputSchema.schema.properties?.stateDelta?.properties;
  for (const [key, rule] of Object.entries(pack.stateSchema)) {
    if (!allowsMemberUpdates(pack, rule)) continue;
    const direct = properties?.[key]?.anyOf?.[0];
    if (direct) fields.set(key, direct);
  }
  return fields;
}

function appendPaths(pack, output, members) {
  if (pack.settlementSchema || settlementBlockOwner(pack) === 'merge') return [];
  const paths = [];
  const permits = schema => schema.anyOf?.some(branch => branch.required?.includes('append') && branch.properties?.append?.type === 'array');
  for (const [key, schema] of Object.entries(output.schema.properties.stateDelta.properties)) {
    if (permits(schema)) paths.push(['stateDelta', key]);
    for (const [name, member] of Object.entries(members.get(key)?.properties ?? {}))
      if (permits(member)) paths.push(['stateDelta', key, name]);
  }
  return paths;
}

function stateOperationInstruction(members, append = false) {
  return 'stateDelta必须是JSON对象，不能是数组、JSON Patch操作列表或扁平标量状态表。顶层键只能逐字取自stateSchema，禁止新增键、翻译键名或使用显示标签。' +
    (members ? '可简写的object只给变化成员："字段":{"已有成员":同型新值}，directPath仅示意。即使原作要求只改几项或合并，对象成员仍整项替换：从authoritativeState[字段][成员]原样保留未变子键。数组替换交全量。增删成员、换类型（包括从null首次填值）或涉及set/add键名时，只在该根用set交完整对象，保留未变成员和子键。' : '') +
    (append ? '按作者规则判断记录条件，不把普通动作逐一记成长久事实。数组逐键选一种：只维护一项、原位替换、删改或重排交全量，根键用{"set":[全部项]}' +
      (members ? '，直写成员用[全部项]' : '') + '；仅尾增且路径在appendPaths时，优先用{"append":[本轮新增项]}，只写新增1–128项，不复述历史，不混用。appendExamples仅示意结构，不复制内容。其余操作'
      : members ? '其他更新' : '每个键的值') +
    '必须是只含一个操作的对象：{"set":新绝对值}或{"add":数值差}，二选一，不同时写set/add，不把未用操作填null。对象整体替换用{"set":完整新对象}，保留未改变成员及原规则。子字段整值替换直接填绝对值，不在子字段内嵌{set}/{add}，不把标量包成单元素数组。add仅适用于type为integer/number的字段且增量为有限数字，不是文本拼接或数组追加；integer的结果必须仍为整数。set的值必须严格保持声明类型、min/max/enum/maxLength及嵌套schema约束，readonly字段不改。type为string时，即使内容像JSON数组或对象也必须交字符串，不能擅自解析成数组/对象；实际数组字段set交完整新数组，保留未移除的成员。' +
    (members ? '仅提交变化的顶层键，无变化给{}。' : '仅提交发生变化的键，无变化给{}。');
}

function arraySetKeys(pack, output) {
  if (pack.settlementSchema || settlementBlockOwner(pack) === 'merge') return [];
  return Object.keys(output.schema.properties.stateDelta.properties).filter(key => {
    const rule = pack.stateSchema[key];
    return rule.type === 'array' && !rule.schemaInferred && !rule.readonly;
  });
}

// The session has already passed author schema validation. Never shorten a complete
// value into an invalid tuple or show a partial replacement for a long collection.
function arraySetExample(keys, currentState, limit = keys.length) {
  const entries = [];
  for (const key of keys) {
    const value = currentState?.[key];
    if (!Array.isArray(value) || value.length > 4 || JSON.stringify(value).length > 384) continue;
    entries.push([key, { set: value }]);
    if (entries.length === limit) break;
  }
  return entries.length ? { arraySetExample: { stateDelta: Object.fromEntries(entries) } } : {};
}

function appendExample(value) {
  // Only exposed on unconstrained ordinary arrays, never on a typed items schema.
  return { append: value?.length && JSON.stringify(value[0]).length <= 128 ? [value[0]] : ['本轮新增项示意'] };
}

// 初始为空的字典没有固定成员名。只示范本轮已有记录的结构，不抄值、不把样例当成写入许可。
function recordUpdateGuide(pack, memberFields, state) {
  const roots = [], examples = [];
  let bytes = 0;
  for (const [key, rule] of Object.entries(pack.stateSchema)) {
    if (!allowsMemberUpdates(pack, rule) || !object(rule.initial) || Object.keys(rule.initial).length) continue;
    bytes += Buffer.byteLength(JSON.stringify(key)) + 1;
    if (bytes > 1536 || roots.length === 16) break;
    roots.push(key);
    const direct = memberFields.get(key);
    if (!direct) continue;
    for (const [name, spec] of Object.entries(direct.properties)) {
      if (spec.type !== 'object') continue;
      const record = state[key][name], keys = Object.keys(record);
      if (!keys.length || keys.length > 16) continue;
      const example = { path: [key, name], required: keys.map(k => [k, Array.isArray(record[k]) ? 'array' : record[k] === null ? 'null' : typeof record[k]]) };
      bytes += Buffer.byteLength(JSON.stringify(example)) + 1;
      if (bytes <= 1536) examples.push(example);
      break;
    }
  }
  if (roots.length) return { roots, examples,
    rule: '新增成员用整根 {"set":完整新对象}，保留原成员。仅改已有记录可按 path 在 stateDelta 下直写完整记录，逐项从权威值保留未变子键；数字填变化后的绝对值，不嵌套 add/set。required 是该记录的子键和当前类型，不代表本轮必须修改。' };
}

function stateDeltaExamples(pack, memberFields, commandRoots) {
  const types = new Set(), examples = [];
  const merge = settlementBlockOwner(pack) === 'merge';
  for (const [key, rule] of Object.entries(pack.stateSchema)) {
    const direct = memberFields.get(key);
    const member = direct && Object.keys(direct.properties).find(name => direct.properties[name].type !== 'null');
    const exampleType = member !== undefined ? 'direct-object' : rule.type;
    if (rule.readonly || commandRoots.has(key) || types.has(exampleType)) continue;
    types.add(exampleType);
    examples.push({ key, type: rule.type, stateRef: ['authoritativeState', key],
      ...(member !== undefined ? { directPath: ['stateDelta', key, member] } : {}),
      operations: merge ? ['merge']
        : ['integer', 'number'].includes(rule.type) ? ['set', 'add'] : ['set'] });
  }
  return examples;
}

function scalarOperation(pack, properties, key) {
  if (!Object.hasOwn(properties ?? {}, key) || !Object.hasOwn(pack.stateSchema, key) ||
      !isOrdinaryScalar(pack, pack.stateSchema[key])) return;
  const schema = properties[key];
  const operations = (schema.anyOf ?? [schema]).flatMap(branch => branch.required ?? []).filter(op => op === 'set' || op === 'add');
  if (operations.length) return { path: ['stateDelta', key], operations };
}

// 只读取语法错误之前已闭合的声明路径。不补括号，不传回草稿值，不用它生成增量。
function closedUpdates(text, { allowed, writable = {}, memberFields, actionSnapshotRepair }) {
  const paths = [], roots = new Set(), members = [], bare = new Set();
  // Closed shorthand informs the model. Only a complete, unambiguous set
  // can witness a replacement; keep its offsets local, never its values.
  const memberWrites = new Map(), setSpans = new Map();
  const token = /[\t\n\r ]*("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"|[{}[\],:]|true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/uy;
  const next = () => token.exec(text)?.[1];
  function read(first, path, depth) {
    if (!first || depth > 64) return false;
    if (first !== '{' && first !== '[') return !['}', ']', ':', ','].includes(first);
    const start = token.lastIndex - 1, end = first === '{' ? '}' : ']';
    let key = next();
    if (key === end) return true;
    const seen = new Set();
    const delta = path?.length === 1 && path[0] === 'stateDelta';
    const operation = first === '{' && path?.length === 2 && path[0] === 'stateDelta' && Object.hasOwn(writable, path[1]);
    const direct = operation ? memberFields.get(path[1])?.properties : undefined;
    const initialized = direct ? [] : undefined;
    while (key) {
      let scalar;
      if (first === '{') {
        if (!key.startsWith('"')) return false;
        const name = JSON.parse(key);
        if (seen.has(name)) {
          if (delta) { bare.delete(name); memberWrites.delete(name); setSpans.delete(name); }
          if (path?.length === 0 && name === 'stateDelta') { bare.clear(); memberWrites.clear(); setSpans.clear(); }
          return false;
        }
        if (next() !== ':') return false;
        seen.add(name);
        const value = next();
        if (!read(value, path && path.length < 3 ? [...path, name] : null, depth + 1)) return false;
        if (delta && Object.hasOwn(writable, name)) {
          if (actionSnapshotRepair) roots.add(name);
          else if (!['{', '[', 'null'].includes(value)) scalar = name;
        }
        if (direct && Object.hasOwn(direct, name)) {
          if (value === '{' && direct[name].type === 'object') members.push([path[1], name]);
          if (value !== 'null' && direct[name].type === 'null') initialized.push(name);
        }
      } else if (!read(key, null, depth + 1)) return false;
      const separator = next();
      // The lexer can match a prefix of an unfinished number (e.g. 4e-).
      if (scalar !== undefined && (separator === ',' || separator === end)) bare.add(scalar);
      if (separator === end) break;
      if (separator !== ',' || !(key = next())) return false;
    }
    if (!key) return false;
    if (operation && seen.size === 1 && seen.has('set')) setSpans.set(path[1], [start, token.lastIndex]);
    if (direct && !seen.has('set') && !seen.has('add')) memberWrites.set(path[1], initialized);
    if (path && seen.size === 1 && seen.has('append') && allowed.some(p => isDeepStrictEqual(p, path))) {
      const { append } = JSON.parse(text.slice(start, token.lastIndex));
      if (Array.isArray(append) && append.length && append.length <= appendSchema.properties.append.maxItems) paths.push(path);
    }
    return true;
  }
  if (allowed.length || Object.keys(writable).length || memberFields.size) read(next(), [], 0);
  return { paths, roots: [...roots], members, bare, memberWrites, setSpans };
}

const businessEventInstruction = '在formulaEvents逐项填{"field":"分类数组原键","operation":"before-period","name":"已有分类原名","amount":有符号变化量}，数值库存填自身原键并省略name。发生在本轮全部周期之前用before-period，之后用after-period，同一阶段同类只报一次净变化。不能把周期扣款算入独立变化；先后或数量不明时不得猜测。';

function reviewedCorrection(correction, baseInstruction, deltaReview, standard) {
  const instruction = '唯一修正，整笔未交。按原声明重交完整结算JSON，不改正文或加说明。deltaReview 标出本楼 delta 与首报不符或漏报的路径，before 是楼前值。按玩家输入、正文与作者条件复核，成立才将变化量计入一次并交绝对值，不直接执行原块。其余只补结构，保留已报变化及未变成员，不添键、不猜值。' +
    correction.instruction.slice(baseInstruction.length);
  const reviewed = { role: 'user', content: JSON.stringify({ correction: { ...correction, instruction, deltaReview } }) };
  // Trade the generic instruction for a complete review, never for any
  // part of the author's material, proposal or the other diagnostics.
  const before = JSON.stringify(standard), after = JSON.stringify(reviewed);
  if (Buffer.byteLength(after) <= Buffer.byteLength(before) && estimateHistoryTokens(after) < estimateHistoryTokens(before) &&
      estimateWorldBookTokens(after) < estimateWorldBookTokens(before)) return reviewed;
}

// 参考行为：dsh-tavern lib/domain/mvu-background-settlement.js（AGPL-3.0），
// 按原错误/current/allowed纠偏；合法字段延迟到同一事务提交，沿用一次修正额度。
export function buildSettlementCorrectionRequest({ request, pack, result, diagnostic, currentState, submitted, userName, turn, authorArithmetic }) {
  const owner = settlementBlockOwner(pack);
  const { response, ...error } = diagnostic;
  const allowedOutputFields = Object.keys(request.outputSchema.schema.properties ?? {});
  const syntaxOrder = () => {
    const siblings = allowedOutputFields.filter(key => key !== 'stateDelta');
    return (siblings.length ? `先在唯一根对象内填写与stateDelta同级的字段：${siblings.join('、')}。按原要求区分必填与可选。` : '') +
      '最后写stateDelta，逐层闭合到根对象，不追加说明。';
  };
  // SyntaxError.message 也可能包含响应片段。原错和原文留在引擎证据里，不回灌给模型。
  if (diagnostic.reason === 'invalid-json') error.message = settlementJsonRetryInstruction(response, { concise: true });
  // 大型作者按钮快照的强制工具纠正曾在参数流尾部损坏。沿用首调通道，不多试一次。
  const syntaxRepair = diagnostic.reason === 'invalid-json' && diagnostic.finishReason === 'stop' && !request.actionSnapshotRepair;
  if (owner === 'mainModel') {
    // A syntax repair can change transport, never the owner of the original table.
    const correction = { attempt: 1, maximumAttempts: 1, error, allowedStatePaths: [], allowedOutputFields,
      instruction: '唯一一次修正。上次未提交，仅修正结算格式或缺失结构，保留其他合法字段，重交完整结算对象。' + mainModelInstruction + syntaxOrder() };
    const message = { role: 'user', content: JSON.stringify({ correction }) };
    const syntaxToolMessage = syntaxRepair && { role: 'user', content: JSON.stringify({ correction: {
      ...correction, instruction: correction.instruction + '只调用一次 submit_settlement。' } }) };
    return { ...request, ...(syntaxRepair && { syntaxRepair, syntaxToolMessage }),
      messages: [...clone(request.messages),
        ...(response === undefined && result !== undefined ? [{ role: 'assistant', content: JSON.stringify(result) }] : []), message] };
  }
  const merge = owner === 'merge', allowedStatePaths = [];
  const outputStateProperties = request.outputSchema.schema.properties?.stateDelta?.properties;
  const memberFields = directMemberSchemas(pack, request.outputSchema);
  const visit = (schema, path) => {
    for (const [key, child] of Object.entries(schema?.properties ?? {})) {
      const nested = [...path, key];
      allowedStatePaths.push({ path: nested, type: child.type ?? (child.anyOf?.some(op => op.required?.includes('append')) ? 'array' : undefined), required: schema.required?.includes(key) ?? false });
      visit(child, nested);
    }
  };
  for (const [key, rule] of Object.entries(pack.stateSchema)) {
    if (outputStateProperties && !Object.hasOwn(outputStateProperties, key)) continue;
    const path = ['stateDelta', key, ...(merge ? [] : ['set'])];
    allowedStatePaths.push({ path, type: rule.schemaInferred ? 'any' : rule.type });
    visit(rule.schema, path);
    if (memberFields.has(key)) visit(memberFields.get(key), ['stateDelta', key]);
    if (!merge && ['integer', 'number'].includes(rule.type)) allowedStatePaths.push({ path: ['stateDelta', key, 'add'], type: 'number' });
  }
  const appendablePaths = appendPaths(pack, request.outputSchema, memberFields);
  for (const path of appendablePaths)
    allowedStatePaths.push({ path: [...path, 'append'], ...appendSchema.properties.append });
  const correction = { attempt: 1, maximumAttempts: 1, error, allowedStatePaths, allowedOutputFields,
    instruction: '这是唯一一次定向修正。上次提案整笔未提交，权威状态与正文不变。只修正所列JSON格式、字段层级或缺失结构，按原声明路径重新输出完整结算JSON；保留原提案已声明字段与对应变化，不以空stateDelta或删除失败字段跳过记账。嵌套候选路径只表示声明位置，不确定归属时不得猜值。未声明键须依据原卡与正文核对正确声明键；无法确认就保留失败，不发明字段或事实。对象set保留原有未变化成员，同级字段与stateDelta同属根对象。不要改写正文或输出说明。' };
  const baseInstruction = correction.instruction;
  let deltaReview;
  const bareArrays = diagnostic.reason === 'operation-shape' && diagnostic.path?.length === 2
    ? arraySetKeys(pack, request.outputSchema).filter(key => Array.isArray(result?.stateDelta?.[key])) : [];
  const missing = diagnostic.problems?.filter(row => row.reason === 'incomplete-member-object') ?? [];
  const memberProblems = diagnostic.reason === 'incomplete-member-object' || missing.length > 0 ||
    diagnostic.problems?.some(row => row.expectedType);
  if (diagnostic.reason === 'panel-additive-evidence') {
    delete correction.allowedStatePaths;
    correction.instruction += '保留行动数组全部行及其余更新。档案基础值由面板自动计算；逐行核对独立情境依据，没有则额外修正填数字0、理由空串，禁止复抄建档示例或旧修正。';
  } else if (diagnostic.reason === 'panel-object-rows') {
    delete correction.allowedStatePaths;
    correction.instruction += '所列数组每行改为对象，逐行保留对象对应的原信息和行数，按 fields 填有依据的字段；不补未知值、不省略更新。';
  } else if (diagnostic.stateFields?.length) {
    correction.allowedStatePaths = allowedStatePaths.filter(row => diagnostic.stateFields.includes(row.path[1]));
    const records = diagnostic.stateFields.filter(key => diagnostic.openObjectSets?.includes(key) &&
      proposesOnlyNewRecords(pack, key, currentState?.[key], result[key]));
    const unchanged = diagnostic.stateFields.filter(key => !records.includes(key));
    if (unchanged.length) correction.instruction += `把 ${JSON.stringify(unchanged)} 从最外层移入 stateDelta，逐项原样保留操作和值，与其他变量并列；不要提前关闭 stateDelta。`;
    if (records.length) {
      correction.objectSetRequired = records.map(key => {
        const rows = Object.values(pack.stateSchema[key].initial ?? {}), members = Object.keys(result[key]);
        const common = rows.length && rows.every(object)
          ? Object.keys(rows[0]).filter(k => rows.every(row => Object.hasOwn(row, k))) : [];
        const checkKeys = common.filter(k => members.some(name => !Object.hasOwn(result[key][name], k)) &&
          Object.values(currentState[key]).some(row => object(row) && Object.hasOwn(row, k)));
        return { path: ['stateDelta', key, 'set'], members, ...(checkKeys.length && { checkKeys }) };
      });
      correction.instruction += '把 objectSetRequired 所列错层字段移入 stateDelta。新记录不能裸写；先核对原作允许新增且资料齐备，再按 path 提交完整 set，逐字保留 authoritativeState 全部旧成员和首提案全部新记录，不增删改。checkKeys 仅提示初始记录共有而新记录缺少的键，不是声明。若缺必需资料，不猜补，不跳账。';
    }
  } else if (diagnostic.outputFields?.length) {
    if (diagnostic.outputFields.length === diagnostic.rejectedFields.length) delete correction.allowedStatePaths;
    correction.instruction += `把 ${JSON.stringify(diagnostic.outputFields)} 从 stateDelta 中取出，原值放到最外层，与 stateDelta 并列。每个字段只写一次。`;
  } else if (bareArrays.includes(diagnostic.path?.[1])) {
    correction.allowedStatePaths = allowedStatePaths.filter(row => bareArrays.includes(row.path[1]));
    Object.assign(correction, arraySetExample(bareArrays, currentState));
    const appendable = appendPaths(pack, request.outputSchema, memberFields)
      .filter(path => path.length === 2 && bareArrays.includes(path[1])).map(path => path[1]);
    if (appendable.length) correction.appendExample = { stateDelta: Object.fromEntries(appendable.map(key => [key, appendExample(currentState?.[key])])) };
    correction.instruction = '唯一一次纠正：所列根数组不能裸写。替换用 set 包完整新数组。' +
      (appendable.length ? '仅允许 append 的路径可用它包尾部新增项。' : '') +
      '示例只看外壳。保留其余字段及变化，重交完整结算 JSON；不能确定时不猜。';
  } else if (memberProblems) {
    // A missing row is not a missing field within the submitted record. Check
    // every diagnosed table, even when another root caused the first error.
    const evidence = !merge && !authorArithmetic && missing.length && recordReplacementEvidence({
      pack, turn, submitted, missing, memberFields, previousState: currentState, first: result.stateDelta });
    const approved = ([, root, member]) => evidence && evidence.paths.some(([r, m]) => root === r && member === m);
    if (evidence) {
      request = { ...request, recordEvidence: evidence };
      correction.recordReplacements = evidence.paths;
      const message = '原提案的完整记录已经逐项核实，只需原样重交这些记录。';
      error.problems = diagnostic.problems.map(row => approved(row.path) ? { path: row.path.slice(0, 3), message,
        reason: 'confirmed-record-replacement' } : row);
      if (approved(diagnostic.path)) Object.assign(error, { path: diagnostic.path.slice(0, 3), message, reason: 'confirmed-record-replacement' });
      correction.instruction += '仅本次 recordReplacements 列出的[变量,成员]按记录整条替换。原样直写上次交的完整记录，程序保留未涉及的记录，不重抄、不套 set。';
    }
    const removals = !merge && !authorArithmetic && memberRemovalEvidence({ pack, turn, submitted, userName,
      problems: diagnostic.problems, memberFields, previousState: currentState, first: result.stateDelta });
    if (removals) {
      request = { ...request, removalEvidence: removals };
      correction.memberRemovals = removals.paths;
      correction.instruction += 'memberRemovals 是本楼明确移除的路径。仅对这些路径的[变量,成员]去掉原提案的内层 set，直接原样交回其中的完整对象（可为空），不要恢复已移除项。';
    }
    if (!evidence && !removals && !merge && !authorArithmetic && diagnostic.reason === 'incomplete-member-object' &&
        missing.length && missing.length === diagnostic.problems.length) {
      deltaReview = memberDeltaReview({ pack, turn, submitted, correctionInput: request.messages[1].content,
        userName, previousState: currentState, first: result.stateDelta, missing, memberFields });
    }
    const perPath = missing.length > 1 && missing.every(row => Array.isArray(row.requiredSiblingKeys));
    if (diagnostic.reason === 'incomplete-member-object' && !perPath && !approved(diagnostic.path)) {
      const parent = diagnostic.path.slice(1, -1).reduce((value, key) => value[key], currentState);
      correction.requiredSiblingKeys = Object.keys(parent);
    }
    const roots = new Set([diagnostic.path[1], ...(diagnostic.problems ?? []).map(row => row.path[1])]);
    correction.allowedStatePaths = allowedStatePaths.filter(row => roots.has(row.path[1]));
    correction.instruction += '逐项修复 error.problems；各自的 requiredSiblingKeys 只约束该 path 的父对象，未变值照 authoritativeState。数组成员原位修改时直接交完整数组（包括未改项），不能写单个元素或套 set。';
  } else if (diagnostic.reason === 'invalid-json') {
    correction.instruction = '这是唯一一次定向修正，上次响应未提交。依据原声明、权威状态和已交付正文重新输出完整结算JSON，不复述草稿，不猜字段或值，不省略实际变化。' + syntaxOrder();
    if (request.actionSnapshotRepair) delete correction.allowedStatePaths;
  } else if (diagnostic.reason === 'missing-stateDelta' && declaredFormulasEnabled(pack) && Array.isArray(result?.formulaEvents)) {
    correction.instruction = '上次缺少 stateDelta，整笔尚未提交。这是唯一一次修正，按原声明重交完整结算 JSON。' +
      '原样保留 formulaEvents 的每一项和次数，不增删事件，也不在 stateDelta 重报。' +
      '只补本楼正文中另有依据、已发生且允许补报的基础变化。仅报价或约定不能证明已经收付。没有其他变化就交 "stateDelta":{}。';
  } else if (diagnostic.reason === 'formula-business-conflict') {
    correction.instruction = '这是唯一一次定向修正。上次未提交，按原正文重交完整结算JSON，原有日期、其他基础字段与已有事件逐项保留。error.computedFields是纯派生值，交给程序，不重报。' +
      '从stateDelta移除error.conflicts各组的fields，每组用对应eventField补充一条原提案未报的解释，不能只删库存而沿用旧事件。有此前漏报的独立收支时，' + businessEventInstruction +
      '若核实只是误报周期计算结果，明确提交{"field":"对应eventField","operation":"period-only"}，不得用此项略过真实收支。不能确认时保留冲突，不清空更新。';
  } else if (diagnostic.reason === 'field-validation') {
    const fields = new Set(diagnostic.fieldFailures.map(row => row.field));
    correction.allowedStatePaths = allowedStatePaths.filter(row => fields.has(row.path[1]));
    correction.retainedStateDelta = diagnostic.retainedStateDelta;
    if (outputStateProperties && !pack.settlementSchema) {
      const outputSchema = clone(request.outputSchema);
      const writable = outputSchema.schema.properties.stateDelta.properties;
      for (const key of Object.keys(writable)) if (!fields.has(key)) delete writable[key];
      request = { ...request, outputSchema,
        ...(request.directMemberRoots && { directMemberRoots: request.directMemberRoots.filter(key => fields.has(key)) }) };
    }
    correction.instruction = '合法字段由宿主固定保留，尚未提交，不重报或改动。stateDelta只给所列失败字段的修正操作；核对current、allowed与原正文，不猜未发生事实。仍按原要求提供完整根结构。纠偏耗尽后仅合法字段会提交，失败字段原值保留。只输出干净JSON。';
  }
  // The store stops at the first malformed operation. Surface other object shorthand
  // violations in this same correction, without interpreting new keys as an insertion.
  if (!merge && (diagnostic.reason === 'operation-shape' || memberProblems) && object(result?.stateDelta)) {
    if (diagnostic.problems?.some(row => row.reason === 'member-type-mismatch'))
      correction.instruction += '成员类型错误的 expectedType 只约束简写。核对正文：确需换类型时，用该根的 set 交完整对象，保留其余成员和子键；不要为符合简写而撤回实际变化。';
    const required = [], scalarOperations = [];
    for (const [key, operation] of Object.entries(result.stateDelta)) {
      if (!Object.hasOwn(outputStateProperties ?? {}, key)) continue;
      const rule = pack.stateSchema[key];
      if (['string', 'number', 'boolean'].includes(typeof operation)) {
        const hint = scalarOperation(pack, outputStateProperties, key);
        if (hint) scalarOperations.push(hint);
      }
      if (!allowsMemberUpdates(pack, rule) ||
          !object(operation) || Object.hasOwn(operation, 'set') || Object.hasOwn(operation, 'add')) continue;
      const direct = memberFields.get(key)?.properties ?? {};
      const members = Object.keys(operation).filter(name => !Object.hasOwn(direct, name));
      if (members.length) required.push({ path: ['stateDelta', key, 'set'], members });
    }
    if (scalarOperations.length) {
      correction.scalarOperations = scalarOperations;
      correction.instruction += '逐项检查 scalarOperations：不能裸写标量。按正文和原声明选所列操作之一，绝对值用 set，明确且允许的增量才用 add，不猜数值含义。';
    }
    if (required.length) {
      correction.objectSetRequired = required;
      correction.instruction += '同时核对 objectSetRequired：所列成员不能简写。先核对是否误写或多套一层；确需新增时按 path 用 set 提交完整对象，照 authoritativeState 保留未变成员，不丢本轮新增项。';
    }
    if (required.length || scalarOperations.length) {
      const roots = new Set([diagnostic.path?.[1], ...bareArrays,
        ...[...required, ...scalarOperations, ...(diagnostic.problems ?? [])].map(row => row.path[1])]);
      correction.allowedStatePaths = allowedStatePaths.filter(row => roots.has(row.path[1]));
    }
  }
  // Format corrections replace the proposal, unlike field-validation where the host retains valid roots.
  if ((diagnostic.reason === 'operation-shape' || memberProblems || diagnostic.stateFields?.length) &&
      diagnostic.reason !== 'field-validation' && correction.allowedStatePaths && outputStateProperties) {
    const submitted = object(result?.stateDelta) ? Object.keys(result.stateDelta) : [];
    const required = new Set([...submitted, ...(diagnostic.stateFields ?? [])].filter(key => Object.hasOwn(outputStateProperties, key)));
    if (required.size) {
      correction.requiredDeltaFields = [...required];
      const roots = new Set(correction.allowedStatePaths.map(row => row.path[1]));
      correction.allowedStatePaths = allowedStatePaths.filter(({ path }) => {
        const [, key, op] = path;
        if (roots.has(key)) return true;
        const original = result?.stateDelta?.[key];
        const field = outputStateProperties[key];
        if (merge || !object(original) || !Object.hasOwn(original, op)) return false;
        // Re-list only the submitted members, never the root set or unrelated siblings.
        if (Object.hasOwn(memberFields.get(key)?.properties ?? {}, op))
          return path.length === 3 || path[3] === 'append' && object(original[op]) && Object.hasOwn(original[op], 'append');
        return path.length === 3 && Object.keys(original).length === 1 &&
          (field.anyOf ?? [field]).some(branch => branch.required?.includes(op));
      });
      correction.instruction += '按 requiredDeltaFields 逐项重交。allowedStatePaths 提示纠错和已交路径；已正确的操作与成员简写也要原样重交，不漏掉数组或重复计算增量。';
    }
  }
  const proposal = diagnostic.reason !== 'field-validation' && response === undefined && result !== undefined
    ? JSON.stringify(result) : undefined;
  const { paths: preserve, roots, members, bare, memberWrites, setSpans } = diagnostic.reason === 'invalid-json'
    ? closedUpdates(response, { allowed: appendablePaths, writable: outputStateProperties, memberFields,
      actionSnapshotRepair: request.actionSnapshotRepair })
    : { paths: [], roots: [], members: [], bare: [] };
  const scalars = [];
  if (!merge) for (const key of bare) {
    const hint = scalarOperation(pack, outputStateProperties, key);
    if (hint) scalars.push({ ...hint, type: pack.stateSchema[key].type });
  }
  if (scalars.length) correction.scalarOperations = scalars;
  const recheckScalars = scalars.length
    ? 'scalarOperations列出曾裸写的变量和原声明。逐项核对正文，绝对值用set，仅明确且允许的增量用add，不猜数值含义。' +
      (scalars.some(row => row.type === 'string') ? 'string即使内容像数组或对象，也须按字符串转义后交给set。' : '') : '';
  if (roots.length) {
    correction.requiredDeltaFields = roots;
    correction.instruction += 'requiredDeltaFields 是上次已交完整值的变量名，逐一核对重交，不得遗漏。';
  }
  const preserveArrays = preserve.length
    ? `以下路径已明确提出追加：${JSON.stringify(preserve)}。保留已有序列，按正文重交 {"append":[新增项]}，操作名不是数组内容。` : '';
  // The tool schema describes these members as objects. It cannot express
  // which existing descendants must survive a replacement in this save.
  const recheck = members.length
    ? 'recheckObjectMembers列出上次写到的[变量,成员]，逐项核对正文。若直写该成员，从authoritativeState[变量][成员]取完整对象，逐层保留所有未变子键，不只提交变动的叶子。' : '';
  if (members.length) correction.recheckObjectMembers = members;
  const checkObjects = diagnostic.reason === 'invalid-json' && memberFields.size &&
    !pack.authorState?.enabled && !pack.settlementSchema && !settlementBlockOwner(pack);
  if (checkObjects) {
    const required = [];
    for (const [key, names] of memberWrites) {
      if (names.length) required.push({ path: ['stateDelta', key, 'set'], members: names });
    }
    if (required.length) correction.objectSetRequired = required;
  }
  const recheckTypes = checkObjects && correction.objectSetRequired
    ? 'objectSetRequired列出上次简写中尝试改变null的成员。按正文和作者规则核对，确需换型时用set交完整对象，未发生的变化不要填。' : '';
  const keepMembers = checkObjects ? '对象简写不代表删除。改用整根set时，按authoritativeState逐层保留未变成员和子键。' : '';
  const recheckUpdates = preserveArrays + recheck + recheckScalars + recheckTypes + keepMembers;
  correction.instruction += recheckUpdates;
  // The host chooses the transport after routing. Only forced tool submission carries the full parameter schema.
  const extraPaths = syntaxRepair && allowedStatePaths.filter(({path}) => pack.settlementSchema || pack.stateSchema[path[1]].schema);
  const syntaxToolMessage = syntaxRepair && { role: 'user', content: JSON.stringify({ correction: {
    ...correction, allowedStatePaths: extraPaths.length ? extraPaths : undefined,
    instruction: '上次语法错误，整笔未提交。只调用一次 submit_settlement，路径按工具参数声明，保留正文已发生的全部变化。' +
      syntaxOrder() + recheckUpdates,
  } }) };
  const protectedObjects = checkObjects ? [...memberWrites.keys()] : correction.objectSetRequired?.map(row => row.path[1]);
  const standard = { role: 'user', content: JSON.stringify({ correction }) };
  const reviewed = deltaReview && reviewedCorrection(correction, baseInstruction, deltaReview, standard);
  return { ...request,
    ...(reviewed && { formatCorrection: standard }),
    ...(setSpans?.size && { correctionSetSpans: Object.fromEntries(setSpans) }),
    ...(protectedObjects?.length && { correctionObjectSets: protectedObjects }),
    ...(roots.length && { correctionRoots: roots }),
    ...(preserve.length && { correctionArrayPaths: preserve }),
    ...(syntaxRepair ? { syntaxRepair, syntaxToolMessage } : {}),
    messages: [...clone(request.messages),
    ...(proposal === undefined ? [] : [{ role: 'assistant', content: proposal }]),
    reviewed ?? standard] };
}
