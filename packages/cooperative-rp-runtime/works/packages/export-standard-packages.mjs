// 将三部主力作品（《疯狂水世界》《云养·同城十六人》《末日边缘》）无损打包为标准 lw-work/v1 JSON 作品包。
// 不修改任何原始素材文件；导出后自动过 compileLwWork + lintLwWork 双重校验。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildWaterworldV3Library, WATERWORLD_QUAY_PRICES } from '../waterworld-v3/build-waterworld-v3.mjs';
import { WATERWORLD_V4_OPENINGS } from '../waterworld-v3/waterworld-v4-enrichments.mjs';
import { buildYunyangV3Library, YUNYANG_HEROINES_CATALOG } from '../yunyang-v3/build-yunyang-v3.mjs';
import { buildApocalypseV3Library, buildApocalypseV3Work } from '../apocalypse-v3/build-apocalypse-v3.mjs';
import { LW_WORK_FORMAT, compileLwWork, lintLwWork } from '../../work-package/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

function stripRuntimeIndex(library) {
  return {
    world: structuredClone(library.world),
    rules: structuredClone(library.rules),
    characters: structuredClone(library.characters),
    lore: structuredClone(library.lore),
    playSkills: structuredClone(library.playSkills),
  };
}

function writeJson(relPath, data) {
  const full = resolve(HERE, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, JSON.stringify(data, null, 2), 'utf8');
  return full;
}

