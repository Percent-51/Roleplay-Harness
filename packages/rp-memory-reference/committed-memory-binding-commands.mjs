/**
 * rp-memory-reference / committed-memory-binding-commands：
 * 显式记忆操作清单的严格解析与薄执行器。
 *
 * 只组合 workflow/binding；不拥有 store、不写文件、不执行输入中的函数/路径。
 * 保存与关闭重开由调用方 context 提供，store 生命周期仍归原 CLI。
 */

import { types as utilTypes } from 'node:util';

import { isNonEmptyString, isPlainObject } from './source-index.mjs';

export const MEMORY_COMMANDS_SCHEMA_VERSION = 'committed-memory-binding-commands@1';
export const MEMORY_COMMANDS_MAX = 64;

const LIST_KEYS = new Set(['schemaVersion', 'commands']);
const COMMAND_KEYS = new Map([
  ['candidate', new Set(['op', 'name', 'edit'])],
  ['preview', new Set(['op', 'candidate', 'roles'])],
  ['query', new Set(['op', 'roles'])],
  ['apply', new Set(['op', 'candidate'])],
  ['save', new Set(['op', 'version'])],
  ['reopen', new Set(['op', 'version', 'roles'])],
  ['recap-generate', new Set(['op', 'name', 'epochId', 'recapId', 'sourceRefs'])],
  ['recap-save', new Set(['op', 'name'])],
  ['recap-read', new Set(['op', 'name'])]
]);
const EDIT_KEYS = new Set(['selections', 'relations', 'strategyVersion']);
const SELECTION_KEYS = new Set(['sourceId', 'requestId']);
const ROLE_KEYS = new Set(['key', 'observerId', 'query', 'budget', 'recaps']);
const ROLE_RECAP_KEYS = new Set(['name', 'score']);
const REF_KEYS = new Set(['instanceId', 'branchId', 'sourceId', 'revision']);
const OBSERVER_IDS = new Set(['yi', 'bing']);
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export class CommittedMemoryCommandsError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'CommittedMemoryCommandsError';
    this.code = code;
    this.detail = detail;
  }
}

function fail(detail) {
  throw new CommittedMemoryCommandsError('committed_memory_commands_invalid', detail);
}

function failCode(code, detail = '') {
  throw new CommittedMemoryCommandsError(code, detail);
}

function field(value, key) {
  if (value === null || typeof value !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor === undefined ? undefined : descriptor.value;
}

function assertDataObject(value, detail) {
  if (utilTypes.isProxy(value)) fail(`${detail}.proxy`);
  if (!isPlainObject(value)) fail(detail);
  if (Object.getOwnPropertySymbols(value).length !== 0) fail(`${detail}.symbol`);
  for (const key of Object.getOwnPropertyNames(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
      fail(`${detail}.${key}.accessor`);
    }
    if (descriptor.enumerable !== true) fail(`${detail}.${key}.non-enumerable`);
  }
}

function assertDataArray(value, detail) {
  if (utilTypes.isProxy(value)) fail(`${detail}.proxy`);
  if (!Array.isArray(value)) fail(detail);
  if (Object.getPrototypeOf(value) !== Array.prototype) fail(`${detail}.prototype`);
  const indices = [];
  for (const name of Object.getOwnPropertyNames(value)) {
    if (name === 'length') continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
      fail(`${detail}.${name}.accessor`);
    }
    if (descriptor.enumerable !== true) fail(`${detail}.${name}.non-enumerable`);
    indices.push(name);
  }
  if (indices.length !== value.length) fail(`${detail}.sparse`);
  for (let index = 0; index < indices.length; index += 1) {
    if (indices[index] !== String(index)) fail(`${detail}.${indices[index]}.index`);
  }
}

function assertExact(value, allowed, detail) {
  assertDataObject(value, detail);
  for (const key of Object.getOwnPropertyNames(value)) {
    if (!allowed.has(key)) fail(`${detail}.${key}`);
  }
}

function assertRequired(value, keys, detail) {
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) fail(`${detail}.${key} missing`);
  }
}

function assertString(value, detail) {
  if (!isNonEmptyString(value)) fail(detail);
}

function assertSafeName(value, detail) {
  if (!isNonEmptyString(value) || !SAFE_NAME.test(value)
    || value === '__proto__' || value === 'constructor' || value === 'prototype') {
    fail(detail);
  }
}

