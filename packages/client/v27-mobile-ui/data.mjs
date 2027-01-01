import { brandAsset, BRAND_LOGO_OFFICIAL } from './brand-assets.mjs';
import { createOfficialThemeEntries } from '../v17-desktop-ui/theme-system.mjs';
// Roleplay Harness — Initial Client State & Literary Card Dataset
const INITIAL_DATA = {
  ambientBackdrop: {
    src: "assets/ambient-mist-harbor.png",
    width: 1672,
    height: 941,
    alt: "海雾书斋雨夜微光氛围背景"
  },
  mascotAssets: {
    badge: { src: "assets/brand/xiaobao-v25-avatar.webp", width: 256, height: 256, alt: "小堡 V3 头像" },
    welcome: { src: "assets/brand/xiaobao-v3-welcome.webp", width: 480, height: 368, alt: "小堡在书桌前欢迎开启新故事" },
    emptyBag: { src: "assets/brand/xiaobao-v3-empty-bag.webp", width: 440, height: 421, alt: "小堡打开魔法汉堡卡盒查看空列表" },
    working: { src: "assets/brand/xiaobao-v3-working.webp", width: 360, height: 446, alt: "小堡举着放大镜整理角色卡封包" },
    error: { src: "assets/brand/xiaobao-v3-error.webp", width: 360, height: 429, alt: "小堡抱紧汉堡包请求重试" }
  },
  logoCandidates: [
    { id: "logo-1", name: "RPH 三字母正式主标", tag: "官方主标 · 推荐", src: BRAND_LOGO_OFFICIAL, width: 600, height: 266 },
    { id: "logo-2", name: "小堡吉祥物徽章", tag: "陪伴装饰 · 汉堡包", src: "assets/logo-xiaobao-2.png", width: 1254, height: 1254 },
    { id: "logo-3", name: "清透侧颜星光", tag: "水彩微光 · 精致", src: "assets/logo-xiaobao-3.png", width: 2048, height: 2048 },
    { id: "logo-4", name: "小堡与大肥鱼", tag: "插画互动 · 纪念", src: "assets/logo-xiaobao-4.png", width: 1254, height: 1254 }
  ],
  themes: [
    ...createOfficialThemeEntries(),
    { id: "tide-breeze", name: "潮汐海风", desc: "兼容 · 映射海雾清岚浅色", mode: "light", bg: "#f5f8f7", surface: "#fcfdfc", accent: "#09685f", legacy: true },
    { id: "xiaobao-warm", name: "晴空清透", desc: "经典可选 · 晴空蓝", mode: "light", bg: "#f1f6fc", surface: "#ffffff", accent: "#2b7de9", legacy: true },
    { id: "luminous-dawn", name: "晨光星云", desc: "经典可选 · 柔金呼吸感", mode: "light", bg: "#fffefc", surface: "#f7f5f2", accent: "#d96832", legacy: true },
    { id: "parchment", name: "宣纸书卷", desc: "兼容 · 映射书卷晴光浅色", mode: "light", bg: "#f2ead8", surface: "#faf5e8", accent: "#9a3f18", legacy: true },
    { id: "sakura-milk", name: "绯樱奶白", desc: "经典可选 · 莓果玫瑰", mode: "light", bg: "#fdf0f4", surface: "#ffffff", accent: "#d6457b", legacy: true },
    { id: "wisteria-haze", name: "暮岚紫藤", desc: "经典可选 · 鸢尾紫韵", mode: "light", bg: "#f3effc", surface: "#fcfaff", accent: "#7450d8", legacy: true },
    { id: "tide-harbor", name: "潮汐港湾", desc: "兼容 · 映射海雾清岚深色", mode: "dark", bg: "#102326", surface: "#152b2e", accent: "#8cdbc5", legacy: true },
    { id: "espresso-hearth", name: "焦糖壁炉", desc: "兼容 · 映射书卷晴光深色", mode: "dark", bg: "#1a120d", surface: "#281c15", accent: "#eab349", legacy: true }
  ],
  systems: [
    {
      id: "st",
      name: "SillyTavern",
      fullName: "SillyTavern（经典酒馆 · 优先推荐）",
      version: "",
      size: "54 MB",
      installed: true,
      supportsReasoningEffort: false,
      summary: "高保真兼容酒馆 V2/V3 角色卡、世界书、正则、预设与复杂交互面板。",
      details: "内置宏变量替换、多开场白切换、局部正则渲染与社区预设导入，适合直接游玩原版酒馆生态角色卡。",
      engineConfig: {
        contextPolicy: "32K 原味拼装（优先世界书深度）",
        postPrompt: "遵循原卡人设与文风要求，严禁替玩家行动或擅自推进结局。",
        sandboxLevel: "标准沙箱（允许本地渲染，拦截未知外链）",
        regexScope: "仅显示层渲染（不污染模型上下文）"
      },
      presets: [
        {
          id: "st-preset-literary",
          name: "古典文学慢热预设",
          active: true,
          temp: 0.85,
          topP: 0.92,
          contextSize: "32K",
          promptOrder: ["系统主指令", "世界书（上）", "角色人设", "世界书（下）", "对话历史", "后置文风约束"],
          postPrompt: "遵循原卡人设与文学节奏，细致刻画环境与微表情，绝不替玩家决定行动。"
        },
        {
          id: "st-preset-crisp",
          name: "紧凑对话与强交互预设",
          active: false,
          temp: 0.72,
          topP: 0.9,
          contextSize: "32K",
          promptOrder: ["系统主指令", "角色人设", "世界书（条件触发）", "对话历史", "快节奏约束"],
          postPrompt: "减少冗余铺垫，每轮以明确动作或提问收尾，给玩家留足回应空间。"
        }
      ],
      globalRegexes: [
        { id: "st-grx-1", name: "全局思维链标签剥离", pattern: "/<think>[\\s\\S]*?<\\/think>/g", scope: "仅显示层", enabled: true },
        { id: "st-grx-2", name: "中英文引号排版美化", pattern: "/\"([^\"]+)\"/g → “$1”", scope: "仅显示层", enabled: true },
        { id: "st-grx-3", name: "发送前清理多余空行", pattern: "/\\n{3,}/g → \\n\\n", scope: "发送前", enabled: false }
      ]
    },
    {
      id: "agent-tavern",
      name: "Agent-Tavern",
      fullName: "Agent-Tavern（智能增强 Beta）",
      version: "",
      size: "41 MB",
      installed: true,
      supportsReasoningEffort: false,
      summary: "可选的智能增强模式（Beta）：按需检索大世界书与长局记忆，可能产生额外模型调用。",
      details: "保留原卡界面，按需整理记忆与状态变量；普通作品新开局仍优先推荐 ST 原作体验。",
      engineConfig: {
        contextPolicy: "64K 智能召回（动态裁剪低相关段落）",
        postPrompt: "优先维护长篇连载一致性与人物潜台词，按需触发状态卡更新。",
        sandboxLevel: "标准沙箱（启用指令桥接与变量读写）",
        regexScope: "结构化模板渲染 + 思维链剥离"
      },
      atConfig: {
        writingStyle: "自然细腻、注重潜台词与环境质感",
        targetLength: "标准（500–900 字）",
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
        stylePresetItems: [
          { enabled: true, text: "对白简洁克制，情绪通过神态与微动作呈现" }
        ],
        skills: [
          { id: "at-sk-1", name: "大世界书智能按需检索", desc: "仅在剧情涉及相关实体时拉取设定条，节省上下文并提升缓存命中", enabled: true },
          { id: "at-sk-2", name: "状态变量与 MVU 安全结算", desc: "回合结束后异步更新卡内声明的数值与状态，拦截非法字段写入", enabled: true },
          { id: "at-sk-3", name: "角色口癖与人设防漂移校准", desc: "长局对话中持续核对人物说话方式，避免中后期同质化", enabled: true },
          { id: "at-sk-4", name: "叙事节奏与场景导演辅助", desc: "在剧情停滞时温和埋入环境伏笔，不强行推进主线", enabled: false }
        ]
      }
    },
    {
      id: "coop",
      name: "Living-World",
      fullName: "LWN（活世界技术预览）",
      version: "v0.3",
      size: "内置",
      installed: true,
      supportsReasoningEffort: true,
      summary: "多角色独立认知隔离、世界规则校验与分岗位协作的活世界引擎（技术预览）。",
      details: "支持主持/判官/演员/主笔/场记五岗位协作、角色信息隔离与离屏自主演进。",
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
      name: "Live-Chat",
      fullName: "Live-Chat 群聊演绎引擎",
      version: "v0.9.6",
      size: "29 MB",
      installed: false,
      phaseHidden: true,
      supportsReasoningEffort: false,
      summary: "专注多人群聊房间拓扑、群友发言习性与频道信息隔离的即时演绎引擎。",
      details: "后续阶段开放，按需下载后可驱动多频道群聊卡、独立小窗隔离与群规接龙机制。"
    }
  ],

  userPersonas: [
    { id: "persona-default", name: "玩家", tag: "默认人设", desc: "" },
    { id: "persona-inspector", name: "港务局调查员", tag: "悬疑专精", desc: "熟悉海事档案、旧电报与现场物证勘查，观察细腻。" },
    { id: "persona-apprentice", name: "钟表学徒", tag: "奇幻专精", desc: "懂基础发条与齿轮构造，对古董器物与时间细节格外敏感。" }
  ],

  providers: [
    {
      id: "prov-yizhichun",
      name: "一枝春",
      group: "custom",
      enabled: true,
      baseUrl: "https://api.yizhichun.example/v1",
      apiFormat: "responses",
      keyMasked: "sk-yzc-••••••••••••••••8a2f",
      models: [
        { id: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", ctx: "1M", vision: false, reasoning: true, enabled: true },
        { id: "gpt-6.1-sol", label: "6.1 Sol", ctx: "1M", vision: true, reasoning: true, enabled: true },
        { id: "gpt-6-luna", label: "6 Luna", ctx: "512K", vision: true, reasoning: false, enabled: true },
        { id: "claude-sonnet-4", label: "Claude Sonnet 4", ctx: "200K", vision: true, reasoning: true, enabled: true }
      ]
    },
    {
      id: "prov-anthropic",
      name: "Anthropic",
      group: "builtin",
      enabled: true,
      baseUrl: "https://api.anthropic.com/v1",
      apiFormat: "anthropic",
      keyMasked: "sk-ant-••••••••••••••••94f2",
      models: [
        { id: "claude-3-7-sonnet", label: "Claude 3.7 Sonnet", ctx: "200K", vision: true, reasoning: true, enabled: true },
        { id: "claude-3-5-haiku", label: "Claude 3.5 Haiku", ctx: "200K", vision: false, reasoning: false, enabled: false }
      ]
    },
    {
      id: "prov-google",
      name: "Google AI",
      group: "builtin",
      enabled: true,
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiFormat: "gemini",
      keyMasked: "AIzaSy••••••••••••••••7kQ1",
      models: [
        { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", ctx: "1M", vision: true, reasoning: true, enabled: true },
        { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", ctx: "1M", vision: true, reasoning: false, enabled: false }
      ]
    },
    {
      id: "prov-local",
      name: "本地 Ollama",
      group: "custom",
      enabled: false,
      baseUrl: "http://127.0.0.1:11434/v1",
      apiFormat: "chat",
      keyMasked: "",
      models: [
        { id: "qwen3-32b", label: "Qwen3 32B", ctx: "128K", vision: false, reasoning: true, enabled: true }
      ]
    }
  ],

  models: [
    {
      id: "claude-3-7-sonnet",
      name: "Claude 3.7 Sonnet",
      provider: "Anthropic 直连槽位",
      endpoint: "https://api.anthropic.com/v1",
      keyMasked: "sk-ant-••••••••94f2",
      temp: 0.82,
      topP: 0.95,
      maxTokens: 4096
    },
    {
      id: "deepseek-r1-literary",
      name: "DeepSeek R1 · 文学微调",
      provider: "本地与聚合网关",
      endpoint: "https://api.deepseek.com/v1",
      keyMasked: "sk-ds-••••••••31c8",
      temp: 0.76,
      topP: 0.92,
      maxTokens: 4096
    },
    {
      id: "gemini-2-5-pro",
      name: "Gemini 2.5 Pro",
      provider: "Google AI 槽位",
      endpoint: "https://generativelanguage.googleapis.com/v1beta",
      keyMasked: "AIzaSy••••••••7kQ1",
      temp: 0.85,
      topP: 0.95,
      maxTokens: 8192
    }
  ],

  fetchedModelCatalog: {
    "prov-yizhichun": [
      { id: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", ctx: "1M", vision: false, reasoning: true },
      { id: "deepseek-r1-0528", label: "DeepSeek R1 (0528)", ctx: "128K", vision: false, reasoning: true },
      { id: "gpt-6.1-sol", label: "6.1 Sol", ctx: "1M", vision: true, reasoning: true },
      { id: "gpt-6-luna", label: "6 Luna", ctx: "512K", vision: true, reasoning: false },
      { id: "claude-sonnet-4", label: "Claude Sonnet 4", ctx: "200K", vision: true, reasoning: true },
      { id: "claude-opus-4", label: "Claude Opus 4", ctx: "200K", vision: true, reasoning: true },
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", ctx: "1M", vision: true, reasoning: true },
      { id: "glm-5.3-flash", label: "GLM 5.3 Flash", ctx: "1M", vision: true, reasoning: false },
      { id: "qwen3-235b-a22b", label: "Qwen3 235B A22B", ctx: "128K", vision: false, reasoning: true }
    ],
    "prov-anthropic": [
      { id: "claude-3-7-sonnet", label: "Claude 3.7 Sonnet", ctx: "200K", vision: true, reasoning: true },
      { id: "claude-sonnet-4-20250514", label: "Claude Sonnet 4 (20250514)", ctx: "200K", vision: true, reasoning: true },
      { id: "claude-opus-4-20250514", label: "Claude Opus 4 (20250514)", ctx: "200K", vision: true, reasoning: true },
      { id: "claude-3-5-sonnet-20241022", label: "Claude 3.5 Sonnet", ctx: "200K", vision: true, reasoning: false },
      { id: "claude-3-5-haiku", label: "Claude 3.5 Haiku", ctx: "200K", vision: false, reasoning: false }
    ],
    "prov-google": [
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", ctx: "1M", vision: true, reasoning: true },
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", ctx: "1M", vision: true, reasoning: false },
      { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash Lite", ctx: "1M", vision: true, reasoning: false },
      { id: "gemini-2.0-flash", label: "Gemini 2.0 Flash", ctx: "1M", vision: true, reasoning: false }
    ],
    "prov-local": [
      { id: "qwen3-32b", label: "Qwen3 32B", ctx: "128K", vision: false, reasoning: true },
      { id: "qwen3-14b-q4", label: "Qwen3 14B Q4_K_M", ctx: "64K", vision: false, reasoning: true },
      { id: "gemma3-27b-it", label: "Gemma 3 27B IT", ctx: "128K", vision: true, reasoning: false },
      { id: "llama3.3-70b-instruct", label: "Llama 3.3 70B Instruct", ctx: "128K", vision: false, reasoning: false }
    ],
    "claude-3-7-sonnet": [
      "claude-3-7-sonnet-20250219",
      "claude-3-5-sonnet-20241022",
      "claude-3-5-haiku-20241022",
      "claude-3-opus-20240229"
    ],
    "deepseek-r1-literary": [
      "deepseek-reasoner",
      "deepseek-chat",
      "deepseek-v3-0324"
    ],
    "gemini-2-5-pro": [
      "gemini-2.5-pro-preview",
      "gemini-2.5-flash-preview",
      "gemini-2.0-flash"
    ]
  },

  uiModelConfig: {
    sameAsMain: true,
    modelId: "claude-3-5-haiku-20241022"
  },

  cards: [
    {
      id: "card-observatory",
      title: "雾港第七观测站",
      author: "白鲸灯塔",
      systemId: "coop",
      tags: ["悬疑群像", "海雾孤岛"],
      cover: "assets/card-coop-observatory.png",
      coverWidth: 1536,
      coverHeight: 2048,
      coverAlt: "雾港第七观测站竖版封面插画",
      chapterTitle: "第三夜 · 低频潮汐与失踪的值班记录",
      synopsis: "北海孤岛上的第七气象观测站与大陆失联已逾四十八小时。三名留守人员各自隐瞒着一份未寄出的电报，而灯塔底层的验潮井每逢子夜便传来规律的敲击声。",
      greetings: [
        "【默认开场】第三夜 23:40 · 无线电室的余温",
        "【开场壹】初登雾港码头 · 浓雾中的接船人",
        "【开场贰】封存档案室 · 撕去半页的航海日志"
      ],
      activeBranch: "主线 · 无线电室暗格",
      branches: [
        { id: "b1", name: "主线 · 无线电室暗格", floors: 14, updated: "刚刚" },
        { id: "b2", name: "分歧 · 独自下探验潮井", floors: 9, updated: "昨天 22:15", forkedFrom: "分叉自 #8" },
        { id: "b3", name: "周目一 · 提前拆阅密电", floors: 21, updated: "3 天前" }
      ],
      variables: {
        "雾港能见度": "35 米（浓雾封航）",
        "备用柴油余量": "41%",
        "林砚信任度": "谨慎试探 (62/100)",
        "已获证物": "铜制调频旋钮、半页湿透的电报纸"
      },
      scripts: [
        { id: "sc-tide", name: "潮汐钟声同步器", active: true, desc: "根据楼层推进自动演算潮位高低与地下井通行窗口。" },
        { id: "sc-alibi", name: "多角色不在场证明交叉表", active: true, desc: "隔离记录林砚与老船长各自知晓的证词时间线。" }
      ],
      workshopData: {
        worldContract: "1. 观测站处于断网孤岛环境，外部救援最早于第七日黎明抵达。\n2. 严禁任何角色无视物理隔音直接获知其他房间内的私密对话。\n3. 潮位高于 2.8 米时，底层验潮井通道不可开启。",
        knowledgeBoundary: "【报务员·林砚】知晓昨夜 02:10 曾收到一串来自废弃频段的摩尔斯呼号，但不知是谁剪断了备用天线。\n【守塔人·周伯】持有底层铁门副钥，隐瞒了十年前第六观测站沉没的真实海图。",
        advancedPrompt: "叙事保持冷峻克制的文学质感，注重海风湿气、黄铜仪器声响与人物微表情描写，不替玩家做决定。"
      },
      messages: [
        {
          id: "m1",
          role: "assistant",
          speaker: "雾港叙事席 · 林砚",
          floor: 13,
          paragraphs: [
            "窗外的海雾像浸透冷水的棉絮，死死贴在观测站二楼的防风玻璃上。老式电子管收发机发出轻微而持续的底噪，琥珀色刻度盘映亮了林砚略显疲惫的侧脸。",
            "听到你推门进来的脚步声，她没有立刻回头，只是用镊子将一枚发黑的保险丝放回搪瓷托盘，声音压得很低：“备用天线不是被风暴刮断的——切口平得像刚用钢丝钳剪过。周伯十分钟前去了灯塔底层，把副钥也带走了。”",
            "<em>她将半页边缘焦黄的抄报单推到桌沿，目光落在你大衣口袋露出的黄铜旋钮上。</em>"
          ],
          nativeEmbed: {
            summaryLabel: "观测站实况 · 子夜 23:42 ｜ 潮位 2.4m（退潮窗口）",
            items: [
              { k: "当前地点", v: "二楼无线电室" },
              { k: "在场人物", v: "林砚（戒备中）" },
              { k: "潮位窗口", v: "剩余 45 分钟可入井" },
              { k: "核心线索", v: "人为剪断的馈线" }
            ]
          },
          choices: [
            "出示口袋里的铜制调频旋钮，试探林砚对昨夜私密频段的反应",
            "暂不打草惊蛇，提议趁退潮窗口一同前往底层验潮井查看周伯动向",
            "借口检查配电箱，独自留在无线电室核对抄报单背面的压痕"
          ]
        },
        {
          id: "m2",
          role: "user",
          speaker: "你",
          floor: 14,
          paragraphs: [
            "我没有急着去碰那半页抄报单，而是把在北侧栈道捡到的铜制调频旋钮轻轻放在台灯下：“去底层之前，不如先聊聊这枚旋钮为什么会掉在断线处？”"
          ]
        },
        {
          id: "m3",
          role: "assistant",
          speaker: "雾港叙事席 · 林砚",
          floor: 15,
          paragraphs: [
            "台灯昏黄的光晕落在旋钮内侧一道极浅的刻痕上。林砚的指尖在桌面停顿了一瞬，原本紧绷的肩线缓缓垂下少许。",
            "“……这是三号测向仪上的配件，整座站里只有我和上一任站长有校准钥匙。”她抬起眼看向你，镜片后掠过一丝苦笑，“昨夜两点十分，有人在公海停用频段连发了三次我们观测站的旧呼号。我出去查线时旋钮还在机器上——说明剪线的人，当时就在窗外看着我。”"
          ],
          nativeEmbed: {
            summaryLabel: "观测站实况 · 子夜 23:46 ｜ 林砚信任度 +8",
            items: [
              { k: "角色态度", v: "林砚 → 愿意有限合作" },
              { k: "新增情报", v: "三号测向仪曾被内鬼动用" },
              { k: "潮位窗口", v: "剩余 41 分钟" },
              { k: "环境异动", v: "楼下走廊传来铁门回响" }
            ]
          },
          choices: [
            "让林砚立刻锁好电台室，两人从内侧旋梯赶往底层验潮井",
            "询问上一任站长离任前的最后一份海况记录存放在哪里"
          ]
        }
      ]
    },
    {
      id: "card-clockmaker",
      title: "银发钟表匠的冬夜当铺",
      author: "榛木发条",
      systemId: "st",
      tags: ["古典奇幻", "慢热日常"],
      cover: "assets/card-st-clockmaker.png",
      coverWidth: 1086,
      coverHeight: 1448,
      coverAlt: "银发钟表匠的冬夜当铺竖版封面插画",
      chapterTitle: "初雪卷 · 典当一段被遗忘的旧岁",
      synopsis: "下弦月巷尽头的第十二号钟表铺只在落雪之夜挂出黄铜提灯。店主艾尔维斯不仅修补停摆的怀表，也替旅人封存不愿再想起的记忆时辰。",
      greetings: [
        "【默认开场】初雪夜 · 柜台上的停摆银怀表",
        "【开场壹】避雪推门 · 第一杯热接骨木花茶",
        "【开场贰】午夜整点 · 百钟齐鸣后的异响"
      ],
      activeBranch: "主线 · 停摆的银怀表",
      branches: [
        { id: "st-b1", name: "主线 · 停摆的银怀表", floors: 8, updated: "刚刚" },
        { id: "st-b2", name: "分支 · 阁楼里的星象仪", floors: 5, updated: "昨天", forkedFrom: "分叉自 #4" }
      ],
      variables: {
        "当铺炉火": "温暖明亮",
        "怀表修复度": "65%",
        "契约代价": "尚未缔结"
      },
      scripts: [
        { id: "sc-clock", name: "酒馆正则 · 钟摆铭文渲染", active: true, desc: "将怀表刻度与记忆碎片格式化为精致古典铭牌。" }
      ],
      workshopData: {
        persona: "艾尔维斯（Elvis），银发浅灰瞳的钟表匠与时间典当人。举止温雅克制，指尖常戴黑色丝绒指套，说话慢条斯理，习惯先为深夜来客温一壶接骨木花茶。",
        firstMes: "门楣上的黄铜风铃轻响了一声，店内的数十座落地钟与壁挂摆钟错落低鸣。银发青年从天鹅绒工作台后抬起头，摘下右眼的单筒放大镜：“外头雪大，请先到壁炉边暖一暖手。您带来的……是停住的表，还是放不下的旧事？”",
        uiTemplate: "<status-bar clock='00:15' warmth='暖炉微醺' bond='初识' />",
        advancedPrompt: "维持古典欧洲冬夜童话与淡淡忧伤并存的笔触，善用钟摆、松木火光与热茶香气烘托节奏。"
      },
      messages: [
        {
          id: "st-m1",
          role: "assistant",
          speaker: "艾尔维斯",
          floor: 7,
          paragraphs: [
            "壁炉里的松木偶尔爆开一星细碎的火花。艾尔维斯戴着黑色丝绒指套的双手极其稳当地旋开银怀表后盖，细如发丝的游丝在煤气台灯下泛着微凉的光泽。",
            "“机芯本身并没有生锈，只是发条里卡进了一粒不属于今年的灰烬。”他将放大镜轻轻搁在麂皮垫上，抬眸望向坐在柜台对面的你，“若我将它拨回正轨，那天雪夜里您刻意忘掉的名字，也会一并回到舌尖。即便如此，也要继续上弦吗？”"
          ],
          nativeEmbed: {
            summaryLabel: "冬夜当铺 · 00:18 ｜ 怀表状态：待上弦",
            items: [
              { k: "时辰", v: "子夜零点十八分" },
              { k: "茶水", v: "温热的接骨木花茶" },
              { k: "修复进度", v: "游丝已归位 (65%)" }
            ]
          },
          choices: [
            "颔首同意：“请替我上满发条吧，无论想起什么我都认账。”",
            "按住怀表表链，先问问那粒“灰烬”究竟来自哪一年"
          ]
        }
      ]
    },
    {
      id: "card-cybertea",
      title: "九龙霓虹茶室 · 零号回路",
      author: "霓虹陆羽",
      systemId: "agent-tavern",
      tags: ["赛博都市", "义体侦探"],
      cover: "assets/card-at-cybertea.png",
      coverWidth: 1536,
      coverHeight: 2048,
      coverAlt: "九龙霓虹茶室零号回路竖版封面插画",
      chapterTitle: "雨季档 · 凤凰单丛与加密芯片",
      synopsis: "第七区高架轨道下方的老式工夫茶室，全城唯一不接入企业监控云的灰色中立区。茶博士阿澈一边冲泡潮州单丛，一边替过路潜行者清洗滚烫的神经芯片。",
      greetings: [
        "【默认开场】雨夜茶席 · 滚水烫盏与匿名委托",
        "【开场壹】打烊之后 · 义体过热的紧急避难客"
      ],
      activeBranch: "主线 · 匿名芯片解密",
      branches: [
        { id: "rp-b1", name: "主线 · 匿名芯片解密", floors: 6, updated: "2 天前" }
      ],
      variables: {
        "茶汤温度": "92°C · 二道茶",
        "城防追踪热度": "低（屏蔽力场开启）",
        "信用点余额": "2,400 CR"
      },
      scripts: [
        { id: "sc-tea", name: "屏蔽力场与热度仪", active: true, desc: "实时计算城防扫描波次与茶室信号遮蔽状态。" }
      ],
      workshopData: {
        persona: "阿澈，九龙旧街『零号回路』茶室主理人，左臂为哑光黑陶瓷温控义体，泡得一手极地道的凤凰单丛，也是暗网公认最守口如瓶的数据摆渡人。",
        firstMes: "霓虹招牌的青色倒影顺着雨水滑过竹帘，砂铫里的沸水正咕嘟作响。阿澈用竹夹利落地烫过两只白瓷小杯，茶香瞬间压过了街面飘来的臭氧味：“外头巡逻无人机刚扫过三街口，坐下喝口热茶缓一缓吧。芯片放茶船底下就行。”",
        uiTemplate: "[Agent-Tavern Panel: TeaTemp | TraceHeat | Credits]",
        advancedPrompt: "融合岭南工夫茶烟火气与近未来雨夜赛博质感，对话简练机锋。"
      },
      messages: [
        {
          id: "rp-m1",
          role: "assistant",
          speaker: "阿澈",
          floor: 6,
          paragraphs: [
            "高架轻轨轰隆隆驶过屋顶，震得博古架上的紫砂壶盖微微一颤。阿澈手腕轻旋，琥珀色的茶汤拉出一道利落的弧线注入公道杯，蜜兰香混着雨夜微凉的水汽漫开。",
            "“芯片外层的自毁引信我已经用低温脉冲冻住了。”她把一只满上的小瓷杯推到你面前，哑光黑的义体食指在桌面轻轻敲了两下，“不过里头封着荒坂海运上个月沉船货单的原始签名——你是打算自己留着换船票，还是让我替你找个不怕烫手的买家？”"
          ],
          nativeEmbed: {
            summaryLabel: "零号回路 · 屏蔽力场稳定 ｜ 追踪热度 12%",
            items: [
              { k: "当前茶品", v: "蜜兰香单丛（二道）" },
              { k: "芯片状态", v: "自毁锁已冻结" },
              { k: "信用点", v: "2,400 CR" }
            ]
          },
          choices: [
            "端起茶杯一饮而尽：“先帮我看一眼货单里有没有第七观测站的物资。”",
            "询问城里哪位买家出得起离开九龙港的匿名船票"
          ]
        }
      ]
    },
    {
      id: "card-shrine",
      title: "绯雪旧神社的守灯人",
      author: "朔月风铃",
      systemId: "dsh",
      tags: ["志怪物语", "雪山秘境"],
      cover: "assets/card-dsh-shrine.png",
      coverWidth: 1086,
      coverHeight: 1448,
      coverAlt: "绯雪旧神社的守灯人竖版封面插画",
      chapterTitle: "朔夜章 · 第九十九盏纸灯笼",
      synopsis: "地图上早已抹去的北陆深山旧神社，朱漆鸟居半掩在积雪之中。守灯巫女白露每隔一个甲子清点一次山道石灯，直到你在暴风雪之夜误入参道。",
      greetings: [
        "【开场壹】暴风雪参道 · 提着白梅纸灯的巫女",
        "【开场贰】拜殿火钵 · 画在绘马背面的归途"
      ],
      activeBranch: "初见 · 风雪参道",
      branches: [
        { id: "dsh-b1", name: "初见 · 风雪参道", floors: 1, updated: "尚未开局" }
      ],
      variables: {
        "长明灯火势": "澄澈",
        "山道积雪": "封山",
        "风物志收集": "1 / 12"
      },
      scripts: [
        { id: "sc-dsh", name: "风物志书签脚本", active: true, desc: "随对话解锁山神旧闻与四季绘马。" }
      ],
      workshopData: {
        persona: "白露，守卫绯雪旧神社的守灯人。黑发间系着褪色的绯色组纽，提一盏绘有寒梅的油纸灯，性情清冷澄澈而不失温柔。",
        firstMes: "风雪掠过荒废已久的朱漆鸟居，檐角铜铃发出清越的微响。石阶尽头缓缓走下一道撑着竹骨伞的身影，纸灯笼暖黄的微光映亮她眉间的薄雪：“今夜山门本不该有生人足迹……旅人，先随我入拜殿避一避风寒吧，莫要回头看石灯里的影子。”",
        uiTemplate: "<shrine-journal lantern='1' season='深冬' />",
        advancedPrompt: "保持清雅幽玄的和风志怪文学笔致，注重风雪声、灯影与古神社器物细节。"
      },
      messages: [
        {
          id: "dsh-m1",
          role: "assistant",
          speaker: "白露",
          floor: 1,
          paragraphs: [
            "风雪掠过荒废已久的朱漆鸟居，檐角铜铃发出清越的微响。石阶尽头缓缓走下一道撑着竹骨伞的身影，纸灯笼暖黄的微光映亮她眉间的薄雪。",
            "“今夜山门本不该有生人足迹……旅人，先随我入拜殿避一避风寒吧，莫要回头看石灯里的影子。”"
          ],
          nativeEmbed: {
            summaryLabel: "绯雪神社 · 朔夜山门 ｜ 长明灯：澄澈",
            items: [
              { k: "节气", v: "大雪 · 朔夜" },
              { k: "所在地", v: "旧参道石阶" },
              { k: "风物志", v: "寒梅纸灯 (1/12)" }
            ]
          },
          choices: [
            "依言收回投向石灯的视线，向她微微颔首后随行踏上石阶",
            "轻声询问为何这片深山里只有她一人掌灯"
          ]
        }
      ]
    },
    {
      id: "card-train",
      title: "西伯利亚极光夜行列车",
      author: "北纬六十七度",
      systemId: "coop",
      tags: ["跨国悬疑", "密室同乘"],
      cover: "assets/card-share-train.png",
      coverWidth: 1536,
      coverHeight: 2048,
      coverAlt: "西伯利亚极光夜行列车竖版封面插画",
      chapterTitle: "第二夜 · 冰封铁桥前的餐车晚宴",
      synopsis: "横跨冻土荒原的 K-19 次古典餐车包厢内，外交信使、退役歌剧演员与植物学家同桌共进晚餐，而列车长刚刚宣布前方铁桥因暴雪封闭，车厢内有一只皮箱被人调换了铅封。",
      greetings: [
        "【默认开场】21:15 · 餐车银烛台与急刹车的余震",
        "【开场壹】登车检票 · 月台风雪中的火漆密函",
        "【开场贰】午夜卧铺 · 走廊尽头被反锁的七号包厢"
      ],
      activeBranch: "主线 · 餐车急刹之夜",
      branches: [
        { id: "tr-b1", name: "主线 · 餐车急刹之夜", floors: 5, updated: "3 小时前" },
        { id: "tr-b2", name: "支线 · 查验行李车厢", floors: 3, updated: "昨天" }
      ],
      variables: {
        "窗外气温": "-38°C（极光微现）",
        "距叶卡捷琳堡": "410 公里（停驶待命）",
        "信使索菲亚戒心": "中立审视 (54/100)"
      },
      scripts: [
        { id: "sc-train", name: "车厢动线与不在场时刻表", active: true, desc: "同步追踪三节卧铺与餐车之间各角色的穿行记录。" }
      ],
      workshopData: {
        worldContract: "1. 列车停靠于暴雪荒原断桥前，车门冻结，无人可中途下车。\n2. 每节车厢连接处均有乘务员签到簿，跨车厢移动必定留下时刻记录。",
        knowledgeBoundary: "【信使·索菲亚】清楚皮箱内并非公文而是空白微缩胶卷，借此试探谁是潜伏截获者。\n【歌剧名伶·叶莲娜】认出植物学家随身怀表上的徽记属于旧贵族私产。",
        advancedPrompt: "保持古典俄式长途列车文学氛围，玻璃霜花、红茶铜炊具与低声机锋交织。"
      },
      messages: [
        {
          id: "tr-m1",
          role: "assistant",
          speaker: "K-19 叙事席 · 索菲亚",
          floor: 5,
          paragraphs: [
            "银质餐刀碰触瓷盘的脆响尚未落定，整节胡桃木餐车便随着一道绵长的铁轨摩擦声缓缓停稳。窗外墨绿色的极光掠过雪原树冠，在白桌布上投下幽微的冷影。",
            "坐在斜对面的索菲亚不动声色地扶住摇晃的高脚杯，灰蓝色眼眸越过烛火望向你：“列车长说清雪车至少要明早才到。趁大家都在餐车，不妨核对一下——刚才熄灯那十秒钟，是谁碰过衣帽架下的公文箱？”"
          ],
          nativeEmbed: {
            summaryLabel: "K-19 餐车 · 21:18 ｜ 停驶待命 · 在场 4 人",
            items: [
              { k: "所在车厢", v: "四号古典餐车" },
              { k: "外部环境", v: "极光夜 · 断桥封锁" },
              { k: "核心焦点", v: "破损的双头鹰铅封" }
            ]
          },
          choices: [
            "指出衣帽架地板上尚未化尽的雪水脚印来自后方行李车厢",
            "端起红茶缓和气氛，观察歌剧演员叶莲娜袖口沾到的火漆碎屑"
          ]
        }
      ]
    },
    {
      id: "card-opera",
      title: "歌剧院地底的机械人偶师",
      author: "发条咏叹调",
      systemId: "agent-tavern",
      tags: ["蒸汽歌剧", "古典悬疑"],
      cover: "assets/card-at-opera.png",
      coverWidth: 1536,
      coverHeight: 2048,
      coverAlt: "歌剧院地底的机械人偶师竖版封面插画",
      chapterTitle: "终幕前夕 · 地下运河与黄铜声带",
      synopsis: "圣塞西莉亚歌剧院首演前夜，首席女高音离奇失声。唯有穿过乐池暗门、乘小舟驶入地底暗河工坊，才能找到那位替人偶锻造黄金声带的隐世匠人。",
      greetings: [
        "【默认开场】地底船坞 · 提灯映亮的百具瓷偶",
        "【开场壹】三楼包厢 · 散场后独自奏响的管风琴"
      ],
      activeBranch: "主线 · 黄金声带契约",
      branches: [
        { id: "op-b1", name: "主线 · 黄金声带契约", floors: 4, updated: "5 小时前" }
      ],
      variables: {
        "首演倒计时": "06 小时 20 分",
        "工坊共鸣度": "D 小调谐振",
        "塞缪尔好感": "饶有兴致"
      },
      scripts: [
        { id: "sc-opera", name: "乐章共鸣与机关锁", active: true, desc: "随对话音律选择改变地底工坊机械人偶的唤醒状态。" }
      ],
      workshopData: {
        persona: "塞缪尔，栖居于歌剧院地下暗河工坊的机械人偶师。苍白俊美，指节修长，常穿沾有钟表油渍的丝绸马甲，对平庸的嗓音极为挑剔。",
        firstMes: "地下暗河的水波拍打着石阶，数十具披着蕾丝纱衣的等身瓷偶在煤气壁灯下静默垂首。工坊中央的青年用音叉轻敲黄铜胸腔，回音清越如歌：“能找到乐池暗门的人不多。说吧，你是来替台上的庸才求一副假嗓子，还是来听真正不会背叛乐谱的咏叹？”",
        uiTemplate: "[Agent-Tavern Panel: CurtainCountdown | Resonance | AutomatonState]",
        advancedPrompt: "华丽而克制的十九世纪欧陆歌剧院暗黑美学，善用管风琴低音、齿轮啮合与水声描写。"
      },
      messages: [
        {
          id: "op-m1",
          role: "assistant",
          speaker: "塞缪尔",
          floor: 4,
          paragraphs: [
            "音叉的余韵在拱形石顶下久久未散。塞缪尔放下手中的银质调音扳手，缓步走到水边，提灯的暖光映出他眼底淡淡的笑意。",
            "“明晚《奥菲欧》的第三幕高音 C，整座剧院没有活人能唱上去而不震碎吊灯水晶。”他侧身让开工坊主台，露出一具尚未装上双眸的精巧人偶，“把剧院地契的副卷借我一阅，我就让它替你们救场——如何？”"
          ],
          nativeEmbed: {
            summaryLabel: "地底工坊 · 首演前 6h ｜ 谐振：稳定",
            items: [
              { k: "当前曲目", v: "《奥菲欧》第三幕" },
              { k: "交换条件", v: "剧院旧地契副卷" },
              { k: "人偶完成度", v: "92%（缺瞳石）" }
            ]
          },
          choices: [
            "追问他为何执着于百年前的歌剧院地契副卷",
            "走近主台端详那具人偶与十年前失踪名伶相似的面容"
          ]
        }
      ]
    },
    {
      id: "card-library",
      title: "沉没海图的守书人",
      author: "深渊星盘",
      systemId: "st",
      tags: ["深海奇幻", "古籍秘闻"],
      cover: "assets/card-st-library.png",
      coverWidth: 1086,
      coverHeight: 1448,
      coverAlt: "沉没海图的守书人竖版封面插画",
      chapterTitle: "潮汐卷 · 第七海沟的萤光羊皮纸",
      synopsis: "建在海床裂谷边缘的倒悬石砌图书馆，馆内典藏着所有沉船未能带回陆地的航海日志。银眸守书人席恩手持黄铜星盘，只在深海萤光涨潮时开启借阅。",
      greetings: [
        "【默认开场】萤光穹顶 · 滴水的失落海图集",
        "【开场壹】钟形潜水舱 · 初抵海床回廊"
      ],
      activeBranch: "主线 · 失落航线借阅",
      branches: [
        { id: "lib-b1", name: "主线 · 失落航线借阅", floors: 3, updated: "前天" }
      ],
      variables: {
        "水压屏障": "完好 (98%)",
        "深海萤光潮": "满潮微明",
        "借阅权限": "临时访客"
      },
      scripts: [
        { id: "sc-lib", name: "酒馆正则 · 古海图经纬批注", active: true, desc: "自动将航海坐标与沉船纪年渲染为星盘批注样式。" }
      ],
      workshopData: {
        persona: "席恩（Sion），沉没书库的守书人。银灰眼眸，嗓音清寂温和，随身携带一枚能测算失落洋流的黄铜星盘，将每一本沉船日志视若故人遗言。",
        firstMes: "穹顶厚重的石英玻璃外，成群发光水母如青色星云般静静漂过。席恩从高耸入顶的石阶书架上走下，指尖托着一盏幽蓝提灯：“潮水把你的潜水钟送到了最底层。想查阅哪一艘未归之船的海图？按这里的规矩，读完一页，需留下一段你自己的航行见闻。”",
        uiTemplate: "<status-bar depth='1,420m' lantern='青萤满潮' />",
        advancedPrompt: "静谧幽邃的深海古典图书馆意境，幽蓝生物微光与温暖烛火交相映衬。"
      },
      messages: [
        {
          id: "lib-m1",
          role: "assistant",
          speaker: "席恩",
          floor: 3,
          paragraphs: [
            "黄铜星盘的指针在桌面轻轻旋转了半圈，最终停在东北偏北的刻度上。席恩翻开那册以鲨鱼皮装帧的海图集，幽蓝的萤光墨水随他的指尖逐行浮现。",
            "“你要找的『白鸦号』并没有撞上暗礁——它在十年前的冬至夜主动驶进了海图空白处。”他抬起银灰色的眼眸望向你，“最后一页被原船长设了密语锁，而那句密语，似乎正是你怀里那枚罗盘背面的铭文。”"
          ],
          nativeEmbed: {
            summaryLabel: "深海书库 · 水深 1420m ｜ 萤光满潮",
            items: [
              { k: "在阅典籍", v: "《白鸦号终航志》" },
              { k: "星盘方位", v: "北纬 64° 空白海域" },
              { k: "借阅契约", v: "待交换一段记忆" }
            ]
          },
          choices: [
            "取出旧罗盘核对背面铭文，解开海图最后一页的封锁",
            "先询问席恩为何知道我随身带着这枚罗盘"
          ]
        }
      ]
    },
    {
      id: "card-lighthouse",
      title: "白礁灯塔的七日值守",
      author: "雾岸协作社",
      systemId: "coop",
      tags: ["悬疑群像", "海岛孤岛"],
      cover: "assets/card-coop-observatory.png",
      coverWidth: 1086,
      coverHeight: 1448,
      coverAlt: "白礁灯塔的七日值守竖版封面插画",
      chapterTitle: "第 02 日 · 涨潮前的雾笛记录",
      synopsis: "冬季补给船失联后，四名轮值守灯人与一名测绘员被困在白礁灯塔。每逢子夜，海面雾笛都会吹响不属于航标表的长短音。",
      greetings: ["【默认开场】灯室回廊 · 雾笛骤响的子夜"],
      activeBranch: "主线 · 信号破译",
      branches: [{ id: "lh-b1", name: "主线 · 信号破译", floors: 2, updated: "3 天前" }],
      variables: { "柴油储备": "68%", "雾笛频率": "异常三长一短" },
      scripts: [],
      workshopData: {
        persona: "白礁灯塔协作主持，统筹四名守灯人的轮班线索与海况突变。",
        firstMes: "透镜缓缓转过北纬暗礁，雾笛声穿透玻璃窗震得桌面茶杯轻颤。轮值日志本上，昨夜的签名栏多出一行陌生笔迹。",
        uiTemplate: "<status-bar weather='浓雾' fuel='68%' />",
        advancedPrompt: "冷峻克制的孤岛海雾悬疑群像氛围。"
      },
      messages: [
        {
          id: "lh-m1",
          role: "assistant",
          speaker: "值班记录员",
          floor: 2,
          paragraphs: [
            "透镜缓缓转过北纬暗礁，雾笛声穿透玻璃窗震得桌面茶杯轻颤。轮值日志本上，昨夜的签名栏多出一行陌生笔迹。",
            "“补给船明明要后天才能靠岸，是谁在凌晨三点换了主灯滤片？”"
          ],
          choices: ["核对滤片库房的钥匙借还记录", "登上外圈栈道查看雾笛拉绳"]
        }
      ]
    },
    {
      id: "card-neon-clinic",
      title: "义体诊所的雨夜急诊",
      author: "旧港神经工坊",
      systemId: "coop",
      tags: ["赛博都市", "义体悬疑"],
      cover: "assets/card-at-cybertea.png",
      coverWidth: 1086,
      coverHeight: 1448,
      coverAlt: "义体诊所的雨夜急诊竖版封面插画",
      chapterTitle: "雨夜卷 · 未登记的旧世代接口",
      synopsis: "下城区霓虹巷尾的地下义体诊所，每晚只接诊不愿留下医保记录的访客。一名带着加密神经芯片的信使倒在了卷帘门前。",
      greetings: ["【默认开场】手术灯下 · 仍在跳动的旧世代芯片"],
      activeBranch: "主线 · 芯片溯源",
      branches: [{ id: "nc-b1", name: "主线 · 芯片溯源", floors: 2, updated: "4 天前" }],
      variables: { "诊所电力": "备用电池 84%", "芯片加密度": "军规三层" },
      scripts: [],
      workshopData: {
        persona: "下城区义体外科主治与麻醉师双人协作，在雨夜追查加密芯片来源。",
        firstMes: "酸雨顺着霓虹招牌滴落，诊所卷帘门被急促拍响。示波器上，来客颈后的旧世代接口正以极不稳定的频率闪烁。",
        uiTemplate: "<status-bar power='84%' signal='加密脉冲' />",
        advancedPrompt: "潮湿霓虹与精密义体器械交织的赛博都市叙事。"
      },
      messages: [
        {
          id: "nc-m1",
          role: "assistant",
          speaker: "林医生",
          floor: 2,
          paragraphs: [
            "酸雨顺着霓虹招牌滴落，诊所卷帘门被急促拍响。示波器上，来客颈后的旧世代接口正以极不稳定的频率闪烁。",
            "“接口是十年前停产的型号，强行拔出可能会烧毁他的记忆区。”"
          ],
          choices: ["先接入离线沙盒读取芯片表层目录", "给信使注射稳定剂等他恢复意识"]
        }
      ]
    },
    {
      id: "card-sky-courier",
      title: "云海邮差与失落信笺",
      author: "玻璃花房",
      systemId: "st",
      tags: ["古典奇幻", "空艇漫游"],
      cover: "assets/card-share-alchemist.png",
      coverWidth: 1086,
      coverHeight: 1448,
      coverAlt: "云海邮差与失落信笺竖版封面插画",
      chapterTitle: "高空卷 · 浮岛邮局的退回件",
      synopsis: "驾驶微型蒸汽飞艇穿行于云海浮岛间的见习邮差，在整理旧邮袋时发现一封盖着三十年前失踪浮岛邮戳的火漆信。",
      greetings: ["【默认开场】云端甲板 · 未拆封的银色火漆"],
      activeBranch: "主线 · 寻找收信人",
      branches: [{ id: "sc-b1", name: "主线 · 寻找收信人", floors: 2, updated: "5 天前" }],
      variables: { "空艇高度": "2,800m", "风向": "西南微风" },
      scripts: [],
      workshopData: {
        persona: "艾琳，云海航线见习邮差，元气细致，随身带着铜制望远镜与风向笔记。",
        firstMes: "晨光穿透翻涌的云层，邮袋最底层滚出一枚带着银色火漆的信封。艾琳扶住被风吹起的帽檐，把信封举到阳光下端详。",
        uiTemplate: "<status-bar altitude='2800m' wind='西南微风' />",
        advancedPrompt: "明朗清透的古典蒸汽空艇奇幻冒险。"
      },
      messages: [
        {
          id: "sc-m1",
          role: "assistant",
          speaker: "艾琳",
          floor: 2,
          paragraphs: [
            "晨光穿透翻涌的云层，邮袋最底层滚出一枚带着银色火漆的信封。艾琳扶住被风吹起的帽檐，把信封举到阳光下端详。",
            "“收信地址写着『白铃浮岛』——可航图上那座岛早在三十年前就漂出航线了。”"
          ],
          choices: ["对照旧航图测算白铃浮岛当前的漂移方位", "先回总邮局查询这枚银色火漆的寄件档案"]
        }
      ]
    },
    {
      id: "card-neon-subway",
      title: "环线末班与幽灵站台",
      author: "零号轨道",
      systemId: "st",
      tags: ["赛博都市", "都市怪谈"],
      cover: "assets/card-share-train.png",
      coverWidth: 1086,
      coverHeight: 1448,
      coverAlt: "环线末班与幽灵站台竖版封面插画",
      chapterTitle: "零点卷 · 地图上不存在的 13 号换乘口",
      synopsis: "午夜零点零七分发车的城轨环线末班车，偶尔会停靠在一座仅在旧市政蓝图里出现过的地下站台。",
      greetings: ["【默认开场】末班车厢 · 闪屏的电子报站牌"],
      activeBranch: "主线 · 13 号站台",
      branches: [{ id: "ns-b1", name: "主线 · 13 号站台", floors: 2, updated: "6 天前" }],
      variables: { "当前区段": "未标注隧道", "手环信号": "离线" },
      scripts: [],
      workshopData: {
        persona: "环线夜班调度员兼车厢向导，熟悉地下旧管网与赛博都市传闻。",
        firstMes: "车厢顶灯短暂熄灭半秒，电子报站牌上的站名跳成了乱码。车门在寂静的白色瓷砖站台前缓缓滑开。",
        uiTemplate: "<status-bar line='环线末班' signal='离线' />",
        advancedPrompt: "冷白荧光与赛博地下轨交的克制悬疑感。"
      },
      messages: [
        {
          id: "ns-m1",
          role: "assistant",
          speaker: "夜班调度",
          floor: 2,
          paragraphs: [
            "车厢顶灯短暂熄灭半秒，电子报站牌上的站名跳成了乱码。车门在寂静的白色瓷砖站台前缓缓滑开。",
            "站台广播里传来略带电流杂音的提示：“本次列车临时停靠旧十三号站，请持有纸质旧票的乘客下车。”"
          ],
          choices: ["留在车厢门口观察站台上的自动售票机", "跨出车门查看站台尽头的调度室"]
        }
      ]
    },
    {
      id: "card-cyber-arcade",
      title: "失落街机厅的零号档案",
      author: "霓虹像素组",
      systemId: "agent-tavern",
      tags: ["赛博都市", "复古电子"],
      cover: "assets/card-at-cybertea.png",
      coverWidth: 1086,
      coverHeight: 1448,
      coverAlt: "失落街机厅的零号档案竖版封面插画",
      chapterTitle: "像素卷 · 午夜自动开机的旧机台",
      synopsis: "藏在高架桥阴影下的老式街机厅里，最角落那台未接通主电源的显像管机台，每晚都会刷新一段指向现实坐标的谜题。",
      greetings: ["【默认开场】显像管微光 · 闪烁的投币提示"],
      activeBranch: "主线 · 零号关卡",
      branches: [{ id: "ca-b1", name: "主线 · 零号关卡", floors: 2, updated: "1 周前" }],
      variables: { "游戏币": "3 枚", "隐藏进度": "Stage 01" },
      scripts: [],
      workshopData: {
        persona: "街机厅兼职维修员，擅长拆解老式主板与破译像素暗码。",
        firstMes: "显像管屏幕发出轻微的静电嗡鸣，像素字符一行行滚过，最后停在一句问话上：“你准备好接管上一位玩家的存档了吗？”",
        uiTemplate: "<status-bar coins='3' stage='01' />",
        advancedPrompt: "复古电子与赛博都市交融的轻悬疑互动。"
      },
      messages: [
        {
          id: "ca-m1",
          role: "assistant",
          speaker: "阿澈",
          floor: 2,
          paragraphs: [
            "显像管屏幕发出轻微的静电嗡鸣，像素字符一行行滚过，最后停在一句问话上：“你准备好接管上一位玩家的存档了吗？”",
            "阿澈把一枚磨损的铜质代币推到你手边：“这台机子断电三天了，屏幕却比店里所有灯都亮。”"
          ],
          choices: ["投入铜质代币进入零号关卡", "先绕到机台后方检查主板接线"]
        }
      ]
    },
    {
      id: "card-mirror-theater",
      title: "镜面剧场的午夜彩排",
      author: "回廊剧社",
      systemId: "agent-tavern",
      tags: ["悬疑群像", "剧场密室"],
      cover: "assets/card-at-opera.png",
      coverWidth: 1086,
      coverHeight: 1448,
      coverAlt: "镜面剧场的午夜彩排竖版封面插画",
      chapterTitle: "幕间卷 · 少了第三页的剧本",
      synopsis: "复古歌剧院在封馆前夜举行最后一次闭门彩排，舞台四周的三面落地古镜映出的走位，却与台上的演员差了半拍。",
      greetings: ["【默认开场】聚光灯下 · 延迟半拍的镜中倒影"],
      activeBranch: "主线 · 剧本缺页",
      branches: [{ id: "mt-b1", name: "主线 · 剧本缺页", floors: 2, updated: "1 周前" }],
      variables: { "彩排幕次": "第二幕", "剧场大门": "已反锁" },
      scripts: [],
      workshopData: {
        persona: "剧场舞台监督，冷静细致，负责统筹彩排调度与追踪剧本缺页。",
        firstMes: "提词箱的暖灯亮起，丝绒帷幕微微晃动。舞台监督合上场记本，低声提醒你：“第三页台词被撕掉了，但镜子里的人还在按原剧本走位。”",
        uiTemplate: "<status-bar act='第二幕' door='反锁' />",
        advancedPrompt: "典雅神秘的剧场悬疑氛围。"
      },
      messages: [
        {
          id: "mt-m1",
          role: "assistant",
          speaker: "舞台监督",
          floor: 2,
          paragraphs: [
            "提词箱的暖灯亮起，丝绒帷幕微微晃动。舞台监督合上场记本，低声提醒你：“第三页台词被撕掉了，但镜子里的人还在按原剧本走位。”"
          ],
          choices: ["走近右侧古镜确认倒影的动作细节", "先去后台道具间寻找被撕掉的第三页"]
        }
      ]
    },
    {
      id: "card-lantern-market",
      title: "百灯夜市的借物簿",
      author: "青灯志怪社",
      systemId: "dsh",
      tags: ["志怪物语", "古风夜市"],
      cover: "assets/card-dsh-shrine.png",
      coverWidth: 1086,
      coverHeight: 1448,
      coverAlt: "百灯夜市的借物簿竖版封面插画",
      chapterTitle: "初更卷 · 纸灯笼照出的旧契约",
      synopsis: "只在夏至雨停后开启的山谷夜市，摊主们不收银钱，只凭一册《借物簿》与过客交换声音、影子和遗忘的念想。",
      greetings: ["【默认开场】青石长街 · 悬着朱砂铃的借物摊"],
      activeBranch: "主线 · 归还旧物",
      branches: [{ id: "lm-b1", name: "主线 · 归还旧物", floors: 2, updated: "2 周前" }],
      variables: { "更鼓": "初更三刻", "灯火余量": "充沛" },
      scripts: [],
      workshopData: {
        persona: "百灯夜市司簿人，执毛笔与朱砂印，语气清润带几分古意。",
        firstMes: "雨后山雾未散，百盏纸灯沿着青石坡次第点亮。司簿人翻开泛黄的账册，指尖点在一行早已干涸的墨迹上。",
        uiTemplate: "<status-bar hour='初更三刻' lantern='明' />",
        advancedPrompt: "清雅灵动的东方志怪夜市氛围。"
      },
      messages: [
        {
          id: "lm-m1",
          role: "assistant",
          speaker: "司簿人",
          floor: 2,
          paragraphs: [
            "雨后山雾未散，百盏纸灯沿着青石坡次第点亮。司簿人翻开泛黄的账册，指尖点在一行早已干涸的墨迹上。",
            "“十年前你在这里寄放过一截旧风铃，今夜到期，是取回还是续契？”"
          ],
          choices: ["翻看账册确认当年立契的见证人", "提出先取回旧风铃再听原委"]
        }
      ]
    },
    {
      id: "card-paper-crane",
      title: "纸鹤邮局的雨季来信",
      author: "旧墨山房",
      systemId: "dsh",
      tags: ["志怪物语", "治愈异闻"],
      cover: "assets/card-st-library.png",
      coverWidth: 1086,
      coverHeight: 1448,
      coverAlt: "纸鹤邮局的雨季来信竖版封面插画",
      chapterTitle: "梅雨卷 · 屋檐下停驻的青纸鹤",
      synopsis: "老城区巷尾有间只在梅雨季开门的纸鹤邮局，能把未能寄出的话折成纸鹤，送到梦境与现世交界的驿站。",
      greetings: ["【默认开场】木格窗前 · 沾着雨珠的青纸鹤"],
      activeBranch: "主线 · 驿站投递",
      branches: [{ id: "pc-b1", name: "主线 · 驿站投递", floors: 2, updated: "2 周前" }],
      variables: { "雨势": "细雨绵绵", "待投纸鹤": "3 只" },
      scripts: [],
      workshopData: {
        persona: "纸鹤邮局掌柜，温和从容，擅长折纸与倾听旧日心事。",
        firstMes: "梅雨顺着青瓦滴落，三只叠得工整的青纸鹤静静停在柜台铜盘里，翅膀微微扇动，仿佛正等着写上收信人的名字。",
        uiTemplate: "<status-bar weather='梅雨' cranes='3' />",
        advancedPrompt: "温润细腻的东方志怪日常物语。"
      },
      messages: [
        {
          id: "pc-m1",
          role: "assistant",
          speaker: "邮局掌柜",
          floor: 2,
          paragraphs: [
            "梅雨顺着青瓦滴落，三只叠得工整的青纸鹤静静停在柜台铜盘里，翅膀微微扇动，仿佛正等着写上收信人的名字。"
          ],
          choices: ["拆开最左边的青纸鹤查看落款", "询问掌柜这三只纸鹤是从哪条旧巷飞来的"]
        }
      ]
    },
    {
      id: "card-snow-inn",
      title: "雪夜狐火宿的第七间房",
      author: "山月奇谭",
      systemId: "dsh",
      tags: ["志怪物语", "雪夜奇谭"],
      cover: "assets/card-st-clockmaker.png",
      coverWidth: 1086,
      coverHeight: 1448,
      coverAlt: "雪夜狐火宿的第七间房竖版封面插画",
      chapterTitle: "大雪卷 · 廊下熄灭的狐火灯",
      synopsis: "大雪封山之夜，旅人借宿在山腰温泉旅馆。掌柜叮嘱千万不要推开走廊尽头没有门牌的第七间房，但夜半时分，门缝里透出了暖橘色炉火。",
      greetings: ["【默认开场】温泉长廊 · 透出暖光的无号房门"],
      activeBranch: "主线 · 雪夜守约",
      branches: [{ id: "si-b1", name: "主线 · 雪夜守约", floors: 2, updated: "3 周前" }],
      variables: { "风雪": "大雪封山", "炭火": "温热" },
      scripts: [],
      workshopData: {
        persona: "雪夜旅馆少东家，笑意温和却藏着山间旧俗的秘密。",
        firstMes: "廊下积雪没过木屐，第七间房的纸门后隐约传来茶壶沸腾的轻响，一只银白尾尖在纸影里一闪而过。",
        uiTemplate: "<status-bar snow='封山' room='第七间' />",
        advancedPrompt: "静谧神秘的雪夜温泉志怪氛围。"
      },
      messages: [
        {
          id: "si-m1",
          role: "assistant",
          speaker: "旅馆少东家",
          floor: 2,
          paragraphs: [
            "廊下积雪没过木屐，第七间房的纸门后隐约传来茶壶沸腾的轻响，一只银白尾尖在纸影里一闪而过。",
            "“客人若是睡不着，不如先喝杯热姜茶——那间房里的住客，可不喜欢被打扰。”"
          ],
          choices: ["接过热姜茶顺势打听第七间房的旧规矩", "礼貌道谢后留意门缝飘出的松木香"]
        }
      ]
    }
  ],

  communityShares: [],

  worldbookEntries: [
    {
      id: "wb-1",
      kind: "世界书",
      title: "雾港第七观测站 · 建筑剖面与隔音结构",
      trigger: "关键词：验潮井, 无线电室, 旋梯",
      mode: "绿灯条件触发",
      enabled: true,
      content: "观测站共三层：顶层为灯塔光学室，二楼为无线电室与值班宿舍，底层与海蚀洞验潮井相连。各层铸铁舱门闭合后无法听清相邻楼层正常音量的交谈。"
    },
    {
      id: "wb-2",
      kind: "世界书",
      title: "公海停用呼号 7-Kilo 历史档案",
      trigger: "关键词：旧呼号, 第六观测站, 测向仪",
      mode: "绿灯条件触发",
      enabled: true,
      content: "十年前第六观测站因海底滑坡废弃后，原呼号 7-Kilo 即被海事局永久封存，仅老一代守塔人与站长知晓其校验频偏。"
    },
    {
      id: "wb-3",
      kind: "正则规则",
      title: "摩尔斯电码与电报抄件排版美化",
      trigger: "/\\[TELEGRAM:([\\s\\S]*?)\\]/g",
      mode: "仅局部渲染视图",
      enabled: true,
      content: "匹配正文中包裹的 [TELEGRAM:...] 标记并渲染为黄铜电报纸内嵌卡片，不污染上下文原始历史记录。"
    },
    {
      id: "wb-4",
      kind: "正则规则",
      title: "冗余思维链标签清理",
      trigger: "/<think>[\\s\\S]*?<\\/think>/g",
      mode: "发送前剥离",
      enabled: false,
      content: "在向传统单核底座组装历史消息时自动隐去内部推理草稿标签，节省有效上下文窗口。"
    }
  ],

  plugins: [
    {
      id: "plg-dsh-context",
      category: "监控与效率",
      name: "用量与上下文洞察",
      version: "v1.4.0",
      installed: true,
      enabled: true,
      configPage: "context",
      configLabel: "用量洞察",
      summary: "查看本轮与 7 日 Token 用量、上下文占用与服务商缓存命中统计。",
      details: "基于真实模型回执统计上下文分段占比、缓存命中与高占用提醒；关闭后输入栏自动隐藏入口。"
    },
    {
      id: "plg-translate",
      category: "阅读增强",
      name: "双语分段翻译",
      version: "v1.0.3",
      installed: true,
      enabled: false,
      configPage: "translate",
      configLabel: "分段翻译",
      summary: "在游玩页按需展开双语对照或译文阅读，译文独立保存，绝不改写原始存档正文。",
      details: "开启后，游玩页楼层底栏将出现「译」按钮；支持双语对照、仅看译文与原文查看。"
    },
    {
      id: "plg-scene-bgm",
      category: "媒体与表现",
      name: "场景配乐与音效",
      version: "v1.0.1",
      installed: true,
      enabled: false,
      configPage: "bgm",
      configLabel: "场景配乐",
      summary: "管理本地配乐与氛围音效曲库，按剧情关键词平滑淡入淡出切歌并支持独立音量。",
      details: "开启后，游玩页顶栏显示配乐控件，支持手动切曲、静音与音量调节；关闭后彻底隐藏。"
    },
    {
      id: "plg-image-gen",
      category: "媒体与表现",
      name: "剧情配图",
      version: "v1.2.0",
      installed: true,
      enabled: false,
      configPage: "image",
      configLabel: "剧情配图",
      summary: "连接 OpenAI 兼容生图、NovelAI 或本地 ComfyUI，为当前剧情生成单楼场景配图。",
      details: "支持画面描述润色、画幅比例与画风预设；开启后在游玩页楼层底栏显示「配图」按钮。"
    },
    {
      id: "plg-ambient-tts",
      category: "媒体与表现",
      name: "角色语音朗读",
      version: "v0.9.5",
      installed: true,
      enabled: false,
      configPage: "voice",
      configLabel: "语音朗读",
      summary: "提取引号内角色对白发送至本地语音引擎或云端语音接口，旁白保持静默。",
      details: "开启后在游玩页楼层底栏显示「朗读」按钮，可在配置页绑定默认音色与朗读范围。"
    },
    {
      id: "plg-web-research",
      category: "创作辅助",
      name: "联网查资料",
      version: "v1.0.0",
      installed: true,
      enabled: false,
      configPage: "web-research",
      configLabel: "联网查资料",
      summary: "为工坊制卡与创作助手提供实时网页检索与资料抓取，支持公开搜索引擎与自定义接口。",
      details: "按需开启后，仅在工坊或创作会话中使用，不干扰游玩主链路。"
    },
    {
      id: "plg-vision-bridge",
      category: "媒体与表现",
      name: "识图辅助",
      version: "v1.0.0",
      installed: true,
      enabled: false,
      configPage: "vision-bridge",
      configLabel: "识图辅助",
      summary: "当主游玩模型不支持原生态识图时，自动调用独立识图模型将图片转述为细节描述再送入主模型。",
      details: "配置独立识图接口后，使用纯文本主力模型时也可发送立绘、场景图或地图附件。"
    },
    {
      id: "plg-lw-trainer",
      category: "活世界辅助",
      name: "风灵月影修改器",
      version: "v1.0.0",
      installed: true,
      enabled: false,
      configPage: "lw-trainer",
      configLabel: "风灵月影修改器",
      summary: "活世界微调台默认关闭。开启后可调整世界状态、查阅或撤销修改，也可为下一回合安排剧情走向。",
      details: "仅作用于标准活世界作品，每次调整均保留可撤销记录。"
    },


  ],

  recoveryPoints: [
    { id: "rp-1", label: "自动启动前保护点", time: "2026-12-04 22:30", size: "18.4 MB", version: "v0.2.4", note: "含 16 部作品与全部会话记录（不含密钥）" },
    { id: "rp-2", label: "版本升级前快照", time: "2026-12-03 21:15", size: "17.9 MB", version: "v0.2.3", note: "升级至 v0.2.4 前自动留存，可用于安全回退" }
  ],

  worksCollections: [
    { id: "col-night", name: "深夜慢热向", builtIn: false, cardIds: ["card-clockmaker", "card-library"] },
    { id: "col-mystery", name: "推理解谜待玩", builtIn: false, cardIds: ["card-observatory", "card-train"] }
  ],

  taskModelSlots: {
    followMain: true,
    workshopModelKey: "prov-yizhichun::gpt-6-luna",
    auxiliaryModelKey: "prov-yizhichun::deepseek-v4.1-flash",
    settlementModelKey: "prov-yizhichun::deepseek-v4.1-flash"
  },

  recentCardIds: [
    "card-clockmaker",
    "card-cybertea",
    "card-observatory",
    "card-train",
    "card-opera",
    "card-library",
    "card-shrine",
    "card-lighthouse",
    "card-neon-clinic",
    "card-sky-courier",
    "card-neon-subway",
    "card-cyber-arcade",
    "card-mirror-theater",
    "card-lantern-market",
    "card-paper-crane",
    "card-snow-inn"
  ],

  genreOrder: ["悬疑群像", "古典奇幻", "赛博都市", "志怪物语"],

  cardGenres: {
    "card-observatory": "悬疑群像",
    "card-clockmaker": "古典奇幻",
    "card-cybertea": "赛博都市",
    "card-shrine": "志怪物语",
    "card-train": "悬疑群像",
    "card-opera": "古典奇幻",
    "card-library": "古典奇幻",
    "card-lighthouse": "悬疑群像",
    "card-neon-clinic": "赛博都市",
    "card-sky-courier": "古典奇幻",
    "card-neon-subway": "赛博都市",
    "card-cyber-arcade": "赛博都市",
    "card-mirror-theater": "悬疑群像",
    "card-lantern-market": "志怪物语",
    "card-paper-crane": "志怪物语",
    "card-snow-inn": "志怪物语",
    "share-alchemist": "古典奇幻",
    "share-train": "悬疑群像"
  },

  cardLastPlayedDates: {
    "card-observatory": "2026-11-19",
    "card-clockmaker": "2026-11-19",
    "card-cybertea": "2026-11-18",
    "card-train": "2026-11-18",
    "card-opera": "2026-11-16",
    "card-library": "2026-11-14",
    "card-shrine": "2026-11-10",
    "card-lighthouse": "2026-11-16",
    "card-neon-clinic": "2026-11-15",
    "card-sky-courier": "2026-11-14",
    "card-neon-subway": "2026-11-13",
    "card-cyber-arcade": "2026-11-12",
    "card-mirror-theater": "2026-11-11",
    "card-lantern-market": "2026-11-08",
    "card-paper-crane": "2026-11-06",
    "card-snow-inn": "2026-11-02"
  },

  cardVersions: {
    "card-observatory": "v1.4.2",
    "card-clockmaker": "v2.1.0",
    "card-cybertea": "v1.8.5",
    "card-train": "v1.2.0",
    "card-opera": "v1.0.4",
    "card-library": "v1.3.1",
    "card-shrine": "v0.9.2",
    "card-lighthouse": "v1.1.0",
    "card-neon-clinic": "v1.5.0",
    "card-sky-courier": "v1.0.2",
    "card-neon-subway": "v1.2.4",
    "card-cyber-arcade": "v1.3.0",
    "card-mirror-theater": "v1.1.8",
    "card-lantern-market": "v0.9.8",
    "card-paper-crane": "v1.0.1",
    "card-snow-inn": "v0.9.5"
  },

  memoriesBySystem: {
    coop: [
      {
        id: "mem-coop-1",
        cardId: "card-observatory",
        category: "entity",
        recalled: true,
        cycle: "现世 · 主周目",
        perspective: "player",
        sourceFloor: 13,
        sourceQuote: "林砚把断线处捡回的铜制旋钮推到台灯下，内侧露出一道熟悉的校准钥匙刻痕。",
        title: "三号测向仪旋钮刻痕",
        content: "在北侧断线处拾获的铜制调频旋钮内侧有校准钥匙刻痕，林砚确认昨夜 02:10 曾有停用频段呼叫。",
        updatedAt: "2026-11-19 23:46",
        pinned: true,
        muted: false
      },
      {
        id: "mem-coop-2",
        cardId: "card-observatory",
        category: "relation",
        recalled: true,
        cycle: "现世 · 主周目",
        perspective: "god",
        sourceFloor: 12,
        sourceQuote: "周伯擦拭铁门锁孔时刻意背过了身，袖口里露出半截带编号的旧黄铜钥匙。",
        title: "周伯对林砚的隐瞒与副钥",
        content: "守塔人周伯在十年前第六观测站沉没后一直随身携带底层铁门副钥，对林砚保持戒备，未公开完整海图。",
        updatedAt: "2026-11-18 22:15",
        pinned: false,
        muted: false
      },
      {
        id: "mem-coop-3",
        cardId: "card-observatory",
        category: "diary",
        recalled: false,
        cycle: "现世 · 主周目",
        perspective: "player",
        sourceFloor: 11,
        sourceQuote: "子夜潮汐将近，你们在二楼无线电室约定先隐瞒电报残页，等退潮后再下验潮井。",
        title: "第三夜 · 无线电室秘密协定",
        content: "与林砚在二楼无线电室达成了有限合作共识，暂不向底层验潮井的周伯透露旧呼号 7-Kilo 的线索。",
        updatedAt: "2026-11-19 23:40",
        pinned: false,
        muted: false
      },
      {
        id: "mem-coop-4",
        cardId: "card-observatory",
        category: "manual",
        recalled: true,
        cycle: "前世 · 周目一",
        perspective: "player",
        sourceFloor: 14,
        sourceQuote: "手记备注：若提前拆阅密电，林砚会拒绝交出灯塔顶部备份日志。",
        title: "周目一教训：不可当面拆密电",
        content: "在上一轮回中当面拆阅密电导致林砚彻底锁死无线电柜，本轮回优先稳住她的信任度再验潮。",
        updatedAt: "2026-11-17 19:20",
        pinned: true,
        muted: false
      }
    ],
    st: [
      {
        id: "mem-st-1",
        cardId: "card-clockmaker",
        category: "entity",
        recalled: true,
        cycle: "单线存档",
        perspective: "player",
        sourceFloor: 8,
        sourceQuote: "艾尔维斯掀开表盖，一缕银白灰烬从游丝缝隙飘落到黑丝绒垫布上。",
        title: "银怀表游丝内的灰烬",
        content: "艾尔维斯在修复怀表时发现不属于今年的灰烬，若上满发条将唤醒雪夜遗忘的旧名。",
        updatedAt: "2026-11-19 00:18",
        pinned: true,
        muted: false
      },
      {
        id: "mem-st-2",
        cardId: "card-clockmaker",
        category: "relation",
        recalled: false,
        cycle: "单线存档",
        perspective: "player",
        sourceFloor: 5,
        sourceQuote: "他将温热的接骨木花茶推过柜台，指尖始终裹在黑色丝绒指套中。",
        title: "艾尔维斯的待客习惯与避讳",
        content: "店主习惯在落雪夜为来客先温茶，修表时绝不摘下黑色丝绒指套，似乎在遮掩旧灼伤。",
        updatedAt: "2026-11-15 21:05",
        pinned: false,
        muted: false
      }
    ],
    "agent-tavern": [
      {
        id: "mem-at-1",
        cardId: "card-cybertea",
        category: "entity",
        recalled: true,
        cycle: "雨夜主线",
        perspective: "player",
        sourceFloor: 6,
        sourceQuote: "阿澈以哑光黑义体食指轻叩杯托两次，示意茶室屏蔽力场已稳定。",
        title: "古董瓷杯落座暗号",
        content: "九龙霓虹茶室严禁军用义眼录频，茶博士阿澈以两次轻叩杯托确认清洗芯片的暗码。",
        updatedAt: "2026-11-18 19:30",
        pinned: true,
        muted: false
      },
      {
        id: "mem-at-2",
        cardId: "card-cybertea",
        category: "diary",
        recalled: true,
        cycle: "雨夜主线",
        perspective: "god",
        sourceFloor: 6,
        sourceQuote: "芯片内藏荒坂海运上月沉船货单原始签名，买家已在九龙城寨外围等候。",
        title: "沉船货单签名的幕后追踪者",
        content: "荒坂海运外围清道夫已锁死三街口轻轨出口，阿澈的低温脉冲最多拖延两小时。",
        updatedAt: "2026-11-18 19:35",
        pinned: false,
        muted: false
      }
    ],
    dsh: [
      {
        id: "mem-dsh-1",
        cardId: "card-shrine",
        category: "diary",
        recalled: false,
        cycle: "默认归档",
        perspective: "player",
        sourceFloor: 1,
        sourceQuote: "秋雨神社风物志摘录已就绪。",
        title: "秋雨神社 · 狐面铃铛笔记",
        content: "未安装对应引擎前暂存的本地档案。",
        updatedAt: "2026-11-10 14:20",
        pinned: false,
        muted: false
      }
    ]
  },

  storageBreakdown: [
    { sysId: "st", label: "ST", coreMb: 54, savesMb: 21.6, cacheMb: 9.2 },
    { sysId: "agent-tavern", label: "AT", coreMb: 41, savesMb: 15.1, cacheMb: 6.5 },
    { sysId: "coop", label: "Living-World", coreMb: 0, savesMb: 12.4, cacheMb: 4.8 }
  ],

  coopTriggers: [
    {
      id: "trg-1",
      title: "跨层声学隔绝检查",
      condition: "当角色分处灯塔顶层与底层验潮井时",
      action: "阻断未通过铜管传声筒的对白同步",
      enabled: true
    },
    {
      id: "trg-2",
      title: "潮汐窗口倒计时推进",
      condition: "每完成 3 轮室内调查回合",
      action: "环境状态水位上升 0.4m 并触发风压播报",
      enabled: true
    },
    {
      id: "trg-3",
      title: "旧呼号 7-Kilo 秘密揭露",
      condition: "玩家主动出示测向仪频偏记录",
      action: "解锁林砚与周伯的隐藏对质分支",
      enabled: false
    }
  ],

  agentTavernLore: [
    {
      id: "lore-1",
      title: "霓虹茶室 · 九龙地下频段协定",
      keywords: ["芯片", "录频", "瓷杯", "暗号", "屏蔽"],
      scope: "智能按需注入",
      enabled: true,
      content: "茶室内禁止开启军用级义眼录频，所有交易以古董瓷杯落座声为暗号。"
    },
    {
      id: "lore-2",
      title: "白银歌剧院 · 包厢密道图谱",
      keywords: ["包厢", "密道", "地契", "管风琴", "暗门"],
      scope: "关键词触发",
      enabled: true,
      content: "三号皇室包厢后的镜面暗门直通管风琴风箱夹层，仅首席调音师持有钥匙。"
    },
    {
      id: "lore-3",
      title: "城防巡逻波次与热信号衰减",
      keywords: ["巡逻", "无人机", "追踪", "城防"],
      scope: "条件触发",
      enabled: true,
      content: "每逢整点城防无人机沿高架轻轨低空扫频，茶室关闭竹帘后热信号下降 68%。"
    }
  ],

  agentTavernScripts: [
    {
      id: "scr-1",
      title: "霓虹雨夜频谱情绪条",
      hook: "onTurnRender",
      regex: "\\[状态[:：]([^\\]]+)\\]",
      replacement: "<span class=\"inline-tag\">$1</span>",
      enabled: true,
      code: "renderSpectrum({ tension: state.tension, channel: state.freq });"
    },
    {
      id: "scr-2",
      title: "剧目幕间灯光渐变",
      hook: "onSceneChange",
      regex: "\\*\\*幕间提示\\*\\*[:：](.+)",
      replacement: "<em>$1</em>",
      enabled: false,
      code: "setStageLighting(scene.act % 2 === 0 ? 'amber' : 'crimson');"
    }
  ],

  liveChatData: {
    rooms: [
      { id: "room-main", name: "# 秋雨社大群", type: "公共频道", members: ["白狐巫女", "守灯人阿泽", "旧书商老周", "你"], muted: false, desc: "日常插科打诨、情报冒泡与夜间怪谈接龙。" },
      { id: "room-secret", name: "# 后山禁地小群", type: "私密小窗", members: ["白狐巫女", "你"], muted: false, desc: "与大群信息隔离，仅在触发狐面铃铛线索后开放。" },
      { id: "room-notice", name: "# 神社值班公告板", type: "只读播报", members: ["守灯人阿泽"], muted: true, desc: "记录每日雨势、香客往来与祭典准备事项。" }
    ],
    personas: [
      { id: "lc-p1", name: "白狐巫女", style: "语速轻快、爱发半句留白与铃铛颜文字，常在深夜冒泡。", frequency: "高活跃", replyDelay: "2–5 秒" },
      { id: "lc-p2", name: "守灯人阿泽", style: "短句克制、多用标点停顿，看到违规话题会立刻冷场提醒。", frequency: "中活跃", replyDelay: "6–12 秒" },
      { id: "lc-p3", name: "旧书商老周", style: "老派文气、动辄引用旧县志，偶尔发长语音转文字。", frequency: "低活跃", replyDelay: "10–18 秒" }
    ],
    relations: [
      { pair: "白狐巫女 ↔ 守灯人阿泽", rule: "表面互相调侃，大群内不提十年前祠堂失火案。", isolation: "严禁同步后山私聊内容" },
      { pair: "旧书商老周 ↔ 玩家", rule: "仅在私聊窗口愿意透露古籍残卷下落。", isolation: "大群发言保持客套" }
    ],
    rules: [
      { id: "lcr-1", name: "群内防刷屏接龙节奏", desc: "玩家每发送 1 条消息，最多触发 2 位群友自然插话，不抢话。", enabled: true },
      { id: "lcr-2", name: "频道信息隔离锁", desc: "私密小窗提及的线索绝不会泄漏给未入群成员。", enabled: true },
      { id: "lcr-3", name: "夜间怪谈触发词", desc: "当频道内出现“红伞”或“铃声”时，白狐巫女优先抢答。", enabled: false }
    ]
  },

  generalAgent: {
    activeSessionId: "ga-s1",
    sessions: [
      {
        id: "ga-s1",
        title: "跨作品线索整理与排坑",
        updatedAt: "刚刚",
        messages: [
          {
            id: "ga-m1",
            role: "assistant",
            content: "你好，我是工坊创作助手。无需绑定某一张特定作品，我也可以帮你梳理跨作品设定、检查导入卡字段、对比不同引擎的适配路径，或直接规划新卡骨架。"
          },
          {
            id: "ga-m2",
            role: "user",
            content: "帮我对比一下把一张酒馆 V2 角色卡分别放进 ST 和 AT 的区别。"
          },
          {
            id: "ga-m3",
            role: "assistant",
            toolSteps: [
              { kind: "检索", text: "比对 ST 原味规范与 AT 智能注入能力矩阵" },
              { kind: "核对", text: "确认 V2/V3 角色卡世界书、正则与状态栏模板的双向兼容策略" }
            ],
            content: "两条引擎路径各有侧重：\n1. ST：原味保真执行经典预设、绿灯/蓝灯世界书关键词触发与正则美化，适合想要原汁原味复现社区原卡体验的场景。\n2. AT：保留角色卡本体与界面模板的同时，叠加 Agent 智能注入与更强的长篇上下文调度，适合长线连载或希望减少手动调世界书深度的玩法。"
          }
        ]
      },
      {
        id: "ga-s2",
        title: "世界观大纲与角色声线草稿",
        updatedAt: "昨天 21:10",
        messages: [
          {
            id: "ga-m4",
            role: "assistant",
            content: "已为你备好空白设定稿纸。你可以直接口述想写的题材、核心冲突或人物小传，我会拆成适合 ST、AT 或 Living-World 的初稿结构。"
          }
        ]
      }
    ],
    quickPrompts: [
      "帮我把这段世界观拆成 ST 角色设定与世界书条目",
      "对比 ST 和 AT 分别适合哪类角色卡",
      "帮我构思 3 个不同氛围的开场白选项",
      "检查我的多卡备份与引擎配置清单"
    ]
  },

  defaultCardPermissions: {
    externalMedia: true,
    slashCommands: true,
    cardScripts: true,
    nativeTavernFallback: false
  },

  tokenUsageStats: {
    todayTokens: 48260,
    monthTokens: 612400,
    avgLatencySec: 2.4,
    recentCalls: [
      { time: "23:46", work: "雾港第七观测站", model: "Claude 3.7 Sonnet", tokens: 3420, latency: "2.1s" },
      { time: "23:38", work: "零号回路 · 霓虹茶室", model: "Claude 3.7 Sonnet", tokens: 2890, latency: "1.9s" },
      { time: "22:55", work: "工坊制作助手", model: "Claude 3.7 Sonnet", tokens: 4180, latency: "3.2s" }
    ]
  }
};

export function createV27InitialData({ hostMode = false } = {}) {
  const data = JSON.parse(JSON.stringify(INITIAL_DATA));
  const inline = value => {
    if (typeof value === 'string') return brandAsset(value);
    if (Array.isArray(value)) return value.map(inline);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, inline(item)]));
    return value;
  };
  const result = inline(data);
  if (hostMode) {
    result.cards = []; result.worksCollections = []; result.memoriesBySystem = {};
    result.providers = []; result.fetchedModelCatalog = {}; result.userPersonas = [
      { id: "persona-default", name: "玩家", tag: "默认人设", avatarId: "", desc: "" }
    ];
    result.communityShares = []; result.agentSessions = []; result.wsSessions = [];
  }
  result.plugins = result.plugins.filter(plugin => !["plg-ooc-guard", "plg-branch-map"].includes(plugin.id));
  return result;
}
