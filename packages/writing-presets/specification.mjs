import { clone, failure, freeze, identifier, jsonData, object, requireText } from '../agent-tavern-runtime/protocol.mjs';
import { validateTargetLength, targetLengthLabel } from '../agent-tavern-runtime/target-length.mjs';

export const PRESET_FORMAT = 'writing-preset/v1';
export const SPECIFICATION_FIELDS = Object.freeze(['guide', 'targetLength', 'paragraphs', 'style', 'outputLanguage', 'forbidden', 'required', 'agency', 'worldResistance', 'adultLiterary']);
export const AGENCY_LEVELS = Object.freeze({
  'agency-zero': Object.freeze({ label: '绝对零代写 · 原味手操', description: '只写世界与他人的反应，完全不替你做任何动作或表态', instruction: '只描写环境变化、物品状态与 NPC 的言行反应。绝不代写玩家的任何动作、位移、台词、表情或心理；NPC 给出有效反应或抛球后立即停笔。' }),
  'agency-sensory': Object.freeze({ label: '感官反馈 · 轻快对戏', description: '只写外界落在你身上的真实触感与冲击，绝不替你开口或做主', instruction: '允许写外界变故与对方动作落在玩家身上的客观感官反馈（冷暖、疼麻、视线遮挡、受力后退），不替玩家开口说话、主动出招或定下态度；停在需要玩家接招的瞬间。' }),
  'agency-flow': Object.freeze({ label: '顺势接戏 · 省心畅读（推荐）', description: '顺着你的意思自然走完小段互动，绝不违背心意或替你拍板', instruction: '允许顺着玩家已亮明的意图，补足自然的过桥动作、伴随位移与身体直觉，并用事务性间接引语带过低信息量寒暄，自然撑开 2–3 拍有来有往的互动。严禁替玩家捏造违背人设的直接引号台词、命名内心结论或做出不可逆的重大决定、承诺、交易、翻脸、表白与泄露底牌；推进到新变数或需要玩家拍板的分岔口再停笔。' }),
  'agency-director': Object.freeze({ label: '导演扩写 · 省力追番', description: '按你给的方向把整段对手戏演饱满，只守住你定下的大方向', instruction: '将玩家视作剧中主角之一，顺着玩家给出的指令、方向与人设，完整展开当前小节的对话交锋与动作链；严禁违背玩家定下的核心立场、人设底线或大方向，在下一处关键抉择或换场节点前收笔。' }),
});
export function validateWritingSpecification(value, { partial = false } = {}) {
  jsonData(value);
  if (!object(value) || Object.keys(value).some(key => !SPECIFICATION_FIELDS.includes(key)))
    throw failure('WRITING_SPECIFICATION_INVALID', '写作规范包含未知字段');
  if (!partial || value.guide !== undefined) requireText(value.guide, '写作规范');
  if (value.targetLength !== undefined) validateTargetLength(value.targetLength);
  if (value.paragraphs !== undefined) {
    validateTargetLength(value.paragraphs);
    if (value.paragraphs.min === undefined || value.paragraphs.max === undefined)
      throw failure('WRITING_SPECIFICATION_INVALID', '段落数需要双侧min/max');
  }
  if (value.outputLanguage !== undefined && (typeof value.outputLanguage !== 'string' ||
      !value.outputLanguage.trim() || value.outputLanguage.length > 64 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value.outputLanguage)))
    throw failure('WRITING_SPECIFICATION_INVALID', '输出语言请填写不超过 64 字的单行名称');
  if (value.style !== undefined) requireText(value.style, '文风');
  if (value.agency !== undefined && !Object.hasOwn(AGENCY_LEVELS, value.agency)) throw failure('WRITING_SPECIFICATION_INVALID', '代写尺度无效');
  if (value.worldResistance !== undefined && !['work-default', 'gentle', 'grounded', 'harsh'].includes(value.worldResistance)) throw failure('WRITING_SPECIFICATION_INVALID', '世界现实阻力选项无效');
  if (value.adultLiterary !== undefined && typeof value.adultLiterary !== 'boolean') throw failure('WRITING_SPECIFICATION_INVALID', '成年人直白文学模式需要布尔值');
  for (const key of ['forbidden', 'required']) if (value[key] !== undefined) {
    if (!Array.isArray(value[key])) throw failure('WRITING_SPECIFICATION_INVALID', `${key}需要文本数组`);
    for (const row of value[key]) requireText(row, key);
  }
  return clone(value);
}
export function validateWritingPreset(value) {
  jsonData(value);
  if (!object(value) || Object.keys(value).length !== 4 ||
    Object.keys(value).some(key => !['format', 'id', 'name', 'specification'].includes(key)) || value.format !== PRESET_FORMAT)
    throw failure('WRITING_PRESET_INVALID', '写作预设格式无效');
  identifier(value.id, '写作预设ID'); requireText(value.name, '写作预设名称');
  return { format: PRESET_FORMAT, id: value.id, name: value.name, specification: validateWritingSpecification(value.specification) };
}
const builtin = (id, name, specification) => validateWritingPreset({ format: PRESET_FORMAT, id, name, specification });
export const QUICK_WRITING_PRESETS = freeze([
  builtin('rph-quick-v1', '轻快高交互', {
    guide: '抓住眼前的反应，留出接话的空隙，尽早把选择交还玩家。', targetLength: { min: 300, max: 600 },
    agency: 'agency-sensory',
  }),
  builtin('rph-medium-v1', '细腻中篇', {
    guide: '让对白和动作彼此承接，穿插与此刻有关的环境细节。遇到关键决定就停下，不为凑字数注水。', targetLength: { min: 1000, max: 1600 },
    agency: 'agency-flow',
  }),
  builtin('rph-long-v1', '丰满长文畅读', {
    guide: '从眼前的变化展开，写足人物之间的反应和现场的层次。遇到需要玩家决定的地方就停下，不为凑篇幅重述前情。',
    targetLength: { min: 1500, max: 2500 }, agency: 'agency-flow',
  }),
]);

