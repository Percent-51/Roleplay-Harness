import { canViewerReadEntry } from '../setting-library/resolver.mjs';
import { locateObservation, publicStatement } from './turn-evidence.mjs';

// 句段只是本轮原文的地址。是否说出口、谁听见、是否只是动作，仍由主持逐条决定。
const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' });
export function sourceParts(input) {
  const parts = Array.from(sentences.segment(input), row => row.segment.trim()).filter(Boolean);
  return parts.length > 1 ? parts.map((text, i) => ({ partNo: i + 1, text })) : [];
}

export function resolveParts(observations, parts) {
  if (!Array.isArray(observations)) return observations;
  return observations.map(row => {
    if (row?.partNo === undefined) return row;
    const { partNo, ...rest } = row;
    const text = Number.isSafeInteger(partNo) && parts[partNo - 1]?.text;
    // 同一句可向不同人说两段。并报编号和摘录时只转交原文内的连续摘录。
    const excerpt = row.excerpt === undefined ? text : row.excerpt;
    if (!text || row.quoteNo !== undefined || typeof excerpt !== 'string' || !excerpt.trim() || !text.includes(excerpt)) {
      return { ...rest, kind: 'invalid' };
    }
    return { ...rest, excerpt };
  });
}

// 只认明确的 ID 或唯一全名，不从玩家话里猜收件人。名称歧义不能成为广播权限。
export function resolveRecipients(library, state, host) {
  const rows = Array.isArray(host.observations) ? host.observations : [];
  const known = id => id === 'present' || library.index.charactersById.has(id) || Object.hasOwn(state.roamingActors ?? {}, id);
  host.observations = rows;
  const names = new Map();
  function register(id, name) {
    if (name && names.get(name) !== id) names.set(name, names.has(name) ? null : id);
  }
  for (const actor of library.characters.fixed) register(actor.id, actor.name);
  for (const actor of Object.values(state.roamingActors ?? {})) {
    register(actor.id, actor.name);
    for (const alias of actor.playerAliases ?? []) register(actor.id, alias);
  }
  const resolve = id => known(id) ? id : names.get(id) ?? id;
  for (const key of ['targetActorIds', 'tradeActorIds']) {
    if (Array.isArray(host[key])) host[key] = host[key].map(resolve);
  }
  host.observations = rows.map(row => !row ? row : { ...row,
    ...(row.actorId && { actorId: resolve(row.actorId) }),
    ...(Array.isArray(row.audience) && { audience: row.audience.map(resolve) }),
  });
}

// 同一人在同一场已有有效受话时，沿用逐条拒绝；只有整组丢失才请求一次定向重摘。
export function lostAddresses(input, rows, quotes) {
  const addressed = rows.flatMap((row, index) => row?.kind === 'addressed' && row.actorId && row.actorId !== 'present'
    ? [{ ...row, index, error: locateObservation(input, row, quotes).error }] : []);
  // 杜撰的句子不是修订依据。只有错位的抵达摘录或原句被拼接时，才存在可复核的片段。
  return addressed.filter(row => row.error === 'INVALID_EXCERPT' && row.quoteNo === undefined && typeof row.excerpt === 'string'
    && (row.afterMove != null || row.excerpt.replaceAll('...', '…').split('…').filter(s => s.trim() && input.includes(s)).length >= 2)
    && !addressed.some(other => !other.error && other.actorId === row.actorId && other.afterMove === row.afterMove));
}

// 跨场问话的裁决只需要当前世界状态，不要把上个房间的私谈当作到场者的证言。
export function meetingContext(state, observations, targets, turns) {
  const ids = new Set();
  for (const row of observations) {
    if (row?.kind !== 'addressed') continue;
    const id = row.actorId;
    if (id === 'present' && row.afterMove != null) ids.add(id);
    else if (Object.hasOwn(state.actors, id) || Object.hasOwn(state.roamingActors ?? {}, id)) ids.add(id);
  }
  if (Array.isArray(targets)) for (const id of targets) {
    if (Object.hasOwn(state.actors, id) || Object.hasOwn(state.roamingActors ?? {}, id)) ids.add(id);
  }
  const incoming = [...ids].filter(id => !state.present.includes(id));
  // 抵达后的下一问也不能重新读到别人的密谈。保留本场的连续问答与客观回执。
  const otherScene = t => t.actorResponses.some(a => !ids.has(a.actorId) || a.scenePart === 'beforeMove');
  if (!incoming.length && (!ids.size || !turns.some(otherScene))) return null;
  const allowed = entry => ['public', 'world_only'].includes(entry?.visibility?.scope);
  return { incoming, allowed, hideTurn: t => incoming.length > 0 || otherScene(t), state: { ...state,
    dynamicEntries: Object.fromEntries(Object.entries(state.dynamicEntries ?? {}).filter(([, entry]) => allowed(entry))),
    pendingArchives: state.pendingArchives?.filter(row => row.kind !== 'dynamic' || allowed(row.payload)),
  } };
}

