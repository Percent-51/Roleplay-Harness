// Desktop v17 UI clean defaults, themes, and static engine/plugin metadata.
// Zero mock cards, zero mock chat logs, zero embedded secrets, zero absolute paths.

import {
  BRAND_LOGO_PEARL_NAVY,
  BRAND_LOGO_RPH_VECTOR_PATH,
  BRAND_LOGO_RPH_VECTOR_SVG,
  BRAND_LOGO_RPH_MARK_LIGHT,
  BRAND_LOGO_RPH_MARK_DARK,
  BRAND_LOGO_OFFICIAL,
  ENGINE_DEFAULT_COVERS,
  BUILTIN_WORK_COVERS,
  AMBIENT_BACKDROP_PRESETS,
  PERSONA_AVATAR_PRESETS,
  PLUGIN_CARD_ART,
  SPLASH_BACKDROPS,
  PLAY_BACKDROP_LIGHT,
  PLAY_BACKDROP_DARK,
  XIAOBAO_WELCOME_ART,
  XIAOBAO_EMPTY_BAG_ART,
  XIAOBAO_WORKING_ART,
  XIAOBAO_ERROR_ART,
  getDefaultCoverForSystem,
  getDefaultCoverForWork,
  isDefaultCoverUrl,
  getPlayReadingBackdrop,
  getAmbientBackdropById,
  getPersonaAvatarById,
  getPluginCardArt
} from "./brand-assets.mjs";

import {
  DEFAULT_THEME_FAMILY,
  DEFAULT_THEME_MODE,
  OFFICIAL_THEME_FAMILIES,
  THEME_MODE_OPTIONS,
  LEGACY_THEME_MAP,
  createOfficialThemeEntries,
  resolveThemeState
} from "./theme-system.mjs";

export const DEFAULT_COVER_URL = ENGINE_DEFAULT_COVERS.sillytavern;

export const BRAND_BADGE_SVG = BRAND_LOGO_OFFICIAL;

export const WELCOME_ART_SVG = XIAOBAO_WELCOME_ART;

export const EMPTY_BAG_ART_SVG = XIAOBAO_EMPTY_BAG_ART;

export const WORKING_ART_SVG = XIAOBAO_WORKING_ART;

export const ERROR_ART_SVG = XIAOBAO_ERROR_ART;

export {
  BRAND_LOGO_PEARL_NAVY,
  BRAND_LOGO_RPH_VECTOR_PATH,
  BRAND_LOGO_RPH_VECTOR_SVG,
  BRAND_LOGO_RPH_MARK_LIGHT,
  BRAND_LOGO_RPH_MARK_DARK,
  BRAND_LOGO_OFFICIAL,
  DEFAULT_THEME_FAMILY,
  DEFAULT_THEME_MODE,
  OFFICIAL_THEME_FAMILIES,
  THEME_MODE_OPTIONS,
  LEGACY_THEME_MAP,
  resolveThemeState,
  ENGINE_DEFAULT_COVERS,
  BUILTIN_WORK_COVERS,
  AMBIENT_BACKDROP_PRESETS,
  PERSONA_AVATAR_PRESETS,
  PLUGIN_CARD_ART,
  SPLASH_BACKDROPS,
  PLAY_BACKDROP_LIGHT,
  PLAY_BACKDROP_DARK,
  XIAOBAO_WELCOME_ART,
  XIAOBAO_EMPTY_BAG_ART,
  XIAOBAO_WORKING_ART,
  XIAOBAO_ERROR_ART,
  getDefaultCoverForSystem,
  getDefaultCoverForWork,
  isDefaultCoverUrl,
  getPlayReadingBackdrop,
  getAmbientBackdropById,
  getPersonaAvatarById,
  getPluginCardArt
};

export const PREFS_STORAGE_KEY = "desktop02.v17.ui.prefs.v1";

