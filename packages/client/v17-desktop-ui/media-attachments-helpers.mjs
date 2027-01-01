// Shared pure helper for normalizing persisted message-level media attachments
// returned by playRead (`messages[i].mediaAttachments`).
// Contract (A1 2026-12-28 07:38):
//   { attachmentId, kind: 'image' | 'audio', mediaType, bytes, url, imageOptions?, speechScope? }
// Strictly read-only display/replay projection: never triggers generate(), never passes to author cards.

const VALID_KINDS = new Set(['image', 'audio']);

function isSafeMediaUrl(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:image/') || trimmed.startsWith('data:audio/')) return true;
  if (trimmed.startsWith('blob:')) return true;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return true;
  if (trimmed.startsWith('/')) return true;
  return false;
}

function normalizeMediaPlacement(rawPlacement) {
  if (!rawPlacement || typeof rawPlacement !== 'object' || Array.isArray(rawPlacement)) return null;
  const displayRevision = typeof rawPlacement.displayRevision === 'string'
    ? rawPlacement.displayRevision.trim()
    : '';
  const afterBlockId = typeof rawPlacement.afterBlockId === 'string'
    ? rawPlacement.afterBlockId.trim()
    : '';
  if (!displayRevision || !afterBlockId) return null;
  return { displayRevision, afterBlockId };
}

export function normalizeMessageMediaAttachments(rawList) {
  if (!Array.isArray(rawList) || !rawList.length) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const attachmentId = typeof item.attachmentId === 'string' ? item.attachmentId.trim() : '';
    const kind = typeof item.kind === 'string' ? item.kind.trim() : '';
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    if (!attachmentId || !VALID_KINDS.has(kind) || !isSafeMediaUrl(url)) continue;
    if (seen.has(attachmentId)) continue;
    seen.add(attachmentId);
    const normalized = {
      attachmentId,
      kind,
      mediaType: typeof item.mediaType === 'string' ? item.mediaType : '',
      bytes: Number.isFinite(Number(item.bytes)) && Number(item.bytes) >= 0 ? Number(item.bytes) : 0,
      url,
    };
    if (item.imageOptions && typeof item.imageOptions === 'object' && !Array.isArray(item.imageOptions)) {
      normalized.imageOptions = item.imageOptions;
    }
    if (item.speechScope !== undefined && item.speechScope !== null) {
      normalized.speechScope = typeof item.speechScope === 'string' ? item.speechScope : String(item.speechScope);
    }
    if (kind === 'image') {
      const placement = normalizeMediaPlacement(item.placement);
      if (placement) normalized.placement = placement;
    }
    out.push(normalized);
  }
  return out;
}

export function partitionMessageMediaAttachments(rawList) {
  const all = normalizeMessageMediaAttachments(rawList);
  const images = [];
  const audios = [];
  for (const item of all) {
    if (item.kind === 'image') images.push(item);
    else if (item.kind === 'audio') audios.push(item);
  }
  return { images, audios, all };
}

export function resolveLatestMediaUrl(rawList, kind, { enabled = true } = {}) {
  if (!enabled || !VALID_KINDS.has(kind)) return '';
  const all = normalizeMessageMediaAttachments(rawList);
  for (let i = all.length - 1; i >= 0; i -= 1) {
    if (all[i].kind === kind) return all[i].url;
  }
  return '';
}

const SPEECH_SCOPE_LABELS = Object.freeze({
  full: '全文',
  'dialogue-inner': '对白+心理',
  dialogue: '对白',
  thoughts: '心理',
});

export function formatMediaAttachmentLabel(att, index = 0, total = 1) {
  const num = total > 1 ? ` #${index + 1}` : '';
  if (!att || typeof att !== 'object') return `已保存附件${num}`;
  if (att.kind === 'audio') {
    const rawScope = typeof att.speechScope === 'string' ? att.speechScope.trim() : '';
    const scopeLabel = rawScope ? (SPEECH_SCOPE_LABELS[rawScope] || rawScope) : '';
    return `已保存语音${num}${scopeLabel ? ` · ${scopeLabel}` : ''}`;
  }
  if (att.kind === 'image') {
    const opts = att.imageOptions && typeof att.imageOptions === 'object' ? att.imageOptions : null;
    const parts = [];
    if (opts?.resolution) parts.push(String(opts.resolution).trim());
    if (opts?.aspectRatio) parts.push(String(opts.aspectRatio).trim());
    const optLabel = parts.filter(Boolean).join(' · ');
    return `已保存配图${num}${optLabel ? ` · ${optLabel}` : ''}`;
  }
  return `已保存附件${num}`;
}

