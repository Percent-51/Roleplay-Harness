import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAttachmentStore } from './attachment-store.mjs';
import { createSpillStore } from './spill-store.mjs';
import { createFsTools } from './fs-tools.mjs';
import { createGoalStore } from './goal-store.mjs';
import { createTodoStore } from './todo-store.mjs';
import { createSessionCompactor, estimateMessageTokens as compactPrice } from './session-compactor.mjs';
import { createSubagentRunner } from './subagent-runner.mjs';
import { createNovelTextExtractor } from './novel-extractors.mjs';
import { createInteractionStore } from './interaction-store.mjs';
import { createPlanStore } from './plan-store.mjs';
import { createTokenMeter, estimateMessagesTokens } from './token-meter.mjs';
import { createAuthorMemory, memoryPrefix } from './author-memory.mjs';
import { createSkillRegistry } from './skill-registry.mjs';
import { createDeliverablesTool } from './deliverables-and-patch.mjs';
import { createPtcRunner } from './ptc-runner.mjs';
import { createTeamBoard } from './team-board.mjs';
import { createSessionQueryStore } from './session-query-store.mjs';
import { createBackgroundJobManager } from './background-jobs.mjs';

const PTC_READONLY_TOOLS = Object.freeze([
  'list_attachments', 'doc_outline', 'fs_read', 'fs_grep', 'read_spill',
  'read_reference_card', 'search_reference_worldbook',
  'read_card', 'read_card_index', 'read_worldbook_entries', 'audit_worldbook_health',
  'read_card_structure', 'read_card_blocks', 'read_card_field', 'read_authoring_skill',
  'audit_workshop_health', 'audit_work', 'search_author_memory', 'read_compacted_history',
  'todo_read', 'get_goal', 'team_task_list', 'team_task_get',
  'session_search', 'session_event_search', 'session_event_read',
]);

/** One host-owned scope persists across this conversation's rounds. */
export async function createAgentHarness({ root, thresholdBytes, extractText = createNovelTextExtractor(), compaction,
  onQuestion, onPlanApproval, skillDirectories = [], builtInSkills = [], contextWindow = 128000,
  sessionQueryRoot, onJobSettled, resolveDeliverableFile, enablePtc = true, ptcOptions, authorMemory, readWorkshopSource } = {}) {
  const directory = root ?? await mkdtemp(join(tmpdir(), 'dsh-harness-'));
  const attachments = createAttachmentStore({ root: join(directory, 'attachments'), extractText });
  const spill = createSpillStore({ root: join(directory, 'spill'), thresholdBytes });
  const goal = createGoalStore({ root: directory }), todo = createTodoStore({ root: directory });
  const compactor = createSessionCompactor({ root: join(directory, 'compaction'), contextWindow, ...compaction });
  const interactions = createInteractionStore({ root: directory, onQuestion });
  const plan = createPlanStore({ root: directory, onApprovalRequest: onPlanApproval });
  const tokenMeter = createTokenMeter({ contextWindow });
  const memory = authorMemory && createAuthorMemory(authorMemory);
  const audit = readWorkshopSource && (await import('./workshop-health.mjs')).workshopHealthTool(readWorkshopSource);
  const skills = (skillDirectories.length || builtInSkills.length)
    ? await createSkillRegistry({ directories: skillDirectories, builtInSkills }) : null;
  const deliverables = createDeliverablesTool({ root: directory, resolveFile: resolveDeliverableFile });
  const team = createTeamBoard({ root: directory });
  const sessionQuery = createSessionQueryStore({ root: sessionQueryRoot ?? join(directory, 'session-query') });
  const jobs = createBackgroundJobManager({ root: join(directory, 'jobs'), onJobSettled });
  const readHistory = Object.assign(async ({ historyRef, messageIndex } = {}) => {
    const history = await compactor.read(historyRef);
    if (messageIndex === undefined) return spill.guard(history, { toolName: 'read_compacted_history' });
    if (!Number.isSafeInteger(messageIndex) || messageIndex < 0 || !Array.isArray(history.messages) || messageIndex >= history.messages.length)
      throw Object.assign(new Error('messageIndex 必须对应原文索引中的消息'), { code: 'COMPACTION_MESSAGE_INVALID', recoverableTool: true });
    return spill.guard({ historyRef, messageIndex, message: history.messages[messageIndex] }, { toolName: 'read_compacted_history' });
  }, { description: '按压缩摘要或旧工具回执中的 historyRef 读取原文；messageIndex 为原消息 0 起始索引。大结果用 read_spill 续读。',
    parameters: { type: 'object', additionalProperties: false, required: ['historyRef'], properties: {
      historyRef: { type: 'string' }, messageIndex: { type: 'integer', minimum: 0 } } } });
  const setContextWindow = nextWindow => {
    tokenMeter.setContextWindow(nextWindow);
    compactor.setContextWindow(nextWindow);
    return nextWindow;
  };
  const harness = { root: directory, attachments, spill, goal, todo, compactor,
    interactions, plan, tokenMeter, setContextWindow, skills, deliverables, team, sessionQuery, jobs,
    enablePtc, ptcOptions, authorMemory: memory,
    async close() {
      await Promise.allSettled([harness.subagents?.close?.(), jobs.close()]);
    },
    tools: Object.freeze({
      ...createFsTools({ attachments, spill }),
      ...goal.tools,
      ...todo.tools,
      ...interactions.tools,
      ...plan.tools,
      ...(skills ? skills.tools : {}),
      ...deliverables.tools,
      ...team.tools,
      ...sessionQuery.tools,
      ...jobs.tools,
      ...memory?.tools,
      ...(audit && { audit_workshop_health: audit }),
      read_compacted_history: readHistory,
    }) };
  return harness;
}

