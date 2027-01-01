import { randomUUID } from 'node:crypto';
import { join, toNamespacedPath } from 'node:path';
import * as fs from 'node:fs/promises';
import { previewCardUpgrade, confirmCardUpgrade } from '../card-upgrade-workflow/adoption.mjs';
import { compileLwWork } from '../cooperative-rp-runtime/work-package/schema.mjs';
import { createAtomicJsonFile, fields, hostError } from './batch1-02-host-support.mjs';
import { checkedPath, leaf } from './rph-0.2-real-host-files.mjs';
import { authorJournal, revisionOf, serializeAuthorWrite } from './author-operation-journal.mjs';

const LW = 'cooperative-rp-runtime', AT = 'agent-tavern';
const conflict = () => hostError('LW_WORK_CONFLICT', '目标不是可覆盖的编辑稿，请另建作品');
const stale = () => hostError('WORKSHOP_COPY_STALE', '修订已变化，请保留本地编辑并重新读取');
const expired = () => hostError('CARD_UPGRADE_STALE', '预览已失效，请重新读取原卡');
const idOf = pkg => leaf(pkg?.manifest?.id ?? pkg?.world?.id ?? pkg?.id);
const missing = error => { if (error.code !== 'ENOENT') throw error; };
const before = error => Object.assign(error, { beforeWrite: true });

export function requireLwPublication(block) {
  if (block) throw before(hostError(block.code, block.message));
}

