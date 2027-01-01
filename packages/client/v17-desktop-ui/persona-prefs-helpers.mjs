// Pure shared helpers for multi-persona persistence matching G3-V12-PREFS-CONTRACT.
// Shared between v17 desktop and v27 mobile UIs.

export const VALID_PERSONA_ID = /^[a-zA-Z0-9._-]{1,128}$/;

const personasInputError = message => Object.assign(new Error(message), { code: 'PERSONAS_INPUT' });

function fnv1aHex(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function samePersonaContent(a, b) {
  return a.name === b.name
    && (a.tag || '') === (b.tag || '')
    && (a.desc || '') === (b.desc || '')
    && (a.avatarId || '') === (b.avatarId || '')
    && (a.avatarDataUrl || '') === (b.avatarDataUrl || '');
}

const FACTORY_DEFAULT_PERSONA_NAMES = new Set(['', '玩家', '旅夜访客']);
const FACTORY_DEFAULT_PERSONA_DESCS = new Set([
  '',
  '默认玩家身份，可在设置中随时自定义称呼与背景设定。',
  '干净通用的默认人设，不预设背景，适合绝大多数角色卡直接开局。'
]);

function isUntouchedFactoryDefaultPersona(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.id !== 'persona-default') return false;
  const name = typeof item.name === 'string' ? item.name.trim() : '';
  const desc = typeof item.desc === 'string'
    ? item.desc.trim()
    : (typeof item.description === 'string' ? item.description.trim() : (typeof item.bio === 'string' ? item.bio.trim() : ''));
  return FACTORY_DEFAULT_PERSONA_NAMES.has(name) && FACTORY_DEFAULT_PERSONA_DESCS.has(desc);
}

function readPersonaDesc(item) {
  if (typeof item.desc === 'string' && item.desc.trim()) return item.desc.trim();
  if (typeof item.description === 'string' && item.description.trim()) return item.description.trim();
  if (typeof item.bio === 'string' && item.bio.trim()) return item.bio.trim();
  if (typeof item.desc === 'string') return '';
  if (typeof item.description === 'string') return '';
  if (typeof item.bio === 'string') return '';
  return '';
}

export function normalizePersonaEntry(item, fallbackId = 'persona-default') {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const rawId = typeof item.id === 'string' ? item.id.trim() : '';
  const id = rawId || fallbackId;
  const name = typeof item.name === 'string' ? item.name.trim() : '';
  const tag = typeof item.tag === 'string' ? item.tag.trim() : '';
  const avatarId = typeof item.avatarId === 'string' ? item.avatarId.trim() : '';
  const avatarDataUrl = typeof item.avatarDataUrl === 'string' ? item.avatarDataUrl : '';
  const desc = readPersonaDesc(item);
  return {
    id,
    name: name || '玩家',
    tag,
    avatarId,
    avatarDataUrl,
    desc
  };
}

export function dedupePersonaList(list, fallbackPersona = null) {
  const out = [];
  const indexById = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    const normalized = normalizePersonaEntry(item);
    if (!normalized) continue;
    if (indexById.has(normalized.id)) {
      out[indexById.get(normalized.id)] = normalized;
    } else {
      indexById.set(normalized.id, out.length);
      out.push(normalized);
    }
  }
  if (!out.length && fallbackPersona) {
    const fallback = normalizePersonaEntry(fallbackPersona, 'persona-default');
    if (fallback) out.push(fallback);
  }
  return out;
}

/**
 * Merge persona state from backend while strictly preserving ID identity:
 * - Never merge or overwrite personas by `name`.
 * - When `backendPrefs.userPersonas` is non-empty, treat it as authoritative:
 *   do NOT resurrect deleted local entries and do NOT restore cleared `avatarDataUrl: ''`.
 * - When `backendPrefs.userPersonas` is absent/empty and legacy `userPersona` has no `id`,
 *   derive a deterministic content-based id (`legacy-snapshot-<fnv1a8hex>`) that:
 *   - is idempotent across repeated hydrations when identical content is already present,
 *   - never overwrites any existing local persona (including same-named or `persona-legacy-snapshot`).
 */
