/** Find the producer's complete JSON object by its fields, not a prose line number. */
export function promptJson(content, matches) {
  for (let start = content.indexOf('{'); start >= 0; start = content.indexOf('{', start + 1)) {
    let depth = 0, quoted = false, escaped = false;
    for (let end = start; end < content.length; end++) {
      const char = content[end];
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === '{') depth++;
      else if (char === '}' && --depth === 0) {
        const json = content.slice(start, end + 1);
        let value;
        try { value = JSON.parse(json); } catch { break; }
        if (matches(value)) return { value, start, end: end + 1 };
        break;
      }
    }
  }
  throw new SyntaxError('提示中缺少与岗位契约匹配的JSON对象');
}

export function promptJsonMessage(messages, role, matches) {
  for (const [index, message] of messages.entries()) {
    if (message.role !== role || !message.content.trimStart().startsWith('{')) continue;
    const value = JSON.parse(message.content);
    if (matches(value)) return { message, value, index };
  }
  throw new SyntaxError('提示中缺少与岗位契约匹配的JSON消息');
}
