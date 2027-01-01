// Living-World 全局预设契约（lw-preset/v1）与借鉴自 AT/开源社区的轻量本地增强模块：
// - 按五人团队岗位（host / arbiter / actor / narrator / chronicler）解耦 DIY 偏好与可插拔 Skill，
//   一处配置跨所有作品卡生效、不修改原卡、绝不覆盖视角隔离/防剧透/硬账/JSON 协议底线；
// - 直接兼容本仓库既有通用写作预设格式（writing-preset/v1）；
// - 本地 0 成本防复读阻尼（参考 dsh-tavern narrative-damper，AGPL-3.0）、流式尾段复读熔断（参考 CicaTavern goesRound，AGPL-3.0-only）、
//   冻结静态文风样文锚点（参考 dsh-tavern style-recall，AGPL-3.0）、工具循环已消费大回执折叠（参考 ElecKoi tool-result-pruner，AGPL-3.0）。

export const LW_PRESET_FORMAT = 'lw-preset/v1';
export const VALID_PRESET_ROLES = Object.freeze(['host', 'arbiter', 'actor', 'narrator', 'chronicler']);
export const VALID_GM_TONES = Object.freeze(['balanced', 'adventurous', 'hardcore']);
export const LW_DIFFICULTY_MODES = Object.freeze(['hardcore', 'relaxed', 'protagonist']);
export const LW_DIFFICULTY_ANCHOR = '本轮裁决尺度严格以动态区块中的【当前难度尺度】为准。';
const NORMALIZED_PRESET = Symbol('lw_preset_normalized');

const DIFFICULTY_GUIDANCE = Object.freeze({
  hardcore: [
    '【当前难度尺度：铁面硬核】',
    '守硬账与稀缺，不神化、迁就主角。',
    '高风险、高成本、资源紧张或利益冲突时，按能力、投入与代价裁定。',
    '日常问路、搭话和善意不必标价，各人依性情回应。',
  ].join('\n'),
  relaxed: [
    '【当前难度尺度：平衡故事】',
    '守作者规则、硬账、物理条件、既定事实和各自视野，决定留给主角。',
    '风险与回报相称。各人有私心，可以拒绝、误解或提出交换。',
    '尝试要有回音；遇阻可给有来由的机会，不保成功。输出格式不变。',
  ].join('\n'),
  protagonist: [
    '【当前难度尺度：主角光环】',
    '命运眷顾主角，越是难局，越有机会遇贵人或奇遇。',
    '人物不违背自身底线，也更愿意帮主角一把。',
    '硬账、既定事实、各自视野和输出格式不变。',
  ].join('\n'),
});

export function normalizeDifficultyMode(mode = 'hardcore') {
  if (!LW_DIFFICULTY_MODES.includes(mode)) {
    throw fail('LW_DIFFICULTY_INVALID', `difficultyMode 须为 ${LW_DIFFICULTY_MODES.join(' / ')}`);
  }
  return mode;
}

/** 一次只构造当前档位，旧 gmTone 的侧重点也不进入静态前缀。 */
export function buildDifficultyDynamicTail(mode = 'hardcore', { preset = null } = {}) {
  const difficultyMode = normalizeDifficultyMode(mode);
  const legacyTone = difficultyMode === 'hardcore' ? GM_TONE_GUIDANCE[preset?.gmTone] : '';
  return {
    difficultyMode,
    currentDifficultyScale: DIFFICULTY_GUIDANCE[difficultyMode],
    ...(legacyTone ? { explorationTone: legacyTone } : {}),
  };
}

/** 固定的等义措辞投影；不按难度删改作者规则，不回写原件。 */
export function projectNeutralDifficultyEntry(entry) {
  const neutral = text => typeof text === 'string'
    ? text.replaceAll('主角光环', '身份特权').replaceAll('防媚主', '人物自主').replaceAll('反神化', '能力边界')
    : text;
  return { ...entry, title: neutral(entry.title), text: neutral(entry.text), tags: entry.tags?.map(neutral) };
}