export const TURN_IMAGE_COUNTS = Object.freeze([1, 2, 3, 4]);
export const TURN_IMAGE_RESOLUTIONS = Object.freeze(['1K', '2K']);
export const TURN_IMAGE_ASPECT_RATIOS = Object.freeze(['1:1', '16:9', '9:16', '4:3', '3:4']);
export const TURN_TTS_SCOPES = Object.freeze([
  Object.freeze({ value: 'full', label: '朗读全文' }),
  Object.freeze({ value: 'dialogue-inner', label: '只读对白与心里话' }),
]);

const ALLOWED_IMAGE_COUNTS = new Set(TURN_IMAGE_COUNTS);
const ALLOWED_IMAGE_RESOLUTIONS = new Set(TURN_IMAGE_RESOLUTIONS);
const ALLOWED_IMAGE_ASPECT_RATIOS = new Set(TURN_IMAGE_ASPECT_RATIOS);
const ALLOWED_TTS_SCOPES = new Set(TURN_TTS_SCOPES.map((item) => item.value));

export function buildTurnMediaGeneratePayload(base = {}, opts = {}) {
  const payload = { ...base };
  // Floor-level media actions never send user-edited prompt/text overrides.
  delete payload.prompt;
  delete payload.text;
  delete payload.imagePromptPluginId;
  const kind = typeof payload.kind === 'string' ? payload.kind.trim() : '';
  if (kind === 'image') {
    if (opts.count !== undefined && opts.count !== null && opts.count !== '') {
      const n = Number(opts.count);
      if (Number.isInteger(n) && ALLOWED_IMAGE_COUNTS.has(n)) payload.count = n;
    }
    if (opts.resolution !== undefined && opts.resolution !== null && String(opts.resolution).trim() !== '') {
      const res = String(opts.resolution).trim().toUpperCase();
      if (ALLOWED_IMAGE_RESOLUTIONS.has(res)) payload.resolution = res;
    }
    if (opts.aspectRatio !== undefined && opts.aspectRatio !== null && String(opts.aspectRatio).trim() !== '') {
      const ratio = String(opts.aspectRatio).trim();
      if (ALLOWED_IMAGE_ASPECT_RATIOS.has(ratio)) payload.aspectRatio = ratio;
    }
    if (typeof opts.imagePromptPluginId === 'string' && opts.imagePromptPluginId.trim() !== '') {
      payload.imagePromptPluginId = opts.imagePromptPluginId.trim();
    }
  } else if (kind === 'tts') {
    if (opts.scope !== undefined && opts.scope !== null && String(opts.scope).trim() !== '') {
      const scope = String(opts.scope).trim();
      if (ALLOWED_TTS_SCOPES.has(scope)) payload.scope = scope;
    }
  }
  return payload;
}

