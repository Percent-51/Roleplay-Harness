import * as nativeFs from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { workshopCardFilePrimitives } from './workshop-card-edit.mjs';
import { validateWork } from '../../../../cooperative-rp-runtime/work.mjs';

const { registeredFiles, inputKeys, valueSpan, atomicReplace, serialized, fail } = workshopCardFilePrimitives;
export const AUTOMATIC_TEXT_LIMIT = 500;
const scenarios = ['safe-three', 'catchphrase', 'delete-character', 'overwrite-large', 'first-opening'];
const pathLabel = path => path.map((key, index) => typeof key === 'number' ? `[${key}]` : `${index ? '.' : ''}${key}`).join('');
function changedCharacters(before, after) {
  const left = Array.from(before), right = Array.from(after);
  let start = 0, end = 0;
  while (start < Math.min(left.length, right.length) && left[start] === right[start]) start++;
  while (end < Math.min(left.length, right.length) - start && left[left.length - 1 - end] === right[right.length - 1 - end]) end++;
  return Math.max(left.length - start - end, right.length - start - end);
}
export function classifyAutomaticCardChanges(changes) {
  const risks = [];
  for (const change of changes) {
    const path = pathLabel(change.fieldPath);
    if (change.operation === 'delete-character') risks.push({ code: 'delete-character', field: path, message: '删除整个角色必须确认。' });
    if (['initial.summary', 'initial.playerOpening'].includes(path)) risks.push({ code: 'first-opening', field: path, message: '改动首条开场必须确认。' });
    if (typeof change.before === 'string' && typeof change.after === 'string') {
      const count = changedCharacters(change.before, change.after);
      if (count > AUTOMATIC_TEXT_LIMIT) risks.push({ code: 'large-text', field: path, characters: count,
        message: `本处改动 ${count} 字，超过 ${AUTOMATIC_TEXT_LIMIT} 字，必须确认。` });
    }
  }
  return risks;
}

/** Fixed proposals; no model or runtime setting access. Changes are host-owned. */
export function automaticMockCardProposal({ card, scenario, text }) {
  if ((scenario === 'safe-three' || scenario === 'delete-character') && card.characters.length < 3)
    throw fail('WORKSHOP_CARD_FORMAT', '此 Mock 提议需要至少三个人物；已删角色的卡仍可撤销。');
  const change = (fieldPath, after, operation = 'set-text') => {
    const before = fieldPath.reduce((value, key) => value[key], card);
    return { operation, fieldPath, before: structuredClone(before), after: structuredClone(after),
      basis: `玩家指令：${text}；固定 Mock 案例：${scenario}。` };
  };
  if (scenario === 'safe-three') return card.characters.slice(0, 3).map((actor, index) =>
    change(['characters', index, 'profile'], actor.profile + '\n' + [
      '交谈边界：讨论出航时，岚舟先说核过的证据，再说自己的选择。',
      '交谈边界：秋禾说清时间后留出停顿，不替对方作决定。',
      '交谈边界：沈砾没核实过的问题会直接说明，不用猜测补齐报告。',
    ][index]));
  if (scenario === 'catchphrase') return [change(['characters', 0, 'profile'],
    card.characters[0].profile + '\n口头禅：稳住，先看水纹。')];
  if (scenario === 'overwrite-large') return [change(['characters', 0, 'profile'], '新的长篇人物稿。'.repeat(80))];
  if (scenario === 'first-opening') {
    const key = Object.hasOwn(card.initial, 'playerOpening') ? 'playerOpening' : 'summary';
    return [change(['initial', key], '夜风吹过旧渡口。你刚抵达，岚舟放下绳结，等你决定先看哪里。')];
  }
  const removed = card.characters[2].id;
  const result = [change(['characters'], card.characters.filter(row => row.id !== removed), 'delete-character'),
    change(['entities'], card.entities.filter(row => row.id !== removed), 'delete-character'),
    change(['initial', 'present'], card.initial.present.filter(id => id !== removed), 'delete-character'),
    change(['initial', 'visibleEntityIds'], card.initial.visibleEntityIds.filter(id => id !== removed), 'delete-character'),
    change(['schedule'], card.schedule.filter(row => row.actorId !== removed), 'delete-character')];
  card.facts.forEach((fact, index) => {
    for (const key of ['entityIds', 'knownBy']) if (fact[key]?.includes(removed))
      result.push(change(['facts', index, key], fact[key].filter(id => id !== removed), 'delete-character'));
  });
  return result.filter(row => JSON.stringify(row.before) !== JSON.stringify(row.after));
}

