import { assertCurrent, singleWrite } from './commit.mjs';
import { currentLife } from './current-life.mjs';
import { playTurn, watchPlayCalls } from './play-turn.mjs';
import { composeTheatre } from './theatre.mjs';
import { explicitPerformance, mixedReply, shareInstruction, shareTools, sharing, turnBackend } from './audience.mjs';
import { addressAfterWhisper, addressInstruction, contactInstruction, continuousAddress, continuousPair, createContact, performanceGap } from './contact.mjs';
import { createContinuity, fitCorrections, fitsContent } from './continuity.mjs';
import { checkProse, checkWindow, confirmCrossing, deliverPerformance, deliveryInstruction, deliveryTool,
  projectPerformance, readPrivateContact } from './delivery.mjs';
import { compactEntryInstruction, compactEntryTool, dialogueInstruction, entryInstruction, entryTool, focusInstruction, formatInstruction,
  groupedEntryInstruction, indexPlayerEntry, nativeInstruction, needsActionFormat, placeInstruction, readEntry } from './entry.mjs';
import { firstMeeting, indexStimuli, indicatedChoice, localStimuli, meetingChoices, personalChoices,
  resolveMeeting, resumeMeeting, verifyMeetingChoices } from './encounter.mjs';
import { makeRoom } from './memory.mjs';
import { opportunity } from './opportunity.mjs';
import { offstageHint, playOffstage } from './offstage.mjs';
import { correctSite, flowInstruction, flowTool, playInstruction } from './flow.mjs';
import { correctArrival, playerActsInstruction, playerActsTool } from './player-acts.mjs';
import { actorFormatInstruction, dialogueDraft, needsActorFormat, needsPlayerFormat, optionalPerformance,
  readPerformance, speakDraft } from './performance.mjs';
import { deliveredPrivately, departureView, outsideExperience, outsideInstruction } from './outside.mjs';
import { applyStepOut, offerReturn, pairedPerformance, pairInstruction, stepOutTool } from './movement.mjs';
import { bindInput, checkSource, extract, historyFor, kinds, projectSources, responseScope } from './experience.mjs';
import { formatCorrection, meetInstruction, sceneInstruction, withoutHandoffEcho } from './scene-reply.mjs';
import { contactResultMode, lwnMode, personalContextMode, requireLwn } from './work.mjs';

const instructions = {
  player: '从玩家视角直接写当下的感受和动作，不替其他人决定。需要现场或陌生人接戏时，只交出明确说出口或做出的原文，不传心声。',
  scene: '从公开现场续写，不重写前段。遇到已有人物自己的决定，将现场交给本人，不替他表态。素未谋面的人可以即兴应答，自称不等于身份；无人也可。',
  actor: '只以本人决定和表演，直接续完可交付的言行。可以拒绝、说谎或沉默。private 为私下送达，其余为现场公开。不要输出私密思考。',
};

function tool(name, description, properties, required = Object.keys(properties)) {
  return { name, description, parameters: { type: 'object', properties,
    required, additionalProperties: false } };
}

function performanceInstruction(role, entry, extra, direct, yielded, scene, mode, openDialogue) {
  if (entry && mode.playerActs) return playerActsInstruction;
  if (entry && mode.entryProtocol === 'flow1') return (mode.play ? playInstruction : flowInstruction) + (mode.guestContact
    ? 'recent 只指上次接触的客人，不保证仍在场。此刻确实能当面私送才用其 ref 填 to，所选各段只给他一人，不与公开话、移动或尝试混用。' : '');
  if (entry && mode.compactEntry) return (mode.quotedDialogue ? dialogueInstruction
    : compactEntryInstruction + (mode.playerFocus ? focusInstruction : ''))
    + (mode.nativeFormat ? nativeInstruction : '')
    + (mode.perspective ? 'previousPlayerAddress 只提示上轮玩家公开对着谁，不表示谁回答或这次仍对着他。' : '');
  const voice = '顺着原作的视角和笔法，贴合人物原设与刚发生的动作，围绕眼前互动自由续写。writingGuide 是笔法，示例不是亲历。sceneOpening 只交代开局布置，不代表台词已说或玩家已回应。不复述标签，不替玩家作决定，不强行收尾。尝试不等于成功。';
  if (entry) return voice + (mode.contactReturn ? groupedEntryInstruction : entryInstruction);
  if (role === 'player') return voice + '只续写玩家当下的感受和动作，不替旁人决定。';
  if (openDialogue) return '先判断这句话该由谁接。若要让 cast 里的人回应，直接 handoff 给本人，不替他开口或行动。环境和陌生人可以直接写，按需用 meet 登记新人。' + voice;
  if (scene) return voice + scene;
  if (role === 'scene') return voice + '只续写公开现场，不预演在场固定人物本人的动作或表态。陌生人可以即兴应答，自称不等于身份。'
    + (yielded ? '由现场接完。' : '需要本人接戏可空正文直接 handoff，不必先铺垫。');
  const actor = mode.publicAddress ? '按自己所知演本人，不替同伴开口。可主动行动、误会、拒绝或沉默。private 仅本人收到，不泄露私语和内心。'
    : '只演本人，按自己所知写成自然段。可主动行动、误会、拒绝或沉默，不作全知解释。private 仅本人收到，不泄露私语和内心。';
  return voice + actor
    + (mode.play ? '从 current 中你亲历的这一刻接下去。可以说谎或猜错，不替别人答应、离开或交出东西。' : '')
    + (direct ? '若该由现场而非自己接戏，空正文调用 yield_to_scene。' : '')
    + (extra ? '你只是在旁听，通常用 silence 保持沉默，确有必要才介入。' : '');
}

function directRecipient(work, present, audience, selected, actionResponse = false) {
  const [id] = present;
  if (present.length === 1 && work.nameOf(id) && audience.length === 1 && audience[0] === id
    && selected.some(s => s.kind === 'speech' || (actionResponse && s.kind === 'action'
      && !Object.hasOwn(s, 'destinationId')))
    && selected.every(s => s.public && s.kind !== 'attempt' && s.receivers.includes(id))) return id;
}

function splitAddress(sources, locationId) {
  const groups = [];
  for (const { kind, locationId: place, address } of sources) {
    if (kind !== 'speech' || place !== locationId || Array.isArray(address)) return;
    if (address && address !== groups.at(-1)) groups.push(address);
  }
  if (groups.length === 2) return groups;
}

function landingViewer({ actorId, tail }, audience, known) {
  if (known) {
    const last = tail.at(-1);
    if (!last.public) return last.receivers[0];
    if (last.address) return Array.isArray(last.address) ? 'public' : last.address;
    const target = continuousAddress(tail, last.locationId, audience, true);
    if (target) return target;
    const others = last.receivers.filter(id => id !== actorId && audience.includes(id));
    if (others.length) return others.length === 1 && (last.kind === 'speech' || last.kind === 'action') ? others[0] : 'public';
  }
  return tail.some(s => !s.public || s.kind === 'speech') ? actorId : 'public';
}