export const THEMES = Object.freeze([
  ...createOfficialThemeEntries(),
  { id: "tide-breeze", name: "潮汐海风", desc: "兼容 · 映射海雾清岚浅色", mode: "light", bg: "#f5f8f7", surface: "#fcfdfc", accent: "#09685f", legacy: true },
  { id: "xiaobao-warm", name: "晴空清透", desc: "经典可选 · 晴空蓝", mode: "light", bg: "#f1f6fc", surface: "#ffffff", accent: "#2b7de9", legacy: true },
  { id: "luminous-dawn", name: "晨光星云", desc: "经典可选 · 柔金呼吸感", mode: "light", bg: "#fffefc", surface: "#f7f5f2", accent: "#d96832", legacy: true },
  { id: "parchment", name: "宣纸书卷", desc: "兼容 · 映射书卷晴光浅色", mode: "light", bg: "#f2ead8", surface: "#faf5e8", accent: "#9a3f18", legacy: true },
  { id: "sakura-milk", name: "绯樱奶白", desc: "经典可选 · 莓果玫瑰", mode: "light", bg: "#fdf0f4", surface: "#ffffff", accent: "#d6457b", legacy: true },
  { id: "wisteria-haze", name: "暮岚紫藤", desc: "经典可选 · 鸢尾紫韵", mode: "light", bg: "#f3effc", surface: "#fcfaff", accent: "#7450d8", legacy: true },
  { id: "tide-harbor", name: "潮汐港湾", desc: "兼容 · 映射海雾清岚深色", mode: "dark", bg: "#102326", surface: "#152b2e", accent: "#8cdbc5", legacy: true },
  { id: "espresso-hearth", name: "焦糖壁炉", desc: "兼容 · 映射书卷晴光深色", mode: "dark", bg: "#1a120d", surface: "#281c15", accent: "#eab349", legacy: true }
]);

export function createDefaultSystems() {
  return [
    {
      id: "sillytavern",
      runtimeId: "sillytavern",
      name: "SillyTavern",
      fullName: "SillyTavern · 原卡高兼容直玩（优先推荐）",
      version: "v1.19",
      size: "内置",
      installed: true,
      supportsReasoningEffort: false,
      summary: "完整保留酒馆原卡界面、状态栏与预设手感。",
      details: "直接兼容主流酒馆角色卡、世界书、正则与交互面板，不改原卡味道，导入就能玩。",
      engineConfig: {
        contextPolicy: "32K 原味拼装（优先世界书深度）",
        postPrompt: "遵循原卡人设与文风要求，严禁替玩家行动或擅自推进结局。",
        sandboxLevel: "标准沙箱（允许本地渲染，拦截未知外链）",
        regexScope: "仅显示层渲染（不污染模型上下文）"
      },
      presets: [],
      globalRegexes: []
    },
    {
      id: "agent-tavern",
      runtimeId: "agent-tavern",
      name: "Agent-Tavern",
      fullName: "Agent-Tavern · 智能增强 Beta",
      version: "v0.2",
      size: "内置",
      installed: true,
      supportsReasoningEffort: false,
      summary: "可选的智能增强模式（Beta）：按需检索大设定与长局记忆，可能产生额外模型调用。",
      details: "保留原卡界面，叠加按需检索、长期记忆与状态管理；普通作品新开局仍优先推荐 ST 原作体验。",
      engineConfig: {
        contextPolicy: "智能按需召回（动态裁剪低相关段落）",
        postPrompt: "优先维护长篇连载一致性与人物潜台词，按需触发状态卡更新。",
        sandboxLevel: "标准沙箱（启用指令桥接与变量读写）",
        regexScope: "结构化模板渲染 + 思维链剥离"
      },
      atConfig: {
        writingStyle: "自然细腻、注重潜台词与环境质感",
        targetLength: "标准（500–900 字）",
        retrievalMode: "分层按需检索（大世界书自动卸载）",
        settlementMode: "后台自动更新数值（异常自动单次重试）",
        staticLoreCooldownTurns: 10,
        toolResultPruning: "balanced",
        autoCompactionThreshold: 0.8,
        defaultMaxOutputTokens: null,
        playerControlMode: "strict",
        antiRepetitionLevel: "mild",
        directorMode: "off",
        hotPush: { enabled: false, maxEntries: 2, maxChars: 1500 },
        styleRecall: { enabled: false, mode: "dynamic-scene" },
        semanticRetrieval: { enabled: false },
        stylePresetItems: [],
        skills: [
          { id: "at-sk-1", name: "大世界书智能按需检索", desc: "仅在剧情涉及相关实体时拉取设定条，节省上下文并提升缓存命中", enabled: true },
          { id: "at-sk-2", name: "状态变量与 MVU 安全结算", desc: "回合结束后异步更新卡内声明的数值与状态，拦截非法字段写入", enabled: true },
          { id: "at-sk-3", name: "角色口癖与人设防漂移校准", desc: "长局对话中持续核对人物说话方式，避免中后期同质化", enabled: true },
          { id: "at-sk-4", name: "叙事节奏与场景导演辅助", desc: "在剧情停滞时温和埋入环境伏笔，不强行推进主线", enabled: false }
        ]
      }
    },
    {
      id: "living-world",
      runtimeId: "cooperative-rp-runtime",
      name: "LWN",
      fullName: "LWN · 活世界技术预览",
      version: "v0.3",
      size: "内置",
      installed: true,
      supportsReasoningEffort: true,
      summary: "角色只知道亲身见闻，场外人物也会各自行动。",
      details: "活世界技术预览。严格区分谁知道什么秘密，由程序核对物品与时间变化，适合悬疑与群像故事。",
      engineConfig: {
        contextPolicy: "分视角上下文隔离（按在场角色裁剪）",
        postPrompt: "严格遵守物理规则账本与角色知识边界，禁止跨场景全知串戏。",
        sandboxLevel: "受控代码账本（硬状态与叙事分离）",
        regexScope: "引擎原生状态流渲染"
      },
      lwConfig: {
        defaultEffort: "自动",
        strictLedger: true,
        gmTone: "balanced",
        maxFocalOffscreenActors: 3,
        styleAnchor: { enabled: false, source: "opening", reference: "" },
        writingGuide: "",
        writingStyle: "",
        writingTargetLength: 1400,
        roles: {
          host: { guidance: "" },
          arbiter: { guidance: "" },
          actor: { guidance: "" },
          narrator: { guidance: "" },
          chronicler: { guidance: "" }
        },
        skills: [
          { id: "lw-custom-immersion", roles: ["narrator"], mode: "on-demand", summary: "强调环境感官切入与克制留白", content: "开头优先从现场声光与人物微动作切入，不替玩家做总结。", triggers: { phases: [], keywords: [] } }
        ],
        tuning: {
          antiRepetition: true,
          streamRepetitionCutoff: true,
          foldConsumedToolResults: true,
          toolFoldMinChars: 240,
          jsonObjectMode: false,
          recentTurnsWindow: 12,
          stepTrim: 4
        },
        isolationMode: "严格物理隔音与视野隔离",
        turnPacing: "自然推进（重要转折前暂停等待玩家）"
      }
    },
    {
      id: "dsh",
      runtimeId: "social-chat-runtime",
      name: "Live-Chat",
      fullName: "Live-Chat 群聊演绎引擎",
      version: "v0.2",
      size: "按需",
      installed: false,
      phaseHidden: true,
      supportsReasoningEffort: false,
      summary: "专注多人群聊房间拓扑、群友发言习性与频道信息隔离的即时演绎引擎。",
      details: "后续阶段开放，按需启用后可驱动多频道群聊卡、独立小窗隔离与群规接龙机制。"
    }
  ];
}

