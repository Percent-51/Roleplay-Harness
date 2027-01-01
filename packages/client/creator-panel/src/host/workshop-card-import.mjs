import * as fs from 'node:fs/promises';
import { isAbsolute, join, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mapCleanRoomCard } from '../../../../compatibility/clean-room-card-mapper.mjs';
import { importCharx } from '../../../../compatibility/charx-and-portable-backup.mjs';
import { workshopCardDraftPrimitives } from './workshop-card-create.mjs';
import { createWorkshopCardEditHost, createWorkshopCardAllInquiryHost, workshopCardFilePrimitives } from './workshop-card-edit.mjs';
import { createWorkshopCardAutomaticHost } from './workshop-card-automatic.mjs';
import { desktop02WorkshopPath } from '../../../../desktop-release/installer02/data-root.mjs';

const { inputKeys, fail } = workshopCardFilePrimitives;
const { mockSkeleton, preview } = workshopCardDraftPrimitives;
const permissions = ['graded', 'all-inquiry', 'automatic'];
const methods = { graded: ['read', 'propose', 'confirm', 'cancel'], 'all-inquiry': ['read', 'proposeBatch', 'decideItem'],
  automatic: ['read', 'apply', 'confirm', 'reject', 'undoLast'] };
const present = value => value !== undefined && value !== null && value !== ''
  && (typeof value !== 'object' || Object.keys(value).length > 0);

function adapt(mapped, id) {
  const data = mapped.card.data, card = mockSkeleton(''), mappedFields = [], unmapped = [];
  const original = JSON.parse(Buffer.from(mapped.unmappedOriginal.data, 'base64').toString('utf8')).card;
  const originalData = original.data ?? original.character ?? original;
  const note = (sourceField, reason) => unmapped.push({ sourceField, status: '未映射／待你补', reason });
  const set = (sources, target, value, put) => {
    if (typeof value !== 'string' || !value.trim()) return;
    put(value); mappedFields.push({ sourceFields: sources, targetField: target, status: '已映射原文', originalValue: value });
  };
  set(['name'], 'title', data.name, value => { card.title = value; });
  set(['name'], 'entities[1].name', data.name, value => { card.entities[1].name = value; });
  const profileSources = ['description', 'personality'].filter(key => typeof data[key] === 'string' && data[key].trim());
  set(profileSources, 'characters[0].profile', profileSources.map(key => data[key]).join('\n'), value => { card.characters[0].profile = value; });
  set(['scenario'], 'play.premise', data.scenario, value => { card.play.premise = value; });
  if (data.first_mes?.trim()) {
    if (/<\/?[a-z!][^>]*>|\{\{[^}]+\}\}/iu.test(data.first_mes))
      note('first_mes', '开场包含标签或宏，仅保留原件；请作者提供本作的纯正文。');
    else set(['first_mes'], 'initial.summary', data.first_mes, value => { card.initial.summary = value; });
  }
  const explanations = { character_book: '世界书的触发文本不等于已成立事实或人物知情；需作者逐条确认。',
    alternate_greetings: '备用开场没有自动变成本作首条开场。', mes_example: '示例对白不推断为人物目标或文风。',
    system_prompt: '原系统提示不自动变成本作世界原则。', post_history_instructions: '原历史后提示不自动注入新运行系统。',
    creator_notes: '作者说明保留原件，不自动成为故事设定。' };
  for (const [key, value] of Object.entries(data)) {
    if (['name', 'description', 'personality', 'scenario', 'first_mes', 'extensions'].includes(key) || !present(value)
      || key === 'character_book' && !present(originalData.character_book) && !value.entries?.length) continue;
    note(key, explanations[key] ?? '此字段没有八组骨架的确定等价位置；原内容完整保留。');
  }
  for (const [key, value] of Object.entries(data.extensions ?? {})) if (present(value) && key !== 'clean_room_mapping'
    && !(key === 'tavern_helper' && Object.keys(value).join(',') === 'scripts' && !value.scripts.length))
    note(`extensions.${key}`, '扩展、界面、变量或规则仅保留，不在工坊导入时执行。');
  for (const key of Object.keys(originalData)) if (!Object.hasOwn(data, key))
    note(`original.${key}`, '原卡字段未进入标准映射结果，完整保留于原件。');
  for (const [key, value] of Object.entries(originalData.extensions ?? {})) if (present(value) && !Object.hasOwn(data.extensions ?? {}, key))
    note(`original.extensions.${key}`, '原扩展没有八组骨架等价位置，完整保留于原件。');
  if (originalData !== original) for (const key of Object.keys(original)) if (!['data', 'character', 'spec', 'spec_version'].includes(key))
    note(`original.root.${key}`, '原容器附加字段仅保留，不自动成为本作设定。');
  for (const key of profileSources) if (/\{\{[^}]+\}\}/u.test(data[key]))
    note(`${key}.macros`, '人设原文保留，宏的宿主语义未映射，需作者确认或改写。');
  for (const item of mapped.agentAdaptationItems) note(`mapper.${item.id}:${item.kind}`, item.reason);
  if (mapped.cover) note('cover', '封面已保留；不生成场景、人物外观或新 UI。');
  for (const asset of mapped.assets ?? []) note(`asset:${asset.id}`, '包资源已按序留存，不运行也不猜测其叙事意义。');
  return { id, card, filled: new Set(), mappedFields, unmapped };
}