function coerceGeneratedAttachment(item, fallbackKind) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const kind = item.kind === 'image' || item.kind === 'audio'
    ? item.kind
    : (fallbackKind === 'tts' ? 'audio' : fallbackKind === 'image' ? 'image' : '');
  const rawUrl = typeof item.url === 'string' && item.url.trim()
    ? item.url.trim()
    : typeof item.dataUrl === 'string' && item.dataUrl.trim()
      ? item.dataUrl.trim()
      : (typeof item.base64 === 'string' && item.base64.trim()
        ? `data:${item.mimeType || item.mediaType || (kind === 'audio' ? 'audio/mpeg' : 'image/png')};base64,${item.base64.trim()}`
        : '');
  if (!kind || !isSafeMediaUrl(rawUrl)) return null;
  const attachmentId = typeof item.attachmentId === 'string' && item.attachmentId.trim()
    ? item.attachmentId.trim()
    : '';
  if (!attachmentId) return null;
  const out = {
    attachmentId,
    kind,
    mediaType: typeof item.mediaType === 'string' ? item.mediaType : (typeof item.mimeType === 'string' ? item.mimeType : ''),
    bytes: Number.isFinite(Number(item.bytes)) && Number(item.bytes) >= 0 ? Number(item.bytes) : 0,
    url: rawUrl,
  };
  if (item.imageOptions && typeof item.imageOptions === 'object' && !Array.isArray(item.imageOptions)) {
    out.imageOptions = item.imageOptions;
  }
  if (item.speechScope !== undefined && item.speechScope !== null) {
    out.speechScope = typeof item.speechScope === 'string' ? item.speechScope : String(item.speechScope);
  }
  return out;
}

export function mergeGeneratedMediaAttachments(existing, response, { fallbackKind = '' } = {}) {
  const base = normalizeMessageMediaAttachments(existing);
  const seen = new Set(base.map((a) => a.attachmentId));
  const rawCandidates = [];
  if (Array.isArray(response?.attachments) && response.attachments.length) {
    rawCandidates.push(...response.attachments);
  }
  if (response?.attachment && typeof response.attachment === 'object') {
    rawCandidates.push(response.attachment);
  }
  const added = [];
  const merged = base.slice();
  for (const raw of rawCandidates) {
    const norm = coerceGeneratedAttachment(raw, fallbackKind);
    if (!norm) continue;
    if (seen.has(norm.attachmentId)) continue;
    seen.add(norm.attachmentId);
    merged.push(norm);
    added.push(norm);
  }
  return { attachments: merged, added };
}

export function formatTurnMediaError(error, kind = 'image') {
  const code = typeof error?.code === 'string' ? error.code.trim() : '';
  const rawMsg = typeof error?.message === 'string' ? error.message.trim() : '';
  if (code === 'MEDIA_SCOPE_EMPTY') {
    return rawMsg || '当前楼层没有可朗读的对白或心理内容，可改选「朗读全文」';
  }
  if (code === 'MEDIA_PARAMETER_UNSUPPORTED') {
    return rawMsg || (kind === 'tts'
      ? '当前语音通道不支持所选朗读范围参数，已保留原状态，请更换通道或改用默认参数'
      : '当前生图通道不支持所选数量、分辨率或画幅参数，已保留原状态，请调整参数后重试');
  }
  if (rawMsg) return rawMsg;
  return kind === 'tts' ? '朗读失败，请检查语音插件配置' : '插画生成失败，请检查配图插件配置';
}

export function computeMessageFloorFingerprint(msg) {
  if (!msg || typeof msg !== 'object') return '';
  const body = typeof msg.originalSourceText === 'string' && msg.originalSourceText.length
    ? msg.originalSourceText
    : (typeof msg.text === 'string' && msg.text.length
      ? msg.text
      : (Array.isArray(msg.paragraphs) ? msg.paragraphs.join('\n') : ''));
  const raw = `${msg.swipeId ?? msg.swipe_id ?? 0}::${msg.versionIdx ?? ''}::${body}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${raw.length}:${(h >>> 0).toString(36)}`;
}

export function captureTurnMediaTarget({ cardId, sessionId, branchId = '', messageId, revision, floorFingerprint } = {}) {
  return Object.freeze({
    cardId: String(cardId ?? ''),
    sessionId: String(sessionId ?? ''),
    branchId: String(branchId ?? ''),
    messageId: String(messageId ?? ''),
    revision: String(revision ?? ''),
    floorFingerprint: String(floorFingerprint ?? ''),
  });
}

export function isTurnMediaTargetStillCurrent(captured, live) {
  if (!captured || typeof captured !== 'object' || !live || typeof live !== 'object') return false;
  if (!captured.sessionId || !captured.messageId) return false;
  return captured.cardId === live.cardId
    && captured.sessionId === live.sessionId
    && captured.branchId === live.branchId
    && captured.messageId === live.messageId
    && captured.revision === live.revision
    && captured.floorFingerprint === live.floorFingerprint;
}

