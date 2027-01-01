import { randomUUID } from 'node:crypto';
import { inspectExternal } from '../compatibility/external-chat-migration/index.mjs';
import { dependency, diagnose, fields, hostError, required } from './batch1-02-host-support.mjs';
import { absoluteRoot, checkedPath } from './rph-0.2-real-host-files.mjs';
import { createEngineConfigService } from './rph-0.2-engine-config-service.mjs';
import { commitChat, planChat, publishedTarget, validateWork } from './external-migration/chat.mjs';
import { assetScope, commitAsset, planAsset } from './external-migration/assets.mjs';

export const EXTERNAL_MIGRATION_ENDPOINT_02 = '/api/rph-0.2/external-migration';
const endpoint = EXTERNAL_MIGRATION_ENDPOINT_02;
const MiB = 1024 * 1024;
const queues = new Map();
const denied = () => hostError('MIGRATION_ACCESS', '当前连接未获迁移权限');
const expired = () => hostError('MIGRATION_INSPECTION_INVALID', '体检已过期、已使用或不属于当前实例，请重新体检');
const staleMemory = () => hostError('MIGRATION_MEMORY_STALE', '记忆交接已过期、已使用或存档已改变，请重新核对存档');
const invalid = message => hostError('MIGRATION_INPUT', message);
const oversized = () => hostError('MIGRATION_SIZE', '文件超过本次迁移的大小上限，请拆分文件后重试');
const coreErrors = new Set(['INPUT', 'ENCODING', 'EMPTY', 'JSON', 'NUMBER', 'DUPLICATE_KEY', 'DEPTH', 'UNSAFE_KEY',
  'CREDENTIAL', 'FORMAT', 'METADATA', 'MESSAGE', 'BRANCH', 'WORLDBOOK', 'REGEX', 'PRESET', 'AT_STATE', 'AT_CHECKPOINT_SIZE']);
const resolutions = { AT_STATE: '请核对作品版本与变量表，映射最新状态后再迁入。',
  AT_CHECKPOINT_SIZE: '展开状态超过 64 MiB，需宿主分批校验支持；本次未截断或导入。' };

function publicError(error) {
  const code = error?.code;
  if (['HOST_02_ACCESS', 'AUTH_REQUIRED'].includes(code)) return denied();
  if (coreErrors.has(code) || /^MIGRATION_[A-Z_]+$/.test(code) || ['HOST_02_INPUT', 'HOST_02_RETIRED', 'INPUT_INVALID'].includes(code)) {
    const safe = hostError(code, error.message);
    if (error.line) safe.line = error.line;
    if (resolutions[code]) safe.resolution = resolutions[code];
    return safe;
  }
  if (['ENGINE_CONFIG_STALE', 'WORKSHOP_COPY_STALE', 'SESSION_REVISION_STALE'].includes(code))
    return hostError('MIGRATION_TARGET_STALE', '目标已变化，请重新预览');
  if (['REAL_HOST_PATH', 'BACKUP_STRUCTURE', 'ENOENT', 'PACK_INVALID'].includes(code))
    return hostError('MIGRATION_TARGET', '作品、目标路径或存档绑定无效，请检查后重试');
  return hostError('MIGRATION_FAILED', '迁移操作未完成，请检查作品、存储空间和宿主状态');
}

function upload(input, limit) {
  fields(input, ['text', 'base64']);
  if (Object.keys(input).length !== 1) throw invalid('请提供文本或 Base64 字节，不能同时提供');
  if (typeof input.text === 'string') {
    if (Buffer.byteLength(input.text) > limit) throw oversized();
    if (!input.text.isWellFormed()) throw invalid('上传文本含无效 Unicode 字符');
    return Buffer.from(input.text);
  }
  const value = input.base64;
  if (typeof value !== 'string' || !value.length) throw invalid('请提供非空标准 Base64');
  if (value.length > Math.ceil(limit / 3) * 4) throw oversized();
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length > limit) throw oversized();
  if (bytes.toString('base64') !== value) throw invalid('文件不是标准 Base64');
  return bytes;
}

function clip(value, max = 256) {
  return typeof value === 'string' ? value.slice(0, max).toWellFormed() : '';
}

function page(input, rows, project) {
  const { offset = 0, limit = 20 } = input;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50)
    throw invalid('offset 须为非负整数，limit 须为 1–50');
  const items = rows.slice(offset, offset + limit).map(project);
  return { offset, total: rows.length, items, nextOffset: offset + limit < rows.length ? offset + limit : null };
}