export function editableWorkOperations({ dataRoot, readStSource, onLwWorkSaved, lwHost, atLibrary, adoptAt, workspaceId, legacyLwUnavailable }) {
  const previews = new Map();
  const root = dataRoot && join(dataRoot, 'workshop', 'editable');
  const home = runtimeId => runtimeId === LW ? root : join(dataRoot, 'native', AT);
  const entry = (runtimeId, workId) => checkedPath(join(home(runtimeId), leaf(workId), runtimeId === LW ? 'work.json' : 'pack.json'));
  const journal = dataRoot && authorJournal(join(dataRoot, 'workshop', 'operations', Buffer.from(workspaceId ?? 'default').toString('hex')), async intent => {
    const { workId, runtimeId, revision, operationId } = intent;
    const workFile = await entry(runtimeId, workId);
    const pkg = await createAtomicJsonFile({ file: workFile }).read();
    if (!pkg || revisionOf(pkg) !== revision) return;
    if (runtimeId === AT && !atLibrary?.registeredIds().includes(workId)) return;
    if (runtimeId === LW && pkg.format === 'lw-work/v1' && lwHost && !lwHost.isEditable(workId, workFile)) return;
    return { operationId, state: 'completed', saved: true, runtimeId, workId, revision };
  });
  async function source(sourceWorkId) {
    if (!readStSource) throw hostError('CARD_UPGRADE_SOURCE', '当前宿主没有提供已入库原卡');
    return (await readStSource(leaf(sourceWorkId))).card;
  }
  function write(input, { workId, pkg, preview, sourceWorkId, runtimeId = LW, update = false }) {
    const parent = home(runtimeId);
    let revision = revisionOf(pkg);
    const legacyWork = runtimeId === LW && pkg?.format !== 'lw-work/v1';
    return { target: { runtimeId, workId, revision }, write: async bindRevision => {
      const workFile = await entry(runtimeId, workId);
      const commit = async () => {
        if (update) {
          await createAtomicJsonFile({ file: workFile }).change(current => {
            if (!current || idOf(current) !== workId || revisionOf(current) !== input.expectedRevision) throw before(stale());
            return { value: pkg };
          });
        } else {
          await fs.mkdir(parent, { recursive: true });
          const destination = join(parent, workId);
          if (await fs.lstat(destination).catch(missing)) throw before(conflict());
          await using stage = await fs.mkdtempDisposable(toNamespacedPath(join(parent, '.new-')));
          if (preview) {
            const currentCard = await source(sourceWorkId);
            const staged = await confirmCardUpgrade(preview, { confirmed: true, currentCard, root: stage.path }).catch(error => { throw before(error); });
            // The SDK scaffold owns the final stage declaration, not the pre-scaffold DTO.
            pkg = JSON.parse(await fs.readFile(staged.entry, 'utf8'));
            revision = revisionOf(pkg);
            await bindRevision(revision);
          } else {
            await fs.mkdir(join(stage.path, workId));
            await fs.writeFile(join(stage.path, workId, 'work.json'), JSON.stringify(pkg, null, 2) + '\n', { flag: 'wx', flush: true });
          }
          await fs.rename(join(stage.path, workId), destination);
        }
        if (runtimeId === AT) await adoptAt({ workId, work: pkg, directory: join(parent, workId) });
        else if (!legacyWork) await onLwWorkSaved?.({ workId, pkg, workFile });
        return { saved: true, runtimeId, workId, revision, ...(runtimeId === LW && { legacyWork, filename: `${workId}.lw-work.json` }),
          ...(preview && { sourceWorkId, originalUnchanged: true }) };
      };
      return serializeAuthorWrite(parent, async () => {
        if (runtimeId === AT && atLibrary.registeredIds().includes(workId)) throw before(conflict());
        if (runtimeId === LW && lwHost) return lwHost.withEditableWrite({ workId, workFile, update, pkg }, commit);
        return commit();
      });
    } };
  }
  function save(method, input) {
    const update = method === 'saveEditableLwWork', fresh = method === 'createLwWork';
    fields(input, ['operationId', 'workPackage', ...(update ? ['workId','expectedRevision'] : [])]);
    if (!journal) throw hostError('CARD_UPGRADE_STORAGE', '未配置宿主存储');
    return journal.run(method, input, async () => {
      // Check after looking up an existing receipt, before staging any new publication.
      requireLwPublication(legacyLwUnavailable);
      const pkg = structuredClone(input.workPackage);
      if (!pkg || pkg.format !== 'lw-work/v1' && (!pkg.formatVersion || update || fresh)) throw hostError('CARD_UPGRADE_LW_INVALID', '无效作品');
      if (pkg.format === 'lw-work/v1' && (!pkg.manifest || typeof pkg.manifest !== 'object' || Array.isArray(pkg.manifest)))
        throw hostError('CARD_UPGRADE_LW_INVALID', '作品缺少有效清单');
      if (!update && pkg.ui?.sdkVersion === 2) throw hostError('LW_PROJECT_REQUIRED', '舞台需要完整工程，请用升维确认或工坊工程导出');
      if (fresh) pkg.manifest.id = 'lw-' + randomUUID();
      const workId = idOf(pkg);
      if (update && (workId !== input.workId || !input.expectedRevision)) throw stale();
      if (pkg.format === 'lw-work/v1') {
        compileLwWork(pkg);
        for (const opening of pkg.openings?.slice(1) ?? []) compileLwWork(pkg, { openingId: opening.id });
      }
      return write(input, { workId, pkg, update });
    });
  }
  return {
    async previewUpgrade(input) {
      fields(input, ['sourceWorkId','target','groups','sdkVersion']);
      const { sourceWorkId, target, groups, sdkVersion } = input;
      if (target === 'living-world') requireLwPublication(legacyLwUnavailable);
      const workId = (target === AT ? 'at-' : 'lw-') + randomUUID();
      const preview = await previewCardUpgrade(await source(sourceWorkId), { target, workId, groups, sdkVersion });
      const previewToken = randomUUID();
      if (previews.size >= 8) previews.delete(previews.keys().next().value);
      previews.set(previewToken, { preview, sourceWorkId, workId, target, expires: Date.now() + 600000 });
      return { ...structuredClone(preview), previewToken, workId, target };
    },
    adoptUpgrade(input) {
      if (!journal) throw hostError('CARD_UPGRADE_STORAGE', '未配置宿主存储');
      fields(input, ['operationId','previewToken','confirmed']);
      if (input.confirmed !== true) throw hostError('AGENT_APPROVAL_REQUIRED', '请确认另建作品');
      return journal.run('adoptUpgrade', input, () => {
        const row = previews.get(input.previewToken);
        if (!row || Date.now() > row.expires) throw expired();
        previews.delete(input.previewToken);
        const runtimeId = row.target === AT ? AT : LW;
        if (runtimeId === AT && (!adoptAt || !atLibrary)) throw hostError('CARD_UPGRADE_TARGET', '当前宿主未提供 AT 库');
        return write(input, { ...row, runtimeId, pkg: row.preview.pack ?? row.preview.workPackage });
      });
    },
    saveLwWork: input => save('saveLwWork', { operationId: randomUUID(), ...input }),
    createLwWork: input => save('createLwWork', input),
    saveEditableLwWork: input => save('saveEditableLwWork', input),
    readOperation(input) {
      fields(input, ['operationId']);
      if (!journal) throw hostError('CARD_UPGRADE_STORAGE', '未配置宿主存储');
      return journal.read(input.operationId);
    },
  };
}
