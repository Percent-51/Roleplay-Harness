import { buildUpgradedLwHudTemplate } from '../cooperative-rp-runtime/work-package/upgraded-hud.mjs';
import { compileLwWork, lintLwWork } from '../cooperative-rp-runtime/work-package/index.mjs';
import { analyzeStCard, extractNumericLedgerHints, normalizeStCardInput, plainCardText } from './analyze-st-card.mjs';

// LW displays the opening verbatim. Resolve only standalone player references,
// never the contents of another ST macro, a tag, or an example of source code.
function openingProse(text) {
  let depth = 0, fence = '';
  const tokens = /<(code|pre)\b[^>]*>[\s\S]*?<\/\1\s*>|<[^>]+>|`+|~{3,}|\\\{\{|\{\{[ \t]*user[ \t]*\}\}|\{\{|\}\}/gi;
  return text.replace(tokens, token => {
    if (token[0] === '`' || token[0] === '~') {
      if (!fence) fence = token;
      else if (fence === token) fence = '';
    }
    if (fence) return token;
    if (token === '{{') depth++;
    else if (token === '}}') depth = Math.max(0, depth - 1);
    else if (!depth && token.startsWith('{{')) return '你';
    return token;
  });
}

function stripMarkup(text, opening = false) {
  const plain = plainCardText(text);
  return (opening ? openingProse(plain) : plain)
    .replace(/<\/?gametxt\b[^>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote|section|article)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function slugifyId(name, fallback = 'work') {
  const ascii = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (ascii.length >= 3) return `lw-${ascii.slice(0, 32)}`;
  let hash = 0;
  for (const ch of String(name || fallback)) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return `lw-${fallback}-${hash.toString(16)}`;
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

function buildDeterministicLwPackage(src, workId, { strict, sdkVersion, changes }) {
  const cleanDesc = stripMarkup(src.description) || `${src.name} 的角色与世界背景。`;
  const cleanPersonality = stripMarkup(src.personality) || '性格鲜明，按自身认知与立场做出独立反应。';
  const cleanScenario = stripMarkup(src.scenario) || `${src.name} 所处的初始场景。`;
  // Legacy side-panel drafts may use author-labelled opening material. A new
  // independently publishable project uses only actual greetings as public text.
  const sceneEntries = strict ? [] : src.worldbookEntries.filter(entry => entry.enabled &&
    /开局|开场|初始场景|故事开始|opening|greeting/i.test([entry.comment, ...entry.keys].join(' ')))
    .map(entry => entry.content);
  const fallback = `${src.name}就在你面前，你环顾四周，决定接下来如何行动。`;
  const sources = [['first_mes', src.firstMes], ...src.alternateGreetings.map(text => ['alternate_greetings', text]),
    ...sceneEntries.map(text => ['character_book', text])];
  if (!strict) sources.push(['scenario', src.scenario], ['description', src.description]);
  // Select on the original plain length: shortening a macro must not change the default opening.
  const [origin, selected] = sources.find(([, raw]) => stripMarkup(raw).length >= (strict ? 1 : 20)) ?? ['generated', fallback];
  const firstOpening = origin === 'generated' ? fallback : stripMarkup(selected, true);
  changes.openingSource = origin;
  const greetings = [src.firstMes, ...src.alternateGreetings].map(text => stripMarkup(text, true));
  const allOpenings = [...new Set([firstOpening, ...greetings].filter(Boolean))];

  const npcId = 'npc_main';
  const startLocId = 'loc_start';

  const openings = allOpenings.map((openingBody, idx) => ({
    id: idx === 0 ? 'opening-default' : `opening-alt-${idx}`,
    label: idx === 0 ? '标准开局' : `备选开局 ${idx + 1}`,
    time: 0,
    phase: 'opening',
    locationId: startLocId,
    present: [npcId],
    playerOpening: openingBody,
    summary: openingBody.slice(0, 1200),
  }));

  let constantLoreCount = 0;
  const loreEntries = src.worldbookEntries
    .map((entry, idx) => {
      if (!entry.enabled) return null;
      const text = stripMarkup(entry.content);
      if (!text) { changes.emptyEntries.push(entry.uid); return null; }
      const preferConstant = entry.constant && text.length <= 800 && constantLoreCount < 6;
      if (preferConstant) constantLoreCount += 1;
      else if (entry.constant) changes.demotedConstants.push(entry.uid);
      const keywords = entry.keys.length ? entry.keys : [entry.comment || `档案${idx + 1}`];
      return {
        id: `lore_${idx + 1}`,
        title: entry.comment || entry.keys[0] || `世界档案 ${idx + 1}`,
        text,
        mode: preferConstant ? 'constant' : 'smart',
        ...(preferConstant ? {} : { triggers: { keywords } }),
        initialVisibility: { scope: 'world_only' },
      };
    })
    .filter(Boolean);

  const ledgerHints = strict ? [] : extractNumericLedgerHints(src);
  const ledgerFields = {};
  const projection = {
    当前地点: 'location.name',
    [`${src.name}关系`]: `characters.${npcId}.attitudeStage`,
  };
  for (const hint of ledgerHints) {
    ledgerFields[hint.id] = {
      label: hint.label,
      type: 'number',
      initial: hint.initial,
      ...(hint.min !== undefined ? { min: hint.min } : {}),
      ...(hint.max !== undefined ? { max: hint.max } : {}),
      visibility: 'player',
      rebirth: 'reset',
    };
    projection[hint.label] = `ledger.${hint.id}`;
  }
  const premise = strict ? (openings.length === 1 ? firstOpening : `${src.name} 的故事，从所选开场开始。`) : cleanScenario;
  if (strict && stripMarkup(src.scenario)) {
    loreEntries.push({ id: 'source_scenario', title: '原卡场景设定', text: cleanScenario,
      mode: 'constant', initialVisibility: { scope: 'world_only' } });
  }
  const title = `${src.name}（活世界升维版）`;
  return {
    format: 'lw-work/v1',
    manifest: {
      id: workId,
      title,
      version: '1.0.0',
      summary: premise.slice(0, 220),
      tags: [...new Set([...src.tags, 'lw-upgraded'])],
    },
    openings,
    world: {
      id: workId,
      title: src.name,
      version: '1.0.0',
      premise: premise.slice(0, 800),
      narrativeStyle: '二人称沉浸视角，先写眼前感官与行动反馈，绝不替玩家做决定，人物严格按自身所知信息反应。',
      opening: {
        time: 0,
        phase: 'opening',
        locationId: startLocId,
        present: [npcId],
        playerOpening: openings[0].playerOpening,
        summary: openings[0].summary,
      },
    },
    rules: [
      {
        id: 'rule_grounded_consistency',
        title: '事实与状态一致',
        text: '所有数值变化、物品得失与人物认知均以当前账本与已发生事实为准，不得凭空改写。',
        mode: 'constant',
        targetRoles: ['arbiter'],
        initialVisibility: { scope: 'public' },
      },
    ],
    lore: {
      locations: [
        {
          id: startLocId,
          name: '初始现场',
          description: premise.slice(0, 400),
          routes: [
            { to: 'loc_nearby', minutes: 5, label: '前往周边区域' },
          ],
        },
        {
          id: 'loc_nearby',
          name: '周边区域',
          description: '与初始现场相连的延伸活动空间。',
          routes: [
            { to: startLocId, minutes: 5, label: '返回初始现场' },
          ],
        },
      ],
      entries: loreEntries,
      clocks: [
        {
          id: 'clk_main_arc',
          title: '主线局势推进',
          segments: 6,
          initial: 0,
          visibility: { scope: 'world_only' },
        },
      ],
    },
    characters: {
      fixed: [
        {
          id: npcId,
          name: src.name,
          aliases: [],
          core: {
            identity: strict ? src.name : cleanDesc.slice(0, 320),
            anchorA: cleanPersonality.slice(0, 240),
            desireFearB: '维护自身核心诉求，回避违背立场的后果。',
            boundaryF: '不凭空知晓未在场发生的事情，不无故违背人设底线。',
            voiceV: '贴合原卡语气与说话节奏，保持自然克制。',
            initialLocationId: startLocId,
            initialCondition: '位于初始现场',
          },
          dossier: [
            {
              dimension: 'ID',
              slotId: 'origin',
              scope: '原卡核心设定',
              text: cleanDesc,
              tag: '[基线]',
            },
          ],
          schedule: [],
          growth: {
            attitudeTracks: [
              {
                targetId: 'player',
                initialStage: '初识',
                stages: ['戒备', '初识', '信任', '羁绊'],
              },
            ],
            hardLimits: ['不得违背角色核心底线'],
          },
        },
      ],
    },
    ledger: {
      fields: ledgerFields,
    },
    actions: [],
    ui: {
      initialState: {},
      rebirth: {},
      ...(sdkVersion === 2 ? { sdkVersion: 2, hostComposer: 'docked',
        templates: [{ id: 'index', title, placement: 'stage', entryFile: 'ui/index.html' }] }
        : { templates: [buildUpgradedLwHudTemplate(src.name, ledgerFields)] }),
      projection,
    },
  };
}

/**
 * Upgrade a legacy SillyTavern card into a validated Living-World `lw-work/v1` package.
 * Automatically validates via real `compileLwWork` and `lintLwWork`.
 */
export async function upgradeStCardToLw(rawCard, { runModel, signal, workId, sdkVersion = 1, strict = false } = {}) {
  if (![1, 2].includes(sdkVersion)) throw new TypeError('只支持现有侧栏或 SDK v2 工坊舞台');
  const analysis = analyzeStCard(rawCard);
  const src = normalizeStCardInput(rawCard);
  const resolvedId = workId || slugifyId(src.name);
  const changes = { emptyEntries: [], demotedConstants: [] };
  const pkg = buildDeterministicLwPackage(src, resolvedId, { strict: strict || sdkVersion === 2, sdkVersion, changes });
  const warnings = [];
  let usedModel = false;

  if (typeof runModel === 'function') {
    try {
      const prompt = [
        '请基于以下老酒馆角色卡，补充活世界（Living-World）拆解要素，仅返回合法 JSON：',
        '{"premise":"世界前提","anchorA":"核心性格锚点","desireFearB":"欲望与恐惧","boundaryF":"绝对底线","voiceV":"说话风格","startLocationName":"初始地点名","startLocationDesc":"初始地点描写","clockTitle":"主线倒计时名称"}',
        JSON.stringify({
          name: src.name,
          description: stripMarkup(src.description).slice(0, 1500),
          personality: stripMarkup(src.personality).slice(0, 800),
          scenario: stripMarkup(src.scenario).slice(0, 1000),
        }),
      ].join('\n\n');
      const res = await runModel({
        system: '你是 Living-World 活世界架构设计师，擅长把传统角色卡拆解成硬核人物锚点、地点与局势时钟。只输出合法 JSON。',
        prompt,
        signal,
      });
      const parsed = tryParseJson(typeof res === 'string' ? res : res?.text);
      if (parsed && typeof parsed === 'object') {
        const npc = pkg.characters.fixed[0];
        if (typeof parsed.premise === 'string' && parsed.premise.trim()) pkg.world.premise = parsed.premise.trim();
        if (typeof parsed.anchorA === 'string' && parsed.anchorA.trim()) npc.core.anchorA = parsed.anchorA.trim();
        if (typeof parsed.desireFearB === 'string' && parsed.desireFearB.trim()) npc.core.desireFearB = parsed.desireFearB.trim();
        if (typeof parsed.boundaryF === 'string' && parsed.boundaryF.trim()) npc.core.boundaryF = parsed.boundaryF.trim();
        if (typeof parsed.voiceV === 'string' && parsed.voiceV.trim()) npc.core.voiceV = parsed.voiceV.trim();
        if (typeof parsed.startLocationName === 'string' && parsed.startLocationName.trim()) pkg.lore.locations[0].name = parsed.startLocationName.trim();
        if (typeof parsed.startLocationDesc === 'string' && parsed.startLocationDesc.trim()) pkg.lore.locations[0].description = parsed.startLocationDesc.trim();
        if (typeof parsed.clockTitle === 'string' && parsed.clockTitle.trim()) pkg.lore.clocks[0].title = parsed.clockTitle.trim();
        usedModel = true;
      } else {
        warnings.push('AI 升维拆解未返回合法 JSON，已使用确定性活世界脚手架');
      }
    } catch (error) {
      warnings.push(`AI 升维调用失败（${error?.message || '未知错误'}），已自动回退为确定性活世界脚手架`);
    }
  }

  // Real Living-World schema compilation & lint verification
  const compiled = compileLwWork(pkg);
  const lint = lintLwWork(compiled);
  for (const { id } of pkg.openings.slice(1)) {
    const alternate = lintLwWork(compileLwWork(pkg, { openingId: id }));
    for (const field of ['errors', 'warnings']) lint[field].push(...alternate[field].map(issue => ({ ...issue, openingId: id })));
  }
  lint.ok = lint.errors.length === 0;
  if (analysis.hasMvuOrScript) warnings.push('只提取文本。交互开场、显示正则、脚本与变量更新协议须由作者重建。');
  if (sdkVersion === 2) warnings.push('舞台声明需确认后用工坊脚手架生成目录，不能只保存 work.json。');

  return {
    workPackage: pkg,
    compiled,
    lint,
    report: {
      target: 'living-world',
      format: 'lw-work/v1',
      workId: resolvedId,
      usedModel,
      openingsCount: pkg.openings.length,
      loreEntriesCount: pkg.lore.entries.length,
      ledgerFieldsCount: Object.keys(pkg.ledger.fields).length,
      detectedLedgerHints: analysis.ledgerHints.map((h) => h.label),
      lintOk: lint.ok,
      sdkVersion,
      preserved: { name: src.name, openings: pkg.openings.length - Number(changes.openingSource === 'generated'),
        worldOnlyEntries: pkg.lore.entries.length },
      rewritten: { ...changes, stage: sdkVersion === 2 ? 'workshop-scaffold' : 'side',
        structure: '生成一个常驻人物、两个地点和一个幕后时钟；世界书转为幕后资料，主词触发需复核。',
        ledger: Object.keys(pkg.ledger.fields).length ? '旧侧栏草稿按数值候选建账，发布前需复核。' : '不自动创建数值规则。' },
      unsupported: { disabledEntries: analysis.disabledWorldbookCount, regex: analysis.regexCount, helper: analysis.helperCount,
        instructions: ['system_prompt', 'post_history_instructions', 'mes_example'].filter((_, i) =>
          [src.systemPrompt, src.postHistoryInstructions, src.mesExample][i]),
        note: '开场正文的玩家称呼转为“你”；不自动转换其他宏、次关键词条件、概率、递归和状态机。人物核心与场景为摘录，非完整世界模拟。' },
      warnings,
    },
  };
}
