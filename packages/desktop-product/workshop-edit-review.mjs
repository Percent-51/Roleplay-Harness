import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { hasCardConnectionValue } from '../compatibility/clean-room-card-mapper.mjs';
import { normalizeTargetScope } from '../dsh-harness/workshop-scope.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { fieldDefinitions } from '../runtime-adapters/native-editing/fields.mjs';
import { revisionOf } from './author-operation-journal.mjs';
import { createAtomicJsonFile, diagnose, fields, hostError, required } from './batch1-02-host-support.mjs';
import { checkedPath, leaf } from './rph-0.2-real-host-files.mjs';
import { inspectCardSource, findCardBlock, parseSourcePath, sourcePath, sourceValue } from './card-inspection-model.mjs';
import { originalUiTemplatePaths } from './workshop-card-source-model.mjs';
import { worldbookReduction } from './rph-0.2-card-working-copy.mjs';
import { bindWorkshopEditTargets, dependentTypeGroups, workshopEditChanges, workshopEditDiff } from './workshop-edit-card-policy.mjs';
import { projectAtWorldbook } from './workshop-at-worldbook.mjs';

const invalid = () => hostError('AGENT_REVIEW_STORAGE', '无法核实待审修改。请保留当前页面并核对已保存的作品。');
export const reviewChanged = () => hostError('AGENT_DRAFT_CHANGED', '这组修改已处理或原稿版本已变化，请重新核对当前稿。');
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function reviewWarning(book, changes) {
  const change = changes.find(c => c.id === 'worldbook');
  const reduction = change && worldbookReduction(book, change.value);
  return reduction ? { worldbookReduction:reduction } : {};
}

// 修改一条的内容不会改变目录长度。只有整容器或具名条目的增删需要重建来核计数。
export function reviewDiffWarning(worldbook, diff) {
  const bookDiff = diff.filter(d => d.path[0] === 'worldbook');
  if (!bookDiff.some(({ path, before, after }) => path.length === 1 || path[1] === 'entries' &&
    (path.length === 2 || path.length === 3 && (before === undefined || after === undefined)))) return {};
  return reviewWarning(worldbook, workshopEditChanges({ worldbook }, bookDiff));
}

// Only a single, intact append is selectable. The original array paths remain
// the evidence for review; the UI numbers only the added suffix, starting at 1.
export function appendSelection(diff) {
  if (diff.length !== 1) return;
  const [{ path, before, after }] = diff;
  if (!equal(path,['worldbook']) && !equal(path,['worldbook','entries'])) return;
  const prior = before === undefined ? [] : before;
  const rows = Array.isArray(after) ? after : before === undefined && path.length === 1 ? after?.entries : undefined;
  if (!Array.isArray(rows) || !Array.isArray(prior) || rows.length < prior.length + 2 ||
      !prior.every((row,index) => equal(row,rows[index]))) return;
  return { kind:'append',firstIndex:prior.length,entryCount:rows.length - prior.length };
}

export function selectAppend(group, keep) {
  const selection = appendSelection(group.diff);
  if (!selection) throw reviewChanged();
  const [change] = group.diff;
  const rows = Array.isArray(change.after) ? change.after : change.after.entries;
  const retained = (index) => index < selection.firstIndex || keep.has(index - selection.firstIndex + 1);
  const entries = rows.filter((_,index) => retained(index));
  const after = Array.isArray(change.after) ? entries : { ...change.after, entries };
  const checks = structuredClone(group.checks);
  if (checks?.worldbookCases?.length) {
    // Rebind positional checks to the same retained row, never to its old
    // position. Keep checks for the original book and non-entry-specific cases.
    const ids = new Map();
    let position = 0;
    for (const [index,entry] of rows.entries()) {
      const id = entry.id ?? index;
      if (ids.has(id)) throw reviewChanged();
      const next = retained(index) ? entry.id ?? position : undefined;
      ids.set(id,next);
      if (retained(index)) position++;
    }
    checks.worldbookCases = checks.worldbookCases.flatMap(test => {
      if (!ids.has(test.entryId)) return [test];
      const entryId = ids.get(test.entryId);
      return entryId === undefined ? [] : [{ ...test, entryId }];
    });
  }
  return { ...group, copyId:randomUUID(), diff:[{ ...change, after }], checks };
}

// Apply the opening for this group only. The issuer defers button checks for
// siblings until the new opening is present. Never keep or reissue the old ticket.
export function checksForReview(source, { technicalChecks, editDiff }) {
  if (!technicalChecks) return;
  const key = source.data ? 'block:data.first_mes' : 'block:first_mes';
  const opening = editDiff.find(({path}) => path[0] === 'first_mes' || path[0] === key);
  if (!opening) return technicalChecks.forCandidate(source,editDiff);
  const fields = { ...(source.data ?? source), first_mes:opening.after };
  return technicalChecks.forCandidate(source.data ? { ...source, data:fields } : fields,editDiff);
}

// These paths can only describe existing editor differences. Never interpret a
// path from the file as a program, create a missing parent or follow a prototype.
function beforeAt(current, path) {
  if (!Array.isArray(path) || !path.length) throw invalid();
  for (const [index, key] of path.entries()) {
    if (typeof key !== 'string' || !key || key === '__proto__' || !current || typeof current !== 'object') throw invalid();
    if (!Object.hasOwn(current, key)) {
      if (index !== path.length - 1) throw reviewChanged();
      return undefined;
    }
    current = current[key];
  }
  return current;
}

// Length-changing worldbook edits arrive as one array difference. Keep the
// changed interval, not an additional pair of 10,000-entry books per approval.
function pack({ path, before, after, structural }) {
  if (Array.isArray(before) && Array.isArray(after)) {
    let prefix = 0, suffix = 0;
    const common = Math.min(before.length, after.length);
    while (prefix < common && equal(before[prefix], after[prefix])) prefix++;
    while (suffix < common - prefix && equal(before.at(-1 - suffix), after.at(-1 - suffix))) suffix++;
    return { path, structural, prefix, suffix, items:after.slice(prefix, after.length - suffix) };
  }
  return { path, structural, ...(after === undefined ? { delete:true } : { after }) };
}

// Give the two editor addresses of the main book one comparison path.
// An InitVar leaf sits under its raw content, beside other decoded leaves.
function mainBookDelta(scope, card, item) {
  const [field, ...tail] = item.path;
  if (scope.runtimeId !== 'sillytavern' || !field.startsWith('block:')) return item;
  const { path, inner } = parseSourcePath(field.slice(6));
  const main = card.data ? ['data', 'character_book'] : ['character_book'];
  if (!main.every((key, i) => path[i] === key)) return item;
  return { ...item, path: ['worldbook', ...path.slice(main.length).map(String), ...(inner ?? []), ...tail] };
}