/** Bind PTC `run_code` strictly onto the current turn's read-only tools. */
export function bindHarnessPtc(harness, { tools } = {}) {
  if (!harness || harness.enablePtc === false) return {};
  const readonlyTools = {};
  for (const name of PTC_READONLY_TOOLS) {
    if (tools && Object.hasOwn(tools, name) && !tools[name].hiddenFromModel) readonlyTools[name] = tools[name];
  }
  if (!Object.keys(readonlyTools).length) return {};
  harness.ptc = createPtcRunner({ tools: readonlyTools, allowedToolNames: Object.keys(readonlyTools), ...harness.ptcOptions });
  return harness.ptc.tools;
}

/** Bind a new round's authorized materials without changing already admitted children. */
export function bindHarnessSubagents(harness, { runAgent, tools, parentMessages, onUnresolvedSingle }) {
  const guardResult = (value, { toolName }) => toolName === 'read_spill' ? value : harness.spill.guard(value, { toolName });
  harness.subagents ??= createSubagentRunner({ root: harness.root, maxRetries: 0 });
  harness.subagents.bind({ runAgent, tools, parentMessages, guardResult, onUnresolvedSingle });
  return harness.subagents.tools;
}

export async function compactAgentMessages(harness, messages, { force = false } = {}) {
  if (!harness?.compactor) return messages;
  // Per-request material must never become a permanent compaction anchor.
  if (harness.authorMemory) messages = messages.filter(row => !(row.role === 'user' && typeof row.content === 'string' &&
    row.content.startsWith(memoryPrefix) && row.content.endsWith('</workshop_author_memory>')));
  const result = await harness.compactor.compact({ messages, goal: await harness.goal.get(),
    todo: await harness.todo.read(), force, guidedHistory: harness.guidedHistory, guidedTask: harness.guidedTask });
  if (result.historyRef) harness.workshopRead?.recordHistory?.(result.historyRef, messages);
  if (harness.authorMemory) {
    const last = messages.findLast(row => row.role === 'user');
    const query = harness.authorQuery ?? last?.text ?? last?.content;
    const window = Math.min(harness.tokenMeter.contextWindow, harness.compactor.contextWindow);
    const used = Math.max(estimateMessagesTokens(result.messages), result.messages.reduce((sum,m) => sum + compactPrice(m),0));
    const memory = await harness.authorMemory.context(typeof query === 'string' ? query : '', window - used);
    if (memory) return [...result.messages, memory];
  }
  return result.messages;
}

export async function admitAgentAttachments(harness, input = []) {
  if (!Array.isArray(input)) throw Object.assign(new TypeError('attachments 须为数组'), { code: 'AGENT_ATTACHMENT_INPUT' });
  const metadata = [];
  for (const attachment of input) metadata.push(await harness.attachments.ingest(attachment));
  return metadata;
}

/** The prompt contains descriptors, never full attachment content. */
export function attachmentContext(attachments = [], targetScope) {
  const messages = [];
  if (attachments.length) {
    const content = JSON.stringify({ attachments,
      reading: '附件为只读材料；先用doc_outline或fs_grep定位，再用fs_read读章节。大结果返回spillId，使用read_spill分页续读。' });
    messages.push({ role: 'user', content });
  }
  if (targetScope?.mode === 'section') {
    const content = JSON.stringify({ targetScope,
      editing: `本轮只修改${targetScope.section}区；其他区可以读取，越区写入由后端拒绝。` });
    messages.push({ role: 'user', content });
  }
  return messages;
}
