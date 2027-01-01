import { randomUUID } from 'node:crypto';
import { bm25Rank } from '../agent-tavern-runtime/hybrid-retrieval.mjs';
import { withToolTimeout } from '../dsh-harness/tool-guard.mjs';
import { fields, hostError, object } from './batch1-02-host-support.mjs';

const core = ['read_card_structure', 'read_card_blocks', 'read_card', 'read_authoring_skill',
  'record_authoring_brief', 'confirm_authoring_brief', 'create_card_draft', 'propose_card',
  'validate_card_tech', 'read_spill', 'ask_user_question'];

// This is a projection of this round's handlers, never a registry of callable capabilities.
const extensions = [
  ['助手', 'spawn_subagent', '委派', 'task'],
  ['助手', 'spawn_subagents_batch', '批量委派', 'task'],
  ['助手', 'list_subagents', '进度', 'read'],
  ['助手', 'read_subagent_result', '取结果', 'read'],
  ['助手', 'cancel_subagent', '取消', 'task'],
  ['批处理', 'run_code', '只读脚本', 'read'],
  ['计划', 'enter_plan_mode', '规划', 'plan'],
  ['计划', 'exit_plan_mode', '提交蓝图', 'plan'],
  ['计划', 'todo_write', '记待办', 'plan'],
  ['计划', 'todo_read', '查待办', 'read'],
  ['计划', 'create_goal', '定目标', 'plan'],
  ['计划', 'get_goal', '查目标', 'read'],
  ['计划', 'update_goal', '改目标', 'plan'],
  ['考据', 'web_search', '联网搜索', 'network'],
  ['考据', 'web_fetch', '读网页', 'network'],
  ['验收', 'trial_browser_open', '开试玩', 'trial'],
  ['验收', 'trial_browser_audit', '审查', 'trial'],
  ['验收', 'trial_browser_click', '点击', 'trial'],
  ['验收', 'trial_browser_type_and_send', '发送', 'trial'],
  ['验收', 'trial_browser_screenshot_inspect', '看图', 'trial'],
  ['验收', 'trial_browser_close', '关闭', 'trial'],
  ['修改', 'propose_card_text_patch', '局部改文', 'proposal'],
  ['设定', 'read_worldbook_entries', '查看世界书、查关键词和正文', 'read'],
  ['设定', 'audit_worldbook_health', '没触发、触发太多、重复设定', 'read'],
  ['设定', 'propose_worldbook_batch', '批改设定、把这一组停用、添加条目', 'proposal'],
  ['设定', 'propose_worldbook_entry', '修改单条触发词、启停', 'proposal'],
  ['表现', 'propose_template_variable', '改好感显示、状态栏、变量初值', 'proposal'],
  ['表现', 'propose_regex_entry', '正则、替换、显示格式', 'proposal'],
  ['表现', 'propose_status_bar', '单正则、状态栏、美化状态栏、修改配色', 'proposal'],
  ['版本', 'list_workshop_milestones', '查看里程碑、历史版本', 'read'],
  ['版本', 'save_workshop_milestone', '存点、保存里程碑', 'draft'],
  ['版本', 'rollback_workshop_milestone', '退回上版、撤销、回滚', 'proposal'],
  ['素材', 'read_reference_card', '查参考卡', 'read'],
  ['素材', 'search_reference_worldbook', '搜索参考卡世界书', 'read'],
  ['素材', 'list_attachments', '列出附件', 'read'],
  ['素材', 'doc_outline', '附件章节目录', 'read'],
  ['素材', 'fs_read', '阅读附件原文或章节', 'read'],
  ['素材', 'fs_grep', '搜索附件关键词', 'read'],
  ['验收', 'run_workshop_trial', '隔离试玩、检查实际命中', 'trial'],
  ['创作记忆', 'search_author_memory', '检索作者风格、红线、人物、伏笔与决策', 'read'],
  ['创作记忆', 'propose_author_memory', '提议更新创作记忆，等作者确认', 'proposal'],
  ['验收', 'audit_workshop_health', '跨资产体检、变量引用、正则、模板、常驻预算', 'read'],
  ['回查', 'read_compacted_history', '查看压缩前原文', 'read'],
];

export function canTrial({ generation, card }) {
  return generation.complete || ['name', 'description', 'first_mes'].every(key =>
    typeof card?.data?.[key] === 'string' && card.data[key].trim());
}

function applicable(name, { generation, revision, card, authoring }, { targetScope, hasReferences, hasAttachments, hasAdmittedSubagents }) {
  const section = targetScope.mode === 'section' ? targetScope.section : null;
  if (name.startsWith('trial_browser_') || name === 'run_workshop_trial') return canTrial({ generation, card });
  switch (name) {
    case 'spawn_subagent': case 'spawn_subagents_batch': return hasAttachments || hasReferences;
    case 'list_subagents': case 'read_subagent_result': case 'cancel_subagent':
      return hasAttachments || hasReferences || hasAdmittedSubagents;
    case 'propose_card_text_patch': return generation.complete || authoring?.canEditManually;
    case 'propose_worldbook_batch':
    case 'propose_worldbook_entry':
      return (!section || section === 'worldbook') && (generation.complete || generation.step === 3);
    case 'propose_template_variable': return generation.complete && (!section || ['ui', 'variable'].includes(section));
    case 'propose_status_bar':
    case 'propose_regex_entry': return generation.complete && (!section || section === 'regex');
    case 'rollback_workshop_milestone': return revision > 0 && !section;
    case 'save_workshop_milestone': return revision > 0;
    case 'read_reference_card': case 'search_reference_worldbook': return hasReferences;
    case 'list_attachments': case 'doc_outline': case 'fs_read': case 'fs_grep': return hasAttachments;
    default: return true;
  }
}