function toolsFor(role, binding, direct, yielded, mode, choices, contact) {
  if (role === 'player' && binding.unmarked && !binding.closed) {
    if (mode.compactEntry) {
      const tools = [mode.entryProtocol === 'flow1' ? flowTool(compactEntryTool())
        : compactEntryTool(mode.journey, contact?.hiddenPrevious, contact?.places, mode.exchange,
          mode.actionResponse, mode.authoredPlaces, mode.sharedRoute, mode.personalRecognition, mode.placeChoice)];
      if (mode.playerActs) playerActsTool(tools[0]);
      if (mode.playerFocus) tools.push(tool('observe', '只看一人在做什么，不传话或动作，不与其他调用合用。', {
        ref: { type: 'string', description: '本次 contacts 中一位 here 人物的 ref。' },
      }));
      if (mode.privateContact) tools.push(tool('offer_return', '只在原处静等一位已离开的人，由其自行决定是否回来。不传话，不与其他调用合用。', {
        ref: { type: 'string', description: '本次 contacts 中一位 departed 人物的 ref。' },
      }));
      return tools;
    }
    if (mode.batch) return [entryTool(mode.contact, mode.publicAddress, mode.pairedAddress, mode.contactReturn)];
    return [tool('reveal', '交出一段明确可感知的连续玩家原文，供现场继续。', {
      excerpt: { type: 'string' }, kind: { type: 'string', enum: [...kinds] },
    })];
  }
  if (role === 'scene' && !binding.closed) {
    const stimulus = mode.guestReceipt ? {
      description: '只填本人确实感知的 current 原段 ref，连续多段按原序列为数组。新人未感知可省略，不补发。',
      anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' }, minItems: 1, uniqueItems: true }],
    } : mode.composition ? { type: 'string',
      description: '照录本人实际感知的一整段；相邻的动作和话语都感知到了，可连在一起原样引用。多段未指定则不补发。' } : { type: 'string' };
    const tools = mode.contact ? [] : [tool('meet', mode.sceneReply ? meetInstruction : '引用新人本人的连续公开表演原文。多段输入时，仅在确认新人感知时用 stimulus 引用对应整段原话。', {
      excerpt: { type: 'string' }, stimulus,
    }, ['excerpt'])];
    if (mode.localMeetings) tools.push(tool('meet', '只登记一位此刻实际出场的陌生人，不登记在场固定人物。正文与摘录、空正文与完整表演二选一。', {
      excerpt: { type: 'string', description: '正文已写时，照录其中新人本人的连续公开表演。' },
      performance: { type: 'string', description: '仅正文为空时，写出新人的完整公开表演。' }, stimulus,
    }, []));
    if (binding.experiment && (!mode.sceneReply || choices.length)) tools.push(tool('reunite', mode.guestReceipt
      ? '仅确认旧人本次在场且感知到玩家时，从 encounters 选身份 ref，另用 stimulus 指明本次所见所闻。重名不确定时不要合并。'
        + (mode.personalRecognition ? 'indicatedBy 只指向玩家此刻的原段，不证明对方在场。若确认重逢，stimulus 必须包含这一段。' : '')
      : '旧相遇不代表到场。仅确认本人在此且听见时，从 encounters 选本次 ref，并引用本人实际感知的完整公开输入。重名不确定时不要合并。', {
      ref: { type: 'string' }, stimulus,
    }));
    const relay = mode.performance && binding.audience.length > 1;
    if (binding.audience.length && !yielded) tools.push(tool('handoff', relay
      ? '交给在场本人接戏。若另一人也需接话，可用 secondActorId 指定第二人依次接演。'
      : '保留已写正文，交给能感知现场的人直接接完。', {
      actorId: binding.experiment ? { type: 'string' } : { type: 'string', enum: [...binding.audience] },
      ...(relay && { secondActorId: { type: 'string' } }),
    }, ['actorId']));
    return tools;
  }
  if (role === 'actor') {
    const tools = [tool('silence', '明确保持沉默，不输出正文。', {})];
    if (direct) tools.push(tool('yield_to_scene', '空正文交回公开现场，不附加解释。', {}));
    return tools;
  }
  return [];
}

// Lists of related actions are one proposal. A source reference can be a
// closed record of its own; it cannot introduce arbitrary fields or values.
function validToolRow({ properties, required }, row) {
  return row && typeof row === 'object' && !Array.isArray(row)
    && required.every(key => Object.hasOwn(row, key))
    && Object.keys(row).every(key => {
      if (!Object.hasOwn(properties, key)) return false;
      const field = properties[key];
      return field.type === 'object' ? validToolRow(field, row[key]) : typeof row[key] === 'string';
    });
}

function readCall(call, tools) {
  const { name, arguments: args } = call ?? {};
  const spec = tools.find(t => t.name === name);
  requireLwn(spec && args && typeof args === 'object' && !Array.isArray(args)
    && Object.keys(args).every(k => {
      if (!Object.hasOwn(spec.parameters.properties, k)) return false;
      const field = spec.parameters.properties[k];
      if (field.type === 'array' && field.items?.type === 'string') {
        return Array.isArray(args[k]) && args[k].every(id => typeof id === 'string');
      }
      if (field.type === 'array' && field.items?.type === 'object') {
        return Array.isArray(args[k]) && args[k].length > 0 && args[k].every(row => validToolRow(field.items, row));
      }
      return typeof args[k] === 'string' || (k === 'stimulus' && field.anyOf && Array.isArray(args[k]));
    })
    && spec.parameters.required.every(k => Object.hasOwn(args, k)), 'LWN_TOOL');
  return { name, args };
}

function response(result, tools, composition) {
  const { text, toolCalls = [], finishReason } = result ?? {};
  requireLwn(typeof text === 'string' && Array.isArray(toolCalls) && !result.tool_calls
    && finishReason === (toolCalls.length ? 'tool_calls' : 'stop'), 'LWN_INCOMPLETE');
  if (!toolCalls.length) {
    requireLwn(text.trim(), 'LWN_EMPTY');
    return { text };
  }
  if (toolCalls.length === 1) return { text, ...readCall(toolCalls[0], tools) };
  requireLwn(composition && toolCalls.length === 2, 'LWN_TOOL');
  const calls = toolCalls.map(call => readCall(call, tools));
  const registration = calls.find(call => call.name === 'meet');
  const handoff = calls.find(call => call.name === 'handoff');
  requireLwn(registration && handoff, 'LWN_TOOL');
  return { text, ...handoff, registration: registration.args };
}

function returnChoices(store, work, branch, audience, sources, witness, contactReturn) {
  const { state, branchId } = branch;
  if (!state.lwnAway?.length || audience.length !== state.present.length
    || !state.present.every(id => audience.includes(id)) || !sources.length || sources.some(s => !s.public)) return [];
  const candidates = [];
  for (const id of state.lwnAway) {
    const ref = state.actors[id]?.lwnDeparture;
    if (!ref || !work.nameOf(id) || ref.locationId !== state.locationId || ref.localPoint !== (state.localPoint ?? null)) continue;
    const turn = store.readTurnByNumber({ branchId, turnNumber: ref.turnNumber });
    if (!turn || turn.hiddenFromContext) continue;
    checkSource(turn, work);
    const row = turn.trace.lwn.sources[ref.sourceIndex];
    if (row?.transition === 'leave' && row.author === id && row.public && row.receivers.includes(id)
      && (!witness || row.receivers.includes(witness))) {
      if (contactReturn) {
        const witnesses = witness ? [witness] : audience;
        if (!witnesses.every(other => row.receivers.includes(other))) continue;
        const verify = () => departureView({ work, store, branch, actorId: id }, witnesses);
        return [{ id, verify }];
      }
      candidates.push({ id, name: work.nameOf(id) });
    }
  }
  return candidates;
}

function fitHistory(context, history, remaining, seats) {
  const size = JSON.stringify(context).length;
  requireLwn(size <= remaining, 'LWN_BUDGET');
  let available = Math.floor(remaining / seats) - size;
  for (let i = history.length - 1; i >= 0; i--) {
    available -= JSON.stringify(history[i]).length + (context.history.length ? 1 : 0);
    if (available < 0) break;
    context.history.unshift(history[i]);
  }
  return JSON.stringify(context);
}

