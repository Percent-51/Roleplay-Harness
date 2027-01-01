import * as fs from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { validateWork } from '../../../../cooperative-rp-runtime/work.mjs';
import { publishedVersionHistory } from './workshop-version-history.mjs';
import { desktop02WorkshopPath } from '../../../../desktop-release/installer02/data-root.mjs';

const fail = (code, message, statusCode = 400) => Object.assign(new Error(message), { code, statusCode });
const keys = (input, names) => {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== names.length
    || names.some(key => typeof input[key] !== 'string' || !input[key].trim())) throw fail('WORKSHOP_CREATE_INPUT', '需要准确的提议标识与非空输入。');
};
const label = path => path.map((key, i) => typeof key === 'number' ? `[${key}]` : `${i ? '.' : ''}${key}`).join('');
const readAt = (value, path) => path.reduce((row, key) => row[key], value);
const field = (path, title, editable = false) => ({ path, fieldId: label(path), title, editable });
const groups = [
  { id: 'identity', title: '作品身份', fields: [field(['formatVersion'], '格式版本'), field(['id'], '作品 ID'), field(['version'], '作品版本'), field(['title'], '作品名', true)] },
  { id: 'play', title: '玩家与玩法', fields: [field(['play', 'premise'], '一句话玩法', true), field(['play', 'playerEntityId'], '玩家 ID')] },
  { id: 'entities', title: '实体目录', fields: [0, 1, 2].flatMap(i => [field(['entities', i, 'id'], `${['玩家', '主角', '地点'][i]} ID`),
    field(['entities', i, 'name'], `${['玩家', '主角', '地点'][i]}名称`, true), field(['entities', i, 'kind'], `${['玩家', '主角', '地点'][i]}类型`)]) },
  { id: 'characters', title: '人物档案', fields: [field(['characters', 0, 'id'], '人物 ID'), field(['characters', 0, 'profile'], '人物设定', true),
    field(['characters', 0, 'goals', 0], '人物自主目标', true), field(['characters', 0, 'initialState', 'locationId'], '人物开场地点 ID'),
    field(['characters', 0, 'initialState', 'condition'], '人物开场状态', true)] },
  { id: 'facts', title: '已成立事实', fields: [field(['facts'], '事实与知情范围')] },
  { id: 'principles', title: '世界原则', fields: [field(['principles', 0], '判断原则', true)] },
  { id: 'initial', title: '开场现场', fields: [field(['initial', 'time'], '起始分钟'), field(['initial', 'locationId'], '开场地点 ID'),
    field(['initial', 'present', 0], '在场人物 ID'), field(['initial', 'summary'], '开场正文', true)] },
  { id: 'narrative', title: '正文写法', fields: [field(['narrative', 'style'], '文风', true), field(['narrative', 'viewpoint'], '视角')] },
];
const fields = groups.flatMap(row => row.fields);
const editable = new Map(fields.filter(row => row.editable).map(row => [row.fieldId, row]));