export const DEFAULT_LW_TUNING = Object.freeze({
  tierPreference: 'auto',
  maxFocalOffscreenActors: 3,
  antiRepetition: true,
  streamRepetitionCutoff: true,
  foldConsumedToolResults: false,
  toolFoldMinChars: 1600,
  jsonObjectMode: false,
  recentTurnsWindow: null,
  stepTrim: null,
});

const GM_TONE_GUIDANCE = Object.freeze({
  balanced: '',
  adventurous: '【全局探索手感：奇遇探索】在严守反神化、防媚主、物理边界与零剧透前提下，对主角的合理探索、打听、打捞与创意尝试给予更积极具象的奇遇、风物线索与互动钩子（风险与回报并存），保持场景鲜活饱满。',
  hardcore: '【全局探索手感：硬核写实】在严守世界观基础上，更强调资源稀缺、体力与时间代价、环境风险与人物利益计算；只在确有风险或利益博弈时计较代价。遇阻可从现场看出其他办法，不把日常往来变成对抗。',
});

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function asTrimmedText(value, field, { allowEmpty = false, maxLen = 4000 } = {}) {
  if (typeof value !== 'string') throw fail('LW_PRESET_INVALID', `${field} 必须是字符串`);
  const s = value.trim();
  if (!allowEmpty && !s) throw fail('LW_PRESET_INVALID', `${field} 不能为空`);
  if (s.length > maxLen) throw fail('LW_PRESET_INVALID', `${field} 超过长度上限 ${maxLen}`);
  return s;
}

function normalizeWritingSpec(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw fail('LW_PRESET_INVALID', 'writingPreset 必须是对象');
  }
  // 兼容完整 writing-preset/v1 包裹结构或裸 specification 对象
  let presetId = null;
  let presetName = null;
  let spec = raw;
  if (raw.format !== undefined || raw.specification !== undefined) {
    if (raw.format && raw.format !== 'writing-preset/v1') {
      throw fail('LW_PRESET_INVALID', `不支持的写作预设格式：${raw.format}`);
    }
    if (!raw.specification || typeof raw.specification !== 'object' || Array.isArray(raw.specification)) {
      throw fail('LW_PRESET_INVALID', 'writingPreset.specification 必须是对象');
    }
    presetId = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : null;
    presetName = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : null;
    spec = raw.specification;
  }

  const out = {};
  if (spec.guide !== undefined) out.guide = asTrimmedText(spec.guide, 'writingPreset.guide', { maxLen: 1500 });
  if (spec.style !== undefined) out.style = asTrimmedText(spec.style, 'writingPreset.style', { maxLen: 300 });
  if (spec.agency !== undefined) {
    if (!['agency-zero', 'agency-sensory', 'agency-flow', 'agency-director'].includes(spec.agency)) throw fail('LW_PRESET_INVALID', 'writingPreset.agency 无效');
    out.agency = spec.agency;
  }
  if (spec.worldResistance !== undefined) {
    if (!['work-default', 'gentle', 'grounded', 'harsh'].includes(spec.worldResistance)) throw fail('LW_PRESET_INVALID', 'writingPreset.worldResistance 无效');
    out.worldResistance = spec.worldResistance;
  }
  if (spec.adultLiterary !== undefined) {
    if (typeof spec.adultLiterary !== 'boolean') throw fail('LW_PRESET_INVALID', 'writingPreset.adultLiterary 须为布尔值');
    out.adultLiterary = spec.adultLiterary;
  }
  if (spec.targetLength !== undefined) {
    if (typeof spec.targetLength === 'number' && Number.isFinite(spec.targetLength) && spec.targetLength > 0) {
      out.targetLength = { target: Math.round(spec.targetLength) };
    } else if (spec.targetLength && typeof spec.targetLength === 'object') {
      const min = spec.targetLength.min !== undefined ? Number(spec.targetLength.min) : undefined;
      const max = spec.targetLength.max !== undefined ? Number(spec.targetLength.max) : undefined;
      const target = spec.targetLength.target !== undefined ? Number(spec.targetLength.target) : undefined;
      if ((min !== undefined && (!Number.isFinite(min) || min < 1))
        || (max !== undefined && (!Number.isFinite(max) || max < 1))
        || (min !== undefined && max !== undefined && min > max)) {
        throw fail('LW_PRESET_INVALID', 'writingPreset.targetLength 范围非法');
      }
      out.targetLength = {
        ...(min !== undefined ? { min: Math.round(min) } : {}),
        ...(max !== undefined ? { max: Math.round(max) } : {}),
        ...(target !== undefined && Number.isFinite(target) && target >= 1 ? { target: Math.round(target) } : {}),
      };
    } else {
      throw fail('LW_PRESET_INVALID', 'writingPreset.targetLength 格式非法');
    }
  }
  if (spec.paragraphs !== undefined) {
    const min = Number(spec.paragraphs?.min);
    const max = Number(spec.paragraphs?.max);
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < 1 || max < min) {
      throw fail('LW_PRESET_INVALID', 'writingPreset.paragraphs 须为合法 { min, max }');
    }
    out.paragraphs = { min: Math.round(min), max: Math.round(max) };
  }
  for (const key of ['forbidden', 'required']) {
    if (spec[key] !== undefined) {
      if (!Array.isArray(spec[key])) throw fail('LW_PRESET_INVALID', `writingPreset.${key} 必须是数组`);
      out[key] = spec[key].map((v, i) => asTrimmedText(v, `writingPreset.${key}[${i}]`, { maxLen: 200 }));
    }
  }
  return { id: presetId, name: presetName, specification: out };
}