/** 递归拒绝函数/undefined/非有限数/稀疏数组/accessor，保证清单是纯 JSON 数据。 */
function assertPureJson(value, detail) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Object.is(value, -0)) fail(detail);
    return;
  }
  if (Array.isArray(value)) {
    assertDataArray(value, detail);
    for (let index = 0; index < value.length; index += 1) {
      assertPureJson(field(value, String(index)), `${detail}[${index}]`);
    }
    return;
  }
  if (isPlainObject(value)) {
    assertDataObject(value, detail);
    for (const key of Object.getOwnPropertyNames(value)) {
      assertPureJson(field(value, key), `${detail}.${key}`);
    }
    return;
  }
  fail(detail);
}

function assertSelections(value, detail) {
  assertDataArray(value, detail);
  const sourceIds = new Set();
  for (const [index, selection] of value.entries()) {
    const path = `${detail}[${index}]`;
    assertExact(selection, SELECTION_KEYS, path);
    assertRequired(selection, ['sourceId', 'requestId'], path);
    assertString(field(selection, 'sourceId'), `${path}.sourceId`);
    assertString(field(selection, 'requestId'), `${path}.requestId`);
    const sourceId = field(selection, 'sourceId');
    if (sourceIds.has(sourceId)) fail(`${detail}.duplicate:${sourceId}`);
    sourceIds.add(sourceId);
  }
}

function parseEdit(raw, detail) {
  assertExact(raw, EDIT_KEYS, detail);
  if (Object.getOwnPropertyNames(raw).length === 0) fail(`${detail}.empty`);
  if (Object.hasOwn(raw, 'selections')) assertSelections(field(raw, 'selections'), `${detail}.selections`);
  if (Object.hasOwn(raw, 'relations')) {
    const relations = field(raw, 'relations');
    assertPureJson(relations, `${detail}.relations`);
    if (!isPlainObject(relations)) fail(`${detail}.relations`);
  }
  if (Object.hasOwn(raw, 'strategyVersion')) {
    assertString(field(raw, 'strategyVersion'), `${detail}.strategyVersion`);
  }
}

function assertRecapRef(value, detail) {
  assertExact(value, REF_KEYS, detail);
  assertRequired(value, ['instanceId', 'branchId', 'sourceId', 'revision'], detail);
  for (const key of REF_KEYS) assertString(field(value, key), `${detail}.${key}`);
}

function parseRoles(raw, detail, savedRecaps) {
  assertDataArray(raw, detail);
  if (raw.length === 0 || raw.length > 4) fail(detail);
  const seen = new Set();
  const roles = [];
  for (const [index, role] of raw.entries()) {
    const path = `${detail}[${index}]`;
    assertExact(role, ROLE_KEYS, path);
    assertRequired(role, ['key', 'observerId', 'query'], path);
    assertSafeName(field(role, 'key'), `${path}.key`);
    if (seen.has(field(role, 'key'))) fail(`${detail}.duplicate:${field(role, 'key')}`);
    seen.add(field(role, 'key'));
    const observerId = field(role, 'observerId');
    if (!OBSERVER_IDS.has(observerId)) fail(`${path}.observerId`);
    assertString(field(role, 'query'), `${path}.query`);
    let budget = 100000;
    if (Object.hasOwn(role, 'budget')) {
      budget = field(role, 'budget');
      if (!Number.isSafeInteger(budget) || budget <= 0 || budget > 1000000) {
        fail(`${path}.budget`);
      }
    }
    const recaps = [];
    if (Object.hasOwn(role, 'recaps')) {
      const rawRecaps = field(role, 'recaps');
      assertDataArray(rawRecaps, `${path}.recaps`);
      if (rawRecaps.length > 3) fail(`${path}.recaps`);
      const seenRecaps = new Set();
      for (const [recapIndex, entry] of rawRecaps.entries()) {
        const recapPath = `${path}.recaps[${recapIndex}]`;
        assertExact(entry, ROLE_RECAP_KEYS, recapPath);
        assertRequired(entry, ['name', 'score'], recapPath);
        assertSafeName(field(entry, 'name'), `${recapPath}.name`);
        const name = field(entry, 'name');
        if (!savedRecaps.has(name)) fail(`${recapPath}.name.unknown`);
        if (seenRecaps.has(name)) fail(`${path}.recaps.duplicate:${name}`);
        seenRecaps.add(name);
        const score = field(entry, 'score');
        if (typeof score !== 'number' || !Number.isFinite(score) || Object.is(score, -0)
          || score < 0 || score > 1) {
          fail(`${recapPath}.score`);
        }
        recaps.push({ name, score });
      }
    }
    roles.push({
      key: field(role, 'key'),
      observerId,
      query: field(role, 'query'),
      budget,
      recaps
    });
  }
  return roles;
}