// 路由需要知道“谁在接哪句话”，不需要演员的私心或没交付的底稿。
export function deliveredLines(turn, statements, readers = null, onOmittedBroadcast = null) {
  const rows = statements.map(publicStatement);
  return rows.flatMap(({ actorId, spoken, counterOffer, answerQuote }, i) => {
    if (readers && !readers.has(actorId)) return [];
    // 按这一句的收件记录核对，不能拼接同楼不同场段的听者，也不把报价摘要当广播。
    if (readers?.size > 1) {
      const { delivery, tradeSpeechWithheld } = statements[i];
      if (tradeSpeechWithheld || !spoken || delivery?.broadcast !== true || delivery.player !== true
        || delivery.text !== spoken || !Array.isArray(delivery.listeners)) return [];
      const received = new Set(delivery.listeners.map(listener => listener.actorId));
      for (const id of readers) if (id !== actorId && !received.has(id)) return [];
      if (!turn.narrativeText.includes(spoken)) onOmittedBroadcast?.();
    }
    const candidates = readers?.size > 1 ? [spoken, answerQuote] : [counterOffer, spoken, answerQuote];
    const line = candidates.find(text => text?.trim() && turn.narrativeText.includes(text)
      && !rows.some((other, j) => i !== j && (other.spoken?.includes(text) || other.counterOffer?.includes(text))));
    // 主持只需短摘；合稿历史保留已签收的完整原话，尤其是句尾的条件和反转。
    return line ? [{ actorId, line: readers ? line : Array.from(line).slice(0, 120).join('') }] : [];
  });
}

// 玩家档案仍然完整。只在为本场演员合稿时，按收件记录重建可共读的阶梯、摘录和回查范围。
export function sceneHistory(store, branchId, turns, actors, state, restrictEmpty = false) {
  const readers = new Set(actors.map(a => a.actorId));
  // 即使玩家整句说出口，也不代表主笔写的内心独白和场记摘录是所有人听到的。
  const disputed = t => t.trace?.ledgerReceipt?.unexecuted || t.trace?.ledgerReceipt?.pendingOffers?.length
    || t.trace?.ledgerReceipt?.rejected?.length;
  const cache = new Map();
  function project(t) {
    if (!readers.size && !restrictEmpty && !disputed(t)) return t;
    const rows = store.trustedStatements(t);
    const audiences = [...readers].map(id => new Set(rows.filter(row => row.actorId === id)
      .flatMap(row => (row.perceptions ?? []).map(p => p.excerpt))));
    const heard = [...(audiences[0] ?? [])].filter(text => text && audiences.every(set => set.has(text)));
    const held = Boolean(disputed(t));
    // 全员签收过的广播若未写入最终正文，保留否定凭据，不把原话送回合稿。
    let omittedBroadcast = false;
    const lines = readers.size === 1 || (readers.size > 1 && !held)
      ? deliveredLines(t, rows, readers, () => { omittedBroadcast = true; }) : [];
    // 可听见一句话不代表看到了说话人的动作。只恢复各自已签收的同一现场痕迹。
    const witnessed = new Map();
    if (readers.size > 1 && !held) for (const row of rows) {
      const text = row.confirmedResult?.witnessed;
      if (!text || !readers.has(row.actorId) || !t.narrativeText.includes(text)) continue;
      if (!witnessed.has(text)) witnessed.set(text, new Set());
      witnessed.get(text).add(row.actorId);
    }
    const seen = [...witnessed].filter(([, ids]) => ids.size === readers.size).map(([text]) => text);
    // 在已有对话上补回本人的动作，不用一个孤立姿态新造历史对或给旁听者目击权。
    if (readers.size === 1 && !held && (lines.length || heard.length)) for (const row of rows) {
      if (!readers.has(row.actorId) || row.actionHeld || row.tradeSpeechWithheld || row.perceptionOnly
        || row.privateReply || row.confirmedResult?.unexecuted) continue;
      const { action, publicDetail } = publicStatement(row);
      for (const text of [action, publicDetail]) {
        if (text?.trim() && t.narrativeText.includes(text) && !seen.includes(text)) seen.push(text);
      }
    }
    const delivered = [...lines.map(a => a.line), ...seen];
    cache.set(t.turnNumber, [...heard, ...delivered]);
    return { turnNumber: t.turnNumber, emptyProjection: !held && !omittedBroadcast && !heard.length && !delivered.length,
      inputText: JSON.stringify({ turn: t.turnNumber, heard }),
      narrativeText: JSON.stringify({ ...(lines.length && { lines }), ...(seen.length && { seen }), ...(held && { unexecuted: true }), ...(omittedBroadcast && { omittedBroadcast: true }) }),
      // 防复读只看已交付文字，排除反复出现的字段名、人物 ID 和空对象。
      repetitionText: delivered.join('\n') };
  }
  const projected = turns.map(project);
  const shared = (number, excerpt) => {
    if (!cache.has(number)) {
      const t = turns.find(t => t.turnNumber === number) ?? store.readTurnByNumber({ branchId, turnNumber: number });
      if (!t || t.hiddenFromContext) return false;
      if (!readers.size && !restrictEmpty && !disputed(t)) return true;
      project(t);
    }
    return !!excerpt && cache.get(number).some(line => line.includes(excerpt));
  };
  return { shared, projected, trimmed: projected.some((t, i) => t !== turns[i]),
    party: id => (!readers.size && !restrictEmpty) || (readers.size === 1 && readers.has(id)),
    visible: entry => !readers.size && restrictEmpty ? entry.initialVisibility?.scope === 'public'
      : actors.every(({ actorId }) => canViewerReadEntry(entry, state, { role: 'actor', actorId })) };
}