function normalizeStyleAnchor(raw) {
  if (raw === undefined || raw === null) return { enabled: false, source: 'custom', reference: '' };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw fail('LW_PRESET_INVALID', 'styleAnchor 必须是对象');
  }
  const enabled = Boolean(raw.enabled);
  const source = raw.source === 'opening' ? 'opening' : 'custom';
  const reference = raw.reference !== undefined ? asTrimmedText(raw.reference, 'styleAnchor.reference', { allowEmpty: !enabled || source === 'opening', maxLen: 2000 }) : '';
  if (enabled && source === 'custom' && !reference) {
    throw fail('LW_PRESET_INVALID', '启用自定义文风样文锚点时，styleAnchor.reference 不能为空');
  }
  return { enabled, source, reference };
}

function normalizePresetSkill(raw, defaultRoles, field) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw fail('LW_PRESET_INVALID', `${field} 必须是对象`);
  }
  const id = asTrimmedText(raw.id ?? raw.name, `${field}.id`, { maxLen: 80 });
  const summary = asTrimmedText(raw.summary, `${field}.summary`, { maxLen: 240 });
  const content = asTrimmedText(raw.content, `${field}.content`, { maxLen: 2400 });
  const mode = raw.mode === 'auto' ? 'auto' : 'on-demand';
  const rawRoles = Array.isArray(raw.roles) && raw.roles.length > 0 ? raw.roles : defaultRoles;
  const roles = [...new Set(rawRoles.map(r => String(r ?? '').trim()).filter(Boolean))];
  if (roles.length === 0 || roles.some(r => r !== 'all' && !VALID_PRESET_ROLES.includes(r))) {
    throw fail('LW_PRESET_INVALID', `${field}.roles 包含未知岗位：${roles.join(',')}`);
  }
  const triggersRaw = raw.triggers && typeof raw.triggers === 'object' ? raw.triggers : {};
  const phases = Array.isArray(triggersRaw.phases) ? triggersRaw.phases.map(p => String(p).trim()).filter(Boolean) : [];
  const keywords = Array.isArray(triggersRaw.keywords) ? triggersRaw.keywords.map(k => String(k).trim()).filter(Boolean) : [];
  return { id, roles, summary, content, mode, triggers: { phases, keywords } };
}

const LEGACY_TIERS = new Map([['自动', 'auto'], ['轻快', 'fast'], ['标准', 'standard'], ['深度', 'deep']]);