export function findMatchingAudioAttachment(rawList, targetScope = 'full') {
  const { audios } = partitionMessageMediaAttachments(rawList);
  for (let i = audios.length - 1; i >= 0; i -= 1) {
    const att = audios[i];
    const scope = typeof att.speechScope === 'string' ? att.speechScope.trim() : '';
    if (targetScope === 'dialogue-inner') {
      if (scope === 'dialogue-inner') return att;
    } else if (targetScope === 'full') {
      if (!scope || scope === 'full') return att;
    }
  }
  return null;
}

export function resolveGeneratedSpeechScope(response, addedAtts = [], fallbackScope = 'full') {
  const candidates = [
    addedAtts?.[0]?.speechScope,
    response?.attachment?.speechScope,
    response?.attachments?.[0]?.speechScope,
    response?.speechScope,
  ];
  for (const raw of candidates) {
    if (typeof raw === 'string' && raw.trim()) return raw.trim();
  }
  return typeof fallbackScope === 'string' && fallbackScope.trim() ? fallbackScope.trim() : 'full';
}

// ==================== Turn Media Paragraph Placement (docs/turn-media-placement.md) ====================

const PLACEMENT_RUNTIMES = new Set(['sillytavern', 'agent-tavern']);

export function normalizeTurnMediaLayout(rawLayout) {
  if (!rawLayout || typeof rawLayout !== 'object' || Array.isArray(rawLayout)) return null;
  const displayRevision = typeof rawLayout.displayRevision === 'string'
    ? rawLayout.displayRevision.trim()
    : '';
  if (!displayRevision || !Array.isArray(rawLayout.blocks) || rawLayout.blocks.length === 0) {
    return null;
  }
  const seen = new Set();
  const blocks = [];
  for (const item of rawLayout.blocks) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const blockId = typeof item.blockId === 'string' ? item.blockId.trim() : '';
    if (!blockId || seen.has(blockId)) continue;
    if (typeof item.text !== 'string' || typeof item.html !== 'string') continue;
    seen.add(blockId);
    blocks.push({
      blockId,
      text: item.text,
      html: item.html,
    });
  }
  if (!blocks.length) return null;
  return { displayRevision, blocks };
}

export function buildTurnMediaPlacementBinding(card, snapshot, messageId) {
  const memoryScope = snapshot?.memoryScope;
  if (!memoryScope || typeof memoryScope !== 'object' || Array.isArray(memoryScope)) return null;
  const workspaceId = typeof memoryScope.workspaceId === 'string' ? memoryScope.workspaceId.trim() : '';
  const branchId = typeof memoryScope.branchId === 'string' ? memoryScope.branchId.trim() : '';
  if (!workspaceId || !branchId) return null;

  const runtimeId = typeof (card?.runtimeId || snapshot?.runtimeId) === 'string'
    ? String(card?.runtimeId || snapshot?.runtimeId).trim()
    : '';
  if (!PLACEMENT_RUNTIMES.has(runtimeId)) return null;
  const workId = typeof (snapshot?.workId || card?.workId || card?.id) === 'string'
    ? String(snapshot?.workId || card?.workId || card?.id).trim()
    : '';
  const sessionId = typeof (snapshot?.sessionId || card?.sessionId) === 'string'
    ? String(snapshot?.sessionId || card?.sessionId).trim()
    : '';
  const revision = snapshot?.revision !== undefined && snapshot?.revision !== null
    ? String(snapshot.revision)
    : '';
  const cleanMessageId = messageId !== undefined && messageId !== null
    ? String(messageId).trim()
    : '';
  if (!workId || !sessionId || !revision || !cleanMessageId) return null;

  if (memoryScope.runtimeId !== undefined && String(memoryScope.runtimeId).trim() !== runtimeId) return null;
  if (memoryScope.workId !== undefined && String(memoryScope.workId).trim() !== workId) return null;
  if (memoryScope.sessionId !== undefined && String(memoryScope.sessionId).trim() !== sessionId) return null;

  return {
    workspaceId,
    runtimeId,
    workId,
    sessionId,
    branchId,
    revision,
    messageId: cleanMessageId,
  };
}

