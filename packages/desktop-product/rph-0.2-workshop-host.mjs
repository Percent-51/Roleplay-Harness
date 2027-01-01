import { inspectPublication, requirePublication } from './publication-check.mjs';
import * as fs from 'node:fs/promises';
import { basename, dirname, extname, join, toNamespacedPath } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { inspectRphDirectory } from '../cooperative-rp-runtime/work-package/rph-package-container.mjs';
import { createWorkshopCardCreateHost, createWorkshopCardCreateRoutes } from '../client/creator-panel/src/host/workshop-card-create.mjs';
import { createWorkshopCardEditHost, createWorkshopCardEditRoutes, createWorkshopCardAllInquiryHost, createWorkshopCardAllInquiryRoutes } from '../client/creator-panel/src/host/workshop-card-edit.mjs';
import { createWorkshopCardAutomaticHost, createWorkshopCardAutomaticRoutes } from '../client/creator-panel/src/host/workshop-card-automatic.mjs';
import { createWorkshopCardImportHost, createWorkshopCardImportRoutes } from '../client/creator-panel/src/host/workshop-card-import.mjs';
import { checkedPath, leaf, withBoundFile } from './rph-0.2-real-host-files.mjs';
import { createAtomicJsonFile, fields, hostError, required } from './batch1-02-host-support.mjs';
import { createWorkshopAvailabilityLibrary } from '../client/creator-panel/src/host/workshop-availability-library.mjs';

/** Reuse original workshop hosts/routes. All editable files are instance data, never release assets. */
export async function createDesktop02WorkshopHost({ dataRoot, installedDataRoot, runtimeOwner, startFreshGame }) {
  const root = await checkedPath(join(dataRoot, 'workshop'));
  const works = [], allInquiryWorks = [];
  for (const row of runtimeOwner.cooperative.values()) {
    if (runtimeOwner.authorRegistry.hasWork(row.work.id)) continue;
    const directory = await checkedPath(join(root, 'editable', leaf(row.work.id)));
    await fs.mkdir(directory, { recursive: true });
    const file = await checkedPath(join(directory, 'work.json'));
    try { await fs.writeFile(file, JSON.stringify(row.work, null, 2) + '\n', { flag: 'wx' }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    const work = JSON.parse(await fs.readFile(file, 'utf8'));
    if (work.id !== row.work.id) throw hostError('WORKSHOP_CARD_CONFIG', '工坊工作副本与登记作品不一致');
    if (!work.characters?.length || typeof work.characters[0].profile !== 'string') continue;
    works.push({ workId: work.id, file });
    if (work.characters.length >= 3) allInquiryWorks.push({ workId: work.id, file });
  }
  const options = { works, recordRoot: join(root, 'records'), installedDataRoot };
  const importHost = createWorkshopCardImportHost({ importRoot: join(root, 'imports'), installedDataRoot });
  const createHost = createWorkshopCardCreateHost({ draftRoot: join(root, 'drafts'), installedDataRoot, owner: runtimeOwner, importHost, startFreshGame });
  const visibleLibrary = createWorkshopAvailabilityLibrary({ libraryService: runtimeOwner.library, registry: runtimeOwner.authorRegistry });
  runtimeOwner.library.listWorks = visibleLibrary.listWorks;
  const editHost = works.length ? createWorkshopCardEditHost(options) : undefined;
  const allInquiryHost = allInquiryWorks.length ? createWorkshopCardAllInquiryHost({ ...options, works: allInquiryWorks }) : undefined;
  const automaticHost = works.length ? createWorkshopCardAutomaticHost({ ...options,
    ...(startFreshGame ? { startFreshGame: input => {
      // Called inside the automatic host's original file queue. Check the
      // actual route owners synchronously; do not enqueue against that queue.
      editHost.assertReadyForPlay({ workId: input.work.id });
      if (allInquiryWorks.some(row => row.workId === input.work.id))
        allInquiryHost.assertReadyForPlay({ workId: input.work.id });
      return startFreshGame(input);
    } } : {}),
  }) : undefined;
  const routes = [
    ...createWorkshopCardCreateRoutes({ host: createHost }), ...(editHost ? createWorkshopCardEditRoutes({ host: editHost }) : []),
    ...(allInquiryHost ? createWorkshopCardAllInquiryRoutes({ host: allInquiryHost }) : []),
    ...(automaticHost ? createWorkshopCardAutomaticRoutes({ host: automaticHost })
      .filter(row => startFreshGame || !row.path.endsWith('/startPlay')) : []),
    ...createWorkshopCardImportRoutes({ host: importHost }),
  ];
  const declaration = Object.freeze({ create: true, import: true, automaticStartPlay: !!startFreshGame,
    works: works.map(row => ({ runtimeId: 'cooperative-rp-runtime', workId: row.workId,
      edit: true, allInquiry: allInquiryWorks.some(value => value.workId === row.workId), automatic: true })) });
  const pending = new Set(); let closing = false;
  return Object.freeze({ declaration, routes: routes.map(route => ({ ...route,
    async handler(request) {
      if (closing) return Response.json({ ok: false, error: { code: 'WORKSHOP_CLOSING', message: '工坊正在关闭。' } }, { status: 503 });
      const task = route.handler(request); pending.add(task);
      try { return await task; } finally { pending.delete(task); }
    } })),
    async close() { closing = true; await Promise.allSettled([...pending]); },
  });
}

// One serialized owner for draft changes, editing and export. No memory, covers or
// previously exported packages belong in the releasable project tree.
// Load the authoring module only for project operations: its generated browser
// imports belong to the new project, not the desktop entry's Node dependency list.
const projectApi = () => import('../cooperative-rp-runtime/work-package/workshop-project.mjs');
const queues = new Map();
const hex = value => Buffer.from(value).toString('hex');
const projectRoot = (root, workspaceId) => join(root, 'workshop-projects', hex(workspaceId));
const downloadPrefix = '/api/rph-0.2/workshop-exports/';
function packageName(name) {
  if (!/^[\p{L}\p{N}_~-][\p{L}\p{N}_.~ -]{0,96}\.(png|rphpack)$/u.test(leaf(name)))
    throw hostError('WORKSHOP_PROJECT_INPUT', '请输入新的 .png 或 .rphpack 文件名');
  return name;
}
export async function serveWorkshopExport(request, response, path, root, workspaceId) {
  const parts = path.slice(downloadPrefix.length).split('/');
  if (request.method !== 'GET' || parts.length !== 2 || !/^[0-9a-f]+$/.test(parts[0]))
    throw hostError('WORKSHOP_PROJECT_INPUT', '请使用导出回执中的下载地址');
  const filename = packageName(decodeURIComponent(parts[1]));
  await withBoundFile(join(projectRoot(root, workspaceId), parts[0], 'exports'), filename, async file => {
    response.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'content-length': (await file.stat()).size, 'x-content-type-options': 'nosniff' });
    await pipeline(file.createReadStream({ autoClose: false }), response);
  });
}

