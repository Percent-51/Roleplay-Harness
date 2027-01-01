import { exportSocialPackJson, importSocialPackJson } from './pack-io.mjs';

const fail = message => Object.assign(new Error(message), { code: 'SOCIAL_CHAT_WORKSHOP_INPUT' });
const voices = [
  { name: '乔麦', nickname: '麦麦', role: '爱组织活动的联络人', persona: '热情但肯等人说完，遇到隐私会主动换话题。',
    speechStyle: '两三条短句接话，先喊人再补细节。', verbosity: 'chatty', bubbleStyle: 'burst', activeHours: '08:00-24:00', recallRate: .15, dmTendency: .3 },
  { name: '闻砚', nickname: '慢点确认', role: '习惯核对来源的记录者', persona: '惜字如金，关心朋友，但不把传闻当事实。',
    speechStyle: '一条消息一个核对问题，判断附来源。', verbosity: 'terse', bubbleStyle: 'single', activeHours: '09:00-23:00', recallRate: .05, dmTendency: .25 },
  { name: '陶宁', nickname: '晚点上线', role: '忙于夜班的旧友', persona: '常潜水，独立处理自己的事；被点名时会把知道的说清楚。',
    speechStyle: '简短回应，偶尔一条冷幽默。', verbosity: 'lurker', bubbleStyle: 'mixed', activeHours: '20:00-04:00', recallRate: .1, dmTendency: .4 },
  { name: '叶桥', nickname: '留个位置', role: '愿意调停分歧的同行者', persona: '温和有主见，不替别人表态，擅长把情绪和事实分开。',
    speechStyle: '先接住情绪，再给一个具体建议。', verbosity: 'balanced', bubbleStyle: 'single', activeHours: '10:00-24:00', recallRate: .08, dmTendency: .35 },
  { name: '夏弥', nickname: '明天再聊', role: '爱提新点子的伙伴', persona: '好奇、行动快，有自己的计划；不知道就坦率承认。',
    speechStyle: '短句抛问题，用轻松比喻但不抢他人台词。', verbosity: 'chatty', bubbleStyle: 'mixed', activeHours: '07:00-22:00', recallRate: .2, dmTendency: .15 },
];
const issue = idea => /电台|听友|广播/u.test(idea) ? '一段未署名的录音'
  : /职场|公司|同事|工作/u.test(idea) ? '一份来源不明的协作记录'
  : /学校|学院|校园|同学/u.test(idea) ? '一张没有署名的旧照片'
  : '一条没有署名的旧消息';

function checked(pack) {
  const result = importSocialPackJson(exportSocialPackJson(pack));
  if (result.characters.length < 3 || result.characters.length > 5) throw fail('工坊草稿须有3–5位群友');
  const player = result.player.id, members = [player, ...result.characters.map(actor => actor.id)];
  if (!result.rooms.some(room => room.kind === 'group' && members.every(id => room.memberIds.includes(id))))
    throw fail('工坊草稿须有包含玩家与全体群友的大群');
  if (!result.rooms.some(room => room.kind === 'group' && room.memberIds.includes(player)
    && room.memberIds.length >= 3 && room.memberIds.length < members.length))
    throw fail('工坊草稿须有包含玩家、且不包含全体群友的秘密小群');
  return result;
}
export function validateWorkshopDraft(raw) {
  try { return { ok: true, pack: checked(raw?.pack ?? raw), errors: [] }; }
  catch (error) { return { ok: false, pack: null, errors: [{ code: error.code, message: error.message }] }; }
}

