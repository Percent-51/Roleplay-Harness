/**
 * rp-memory-reference / actor-input：
 * 在 E26 已核 saved-role 成功结果上，按调用者显式 actorId→observerId 映射，
 * 生成只含已核角色 text/blocks 的演员输入。不重新检索、不生成关系、不读 B。
 */

import { existsSync, linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

import { isNonEmptyString, isPlainObject, sha256Of } from './source-index.mjs';
import { assertRoleBlocks, assertRolePayload } from './committed-memory-delivery.mjs';
import { FORMAL_CONTENT_IDENTITY_ALGORITHM } from './committed-memory-saved-workspace.mjs';

export const ACTOR_INPUT_VERSION = 'committed-memory-actor-input@1';
const SAFE_ACTOR = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const FORBIDDEN_KEYS = new Set([
  'maintainer', 'maintainers', 'directorNote', 'directorNotes',
  'visibleFacts', 'freeNote', 'manifest', 'rejected', 'rejectionCount'
]);
const ENVELOPE_KEYS = new Set(['actorId', 'observerId', 'roleResult']);
const ACTOR_KEYS = new Set(['schemaVersion', 'actorId', 'observerId', 'text', 'blocks']);

export class CommittedMemoryActorInputError extends Error {
  constructor(code, detail = '', cause) {
    super(detail ? `${code}:${detail}` : code, cause === undefined ? undefined : { cause });
    this.name = 'CommittedMemoryActorInputError';
    this.code = code;
    this.detail = detail;
    if (cause !== undefined) this.cause = cause;
  }
}

function fail(detail) {
  throw new CommittedMemoryActorInputError('committed_memory_actor_input_invalid', detail);
}

function field(value, key) {
  if (value === null || typeof value !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor === undefined ? undefined : descriptor.value;
}

function assertExact(value, allowed, detail) {
  if (!isPlainObject(value)) fail(detail);
  if (Object.getOwnPropertySymbols(value).length !== 0) fail(`${detail}.symbol`);
  for (const key of Object.getOwnPropertyNames(value)) {
    if (!allowed.has(key)) fail(`${detail}.${key}`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
      fail(`${detail}.${key}.accessor`);
    }
  }
}

function assertString(value, detail) {
  if (!isNonEmptyString(value)) fail(detail);
}

function findForbidden(value, detail = 'input', seen = new Set()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS.has(key)) fail(`${detail}.${key}.forbidden`);
    findForbidden(value[key], `${detail}.${key}`, seen);
  }
}

function assertObserver(observerId) {
  if (!isNonEmptyString(observerId)) fail('observerId');
}

function assertActorId(actorId) {
  assertString(actorId, 'actorId');
  if (!SAFE_ACTOR.test(actorId)) fail('actorId');
}

export function createActorInput(input) {
  assertExact(input, ENVELOPE_KEYS, 'actorInput');
  assertActorId(field(input, 'actorId'));
  assertObserver(field(input, 'observerId'));
  const roleResult = field(input, 'roleResult');
  if (!isPlainObject(roleResult)) fail('roleResult');
  findForbidden(roleResult, 'roleResult');
  if (field(roleResult, 'status') !== 'ok') fail('roleResult.status');
  if (field(roleResult, 'observerId') !== field(input, 'observerId')) fail('roleResult.observer');
  if (field(field(roleResult, 'verification'), 'roleMatched') !== true) {
    fail('roleResult.verification');
  }
  const request = field(roleResult, 'request');
  if (!isPlainObject(request) || field(request, 'observerId') !== field(input, 'observerId')) {
    fail('roleResult.request.observer');
  }
  const role = field(roleResult, 'role');
  try {
    assertRolePayload(role, field(input, 'observerId'));
  } catch (error) {
    throw new CommittedMemoryActorInputError(
      'committed_memory_actor_input_invalid', error.detail ?? error.message, error
    );
  }
  if (field(role, 'observerId') !== field(input, 'observerId')) fail('role.observer');
  const identity = field(field(field(roleResult, 'source'), 'formal'), 'contentIdentity');
  if (!isPlainObject(identity)
    || field(identity, 'algorithm') !== FORMAL_CONTENT_IDENTITY_ALGORITHM
    || !/^[0-9a-f]{64}$/.test(field(identity, 'sha256') ?? '')) {
    fail('roleResult.source.formal.contentIdentity');
  }
  const actorInput = {
    schemaVersion: ACTOR_INPUT_VERSION,
    actorId: field(input, 'actorId'),
    observerId: field(input, 'observerId'),
    text: field(role, 'text'),
    blocks: structuredClone(field(role, 'blocks'))
  };
  return Object.freeze(actorInput);
}