// Extraction-only Mock. Missing story material stays null; no sample lore,
// reasonable-sounding biography, fallback opening or template is inserted.
function mockSkeleton(text) {
  const values = new Map();
  for (const line of text.split(/\r?\n/u)) {
    const match = /^([^：:]+)[：:]\s*(.*)$/u.exec(line.trim());
    if (match) values.set(match[1].trim(), match[2].trim() || null);
  }
  const get = name => values.get(name) ?? null;
  const idea = text.split(/\r?\n/u).find(row => /我想做一个/u.test(row))?.trim() ?? null;
  const main = get('主角') ?? /主角是\s*([^，。\r\n]+?)(?:的故事|[，。]|$)/u.exec(text)?.[1]?.trim() ?? null;
  return { formatVersion: 1, id: 'workshop-' + randomUUID(), version: '0.1.0', title: get('作品名'),
    play: { premise: get('一句话玩法') ?? idea, playerEntityId: 'player' },
    entities: [{ id: 'player', name: get('玩家'), kind: 'person' }, { id: 'main', name: main, kind: 'person' },
      { id: 'opening-place', name: get('开场地点'), kind: 'place' }],
    characters: [{ id: 'main', profile: get('人物设定'), goals: [get('人物目标')],
      initialState: { locationId: 'opening-place', condition: get('开场状态') } }],
    facts: [], principles: [get('原则')],
    initial: { time: 0, locationId: 'opening-place', present: ['main'], summary: get('开场正文') },
    narrative: { style: get('文风'), viewpoint: 'player' } };
}
function checkDraft(card) {
  const skeleton = mockSkeleton('');
  const walk = (value, expected, path = []) => {
    const id = label(path);
    if (editable.has(id)) {
      if (value !== null && (typeof value !== 'string' || !value.trim())) throw fail('WORKSHOP_CREATE_DRAFT', `${id} 须为内容或真实空值。`);
      return;
    }
    if (id === 'id') {
      if (typeof value !== 'string' || !/^workshop-[a-f0-9-]{36}$/u.test(value)) throw fail('WORKSHOP_CREATE_DRAFT', '草稿作品 ID 不匹配。');
    } else if (id === 'version') {
      if (value !== '0.1.0' && !(typeof value === 'string' && /^v[1-9]\d*$/u.test(value) && Number.isSafeInteger(Number(value.slice(1)))))
        throw fail('WORKSHOP_CREATE_DRAFT', '草稿须使用原版本或明确的 vN 版本号。');
    } else if (expected && typeof expected === 'object') {
      if (!value || typeof value !== 'object' || Array.isArray(value) !== Array.isArray(expected)
        || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(Object.keys(expected).sort()))
        throw fail('WORKSHOP_CREATE_DRAFT', `${id || '作品'} 须严格保持八组最小骨架。`);
      for (const key of Object.keys(expected)) walk(value[key], expected[key], [...path, Array.isArray(expected) ? Number(key) : key]);
    } else if (value !== expected) throw fail('WORKSHOP_CREATE_DRAFT', `${id} 不是当前骨架的结构字段。`);
  };
  walk(card, skeleton);
}
function preview(row) {
  checkDraft(row.card);
  const views = groups.map(group => ({ id: group.id, title: group.title, fields: group.fields.map(spec => {
    const value = readAt(row.card, spec.path), optional = spec.fieldId === 'facts';
    const missing = value === null || optional && value.length === 0;
    return { fieldId: spec.fieldId, title: spec.title, editable: spec.editable, value, missing, optional,
      before: row.baseCard ? readAt(row.baseCard, spec.path) : '未填写', source: missing ? optional ? '待补' : '待你填' : row.filled.has(spec.fieldId) ? '你补充的内容' : row.baseCard ? `基于 ${row.base.version}` : spec.editable ? '来自你的描述' : '骨架生成' };
  }) }));
  const pending = views.flatMap(group => group.fields).filter(field => field.missing);
  const required = pending.filter(field => !field.optional);
  let validationError = null;
  if (!required.length) try { validateWork(row.card); } catch (error) { validationError = { code: error.code, message: error.message }; }
  return { proposalId: row.id, provider: 'mock', card: structuredClone(row.card), groups: views, pendingCount: pending.length,
    requiredCount: required.length, pendingFields: pending.map(field => field.fieldId), canPublish: required.length === 0 && !validationError,
    requiredFields: required.map(field => ({ fieldId: field.fieldId, title: field.title })),
    validationError, published: row.target ?? null, ...(row.base ? { base: row.base } : {}) };
}

/** New-card workshop: original author registry and runtime owner publish it.
 * Draft envelope/preview metadata never become runtime Work fields. */