export function createWorkshopCardAutomaticHost({ works, recordRoot, installedDataRoot, fsOps: fs = nativeFs, proposalFor = automaticMockCardProposal, startFreshGame } = {}) {
  if (startFreshGame !== undefined && typeof startFreshGame !== 'function') throw fail('WORKSHOP_CARD_CONFIG', '新局创建端口必须是宿主函数。');
  const registered = registeredFiles(works, recordRoot, installedDataRoot), fileFor = registered.fileFor;
  recordRoot = registered.recordRoot;
  const pending = new Map(), active = new Map(), reads = new Map();
  const indexFile = workId => join(recordRoot, `work-${encodeURIComponent(workId)}.json`);
  const jsonWrite = (file, value) => atomicReplace(fs, file, Buffer.from(JSON.stringify(value, null, 2) + '\n'));
  const indexRead = async workId => {
    try { return JSON.parse(await fs.readFile(indexFile(workId), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };
  const settled = async workId => {
    const index = await indexRead(workId);
    if (index && ['prepared', 'undo-prepared'].includes(index.state)) throw fail('WORKSHOP_CARD_RECORD_UNKNOWN', '上次写入未收敛，请核对日志、原字节备份和当前卡，不重复操作。', 409);
    return index;
  };
  const ensureNoPending = workId => {
    if (active.has(workId)) throw fail('WORKSHOP_CARD_BATCH_PENDING', '请先确认或拒绝当前危险改稿。', 409);
  };
  const publicProposal = row => ({ proposalId: row.id, workId: row.workId, permission: 'automatic', provider: 'mock',
    confirmationRequired: true, applied: false, changes: structuredClone(row.changes), risks: structuredClone(row.risks) });
  const receipt = (id, changes, confirmation) => ({ applied: true, applicationId: id, canUndo: true,
    confirmationRequired: false, changes: structuredClone(changes), confirmation, permission: 'automatic', provider: 'mock' });
  function outputBytes(bytes, changes) {
    const source = bytes.toString('utf8'), spans = changes.map(change => {
      const span = valueSpan(source, change.fieldPath);
      if (!span || JSON.stringify(JSON.parse(source.slice(...span))) !== JSON.stringify(change.before)) throw fail('WORKSHOP_CARD_STALE', '字段原文与提议不一致。', 409);
      return { start: span[0], end: span[1], text: JSON.stringify(change.after) };
    }).sort((a, b) => b.start - a.start);
    let text = source, lastStart = source.length;
    for (const span of spans) {
      if (span.end > lastStart) throw fail('WORKSHOP_CARD_INPUT', '同一应用的字段不能重叠。');
      text = text.slice(0, span.start) + span.text + text.slice(span.end); lastStart = span.start;
    }
    return Buffer.from(text);
  }
  function validateChanges(card, changes) {
    if (!Array.isArray(changes) || !changes.length) throw fail('WORKSHOP_CARD_INPUT', '需要非空工坊字段改稿。');
    for (const row of changes) {
      if (!row || !['set-text', 'delete-character'].includes(row.operation) || !Array.isArray(row.fieldPath)
        || !row.fieldPath.length || typeof row.basis !== 'string' || !row.basis.trim()) throw fail('WORKSHOP_CARD_INPUT', '修改须有准确路径、操作与依据。');
      const path = pathLabel(row.fieldPath);
      const allowed = row.operation === 'set-text' ? /^characters\[\d+\]\.profile$|^initial\.(summary|playerOpening)$/u.test(path)
        && typeof row.before === 'string' && typeof row.after === 'string'
        : /^(characters|entities|schedule|initial\.(present|visibleEntityIds)|facts\[\d+\]\.(knownBy|entityIds))$/u.test(path)
          && Array.isArray(row.before) && Array.isArray(row.after);
      if (!allowed || JSON.stringify(row.fieldPath.reduce((value, key) => value?.[key], card)) !== JSON.stringify(row.before))
        throw fail('WORKSHOP_CARD_INPUT', '此提议超出作品工坊允许的字段或不是当前原文。');
      if (JSON.stringify(row.before) === JSON.stringify(row.after)) throw fail('WORKSHOP_CARD_NO_CHANGE', '本处没有实际改动。', 409);
    }
  }
  async function commit(row, confirmation) {
    const previousIndex = await settled(row.workId);
    const current = Buffer.from(await fs.readFile(fileFor(row.workId)));
    if (!current.equals(row.bytes)) throw fail('WORKSHOP_CARD_STALE', '作品在提议后被外部修改，保留现有文件。', 409);
    const output = outputBytes(current, row.changes), id = row.id, directory = join(recordRoot, id);
    await fs.mkdir(directory, { recursive: true });
    const beforeFile = join(directory, 'before.json'), afterFile = join(directory, 'after.json'), diffFile = join(directory, 'diff.json');
    await fs.writeFile(beforeFile, current, { flag: 'wx' }); await fs.writeFile(afterFile, output, { flag: 'wx' });
    const log = { format: 'workshop-automatic-application@1', applicationId: id, workId: row.workId, permission: 'automatic',
      provider: 'mock', confirmation, changes: row.changes, risks: row.risks, state: 'prepared' };
    await jsonWrite(diffFile, log);
    await jsonWrite(indexFile(row.workId), { applicationId: id, state: 'prepared' });
    try { await atomicReplace(fs, fileFor(row.workId), output); }
    catch (error) {
      // The card was not changed; make this failed intent durable without claiming application.
      try { await jsonWrite(indexFile(row.workId), previousIndex ?? { applicationId: id, state: 'failed' }); }
      catch (secondary) { error.recordError = secondary; }
      throw error;
    }
    try {
      await jsonWrite(diffFile, { ...log, state: 'committed' });
      await jsonWrite(indexFile(row.workId), { applicationId: id, state: 'committed' });
    } catch (cause) { throw Object.assign(fail('WORKSHOP_CARD_RECORD_UNKNOWN', '卡已应用但最终日志或索引失败，请核对应用备份，不自动重试。', 409), { cause }); }
    reads.delete(row.workId);
    return receipt(id, row.changes, confirmation);
  }
  return Object.freeze({
    async read(input) {
      inputKeys(input, ['workId']); const file = fileFor(input.workId);
      return serialized(file, async () => {
        ensureNoPending(input.workId); const index = await settled(input.workId);
        const bytes = Buffer.from(await fs.readFile(file)), source = bytes.toString('utf8');
        if (!Buffer.from(source).equals(bytes)) throw fail('WORKSHOP_CARD_ENCODING', '当前作品须为 UTF-8 JSON。');
        const card = JSON.parse(source.replace(/^\uFEFF/u, ''));
        if (card.id !== input.workId || typeof card.title !== 'string' || !Array.isArray(card.characters) || !card.characters.length)
          throw fail('WORKSHOP_CARD_FORMAT', '需要包含人物的现有作品。');
        reads.set(input.workId, { bytes, card });
        return { workId: input.workId, title: card.title, canUndo: index?.state === 'committed',
          applicationId: index?.state === 'committed' ? index.applicationId : null, textLimit: AUTOMATIC_TEXT_LIMIT,
          canStartPlay: typeof startFreshGame === 'function' };
      });
    },
    async startPlay(input) {
      inputKeys(input, ['workId']); const file = fileFor(input.workId);
      return serialized(file, async () => {
        ensureNoPending(input.workId); await settled(input.workId);
        if (!startFreshGame) throw fail('WORKSHOP_PLAY_PORT_REQUIRED', '请接入工坊新局创建端口。', 409);
        // Read after the last committed apply/undo, under the same file queue.
        // Neither preview cache nor a preloaded runtime is a new-game source.
        const bytes = Buffer.from(await fs.readFile(file)), source = bytes.toString('utf8');
        if (!Buffer.from(source).equals(bytes)) throw fail('WORKSHOP_CARD_ENCODING', '当前作品须为 UTF-8 JSON。');
        const work = validateWork(JSON.parse(source.replace(/^\uFEFF/u, '')));
        if (work.id !== input.workId) throw fail('WORKSHOP_CARD_FORMAT', '文件不属于当前作品。');
        return startFreshGame({ work });
      });
    },
    async apply(input) {
      inputKeys(input, ['workId', 'text', 'scenario']); const file = fileFor(input.workId);
      if (!scenarios.includes(input.scenario)) throw fail('WORKSHOP_CARD_INPUT', '请选择已声明的 Mock 提议。');
      return serialized(file, async () => {
        ensureNoPending(input.workId); await settled(input.workId);
        const original = reads.get(input.workId);
        if (!original) throw fail('WORKSHOP_CARD_READ_REQUIRED', '请先打开当前作品。', 409);
        const changes = structuredClone(await proposalFor({ card: structuredClone(original.card), scenario: input.scenario, text: input.text }));
        validateChanges(original.card, changes);
        const row = { id: randomUUID(), workId: input.workId, bytes: original.bytes, changes, risks: classifyAutomaticCardChanges(changes) };
        if (row.risks.length) { pending.set(row.id, row); active.set(row.workId, row.id); return publicProposal(row); }
        return commit(row, 'automatic');
      });
    },
    async confirm(input) {
      inputKeys(input, ['proposalId']); const row = pending.get(input.proposalId);
      if (!row) throw fail('WORKSHOP_CARD_PROPOSAL_STALE', '当前危险提议不存在。', 409);
      return serialized(fileFor(row.workId), async () => {
        if (row.receipt) return structuredClone(row.receipt);
        if (active.get(row.workId) !== row.id) throw fail('WORKSHOP_CARD_PROPOSAL_STALE', '提议已拒绝或失效。', 409);
        row.receipt = await commit(row, 'explicit'); active.delete(row.workId);
        return structuredClone(row.receipt);
      });
    },
    async reject(input) {
      inputKeys(input, ['proposalId']); const row = pending.get(input.proposalId);
      if (!row) throw fail('WORKSHOP_CARD_PROPOSAL_STALE', '当前危险提议不存在。', 409);
      return serialized(fileFor(row.workId), () => {
        if (active.get(row.workId) !== row.id) throw fail('WORKSHOP_CARD_PROPOSAL_STALE', '提议已处理。', 409);
        active.delete(row.workId); pending.delete(row.id); return { rejected: true };
      });
    },
    async undoLast(input) {
      inputKeys(input, ['workId', 'applicationId']); const file = fileFor(input.workId);
      return serialized(file, async () => {
        ensureNoPending(input.workId); const index = await settled(input.workId);
        if (!index || index.applicationId !== input.applicationId || !['committed', 'undone'].includes(index.state))
          throw fail('WORKSHOP_CARD_UNDO_STALE', '只能撤销最近一次成功应用。', 409);
        if (index.state === 'undone') return { undone: true, applicationId: index.applicationId, canUndo: false };
        const directory = join(recordRoot, index.applicationId), logFile = join(directory, 'diff.json');
        const before = Buffer.from(await fs.readFile(join(directory, 'before.json'))), after = Buffer.from(await fs.readFile(join(directory, 'after.json')));
        const current = Buffer.from(await fs.readFile(file));
        if (!current.equals(after)) throw fail('WORKSHOP_CARD_STALE', '应用后卡被外部修改，不覆盖外部内容。', 409);
        const log = JSON.parse(await fs.readFile(logFile, 'utf8'));
        await jsonWrite(indexFile(input.workId), { applicationId: index.applicationId, state: 'undo-prepared' });
        await jsonWrite(logFile, { ...log, state: 'undo-prepared' });
        try { await atomicReplace(fs, file, before); }
        catch (error) {
          try { await jsonWrite(indexFile(input.workId), index); } catch (secondary) { error.recordError = secondary; }
          throw error;
        }
        try {
          await jsonWrite(logFile, { ...log, state: 'undone', undo: { basis: '玩家一键撤销上一次应用', bytesRestored: true } });
          await jsonWrite(indexFile(input.workId), { applicationId: index.applicationId, state: 'undone' });
        } catch (cause) { throw Object.assign(fail('WORKSHOP_CARD_RECORD_UNKNOWN', '原字节已恢复但撤销记录失败，请核对备份，不重复操作。', 409), { cause }); }
        reads.delete(input.workId);
        return { undone: true, applicationId: index.applicationId, canUndo: false };
      });
    },
  });
}

export function createWorkshopCardAutomaticRoutes({ host }) {
  return ['read', 'apply', 'confirm', 'reject', 'undoLast', 'startPlay'].map(method => ({ method: 'POST', path: `/api/workshop-card-edit/automatic/${method}`,
    async handler(request) {
      if (!request.headers.get('content-type')?.startsWith('application/json')) return Response.json({ ok: false, error: { code: 'WORKSHOP_CARD_MEDIA', message: '工坊请求必须使用 JSON。' } }, { status: 415 });
      try { return Response.json({ ok: true, value: await host[method](await request.json()) }, { headers: { 'cache-control': 'no-store' } }); }
      catch (error) { return Response.json({ ok: false, error: { code: error.code ?? 'WORKSHOP_CARD_FAILURE', message: error.message } }, { status: error.statusCode ?? 500 }); }
    } }));
}