export function createWorkshopProjects({ root, workspaceId, access, current, cardUpgradeRpc, saveDraft }) {
  const home = scope => join(projectRoot(root, workspaceId), hex(scope.workId));
  function lock(scope, run) {
    access(scope);
    if (scope.runtimeId !== 'cooperative-rp-runtime') throw hostError('WORKSHOP_TRIAL_RUNTIME', '仅支持 LW 作品工程');
    const key = home(scope);
    const task = (queues.get(key) ?? Promise.resolve()).then(run);
    const tail = task.catch(() => {});
    queues.set(key, tail);
    tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
    return task;
  }
  // A registered SDK v2 package is copied once. Never edit its installation or
  // treat the directory containing a loose JSON work as a distributable tree.
  async function copyRegistered(scope, base, sourceDir) {
    const record = await cardUpgradeRpc?.readLwWork({ workId: scope.workId });
    if (record?.workPackage?.ui?.sdkVersion !== 2 || record.workPackage.manifest.id !== scope.workId ||
        basename(record.workJsonPath) !== 'work.json') throw hostError('WORKSHOP_PROJECT_INPUT', '未找到对应的 SDK v2 工程');
    const dir = await checkedPath(dirname(record.workJsonPath));
    await using staging = await fs.mkdtempDisposable(toNamespacedPath(join(base, '.copy-')));
    const tree = join(staging.path, 'source');
    for (const { name } of await inspectRphDirectory(dir)) {
      const dest = join(tree, name);
      await fs.mkdir(dirname(dest), { recursive: true });
      await fs.copyFile(join(dir, name), dest, fs.constants.COPYFILE_EXCL);
    }
    await fs.rename(tree, sourceDir);
  }
  const describe = async (editor, draftRevision) => ({ draftRevision,
    config: await editor.readConfig(), sources: await editor.listSources() });
  function method(extra, run) {
    return input => {
      fields(input, ['scope','expectedDraftRevision', ...extra]);
      const { scope, expectedDraftRevision } = input;
      return lock(scope, async () => {
        const source = await current(scope);
        if (source.revision !== expectedDraftRevision || source.sourceChanged || source.card.manifest?.id !== scope.workId)
          throw hostError('WORKSHOP_COPY_STALE', '请重读当前草稿');
        const base = await checkedPath(home(scope)), sourceDir = await checkedPath(join(base, 'source'));
        await fs.mkdir(base, { recursive:true });
        access(scope);
        return run({ scope, source, sourceDir, base, input, api:await projectApi() });
      });
    };
  }
  const edit = (extra, run) => method(extra, async ({ sourceDir, input, api }) =>
    run(await api.openWorkshopProject({sourceDir}), input));
  const methods = {
    scaffoldWorkshopProject: method(['config','placement'], async ({ sourceDir, scope, source, input, base, api }) => {
      await using staging = await fs.mkdtempDisposable(toNamespacedPath(join(base, '.create-')));
      const tree = join(staging.path, 'source');
      const editor = await api.scaffoldWorkshopProject({ sourceDir: tree, work: source.card, config: input.config, placement: input.placement });
      const { ui } = JSON.parse(await fs.readFile(join(tree,'work.json'), 'utf8'));
      const config = await editor.readConfig(), sources = await editor.listSources();
      if (await fs.stat(sourceDir, { throwIfNoEntry:false })) throw hostError('WORKSHOP_PROJECT_EXISTS', '请打开已有工程');
      await fs.rename(tree, sourceDir);
      try {
        const saved = await saveDraft(scope, source, { ...source.card, ui });
        return { config, sources, draftRevision:saved.revision };
      } catch (error) { await fs.rename(sourceDir, tree); throw error; }
    }),
    openWorkshopProject: method([], async ({ sourceDir, source, scope, base, api }) => {
      if (!await fs.stat(sourceDir, { throwIfNoEntry:false })) await copyRegistered(scope, base, sourceDir);
      return describe(await api.openWorkshopProject({ sourceDir }), source.revision);
    }),
    readConfig: edit([], editor => editor.readConfig()),
    patchConfig: edit(['expectedRevision','patch'], (editor, {expectedRevision,patch}) => editor.patchConfig({expectedRevision,patch})),
    listSources: edit([], editor => editor.listSources()),
    readSource: edit(['name'], (editor, {name}) => editor.readSource(required(name,'name'))),
    saveSource: edit(['name','text','expectedRevision'], (editor, {name,text,expectedRevision}) =>
      editor.saveSource({ name:required(name,'name'), text, expectedRevision })),
    stageWorkshopCover: method(['base64'], async ({ base, input }) => {
      const bytes = Buffer.from(required(input.base64,'base64'),'base64');
      if (bytes.length > 8 * 1024 * 1024 || bytes.toString('base64') !== input.base64 ||
          bytes.subarray(0,8).toString('hex') !== '89504e470d0a1a0a') throw hostError('WORKSHOP_PROJECT_INPUT','请选择 8 MiB 内的 PNG');
      const coverId = randomUUID(), dir = await checkedPath(join(base,'covers'));
      await fs.mkdir(dir, { recursive:true });
      await fs.writeFile(join(dir, coverId + '.png'), bytes, { flag:'wx' });
      return { coverId };
    }),
    auditPublication: method([], ({ sourceDir, source }) => inspectPublication(sourceDir, source.card)),
    exportWorkshopProject: method(['filename','coverId','purpose'], async ({ sourceDir, source, scope, input, base, api }) => {
      await requirePublication(input.purpose, () => inspectPublication(sourceDir, source.card));
      const filename = packageName(input.filename), png = extname(filename) === '.png';
      if (png ? !/^[a-f0-9-]{36}$/.test(required(input.coverId,'coverId')) : input.coverId !== undefined)
        throw hostError('WORKSHOP_PROJECT_INPUT','请核对导出格式与封面');
      const cover = png ? await checkedPath(join(base,'covers',input.coverId + '.png')) : undefined;
      const dir = await checkedPath(join(base,'exports'));
      await fs.mkdir(dir, { recursive:true });
      const file = await checkedPath(join(sourceDir,'work.json'));
      await createAtomicJsonFile({ file }).change(previous => {
        if (previous?.manifest?.id !== scope.workId) throw hostError('WORKSHOP_COPY_STALE','请先打开对应工程');
        return { value:source.card };
      });
      const result = await api.exportWorkshopProject({ sourceDir, output:join(dir,filename), cover });
      return { ...result, filename, downloadUrl:downloadPrefix + hex(scope.workId) + '/' + encodeURIComponent(filename) };
    }),
  };
  return { lock, methods };
}
