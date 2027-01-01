import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createAtomicJsonFile, fields, hostError, required, diagnose } from '../desktop-product/batch1-02-host-support.mjs';
import { validDisplayRevision, validImagePlacement, validateMediaAttachment } from './attachment.mjs';
import { mediaMessageStamp, placedMediaKey } from './turn-binding.mjs';
import { imageReceipts, reserveImage, unresolvedImage, versionedFloor } from './turn-image-requests.mjs';
import { createApplicationImages } from './application-images.mjs';
import { assertImageConfigured, createOpenAiMediaProvider } from './openai-compatible.mjs';
import { createMediaSettings } from './settings.mjs';
import { assertImageSupport, imageOptions } from './image-options.mjs';
import { imageBlockSource, imageBody, imagePrompt, scenePrompt, speechText, turnBody } from './turn-text.mjs';
import { createNovelAiPresetStore } from './novelai-presets.mjs';
import { createImagePromptSettings } from './image-prompt-settings.mjs';
import { writeImagePrompt } from './image-prompt-writer.mjs';
import { redactText, withDeadline } from './provider-boundary.mjs';

const identity = ['runtimeId', 'workId', 'sessionId'];
const keyOf = (value, messageId) => JSON.stringify([...identity.map(key => value[key]), messageId]);
// AT settlement advances the session CAS without editing a floor. Bind the
// write to the original branch and textual revision, not the settlement.
function messageKey(snapshot, messageId) {
  const base = keyOf(snapshot, messageId);
  if (snapshot.runtimeId !== 'agent-tavern') return base;
  const scopes = [snapshot.memoryScope, snapshot.agentTavern?.scope].filter(scope => scope !== undefined);
  const scope = scopes[0];
  if (scopes.some(row => !row || identity.some(k => row[k] !== snapshot[k]) ||
    ['workspaceId', 'branchId'].some(k => typeof row[k] !== 'string' || !row[k].trim() || row[k] !== scope[k]))) return null;
  if (scope && ['workspaceId', 'branchId'].some(k => snapshot[k] !== undefined && snapshot[k] !== scope[k])) return null;
  return JSON.stringify([base, scope?.workspaceId ?? snapshot.workspaceId, scope?.branchId ?? snapshot.branchId]);
}
const placementScope = [...identity, 'workspaceId', 'branchId'];
const placementBinding = [...placementScope, 'revision', 'messageId'];
const stale = () => hostError('MEDIA_MESSAGE_STALE', '楼层或图片位置已变化，请重新选择。');
const invalid = () => hostError('MEDIA_INPUT_INVALID', '请核对图片及段落位置。');
function checkBinding(input, extra) {
  fields(input, [...placementBinding, ...extra], 'MEDIA_INPUT_INVALID');
  if (!['sillytavern', 'agent-tavern'].includes(input.runtimeId) ||
      placementBinding.some(k => typeof input[k] !== 'string' || !input[k].trim()) ||
      input.messageId.startsWith('["application-image",')) throw invalid();
}
function placementInput(input) {
  checkBinding(input, ['attachmentId', 'displayRevision', 'afterBlockId', 'expectedPlacement']);
  const { attachmentId, displayRevision, afterBlockId, expectedPlacement } = input;
  const validDestination = afterBlockId === null ? validDisplayRevision(displayRevision)
    : validImagePlacement({ displayRevision, afterBlockId });
  if (typeof attachmentId !== 'string' || !attachmentId.trim() ||
      !validDestination || (expectedPlacement !== null && !validImagePlacement(expectedPlacement))) throw invalid();
}
function verifiedPage(readDisplay, snapshot, message) {
  const view = readDisplay?.(snapshot, message);
  if (!view?.layout) throw hostError('MEDIA_DISPLAY_UNVERIFIED', '无法核对本楼版面，请重开当前存档。');
  const layout = view.layout();
  view.check();
  if (view.signal?.aborted) throw stale();
  return { page: layout, displayed: view };
}
const promptFailure = plugin => plugin
  ? hostError('MEDIA_PROMPT_PLUGIN_FAILED', '所选提示词插件没有生成可用提示词，未发出图片请求。')
  : hostError('MEDIA_PROMPT_MODEL_FAILED', '辅助模型没有生成可用提示词，未发出图片请求。');
