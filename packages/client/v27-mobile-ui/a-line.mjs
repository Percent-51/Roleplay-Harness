export function cleanDisplayText(value) {
  return String(value ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function greetingTitleFrom(text, index) {
  const raw = String(text ?? '').replace(/<!--[\s\S]*?-->/g, '\n');
  const first = raw.split(/\r?\n/).map(line => cleanDisplayText(line)).find(Boolean) || '';
  const clipped = first.length > 40 ? `${first.slice(0, 40)}…` : first;
  return clipped || `开场白 ${Number(index || 0) + 1}`;
}

export function firstParagraph(value) {
  return String(value ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .split(/\r?\n\s*\r?\n|\r?\n/)
    .map(line => cleanDisplayText(line))
    .find(Boolean) || '';
}

export function cardSynopsis(card) {
  const source = card || {};
  const candidates = [
    source.synopsis,
    source.creator_notes,
    source.creatorNotes,
    source.wsExt?.creatorNotes,
    source.workshopData?.creatorNotes,
    source.description,
    source.wsExt?.persona,
    source.workshopData?.persona
  ];
  for (const candidate of candidates) {
    const text = firstParagraph(candidate);
    if (text) return text;
  }
  return '';
}

export function worldbookOrder(entry) {
  const value = entry?.order ?? entry?.insertion_order ?? entry?.insertionOrder ?? entry?.extensions?.insertion_order;
  const number = Number(value);
  return Number.isFinite(number) ? String(number) : '—';
}

export function pad2(value) {
  return String(value).padStart(2, '0');
}

export function saveDisplayName(branchName, floor, date) {
  const name = cleanDisplayText(branchName) || '主线';
  const level = Number(floor) > 0 ? Number(floor) : 1;
  const when = date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date();
  return `${name} · 第 ${level} 层 · ${pad2(when.getMonth() + 1)}-${pad2(when.getDate())} ${pad2(when.getHours())}:${pad2(when.getMinutes())}`;
}

export function squareCropRect(width, height) {
  const w = Math.max(0, Number(width) || 0);
  const h = Math.max(0, Number(height) || 0);
  if (!w || !h) return { sx: 0, sy: 0, size: 0 };
  const size = Math.min(w, h);
  return { sx: Math.round((w - size) / 2), sy: Math.round((h - size) / 2), size: Math.round(size) };
}

export function toastKey(text) {
  return cleanDisplayText(text).replace(/[。！？!?，,；;：:]+$/g, '').trim();
}

const ERROR_MAP = [
  [/MODEL_NOT_CONFIGURED/, { text: '还没有可用的模型 · 去设置 ›', action: 'go-models' }],
  [/WORKSHOP_COPY_STALE/, { text: '草稿已在别处更新，请重新打开后再保存' }],
  [/WORKSHOP_TRIAL_RUNTIME/, { text: '这个引擎的工坊暂不支持草稿编辑' }],
  [/PLAY_WORK_VERSION_MISSING/, { text: '这局绑定的作品版本已不在本机，请回作品库重开' }],
  [/PLAY_WORK_INVALID/, { text: '这张作品当前无法继续游玩，请回作品库检查' }],
  [/PLAY_VISION_UNSUPPORTED/, { text: '当前模型不支持识图，请换用视觉模型或移除图片' }],
  [/AGENT_MODEL_SELECTION_MISSING/, { text: '还没有可用的模型 · 去设置 ›', action: 'go-models' }]
];

const FALLBACK_HINTS = [
  /核对宿主状态/,
  /操作未完成/,
  /操作失败/,
  /host.*(?:fail|error)/i
];

export function playerErrorText(code, message) {
  const origin = `${code || ''} ${message || ''}`;
  for (const [pattern, mapped] of ERROR_MAP) {
    if (pattern.test(origin)) return mapped;
  }
  const text = cleanDisplayText(message);
  if (!text || FALLBACK_HINTS.some(pattern => pattern.test(text))) {
    return { text: '这步操作没完成，内容已保留，请稍后再试' };
  }
  if (/未登记的/.test(text)) return { text: '当前作品暂不可用，请回作品库检查或重新导入' };
  return { text: text.slice(0, 160) };
}

export function isModelReady(state) {
  const providers = Array.isArray(state?.providers) ? state.providers : [];
  return providers.some(provider => provider && provider.enabled !== false
    && Array.isArray(provider.models) && provider.models.some(model => model && model.enabled !== false));
}
