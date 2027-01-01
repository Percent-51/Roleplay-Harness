/**
 * rp-memory-reference / recap-runner：显式幕边界上的异步 Mock 修史作业。
 *
 * 只持有既有 createRecapCoordinator：生成前捕获 head/reader/handle，
 * 用 reader.read 读取全部来源，await 注入的 generateText，之后核对 head 未变，
 * 再同步 begin/complete 发布。只允许一个 pending；不排后台队列。
 */

import { isNonEmptyString, isPlainObject } from './source-index.mjs';
import { validateRecapProvenance } from './recap-cache.mjs';

const INPUT_KEYS = new Set(['epochId', 'recapId', 'sourceRefs', 'strategyVersion']);
const CONSTRUCTOR_KEYS = new Set(['coordinator', 'reader', 'handle', 'generateText']);

/** 异步修史协调层的输入/来源/文本错误；旧协调器错误原样传播。 */
export class RecapRunnerError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'RecapRunnerError';
    this.code = code;
    this.detail = detail;
  }
}

function failRunner(code, detail = '') {
  throw new RecapRunnerError(code, detail);
}

function assertKeys(value, allowed, detail) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) failRunner('recap_runner_input_invalid', `${detail}.${key}`);
  }
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function copy(value) {
  return structuredClone(value);
}

function headKey(head) {
  return [
    head.headId,
    head.generation,
    head.observerId,
    head.instanceId,
    head.branchId,
    head.policyVersion
  ].join('|');
}

function errorSummary(error) {
  return {
    name: error?.name ?? 'Error',
    code: error?.code,
    detail: error?.detail,
    message: error?.message
  };
}

function assertInput(input) {
  if (!isPlainObject(input)) failRunner('recap_runner_input_invalid', 'input');
  assertKeys(input, INPUT_KEYS, 'input');
  if (!isNonEmptyString(input.epochId)) failRunner('recap_runner_input_invalid', 'epochId');
  if (!isNonEmptyString(input.recapId)) failRunner('recap_runner_input_invalid', 'recapId');
  if (!isNonEmptyString(input.strategyVersion)) {
    failRunner('recap_runner_input_invalid', 'strategyVersion');
  }
  if (!Array.isArray(input.sourceRefs) || input.sourceRefs.length === 0) {
    failRunner('recap_runner_input_invalid', 'sourceRefs');
  }
  for (const sourceRef of input.sourceRefs) {
    if (!isPlainObject(sourceRef)) failRunner('recap_runner_input_invalid', 'sourceRefs');
  }
  return copy(input.sourceRefs);
}

/**
 * 创建异步修史 runner。
 *
 * reader/handle 与 coordinator 的当前绑定一致；advance 只经本 runner 代理，
 * 以便生成开始时捕获的 reader/handle 与 head 同步更新。
 */
