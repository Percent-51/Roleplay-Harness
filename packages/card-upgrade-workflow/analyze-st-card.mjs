/**
 * Read-only structural analyzer for SillyTavern V2/V3 character cards.
 * Note: Legacy ST cards already run directly on ST/AT without conversion;
 * this analyzer powers the optional Workshop AI upgrade workflow.
 */

import { visibleAuthorText } from '../compatibility/html-author-panels.mjs';

const MVU_OR_SCRIPT_RE = /<\s*(?:UpdateVariable|Analysis|JSONPatch|script|iframe|style)\b|<%[\s\S]*?%>/i;
const PROMPT_NOISE_RE = /(?:write\s+next\s+reply|do\s+not\s+break\s+character|system\s+override|jailbreak|nsfw\s+allowed)/i;

function estimateTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  let cjk = 0;
  let ascii = 0;
  for (const ch of s) {
    if (ch.codePointAt(0) < 0x80) ascii++;
    else cjk++;
  }
  return cjk + Math.ceil(ascii / 4);
}

const enabled = item => item?.enabled !== false && item?.disable !== true && item?.disabled !== true;

export function normalizeStCardInput(rawCard, { activeScriptsOnly = false } = {}) {
  if (!rawCard || typeof rawCard !== 'object') {
    throw Object.assign(new TypeError('角色卡输入须为对象'), { code: 'CARD_UPGRADE_INVALID_INPUT' });
  }
  const data = rawCard.data && typeof rawCard.data === 'object' ? rawCard.data : rawCard;
  const name = String(data.name || rawCard.name || '').trim();
  if (!name) {
    throw Object.assign(new Error('角色卡缺少角色名称 (name)'), { code: 'CARD_UPGRADE_MISSING_NAME' });
  }
  const bookRaw = [data.character_book, rawCard.character_book, data.worldbook, rawCard.worldbook]
    .find((candidate) => candidate && typeof candidate === 'object') || null;
  const rawEntries = bookRaw
    ? (Array.isArray(bookRaw) ? bookRaw : (Array.isArray(bookRaw.entries) ? bookRaw.entries : Object.values(bookRaw.entries || {})))
    : [];
  const entries = rawEntries
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry, idx) => ({
      uid: entry.uid ?? entry.id ?? idx,
      comment: String(entry.comment || entry.name || '').trim(),
      keys: Array.isArray(entry.keys)
        ? entry.keys.map((k) => String(k || '').trim()).filter(Boolean)
        : Array.isArray(entry.key)
          ? entry.key.map((k) => String(k || '').trim()).filter(Boolean)
          : [],
      secondaryKeys: Array.isArray(entry.secondary_keys)
        ? entry.secondary_keys.map((k) => String(k || '').trim()).filter(Boolean)
        : Array.isArray(entry.keysecondary)
          ? entry.keysecondary.map((k) => String(k || '').trim()).filter(Boolean)
          : [],
      content: String(entry.content || '').trim(),
      constant: Boolean(entry.constant),
      enabled: entry.enabled !== false && entry.disable !== true && entry.disabled !== true,
      selective: entry.selective,
      position: entry.position ?? 0,
      extensions: structuredClone(entry.extensions ?? {}),
      order: Number.isFinite(Number(entry.insertion_order ?? entry.order))
        ? Number(entry.insertion_order ?? entry.order)
        : 100,
    }));

  const alternateGreetings = Array.isArray(data.alternate_greetings)
    ? data.alternate_greetings.map((g) => String(g || '').trim()).filter(Boolean)
    : [];

  const rawRegex = [data.extensions?.regex_scripts, rawCard.extensions?.regex_scripts, data.regex_scripts, rawCard.regex_scripts, data.regex, rawCard.regex]
    .find((candidate) => Array.isArray(candidate) && candidate.length > 0)
    ?? (Array.isArray(data.extensions?.regex_scripts) ? data.extensions.regex_scripts : []);
  const regexScripts = rawRegex.filter((r) => r && typeof r === 'object');
  const helperRaw = data.extensions?.tavern_helper ?? rawCard.extensions?.tavern_helper ?? data.tavernHelper ?? rawCard.tavernHelper;
  const helperScripts = [];
  function collectScripts(nodes) {
    for (const item of nodes ?? []) {
      if (activeScriptsOnly && !enabled(item)) continue;
      if (Array.isArray(item)) collectScripts(item[0] === 'scripts' ? item.slice(1) : item);
      else if (Array.isArray(item?.scripts)) collectScripts(item.scripts);
      else if (item && ['object', 'string'].includes(typeof item)) helperScripts.push(item);
    }
  }
  const helperRows = Array.isArray(helperRaw) ? helperRaw : Array.isArray(helperRaw?.scripts) ? helperRaw.scripts : [];
  if (activeScriptsOnly && helperRows.some(row => Array.isArray(row) && row[0] === 'scripts')) {
    // Older cards store unrelated variable/configuration pairs alongside the scripts tuple.
    collectScripts(helperRows.filter(row => Array.isArray(row) && row[0] === 'scripts'));
  } else if (!activeScriptsOnly || enabled(helperRaw)) collectScripts(helperRows);

  return {
    spec: String(rawCard.spec || 'chara_card_v2'),
    specVersion: String(rawCard.spec_version || '2.0'),
    name,
    description: String(data.description || '').trim(),
    personality: String(data.personality || '').trim(),
    scenario: String(data.scenario || '').trim(),
    firstMes: String(data.first_mes || '').trim(),
    mesExample: String(data.mes_example || '').trim(),
    systemPrompt: String(data.system_prompt || '').trim(),
    postHistoryInstructions: String(data.post_history_instructions || '').trim(),
    creatorNotes: String(data.creator_notes || '').trim(),
    tags: Array.isArray(data.tags) ? data.tags.map((t) => String(t || '').trim()).filter(Boolean) : [],
    alternateGreetings,
    worldbookName: String(bookRaw?.name || `${name} 世界书`).trim(),
    worldbookEntries: entries,
    regexScripts,
    helperScripts,
  };
}

