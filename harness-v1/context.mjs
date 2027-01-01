/** 岗位自动注入；不是包内所有读取通道的 ACL。 */
import { cloneJson, digestJson } from './execution-coordinator.mjs';

export function buildAgentContext({ agent, manifest, resources, snapshot }) {
  const declaration = agent.context?.autoInject ?? {};
  const historySource = declaration.history ?? 'none';
  const recordsSource = declaration.worldRecords ?? 'none';
  const history = historySource === 'committed-conversation'
    ? snapshot.turns.filter((turn) => typeof turn?.input === 'string' && turn.input.length > 0 &&
      typeof turn?.text === 'string' && turn.text.length > 0)
      .map(({ input, text }) => ({ input, text }))
    : [];
  const worldRecords = recordsSource === 'committed-records' ? cloneJson(snapshot.worldRecords) : [];
  const keys = declaration.cardKeys ?? [];
  const card = Object.fromEntries(keys.map((key) => [key, resources.readPackage(manifest.card[key])]));
  return {
    history,
    worldRecords,
    card,
    context: {
      scope: 'auto-injection',
      baseVersion: snapshot.version,
      automatic: {
        history: { source: historySource, count: history.length, digest: digestJson(history) },
        worldRecords: { source: recordsSource, count: worldRecords.length, digest: digestJson(worldRecords) },
        card: { keys: [...keys], digest: digestJson(card) }
      },
      explicit: { messages: [] }
    }
  };
}

/** 每次往返复制业务 packet；显式输入与工具产物不冒充自动材料。 */
export function packetForRound(base, callId, messages, sources) {
  const packet = cloneJson({ ...base, callId, messages }, 'call_invalid');
  packet.context.explicit.messages = messages.map((message, index) => ({
    index,
    role: message.role,
    source: sources[index]
  }));
  return packet;
}
