/**
 * NPC 分层档案（确定性模板，零 token）。
 * - T0 首现：职业、脾性、体态、语感
 * - T1 相识：欲望、恐惧、习惯、典型反应
 * - T2 深交：边界、记忆点、压力下的表现
 * 只增不改；同 seed 同人；固定人物（world.npcs[id].profile 已存在）不生成。
 * 档案只含叙述字段，不授予知识、能力、关系或秘密。
 */
import { ContractError } from '../src/validate.mjs';

export const NPC_PROFILE_VERSION = 'npcgen-0.1';

const POOLS = Object.freeze({
  occupation: ['木匠', '厨子', '守卫', '信使', '账房', '园丁', '货郎', '铁匠'],
  temperament: ['沉稳', '急躁', '多疑', '爽朗', '寡言', '谨慎', '固执', '温和'],
  build: ['精瘦', '壮实', '高挑', '矮壮', '匀称'],
  voice: ['说话短促', '慢条斯理', '爱用反问', '低声少语', '嗓门偏大'],
  desire: ['想攒钱离开', '想守住这份差事', '想弄清谁在动手脚', '想被人记住', '想安稳过日子'],
  fear: ['怕丢饭碗', '怕被牵连', '怕黑', '怕欠人情', '怕旧事被翻出来'],
  habit: ['爱搓手指', '说话前先清嗓子', '总把东西归位', '走路贴墙', '习惯性看门口', '笑时不露牙'],
  reactionSound: ['听见响动会停下手里的活', '听到动静先看门口', '会装作没听见'],
  reactionTrace: ['看到痕迹会皱眉', '会蹲下仔细看', '会把东西挪回原位'],
  reactionWatched: ['被注视时会放慢动作', '会别开脸', '会故意找点事做'],
  boundary: ['不碰别人的私物', '不替人担保', '不动锁着的东西', '不在背后传话'],
  memoryPoint: ['左手总戴着旧手套', '说话时习惯摸一下左眉', '身上有股皂角味', '鞋跟磨得很偏'],
  pressureStyle: ['越急越沉默', '压力大时反复检查', '会先退一步再拿主意', '嘴上抱怨但手上不停']
});

function hashSeed(text) {
  let hash = 2166136261;
  for (const char of String(text)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let value = seed;
  return () => {
    value |= 0;
    value = (value + 0x6D2B79F5) | 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(pool, random) {
  return pool[Math.floor(random() * pool.length)];
}

function worldSeedOf(state) {
  return state.meta?.worldSeed
    || state.world?.pack?.id
    || state.world?.id
    || 'world';
}

export function npcProfileSeed(state, npcId, tier) {
  return `${worldSeedOf(state)}:${npcId}:${tier}:${NPC_PROFILE_VERSION}`;
}

function generateFields(state, npcId, tier) {
  // 基础字段永远用 T0 种子，保证“直接生成 T2”和“T0→T1→T2”是同一个人。
  const baseRandom = mulberry32(hashSeed(npcProfileSeed(state, npcId, 0)));
  const fields = {
    occupation: pick(POOLS.occupation, baseRandom),
    temperament: pick(POOLS.temperament, baseRandom),
    build: pick(POOLS.build, baseRandom),
    voice: pick(POOLS.voice, baseRandom)
  };
  if (tier >= 1) {
    const random = mulberry32(hashSeed(npcProfileSeed(state, npcId, 1)));
    fields.desire = pick(POOLS.desire, random);
    fields.fear = pick(POOLS.fear, random);
    fields.habits = [pick(POOLS.habit, random), pick(POOLS.habit, random)];
    fields.reactions = {
      sound: pick(POOLS.reactionSound, random),
      trace: pick(POOLS.reactionTrace, random),
      watched: pick(POOLS.reactionWatched, random)
    };
  }
  if (tier >= 2) {
    const random = mulberry32(hashSeed(npcProfileSeed(state, npcId, 2)));
    fields.boundary = pick(POOLS.boundary, random);
    fields.memoryPoint = pick(POOLS.memoryPoint, random);
    fields.pressureStyle = pick(POOLS.pressureStyle, random);
  }
  return fields;
}

const PROFILE_KEYS = new Set([
  'occupation', 'temperament', 'build', 'voice', 'desire', 'fear',
  'habits', 'reactions', 'boundary', 'memoryPoint', 'pressureStyle'
]);
const STRING_FIELDS = [
  'occupation', 'temperament', 'build', 'voice', 'desire', 'fear',
  'boundary', 'memoryPoint', 'pressureStyle'
];
const REACTION_KEYS = new Set(['sound', 'trace', 'watched']);

export function validateNpcProfile(profile, tier) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    throw new ContractError('seed_npc_profile_invalid', 'not_object');
  }
  for (const key of Object.keys(profile)) {
    if (!PROFILE_KEYS.has(key)) {
      throw new ContractError('seed_npc_profile_invalid', `field:${key}`);
    }
  }
  // 所有已出现的字段都要类型正确，而不只是当前层级要求的字段。
  for (const key of STRING_FIELDS) {
    if (profile[key] !== undefined && (typeof profile[key] !== 'string' || !profile[key])) {
      throw new ContractError('seed_npc_profile_invalid', `type:${key}`);
    }
  }
  if (profile.habits !== undefined) {
    if (!Array.isArray(profile.habits) || !profile.habits.length || profile.habits.length > 3
      || profile.habits.some((habit) => typeof habit !== 'string' || !habit)) {
      throw new ContractError('seed_npc_profile_invalid', 'habits');
    }
  }
  if (profile.reactions !== undefined) {
    if (!profile.reactions || typeof profile.reactions !== 'object' || Array.isArray(profile.reactions)) {
      throw new ContractError('seed_npc_profile_invalid', 'reactions');
    }
    for (const key of Object.keys(profile.reactions)) {
      if (!REACTION_KEYS.has(key)) {
        throw new ContractError('seed_npc_profile_invalid', `reactions:${key}`);
      }
    }
    for (const key of REACTION_KEYS) {
      if (typeof profile.reactions[key] !== 'string' || !profile.reactions[key]) {
        throw new ContractError('seed_npc_profile_invalid', `reactions:${key}`);
      }
    }
  }
  for (const key of ['occupation', 'temperament', 'build', 'voice']) {
    if (typeof profile[key] !== 'string' || !profile[key]) {
      throw new ContractError('seed_npc_profile_invalid', `missing:${key}`);
    }
  }
  if (tier >= 1) {
    for (const key of ['desire', 'fear']) {
      if (typeof profile[key] !== 'string' || !profile[key]) {
        throw new ContractError('seed_npc_profile_invalid', `missing:${key}`);
      }
    }
    if (!Array.isArray(profile.habits) || !profile.habits.length) {
      throw new ContractError('seed_npc_profile_invalid', 'habits');
    }
    if (!profile.reactions || typeof profile.reactions !== 'object') {
      throw new ContractError('seed_npc_profile_invalid', 'reactions');
    }
  }
  if (tier >= 2) {
    for (const key of ['boundary', 'memoryPoint', 'pressureStyle']) {
      if (typeof profile[key] !== 'string' || !profile[key]) {
        throw new ContractError('seed_npc_profile_invalid', `missing:${key}`);
      }
    }
  }
  return true;
}

function fixedProfileOf(state, npcId) {
  const npc = state.world.npcs?.[npcId];
  if (!npc) throw new ContractError('seed_npc_unknown', npcId);
  return npc.profile && typeof npc.profile === 'object' ? npc.profile : null;
}

const FIXED_FORBIDDEN_KEYS = new Set([
  'knowledge', 'beliefs', 'secret', 'secrets', 'abilities', 'inventory', 'observations'
]);

/** 固定人物允许手写任意叙述字段，但不能携带运行时/知识类字段，也不要求生成器的层级字段齐全。 */
export function validateFixedProfile(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    throw new ContractError('seed_npc_profile_invalid', 'fixed_not_object');
  }
  for (const key of Object.keys(profile)) {
    if (FIXED_FORBIDDEN_KEYS.has(key)) {
      throw new ContractError('seed_npc_profile_invalid', `fixed_field:${key}`);
    }
  }
  return true;
}

