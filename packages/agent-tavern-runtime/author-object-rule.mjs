import { expandHostMacros } from '../compatibility/st-compat/display-host-macros.mjs';
import { deliveredObjectRule, directObjectTail } from '../compatibility/st-compat/session-object-updates.mjs';
import { applySessionUpdates } from '../compatibility/st-compat/session-template-updates.mjs';
import { stableStringify } from '../prompt-cache/prefix.mjs';
import { boundObjectTemplate } from './author-template-updates.mjs';
import { legacyContextText } from './legacy-card-compat.mjs';
import { failure, sameFence } from './protocol.mjs';

// Only a locally compiled selection can nominate a source. A replay can keep
// that selection, never the answer or the receipt from the interrupted call.
const selections = new WeakMap();
const writers = new WeakMap();
const responses = new WeakMap();

// legacyContextText emits each table on its own lines. A matching table
// cannot vouch for a second, conflicting projection in the same frame.
function conflictingTable(content, opener, expected) {
  for (let i = content.indexOf(opener); i >= 0; i = content.indexOf(opener, i + opener.length)) {
    if (i && content[i - 1] !== '\n') continue;
    const end = i + expected.length;
    if (!expected || !content.startsWith(expected, i) || end < content.length && content[end] !== '\n') return true;
  }
  return false;
}

export function bindObjectRule(request, pack, selected, macros, definitions, tail) {
  if (request.continuation) return;
  const bound = boundObjectTemplate(pack);
  if (!bound) return;
  const entries = [];
  for (const { entryId, index, text } of bound.entries) {
    const rows = selected.filter(row => row.id === entryId);
    const [row] = rows;
    if (rows.length === 1 && row.source === 'author-rule' && row.content === expandHostMacros(text, macros))
      entries.push({ ...row, index }); // The selector's index is in the filtered book.
  }
  if (!entries.length) return;
  const fixed = stableStringify(definitions.fixed);
  const declaration = request.messages.find(row => row.role === 'system' && !row.kind && row.content.split('\n').includes(fixed));
  if (!declaration) return;
  const prefix = declaration.content;
  const current = legacyContextText({ uiTemplates: tail.uiTemplates });
  const dynamic = legacyContextText({ uiTemplateDefinitions: tail.uiTemplateDefinitions });
  const book = pack.stCompatibility.worldbook;
  const definition = { book, sessionUpdates: bound.template };
  selections.set(request.contextSelection, messages => {
    // The tool driver can append its fixed instructions to the first system slot.
    if (!messages.some(row => row.role === 'system' && !row.kind &&
          (row.content === prefix || row.content.startsWith(prefix + '\n'))) ||
        !messages.some(row => row.role === 'system' && row.kind === 'writer-context' &&
          row.content.includes(current) && row.content.includes(dynamic))) return;
    const originals = messages.filter(row => row.role === 'system' && row.kind === 'worldbook' && row.source === 'author-rule');
    if (pack.authorState.protocol === 'mainModel') {
      const [source] = entries;
      if (originals.some(row => row.worldbookEntryId === source.id && row.content !== source.content) ||
          messages.some(row => row.role === 'system' && row.kind === 'writer-context' &&
            (conflictingTable(row.content, '<uiTemplates>\n', current) ||
             conflictingTable(row.content, '<uiTemplateDefinitions>\n', dynamic)))) return;
    }
    const index = deliveredObjectRule(definition, book, { entries, messages: originals });
    const entry = bound.entries.find(row => row.index === index);
    if (entry) return { templateId: bound.template.id, index, entryId: entry.entryId, sourceId: entry.sourceId };
  });
}

export function copyObjectSelection(request, saved) {
  const inspect = selections.get(request.contextSelection);
  if (inspect) selections.set(saved.contextSelection, inspect);
}

// The engine owns the generation fence. No receipt can be supplied through
// appendTurn's JSON payload, a tool result, a skill or a public preview.
export function observeObjectReply(request, fence) {
  // A continuation is a new frame, never an adoption of an earlier whole reply.
  responses.delete(fence);
  const inspect = selections.get(request.contextSelection);
  if (request.continuation || !inspect || !sameFence(request, fence)) return;
  const writer = { inspect, fence };
  writers.set(request.contextSelection, writer);
  responses.set(fence, writer);
}