export function exportWaterworldPackage() {
  const { library } = buildWaterworldV3Library();
  const base = stripRuntimeIndex(library);
  const goods = {
    shells: { label: '海贝', mode: 'hard', type: 'number', initial: 12, min: 0, max: 999999, unit: '枚', visibility: 'player', rebirth: 'reset' },
    driftwood: { label: '普通漂木', mode: 'hard', type: 'number', initial: 4, min: 0, max: 9999, unit: '根', visibility: 'player', rebirth: 'reset' },
    vine: { label: '坚韧麻藤', mode: 'hard', type: 'number', initial: 2, min: 0, max: 9999, unit: '捆', visibility: 'player', rebirth: 'reset' },
    cloth: { label: '破损布片', mode: 'hard', type: 'number', initial: 1, min: 0, max: 9999, unit: '块', visibility: 'player', rebirth: 'reset' },
    nails: { label: '硬质生铁钉', mode: 'hard', type: 'number', initial: 1, min: 0, max: 9999, unit: '枚', visibility: 'player', rebirth: 'reset' },
    ration: { label: '黑麦口粮', mode: 'hard', type: 'number', initial: 3, min: 0, max: 999, unit: '份', visibility: 'player', rebirth: 'reset' },
    water: { label: '淡水', mode: 'hard', type: 'number', initial: 4, min: 0, max: 999, unit: '袋', visibility: 'player', rebirth: 'reset' },
  };
  const { rationToPlayer, materialBothWays } = WATERWORLD_QUAY_PRICES;
  function quayPurchase(key, price, keywords) {
    const { label, unit } = goods[key];
    return {
      id: `buy_${key}`,
      immediate: true,
      title: `向苏小狸购买${label}（${price} 海贝）`,
      description: `在近岛补给浮台按公开挂牌价消耗 ${price} 枚海贝购入 1 ${unit}${label}。`,
      keywords,
      visibility: 'public',
      requires: { locationIds: ['quay'], ledger: { shells: { gte: price } } },
      effects: { ledgerDelta: { shells: -price, [key]: 1 }, advanceMinutes: 5 },
      receiptTemplate: `你在补给浮台支付 ${price} 枚海贝购入 1 ${unit}${label}（剩余海贝 {{ledger.shells}} 枚，${label} {{ledger.${key}}} ${unit}）。`,
    };
  }

  const harvest = { driftwood: 3, vine: 2, water: 2 };
  const salvage = { ration: -1, water: -1, driftwood: 3, nails: 2, cloth: 1, shells: 2 };
  function gatheringReceipt(activity, delta) {
    const keys = Object.keys(delta);
    const gained = keys.filter(key => delta[key] > 0);
    const spent = keys.filter(key => delta[key] < 0);
    const amount = (key, count) => `${goods[key].label}${count}${goods[key].unit}`;
    const quantities = items => items.map(key => amount(key, Math.abs(delta[key]))).join('、');
    const balance = [...gained, ...spent].map(key => amount(key, `{{ledger.${key}}}`)).join('、');
    return `本次${activity}所得：${quantities(gained)}。`
      + (spent.length ? `本次消耗：${quantities(spent)}。` : '')
      + `结余（含原有库存）：${balance}。`;
  }

  const pkg = {
    format: LW_WORK_FORMAT,
    manifest: {
      id: base.world.id,
      title: base.world.title,
      version: '4.5.0',
      defaultDifficultyMode: 'hardcore',
      summary: '无尽汪洋十重天灾生存冒险完全体：18 处带船级硬门禁海域舞台、10 位含 0942 原典洋葱厚档与裁判槽的航海者、14 类大洋生态、14 项 0→3 级造船/领地/觉醒硬账闭环与 730+ 大世界风物。',
      tags: ['海洋生存', '大世界书', '造船改装', '天灾探索', '序列晋升'],
    },
    openings: structuredClone(WATERWORLD_V4_OPENINGS),
    ...base,
    ledger: {
      fields: {
        ...goods,
        ship_level: { label: '灵魂之舟等级', mode: 'hard', type: 'number', initial: 0, min: 0, max: 10, unit: '级', visibility: 'public', rebirth: 'reset' },
        ship_hp: { label: '船体耐久', mode: 'hard', type: 'number', initial: 30, min: 0, max: 600, visibility: 'public', rebirth: 'reset' },
        island_claimed: { label: '已认领近岛领地', mode: 'hard', type: 'boolean', initial: false, visibility: 'player', rebirth: 'reset' },
        sea_weather: {
          label: '当前海况天色',
          mode: 'ai',
          analyzer: 'arbiter',
          type: 'string',
          initial: '海雾微散',
          allowedValues: ['晴朗微风', '海雾微散', '低气压阴云', '阵雨起浪', '初啼涌浪', '酸雾逼近'],
          promptHint: '根据大洋天数与本轮海况从允许枚举中更新当前海况天色。',
          visibility: 'public',
          rebirth: 'reset',
        },
        voyage_goal: {
          label: '当前航行要务',
          mode: 'ai',
          analyzer: 'chronicler',
          type: 'string',
          initial: '筹齐四料将木排升至 1 级轻型梭舟，应对第 3 天初啼涌浪',
          maxLen: 200,
          promptHint: '结合本轮已落地进展，用一句简短中文概括玩家眼下最紧迫的航海/筹料目标。',
          visibility: 'player',
          rebirth: 'reset',
        },
        player_sequence: {
          label: '序列觉醒阶位',
          mode: 'ai',
          analyzer: 'chronicler',
          type: 'string',
          initial: '未觉醒凡人',
          maxLen: 48,
          promptHint: '玩家尚未觉醒序列时保持「未觉醒凡人」；仅在剧情明确完成序列觉醒或晋阶后更新（如「深海猎手 · 一阶」）。',
          visibility: 'public',
          rebirth: 'reset',
        },
        discovered_islands: {
          label: '雷达已发现岛屿与敌舰',
          mode: 'ai',
          analyzer: 'chronicler',
          type: 'json',
          initial: [
            { name: '近岛（领地主岛）', type: 'island', bearing: 315, dist: '0.8', distNum: 0.8, tier: 'T1', status: '待探索', desc: '林木与领地石碑所在，认领后可按周期采集淡水与韧藤。' },
            { name: '浅滩沉船区', type: 'island', bearing: 65, dist: '1.4', distNum: 1.4, tier: 'T1', status: '待探索', desc: '低潮可见半淹旧船骸，适合谨慎打捞漂木、破帆布与铁钉。' },
          ],
          maxLen: 4000,
          promptHint: '仅当剧情新发现岛屿、礁石或敌对海盗船时，在现有数组中追加/更新条目（每项含 name、type(island/hostile)、bearing(0-359)、dist、tier、status、desc）。',
          visibility: 'player',
          rebirth: 'reset',
        },
        ocean_leaderboards: {
          label: '大洋三榜排行',
          mode: 'ai',
          analyzer: 'chronicler',
          type: 'json',
          initial: {
            combat: [
              { name: '黑潮·沈骁', seq: '深海猎手', tier: '轻型快船', seqLevel: 2 },
              { name: '雾灯·林婉清', seq: '潮汐技师', tier: '净水工作艇', seqLevel: 1 },
              { name: '潮商·苏小狸', seq: '行商算师', tier: '浮台货驳', seqLevel: 1 },
            ],
            wealth: [
              { name: '潮商·苏小狸', wealth: 420 },
              { name: '黑潮·沈骁', wealth: 280 },
              { name: '雾灯·林婉清', wealth: 165 },
            ],
            islands: [
              { name: '黑潮·沈骁', levelSum: 4, islandCount: 2 },
              { name: '潮商·苏小狸', levelSum: 2, islandCount: 1 },
              { name: '雾灯·林婉清', levelSum: 1, islandCount: 1 },
            ],
          },
          maxLen: 3600,
          promptHint: '仅当大洋公告或剧情明确刷新战力/财富/岛屿三榜排名时，按 { combat:[{name,seq,tier,seqLevel}], wealth:[{name,wealth}], islands:[{name,levelSum,islandCount}] } 结构更新。',
          visibility: 'public',
          rebirth: 'reset',
        },
      },
    },
    actions: [
      quayPurchase('ration', rationToPlayer, ['买口粮', '买黑麦口粮']),
      quayPurchase('driftwood', materialBothWays, ['买漂木', '买木头']),
      quayPurchase('vine', materialBothWays, ['买麻藤']),
      quayPurchase('cloth', materialBothWays, ['买布片']),
      quayPurchase('nails', materialBothWays, ['买铁钉', '买生铁钉']),
      {
        id: 'upgrade_ship_lv1',
        title: '升级灵魂之舟 0→1 级（轻型梭舟）',
        description: '在修船棚齐备 15 漂木、8 麻藤、4 布片、5 铁钉，将 0 级木排升级为 1 级轻型梭舟（耐久 60）。',
        keywords: ['升级灵魂之舟', '升1级船', '造轻型梭舟', '升船'],
        visibility: 'public',
        requires: {
          locationIds: ['workshop'],
          ledger: {
            ship_level: { eq: 0 },
            driftwood: { gte: 15 },
            vine: { gte: 8 },
            cloth: { gte: 4 },
            nails: { gte: 5 },
          },
        },
        effects: {
          ledgerDelta: { driftwood: -15, vine: -8, cloth: -4, nails: -5 },
          ledgerSet: { ship_level: 1, ship_hp: 60 },
          emitEvents: ['evt_ship_upgraded_lv1'],
          advanceMinutes: 60,
        },
        receiptTemplate: '四料齐备，灵魂之舟顺利升级为 1 级【轻型梭舟】（耐久 {{ledger.ship_hp}}）。',
      },
      {
        id: 'claim_near_island',
        title: '在近岛岛心滴血认领领地',
        description: '抵达近岛岛心后完成领地石碑认领，绑定个人近岛领地归属（后续可按周期采收）。',
        keywords: ['认领近岛', '滴血认领', '绑定领地'],
        visibility: 'player',
        requires: { locationIds: ['near-island'], ledger: { island_claimed: { eq: false } } },
        effects: { ledgerSet: { island_claimed: true }, emitEvents: ['evt_near_island_claimed'], advanceMinutes: 15 },
        receiptTemplate: '你已在近岛岛心石碑完成领地认领，近岛归属正式绑定。',
      },
      {
        id: 'buy_water_supply',
        immediate: true,
        title: '在补给浮台采购淡水（1 海贝换 2 袋）',
        description: '在近岛补给浮台或洋流商会母舰消耗 1 枚海贝购入 2 袋干净淡水。',
        keywords: ['买淡水', '补水'],
        visibility: 'public',
        requires: { locationIds: ['quay', 'merchant-flotilla-hull'], ledger: { shells: { gte: 1 } } },
        effects: { ledgerDelta: { shells: -1, water: 2 }, advanceMinutes: 5 },
        receiptTemplate: '你支付 1 枚海贝补足 2 袋淡水（剩余海贝 {{ledger.shells}}，淡水 {{ledger.water}}）。',
      },
      {
        id: 'harvest_near_island',
        title: `近岛领地周期采收（+${harvest.driftwood} 漂木 / +${harvest.vine} 麻藤 / +${harvest.water} 淡水）`,
        description: '在已认领的近岛岛心收集林木、韧藤与泉水，耗时 60 分钟。',
        keywords: ['领地采收', '采收近岛', '采集资源'],
        visibility: 'player',
        requires: { locationIds: ['near-island'], ledger: { island_claimed: { eq: true } } },
        effects: { ledgerDelta: harvest, advanceMinutes: 60 },
        receiptTemplate: gatheringReceipt('采收', harvest),
      },
      {
        id: 'salvage_wreck_run',
        title: `低潮沉船区打捞作业（耗 ${-salvage.ration} 口粮 ${-salvage.water} 淡水）`,
        description: `在浅滩沉船外缘或废船坟场趁低潮入舱打捞，消耗 ${-salvage.ration} 份口粮与 ${-salvage.water} 袋淡水，换取建材与海贝。`,
        keywords: ['沉船打捞', '打捞船骸', '入舱搜刮'],
        visibility: 'public',
        requires: { locationIds: ['wreck', 'ship-graveyard-shoal'], ledger: { ration: { gte: -salvage.ration }, water: { gte: -salvage.water } } },
        effects: { ledgerDelta: salvage, advanceMinutes: 45 },
        receiptTemplate: gatheringReceipt('打捞', salvage),
      },
      {
        id: 'repair_ship_hull',
        immediate: true,
        title: '修补灵魂之舟船体（耗 2 漂木 1 铁钉，+25 耐久）',
        description: '在修船棚、木排甲板或商团母舰修补开裂船板与接缝，恢复 25 点船体耐久。',
        keywords: ['修船', '修补船体', '补漏'],
        visibility: 'public',
        requires: { locationIds: ['workshop', 'raft', 'merchant-flotilla-hull'], ledger: { driftwood: { gte: 2 }, nails: { gte: 1 } } },
        effects: { ledgerDelta: { driftwood: -2, nails: -1, ship_hp: 25 }, advanceMinutes: 30 },
        receiptTemplate: '你完成船体补漏加固，当前耐久 {{ledger.ship_hp}}（剩余漂木 {{ledger.driftwood}}、铁钉 {{ledger.nails}}）。',
      },
      {
        id: 'upgrade_ship_lv2',
        title: '升级灵魂之舟 1→2 级（防酸单桅帆船）',
        description: '在修船棚或洋流商会母舰齐备 20 海贝、24 漂木、12 麻藤、8 布片、12 铁钉，重构为 2 级防酸单桅帆船（耐久 120，扛第 7 天浅绿酸雾并解锁二级深海）。',
        keywords: ['升2级船', '防酸单桅帆船', '二级船'],
        visibility: 'public',
        requires: {
          locationIds: ['workshop', 'merchant-flotilla-hull'],
          ledger: { ship_level: { eq: 1 }, shells: { gte: 20 }, driftwood: { gte: 24 }, vine: { gte: 12 }, cloth: { gte: 8 }, nails: { gte: 12 } },
        },
        effects: {
          ledgerDelta: { shells: -20, driftwood: -24, vine: -12, cloth: -8, nails: -12 },
          ledgerSet: { ship_level: 2, ship_hp: 120 },
          emitEvents: ['evt_ship_upgraded_lv2'],
          advanceMinutes: 90,
        },
        receiptTemplate: '灵魂之舟进阶为 2 级【防酸单桅帆船】（耐久 {{ledger.ship_hp}}），已解锁二级深海航道。',
      },
      {
        id: 'upgrade_ship_lv3',
        title: '升级灵魂之舟 2→3 级（武装双桅战船）',
        description: '在修船棚或洋流商会母舰齐备 45 海贝、40 漂木、20 麻藤、14 布片、22 铁钉，重构为 3 级武装双桅战船（耐久 220，抗衡血月浅潮兽群）。',
        keywords: ['升3级船', '武装双桅战船', '三级船'],
        visibility: 'public',
        requires: {
          locationIds: ['workshop', 'merchant-flotilla-hull'],
          ledger: { ship_level: { eq: 2 }, shells: { gte: 45 }, driftwood: { gte: 40 }, vine: { gte: 20 }, cloth: { gte: 14 }, nails: { gte: 22 } },
        },
        effects: {
          ledgerDelta: { shells: -45, driftwood: -40, vine: -20, cloth: -14, nails: -22 },
          ledgerSet: { ship_level: 3, ship_hp: 220 },
          emitEvents: ['evt_ship_upgraded_lv3'],
          advanceMinutes: 120,
        },
        receiptTemplate: '灵魂之舟进阶为 3 级【武装双桅战船】（耐久 {{ledger.ship_hp}}），正式拥有深海主力战力。',
      },
      {
        id: 'awaken_sequence_tier1',
        title: '一阶·启灵序列觉醒核验（15 海贝）',
        description: '驾 1 级及以上船只抵达古碑遗迹荒岛或已认领近岛岛心，投入 15 枚海贝海洋源质完成一阶启灵觉醒。',
        keywords: ['序列觉醒', '一阶启灵', '启灵仪式'],
        visibility: 'player',
        requires: {
          locationIds: ['ancient-stele-islet', 'near-island'],
          ledger: { ship_level: { gte: 1 }, shells: { gte: 15 } },
        },
        effects: {
          ledgerDelta: { shells: -15 },
          emitEvents: ['evt_sequence_tier1_awakened'],
          advanceMinutes: 45,
        },
        receiptTemplate: '海洋源质没入眉心，你已完成【一阶·启灵】超凡序列觉醒（剩余海贝 {{ledger.shells}}）。',
      },
    ],
    scheduleGoalActions: [
      {
        id: 'restock_quay',
        title: '给浮台散货摊补货（交 2 根漂木）',
        description: '花 5 分钟把 2 根普通漂木搬到浮台散货摊，缓解抢购压力。不收海贝。',
        visibility: 'public',
        immediate: false,
        relievesClockId: 'clk_quay_supply_squeeze',
        requires: { locationIds: ['quay'], ledger: { driftwood: { gte: 2 } } },
        effects: { ledgerDelta: { driftwood: -2 }, advanceMinutes: 5 },
        receiptTemplate: '你把 2 根普通漂木交给浮台散货摊，船上还剩 {{ledger.driftwood}} 根。',
      },
    ],
    ui: {
      initialState: {
        activeTab: 'vessel',
        pinnedNotes: [],
      },
      rebirth: {
        activeTab: 'keep',
        pinnedNotes: 'reset',
      },
      templates: [
        {
          id: 'seanav-v9',
          title: '深海远航魔导仪 · 三榜仓库版 (v9)',
          htmlFile: 'ui/seanav-v9.html',
          placement: 'side',
          order: 10,
        },
      ],
      projection: {
        海贝: 'ledger.shells',
        普通漂木: 'ledger.driftwood',
        坚韧麻藤: 'ledger.vine',
        破损布片: 'ledger.cloth',
        硬质生铁钉: 'ledger.nails',
        黑麦口粮: 'ledger.ration',
        淡水: 'ledger.water',
        船级: 'ledger.ship_level',
        船体耐久: 'ledger.ship_hp',
        当前地点: 'location.name',
        海况天色: 'ai.sea_weather',
        当前航行要务: 'ai.voyage_goal',
        序列阶位: 'ai.player_sequence',
        已发现海域目标: 'ai.discovered_islands',
        大洋三榜: 'ai.ocean_leaderboards',
        初啼涌浪前兆: 'clocks.clk_day3_wave_omen.current',
      },
    },
  };

  const filePath = writeJson('waterworld/work.json', pkg);
  const compiled = compileLwWork(filePath);
  const lint = lintLwWork(compiled);
  return { id: 'waterworld', filePath, compiled, lint };
}

