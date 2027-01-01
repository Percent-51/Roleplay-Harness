import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { pathAt } from './bundle.mjs';

const admission = '.desktop02-admission.sqlite';
const marker = '.desktop02-lock';
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/;

function abandoned(file, stat) {
  // Pre-PID desktop releases could leave an empty marker. Preserve their grace
  // period. Never infer death from the age of a PID or from a damaged record.
  if (!stat.size) return Date.now() - stat.mtimeMs >= 5000;
  if (stat.size > 4096) return false;
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  let row;
  try { row = JSON.parse(text); } catch { return false; }
  if (!Number.isSafeInteger(row?.pid) || row.pid <= 0 || row.pid > 0x7fffffff || JSON.stringify(row) !== text) return false;
  const fields = Object.keys(row).join(',');
  if (!['pid', 'pid,startedAt', 'pid,startedAt,owner', 'pid,startedAt,transfer'].includes(fields)) return false;
  if (fields.endsWith('owner') || fields.endsWith('transfer')) {
    const id = row.owner ?? row.transfer;
    if (typeof id !== 'string' || !uuid.test(id)) return false;
  }
  const at = row.startedAt;
  const legacyTime = fields === 'pid,startedAt' && typeof at === 'string' && Number.isFinite(Date.parse(at));
  if (at !== undefined && !(Number.isSafeInteger(at) && at > 0 && at <= 8640000000000000) && !legacyTime) return false;
  try { process.kill(row.pid, 0); } catch (error) { return error.code === 'ESRCH'; }
  return false;
}

// Serialize recovery, admission and release across Node processes. BEGIN EXCLUSIVE
// holds the OS lock without putting data in the file. Setup opens the same file
// with FileShare.None. A killed process cannot strand this lock on the next boot.
export function claimDataRoot(root, transfer) {
  const busy = () => Object.assign(new Error('资料库正在使用或上次退出状态未能核实'),
    { code: transfer ? 'TRANSFER_BUSY' : 'EEXIST' });
  const file = pathAt(root, admission);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.size !== 0)) throw busy();
  for (const suffix of ['-journal', '-wal', '-shm']) if (fs.existsSync(pathAt(root, admission + suffix))) throw busy();
  let db;
  try {
    db = openSqlite(file);
    // Even an empty write transaction can leave a rollback journal on a hard
    // exit. This file only arbitrates access; there is nothing to roll back.
    db.exec('PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE');
  } catch (error) {
    db?.close();
    if (error.errcode === 5 || error.errcode === 6 || (error.errcode === 14 && stat)) throw busy();
    throw error;
  }
  try {
    const lock = pathAt(root, marker);
    const prior = fs.lstatSync(lock, { throwIfNoEntry: false });
    if (prior) {
      if (!prior.isFile() || !abandoned(lock, prior)) throw busy();
      fs.unlinkSync(lock);
    }
    const record = JSON.stringify({ pid: process.pid, startedAt: Date.now(), ...(transfer ? { transfer } : { owner: randomUUID() }) });
    fs.writeFileSync(lock, record, { flag: 'wx', mode: 0o600, flush: true });
    function check() {
      if (!db || fs.readFileSync(pathAt(root, marker), 'utf8') !== record) throw busy();
    }
    return Object.freeze({ check, close(keep = false) {
      if (!db) return;
      try {
        if (!keep) { check(); fs.unlinkSync(lock); }
      } finally { db.close(); db = undefined; }
    } });
  } catch (error) {
    db.close();
    if (error.code === 'EEXIST') throw busy();
    throw error;
  }
}
