// Original Models policy: rc2 ui-settings-models/store.ts deriveKeyRef.
export const deriveModelSetupKeyRef = provider => `${provider.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`;
const refusal = (code, message) => ({ ok: false, code, message });

/** Resolve only an original catalog pi-ai dict node through the injected schema owner. */
export function inspectModelProfileSetup({ row, writable, schema }) {
  if (!row?.space) return refusal('MODEL_SETUP_SOURCE_MISSING', '当前宿主未供应可编辑模型配置。');
  if (!writable) return refusal('MODEL_SETUP_READ_ONLY', '当前宿主模型设置只读，不能创建接口配置。');
  if (!Number.isSafeInteger(row.space.revision) || row.space.revision < 0) return refusal('MODEL_SETUP_REVISION_UNAVAILABLE', '宿主未供应有效配置修订号，请重新读取。');
  if (row.id === 'deepseek-account' || row.entry.declared !== false
    || row.entry.settingsPath.length !== 2 || row.entry.settingsPath[0] !== 'providers' || row.entry.settingsPath[1] !== row.id) {
    return refusal('MODEL_SETUP_LAYOUT_UNSUPPORTED', '此提供方未公告受支持的目录配置创建方式，请使用原宿主入口。');
  }
  if (row.profile !== undefined) return refusal('MODEL_SETUP_ALREADY_ADDRESSED', '接口配置已存在，请重新读取后使用原保存入口。');
  if (!schema || ['rehydrate', 'nodeAtPath', 'validate', 'getPath', 'setPath'].some(key => typeof schema[key] !== 'function')) {
    return refusal('MODEL_SETUP_SCHEMA_UNAVAILABLE', '宿主尚未供应原模型配置 schema，请重新读取或使用原宿主入口。');
  }
  const root = schema.rehydrate(row.space.schema);
  const dict = schema.nodeAtPath(root, ['providers']);
  const node = schema.nodeAtPath(root, row.entry.settingsPath);
  if (dict?.type !== 'dict' || node?.type !== 'object') return refusal('MODEL_SETUP_LAYOUT_UNSUPPORTED', '原 schema 无法解析此目录提供方的配置节点。');
  const api = schema.nodeAtPath(node, ['api']);
  const endpoint = schema.nodeAtPath(node, ['baseURL']);
  const refNode = schema.nodeAtPath(node, ['apiKeyEnv']);
  const protocols = api?.type === 'union' ? (api.list ?? []).map(item => item.value).filter(value => typeof value === 'string') : [];
  if (!protocols.length || endpoint?.type !== 'string') return refusal('MODEL_SETUP_LAYOUT_UNSUPPORTED', '原 schema 未供应目录提供方的协议与接口字段。');
  const inherited = schema.getPath(row.space.base, row.entry.settingsPath);
  const inheritedRef = inherited?.apiKeyEnv;
  const inheritedReference = typeof inheritedRef === 'string' && inheritedRef.trim().length > 0;
  const reference = inheritedReference ? inheritedRef : deriveModelSetupKeyRef(row.id);
  return { ok: true, value: { schema, node, reference, inheritedReference,
    credentialSupported: refNode?.type === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(reference),
    providerId: row.id, revision: row.space.revision, protocols,
    ...(typeof row.entry.defaultBaseURL === 'string' ? { defaultEndpoint: row.entry.defaultBaseURL } : {}) } };
}

export function createModelSetupProfile(inspection, { endpoint = '', protocol = '', withCredential = false } = {}) {
  const { schema, node, reference, inheritedReference, protocols, credentialSupported } = inspection;
  let profile = {};
  if (endpoint.trim()) profile = schema.setPath(profile, ['baseURL'], endpoint.trim());
  if (protocol) {
    if (!protocols.includes(protocol)) return refusal('MODEL_SETUP_PROTOCOL_INVALID', '请选择原 schema 公告的协议。');
    profile = schema.setPath(profile, ['api'], protocol);
  }
  if (withCredential) {
    if (!credentialSupported) return refusal('MODEL_SETUP_CREDENTIAL_UNSUPPORTED', '原 schema 未允许凭据引用。');
    if (!inheritedReference) profile = schema.setPath(profile, ['apiKeyEnv'], reference);
  }
  const error = schema.validate(node, profile);
  return error === undefined ? { ok: true, value: profile } : refusal('MODEL_SETUP_INVALID', String(error));
}
