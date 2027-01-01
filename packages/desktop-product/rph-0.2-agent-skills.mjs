import { readScopedSkill, skillDirectory } from '../agent-skills/catalog.mjs';
import { diagnoseAndProposeRepair, extractNovelDraft, createOutlineProgress } from '../agent-skills/index.mjs';
import { hostError, fields } from './batch1-02-host-support.mjs';
import { readFile } from 'node:fs/promises';

const authoringPaths = {
  basics: new URL('../agent-skills/card-authoring/SKILL.md', import.meta.url),
  worldbook: new URL('../agent-skills/card-authoring/references/worldbook.md', import.meta.url),
  regex: new URL('../agent-skills/card-authoring/references/regex.md', import.meta.url),
  mvu: new URL('../agent-skills/card-authoring/references/mvu.md', import.meta.url),
  ui: new URL('../agent-skills/card-authoring/references/ui.md', import.meta.url),
  ejs: new URL('../agent-skills/card-authoring/references/ejs.md', import.meta.url),
  'tavern-helper': new URL('../agent-skills/card-authoring/references/tavern-helper.md', import.meta.url),
  craft: new URL('../agent-skills/card-authoring/references/craft.md', import.meta.url),
  characters: new URL('../agent-skills/card-authoring/references/characters.md', import.meta.url),
  pitfalls: new URL('../agent-skills/card-authoring/references/pitfalls.md', import.meta.url),
  audit: new URL('../agent-skills/card-authoring/references/audit.md', import.meta.url),
  grilling: new URL('../agent-skills/card-authoring/references/grilling.md', import.meta.url),
};
const authoringTopics = Object.keys(authoringPaths);
const nativeGuides = new Map([
  ['agent-tavern', { topics: ['basics', 'worldbook', 'settlement', 'dry-run'], description: 'AT：按需读取入门、世界书、结算或首包干跑分册。' }],
  ['cooperative-rp-runtime', { topics: ['basics', 'perspective', 'anchors', 'ledger', 'stage'], description: 'LW：按需读取入门、视角、开局锚点、硬账或舞台工程分册。' }],
]);
function nativeSection(runtimeId, topic = 'basics') {
  const { topics } = nativeGuides.get(runtimeId);
  if (!topics.includes(topic)) throw hostError('AGENT_SKILL_TOPIC', `请选择 ${topics.join('/')} 制卡教程`);
  const [{ name }] = skillDirectory('card', runtimeId);
  const path = topic === 'basics' ? undefined : `references/${topic}.md`;
  return { topic, content: readScopedSkill({ role: 'card', runtimeId, name, path }).content };
}
const authoringFiles = new Map();
const existingGuide = new URL('../agent-skills/card-authoring/existing-card.md', import.meta.url);
const existingSt = port => port.editCard === true && !port.isNewCard && !port.isGuidedCard;
const atEditPermissions = new Map([
  ['ask_all', '只生成待批差异，不写草稿。明确要求改稿时现在就提案，等作者在界面批准。'],
  ['tiered', '结构修改须审批，其他改动可能直接写草稿。只要方案时不提交；按回执区分已写和待批部分。'],
  ['auto_draft', '提案可能直接写草稿，部分世界书改动仍会待批。只要预览或送审时不要调用写入工具。'],
]);
const permissionGuide = new Map([
  ['ask_all', '全询问：内容提案只生成待批差异，不写草稿。作者要求改动并送审时现在就提案，等作者在界面批准。'],
  ['tiered', '分级确认：单条世界书修改需审批。设置 creator_notes 或执行已批准计划内的常规世界书批次可能直接写草稿；混合修改也可能部分落稿。'],
  ['auto_draft', '全自动：内容提案会直接写草稿。只要送审、暂不保存时不要调用写入工具。'],
]);
async function readGuide(topic, file) {
  if (!authoringFiles.has(file)) authoringFiles.set(file, readFile(file, 'utf8'));
  return { topic, content: await authoringFiles.get(file) };
}
export async function readAuthoringSkill02(topic = 'basics') {
  if (!authoringTopics.includes(topic)) throw hostError('AGENT_SKILL_TOPIC', `请选择 ${authoringTopics.join('/')} 制卡教程`);
  return readGuide(topic, authoringPaths[topic]);
}

