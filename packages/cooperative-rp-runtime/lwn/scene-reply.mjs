import { requireLwn } from './work.mjs';

export const meetInstruction = '仅登记刚在本次正文中演出的新人。excerpt 必须照录你此次已写的新人连续公开表演，不是玩家输入、提到的缺席者或在场人物的接话。多段输入时用 stimulus 指定新人确实感知的完整原段。';

export function sceneInstruction(groupSpeech, canHandoff) {
  const handoff = groupSpeech ? '需要在场者回应时，优先空正文调用原生 handoff，把接话交给 cast 中本人。群问需要两人时，一次给出 actorId 与 secondActorId，按顺序让他们自己演。确实无需在场者回应时可以直接叙述结束。'
    : canHandoff ? '需要在场者回应时直接调用原生 handoff，可不写铺垫。' : '由公开现场接完。';
  return '只写公开现场，不替在场人物表演动作或对白。' + handoff
    + '交接只能用工具，正文不写调用标记。陌生人可以即兴应答，自称不等于身份。只有新人的实际出场才用 meet，提及缺席者不算出场。';
}

// Match the envelope of an isolated control line only. Never extract a target.
const frame = /^<handoff(?:[ \t]+(?:actorId|secondActorId)[ \t]*=[ \t]*(?:"[^"<>]*"|'[^'<>]*')){1,2}[ \t]*\/>$/u;

export function checkHandoffEcho(line, args) {
  requireLwn(frame.test(line) && args, 'LWN_SCENE_FORMAT');
  const expected = new Map(Object.entries(args));
  for (const [, key, , value] of line.matchAll(/(actorId|secondActorId)[ \t]*=[ \t]*(["'])(.*?)\2/gu)) {
    requireLwn(expected.get(key) === value, 'LWN_SCENE_FORMAT');
    expected.delete(key);
  }
  requireLwn(!expected.size, 'LWN_SCENE_FORMAT');
}

// Validate an already authorized native handoff against its redundant last line.
// Targets are never returned from text, and separators inside prose stay intact.
export function withoutHandoffEcho(text, args) {
  if (!text.includes('<handoff')) return text;
  const lines = text.split(/(\r\n|[\n\r\u2028\u2029])/u);
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last -= 2;
  for (let i = 0; i <= last; i += 2) {
    const line = lines[i].trim();
    if (!/^<handoff(?=[\s/>])/u.test(line)) continue;
    requireLwn(i === last, 'LWN_SCENE_FORMAT');
    checkHandoffEcho(line, args);
    let end = i - 2;
    while (end >= 0 && !lines[end].trim()) end -= 2;
    return lines.slice(0, end + 1).join('');
  }
  return text;
}

export function formatCorrection(role, part, current, repaired = false) {
  const text = part.text.trimEnd();
  if (text.includes('<handoff')) {
    const lines = text.split(/\r\n|[\n\r\u2028\u2029]/u);
    const last = lines.pop().trim();
    requireLwn(!lines.some(line => frame.test(line.trim())), 'LWN_SCENE_FORMAT');
    if (frame.test(last)) {
      requireLwn(role === 'scene' && !part.name && !repaired, 'LWN_SCENE_FORMAT');
      return '格式纠正：正文不能写交接标签。请从原现场重新作答，需要交接时只用原生工具调用。';
    }
  }
  if (role !== 'scene' || part.name !== 'meet' || text) return;
  const { excerpt, stimulus } = part.args;
  const publicInput = current.filter(row => row.author === 'player' && !row.private);
  if (!publicInput.some(row => row.excerpt === excerpt)) return;
  if (stimulus !== undefined && publicInput.filter(row => row.excerpt === stimulus).length !== 1) return;
  requireLwn(!repaired, 'LWN_SCENE_FORMAT');
  return '格式纠正：空正文不能登记新人，玩家原话也不是新人的表演。请只按现场重新作答，交接给在场者须调用原生工具。';
}
