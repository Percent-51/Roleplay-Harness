// Living-World 团队工具的 OpenAI 边界协议；复用既有 Magpie 工具声明，不拥有执行循环。

export const TOOL_SPECS = {
  'setting.list': {
    apiName: 'setting_list',
    description: '列出当前视角有权读取的设定库条目轻目录，可按 family="rules" 只看规则族。',
    parameters: {
      type: 'object',
      properties: {
        family: { type: 'string', enum: ['rules', 'fact', 'event_node'] },
        tag: { type: 'string' },
        offset: { type: 'integer' },
        limit: { type: 'integer' },
      },
    },
  },
  'setting.search': {
    apiName: 'setting_search',
    description: '在当前视角有权读取的设定库中按关键词/短语检索相关条目。',
    parameters: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string' },
        family: { type: 'string', enum: ['rules', 'fact', 'event_node'] },
        limit: { type: 'integer' },
        includeArchived: { type: 'boolean', description: '同时检索当前视角可见的冷归档动态条目' },
      },
    },
  },
  'setting.grep': {
    apiName: 'setting_grep',
    description: '在当前视角有权读取的设定库正文中做精确字面搜索并返回片段。',
    parameters: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string' },
        family: { type: 'string', enum: ['rules', 'fact', 'event_node'] },
        limit: { type: 'integer' },
      },
    },
  },
  'setting.read': {
    apiName: 'setting_read',
    description: '按单条 id 或最多 4 条 ids 批量读取设定完整原文（已注入不重复返回，无权读取且有传闻兜底时自动降级返回传闻，支持 offset/limit 分片读取）。',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '单条设定 ID（与 ids 二选一）' },
        includeArchived: { type: 'boolean' },
        ids: { type: 'array', items: { type: 'string' }, maxItems: 4, description: '单步批量读取最多 4 条设定 ID（自动去重，与 id 二选一）' },
        offset: { type: 'integer' },
        limit: { type: 'integer' },
      },
    },
  },
  'dossier.read': {
    apiName: 'dossier_read',
    description: '读取人物详细底档（演员仅可自查本人已解锁条目；判官作为世界意志可传 actorId 查阅任意在场/相关人物全量底档含 use=\"world\" 裁判槽）。',
    parameters: {
      type: 'object',
      properties: {
        actorId: { type: 'string', description: '判官查档时必填的人物 ID；演员留空自查本人' },
        dimension: { type: 'string' },
        slotId: { type: 'string' },
      },
    },
  },
  'roaming.read': {
    apiName: 'roaming_read',
    description: '按需读取动态路人生态原型完整内容（可按 materialId、keyword 或 domain 筛选）。',
    parameters: {
      type: 'object',
      properties: {
        materialId: { type: 'string' },
        keyword: { type: 'string' },
        domain: { type: 'string' },
        limit: { type: 'integer' },
      },
    },
  },
  'memory.searchNotes': {
    apiName: 'memory_search_notes',
    description: '检索当前分支中本视角可见的场记历史笔记。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        limit: { type: 'integer' },
      },
    },
  },
  'memory.readTurn': {
    apiName: 'memory_read_turn',
    description: '按回合号 turnNumber 读取过往某一回合的完整原文记录。',
    parameters: {
      type: 'object',
      required: ['turnNumber'],
      properties: { turnNumber: { type: 'integer' } },
    },
  },
  'skill.load': {
    apiName: 'skill_load',
    description: '按需加载本岗位可用的游玩/裁决标准 Skill 方法指南。',
    parameters: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string' } },
    },
  },
  'tool.readResult': {
    apiName: 'tool_read_result',
    description: '按 toolResultId 续读本轮被折叠的旧工具返回原文。',
    parameters: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        offset: { type: 'integer' },
        limit: { type: 'integer' },
      },
    },
  },
};

const API_TO_INTERNAL = new Map(Object.entries(TOOL_SPECS).map(([internal, spec]) => [spec.apiName, internal]));

export function toOpenAiTools(toolNames = []) {
  const out = [];
  for (const name of toolNames) {
    const spec = TOOL_SPECS[name];
    if (!spec) continue;
    out.push({
      type: 'function',
      function: {
        name: spec.apiName,
        description: spec.description,
        parameters: spec.parameters,
      },
    });
  }
  return out;
}

export function toOpenAiMessages(system, messages) {
  const out = typeof system === 'string' && system.trim() ? [{ role: 'system', content: system }] : [];
  for (const msg of Array.isArray(messages) ? messages : []) {
    if (msg.role === 'assistant' && Array.isArray(msg.toolCalls)) {
      const reasoning = typeof msg.reasoning_content === 'string' && msg.reasoning_content.length > 0
        ? msg.reasoning_content
        : (typeof msg.reasoningContent === 'string' && msg.reasoningContent.length > 0 ? msg.reasoningContent : undefined);
      out.push({
        role: 'assistant',
        content: typeof msg.content === 'string' && msg.content.length > 0 ? msg.content : null,
        ...(reasoning !== undefined ? { reasoning_content: reasoning } : {}),
        tool_calls: msg.toolCalls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: {
            name: TOOL_SPECS[tc.name]?.apiName ?? tc.name,
            arguments: JSON.stringify(tc.args ?? {}),
          },
        })),
      });
    } else if (msg.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: msg.toolCallId ?? msg.tool_call_id,
        content: msg.content,
      });
    } else {
      out.push({ ...msg });
    }
  }
  return out;
}

export function fromOpenAiToolCalls(toolCalls = []) {
  return toolCalls.map(tc => {
    const rawArgs = tc.function?.arguments;
    let args;
    try {
      args = typeof rawArgs === 'string' ? JSON.parse(rawArgs || '{}') : (rawArgs ?? tc.args ?? {});
    } catch (cause) {
      throw Object.assign(new Error('模型工具参数不是合法 JSON'), { code: 'MODEL_TOOL_CALL_INVALID', cause });
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      throw Object.assign(new Error('模型工具参数必须是 JSON 对象'), { code: 'MODEL_TOOL_CALL_INVALID' });
    }
    const name = tc.function?.name ?? tc.name;
    return { id: tc.id, name: API_TO_INTERNAL.get(name) ?? name, args };
  });
}
