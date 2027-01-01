/** Page projection only: original identities and the host's legacy full-port contract stay unchanged. */
export function projectWorkAvailability(snapshot, work) {
  const catalog = snapshot.catalog?.[work.runtimeId], runtime = catalog?.runtime;
  const state = (state, label, message, canOpen = false) => ({ state, label, message, canOpen });
  if (catalog?.unavailableWorks?.some(row => row.workId === work.workId))
    return state('damaged', '损坏', '此作品目录身份未通过验证，请查看对应条目的损坏原因。');
  if (catalog?.status !== 'ready' || catalog.stale || !catalog.works.some(row => row.workId === work.workId))
    return state('checking', '状态待核对', '作品目录尚未确认，请重新读取作品与底座状态。');
  if (runtime?.state !== 'ready') return state('needs-runtime', '需底座', runtime?.message || '此作品的运行底座尚未就绪，请查看底座设置。');
  const capable = snapshot.capabilities?.[work.runtimeId];
  if (capable === undefined) return state('checking', '状态待核对', '正在核对统一游玩能力，请重新读取状态。');
  if (capable !== true) return state('needs-runtime', '需底座', '此底座尚未接入统一游玩，请查看底座设置与诊断。');
  const methods = snapshot.playMethodCapabilities?.[work.runtimeId];
  // 省略方法公告的既有服务按原完整端口合同使用，不能因新 UI 把它变成不可用。
  if (methods && !['playOpen', 'playRead', 'playClose'].every(method => methods.includes(method)))
    return state('needs-runtime', '需底座', '此底座尚未提供完整的开档、读取与保存退出能力，请查看底座设置与诊断。');
  if (methods && !methods.includes('playSubmit')) return state('preview', '仅预览', '当前只能查看开场，底座未提供发送能力。', true);
  return state('playable', '可玩', '底座与游玩发送能力已就绪。', true);
}

const missingFieldLabels = { workId: '作品标识', title: '作品标题', name: '角色名称', first_mes: '开场文本',
  description: '角色描述', worldbook: '世界书', play: '玩法定义', premise: '故事前提' };
const fieldLabel = field => Object.hasOwn(missingFieldLabels, field) ? `${missingFieldLabels[field]}（${field}）` : field;
export function libraryUnavailableWorkMessage(entry) {
  if (entry.error?.code === 'INVALID_WORK_ID') return '无法加载：缺 作品标识（workId）';
  if (entry.error?.code === 'INVALID_WORK_TITLE') return '无法加载：缺 作品标题（title）';
  return `无法加载：${entry.error?.message ?? '宿主未提供原因'}`;
}

/** Library-only copy. Read the current host row, never a previously selected card's cached flags. */
export function projectLibraryWorkAvailability(snapshot, work, modelConfigured) {
  const catalog = snapshot.catalog?.[work.runtimeId];
  if (catalog?.status !== 'ready' || catalog.stale) return { state: 'checking', label: '状态待核对',
    message: '作品目录尚未确认，请重新读取作品与底座状态。', canOpen: false };
  const issue = catalog?.unavailableWorks?.find(row => row.workId === work.workId);
  const base = projectWorkAvailability(snapshot, work);
  if (base.state === 'checking') return base;
  if (issue) return { ...base, label: '损坏/缺件', message: libraryUnavailableWorkMessage(issue) };
  const row = catalog?.works.find(value => value.workId === work.workId);
  const missing = Array.isArray(row?.missing) ? row.missing.filter(field => typeof field === 'string' && field.trim()) : [];
  if (missing.length || row?.canOpen === false) return { state: 'damaged', label: '损坏/缺件', canOpen: false,
    message: missing.length ? `无法加载：缺 ${missing.map(fieldLabel).join('、')}` : '无法加载：宿主未提供缺件明细' };
  const runtime = catalog?.runtime, methods = snapshot.playMethodCapabilities?.[work.runtimeId];
  if (runtime?.code === 'external-port-required') {
    const preview = snapshot.capabilities?.[work.runtimeId] === true && methods
      && ['playOpen','playRead','playClose'].every(method => methods.includes(method)) && !methods.includes('playSubmit');
    return { state: 'needs-runtime', label: '需外部底座', canOpen: false, externalRuntime: true,
      message: preview ? '需原运行环境，本包只能查看开场' : '需原运行环境，本包尚未确认开场查看能力' };
  }
  if (['MODEL_NOT_CONFIGURED', 'AGENT_MODEL_SELECTION_MISSING'].includes(runtime?.code)
    || base.state === 'playable' && modelConfigured === false) return {
    state: 'needs-model', label: '需要配置模型', message: '需要配置模型，请到设置页填写接口、Key 并选择主模型。',
    canOpen: false, modelSettingsRequired: true,
  };
  if (base.state === 'playable' && modelConfigured !== true) return {
    state: 'checking', label: '模型状态待核对', message: '模型配置尚未确认，请到设置页核对。',
    canOpen: false, modelSettingsRequired: true,
  };
  return base.state === 'playable' && modelConfigured === true ? { ...base, message: '可直接游玩' } : base;
}