function normalizeTuning(input) {
  const raw = input.tuning ?? {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw fail('LW_PRESET_INVALID', 'tuning 必须是对象');
  }
  const effort = raw.defaultEffort ?? input.defaultEffort;
  if (effort != null && (typeof effort !== 'string' || !effort.trim() || effort.trim().length > 32)) {
    throw fail('LW_PRESET_INVALID', 'defaultEffort 须为非空字符串');
  }
  if (raw.actionSuggestions !== undefined && typeof raw.actionSuggestions !== 'boolean')
    throw fail('LW_PRESET_INVALID', 'tuning.actionSuggestions 须为布尔值');
  const tierPreference = raw.tierPreference === undefined
    ? LEGACY_TIERS.get(effort?.trim()) ?? DEFAULT_LW_TUNING.tierPreference : raw.tierPreference;
  if (!['auto', 'fast', 'standard', 'deep'].includes(tierPreference)) {
    throw fail('LW_PRESET_INVALID', 'tuning.tierPreference 须为 auto、fast、standard 或 deep');
  }
  const limit = raw.maxFocalOffscreenActors ?? input.maxFocalOffscreenActors ?? DEFAULT_LW_TUNING.maxFocalOffscreenActors;
  const maxFocalOffscreenActors = typeof limit === 'string' ? Number(limit) : limit;
  if (!Number.isSafeInteger(maxFocalOffscreenActors) || maxFocalOffscreenActors < 1 || maxFocalOffscreenActors > 10) {
    throw fail('LW_PRESET_INVALID', 'maxFocalOffscreenActors 须为 1–10 的整数');
  }
  const toolFoldMinChars = raw.toolFoldMinChars !== undefined ? Number(raw.toolFoldMinChars) : DEFAULT_LW_TUNING.toolFoldMinChars;
  if (!Number.isFinite(toolFoldMinChars) || toolFoldMinChars < 80) {
    throw fail('LW_PRESET_INVALID', 'tuning.toolFoldMinChars 须为 >= 80 的数字');
  }
  const recentTurnsWindow = raw.recentTurnsWindow != null ? Number(raw.recentTurnsWindow) : null;
  if (recentTurnsWindow !== null && (!Number.isSafeInteger(recentTurnsWindow) || recentTurnsWindow < 6)) {
    throw fail('LW_PRESET_INVALID', 'tuning.recentTurnsWindow 须为 >= 6 的整数');
  }
  const stepTrim = raw.stepTrim != null ? Number(raw.stepTrim) : null;
  if (stepTrim !== null && (!Number.isSafeInteger(stepTrim) || stepTrim < 2)) {
    throw fail('LW_PRESET_INVALID', 'tuning.stepTrim 须为 >= 2 的整数');
  }
  return {
    tierPreference,
    ...(raw.actionSuggestions !== undefined && { actionSuggestions: raw.actionSuggestions }),
    maxFocalOffscreenActors,
    ...(effort != null ? { defaultEffort: effort.trim() } : {}),
    antiRepetition: raw.antiRepetition !== undefined ? Boolean(raw.antiRepetition) : DEFAULT_LW_TUNING.antiRepetition,
    streamRepetitionCutoff: raw.streamRepetitionCutoff !== undefined ? Boolean(raw.streamRepetitionCutoff) : DEFAULT_LW_TUNING.streamRepetitionCutoff,
    foldConsumedToolResults: raw.foldConsumedToolResults !== undefined ? Boolean(raw.foldConsumedToolResults) : DEFAULT_LW_TUNING.foldConsumedToolResults,
    toolFoldMinChars: Math.round(toolFoldMinChars),
    jsonObjectMode: raw.jsonObjectMode !== undefined ? Boolean(raw.jsonObjectMode) : DEFAULT_LW_TUNING.jsonObjectMode,
    recentTurnsWindow,
    stepTrim,
  };
}

/**
 * 校验并规范化一份 LW 全局预设（可跨多张作品卡复用，不修改原卡）。
 */
