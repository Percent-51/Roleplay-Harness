import * as nativeFs from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { desktop02WorkshopPath } from '../../../../desktop-release/installer02/data-root.mjs';

const fieldPath = ['characters', 0, 'profile'];
export const workshopCardEditEndpoint = '/api/workshop-card-edit';
const fail = (code, message, statusCode = 400) => Object.assign(new Error(message), { code, statusCode });
function inputKeys(input, names) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || names.some(name => typeof input[name] !== 'string' || !input[name].trim())
    || Object.keys(input).some(name => !names.includes(name))) throw fail('WORKSHOP_CARD_INPUT', '需要当前作品或提议的准确标识。');
}

// Locate one JSON value while retaining all other bytes, whitespace and key order.
function valueSpan(source, target) {
  let at = source.charCodeAt(0) === 0xfeff ? 1 : 0, found;
  const space = () => { while (/\s/u.test(source[at] ?? '') && at < source.length) at++; };
  const string = () => {
    const start = at++;
    while (at < source.length) {
      if (source[at] === '\\') { at += 2; continue; }
      if (source[at++] === '"') break;
    }
    return source.slice(start, at);
  };
  const value = path => {
    space(); const start = at;
    if (source[at] === '{') {
      at++; space();
      while (source[at] !== '}') {
        space(); const key = JSON.parse(string()); space(); at++;
        value([...path, key]); space(); if (source[at] !== ',') break; at++;
      }
      at++;
    } else if (source[at] === '[') {
      at++; space(); let index = 0;
      while (source[at] !== ']') {
        value([...path, index++]); space(); if (source[at] !== ',') break; at++;
      }
      at++;
    } else if (source[at] === '"') string();
    else { while (at < source.length && !/[\s,}\]]/u.test(source[at])) at++; }
    if (path.length === target.length && path.every((key, index) => key === target[index])) found = [start, at];
  };
  value([]); return found;
}

async function atomicReplace(fs, file, bytes) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  let handle, created = false;
  try {
    handle = await fs.open(temporary, 'wx', 0o600); created = true;
    await handle.writeFile(bytes); await handle.sync(); await handle.close(); handle = undefined;
    await fs.rename(temporary, file); created = false;
  } catch (error) {
    if (handle) { try { await handle.close(); } catch (secondary) { error.closeError = secondary; } }
    if (created) { try { await fs.unlink(temporary); } catch (secondary) { error.cleanupError = secondary; } }
    throw error;
  }
}

const fileQueues = new Map();
function serialized(file, operation) {
  const result = (fileQueues.get(file) ?? Promise.resolve()).then(operation);
  const tail = result.then(() => undefined, () => undefined);
  fileQueues.set(file, tail);
  void tail.then(() => { if (fileQueues.get(file) === tail) fileQueues.delete(file); });
  return result;
}

function registeredFiles(works, recordRoot, installedDataRoot) {
  if (!Array.isArray(works) || !works.length) throw fail('WORKSHOP_CARD_CONFIG', '需要已授权作品和 D/E 盘工坊记录目录。');
  recordRoot = desktop02WorkshopPath(recordRoot, installedDataRoot, 'WORKSHOP_CARD_CONFIG');
  const catalog = new Map();
  for (const row of works) {
    if (!row || typeof row.workId !== 'string' || !row.workId || typeof row.file !== 'string'
      || !isAbsolute(row.file) || catalog.has(row.workId)) throw fail('WORKSHOP_CARD_CONFIG', '作品须有唯一 ID 和已授权绝对文件路径。');
    catalog.set(row.workId, resolve(desktop02WorkshopPath(row.file, installedDataRoot, 'WORKSHOP_CARD_CONFIG')));
  }
  const fileFor = workId => {
    const file = catalog.get(workId);
    if (!file) throw fail('WORKSHOP_CARD_NOT_FOUND', '当前作品未开放工坊编辑。', 404);
    return file;
  };
  return { fileFor, recordRoot: resolve(recordRoot) };
}

