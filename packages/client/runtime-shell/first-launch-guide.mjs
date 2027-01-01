export const QUICK_START_KEY = 'rph:quick-start:0.2@1';
export const QUICK_START_STEPS = Object.freeze([
  Object.freeze({ title: '连接模型', text: '填入服务地址与密钥，选好主力对话模型。', action: '去配模型', target: 'settings' }),
  Object.freeze({ title: '导入角色卡', text: '拖入 PNG / JSON / CHARX 角色卡，按推荐选好引擎。', action: '导入卡片', target: 'import' }),
  Object.freeze({ title: '开始故事', text: '点开书架里的作品，开启第一段对话。', action: '打开书架', target: 'works' }),
]);

const fresh = () => ({ version: 2, step: 0, dismissed: false, completed: false });
export function readQuickStartProgress(storage) {
  try {
    const raw = storage.getItem(QUICK_START_KEY);
    if (raw === null) return { progress: fresh(), error: null };
    if (raw === 'dismissed') return { progress: { ...fresh(), dismissed: true }, error: null };
    const value = JSON.parse(raw);
    if (value?.version !== 2 || !Number.isInteger(value.step) || value.step < 0 || value.step > 2
      || typeof value.dismissed !== 'boolean' || typeof value.completed !== 'boolean') {
      throw new TypeError('引导进度格式无效');
    }
    return { progress: { version: 2, step: value.completed ? 2 : value.step,
      dismissed: value.dismissed, completed: value.completed }, error: null };
  } catch (error) {
    return { progress: fresh(), error };
  }
}

export function advanceQuickStartProgress(progress, { modelConfigured, cardImported } = {}) {
  const step = Math.max(progress.step, modelConfigured === true ? 1 : 0, cardImported === true ? 2 : 0);
  return step === progress.step ? progress : { ...progress, step };
}

export function shouldOpenQuickStart(progress, modelConfigured) {
  return modelConfigured !== true && !progress.dismissed && !progress.completed;
}

/** Project already-read public facts only; no credential access, network, or model probing. */
export function projectQuickStartModelConfigured({ providers, defaultState, catalog } = {}) {
  if (!Array.isArray(providers)) return undefined;
  const unconfigured = provider => provider.active === false || provider.keyState === 'unconfigured'
    || ['namespace-missing', 'profile-missing'].includes(provider.configurationStatus);
  const defaultUnconfirmed = ['unknown', 'unread'].includes(defaultState?.default?.state);
  const selection = defaultState?.default?.selection ?? defaultState?.selection ?? catalog?.defaultRoute;
  if (!selection) {
    if (providers.length && providers.every(unconfigured)) return false;
    return defaultUnconfirmed ? undefined : defaultState || catalog ? false : undefined;
  }
  if (typeof selection.provider !== 'string' || !selection.provider.trim()
    || typeof selection.model !== 'string' || !selection.model.trim()) return undefined;
  const provider = providers.find(row => row.id === selection.provider);
  if (!provider) return false;
  if (unconfigured(provider)) return false;
  if (defaultUnconfirmed) return undefined;
  if (provider.error || provider.keyState === 'unknown' || typeof provider.active !== 'boolean') return undefined;
  return ['configured', 'managed'].includes(provider.keyState) ? true : undefined;
}

export function quickStartPlayHint(modelConfigured) {
  return modelConfigured === false ? '先连接好主力对话模型再开局：填入服务地址与密钥，并选好模型。' : null;
}