export function buildTurnMediaPlacePayload(binding, {
  attachmentId,
  displayRevision,
  afterBlockId = null,
  expectedPlacement = null,
} = {}) {
  if (!binding || typeof binding !== 'object' || Array.isArray(binding)) return null;
  const workspaceId = typeof binding.workspaceId === 'string' ? binding.workspaceId.trim() : '';
  const runtimeId = typeof binding.runtimeId === 'string' ? binding.runtimeId.trim() : '';
  const workId = typeof binding.workId === 'string' ? binding.workId.trim() : '';
  const sessionId = typeof binding.sessionId === 'string' ? binding.sessionId.trim() : '';
  const branchId = typeof binding.branchId === 'string' ? binding.branchId.trim() : '';
  const revision = binding.revision !== undefined && binding.revision !== null ? String(binding.revision) : '';
  const messageId = typeof binding.messageId === 'string' ? binding.messageId.trim() : '';
  if (!workspaceId || !PLACEMENT_RUNTIMES.has(runtimeId) || !workId || !sessionId || !branchId || !revision || !messageId) {
    return null;
  }
  const cleanAttachmentId = typeof attachmentId === 'string' ? attachmentId.trim() : '';
  const cleanDisplayRevision = typeof displayRevision === 'string' ? displayRevision.trim() : '';
  if (!cleanAttachmentId || !cleanDisplayRevision) return null;

  let normalizedAfterBlockId = null;
  if (afterBlockId !== null && afterBlockId !== undefined) {
    if (typeof afterBlockId !== 'string' || !afterBlockId.trim()) return null;
    normalizedAfterBlockId = afterBlockId.trim();
  }

  let normalizedExpected = null;
  if (expectedPlacement !== null && expectedPlacement !== undefined) {
    normalizedExpected = normalizeMediaPlacement(expectedPlacement);
    if (!normalizedExpected) return null;
  }

  return {
    workspaceId,
    runtimeId,
    workId,
    sessionId,
    branchId,
    revision,
    messageId,
    attachmentId: cleanAttachmentId,
    displayRevision: cleanDisplayRevision,
    afterBlockId: normalizedAfterBlockId,
    expectedPlacement: normalizedExpected,
  };
}

export function planTurnMediaParagraphPlacement({
  attachments,
  mediaLayout = null,
  imageEnabled = true,
  isTranslated = false,
  hasAuthorFrame = false,
} = {}) {
  const { images, audios } = partitionMessageMediaAttachments(attachments);
  if (imageEnabled === false) {
    return {
      mode: 'floor',
      blocks: [],
      floorImages: [],
      floorAudios: audios,
      fallbackNotices: [],
      hiddenImagesCount: images.length,
    };
  }

  const normalizedLayout = normalizeTurnMediaLayout(mediaLayout);
  const canUseBlocks = !isTranslated && !hasAuthorFrame && normalizedLayout !== null;
  const blockIds = canUseBlocks
    ? new Set(normalizedLayout.blocks.map((b) => b.blockId))
    : null;
  const imagesByBlockId = new Map();
  const floorImages = [];
  const fallbackNotices = [];
  let placedCount = 0;
  let hasModeFallback = false;
  let hasLayoutMismatch = false;

  for (const img of images) {
    const placement = img.placement ? normalizeMediaPlacement(img.placement) : null;
    if (!placement) {
      floorImages.push(img);
      continue;
    }
    if (!canUseBlocks) {
      floorImages.push(img);
      hasModeFallback = true;
      continue;
    }
    if (
      placement.displayRevision !== normalizedLayout.displayRevision
      || !blockIds.has(placement.afterBlockId)
    ) {
      floorImages.push(img);
      hasLayoutMismatch = true;
      continue;
    }
    if (!imagesByBlockId.has(placement.afterBlockId)) {
      imagesByBlockId.set(placement.afterBlockId, []);
    }
    imagesByBlockId.get(placement.afterBlockId).push(img);
    placedCount += 1;
  }

  if (hasModeFallback) {
    fallbackNotices.push(
      isTranslated
        ? '当前为译文视图，已定位图片暂在楼层附件区显示，原位置已保留。'
        : hasAuthorFrame
          ? '当前由作者面板呈现，已定位图片暂在楼层附件区显示，原位置已保留。'
          : '暂无法核对本楼原文版面，已定位图片暂在楼层附件区显示，原位置已保留。'
    );
  }
  if (hasLayoutMismatch) {
    fallbackNotices.push('版面或显示规则已变化，已定位图片暂在楼层附件区显示，原位置已保留。');
  }

  if (placedCount === 0) {
    return {
      mode: 'floor',
      blocks: [],
      floorImages,
      floorAudios: audios,
      fallbackNotices,
      hiddenImagesCount: 0,
    };
  }

  return {
    mode: 'blocks',
    blocks: normalizedLayout.blocks.map((block) => ({
      ...block,
      images: imagesByBlockId.get(block.blockId) || [],
    })),
    floorImages,
    floorAudios: audios,
    fallbackNotices,
    hiddenImagesCount: 0,
  };
}

