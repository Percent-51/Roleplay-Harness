import { playableModelKeys } from './role-model-client.mjs';
import { playDispatchFeedback } from './play-dispatch-feedback.mjs';
import { stVariableFailure } from './st-variable-feedback.mjs';
import { visibleAuthorText } from '../../compatibility/html-author-panels.mjs';

// Project the card for display only. Never mount its markup or load its assets during import.
function previewText(value) {
  const source = String(value ?? '');
  const text = source.includes('<') ? visibleAuthorText(source) : source;
  return text.replace(/data:[\w.+/-]*;base64,[a-z\d+/]+=*/gi, ' ');
}

export function extractCardHashtags(work = {}) {
  const seen = new Set();
  const out = [];
  const push = (value) => {
    const clean = String(value ?? '').replace(/^#+/, '').trim();
    if (!clean || clean.length > 24 || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  if (Array.isArray(work.tags)) {
    for (const tag of work.tags) push(tag);
  }
  const textPool = [work.creator_notes, work.synopsis, work.description]
    .filter((v) => typeof v === 'string' && v.includes('#'))
    .map(previewText)
    .join('\n');
  for (const match of textPool.matchAll(/(?:^|[\s,，、·|])#([\p{L}\p{N}_-]{1,20})/gu)) {
    push(match[1]);
  }
  return out;
}

export function workSynopsis(work = {}) {
  const candidates = [work.synopsis, work.description, work.scenario, work.creator_notes];
  for (const raw of candidates) {
    const cleaned = previewText(raw)
      .replace(/(?:^|\s)#[\p{L}\p{N}_-]{1,20}/gu, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .trim();
    if (!cleaned) continue;
    const firstPara = cleaned.split(/\n\s*\n/).map((p) => p.trim()).find(Boolean) || '';
    if (firstPara) return firstPara;
  }
  return '';
}

export function greetingTitle(text, index = 0) {
  return String(text ?? '').replace(/<!--[\s\S]*?-->/g, '').trim().split(/\r?\n/)[0].trim() || `开场白 ${index + 1}`;
}

export function worldbookOrder(entry = {}) {
  const value = entry.insertion_order ?? entry.order ?? entry.extensions?.order;
  return value === undefined || value === null || value === '' ? '—' : value;
}

export function saveTitle(save = {}) {
  const floor = save.floors ?? save.floor ?? save.messageCount ?? save.turnCount;
  const value = save.updatedAt || save.lastSavedAt || save.updated || save.lastPlayedAt;
  const date = value ? new Date(value) : new Date(NaN);
  const stamp = Number.isFinite(date.getTime()) ? `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}` : '';
  const title = ['ST 卡会话', 'AT 会话'].includes(save.title) ? '' : save.title;
  const name = save.openingLabel || title || (save.parentSessionId ? '分支' : '主线');
  const rules = save.lwRules === 'living' ? '自主世界' : save.lwRules === 'classic' ? '经典' : '';
  const edition = save.runtimeId === 'cooperative-rp-runtime' && !save.unavailable ? save.workEdition : undefined;
  const version = edition === 'retained' ? '作品旧版' : edition === 'current' ? '作品现行版' : '';
  return [name, version, rules, floor != null && floor !== '' && Number.isFinite(Number(floor)) ? `第 ${floor} ${rules ? '轮' : '层'}` : '', stamp].filter(Boolean).join(' · ');
}

export const PROVIDER_DIAGNOSE_CAVEAT = '连通正常仅代表服务地址和模型列表可达，不代表全部对话与工具能力都可用';

export function formatProviderDiagnoseResult(diag, { providerName = '', modelId = '', elapsedMs } = {}) {
  const label = providerName ? `供应商「${providerName}」` : '当前供应商';
  if (diag === null || diag === undefined) {
    const msg = '当前宿主未部署连通诊断接口，无法实测连通性';
    return { ok: false, summary: msg, detail: msg, caveat: '' };
  }
  const value = diag && typeof diag === 'object' && diag.value && typeof diag.value === 'object' ? diag.value : diag;
  const rawStatus = Number(value?.status ?? diag?.status);
  const status = Number.isFinite(rawStatus) && rawStatus > 0 ? rawStatus : null;
  const rawLatency = Number(value?.latencyMs ?? value?.elapsedMs ?? diag?.latencyMs ?? elapsedMs);
  const latency = Number.isFinite(rawLatency) && rawLatency >= 0 ? Math.round(rawLatency) : null;
  const rawModelCount = value?.modelCount ?? diag?.modelCount;
  const modelCount = rawModelCount !== undefined && rawModelCount !== null && Number.isFinite(Number(rawModelCount))
    ? Number(rawModelCount)
    : null;
  const ok = diag?.ok === true || (diag?.ok !== false && status !== null && status >= 200 && status < 400);
  if (ok) {
    const parts = [];
    if (status !== null) parts.push(`HTTP ${status}`);
    if (latency !== null) parts.push(`${latency}ms`);
    if (modelCount !== null) parts.push(`检测到 ${modelCount} 个模型`);
    if (modelId) parts.push(`目标模型 ${modelId}`);
    const head = `${label}连通正常${parts.length ? `（${parts.join(' · ')}）` : ''}`;
    return {
      ok: true,
      summary: `${head}。${PROVIDER_DIAGNOSE_CAVEAT}`,
      detail: `${head}；${PROVIDER_DIAGNOSE_CAVEAT}`,
      caveat: PROVIDER_DIAGNOSE_CAVEAT,
    };
  }
  const rawMessage = String(diag?.message || diag?.error?.message || value?.message || '').trim();
  const code = String(diag?.code || diag?.error?.code || '').trim();
  const fallback = `${label}连通失败${status !== null ? `（HTTP ${status}）` : (code ? `（${code}）` : '')}`;
  let text = fallback;
  if (rawMessage) {
    const cleanReason = /^连通检查失败|^供应商|^请先/.test(rawMessage) ? rawMessage : `连通失败：${rawMessage}`;
    text = providerName && !cleanReason.includes(providerName) ? `${label}${cleanReason}` : cleanReason;
  }
  return { ok: false, summary: text, detail: text, caveat: '' };
}

export function playerError(error) {
  const code = typeof error === 'object' ? String(error?.code ?? '') : '';
  const text = typeof error === 'object' ? String(error?.message ?? '') : String(error ?? '');
  const dispatch = playDispatchFeedback(error ?? {});
  if (dispatch) return dispatch;
  const variableFailure = stVariableFailure(error);
  if (variableFailure) return variableFailure;
  if (code === 'MODEL_NOT_CONFIGURED' || /MODEL_NOT_CONFIGURED|未配置.*模型|没有[^。；\r\n]*可用[^。；\r\n]*模型/.test(text)) return '还没有可用的模型 · 去设置 ›';
  if (code === 'ST_SESSION_BUSY' || /ST_SESSION_BUSY/.test(text)) return '当前存档还有操作未结束，请等待生成结束，或完成、取消待处理的消息操作';
  if (code === 'ST_MVU_CARD_STALE') return '卡片内容或版本已更新，请重新核对并确认变量提交授权';
  if (code === 'ST_VARIABLE_REPAIR_TARGET') return '当前楼层或候选不可修复，请刷新后核对最新助手楼';
  if (code === 'ST_VARIABLE_REPAIR_INPUT') return '变量修复载荷或修复编号无效，请重新打开修复面板确认';
  if (code === 'ST_VARIABLE_REPAIR_BASELINE') return '旧档缺少本楼结算前检查点，仅允许按当前状态手动纠偏一次';
  if (code === 'ST_VARIABLE_REPAIR_REPLAY' || code === 'ST_MVU_TOOL_REPLAY') return '该修复编号已消费，请以当前存档结果为准，无需重复提交';
  if (code === 'ST_VARIABLE_UNDO_STALE') return '本次修复的撤销令牌已失效或已有新提交，无法再撤销';
  if (code === 'ST_CAPABILITY_DENIED') return '当前存档未授予该变量操作权限，已拦截（不降级）';
  if (code === 'WORKSHOP_PROJECT_INPUT' && text) return text;
  if (code === 'REQUEST_ALREADY_COMMITTED') return '该请求已成功提交，无需重复发送';
  if (code === 'ENGINE_TRACE_NO_PREVIOUS') return '尚无更早的同岗位可比轮次';
  if (code === 'ENGINE_TRACE_NOT_COMPARABLE') return '所选两条请求的岗位、阶段、尝试序号或先后顺序不可比';
  if (code === 'ENGINE_TRACE_OVERSIZED') return '命中的请求体超限未保留全文，无法对比（不跳过超限请求冒充相邻对比）';
  if (code === 'ENGINE_TRACE_MISSING') return '该请求记录已被清除、淘汰或不在当前存档分支作用域内';
  if (code === 'SESSION_MESSAGE_DELETE_UNSUPPORTED') return '当前引擎不支持单楼删除，可使用「从本楼分叉」回到任意楼层';
  if (code === 'PLAY_OPERATION_UNSUPPORTED') return '当前引擎或该楼层不支持此操作';
  if (code === 'SESSION_RETIRE_BINDING') return '当前引擎不支持此会话管理操作，请使用引擎原生分支';
  if (code === 'ACTOR_TARGET_AMBIGUOUS' && text) return text;
  if (code === 'WEB_SSRF' && text) return text;
  if (code === 'CONTENT_BLOCKED') return '模型触发了内容安全拦截，请微调表述后重试';
  if (code === 'LW_REMOTE_CONTACT_UNVERIFIED') return '本轮正文出现了未在场角色的越权回应，已自动拦下未展示；请点击重试仅补写正文（不重复扣账）';
  if (code === 'LW_PRIVATE_SPEECH_MISSING') return '本轮主笔未按要求落楼，原输入与已完成阶段已保留，请点击「从主笔继续」续跑';
  if (code === 'LW_RECOVERY_CONTEXT_CHANGED') return '当前存在未完成的阶段断点恢复，请先完成本轮续跑或恢复原配置后再试';
  if (code === 'CARD_WORLDBOOK_MISSING') return text || '缺少角色卡声明的外挂世界书文件，请补齐附件后再导入';
  if (code === 'MEDIA_IMAGE_DISABLED') return '剧情配图插件尚未开启，请先前往「插件 → 剧情配图」开启';
  if (code === 'MEDIA_NOT_CONFIGURED') return '尚未配置生图服务通道或密钥，请前往「插件 → 剧情配图」完成配置';
  if (code === 'MEDIA_AUTH_FAILED') return '生图服务鉴权失败，请检查「插件 → 剧情配图」的 API 密钥';
  if (code === 'MEDIA_PARAMETER_UNSUPPORTED') return '当前生图通道不支持所选出图比例或分辨率，请切换后重试';
  if (code === 'MEDIA_COVER_STALE') return '作品封面已在别处更新，请刷新后重试';
  if (code === 'LIBRARY_WORK_NOT_FOUND') return '该作品尚未正式入库保存，请先保存作品后再继续';
  if (code === 'MEDIA_ATTACHMENT_INVALID') return '图片或附件格式无法读取，请更换常见格式图片重试';
  if (code === 'ENGINE_CONFIG_STALE') return '引擎配置刚刚在别处更新，已重新拉取最新配置，请再确认保存';
  if (code === 'ENGINE_CONFIG_INPUT') return '引擎配置参数超出有效范围，请检查输入值';
  if (code === 'WORKSHOP_COPY_STALE') return '工坊草稿版本已更新，请重新读取草稿后再保存，避免覆盖最新内容';
  if (code === 'NATIVE_EDIT_CONFLICT') return '当前作品身份与草稿不一致，请重新选择作品后再试';
  if (code === 'NATIVE_EDIT_TYPE') return '脚本数据或初始变量格式不正确，请检查 JSON 语法后再保存';
  if (code === 'LIBRARY_ASSET_LIMIT') return '该作品素材数量或体积已达到上限，请先清理不需要的旧素材';
  if (code === 'LIBRARY_ASSET_INPUT') return '素材图片格式或尺寸不符合要求（仅支持 PNG/JPG/WebP，单张 ≤5 MiB）';
  if (code === 'LIBRARY_ASSET_NOT_FOUND') return '找不到指定的作品素材，可能已被移除';
  if (code === 'FEEDBACK_ATTACHMENT') return '请检查附件格式：PNG/JPG/WebP 图片或 UTF-8 TXT/LOG/JSON/MD 日志';
  if (code === 'FEEDBACK_LIMIT') return '最多 10 份，ZIP ≤24 MiB；单图 ≤10 MiB，日志单份 ≤2 MiB、共 ≤6 MiB';
  if (code === 'AGENT_GOAL_LIMIT') return '自动制作轮次超出允许范围，请重新设置后重试';
  if (code === 'AGENT_DRAFT_CHANGED') return '作品草稿刚刚发生了变化，请刷新差异提案后再确认';
  if (code === 'AGENT_EXTRACT_DUPLICATE') return '这一段审定事实已经提案过，不会重复追加';
  if (code === 'AGENT_APPROVAL_REQUIRED') return '该操作需要确认审批票据，请重新点击确认按钮';
  if (code === 'CREATOR_PROJECT_BUSY') return '当前创作任务正在运行中，请等待完成或先点击停止';
  if (code === 'CHECKPOINT_STALE') return '目标任务状态已变化，请刷新进度后重试';
  if (code === 'SESSION_MANAGEMENT_BUSY' || /存档正在管理/.test(text)) return '存档正在切换或整理中，请稍候片刻再继续操作';
  if (code === 'MIGRATION_BUSY') return text || '作品当前正在游玩或结算中，请稍候再试';
  if (code === 'SESSION_REVISION_STALE' || /存档版本已变化/.test(text)) return '存档状态已在别处更新，请刷新列表后重试';
  if (code === 'SESSION_MANAGEMENT_BINDING' || code === 'NATIVE_RUNTIME_METHOD_REQUIRED') return '当前引擎暂未开放此管理功能，请使用游玩页内原生入口';
  if (code === 'REQUEST_OUTCOME_UNKNOWN') return '上一轮请求缺少终态回执，请先核对原档并确认解除发送锁后再发新消息';
  if (code === 'REQUEST_ALREADY_COMMITTED') return '该请求已落盘提交，请刷新原档查看，不要重复发送';
  if (code === 'TURN_BUSY') return '后台仍有本轮生成在进行中，请稍候或先核对原档';
  if (code === 'PLAY_SCOPE_INVALID') return '当前存档或分支已切换，请重新打开原档后再核对';
  if (code === 'PUBLICATION_BLOCKED') return '公开导出被发布检查拦截，请先修复下方问题项（不会自动降级为私人备份）';
  if (code === 'OPERATION_UNKNOWN') return '未能确认上次写入是否落盘，请先核对原稿与修订号，切勿盲目重放';
  if (code === 'OPERATION_CONFLICT') return '操作编号与参数冲突，请重新生成新操作后再提交';
  if (code === 'CARD_UPGRADE_STALE') return '源角色卡已变更或升维预览已过期，请重新生成预览后再确认入库';
  if (code === 'LW_PROJECT_REQUIRED') return '带独立交互界面的活世界作品不能仅用 JSON 新建，请通过老卡升级另存或导出完整工程';
  if (code === 'WEB_SPOILER_GUARD') return '当前作品开启了推理/悬疑防剧透保护，已拦截可能剧透的联网查询';
  if (code === 'PLUGIN_REVIEW_REQUIRED' || code === 'PLUGIN_REVIEW_CHANGED') return '启用本地插件前须先审阅最新权限与影响说明并明确确认';
  if (code === 'MEMORY_ARCHIVE_CONFIRMATION_REQUIRED') return '记忆校勘修复需要用户明确确认，不能自动执行';
  if (code === 'MEMORY_ARCHIVE_AUDIT_STALE') return '档案内容在体检后已变化，请重新运行「档案校勘」再决定是否修复';
  if (code === 'MODEL_PROBE_CONFIRMATION_REQUIRED') return '模型能力探测会发出一次真实最小请求（可能计费），需要明确点击确认';
  if (
    code === 'MODEL_UPSTREAM_FAILED' ||
    /MODEL_UPSTREAM_FAILED|HTTP\s*52[0-4]|524:\s*A timeout occurred|connection lost mid-reply|unexpected EOF|ECONNRESET|ETIMEDOUT|模型调用失败/i.test(text)
  ) {
    const rawDetail = String(
      (typeof error === 'object' && (error?.upstreamError || error?.detail || error?.cause?.message)) || text || ''
    ).replace(/(?:Bearer\s+|sk-)[a-zA-Z0-9._-]+/gi, '[已脱敏]').replace(/\s+/g, ' ').trim();
    const is524 = /524|timeout|ETIMEDOUT/i.test(rawDetail);
    const isEof = /unexpected EOF|connection lost|ECONNRESET/i.test(rawDetail);
    const suffix = is524
      ? '（连接超时 524）'
      : isEof
        ? '（连接意外中断）'
        : (rawDetail && rawDetail.length <= 100 && !/核对宿主状态|操作未完成.*宿主状态/.test(rawDetail) ? `（${rawDetail}）` : '');
    return `模型服务商响应超时或连接中断了，你的输入还在，稍等片刻再试一次吧${suffix}`;
  }
  if (/未登记的/.test(text)) return '这个作品暂时无法打开，请回书架重新选择';
  if (code === 'RPH_02_OWNER_FAILED' || /核对宿主状态|操作未完成.*宿主状态/.test(text)) return '刚才的操作没能完成（可能后台正忙，或当前引擎暂不支持此操作），刷新页面后再试一下吧';
  const labels = { CONSTANT_HEAVY: '常驻过重', DUP_TITLE: '标题重复', FLOODED_KEY: '关键词泛滥', DEAD_ENTRY: '死条目', MVU_CHECK: '变量闭环' };
  return labels[code] || Object.entries(labels).reduce((value, [key, label]) => value.replaceAll(key, label), text || '') || '操作失败，请查看错误详情';
}

export async function squareAvatar(file, document) {
  const win = document.defaultView;
  const url = win.URL.createObjectURL(file);
  try {
    const image = new win.Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('这张图片无法读取，请选择其他图片')); image.src = url; });
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    canvas.getContext('2d').drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
    return canvas.toDataURL('image/webp', 0.84);
  } finally { win.URL.revokeObjectURL(url); }
}

export const CAPABILITY_PROBE_LABELS = Object.freeze({
  chat: '普通对话',
  stream: '流式输出',
  tools: '工具调用'
});

export function formatCapabilityProbeResult(result, { providerName = '', modelId = '' } = {}) {
  const cap = String(result?.capability || '').toLowerCase();
  const capLabel = CAPABILITY_PROBE_LABELS[cap] || cap || '能力探测';
  const target = [providerName, modelId || result?.model].filter(Boolean).join(' / ');
  const prefix = target ? `${target} · ` : '';
  const latency = Number.isFinite(Number(result?.latencyMs)) ? ` (${Math.round(Number(result.latencyMs))}ms)` : '';
  if (result?.ok) {
    return {
      ok: true,
      capability: cap,
      label: capLabel,
      badge: `通过${latency}`,
      summary: `${prefix}${capLabel}通过${latency}`,
      detail: `${capLabel}：已通过真实探测${latency}`
    };
  }
  const codeText = result?.code ? ` [${result.code}]` : '';
  const reason = playerError(result?.message || result?.code || '探测未通过');
  return {
    ok: false,
    capability: cap,
    label: capLabel,
    badge: `未通过${codeText}`,
    summary: `${prefix}${capLabel}未通过：${reason}`,
    detail: `${capLabel}：未通过${codeText}（${reason}）`
  };
}

export function formatMediaPromptNotice(receipt) {
  if (!receipt || typeof receipt !== 'object') return '';
  const rawNotice = typeof receipt.promptNotice === 'string' ? receipt.promptNotice.trim() : '';
  if (rawNotice) return rawNotice;
  if (receipt.promptFallback) {
    return '本张配图已自动改用安全/降级提示词生成，剧情正文不受影响。';
  }
  return '';
}

const releaseJump = new WeakMap();

export function scrollLastMessage(container, behavior = 'smooth') {
  releaseJump.get(container)?.();
  const nodes = container?.querySelectorAll('.msg-block, .story-msg');
  const last = nodes?.[nodes.length - 1];
  if (!last) return;
  const stream = last.parentElement;
  const view = container.closest('#view-play, #m-screen');
  const composer = behavior === 'smooth' && view?.querySelector('.input-island, .m-composer-island');
  const destination = () => {
    const top = container.getBoundingClientRect().top + container.clientTop;
    let bottom = top + container.clientHeight;
    const overlay = composer && composer.getBoundingClientRect();
    if (overlay?.height && overlay.top > top) bottom = Math.min(bottom, overlay.top);
    return Math.max(0, Math.min(container.scrollHeight - container.clientHeight,
      container.scrollTop + last.getBoundingClientRect().bottom - bottom));
  };
  let target = destination();
  container.scrollTo({ top: target, behavior });
  if (behavior !== 'smooth' || typeof ResizeObserver !== 'function') return;

  // Only an explicit jump follows the same floor as virtual panels acquire their height.
  const input = new AbortController();
  const release = () => {
    observer.disconnect();
    input.abort();
    releaseJump.delete(container);
  };
  const observer = new ResizeObserver(() => {
    if (!last.isConnected || !container.contains(last) || !container.clientHeight) return release();
    const next = destination();
    if (Math.abs(next - target) <= 1) return;
    target = next;
    container.scrollTo({ top: target, behavior: 'instant' });
  });
  releaseJump.set(container, release);
  observer.observe(stream);
  observer.observe(last);
  observer.observe(container);
  if (composer) observer.observe(composer);
  for (const event of ['wheel', 'pointerdown', 'touchstart', 'keydown'])
    container.ownerDocument.addEventListener(event, release, { capture: true, passive: true, signal: input.signal });
  // Wheel input over an iframe can scroll its parent without bubbling a wheel event.
  container.addEventListener('scrollend', () => {
    if (Math.abs(container.scrollTop - target) > 1 && Math.abs(destination() - target) <= 1) release();
  }, { signal: input.signal });
}

export function createFriendBetaExperience({ root, view, providers, settingsAction }) {
  const doc = root.ownerDocument || root, win = doc.defaultView;
  const positions = new Map();
  let observed = new Set(), scrollObserved = new Set(), activeView = view(), toastText = '', toastCount = 0, toastTimer, frame;
  const started = win.performance.now();
  const scrollNodes = () => [...root.querySelectorAll('*')].filter(node => /auto|scroll/.test(win.getComputedStyle(node).overflowY) || /auto|scroll/.test(win.getComputedStyle(node).overflowX));
  const containerKey = node => {
    const parts = [];
    while (node && node !== root) {
      if (node.id) { parts.unshift(`#${node.id}`); break; }
      parts.unshift(`${node.tagName}:${[...node.parentElement.children].indexOf(node)}`); node = node.parentElement;
    }
    return parts.join('/');
  };
  const remember = event => {
    const node = event.target;
    if (node?.nodeType === 1 && root.contains(node)) saveNode(node);
  };
  const saveNode = node => positions.set(`${node.dataset.scrollView || activeView}:${node.dataset.scrollContainerKey || containerKey(node)}`, [node.scrollTop, node.scrollLeft]);
  root.addEventListener('scroll', remember, true);
  const measure = () => {
    const height = selector => Math.max(0, ...[...root.querySelectorAll(selector)].filter(node => node.getClientRects().length).map(node => node.getBoundingClientRect().height));
    doc.documentElement.style.setProperty('--composer-h', `${height('.input-island, .m-composer-island')}px`);
    doc.documentElement.style.setProperty('--dock-h', `${height('.ws-bottom-ai-dock, .ws-agent-dock, .workshop-agent-dock, .ws-bottom-dock, .m-ws-composer, .m-workshop-dock, .m-composer-dock, .m-composer-wrap:has(#m-ws-ai-input)')}px`);
    const panel = root.querySelector('#lw-side-drawer, #lw-side-panel, .lw-side-panel, .lw-live-panel, .lw-sidebar');
    doc.documentElement.style.setProperty('--side-panel-w', `${panel?.getClientRects().length ? panel.getBoundingClientRect().width : 0}px`);
  };
  const resize = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(measure) : null;
  const after = () => {
    // Explicit renders already cover pending mutations. Do not rescan every floor next frame.
    mutations.takeRecords();
    if (frame) { win.cancelAnimationFrame(frame); frame = null; }
    const nextView = view(), changedView = activeView !== nextView;
    for (const node of scrollObserved) if (changedView && node.isConnected) saveNode(node);
    activeView = nextView;
    const nextScroll = new Set(scrollNodes());
    for (const node of nextScroll) {
      node.dataset.scrollView = activeView;
      node.dataset.scrollContainerKey = containerKey(node);
      const saved = positions.get(`${activeView}:${node.dataset.scrollContainerKey}`);
      if (saved && (changedView || !scrollObserved.has(node))) { node.scrollTop = saved[0]; node.scrollLeft = saved[1]; }
    }
    scrollObserved = nextScroll;
    const targets = new Set(root.querySelectorAll('.input-island, .m-composer-island, .ws-bottom-ai-dock, .ws-agent-dock, .workshop-agent-dock, .ws-bottom-dock, .m-ws-composer, .m-workshop-dock, .m-composer-dock, .m-composer-wrap:has(#m-ws-ai-input), #lw-side-drawer, #lw-side-panel, .lw-side-panel, .lw-live-panel, .lw-sidebar'));
    for (const node of observed) if (!targets.has(node)) resize?.unobserve(node);
    for (const node of targets) if (!observed.has(node)) resize?.observe(node);
    observed = targets; measure();
    const ready = playableModelKeys(providers()).length > 0;
    for (const node of root.querySelectorAll('#view-play, #m-screen:has(#m-play-input), .story-room')) {
      node.dataset.modelReady = String(ready);
      node.dataset.modelOnboarding = String(!ready && !node.querySelector('#btn-model-pill, .m-model-micro-btn'));
      node.dataset.modelSettingsAction = settingsAction;
    }
    const bg = win.getComputedStyle(doc.documentElement).getPropertyValue('--bg-base').trim();
    if (/^#[0-9a-f]{6}$/i.test(bg)) {
      try { win.localStorage?.setItem('rph:last-theme', JSON.stringify({ backgroundColor: bg, theme: doc.documentElement.dataset.theme, mode: doc.documentElement.dataset.themeMode })); } catch {}
      win.RPHAndroidShell?.setSystemBars?.(bg, doc.documentElement.dataset.themeMode === 'dark');
      win.roleplayAuthorPanels?.setThemeBackground?.(bg);
      win.dispatchEvent(new win.CustomEvent('rph:theme-background', { detail: { backgroundColor: bg } }));
    }
  };
  const mutations = new win.MutationObserver(records => {
    // Offscreen iframe eviction and the bottom button never replace the outer scroll
    // containers or composer. Their own observers handle size and lifecycle changes.
    if (records.every(record => record.target.closest?.('[data-virtual-slot-key], #m-scroll-bottom-btn'))) return;
    if (!frame) frame = win.requestAnimationFrame(() => { frame = null; after(); });
  }); mutations.observe(root, { childList: true, subtree: true });
  return {
    after,
    stage(stage, label, status = 'loading') {
      const detail = { stage, label, elapsedMs: Math.round(win.performance.now() - started), status };
      Object.assign((root.dataset ? root : doc.documentElement).dataset, { startupStage: stage, startupStatus: status, startupLabel: label });
      win.dispatchEvent(new win.CustomEvent('rph:startup-stage', { detail }));
      console.info('[rph:startup-stage]', detail);
    },
    toast(node, message, extraHtml = '') {
      if (!node) return;
      const text = playerError(message);
      toastCount = !node.hidden && text === toastText ? toastCount + 1 : 1; toastText = text;
      node.replaceChildren(doc.createTextNode(`${text}${toastCount > 1 ? ` ×${toastCount}` : ''}`));
      if (text === '还没有可用的模型 · 去设置 ›') {
        const button = doc.createElement('button'); button.type = 'button'; button.dataset.action = settingsAction; button.dataset.sec = 'models'; button.dataset.tab = 'models'; button.textContent = '去设置 ›'; node.append(button);
      }
      if (extraHtml) node.insertAdjacentHTML('beforeend', extraHtml);
      node.hidden = false; node.classList.add('is-visible');
      node.style.position = 'fixed'; node.style.right = '16px'; node.style.left = 'auto'; node.style.transform = 'none'; node.style.whiteSpace = 'normal'; node.style.maxWidth = 'calc(100vw - 32px)';
      node.style.top = 'auto'; node.style.bottom = 'calc(max(var(--composer-h, 0px), var(--dock-h, 0px)) + 24px + var(--rph-safe-bottom, env(safe-area-inset-bottom, 0px)))';
      clearTimeout(toastTimer); toastTimer = win.setTimeout(() => { node.hidden = true; node.classList.remove('is-visible'); }, 2400);
    },
    dispose() { mutations.disconnect(); resize?.disconnect(); win.cancelAnimationFrame(frame); root.removeEventListener('scroll', remember, true); clearTimeout(toastTimer); }
  };
}