export function normalizeLwPreset(input) {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw fail('LW_PRESET_INVALID', 'LW 预设必须是对象');
  }
  if (input[NORMALIZED_PRESET]) return input;
  if (input.format !== undefined && input.format !== LW_PRESET_FORMAT) {
    throw fail('LW_PRESET_INVALID', `不支持的 LW 预设格式：${input.format}`);
  }
  const id = input.id !== undefined ? asTrimmedText(input.id, 'id', { maxLen: 80 }) : 'custom-lw-preset';
  const name = input.name !== undefined ? asTrimmedText(input.name, 'name', { maxLen: 80 }) : id;
  const description = input.description !== undefined ? asTrimmedText(input.description, 'description', { allowEmpty: true, maxLen: 300 }) : '';

  const gmTone = input.gmTone ?? 'balanced';
  if (!VALID_GM_TONES.includes(gmTone)) {
    throw fail('LW_PRESET_INVALID', `gmTone 须为 ${VALID_GM_TONES.join(' / ')}`);
  }

  const writingPreset = normalizeWritingSpec(input.writingPreset);
  const styleAnchor = normalizeStyleAnchor(input.styleAnchor);
  const tuning = normalizeTuning(input);

  const roles = {};
  const allSkills = [];
  const seenSkillIds = new Set();

  const pushSkill = (skill) => {
    if (seenSkillIds.has(skill.id)) {
      throw fail('LW_PRESET_INVALID', `预设内存在重复 Skill ID：${skill.id}`);
    }
    seenSkillIds.add(skill.id);
    allSkills.push(skill);
  };

  if (input.roles !== undefined && input.roles !== null) {
    if (typeof input.roles !== 'object' || Array.isArray(input.roles)) {
      throw fail('LW_PRESET_INVALID', 'roles 必须是按岗位键名的对象');
    }
    for (const [roleKey, cfg] of Object.entries(input.roles)) {
      if (!VALID_PRESET_ROLES.includes(roleKey)) {
        throw fail('LW_PRESET_INVALID', `roles 包含未知岗位：${roleKey}`);
      }
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
        throw fail('LW_PRESET_INVALID', `roles.${roleKey} 必须是对象`);
      }
      const guidance = cfg.guidance !== undefined
        ? asTrimmedText(cfg.guidance, `roles.${roleKey}.guidance`, { allowEmpty: true, maxLen: 1200 })
        : '';
      if (cfg.skills !== undefined) {
        if (!Array.isArray(cfg.skills)) throw fail('LW_PRESET_INVALID', `roles.${roleKey}.skills 必须是数组`);
        for (let i = 0; i < cfg.skills.length; i += 1) {
          const sk = normalizePresetSkill(cfg.skills[i], [roleKey], `roles.${roleKey}.skills[${i}]`);
          pushSkill(sk);
        }
      }
      roles[roleKey] = { guidance };
    }
  }

  if (input.skills !== undefined) {
    if (!Array.isArray(input.skills)) throw fail('LW_PRESET_INVALID', 'skills 必须是数组');
    for (let i = 0; i < input.skills.length; i += 1) {
      const sk = normalizePresetSkill(input.skills[i], ['narrator'], `skills[${i}]`);
      pushSkill(sk);
    }
  }

  return Object.freeze({
    [NORMALIZED_PRESET]: true,
    format: LW_PRESET_FORMAT,
    id,
    name,
    description,
    gmTone,
    ...(input.difficultyMode !== undefined ? { difficultyMode: normalizeDifficultyMode(input.difficultyMode) } : {}),
    writingPreset,
    styleAnchor,
    roles,
    skills: allSkills,
    tuning,
  });
}

function formatTargetLengthLabel(tl) {
  if (!tl) return '';
  if (tl.min !== undefined && tl.max !== undefined) return `${tl.min}–${tl.max}`;
  if (tl.min !== undefined) return `不少于 ${tl.min}`;
  if (tl.max !== undefined) return `不超过 ${tl.max}`;
  if (tl.target !== undefined) return String(tl.target);
  return '';
}

