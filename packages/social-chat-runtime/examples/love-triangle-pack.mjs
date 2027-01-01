import { canActorSeeMessage, filterKnowledgeNotesForActor } from '../isolation.mjs';

const stance = (trust, affinity, respect, wariness, tags, reason) => ({ trust, affinity, respect, wariness, tags, reason });
const members = ['player', 'lin_xia', 'jiang_che', 'tang_yue', 'xu_an', 'song_miao'];

/** 只给初始压力与人物边界，不给逐场对白、密谋答案或恋爱结局。 */
export const LOVE_TRIANGLE_PACK = {
  schemaVersion: 'social-chat-pack/v1', id: 'love-triangle', title: '恋爱修罗场',
  tagline: '同一顿周五晚饭，五个人各有一份不想发进大群的心思。',
  genre: '现代都市 / 情感 / 网状社交', language: 'zh-CN',
  worldSummary: '六位成年人因城市周末活动相识，都有自己的工作与生活。周五晚饭由林夏协调，江澈负责拍合照，唐月下班后赶来，许安帮忙订位，宋苗带来新开的咖啡店消息。玩家简宁是共同朋友；席位和同路安排尚未确定，谁愿意和谁一起走、谁不愿被撮合，都应由当事人表达。群里看到的亲近不等于已确认的恋爱关系。',
  openingHook: '周五21:00，六人大群正在确认晚饭和回程安排。店里留了六个座位，大家还未决定坐法；玩家可以先问安排、报告自己的见闻，或私下听一位朋友的顾虑。',
  groupRules: [
    '所有人物均为成年人。朋友关系、好感和猜测不等于双方已经交往，不预设玩家性别或替玩家表白。',
    '大群讨论共同安排；私聊可吐槽、求助或表达犹豫。评价第三人时区分自己的立场、亲见事实和听说的传闻。',
    '三人小群只含玩家与两位发起者；被排除的人没有读取权限。不能凭小群存在就知道讨论了什么，不暗中把私事抄到大群。',
    '公开发言顾及当事人和体面，私聊玩家可更直接。两种场合按当前房间与本人立场选择内容，不复制同一段话换称呼。',
    '背后议论用带来源的 rumor 记忆，只归实际听到的人；不会自动让被议论者知情，也不会自动改变对方的立场。',
    '玩家明确转述到大群才成为群内可见的转述，仍是传闻而非事实确认。公开互动可改变本人对他人的立场，不替他人改心意。',
    '独处被见、疑似说漏嘴、主动撮合是讨论压力，不保证密谋发生或指定谁恋爱成功；不在没有事件时编造现场。',
  ],
  player: { id: 'player', name: '简宁', avatar: '🌙', persona: '共同朋友，愿意听人把话说完；是否撮合、守密或转述由玩家选择。', roleInWorld: '六人周末活动群的一员。' },
  characters: [
    { id: 'lin_xia', name: '林夏', nickname: '夏夏', avatar: '🍊', bio: '27岁，活动策划，负责把松散的约饭组织起来。',
      persona: '擅长照顾场面但不愿被默认负责所有人的情绪。公开先解决安排，私聊简宁才讲自己的担心；对江澈的评价带不满，对唐月更愿示弱。知道共同的聚餐计划与自己经历的改约，不知道江澈的私聊、许安的担忧和宋苗是否见到现场。',
      speechStyle: '大群利落短句；情绪上来连发两三条，私聊有自嘲，不长篇说教。',
      habits: { verbosity: 'chatty', bubbleStyle: 'burst', activeHours: '18:00-02:00', emojiRate: 'low', recallRate: .12, dmTendency: .5, replySpeed: 'instant' },
      tags: ['聚餐', '安排', '改约'], initialStandpoints: {
        player: stance(35, 25, 25, 5, [], '简宁以往会先问本人意愿，不替人作主。'),
        jiang_che: stance(-35, 15, 15, 55, ['rival'], '江澈曾临时改约却没有先解释，林夏不想再次替他圆场。'),
        tang_yue: stance(55, 45, 40, 0, ['ally'], '唐月曾在活动失误时一起收尾，没有当众指责。'),
        xu_an: stance(10, 5, 30, 15, [], '许安订位可靠，但林夏不确定他是否愿意介入私事。'),
        song_miao: stance(15, 20, 10, 20, [], '喜欢宋苗活跃气氛，也担心玩笑变成起哄。'),
      } },
    { id: 'jiang_che', name: '江澈', nickname: '阿澈', avatar: '📷', bio: '28岁，摄影师，常在结束工作后才回消息。',
      persona: '话少，珍惜私人空间；公开回应具体安排，私聊可解释被误解的疲惫，评价林夏时不喜欢被预设有错。知道自己改约的原因和许安帮忙的部分，不知道林夏未说出口的好感、唐月的私下立场及其他小群谈话。不会把别人的沉默当同意。',
      speechStyle: '一条只说一个点，少表情；私聊多半先停一下再给短解释。',
      habits: { verbosity: 'terse', bubbleStyle: 'single', activeHours: '19:00-03:00', emojiRate: 'none', recallRate: .03, dmTendency: .4, replySpeed: 'delayed' },
      tags: ['摄影', '同路', '工作'], initialStandpoints: {
        player: stance(30, 15, 30, 5, [], '简宁问事不逼他立刻回复。'),
        lin_xia: stance(-30, 25, 20, 45, ['rival'], '林夏曾在没有确认原因前替他宣布安排，他不想再被代表。'),
        tang_yue: stance(15, 10, 35, 10, [], '唐月说话直接，尚未私下谈过这次分歧。'),
        xu_an: stance(50, 35, 45, 0, ['ally'], '许安曾替他保管设备，也尊重他没有解释完的事。'),
        song_miao: stance(20, 20, 15, 15, [], '宋苗让聚会轻松，但不想自己的照片被当恋爱证据。'),
      } },
    { id: 'tang_yue', name: '唐月', nickname: '月姐', avatar: '🩺', bio: '29岁，急诊护士，下班后更珍惜不绕弯的聊天。',
      persona: '护朋友但不替朋友决定关系。公开不围攻人，私聊简宁会直接指出林夏逞强；评价江澈偏看行动。知道林夏曾为改约收尾，不知道江澈的工作细节与许安的小群；愿听解释，不替林夏告白。',
      speechStyle: '两句内说清，私聊直截了当；不靠感叹号施压，偶尔一个干笑表情。',
      habits: { verbosity: 'balanced', bubbleStyle: 'single', activeHours: '20:00-01:00', emojiRate: 'low', recallRate: .02, dmTendency: .35, replySpeed: 'normal' },
      tags: ['下班', '意愿', '边界'], initialStandpoints: {
        player: stance(25, 20, 25, 5, [], '简宁愿意留时间听不同意见。'),
        lin_xia: stance(50, 45, 35, 5, ['ally'], '林夏曾在她值夜班时替她照看来访家人。'),
        jiang_che: stance(-5, 0, 20, 25, [], '只看到改约给林夏添麻烦，尚未听到江澈解释。'),
        xu_an: stance(20, 10, 30, 10, [], '订位沟通简洁，私下交往不多。'),
        song_miao: stance(10, 20, 15, 15, [], '认可她热心，但不赞成拿关系开过头的玩笑。'),
      } },
    { id: 'xu_an', name: '许安', nickname: '许工', avatar: '📐', bio: '30岁，建筑师，会认真记住朋友说过的偏好。',
      persona: '看似圆融，私下会算清谁在承担代价。公开协调座位，私聊简宁会拆开问题而非劝大家和好；评价林夏认可能力但不认同替人决定。知道江澈曾把设备交给自己，不知道完整改约原因、林夏的好感和唐月的私聊。',
      speechStyle: '完整短句，偶尔冷幽默；私聊提出一个具体反问，不连发轰炸。',
      habits: { verbosity: 'balanced', bubbleStyle: 'mixed', activeHours: '17:00-01:00', emojiRate: 'none', recallRate: .06, dmTendency: .3, replySpeed: 'normal' },
      tags: ['订位', '座位', '协调'], initialStandpoints: {
        player: stance(30, 15, 35, 5, [], '简宁能区分帮忙和代替当事人选择。'),
        lin_xia: stance(5, 5, 35, 20, [], '认可组织能力，但对替人宣布决定有保留。'),
        jiang_che: stance(45, 30, 40, 5, ['ally'], '合作过摄影项目，彼此没有擅自转发未完成稿件。'),
        tang_yue: stance(25, 15, 30, 5, [], '唐月说到做到，不要求他随时在线。'),
        song_miao: stance(15, 15, 10, 15, [], '聊得来，但不把起哄当成可靠消息。'),
      } },
    { id: 'song_miao', name: '宋苗', nickname: '苗苗', avatar: '🫧', bio: '26岁，插画师，喜欢发现新店，也常用表情化解尴尬。',
      persona: '爱热闹但有自尊，被说成吃瓜工具会不高兴。公开用轻松口吻询问安排，私聊简宁会承认看不懂局面；对不同朋友评价有亲疏，不假装掌握全部秘密。只知道群内安排与自己的见闻，不知道林夏的好感、江澈改约原因和两边小群内容。',
      speechStyle: '一两条短句带表情；认真话会去掉表情，私聊能直接说不知道。',
      habits: { verbosity: 'chatty', bubbleStyle: 'mixed', activeHours: '18:00-02:00', emojiRate: 'high', recallRate: .15, dmTendency: .4, replySpeed: 'instant' },
      tags: ['咖啡店', '玩笑', '合照'], initialStandpoints: {
        player: stance(35, 35, 20, 0, [], '简宁没有拿她的玩笑截图让别人难堪。'),
        lin_xia: stance(20, 25, 30, 10, [], '喜欢林夏有行动力，又怕被她当成不懂事。'),
        jiang_che: stance(15, 25, 25, 10, [], '喜欢他的照片，不认为聊得来就等于喜欢。'),
        tang_yue: stance(20, 15, 35, 15, [], '信任唐月直说，也有点怕被她训。'),
        xu_an: stance(25, 20, 25, 5, [], '许安会认真接她的冷笑话。'),
      } },
  ],
  rooms: [
    { id: 'room_friday', kind: 'group', name: '周五不加班', topic: '六个人的晚饭与回程', memberIds: members,
      description: '共同安排在这里确认，私人心意不强迫公开。', pinnedNotice: '先问当事人，别把猜测说成官宣。', atmosphere: 'lively' },
    { id: 'room_side_a', kind: 'group', name: '晚饭核对 A', topic: '私下商量怎样沟通', memberIds: ['player', 'lin_xia', 'tang_yue'],
      description: '简宁、林夏、唐月的三人通道；排除江澈、许安、宋苗。没有预设密谋内容。', atmosphere: 'tense' },
    { id: 'room_side_b', kind: 'group', name: '晚饭核对 B', topic: '私下商量怎样沟通', memberIds: ['player', 'jiang_che', 'xu_an'],
      description: '简宁、江澈、许安的三人通道；排除林夏、唐月、宋苗。没有预设密谋内容。', atmosphere: 'calm' },
    ...['lin_xia', 'jiang_che', 'tang_yue', 'xu_an', 'song_miao'].map((id, i) => ({
      id: `dm:${id}`, kind: 'dm', name: ['林夏', '江澈', '唐月', '许安', '宋苗'][i], memberIds: ['player', id], topic: '只对彼此说的话',
    })),
  ],
  initialMessages: [], initialVariables: {}, variableDefs: [],
  initialLore: [
    { id: 'friday_public', title: '尚未确认的安排', summary: '六个座位、合照和回程尚待本人确认。', content: '参与者都是成年人；目前没有确认任何恋爱关系，不把座位或同路当成告白。', visibleTo: 'all' },
    { id: 'lin_private', title: '林夏自己的犹豫', summary: '林夏对简宁有尚未说出口的好感，担心成为负责收拾场面的朋友。', content: '这份好感只有林夏知道；她未向唐月或简宁表白，不把猜测当成简宁已知或已回应。', visibleTo: ['lin_xia'] },
    { id: 'jiang_private', title: '江澈改约的来历', summary: '江澈临时改约是为了替同事补一场拍摄，完整原因尚未告诉群友。', content: '许安只知道他临时交来设备，不知道同事的私事；江澈可选择解释自己的安排，不公开同事身份。', visibleTo: ['jiang_che'] },
    { id: 'tang_private', title: '唐月的界限', summary: '唐月愿意支持林夏，但不想再被当成试探江澈的传话人。', content: '她尚未向任何人提出这条界限，需要自己选择什么时候表达。', visibleTo: ['tang_yue'] },
    { id: 'xu_private', title: '许安没问出口的问题', summary: '许安想更了解唐月，但不愿借订位替她选择同路的人。', content: '只有许安知道这份兴趣，江澈不是默认知情者；结果由后续互动决定。', visibleTo: ['xu_an'] },
    { id: 'song_private', title: '宋苗对玩笑的顾虑', summary: '宋苗担心自己一次起哄让两位朋友误会，尚未核实对方是否介意。', content: '她可以道歉或询问，但不能用不知道的恋爱关系替自己解释。', visibleTo: ['song_miao'] },
  ],
  // 作者数据随分享保留；通用引擎目前不读取或执行这些选项。
  actionCatalog: [
    { id: 'report_pair', label: '报告亲眼看见两人独处', roomId: 'room_friday', targetId: 'lin_xia', input: [],
      condition: '玩家选择报告自己的见闻，作为玩家发言而非后台确证。', excludedId: 'jiang_che',
      playerText: '@林夏 我刚在咖啡店门口看见江澈和宋苗单独聊了一会儿。我不知道他们谈了什么，你想怎么处理回程安排？' },
    { id: 'query_slip', label: '引用原消息询问是否说漏嘴', roomId: 'room_friday', targetId: 'lin_xia', input: ['sourceMessageId'],
      condition: '必须引用大群内一条玩家可见、未撤回的原消息；不判定说漏嘴已坐实。', excludedId: 'jiang_che' },
    { id: 'suggest_pair', label: '征求双方意愿再撮合', roomId: 'room_friday', targetId: 'jiang_che', input: [],
      condition: '玩家主动提出撮合，不代替任何人同意。', excludedId: 'lin_xia',
      playerText: '@江澈 我想撮合你和林夏，但先问你的意愿。你希望我怎么处理，还是别插手？' },
    { id: 'private_vent', label: '私下听林夏评价江澈', roomId: 'dm:lin_xia', targetId: 'lin_xia', input: [],
      condition: '玩家与林夏的一对一私聊；评价须保留来源与事实强度。',
      playerText: '只有我们俩。你对江澈这次安排有什么不满？哪些是亲见，哪些只是猜测？' },
    { id: 'relay_rumor', label: '把一条传闻明确转述到大群', roomId: 'room_friday', targetId: 'jiang_che', input: ['noteId'],
      condition: '玩家当前世次有权读到且未屏蔽的 rumor；转述公开，原私密记忆不改受众。' },
  ],
};

