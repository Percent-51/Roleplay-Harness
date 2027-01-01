const MiB = 1024 * 1024;
export function checkFeedbackFile(list, file) {
  if (list.length >= 10) return { error: '最多添加 10 份反馈附件' };
  const isImg = /\.(png|jpe?g|webp)$/i.test(file.name);
  if (!isImg && !/\.(txt|log|json|md)$/i.test(file.name)) return { error: `不支持的附件：${file.name}` };
  if (file.size > (isImg ? 10 : 2) * MiB) return { error: `${file.name} 超过 ${isImg ? 10 : 2} MiB` };
  if (list.reduce((n, it) => n + it.bytes, file.size) > 24 * MiB) return { error: '反馈附件合计不能超过 24 MiB' };
  if (!isImg && list.reduce((n, it) => it.kind === 'text' ? n + it.bytes : n, file.size) > 6 * MiB)
    return { error: '文本日志合计不能超过 6 MiB' };
  return { isImg };
}
export function feedbackSummary(result) {
  return `已打包 ${result.attachmentCount} 份附件，已脱敏 ${result.redactionCount} 处。${result.imageWarning || ''}`;
}