function inPlaceBookPatch(rows, path, delta) {
  return delta.every(({ path: target }) => {
    const slot = target[path.length], field = target[path.length + 1];
    if (!equal(target.slice(0, path.length), path) || !Object.hasOwn(rows, slot)) return false;
    return rows[slot] !== null && typeof rows[slot] === 'object' && field !== undefined && !['id', 'uid', 'sourceId'].includes(field);
  });
}

// Appending first preserves every old slot. Patching first would invalidate
// the append's whole-array precondition. This hint never changes either ticket.
export function worldbookApprovalOrder(items) {
  if (items.length !== 2 || !items.every(item => item.editCopyId && !item.worldbookReduction &&
      item.editDiff?.[0]?.path[0] === 'worldbook')) return;
  const [a, b] = items;
  if (!a.port?.editCard || a.port !== b.port || !uuid.test(a.batchId) || a.batchId !== b.batchId ||
      !Number.isSafeInteger(a.revision) || a.revision < 0 || a.revision !== b.revision || a.id === b.id) return;
  const book = a.before.worldbook;
  if (!equal(book, b.before.worldbook)) return;
  const first = appendFirst(book, a.editDiff, b.editDiff);
  if (first) return first === a.editDiff ? { patch:b.id, append:a.id } : { patch:a.id, append:b.id };
}

function appendFirst(book, left, right) {
  const native = Array.isArray(book);
  const rows = native ? book : book?.entries;
  if (!Array.isArray(rows)) return;
  const path = native ? ['worldbook'] : ['worldbook', 'entries'];
  const append = [left, right].find(diff => diff.length === 1 && equal(diff[0].path, path));
  if (!append) return;
  if (!inPlaceBookPatch(rows, path, append === left ? right : left)) return;
  const [{ before, after }] = append;
  if (!Array.isArray(after) || after.length <= rows.length || !equal(rows, before) ||
      !rows.every((row, i) => equal(row, after[i]))) return;
  const seen = new Set();
  for (const row of after) {
    const id = native ? row?.id : row?.id ?? row?.uid;
    if (!(typeof id === 'string' && id.trim() || Number.isSafeInteger(id)) || seen.has(id)) return;
    seen.add(id);
  }
  return append;
}

// A pure append occupies the array path on disk but changes no existing slot.
// Only carry a sibling from this round across a verified, disjoint save. The
// stored tail is unpacked against the new prefix and rechecked on explicit reopen.
function bookSibling(scope, accepted, before, saved) {
  const native = scope.runtimeId === 'agent-tavern';
  const path = native ? ['worldbook'] : ['worldbook', 'entries'];
  const book = card => native ? projectAtWorldbook(card) : (card.data ?? card).character_book;
  const original = book(before.card), current = book(saved.card);
  const rows = native ? original : original?.entries, next = native ? current : current?.entries;
  if (!Array.isArray(rows) || !Array.isArray(next)) return;
  if (!native && !equal({ ...original, entries: null }, { ...current, entries: null })) return;
  const append = delta => delta.length === 1 && equal(delta[0].path, path) &&
    delta[0].prefix === rows.length && delta[0].suffix === 0 && delta[0].items?.length > 0;
  const patch = delta => inPlaceBookPatch(rows, path, delta);
  if (append(accepted.delta)) {
    // Compare the prefix once, not once per pending entry in a large book.
    if (next.length === rows.length + accepted.delta[0].items.length &&
        rows.every((row, index) => equal(row, next[index])) && equal(next.slice(rows.length), accepted.delta[0].items)) return patch;
  } else if (patch(accepted.delta) && rows.length === next.length) {
    const actual = workshopEditDiff({ worldbook: original }, [{ id: 'worldbook', value: current }]);
    if (equal(actual.map(pack), accepted.delta)) return append;
  }
}

function unpack(delta, current) {
  fields(delta, ['path', 'structural', 'prefix', 'suffix', 'items', 'after', 'delete'], 'AGENT_REVIEW_STORAGE');
  const { path, structural, items, prefix, suffix } = delta;
  if (typeof structural !== 'boolean' || [items !== undefined, Object.hasOwn(delta, 'after'), delta.delete === true].filter(Boolean).length !== 1)
    throw invalid();
  const before = beforeAt(current, path);
  let after = delta.after;
  if (items !== undefined) {
    if (!Array.isArray(before) || !Array.isArray(items) || !Number.isSafeInteger(prefix) || !Number.isSafeInteger(suffix) ||
        prefix < 0 || suffix < 0 || prefix + suffix > before.length) throw invalid();
    after = [...before.slice(0, prefix), ...items, ...before.slice(before.length - suffix)];
  }
  return { path, structural, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) };
}

function checkGroup(group) {
  fields(group, ['copyId', 'batchId', 'typeProposal', 'targetScope', 'summary', 'delta', 'checks'], 'AGENT_REVIEW_STORAGE');
  if (group.typeProposal !== undefined && !uuid.test(group.typeProposal)) throw invalid();
  if (Object.hasOwn(group,'batchId') && (typeof group.batchId !== 'string' || !uuid.test(group.batchId))) throw invalid();
  if (!uuid.test(group.copyId) || typeof group.summary !== 'string' || !Array.isArray(group.delta) || !group.delta.length ||
      hasCardConnectionValue(group)) throw invalid();
  if (group.checks) fields(group.checks, ['worldbookCases', 'buttonRequirements'], 'AGENT_REVIEW_STORAGE');
  normalizeTargetScope(group.targetScope);
  return group;
}

const trialConflict = () => hostError('WORKSHOP_TRIAL_CONFLICT', '所选修改互相覆盖或改变了原条目身份，请核对待审分组。');

// Each save comes from one proposal. The round ID alone can cover several
// proposals, even with the same summary, scope and technical checks.
function regroupTypes(groups, card) {
  const proposals = new Map();
  for (const group of groups) if (group.typeProposal && group.batchId) {
    if (!proposals.has(group.typeProposal)) proposals.set(group.typeProposal, []);
    proposals.get(group.typeProposal).push(group);
  }
  const replacements = new Map();
  for (const proposal of proposals.values()) {
    const links = dependentTypeGroups(proposal, card.ui.hud.differences);
    for (const members of new Set(links.values())) {
      const [first, ...others] = members;
      if (others.some(g => g.batchId !== first.batchId || g.summary !== first.summary ||
          !equal(g.targetScope, first.targetScope) || !equal(g.checks, first.checks))) continue;
      // Rebuild in field order: linked groups can interleave, while reopening
      // compares the ordered diff against a new technical check of this card.
      const current = { stateSchema:card.stateSchema };
      if ([...members].some(group => group.delta.some(d => d.path[0] === 'ui'))) current.ui = card.ui;
      const diff = [...members].flatMap(group => group.delta.map(d => unpack(d,current)));
      const delta = workshopEditDiff(current, workshopEditChanges(current,diff)).map(pack);
      const replacement = { ...first, copyId:randomUUID(), delta };
      for (const group of members) replacements.set(group,replacement);
    }
  }
  return { groups:[...new Set(groups.map(g => replacements.get(g) ?? g))],
    result:{ retiredCopyIds:[...replacements.keys()].map(group => group.copyId) } };
}