/** Fixed Mock proposal; registered files only, no model or runtime dependencies. */
export function createWorkshopCardEditHost({ works, recordRoot, installedDataRoot, fsOps: fs = nativeFs } = {}) {
  const registered = registeredFiles(works, recordRoot, installedDataRoot), fileFor = registered.fileFor;
  recordRoot = registered.recordRoot;
  const reads = new Map(), proposals = new Map();
  function forget(workId) {
    for (const [id, proposal] of proposals) if (proposal.workId === workId && !proposal.receipt && !proposal.unknown) proposals.delete(id);
  }
  const publicProposal = row => ({ proposalId: row.proposalId, workId: row.workId, title: row.title,
    character: row.character, fieldPath: [...fieldPath], before: row.before, after: row.after,
    summary: `给${row.character}增加一条禁忌，只修改人物设定`, permission: 'graded', provider: 'mock' });
  return Object.freeze({
    assertReadyForPlay(input) {
      inputKeys(input, ['workId']); fileFor(input.workId);
      let pending = false;
      for (const row of proposals.values()) {
        if (row.workId !== input.workId) continue;
        if (row.unknown) throw fail('WORKSHOP_CARD_RECORD_UNKNOWN', '作品已写回，但最终差异记录失败；请核对工坊备份和当前文件，不重复确认。', 409);
        if (!row.receipt) pending = true;
      }
      if (pending) throw fail('WORKSHOP_CARD_BATCH_PENDING', '请先确认或取消当前提议，再开始游玩。', 409);
    },
    async read(input) {
      inputKeys(input, ['workId']); const file = fileFor(input.workId);
      return serialized(file, async () => {
        const bytes = Buffer.from(await fs.readFile(file)), source = bytes.toString('utf8');
        if (!Buffer.from(source, 'utf8').equals(bytes)) throw fail('WORKSHOP_CARD_ENCODING', '当前作品不是可无损编辑的 UTF-8 JSON。');
        const card = JSON.parse(source.replace(/^\uFEFF/u, ''));
        const character = card.characters?.[0], span = valueSpan(source, fieldPath);
        if (card.id !== input.workId || typeof card.title !== 'string' || typeof character?.id !== 'string'
          || typeof character.profile !== 'string' || !span) throw fail('WORKSHOP_CARD_FORMAT', '此 Mock 闭环需要现有作品的第一个人物 profile 字段。');
        const name = card.entities?.find(row => row.id === character.id)?.name ?? character.id;
        forget(input.workId);
        reads.set(input.workId, { bytes, source, span, title: card.title, character: name, before: character.profile });
        return { workId: input.workId, title: card.title, character: name, fieldPath: [...fieldPath], value: character.profile, permission: 'graded', provider: 'mock' };
      });
    },
    async propose(input) {
      inputKeys(input, ['workId', 'text']); const file = fileFor(input.workId);
      return serialized(file, () => {
        const original = reads.get(input.workId);
        if (!original) throw fail('WORKSHOP_CARD_READ_REQUIRED', '请先打开当前作品。', 409);
        const addition = '禁忌：不拿同伴受伤的往事开玩笑；被触及时会明确制止，而不是立刻原谅。';
        if (original.before.includes(addition)) throw fail('WORKSHOP_CARD_NO_CHANGE', '当前人物已经有这条禁忌，没有可预览的修改。', 409);
        forget(input.workId);
        const row = { ...original, workId: input.workId, proposalId: randomUUID(), after: `${original.before}\n${addition}` };
        proposals.set(row.proposalId, row); return publicProposal(row);
      });
    },
    async cancel(input) {
      inputKeys(input, ['proposalId']); const row = proposals.get(input.proposalId);
      if (!row) throw fail('WORKSHOP_CARD_PROPOSAL_STALE', '提议已取消或已失效，请重新预览。', 409);
      return serialized(fileFor(row.workId), () => {
        if (proposals.get(input.proposalId) !== row || row.receipt || row.unknown) throw fail('WORKSHOP_CARD_PROPOSAL_STALE', '此提议不再可取消。', 409);
        proposals.delete(input.proposalId); return { cancelled: true, proposalId: input.proposalId };
      });
    },
    async confirm(input) {
      inputKeys(input, ['proposalId']); const row = proposals.get(input.proposalId);
      if (!row) throw fail('WORKSHOP_CARD_PROPOSAL_STALE', '提议已取消或已失效，请重新预览。', 409);
      const file = fileFor(row.workId);
      return serialized(file, async () => {
        if (proposals.get(input.proposalId) !== row) throw fail('WORKSHOP_CARD_PROPOSAL_STALE', '提议已失效，请重新预览。', 409);
        if (row.receipt) return structuredClone(row.receipt);
        if (row.unknown) throw fail('WORKSHOP_CARD_RECORD_UNKNOWN', '作品已写回，但最终差异记录失败；请核对工坊备份和当前文件，不重复确认。', 409);
        const current = Buffer.from(await fs.readFile(file));
        if (!current.equals(row.bytes)) throw fail('WORKSHOP_CARD_STALE', '作品在预览后发生变化，请重新打开并预览。', 409);
        const [start, end] = row.span;
        const output = Buffer.from(row.source.slice(0, start) + JSON.stringify(row.after) + row.source.slice(end), 'utf8');
        const directory = join(recordRoot, row.proposalId);
        // Recovery precedes every overwrite, including when the source is untracked.
        await fs.mkdir(directory, { recursive: true });
        const backup = join(directory, 'before.json'), diffFile = join(directory, 'diff.json');
        try { await fs.writeFile(backup, row.bytes, { flag: 'wx' }); }
        catch (error) {
          if (error.code !== 'EEXIST') throw error;
          if (!Buffer.from(await fs.readFile(backup)).equals(row.bytes)) throw fail('WORKSHOP_CARD_BACKUP_CONFLICT', '此提议的恢复备份内容不一致。', 409);
        }
        const record = { format: 'workshop-card-edit@1', proposalId: row.proposalId, workId: row.workId,
          permission: 'graded', provider: 'mock', fieldPath: [...fieldPath], before: row.before, after: row.after, status: 'prepared' };
        await atomicReplace(fs, diffFile, Buffer.from(JSON.stringify(record, null, 2) + '\n'));
        await atomicReplace(fs, file, output);
        try { await atomicReplace(fs, diffFile, Buffer.from(JSON.stringify({ ...record, status: 'committed' }, null, 2) + '\n')); }
        catch (cause) {
          row.unknown = true;
          throw Object.assign(fail('WORKSHOP_CARD_RECORD_UNKNOWN', '作品已写回，但最终差异记录失败；请核对工坊备份和当前文件，不重复确认。', 409), { cause, proposalId: row.proposalId });
        }
        reads.delete(row.workId);
        row.receipt = { committed: true, proposalId: row.proposalId, workId: row.workId, recordId: row.proposalId,
          fieldPath: [...fieldPath], value: row.after };
        return structuredClone(row.receipt);
      });
    },
  });
}