function excerpt(text) {
  return { text: clip(text, 2048), truncated: typeof text === 'string' && text.length > 2048 };
}

function preview(input, inspected) {
  if (inspected.kind === 'chat') {
    const branch = inspected.branches.find(b => b.id === (input.branchId ?? inspected.activeBranchId));
    if (!branch) throw invalid('没有此分支');
    return page(input, branch.messages, row => ({ floor: row.floor, role: row.role, name: clip(row.name),
      ...excerpt(row.content), alternatives: Math.max(0, (row.swipes?.length ?? 0) - 1), selected: row.swipeId }));
  }
  if ('branchId' in input) throw invalid('资产不含聊天分支');
  const { asset } = inspected;
  const rows = asset.worldbook?.entries ?? asset.regexScripts ?? asset.preset.prompts;
  return page(input, rows, row => ({ name: clip(row.scriptName ?? row.name ?? row.comment ?? row.identifier),
    ...excerpt(asset.regexScripts ? row.findRegex : row.content), ...(asset.regexScripts ? { replacement: clip(row.replaceString, 2048) } : {}) }));
}

function summary(inspected) {
  const { warnings, unsupported, ...report } = inspected.report;
  const compact = list => list.slice(0, 100).map(({ code, message, count, at }) => ({ code: clip(code, 128), message: clip(message),
    count, ...(at?.line ? { line: at.line } : {}) }));
  const branches = (inspected.branches ?? []).map(b => ({ branchId: b.id, parentId: b.parentId, name: clip(b.metadata.name),
    forkFloor: b.forkFloor, floorCount: b.messages.length }));
  if (branches.length > 256 || branches.some(b => b.branchId.length > 256)) throw invalid('单次最多 256 个分支，分支标识限 256 字');
  return { kind: inspected.kind, branches, activeBranchId: inspected.activeBranchId ?? null,
    report: { ...report, warnings: compact(warnings), unsupported: compact(unsupported),
      omittedDiagnostics: Math.max(0, warnings.length - 100) + Math.max(0, unsupported.length - 100) } };
}

function serial(key, run) {
  const task = (queues.get(key) ?? Promise.resolve()).then(run);
  const tail = task.then(() => undefined, () => undefined);
  queues.set(key, tail);
  void tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return task;
}

// 在 bootstrap-runtimes 内绑定现有管理锁。已持锁的切换必须调用内层管理 owner，
// 不能重入外层 sessionManagement.switchBranch 再次争用同一把锁。
export function createMigrationSessionBatch02({ managing, check, managementOwner, retireSession }) {
  return async ({ workId }, write) => {
    check();
    if (managing.has(workId)) throw hostError('MIGRATION_BUSY', '作品正在管理存档，请稍后重试');
    managing.add(workId);
    try {
      return await write({ readActive: managementOwner.readActive, async switchBranch(input) {
        const previous = await managementOwner.readActive({ workId });
        if (previous && await retireSession(previous) !== true) throw hostError('MIGRATION_BUSY', '原会话仍在写入，请稍后重试');
        check();
        return managementOwner.switchBranch(input);
      } });
    } finally { managing.delete(workId); }
  };
}

