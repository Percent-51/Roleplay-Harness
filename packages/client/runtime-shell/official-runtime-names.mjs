import { BUILTIN_HELP } from './builtin-help.mjs';

/** Public names do not change the identity or storage of an installed runtime. */
export const OFFICIAL_RUNTIME_NAMES = Object.freeze({
  sillytavern: 'SillyTavern',
  'agent-tavern': 'Agent-Tavern',
  'cooperative-rp-runtime': 'Living-World',
  'social-chat-runtime': 'Live-Chat',
});
export function officialRuntimeLabel(id) {
  return OFFICIAL_RUNTIME_NAMES[['dsh-tavern', 'agent-tavern-runtime'].includes(id) ? 'agent-tavern' : id] ?? '未部署的运行系统';
}
/** Our help and labels only; never applied to user cards, messages or saved identities. */
export function publicRuntimeCopy(text) {
  return String(text).replace(/DSH-Tavern/gi, 'Agent-Tavern（Agent 酒馆）')
    .replace(/自研协作(?: v2)?/g, 'Living-World（活世界）').replace(/社交群聊/g, 'Live-Chat（活人群聊）');
}
export function publicGuideText(id, text) {
  if (id === '02') return text || BUILTIN_HELP.find(guide => guide.id === id).text;
  return publicRuntimeCopy(text).replace('现有基础系统是 SillyTavern、Agent-Tavern（Agent 酒馆）、Living-World（活世界），Live-Chat（活人群聊）使用开放扩展。',
    '四个正式系统是 SillyTavern、Agent-Tavern（Agent 酒馆）、Living-World（活世界）与Live-Chat（活人群聊）；接口可用性由当前安装公告。');
}