function formatWritingPresetText(wp) {
  if (!wp?.specification) return '';
  const s = wp.specification;
  const lines = [];
  if (s.guide) lines.push(s.guide);
  const lenLabel = formatTargetLengthLabel(s.targetLength);
  if (lenLabel) lines.push(`目标篇幅：约 ${lenLabel} 字（常规场景自然展开，纯原地轻聊可保持明快）。`);
  if (s.paragraphs) lines.push(`建议段落：${s.paragraphs.min}–${s.paragraphs.max} 个自然段，段间留空行。`);
  if (s.style) lines.push(`文风基调：${s.style}`);
  const agency = {
    'agency-zero': '绝对零代写：只描写环境、物品与 NPC 言行；不代写玩家动作、位移、台词、表情或心理，NPC 有效回应后停笔。',
    'agency-sensory': '感官与受迫反馈：可写外界落在玩家身上的客观感官变化，不替玩家开口、主动出招或定态度；停在需要接招处。',
    'agency-flow': '顺势低承诺延伸：可沿玩家明示意图自然补足过桥动作和低信息寒暄，展开 2–3 拍互动；不捏造违心台词、内心结论或不可逆决定。',
    'agency-director': '导演顺写扩写：按玩家给出的方向和人设展开当前小节，在关键抉择或换场前收笔，不违背其核心立场与底线。',
  }[s.agency];
  if (agency) lines.push(`玩家主权：${agency}`);
  const resistance = { gentle: '减少无谓挫败，仍遵守作品硬规则。', grounded: '人物按自身利益、偏见与代价行事。', harsh: '资源紧张、容错更低，高风险行动承担真实代价。' }[s.worldResistance];
  if (resistance) lines.push(`世界现实阻力：${resistance}`);
  if (s.adultLiterary) lines.push('成年人直白文学模式：仅在剧情自然进入成年人亲密情节时，克制明确地承接人物关系与感官细节。');
  if (s.forbidden?.length) lines.push(`写作禁忌：${s.forbidden.join('；')}`);
  if (s.required?.length) lines.push(`建议包含：${s.required.join('；')}`);
  if (lines.length === 0) return '';
  return `【全局写作预设${wp.name ? `·${wp.name}` : ''}（调整叙事质感、篇幅与主角代写尺度，绝不覆盖人设、视角隔离、硬账与防剧透底线）】\n${lines.join('\n')}`;
}

/**
 * 为指定岗位生成固化在静态 System 前缀末尾的全局预设片段（跨 100 轮 100% 字节恒定，完整命中 KV 缓存）。
 */
export function buildPresetStaticAddon(preset, library, role) {
  if (!preset) return '';
  const blocks = [];

  if (role === 'host' && preset.tuning?.tierPreference === 'fast') {
    blocks.push('轻快偏好：照常分诊，另报布尔值 routineInteraction。仅原地闲聊、表情或无实质后果的小动作填 true，可略过判官。涉及交易、资源、承诺、他人决定、知情变化、试探、移动、日程、跨时或风险不明时填 false，至少走 standard。');
  }

  if (role === 'narrator') {
    const wpBlock = formatWritingPresetText(preset.writingPreset);
    if (wpBlock) blocks.push(wpBlock);

    if (preset.styleAnchor?.enabled) {
      const rawAnchor = preset.styleAnchor.source === 'opening'
        ? String(library?.world?.opening?.summary ?? '').trim()
        : preset.styleAnchor.reference;
      const cleaned = rawAnchor.replace(/<[^>]+>/gu, '').trim();
      if (cleaned) {
        blocks.push(
          `【固定文风样文锚点（只参照用词质感、断句节奏与描写角度，绝不引入样文里的人物、地点或事件）】\n${cleaned}`,
        );
      }
    }
  }

  const roleGuidance = preset.roles?.[role]?.guidance;
  if (roleGuidance) {
    blocks.push(
      `【全局岗位偏好（仅调整本岗位风格与侧重点，绝不覆盖引擎 JSON 格式、视角隔离、防剧透与硬账底线）】\n${roleGuidance}`,
    );
  }

  return blocks.length > 0 ? `\n\n${blocks.join('\n\n')}` : '';
}

/**
 * 为指定岗位解析本轮由全局预设自动触发的 Skill（mode === 'auto'，上限 2 条）。
 */