export function mergePersonaPrefsFromBackend({
  localPersonas = [],
  localActiveId = '',
  backendPrefs = null,
  defaultPersona = null
} = {}) {
  const localList = dedupePersonaList(localPersonas, defaultPersona);
  const hasBackendList = Array.isArray(backendPrefs?.userPersonas) && backendPrefs.userPersonas.length > 0;

  if (hasBackendList) {
    const authoritativeList = dedupePersonaList(
      backendPrefs.userPersonas.map((item, idx) => normalizePersonaEntry(item, `persona-${idx}`)),
      defaultPersona
    );
    const candidateActive = [
      backendPrefs?.activePersonaId,
      backendPrefs?.userPersona?.id,
      localActiveId
    ].find(id => typeof id === 'string' && authoritativeList.some(p => p.id === id));
    return {
      userPersonas: authoritativeList,
      activePersonaId: candidateActive || authoritativeList[0]?.id || 'persona-default'
    };
  }

  const single = backendPrefs?.userPersona;
  if (single && typeof single === 'object' && typeof single.name === 'string' && single.name.trim()) {
    const rawSingleId = typeof single.id === 'string' ? single.id.trim() : '';
    const nextList = [...localList];
    if (rawSingleId) {
      const incoming = normalizePersonaEntry(single, rawSingleId);
      const idx = nextList.findIndex(p => p.id === rawSingleId);
      if (idx >= 0) {
        const existing = nextList[idx];
        nextList[idx] = {
          ...existing,
          id: existing.id,
          name: incoming.name,
          tag: Object.hasOwn(single, 'tag') ? incoming.tag : existing.tag,
          avatarId: Object.hasOwn(single, 'avatarId') ? incoming.avatarId : existing.avatarId,
          avatarDataUrl: Object.hasOwn(single, 'avatarDataUrl') ? incoming.avatarDataUrl : existing.avatarDataUrl,
          desc: Object.hasOwn(single, 'desc') || Object.hasOwn(single, 'description') || Object.hasOwn(single, 'bio')
            ? incoming.desc
            : existing.desc
        };
        return {
          userPersonas: dedupePersonaList(nextList, defaultPersona),
          activePersonaId: nextList[idx].id
        };
      }
      nextList.push(incoming);
      return {
        userPersonas: dedupePersonaList(nextList, defaultPersona),
        activePersonaId: incoming.id
      };
    }

    // Legacy userPersona without id: compute deterministic content-based id so repeated loads
    // are idempotent and never overwrite an existing local persona (even same name or id).
    const baseProbe = normalizePersonaEntry({ ...single, id: 'legacy-probe' }, 'legacy-probe');
    const digest = fnv1aHex(JSON.stringify([
      baseProbe.name,
      baseProbe.tag,
      baseProbe.desc,
      baseProbe.avatarId,
      baseProbe.avatarDataUrl
    ]));
    const baseId = `legacy-snapshot-${digest}`;
    const existingMatch = nextList.find(
      p => (p.id === baseId || p.id.startsWith(`${baseId}-`)) && samePersonaContent(p, baseProbe)
    );
    let snapshotId = existingMatch?.id || baseId;
    if (!existingMatch) {
      const usedIds = new Set(nextList.map(p => p.id));
      let suffix = 2;
      while (usedIds.has(snapshotId)) {
        snapshotId = `${baseId}-${suffix++}`;
      }
      nextList.push({ ...baseProbe, id: snapshotId });
    }
    const localActiveEntry = typeof localActiveId === 'string' ? nextList.find(p => p.id === localActiveId) : null;
    const keptActive = localActiveEntry && !isUntouchedFactoryDefaultPersona(localActiveEntry)
      ? localActiveId
      : snapshotId;
    return {
      userPersonas: nextList,
      activePersonaId: keptActive
    };
  }

  const fallbackActive = typeof localActiveId === 'string' && localList.some(p => p.id === localActiveId)
    ? localActiveId
    : (localList[0]?.id || 'persona-default');
  return {
    userPersonas: localList,
    activePersonaId: fallbackActive
  };
}

/**
 * Strip `userPersona` from ordinary preference patches (theme, ambient, recent visits)
 * once the dedicated persona directory exists, avoiding stale conflicts with `savePersonas`.
 */
export function stripUserPersonaWhenDirectoryExists(patch, hasDirectory) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  if (!hasDirectory || !Object.hasOwn(patch, 'userPersona')) return patch;
  const { userPersona: _omit, ...rest } = patch;
  return rest;
}

/**
 * Unconditionally strip `userPersona` from ordinary preference patches (startup, theme,
 * dark mode, ambient, font size, sidebar, recent visits) regardless of whether a multi-persona
 * directory exists yet, protecting legacy single-persona snapshots (ID203-205).
 */
export function stripUserPersonaFromOrdinaryPrefs(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  if (!Object.hasOwn(patch, 'userPersona')) return patch;
  const { userPersona: _omit, ...rest } = patch;
  return rest;
}