export function parseBindingCommandList(input) {
  assertExact(input, LIST_KEYS, 'commands');
  assertRequired(input, ['schemaVersion', 'commands'], 'commands');
  if (field(input, 'schemaVersion') !== MEMORY_COMMANDS_SCHEMA_VERSION) {
    fail('commands.schemaVersion');
  }
  const rawCommands = field(input, 'commands');
  assertDataArray(rawCommands, 'commands.commands');
  if (rawCommands.length === 0 || rawCommands.length > MEMORY_COMMANDS_MAX) {
    fail('commands.commands.length');
  }

  const commands = [];
  const candidates = new Set();
  const versions = new Set();
  const savedVersions = new Set();
  const recapNames = new Set();
  const savedRecaps = new Set();

  for (const [index, raw] of rawCommands.entries()) {
    const detail = `commands.commands[${index}]`;
    assertDataObject(raw, detail);
    assertRequired(raw, ['op'], detail);
    const op = field(raw, 'op');
    if (!COMMAND_KEYS.has(op)) fail(`${detail}.op`);
    assertExact(raw, COMMAND_KEYS.get(op), detail);

    if (op === 'candidate') {
      assertRequired(raw, ['name', 'edit'], detail);
      assertSafeName(field(raw, 'name'), `${detail}.name`);
      const name = field(raw, 'name');
      if (candidates.has(name)) fail(`${detail}.name.duplicate`);
      if (versions.has(name) || recapNames.has(name)) fail(`${detail}.name.collision`);
      candidates.add(name);
      parseEdit(field(raw, 'edit'), `${detail}.edit`);
      commands.push({
        op, name, edit: structuredClone(field(raw, 'edit'))
      });
    } else if (op === 'preview') {
      assertRequired(raw, ['candidate', 'roles'], detail);
      const candidate = field(raw, 'candidate');
      assertSafeName(candidate, `${detail}.candidate`);
      if (!candidates.has(candidate)) fail(`${detail}.candidate.unknown`);
      commands.push({
        op,
        candidate,
        roles: parseRoles(field(raw, 'roles'), `${detail}.roles`, savedRecaps)
      });
    } else if (op === 'query') {
      assertRequired(raw, ['roles'], detail);
      commands.push({
        op, roles: parseRoles(field(raw, 'roles'), `${detail}.roles`, savedRecaps)
      });
    } else if (op === 'apply') {
      assertRequired(raw, ['candidate'], detail);
      const candidate = field(raw, 'candidate');
      assertSafeName(candidate, `${detail}.candidate`);
      if (!candidates.has(candidate)) fail(`${detail}.candidate.unknown`);
      commands.push({ op, candidate });
    } else if (op === 'save') {
      assertRequired(raw, ['version'], detail);
      assertSafeName(field(raw, 'version'), `${detail}.version`);
      const version = field(raw, 'version');
      if (versions.has(version)) fail(`${detail}.version.duplicate`);
      if (candidates.has(version) || recapNames.has(version)) fail(`${detail}.version.collision`);
      versions.add(version);
      savedVersions.add(version);
      commands.push({ op, version });
    } else if (op === 'recap-generate') {
      assertRequired(raw, ['name', 'epochId', 'recapId', 'sourceRefs'], detail);
      assertSafeName(field(raw, 'name'), `${detail}.name`);
      const name = field(raw, 'name');
      if (recapNames.has(name)) fail(`${detail}.name.duplicate`);
      if (candidates.has(name) || versions.has(name)) fail(`${detail}.name.collision`);
      recapNames.add(name);
      assertString(field(raw, 'epochId'), `${detail}.epochId`);
      assertString(field(raw, 'recapId'), `${detail}.recapId`);
      const sourceRefs = field(raw, 'sourceRefs');
      assertDataArray(sourceRefs, `${detail}.sourceRefs`);
      if (sourceRefs.length === 0 || sourceRefs.length > 8) fail(`${detail}.sourceRefs`);
      for (const [refIndex, ref] of sourceRefs.entries()) {
        assertRecapRef(ref, `${detail}.sourceRefs[${refIndex}]`);
      }
      commands.push({
        op,
        name,
        epochId: field(raw, 'epochId'),
        recapId: field(raw, 'recapId'),
        sourceRefs: structuredClone(sourceRefs)
      });
    } else if (op === 'recap-save') {
      assertRequired(raw, ['name'], detail);
      const name = field(raw, 'name');
      assertSafeName(name, `${detail}.name`);
      if (!recapNames.has(name)) fail(`${detail}.name.unknown`);
      if (savedRecaps.has(name)) fail(`${detail}.name.duplicate`);
      savedRecaps.add(name);
      commands.push({ op, name });
    } else if (op === 'recap-read') {
      assertRequired(raw, ['name'], detail);
      const name = field(raw, 'name');
      assertSafeName(name, `${detail}.name`);
      if (!savedRecaps.has(name)) fail(`${detail}.name.unknown`);
      commands.push({ op, name });
    } else {
      assertRequired(raw, ['version', 'roles'], detail);
      assertSafeName(field(raw, 'version'), `${detail}.version`);
      const version = field(raw, 'version');
      if (!savedVersions.has(version)) fail(`${detail}.version.unknown`);
      commands.push({
        op,
        version,
        roles: parseRoles(field(raw, 'roles'), `${detail}.roles`, savedRecaps)
      });
    }
  }

  return Object.freeze({
    schemaVersion: MEMORY_COMMANDS_SCHEMA_VERSION,
    commands: Object.freeze(commands.map((command) => deepFreeze(command)))
  });
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.getOwnPropertyNames(value)) deepFreeze(field(value, key));
  }
  return value;
}