export function createWorkshopCardCreateHost({ draftRoot, installedDataRoot, owner, importHost, startFreshGame } = {}) {
  draftRoot = desktop02WorkshopPath(draftRoot, installedDataRoot, 'WORKSHOP_CREATE_CONFIG');
  if (typeof owner?.publishAuthor !== 'function' || !owner.authorRegistry) throw new TypeError('需要 D/E 盘草稿目录和启用作者作品登记的原 owner。');
  const proposals = new Map();
  const blocked = owner.legacyLwUnavailable;
  const requirePublication = () => { if (blocked) throw fail(blocked.code, blocked.message, 409); };
  const viewDraft = row => {
    const result = preview(row);
    return blocked ? { ...result, canPublish: false, publicationBlock: blocked } : result;
  };
  if (startFreshGame !== undefined && typeof startFreshGame !== 'function') throw new TypeError('新开一局须有原工坊fresh-play接点');
  if (importHost) importHost.bindPublicationRegistry(owner.authorRegistry);
  const publishedRows = () => owner.authorRegistry.listPublished().filter(row => row.ownerId === 'local-workspace' && /^workshop-/u.test(row.workId));
  const syncPublished = row => {
    const rows = publishedRows().filter(entry => entry.workId === row.card.id);
    const saved = rows.find(entry => entry.version === row.card.version)
      ?? (row.card.version === '0.1.0' ? rows.find(entry => entry.version === 'v1') : undefined);
    if (saved) {
      row.card = JSON.parse(saved.exportText);
      row.target = owner.authorRegistry.confirmed('local-workspace', saved.confirmationId);
    }
  };
  const inspect = row => { syncPublished(row); return viewDraft(row); };
  const withBase = saved => ({ ...(saved.base ? { base: saved.base,
    baseCard: owner.authorRegistry.readBase('local-workspace', saved.base.workId, saved.base.version) } : {}) });
  const rowFor = input => {
    const row = proposals.get(input.proposalId);
    if (!row) throw fail('WORKSHOP_CREATE_STALE', '这份骨架已失效，请重新生成或读取已保存草稿。', 409);
    return row;
  };
  const unlocked = row => { syncPublished(row); if (row.publishing || row.target) throw fail('WORKSHOP_CREATE_LOCKED', '作品正在保存或已发布；要修改请基于旧版新建版本。', 409); };
  const readDraft = async file => {
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    if (saved.format !== 'workshop-card-draft@1' || typeof saved.text !== 'string'
      || !Array.isArray(saved.filled) || saved.filled.some(id => !editable.has(id))) throw fail('WORKSHOP_CREATE_DRAFT', '草稿格式不匹配。');
    checkDraft(saved.card);
    if (saved.base && (saved.base.workId !== saved.card.id || typeof saved.base.version !== 'string')) throw fail('WORKSHOP_CREATE_DRAFT', '草稿的基于版本不匹配。');
    return saved;
  };
  return Object.freeze({
    async listDrafts(input) {
      keys(input, []);
      let entries;
      try { entries = await fs.readdir(draftRoot, { withFileTypes: true }); }
      catch (error) { if (error.code === 'ENOENT') return []; throw error; }
      const rows = [];
      for (const entry of entries.filter(row => /\.json$/iu.test(row.name)).sort((a, b) => a.name.localeCompare(b.name))) {
        const fileName = entry.name, draftId = fileName.slice(0, -5);
        try {
          if (!entry.isFile() || entry.isSymbolicLink() || !/^[a-f0-9-]{36}$/u.test(draftId))
            throw fail('WORKSHOP_CREATE_DRAFT', '此位置不是可读取的普通工坊草稿。');
          const saved = await readDraft(join(draftRoot, fileName));
          const view = inspect({ id: draftId, card: saved.card, filled: new Set(saved.filled), ...withBase(saved) });
          const pending = view.groups.flatMap(group => group.fields).filter(field => field.missing);
          const first = pending.find(field => !field.optional) ?? pending[0];
          rows.push({ draftId, fileName, workId: saved.card.id, savedAt: (await fs.stat(join(draftRoot, fileName))).mtime.toISOString(), title: view.card.title ?? '未命名草稿', version: view.card.version, published: view.published,
            state: view.validationError ? 'missing' : view.canPublish ? 'publishable' : 'draft',
            pendingCount: view.pendingCount, requiredCount: view.requiredCount, firstPendingField: first?.fieldId ?? null,
            ...(view.validationError ? { error: view.validationError } : {}) });
        } catch (error) {
          rows.push({ draftId, fileName, title: fileName, state: 'missing', pendingCount: null, requiredCount: null,
            firstPendingField: null, error: { code: error.code ?? 'WORKSHOP_CREATE_DRAFT', message: error.message } });
        }
      }
      return rows;
    },
    async generate(input) {
      keys(input, ['text']); const row = { id: randomUUID(), text: input.text, card: mockSkeleton(input.text), filled: new Set() };
      proposals.set(row.id, row); return viewDraft(row);
    },
    async preparePublication(input) {
      keys(input, ['proposalId']); const row = rowFor(input); syncPublished(row);
      if (!blocked && !row.target) { unlocked(row); if (row.card.version === '0.1.0') row.card.version = 'v1'; }
      return inspect(row);
    },
    async publicationCapabilities(input) {
      keys(input, []);
      return { canPublishImports: !blocked && !!importHost, canStartNew: !blocked && !!startFreshGame };
    },
    async listPublished(input) {
      keys(input, []);
      const rows = publishedRows(), history = publishedVersionHistory(rows);
      return rows.map((row, index) => ({ workId: row.workId, version: row.version, title: JSON.parse(row.exportText).title, ...history[index],
        listed: owner.authorRegistry.isListed(row.workId),
        readOnly: true, target: owner.authorRegistry.confirmed('local-workspace', row.confirmationId) }));
    },
    async setAvailability(input) {
      keys(input, ['workId', 'state']); requirePublication();
      return owner.authorRegistry.setAvailability({ ownerId: 'local-workspace', ...input });
    },
    async startPublishedGame(input) {
      keys(input, ['workId', 'version']); requirePublication();
      const work = owner.authorRegistry.readBase('local-workspace', input.workId, input.version);
      owner.authorRegistry.assertListed(input.workId);
      if (!startFreshGame) throw fail('WORKSHOP_PLAY_PORT_REQUIRED', '此工坊尚未接入新建会话，已有试玩仍可继续。', 409);
      return startFreshGame({ work });
    },
    async readPublished(input) {
      keys(input, ['workId', 'version']);
      const card = owner.authorRegistry.readBase('local-workspace', input.workId, input.version);
      const row = { id: randomUUID(), text: '', card, filled: new Set() }; proposals.set(row.id, row); return inspect(row);
    },
    async newVersion(input) {
      keys(input, ['workId', 'version']);
      const baseCard = owner.authorRegistry.readBase('local-workspace', input.workId, input.version); checkDraft(baseCard);
      const versions = publishedRows().filter(row => row.workId === input.workId).map(row => /^v[1-9]\d*$/u.test(row.version) ? Number(row.version.slice(1)) : 0);
      const card = structuredClone(baseCard); card.version = 'v' + (Math.max(0, ...versions) + 1);
      const row = { id: randomUUID(), text: '', card, filled: new Set(), base: { workId: input.workId, version: input.version }, baseCard };
      proposals.set(row.id, row); return inspect(row);
    },
    async loadImportedDraft(input) {
      keys(input, ['importId']);
      if (!importHost) throw fail('WORKSHOP_CREATE_IMPORT_PORT', '此工坊未接入导入草稿发布。', 409);
      const imported = await importHost.open(input);
      const row = { id: randomUUID(), text: `导入稿 ${input.importId}`, card: imported.card, filled: new Set() };
      proposals.set(row.id, row); syncPublished(row);
      if (!row.target && row.card.version === '0.1.0') row.card.version = 'v1';
      return inspect(row);
    },
    async fill(input) {
      keys(input, ['proposalId', 'fieldId', 'value']); const row = rowFor(input); unlocked(row);
      const spec = editable.get(input.fieldId);
      if (!spec) throw fail('WORKSHOP_CREATE_FIELD', '只能填写预览中开放的文本字段。');
      const target = readAt(row.card, spec.path.slice(0, -1)); target[spec.path.at(-1)] = input.value.trim();
      row.filled.add(spec.fieldId); return viewDraft(row);
    },
    async saveDraft(input) {
      keys(input, ['proposalId']); const row = rowFor(input); unlocked(row);
      await fs.mkdir(draftRoot, { recursive: true }); const draftId = randomUUID();
      const data = { format: 'workshop-card-draft@1', text: row.text, card: row.card, filled: [...row.filled], ...(row.base ? { base: row.base } : {}) };
      await fs.writeFile(join(draftRoot, draftId + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
      return { saved: true, draftId, kind: 'draft', pendingCount: preview(row).pendingCount };
    },
    async loadDraft(input) {
      keys(input, ['draftId']);
      if (!/^[a-f0-9-]{36}$/u.test(input.draftId)) throw fail('WORKSHOP_CREATE_INPUT', '需要准确的已保存草稿 ID。');
      const saved = await readDraft(join(draftRoot, input.draftId + '.json'));
      const row = { id: randomUUID(), text: saved.text, card: saved.card, filled: new Set(saved.filled), ...withBase(saved) };
      proposals.set(row.id, row); return inspect(row);
    },
    async publish(input) {
      keys(input, ['proposalId']); const row = rowFor(input);
      if (row.target) return structuredClone(row.target);
      if (row.publishing) return row.publishing;
      requirePublication();
      const view = preview(row);
      if (!view.canPublish) throw Object.assign(fail('WORKSHOP_CREATE_INCOMPLETE', `还缺 ${view.requiredCount} 处必填内容；请补齐后再发布。`, 409), { fields: view.requiredFields });
      const work = row.card;
      const task = owner.publishAuthor({ ownerId: 'local-workspace', confirmationId: row.id,
        workId: work.id, version: work.version, exportText: JSON.stringify(work, null, 2) + '\n' });
      row.publishing = task;
      try { row.target = await task; return structuredClone(row.target); } finally { row.publishing = null; }
    },
    async publicationOutcome(input) {
      keys(input, ['proposalId']); const row = rowFor(input);
      const target = owner.authorRegistry.confirmed('local-workspace', row.id);
      if (target) row.target = target;
      return { proposalId: row.id, state: target ? 'published' : 'unknown', ...(target ? { target } : {}) };
    },
  });
}
export function createWorkshopCardCreateRoutes({ host }) {
  return ['generate', 'fill', 'saveDraft', 'loadDraft', 'publish', 'publicationOutcome', 'listDrafts', 'preparePublication', 'listPublished', 'readPublished', 'newVersion', 'loadImportedDraft', 'publicationCapabilities', 'setAvailability', 'startPublishedGame'].map(method => ({
    method: 'POST', path: `/api/workshop-card-create/${method}`,
    async handler(request) {
      if (!request.headers.get('content-type')?.startsWith('application/json')) return Response.json({ ok: false,
        error: { code: 'WORKSHOP_CREATE_MEDIA', message: '工坊请求须使用 JSON。' } }, { status: 415 });
      try { return Response.json({ ok: true, value: await host[method](await request.json()) }, { headers: { 'cache-control': 'no-store' } }); }
      catch (error) { return Response.json({ ok: false, error: { code: error.code ?? 'WORKSHOP_CREATE_FAILURE', message: error.message, ...(error.fields ? { fields: error.fields } : {}) } }, { status: error.statusCode ?? 500 }); }
    },
  }));
}

// Pure eight-group construction/inspection; importing adds no author write port.
export const workshopCardDraftPrimitives = Object.freeze({ mockSkeleton, preview });
