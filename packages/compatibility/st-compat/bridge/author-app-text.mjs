// This factory also runs as a standalone function in an isolated document.
// The three public values describe a local route, never a provider or a grant.
export function authorAppTextProtocol() {
  const model = 'current';
  function settings() {
    return { apiUrl: 'https://rph.invalid/v1', apiKey: '<host-managed>', model };
  }

  function checkFields(value, keys) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key)))
      throw new TypeError('不支持的应用文本请求字段');
  }

  function parse(body) {
    checkFields(body, ['model', 'messages', 'temperature', 'stream']);
    if (!Object.hasOwn(body, 'model') || body.model !== model || !Object.hasOwn(body, 'messages') ||
        !Array.isArray(body.messages) || !body.messages.length) throw new TypeError('需要当前模型和有序消息列表');
    const messages = [];
    for (const row of body.messages) {
      checkFields(row, ['role', 'content']);
      if (!Object.hasOwn(row, 'role') || !['system', 'user', 'assistant'].includes(row.role) ||
          !Object.hasOwn(row, 'content') || typeof row.content !== 'string' || !row.content.isWellFormed())
        throw new TypeError('应用消息需要有效的角色和纯文本');
      messages.push({ role: row.role, content: row.content });
    }
    const request = { messages, stream: false };
    if (Object.hasOwn(body, 'temperature')) {
      if (!Number.isFinite(body.temperature) || body.temperature < 0 || body.temperature > 2)
        throw new TypeError('无效的文本生成温度');
      request.temperature = body.temperature;
    }
    if (Object.hasOwn(body, 'stream')) {
      if (typeof body.stream !== 'boolean') throw new TypeError('无效的流式选项');
      request.stream = body.stream;
    }
    return request;
  }

  function complete(text, stream = false) {
    if (typeof text !== 'string' || !text.trim() || !text.isWellFormed() || typeof stream !== 'boolean')
      throw new TypeError('需要可交付的完整文本和有效的流式选项');
    const message = { role: 'assistant', content: text };
    if (!stream) return { contentType: 'application/json', body: JSON.stringify({ object: 'chat.completion', model,
      choices: [{ index: 0, message, finish_reason: 'stop' }] }) };
    // The host has already confirmed completion. Format the same text once;
    // JSON escaping keeps line breaks in the text inside their own event.
    const event = (delta, finish_reason) => 'data: ' + JSON.stringify({ object: 'chat.completion.chunk', model,
      choices: [{ index: 0, delta, finish_reason }] }) + '\n\n';
    return { contentType: 'text/event-stream', body: event(message, null) + event({}, 'stop') + 'data: [DONE]\n\n' };
  }

  return { settings, parse, complete };
}