const flagOf = value => {
  if (!['on', 'off'].includes(value)) throw hostError('MEDIA_FLAG_INVALID', 'mediaPlugins 只能为 on 或 off');
  return value;
};
const textOnly = error => ({ status: 'text-only', ...(error ? { error } : {}) });
const failureMessages = { MEDIA_NOT_CONFIGURED: '未配置服务', MEDIA_QUOTA_EXCEEDED: '该模型需付费额度，或当前免费额度已用完',
  MEDIA_VOICE_NOT_FOUND: '找不到所选音色',
  MEDIA_PROMPT_REJECTED: '提示词被拒绝，NovelAI 只接受英文提示词',
  MEDIA_MODEL_NOT_FOUND: '服务没有这个模型，请检查模型 ID',
  MEDIA_RATE_LIMITED: '媒体服务请求过于频繁', MEDIA_AUTH_FAILED: '媒体服务凭据无效或无权访问',
  MEDIA_NETWORK_FAILED: '媒体服务连接失败，请检查网络与接口地址',
  MEDIA_TIMEOUT: '媒体请求超时', MEDIA_CANCELLED: '媒体请求已取消', MEDIA_RESPONSE_TOO_LARGE: '媒体响应超过容量限制',
  MEDIA_FORMAT_INVALID: '服务未返回有效媒体，请检查接口协议、模型或音色',
  MEDIA_PARAMETER_UNSUPPORTED: '该服务不支持所选参数，请检查清晰度、比例、张数与模型' };
const pixelPair = value => Array.isArray(value) && value.length === 2 &&
  value.every(n => Number.isSafeInteger(n) && n > 0);
function failure(error) {
  if (!Object.hasOwn(failureMessages, error?.code))
    return { code: 'MEDIA_PROVIDER_FAILED', message: '媒体服务生成失败，请检查网络与服务状态' };
  const { code, requestedPixels, returnedPixels } = error;
  if (code === 'MEDIA_PARAMETER_UNSUPPORTED' && pixelPair(requestedPixels) && pixelPair(returnedPixels)) {
    return { code, message: '请求 ' + requestedPixels.join('×') + ' 像素，服务返回 ' + returnedPixels.join('×') +
      ' 像素，未保存图片。请检查服务是否支持所选尺寸。' };
  }
  return { code, message: failureMessages[code] };
}

