// 轻场编排只改变两个已入选席位的先后关系，不获取世界底档，也不增加演员调用。
export function duetOrder(order, ids) {
  if (!Array.isArray(order) || order.length !== 2 || ids.length !== 2 || order[0] === order[1]) return null;
  return order.every(id => ids.includes(id)) ? order : null;
}

// commitSpeech 之前，listeners 仍是实际听者 ID。接话方只拿自己眼前的席号和公开原话。
function audibleLine(first, listenerId, seats) {
  const { delivery, actionClaim } = first;
  if (!delivery?.broadcast || !delivery.player || !delivery.listeners.includes(listenerId)
    || first.tradeSpeechWithheld || first.consent || first.counterOffer || first.hasCounterOffer
    || actionClaim?.fromLocationId || actionClaim?.toLocationId || actionClaim?.exclusiveKey) return null;
  for (const { id, row } of seats.values()) {
    if (id === first.actorId) return { ref: row.ref, excerpt: delivery.text };
  }
  return null;
}

export async function playDuet(order, inputs, perform) {
  const [firstId, secondId] = order;
  const first = await perform(firstId);
  const heard = audibleLine(first, secondId, inputs.get(secondId).seats);
  const second = await perform(secondId, heard);
  return { actors: [first, second], connected: Boolean(heard) };
}
