import { skillDirectory, readScopedSkill } from '../agent-skills/catalog.mjs';
import { failure, freeze, object, requireText } from './protocol.mjs';
import { estimateWorldBookTokens } from './vendor/dsh-worldbook-budget.mjs';

// Adapted load/read_reference: flizzywine / dsh-tavern contributors,
// tavern-plugin/lib/tools/skills.js (AGPL-3.0). Original LICENSE/NOTICE in vendor/.
export const USE_PLAY_SKILL_TOOL = 'agent_tavern_use_skill';

export function playSkillCatalogInstruction() {
  const situations = {
    'play-scene-motion': '场景停在问答、等待或重复时，用现有人物任务、物件和环境变化打开可接的行动。',
    'play-character-continuity': '长剧情续接、久别重逢或多人回应时，核对口吻、称呼、关系和知情边界，接住已有变化。',
    'play-world-verification': '行动门槛、代价、地点连接或设定冲突不确定时，查相关世界书并核对适用条件。',
    'play-consequences': '交付、交易、承诺或冲突留下跨轮后果时，区分意图、完成与结算，续接物件去向和未兑现约定。',
  };
  return ['需要核对人物、后果、场景推进或世界规则时，可按需加载以下游玩方法；无需玩家点名，本轮已读内容不重复。',
    ...skillDirectory('play').map(({ name }) => '- `' + name + '`: ' + situations[name]),
    `用${USE_PLAY_SKILL_TOOL}的action=load、name=目录准确名称加载入口；分册能帮助当前问题时，按需用action=read_reference、name和path读取。已有世界书原文不重复检索。Skill提供方法，不增加设定或改变原卡规则、语言与状态协议；加载说明不写入故事。`].join('\n');
}

export function createPlaySkillTools({ assertCurrent, signal, trace = [], onRead }) {
  const loaded = new Set();
  return freeze({ [USE_PLAY_SKILL_TOOL]: {
    description: '按需加载游玩方法。load 按目录准确名称读入口；read_reference 按已加载入口的指引读相关分册，再继续正文。',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['load', 'read_reference'] },
      name: { type: 'string', description: '目录中的准确 Skill 名称；read_reference 使用已加载名称' },
      path: { type: 'string', description: 'read_reference 必填，使用入口指向的分册路径；load 不填写' } }, required: ['action', 'name'], additionalProperties: false },
    execute(input, context) {
      signal?.throwIfAborted(); assertCurrent();
      if (!object(input) || Object.keys(input).some(key => !['action', 'name', 'path'].includes(key)) ||
        !['load', 'read_reference'].includes(input.action)) throw failure('SKILL_INPUT', 'Skill参数只接受action、name和分册path');
      requireText(input.name, 'Skill名称');
      if (input.action === 'load' && input.path !== undefined) throw failure('SKILL_INPUT', 'load不接受分册path');
      if (input.action === 'read_reference') {
        requireText(input.path, 'Skill分册路径');
        if (!loaded.has(input.name)) throw failure('SKILL_NOT_LOADED', '先加载此Skill入口，再读分册：' + input.name);
      }
      const result = readScopedSkill({ role: 'play', name: input.name, ...(input.path === undefined ? {} : { path: input.path }) });
      if (context?.contextWindow != null) {
        const messages = [...context.messages, { role: 'tool', tool_call_id: context.toolCallId, content: JSON.stringify(result) }];
        const inputTokens = estimateWorldBookTokens(JSON.stringify(messages)) + estimateWorldBookTokens(JSON.stringify(context.tools));
        if (inputTokens + (context.outputTokens ?? 0) > context.contextWindow)
          throw failure('SKILL_CONTEXT_EXCEEDED', '完整Skill回执与输出预留超过当前模型窗口；请减少历史或使用更大窗口模型，正文未截断',
            { name: input.name, path: result.path, inputTokens, contextWindow: context.contextWindow });
      }
      if (input.action === 'load') loaded.add(input.name);
      const event = { action: input.action, name: input.name, path: result.path, characters: Array.from(result.content).length,
        ...(context?.toolCallId ? { toolCallId: context.toolCallId } : {}) };
      trace.push(event); onRead?.(event);
      return result;
    },
  } });
}