export function resolvePresetAutoSkills(preset, runtimeState, role, inputText = '') {
  if (!preset?.skills?.length) return [];
  const lower = String(inputText ?? '').toLowerCase();
  const out = [];
  for (const sk of preset.skills) {
    if (sk.mode !== 'auto') continue;
    if (!sk.roles.includes(role) && !sk.roles.includes('all')) continue;
    const phaseOk = sk.triggers.phases.length === 0 || sk.triggers.phases.includes(runtimeState?.phase);
    const kwOk = sk.triggers.keywords.length === 0 || sk.triggers.keywords.some(kw => lower.includes(kw.toLowerCase()));
    if (phaseOk && kwOk) {
      out.push({ id: sk.id, summary: sk.summary, content: sk.content, source: 'lw_preset' });
      if (out.length >= 2) break;
    }
  }
  return out;
}

// ---------- 借鉴自 AT / 开源社区的 3 个 0 费用本地增强 ----------

const REPETITION_HINT = '近三轮正文出现了重复句式、口癖分句或雷同收尾；本轮请换用贴合当下现场的新描写与新句式，自然推进，不重复已用过的表达。';
const normalizeRepKey = text => String(text ?? '').replace(/[\p{P}\p{Z}\s]/gu, '').toLocaleLowerCase();

function extractRepetitionKeys(text) {
  const cleaned = String(text ?? '')
    .replace(/```[^\n]*\n[\s\S]*?(?:```|$)/gu, '\n')
    .replace(/<[^>]*>/gu, '');
  const sentences = cleaned
    .split(/[。！？!?\n]+/u)
    .map(s => s.trim())
    .filter(Boolean);
  const keys = new Set();
  for (const s of sentences) {
    const sk = normalizeRepKey(s);
    if (Array.from(sk).length >= 12) keys.add(`sentence:${sk}`);
    for (const clause of s.split(/[，,；;：:]/u)) {
      const ck = normalizeRepKey(clause);
      if (Array.from(ck).length >= 10) keys.add(`phrase:${ck}`);
    }
    if (/(?:不是|并非|不在于)[^。！？!?\n]+(?:而是|而在于)[^。！？!?\n]+/u.test(s)) {
      keys.add('contrast-form');
    }
  }
  const ending = normalizeRepKey(sentences[sentences.length - 1] ?? '');
  if (Array.from(ending).length >= 8) keys.add(`ending:${ending}`);
  return keys;
}

/**
 * 本地 0 成本防复读阻尼（参考 dsh-tavern narrative-damper，AGPL-3.0）：
 * 仅在最近连续 3 轮正文真实命中同一重复特征时返回温和去重提示；未命中返回空字符串（0 字节，不破前缀缓存）。
 */
export function detectNarrativeRepetitionHint(turns) {
  if (!Array.isArray(turns) || turns.length < 3) return '';
  const recent = turns.slice(-3);
  const keySets = recent.map(t => extractRepetitionKeys(t?.repetitionText ?? t?.narrativeText ?? t?.text ?? ''));
  for (const k of keySets[0]) {
    if (keySets[1].has(k) && keySets[2].has(k)) return REPETITION_HINT;
  }
  return '';
}

// 同一人连续三次出现相同的动作片段，只提示本人。片段不写进提示，更不据此判定行动。
export function repeatedActorGesture(actions) {
  if (actions.length !== 3 || actions.some(action => !action)) return false;
  let common;
  for (const action of actions) {
    const chars = Array.from(normalizeRepKey(action.slice(0, 320))).slice(0, 160);
    const pieces = new Set();
    for (let i = 0; i + 4 <= chars.length; i++) {
      const piece = chars.slice(i, i + 4).join('');
      if (!common || common.has(piece)) pieces.add(piece);
    }
    if (!pieces.size) return false;
    common = pieces;
  }
  return true;
}

/**
 * 流式尾段连续复读检测与安全裁切位置（参考 CicaTavern server/whole.mjs:goesRound，AGPL-3.0-only）：
 * 当模型在尾段连续复读同一片段（40–800 字符）3 次时返回应截断的目标长度（保留前 2 份之前的干净正文），否则返回 -1。
 */