export function npcProfileOf(state, npcId) {
  const fixed = fixedProfileOf(state, npcId);
  if (fixed) {
    validateFixedProfile(fixed);
    return { kind: 'fixed', tier: 2, seed: null, generatorVersion: null, profile: structuredClone(fixed) };
  }
  const entry = state.run.generatedNpcs?.[npcId];
  if (!entry) return null;
  if (!Number.isInteger(entry.tier) || entry.tier < 0 || entry.tier > 2) {
    throw new ContractError('seed_npc_profile_invalid', 'tier');
  }
  validateNpcProfile(entry.profile, entry.tier);
  return {
    kind: 'generated',
    tier: entry.tier,
    seed: entry.seed,
    generatorVersion: entry.generatorVersion,
    profile: structuredClone(entry.profile),
    history: structuredClone(entry.history || [])
  };
}

export function ensureNpcProfile(state, npcId, tier = 0) {
  if (!Number.isInteger(tier) || tier < 0 || tier > 2) {
    throw new ContractError('seed_npc_tier_invalid', String(tier));
  }
  const fixed = fixedProfileOf(state, npcId);
  if (fixed) return npcProfileOf(state, npcId);

  state.run.generatedNpcs ||= {};
  const existing = state.run.generatedNpcs[npcId];
  if (existing) validateNpcProfile(existing.profile, existing.tier);

  if (existing && existing.tier >= tier) return npcProfileOf(state, npcId);

  const targetTier = Math.max(tier, existing?.tier ?? 0);
  const generated = generateFields(state, npcId, targetTier);
  const merged = { ...generated, ...(existing?.profile || {}) };
  validateNpcProfile(merged, targetTier);

  state.run.generatedNpcs[npcId] = {
    tier: targetTier,
    seed: npcProfileSeed(state, npcId, targetTier),
    generatorVersion: NPC_PROFILE_VERSION,
    profile: merged,
    generatedAt: existing?.generatedAt ?? state.run.clock,
    history: [
      ...(existing?.history || []),
      { tier: targetTier, at: state.run.clock }
    ]
  };
  return npcProfileOf(state, npcId);
}

export function recordInteraction(state, npcId, {
  tier1At = 1, tier2At = 3
} = {}) {
  if (!Number.isInteger(tier1At) || !Number.isInteger(tier2At)
    || tier1At < 1 || tier2At < tier1At) {
    throw new ContractError('seed_npc_threshold_invalid', `${tier1At}/${tier2At}`);
  }
  const npc = state.run.npcs?.[npcId];
  if (!npc) throw new ContractError('seed_npc_unknown', npcId);
  const nextCount = (npc.interactions || 0) + 1;
  const fixed = fixedProfileOf(state, npcId);
  if (fixed) {
    // 先校验并取档案，失败时不增加互动次数。
    const profile = npcProfileOf(state, npcId);
    state.run.npcs[npcId].interactions = nextCount;
    return profile;
  }

  let tier = 0;
  if (nextCount >= tier2At) tier = 2;
  else if (nextCount >= tier1At) tier = 1;
  // ensureNpcProfile 失败会抛错，此时 interactions 仍未写入。
  const profile = ensureNpcProfile(state, npcId, tier);
  state.run.npcs[npcId].interactions = nextCount;
  return profile;
}