function supplementRecognition(packet, content, encounters, budget) {
  const base = JSON.parse(content);
  const correction = { ...packet, system: packet.system + formatInstruction };
  let accepted;
  function fit(history) {
    const candidate = JSON.stringify({ ...base, history, encounters });
    if (!fitsContent(packet, candidate, budget) || !fitsContent(correction, candidate, budget)) return false;
    accepted = candidate;
    return true;
  }
  if (!fit(base.history)) makeRoom(base.history, undefined, fit);
  return accepted;
}

function supplementActor(packet, content, material, { mentioned, nearby }, evidenceTurn, budget) {
  if (!material.length && !mentioned.length && !nearby.length) return content;
  const base = JSON.parse(content);
  const relationHint = 'relations 是你对别人的看法，未必属实，不必复述。';
  let history = base.history;
  function fit(recalled, edges, rows = history) {
    const candidate = JSON.stringify({ ...base, history: rows, ...(recalled.length && { recalledMaterial: recalled }),
      ...(edges.length && { relationHint, relations: edges }) });
    if (!fitsContent(packet, candidate, budget)) return false;
    content = candidate;
    history = rows;
    return true;
  }
  if (fit(material, [...mentioned, ...nearby])) return content;
  const kept = [];
  for (const excerpt of material) {
    if (fit([...kept, excerpt], [])) kept.push(excerpt);
  }
  let accepted = [];
  // Only a complete set of explicit mentions can displace old ordinary turns.
  if (mentioned.length) {
    if (((nearby.length || kept.length !== material.length) && fit(kept, mentioned))
      || makeRoom(base.history, evidenceTurn, rows => fit(kept, mentioned, rows))) accepted = mentioned;
  }
  // A large roster must not cost one full history encoding per person.
  for (const group of accepted.length ? [nearby] : [mentioned, nearby]) {
    const shortest = group.map(edge => ({ edge, size: JSON.stringify(edge).length })).sort((a, b) => a.size - b.size);
    let low = 0, high = group.length;
    let best = accepted;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const selected = new Set(shortest.slice(0, mid).map(row => row.edge));
      const edges = accepted.concat(group.filter(edge => selected.has(edge)));
      if (fit(kept, edges)) {
        best = edges;
        low = mid;
      } else high = mid - 1;
    }
    accepted = best;
  }
  return content;
}

