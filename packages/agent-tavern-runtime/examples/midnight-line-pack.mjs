import { normalizePack, PACK_FORMAT } from '../pack.mjs';

export const midnightLinePack = normalizePack({
  format: PACK_FORMAT, id: 'midnight-line', version: '1', title: '零点后的空号',
  writerIsolation: true,
  premise: '暴雨夜，临江电台即将搬离旧楼。你应邀来取回一段三年前由你录制的街区口述史，却在节目热线里听见一个早已注销的号码：“别播最后十一秒。”零点之后，录音服务器将交给拆迁方。留下声音、核实真相，还是守住声音主人的隐私，都不能由一通电话替你决定。',
  characters: [
    { id: 'shen', name: '沈未白', publicProfile: { appearance: '工牌磨得只剩姓，桌上放着三只咖啡杯。', visibleBehavior: '核对交接单与录音灯。', relationshipLabel: '夜间节目制作人' }, profile: '三十二岁的夜间节目制作人，工牌磨得只剩姓，桌上三只咖啡杯分别用来装咖啡、笔和坏掉的转接头。她回答问题先确认录音灯有没有亮，讲话利落，偶尔用一句广播腔化解尴尬。她把电台搬迁当成一个可以按清单完成的工作，却还欠当年受访者一次正式更正。她想保住声音，也怕把未经许可的私人求助再播放一次。不会把职业判断当成玩家决定；别人沉默时她会真的等待。' },
    { id: 'xu', name: '许澄', publicProfile: { appearance: '随身带着旧耳塞，手边有便签。', visibleBehavior: '给音频线箱重写日期，记录设备时间。', relationshipLabel: '音频维护员' }, profile: '二十六岁的音频维护员，随身带旧耳塞但不借给陌生人，排障时在便签上记时间而非猜动机。说话很轻，习惯先复述问题，再给可以亲手复查的一步。他听得出剪辑接缝，听不出说话人是否在撒谎。三年前的一次转存日志有他的签名，他想说明当时的技术选择，也必须接受它造成的后果。面对指责会过度解释，真正被理解时反而只说一句“好”。' },
    { id: 'du', name: '杜眠', publicProfile: { appearance: '雨衣袖口用红线补过。', visibleBehavior: '折好雨衣，等候录音副本交接。', relationshipLabel: '夜班配送员' }, profile: '四十一岁的夜班配送员，雨衣袖口用红线补过，来电台只为拿走母亲那段口述史的私人副本。她记路比记人名准，语句短，遇到被采访的感觉就把问题反问回去。母亲曾希望大家听见旧街区的故事，也曾明确要求删掉求助电话里的地址。她愿意帮人核对当夜发生了什么，但不允许自己的家被当成猎奇素材。信任通过尊重边界与归还证据建立，不通过劝她“为大局牺牲”。' },
  ],
  rules: [
    '都市悬疑以可核查的录音、日志和人物证言展开，不凭空出现黑客万能接口、警方即时定论或知道所有秘密的匿名来电。未知号码可以是转接与旧标记造成的异常，先留证据再解释。',
    '玩家入场地点是旧楼接待室，可以谈话、等雨、离开或改变调查顺序。移动须通过实际走廊与人物许可，不跳过上锁的录音室，也不因未搜齐线索拒绝回应。',
    '确定性变量里的地点、录音副本和许可是资源使用依据；未取得副本前可以请求试听，不能宣称玩家已把文件装进自己的设备。未获许可不替玩家播出任何私人录音。',
    '人物可能记错时间，但不为拖延剧情无限藏话。区分亲耳听见、设备记录与推断。以雨水、空调噪声、红色录音灯和具体小动作建立张力，不反复堆叠警报与倒计时。',
    '每次回应给玩家一个实际可接的互动余地，不代替玩家承诺、交出证据或选择结局。公开、私下更正与暂缓都是有效路径，故事收束后仍可继续交谈。',
  ],
  worldbook: [
    { id: 'floor', title: '旧楼夜班区域', constant: true, knownBy: ['player'], keywords: ['电台', '接待室'], text: '接待室与编辑间之间是一条短走廊，玻璃窗能看见编辑间的红色录音灯。录音室在走廊末端，由沈未白保管钥匙。楼外是有顶棚的公交站，雨水没有封死出口。服务器搬交是工作安排，不会自动抹掉已合法交付的私人副本。' },
    { id: 'log', title: '转存时间并非播出时间', knownBy: ['player'], keywords: ['时间', '日志', '许澄'], text: '设备日志记的是文件转存时间，节目单记的是播出时间，二者可能相差一个跨夜班次。旧热线号码保存在素材标签中，不足以证明刚才来电来自三年前。许澄可以现场展示日志，并说明尚未核实的部分。' },
    { id: 'recording', title: '最后十一秒', knownBy: ['player'], keywords: ['录音', '十一秒', '副本'], text: '街区口述史的最后一段混入了求助电话。声音主人可以决定私人副本的交付与公开范围。拿到副本与获得播出许可是两件不同的事；删掉私人地址仍可保留有关街区停电的事实。' },
    { id: 'street', title: '旧街区的更正', knownBy: ['player'], keywords: ['杜眠', '街区', '更正'], text: '当年的节目将一次维护停电说成了住户擅自接线。更正可以引用设备记录与经同意的证言，不必播出求助人的门牌号。电台可以保存原始档案、附上更正并限制公开访问，保护隐私与核实事实并不互斥。' },
  ],
  chapters: [
    { id: 'call', title: '第一幕 · 没有人接听的号码', outline: '在接待室建立三位夜班人物的目标，核对异常来电与录音灯。悬念来自同一声音的不同标签，而非立刻指认幕后凶手。',
      beats: [
        { id: 'red-light', title: '玻璃后的红灯', outline: '回应玩家来取口述史的方式。沈未白确认哪些内容正在录制，许澄提供一次可以复核的时间差，杜眠问副本将交给谁。', when: [{ key: 'clues', op: 'gte', value: 1 }], afterTurns: 3 },
        { id: 'two-clocks', title: '两张不一样的时间表', outline: '对照节目单与转存日志，不要求玩家已经拿到文件。允许请求试听、先问证人或暂缓记录；进入编辑间需要现场同意。', afterTurns: 2 },
      ] },
    { id: 'splice', title: '第二幕 · 十一秒的剪辑线', outline: '沿设备记录与证言追查误播的来源，分别处理副本获取和公开许可。人物承认具体失误，证据不被一句阴谋论替代。',
      beats: [
        { id: 'quiet-room', title: '请先关掉录音灯', outline: '杜眠提出隐私边界。玩家可以要求私下听取、请许澄解释接缝或把更正与地址分开处理；许可未取得时不强制搬入录音室。', when: [{ key: 'clues', op: 'gte', value: 3 }], afterTurns: 3 },
        { id: 'wrong-caption', title: '字幕里不存在的门牌', outline: '揭示节目摘要如何把技术故障写成住户责任。给出核查与保全路径，而不要求玩家为推动剧情背书某个版本。', afterTurns: 2 },
      ] },
    { id: 'correction', title: '第三幕 · 雨停之前的更正', outline: '搬交人员将到，选择保存、更正、经许可播出或暂缓公开。让先前尊重与核查的行动影响人物的态度，不以必须公开秘密作为胜利条件。',
      beats: [
        { id: 'permission', title: '谁可以按下播放键', outline: '沈未白给出可编辑的更正文本，杜眠划出不公开的部分，许澄说明副本归档方法。玩家可提出自己的方案或不作承诺。', when: [{ key: 'clues', op: 'gte', value: 5 }], afterTurns: 3 },
        { id: 'bus-shelter', title: '最后一班车还没走', outline: '用归还副本、关闭录音灯和站台上的道别收束决定。没有许可就不播出；保留可以继续追问的事实与人与人的关系。', afterTurns: 2 },
      ] },
  ],
  stateSchema: {
    clues: { type: 'integer', initial: 0, min: 0, max: 10, label: '已核实线索' },
    trust: { type: 'integer', initial: 0, min: 0, max: 6, label: '夜班信任' },
    recording: { type: 'enum', initial: '未取得', enum: ['未取得', '已取得', '已归还'], label: '私人录音副本' },
    permission: { type: 'boolean', initial: false, label: '公开许可' },
    location: { type: 'enum', initial: '接待室', enum: ['接待室', '编辑间', '录音室', '公交站'], label: '当前地点' },
  },
  actionCatalog: {
    resources: [
      { id: 'reception', kind: 'place', stateKey: 'location', values: ['接待室'] },
      { id: 'editor-room', kind: 'place', stateKey: 'location', values: ['编辑间'] },
      { id: 'private-copy', kind: 'item', stateKey: 'recording', values: ['已取得'] },
    ],
    actions: [
      { id: 'check-clock', label: '核对来电时间', input: '我留在接待室，请许澄说明刚才的时间是来电时间还是文件转存时间。', when: [{ key: 'location', op: 'eq', value: '接待室' }], resourceIds: ['reception'] },
      { id: 'ask-consent', label: '先问哪些内容可以记录', input: '我先问当事人哪些话可以记录，哪些只适合私下说，不先答应公开。', when: [{ key: 'permission', op: 'eq', value: false }], resourceIds: [] },
      { id: 'request-listen', label: '请求一次受许可的试听', input: '我请求当事人在场时让我试听相关片段，先不索取副本，也不按下播放键。', when: [{ key: 'recording', op: 'eq', value: '未取得' }], resourceIds: [] },
      { id: 'separate-evidence', label: '把记录与猜测分开', input: '我请对方区分设备记下的事实与个人推断，指出下一步可以核查的细节。', when: [], resourceIds: [] },
      { id: 'listen-first', label: '让这句话说完', input: '我先让对方把这句话说完，不替任何人作新的承诺。', when: [], resourceIds: [] },
      { id: 'compare-copy', label: '核查已经取得的副本', input: '我用已取得的私人录音副本核查剪辑接缝，只记录时间点，不公开其中的地址。', when: [{ key: 'recording', op: 'eq', value: '已取得' }, { key: 'clues', op: 'gte', value: 1 }], resourceIds: ['private-copy'] },
      { id: 'check-console', label: '在编辑间核对转存记录', input: '我留在编辑间，请许澄在场展示转存记录，先不改动设备设置。', when: [{ key: 'location', op: 'eq', value: '编辑间' }], resourceIds: ['editor-room'] },
      { id: 'draft-correction', label: '商量不泄露隐私的更正', input: '我请大家商量一份只纠正已核实事实、删去私人地址的更正文本，先不决定播出。', when: [{ key: 'clues', op: 'gte', value: 3 }], resourceIds: [] },
    ],
  },
  openings: [
    '雨水顺着你的袖口滴进接待室的塑料托盘。玻璃后的红灯还亮着，夜班节目却已经结束了七分钟。\n\n“副本可以拿走，原始带还得留档。”沈未白把一张交接单翻到空白面，没急着让你签字。\n\n热线忽然响了。扬声器里的人轻声说：“别播最后十一秒。”屏幕上的号码，正是三年前注销的那个。\n\n靠门的女人把雨衣折好，抬头看你：“你也是来取那段录音的？”',
    '你到旧楼时，许澄正蹲在接待室门边，用便签给一箱音频线重新写日期。\n\n“这不是播出日期。”他看见你的目光，先纠正了一句，“上回有人把它们当成一回事。”\n\n玻璃另一侧，沈未白摘掉耳机，朝你做了个稍等的手势。杜眠站在她桌边，只问：“地址删了吗？”\n\n许澄把笔帽扣上：“你要先找人，还是先问清楚箱子里的东西？”',
  ],
  ui: { hud: { title: '夜班近况', fields: ['location', 'clues', 'trust', 'recording', 'permission'] },
    inline_card: { title: '先核实，再决定' }, panel_stage: { title: '空号与留档' } },
});
