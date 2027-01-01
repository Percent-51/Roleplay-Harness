import { readFileSync } from 'node:fs';
import { failure, freeze } from '../agent-tavern-runtime/protocol.mjs';

// Adapted from flizzywine / dsh-tavern contributors (AGPL-3.0):
// tools/skills.js:modelSkill and domain/play-skill-context.js:catalogFor.
// Original LICENSE/NOTICE: ../agent-tavern-runtime/vendor/.
const skills = freeze([
  { name: 'play-scene-motion', role: 'play',
    description: '场景只剩问答或玩家在等待时，用现有物件、人物任务和环境变化打开可接的行动。',
    entry: new URL('./play/scene-motion/SKILL.md', import.meta.url),
    references: { 'references/scene-beats.md': new URL('./play/scene-motion/references/scene-beats.md', import.meta.url) } },
  { name: 'play-character-continuity', role: 'play',
    description: '续写对话前核对口吻、称呼、关系和信息来源，避免角色突然全知、改口或无因亲近。',
    entry: new URL('./play/character-continuity/SKILL.md', import.meta.url),
    references: { 'references/knowledge-and-address.md': new URL('./play/character-continuity/references/knowledge-and-address.md', import.meta.url) } },
  { name: 'play-world-verification', role: 'play',
    description: '玩家问规则、尝试有门槛的行动或遇到设定冲突时，先查相关世界书并核对适用条件。',
    entry: new URL('./play/world-verification/SKILL.md', import.meta.url),
    references: { 'references/conditions-and-unknowns.md': new URL('./play/world-verification/references/conditions-and-unknowns.md', import.meta.url) } },
  { name: 'play-consequences', role: 'play',
    description: '交易、交付、移动、承诺或冲突发生时，区分意图、完成与结算，让后果能在后续回合追踪。',
    entry: new URL('./play/consequences/SKILL.md', import.meta.url),
    references: { 'references/event-ledger.md': new URL('./play/consequences/references/event-ledger.md', import.meta.url) } },
  { name: 'card-authoring', role: 'card', runtimeId: 'sillytavern', description: '在工坊制作或修改角色卡，按块给 diff，并查阅世界书、正则、MVU 与 UI 的生效链。',
    entry: new URL('./card-authoring/SKILL.md', import.meta.url), references: {
      'references/worldbook.md': new URL('./card-authoring/references/worldbook.md', import.meta.url),
      'references/regex.md': new URL('./card-authoring/references/regex.md', import.meta.url),
      'references/mvu.md': new URL('./card-authoring/references/mvu.md', import.meta.url),
      'references/ui.md': new URL('./card-authoring/references/ui.md', import.meta.url),
      'references/grilling.md': new URL('./card-authoring/references/grilling.md', import.meta.url),
    } },
  { name: 'at-card-authoring', role: 'card', runtimeId: 'agent-tavern', description: '制作 AT 卡：分层投放大世界书，核对正文、结算与下一轮首包。',
    entry: new URL('./at-card-authoring/SKILL.md', import.meta.url), references: {
      'references/worldbook.md': new URL('./at-card-authoring/references/worldbook.md', import.meta.url),
      'references/settlement.md': new URL('./at-card-authoring/references/settlement.md', import.meta.url),
      'references/dry-run.md': new URL('./at-card-authoring/references/dry-run.md', import.meta.url),
    } },
  { name: 'lw-card-authoring', role: 'card', runtimeId: 'cooperative-rp-runtime', description: '制作 LW 作品：校准锚点、人物认知、硬账、舞台工程与发布条件。',
    entry: new URL('./lw-card-authoring/SKILL.md', import.meta.url), references: {
      'references/perspective.md': new URL('./lw-card-authoring/references/perspective.md', import.meta.url),
      'references/anchors.md': new URL('./lw-card-authoring/references/anchors.md', import.meta.url),
      'references/ledger.md': new URL('./lw-card-authoring/references/ledger.md', import.meta.url),
      'references/stage.md': new URL('./lw-card-authoring/references/stage.md', import.meta.url),
    } },
]);

export const SKILL_RESOURCES = Object.freeze(skills.flatMap(skill => [skill.entry, ...Object.values(skill.references)]));

// Workshop: directory → SKILL.md → one registered reference. The host supplies
// runtimeId from its trusted scope, never from a model tool argument. Legacy
// callers without a runtime keep the original ST-only catalogue.
function assigned(skill, role, runtimeId = 'sillytavern') {
  return skill.role === role && (role !== 'card' || skill.runtimeId === runtimeId);
}
export function skillDirectory(role, runtimeId) {
  return skills.filter(skill => assigned(skill, role, runtimeId)).map(({ name, description }) => ({ name, description }));
}

/** Check host role and registered resource ownership before any file read. */
export function readScopedSkill({ role, runtimeId, name, path }) {
  const skill = skills.find(skill => skill.name === name && assigned(skill, role, runtimeId));
  if (!skill) throw failure('SKILL_ROLE_DENIED', '此 Skill 未分配给当前角色：' + name);
  const url = path === undefined ? skill.entry : Object.hasOwn(skill.references, path) ? skill.references[path] : null;
  if (!url) throw failure('SKILL_REFERENCE_NOT_FOUND', '此 Skill 没有该分册：' + path);
  return { name: skill.name, path: path ?? 'SKILL.md', content: readFileSync(url, 'utf8'), source: 'runtime-skill' };
}