// Use the intact groups from disk. Only the same append + in-place pair as
// live approval may cross an array precondition. Never order by caller input.
export function candidateEditSteps(fields, selected) {
  const groups = selected.map(({ delta, ...group }) => ({ ...group, diff:delta.map(d => unpack(d,fields)) }));
  const covered = new Set(), parents = new Set();
  for (const { diff } of groups) for (const { path } of diff) {
    // A whole AT book is handled by the stricter append rule below.
    const key = JSON.stringify(path);
    if (covered.has(key) || parents.has(key)) throw trialConflict();
    covered.add(key);
    for (let i = path[0] === 'worldbook' ? 2 : 1; i < path.length; i++) {
      const parent = JSON.stringify(path.slice(0,i));
      if (covered.has(parent)) throw trialConflict();
      parents.add(parent);
    }
  }
  // Old review files and independent proposals cannot be combined by inference.
  // A joint preview would pass while neither endpoint can be saved on its own.
  const differences = fields.ui?.hud?.differences;
  if (differences?.length && dependentTypeGroups(selected,differences).size) {
    // A separately approved removal can free both types before either changes.
    const ui = groups.flatMap(group => group.diff).filter(item => item.path[0] === 'ui');
    const remaining = ui.length ? workshopEditChanges({ ui:fields.ui },ui)[0].value?.hud?.differences : differences;
    if (dependentTypeGroups(selected,remaining).size)
      throw hostError('WORKSHOP_TRIAL_CONFLICT', '当前差额的两端无法分开批准。请按最新稿把相关变量放进同一提案重新送审。');
  }
  const books = groups.filter(group => group.diff.some(d => d.path[0] === 'worldbook'));
  if (books.length > 1 && books.some(group => group.diff.some(({path}) => path[0] === 'worldbook' &&
      (path.length <= 2 || ['id','uid','sourceId'].includes(path[2]))))) {
    const [a,b] = books;
    if (books.length !== 2 || a.batchId !== b.batchId || !equal(a.targetScope,b.targetScope)) throw trialConflict();
    const append = appendFirst(fields.worldbook,a.diff,b.diff);
    if (!append) throw trialConflict();
    const first = append === a.diff ? a : b;
    return [[first],groups.filter(group => group !== first)];
  }
  return [groups];
}

const trialIssue = (code, message) => Object.assign(hostError(code, message), { recoverableTool: true });
const trialChanged = () => trialIssue('WORKSHOP_TRIAL_STALE', '底本或工作稿已变化，上次的报告不适用于当前版本。');

// The isolated runner supplies public per-round projections. Never serialize
// its model route, permissions or additional host fields with the report.
function trialEvidence(value, latest, { runtimeId, workId }) {
  const { engine, sourceRevision, source, mode, isolated, opening, rounds, totals, stopped, injection, pendingChangesExcluded } = value ?? {};
  const firstInquiry = engine === 'agent-tavern' && stopped?.reason === 'inquiry' && stopped.round === 1 &&
    stopped.requestId === 'agent-trial-1' && Number.isSafeInteger(stopped.remainingPrompts) && stopped.remainingPrompts >= 0;
  if (mode !== 'engine' || isolated !== true || value.error || value.ok === false || value.spilled ||
      !equal(source, { runtimeId, workId }) || engine !== latest.engine || sourceRevision !== latest.binding.revision ||
      !Array.isArray(rounds) || (!rounds.length && !firstInquiry) || totals?.rounds !== rounds.length)
    throw trialIssue('WORKSHOP_TRIAL_REPORT_INVALID', '试玩已有返回，但无法核实报告与本次执行的对应关系。请核对原记录，不要重跑。');
  return { isolated, engine, source, sourceRevision, mode, opening, rounds, totals, injection,
    ...(stopped && { stopped }), ...(pendingChangesExcluded && { pendingChangesExcluded: true }) };
}

// Only a subsequent exclusive host needs to inspect the ledger. The port's
// request ID identifies a model call, not the player's input or a physical retry.
async function confirmedTrialUsage(host, identity, state) {
  const { attempts } = state.recovery;
  if (attempts?.length !== state.rounds.length) return false;
  if (!attempts.length) return true; // Dispatch requires a durable pending input.
  const { trialId, sessionId, branchId } = state.trial;
  const scope = memoryV2ScopeKey({ workspaceId: identity.workspaceId, runtimeId: identity.runtimeId,
    workId: trialId, sessionId, branchId });
  const { records, historyIncomplete } = await host.usage(scope);
  if (historyIncomplete || !records?.length) return false;
  const key = (roundId, call) => JSON.stringify([roundId, call.requestId, call.role, call.httpRetryCount]);
  const expected = new Set();
  for (const [index, group] of attempts.entries()) {
    if (!group.length) return false;
    for (const call of group) {
      const id = key(state.rounds[index].requestId, call);
      if (expected.has(id)) return false;
      expected.add(id);
    }
  }
  return expected.size === records.length && records.every(row => row.scope === scope && row.callContext?.scene === 'at' &&
    ['completed', 'failed', 'cancelled'].includes(row.state) && row.usageSource === 'provider' &&
    row.usageIncomplete === false && expected.delete(key(row.roundId, row.callContext)));
}

