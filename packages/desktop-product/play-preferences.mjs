import { playSelection } from './play-learning.mjs';
import { personalMemoryApplies } from '../memory-service/personal/index.mjs';

export function stPreferenceSource({ personalMemoryService, learning }, messages, scope) {
  const selected = playSelection.getStore();
  const exclude = learning?.exclusions(selected?.preset, messages);
  const owner = selected ?? scope;
  const { text, items } = personalMemoryService.assemblePersonalMemoryBlock({ scene: 'writing', scope: owner, exclude });
  return { text, observe: personalMemoryService.observeChanges, current() {
    const entries = new Map(personalMemoryService.list().map(item => [item.id, item]));
    return items.every(prior => {
      const row = entries.get(prior.id);
      return row && personalMemoryApplies(row, 'writing', owner) && row.text === prior.text &&
        row.title === prior.title && row.category === prior.category;
    });
  } };
}

export function stPreferences(services, messages, scope) {
  return stPreferenceSource(services, messages, scope).text;
}

export function playWritingMemory({ personalMemory, personalMemoryService, learning }, messages, scope) {
  if (!personalMemory.readSettings().applyPlayerMemoryToPlay) return;
  const exclude = learning?.exclusions(scope?.preset, messages);
  return personalMemoryService.assemblePersonalMemoryBlock({ scene: 'writing', scope, exclude });
}

// Only the transport copy receives player preferences. Engine history, evidence and role inputs stay unchanged.
export function withPlayPreferences(model, services, verifyMemory) {
  const packet = input => {
    const { scene, role } = input.contextInsight ?? {};
    if (!(scene === 'at' && input.callContext?.role === 'writer' || scene === 'lw' && role === 'narrator')) return input;
    const block = playWritingMemory(services(), input.messages, playSelection.getStore());
    verifyMemory?.(block);
    if (!block?.text) return input;
    const messages = [...input.messages];
    messages.splice(messages[0]?.role === 'system' ? 1 : 0, 0, { role: 'system', content: block.text });
    return { ...input, messages };
  };
  const { transport } = model;
  return { ...model, transport: { ...transport, run: input => transport.run(packet(input)),
    ...(transport.stream && { stream: input => transport.stream(packet(input)) }) } };
}