/** 确定性草稿保留一句想法作为作品事实；零模型也有完整开场与信息差。 */
export function createWorkshopDraft({ idea, characterCount = 4, id = 'social-workshop-draft', title, now = '2026-11-27T22:00:00+08:00' } = {}) {
  if (typeof idea !== 'string' || !idea.trim()) throw fail('请给一句群聊想法');
  if (!Number.isSafeInteger(characterCount) || characterCount < 3 || characterCount > 5) throw fail('群友人数须为3–5');
  const characters = voices.slice(0, characterCount).map((voice, i) => ({ id: `friend_${i + 1}`, name: voice.name, nickname: voice.nickname,
    bio: `${voice.role}，参与“${idea.trim()}”中的共同生活。`, persona: voice.persona, speechStyle: voice.speechStyle,
    habits: { verbosity: voice.verbosity, bubbleStyle: voice.bubbleStyle, activeHours: voice.activeHours, emojiRate: i === 0 ? 'medium' : 'low',
      recallRate: voice.recallRate, dmTendency: voice.dmTendency, replySpeed: i === 0 ? 'instant' : i === 2 ? 'delayed' : 'normal' },
    tags: [voice.role], initialRelationships: { player: { affinity: 10 + i * 3, trust: 20 - i * 2, note: i === 2 ? '旧友，但不全天在线' : '正在慢慢熟悉彼此' },
      [`friend_${(i + 1) % characterCount + 1}`]: { affinity: i % 2 ? 5 : 20, trust: 10 + i, note: i % 2 ? '做事节奏不太一样' : '常一起核对消息' } } }));
  const members = ['player', ...characters.map(row => row.id)], secretMembers = ['player', 'friend_1', 'friend_3'];
  const clue = issue(idea);
  const pack = checked({ schemaVersion: 'social-chat-pack/v1', id, title: title ?? `一起聊：${idea.trim().slice(0, 24)}`,
    tagline: '同一件事，在不同房间里有不同的声音。', language: 'zh-CN', genre: '社交群聊 / 作者草稿',
    worldSummary: idea.trim(), openingHook: `${clue}突然被翻出来，署名和时间对不上；你刚入群，大家想先找到真实来源。`,
    groupRules: ['小群、私聊与指定好友动态只归实际参与者知情。', '未核实内容明确说是猜测，核对前不逼任何人承认。', '成员有自己的作息，可以已读不回；玩家可以随时暂停。'],
    player: { id: 'player', name: '你', persona: '愿意听完不同说法再决定的人。', roleInWorld: '群聊的参与者与联系者。' }, characters,
    rooms: [{ id: 'room_main', kind: 'group', name: '共同话题群', topic: idea.trim(), memberIds: members,
      description: '公开协调日常，只说可以被所有成员知道的事。' },
    { id: 'room_secret', kind: 'group', name: '先别转发', topic: '核对原出处', memberIds: secretMembers,
      description: '玩家、乔麦和陶宁的小群，其他群友不在这里。' },
    { id: 'room_feed', kind: 'feed', name: '群友近况', memberIds: members, allowMoments: true }],
    initialMessages: [{ id: 'draft_open_1', roomId: 'room_main', senderId: 'friend_1', text: `你们看到${clue}了吗？先别猜谁留下的。`, timestamp: now },
      { id: 'draft_open_2', roomId: 'room_main', senderId: 'friend_2', text: '先保原文。发出时间和来源能核对吗？', timestamp: now },
      { id: 'draft_secret_1', roomId: 'room_secret', senderId: 'friend_3', text: '我有个不完整的备份，只给我们三人核对，还没确认。', timestamp: now }],
    initialVariables: { verifiedClues: 0 }, variableDefs: [{ key: 'verifiedClues', label: '已核对线索', kind: 'number', min: 0, max: 10, visibleToPlayer: true }],
    initialLore: [{ id: 'public_rules', title: '共同约定', content: '群聊以日常关系和核对消息来源推进，不要求所有人同一时间回复。', visibleTo: 'all' },
      { id: 'secret_backup', title: '未完成的备份', content: `陶宁保存了${clue}的一部分，但缺少原始时间；只有小群知道备份存在。`, visibleTo: secretMembers }],
    authorMetadata: { originalIdea: idea.trim(), generatedBy: 'deterministic-workshop', revision: 1 },
  });
  return { pack, validation: { ok: true, errors: [] }, revision: 1, method: 'deterministic' };
}

export function reviseWorkshopDraft(draft, { patch = {}, instruction = '' } = {}) {
  const source = draft.pack ?? draft;
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw fail('修订patch须为对象');
  if (typeof instruction !== 'string') throw fail('修订想法须为文字');
  const revised = { ...structuredClone(source), ...structuredClone(patch) };
  const revision = (draft.revision ?? source.authorMetadata?.revision ?? 1) + 1;
  revised.authorMetadata = { ...revised.authorMetadata, revision, ...(instruction.trim() ? { revisionBrief: instruction.trim() } : {}) };
  if (instruction.trim()) revised.groupRules = [...revised.groupRules, `作者修订要求：${instruction.trim()}`];
  return { pack: checked(revised), validation: { ok: true, errors: [] }, revision, method: 'deterministic-revision' };
}

export async function generateWorkshopDraft({ modelClient, ...options } = {}) {
  if (!modelClient) return createWorkshopDraft(options);
  const base = createWorkshopDraft(options);
  const response = await modelClient.complete({ messages: [
    { role: 'system', content: '你是社交群聊作品工坊。返回完整social-chat-pack/v1 JSON，保持玩家想法、成员引用与私密小群边界；不要增加平台署名。' },
    { role: 'user', content: JSON.stringify({ idea: options.idea, draft: base.pack }) },
  ], temperature: .7, maxTokens: 4096 });
  const raw = String(response.text).trim().replace(/^```(?:json)?\s*/iu, '').replace(/```\s*$/u, '');
  const pack = checked(importSocialPackJson(raw));
  return { pack, validation: { ok: true, errors: [] }, revision: 1, method: 'model', usage: response.usage ?? null };
}
