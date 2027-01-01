import { lstat, mkdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { stFilename } from '../compatibility/portable-st-native.mjs';
import { createAtomicJsonFile, hostError } from './batch1-02-host-support.mjs';
import { checkedPath } from './rph-0.2-real-host-files.mjs';

// A copy of the data directory is a different consent boundary. Work versions,
// save IDs and the name of the installation directory are all portable.
export async function localConsentRoot(file) {
  const dir = dirname(await checkedPath(file));
  await mkdir(dir, { recursive: true });
  const info = await lstat(dir, { bigint: true });
  if (!info.isDirectory() || !info.ino) throw hostError('LOCAL_GRANT_ROOT', '无法确认本机资料目录，请检查存储位置');
  return [info.dev, info.ino].join(':');
}

// Same generation as the AT library shelf, but lstat rejects non-files and
// checkedPath checks the parent chain. No work content is loaded on startup.
async function fileStamp(file) {
  try {
    const s = await lstat(await checkedPath(file), { bigint: true });
    if (!s.isFile() || !s.ino) throw hostError('LOCAL_GRANT_SOURCE', '作品来源不是可核验的文件');
    return [s.dev, s.ino, s.birthtimeNs, s.ctimeNs, s.mtimeNs, s.size].join(':');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// Only the trusted host supplies roots. A no-file adapter has a distinct
// identity: an approval for it must never authorize a later registered card.
function workReader(root, stCharactersRoot) {
  const native = basename(root) === 'rph-0.2' ? join(dirname(root), 'native') : undefined;
  const characters = stCharactersRoot ?? (native && join(native, 'sillytavern', 'characters'));
  return async card => {
    try {
      const id = stFilename(card.workId);
      if (card.runtimeId === 'agent-tavern') {
        if (!native) return 'unregistered';
        const folder = join(native, 'agent-tavern-cards', id);
        const stamp = await fileStamp(join(folder, 'work.json'));
        if (stamp) return stamp;
        // An incomplete registration is not a virtual work.
        try { await lstat(await checkedPath(folder)); return null; }
        catch (error) { if (error.code === 'ENOENT') return 'unregistered'; throw error; }
      }
      if (!characters || !/\.png$/i.test(id)) return 'unregistered';
      const imported = /^import-([a-f0-9-]{36})\.png$/.exec(id);
      const source = await fileStamp(join(characters, id));
      const retained = imported && await fileStamp(join(root, 'card-imports', imported[1], 'draft.json'));
      const published = await fileStamp(join(root, 'workshop', 'cards', id, 'working-copy.json'));
      return JSON.stringify([source, retained, published]);
    } catch {
      // An inaccessible work or unsafe ID invalidates only its positive rows.
      return null;
    }
  };
}

// Do not stamp a copied approval on the next unrelated edit. Keep refusals even
// on an older library, and never expose the local file identity in a public DTO.
export function createLocalDecisions(file, { envelope = false, stCharactersRoot } = {}) {
  const disk = createAtomicJsonFile({ file });
  const readWork = workReader(dirname(file), stCharactersRoot);
  function generations() {
    const cache = new Map();
    return async ({ allow, card }) => {
      if (!envelope || !allow || !(card?.runtimeId === 'agent-tavern' ||
        card?.runtimeId === 'sillytavern' && !card.cardRevision?.startsWith('definition-'))) return undefined;
      const key = JSON.stringify([card.runtimeId, card.workId]);
      if (!cache.has(key)) cache.set(key, readWork(card));
      return cache.get(key);
    };
  }
  async function map(value, transform) {
    if (value === undefined) return value;
    const rows = envelope ? value.decisions : value;
    if (!Array.isArray(rows)) throw hostError('LOCAL_GRANT_RECORD', '逐卡权限记录无效');
    const decisions = [];
    for (const row of rows) {
      const next = await transform(row);
      if (next) decisions.push(next);
    }
    return envelope ? { ...value, decisions } : decisions;
  }
  function visible(value, root, generation) {
    return map(value, async ({ localRoot, localWork, ...row }) => {
      if (typeof row.allow !== 'boolean') throw hostError('LOCAL_GRANT_RECORD', '逐卡权限记录无效');
      if (!row.allow) return row;
      if (localRoot !== root) return;
      const current = await generation(row);
      if (current !== null && current === localWork) return row;
    });
  }
  return Object.freeze({
    async read() {
      await checkedPath(file);
      const value = await disk.read();
      return value === undefined ? undefined : visible(value, await localConsentRoot(file), generations());
    },
    async approvalFor(decision) {
      const stamp = await generations()(decision);
      return stamp === undefined ? undefined : { decision, stamp };
    },
    async change(transform, approval) {
      const root = await localConsentRoot(file);
      return disk.change(async previous => {
        // Filter and serialize with one snapshot. Never re-stamp a retained
        // decision with a generation observed after an unrelated edit.
        const generation = generations();
        const { value, result } = await transform(await visible(previous, root, generation));
        if (approval && (!approval.stamp || approval.stamp !== await generation(approval.decision)))
          throw hostError('CUSTOM_UI_CAPABILITY_DECISION', '作品来源已变化或无法核对，请重新打开作品后确认');
        const saved = await map(value, async row => ({ ...row, localRoot: root, localWork: await generation(row) }));
        return { value: saved, result };
      });
    },
  });
}