function assertWorkflow(workflow) {
  for (const method of ['read', 'prepareCandidate', 'preview', 'apply']) {
    if (typeof field(workflow, method) !== 'function') fail(`workflow.${method}`);
  }
  const session = field(workflow, 'session');
  if (typeof field(session, 'queryRole') !== 'function') fail('workflow.session.queryRole');
}

function assertContext(context) {
  assertExact(context,
    new Set(['saveVersion', 'reopenVersion', 'makeRoleInput', 'saveRecap', 'readRecap']),
    'context');
  for (const method of ['saveVersion', 'reopenVersion', 'makeRoleInput', 'saveRecap', 'readRecap']) {
    if (typeof field(context, method) !== 'function') fail(`context.${method}`);
  }
}

function activeState(workflow) {
  const state = workflow.read();
  return {
    head: state.session.head,
    sourceIds: state.session.sourceIds,
    sourceCount: state.session.sourceCount,
    strategyVersion: state.binding.strategyVersion,
    selections: state.binding.selections
  };
}

function buildRoleInput(context, role) {
  const input = context.makeRoleInput(role);
  if (role.recaps.length === 0) return input;
  input.recaps = role.recaps.map((entry) => {
    const read = context.readRecap(entry.name);
    if (read.status !== 'valid') {
      const reasons = (read.reasons ?? []).map((reason) => reason.code).join(',');
      const error = new CommittedMemoryCommandsError(
        'committed_memory_commands_recap_invalid',
        `${entry.name}:${reasons || read.status}`
      );
      error.recap = read;
      throw error;
    }
    return { record: read.record, score: entry.score };
  });
  return input;
}

function assertNoRejectedRecaps(result, roles) {
  for (const role of roles) {
    if (role.recaps.length === 0) continue;
    const rejected = result.maintainer?.roles?.[role.key]
      ?.assembly?.materialDiagnostics?.rejectedRecaps ?? [];
    if (rejected.length > 0) {
      const codes = rejected.map((entry) => entry.reasons?.map((reason) => reason.code).join('+') ?? 'invalid').join(',');
      const error = new CommittedMemoryCommandsError(
        'committed_memory_commands_recap_invalid',
        `${role.key}:${codes}`
      );
      error.rejected = rejected;
      throw error;
    }
  }
}

function queryRoles(workflow, roles, context) {
  const roleMaterials = {};
  const maintainer = {};
  for (const role of roles) {
    const result = workflow.session.queryRole(buildRoleInput(context, role));
    roleMaterials[role.key] = result.role;
    maintainer[role.key] = result.maintainer;
  }
  return { roleMaterials, maintainer };
}

function attachFailure(error, steps, files, index, op) {
  const payload = {
    version: MEMORY_COMMANDS_SCHEMA_VERSION,
    completed: steps.length,
    failedStep: { index, op },
    steps: structuredClone(steps),
    files: structuredClone(files)
  };
  try {
    Object.defineProperty(error, 'bindingCommands', {
      value: payload, enumerable: true, configurable: true
    });
  } catch {
    // 不可扩展的错误也不改原 code/cause；CLI 仍保留已完成文件。
  }
  return error;
}