/** Knowledge and brief tools share the existing run; neither writes a card. */
export function bindAuthoringSkills02({ scope, port, requestId }) {
  if (scope.kind !== 'workshop' || !['sillytavern', 'agent-tavern', 'cooperative-rp-runtime'].includes(scope.runtimeId)) return {};
  if (scope.runtimeId === 'sillytavern' && !port?.readSource) return {};
  const { runtimeId } = scope;
  const guide = nativeGuides.get(runtimeId);
  const tools = { read_authoring_skill: Object.assign(async input => {
    fields(input, ['topic']);
    if (guide) return nativeSection(runtimeId, input.topic);
    if (existingSt(port) && (input.topic === undefined || input.topic === 'basics')) return readGuide('basics', existingGuide);
    return readAuthoringSkill02(input.topic);
  }, { description: guide?.description ?? '按任务读取制卡分册：basics 引导，grilling 设计树前沿拷问（复杂卡/大世界/深度打磨或用户触发 /grill），craft 核心梗/期待/门面，characters 人物/多人/场景/亲密边界，worldbook 触发/注入，regex 流水线，mvu 状态，ejs 动态模板/空状态求值，tavern-helper 变量/消息/事件/斜杠 API，ui 阅读/桥接/生命周期，pitfalls 排错，audit 验收。首轮不读全套，改对应内容前按需读取。',
    parameters: { type: 'object', properties: { topic: { type: 'string', enum: [...(guide?.topics ?? authoringTopics)] } }, required: ['topic'], additionalProperties: false } }) };
  if (scope.runtimeId !== 'sillytavern') return tools;
  if (port.recordAuthoringBrief) tools.record_authoring_brief = Object.assign(input => port.recordAuthoringBrief(input, { requestId }), {
    description: '收集简报时每轮先调用本工具，再回复。先用三问辨卡型，抓核心梗、核心玩法、核心受众、核心情绪与期待感；按用户原话内容映射四栏，phase只是记录容器。只交新增或改变的栏，省略保留；同栏替换不追加。每栏只取一段连续原话，来自一条authoring.userMessages或answeredQuestions中的一个已选标签、一条已选说明或一次自填，不改写、不拼接、不引用题干或未选建议。尚未决定用undecided:true，不填假选择。playStyle也可记录聊天、日常陪伴和想得到的回应，不强制事件链、数值、关系门槛或状态栏；界面需求不等于玩法已定。仅回执 phase:review 时展示完整简报并请作者确认。缺栏先用已有原话补录，不重复问。作者在后续轮明确认可新版才可确认，不能同轮自确认。',
    parameters: { type: 'object', additionalProperties: false, properties: {
      ...Object.fromEntries(['topic', 'relationships', 'worldRules', 'playStyle'].map(key => [key, { type: 'string', minLength: 1 }])),
      variableMode: { type: 'string', enum: ['enabled', 'none'] },
      variablePreference: { type: 'string', description: '用户明确需要/不要数值的连续原话；与variableMode一起提交' },
      undecided: { type: 'boolean', const: true, description: '用户不知道/尚未选择时，仅确认收到输入，不填入任何未定选择，不推进阶段' },
    } },
  });
  if (port.confirmAuthoringBrief) tools.confirm_authoring_brief = Object.assign(input => {
    fields(input, []); return port.confirmAuthoringBrief({ requestId });
  }, { description: '仅当最新简报为 phase:review 且作者在后续轮明确认可已展示的完整新版时调用。缺栏先用 record_authoring_brief 补录，助手总结和默认值不算作者选择。只确认当前简报，不改变任何简报内容，不批准文件写入。然后提交第一块工具提案。',
    parameters: { type: 'object', properties: {}, additionalProperties: false } });
  return tools;
}