async function compose(ports, branch, request) {
  const { work, store, backend, continuity, mode } = ports;
  const flow = mode.entryProtocol === 'flow1';
  const siteCorrection = mode.playerActs ? correctArrival : flow ? correctSite : placeInstruction;
  const active = mode.privateContact && store.getActiveBranchId();
  if (mode.actorProse) request.verifyContact = verifyContact;
  continuity?.begin(branch);
  const { inputText, binding, signal } = request;
  const contact = request.contact;
  const { target } = binding;
  let { meeting } = request;
  let audience = binding.audience;
  let sources = [...binding.sources];
  let viewer = target ?? (sources.some(s => s.public) ? 'public' : 'player');
  let text = '';
  let remaining = 96000;
  let status = 'completed';
  let encounter;
  let appearance;
  let extra;
  const { performance, sceneReply } = mode;
  let direct, addressedTo, yielded = false;
  let relay, crossing, privateRecipient, indication;
  function verifyContact() {
    requireLwn(store.getActiveBranchId() === active, 'LWN_CHANGED');
  }
  function verifySources() {
    ports.verify();
    if (mode.proseBoundary && request.meetingChoices && !indication) verifyMeetingChoices(request.meetingChoices);
  }
  function verifyDelivery() {
    signal.throwIfAborted();
    verifySources();
    assertCurrent(store, branch);
  }
  for (let step = 0; step < 4; step++) {
    signal.throwIfAborted();
    assertCurrent(store, branch);
    const role = viewer === 'public' ? 'scene' : viewer === 'player' ? 'player' : 'actor';
    const local = mode.localMeetings && role === 'scene' ? localStimuli(sources, contact.nextState.locationId)
      : contact ? sources.filter(s => s.locationId === contact.nextState.locationId) : sources;
    const current = extra?.current ?? projectSources(role === 'scene' ? local : sources, viewer, inputText, text, work);
    const stimulusRefs = mode.guestReceipt && role === 'scene' ? indexStimuli(local, current) : undefined;
    const unprompted = viewer === request.observedActorId;
    if (role === 'actor') requireLwn(current.length || unprompted, 'LWN_TARGET');
    const guest = meeting?.id === viewer;
    const materials = work.project(guest ? 'public' : viewer);
    if (guest) {
      delete materials.opening;
      materials.firstMeeting = meeting.perceptions;
    }
    const entry = role === 'player' && mode.batch && binding.unmarked && !binding.closed
      ? indexPlayerEntry(inputText, mode.quotedDialogue, mode.playerActs) : null;
    const site = contact && work.authoredSite?.(contact.nextState.locationId);
    const context = {
      ...materials,
      ...(role === 'actor' && { self: { id: viewer, name: work.nameOf(viewer) } }),
      ...(!continuity && role === 'scene' && { cast: audience.map(id => ({ id, name: work.nameOf(id) })) }),
      history: [],
      ...(contact && relay && viewer !== relay.secondActorId && {
        relayHint: '另一人会自己接话。演好你这一段，给对方留些余地，不代演或预定对方的反应。',
      }),
      ...(contact && { place: site?.name ?? contact.nextState.lwnPlace ?? '开场地点' }),
      ...(site?.description && { placeDescription: site.description }),
      ...(contact && entry && { contacts: contact.contacts }),
      ...(entry?.playerActs && contact?.places && { arrivalOptions: contact.places }),
      ...(continuity && role === 'scene' && { cast: audience.map(id => ({ id, name: work.nameOf(id) })) }),
      ...(entry ? { segments: entry.segments } : role === 'player' ? { inputText } : { current }),
      ...(entry && contact?.previousPrivateTo && { previousPrivateTo: contact.previousPrivateTo }),
      ...(entry && !entry.playerActs && contact?.places && { places: contact.places }),
    };
    let choices = [];
    if (role === 'scene' && binding.experiment && !binding.closed) {
      if (mode.localMeetings) {
        if (indication) request.meetingChoices = indicatedChoice(request.recognition, indication, inputText, stimulusRefs);
        else if (mode.publicAddress && yielded && current.length) {
          request.meetingChoices ??= meetingChoices(store, work, branch, audience, current,
            { locationId: contact.nextState.locationId });
        }
        choices = request.meetingChoices ?? [];
      } else if (!contact) choices = meetingChoices(store, work, branch, audience, current);
    }
    if (choices.length) context.encounters = indication ? choices : choices.map(({ ref, excerpt }) => ({ ref, excerpt }));
    const personal = role === 'actor' && !guest && work.relationsFor;
    let recalled;
    if (role === 'actor' && !guest && work.retrieve) {
      const hits = personal ? work.retrieve(viewer, current) : extra?.hits ?? work.retrieve(viewer, current);
      recalled = hits.map(hit => hit.excerpt).filter(s => !context.material.some(row => row.includes(s)));
      if (!personal && recalled.length) context.recalledMaterial = recalled;
    }
    const eligible = contact ? audience.filter(id => local.some(s => s.origin === 'input' && s.public && s.receivers.includes(id))) : audience;
    const landing = crossing?.arrived;
    const tools = landing && role === 'scene' ? []
      : toolsFor(role, contact ? { ...binding, audience: eligible } : binding, direct, yielded, mode, choices, contact);
    // The last draft's private lines remain private. Only received material
    // can restrict a different draft by the same person on this turn.
    const replyScope = mode.play && role === 'actor'
      ? responseScope(sources.filter(s => s.author !== viewer), viewer, audience) : undefined;
    const movement = { work, store, branch, inputText, text, sources, actorId: viewer, audience, signal, contact, guest, replyScope };
    const delivery = crossing && !landing ? 'crossing' : relay?.delivery && viewer !== relay.secondActorId ? relay.delivery : undefined;
    const seats = mode.play ? undefined : mode.proseBoundary ? backend.remaining : 4 - step;
    const exit = !delivery && mode.composition && role === 'actor' && !guest && stepOutTool(movement);
    if (mode.proseBoundary && role === 'actor' && !delivery) {
      movement.sharing = mode.play ? (replyScope.public ? 'read' : undefined)
        : sharing(movement, seats, !!relay && viewer !== relay.secondActorId, mode.playerFocus && !!exit);
    }
    const deciding = flow && delivery === 'crossing';
    if (deciding) {
      const action = sources[contact.crossing.sourceIndex];
      requireLwn(!guest && work.nameOf(viewer) && contact.crossing.actorId === viewer
        && action?.withActor === viewer && action.kind === 'attempt' && action.public && action.receivers.includes(viewer)
        && action.locationId === contact.nextState.locationId && contact.nextState.present.includes(viewer)
        && responseScope(sources, viewer, audience).public, 'LWN_MOVEMENT');
      tools.push(deliveryTool('crossing'));
    }
    if (delivery === 'inline') tools.push(deliveryTool('inline'));
    if (exit) tools.push(exit);
    let pairRead = relay?.secondActorId === viewer && movement.sharing === 'unshared' && relay.pairRead;
    if (landing && crossing.arrivalRead && movement.sharing === 'unshared' && viewer !== crossing.actorId
      && work.nameOf(viewer) && eligible.includes(viewer)) pairRead = backend.reservePairRead(viewer);
    if (flow && !mode.play && !pairRead && seats === 1 && role === 'actor'
      && ((movement.sharing && (landing || relay?.secondActorId === viewer)) || delivery === 'crossing')) {
      pairRead = backend.reservePairRead(viewer);
    }
    if (movement.sharing && !mode.play) shareTools(tools, exit, mode.actorProse && movement.sharing, mode.pairedProse, flow && !guest);
    if (mode.actorAside && (exit || movement.sharing)) tools.push(tool('aside', '整段只说给玩家，不与其他工具合用。', {
      performance: { type: 'string', minLength: 1, description: '正文留空时在此写本人的私下回应，已有正文则省略。' },
    }, []));
    // A return may follow a response, but must not take the listener's place.
    const heardSpeech = audience.length > 0 && sources.some(s => s.origin === 'input' && s.public && s.kind === 'speech');
    const afterReply = exit && heardSpeech && !relay && !extra && !encounter;
    const sceneGap = role === 'scene' && (!heardSpeech || yielded) && !sources.some(s => s.kind === 'attempt');
    const returnWindow = !contact || (mode.contactReturn && !sources.some(s => s.kind === 'attempt' || s.destinationId));
    const candidates = !crossing && returnWindow && mode.composition && !meeting && !binding.closed && (mode.play || seats > 1) && (sceneGap || afterReply)
      ? returnChoices(store, work, branch, audience, sources, afterReply ? viewer : undefined, mode.contactReturn) : [];
    if (mode.contactReturn && candidates.length) {
      const description = '仅在自然空隙留一次返场机会，是否回来由对方决定。不点名、不传话、不代演，不和其他工具合用。';
      tools.push(tool('offer_return', afterReply ? '先写完自己的回应。' + description : description, afterReply ? {
        performance: { type: 'string', description: mode.movementPair ? pairInstruction : '正文为空时在此写本人的公开回应，已有正文则省略。' },
      } : {}, []));
    } else if (candidates.length) {
      context.returnCandidates = candidates;
      const description = '仅在自然空隙从 returnCandidates 选一人，由对方自行决定是否回来。不传话，不代演，不和其他工具合用。';
      tools.push(tool('offer_return', afterReply ? '先写完自己的回应，再留一次机会。' + description : description, {
        actorId: { type: 'string' },
        ...(afterReply && { performance: { type: 'string', description: '正文为空时在此写本人的公开回应，已有正文则省略。' } }),
      }, ['actorId']));
    }
    const groupSpeech = sceneReply && role === 'scene' && audience.length > 1
      && current.some(row => row.author === 'player' && row.kind === 'speech');
    const openDialogue = mode.quotedDialogue && groupSpeech && !yielded && !indication
      && local.some(row => row.kind === 'speech' && !row.address) && tools.some(t => t.name === 'handoff');
    const scene = sceneReply && role === 'scene' && (landing ? '只写新处当下可见的环境，不代演在场人物。' : mode.pairedAddress
      ? (tools.some(t => t.name === 'handoff') ? 'cast 中人物的新言行交给本人，可不写铺垫直接 handoff。' : '不代演 cast 中人物的新言行。')
        + '现场写环境，也可即兴演陌生人，按需用 meet 登记新人。'
      : mode.publicAddress
      ? '续写当地公开现场，可即兴演陌生人。可用 meet 登记新人，不必登记每个路人。cast 中的人由本人决定新言行。'
        + (tools.some(t => t.name === 'handoff') ? '需要他们接戏就用 handoff，不代演。' : '不代演他们。')
      : contact
      ? '只写当地公开现场。可即兴写陌生人，不代演固定人物。'
        + (mode.localMeetings ? '新人的公开表演可用 meet 登记，不必登记每个路人。' : '')
        + (tools.some(t => t.name === 'handoff') ? '需要固定人物接戏用 handoff。' : '')
      : sceneInstruction(groupSpeech, tools.some(t => t.name === 'handoff')));
    const history = extra?.history ?? (continuity ? [] : historyFor(store, work, branch, viewer, current, audience));
    if (binding.experiment && extra?.decision.sourceTurn) {
      const index = history.findIndex(row => row.turnNumber === extra.decision.sourceTurn);
      requireLwn(index >= 0, 'LWN_STALE_SOURCE');
      [context.recalledExperience] = history.splice(index, 1);
    }
    if (guest) {
      const index = history.findIndex(row => row.turnNumber === meeting.turnNumber);
      if (index !== -1) history.splice(index, 1);
    }
    const packet = { role, ...(role === 'actor' && { actorId: viewer }),
      ...(extra && { callContext: { scene: 'lwn', privateOpportunity: true } }),
      system: performance ? performanceInstruction(role, entry, extra, direct, yielded, scene, mode, openDialogue)
        : (extra ? '你只是在旁听，没有人要你作答。通常保持沉默，调用 silence 即可。只有本人确有必要介入时才续写自己的公开言行，不重写前段，不泄露私语和内心。'
        : entry ? entryInstruction : instructions[role]) + '示范仅供风格参考。尝试不是成功，不建立硬结果。',
      tools: structuredClone(tools), signal };
    if (delivery) packet.system += deliveryInstruction(delivery, flow);
    if (flow && !mode.play && role === 'actor') packet.system += 'unshared 是你未确认公开的旧稿，不代表别人听见了、你有意保密或已经离开。';
    if (mode.offstage && role === 'actor' && !guest) packet.system += offstageHint;
    if (guest && request.privateMeeting) packet.system += '只对玩家私下回应，直接写本人的言行。也可原生调用 silence，不公开、不代答。';
    if (mode.actorFormat && role === 'actor' && !extra && !crossing && !unprompted) {
      packet.system += '没说话也可以直接写看得见的动作。完全没有反应才原生调用 silence，不写标签。';
    }
    if (unprompted) packet.system += '没有新的话或动作传来。顺着自己的事继续，可写当下看得见的举动，也可用 silence 保持安静。不必接话，不替旁人做决定。';
    if (mode.journey && role === 'scene') packet.system += 'recalledHistory 是本地当时的观察，不能当作现在的状态。';
    if (entry && mode.journey && !flow) packet.system += (mode.placeChoice
      ? '已有地址用 back 填 places 的 ref。同行用 with 交给本人决定。结合本次动作理解代词，向谁说话和跟谁走可以不同。挪动站位后仍能当面接触就不换场。'
      : mode.sharedRoute
      ? '同行用 with 交给本人决定。同行去已有地址须有 together 并用 back，去新址用 moveTo，即便与旧址同名。不可用新址代替未获准的同行。'
      : '同行用地点短名和 with 交给本人决定；')
      + '只约好不算同行。历史中 attemptedMove 是未成行的尝试。departed 是亲见离开的人；标 leading 时仅当即跟上才用 follow，已追出却跟丢且无地名用 moveTo: true。';
    if (mode.publicAddress && !(entry && mode.compactEntry)) packet.system += 'place 只表示能当面接触的范围，具体站位以亲历为准。';
    if (movement.sharing) packet.system += mode.play
      ? '直接写自己的言行，让人看得出哪些是私话、哪些旁人能听见或看见，结束时你是否还在场。'
      : shareInstruction(pairRead ? 'read' : movement.sharing, guest, mode);
    else if (mode.actorAside && exit) packet.system += '普通回应当地在场者都听得见，接续私事可用 aside 避开旁人，只说给玩家。';
    if (contactResultMode(work.experiment) && role !== 'player') {
      packet.system += 'contactAtEnd 只说明那一段结束时仍在场（here）或已离开（left），不代表此后一直如此；不替别人完成离开或回来。';
    }
    if (entry && !mode.compactEntry) {
      if (contact) packet.system += contactInstruction + (mode.publicAddress ? addressInstruction : '');
      if (mode.pairedAddress) packet.system += '明确对两个人说时，address 可填两个同地人物的 ref。不要按在场人数凑对。';
      if (mode.contactReturn) packet.system += '先后分别对两人说话时，在各自对应的 speech 上单独填 address。';
    }
    if (contact && exit && !movement.sharing) packet.system += mode.listenerTimeline
      ? '普通正文表示仍在场听接下来的话；若本段结束时已离开、听不到后面的话，须同次调用 step_out，可用 performance 写原处可见的过程、afterExit 留本人私历，不替玩家决定跟随。'
      : '本人真正离开时须同次调用 step_out，走到门边仍在场则不用。不替玩家决定同行。离开后的亲历可留在 afterExit。';
    if (mode.composition && role === 'actor' && !guest
      && (contact ? mode.contactReturn && audience.includes(viewer) : branch.state.present.includes(viewer))) {
      if (!contact && exit) packet.system += '这段结束时若你已经离开、听不到后面的话，同次调用 step_out；普通正文表示你仍在场。';
      packet.system += outsideInstruction;
      const previous = extra?.outsideExperience ?? outsideExperience(movement);
      if (previous) {
        // Reserve the optional recall slot so the private note stays last after window fitting.
        Object.assign(context, { recalledHistory: undefined, outsideExperience: previous });
        if (!mode.outsideAgency) ports.outsideReads.set(viewer, previous);
      }
    }
    let content;
    const canCorrectActor = mode.actorFormat && role === 'actor' && !extra && !guest
      && (mode.play || (!relay && !crossing && !request.verifyFormat && backend.remaining >= 3));
    const memory = mode.personalRecall && role === 'actor' && !guest && !crossing && !relay?.pending
      && !extra && !unprompted && work.nameOf(viewer) && audience.includes(viewer) && current.length
      && !sources.some(s => s.destinationId || s.kind === 'attempt')
      ? continuity.memoryFor(viewer, current, !relay && (mode.play || (!request.verifyFormat && seats >= 3))) : undefined;
    if (continuity) {
      const excluded = new Set([guest && meeting.turnNumber, context.recalledExperience?.turnNumber]);
      const supplement = personal && (base => supplementActor(packet, base, recalled,
        work.relationsFor(viewer, current, contact.nextState.present), context.recalledExperience?.turnNumber, ports.budget));
      content = continuity.fit(packet, context, viewer, audience, excluded, contact?.nextState.locationId, supplement,
        entry && contact?.prior, mode.guestWitness && guest ? meeting : undefined, undefined, memory,
        mode.play && canCorrectActor ? tools : undefined);
      if (extra && content === null) return { text, sources, status, encounter, appearance };
      requireLwn(content !== null, 'LWN_BUDGET');
      if (entry && mode.personalRecognition) {
        const encounters = personalChoices(store, work, branch, inputText);
        if (encounters) {
          const candidate = supplementRecognition(packet, content, encounters, ports.budget);
          if (candidate) {
            content = candidate;
            request.recognition = encounters;
            contact.offerRecognition(encounters);
          }
        }
      }
      if (mode.play && entry) content = fitCorrections(packet, content, ports.budget, [formatInstruction, siteCorrection], tools);
      if (mode.personalInbox && (role === 'player' || (role === 'scene' && !mode.sceneHistory))) continuity.useHistory(content);
      packet.maxTokens = ports.maxTokens;
    } else {
      const outputRoom = 12000 - text.length;
      if (extra && (outputRoom < 256 || JSON.stringify(context).length > remaining)) {
        return { text, sources, status, encounter, appearance };
      }
      const mainSeats = role === 'actor' || !tools.length ? 1 : role === 'scene' ? 2 : 3;
      const seats = mainSeats + (!extra && audience.some(id => id !== viewer) ? 1 : 0);
      content = fitHistory(context, history, remaining, seats);
      remaining -= content.length;
      packet.maxTokens = extra ? Math.min(3000, Math.floor(outputRoom / 4)) : 3000;
    }
    packet.messages = [{ role: 'user', content }];
    let result;
    // A second narrative rewrite can invalidate a contact without advancing the branch revision.
    if (mode.proseBoundary) {
      if (candidates.length) request.verifyDeparture = candidates[0].verify;
      verifyDelivery();
    } else {
      if (relay?.delivery || crossing) verifyDelivery();
      else contact?.verify();
      if (mode.contactReturn && candidates.length) {
        request.verifyDeparture = candidates[0].verify;
        request.verifyDeparture();
      }
      if (request.meetingChoices) verifyMeetingChoices(request.meetingChoices);
      if (!relay?.delivery && !crossing) continuity?.verifyRecall();
    }
    if (mode.outsideAgency && context.outsideExperience) {
      requireLwn(outsideExperience(movement) === context.outsideExperience, 'LWN_STALE_SOURCE');
      ports.outsideReads.set(viewer, context.outsideExperience);
    }
    const activeAtEntry = ((mode.nativeFormat && entry) || canCorrectActor) && store.getActiveBranchId();
    try {
      const performer = landing && crossing.lastReply ? crossing.lastReply : backend;
      result = await performer.call(packet);
    } catch (error) {
      signal.throwIfAborted();
      if (!extra) throw error;
      throw Object.assign(new Error('LWN_GENERATION_FAILED'), { code: 'LWN_GENERATION_FAILED' });
    }
    signal.throwIfAborted();
    const recalledOnce = memory && result?.toolCalls?.some(call => call?.name === 'recall');
    if (recalledOnce) {
      verifyDelivery();
      const next = memory.continuation(packet, result, tools);
      verifyDelivery();
      try {
        result = await backend.call(next);
      } finally {
        signal.throwIfAborted();
      }
      verifyDelivery();
    }
    // Parse an eligible native selection once. A place correction is requested before the move is applied.
    let selection, reselectAction;
    if (entry && mode.placeChoice && result?.toolCalls?.length === 1 && result.toolCalls[0]?.name === 'reveal') {
      reselectAction = mode.play && needsActionFormat(result, entry, contact, tools);
      if (!reselectAction) selection = readEntry(result, entry, audience, contact, tools, { allowPlaceChoice: true });
    }
    const reselect = selection?.reselectPlace;
    const optional = flow && extra && text && status === 'completed'
      && !sources.some(s => s.withActor === viewer || s.address === viewer || (Array.isArray(s.address) && s.address.includes(viewer)))
      && sources.some(s => s.origin === 'story' && s.public && !s.unshared);
    if (optional && mode.play) result = optionalPerformance(result, packet);
    if (optional && (mode.play ? !result : needsActorFormat(result, tools))) {
      verifyDelivery();
      request.incompleteOpportunity = { actorId: viewer };
      return { text, sources, status, encounter, appearance };
    }
    const actorRetry = canCorrectActor && !recalledOnce && needsActorFormat(result, tools);
    if (actorRetry || (mode.nativeFormat && entry && (reselect || reselectAction || needsPlayerFormat(result, tools)))) {
      // Switching the active branch need not change either branch's revision.
      request.verifyFormat = () => requireLwn(store.getActiveBranchId() === activeAtEntry, 'LWN_CHANGED');
      const instruction = actorRetry ? actorFormatInstruction : reselect ? siteCorrection : formatInstruction;
      const correction = { role, ...(actorRetry && { actorId: viewer }), signal, system: packet.system + instruction,
        messages: [{ role: 'user', content }], tools: structuredClone(tools), maxTokens: ports.maxTokens,
        callContext: { scene: 'lwn', phase: actorRetry ? 'actor-format' : 'player-format' } };
      checkWindow(correction, ports.budget);
      verifyDelivery();
      try {
        result = await backend.call(correction);
      } finally {
        signal.throwIfAborted();
      }
      verifyDelivery();
      if (reselect) selection = readEntry(result, entry, audience, contact, tools, { reselect });
    }
    // A silence call with prose can become a story, but cannot qualify for an extra read.
    const plainStop = result?.finishReason === 'stop';
    // Native player selections have no narrative channel. Validate the whole batch in readEntry.
    if (mode.proseBoundary && !(entry && mode.playerFocus && result?.toolCalls?.length)) {
      const dialogue = mode.jointDialogue && (movement.sharing === 'read' || pairRead) && !crossing && !relay?.pending
        && !extra && !guest && !unprompted && !actorRetry && !request.privateMeeting && audience.includes(viewer)
        && sources.every(s => s.origin !== 'input' || (!s.destinationId && s.kind !== 'attempt'));
      if (dialogue || (mode.actorProse && !mode.pairedProse && movement.sharing === 'read' && !crossing)) {
        const draft = dialogue ? dialogueDraft(result, mode.openDraft) : speakDraft(result);
        if (draft !== undefined) {
          result = { ...result, text: draft };
          movement.pendingDraft = true;
        }
      }
      if (!(optional && mode.play)) result = readPerformance(result, packet, mode.nativeFormat, mode.actorProse);
    }
    if (delivery) {
      const reader = pairRead ? { ...ports, backend: pairRead } : ports;
      const delivered = deciding && result.toolCalls[0]?.name === 'speak'
        ? confirmCrossing(readPart(result), movement)
        : await deliverPerformance(delivery, result, movement, reader, verifyDelivery);
      if (delivered) {
        ({ text, sources } = delivered);
        audience = contact.nextState.present;
        if (relay) relay.performed = true;
      }
      if (crossing) {
        if (!delivered?.along || !crossing.tail.length) return { text, sources, status: delivered || text ? 'completed' : 'silent' };
        sources.push(...crossing.tail);
        crossing.arrived = true;
        if (!mode.play && mode.arrivalRead && contact.crossing.known && plainStop && !request.verifyFormat && backend.remaining === 1) {
          crossing.arrivalRead = true;
        }
        viewer = landingViewer(crossing, audience, contact.crossing.known);
        if (!mode.play && mode.nativeFormat && backend.remaining === 0) {
          requireLwn(mode.finalArrival && request.verifyFormat && plainStop && !pairRead
            && (viewer === 'public' || (audience.includes(viewer) && crossing.tail.some(s => s.receivers.includes(viewer)))), 'LWN_BUDGET');
          crossing.lastReply = backend.reserveArrival(viewer);
        }
        continue;
      }
      viewer = relay.secondActorId;
      continue;
    }
    function checkHandoff({ actorId, secondActorId }) {
      requireLwn(audience.includes(actorId), 'LWN_TARGET');
      if (!mode.composition && secondActorId === undefined) return;
      const targets = secondActorId === undefined ? [actorId] : [actorId, secondActorId];
      requireLwn(secondActorId !== actorId && targets.every(id => work.nameOf(id)
        && (contact ? eligible.includes(id) : branch.state.present.includes(id)) && audience.includes(id)
        && sources.some(s => s.origin === 'input' && s.public && s.receivers.includes(id))), 'LWN_TARGET');
    }
    function readPart(reply) {
      if (entry) return selection ?? readEntry(reply, entry, audience, contact, tools);
      const composition = mode.composition && role === 'scene';
      const part = response(reply, tools, composition);
      const offering = afterReply && part.name === 'offer_return';
      if (mode.movementPair && offering && part.text && Object.hasOwn(part.args, 'performance')) {
        part.text = pairedPerformance(part.name, part.text, part.args, false, mode.proseBoundary);
      } else if (offering || part.name === 'aside' || part.name === 'speak') {
        requireLwn(Object.hasOwn(part.args, 'performance') === (part.text === ''), 'LWN_TOOL');
        part.text ||= part.args.performance;
        requireLwn(part.text.trim() && part.text.isWellFormed(), 'LWN_TOOL');
      }
      if (composition && part.name === 'handoff') {
        checkHandoff(part.args);
        if (!mode.proseBoundary) part.text = withoutHandoffEcho(part.text, part.args);
      }
      const registration = part.name === 'meet' ? part.args : part.registration;
      if (mode.localMeetings && registration) {
        const empty = part.text === '';
        requireLwn(Object.hasOwn(registration, 'performance') === empty
          && Object.hasOwn(registration, 'excerpt') !== empty, 'LWN_ENCOUNTER');
        if (empty) part.text = registration.excerpt = registration.performance;
        requireLwn(part.text.trim() && part.text.isWellFormed() && registration.excerpt.trim()
          && registration.excerpt.isWellFormed(), 'LWN_ENCOUNTER');
      }
      return part;
    }
    let part = readPart(result);
    if (mode.journey && !mode.proseBoundary && role === 'actor' && !guest && !part.name) checkProse(part.text);
    const correction = sceneReply && !mode.proseBoundary && !part.selected && formatCorrection(role, part, current, !!contact);
    if (correction) {
      assertCurrent(store, branch);
      const retry = { role, signal, system: packet.system + correction, messages: [{ role: 'user', content }],
        tools: structuredClone(tools), maxTokens: ports.maxTokens, callContext: { scene: 'lwn', phase: 'scene-repair' } };
      requireLwn(continuity.fit(retry, context, viewer, audience, new Set(), contact?.nextState.locationId) === content, 'LWN_BUDGET');
      signal.throwIfAborted();
      contact?.verify();
      if (request.meetingChoices) verifyMeetingChoices(request.meetingChoices);
      continuity.verifyRecall();
      const repaired = await backend.call(retry);
      signal.throwIfAborted();
      assertCurrent(store, branch);
      part = readPart(repaired);
      formatCorrection(role, part, current, true);
    }
    if (part.observedActorId) {
      request.observedActorId = part.observedActorId;
      viewer = part.observedActorId;
      continue;
    }
    if (part.selected) {
      sources.push(...part.selected);
      if (part.privateMeeting) {
        meeting = request.privateMeeting = part.privateMeeting;
        viewer = meeting.id;
        audience = [...contact.nextState.present, viewer];
        continue;
      }
      if (part.indication) {
        indication = part.indication;
        viewer = 'public';
        continue;
      }
      if (part.crossing) {
        const { actorId, tail } = part.crossing;
        const first = flow && !tail.length && sources.slice(0, -1).find(s => s.address && !Array.isArray(s.address)
          && s.address !== actorId && s.receivers.includes(s.address));
        if (first) {
          // The companion's action has not happened yet. Its audience depends on the first answer.
          relay = { secondActorId: actorId, pending: part.crossing, action: sources.pop() };
          viewer = first.address;
        } else {
          crossing = part.crossing;
          viewer = actorId;
        }
        continue;
      }
      if (part.order?.length) {
        audience = contact.nextState.present;
        viewer = part.order[0];
        if (part.order.length === 2) relay = { secondActorId: part.order[1], performed: false };
        else direct = viewer;
        continue;
      }
      if (flow && contact.pursued) {
        const tail = sources.slice(2);
        audience = contact.nextState.present;
        if (tail.length) {
          crossing = { actorId: contact.pursued, tail, arrived: true };
          viewer = landingViewer(crossing, audience, true);
          continue;
        }
      }
      if (contact) {
        audience = contact.nextState.present;
        const last = sources.at(-1);
        if (!last.public) {
          viewer = last.receivers[0];
          if (mode.privateContact && deliveredPrivately(last, viewer, contact.nextState.locationId)
            && audience.includes(viewer) && work.nameOf(viewer)) {
            privateRecipient = viewer;
            request.verifyContact = verifyContact;
          }
          continue;
        }
        const { locationId } = contact.nextState;
        const publicTarget = mode.quotedDialogue && addressAfterWhisper(part.selected, locationId, audience);
        if (publicTarget && work.nameOf(publicTarget)) {
          addressedTo = publicTarget;
          direct = publicTarget;
          viewer = direct;
          continue;
        }
        const directedAction = mode.exchange && part.selected.some(s => s.kind === 'action' && s.address);
        const ordered = mode.sharedAddress && (!directedAction || mode.directedExchange)
          && continuousPair(part.selected, locationId, audience, mode.directedExchange, mode.jointDialogue);
        if (ordered) addressedTo = ordered;
        else if (!directedAction && last.address) addressedTo = last.address;
        else if (personalContextMode(work.experiment)) {
          addressedTo = continuousAddress(part.selected, locationId, audience, mode.playerFocus);
        }
        if (mode.publicAddress && addressedTo && last.locationId === locationId
          && sources.every(s => s.public && s.kind !== 'attempt')) {
          const pair = Array.isArray(addressedTo) ? addressedTo : mode.contactReturn && splitAddress(sources, locationId);
          if (pair) {
            requireLwn(pair.every(id => audience.includes(id)), 'LWN_TARGET');
            viewer = pair[0];
            relay = { secondActorId: pair[1], performed: false };
            if (!mode.play && mode.pairedProse && backend.remaining === 3) relay.playerPair = true;
            if (!mode.proseBoundary && mode.delivery && pair.every(id => work.nameOf(id))
              && sources.every(s => s.locationId === locationId && !s.destinationId)) relay.delivery = mode.delivery;
          } else {
            requireLwn(audience.includes(addressedTo), 'LWN_TARGET');
            direct = addressedTo;
            viewer = direct;
          }
          continue;
        }
        const stimuli = mode.localMeetings ? localStimuli(sources, locationId) : sources.filter(s => s.locationId === locationId);
        if (mode.localMeetings && stimuli.length) {
          const clues = projectSources(stimuli, 'public', inputText, text, work);
          request.meetingChoices = meetingChoices(store, work, branch, audience, clues,
            { locationId, requireMatch: !!part.defaultPair });
        }
        if (part.defaultPair && !request.meetingChoices) {
          viewer = part.defaultPair[0];
          relay = { secondActorId: part.defaultPair[1], performed: false };
          continue;
        }
        if (!part.order && !request.meetingChoices?.length && (!mode.localMeetings || sources.every(s => s.public))
          && !directedAction && !(mode.publicAddress && last.address)) {
          direct = directRecipient(work, audience, audience, stimuli, mode.actionResponse);
        }
      } else if (performance && !meeting) direct = directRecipient(work, branch.state.present, audience, part.selected);
      viewer = meeting?.id ?? direct ?? 'public';
      continue;
    }
    if (part.name === 'yield_to_scene') {
      requireLwn(!part.text, 'LWN_TOOL');
      direct = undefined;
      yielded = true;
      viewer = 'public';
      continue;
    }
    if (part.name === 'silence') {
      requireLwn(!part.text, 'LWN_TOOL');
      if (!extra && !(mode.composition && text)) status = 'silent';
    }
    const responseStart = sources.length;
    const privateReply = mode.play ? replyScope?.public === false && audience.includes(viewer) && !guest
      : viewer === privateRecipient && !guest && !relay && !extra && !crossing;
    const privateExit = privateReply && !part.name && part.text
      && await readPrivateContact(part.text, movement, ports, verifyDelivery) === 'left';
    if (privateExit || part.name === 'step_out') {
      const moved = privateExit ? contact.leave(movement, part.text, {}, true) : applyStepOut(movement, result);
      ({ text, sources } = moved);
      audience = audience.filter(id => !work.nameOf(id) || moved.nextState.present.includes(id));
      status = 'completed';
    } else if (movement.sharing && part.text && (!part.name || part.name === 'speak')) {
      let delivered;
      if (part.name === 'speak') delivered = explicitPerformance(movement, part.text, part.args);
      else if (movement.sharing === 'read' || (pairRead && plainStop)) {
        const reader = pairRead ? { ...ports, backend: pairRead } : ports;
        delivered = await deliverPerformance('prose', result, movement, reader, verifyDelivery);
        if (relay?.playerPair && viewer !== relay.secondActorId && plainStop) {
          relay.pairRead = backend.reservePairRead(relay.secondActorId);
        }
      } else delivered = projectPerformance({ parts: [{ text: part.text, public: false, unshared: true }] }, movement);
      ({ text, sources } = delivered);
      if (!guest) audience = contact.nextState.present;
      if (guest && sources.slice(responseStart).some(s => s.public)) appearance = { id: meeting.id, turnNumber: meeting.turnNumber };
      status = 'completed';
    } else if (part.text) {
      if (extra) status = 'completed';
      requireLwn(part.text.trim() && (continuity || text.length + part.text.length <= 12000), 'LWN_OUTPUT');
      if (mode.pairedAddress) text += performanceGap(text, part.text);
      const start = text.length;
      text += part.text;
      sources.push({ origin: 'story', start, end: text.length, author: viewer,
        ...(contact && { locationId: contact.nextState.locationId }),
        kind: role === 'actor' ? 'performance' : 'observation',
        ...(replyScope ?? responseScope(sources, viewer, audience, part.name === 'aside')) });
      if (guest && sources.at(-1).public) appearance = { id: meeting.id, turnNumber: meeting.turnNumber };
    }
    if (part.waitedActorId || part.name === 'offer_return') {
      const actorId = part.waitedActorId ?? (mode.contactReturn ? candidates[0].id : part.args.actorId);
      if (part.waitedActorId) {
        request.waitedActorId = actorId;
        request.verifyContact = verifyContact;
        verifyDelivery();
      } else requireLwn(candidates.some(row => row.id === actorId), 'LWN_TARGET');
      const result = await offerReturn({ ...movement, text, sources, actorId, backend, ...ports.budget,
        verifyMain: mode.proseBoundary ? verifySources : () => { continuity.verifyRecall(); request.verifyDeparture?.(); },
        trackReturn: verify => { request.verifyReturn = verify; } });
      return { text: result.text, sources: result.sources, outside: result.outside, status: result.text ? 'completed' : 'silent' };
    }
    if (part.name === 'reveal') {
      sources.push(extract(inputText, part.args, audience));
      viewer = meeting?.id ?? 'public';
      continue;
    }
    if (part.name === 'handoff') {
      if (!mode.composition) checkHandoff(part.args);
      if (mode.nativeFormat && !mode.play) requireLwn(backend.remaining >= (part.args.secondActorId === undefined ? 1 : 2), 'LWN_BUDGET');
      if (part.registration) {
        requireLwn(part.registration.excerpt.isWellFormed(), 'LWN_ENCOUNTER');
        ({ sources, encounter, guestReceipt: request.guestReceipt } = firstMeeting(work, branch, sources, inputText,
          text, part.registration, audience, stimulusRefs, true));
      }
      viewer = part.args.actorId;
      const { secondActorId } = part.args;
      if (secondActorId !== undefined) relay = { secondActorId, performed: mode.composition && !!text };
      continue;
    }
    if (part.name === 'reunite') {
      if (mode.nativeFormat && !mode.play) requireLwn(backend.remaining > 0, 'LWN_BUDGET');
      ({ meeting, sources } = resumeMeeting(store, work, branch, choices, part.args, sources, inputText, stimulusRefs));
      viewer = meeting.id;
      audience = [...audience, viewer];
      continue;
    }
    if (part.name === 'meet') {
      ({ sources, encounter, guestReceipt: request.guestReceipt } = firstMeeting(work, branch, sources, inputText,
        text, part.args, audience, stimulusRefs));
    }
    if (landing || unprompted) return { text, sources, status };
    if (relay) {
      if (part.text || part.name === 'step_out') relay.performed = true;
      if (viewer === relay.secondActorId) return { text, sources, status: relay.performed ? 'completed' : 'silent', encounter };
      viewer = relay.secondActorId;
      if (relay.pending) {
        crossing = relay.pending;
        contact.crossing.sourceIndex = sources.length;
        sources.push({ ...relay.action, receivers: contact.nextState.present });
        relay = undefined;
      }
      continue;
    }
    if (yielded || (groupSpeech && !part.name)) return { text, sources, status, encounter, appearance };
    if (extra) return { text, sources, status, encounter, appearance, decision: extra.decision };
    if (mode.proseBoundary && !mode.play && !backend.remaining) return { text, sources, status, encounter, appearance };
    if (mode.localMeetings && guest) audience = contact.nextState.present;
    if (contact && sources.some(s => !s.public) && !(movement.sharing && mixedReply(sources, responseStart, viewer))) {
      return { text, sources, status, encounter, appearance };
    }
    const addressed = mode.listenerTimeline && direct === viewer && addressedTo === viewer;
    extra = opportunity(ports, branch, request, sources, text, viewer, audience, addressed, mode.play || seats > 1);
    if (!extra) return { text, sources, status, encounter, appearance };
    if (mode.publicAddress) direct = undefined;
    viewer = extra.actorId;
  }
  throw new Error('LWN_BUDGET');
}

