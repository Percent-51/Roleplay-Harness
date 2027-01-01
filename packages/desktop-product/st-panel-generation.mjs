import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { fields, hostError } from './batch1-02-host-support.mjs';
import { estimateModelInput, modelOutputLimit } from './model-request-capacity.mjs';
import { validModelSelection } from './normal-model-application-wire.mjs';
import { createGeneratedOpening } from './st-generated-opening.mjs';
import { applicationImageRequest, applicationImageSource, inlineIllustration } from './st-application-image.mjs';
import { authorAppTextProtocol } from '../compatibility/st-compat/bridge/author-app-text.mjs';

const error = (suffix, message) => hostError(`ST_PANEL_GENERATE_${suffix}`, message);
const stale = () => error('STALE', '本次请求已失效，请重新核对面板和费用');
const denied = () => error('DENIED', '请单独确认本次面板生成费用');
const limit = () => error('LIMIT', '面板生成超出本次预算');
const failed = () => error('FAILED', '没有取得可交付的完整文本，请先核对用量');
const busy = () => hostError('TURN_BUSY', '已有面板请求，请先完成或取消');
const validBudget = n => Number.isSafeInteger(n) && n >= 1 && n <= 4096;
const credential = /\b(?:api[-_ ]?key|access[-_ ]?token|authorization|password|client[-_ ]?secret|cookie|credentials?)\b["'\s]*[:=]|\bBearer\s+\S+|\bsk-[\w-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|:\/\/[^\s/@]+:[^\s/@]+@/iu;
const control = /(?:^|\n)\s*(?:system|developer|tool)\s*[:：]|<\|(?:im_start|system|developer|tools?)\|>|["'](?:role|tools?|tool_choice|base_?url|endpoint|modelSelection|messages)["']\s*:/iu;
const validText = value => typeof value === 'string' && value.trim() && value.isWellFormed() && !value.includes('\0') && !credential.test(value);

function checkContext(context) {
  fields(context, ['mode', 'shouldScan']);
  if (context.mode !== 'chat' || typeof context.shouldScan !== 'boolean')
    throw error('CONTEXT', '无法按这张卡要求的方式生成内容');
}

function applicationRequest(application) {
  fields(application, ['frameId', 'body']);
  const invalid = () => error('INPUT', '应用需要有效的有序文本消息');
  if (typeof application.frameId !== 'string' || !application.frameId) throw invalid();
  let request;
  try { request = authorAppTextProtocol().parse(application.body); }
  catch { throw invalid(); }
  if (!request.messages.some(row => row.content.trim()) ||
      request.messages.some(row => row.content.includes('\0') || credential.test(row.content))) throw invalid();
  return request;
}

export function checkPanelDecision(row) {
  fields(row, ['kind', 'capability', 'allow', 'card', 'terms']);
  fields(row.card, ['requestId', 'bindingId', 'cardRevision', 'messageId', 'panelIndex', 'sourceEntryId']);
  if (row.terms?.image !== undefined) {
    fields(row.terms, ['application', 'image', 'billable', 'scope']);
    const image = row.terms.image;
    fields(image, ['provider', 'model', 'width', 'height', 'count', 'notices']);
    if (row.capability !== 'panel.generate' || row.allow !== true || row.terms.application !== true ||
        row.terms.billable !== true || row.terms.scope !== undefined && row.terms.scope !== 'session' ||
        !validText(image.provider) || !validText(image.model) || image.count !== 1 ||
        ![image.width, image.height].every(n => Number.isSafeInteger(n) && n > 0) ||
        !Array.isArray(image.notices) || !image.notices.every(validText)) throw denied();
    return;
  }
  fields(row.terms, ['modelSelection', 'maxTokens', 'billable', 'scope', 'context', 'application']);
  if (row.terms.application !== undefined) {
    if (row.terms.application !== true || row.terms.context !== undefined ||
        row.terms.scope !== undefined && row.terms.scope !== 'session' ||
        !Number.isSafeInteger(row.terms.maxTokens) || row.terms.maxTokens < 1) throw denied();
  } else if (row.terms.context !== undefined) {
    checkContext(row.terms.context);
    if (row.terms.scope !== undefined || !Number.isSafeInteger(row.terms.maxTokens) || row.terms.maxTokens < 1) throw denied();
  } else if ((row.terms.scope !== undefined && row.terms.scope !== 'session') || !validBudget(row.terms.maxTokens)) throw denied();
  if (row.capability !== 'panel.generate' || row.allow !== true || row.terms.billable !== true ||
      !validModelSelection(row.terms.modelSelection)) throw denied();
}

function output(result, { maxTokens, context, application }) {
  if (result?.tool_calls?.length || result?.toolCalls?.length || result?.finishReason !== 'stop' || !validText(result.text)) throw failed();
  const usage = result.receipt?.usage ?? result.usage;
  const reported = usage?.outputTokens ?? usage?.completion_tokens ?? usage?.output_tokens;
  if (context || application) {
    if (reported !== undefined && (!Number.isSafeInteger(reported) || reported < 1 || reported > maxTokens)) throw failed();
  } else {
    const bytes = Buffer.byteLength(result.text), tokens = reported ?? bytes;
    if (bytes > 16384 || !Number.isSafeInteger(tokens) || tokens < 1 || tokens > maxTokens) throw limit();
  }
  return { text: result.text };
}

// A single current archive owns one short-lived quote. Neither prompt nor consent
// is serialized. The request ID cannot be exchanged for another prompt.
export function createPanelGeneration({ approve, readDefault, model, inspect, plan, applicationImages }) {
  let current, sessionGrant, applicationGrant, imageGrant, revokedBinding;
  // Indexed by the host's live document, never an application-supplied ID.
  let illustrations = new WeakMap();
  const opening = createGeneratedOpening({ inspect, approve });
  const grantIdentity = task => ({ bindingId: task.bindingId, card: task.identity.card, grant: task.identity.grant,
    selection: task.terms.modelSelection, modelRevision: task.modelRevision,
    ...(task.application && { providerRevision: task.modelInfo.providerRevision, messageId: task.messageId,
      panelIndex: task.panelIndex, sourceEntryId: task.sourceEntryId }) });
  const imageIdentity = task => ({ bindingId: task.bindingId, sessionId: task.scope.sessionId,
    source: task.imageSource, grant: task.identity.grant, revision: task.imagePlan.revision,
    steps: task.imagePlan.steps, terms: task.imagePlan.image });
  const release = task => {
    clearTimeout(task.timer);
    if (task.onRetire) task.identity.applicationSignal.removeEventListener('abort', task.onRetire);
    if (current === task) current = undefined;
  };
  const abortCurrent = sessionId => {
    if (!current || sessionId && current.scope.sessionId !== sessionId) return;
    const task = current;
    if (task.imagePlan) imageGrant = undefined;
    release(task);
    task.controller.abort(error('CANCELLED', '已中止面板生成，请先核对用量'));
  };
  function retire(sessionId) {
    opening.retire(sessionId);
    illustrations = new WeakMap();
    if (!sessionId || sessionGrant?.key.card.sessionId === sessionId) sessionGrant = undefined;
    if (!sessionId || applicationGrant?.key.card.sessionId === sessionId) applicationGrant = undefined;
    if (!sessionId || imageGrant?.sessionId === sessionId) imageGrant = undefined;
    if (!sessionId || revokedBinding?.sessionId === sessionId) revokedBinding = undefined;
    abortCurrent(sessionId);
  }
  async function modelInfo(selection) {
    const settings = await model.settings.read();
    const group = settings.ok && settings.value.providers.find(row => row.id === selection.provider);
    const info = group?.modelDetails?.find(row => row.id === selection.model);
    if (!group?.active || !info || !Number.isSafeInteger(group.revision)) throw error('MODEL', '请先核对主模型和上下文设置');
    return { providerRevision: group.revision, contextWindow: info.contextWindow, max_output_tokens: info.max_output_tokens };
  }
  const verify = async task => {
    if (task.imagePlan) {
      if (!await task.imagePlan.current()) throw stale();
    } else {
      const { selection, revision } = (await readDefault()).value;
      if (revision !== task.modelRevision || !equal(selection, task.terms.modelSelection)) throw stale();
      if (task.modelInfo && !equal(await modelInfo(selection), task.modelInfo)) throw stale();
    }
    if (task.plan && !await task.plan.current()) throw stale();
    if (!equal(await inspect(task), task.identity)) throw stale();
    task.checkBinding();
    if (current !== task) throw stale();
    task.controller.signal.throwIfAborted();
  };
  async function prepare(input, checkBinding) {
    fields(input, ['bindingId', 'scope', 'cardRevision', 'expectedRevision', 'messageId', 'panelIndex', 'sourceEntryId', 'prompt', 'maxTokens', 'approvalScope', 'context', 'application']);
    if (input.approvalScope !== undefined && !['once', 'session'].includes(input.approvalScope)) throw denied();
    let inputBytes, request, picture;
    if (input.application !== undefined) {
      if (input.prompt !== undefined || input.maxTokens !== undefined || input.context !== undefined || input.approvalScope === 'session') throw denied();
      if (input.application?.image !== undefined) picture = applicationImageRequest(input.application, validText);
      else request = applicationRequest(input.application);
    } else {
      if (typeof input.prompt !== 'string') throw error('INPUT', '仅接受普通用户提示文本');
      inputBytes = Buffer.byteLength(input.prompt);
      if (input.context !== undefined) {
        checkContext(input.context);
        if (input.maxTokens !== undefined || input.approvalScope === 'session') throw denied();
      } else if (inputBytes > 8192 || !validBudget(input.maxTokens)) throw limit();
      if (!validText(input.prompt) || control.test(input.prompt)) throw error('INPUT', '仅接受普通用户提示文本');
    }
    if (current) throw busy();
    const { bindingId, cardRevision, messageId, panelIndex, sourceEntryId, maxTokens } = input;
    const identity = await inspect(input);
    const { selection, revision } = picture ? {} : (await readDefault()).value;
    if (!picture && (!validModelSelection(selection) || Object.values(selection).some(value => credential.test(value) || /:\/\//.test(value))))
      throw error('MODEL', '请先选择可用主模型');
    checkBinding();
    if (current) throw busy();
    const requestId = randomUUID();
    const card = { requestId, bindingId, cardRevision, messageId, panelIndex, sourceEntryId };
    const terms = picture ? { application: true, billable: true } : { modelSelection: selection, maxTokens, billable: true,
      ...(input.approvalScope === 'session' && { scope: 'session' }) };
    const task = { ...input, card, terms, identity, checkBinding, modelRevision: revision,
      controller: new AbortController(), started: false };
    // Reserve the binding before reading mutable sources. A switch or revocation
    // must also retire a plan which has not returned its quote yet.
    opening.retire();
    current = task;
    let inputTokensEstimate;
    if (input.context || request || picture) {
      try {
        if (request || picture) {
          const lifetime = identity.applicationSignal;
          if (!lifetime || lifetime.aborted) throw stale();
          // An application mounted without a provider remains read-only even
          // if a new provider is configured before it attempts another lookup.
          if (picture && !identity.imageReady) picture = { reference: picture.reference };
          if (input.application.inlineReplyId !== undefined) {
            const prior = illustrations.get(lifetime);
            if (prior?.requestId === input.application.inlineReplyId && prior.revision === input.expectedRevision &&
                prior.grant === identity.grant && inlineIllustration(picture.intent, prior.text)) {
              illustrations.delete(lifetime);
            } else {
              // Re-rendered history and unrelated pictures stay lookups.
              picture = { reference: picture.reference };
            }
          } else if (request || picture.intent) illustrations.delete(lifetime);
          task.onRetire = () => { if (current === task) abortCurrent(); };
          lifetime.addEventListener('abort', task.onRetire, { once: true });
          task.request = request;
          terms.application = true;
        } else {
          task.plan = await plan(task);
          terms.context = input.context;
          task.approval = 'once';
        }
        if (picture) {
          const service = applicationImages?.();
          if (!service) throw hostError('MEDIA_NOT_CONFIGURED', '请先配置配图服务。');
          const source = task.imageSource = applicationImageSource(cardRevision, { ...card, appId: identity.appId });
          const result = await service.prepare({ scope: task.scope, requestId, source, ...picture });
          if (result.status) {
            if (!equal(await inspect(task), identity) || current !== task) throw stale();
            checkBinding();
            release(task);
            return result;
          }
          if (!validText(result.preview) || !validText(result.image.model)) throw error('INPUT', '请核对图片描述和配图设置');
          task.imagePlan = result;
          terms.image = result.image;
          task.approval = !input.application.inlineReplyId && equal(imageGrant, imageIdentity(task)) ? 'session' : 'once';
        } else {
          task.modelInfo = await modelInfo(selection);
          const messages = (request ?? task.plan).messages;
          inputTokensEstimate = estimateModelInput(messages);
          inputBytes = Buffer.byteLength(JSON.stringify({ messages }));
          terms.maxTokens = modelOutputLimit(task.modelInfo, inputTokensEstimate, task.plan?.generation.maxOutputTokens);
        }
        await verify(task);
      } catch (cause) {
        release(task);
        task.controller.signal.throwIfAborted();
        throw cause;
      }
    }
    if (!input.context && !picture) {
      const grant = request ? applicationGrant : sessionGrant;
      const matches = grant && equal(grant.key, grantIdentity(task));
      if (!matches && !request) sessionGrant = undefined;
      const policy = revokedBinding?.bindingId === bindingId ? 'once' : identity.authorization;
      task.approval = input.approvalScope ? 'once' : matches && terms.maxTokens <= grant.maxTokens ? 'session' : policy;
    }
    const expiresAt = task.expiresAt = Date.now() + 120000;
    task.timer = setTimeout(() => release(task), 120000).unref();
    const quote = { requestId, expiresAt, card, terms, authorization: task.approval, inputBytes };
    if (picture) return { ...quote, preview: task.imagePlan.preview,
      billingNotice: '仅把以下图片描述与参数送至已选配图服务，图片将交给本应用。每张都可能收费，取消或中断也可能计费。免问仅对本次游玩中此应用和相同配图规格生效。' };
    if (request) return { ...quote, inputTokensEstimate,
      billingNotice: '将以下应用对话发送给当前主模型，可能含应用里的历史，不附加主聊天。每次生成均可能收费，取消或中断也可能计费。选择免问仅限本次游玩的这个应用。' };
    if (input.context) return { ...quote, inputTokensEstimate,
      billingNotice: '本次生成会将临时提示、本档可见历史、人设、预设和选中的世界书内容发送给主模型。面板能收到回复，可能引用这些内容。生成会产生费用，取消或断流仍可能计费。' };
    return { ...quote, inputTokensUpperBound: inputBytes,
      billingNotice: terms.scope === 'session' || task.approval === 'session'
        ? '本卡会话内，限额内的后续请求无需重复确认，每次生成均可能产生费用。取消或超时仍可能计费。'
        : '本次将面板提示发送给所选主模型，可能产生费用。取消或超时仍可能计费。' };
  }
  async function execute(task) {
    const { terms: { modelSelection, maxTokens }, controller: { signal } } = task;
    if (task.imagePlan) {
      await verify(task);
      if (task.terms.scope === 'session') imageGrant = imageIdentity(task);
      try { return await task.imagePlan.render(signal, () => verify(task)); }
      catch (cause) {
        imageGrant = undefined;
        signal.throwIfAborted();
        throw cause;
      }
    }
    let available;
    try { available = await model.assertModelSelection(modelSelection); }
    catch { throw error('MODEL', '主模型不可用'); }
    if (available !== true) throw error('MODEL', '主模型不可用');
    await verify(task);
    if (task.terms.scope === 'session') {
      const grant = { key: grantIdentity(task), maxTokens };
      if (task.request) applicationGrant = grant;
      else sessionGrant = grant;
    }
    let result;
    const payload = task.request ?? task.plan;
    try {
      result = await model.transport.run({ modelSelection, maxTokens, signal,
        messages: payload?.messages ?? [{ role: 'user', content: task.prompt }], contextInsight: { scene: 'st' },
        callContext: { scene: 'st', role: 'script', phase: 'panel.generate', toolRound: 0, requestId: task.card.requestId },
        ...(payload ? { generation: payload.generation, temperature: payload.temperature,
          expectedProviderRevision: task.modelInfo.providerRevision, onModelProgress() {
          if (current === task && !signal.aborted) task.timer.refresh();
        } } : { onTextProgress(text) {
          if (Buffer.byteLength(text) > 16384) task.controller.abort(limit());
        } }) });
    } catch (cause) {
      signal.throwIfAborted();
      if (payload && cause?.code === 'MODEL_SETTINGS_STALE') throw stale();
      throw failed();
    }
    signal.throwIfAborted();
    await verify(task);
    const delivered = output(result, task.terms);
    if (!task.request) opening.remember(task, delivered.text);
    else illustrations.set(task.identity.applicationSignal, { requestId: task.card.requestId,
      revision: task.expectedRevision, grant: task.identity.grant, text: delivered.text });
    return delivered;
  }
  async function invoke(method, input, checkBinding) {
    if (method === 'prepare') return prepare(input, checkBinding);
    fields(input, ['bindingId', 'scope', 'requestId', ...(method === 'generate' ? ['confirmation', 'approvalScope'] : [])]);
    if (method === 'revoke' && input.requestId === undefined) {
      retire(input.scope.sessionId);
      revokedBinding = { bindingId: input.bindingId, sessionId: input.scope.sessionId };
      return { status: 'revoked' };
    }
    const task = current;
    if (!task || task.card.requestId !== input.requestId || task.bindingId !== input.bindingId || !equal(task.scope, input.scope)) throw stale();
    if (method === 'cancel' || method === 'revoke') {
      if (method === 'cancel') abortCurrent(task.scope.sessionId);
      else {
        retire(task.scope.sessionId);
        revokedBinding = { bindingId: task.bindingId, sessionId: task.scope.sessionId };
      }
      return { status: method === 'cancel' ? 'cancelled' : 'revoked' };
    }
    if (method !== 'generate') throw denied();
    if (task.started || !task.expiresAt || Date.now() >= task.expiresAt) throw stale();
    const automatic = ['default', 'card', 'session'].includes(task.approval);
    let terms = task.terms;
    if (input.approvalScope !== undefined) {
      if (!(task.request || task.imagePlan) || automatic || input.approvalScope !== 'session') throw denied();
      terms = { ...terms, scope: 'session' };
    }
    if ((!automatic || input.confirmation !== undefined) && !approve({ kind: 'st-panel-generate', capability: 'panel.generate', allow: true,
      card: task.card, terms, confirmation: input.confirmation })) throw denied();
    // Consume before any await. A lost response never reopens a paid operation.
    task.started = true;
    task.terms = terms;
    clearTimeout(task.timer);
    if (!task.imagePlan) task.timer = setTimeout(() => task.controller.abort(error('TIMEOUT', '生成超时，请先核对用量')), task.modelInfo ? 90000 : 15000);
    const { signal } = task.controller;
    const aborted = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    try { return await Promise.race([execute(task), aborted]); }
    finally { release(task); }
  }
  return { invoke, retire, openingAction: opening.action, busy: id => current?.started && current.scope.sessionId === id };
}