function view(row) {
  const result = preview(row);
  for (const group of result.groups) for (const field of group.fields) {
    const mapping = row.mappedFields.find(entry => entry.targetField === field.fieldId);
    if (mapping && !field.missing) field.source = `${field.value === mapping.originalValue ? '映射来源' : '在导入稿上修改，原映射来源'}：${mapping.sourceFields.join(' + ')}`;
  }
  return { ...result, mappedFields: row.mappedFields, unmapped: row.unmapped, canPublish: false,
    kind: 'import-draft', editable: typeof row.card.title === 'string' && typeof row.card.characters[0].profile === 'string',
    ...(row.importId ? { importId: row.importId, permission: row.permission } : {}) };
}

/** Workshop-only adapter. Source bytes/mapper output are kept outside editable Work. */
export function createWorkshopCardImportHost({ importRoot, installedDataRoot } = {}) {
  importRoot = desktop02WorkshopPath(importRoot, installedDataRoot, 'WORKSHOP_IMPORT_CONFIG');
  const proposals = new Map(), editing = new Map(); let publicationRegistry;
  const inspect = row => {
    const result = view(row);
    const published = publicationRegistry?.listPublished().find(entry => entry.ownerId === 'local-workspace' && entry.workId === row.card.id);
    return published ? { ...result, editable: false, published: { workId: published.workId, version: published.version } } : result;
  };
  const directoryFor = id => {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/u.test(id)) throw fail('WORKSHOP_IMPORT_ID', '需要已保存的导入稿 ID。');
    return join(importRoot, id);
  };
  const read = async id => {
    const directory = directoryFor(id), stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw fail('WORKSHOP_IMPORT_DRAFT', '导入稿不是普通目录。');
    for (const name of ['manifest.json', 'work.json', 'mapping.json']) {
      const stat = await fs.lstat(join(directory, name));
      if (!stat.isFile() || stat.isSymbolicLink()) throw fail('WORKSHOP_IMPORT_DRAFT', '导入稿缺少普通数据文件。');
    }
    const saved = JSON.parse(await fs.readFile(join(directory, 'manifest.json'), 'utf8'));
    if (saved.format !== 'workshop-import-draft@1' || saved.importId !== id || !permissions.includes(saved.permission))
      throw fail('WORKSHOP_IMPORT_DRAFT', '导入稿登记信息不匹配。');
    const row = { ...saved, id, filled: new Set(), card: JSON.parse(await fs.readFile(join(directory, 'work.json'), 'utf8')) };
    if (row.card.id !== saved.workId || !Array.isArray(row.mappedFields) || !Array.isArray(row.unmapped))
      throw fail('WORKSHOP_IMPORT_DRAFT', '导入稿作品或映射清单不匹配。');
    if (!['.png', '.json', '.charx'].includes(saved.extension)) throw fail('WORKSHOP_IMPORT_DRAFT', '导入稿原件类型不匹配。');
    const source = await fs.lstat(join(directory, `source${saved.extension}`));
    if (!source.isFile() || source.isSymbolicLink())
      throw fail('WORKSHOP_IMPORT_DRAFT', '导入稿原件缺失。');
    return row;
  };
  const editorFor = row => {
    if (!editing.has(row.importId)) {
      const options = { works: [{ workId: row.card.id, file: join(directoryFor(row.importId), 'work.json') }],
        recordRoot: join(directoryFor(row.importId), 'edits'), installedDataRoot };
      editing.set(row.importId, row.permission === 'graded' ? createWorkshopCardEditHost(options)
        : row.permission === 'all-inquiry' ? createWorkshopCardAllInquiryHost({ ...options, profileCount: 1 })
          : createWorkshopCardAutomaticHost(options));
    }
    return editing.get(row.importId);
  };
  const host = {
    bindPublicationRegistry(registry) {
      if (typeof registry?.listPublished !== 'function' || publicationRegistry && publicationRegistry !== registry)
        throw fail('WORKSHOP_IMPORT_CONFIG', '导入稿须绑定同一原作者作品登记。');
      publicationRegistry = registry;
    },
    async importCard(input) {
      inputKeys(input, ['fileName', 'base64']);
      const extension = extname(input.fileName).toLowerCase();
      if (!['.png', '.json', '.charx'].includes(extension)) throw fail('WORKSHOP_IMPORT_FORMAT', '仅支持 PNG、JSON、CHARX 卡片。');
      if (input.base64.length > 48 * 1024 * 1024)
        throw fail('WORKSHOP_IMPORT_BYTES', '上传字节过大或编码无效。');
      const bytes = Buffer.from(input.base64, 'base64');
      if (bytes.toString('base64') !== input.base64) throw fail('WORKSHOP_IMPORT_BYTES', '上传字节编码无效。');
      const mapped = extension === '.charx' ? importCharx(bytes) : mapCleanRoomCard({ input: bytes });
      if (typeof mapped.card.data.name !== 'string' || !mapped.card.data.name.trim()) throw fail('WORKSHOP_IMPORT_CARD', '原卡缺少人物名，不能当作真实角色卡导入。');
      const row = { ...adapt(mapped, randomUUID()), extension, bytes, mapped };
      proposals.set(row.id, row); return view(row);
    },
    async save(input) {
      inputKeys(input, ['proposalId', 'permission']);
      if (!permissions.includes(input.permission)) throw fail('WORKSHOP_IMPORT_PERMISSION', '请选择原三档许可。');
      const row = proposals.get(input.proposalId);
      if (!row) throw fail('WORKSHOP_IMPORT_STALE', '导入预览已失效。', 409);
      if (row.saved) return host.open({ importId: row.saved });
      if (row.saving) throw fail('WORKSHOP_IMPORT_SAVING', '导入稿正在保存，不重复写入。', 409);
      row.saving = true;
      try {
        await fs.mkdir(importRoot, { recursive: true });
        const importId = randomUUID(), directory = directoryFor(importId); await fs.mkdir(directory);
        const json = (name, value) => fs.writeFile(join(directory, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
        await fs.writeFile(join(directory, `source${row.extension}`), row.bytes, { flag: 'wx' });
        const { cover, assets = [], ...mapping } = row.mapped;
        await json('mapping.json', mapping);
        if (cover) await fs.writeFile(join(directory, 'cover.png'), cover.bytes, { flag: 'wx' });
        for (const [index, asset] of assets.entries()) await fs.writeFile(join(directory, `asset-${index}.bin`), asset.bytes, { flag: 'wx' });
        await json('work.json', row.card);
        await json('manifest.json', { format: 'workshop-import-draft@1', importId, workId: row.card.id,
          extension: row.extension, permission: input.permission, mappedFields: row.mappedFields, unmapped: row.unmapped,
          assets: assets.map((asset, index) => ({ sourceId: asset.id, fileName: `asset-${index}.bin`, mimeType: asset.mimeType })) });
        row.saved = importId; return host.open({ importId });
      } finally { row.saving = false; }
    },
    async open(input) { inputKeys(input, ['importId']); return inspect(await read(input.importId)); },
    async listImports(input) {
      inputKeys(input, []);
      let entries;
      try { entries = await fs.readdir(importRoot, { withFileTypes: true }); }
      catch (error) { if (error.code === 'ENOENT') return []; throw error; }
      return Promise.all(entries.map(async entry => {
        try {
          const result = inspect(await read(entry.name));
          return { importId: entry.name, title: result.card.title, pendingCount: result.pendingCount, state: result.published ? 'published' : 'draft',
            ...(result.published ? { version: result.published.version } : {}), editable: result.editable };
        } catch (error) { return { importId: entry.name, title: entry.name, state: 'missing', pendingCount: null,
          error: { code: error.code, message: error.message } }; }
      }));
    },
    async edit(input) {
      if (!input || Object.keys(input).sort().join(',') !== 'importId,input,method') throw fail('WORKSHOP_IMPORT_INPUT', '需要登记稿件与编辑方法。');
      const row = await read(input.importId);
      if (inspect(row).published) throw fail('WORKSHOP_CREATE_LOCKED', '此稿已发布，要修改请基于旧版新建版本。', 409);
      if (!view(row).editable || !methods[row.permission].includes(input.method)) throw fail('WORKSHOP_IMPORT_EDIT', '该稿尚缺人物设定或此操作不属于已选许可。');
      if (input.input?.workId !== undefined && input.input.workId !== row.card.id) throw fail('WORKSHOP_IMPORT_EDIT', '不能编辑另一张卡。');
      if (row.permission === 'automatic' && input.method === 'apply' && !['catchphrase', 'overwrite-large'].includes(input.input?.scenario))
        throw fail('WORKSHOP_IMPORT_EDIT', '单人导入骨架只开放口头禅与长文本 Mock。');
      return editorFor(row)[input.method](input.input);
    },
  };
  return Object.freeze(host);
}

export function createWorkshopCardImportRoutes({ host }) {
  return ['importCard', 'save', 'open', 'listImports', 'edit'].map(method => ({ method: 'POST', path: `/api/workshop-card-import/${method}`,
    async handler(request) {
      if (!request.headers.get('content-type')?.startsWith('application/json')) return Response.json({ ok: false,
        error: { code: 'WORKSHOP_IMPORT_MEDIA', message: '工坊导入请求须用 JSON。' } }, { status: 415 });
      try { return Response.json({ ok: true, value: await host[method](await request.json()) }, { headers: { 'cache-control': 'no-store' } }); }
      catch (error) { return Response.json({ ok: false, error: { code: error.code ?? 'WORKSHOP_IMPORT_FAILURE', message: error.message } }, { status: error.statusCode ?? 500 }); }
    } }));
}
