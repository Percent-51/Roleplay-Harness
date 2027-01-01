/**
 * 内容保真出口：不能仅凭文字判定乱码、署名或未供给物证，更不能替换事实。
 * JSON围栏/字段/气泡空白由 parseActorModelReply 按格式契约处理。
 * 保留诊断端口供调用方兼容；没有可证明的内容裁剪规则时返回原文。
 */
export function cleanActorReplyText(value) {
  return { text: value, diagnostics: [] };
}