export function createDefaultPlugins() {
  return [
    {
      id: "plg-dsh-context",
      category: "监控与效率",
      name: "用量与上下文洞察",
      version: "v0.3",
      installed: true,
      enabled: true,
      configPage: "context",
      configLabel: "用量洞察",
      summary: "实时查看字数占用、缓存省钱比例与近期消耗。",
      details: "在输入框旁轻巧展示当前记忆窗口余量与缓存命中率，快满时温和提醒；关闭后图标自动隐藏。"
    },
    {
      id: "plg-web-research",
      category: "监控与效率",
      name: "联网查资料",
      version: "v0.2",
      installed: true,
      enabled: false,
      configPage: "web-research",
      configLabel: "联网查资料",
      summary: "按需查阅百科与背景设定，内置悬疑防剧透保护。",
      details: "默认关闭。可分别设置工坊写卡或单部作品游玩时是否允许查资料，开启防剧透后会自动拦下涉及结局真相的搜索。"
    },
    {
      id: "plg-vision-bridge",
      category: "媒体表现",
      name: "识图辅助",
      version: "v0.2",
      installed: true,
      enabled: false,
      configPage: "vision-bridge",
      configLabel: "识图辅助",
      summary: "让纯文本模型也能看懂你发进对话里的图片。",
      details: "当默认模型本身不支持看图时，自动用看图小模型把画面转成文字描述交给它，发立绘、线索图都能自然接戏。"
    },
    {
      id: "plg-lw-trainer",
      category: "阅读与体验",
      name: "风灵月影修改器",
      version: "v0.2",
      installed: true,
      enabled: false,
      configPage: "lw-trainer",
      configLabel: "风灵月影修改器",
      summary: "修改活世界物品状态，或为下一幕安排一次奇遇。",
      details: "默认关闭，仅用于 LWN 活世界作品。每一笔状态修改都有记录、可随时撤回；普通难度切换直接在游玩页顶栏即可调整。"
    },
    {
      id: "plg-translate",
      category: "阅读与体验",
      name: "双语分段翻译",
      version: "v0.2",
      installed: true,
      enabled: false,
      configPage: "translate",
      configLabel: "分段翻译",
      summary: "外文角色卡随点随译，译文不改写原始存档。",
      details: "开启后，每楼消息下方会出现「译」按钮，支持双语对照或只看译文。已译段落本地自动记住，不重复消耗额度。"
    },
    {
      id: "plg-scene-bgm",
      category: "媒体表现",
      name: "场景配乐与音效",
      version: "v0.2",
      installed: true,
      enabled: false,
      configPage: "bgm",
      configLabel: "场景配乐",
      summary: "随剧情氛围自动平滑切歌，配乐与音效独立调音。",
      details: "导入本地音乐与环境音效后，可根据场景关键词自动淡入淡出切换；关闭后顶栏播放器立即收起。"
    },
    {
      id: "plg-image-gen",
      category: "媒体表现",
      name: "剧情配图",
      version: "v0.2",
      installed: true,
      enabled: false,
      configPage: "image",
      configLabel: "剧情配图",
      summary: "为精彩剧情一键配张插画，也支持生成作品封面。",
      details: "支持接入 NovelAI、OpenAI 兼容接口或本地生图服务。开启后可在任意楼层点「配图」生成当幕画面。"
    },
    {
      id: "plg-ambient-tts",
      category: "媒体表现",
      name: "角色语音朗读",
      version: "v0.2",
      installed: true,
      enabled: false,
      configPage: "voice",
      configLabel: "语音朗读",
      summary: "只读角色台词、跳过旁白，给人物配上专属声线。",
      details: "支持本地免密语音服务与常见云端音色。开启后点击楼层下方的「朗读」，即可听角色说出当轮对白。"
    }
  ];
}

