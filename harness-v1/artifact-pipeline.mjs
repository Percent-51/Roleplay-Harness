/**
 * harness-v1 / artifact-pipeline.mjs
 *
 * 有限步骤管线：五个固定执行点（before-call / before-model-request / after-call /
 * before-commit / before-display），每个执行点只对应一种产物 kind。
 *
 * 管线负责：
 *   - 原始产物 → 派生链（artifactRef / sourceRef 可追溯，含实例、请求、调用、轮次、版本身份）；
 *   - 每步回执（stepId/hook/callId/round/来源与输出引用/输入输出摘要/状态/原始 cause）；
 *   - 匹配与未匹配证据（matched / skipped）；
 *   - 各 hook 的产物形状约束（消息来源、packet 只允许消息变化、提交候选只读、展示不回写正文）。
 *
 * 每一步的**宿主前态**（baseline）是与工作副本分离的独立深拷贝，且从不交给步骤：
 * 步骤拿到的是另一份可变深拷贝，因此原地改写工作对象不会污染校验基准、来源比较或
 * 接纳后的产物。这不是敌意 JS 沙箱，只是普通已准入步骤的输入/输出契约。
 *
 * 它**不是**通用工作流引擎：不 eval 条件、不给步骤外部副作用、不提供手动触发。
 */

import { ContractError, STEP_HOOK_TARGET_KIND, isPlainObject } from './contracts.mjs';
import { cloneJson, digestJson } from './execution-coordinator.mjs';
import {
  assertMessageValue,
  attributeMessageSources,
  invokeStep,
  matchStepDeclarations,
  sortStepDeclarations,
  stepFailure,
  stripMessageFields
} from './steps.mjs';

/** 只有这些 hook 的产物带"显式消息 + 来源"这一对。 */
const MESSAGE_HOOKS = new Set(['before-call', 'before-model-request']);

/**
 * 读取一次产物里的显式消息与来源（供 before-model-request 用）。
 * @param {string} hook
 * @param {any} value
 * @param {string[]|null} sources
 */
function messageViewOf(hook, value, sources) {
  if (!MESSAGE_HOOKS.has(hook)) return null;
  const messages = hook === 'before-call' ? value : value.messages;
  if (!Array.isArray(messages)) {
    throw new ContractError('step_artifact_invalid', `hook "${hook}" requires a message array artifact`);
  }
  const list = sources ?? messages.map(() => 'entry');
  return { messages, sources: list };
}

/**
 * @param {Object} options
 * @param {Object} options.manifest           已冻结的 manifest
 * @param {Map<string, Function>} options.stepImplementations 实例模块域里的步骤导出
 * @param {string} options.instanceId
 * @param {string} options.packageId
 * @param {string} options.packageDigest
 * @param {Object} options.resources          实例只读包资源视图
 */