// Capture what the writer was actually sent, after tool folding, optional
// reminders and host placement. Only a completed frame contributes an answer.
export function objectReplyFrame(request, input) {
  const writer = writers.get(request.contextSelection);
  if (!writer || !sameFence(request, writer.fence)) return;
  const { role, phase, requestId } = input.callContext;
  if (role !== 'writer' || phase !== 'writer' || !requestId) return;
  const rule = writer.inspect(input.messages);
  let answer = '';
  return {
    append(text) { answer += text; },
    finish(reason) {
      // Both drivers can use the last nonblank tool answer on an empty
      // stop. A later answer supersedes it even when that answer has no rule.
      if (!answer.trim()) return;
      writer.latest = rule && ['stop', 'end_turn', 'complete', 'tool_calls'].includes(reason) &&
        /<ui_template_updates\b/i.test(answer) ? { answer, receipt: { ...rule, requestId } } : undefined;
    },
  };
}

// The engine has now chosen its raw narrative, before EJS or publication
// processing. Neither transformation can select a discarded tool answer.
export function adoptObjectReply(fence, text) {
  const writer = responses.get(fence);
  if (!writer) return;
  if (writer.latest?.answer === text) writer.adopted = writer.latest;
  delete writer.latest;
}

export function takeObjectReceipt(fence, session, turn) {
  const adopted = responses.get(fence)?.adopted;
  responses.delete(fence);
  if (!adopted || adopted.answer !== turn.text || turn.truncated) return;
  return { ...adopted.receipt, workspaceId: session.workspaceId, packId: session.packId,
    sessionId: session.sessionId, branchId: session.branchId,
    openingIndex: session.openingIndex ?? 0, openingMode: session.openingMode ?? 'single',
    turnId: turn.id, revision: turn.revision };
}

function receiptSource(pack, turn, session, receipt) {
  if (turn.id !== receipt.turnId || turn.revision !== receipt.revision || turn.settled || turn.truncated ||
      turn.settlementInput.packVersion !== pack.version || (session.openingIndex ?? 0) !== receipt.openingIndex ||
      (session.openingMode ?? 'single') !== receipt.openingMode) return;
  const bound = boundObjectTemplate(pack);
  if (bound && bound.template.id === receipt.templateId && bound.entries.some(entry => entry.index === receipt.index &&
      entry.sourceId === receipt.sourceId && entry.entryId === receipt.entryId)) return bound.template;
}

export function savedObjectTemplate(pack, turn, session) {
  const receipt = turn.settlementInput?.objectRule;
  if (!receipt || receipt.archiveOnly || !session || session.workspaceId !== receipt.workspaceId ||
      session.packId !== receipt.packId || session.sessionId !== receipt.sessionId || session.branchId !== receipt.branchId) return;
  return receiptSource(pack, turn, session, receipt);
}

export function archiveObjectReceipts(session) {
  for (const turn of session.turns) {
    const receipt = turn.settlementInput?.objectRule;
    if (receipt) receipt.archiveOnly = true;
  }
}

export function validateObjectReceipt(pack, turn, session) {
  const receipt = turn.settlementInput?.objectRule;
  if (receipt === undefined) return;
  // Forking a pending answer keeps the source record, not its authority.
  if (!receipt || ![receipt.requestId, receipt.workspaceId, receipt.packId, receipt.sessionId, receipt.branchId]
        .every(value => typeof value === 'string' && value.trim()) ||
      receipt.archiveOnly !== undefined && receipt.archiveOnly !== true ||
      !Number.isSafeInteger(receipt.index) || receipt.index < 0 || !receiptSource(pack, turn, session, receipt))
    throw failure('SAVE_INVALID', '本楼面板原书回执与原稿或楼层不符');
}

export function consumeObjectReply(template, text, before) {
  const result = applySessionUpdates(template, text, { state: before, changes: 0 });
  let block;
  try { block = directObjectTail(text); }
  catch (error) {
    if (!error.code?.startsWith('LEGACY_WORKSHOP_')) throw error;
    throw failure('UI_TEMPLATE_UPDATE_FORMAT', error.message, { rawBlock: error.rawBlock, templateSpan: error.templateSpan });
  }
  if (result.templateIssue) throw failure('UI_TEMPLATE_UPDATE_FORMAT', '请按原书要求在回复末尾提交一份合法的面板对象。',
    block ? { rawBlock: block.rawBlock, templateSpan: { start: block.start, end: block.end } } : {});
  const blocks = block ? [{ targets: [{ templateId: template.id, fields: Object.keys(block.values) }] }] : [];
  return { candidate: result.state, blocks };
}