/** Each independent field decision saves immediately; no batch approval endpoint. */
export function createWorkshopCardAllInquiryHost({ works, recordRoot, installedDataRoot, fsOps: fs = nativeFs, profileCount = 3 } = {}) {
  if (![1, 3].includes(profileCount)) throw fail('WORKSHOP_CARD_CONFIG', 'Mock 批次仅支持单人导入稿或原三人作品。');
  const registered = registeredFiles(works, recordRoot, installedDataRoot), fileFor = registered.fileFor;
  recordRoot = registered.recordRoot;
  const reads = new Map(), batches = new Map(), active = new Map();
  const blocked = workId => {
    const batch = batches.get(active.get(workId));
    if (batch && (batch.unknown || batch.items.some(row => row.status === 'pending')))
      throw fail('WORKSHOP_CARD_BATCH_PENDING', '请先逐条处理当前批次，不覆盖未决修改。', 409);
  };
  const view = batch => ({ batchId: batch.id, workId: batch.workId, title: batch.title,
    permission: 'all-inquiry', provider: 'mock', recordId: batch.recorded ? batch.id : null,
    savedCount: batch.items.filter(row => row.status === 'confirmed').length,
    rejectedCount: batch.items.filter(row => row.status === 'rejected').length,
    items: structuredClone(batch.items) });
  const audit = (batch, items, state, action) => ({ format: 'workshop-card-item-decisions@1', batchId: batch.id,
    workId: batch.workId, permission: 'all-inquiry', provider: 'mock', state,
    items: structuredClone(items), ...(action ? { lastAction: action } : {}),
    notes: items.filter(row => row.status === 'rejected').map(row => `第 ${row.number} 条被拒`) });
  return Object.freeze({
    assertReadyForPlay(input) {
      inputKeys(input, ['workId']); fileFor(input.workId);
      const batch = batches.get(active.get(input.workId));
      if (batch?.unknown) throw fail('WORKSHOP_CARD_RECORD_UNKNOWN', '上次写卡已发生但记录未收敛，请核对文件与备份，不重复决定。', 409);
      if (batch?.items.some(row => row.status === 'pending'))
        throw fail('WORKSHOP_CARD_BATCH_PENDING', '请先逐条处理当前批次，不覆盖未决修改。', 409);
    },
    async read(input) {
      inputKeys(input, ['workId']); const file = fileFor(input.workId);
      return serialized(file, async () => {
        blocked(input.workId);
        const bytes = Buffer.from(await fs.readFile(file)), source = bytes.toString('utf8');
        if (!Buffer.from(source).equals(bytes)) throw fail('WORKSHOP_CARD_ENCODING', '作品须为 UTF-8 JSON。');
        const card = JSON.parse(source.replace(/^\uFEFF/u, ''));
        if (card.id !== input.workId || typeof card.title !== 'string' || !Array.isArray(card.characters)
          || card.characters.length < profileCount || card.characters.slice(0, profileCount).some(row => typeof row.id !== 'string' || typeof row.profile !== 'string'))
          throw fail('WORKSHOP_CARD_FORMAT', `此 Mock 批次需要现有作品的前 ${profileCount} 个人物 profile。`);
        const characters = card.characters.slice(0, profileCount).map((row, index) => ({
          character: card.entities?.find(entity => entity.id === row.id)?.name ?? row.id,
          fieldPath: ['characters', index, 'profile'], value: row.profile,
        }));
        reads.set(input.workId, { bytes, title: card.title, characters });
        return { workId: input.workId, title: card.title, characters, permission: 'all-inquiry', provider: 'mock' };
      });
    },
    async proposeBatch(input) {
      inputKeys(input, ['workId', 'text']); const file = fileFor(input.workId);
      return serialized(file, () => {
        blocked(input.workId);
        const original = reads.get(input.workId);
        if (!original) throw fail('WORKSHOP_CARD_READ_REQUIRED', '请先打开当前作品。', 409);
        const additions = [
          '禁忌：不拿同伴受伤的往事开玩笑；被触及时会明确制止，而不是立刻原谅。',
          '交谈习惯：秋禾说清自己的时间安排后，会留出停顿让对方回应，不替对方作决定。',
          '交谈习惯：沈砾回答没亲见的问题时，会直接说“我没核实过”，不以猜测补齐报告。',
        ];
        const items = original.characters.map((row, index) => {
          if (row.value.includes(additions[index])) throw fail('WORKSHOP_CARD_NO_CHANGE', `第 ${index + 1} 条已存在，请重新选择未改稿的作品。`, 409);
          return { itemId: randomUUID(), number: index + 1, character: row.character, fieldPath: [...row.fieldPath],
            before: row.value, after: `${row.value}\n${additions[index]}`, status: 'pending' };
        });
        const batch = { id: randomUUID(), workId: input.workId, title: original.title,
          originalBytes: original.bytes, expectedBytes: original.bytes, items, recorded: false, unknown: false };
        batches.set(batch.id, batch); active.set(input.workId, batch.id);
        return view(batch);
      });
    },
    async decideItem(input) {
      inputKeys(input, ['batchId', 'itemId', 'decision']);
      if (!['confirm', 'reject'].includes(input.decision)) throw fail('WORKSHOP_CARD_INPUT', '每一条只能确认或拒绝。');
      const batch = batches.get(input.batchId);
      if (!batch) throw fail('WORKSHOP_CARD_PROPOSAL_STALE', '批次不存在，请打开当前作品。', 409);
      const file = fileFor(batch.workId);
      return serialized(file, async () => {
        if (batch.unknown) throw fail('WORKSHOP_CARD_RECORD_UNKNOWN', '上次写卡已发生但记录未收敛，请核对文件与备份，不重复决定。', 409);
        const item = batch.items.find(row => row.itemId === input.itemId);
        if (!item) throw fail('WORKSHOP_CARD_PROPOSAL_STALE', '该条目不属于此批次。', 409);
        const status = input.decision === 'confirm' ? 'confirmed' : 'rejected';
        if (item.status === status) return view(batch);
        if (item.status !== 'pending') throw fail('WORKSHOP_CARD_ITEM_DECIDED', '该条已处理，不能改签决定。', 409);
        const current = Buffer.from(await fs.readFile(file));
        if (!current.equals(batch.expectedBytes)) throw fail('WORKSHOP_CARD_STALE', '作品被外部编辑，保留现有文件，先核对这次预览。', 409);
        const nextItems = batch.items.map(row => row.itemId === item.itemId ? { ...row, status } : row);
        let output;
        if (status === 'confirmed') {
          const source = current.toString('utf8'), span = valueSpan(source, item.fieldPath);
          if (!span || JSON.parse(source.slice(...span)) !== item.before) throw fail('WORKSHOP_CARD_STALE', '该字段原文与预览不一致。', 409);
          output = Buffer.from(source.slice(0, span[0]) + JSON.stringify(item.after) + source.slice(span[1]));
        }
        const directory = join(recordRoot, batch.id), backup = join(directory, 'before.json'), diffFile = join(directory, 'diff.json');
        await fs.mkdir(directory, { recursive: true });
        try { await fs.writeFile(backup, batch.originalBytes, { flag: 'wx' }); }
        catch (error) {
          if (error.code !== 'EEXIST') throw error;
          if (!Buffer.from(await fs.readFile(backup)).equals(batch.originalBytes)) throw fail('WORKSHOP_CARD_BACKUP_CONFLICT', '批次恢复备份内容不一致。', 409);
        }
        const action = { itemId: item.itemId, number: item.number, decision: input.decision };
        if (output) {
          await atomicReplace(fs, diffFile, Buffer.from(JSON.stringify(audit(batch, batch.items, 'prepared', action), null, 2) + '\n'));
          await atomicReplace(fs, file, output);
        }
        try { await atomicReplace(fs, diffFile, Buffer.from(JSON.stringify(audit(batch, nextItems, 'committed', action), null, 2) + '\n')); }
        catch (cause) {
          if (!output) throw cause;
          batch.unknown = true;
          throw Object.assign(fail('WORKSHOP_CARD_RECORD_UNKNOWN', '此条已写卡但最终差异记录失败，请核对备份与当前文件。', 409), { cause });
        }
        batch.items = nextItems; batch.recorded = true;
        if (output) batch.expectedBytes = output;
        if (batch.items.every(row => row.status !== 'pending')) reads.delete(batch.workId);
        return view(batch);
      });
    },
  });
}