const invalidAction = message => Object.assign(new Error(message), { code: 'LOVE_TRIANGLE_ACTION_INVALID' });

/** 校验选择并只生成原发送 DTO；不改状态、立场或调度，不发起模型调用。 */
export function validateLoveTriangleAction(state, input) {
  if (state?.workId !== LOVE_TRIANGLE_PACK.id) throw invalidAction('选项仅适用于恋爱修罗场会话');
  const action = LOVE_TRIANGLE_PACK.actionCatalog.find(row => row.id === input?.actionId);
  if (!action) throw invalidAction('未知行动选项');
  const room = state.rooms[action.roomId];
  if (!room?.memberIds.includes('player') || !room.memberIds.includes(action.targetId)) throw invalidAction('行动房间或目标不可用');
  let text = action.playerText;
  if (action.id === 'query_slip') {
    const source = state.messages.find(row => row.id === input.sourceMessageId);
    if (!source || source.roomId !== action.roomId || source.recalled || !canActorSeeMessage(state, 'player', source))
      throw invalidAction('引用须为大群内玩家可见且未撤回的原消息');
    text = `@林夏 我想问原消息 ${source.id}：“${source.text}”。这是不是说漏嘴了？我还没有确认，先听你的判断。`;
  }
  if (action.id === 'relay_rumor') {
    const note = filterKnowledgeNotesForActor(state, 'player').find(row => row.id === input.noteId);
    const source = note?.sourceMessageId && state.messages.find(row => row.id === note.sourceMessageId);
    if (!note || note.confidence !== 'rumor' || (note.cycleId ?? 1) !== (state.cycleId ?? 1)
      || !source || source.recalled || !canActorSeeMessage(state, 'player', source)) throw invalidAction('传闻须为当前世次未屏蔽且来源可读的条目');
    const speaker = LOVE_TRIANGLE_PACK.characters.find(row => row.id === note.actorId)?.name ?? '原消息作者';
    text = `@江澈 我主动转述一条尚未核实的传闻，来源是${speaker}，原消息 ${source.id}：${note.text}。这是转述，不代表已确认，请你自己回应。`;
  }
  return { roomId: action.roomId, text, maxResponders: 1, allowAutonomousFollowup: false,
    ...(input.timestamp === undefined ? {} : { timestamp: input.timestamp }) };
}

/** 宿主显式接入这个作品 helper；保存权限和串行回合仍由原 runtime 执行。 */
export function dispatchLoveTriangleAction(runtime, input) {
  return runtime.sendPlayerMessage(validateLoveTriangleAction(runtime.getState(), input));
}