const PLACEMENT_ERROR_MESSAGES = Object.freeze({
  MEDIA_MESSAGE_STALE: '当前楼层、存档修订或图片原位置已变化，请重新读取本页后再选择位置（不会重新生图）。',
  MEDIA_ATTACHMENT_MISSING: '找不到该楼层对应的已保存图片，未改动位置（不会重新生图）。',
  MEDIA_INPUT_INVALID: '所选图片或段落标识无效，未改动位置，请重新选择。',
  MEDIA_DISPLAY_UNVERIFIED: '当前原文版面无法核对，暂不支持段间摆放，图片仍保留在楼层附件区。',
  MEDIA_SCOPE_EMPTY: '当前楼层没有可分段的正文，无法摆放图片，已保留原状态。',
  MEDIA_IMAGE_DISABLED: '当前已关闭配图显示，已保存的图片和位置均未被清除。',
});

export function formatTurnMediaPlacementError(error) {
  const code = typeof error?.code === 'string' ? error.code.trim() : '';
  if (code && PLACEMENT_ERROR_MESSAGES[code]) return PLACEMENT_ERROR_MESSAGES[code];
  const rawMsg = typeof error?.message === 'string' ? error.message.trim() : '';
  return rawMsg || '图片位置未能保存，请重新读取当前楼层后再试（不会重新生图）。';
}

// ==================== Direct Paragraph Image Generation (docs/turn-media-placement.md) ====================

const LOWERCASE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const IMAGE_REQUEST_STATUSES = new Set(['attached', 'unresolved', 'not-sent']);

export function isLowercaseUuid(value) {
  return typeof value === 'string' && LOWERCASE_UUID_RE.test(value);
}

