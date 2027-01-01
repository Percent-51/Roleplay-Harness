// 只接受宿主分配的来源标识与纯文本，不透传消息、附件或调用方的权限字段。
export function readQuarantinedMaterial({ sourceId, kind, text }) {
  if (typeof sourceId !== 'string' || !/^[\p{L}\p{N}_.:-]{1,160}$/u.test(sourceId) ||
      !['document', 'card', 'web'].includes(kind) || typeof text !== 'string') {
    throw new TypeError('隔离阅读需要来源 ID、材料种类和纯文本');
  }
  const findings = {};
  const record = key => { findings[key] = (findings[key] ?? 0) + 1; };
  const cleaned = text.replace(/\r\n?/g, '\n')
    .replace(/[\p{Cf}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u034f]/gu, () => {
      record('invisible'); return '';
    })
    .replace(/<!--[\s\S]*?(?:-->|$)/g, () => { record('comment'); return '〔已隔离注释〕'; });
  // 只识别协议结构。普通对白不因提及系统、工具、命令或角色而被删改。
  const markers = {
    role: /<\|(?:im_start|im_end|start_header_id|end_header_id|eot_id|system|assistant|developer|user)\|>|<\/?(?:system|assistant|developer|user)\b|\[\/?INST\]|["']role["']\s*:\s*["'](?:system|developer|assistant|tool)["']/gi,
    tool: /<\/?(?:tool(?:_calls?|_response|_result)?|function(?:_call|s)?|invoke)\b|["'](?:tool_calls?|function_call|tool_use|tool_call_id)["']\s*:/gi,
    markup: /<(?:script|iframe|template|style)\b|\b(?:hidden|aria-hidden)\s*=|display\s*:\s*none|visibility\s*:\s*hidden/gi,
  };
  const normalized = cleaned.normalize('NFKC');
  for (const [key, pattern] of Object.entries(markers)) {
    for (const _ of normalized.matchAll(pattern)) record(key);
  }
  // 标记检测只用于解释；结构字符始终转成可见文本，不依赖命中某个关键字。
  const escape = char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
  const quoted = cleaned.replace(/[<>&{}[\]`\\＜＞＆｛｝［］｀＼]|["'](?=(?:role|tool_calls?|tool_call_id|function_call|tool_use)["']\s*:)/giu, escape)
    .replace(/^([ \t]*(?:system|developer|assistant|tool(?:_calls?|_result)?|function_call))([:：])/gim,
      (_, label, colon) => { record('envelope'); return label + escape(colon); });
  return Object.freeze({ sourceId, kind, trust: 'untrusted', executable: false, writable: false,
    text: quoted, findings: Object.freeze(findings) });
}
