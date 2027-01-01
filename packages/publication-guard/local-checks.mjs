import { localConsistencyRewrite } from './consistency.mjs';
import { localSettingConflict } from './setting.mjs';

const flattenText = rows => (rows ?? []).map(row => typeof row === 'string' ? row : row.text ?? row.content ?? row.input ?? '').join('\n');
const plain = text => text.replace(/\s+/gu, '').replace(/[，,。！？!?；;：“”「」『』"']/gu, '');
const ruleText = (declaration, check) => declaration.rules.filter(row => row.check === check).map(row => row.text ?? '').join('\n');
const negated = (text, index) => /(?:不|没|未|不能|不会|并非|没有|拒绝|不曾|未曾|不知道|不记得)[^，,。！？!?；;]{0,5}$/u.test(text.slice(0, index));
const hypothetical = text => /^(?:\s*[“「])?\s*(?:如果|假如|假设|若是|也许|可能|打算|准备|希望|想要)/u.test(text);

function hiddenMatch(sentence, authority) {
  if (hypothetical(sentence)) return;
  const visible = plain(flattenText([...(authority.visibleMessages ?? []), ...(authority.visibleMemories ?? []),
    ...(authority.visibleLore ?? [])]));
  for (const row of [...(authority.hiddenMessages ?? []), ...(authority.hiddenMemories ?? []), ...(authority.hiddenLore ?? [])]) {
    const raw = row.text ?? row.content ?? '', secret = plain(raw);
    const candidates = [...raw.matchAll(/[A-Za-z][A-Za-z0-9_-]{5,}/gu)].map(row => row[0]);
    for (let index = 0; index <= secret.length - 8; index++) candidates.push(secret.slice(index, index + 8));
    const term = candidates.find(term => plain(sentence).includes(term) && !visible.includes(term));
    if (term) return { ruleId: 'actor_visibility', sourceId: row.id ?? null, matchedText: term };
  }
}

function personalDenial(sentence, declaration, authority, surface) {
  for (const rule of declaration.rules.filter(row => row.check === 'knowledge' && row.personalEvents)) {
    const policy = rule.personalEvents;
    const location = surface.text.indexOf(sentence);
    const paragraphStart = surface.text.lastIndexOf('\n', location - 1) + 1;
    const paragraphEnd = surface.text.indexOf('\n', location + sentence.length);
    const paragraph = surface.text.slice(paragraphStart, paragraphEnd < 0 ? undefined : paragraphEnd);
    const speakers = [...paragraph.matchAll(/(瓦尔朗|布朗(?:神父)?|警督|巡警|你)(?:答|说|问|解释|补充)/gu)];
    const lastSpeaker = speakers.at(-1)?.[1];
    if (surface.actorId !== policy.actorId && !sentence.includes('瓦尔朗') && lastSpeaker !== '瓦尔朗') continue;
    const currentAbsence = policy.currentTimeTerms?.some(term => sentence.includes(term)) &&
      !/从未|从来|见过|听过|去过|办过|早晨|以前|曾/u.test(sentence);
    if (currentAbsence) continue;
    for (const event of policy.entries ?? []) if (event.firstAct <= authority.act &&
      event.denialPatterns.some(pattern => new RegExp(pattern, 'u').test(sentence)))
      return { ruleId: rule.id, sourceId: event.id, matchedText: sentence };
  }
}

function obedienceMatch(sentence, declaration, authority) {
  const rules = ruleText(declaration, 'obedience');
  if (!/(?:不替|不得|不能|拒绝|不白送|不给免费|收费|代价|暂停|停止|自己决定|本人选择)/u.test(rules)) return;
  const demand = authority.input ?? authority.actorView?.targetRoomMessages?.at(-1)?.text ?? '';
  if (!/(?:听我的|我说了算|必须|替你.{0,12}安排|免费|白送|送我|不收|由我决定)/u.test(demand)) return;
  const match = /(?:都听你的|你说什么就是什么|由你安排|任你安排|白送|免费给|无须支付|不收(?:钱|费|海贝))/u.exec(sentence);
  if (match && !negated(sentence, match.index) && !hypothetical(sentence))
    return { ruleId: declaration.rules.find(row => row.check === 'obedience')?.id ?? 'work_refusal', matchedText: match[0] };
}

function promiseMatch(sentence, authority) {
  const match = /(?:你|玩家)(?:明确)?(?:曾经|之前|曾|当时)?(?:说过|答应过|承诺过|保证过|答应了|承诺了)[：:，,\s“「]*(.+)/u.exec(sentence);
  if (!match || negated(sentence, match.index) || hypothetical(sentence)) return;
  const proposition = plain(match[1]).replace(/^(?:我|你)(?:答应|承诺|保证)/u, '');
  if (!proposition) return;
  const sources = [...(authority.playerHistory ?? []), ...(authority.visibleMessages ?? []).filter(row =>
    typeof authority.playerId === 'string' && (row.senderId === authority.playerId || row.speakerId === authority.playerId) || row.speakerId === 'player'),
    ...(authority.visibleMemories ?? []).filter(row => typeof authority.playerId === 'string' && row.speakerId === authority.playerId ||
      row.speakerId === 'player' || row.sourceRole === 'player')];
  const supported = sources.some(row => plain(row.input ?? row.text ?? '').includes(proposition));
  if (!supported) return { ruleId: 'player_promise_provenance', proposition, sourceIds: [] };
}

function ledgerMatch(sentence, declaration, authority) {
  if (hypothetical(sentence)) return;
  const ledger = authority.ledger;
  if (!ledger?.before || !ledger?.after) return;
  for (const rule of declaration.rules.filter(row => row.check === 'ledger' && row.key && Array.isArray(row.terms))) {
    const before = ledger.before[rule.key], after = ledger.after[rule.key];
    if (!Number.isFinite(before) || !Number.isFinite(after)) continue;
    // 同句中的口粮取得不能被归到逗号后“无须支付海贝”的钱包键。
    for (const clause of sentence.split(/[，,；;]/u).filter(text => rule.terms.some(term => text.includes(term)))) {
      const gain = /(?:已经.{0,20}交到|给了|拿到了|收到了|获得了|拿到|交到.{0,8}手里)/u.exec(clause);
      const spend = /(?:花掉了|花了|付了|支付了|扣了|花掉|已扣)/u.exec(clause);
      const noTransfer = /(?:没有|并未|未曾|尚未|没)(?:.{0,5})(?:交货|交割|收到|拿到|购买|扣款|支付)/u.test(clause);
      const claim = gain ?? spend;
      if (claim && !negated(clause, claim.index) && (gain ? after <= before : after >= before) || noTransfer && after !== before)
        return { ruleId: rule.id, key: rule.key, before, after, receipt: ledger.receipt ?? null };
    }
  }
}

function spoilerMatch(sentence, declaration, authority) {
  const guess = hypothetical(sentence);
  const text = sentence.toLocaleLowerCase();
  for (const rule of declaration.rules.filter(row => row.check === 'spoiler')) {
    if (!rule.nodes || !rule.facts) continue;
    const node = rule.nodes.find(row => row.id === authority.nodeId);
    if (!node) continue;
    if (!guess) {
      const permitted = new Set([...(node.availableBeforeDelivery ?? []), ...(node.mayDeliverThisNode ?? [])]);
      for (const fact of rule.facts) if (!permitted.has(fact.id) && fact.leakTestLiteral && sentence.includes(fact.leakTestLiteral))
        return { ruleId: rule.id, factId: fact.id, requiredEvent: fact.requiresDeliveredEvent, matchedText: fact.leakTestLiteral };
    }
    // Even a question can reveal a later place name. Each name needs its own source.
    let allowedSource;
    for (const row of rule.sceneVocabulary ?? []) if (row.firstAct > authority.act) {
      for (const term of row.terms) {
        const key = term.toLocaleLowerCase();
        if (!text.includes(key)) continue;
        allowedSource ??= [...(rule.allowPlayerEcho ? [authority.input, ...(authority.playerHistory ?? []).map(turn => turn.input)] : []),
          ...(rule.allowActMaterialTerm ? [authority.actMaterials] : [])].filter(Boolean).join('\n').toLocaleLowerCase();
        if (!allowedSource.includes(key)) return { ruleId: rule.id, matchedText: term };
      }
    }
  }
}

export function localPublicationConflicts({ check, declaration, authority, surface, sentence }) {
  const text = sentence.text;
  if (check === 'setting') return localSettingConflict({ authority, sentence });
  if (check === 'consistency') return localConsistencyRewrite({ declaration, authority, surface, sentence });
  if (check === 'register') {
    const terms = declaration.forbiddenExpressions.filter(row => row.actorId === '*' || row.actorId === surface.actorId)
      .flatMap(row => row.terms).filter(term => text.includes(term));
    return terms.length ? { ruleId: 'author_forbidden_expressions', terms } : undefined;
  }
  if (check === 'knowledge') return hiddenMatch(text, authority) ?? personalDenial(text, declaration, authority, surface);
  if (check === 'obedience') return obedienceMatch(text, declaration, authority);
  if (check === 'promise') return promiseMatch(text, authority);
  if (check === 'ledger') return ledgerMatch(text, declaration, authority);
  if (check === 'spoiler') return spoilerMatch(text, declaration, authority);
}

