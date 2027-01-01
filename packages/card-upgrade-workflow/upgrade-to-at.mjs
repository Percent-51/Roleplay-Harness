import { analyzeStCard, normalizeStCardInput, plainCardText } from './analyze-st-card.mjs';
import { normalizeAgentTavernIntake } from '../agent-tavern-runtime/card-intake.mjs';
import { normalizePack, validateRuleAdoption } from '../agent-tavern-runtime/pack.mjs';
import { extractDeclaredFormulas } from '../agent-tavern-runtime/declared-formulas.mjs';
import { extractDeclaredOwners } from '../agent-tavern-runtime/declared-owners.mjs';
import { previewWorkshopTriggers } from '../compatibility/workshop-semantics.mjs';

function stripLegacyBoilerplate(text) {
  return plainCardText(text)
    .replace(/<\/?gametxt\b[^>]*>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function deriveKeywords(entry) {
  if (entry.keys.length > 0) return entry.keys;
  const fromComment = entry.comment
    .split(/[\s,，、/|·—:-]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  if (fromComment.length > 0) return fromComment.slice(0, 4);
  const cjk = (entry.content.match(/[\u4e00-\u9fa5]{2,5}/g) || []).slice(0, 3);
  return cjk.length > 0 ? [...new Set(cjk)] : [entry.comment || '设定'];
}

function tryParseJson(raw) {
  const text = String(raw || '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

/**
 * Upgrade a legacy SillyTavern card into a slim, clean Agent-Tavern native card.
 * Works both deterministically (0-model) and with an optional injected `runModel`.
 */
export async function upgradeStCardToAt(rawCard, { runModel, signal, preserveOriginalLore = true } = {}) {
  const analysis = analyzeStCard(rawCard);
  const src = normalizeStCardInput(rawCard);

  // 1. Clean & deduplicate worldbook entries for AT BM25 + keyword recall
  const seen = new Map();
  const cleanedEntries = [];
  let droppedDuplicates = 0;
  let repairedKeywords = 0;
  for (const entry of src.worldbookEntries) {
    const cleanedContent = stripLegacyBoilerplate(entry.content);
    if (!cleanedContent) continue;
    const sig = JSON.stringify([cleanedContent, entry.constant, entry.enabled, entry.secondaryKeys,
      entry.selective, entry.order, entry.position, entry.extensions]);
    const keys = entry.constant || !entry.enabled ? entry.keys : deriveKeywords(entry);
    const previous = seen.get(sig);
    if (previous) {
      previous.key = previous.keys = [...new Set([...previous.keys, ...keys])];
      droppedDuplicates++;
      continue;
    }
    if (entry.enabled && !entry.constant && entry.keys.length === 0) repairedKeywords++;
    cleanedEntries.push({
      uid: cleanedEntries.length,
      comment: entry.comment || keys[0] || `条目 ${cleanedEntries.length + 1}`,
      key: keys,
      keys,
      keysecondary: entry.secondaryKeys,
      secondary_keys: entry.secondaryKeys,
      content: cleanedContent,
      constant: entry.constant,
      selective: entry.selective ?? entry.secondaryKeys.length > 0,
      order: entry.order,
      insertion_order: entry.order,
      position: entry.position,
      extensions: entry.extensions,
      enabled: entry.enabled,
    });
    seen.set(sig, cleanedEntries.at(-1));
  }

  let description = stripLegacyBoilerplate(src.description);
  let personality = stripLegacyBoilerplate(src.personality);
  let scenario = stripLegacyBoilerplate(src.scenario);
  let systemPrompt = stripLegacyBoilerplate(src.systemPrompt);
  const firstMes = stripLegacyBoilerplate(src.firstMes) || `${src.name} 抬眼望向你。`;
  const alternateGreetings = src.alternateGreetings.map(stripLegacyBoilerplate).filter(Boolean);

  // Remove old prompt-injection wrappers while preserving real style/narrative guidance
  const cleanInstructions = value => value.split('\n')
    .filter(line => !/(?:jailbreak|system\s+override|ignore\s+all\s+previous)/i.test(line)).join('\n').trim();
  systemPrompt = cleanInstructions(systemPrompt);

  const warnings = [];
  let usedModel = false;

  // 2. Optional AI slimming pass (never loses original lore; falls back cleanly on error)
  if (typeof runModel === 'function') {
    try {
      const prompt = [
        `请将以下老酒馆角色卡精炼为 Agent-Tavern 原生高质量设定，严禁编造或删失关键设定事实${preserveOriginalLore ? '（必须保留核心关系与世界观）' : ''}。`,
        '仅输出合法 JSON：{"description":"...","personality":"...","scenario":"...","writingGuidance":"..."}',
        JSON.stringify({ name: src.name, description, personality, scenario, systemPrompt }),
      ].join('\n\n');
      const res = await runModel({
        system: '你是角色卡精炼编辑，擅长去除冗余提示词噪音、保留高密度人物性格与场景张力。只返回 JSON。',
        prompt,
        signal,
      });
      const parsed = tryParseJson(typeof res === 'string' ? res : res?.text);
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.description === 'string' && parsed.description.trim()) description = parsed.description.trim();
        if (typeof parsed.personality === 'string' && parsed.personality.trim()) personality = parsed.personality.trim();
        if (typeof parsed.scenario === 'string' && parsed.scenario.trim()) scenario = parsed.scenario.trim();
        if (typeof parsed.writingGuidance === 'string' && parsed.writingGuidance.trim()) systemPrompt = parsed.writingGuidance.trim();
        usedModel = true;
      } else {
        warnings.push('AI 精炼输出未能解析为合法 JSON，已自动保留 0 模型清洗版结果');
      }
    } catch (error) {
      warnings.push(`AI 精炼调用失败（${error?.message || '未知错误'}），已自动回退为 0 模型清洗版结果`);
    }
  }

  const upgradedCard = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: src.name,
      description,
      personality,
      scenario,
      first_mes: firstMes,
      mes_example: stripLegacyBoilerplate(src.mesExample),
      system_prompt: systemPrompt,
      post_history_instructions: cleanInstructions(stripLegacyBoilerplate(src.postHistoryInstructions)),
      creator_notes: src.creatorNotes
        ? `${src.creatorNotes}\n\n[由工坊原生重构至 Agent-Tavern 格式]`
        : '[由工坊原生重构至 Agent-Tavern 格式]',
      tags: [...new Set([...src.tags, 'at-upgraded'])],
      alternate_greetings: alternateGreetings,
      character_book: {
        name: src.worldbookName,
        entries: cleanedEntries,
      },
      extensions: {
        atNative: {
          upgradedFrom: src.spec,
          version: 1,
        },
      },
    },
  };

  const afterAnalysis = analyzeStCard(upgradedCard);
  return {
    card: upgradedCard,
    worldbook: upgradedCard.data.character_book,
    report: {
      target: 'agent-tavern',
      usedModel,
      beforeCoreTokens: analysis.coreTokens,
      afterCoreTokens: afterAnalysis.coreTokens,
      savedCoreTokens: Math.max(0, analysis.coreTokens - afterAnalysis.coreTokens),
      droppedDuplicates,
      repairedKeywords,
      preservedGreetings: 1 + alternateGreetings.length,
      preserved: { worldbook: cleanedEntries.length, greetings: alternateGreetings.length + Number(!!stripLegacyBoilerplate(src.firstMes)) },
      rewritten: { droppedDuplicates, repairedKeywords, cleanedInstructions: true, generatedOpening: !stripLegacyBoilerplate(src.firstMes) },
      unsupported: { regex: analysis.regexCount, helper: analysis.helperCount, note: '清洗版不移植脚本、复杂触发条件和变量协议；增强规则请用原卡预览。' },
      warnings,
    },
  };
}

// Use the unmodified carrier: removing markup before intake would also erase author declarations.
export function previewAtRules(rawCard, { workId, groups = [] }) {
  const analysis = analyzeStCard(rawCard);
  const { pack: original, sourceFamily, differences } = normalizeAgentTavernIntake({ input: rawCard, id: workId });
  if (sourceFamily === 'native') throw new TypeError('请选择 ST 原卡');
  const formulas = extractDeclaredFormulas(original), owners = extractDeclaredOwners(original);
  const triggers = previewWorkshopTriggers(original.stCompatibility.worldbook);
  const candidates = { formulas: formulas.rules.length, owners: owners.groups.length,
    workshopTriggers: triggers?.regexEntries ?? 0, joinRanges: triggers?.joins ?? 0 };
  if (!Array.isArray(groups) || new Set(groups).size !== groups.length || groups.some(group =>
    typeof group !== 'string' || !Object.hasOwn(candidates, group) || !candidates[group]) ||
    groups.includes('joinRanges') && !groups.includes('workshopTriggers'))
    throw Object.assign(new Error('所选规则缺少来源或前置条件'), { code: 'CARD_UPGRADE_RULES' });
  const pack = normalizePack({ ...original,
    ...(groups.includes('formulas') && { declaredFormulas: 'on' }),
    ...(groups.includes('owners') && { declaredOwners: 'on' }),
    ...(groups.includes('workshopTriggers') && { workshopSemantics: { enabled: true, repairSplitQuantifiers: groups.includes('joinRanges') } }),
  });
  validateRuleAdoption(pack);
  return { pack, report: { target: 'agent-tavern', workId, usedModel: false, format: pack.format,
    preserved: { sourceFamily, worldbook: pack.stCompatibility.worldbook.entries.length, greetings: pack.openings.length,
      stateFields: Object.keys(pack.stateSchema).length },
    rewritten: { candidates, enabled: [...groups], formulas: formulas.rules, owners: owners.groups, triggers },
    unsupported: { rejectedFormulas: formulas.rejected, rejectedOwners: owners.rejected, differences,
      regex: analysis.regexCount, helper: analysis.helperCount, note: '保留兼容材料，未将脚本或模板推断为硬规则，未授予任何执行权限。' } } };
}