export function createLwnEngine({ work, store, backend, experiment = 'p1b', ...options }) {
  requireLwn(experiment === work.experiment, 'LWN_EXPERIMENT');
  requireLwn(work.revision && store.readSaveSummary().workId === work.revision, 'LWN_REVISION');
  const mode = lwnMode(experiment);
  if (mode.personalRecall) requireLwn(typeof store.locateWitnessTurns === 'function', 'LWN_STORE');
  const makeContinuity = (store, work) => createContinuity(store, work, options);
  const continuity = mode.windowed ? makeContinuity(store, work) : null;
  const budget = { contextWindow: options.contextWindow, maxTokens: options.maxTokens, countTokens: options.countTokens };
  return {
    async play(options) {
      const { branchId = store.getActiveBranchId(), submitRequestId, inputText, signal } = options;
      requireLwn(typeof submitRequestId === 'string' && submitRequestId.trim()
        && Object.keys(options).every(k => ['branchId', 'submitRequestId', 'inputText', 'signal', 'visible', 'audience', 'target', 'encounter'].includes(k)),
      'LWN_REQUEST');
      const branch = store.readBranch(branchId);
      if (mode.contact) requireLwn(['visible', 'audience', 'target', 'encounter'].every(k => options[k] === undefined), 'LWN_REQUEST');
      const prior = mode.composition && store.findSubmission(branchId, submitRequestId);
      const before = !prior ? branch.state : prior.turnNumber === 1 ? branch.cycleOriginState
        : store.readTurnState({ branchId, turnNumber: prior.turnNumber - 1 });
      requireLwn(before && before.workId === work.revision, 'LWN_REVISION');
      const meeting = options.encounter === undefined ? null : resolveMeeting(store, work, { branchId, state: before }, options.encounter);
      const binding = meeting ? bindInput({ ...options,
        audience: options.audience ?? [meeting.id], target: options.visible === undefined ? undefined : meeting.id,
      }, [...before.present, meeting.id], !!continuity) : bindInput(options, before.present, !!continuity);
      if (meeting) {
        requireLwn(binding.audience.includes(meeting.id) && options.target === undefined, 'LWN_ENCOUNTER');
        binding.encounter = { id: meeting.id, turnNumber: meeting.turnNumber };
      }
      if (options.audience?.length === 0) binding.closed = true;
      if (work.retrieve) binding.experiment = experiment;
      const watched = mode.play ? watchPlayCalls(backend) : null;
      const timeout = watched?.signal ?? AbortSignal.timeout(90000);
      const request = { branchId, submitRequestId, inputText, binding, meeting,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout };
      const life = !prior && branch.state.lwnLife ? currentLife(store, work, branch) : { work, store };
      const context = life.work === work ? continuity : makeContinuity(life.store, life.work);
      return singleWrite(store, work, request, branch, async () => {
        if (mode.contact) request.contact = createContact(life.store, life.work, branch, inputText);
        const outsideReads = new Map();
        function verify() {
          request.verifyContact?.();
          request.verifyFormat?.();
          life.verify?.();
          context?.finish();
          request.verifyReturn?.();
          request.verifyDeparture?.();
          request.verifyOffstage?.();
          request.contact?.verify();
          if (request.recognition) {
            verifyMeetingChoices(request.recognition);
            // Check the transferred source before the generic revision guard, even on a silent turn.
            if (request.contact.indication && request.meetingChoices) verifyMeetingChoices(request.meetingChoices);
          }
          // A later performer can outlive a rewrite of an earlier performer's skipped source.
          for (const [actorId, previous] of outsideReads) {
            requireLwn(outsideExperience({ work, store, branch, actorId }) === previous, 'LWN_STALE_SOURCE');
          }
        }
        const ports = { work: life.work, store: life.store, life,
          hasHiddenTurns: () => store.hasHiddenTurns?.(branchId) ?? true,
          backend: watched ? playTurn(watched, request.signal) : mode.proseBoundary ? turnBackend(backend) : backend,
          continuity: context, mode, budget, outsideReads, verify, maxTokens: budget.maxTokens };
        const result = mode.theatre
          ? await composeTheatre(ports, branch, request, { tool, response, supplementActor })
          : await compose(ports, branch, request);
        if (mode.offstage) await playOffstage(ports, branch, request, result, supplementActor);
        if (!request.returning && request.finishCondition) await request.finishCondition(result);
        return { ...result, verify };
      }, mode.personalInbox ? context.release : undefined);
    },
  };
}
