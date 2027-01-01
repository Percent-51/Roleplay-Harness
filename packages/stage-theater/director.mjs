import { validateStagePack } from './asset-pack.mjs';

// Only a presentation projection. Unknown story markup is not a command language.
export function readableText(body) {
  if (typeof body !== 'string') throw Object.assign(new Error('STAGE_INPUT'), { code: 'STAGE_INPUT' });
  let fence;
  const lines = [];
  for (const line of body.split(/(?<=\n)/)) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = null;
    } else if (marker) fence = marker;
    else {
      if (/^\s*\{/.test(line)) {
        let message;
        try { message = JSON.parse(line); } catch { /* Literal braces in prose. */ }
        if (['system', 'tool', 'developer'].includes(message?.role) || message?.tool_calls) continue;
      }
      lines.push(line);
    }
  }
  return lines.join('')
    .replace(/<!--[^]*?(?:-->|$)/g, '')
    .replace(/<(think|thinking|system|tool_call|tool_result|UpdateVariable|JSONPatch|StatusBlock|script|style|pre|code)(?:\s[^>]*)?>[^]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<\/?(?:p|div|b|strong|i|em|span|blockquote|details|summary|statusplaceholder|statusblockplaceholder)\b[^>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/`+[^`\n]+`+/g, '')
    .replace(/!?(?:\[([^\]\n]*)\])\([^()\n]*\)/g, '$1')
    .replace(/^ {0,3}(?:#{1,6}\s+|> ?|[-+*] )/gm, '')
    .replace(/(?<!\w)(\*\*|__|~~)(?!\s)([^\n]+?)(?<!\s)\1(?!\w)/g, '$2')
    .replace(/(?<!\*)\*(?![\s*])([^*\n]+)(?<!\s)\*(?!\*)|(?<!\w)_(?!\s)([^_\n]+)(?<!\s)_(?!\w)/g, '$1$2');
}

const pairs = new Map([['“', '”'], ['「', '」'], ['『', '』'], ['"', '"']]);
function quotations(text) {
  const spans = [], stack = [];
  let start, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (escaped) { escaped = false; continue; }
    if (c === '\\') { escaped = true; continue; }
    if (c === stack.at(-1)) {
      stack.pop();
      if (!stack.length) spans.push([start, i + 1]);
    } else if (pairs.has(c)) {
      if (!stack.length) start = i;
      stack.push(pairs.get(c));
    }
  }
  return spans;
}

const emotions = [
  ['shy', /害羞|羞涩|脸红|红着脸|羞红|羞怯|\b(?:blush\w*|shy|shyly)\b/i],
  ['angry', /生气|恼火|愤怒|怒|气冲冲|\b(?:angry|angrily|furious|snapped)\b/i],
  ['sad', /难过|伤心|悲伤|哭|落泪|哽咽|泪水|\b(?:sad|sadly|cried|wept|tearfully)\b/i],
  ['surprised', /惊讶|惊喜|震惊|吃惊|一愣|愕然|\b(?:surprised|shocked|gasped)\b/i],
  ['serious', /严肃|认真|郑重|正色|沉声|\b(?:serious|seriously|sternly)\b/i],
  ['happy', /开心|高兴|愉快|微笑|一笑|笑了|笑着|笑道|笑意|大笑|\b(?:happy|happily|smil\w*|laugh\w*)\b/i],
  ['neutral', /平静|淡淡|面无表情|\b(?:neutral|calm|calmly)\b/i],
];
function emotion(text) { return emotions.find(([, pattern]) => pattern.test(text))?.[0]; }
function period(text) {
  if (/黄昏|傍晚|夕阳|日落|暮色|\b(?:sunset|dusk|twilight)\b/i.test(text)) return 'dusk';
  if (/深夜|夜晚|夜幕|夜色|午夜|夜里|晚上|月光|\b(?:midnight|night|nightfall)\b/i.test(text)) return 'night';
  if (/白天|白昼|早晨|清晨|晨光|正午|午后|天亮|\b(?:day|morning|afternoon|noon|dawn)\b/i.test(text)) return 'day';
}
const cues = new Map(Object.entries({ 场景: 'sceneHint', 地点: 'sceneHint', scene: 'sceneHint', 时间: 'timeOfDay',
  时段: 'timeOfDay', time: 'timeOfDay', 音乐: 'bgmHint', 背景音乐: 'bgmHint', bgm: 'bgmHint',
  音效: 'sfxHint', sfx: 'sfxHint', 表情: 'emotion', 情绪: 'emotion', emotion: 'emotion' }));
function directions(text, keys) {
  const out = {};
  const feeling = emotion(text), time = period(text);
  if (feeling) out.emotion = feeling;
  if (time) out.timeOfDay = time;
  const place = keys.scenes.find(key => text.includes(key)) ??
    /(?:来到|走进|回到|抵达|走到|进入|置身于)([\p{Script=Han}]{1,16}?)(?=[，。！？、；\s]|$)/u.exec(text)?.[1] ??
    /\b(?:entered|arrived at|walked into) (?:the )?([\w -]{1,48})(?=[.,!?;\n]|$)/i.exec(text)?.[1];
  if (place) out.sceneHint = place;
  const bgm = /背景音乐|乐曲|旋律|曲子|音乐|\b(?:music|bgm)\b/i.test(text) && keys.bgm.find(key => text.includes(key));
  const sfx = keys.sfx.find(key => text.includes(key));
  if (bgm) out.bgmHint = bgm;
  if (sfx) out.sfxHint = sfx;
  for (const [, tag, raw] of text.matchAll(/[【\[]\s*([^:：\]】\n]{1,6})\s*[:：]\s*([^\]】\n]+)[】\]]/g)) {
    const key = cues.get(tag.trim().toLowerCase()), value = raw.trim();
    if (!key || !value) continue;
    if (key === 'timeOfDay') {
      if (period(value)) out[key] = period(value);
    } else out[key] = key === 'emotion' ? emotion(value) ?? value : value;
  }
  return out;
}

function cast(known, context, pack) {
  const names = new Map(), ids = new Map();
  function bind(alias, name) {
    if (!alias) return;
    names.set(alias, names.has(alias) && names.get(alias) !== name ? null : name);
  }
  for (const [name, row] of Object.entries(pack?.characters ?? {})) {
    bind(name, name);
    for (const alias of row.aliases ?? []) bind(alias, name);
  }
  function register(row) {
    if (typeof row === 'string') row = { name: row };
    const label = row?.name ?? row?.displayName, id = row?.id ?? row?.speakerId ?? row?.actorId;
    if (!label) return ids.get(id);
    const name = names.get(label) ?? label;
    if (id) ids.set(id, name);
    bind(label, name);
    for (const alias of row.aliases ?? []) bind(alias, name);
    return name;
  }
  for (const row of known) register(row);
  const present = [...(context.presentCharacters ?? []).map(register), ...(context.presentActorIds ?? []).map(id => ids.get(id))];
  const speaker = ids.get(context.speakerId) ?? (context.speaker ? register(context.speaker) : null);
  const ordered = [...names.keys()].sort((a, b) => b.length - a.length);
  function named(fragment) {
    const key = ordered.find(name => fragment.startsWith(name) && !(/[a-z]$/i.test(name) && /[a-z]/i.test(fragment[name.length] ?? '')));
    return key === undefined ? undefined : names.get(key);
  }
  return { named, ids, speaker, present: [...new Set(present.filter(Boolean))] };
}

const voice = /(?:说道?|道|问道?|答道?|喊道?|低语|开口|嘟囔|回应|叫道?|喃喃|\b(?:said|asked|replied|whispered|murmured|shouted|cried|added|answered|called|says|asks|smiled|laughed)\b)/i;
const action = /(?:微微|一笑|厉声|扭|歪|抬|低|回头|轻|伸|皱|红着|望|看|笑|含笑|咬|点|摇|转|一愣|脸|深吸|叹|小声|大声|冷冷|缓缓|忽然|正色|认真|害羞|开心|惊讶|难过|生气|愤怒|严肃|平静|微笑|推|握|顿|沉声|拍|擦|停|走|对|向|冲|朝|把|用|将|在|又|才|却|说|答|问|道|喊|叫|开口|喃喃|嘟囔|低语|高兴|哽咽|惊呼|补充)/;
function attribution(fragment, cast, after) {
  const part = fragment.replace(/^[\s，,、—…:：]+/, '').replace(/(?:【[^】]*】|\[[^\]]*\])/g, '').trim();
  if (!part || (after ? !voice.test(part) : !/[:：]$/.test(part) && !voice.test(part))) return null;
  if (after && /[:：]$/.test(part)) return null;
  const inverted = /^(?:said|asked|whispered|replied|answered|cried)\s+([A-Z][\w'-]*(?: [A-Z][\w'-]*)?)/.exec(part);
  const label = inverted?.[1] ?? part;
  const clauses = label.split(/[，,]/).map(s => s.trim()).filter(Boolean);
  for (const clause of clauses.toReversed()) {
    const known = cast.named(clause);
    if (known !== undefined) return known;
  }
  const english = /^([A-Z][\w'-]*(?: [A-Z][\w'-]*)?)(?=[\s,:：])/.exec(label + ' ')?.[1];
  if (english) return /^(He|She|They|I|We|You|The|It)$/.test(english) ? null : english;
  const subject = clauses.length > 1 && period(clauses[0]) ? clauses[1] : part;
  const first = subject.split(/[，,：:（(\s—]/, 1)[0];
  const cut = first.search(action), candidate = cut === -1 ? first : first.slice(0, cut);
  return /^[\p{Script=Han}·]{1,6}$/u.test(candidate) && !/^(他|她|我|你|它|有人|众人|对方|然后|只见|一个|这时|那人)/.test(candidate) ? candidate : null;
}

// Slice, never rebuild sentences. Adjacent quotes and unmatched punctuation survive.
const sentence = new Intl.Segmenter('zh-CN', { granularity: 'sentence' });
export function compileStage(body, { knownSpeakers = [], sceneContext = {}, pack } = {}) {
  if (pack) validateStagePack(pack);
  const text = readableText(body), beats = [], quotes = quotations(text);
  const roster = cast(knownSpeakers, sceneContext, pack);
  const keys = {};
  for (const group of ['scenes', 'bgm', 'sfx']) {
    keys[group] = [...Object.keys(pack?.[group] ?? {}), ...Object.keys(pack?.aliases?.[group] ?? {})]
      .filter(name => name !== 'default').sort((a, b) => b.length - a.length);
  }
  function emit(from, to, speaker, feeling) {
    if (from >= to) return;
    const dialogue = speaker !== undefined;
    for (const { segment, index } of sentence.segment(text.slice(from, to))) {
      const start = from + index, end = start + segment.length;
      if (!segment.trim() && beats.length) {
        beats.at(-1).text += segment; beats.at(-1).end = end;
        continue;
      }
      const hints = dialogue ? (feeling ? { emotion: feeling } : {}) : directions(segment, keys);
      beats.push({ start, end, text: segment, kind: dialogue ? 'dialogue' : 'narration', speaker: speaker ?? null, ...hints });
    }
  }
  let cursor = 0, previous;
  for (const [i, [start, end]] of quotes.entries()) {
    emit(cursor, start);
    const gap = text.slice(cursor, start);
    const before = gap.slice(-160).replace(/([:：])[^\S\n]*\n[ \t]*$/, '$1').split(/[。？！!?;；\n]|\.(?=\s|$)/).at(-1);
    const after = text.slice(end, Math.min(quotes[i + 1]?.[0] ?? text.length, end + 160)).split(/[。？！!?;；\n.]/)[0];
    const left = attribution(before, roster, false), right = attribution(after, roster, true);
    const continuation = previous && gap && !/[。？！!?;；\n.]/.test(gap) && /[，,—…]\s*$/.test(gap);
    const explicit = sceneContext.speakerIds?.[i];
    const speaker = explicit != null ? roster.ids.get(explicit) : left ?? right ?? (continuation ? previous : roster.speaker);
    const hint = directions(before, keys).emotion ?? (!left && right ? emotion(after) : undefined);
    emit(start, end, speaker ?? null, hint);
    previous = speaker; cursor = end;
  }
  emit(cursor, text.length);
  if (beats.length > 1 && !beats[0].text.trim()) {
    const leading = beats.shift();
    beats[0].text = leading.text + beats[0].text;
    beats[0].start = 0;
  }
  if (beats.length) {
    const first = beats[0];
    if (roster.present.length) first.present = roster.present;
    for (const key of ['sceneHint', 'timeOfDay', 'bgmHint']) if (sceneContext[key]) first[key] ??= sceneContext[key];
  }
  return { text, beats };
}
