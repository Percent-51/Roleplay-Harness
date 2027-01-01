export const HELP_CONTACT = Object.freeze({
  name: 'Roleplay Harness 交流群',
  number: '1127362380',
  url: 'https://qm.qq.com/q/E97pHMS4nK',
  email: null
});

export function openHelpContactGroup({ openExternalUrl, openWindow } = {}) {
  const fixedUrl = HELP_CONTACT.url;
  if (typeof openExternalUrl === 'function') {
    openExternalUrl(fixedUrl);
    return { opened: true, channel: 'native', url: fixedUrl };
  }
  const opener = typeof openWindow === 'function'
    ? openWindow
    : (typeof globalThis.window?.open === 'function'
      ? (...args) => globalThis.window.open(...args)
      : null);
  if (opener) {
    opener(fixedUrl, '_blank', 'noopener,noreferrer');
    return { opened: true, channel: 'window', url: fixedUrl };
  }
  return { opened: false, channel: 'none', url: fixedUrl };
}

export function buildPrivateFeedbackText({
  mode = 'bug',
  category = '界面显示',
  text = '',
  clientLabel = '客户端',
  includeEnv = false,
  envLines = []
} = {}) {
  const normalizedMode = mode === 'suggestion' ? 'suggestion' : 'bug';
  const normalizedCat = normalizedMode === 'suggestion'
    ? '功能建议'
    : (String(category || '').trim() || '界面显示');
  const trimmed = String(text ?? '').trim();
  if (!trimmed) {
    return {
      ok: false,
      empty: true,
      mode: normalizedMode,
      category: normalizedCat,
      text: '',
      fingerprint: ''
    };
  }
  const lines = [
    `【Roleplay Harness 私信反馈｜${normalizedMode === 'suggestion' ? '功能建议' : `Bug · ${normalizedCat}`}】`,
    `客户端：${String(clientLabel || '客户端').trim()}`,
    '',
    trimmed
  ];
  const safeEnv = includeEnv && Array.isArray(envLines)
    ? envLines.map((row) => String(row || '').trim()).filter(Boolean)
    : [];
  if (safeEnv.length) {
    lines.push('', '基础环境（不含密钥、对话正文与附件）：', ...safeEnv.map((row) => `- ${row}`));
  }
  const out = lines.join('\n');
  return {
    ok: true,
    empty: false,
    mode: normalizedMode,
    category: normalizedCat,
    text: out,
    fingerprint: JSON.stringify([normalizedMode, normalizedCat, trimmed, Boolean(includeEnv), safeEnv])
  };
}

export function prepareFeedbackPreview(draft) {
  const built = buildPrivateFeedbackText(draft);
  if (!built.ok) {
    return {
      ok: false,
      open: false,
      stale: false,
      text: '',
      fingerprint: '',
      error: '请先写下你遇到的问题或建议，再预览待复制内容'
    };
  }
  return {
    ok: true,
    open: true,
    stale: false,
    text: built.text,
    fingerprint: built.fingerprint,
    error: ''
  };
}

export function isFeedbackPreviewFresh(previewState, currentDraft) {
  if (!previewState || previewState.open !== true || !previewState.text || !previewState.fingerprint) {
    return false;
  }
  if (previewState.stale === true) return false;
  const built = buildPrivateFeedbackText(currentDraft);
  return Boolean(built.ok && built.fingerprint === previewState.fingerprint && built.text === previewState.text);
}

export function canCopyReviewedFeedback(previewState, currentDraft) {
  if (!previewState || previewState.open !== true || !previewState.text) {
    return { allowed: false, reason: 'not-previewed', text: '', message: '请先点击「预览待复制内容」核对文字后再复制' };
  }
  if (!isFeedbackPreviewFresh(previewState, currentDraft)) {
    return { allowed: false, reason: 'stale', text: '', message: '内容已修改，请先点击「更新预览」核对最新文字后再复制' };
  }
  return { allowed: true, reason: '', text: previewState.text, message: '' };
}

export function formatFeedbackCopyNotice({ copied = false } = {}) {
  return copied
    ? '已复制，请自行私聊群主（不会自动发送，也不含任何附件或日志）'
    : '复制失败，草稿仍已保留；可手动全选预览文字复制，或改用本机保存 (.md)';
}

export function prepareLocalFeedbackPackageDescription({
  mode = 'bug',
  category = '',
  text = '',
  maxLength = 4000
} = {}) {
  const fbMode = mode === 'suggestion' ? 'suggestion' : 'bug';
  const rawText = String(text ?? '').trim();
  if (!rawText) {
    return {
      ok: false,
      reason: 'empty',
      type: fbMode,
      description: '',
      overflow: 0,
      error: '请先写下你遇到的问题或建议'
    };
  }
  const prefix = fbMode === 'bug' && String(category || '').trim() ? `[${String(category).trim()}] ` : '';
  const totalLength = prefix.length + rawText.length;
  if (totalLength > maxLength) {
    const overflow = totalLength - maxLength;
    return {
      ok: false,
      reason: 'too-long',
      type: fbMode,
      description: '',
      overflow,
      error: fbMode === 'bug' && prefix
        ? `反馈内容加上分类标签共 ${totalLength} 字，超出 ${maxLength} 字上限，请先精简 ${overflow} 字后再打包（原稿与已选附件均已保留）`
        : `建议内容共 ${totalLength} 字，超出 ${maxLength} 字上限，请先精简 ${overflow} 字后再打包（原稿与已选附件均已保留）`
    };
  }
  return {
    ok: true,
    reason: '',
    type: fbMode,
    description: `${prefix}${rawText}`,
    overflow: 0,
    error: ''
  };
}