export function createRecapRunner(input = {}) {
  if (!isPlainObject(input)) failRunner('recap_runner_input_invalid', 'input');
  assertKeys(input, CONSTRUCTOR_KEYS, 'input');
  const { coordinator, reader, handle, generateText } = input;
  if (coordinator === null || typeof coordinator !== 'object'
    || typeof coordinator.getHead !== 'function'
    || typeof coordinator.advance !== 'function'
    || typeof coordinator.begin !== 'function'
    || typeof coordinator.complete !== 'function') {
    failRunner('recap_runner_input_invalid', 'coordinator');
  }
  if (typeof generateText !== 'function') {
    failRunner('recap_runner_input_invalid', 'generateText');
  }
  if (reader === null || typeof reader !== 'object' || typeof reader.read !== 'function') {
    failRunner('recap_runner_input_invalid', 'reader');
  }
  reader.viewId(handle);

  let currentReader = reader;
  let currentHandle = handle;
  let pending = null;
  let last = null;

  function recordLast(result) {
    last = result;
    return result;
  }

  function getStatus() {
    let lastSummary = null;
    if (last !== null) {
      if (last.status === 'failed') {
        lastSummary = {
          status: last.status,
          epochId: last.epochId,
          phase: last.phase,
          errorSummary: errorSummary(last.error)
        };
      } else if (last.status === 'published') {
        lastSummary = {
          status: last.status,
          epochId: last.epochId,
          head: { ...last.head },
          jobId: last.jobId,
          recapId: last.record?.recapId,
          textHash: last.record?.textHash
        };
      } else {
        lastSummary = {
          status: last.status,
          epochId: last.epochId,
          reason: last.reason,
          startHead: last.startHead === undefined ? undefined : { ...last.startHead },
          currentHead: last.currentHead === undefined ? undefined : { ...last.currentHead }
        };
      }
    }
    return Object.freeze({
      pending: pending !== null,
      pendingJob: pending === null
        ? null
        : {
          epochId: pending.epochId,
          phase: pending.phase,
          startHead: { ...pending.startHead }
        },
      head: { ...coordinator.getHead() },
      last: lastSummary
    });
  }

  function advance(next) {
    const head = coordinator.advance(next);
    currentReader = next.reader;
    currentHandle = next.handle;
    return head;
  }

  async function generate(input) {
    if (pending !== null) {
      return {
        status: 'busy',
        pending: {
          epochId: pending.epochId,
          phase: pending.phase
        }
      };
    }

    const sourceRefs = assertInput(input);
    const epochId = input.epochId;
    const recapId = input.recapId;
    const strategyVersion = input.strategyVersion;
    const startHead = coordinator.getHead();
    const startReader = currentReader;
    const startHandle = currentHandle;

    pending = {
      epochId,
      phase: 'reading-sources',
      startHead
    };
    last = null;

    try {
      // 全部来源必须在 generator 前核验；任一不可用/陈旧直接失败。
      const sources = [];
      for (const sourceRef of sourceRefs) {
        const read = startReader.read(startHandle, { sourceRef });
        if (read === null || typeof read !== 'object' || read.available !== true
          || read.source === null || typeof read.source !== 'object') {
          failRunner('recap_runner_source_unavailable', sourceRef.sourceId ?? 'sourceRef');
        }
        if (!isNonEmptyString(read.source.text) || !Array.isArray(read.source.knowledge)) {
          failRunner('recap_runner_source_unavailable', sourceRef.sourceId ?? 'sourceRef');
        }
        sources.push({
          sourceRef: copy(read.source.sourceRef),
          text: read.source.text,
          knowledge: copy(read.source.knowledge)
        });
      }

      pending.phase = 'generating';
      const payload = deepFreeze({
        epochId,
        recapId,
        strategyVersion,
        observerId: startHead.observerId,
        sources
      });
      const generated = await generateText(payload);
      let text = generated;
      let provenanceInput = {};
      if (typeof generated !== 'string') {
        if (!isPlainObject(generated) || Object.keys(generated).length !== 2
          || !Object.hasOwn(generated, 'text') || !Object.hasOwn(generated, 'provenance')) {
          failRunner('recap_runner_text_invalid', 'generateText');
        }
        provenanceInput = { provenance: validateRecapProvenance(generated.provenance) };
        text = generated.text;
      }
      if (!isNonEmptyString(text) || text.trim().length === 0) {
        failRunner('recap_runner_text_invalid', 'generateText');
      }

      // await 之后先核对捕获的 head；已 advance 就不 begin/complete、不写缓存。
      const afterHead = coordinator.getHead();
      if (headKey(startHead) !== headKey(afterHead)) {
        return recordLast({
          status: 'stale-head',
          epochId,
          reason: 'head-changed',
          startHead,
          currentHead: afterHead
        });
      }

      // 同头时同步 begin/complete；两者之间不再 await。
      pending.phase = 'publishing';
      const job = coordinator.begin({
        recapId,
        sourceRefs,
        text,
        strategyVersion,
        ...provenanceInput
      });
      const published = coordinator.complete(job);
      if (published.status !== 'published') {
        return recordLast({
          status: 'stale-head',
          epochId,
          reason: published.reason ?? 'stale-head',
          startHead,
          currentHead: coordinator.getHead(),
          job
        });
      }
      return recordLast({
        status: 'published',
        epochId,
        head: startHead,
        jobId: job.jobId,
        record: published.record
      });
    } catch (error) {
      return recordLast({
        status: 'failed',
        epochId,
        phase: pending.phase,
        error,
        errorSummary: errorSummary(error)
      });
    } finally {
      if (pending !== null && pending.epochId === epochId) pending = null;
    }
  }

  return {
    generate,
    advance,
    getStatus,
    getHead: () => coordinator.getHead()
  };
}