export async function loadAuthoringContext02({ scope, port, permission }) {
  if (scope.kind !== 'workshop') return [];
  if (scope.runtimeId === 'agent-tavern' && port?.runtimeId === scope.runtimeId &&
      port.editCard === true && !port.isNewCard && !port.isGuidedCard) {
    const mode = atEditPermissions.has(permission) ? permission : 'unknown';
    const instruction = atEditPermissions.get(mode) ?? '未取得当前许可，只读核对，不提交修改或试玩。';
    const { content } = nativeSection(scope.runtimeId);
    return [{ role: 'system', text: `${content.trimEnd()}\n\n本轮宿主许可（${mode}）：${instruction}` }];
  }
  if (nativeGuides.has(scope.runtimeId)) return [{ role: 'system', text: nativeSection(scope.runtimeId).content }];
  if (scope.runtimeId !== 'sillytavern' || !port?.readSource) return [];
  const source = await port.readSource();
  if (existingSt(port)) {
    const { content } = await readGuide('basics', existingGuide);
    const mode = permissionGuide.has(permission) ? permission : 'unknown';
    const instruction = permissionGuide.get(mode) ?? '未取得当前许可，只读核对，不提交修改。';
    return [{ role: 'system', text: `${content.trimEnd()}\n\n本轮宿主许可（${mode}）：${instruction}` },
      { role: 'user', text: '当前工坊：{"newCard":false}' }];
  }
  const basics = await readAuthoringSkill02();
  const phase = source.authoring?.phase;
  const generating = !port.isGuidedCard || phase === 'draft';
  const topics = generating && source.generation?.step === 3 ? ['worldbook'] : [];
  const data = source.card?.data ?? source.card ?? {};
  const templates = data.ui_templates ?? data.uiTemplates ?? [];
  if (generating && (source.generation?.fields?.includes('uiTemplates') ||
    source.generation?.step === 4 && templates.some(row => row.enabled !== false && !row.disabled))) topics.push('ui');
  if (generating && JSON.stringify([source.card, source.generation]).includes('<%')) topics.push('ejs');
  const references = await Promise.all(topics.map(readAuthoringSkill02));
  const inputInstruction = port.isGuidedCard && ['topic', 'relationships', 'worldRules', 'playStyle'].includes(phase)
    ? `本轮先调用record_authoring_brief，再组织回复。最新用户原话是${JSON.stringify(source.authoring.userMessages?.at(-1))}。先从已说内容辨卡型，再沿核心梗、核心玩法、核心受众、核心情绪与期待感追问最重要的未知项；不照固定问卷。按内容映射topic/relationships/worldRules/playStyle，只交新增或改变的栏，省略保留；同栏替换不追加，每栏只取一段连续原话。phase:${phase}只表示记录容器，不规定下一问。已经明确的先原样记录，不重复追问；尚未决定用undecided:true，不补齐缺栏。只有最新回执为 phase:review 才展示完整简报并请作者确认，不凭助手总结或默认值推断。纯日常或情感陪伴无需强机制钩子、数值或关系门槛，无额外规则可记录用户的真实选择。状态栏需求不等于玩法已定。`
    : port.isGuidedCard && phase === 'review'
      ? '作者改主意时只交新增或改变的栏，省略保留；同栏替换不追加，每栏只取一段连续原话。核对最新回执仍为 phase:review。若本轮更新了简报，先展示完整新版，不要同轮调用confirm_authoring_brief。只有作者在后续轮明确认可已展示的新版才可确认。'
      : '';
  const defaultInstruction = port.isGuidedCard ? source.authoring?.variableMode === 'none'
    ? '当前已按用户原话关闭数值（或默认未启用数值与状态栏）：简报说明不添加数值或状态栏，后续不提交uiTemplates；用户明确需要数值或状态栏时再按真实variablePreference原话记录variableMode:enabled；开场按钮仍可用first_mes静态控件。'
    : '当前默认状态栏：已完成互动轮数和当前日程；轮数从0开始，每次实际回复加1，开场不计入。这是当前端口可关闭的默认，不是卡型要求；简报另列并说明可关闭。用户明确不要时按真实variablePreference原话记录variableMode:none，不能编造偏好。没有选择的信任数值、关系门槛不新增，互动轮数不是游戏天数。'
    : '';
  const interactiveStep = port.isGuidedCard && phase === 'draft' && source.authoring.variableMode === 'enabled'
    && [3, 4].includes(source.generation?.step);
  const context = [...references.map(row => row.content),
    `当前工坊：${JSON.stringify({ newCard: port.isNewCard === true, generation: source.generation, authoring: source.authoring })}`,
    inputInstruction, defaultInstruction,
    interactiveStep ? '本步互动变量：至少一个启用模板在 variableSchema 声明 turn 为 integer，initialVariableState.turn 必须为 0，预写开场不计入互动。班次、天数等业务字段可另从 1 开始。第三步用一条启用的常驻 at_depth/depth:0/system 协议引用全部启用模板 ID 和 <ui_template_updates>；第四步在 mes_example 演示一次事件后的 <ui_template_updates> 更新。提交本步全部字段预检，按 issues 修正后同轮重新验证，只用通过的新凭据提案。' : '',
    generating ? '技术交付：第三块与最后一块先用validate_card_tech检验拟提交changes；条件世界书给正例、同核心场景负例及保留前轮命中的历史，用entryId/expectedInjected/expectedScanDepth核对matchedKeys与扫描消息。开场/scenario命中只诊断，明确负例被注入则失败；启用且有可变字段的模板还须有常驻启用的at_depth/depth0/system可消费更新协议，无变量或仅含固定字段的静态模板免该要求。按具体诊断修正，passed:true后下次提案带technicalValidationId。用户要求开场按钮时第二块也先验，按ui分册在first_mes声明fill-draft，buttonRequirements逐个列label/text/action:"fill"；只填不发，send缺项保持未完成。工具拒绝保留原错误、未保存块和revision，修正本次changes后再验证。' : '',
  ];
  return [{ role: 'system', text: basics.content },
    { role: 'user', text: context.filter(Boolean).join('\n\n') }];
}