export function exportYunyangPackage() {
  // 以 C01 为底本提取全城 48 人与 32 地点，并为全部 16 位女主自动装配多开局入口 openings[C01..C16]！
  const first = buildYunyangV3Library({ heroineId: 'C01' });
  const base = stripRuntimeIndex(first.library);

  const readHeroineDims = (id) => {
    const f = resolve(HERE, `yunyang/ui/app/data/heroines/${id}.js`);
    if (!existsSync(f)) return {};
    const m = readFileSync(f, 'utf8').match(/dims:\s*(\{[\s\S]*?\})/);
    if (!m) return {};
    try { return JSON.parse(m[1]); } catch { return {}; }
  };

  const openings = [];
  for (const item of YUNYANG_HEROINES_CATALOG) {
    const built = buildYunyangV3Library({ heroineId: item.id });
    const op = built.library.world.opening;
    const hDims = readHeroineDims(item.id);
    openings.push({
      id: item.id,
      label: `${item.name}（${item.id}）`,
      time: op.time,
      phase: op.phase,
      locationId: op.locationId,
      present: op.present,
      summary: op.summary,
      ...(op.playerOpening ? { playerOpening: op.playerOpening } : {}),
      ledgerOverrides: {
        opening_id: item.id,
        matched_heroine: item.name,
        dim_de: Number(hDims['德'] ?? 55),
        dim_zhi: Number(hDims['智'] ?? 55),
        dim_ti: Number(hDims['体'] ?? 55),
        dim_mei: Number(hDims['美'] ?? 55),
        dim_lao: Number(hDims['劳'] ?? 55),
      },
    });
  }

  base.world.id = 'yunyang-sixteen-city';
  base.world.title = '云养·同城十六人';
  // 使单包 16 开局共享的初遇后条目与怀疑时钟不硬绑在 C01 单一姓名上
  for (const e of base.lore.entries) {
    if (e.id === 'yy_player_app_secret') {
      e.text = '你在手机《云养》上选中了与眼前人相似的对象。对方并不因此知道你的屏幕内容；两者有何联系尚无定论。';
    }
    if (e.id === 'yy_opening_first_meeting') {
      e.title = '街头初遇：第一次照面';
      e.tags = ['初遇', '开场'];
      e.triggers.locations = [];
    }
    if (e.id === 'evt_first_meeting_done') e.text = '第一次照面告一段落，双方各自回到手头的事务或离开初遇地点。';
    if (e.id === 'yy_opening_after_meeting') {
      e.title = '初遇之后：女主已回归各自日常节奏';
      e.tags = ['日常'];
      e.text = '第一次照面已经结束，双方各自回归日常，彼此印象取决于实际发生的交往。';
    }
  }
  for (const clk of base.lore.clocks ?? []) {
    if (clk.id === 'clk_truth_suspicion') {
      clk.title = '匹配女主对云养巧合的怀疑累计';
      clk.visibility = { scope: 'world_only', actorIds: [] };
    }
  }
  // 补齐初遇转日常与边界暂停的显式事件节点声明，使阶段切换与静态体检闭环
  if (!base.lore.entries.some(e => e.id === 'evt_first_meeting_done')) {
    base.lore.entries.push({
      id: 'evt_first_meeting_done',
      title: '节点：初次现实照面结束、转入同城日常阶段',
      family: 'event_node',
      tags: ['阶段切换', '初遇结束'],
      when: '玩家与当前匹配女主完成初次现实照面后（例如离开初遇场所、结束首场交谈或跨过首夜），触发本节点进入日常同城阶段',
      text: '初次照面已经自然收束，匹配女主与同城人物全面按各自排班与日常节奏运转，城市生活步入日常阶段。',
      mode: 'smart',
      priority: 85,
      triggers: { phases: ['first_meeting'] },
      effects: { emitEventId: 'evt_first_meeting_done', phaseTransition: 'daily_life' },
      initialVisibility: { scope: 'world_only', actorIds: [] },
      targetRoles: ['arbiter'],
    });
  }
  if (!base.lore.entries.some(e => e.id === 'evt_channel_paused')) {
    base.lore.entries.push({
      id: 'evt_channel_paused',
      title: '节点：角色明确叫停，越界接触暂停',
      family: 'event_node',
      tags: ['边界控制', '叫停暂停'],
      when: '任一女主明确说出停下、不想聊或要求保持距离时，由判官触发本节点以暂停继续传声或纠缠',
      text: '对方已经明确划清界限并要求暂停，对应越界打扰与传声立即中止，须尊重距离待气氛自然平复。',
      mode: 'smart',
      priority: 95,
      effects: { emitEventId: 'evt_channel_paused' },
      initialVisibility: { scope: 'world_only', actorIds: [] },
      targetRoles: ['arbiter'],
    });
  }

  const pkg = {
    format: LW_WORK_FORMAT,
    manifest: {
      id: 'yunyang-sixteen-city',
      title: '云养·同城十六人',
      version: '4.0.0',
      summary: '同城十六位独立女主与三十二位街坊熟人共存的清甜都市群像：16 电影级丰满开局、Tier A 慢热甜蜜加速器、81 礼物性格分化与新版 LW 判官世界意志全适配。',
      tags: ['现代都市', '群像十六人', '清甜日常', '多开局入口', '手机交互'],
    },
    openings,
    ...base,
    ledger: {
      fields: {
        opening_id: { label: '匹配开局代号', mode: 'hard', type: 'string', initial: 'C01', visibility: 'player', rebirth: 'keep' },
        matched_heroine: { label: '手机匹配对象', mode: 'hard', type: 'string', initial: '林晚枝', visibility: 'player', rebirth: 'keep' },
        relationship_stage: { label: '关系阶段', mode: 'hard', type: 'string', initial: '初识', visibility: 'player', rebirth: 'reset' },
        wealth: { label: '可用资金', mode: 'hard', type: 'number', initial: 3000, min: 0, max: 9999999, unit: '元', visibility: 'player', rebirth: 'reset' },
        wealth_points: { label: '云养财富点', mode: 'hard', type: 'number', initial: 30, min: 0, max: 999, unit: '点', visibility: 'player', rebirth: 'reset' },
        stamina: { label: '今日体力', mode: 'hard', type: 'number', initial: 100, min: 0, max: 100, visibility: 'player', rebirth: 'reset' },
        action_points: { label: '今日行动点', mode: 'hard', type: 'number', initial: 6, min: 0, max: 12, visibility: 'player', rebirth: 'reset' },
        app_affinity: { label: '云养手机亲近值', mode: 'hard', type: 'number', initial: 10, min: 0, max: 100, visibility: 'player', rebirth: 'reset' },
        app_trust: { label: '云养手机信任值', mode: 'hard', type: 'number', initial: 10, min: 0, max: 100, visibility: 'player', rebirth: 'reset' },
        truth_progress: { label: '真相察觉度', mode: 'hard', type: 'number', initial: 0, min: 0, max: 100, unit: '%', visibility: 'player', rebirth: 'reset' },
        dim_de: { label: '五维·德', mode: 'hard', type: 'number', initial: 56, min: 0, max: 100, visibility: 'player', rebirth: 'reset' },
        dim_zhi: { label: '五维·智', mode: 'hard', type: 'number', initial: 58, min: 0, max: 100, visibility: 'player', rebirth: 'reset' },
        dim_ti: { label: '五维·体', mode: 'hard', type: 'number', initial: 42, min: 0, max: 100, visibility: 'player', rebirth: 'reset' },
        dim_mei: { label: '五维·美', mode: 'hard', type: 'number', initial: 70, min: 0, max: 100, visibility: 'player', rebirth: 'reset' },
        dim_lao: { label: '五维·劳', mode: 'hard', type: 'number', initial: 54, min: 0, max: 100, visibility: 'player', rebirth: 'reset' },
        city_weather: {
          label: '同城天气',
          mode: 'ai',
          analyzer: 'arbiter',
          type: 'string',
          initial: '傍晚微凉',
          allowedValues: ['晴朗', '多云', '微雨', '傍晚微凉', '夜风微暖', '骤雨'],
          promptHint: '根据当下时段与场景描写从允许列表中更新同城天气。',
          visibility: 'public',
          rebirth: 'reset',
        },
        heroine_impression: {
          label: '在场人物外在神情',
          mode: 'ai',
          analyzer: 'chronicler',
          type: 'string',
          initial: '礼貌带疏离，专心忙手头的事',
          maxLen: 200,
          promptHint: '仅依据在场人物本轮公开言行与神态，用简短中文概括其外在反应（严禁泄漏内心私密想法或云养秘密）。',
          visibility: 'player',
          rebirth: 'reset',
        },
        daily_focus: {
          label: '眼下生活线索',
          mode: 'ai',
          analyzer: 'chronicler',
          type: 'string',
          initial: '自然结识同城街区人物，守住现实分寸',
          maxLen: 200,
          promptHint: '用一句简短中文概括玩家当前在城市生活中的主要线索或约定。',
          visibility: 'player',
          rebirth: 'reset',
        },
      },
    },
    actions: [
      {
        id: 'phone_claim_daily',
        immediate: true,
        title: '云养手机每日签到（+200 元）',
        description: '在私密云养手机界面完成日常签到，消耗 1 行动点并领取 200 元可用资金（仅玩家本人可见）。',
        keywords: ['手机签到', '领签到奖励'],
        visibility: 'player',
        requires: { ledger: { action_points: { gte: 1 } } },
        effects: { ledgerDelta: { action_points: -1, wealth: 200 }, advanceMinutes: 2 },
        receiptTemplate: '你在云养手机完成签到，资金增至 {{ledger.wealth}} 元，剩余行动点 {{ledger.action_points}}。',
      },
      {
        id: 'phone_send_small_gift',
        immediate: true,
        title: '在云养手机投放一份小礼物（-120 元）',
        description: '消耗 120 元和 1 行动点通过云养手机发起一次匿名小礼物投放（对方是否收下或起疑仍由现实与本人判断）。',
        keywords: ['云养送礼', '手机买礼物'],
        visibility: 'player',
        requires: { ledger: { wealth: { gte: 120 }, action_points: { gte: 1 } } },
        effects: { ledgerDelta: { wealth: -120, action_points: -1 }, advanceMinutes: 5 },
        receiptTemplate: '你在云养手机支付 120 元发起一份小礼物投放（剩余资金 {{ledger.wealth}} 元）。',
      },
    ],
    ui: {
      initialState: {
        phoneStorage: {},
        activeTab: 'program',
        selectedContactId: 'heroine_C01',
        draftMessage: '',
        queuedOps: [],
        pendingSummaries: [],
        pendingSensoryNotices: [],
        daily: null,
        gift_log: [],
        current_outfit: '',
        touch_today: null,
        trust_day: '',
        wishStages: {},
        mindLog: [],
        quizCompleted: false,
        skipQuiz: false,
        matchRecord: null,
        matchSummary: '',
      },
      rebirth: {
        phoneStorage: 'reset',
        activeTab: 'keep',
        selectedContactId: 'keep',
        draftMessage: 'reset',
        queuedOps: 'reset',
        pendingSummaries: 'reset',
        pendingSensoryNotices: 'reset',
        daily: 'reset',
        gift_log: 'reset',
        current_outfit: 'reset',
        touch_today: 'reset',
        trust_day: 'reset',
        wishStages: 'reset',
        mindLog: 'reset',
        quizCompleted: 'keep',
        skipQuiz: 'keep',
        matchRecord: 'keep',
        matchSummary: 'keep',
      },
      templates: [
        {
          id: 'yunyang-phone-os',
          title: '云养·同城手机 OS（完整原版）',
          entryFile: 'ui/app/lw-phone-entry.html',
          placement: 'floating',
          order: 10,
        },
      ],
      projection: {
        匹配对象: 'ledger.matched_heroine',
        关系阶段: 'ledger.relationship_stage',
        资金: 'ledger.wealth',
        云养财富: 'ledger.wealth_points',
        体力: 'ledger.stamina',
        行动点: 'ledger.action_points',
        手机亲近: 'ledger.app_affinity',
        手机信任: 'ledger.app_trust',
        真相察觉: 'ledger.truth_progress',
        五维德: 'ledger.dim_de',
        五维智: 'ledger.dim_zhi',
        五维体: 'ledger.dim_ti',
        五维美: 'ledger.dim_mei',
        五维劳: 'ledger.dim_lao',
        当前地点: 'location.name',
        同城天气: 'ai.city_weather',
        外在神情: 'ai.heroine_impression',
        当前线索: 'ai.daily_focus',
      },
    },
  };

  const filePath = writeJson('yunyang/work.json', pkg);
  const compiled = compileLwWork(filePath, { openingId: 'C01' });
  const lint = lintLwWork(compiled);
  return { id: 'yunyang', filePath, compiled, lint };
}

export function exportApocalypsePackage() {
  const { rawWorkJson } = buildApocalypseV3Work();
  const pkg = {
    ...structuredClone(rawWorkJson),
    format: LW_WORK_FORMAT,
  };

  const filePath = writeJson('apocalypse/work.json', pkg);
  const compiled = compileLwWork(filePath);
  const lint = lintLwWork(compiled);
  return { id: 'apocalypse', filePath, compiled, lint };
}

export function exportAllStandardPackages() {
  return [
    exportWaterworldPackage(),
    exportYunyangPackage(),
    exportApocalypsePackage(),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const results = exportAllStandardPackages();
  for (const r of results) {
    console.log(JSON.stringify({
      id: r.id,
      filePath: r.filePath,
      openingsCount: r.compiled.openings.length,
      lintOk: r.lint.ok,
      errors: r.lint.errors,
      warningsCount: r.lint.warnings.length,
      warningsSample: r.lint.warnings.slice(0, 5),
      stats: r.lint.stats,
    }, null, 2));
  }
}