/** Plugin-owned attachments; native transcript and model prompt remain the runtime's property. */
export function createMediaPluginsService({ dataRoot, playRead, mediaPlugins, providers, credentialReference,
  fetchImpl, provider, promptModel, promptPlugin, visualContext, onDiagnostic, timeoutMs, maxResponseBytes } = {}) {
  if (typeof playRead !== 'function') throw hostError('MEDIA_BINDING_INVALID', '媒体插件需要现有会话读取入口');
  const storage = createAtomicJsonFile({ file: join(dataRoot, 'media-plugins', 'message-attachments.json') });
  const settings = createMediaSettings({ dataRoot, providers, credentialReference });
  const novelAiPresets = createNovelAiPresetStore({ dataRoot });
  const promptSettings = createImagePromptSettings({ dataRoot });
  const ids = { image: 'plg-image-gen', tts: 'plg-ambient-tts' };
  const flagsPath = join(dataRoot, 'media-plugins', 'flags.json');
  const both = flag => ({ [ids.image]: flagOf(flag) === 'on', [ids.tts]: flag === 'on' });
  const storageError = () => hostError('MEDIA_FLAG_STORAGE', '无法读写配图与朗读开关，请检查媒体设置目录');
  let flags, closed = false;
  try {
    const saved = JSON.parse(readFileSync(flagsPath, 'utf8'));
    // Explicit legacy startup options override a legacy bulk value, never a per-plugin choice.
    flags = saved.pluginFlags ?? both(mediaPlugins ?? saved.mediaPlugins);
    fields(flags, Object.values(ids));
    if (Object.values(ids).some(id => typeof flags[id] !== 'boolean')) throw storageError();
  } catch (error) {
    if (error.code !== 'ENOENT') throw storageError();
    flags = both(mediaPlugins ?? 'off');
  }
  const pending = { image: new Set(), tts: new Set() };
  const generation = { image: 0, tts: 0 };
  const enabled = kind => !closed && flags[ids[kind]];
  const read = () => ({ mediaPlugins: enabled('image') || enabled('tts') ? 'on' : 'off' });
  const readFlags = () => ({ ...read(), pluginFlags: closed ? both('off') : { ...flags } });
  const cancel = kind => {
    generation[kind]++;
    for (const controller of pending[kind]) controller.abort();
  };
  const setFlag = input => {
    const bulk = Object.hasOwn(input ?? {}, 'mediaPlugins');
    fields(input, bulk ? ['mediaPlugins'] : ['pluginId', 'enabled'], 'MEDIA_FLAG_INVALID');
    if (!bulk && (!Object.values(ids).includes(input.pluginId) || typeof input.enabled !== 'boolean'))
      throw hostError('MEDIA_FLAG_INVALID', '请选择配图或朗读，并提供布尔开关');
    if (closed) throw storageError();
    const next = bulk ? both(input.mediaPlugins) : { ...flags, [input.pluginId]: input.enabled };
    const temporary = `${flagsPath}.${randomUUID()}.tmp`;
    let created = false;
    try {
      mkdirSync(join(dataRoot, 'media-plugins'), { recursive: true });
      writeFileSync(temporary, JSON.stringify(bulk ? input : { pluginFlags: next }), { flag: 'wx', mode: 0o600, flush: true });
      created = true;
      renameSync(temporary, flagsPath);
    } catch {
      if (created) try { unlinkSync(temporary); } catch { /* report the original save failure */ }
      throw storageError();
    }
    const previous = flags;
    flags = next;
    for (const kind of Object.keys(ids)) if (previous[ids[kind]] !== next[ids[kind]]) cancel(kind);
    return bulk ? read() : readFlags();
  };
  async function generateMedia(kind, text, mine, options = {}, parentSignal, beforeDispatch) {
    const controller = new AbortController(); pending[kind].add(controller);
    try {
      const current = provider ?? createOpenAiMediaProvider({ providers: await settings.readProviders(), credentialReference, fetchImpl, timeoutMs, maxResponseBytes });
      if (mine !== generation[kind] || closed) return textOnly();
      const lifetime = parentSignal ? AbortSignal.any([parentSignal, controller.signal]) : controller.signal;
      lifetime.throwIfAborted();
      const generate = signal => {
        beforeDispatch?.();
        return current.generate({ kind, text, signal, ...options });
      };
      const result = provider ? await withDeadline('MEDIA', timeoutMs ?? 600_000, lifetime, generate) : await generate(lifetime);
      if (mine !== generation[kind] || closed) return textOnly();
      const media = result.media ?? [result];
      if (options.imageOptions && media.length !== options.imageOptions.count)
        throw hostError('MEDIA_PARAMETER_UNSUPPORTED', '该服务不支持所选张数');
      const attachments = media.map(item => validateMediaAttachment({ attachmentId: randomUUID(), kind: item.kind, mediaType: item.mediaType,
        bytes: item.data.length, url: `data:${item.mediaType};base64,${item.data.toString('base64')}`,
        ...(options.imageOptions ? { imageOptions: { resolution: options.imageOptions.resolution, aspectRatio: options.imageOptions.aspectRatio } } : {}),
        ...(item.generationParameters ? { generationParameters: item.generationParameters } : {}),
        ...(options.speechScope ? { speechScope: options.speechScope } : {}) }));
      return { status: 'attached', attachment: attachments[0], attachments };
    } catch (error) {
      if (mine !== generation[kind] || closed) return textOnly();
      const publicError = failure(error);
      diagnose(onDiagnostic, provider ? hostError(publicError.code, publicError.message) : error);
      return textOnly(publicError);
    } finally { pending[kind].delete(controller); }
  }
  async function preview(input) {
    if (input?.kind === 'tts' && input.action === 'listVoices') {
      fields(input, ['kind', 'action'], 'MEDIA_INPUT_INVALID');
      if (!enabled('tts')) return textOnly();
      const controller = new AbortController(); pending.tts.add(controller);
      try {
        const current = provider ?? createOpenAiMediaProvider({ providers: await settings.readProviders(), credentialReference, fetchImpl, timeoutMs, maxResponseBytes });
        const result = provider ? await withDeadline('MEDIA', timeoutMs ?? 600_000, controller.signal, signal => current.listVoices({ signal }))
          : await current.listVoices({ signal: controller.signal });
        return controller.signal.aborted ? textOnly() : { status: 'ready', ...result };
      } catch (error) {
        if (controller.signal.aborted) return textOnly();
        const issue = failure(error);
        diagnose(onDiagnostic, provider ? hostError(issue.code, issue.message) : error);
        return textOnly(issue);
      }
      finally { pending.tts.delete(controller); }
    }
    fields(input, ['kind', 'text', 'novelAiParameters'], 'MEDIA_INPUT_INVALID');
    if (!['image', 'tts'].includes(input.kind)) throw hostError('MEDIA_INPUT_INVALID', '请选择图片或语音');
    required(input.text, 'text');
    if (!enabled(input.kind)) return textOnly();
    return generateMedia(input.kind, input.text, generation[input.kind], input.kind === 'image' ? { novelAiParameters: input.novelAiParameters } : {});
  }
  async function promptForTurn(body, mine, language = 'zh', explicitPrompt, pluginId, displayed, selectedBlock = false) {
    const kind = 'image';
    // The selected block was already filtered in the context of its whole floor.
    const scene = () => selectedBlock ? body : imageBody(body);
    if (pluginId !== undefined) {
      const fallback = () => ({ text: imagePrompt(body, language), promptSource: 'body-fallback', promptFallback: true,
        promptNotice: '提示词插件未生效，本次已回退为按本楼正文配图。' });
      if (!promptPlugin) {
        if (selectedBlock) throw promptFailure(true);
        diagnose(onDiagnostic, hostError('PLUGIN_NOT_LOADED', '提示词插件市场未配置，回退到本楼正文'));
        return fallback();
      }
      try {
        const prompt = await promptPlugin.composeImagePrompt({ text: scene() }, pluginId);
        if (mine !== generation[kind] || closed) return undefined;
        if (selectedBlock && (!prompt.results?.some(row => row.id === pluginId) ||
            typeof prompt.prompt !== 'string' || !prompt.prompt.trim())) throw promptFailure(true);
        if (prompt.errors?.length) for (const error of prompt.errors)
          diagnose(onDiagnostic, hostError(redactText(error.code), '提示词插件报告错误'));
        return prompt.results?.some(row => row.id === pluginId)
          ? { text: prompt.prompt, negativePrompt: prompt.negativePrompt, promptSource: 'plugin', promptStyle: prompt.style }
          : fallback();
      } catch {
        if (mine !== generation[kind] || closed) return undefined;
        if (selectedBlock) throw promptFailure(true);
        diagnose(onDiagnostic, hostError('PLUGIN_NOT_LOADED', '提示词插件市场不可用，回退到本楼正文'));
        return fallback();
      }
    }
    const configured = await promptSettings.read();
    if (mine !== generation[kind] || closed) return undefined;
    displayed?.check();
    if (explicitPrompt !== undefined || configured.imagePromptMode !== 'on')
      return { text: explicitPrompt ?? scenePrompt(scene(), language), promptSource: explicitPrompt === undefined ? 'body' : 'explicit' };
    if (!promptModel) {
      if (selectedBlock) throw promptFailure(false);
      diagnose(onDiagnostic, hostError('MEDIA_PROMPT_MODEL_UNAVAILABLE', '未配置提示词模型，回退到本楼正文'));
      return { text: imagePrompt(body, language), promptSource: 'body-fallback', promptFallback: true,
        promptNotice: '未配置提示词模型，本次已回退为按本楼正文配图。' };
    }
    const controller = new AbortController(); pending[kind].add(controller);
    try {
      const lifetime = displayed ? AbortSignal.any([displayed.signal, controller.signal]) : controller.signal;
      const prompt = await withDeadline('MEDIA', timeoutMs ?? 600_000, lifetime, signal =>
        writeImagePrompt({ generateText: input => promptModel.generateText(input), body: scene(),
          visualContext: selectedBlock ? undefined : visualContext,
          style: configured.imageStyle, signal }));
      if (mine !== generation[kind] || closed) return undefined;
      return { text: language === 'en' ? prompt.positive : prompt.text, promptSource: 'model', promptStyle: configured.imageStyle, negativePrompt: prompt.negative };
    } catch (error) {
      if (mine !== generation[kind] || closed) return undefined;
      displayed?.check();
      if (selectedBlock) throw promptFailure(false);
      const code = typeof error?.code === 'string' ? redactText(error.code) : 'MEDIA_PROMPT_MODEL_FAILED';
      diagnose(onDiagnostic, hostError(code, '画面提示词生成失败，回退到本楼正文'));
      return { text: imagePrompt(body, language), promptSource: 'body-fallback', promptFallback: true,
        promptNotice: code === 'MEDIA_PROMPT_MODEL_UNAVAILABLE'
          ? '请在进阶分槽位中单独配置低价辅助模型；本次已回退为按本楼正文配图。'
          : '画面提示词生成失败，本次已回退为按本楼正文配图。' };
    } finally { pending[kind].delete(controller); }
  }
  async function project(snapshot, readDisplay) {
    if (!Array.isArray(snapshot?.messages)) return snapshot;
    const entries = read().mediaPlugins === 'on' ? (await storage.read()) ?? {} : {};
    return { ...snapshot, messages: snapshot.messages.map(message => {
      const { mediaAttachments: _old, mediaLayout: _oldLayout, ...original } = message;
      const binding = messageKey(snapshot, message.messageId);
      if (!binding) return original;
      // Only floors with versioned media need their text hashed for lookup.
      const bucket = entries[placedMediaKey(binding)];
      const stamp = bucket ? mediaMessageStamp(snapshot.runtimeId, message) : undefined;
      // Legacy entries predate per-floor bindings and retain their exact source check.
      const entry = bucket?.[stamp] ?? entries[binding] ?? entries[keyOf(snapshot, message.messageId)];
      if (!entry || entry.source !== message.text ||
          (entry.stamp && entry.stamp !== (stamp ?? mediaMessageStamp(snapshot.runtimeId, message)))) return original;
      const visible = entry.attachments.filter(a => enabled(a.kind === 'audio' ? 'tts' : a.kind));
      if (!visible.length) return original;
      if (readDisplay && visible.some(a => a.kind === 'image' && a.placement)) {
        try { original.mediaLayout = verifiedPage(readDisplay, snapshot, message).page; }
        catch (error) {
          // The picture is still available at the floor when the current
          // reader cannot certify its paragraphs. Never reuse a prior layout.
          if (!['MEDIA_MESSAGE_STALE', 'MEDIA_DISPLAY_UNVERIFIED', 'MEDIA_SCOPE_EMPTY'].includes(error.code)) throw error;
        }
      }
      return { ...original, mediaAttachments: visible };
    }) };
  }
  async function currentLayout(input, readDisplay, epoch) {
    if (!enabled('image')) throw hostError('MEDIA_IMAGE_DISABLED', '请先开启剧情配图。');
    const target = Object.fromEntries(identity.map(k => [k, input[k]]));
    const snapshot = await playRead(target);
    if (!enabled('image') || epoch !== generation.image) throw hostError('MEDIA_IMAGE_DISABLED', '请先开启剧情配图。');
    if (identity.some(k => snapshot?.[k] !== input[k]) || snapshot.revision !== input.revision ||
        placementScope.some(k => snapshot.memoryScope?.[k] !== input[k] ||
          (snapshot[k] !== undefined && snapshot[k] !== input[k]))) throw stale();
    const matches = snapshot.messages.filter(row => row.messageId === input.messageId);
    const [message] = matches;
    if (matches.length !== 1 || message.role !== 'assistant' || message.streaming || message.is_hidden ||
        typeof message.text !== 'string') throw stale();
    const binding = messageKey(snapshot, message.messageId);
    if (!binding) throw stale();
    const stamp = mediaMessageStamp(snapshot.runtimeId, message);
    return { ...verifiedPage(readDisplay, snapshot, message), binding, stamp, source: message.text,
      legacy: keyOf(input, input.messageId), workspaceId: input.workspaceId, branchId: input.branchId };
  }
  async function layout(input, readDisplay) {
    checkBinding(input, ['includeImageRequests']);
    if (input.includeImageRequests !== undefined && typeof input.includeImageRequests !== 'boolean') throw invalid();
    const request = { ...input }, epoch = generation.image;
    const current = await currentLayout(request, readDisplay, epoch);
    if (!request.includeImageRequests) return current.page;
    const imageRequests = imageReceipts(await storage.read(), current);
    current.displayed.check();
    if (generation.image !== epoch) throw stale();
    return { ...current.page, imageRequests };
  }
  async function place(input, readDisplay) {
    placementInput(input);
    const request = structuredClone(input);
    const { attachmentId, displayRevision, afterBlockId, expectedPlacement } = request;
    const epoch = generation.image;
    const original = await currentLayout(request, readDisplay, epoch);
    if (original.page.displayRevision !== displayRevision) throw stale();
    if (afterBlockId !== null && !original.page.blocks.some(block => block.blockId === afterBlockId)) throw invalid();
    return storage.change(async (entries = {}) => {
      const { page, binding, stamp, source } = await currentLayout(request, readDisplay, epoch);
      if (binding !== original.binding || stamp !== original.stamp || !isDeepStrictEqual(page, original.page)) throw stale();
      const prev = entries[placedMediaKey(binding)]?.[stamp] ?? entries[binding] ?? entries[original.legacy];
      if (prev && (prev.source !== source || (prev.stamp && prev.stamp !== stamp))) throw stale();
      const entry = versionedFloor(entries, original);
      const matches = entry?.attachments.filter(a => a.attachmentId === attachmentId) ?? [];
      if (matches.length !== 1 || matches[0].kind !== 'image')
        throw hostError('MEDIA_ATTACHMENT_MISSING', '找不到本楼对应的图片。');
      const [image] = matches;
      if (!isDeepStrictEqual(image.placement ?? null, expectedPlacement)) throw stale();
      const placement = afterBlockId === null ? null : { displayRevision, afterBlockId };
      if (placement) image.placement = placement;
      else delete image.placement;
      return { value: entries, result: { status: placement ? 'placed' : 'unplaced', attachmentId, placement } };
    });
  }
  async function generateAt(input, readDisplay) {
    checkBinding(input, ['kind', 'requestId', 'placement', 'count', 'resolution', 'aspectRatio', 'imagePromptPluginId']);
    if (input.kind !== 'image' || input.count !== 1 || !validImagePlacement(input.placement) ||
        typeof input.requestId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(input.requestId) ||
        typeof input.aspectRatio !== 'string' || typeof input.resolution !== 'string' ||
        input.imagePromptPluginId !== undefined && (typeof input.imagePromptPluginId !== 'string' || !input.imagePromptPluginId.trim())) throw invalid();
    const request = structuredClone(input), options = imageOptions(request);
    if (request.imagePromptPluginId === undefined) delete request.imagePromptPluginId;
    const epoch = generation.image;
    const current = await currentLayout(request, readDisplay, epoch);
    const { displayed, page } = current;
    if (page.displayRevision !== request.placement.displayRevision) throw stale();
    const block = page.blocks.find(b => b.blockId === request.placement.afterBlockId);
    if (!block) throw invalid();
    const body = imageBlockSource(page.blocks, block);
    function check() {
      if (!enabled('image') || changingImage || epoch !== generation.image || displayed.signal?.aborted) throw stale();
      displayed.check();
    }
    const ticket = await reserveImage(storage, request, current, check);
    if (ticket.previous) return ticket.previous;
    let dispatched = false;
    try {
      const { image: config } = await settings.readProviders();
      if (!provider) {
        await assertImageConfigured(config, credentialReference);
        assertImageSupport(config, options);
      }
      check();
      const language = ['novelai', 'novelai-proxy'].includes(config?.provider) ? 'en' : 'zh';
      const prompt = await promptForTurn(body, epoch, language, undefined, request.imagePromptPluginId, displayed, true);
      check();
      // A long prompt call may have outlived the original story or swipe.
      // Once the picture is dispatched it belongs only to that original version.
      const latest = await currentLayout(request, readDisplay, epoch);
      if (latest.binding !== current.binding || latest.stamp !== current.stamp || !isDeepStrictEqual(page, latest.page)) throw stale();
      const result = await generateMedia('image', prompt.text, epoch, { imageOptions: options,
        ...(prompt.negativePrompt ? { negativePrompt: prompt.negativePrompt } : {}) }, undefined, () => {
        check();
        dispatched = true;
      });
      if (result.status !== 'attached') {
        check();
        throw unresolvedImage();
      }
      result.promptSource = prompt.promptSource;
      if (prompt.promptStyle !== undefined) result.promptStyle = prompt.promptStyle;
      return await ticket.finish(result);
    } catch (error) {
      if (dispatched) throw unresolvedImage();
      const publicError = ['MEDIA_MESSAGE_STALE', 'MEDIA_PROMPT_PLUGIN_FAILED', 'MEDIA_PROMPT_MODEL_FAILED'].includes(error.code)
        ? { code: error.code, message: error.message } : failure(error);
      return ticket.finish({ status: 'not-sent', error: publicError });
    }
  }
  async function generate(input, readDisplay) {
    if (Object.hasOwn(input ?? {}, 'placement') || Object.hasOwn(input ?? {}, 'requestId')) return generateAt(input, readDisplay);
    fields(input, [...identity, 'revision', 'messageId', 'kind', 'prompt', 'text', 'count', 'resolution', 'aspectRatio', 'scope', 'novelAiParameters', 'imagePromptPluginId'], 'MEDIA_INPUT_INVALID');
    for (const key of [...identity, 'revision', 'messageId']) required(input[key], key);
    if (!['image', 'tts'].includes(input.kind) || input.kind === 'image' && input.prompt !== undefined && typeof input.prompt !== 'string'
      || input.kind === 'tts' && input.text !== undefined && typeof input.text !== 'string'
      || input.kind === 'image' && (input.text !== undefined || input.scope !== undefined
        || input.imagePromptPluginId !== undefined && (typeof input.imagePromptPluginId !== 'string' || !input.imagePromptPluginId || input.prompt !== undefined))
      || input.kind === 'tts' && (input.prompt !== undefined || ['count', 'resolution', 'aspectRatio', 'novelAiParameters'].some(key => input[key] !== undefined))
      || input.kind === 'tts' && input.imagePromptPluginId !== undefined
      || input.kind === 'tts' && input.scope !== undefined && (!['full', 'dialogue-inner', 'dialogue', 'thoughts'].includes(input.scope) || input.text !== undefined))
      throw hostError('MEDIA_INPUT_INVALID', '请选择有效的配图参数或朗读范围');
    const turnImage = input.kind === 'image' && (input.prompt === undefined || ['count', 'resolution', 'aspectRatio', 'novelAiParameters'].some(key => input[key] !== undefined));
    const options = turnImage ? { imageOptions: imageOptions(input), novelAiParameters: input.novelAiParameters }
      : input.kind === 'tts' && input.scope !== undefined ? { speechScope: input.scope === 'full' ? 'full' : 'dialogue-inner' } : {};
    if (!enabled(input.kind)) return textOnly();
    const { kind } = input;
    const mine = generation[kind];
    const target = Object.fromEntries(identity.map(key => [key, input[key]]));
    const { messageId, revision } = input;
    const fromPage = readDisplay && input.prompt === undefined && input.text === undefined;
    const currentMessage = async (writing = false) => {
      const snapshot = await playRead(target);
      const advanced = writing && kind === 'image' && target.runtimeId === 'agent-tavern' &&
        (snapshot?.memoryScope || snapshot?.agentTavern?.scope) &&
        /^\d+$/.test(revision) && /^\d+$/.test(snapshot.revision) && Number.isSafeInteger(Number(snapshot.revision)) &&
        Number(snapshot.revision) > Number(revision);
      if (identity.some(key => snapshot?.[key] !== target[key]) || (snapshot.revision !== revision && !advanced))
        throw hostError('MEDIA_MESSAGE_STALE', '消息已改变，请重新选择');
      const matches = snapshot.messages.filter(row => row.messageId === messageId);
      if (matches.length > 1) throw hostError('MEDIA_MESSAGE_STALE', '消息标识不唯一');
      const [message] = matches;
      if (!message || typeof message.text !== 'string') throw hostError('MEDIA_MESSAGE_MISSING', '找不到当前消息');
      const key = messageKey(snapshot, messageId);
      if (!key) throw hostError('MEDIA_MESSAGE_STALE', '消息不属于当前存档');
      return { key, source: message.text, templateProtocol: snapshot.originalUi?.templateProtocol,
        displayed: fromPage && !writing ? readDisplay(snapshot, message) : undefined,
        stamp: ['agent-tavern', 'sillytavern'].includes(target.runtimeId) ? mediaMessageStamp(target.runtimeId, message) : undefined };
    };
    const { key, source, stamp, templateProtocol, displayed } = await currentMessage();
    if (mine !== generation[kind] || closed) return textOnly();
    const body = displayed ? displayed.body : turnBody(source, templateProtocol);
    const configuredProviders = await settings.readProviders();
    // Don't spend a prompt-model call on an image we already know cannot be generated.
    // The provider still checks again at dispatch, in case access has since changed.
    if (turnImage && !provider && (promptModel || input.imagePromptPluginId)) {
      try { await assertImageConfigured(configuredProviders.image, credentialReference); }
      catch (error) {
        if (mine !== generation[kind] || closed) return textOnly();
        diagnose(onDiagnostic, error);
        return textOnly(failure(error));
      }
    }
    if (mine !== generation[kind] || closed) return textOnly();
    displayed?.check();
    const imageLanguage = ['novelai', 'novelai-proxy'].includes(configuredProviders.image?.provider) ? 'en' : 'zh';
    const image = input.kind === 'image' && turnImage
      ? await promptForTurn(body, mine, imageLanguage, input.prompt, input.imagePromptPluginId, displayed) : undefined;
    if (input.kind === 'image' && turnImage && !image) return textOnly();
    let text;
    if (input.kind === 'image') {
      text = input.prompt ?? image?.text ?? imagePrompt(body, imageLanguage);
    } else if (input.text !== undefined) {
      text = input.text;
    } else if (input.scope !== undefined) {
      text = speechText(body, options.speechScope);
    } else if (configuredProviders.tts?.dialogueOnly === true) {
      const dialogueText = speechText(body, 'dialogue-inner');
      if (dialogueText.trim()) {
        text = dialogueText;
        options.speechScope = 'dialogue-inner';
      } else {
        text = speechText(body, 'full');
        if (fromPage) options.speechScope = 'full';
        else text ||= source;
      }
    } else if (fromPage) {
      text = speechText(body, 'full');
      options.speechScope = 'full';
    } else {
      text = source;
    }
    if (input.kind === 'tts' && !text.trim()) throw hostError('MEDIA_SCOPE_EMPTY',
      options.speechScope === 'dialogue-inner' ? '本楼没有引号内的对话或标记的心里话' : '本楼没有可朗读的正文');
    required(text, input.kind === 'image' ? 'prompt' : 'text');
    if (mine !== generation[kind] || closed) return textOnly();
    displayed?.check();
    const result = await generateMedia(input.kind, text, mine, { ...options,
      ...(image?.negativePrompt ? { negativePrompt: image.negativePrompt } : {}) }, displayed?.signal);
    if (result.status !== 'attached') return result;
    Object.assign(result, Object.fromEntries(['promptSource', 'promptStyle', 'promptFallback', 'promptNotice']
      .filter(key => image?.[key] !== undefined).map(key => [key, image[key]])));
    const { attachment, attachments: generated } = result;
    if (mine !== generation[kind] || closed) return textOnly();
    const latest = await currentMessage(true);
    if (latest.key !== key || latest.source !== source || latest.stamp !== stamp) throw hostError('MEDIA_MESSAGE_STALE', '正文已改变，请重新选择');
    return await storage.change((entries = {}) => {
      if (mine !== generation[kind] || closed) return { value: entries, result: textOnly() };
      // A late block image must not pick up the whole-floor picture or audio
      // of another swipe that happens to have exactly the same words.
      if (stamp) {
        const floor = versionedFloor(entries, { binding: key, stamp, source, legacy: keyOf(target, messageId) });
        if (floor.source !== source || floor.stamp !== stamp) throw stale();
        floor.attachments.push(...generated);
      } else {
        const previous = entries[key];
        const attachments = previous?.source === source ? previous.attachments : [];
        entries[key] = { source, attachments: [...attachments, ...generated] };
      }
      return { value: entries,
        result: { status: 'attached', attachment, attachments: generated,
          ...Object.fromEntries(['promptSource', 'promptStyle', 'promptFallback', 'promptNotice']
            .filter(key => image?.[key] !== undefined).map(key => [key, image[key]])) } };
    });
  }
  async function generateCover({ prompt, style = '', aspectRatio = '3:4', resolution }) {
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000 || typeof style !== 'string' || style.length > 500)
      throw hostError('MEDIA_INPUT_INVALID', '请提供封面提示词（最多 4000 字）和可选风格（最多 500 字）');
    const disabled = () => hostError('MEDIA_IMAGE_DISABLED', '请先开启剧情配图，再生成封面');
    if (!enabled('image')) throw disabled();
    const result = await generateMedia('image', [prompt.trim(), style.trim()].filter(Boolean).join('\n'), generation.image,
      { imageOptions: imageOptions({ aspectRatio, resolution }) });
    if (result.error) throw hostError(result.error.code, result.error.message);
    if (!result.attachment) throw disabled();
    if (result.attachment.kind !== 'image' || result.attachment.bytes > 10 * 1024 * 1024)
      throw hostError('MEDIA_FORMAT_INVALID', '封面须为有效图片，大小不能超过 10 MiB');
    return result.attachment.url;
  }
  let changingImage = 0;
  const applicationImages = createApplicationImages({ storage, keyOf, settings, credentialReference,
    enabled: () => !changingImage && enabled('image'), epoch: () => generation.image,
    generate: (text, mine, options, signal) => generateMedia('image', text, mine, options, signal) });
  async function configure(input, update) {
    const image = input?.kind === 'image';
    // Replacing a key can change the credential before the provider record
    // is committed. Invalidate quotes before that first asynchronous step.
    if (image) { changingImage++; cancel('image'); }
    try {
      const saved = await update(input);
      return { ...readFlags(), ...saved, ...await promptSettings.read(), novelAiPresets: await novelAiPresets.list() };
    } finally { if (image) changingImage--; }
  }
  return Object.freeze({ read, setFlag, generate, project, layout, place, preview, generateCover, applicationImages,
    async readSettings(input = {}) { fields(input, []); return { ...readFlags(), ...await settings.read(), ...await promptSettings.read(),
      novelAiPresets: await novelAiPresets.list() }; },
    saveProvider: input => configure(input, value => settings.save(value)),
    clearKey: input => configure(input, value => settings.clearKey(value)),
    async saveNovelAiPreset(input) { return { ...readFlags(), ...await settings.read(), ...await promptSettings.read(), novelAiPresets: await novelAiPresets.save(input) }; },
    async saveImagePromptOptions(input) { return { ...readFlags(), ...await settings.read(), ...await promptSettings.save(input),
      novelAiPresets: await novelAiPresets.list() }; },
    close() { closed = true; cancel('image'); cancel('tts'); },
  });
}
