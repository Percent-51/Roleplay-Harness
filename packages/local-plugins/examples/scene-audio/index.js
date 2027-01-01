// 通用场景规则：只读当前正文与曲库标签，不读卡名，不修改正文。
api.audio.select(({ text, library, previousTrackId }) => {
  const scenes = [
    { tag: '战斗', terms: /战斗|开枪|枪声|交火|拔剑|挥剑|追杀|激战|搏斗|袭击|厮杀|combat|battle|gunfire|sword|shoot/gi, description: '当前场景有交战、追击或直接冲突。配乐采用紧张的战斗氛围。' },
    { tag: '恐怖', terms: /恐怖|诡异|阴森|鬼影|闹鬼|毛骨悚然|惊恐|恐惧|怪声|haunted|horror|terrified|creepy|eerie/gi, description: '当前场景充满未知威胁和恐惧。配乐采用阴森的恐怖氛围。' },
    { tag: '悲伤', terms: /悲伤|哽咽|泪水|哭泣|离别|葬礼|悲痛|心碎|失去|sad|sorrow|grief|crying|farewell|funeral/gi, description: '当前正文呈现失落、离别或悲伤。配乐采用低沉的悲伤氛围。' },
    { tag: '日常', terms: /日常|午后|早餐|咖啡|闲聊|散步|茶|阳光|温暖|平静|安静|daily|coffee|tea|sunshine|peaceful|quiet/gi, description: '当前场景以生活交流和平静活动为主。配乐采用舒缓的日常氛围。' },
  ];
  // 以最后明确出现的场景为当前落点；能识别同一正文里“离开战斗回到日常”。
  let selected = scenes[3], latest = -1;
  for (const scene of scenes) for (const hit of text.matchAll(scene.terms)) {
    if (hit.index > latest) { latest = hit.index; selected = scene; }
  }
  const candidates = library.filter(track => track.kind === 'bgm' && track.tag === selected.tag);
  const track = candidates.find(track => track.id === previousTrackId) ?? candidates[0];
  const effects = [
    { tag: '开门', terms: /开门|推开.{0,5}门|拉开.{0,5}门|门.{0,5}打开|open(?:s|ed|ing)? the door/i },
    { tag: '雷声', terms: /雷声|雷鸣|惊雷|轰雷|thunder/i },
    { tag: '枪声', terms: /枪声|开枪|扣动扳机|gunfire|gunshot|shoot/i },
  ];
  const sfxIds = effects.filter(effect => effect.terms.test(text))
    .map(effect => library.find(track => track.kind === 'sfx' && track.tag === effect.tag)?.id).filter(Boolean);
  return { description: latest < 0 ? '本回合未出现明确的战斗、恐怖或悲伤场景词。采用日常配乐。' : selected.description,
    tag: selected.tag, trackId: track?.id ?? null, sfxIds };
});