export function findRepeatedStreamTailCut(text) {
  const value = String(text ?? '').trimEnd();
  const maxSize = Math.min(800, Math.floor(value.length / 3));
  for (let size = 40; size <= maxSize; size += 1) {
    const tail = value.slice(-size);
    if (value.slice(-size * 2, -size) === tail && value.slice(-size * 3, -size * 2) === tail) {
      return value.length - size * 2;
    }
  }
  return -1;
}

export function hasRepeatedStreamTail(text) {
  return findRepeatedStreamTailCut(text) !== -1;
}

/**
 * 工具循环内“已消费旧大回执”折叠（参考 ElecKoi roleplay-tool-result-pruner，AGPL-3.0）：
 * 在发起下一轮工具请求前，把此前已被模型消费过、且超过 minChars 的工具返回折成一行带 ID 指针的轻摘要，
 * 完整原文留在 rawStore 中供模型必要时通过 tool.readResult 续读。
 */
export function foldConsumedToolMessages(messages, rawStore, { minChars = 240 } = {}) {
  let foldedCount = 0;
  for (const msg of messages) {
    if (msg.role !== 'tool' || msg.name === 'tool.readResult') continue;
    if (typeof msg.content !== 'string' || msg.content.length < minChars) continue;
    if (msg.content.startsWith('{"folded":true,')) continue;
    const resultId = String(msg.toolCallId || `${msg.name}:${rawStore.size + 1}`);
    rawStore.set(resultId, { id: resultId, toolName: msg.name, content: msg.content });
    const preview = msg.content.replace(/\s+/g, ' ').slice(0, 72);
    msg.content = JSON.stringify({
      folded: true,
      toolResultId: resultId,
      toolName: msg.name,
      totalChars: msg.content.length,
      preview,
      readHint: '此前已读过的长回执已折叠，如需复查原文请调用 tool.readResult({ id })',
    });
    foldedCount += 1;
  }
  return foldedCount;
}

// ---------- 内置 3 套开箱即用的 LW 全局预设模板（玩家可直接启用或在此基础上 DIY） ----------

export const BUILTIN_LW_PRESETS = Object.freeze([
  normalizeLwPreset({
    id: 'lw-balanced',
    name: '标准平衡（默认）',
    description: '兼顾探索趣味、人物活人感与高缓存低成本，默认开启本地防复读阻尼与工具回执折叠。',
    gmTone: 'balanced',
    roles: {
      narrator: {
        guidance: '保持自然纯中文叙事，避免无故夹杂零星英文单词（除非作品设定内本就存在的专有名词或科技简称）。',
      },
    },
    tuning: { ...DEFAULT_LW_TUNING },
  }),
  normalizeLwPreset({
    id: 'lw-cinematic-adventure',
    name: '电影感奇遇探索',
    description: '放大探索发现与镜头质感，适合喜欢大世界冒险、鲜活环境与潜台词拉扯的玩家。',
    gmTone: 'adventurous',
    roles: {
      narrator: {
        guidance: '偏向电影实景镜头感：先给声响、光线、气味与人物小动作，再推进对白与冲突；尽量用具体物件和眼神替代直白的情绪旁白；保持自然纯中文叙事，不夹杂无故英文单词。',
      },
      actor: {
        guidance: '优先通过停顿、手头动作、反问和留白表达态度，不必把心里盘算一股脑说透。',
      },
    },
    tuning: { ...DEFAULT_LW_TUNING },
  }),
  normalizeLwPreset({
    id: 'lw-hardcore-realism',
    name: '硬核写实求生',
    description: '收紧资源与风险尺度，强化等价交换、体力代价与场记账目追踪。',
    gmTone: 'hardcore',
    roles: {
      narrator: {
        guidance: '文风冷峻克制，突出环境压迫、体力损耗、物资余量与行动后果，不堆砌华丽修辞；保持自然纯中文叙事，不夹杂无故英文单词。',
      },
      chronicler: {
        guidance: '优先在笔记与动态条目中精确记录物资增减、伤口状态、约定条款与失约账目。',
      },
    },
    tuning: { ...DEFAULT_LW_TUNING },
  }),
]);