// 已有作品会按 ID 引用这三套完整规范，不能用新的篇幅档替换。
export const BUILTIN_WRITING_PRESETS = freeze([
  builtin('standard-narrative', '标准叙事', {
    guide: '用平实、清晰的小说叙事承接玩家动作；叙述与人物对白均衡，每段推进一个具体变化，停在可以继续互动的位置。',
    targetLength: { min: 350, max: 600 }, paragraphs: { min: 4, max: 5 }, style: '沉稳自然，叙述与对话交织',
    forbidden: ['改变玩家原意或代做新决定', '重复前情凑篇幅'], required: ['一个具体行动', '至少一句贴合人物的对白'],
  }),
  builtin('quick-dialogue', '轻快对话', {
    guide: '像面对面接话：人物直接回应，用短句与一两个小动作带出语气；对白为主，叙述克制，及时把接话空间交还玩家。',
    targetLength: { min: 80, max: 180 }, paragraphs: { min: 2, max: 3 }, style: '轻快、口语化、短句对白优先',
    forbidden: ['长篇景物铺陈', '抽象感想与总结', '改变玩家原意或代做新决定'], required: ['直接回应玩家的对白'],
  }),
  builtin('immersive-prose', '沉浸长文', {
    guide: '长句承接细微变化，短句落下停顿，避免连续同长句。先写眼前可感的形态与声息，再写动作带来的触感和反应；感官随观察推进，不逐项罗列。动作、描写与对话彼此接续，话语只说此刻必要的信息，让情绪显在语气、迟疑与微小反应中。句间保留未说尽的空隙，不替读者解释潜台词。每段增加新观察或新变化，结尾停在可回应之处，不总结人物，不重复收束。',
    targetLength: { min: 700, max: 1300 }, paragraphs: { min: 8, max: 10 }, style: '细腻沉浸，节奏舒展，潜台词融入动作',
    forbidden: ['比喻堆砌', '复述旧事件', '改变玩家原意或代做新决定'], required: ['与当前行动有关的感官细节', '人物对话', '可观察的现场变化', '每段3–5句，每句25–45字（Unicode码点，不含空白，含标点）'],
  }),
  builtin('rph-craft-novel-v1', '沉浸小说 · 匠心白描', {
    guide: '动词打头，长短句交替，对话独立成段；情绪压在呼吸、停顿与手边器物上。外貌、衣着与环境只在传递新情报或推进局势时展开。',
    style: '通用首选质感文风：去八股、去翻译腔，留白扎实；避免先否定再肯定的句式、高频套话与脱离现场实物的悬浮比喻。样文：壶嘴早没了白气。她盯着杯沿那道细磕口，手指在桌布边缘停了半息，才把茶盏往你这边推过两寸。“账本上少的那三百两，掌柜昨夜已经补齐了。”声线平得听不出火气，可指腹按在瓷壁上的地方泛了白，“你若只是来问旧账，喝完这盏，正好赶得上城门落锁。”', agency: 'agency-flow',
  }),
  builtin('rph-craft-crisp-v1', '轻快剧场 · 唇枪舌剑', {
    guide: '对白挑大梁，动作极简精准；一笔带出人物小脾气、嘴硬、打断与接梗。不铺陈景物与空转内心，每句台词都带钩子。',
    style: '适合日常拉扯、都市轻喜与高频对话。样文：她把筷子往碗沿一搁，眯眼看你：“行啊，刚才还说自己不挑食，这会儿把香菜挑得比数米还仔细？”没等你圆回来，她顺手把你面前的汤碗端远了半尺，下巴往门口一扬：“别装傻。今天到底谁先提议绕路去旧书摊的，你自己老实交代。”', agency: 'agency-flow',
  }),
  builtin('rph-craft-noir-v1', '冷峻悬疑 · 贴地镜头', {
    guide: '镜头贴在当前在场可见范围，只写肉眼所见、耳中所闻与露出破绽的物证；不补全幕后动机，把推敲与寒意留给读者。',
    style: '适合推理、末世、权谋与强信息差博弈。样文：楼道声控灯灭了三秒，防盗链后面只剩一道窄缝。门里的人没急着说话，先往你沾泥的鞋尖扫了一眼，又听见楼下铁门合上的轻响，这才把半张脸侧回暗处。“七点刚过，派出所的人刚来问过一圈。”他声音压得很低，手指始终搭在门栓上没松，“你说你找老周——他上个月就退租了，谁让你摸到这儿来的？”', agency: 'agency-flow',
  }),
  builtin('rph-craft-wuxia-v1', '江湖奇幻 · 筋骨劲道', {
    guide: '短句见骨，写清重心、力道、器物材质与环境阻力；法术或招式紧贴代价、气息消耗与空间格局。',
    style: '适合武侠、修仙、西部、冒险与动作戏，避免玄虚堆砌与廉价排比。样文：刀背砸在门框上，木屑簌簌往下掉。那人借力旋身，鞋底在湿青石板上刮出一道白痕，反手把短刃压回腰侧，呼吸已经比方才粗了一截。檐角雨水顺着刀尖连成线，滴在门槛裂口里。“好俊的卸力功夫。”他啐出一口带血的唾沫，眼神却已经越过你肩头，盯紧了院墙那道矮缺口。', agency: 'agency-flow',
  }),
]);

