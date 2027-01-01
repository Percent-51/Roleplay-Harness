import { projectPerformance } from './delivery.mjs';
import { responseScope } from './experience.mjs';
import { requireLwn } from './work.mjs';

// One counter for both the main loop and its nested reads and return decisions.
export function turnBackend(backend) {
  let remaining = 4;
  let reserved = false;
  let spent = false;
  return {
    get remaining() { return remaining; },
    call(packet) {
      requireLwn(remaining > 0, 'LWN_BUDGET');
      remaining--;
      return backend.call(packet);
    },
    reserveArrival(viewer) {
      requireLwn(remaining === 0 && !reserved && !spent, 'LWN_BUDGET');
      reserved = true;
      return { call(packet) {
        const scene = viewer === 'public';
        requireLwn(reserved && !spent && !packet.callContext && (scene
          ? packet.role === 'scene' && !packet.tools.length
          : packet.role === 'actor' && packet.actorId === viewer
            && packet.tools.every(t => ['speak', 'aside', 'silence', 'step_out'].includes(t.name))), 'LWN_BUDGET');
        spent = true;
        return backend.call(packet);
      } };
    },
    // This port cannot spend a regular slot or issue another performance.
    reservePairRead(actorId) {
      requireLwn(remaining === 1 && !reserved, 'LWN_BUDGET');
      reserved = true;
      return { call(packet) {
        requireLwn(reserved && remaining === 0 && packet.role === 'actor' && packet.actorId === actorId
          && packet.callContext?.phase === 'delivery-read' && packet.tools.length === 0, 'LWN_BUDGET');
        reserved = false;
        spent = true;
        return backend.call(packet);
      } };
    },
  };
}

export function sharing({ actorId, sources, audience, guest }, remaining, reserveNext, soloExit) {
  if (!guest && !soloExit && !audience.some(id => id !== actorId)) return;
  if (!responseScope(sources, actorId, audience).public) return;
  return remaining > 1 + Number(reserveNext) ? 'read' : 'unshared';
}

// Only the current speaker's own private inserts may be absent from a listener's view.
export function mixedReply(sources, start, actorId) {
  let heard = false;
  for (const [i, row] of sources.entries()) {
    const own = i >= start && row.origin === 'story' && row.author === actorId && row.kind === 'performance';
    if (!row.public && !(own && row.receivers.length === 1 && row.receivers[0] === actorId)) return false;
    if (own && row.public) heard = true;
  }
  return heard;
}

export function shareTools(tools, exit, prosePolicy, pairedProse, flow) {
  const aside = { type: 'string', minLength: 1, description: '可选，紧接在公开表演之前、只给玩家的私话原文，不重复公开部分。' };
  if (exit) exit.parameters.properties.aside = aside;
  if (flow) {
    tools.push({ name: 'speak', description: '本人整段公开，仍在场。正文加空参，或空正文只填一次 performance。',
      parameters: { type: 'object', required: [], additionalProperties: false,
        properties: { performance: { type: 'string', minLength: 1 } } } });
    return;
  }
  if (pairedProse || prosePolicy === 'read') return;
  tools.push({ name: 'speak', description: prosePolicy === 'unshared'
    ? '当众表演时正文留空，只在 performance 写一次。' : '当众表演。写正文传空参，或正文留空用 performance。',
    parameters: { type: 'object', required: [], additionalProperties: false, properties: {
      performance: { type: 'string', minLength: 1 }, aside,
    } } });
}

export function shareInstruction(policy, guest, { playerFocus, actorProse, pairedProse, entryProtocol, jointDialogue }) {
  if (jointDialogue && !guest && policy === 'read') return '直接写本人的自然言行，写清谁能听见、最后是否在场。'
    + '别人的说法不替你作决定。也可同次原生调用 speak 确认整段公开，aside 私答，step_out 实际离开。';
  if (entryProtocol === 'flow1' && !guest) return '整段公开可用 speak，整段私答用 aside，实际离开可用 step_out。'
    + (policy === 'read' ? '也可直接写言行，写清谁能听见、最后是否在场。' : '未经确认的直接正文只留给自己和玩家。');
  if (actorProse) {
    const writing = policy === 'read' ? '直接写本人的自然言行，写清谁能听见、看见，最后是否还在场。'
      : pairedProse ? '直接正文只给玩家，不要写成旁人也听到了。'
      : '当众表演用 speak，正文留空，只在 performance 写一次。直接正文只给玩家。';
    return writing + (guest ? '' : '实际离开可用 step_out。') + '整段私答用 aside。';
  }
  if (playerFocus) {
    return '整段公开可写正文并调用 speak({})，或只在 speak 的 performance 里写一次。'
      + (guest ? '' : '实际离开用 step_out。') + '整段私答用 aside。'
      + (policy === 'read' ? '私话和公开动作交织时，也可直接写自然正文，写清谁能听见、看见。'
        : '直接正文只给玩家，不要写成旁人也听到了。');
  }
  const direct = policy === 'read' ? '可以直接写自然正文，写清私下与公开的区别。' : '直接正文只给玩家，不要写成旁人也听到了。';
  return direct + '当众说话或行动可写正文并用 speak({})，整段私下用 aside。'
    + (guest ? '' : '实际离开用 step_out，不替玩家决定跟随。') + '只演自己，不写旁人的反应。';
}

export function explicitPerformance(movement, text, args, exit = false) {
  const parts = [];
  if (Object.hasOwn(args, 'aside')) {
    const aside = args.aside;
    requireLwn(typeof aside === 'string' && aside.trim() && aside.isWellFormed()
      && ![text, args.performance, args.afterExit].some(s => s?.trim() === aside.trim()), 'LWN_DELIVERY');
    parts.push({ public: false, text: aside });
  }
  parts.push({ public: true, text });
  return projectPerformance({ parts, left: exit, exit: args }, movement);
}