/** Register only inside the existing authenticated workshop connection. */
export function createWorkshopCardEditRoutes({ host }) {
  return routes(host, workshopCardEditEndpoint, ['read', 'propose', 'cancel', 'confirm']);
}
export function createWorkshopCardAllInquiryRoutes({ host }) {
  return routes(host, `${workshopCardEditEndpoint}/all-inquiry`, ['read', 'proposeBatch', 'decideItem']);
}
function routes(host, endpoint, methods) {
  return methods.map(method => ({
    method: 'POST', path: `${endpoint}/${method}`,
    async handler(request) {
      if (!request.headers.get('content-type')?.startsWith('application/json')) return Response.json({ ok: false, error: { code: 'WORKSHOP_CARD_MEDIA', message: '工坊请求必须使用 JSON。' } }, { status: 415 });
      try { return Response.json({ ok: true, value: await host[method](await request.json()) }, { headers: { 'cache-control': 'no-store' } }); }
      catch (error) { return Response.json({ ok: false, error: { code: error.code ?? 'WORKSHOP_CARD_FAILURE', message: error.message } }, { status: error.statusCode ?? 500, headers: { 'cache-control': 'no-store' } }); }
    },
  }));
}

// The automatic workshop shares the same byte-preserving writer and file queue.
export const workshopCardFilePrimitives = Object.freeze({ registeredFiles, inputKeys, valueSpan, atomicReplace, serialized, fail });