// A small index serializes reservations per editing conversation. Only the
// current execution file is rewritten; an interrupted run never replaces A
// with B, and an orphaned reservation cannot have dispatched a model call.
function candidateRecords(directory, identity, host) {
  const location = join(directory, 'candidate-trials', revisionOf(identity));
  const file = async name => createAtomicJsonFile({ file: await checkedPath(join(location, name + '.json')) });
  const seal = value => ({ identity, value, integrity: revisionOf([identity, value]) });
  const check = row => {
    if (!equal(row?.identity, identity) || !row.value || row.integrity !== revisionOf([identity, row.value])) throw invalid();
    return row.value;
  };
  const index = row => {
    const ids = row === undefined ? [] : check(row);
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string' || !uuid.test(id))) throw invalid();
    return ids;
  };
  const record = (row, id) => {
    const value = check(row);
    if (value.executionId !== id || !['running','completed','stopped','failed','cancelled','unknown','interrupted'].includes(value.phase)) throw invalid();
    return value;
  };
  const read = async id => record(await (await file(id)).read(), id);
  const inspect = async state => {
    const { recovery, ...row } = state;
    if (row.phase !== 'running' || row.pending || !host || !recovery || recovery.owner === host.currentOwner()) return row;
    let confirmed;
    try { confirmed = await confirmedTrialUsage(host, identity, state); }
    catch (error) { if (error.code !== 'MODEL_USAGE_STORAGE') throw error; }
    if (!confirmed) return { ...row, phase: 'unknown', issue: { code: 'WORKSHOP_TRIAL_UNRESOLVED' } };
    return { ...row, phase: 'interrupted', issue: { code: 'WORKSHOP_TRIAL_INTERRUPTED',
      remainingPrompts: row.plan.prompts.length - row.rounds.length } };
  };
  const unresolved = () => trialIssue('WORKSHOP_TRIAL_UNRESOLVED', '本段上次候选试玩结果未决，请按原执行号核对。');
  const checkPending = async (ids, close = false) => {
    if (!ids.length) return;
    const id = ids.at(-1), previous = await read(id);
    if (previous.phase === 'unknown') throw unresolved();
    if (previous.phase !== 'running') return;
    const result = await inspect(previous);
    if (result.phase !== 'interrupted') throw unresolved();
    // Inspection is read-only. Seal only when reserving a separately approved
    // execution under the index queue, never while the original owner can run.
    if (close) await (await file(id)).change(row => {
      if (host.currentOwner() === previous.recovery.owner || !equal(record(row, id), previous)) throw unresolved();
      return { value: seal(result) };
    });
  };
  return {
    async checkReady() { await checkPending(index(await (await file('index')).read())); },
    async read(executionId) {
      const executionIds = index(await (await file('index')).read());
      const id = executionId === undefined ? executionIds.at(-1) : executionId;
      if (!executionIds.includes(id)) throw trialIssue('WORKSHOP_TRIAL_MISSING', '该段没有此候选试玩记录。');
      return { ...await inspect(await read(id)), executionIds };
    },
    async begin({ executionId, target, plan }) {
      if (typeof executionId !== 'string' || !uuid.test(executionId)) throw invalid();
      const run = await file(executionId);
      await (await file('index')).change(async prior => {
        const ids = index(prior);
        if (ids.includes(executionId)) throw trialChanged();
        await checkPending(ids, true);
        await run.change(existing => {
          if (existing !== undefined) throw trialChanged();
          const recovery = host && { owner: host.currentOwner(), attempts: [] };
          return { value: seal({ executionId, phase: 'running', target, plan, rounds: [], ...(recovery && { recovery }) }) };
        });
        return { value: seal([...ids, executionId]) };
      });
      const update = change => run.change(prior => {
        const state = record(prior, executionId);
        if (state.phase !== 'running' || state.recovery && state.recovery.owner !== host.currentOwner()) throw trialChanged();
        change(state);
        if (state.phase !== 'running') delete state.recovery;
        return { value: seal(state) };
      });
      return {
        opened({ trialId, sessionId, branchId, cardRevision }) {
          return update(state => {
            if (state.trial || ![trialId,sessionId,branchId,cardRevision].every(id => typeof id === 'string' && id)) throw invalid();
            state.trial = { trialId, sessionId, branchId, cardRevision };
          });
        },
        sending(requestId, text) {
          return update(state => {
            if (!state.trial || state.pending || !requestId || state.rounds.some(row => row.requestId === requestId) ||
                state.plan.prompts[state.rounds.length] !== text) throw invalid();
            state.pending = { requestId, round: state.rounds.length + 1 };
          });
        },
        received(round, attempts) {
          return update(state => {
            if (!state.pending || state.pending.requestId !== round.requestId || state.pending.round !== round.round ||
                !round.turnId || state.plan.prompts[state.rounds.length] !== round.prompt) throw invalid();
            if (state.recovery?.attempts) {
              if (attempts?.length && !round.settlement) state.recovery.attempts.push(attempts);
              else delete state.recovery.attempts;
            }
            state.rounds.push(round);
            delete state.pending;
          });
        },
        finish(result) {
          return update(state => {
            const report = trialEvidence(result, { engine: identity.runtimeId, binding: state.target }, identity);
            if (state.pending || !equal(state.rounds, report.rounds) ||
                state.rounds.length + (report.stopped?.remainingPrompts ?? 0) !== state.plan.prompts.length) throw invalid();
            state.phase = report.stopped ? 'stopped' : 'completed';
            state.report = report;
            delete state.rounds;
          });
        },
        interrupt({ code, cancelled, unknown, receipt }) {
          return update(state => {
            const pending = state.pending;
            if (receipt && receipt.requestId !== (pending ?? state.rounds.at(-1))?.requestId) throw invalid();
            const unresolved = unknown || pending && receipt?.state !== 'terminal' && receipt?.state !== 'not-accepted';
            state.phase = unresolved ? 'unknown' : cancelled ? 'cancelled' : 'failed';
            state.issue = { code, ...(pending && { ...pending }), ...(receipt && { requestId:receipt.requestId,receipt }) };
            delete state.pending;
          });
        },
      };
    },
  };
}

const chatChanged = () => hostError('AGENT_CHAT_STALE', '请重新核对原编辑段和已完成的请求。');
const needTrialApproval = () => hostError('WORKSHOP_TRIAL_APPROVAL_REQUIRED', '尚未获准试玩这次选稿。');

async function confirmCandidate(authorize, offer, signal) {
  signal.throwIfAborted();
  const cancelled = Promise.withResolvers();
  const stop = () => cancelled.reject(signal.reason);
  signal.addEventListener('abort',stop,{ once:true });
  try {
    const decision = await Promise.race([cancelled.promise,authorize(structuredClone(offer), { signal })]);
    signal.throwIfAborted();
    if (!equal(decision,{ action:'run-unapproved-at-trial', executionId:offer.executionId })) throw needTrialApproval();
  } finally { signal.removeEventListener('abort',stop); }
}