export async function createExternalMigrationService02({ dataRoot, workspaceId, assertAccess, assertUserConfirmation,
  instanceId, assertRequest, stShell, stCharactersRoot, readStTarget, agentStoreFor, sessionManagement, workingCards, engineConfig, withSessionBatch,
  importMemory, rebuildMemory, onDiagnostic, now = Date.now, ttlMs = 600000, maxInspections = 8,
  maxFileBytes = 16 * MiB, maxTotalBytes = 32 * MiB } = {}) {
  dataRoot = await checkedPath(absoluteRoot(dataRoot));
  required(workspaceId, 'workspaceId'); dependency(assertAccess, '迁移授权'); dependency(assertUserConfirmation, '用户确认');
  if (![ttlMs, maxInspections, maxFileBytes, maxTotalBytes].every(n => Number.isSafeInteger(n) && n > 0)) throw invalid('体检配额必须为正整数');
  const ports = { dataRoot, workspaceId, stShell, readStTarget: readStTarget ?? (stCharactersRoot && publishedTarget(dataRoot, stCharactersRoot)),
    agentStoreFor, sessionManagement, workingCards, engineConfig: engineConfig ?? createEngineConfigService({ dataRoot }) };
  const inspections = new Map(), handoffs = new Map(), pending = new Set();
  const queue = process.platform === 'win32' ? dataRoot.toLowerCase() : dataRoot;
  let retired = false;
  function active() { if (retired) throw hostError('HOST_02_RETIRED', '迁移服务已关闭'); }
  async function authorize(method, scope = {}) {
    active();
    let allowed;
    try { allowed = await assertAccess(`migration.${method}`, { workspaceId, ...scope }); }
    catch (error) { diagnose(onDiagnostic, error); throw denied(); }
    if (allowed !== true) throw denied();
    active();
  }
  async function confirm(input, decision) {
    const { confirmation } = input;
    const proposalId = decision.planId ?? decision.handoffId;
    if (input.confirmed !== true || typeof confirmation !== 'string' || !confirmation.trim() ||
        await assertUserConfirmation(structuredClone({ workspaceId, ...decision, confirmation, proposalId })) !== true)
      throw hostError('MIGRATION_CONFIRMATION', '需要用户明确确认本次操作');
    active();
  }
  function purge() {
    const time = now();
    for (const map of [inspections, handoffs]) for (const [id, row] of map) if (row.expiresAt <= time) map.delete(id);
  }
  const timer = setInterval(purge, Math.min(ttlMs, 60000)); timer.unref();
  function get(id) {
    purge();
    const row = inspections.get(id);
    if (!row) throw expired();
    return row;
  }
  function inspect(input) {
    const bytes = upload(input, Math.min(maxFileBytes, maxTotalBytes));
    const inspected = inspectExternal(bytes), dto = summary(inspected);
    const inspectionId = randomUUID(), expiresAt = now() + ttlMs;
    purge();
    let size = bytes.length;
    for (const entry of inspections.values()) size += entry.bytes;
    while (inspections.size >= maxInspections || size > maxTotalBytes) {
      const oldest = inspections.keys().next().value;
      size -= inspections.get(oldest).bytes; inspections.delete(oldest);
    }
    inspections.set(inspectionId, { inspected, expiresAt, bytes: bytes.length });
    return { inspectionId, expiresAt, bytes: bytes.length, ...dto };
  }
  async function memory(method, input) {
    const previewOnly = method === 'previewMemory';
    fields(input, previewOnly ? ['handoffId', 'offset', 'limit'] : ['handoffId', 'action', 'confirmed', 'confirmation']);
    purge();
    const item = handoffs.get(input.handoffId);
    if (!item) throw staleMemory();
    const { scope, memory, store, fence } = item;
    const action = memory.canRebuild ? 'rebuild' : 'import';
    const check = async () => {
      await authorize(method, scope);
      try {
        if (await agentStoreFor(scope) !== store || !store.isCurrent(fence) || item.expiresAt <= now()) throw staleMemory();
      } catch (error) {
        if (['ENOENT', 'SAVE_INVALID', 'SESSION_NOT_FOUND'].includes(error.code)) throw staleMemory();
        throw error;
      }
    };
    await check();
    if (previewOnly) return { action, sessionId: scope.sessionId, ...page(input, memory.suggestions,
      row => ({ floor: row.floor ?? null, ...excerpt(row.text) })) };
    if (input.action !== action) throw invalid('记忆操作与来源摘要状态不匹配');
    const execute = action === 'import' ? importMemory : rebuildMemory;
    if (!execute) throw hostError(action === 'import' ? 'MIGRATION_MEMORY_IMPORT_UNAVAILABLE' : 'MIGRATION_MEMORY_REBUILD_UNAVAILABLE',
      action === 'import' ? '宿主尚未提供摘要导入端口' : '宿主尚未提供长期记忆补建端口');
    await confirm(input, { kind: 'migration-memory', action, scope, handoffId: input.handoffId, count: memory.suggestions.length });
    await check();
    handoffs.delete(input.handoffId);
    let accepted;
    try {
      accepted = await execute({ scope: structuredClone(scope), fence, handoffId: input.handoffId,
        ...(action === 'import' ? { suggestions: structuredClone(memory.suggestions) } : {}) });
    } catch (error) { diagnose(onDiagnostic, error); }
    if (accepted !== true) throw hostError('MIGRATION_MEMORY_UNCONFIRMED', '执行端未确认受理，请先核对记忆库');
    return { sessionId: scope.sessionId, action, status: 'accepted' };
  }
  async function dispatch(method, input) {
    if (method === 'inspect') return inspect(input);
    if (method === 'confirmMemory' || method === 'previewMemory') return memory(method, input);
    if (method === 'preview') {
      fields(input, ['inspectionId', 'branchId', 'offset', 'limit']);
      return preview(input, get(input.inspectionId).inspected);
    }
    const chat = method === 'planChat' || method === 'commitChat';
    const planning = method === 'planChat' || method === 'planAsset';
    fields(input, planning ? chat ? ['inspectionId', 'runtimeId', 'workId', 'sessionId'] : ['inspectionId', 'name', 'scope', 'enabled']
      : ['inspectionId', 'planId', 'confirmed', 'confirmation']);
    const row = get(input.inspectionId);
    if (row.inspected.kind !== (chat ? 'chat' : 'asset')) throw invalid('体检类型与操作不一致');
    if (planning) {
      const target = chat ? validateWork(input) : assetScope(input.scope);
      await authorize(method, target);
      const prepared = chat ? await planChat(ports, row.inspected, input) : await planAsset(ports, row.inspected, input);
      const planId = randomUUID();
      get(input.inspectionId).proposal = { ...prepared, planId, target };
      return structuredClone({ planId, ...prepared.view });
    }
    const proposal = row.proposal;
    if (!proposal || proposal.planId !== input.planId) throw hostError('MIGRATION_PLAN_INVALID', '预览不存在或已被替换，请重新预览');
    const recheck = async () => { await authorize(method, proposal.target); get(input.inspectionId); };
    await recheck();
    await confirm(input, { kind: chat ? 'migration-chat' : 'migration-asset', inspectionId: input.inspectionId,
      planId: proposal.planId, ...proposal.view });
    await recheck();
    if (!chat) {
      const value = await commitAsset(ports, row.inspected, proposal);
      inspections.delete(input.inspectionId);
      return value;
    }
    const write = (manager = sessionManagement) => commitChat({ ...ports, sessionManagement: manager }, row.inspected, proposal, recheck);
    const { result, handoffs: issued } = await (withSessionBatch ? withSessionBatch({ ...proposal.target }, write) : write());
    inspections.delete(input.inspectionId);
    for (const item of issued) handoffs.set(item.handoffId, { ...item, expiresAt: now() + ttlMs });
    while (handoffs.size > 256) handoffs.delete(handoffs.keys().next().value);
    return result;
  }
  const methods = ['inspect', 'preview', 'planChat', 'commitChat', 'planAsset', 'commitAsset', 'previewMemory', 'confirmMemory'];
  function invoke(path, method, input = {}) {
    const task = (async () => {
      try {
        if (endpoint !== path || !methods.includes(method)) throw invalid('未知迁移操作');
        return await serial(queue, async () => {
          await authorize(method);
          return dispatch(method, input);
        });
      } catch (error) { diagnose(onDiagnostic, error); throw publicError(error); }
    })();
    pending.add(task); void task.then(() => pending.delete(task), () => pending.delete(task));
    return task;
  }
  async function http(request, response) {
    const send = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      response.end(JSON.stringify(body));
    };
    try {
      if (!instanceId || !assertRequest) throw denied();
      let principal;
      try { principal = await assertRequest(request); } catch { throw denied(); }
      if (!principal) throw denied();
      const origin = `${request.socket?.encrypted ? 'https' : 'http'}://${request.headers.host}`;
      if (request.headers['sec-fetch-site'] === 'cross-site' || request.headers.origin && request.headers.origin !== origin) throw denied();
      if (request.method !== 'POST' || !/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) throw invalid('需要 JSON POST');
      let size = 0; const chunks = [];
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 24 * MiB) { request.resume(); throw oversized(); }
        chunks.push(chunk);
      }
      let body;
      try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
      catch { throw invalid('请求必须为有效 UTF-8 JSON'); }
      fields(body, ['instanceId', 'method', 'input']);
      if (body.instanceId !== instanceId) throw denied();
      send(200, { ok: true, value: await invoke(endpoint, body.method, body.input) });
    } catch (cause) {
      const error = publicError(cause);
      send(error.code === 'MIGRATION_ACCESS' ? 403 : error.code === 'MIGRATION_SIZE' ? 413 : 400,
        { ok: false, error: { ...error, message: error.message } });
    }
  }
  const externalMigration = Object.freeze({ endpoint, methods: [...methods], maxFileBytes: Math.min(maxFileBytes, maxTotalBytes),
    memoryExecution: Object.freeze({ import: Boolean(importMemory), rebuild: Boolean(rebuildMemory) }) });
  return Object.freeze({ invoke, bootstrap: { externalMigration },
    handler(request, response) {
      if (new URL(request.url, 'http://localhost').pathname !== endpoint) return false;
      return http(request, response);
    },
    async retire() { retired = true; clearInterval(timer); await Promise.allSettled([...pending]); inspections.clear(); handoffs.clear(); },
  });
}