export function validateActorInput(input) {
  assertExact(input, ACTOR_KEYS, 'actorInput');
  if (field(input, 'schemaVersion') !== ACTOR_INPUT_VERSION) fail('actorInput.schemaVersion');
  assertActorId(field(input, 'actorId'));
  assertObserver(field(input, 'observerId'));
  if (typeof field(input, 'text') !== 'string') fail('actorInput.text');
  try {
    assertRoleBlocks(field(input, 'blocks'));
  } catch (error) {
    throw new CommittedMemoryActorInputError(
      'committed_memory_actor_input_invalid', error.detail ?? error.message, error
    );
  }
  findForbidden(input, 'actorInput');
  return Object.freeze(structuredClone(input));
}

function fileMeta(filePath) {
  const bytes = readFileSync(filePath);
  return { bytes: bytes.length, sha256: sha256Of(bytes.toString('utf8')).slice('sha256:'.length) };
}

export function writeActorInput(outDir, input, {
  writeFile = null,
  linkFile = null,
  unlinkFile = null
} = {}) {
  const actorInput = validateActorInput(input);
  const target = path.join(outDir, 'actor-input.json');
  if (existsSync(target)) {
    const error = new CommittedMemoryActorInputError(
      'committed_memory_actor_input_exists',
      target
    );
    error.target = target;
    error.existing = fileMeta(target);
    throw error;
  }
  let temporary;
  do {
    temporary = path.join(outDir, `.actor-input.${process.pid}.${randomBytes(8).toString('hex')}.tmp`);
  } while (existsSync(temporary));
  const write = writeFile ?? ((filePath, text) => writeFileSync(filePath, text, 'utf8'));
  const link = linkFile ?? ((from, to) => linkSync(from, to));
  const unlink = unlinkFile ?? ((filePath) => unlinkSync(filePath));
  const text = `${JSON.stringify(actorInput, null, 2)}\n`;
  try {
    write(temporary, text);
  } catch (error) {
    const wrapped = new CommittedMemoryActorInputError(
      'committed_memory_actor_input_write_failed', 'temporary write failed', error
    );
    wrapped.stage = 'write';
    wrapped.temporary = temporary;
    wrapped.partial = existsSync(temporary) ? fileMeta(temporary) : null;
    wrapped.targetExists = false;
    throw wrapped;
  }
  try {
    link(temporary, target);
  } catch (error) {
    const wrapped = new CommittedMemoryActorInputError(
      'committed_memory_actor_input_publish_failed', 'atomic publish failed', error
    );
    wrapped.stage = 'publish';
    wrapped.temporary = temporary;
    wrapped.partial = existsSync(temporary) ? fileMeta(temporary) : null;
    wrapped.targetExists = existsSync(target);
    wrapped.existing = wrapped.targetExists ? fileMeta(target) : null;
    throw wrapped;
  }
  try {
    unlink(temporary);
  } catch (error) {
    const wrapped = new CommittedMemoryActorInputError(
      'committed_memory_actor_input_cleanup_failed', 'temporary cleanup failed', error
    );
    wrapped.stage = 'cleanup';
    wrapped.temporary = temporary;
    wrapped.target = target;
    wrapped.published = fileMeta(target);
    throw wrapped;
  }
  return { path: target, ...fileMeta(target) };
}

export function loadActorInput(filePath, { expectedSha256 } = {}) {
  assertString(filePath, 'actorInput.path');
  assertString(expectedSha256, 'actorInput.expectedSha256');
  if (!existsSync(filePath)) fail('actorInput.missing');
  const bytes = readFileSync(filePath);
  if (sha256Of(bytes.toString('utf8')) !== `sha256:${expectedSha256}`) {
    fail('actorInput.sha256');
  }
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    fail(`actorInput.json:${error.message}`);
  }
  return validateActorInput(parsed);
}