export async function executeBindingCommandList({ list, workflow, context }) {
  const normalized = parseBindingCommandList(list);
  assertWorkflow(workflow);
  assertContext(context);

  let current = workflow;
  const candidates = new Map();
  const saved = new Map();
  const generated = new Map();
  const savedRecaps = new Map();
  const steps = [];
  const files = [];

  for (const [index, command] of normalized.commands.entries()) {
    const before = activeState(current);
    try {
      if (command.op === 'candidate') {
        const candidate = current.prepareCandidate(command.edit);
        candidates.set(command.name, candidate);
        steps.push({
          index,
          op: 'candidate',
          name: command.name,
          changed: candidate.changed,
          active: activeState(current)
        });
      } else if (command.op === 'preview') {
        const candidate = candidates.get(command.candidate);
        if (candidate === undefined) fail(`commands.commands[${index}].candidate.unknown`);
        const result = current.preview(candidate, {
          roles: command.roles.map((role) => ({
            key: role.key,
            ...buildRoleInput(context, role)
          }))
        });
        assertNoRejectedRecaps(result, command.roles);
        steps.push({
          index,
          op: 'preview',
          candidate: command.candidate,
          roles: command.roles,
          roleMaterials: result.roleMaterials,
          maintainer: result.maintainer.roles,
          maintainerCandidate: result.maintainer.candidate,
          active: activeState(current)
        });
      } else if (command.op === 'query') {
        const result = queryRoles(current, command.roles, context);
        steps.push({
          index,
          op: 'query',
          roles: command.roles,
          roleMaterials: result.roleMaterials,
          maintainer: result.maintainer,
          active: activeState(current)
        });
      } else if (command.op === 'apply') {
        const candidate = candidates.get(command.candidate);
        if (candidate === undefined) fail(`commands.commands[${index}].candidate.unknown`);
        const applied = current.apply(candidate);
        generated.clear();
        steps.push({
          index,
          op: 'apply',
          candidate: command.candidate,
          refresh: applied.refresh,
          activeBefore: before,
          active: activeState(current)
        });
      } else if (command.op === 'save') {
        const binding = current.read().binding;
        const meta = await context.saveVersion(command.version, binding);
        saved.set(command.version, meta);
        files.push(meta);
        steps.push({
          index,
          op: 'save',
          version: command.version,
          file: meta,
          active: activeState(current)
        });
      } else if (command.op === 'recap-generate') {
        const result = await current.session.generateRecap({
          epochId: command.epochId,
          recapId: command.recapId,
          sourceRefs: command.sourceRefs
        });
        if (result.status === 'published' && result.record !== undefined) {
          generated.set(command.name, result.record);
        } else {
          generated.delete(command.name);
        }
        steps.push({
          index,
          op: 'recap-generate',
          name: command.name,
          status: result.status,
          reason: result.reason ?? null,
          errorSummary: result.errorSummary ?? null,
          recapId: result.record?.recapId ?? command.recapId,
          record: result.status === 'published' ? result.record : null,
          sourceRefs: command.sourceRefs,
          active: activeState(current)
        });
      } else if (command.op === 'recap-save') {
        const record = generated.get(command.name);
        if (record === undefined) {
          failCode('committed_memory_commands_recap_not_published', command.name);
        }
        const meta = await context.saveRecap(command.name, record);
        savedRecaps.set(command.name, meta);
        files.push(meta);
        steps.push({
          index,
          op: 'recap-save',
          name: command.name,
          file: meta,
          active: activeState(current)
        });
      } else if (command.op === 'recap-read') {
        const file = savedRecaps.get(command.name);
        const read = context.readRecap(command.name);
        steps.push({
          index,
          op: 'recap-read',
          name: command.name,
          file,
          status: read.status,
          recapId: read.recapId ?? null,
          text: read.text ?? null,
          dependencies: read.dependencies ?? null,
          reasons: read.reasons ?? null,
          checkedAgainst: read.checkedAgainst ?? null,
          active: activeState(current)
        });
      } else {
        const reopened = await context.reopenVersion(command.version);
        current = reopened.workflow;
        if (typeof current?.read !== 'function') fail('reopen.workflow');
        candidates.clear();
        generated.clear();
        const result = queryRoles(current, command.roles, context);
        steps.push({
          index,
          op: 'reopen',
          version: command.version,
          file: saved.get(command.version) ?? reopened.file ?? null,
          roleMaterials: result.roleMaterials,
          maintainer: result.maintainer,
          activeBefore: before,
          active: activeState(current)
        });
      }
    } catch (error) {
      throw attachFailure(error, steps, files, index, command.op);
    }
  }

  return {
    version: MEMORY_COMMANDS_SCHEMA_VERSION,
    steps,
    files,
    final: activeState(current)
  };
}