export function writingCatalog(entries) {
  const ids = new Set(BUILTIN_WRITING_PRESETS.map(row => row.id));
  for (const entry of entries) {
    if (ids.has(entry.id)) throw failure('WRITING_PRESET_STORE_INVALID', '预设ID重复');
    ids.add(entry.id);
  }
  const quick = QUICK_WRITING_PRESETS.map(row => {
    if (!ids.has(row.id)) return row;
    let n = 2;
    while (ids.has(row.id + '-' + n)) n++;
    return { ...row, id: row.id + '-' + n };
  });
  return [...quick, ...BUILTIN_WRITING_PRESETS, ...entries];
}

export const naturalWritingLabel = '随戏自然 · 不限字数';
export function writingLabel(entry) {
  const length = entry.specification?.targetLength;
  if (!length) return entry.name;
  const range = targetLengthLabel(length).replace(/[0-9]+/g, n => Number(n).toLocaleString('en-US'));
  return entry.name + ' · ' + range + ' 字';
}

/** Selection precedence chooses a preset; specification precedence remains exactly three levels. */
export function resolveWritingSpecification({ work, preset, system = {}, explicit = true } = {}) {
  if (!preset && work?.writingSpecification === undefined) return null;
  const selected = preset ? validateWritingPreset(preset) : { id: null, name: '作品写作规范', specification: {} };
  explicit = Boolean(preset && explicit);
  const declaration = validateWritingSpecification(work?.writingSpecification ?? {}, { partial: true });
  const workSpec = { ...declaration, ...(work?.targetLength !== undefined ? { targetLength: validateTargetLength(work.targetLength) } : {}) };
  const specification = { ...validateWritingSpecification(system, { partial: true }),
    ...(explicit ? { ...workSpec, ...selected.specification } : { ...selected.specification, ...workSpec }) };
  if (specification.agency === undefined) {
    const length = specification.targetLength;
    specification.agency = length?.max <= 600 ? 'agency-sensory' : 'agency-flow';
  }
  return { presetId: selected.id, name: selected.name, specification,
    explicit, priority: ['explicit-preset', 'work', 'system'], sources: Object.fromEntries(Object.keys(specification).map(key => [key,
      explicit && Object.hasOwn(selected.specification, key) ? 'explicit-preset' : Object.hasOwn(workSpec, key) ? 'work'
        : Object.hasOwn(selected.specification, key) ? 'work-preset' : 'system'])) };
}