function directPlayPreview(rawCard, card) {
  const data = rawCard.data ?? rawCard;
  const author = [data.creator, data.author, rawCard.creator, rawCard.author]
    .find(value => typeof value === 'string' && value.trim());
  const source = card.description || (typeof data.synopsis === 'string' ? data.synopsis : '');
  const text = visibleAuthorText(plainCardText(source)).replace(/data:[\w.+/-]*;base64,[a-z\d+/]+=*/gi, ' ').trim();
  // Avoid allocating a code point array for the entire card.
  const description = Array.from(text.slice(0, 6000)).slice(0, 3000).join('');
  return {
    title: card.name, author: author?.trim() ?? '', description, tags: card.tags,
    worldbookEntries: card.worldbookEntries.length, regexCount: card.regexScripts.length,
    openingCount: Number(Boolean(card.firstMes)) + card.alternateGreetings.length,
  };
}

// Engine choice concerns fidelity today; the workshop recommendation concerns a future rewrite.
export function recommendDirectPlay(rawCard) {
  const card = normalizeStCardInput(rawCard, { activeScriptsOnly: true });
  const preview = directPlayPreview(rawCard, card);
  const entries = card.worldbookEntries.filter(enabled);
  const regex = card.regexScripts.filter(enabled);
  const sources = [card.description, card.personality, card.scenario, card.firstMes, card.mesExample,
    card.systemPrompt, card.postHistoryInstructions, ...card.alternateGreetings, ...entries.map(e => e.content),
    ...regex.map(r => r.replaceString ?? r.replacement ?? '')];
  const features = {
    interactive: sources.some(s => /<\s*(?:script|iframe|form|canvas|button|input|html)\b|\bon(?:click|change|submit)\s*=/i.test(s) ||
      (/<style\b/i.test(s) && /<(?:div|section|main)\b[^>]*\b(?:class|id)=/i.test(s))),
    dynamicState: sources.some(s => /<\s*(?:UpdateVariable|JSONPatch|StatusPlaceHolderImpl)\b|<%[\s\S]*?%>|\b(?:get|set)MessageVar(?:iable)?s?\s*\(|\b_\.(?:set|add|insert|remove)\s*\(/i.test(s)),
    scripts: card.helperScripts.some(item => {
      const s = item.type === 'script' && item.value ? item.value : item;
      return enabled(s) && (typeof s === 'string' ? [s] : [s.content,s.code,s.script,s.url]).some(v => typeof v === 'string' && v.trim());
    }),
    worldbookEntries: entries.length,
  };
  const reasons = [features.interactive && '交互面板', features.dynamicState && '动态变量模板', features.scripts && '扩展脚本'].filter(Boolean);
  if (reasons.length) return { runtimeId:'sillytavern', features, preview,
    reason:`这张卡依赖${reasons.join('、')}，用 ST 更能保留原有玩法。`,
    compatibility:'外部资源和脚本仍受授权限制，部分控件可能不可用。' };
  return { runtimeId:'agent-tavern', features, preview,
    reason:entries.length >= 50 ? `有 ${entries.length} 条启用的世界书设定，推荐用 AT 进行长线游玩。` : '以人物和情境设定为主，推荐用 AT 日常游玩。',
    compatibility:regex.length ? '文字替换的显示效果可能有差异，可切到 ST 对照。' : '无需转换原卡，也可选择 ST 游玩。' };
}

export function plainCardText(value) {
  return String(value ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\s*(UpdateVariable|Analysis|JSONPatch|script|style|iframe|head|thinking|think)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<%[\s\S]*?%>/g, '')
    .replace(/<\s*StatusPlaceHolderImpl\s*\/?>/gi, '');
}

export function extractNumericLedgerHints(normalized) {
  const hints = [];
  const seen = new Set();
  const sources = [
    normalized.description,
    normalized.scenario,
    normalized.firstMes,
  ].map(plainCardText).join('\n');

  // Detect simple stat/variable patterns like "金币: 100", "HP: 80/100", "好感度：20"
  const statRe = /(?:^|[\n\r|｜【\[,，])\s*([\u4e00-\u9fa5A-Za-z_]{1,14})\s*[:：=]\s*(-?\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?))?/gm;
  let match;
  while ((match = statRe.exec(sources)) !== null && hints.length < 10) {
    const label = match[1].trim();
    const initial = Number(match[2]);
    const max = match[3] ? Number(match[3]) : undefined;
    if (!Number.isFinite(initial)) continue;
    if (/^(?:version|spec|uid|order|depth|http|https|width|height|padding|margin|font|color|px|rem)$/i.test(label)) continue;
    const key = label
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '_')
      .replace(/^_|_$/g, '');
    const fieldId = /^[a-z][a-z0-9_]*$/.test(key) ? key : `stat_${hints.length + 1}`;
    if (seen.has(label) || seen.has(fieldId)) continue;
    seen.add(label);
    seen.add(fieldId);
    hints.push({
      id: fieldId,
      label,
      initial,
      ...(Number.isFinite(max) && max >= initial ? { min: Math.min(0, initial), max } : {}),
    });
  }
  return hints;
}

export function analyzeStCard(rawCard) {
  const card = normalizeStCardInput(rawCard);
  const coreText = [
    card.description,
    card.personality,
    card.scenario,
    card.systemPrompt,
    card.postHistoryInstructions,
  ].join('\n');
  const wbTokens = card.worldbookEntries.reduce((sum, e) => sum + estimateTokens(e.content), 0);
  const coreTokens = estimateTokens(coreText);
  const hasMvuOrScript =
    MVU_OR_SCRIPT_RE.test(coreText) ||
    [card.firstMes, card.mesExample, ...card.alternateGreetings].some(value => MVU_OR_SCRIPT_RE.test(value)) ||
    card.worldbookEntries.some((e) => MVU_OR_SCRIPT_RE.test(e.content)) ||
    card.regexScripts.length > 0 ||
    (card.helperScripts?.length || 0) > 0;
  const hasPromptNoise = PROMPT_NOISE_RE.test(`${card.systemPrompt}\n${card.postHistoryInstructions}`);

  const seenContent = new Set();
  let duplicateWorldbookCount = 0;
  let missingKeywordCount = 0;
  for (const entry of card.worldbookEntries) {
    const sig = entry.content.replace(/\s+/g, ' ').trim();
    if (sig && seenContent.has(sig)) duplicateWorldbookCount++;
    else if (sig) seenContent.add(sig);
    if (entry.enabled && !entry.constant && entry.keys.length === 0) missingKeywordCount++;
  }

  const ledgerHints = extractNumericLedgerHints(card);
  const findings = [];
  if (coreTokens > 2200) findings.push(`核心卡面偏臃肿（约 ${coreTokens} tokens），适合拆入按需世界书降低常驻上下文`);
  if (hasMvuOrScript) findings.push('检测到状态栏脚本、MVU/EJS 协议块或正则脚本，适合瘦身或升维为活世界托管硬账');
  if (hasPromptNoise) findings.push('system_prompt / post_history_instructions 含老旧越狱/提示词覆盖模板，适合清理');
  if (duplicateWorldbookCount > 0) findings.push(`世界书存在 ${duplicateWorldbookCount} 条重复内容条目`);
  if (missingKeywordCount > 0) findings.push(`世界书存在 ${missingKeywordCount} 条非蓝灯且缺少触发关键词的死条目`);
  if (ledgerHints.length) findings.push(`发现 ${ledgerHints.length} 个数值候选，需作者核对用途、可见性和更新规则`);

  const recommendation = ledgerHints.length >= 2 || (hasMvuOrScript && card.worldbookEntries.length >= 3)
    ? 'upgrade-to-lw'
    : (coreTokens > 1600 || hasPromptNoise || duplicateWorldbookCount > 0 || missingKeywordCount > 0)
      ? 'slim-to-at'
      : 'keep-st';

  return {
    name: card.name,
    spec: card.spec,
    coreTokens,
    worldbookTokens: wbTokens,
    worldbookCount: card.worldbookEntries.length,
    greetingsCount: Number(!!card.firstMes) + card.alternateGreetings.length,
    disabledWorldbookCount: card.worldbookEntries.filter(entry => !entry.enabled).length,
    helperCount: card.helperScripts.length,
    regexCount: card.regexScripts.length,
    hasMvuOrScript,
    hasPromptNoise,
    duplicateWorldbookCount,
    missingKeywordCount,
    ledgerHints,
    findings,
    recommendation,
  };
}