// Kept on one authenticated editing session, not in its assistant tools or
// approval/token maps. Only an execution record survives closing the session.
export function createCandidateReview({ sessionId, scope, port, copies, chats, play, checkAccess, running, onDiagnostic }) {
  const source = { runtimeId:scope.runtimeId, workId:scope.workId };
  let offer;
  const originsOf = (chatId, groups) => chats.candidateOrigins(scope, chatId, groups.map(group => group.batchId));
  const assertCurrent = async (target, current) => {
    await checkAccess(target.chatId);
    const chat = await originsOf(target.chatId, target.groups);
    if (chat.unresolved || chat.revision !== target.chatRevision || !equal(chat.origins,target.origins)) throw chatChanged();
    const latest = current ?? await port.readSource();
    if (latest.sourceChanged || latest.revision !== target.revision || latest.sourceRevision !== target.sourceRevision) throw reviewChanged();
    const selected = await copies.candidateSelection(scope, latest, target.groups.map(group => group.copyId));
    if (revisionOf(selected) !== target.selectionId) throw trialChanged();
    await checkAccess(target.chatId);
    return selected;
  };
  const storage = async fn => {
    try { return await fn(); }
    catch (error) {
      if (['WORKSHOP_TRIAL_MISSING','WORKSHOP_TRIAL_STALE','WORKSHOP_TRIAL_UNRESOLVED'].includes(error.code)) throw error;
      diagnose(onDiagnostic,error);
      throw hostError('WORKSHOP_TRIAL_RECORD_UNAVAILABLE','无法核实本次候选试玩记录，请保留执行号，勿重发。');
    }
  };
  async function read({ chatId, executionId }) {
    await checkAccess(required(chatId,'chatId'));
    const row = await storage(() => copies.candidateRecords(scope,chatId).read(executionId));
    const { target } = row;
    if (!equal(target.source,source) || target.chatId !== chatId) throw chatChanged();
    const chat = await originsOf(chatId,target.groups);
    if (!equal(chat.origins,target.origins)) throw chatChanged();
    await play.checkWork(source,target.original);
    const latest = await port.readSource();
    let current = !chat.unresolved && chat.revision === target.chatRevision;
    if (current) {
      try {
        const selected = await copies.candidateSelection(scope, latest, target.groups.map(group => group.copyId));
        current = revisionOf(selected) === target.selectionId;
      } catch (error) {
        if (error.code !== 'AGENT_DRAFT_CHANGED') throw error;
        current = false;
      }
    }
    await checkAccess(chatId);
    if (row.phase === 'running' && !running.has(row.executionId)) row.phase = 'unknown';
    return { ...row, current, status:'unapproved' };
  }
  return {
    read,
    async preview(input, signal) {
      offer = undefined;
      fields(input, ['sessionId','source','chatId','expectedChatRevision','expectedRevision','expectedSourceRevision',
        'copyIds','prompts','openingIndex','watchHud','watchEntries'], 'WORKSHOP_TRIAL_INPUT');
      const { chatId, expectedChatRevision, copyIds, prompts, openingIndex = 0, watchHud, watchEntries } = input;
      if (!equal(input.source,source)) throw reviewChanged();
      await checkAccess(required(chatId,'chatId'));
      const current = await port.readSource();
      if (current.sourceChanged || current.revision !== input.expectedRevision || current.sourceRevision !== input.expectedSourceRevision ||
          typeof current.sourceRevision !== 'string') throw reviewChanged();
      const original = await play.checkWork(source);
      if (original.revision !== current.sourceRevision) throw reviewChanged();
      const selected = await copies.candidateSelection(scope,current,copyIds);
      const chat = await originsOf(chatId,selected.groups);
      if (chat.unresolved || chat.revision !== expectedChatRevision) throw chatChanged();
      const projected = await port.projectTrial(current.card, selected.groups);
      const target = { source, original, revision:current.revision, sourceRevision:current.sourceRevision,
        chatId, chatRevision:chat.revision, origins:chat.origins, selectionId:revisionOf(selected), steps:projected.steps,
        groups:selected.groups.map(({ copyId,batchId,summary,targetScope,delta }) => ({ copyId,batchId,summary,targetScope,delta })) };
      const plan = { prompts, openingIndex, ...(watchHud !== undefined && { watchHud }), ...(watchEntries !== undefined && { watchEntries }) };
      const { binding, ...details } = await play.describe(projected.card, plan);
      await assertCurrent(target);
      signal.throwIfAborted();
      const preview = { status:'unapproved', sessionId, target, plan, ...details };
      if (!details.available) return structuredClone(preview);
      offer = { preview: { ...preview, executionId:randomUUID() }, binding };
      return structuredClone(offer.preview);
    },
    async run({ executionId }, signal) {
      if (!play.authorize) throw needTrialApproval();
      if (!offer || executionId !== offer.preview.executionId) throw trialChanged();
      const { preview:active, binding } = offer;
      offer = undefined;
      const { target, plan, models } = active;
      const verifySelection = async current => {
        signal.throwIfAborted();
        const selected = await assertCurrent(target,current);
        if (!equal(await play.checkWork(source),target.original)) throw trialChanged();
        signal.throwIfAborted();
        return selected;
      };
      const current = await port.readSource();
      const selected = await verifySelection(current);
      const records = copies.candidateRecords(scope,target.chatId);
      await storage(() => records.checkReady());
      const { card } = await port.projectTrial(current.card,selected.groups);
      await binding.check(card);
      await confirmCandidate(play.authorize,active,signal);
      const verify = async current => {
        await verifySelection(current);
        await binding.check(card);
        signal.throwIfAborted();
      };
      await verify();
      running.add(executionId);
      try {
        const journal = await storage(() => records.begin({ executionId,target,plan }));
        const trial = { card, models, binding, verify, journal, signal, executionId };
        try {
          const result = await play.run(source,plan,target,trial);
          await storage(() => journal.finish(result));
        } catch (error) {
          diagnose(onDiagnostic,error);
          const code = /^[A-Z][A-Z0-9_]+$/.test(error.code) ? error.code : 'WORKSHOP_TRIAL_INTERRUPTED';
          await storage(() => journal.interrupt({ code, cancelled:signal.aborted || error.name === 'AbortError',
            unknown:error.unknown === true, receipt:trial.receipt }));
        }
      } finally { running.delete(executionId); }
      return read({ chatId:target.chatId, executionId });
    },
  };
}