/** Tools remain inside the existing Agent run, proposal approval and selected model lifetime. */
export function bindAgentSkills02({ scope, permission, tools, help, extract, signal, readSource, validateTech }) {
  if (scope.kind === 'general') return help ? {
    search_help: input => help.search(input), read_help: input => help.read(input),
  } : {};
  if (scope.kind !== 'workshop' || scope.runtimeId !== 'sillytavern') return {};
  const canonical = typeof readSource === 'function';
  const proposeChecked = async proposal => {
    if (!canonical || !validateTech) return tools.propose_card(proposal);
    const check = await validateTech({ changes: proposal.changes });
    if (!check.passed) throw Object.assign(hostError('AGENT_TECH_VALIDATION_REQUIRED', '技能生成的候选未通过技术校验，请先修订。'),
      { recoverableTool: true, issues: check.issues });
    return tools.propose_card({ ...proposal, technicalValidationId: check.technicalValidationId });
  };
  const proposeNovel = async draft => {
    if (draft?.format !== 'agent-draft@1') throw hostError('AGENT_SKILL_DRAFT', '建卡结果须为受控工作草稿');
    const { fields: current } = await tools.read_card();
    const extensions = structuredClone(current.extensions ?? {});
    extensions.agent_draft = structuredClone(draft);
    const used = new Set((current.worldbook?.entries ?? []).map(entry => String(entry.id)));
    let next = 0;
    const entryId = () => { while (used.has(String(next))) next++; return next++; };
    const entries = draft.worldbook.map((entry, id) => ({ id: canonical ? entryId() : id, keys: entry.keywords.length ? entry.keywords : [entry.name],
      content: entry.description, enabled: true, insertion_order: id, position: 'before_char', extensions: {} }));
    if (canonical) {
      const helper = structuredClone(current.tavernHelper ?? {});
      if (Array.isArray(helper)) {
        const index = helper.findIndex(row => Array.isArray(row) && row[0] === 'agent_draft');
        const entry = ['agent_draft', structuredClone(draft)];
        if (index < 0) helper.push(entry); else helper[index] = entry;
      } else helper.agent_draft = structuredClone(draft);
      return proposeChecked({ summary: '将长文结构整理为人物、世界书与关系工作草稿', changes: [
        { id: 'description', value: draft.characters.map(row => `${row.name}\n${row.description}`).join('\n\n') },
        { id: 'worldbook', value: { ...(current.worldbook ?? {}), entries: [...(current.worldbook?.entries ?? []), ...entries] } },
        { id: 'tavernHelper', value: helper },
      ] });
    }
    return tools.propose_card({ summary: '将长文结构整理为人物、世界书与关系工作草稿', changes: [
      { id: 'description', value: draft.characters.map(row => `${row.name}\n${row.description}`).join('\n\n') },
      { id: 'character_book', value: { ...(current.character_book ?? {}), entries: [...(current.character_book?.entries ?? []), ...entries] } },
      { id: 'extensions', value: extensions },
    ] });
  };
  return {
    async diagnose_logs(input) {
      fields(input, ['logs']); const { fields: current } = await tools.read_card();
      const source = canonical ? (await readSource()).card : undefined;
      const extensions = canonical ? (source.data ?? source).extensions ?? {} : current.extensions ?? {};
      const originalRegex = canonical ? current.regex ?? [] : extensions.regex_scripts ?? [];
      const regex = originalRegex.map((row, index) => {
        const literal = /^\/([\s\S]*)\/([dgimsuvy]*)$/.exec(row.findRegex ?? '');
        return { id: row.id ?? `regex-${index}`, pattern: literal ? literal[1] : row.findRegex,
          flags: literal?.[2] ?? '', enabled: !row.disabled };
      });
      const templates = originalRegex.map((row, index) => ({ row, index })).filter(({ row }) => /^import-ui-/.test(row.id ?? ''));
      const statusTemplates = templates.map(({ row, index }) => ({ id: row.id ?? `template-${index}`, html: row.replaceString ?? '', enabled: !row.disabled }));
      const definitions = extensions.clean_room_mapping?.mvu?.definitions ?? [];
      const variableDefinitions = Object.assign({}, ...definitions.map(value => Array.isArray(value)
        ? Object.fromEntries(value.filter(row => row.key || row.name).map(row => [row.key ?? row.name, row])) : value));
      const result = diagnoseAndProposeRepair({ logs: input.logs, permission, draft: { regex, statusTemplates,
        variableDefinitions } });
      if (!result.proposal) return result;
      const next = structuredClone(extensions);
      for (const change of result.proposal.changes) {
        if (change.id === 'regex') next.regex_scripts = (extensions.regex_scripts ?? []).map((row, i) => ({ ...row, disabled: change.value[i].enabled === false }));
        if (change.id === 'statusTemplates') {
          next.regex_scripts ??= structuredClone(originalRegex);
          templates.forEach(({ index }, i) => { next.regex_scripts[index].replaceString = change.value[i].html; next.regex_scripts[index].disabled = change.value[i].enabled === false; });
        }
      }
      const proposal = await proposeChecked({ summary: result.proposal.summary, changes: canonical
        ? [{ id: 'regex', value: next.regex_scripts }] : [{ id: 'extensions', value: next }] });
      return { ...result, proposal };
    },
    async build_from_novel(input) {
      fields(input, ['text', 'chunkOptions', 'concurrency']);
      const result = await extractNovelDraft({ ...input, extractor: extract, signal });
      return { ...result, proposal: await proposeNovel(result.draft) };
    },
    async build_from_outline(input) {
      fields(input, ['nodes']); const progress = createOutlineProgress({ nodes: input.nodes });
      const result = await extractNovelDraft({ text: input.nodes.map(row => `${row.title}\n${row.goal}`).join('\n\n'), extractor: extract, signal });
      return { ...result, outline: progress.context(), proposal: await proposeNovel(result.draft) };
    },
  };
}