/**
 * Strictly validate and build payload for the dedicated G3-V12-PREFS-CONTRACT endpoint:
 * `api.uiPrefs.savePersonas({ expectedRevision, userPersonas, activePersonaId })`.
 * - Preserves opaque non-empty string `expectedRevision` verbatim (never coerces to 0).
 * - Rejects duplicate IDs, blank names, invalid IDs, or missing/deleted `activePersonaId` with `PERSONAS_INPUT`.
 * - Outputs only the 6 contract-allowed persona fields and omits legacy `userPersona`.
 */
export function buildSavePersonasPayload({ expectedRevision, userPersonas, activePersonaId } = {}) {
  if (typeof expectedRevision !== 'string' || !expectedRevision.trim()) {
    throw personasInputError('人设版本号缺失或格式无效，请重新读取人设列表后再保存。');
  }
  if (!Array.isArray(userPersonas) || userPersonas.length === 0) {
    throw personasInputError('人设列表不能为空。');
  }
  if (typeof activePersonaId !== 'string' || !VALID_PERSONA_ID.test(activePersonaId)) {
    throw personasInputError('请选择有效的默认人设。');
  }

  const seenIds = new Set();
  const cleanRows = [];
  for (let i = 0; i < userPersonas.length; i++) {
    const row = userPersonas[i];
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw personasInputError(`第 ${i + 1} 项人设格式无效。`);
    }
    const { id, name, desc, tag, avatarId, avatarDataUrl } = row;
    if (typeof id !== 'string' || !VALID_PERSONA_ID.test(id)) {
      throw personasInputError(`第 ${i + 1} 项人设编号无效。`);
    }
    if (seenIds.has(id)) {
      throw personasInputError(`人设编号「${id}」重复，请重新读取后再保存。`);
    }
    seenIds.add(id);
    if (typeof name !== 'string' || !name.trim() || name.length > 4000) {
      throw personasInputError(`人设「${id}」名称不能为空且不得超过 4000 字。`);
    }
    if (desc !== undefined && (typeof desc !== 'string' || desc.length > 4000)) {
      throw personasInputError(`人设「${name.trim()}」描述须为不超过 4000 字的文本。`);
    }
    if (tag !== undefined && (typeof tag !== 'string' || [...tag].length > 64)) {
      throw personasInputError(`人设「${name.trim()}」标签不得超过 64 个字符。`);
    }
    if (avatarId !== undefined && avatarId !== '' && (typeof avatarId !== 'string' || !VALID_PERSONA_ID.test(avatarId))) {
      throw personasInputError(`人设「${name.trim()}」头像标识无效。`);
    }
    if (avatarDataUrl !== undefined && typeof avatarDataUrl !== 'string') {
      throw personasInputError(`人设「${name.trim()}」头像数据格式无效。`);
    }
    const clean = { id, name };
    if (desc !== undefined) clean.desc = desc;
    if (tag !== undefined) clean.tag = tag;
    if (avatarId !== undefined) clean.avatarId = avatarId;
    if (avatarDataUrl !== undefined) clean.avatarDataUrl = avatarDataUrl;
    cleanRows.push(clean);
  }

  if (!seenIds.has(activePersonaId)) {
    throw personasInputError(`默认人设「${activePersonaId}」不存在或已被删除，请重新选择默认人设。`);
  }

  return {
    expectedRevision,
    userPersonas: cleanRows,
    activePersonaId
  };
}

/**
 * Separate helper for legacy single-persona `userPersona` payload compatibility.
 */
export function buildLegacySinglePersonaPayload(userPersonas, activePersonaId) {
  const normalizedList = dedupePersonaList(userPersonas);
  const activeObj = normalizedList.find(p => p.id === activePersonaId) || normalizedList[0] || null;
  return {
    userPersona: activeObj ? { ...activeObj } : {}
  };
}

export function formatPersonasSaveError(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  if (code === 'PERSONAS_STALE') {
    return '人设列表已被其他窗口或进程更新，请重新读取后再保存。';
  }
  if (code === 'PERSONAS_STORAGE') {
    return '人设写入本地存储失败，请检查磁盘空间与文件权限后重试。';
  }
  if (code === 'PERSONAS_INPUT') {
    return error?.message ? `人设格式有误：${error.message}` : '人设格式有误，请检查名称与内容后重试。';
  }
  return error?.message ? `保存人设失败：${error.message}` : '保存人设失败，请稍后重试。';
}