export function createStepPipeline({ manifest, stepImplementations, instanceId, packageId, packageDigest, resources }) {
  const ordered = sortStepDeclarations(manifest.steps ?? []);
  const declaredHooks = new Set(ordered.map((entry) => entry.declaration.hook));

  function hasHook(hook) {
    return declaredHooks.has(hook);
  }

  /**
   * 产物引用包含本实例请求/调用/阶段/轮次身份，不只按正文 hash 命名。
   * @param {{hook: string, requestId: string|null, callId: string|null, baseVersion: number|null, seq: number|string, tag: string}} parts
   */
  function artifactRefOf({ hook, requestId, callId, baseVersion, seq, tag }) {
    const scope = [instanceId, requestId ?? '-', callId ?? '-', `v${baseVersion ?? '-'}`].join('/');
    return `artifact:${scope}/${hook}/${seq}/${tag}`;
  }

  function dispatchOf(hook, agentId, round, matched, skipped) {
    return {
      hook,
      agentId,
      round,
      matched: matched.map((entry) => entry.declaration.id),
      skipped: skipped.map((entry) => entry.declaration.id)
    };
  }

  /**
   * 在一个真实执行点上跑完全部匹配步骤。
   *
   * 返回 `{value, sources, artifactRef, sourceRef, receipts, dispatch, matched, skipped}`。
   * 失败时抛出 `step_failed`（保留原 cause），并把已产生的回执挂在
   * `error.stepReceipts` / `error.stepDispatch` 上，便于展示管线与证据读取。
   *
   * @param {Object} request
   * @param {'before-call'|'before-model-request'|'after-call'|'before-commit'|'before-display'} request.hook
   * @param {string|null} [request.agentId]
   * @param {string|null} [request.requestId]
   * @param {string|null} [request.callId]
   * @param {number|null} [request.round]
   * @param {number|null} [request.baseVersion]
   * @param {any} request.value
   * @param {string[]|null} [request.sources]
   */
  async function runHook({
    hook, agentId = null, requestId = null, callId = null, round = null, baseVersion = null,
    value, sources = null
  }) {
    const kind = STEP_HOOK_TARGET_KIND[hook];
    if (kind === undefined) {
      throw new ContractError('step_hook_unknown', `unknown step hook "${String(hook)}"`);
    }
    const seq = hook === 'before-model-request' ? (round ?? 1) : 1;
    const rawRef = artifactRefOf({ hook, requestId, callId, baseVersion, seq, tag: 'raw' });
    const { matched, skipped } = matchStepDeclarations(ordered, hook, agentId);
    const dispatch = dispatchOf(hook, agentId, round, matched, skipped);

    if (matched.length === 0) {
      return {
        value,
        sources,
        artifactRef: rawRef,
        sourceRef: null,
        receipts: [],
        dispatch,
        matched: dispatch.matched,
        skipped: dispatch.skipped
      };
    }

    let current = cloneJson(value, 'step_artifact_invalid');
    let currentSources = null;
    let currentRef = rawRef;
    let currentSourceRef = null;
    const view = messageViewOf(hook, current, sources);
    if (view !== null) currentSources = [...view.sources];
    /** @type {Object[]} */
    const receipts = [];

    for (const { declaration } of matched) {
      // 宿主前态：这一步开始时的独立深拷贝，**从不交给步骤**。
      // 摘要、限制字段比较和消息来源归因都只读它，因此步骤原地改写工作对象也污染不到基准。
      // 故意不冻结它：A7 负对照要能把"私有前态"退回成与工作副本同一对象（第三波缺陷形态），
      // 冻结后那种变异只会变成 TypeError，失去因果意义；隔离由"两份互不共享的深拷贝"保证。
      const baseline = cloneJson(current, 'step_artifact_invalid');
      const baselineDigest = digestJson(baseline);
      // 步骤只拿到另一份可变深拷贝；返回值由 invokeStep 再克隆一次，脱离步骤对象后才校验/接纳。
      const working = cloneJson(baseline, 'step_artifact_invalid');
      const outputRef = artifactRefOf({ hook, requestId, callId, baseVersion, seq, tag: `step-${receipts.length + 1}-${declaration.id}` });
      const artifact = Object.freeze({
        artifactRef: currentRef,
        sourceRef: currentSourceRef,
        kind,
        value: working
      });
      const binding = Object.freeze({
        instanceId,
        packageId,
        packageDigest,
        requestId: requestId ?? null,
        callId: callId ?? null,
        round: round ?? null,
        baseVersion: baseVersion ?? null,
        hook,
        stepId: declaration.id
      });

      let nextValue;
      let nextSources = currentSources;
      try {
        const derived = await invokeStep({
          declaration,
          execute: stepImplementations?.get(declaration.id),
          artifact,
          binding,
          resources
        });
        switch (hook) {
          case 'before-call': {
            assertMessageValue(derived, 'step_output_invalid', `step "${declaration.id}" value`);
            // 来源比较用宿主前态消息与前态 sources，而不是被步骤改过的工作值。
            nextSources = attributeMessageSources(baseline, currentSources, derived, declaration.id);
            nextValue = derived;
            break;
          }
          case 'before-model-request': {
            if (!isPlainObject(derived)) {
              throw new ContractError('step_output_invalid', `step "${declaration.id}" must return a model request object`);
            }
            if (digestJson(stripMessageFields(baseline)) !== digestJson(stripMessageFields(derived))) {
              throw new ContractError(
                'step_output_invalid',
                `before-model-request step "${declaration.id}" may only transform explicit messages; ` +
                  'other packet fields must keep deep-equal values'
              );
            }
            assertMessageValue(derived.messages, 'step_output_invalid', `step "${declaration.id}" messages`);
            nextSources = attributeMessageSources(baseline.messages, currentSources, derived.messages, declaration.id);
            // 宿主字段从**前态**重组，不从工作对象继承任何被原地污染的内容；
            // context.explicit 是宿主派生来源表，按接纳后的 messages/sources 重建，不信步骤填写。
            nextValue = {
              ...baseline,
              messages: derived.messages,
              context: {
                ...baseline.context,
                explicit: {
                  messages: derived.messages.map((message, index) => ({
                    index,
                    role: message.role,
                    source: nextSources[index]
                  }))
                }
              }
            };
            break;
          }
          case 'after-call': {
            assertTextOutput(derived, declaration, 'after-call');
            nextValue = { ...baseline, text: derived.text };
            break;
          }
          case 'before-commit': {
            if (digestJson(derived) !== baselineDigest) {
              throw new ContractError(
                'step_readonly_violation',
                `before-commit step "${declaration.id}" must not change the candidate commit payload or its binding`,
                { stepId: declaration.id, hook }
              );
            }
            nextValue = baseline;
            break;
          }
          case 'before-display': {
            assertTextOutput(derived, declaration, 'before-display');
            nextValue = { ...baseline, text: derived.text };
            break;
          }
          default:
            throw new ContractError('step_hook_unknown', `unknown step hook "${hook}"`);
        }
      } catch (cause) {
        const failure = cause?.code === 'step_failed' && cause?.details?.stepId === declaration.id
          ? cause
          : stepFailure(cause, declaration);
        receipts.push({
          ...receiptIdentity({ declaration, hook, callId, round, requestId, baseVersion }),
          // 回执的 sourceRef 指向这步真正读到的输入产物；artifactRef 指向它的输出产物。
          sourceRef: artifact.artifactRef,
          artifactRef: outputRef,
          inputDigest: baselineDigest,
          outputDigest: null,
          status: 'failed',
          error: {
            code: failure.details?.originalCode ?? failure.code,
            hostCode: failure.code,
            message: failure.message,
            // 记最内层的原始 cause，而不是再包一层的宿主错误。
            cause: causeOfReceipt(failure, cause)
          }
        });
        failure.stepReceipts = receipts;
        failure.stepDispatch = dispatch;
        throw failure;
      }

      receipts.push({
        ...receiptIdentity({ declaration, hook, callId, round, requestId, baseVersion }),
        sourceRef: artifact.artifactRef,
        artifactRef: outputRef,
        inputDigest: baselineDigest,
        outputDigest: digestJson(nextValue),
        status: 'ok'
      });

      current = nextValue;
      currentSources = nextSources;
      currentSourceRef = currentRef;
      currentRef = outputRef;
    }

    return {
      value: current,
      sources: currentSources,
      artifactRef: currentRef,
      sourceRef: rawRef,
      receipts,
      dispatch,
      matched: dispatch.matched,
      skipped: dispatch.skipped
    };
  }

  /**
   * 已提交正文的展示派生。**绝不**回写正文/records；失败返回 failed 而不是抛给调用方，
   * 因为"记录已提交、显示失败"与"未提交"是两件不同的事。
   *
   * @param {{requestId: string, version: number, text: string}} request
   */
  async function runDisplay({ requestId, version, text }) {
    const seq = 1;
    const rawRef = artifactRefOf({ hook: 'before-display', requestId, callId: null, baseVersion: version, seq, tag: 'raw' });
    try {
      const result = await runHook({
        hook: 'before-display',
        requestId,
        baseVersion: version,
        value: { text }
      });
      return {
        status: 'ok',
        requestId,
        text: result.value.text,
        artifactRef: result.artifactRef,
        sourceRef: result.sourceRef,
        stepReceipts: result.receipts,
        dispatch: result.dispatch
      };
    } catch (error) {
      const receipts = error?.stepReceipts ?? [];
      const dispatch = error?.stepDispatch ?? { hook: 'before-display', agentId: null, round: null, matched: [], skipped: [] };
      return {
        status: 'failed',
        requestId,
        text: null,
        artifactRef: rawRef,
        sourceRef: null,
        stepReceipts: receipts,
        dispatch,
        error: {
          code: error?.details?.originalCode ?? error?.code ?? 'step_failed',
          hostCode: error?.code ?? 'step_failed',
          message: error?.message ?? String(error),
          stepId: error?.details?.stepId ?? null,
          hook: 'before-display',
          cause: {
            code: error?.cause?.code ?? null,
            message: error?.cause?.message ?? null
          }
        }
      };
    }
  }

  return Object.freeze({
    hasHook,
    declarations: () => ordered.map((entry) => entry.declaration.id),
    runHook,
    runDisplay
  });
}

/**
 * @param {{declaration: Object}} options
 */
function receiptIdentity({ declaration, hook, callId, round, requestId, baseVersion }) {
  return {
    stepId: declaration.id,
    hook,
    callId: callId ?? null,
    round: round ?? null,
    requestId: requestId ?? null,
    baseVersion: baseVersion ?? null
  };
}

/**
 * 回执里记最内层的原始 cause；宿主包装层只留在 hostCode 里。
 * @param {any} failure
 * @param {any} caught
 */
function causeOfReceipt(failure, caught) {
  const root = failure.cause ?? caught;
  return {
    code: root?.code ?? null,
    message: root?.message ?? (root === undefined ? null : String(root))
  };
}

/**
 * after-call / before-display 的产物只有 `text`。
 * @param {unknown} derived
 * @param {Object} declaration
 * @param {string} hook
 */
function assertTextOutput(derived, declaration, hook) {
  if (!isPlainObject(derived) || Object.keys(derived).some((key) => key !== 'text') ||
      typeof derived.text !== 'string' || derived.text.trim() === '') {
    throw new ContractError(
      'step_output_invalid',
      `${hook} step "${declaration.id}" must return exactly {text: non-empty string}`
    );
  }
}
