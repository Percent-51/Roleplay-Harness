// 只有正式组包端可接手当前稿读回执。调用标记不在模型参数内，发现入口传递同一个执行上下文。
export const acceptWorkshopRead = Symbol('acceptWorkshopRead');

// Only advertise edits actually wired into this workshop turn. The source revision
// is opaque, and can look exactly like the numeric working-copy revision.
const AT_EDITS = [
  { read: 'read_at_worldbook', field: 'worldbookBatch', submit: 'propose_at_worldbook_batch' },
  { read: 'read_at_state', field: 'statePatch', submit: 'propose_at_state_patch' },
];

export function bindAtEditReceipts(tools) {
  const validate = tools.validate_card_tech;
  const edits = AT_EDITS.filter(({ read, field, submit }) =>
    tools[read] && tools[submit] && validate?.parameters.properties[field]);
  if (!edits.length) return;
  for (const { read, field } of edits) {
    const readCurrent = tools[read];
    tools[read] = Object.assign(async (input, context) => {
      const result = await readCurrent(input, context);
      const batchBasis = { expectedRevision: result.revision };
      if (result.sourceRevision !== undefined) batchBasis.expectedSourceRevision = result.sourceRevision;
      return { batchBasis, ...result };
    }, readCurrent);
    tools[read].description += '预检时将 batchBasis 各字段原样放入 ' + field + '。';
  }
  validate.description += '局改按对应读取回执的 batchBasis 逐项填入，草稿修订是整数，底本修订如有须原样保留字符串，不传 batchBasis 键。';
  return edits;
}

// 无下一包信息的消费者（含脚本内读取、未知窗口）保留原内联与会话续读协议。
const CARD_READS = new Set(['read_card', 'read_card_structure', 'read_card_blocks', 'read_worldbook_entries']);
const INLINE = new Set([
  'read_spill', 'read_compacted_history', 'read_authoring_skill',
  'validate_card_tech', 'create_card_draft', 'propose_card', 'propose_card_fields', 'propose_worldbook_batch', 'propose_card_blocks',
  'record_authoring_brief', 'confirm_authoring_brief', 'save_workshop_milestone', 'list_workshop_milestones', 'rollback_workshop_milestone',
  'get_goal', 'create_goal', 'update_goal', 'todo_write', 'todo_read', 'list_subagents',
  'audit_worldbook_health', 'run_workshop_trial', 'ask_user_question', 'enter_plan_mode', 'exit_plan_mode',
  'team_task_create', 'team_task_list', 'team_task_get', 'team_task_update',
  'job_list', 'job_kill', 'present_deliverables', 'run_code',
]);

export function guardAgentToolResult(spill, toolName, value) {
  // Small structured reads are consumed directly by the workshop. Large cards
  // also carry scripts and templates, even after worldbook summarization.
  if (CARD_READS.has(toolName) && Buffer.byteLength(JSON.stringify(value) ?? 'null') <= 64 * 1024) return value;
  return INLINE.has(toolName) ? value : spill.guard(value, { toolName });
}