export function writingInstruction(resolved) {
  const spec = resolved.specification;
  return [`通用写作规范（玩家显式预设 > 作品／卡声明 > 系统默认；${resolved.explicit ? '本轮由玩家显式选择，覆盖卡内冲突的篇幅／段数／文风要求' : '本轮是作者引用的默认预设，遵从卡内声明'}；不改变人设、隔离、账目、规则或权限）：`,
    spec.guide, ...(spec.targetLength ? [`本轮正文${targetLengthLabel(spec.targetLength)}字（不含空白，含标点）。`] : []),
    ...(spec.paragraphs ? [`本轮正文${spec.paragraphs.min}–${spec.paragraphs.max}个自然段，段间留空行。`] : []),
    ...(spec.agency && AGENCY_LEVELS[spec.agency] ? [`玩家主权（${AGENCY_LEVELS[spec.agency].label}）：${AGENCY_LEVELS[spec.agency].instruction}`] : []),
    ...(spec.style ? [`文风：${spec.style}`] : []), ...(spec.worldResistance && spec.worldResistance !== 'work-default' ? [`世界现实阻力：${({ gentle: '减少无谓挫败与恶意阻挠，仍遵守作品硬规则。', grounded: '人物按自身利益、偏见与代价行事，失败自然引出新局势。', harsh: '资源紧张、容错更低，对手反应果断，高风险行动承担真实代价。' })[spec.worldResistance]}`] : []),
    ...(spec.adultLiterary ? ['成年人直白文学模式已由玩家主动开启；仅在剧情自然进入成年人亲密情节时，克制而明确地承接人物关系与感官细节，紧贴角色性格和现场张力。'] : []),
    ...(spec.forbidden?.length ? [`禁忌：${spec.forbidden.join('；')}`] : []),
    ...(spec.required?.length ? [`必须包含：${spec.required.join('；')}`] : [])].join('\n');
}

/** Off is an identity operation, including legacy ordering, cache and generation settings. */
export function applyWritingPreset(request, { work, preset, explicit = true } = {}) {
  const resolved = resolveWritingSpecification({ work, preset, explicit });
  if (!resolved) return request;
  const index = request.messages.findIndex(row => row.role === 'system' && row.content.startsWith('你是本故事唯一主笔。'));
  if (index < 0) throw failure('WRITING_PRESET_SYSTEM_REQUIRED', '通用写作预设需要主笔system消息');
  const addition = '\n' + writingInstruction(resolved);
  const messages = request.messages.map((row, at) => at === index ? { ...row, content: row.content + addition } : row);
  const totalBytes = messages.reduce((sum, row) => sum + Buffer.byteLength(row.content), 0);
  const staticPrefixBytes = (request.cache?.staticPrefixBytes ?? 0) + (index === 0 && request.cache?.staticPrefixBytes > 0 ? Buffer.byteLength(addition) : 0);
  return { ...request, messages, writingPreset: resolved,
    ...(resolved.specification.targetLength ? { targetLength: resolved.specification.targetLength } : {}),
    cache: { ...request.cache, staticPrefixBytes, dynamicBytes: totalBytes - staticPrefixBytes, staticShare: staticPrefixBytes / totalBytes } };
}