export function createLowercaseUuid() {
  const nativeId = globalThis.crypto?.randomUUID?.();
  if (typeof nativeId === 'string' && isLowercaseUuid(nativeId.toLowerCase())) {
    return nativeId.toLowerCase();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function normalizeTurnImageRequests(rawLayout) {
  if (!rawLayout || typeof rawLayout !== 'object' || Array.isArray(rawLayout)) return null;
  if (!Array.isArray(rawLayout.imageRequests)) return null;
  const out = [];
  for (const item of rawLayout.imageRequests) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const requestId = typeof item.requestId === 'string' ? item.requestId.trim().toLowerCase() : '';
    const afterBlockId = typeof item.afterBlockId === 'string' ? item.afterBlockId.trim() : '';
    const status = typeof item.status === 'string' ? item.status.trim() : '';
    if (!isLowercaseUuid(requestId) || !afterBlockId || !IMAGE_REQUEST_STATUSES.has(status)) continue;
    const entry = { requestId, afterBlockId, status };
    if (typeof item.attachmentId === 'string' && item.attachmentId.trim()) {
      entry.attachmentId = item.attachmentId.trim();
    }
    out.push(entry);
  }
  return out;
}

export function findBlockImageRequest(imageRequests, { afterBlockId = '', requestId = '' } = {}) {
  if (!Array.isArray(imageRequests) || imageRequests.length === 0) return null;
  const cleanReqId = typeof requestId === 'string' ? requestId.trim().toLowerCase() : '';
  if (cleanReqId) {
    return imageRequests.find((r) => r.requestId === cleanReqId) || null;
  }
  const cleanBlockId = typeof afterBlockId === 'string' ? afterBlockId.trim() : '';
  if (!cleanBlockId) return null;
  const matches = imageRequests.filter((r) => r.afterBlockId === cleanBlockId);
  if (!matches.length) return null;
  return matches.find((r) => r.status === 'unresolved') || matches[matches.length - 1];
}

export function buildTurnBlockImageGeneratePayload(binding, {
  displayRevision,
  afterBlockId,
  requestId,
  resolution,
  aspectRatio,
  imagePromptPluginId,
} = {}) {
  if (!binding || typeof binding !== 'object' || Array.isArray(binding)) return null;
  const workspaceId = typeof binding.workspaceId === 'string' ? binding.workspaceId.trim() : '';
  const runtimeId = typeof binding.runtimeId === 'string' ? binding.runtimeId.trim() : '';
  const workId = typeof binding.workId === 'string' ? binding.workId.trim() : '';
  const sessionId = typeof binding.sessionId === 'string' ? binding.sessionId.trim() : '';
  const branchId = typeof binding.branchId === 'string' ? binding.branchId.trim() : '';
  const revision = binding.revision !== undefined && binding.revision !== null ? String(binding.revision) : '';
  const messageId = typeof binding.messageId === 'string' ? binding.messageId.trim() : '';
  if (
    !workspaceId
    || !PLACEMENT_RUNTIMES.has(runtimeId)
    || !workId
    || !sessionId
    || !branchId
    || !revision
    || !messageId
  ) {
    return null;
  }
  const cleanDisplayRevision = typeof displayRevision === 'string' ? displayRevision.trim() : '';
  const cleanAfterBlockId = typeof afterBlockId === 'string' ? afterBlockId.trim() : '';
  if (!cleanDisplayRevision || !cleanAfterBlockId || !isLowercaseUuid(requestId)) return null;

  const payload = {
    workspaceId,
    runtimeId,
    workId,
    sessionId,
    branchId,
    revision,
    messageId,
    kind: 'image',
    placement: { displayRevision: cleanDisplayRevision, afterBlockId: cleanAfterBlockId },
    requestId,
    count: 1,
  };
  if (resolution !== undefined && resolution !== null && String(resolution).trim() !== '') {
    const res = String(resolution).trim().toUpperCase();
    if (ALLOWED_IMAGE_RESOLUTIONS.has(res)) payload.resolution = res;
  }
  if (aspectRatio !== undefined && aspectRatio !== null && String(aspectRatio).trim() !== '') {
    const ratio = String(aspectRatio).trim();
    if (ALLOWED_IMAGE_ASPECT_RATIOS.has(ratio)) payload.aspectRatio = ratio;
  }
  if (typeof imagePromptPluginId === 'string' && imagePromptPluginId.trim() !== '') {
    payload.imagePromptPluginId = imagePromptPluginId.trim();
  }
  return payload;
}

const BLOCK_IMAGE_ERROR_MESSAGES = Object.freeze({
  MEDIA_IMAGE_UNRESOLVED: '本次生图结果待核实，请先核对服务记录与费用，不会自动补发。',
  MEDIA_IMAGE_REQUEST_CONFLICT: '原请求编号与当前段落或参数不符，未发出重复生成。',
  MEDIA_IMAGE_PROMPT_PLUGIN_UNAVAILABLE: '指定的提示词插件当前不可用，已停止本次生成，未自动切换其他来源。',
});

export function formatTurnBlockImageError(error) {
  const code = typeof error?.code === 'string' ? error.code.trim() : '';
  if (code && BLOCK_IMAGE_ERROR_MESSAGES[code]) return BLOCK_IMAGE_ERROR_MESSAGES[code];
  if (code && PLACEMENT_ERROR_MESSAGES[code]) return PLACEMENT_ERROR_MESSAGES[code];
  return formatTurnMediaError(error, 'image');
}