const text = { type: 'string', minLength: 1 };
const tool = (description, properties, required, execute) => Object.assign(execute, { description,
  parameters: { type: 'object', properties, required, additionalProperties: false } });
const reject = (code, message) => { throw Object.assign(hostError(code, message), { recoverableTool: true }); };
const invalid = () => reject('WORKSHOP_DISCOVERY_INPUT', '请按工具声明提供名称、查询、分组或分页参数。');
const stale = () => reject('WORKSHOP_DISCOVERY_STALE', '本轮没有此项有效发现记录；请按当前授权和版本重新检索。');

function ranked(rows, { name, query, group }) {
  const matches = rows.filter(row => (!group || row.group === group) && (!name || row.name === name));
  if (name || !query) return matches;
  const exact = matches.filter(row => row.name === query || row.aliases.split('、').includes(query));
  const documents = matches.filter(row => !exact.includes(row)).map(row => ({ id: row.name,
    text: [row.name.replaceAll('_', ' '), row.aliases, row.group, row.handler.description,
      Object.keys(row.handler.parameters.properties).join(' ')].join(' ') }));
  return exact.concat(bm25Rank(query.replaceAll('_', ' '), documents).map(hit => matches.find(row => row.name === hit.id)));
}

/** A discovery ticket is local to one run, handler, phase and draft revision. */
export function projectGuidedTools({ handlers, source, readSource, execute, ...scope }) {
  const visible = name => Object.hasOwn(handlers, name) && !handlers[name].hiddenFromModel;
  const tools = Object.fromEntries(core.filter(visible).map(name => [name, handlers[name]]));
  if (visible('propose_creator_notes_repair') && source.generation.step === 1)
    tools.propose_creator_notes_repair = handlers.propose_creator_notes_repair;
  const rowsFor = current => extensions.filter(([, name]) => visible(name) && applicable(name, current, scope))
    .map(([group, name, aliases, effect]) => ({ group, name, aliases, effect, handler: handlers[name] }));
  const groups = new Map();
  for (const { group, name, aliases } of rowsFor(source)) {
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(`${aliases}：${name}`);
  }
  if (!groups.size) return { tools };
  const directory = ['扩展工具须先 tool_search 查参数，再 tool_invoke；不可直接调用扩展名。提案仍须作者批准。',
    ...[...groups].map(([group, entries]) => `${group}｜${entries.join('；')}`)].join('\n');
  const discovered = new Map();
  tools.tool_search = tool('按准确工具名、中文用途或目录组分页查本轮可用扩展。',
    { name: text, query: text, group: text, cursor: { type: 'integer', minimum: 0 } }, [], async (input, context) => {
      try { fields(input, ['name', 'query', 'group', 'cursor']); } catch { invalid(); }
      const { cursor = 0 } = input;
      if (!Number.isSafeInteger(cursor) || cursor < 0 || ['name', 'query', 'group'].some(key =>
        Object.hasOwn(input, key) && (typeof input[key] !== 'string' || !input[key].trim()))) invalid();
      const current = await readSource(context);
      const matches = ranked(rowsFor(current), input);
      const items = matches.slice(cursor, cursor + 5).map(({ name, group, effect, handler }) => {
        const prior = discovered.get(name);
        const phase = current.authoring.phase, revision = current.revision;
        const schemaRev = prior?.phase === phase && prior.revision === revision ? prior.schemaRev : randomUUID();
        discovered.set(name, { schemaRev, phase, revision });
        return { name, group, effect, description: handler.description, parameters: handler.parameters, schemaRev };
      });
      return { items, ...(cursor + items.length < matches.length ? { next: cursor + items.length } : {}) };
    });
  tools.tool_invoke = Object.assign(tool('按本轮发现的 name、schemaRev 和原参数 args 执行，权限、校验和审批不变。',
    { name: text, schemaRev: text, args: { type: 'object' } }, ['name', 'schemaRev', 'args'], async (input, context) => {
      try { fields(input, ['name', 'schemaRev', 'args']); } catch { invalid(); }
      if (!object(input.args)) invalid();
      const { name, schemaRev, args } = input, ticket = discovered.get(name);
      if (!ticket || ticket.schemaRev !== schemaRev) stale();
      const current = await readSource(context);
      const entry = rowsFor(current).find(item => item.name === name);
      if (!entry || ticket.phase !== current.authoring.phase || ticket.revision !== current.revision) stale();
      const run = signal => execute(name, entry.handler, args, { ...context, signal });
      return entry.handler.timeoutMs === undefined ? run(context?.signal)
        : withToolTimeout(run, { signal: context?.signal, toolName: name, timeoutMs: entry.handler.timeoutMs });
    }), { spillHandled: true });
  return { tools, directory };
}
