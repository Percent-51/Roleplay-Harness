import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { nativeProviderDispatchOf, withNativeProviderDispatch } from './native-plugin/native-memory-fetch-boundary.candidate.mjs';
import { createPrivateResponseCompletion } from './private-response-completion.mjs';

const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/iu;
const textOf = message => message?.content?.length === 1 && message.content[0].type === 'text' ? message.content[0].text : undefined;

/** Trusted provider wrappers supply the fixed route; public packets never select an authority. */
export function bindAuthorDispatch({ connection, admitted, runRoot, assertCurrent },
  { grantFile, now = Date.now, assertUserAdmission, createParser } = {}, route) {
  const deny = suffix => {
    const code = suffix === 'USER_REVOKED' ? 'DSHT_AUTHOR_USER_REVOKED' : `${route.errorPrefix}_${suffix}`;
    return Object.assign(new Error(code), { code });
  };
  const { id, instanceRoot, installation, workId, projectId, descriptionId, sessionId, messages, expiresAt } = admitted;
  const user = admitted.purpose === 'user-author';
  if (user ? admitted.format !== 'dsh-author-user-action@1' || typeof assertUserAdmission !== 'function' : assertUserAdmission !== undefined)
    throw deny('INTENT_SCOPE');
  if (!(user ? /^user-dsh-author-linmou-[a-z0-9-]+$/u : /^main-dsh-author-linmou-[a-z0-9-]+$/u).test(id) || !/^session-/u.test(sessionId) || !uuid.test(sessionId.slice(8)) ||
    !uuid.test(descriptionId) || !uuid.test(projectId) || (workId !== null && !nonempty(workId)) ||
    [instanceRoot, installation, runRoot].some(path => typeof path !== 'string' || !isAbsolute(path)) ||
    !Number.isSafeInteger(expiresAt) || typeof assertCurrent !== 'function' || !Array.isArray(messages) || messages.length !== 2 ||
    messages[0]?.role !== 'system' || messages[1]?.role !== 'user' || messages.some(row => !nonempty(row?.content))) {
    throw deny('INTENT_SCOPE');
  }
  const [instructions, text] = messages.map(row => row.content);
  const { metadata } = connection;
  if (connection.nativeMemoryDispatchFetchVersion !== 1 || !route.matchesMetadata(metadata)) {
    throw deny('ROUTE_SCOPE');
  }
  const expected = { format: 'private-test-model-grant@1', status: 'held', id, owner: 'main',
    runtimeId: 'dsh-tavern', instanceRoot, workId, sessionId, maxResponses: 1 };
  const assertAdmission = () => {
    if (user) {
      if (now() >= expiresAt || assertUserAdmission() !== true) throw deny('USER_REVOKED');
    } else {
      const grant = JSON.parse(readFileSync(grantFile, 'utf8'));
      if (!grant || Object.keys(grant).length !== Object.keys(expected).length ||
        Object.entries(expected).some(([key, value]) => grant[key] !== value) || now() >= expiresAt) {
        throw deny('GRANT_MISMATCH');
      }
    }
    if (assertCurrent({ projectId, descriptionId, sessionId, workId }) !== true) throw deny('OWNER_REVOKED');
  };
  const attempt = join(runRoot, route.attemptFile);
  let consumed = false;
  return Object.freeze({ metadata, nativeMemoryDispatchFetchVersion: 1, close: () => connection.close(),
    async *stream(options) {
      if (nativeProviderDispatchOf(options)) throw deny('UNSUPPORTED_COMPOSITION');
      const { provider, model, messages: packet, tools, signal, maxTokens } = options;
      if (options.sessionId !== sessionId || provider !== route.alias || model !== metadata.model || !signal ||
        maxTokens !== 4096 || (tools !== undefined && (!Array.isArray(tools) || tools.length !== 0)) ||
        !Array.isArray(packet) || packet.length !== 2 || packet[0]?.role !== 'system' || packet[0].source?.kind !== 'system-prompt' ||
        packet[1]?.role !== 'user' || packet[1].source?.kind !== 'user' || packet[1].source.rpcId !== undefined ||
        textOf(packet[0]) !== instructions || textOf(packet[1]) !== text) throw deny('PACKET_SCOPE');
      signal.throwIfAborted();
      if (consumed) throw deny('DUPLICATE');
      consumed = true;
      assertAdmission();
      const witness = createPrivateResponseCompletion({ createParser });
      let claimed = false, terminal, textChars = 0;
      const request = withNativeProviderDispatch(options, start => {
        signal.throwIfAborted();
        if (claimed) throw deny('DUPLICATE');
        assertAdmission();
        writeFileSync(attempt, JSON.stringify({ id, installation, projectId, descriptionId, sessionId }), { flag: 'wx' });
        claimed = true;
        return { result: Promise.resolve(start()).then(witness.observe) };
      });
      try {
        for await (const chunk of connection.stream(request)) {
          signal.throwIfAborted();
          const failure = nativeProviderDispatchOf(request).failure;
          if (failure) throw failure;
          if (!claimed || terminal || chunk.type.startsWith('tool')) throw deny('STREAM_SCOPE');
          if (chunk.type === 'finish') terminal = chunk;
          else {
            if (chunk.type === 'text-delta') textChars += chunk.text.length;
            yield chunk;
          }
        }
      } catch (error) { throw nativeProviderDispatchOf(request).failure ?? error; }
      signal.throwIfAborted();
      assertAdmission();
      if (terminal?.reason.kind !== 'stop' || !textChars || !witness.confirmed(terminal.replayState?.response?.responseId)) {
        throw deny('RESPONSE_NOT_COMPLETED');
      }
      yield terminal;
    },
  });
}