export function createInitialData() {
  return {
    ambientBackdrop: {
      src: PLAY_BACKDROP_LIGHT,
      width: 1280,
      height: 720,
      alt: "星仪静谧阅读底纹"
    },
    mascotAssets: {
      badge: { src: BRAND_BADGE_SVG, width: 64, height: 64, alt: "桌面品牌角标" },
      welcome: { src: WELCOME_ART_SVG, width: 480, height: 368, alt: "小堡在书桌前欢迎开启新故事" },
      emptyBag: { src: EMPTY_BAG_ART_SVG, width: 440, height: 421, alt: "小堡打开魔法汉堡卡盒查看空列表" },
      working: { src: WORKING_ART_SVG, width: 360, height: 446, alt: "小堡举着放大镜正在整理归档" },
      error: { src: ERROR_ART_SVG, width: 360, height: 429, alt: "小堡抱紧汉堡包请求重试" }
    },
    logoCandidates: [
      { id: "logo-1", name: "RPH 三字母正式主标", tag: "官方主标 · 矢量", src: BRAND_LOGO_OFFICIAL, width: 64, height: 64 }
    ],
    themes: THEMES.map((t) => ({ ...t })),
    systems: createDefaultSystems(),
    userPersonas: [
      { id: "persona-default", name: "玩家", tag: "默认人设", avatarId: "avatar-snow-traveler", desc: "" }
    ],
    providers: [],
    models: [],
    fetchedModelCatalog: {},
    uiModelConfig: { sameAsMain: true, modelId: "" },
    cards: [],
    communityShares: [],
    worldbookEntries: [],
    plugins: createDefaultPlugins(),
    recoveryPoints: [],
    worksCollections: [],
    taskModelSlots: {
      followMain: true,
      settlementModelKey: "",
      promptWriterModelKey: "",
      cardUiModelKey: ""
    },
    recentCardIds: [],
    genreOrder: ["全部作品"],
    cardGenres: {},
    cardLastPlayedDates: {},
    cardVersions: {},
    memoriesBySystem: {
      "living-world": [],
      sillytavern: [],
      "agent-tavern": [],
      dsh: []
    },
    storageBreakdown: [],
    generalAgent: {
      activeSessionId: "ga-s1",
      sessions: [
        {
          id: "ga-s1",
          title: "工坊创作对话",
          updatedAt: "就绪",
          messages: [
            {
              id: "ga-welcome",
              role: "assistant",
              content: "想做一张新卡，还是帮现有的卡改状态栏、调世界书？直接把想法告诉我，不用自己填复杂表格。"
            }
          ]
        }
      ],
      quickPrompts: [
        "帮我设计一张新角色卡的核心设定与开场白",
        "检查当前角色卡的世界书触发关键词是否合理",
        "为当前角色卡润色开场白环境描写",
        "帮我梳理角色卡的状态栏与正则渲染规则"
      ]
    },
    defaultCardPermissions: {
      externalMedia: false,
      slashCommands: true,
      cardScripts: false,
      nativeTavernFallback: false
    },
    tokenUsageStats: {
      todayTokens: 0,
      monthTokens: 0,
      avgLatencySec: 0,
      recentCalls: []
    }
  };
}

export function loadUserPrefs() {
  try {
    const raw = globalThis.localStorage?.getItem(PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveUserPrefs(prefs) {
  try {
    globalThis.localStorage?.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private-mode errors cleanly.
  }
}