export function createEditReviewCopies({ root, workspaceId, publishedVersion, candidateRecovery }) {
  const binding = async (scope, source) => {
    if (!Number.isSafeInteger(source.revision) || source.revision < 0 || !source.card || source.sourceChanged) throw reviewChanged();
    const edition = scope.runtimeId === 'sillytavern' ? await publishedVersion?.(scope.workId) : source.sourceRevision;
    // A newly imported or replaced base can be r0 again. Use the existing
    // content binding for conflict detection without copying the original card.
    return { revision:source.revision, edition:edition ?? null, content:revisionOf([source.card,source.preset]) };
  };
  // A saved overlay may still point at A while the library now contains B.
  // The operator can edit that overlay, but a ticket may not cross either
  // change of source. Trial records have a separate binding below.
  async function reviewBinding(scope, source) {
    const base = await binding(scope, source);
    if (scope.runtimeId !== 'sillytavern') return base;
    const stamp = source.stReviewEdition;
    if (stamp && publishedVersion && (stamp.version ?? null) !== base.edition) throw reviewChanged();
    if (stamp || source.stOrigin) base.stSource = revisionOf([source.stOrigin, stamp?.origin, stamp?.version]);
    return base;
  }
  async function matchesReview(scope, source, original, { viewOnly = false } = {}) {
    if (viewOnly && scope.runtimeId === 'sillytavern' && original.stSource === undefined)
      return equal(original, await binding(scope, source));
    return equal(original, await reviewBinding(scope, source));
  }
  function directory({ kind, runtimeId, workId }) {
    if (kind !== 'workshop' || !['sillytavern','agent-tavern'].includes(runtimeId)) throw invalid();
    return join(root, 'edit-reviews', runtimeId, leaf(workId));
  }
  async function storage({ kind, runtimeId, workId }) {
    const file = await checkedPath(join(directory({ kind, runtimeId, workId }), 'unapproved.json'));
    const store = createAtomicJsonFile({ file });
    const identity = { schema:'workshop-edit-review@1', workspaceId, runtimeId, workId };
    function check(row) {
      if (row === undefined) return;
      if (!equal(row?.identity, identity) || !Array.isArray(row.groups) ||
          row.integrity !== revisionOf([identity,row.binding,row.groups])) throw invalid();
      const ids = new Set();
      for (const group of row.groups) {
        if (ids.has(checkGroup(group).copyId)) throw invalid();
        ids.add(group.copyId);
      }
      // Old hosts keep the group format and seal, but drop this optional
      // evidence on rewrite. Never carry a claim across a different seal.
      const sets = row.bookOrigins?.sets;
      const verified = Array.isArray(sets) && row.bookOrigins.integrity === revisionOf([row.integrity, sets]) &&
        sets.every(set => Array.isArray(set) && set.length > 1 && set.every(id => ids.delete(id)));
      // Keep the old group schema readable. A host that rewrites this file
      // without the paired-address proof cannot reissue a mirror approval.
      const pairs = row.regexOrigins?.pairs;
      const regexOrigins = new Map();
      if (Array.isArray(pairs) && row.regexOrigins.integrity === revisionOf([row.integrity, pairs])) {
        for (const pair of pairs) if (Array.isArray(pair) && pair.length === 2 && typeof pair[1] === 'string' &&
            row.groups.some(group => group.copyId === pair[0])) regexOrigins.set(pair[0], pair[1]);
      }
      return { binding: row.binding, groups: row.groups, origins: verified ? sets : [], regexOrigins };
    }
    return {
      read:async () => check(await store.read()),
      update:fn => store.change(async prior => {
        const previous = check(prior);
        const { binding, groups, result, bookOrigin, regexOrigins = [] } = await fn(previous);
        const value = { identity, binding, groups, integrity:revisionOf([identity,binding,groups]) };
        const remaining = new Set(groups.map(group => group.copyId));
        const sets = (previous?.origins ?? []).map(set => set.filter(id => remaining.has(id))).filter(set => set.length > 1);
        if (bookOrigin?.length > 1) sets.push(bookOrigin);
        if (sets.length) value.bookOrigins = { sets, integrity: revisionOf([value.integrity, sets]) };
        const pairs = [...regexOrigins];
        if (equal(previous?.binding, binding)) for (const group of groups) {
          const basis = previous.regexOrigins.get(group.copyId);
          if (basis && previous.groups.includes(group)) pairs.push([group.copyId, basis]);
        }
        if (pairs.length) value.regexOrigins = { pairs, integrity: revisionOf([value.integrity, pairs]) };
        return { value, result };
      }),
    };
  }
  async function currentCopy(scope, source, { viewOnly, pendingOnly } = {}) {
    const row = await (await storage(scope)).read();
    if (!row?.groups.length || source.sourceChanged) return null;
    if (pendingOnly && scope.runtimeId === 'sillytavern') {
      // The trial warning still applies to the exact saved draft. It needs
      // only the batch IDs and must not make those edits eligible for reissue.
      const { stSource, ...draft } = row.binding;
      return equal(draft, await binding(scope, source)) ? row : null;
    }
    return await matchesReview(scope, source, row.binding, { viewOnly }) ? row : null;
  }
  const storeGroup = ({ copyId, batchId, typeProposal, summary, targetScope, diff, checks }) => checkGroup({
    copyId, ...(batchId !== undefined && { batchId }), ...(typeProposal && { typeProposal }),
    targetScope, summary, delta:diff.map(pack), ...(checks && { checks }),
  });
  return {
    candidateRecords(scope, chatId) {
      if (scope.runtimeId !== 'agent-tavern' || typeof chatId !== 'string' || !chatId.trim()) throw invalid();
      return candidateRecords(directory(scope), { schema: 'workshop-candidate-trial@1', workspaceId,
        runtimeId: scope.runtimeId, workId: scope.workId, chatId }, candidateRecovery);
    },
    // Reserve before dispatch. A failed or interrupted replacement preserves
    // the old bytes, but only the latest reservation can point at a result.
    trialRecords(scope, { chatId, editRound, checkTurn, onDiagnostic }) {
      const { runtimeId, workId } = scope;
      const identity = { schema: 'workshop-trial-record@1', workspaceId, runtimeId, workId, chatId };
      const store = async () => createAtomicJsonFile({
        file: await checkedPath(join(directory(scope), 'trials', revisionOf(identity) + '.json')),
      });
      const seal = (latest, completed) => ({ identity, latest, completed, integrity: revisionOf([identity, latest, completed]) });
      const verify = row => {
        if (row === undefined) return;
        if (!equal(row?.identity, identity) || !uuid.test(row.latest?.id) || !uuid.test(row.latest.editRound) ||
            row.integrity !== revisionOf([identity, row.latest, row.completed])) throw invalid();
        return row;
      };
      const check = reportRound => checkTurn({ workspaceId, editRound, reportRound });
      return {
        async begin(source, engine) {
          if (!['sillytavern', 'agent-tavern'].includes(engine))
            throw trialIssue('WORKSHOP_TRIAL_RUNTIME', '试玩引擎须为 sillytavern 或 agent-tavern。');
          if (source.sourceChanged) throw trialChanged();
          const id = randomUUID();
          let latest;
          try {
            latest = { id, editRound, engine, binding: await binding(scope, source),
              ...(source.stOrigin !== undefined && { stOrigin:source.stOrigin }) };
            await (await store()).change(async prior => {
              const row = verify(prior);
              await check(editRound);
              return { value: seal(latest, row?.completed) };
            });
          } catch (error) {
            diagnose(onDiagnostic, error);
            throw trialIssue('WORKSHOP_TRIAL_RECORD_UNAVAILABLE', '无法确认本段试玩登记，未启动试玩。请保留原记录并核对本段。');
          }
          const finish = async result => {
            const report = trialEvidence(result, latest, identity);
            let status;
            try {
              await (await store()).change(prior => {
                const row = verify(prior);
                if (!equal(row?.latest, latest) || row.completed?.id === id) throw trialChanged();
                return { value: seal(latest, { id, report }) };
              });
              status = 'saved';
            } catch (error) {
              diagnose(onDiagnostic, error);
              status = error.code === 'WORKSHOP_TRIAL_STALE' ? 'superseded' : 'notSaved';
            }
            return { ...report, trialRecord: { id, status } };
          };
          // The agent can be stopped or superseded while a model call is in
          // flight. Keep the reservation private to its original edit turn.
          finish.verify = async () => {
            let row, edition;
            try {
              row = verify(await (await store()).read());
              await check(editRound);
              if (runtimeId === 'sillytavern') edition = await publishedVersion?.(workId);
            } catch (error) {
              diagnose(onDiagnostic, error);
              throw trialIssue('WORKSHOP_TRIAL_RECORD_UNAVAILABLE', '无法核实本段试玩登记，请核对原请求和用量。');
            }
            if (!equal(row?.latest, latest) || row.completed?.id === id ||
                runtimeId === 'sillytavern' && !equal(edition ?? null, latest.binding.edition)) throw trialChanged();
          };
          return finish;
        },
        async read(readSource) {
          let row;
          try {
            row = verify(await (await store()).read());
            await check(row ? row.latest.editRound : editRound);
          } catch (error) {
            diagnose(onDiagnostic, error);
            throw trialIssue('WORKSHOP_TRIAL_RECORD_UNAVAILABLE', '无法核实本段的试玩记录，请核对原记录，不要重跑。');
          }
          const source = await readSource();
          if (!row) throw trialIssue('WORKSHOP_TRIAL_MISSING', '本段没有可查的试玩报告。');
          const { latest, completed } = row;
          if (source.sourceChanged || latest.stOrigin !== undefined && source.stOrigin !== latest.stOrigin ||
              !equal(latest.binding, await binding(scope, source))) throw trialChanged();
          if (completed?.id !== latest.id) throw trialIssue('WORKSHOP_TRIAL_INCOMPLETE',
            '最近一次试玩已登记，尚无可核实的完整报告。请核对原执行及用量，不要重跑。');
          const report = trialEvidence(completed.report, latest, identity);
          return { ...report, trialRecord: { id: latest.id, status: 'recalled' } };
        },
      };
    },

    async save(scope, source, entries) {
      const base = await reviewBinding(scope,source);
      const typed = scope.runtimeId === 'agent-tavern'
        ? entries.filter(entry => entry.diff.some(({path}) => path[0] === 'stateSchema' && path[2] === 'type')) : [];
      const typeProposal = typed.length > 1 ? randomUUID() : undefined;
      const linked = new Set(typed);
      const batch = entries.map(entry => storeGroup({ ...entry, copyId:randomUUID(),
        typeProposal:linked.has(entry) ? typeProposal : undefined }));
      // The bridge saves one proposal at a time. Its round may include
      // other proposals, even with identical summaries and checks.
      const bookOrigin = batch.filter(group => group.batchId && group.delta.every(item =>
        mainBookDelta(scope, source.card, item).path[0] === 'worldbook'
      )).map(group => group.copyId);
      const regexOrigins = entries.flatMap((entry, index) => entry.regexBasis ? [[batch[index].copyId, entry.regexBasis]] : []);
      return (await storage(scope)).update(row => ({
        binding:base, groups:[...(equal(row?.binding,base) ? row.groups : []), ...batch], result:batch.map(g => g.copyId), bookOrigin, regexOrigins,
      }));
    },
    async pendingBatches(scope, source) {
      // A trial needs provenance, not a reconstruction of every pending diff.
      const row = await currentCopy(scope, source, { pendingOnly: true });
      const batches = new Set();
      if (row) for (const group of row.groups) if (group.batchId) batches.add(group.batchId);
      return batches;
    },
    async candidateSelection(scope, source, copyIds) {
      if (scope.runtimeId !== 'agent-tavern' || !Array.isArray(copyIds) || !copyIds.length ||
          new Set(copyIds).size !== copyIds.length || copyIds.some(id => typeof id !== 'string' || !uuid.test(id)))
        throw hostError('WORKSHOP_TRIAL_INPUT', '请选择不重复的完整待审组。');
      const row = await currentCopy(scope,source);
      const ids = new Set(copyIds);
      const groups = row?.groups.filter(group => ids.has(group.copyId));
      if (groups?.length !== ids.size || groups.some(group => !group.batchId)) throw reviewChanged();
      return { binding:row.binding, groups };
    },
    async read(scope, source, readFields, { viewOnly } = {}) {
      const row = await currentCopy(scope, source, { viewOnly });
      if (!row) return null;
      const paths = new Set();
      for (const { delta } of row.groups) for (const { path } of delta) {
        if (typeof path?.[0] !== 'string') throw invalid();
        if (path[0].startsWith('block:')) paths.add(path[0].slice(6));
      }
      const card = await readFields();
      if (card.revision !== source.revision) throw reviewChanged();
      if (paths.size) {
        const model = inspectCardSource(source.card);
        for (const path of paths) {
          const block = findCardBlock(model,path);
          if (!block?.editable) throw reviewChanged();
          card.fields['block:' + path] = block.value;
        }
      }
      const groups = row.groups.map(({delta,...group}) => {
        const diff = delta.map(d => unpack(d,card.fields));
        const regexBasis = row.regexOrigins.get(group.copyId);
        return { ...group, diff, ...(regexBasis && { regexBasis }), ...reviewDiffWarning(card.fields.worldbook, diff) };
      });
      return { groups, binding:row.binding };
    },
    matches: matchesReview,
    async replace(scope, original, copyId, replacement) {
      return (await storage(scope)).update(row => {
        if (!equal(row?.binding,original) || !row.groups.some(g => g.copyId === copyId)) throw reviewChanged();
        const groups = row.groups.map(group => group.copyId === copyId ? storeGroup(replacement) : group);
        return { binding:original, groups };
      });
    },
    async remove(scope, copyId, snapshots) {
      return (await storage(scope)).update(async row => {
        if (!row?.groups.some(group => group.copyId === copyId)) throw reviewChanged();
        let next = row.binding;
        let groups = row.groups.filter(group => group.copyId !== copyId);
        if (snapshots) {
          const { before, saved } = snapshots;
          if (!await matchesReview(scope, before, row.binding) || saved.revision !== before.revision + 1) throw reviewChanged();
          next = await reviewBinding(scope, { ...before, ...saved });
          // A change to [slot, id] need not overlap [slot, text]. Check the
          // original target before unpack can take the new occupant as before.
          const st = scope.runtimeId === 'sillytavern';
          const definitions = st ? fieldDefinitions({ kind: 'card', runtimeId: scope.runtimeId }, before.card) : [];
          const regex = definitions.find(field => field.id === 'regex')?.path;
          const templates = st ? originalUiTemplatePaths(before.card) : [];
          const review = ({ card, revision }) => ({ revision, fields: {
            worldbook: scope.runtimeId === 'agent-tavern' ? card.worldbook : (card.data ?? card).character_book,
            ...(regex && { regex: sourceValue(card, regex) }),
            ...(templates.length && { uiTemplates: sourceValue(card, templates[0]) }),
          } });
          const prior = review(before);
          const targets = bindWorkshopEditTargets(prior, before.card);
          const current = review(saved);
          // A text patch and an editor field can address the same scalar.
          // Compare only canonical addresses on the pre-save card; keep both tickets intact.
          const scalars = new Map();
          let greetings;
          for (const field of definitions) {
            if (field.type === 'string') scalars.set('block:' + sourcePath(field.path), field.id);
            if (field.id === 'alternateGreetings') greetings = {
              prefix: 'block:' + sourcePath(field.path) + '[', path: field.path,
              before: beforeAt(before.card, field.path), after: beforeAt(saved.card, field.path),
            };
          }
          // Compare what the pending edit would overwrite on reopening. A block
          // addresses only itself; a template field follows applyFields on the saved card.
          const changedAt = path => !equal(sourceValue(before.card, path), sourceValue(saved.card, path));
          let linkedTemplates, expandedTemplates;
          const tableChanged = ([id, ...tail]) => {
            if (!st) return;
            if (id === 'regex') return changedAt([...regex, ...tail]);
            if (id === 'uiTemplates' && templates.length) {
              if (!linkedTemplates) {
                linkedTemplates = templates.filter(path => equal(sourceValue(saved.card, path), current.fields.uiTemplates));
                // A sibling edit can join two tables without touching this leaf.
                expandedTemplates = linkedTemplates.some(path => !equal(sourceValue(before.card, path), prior.fields.uiTemplates));
              }
              return expandedTemplates || linkedTemplates.some(path => changedAt([...path, ...tail]));
            }
            if (!id.startsWith('block:')) return;
            const { path, inner } = parseSourcePath(id.slice(6));
            if (!inner && [regex, ...templates].some(root => root.every((key, i) => path[i] === key)))
              return changedAt([...path, ...tail]);
          };
          const comparisonDelta = item => {
            const key = item.path[0];
            if (item.path.length === 1 && scalars.has(key)) return { ...item, path: [scalars.get(key)] };
            if (greetings && item.path.length === 1 && key.startsWith(greetings.prefix)) {
              const { path, inner } = parseSourcePath(key.slice(6));
              if (!inner && path.length === greetings.path.length + 1 && Number.isInteger(path.at(-1)))
                return { ...item, path: ['alternateGreetings', String(path.at(-1))] };
            }
            return mainBookDelta(scope, before.card, item);
          };
          const original = row.groups.find(group => group.copyId === copyId);
          const accepted = { ...original, delta: original.delta.map(comparisonDelta) };
          const related = new Set(row.origins.find(set => set.includes(copyId)));
          const book = prior.fields.worldbook;
          const rows = Array.isArray(book) ? book : book?.entries;
          const path = Array.isArray(book) ? ['worldbook'] : ['worldbook', 'entries'];
          // Only the actual, approved in-place edit can explain a changed
          // anonymous row. Compare it once, only if ordinary identity fails.
          const continuation = () => {
            if (!inPlaceBookPatch(rows, path, accepted.delta)) return false;
            const actual = workshopEditDiff(prior.fields, [{ id: 'worldbook', value: current.fields.worldbook }]);
            if (!equal(actual.map(pack), accepted.delta)) return false;
            const own = bindWorkshopEditTargets(prior, before.card);
            own.saved(before.revision, saved.revision);
            return own;
          };
          const matches = (owner, group) => {
            try { owner.assertCurrent(current, saved.card, group.delta); return true; }
            catch (error) {
              if (error.code === 'AGENT_DRAFT_CHANGED') return false;
              throw error;
            }
          };
          let own, sibling;
          groups = groups.filter(group => {
            const delta = group.delta.map(comparisonDelta);
            const sameBatch = accepted.batchId && group.batchId === accepted.batchId && equal(group.targetScope, accepted.targetScope);
            if (!matches(targets, group)) {
              if (!sameBatch || !related.has(group.copyId) || !rows || !inPlaceBookPatch(rows, path, delta)) return false;
              own ??= continuation();
              if (!own || !matches(own, group)) return false;
            }
            const overlaps = delta.some(({ path }) => {
              const changed = tableChanged(path);
              if (changed !== undefined) return changed;
              return accepted.delta.some(({ path: other }) => {
                // A slot patch only depends on that slot. A pending whole list still needs its entire base.
                if (greetings && path[0] === 'alternateGreetings' && path.length === 2 &&
                    other[0] === path[0] && other.length === 1)
                  return greetings.before?.[path[1]] !== greetings.after?.[path[1]];
                return path.slice(0, Math.min(path.length, other.length)).every((key, i) => other[i] === key);
              });
            });
            if (!overlaps) return true;
            if (!sameBatch || accepted.delta[0].path[0] !== 'worldbook') return false;
            sibling ??= bookSibling(scope, accepted, before, saved) ?? false;
            return sibling && sibling(delta);
          });
          // Only groups lost in the conflict check are stale. The approved
          // group and any type groups reissued below have different outcomes.
          const kept = new Set(groups);
          const conflictedCopyIds = row.groups.filter(group => group !== original && !kept.has(group)).map(group => group.copyId);
          const remaining = scope.runtimeId === 'agent-tavern' && saved.card.ui?.hud?.differences?.length &&
              !equal(before.card.ui?.hud?.differences, saved.card.ui.hud.differences)
            ? regroupTypes(groups, saved.card) : { groups };
          if (conflictedCopyIds.length) remaining.result = { ...remaining.result, conflictedCopyIds };
          return { binding:next, ...remaining };
        }
        return { binding:next, groups };
      });
    },
  };
}
