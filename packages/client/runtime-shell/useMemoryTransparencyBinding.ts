import { useEffect, useState } from 'react';
import { discoverMemoryTransparencyBinding, createConfiguredMemoryTransparencyOptions } from './memory-transparency-remote.mjs';

const fields = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'] as const;
const nonempty = (value: any) => typeof value === 'string' && !!value.trim();
const validRevision = (value: any) => nonempty(value) || Number.isSafeInteger(value) && value >= 0;
function currentIdentity(play: any) {
  const scope = play?.memoryScope;
  if (!scope || fields.some(field => !nonempty(scope[field])) || !validRevision(play?.revision)
    || scope.runtimeId !== play.runtimeId || scope.workId !== play.workId || scope.sessionId !== play.sessionId) return null;
  return JSON.stringify([...fields.map(field => scope[field]), play.revision]);
}
function matches(bootstrap: any, play: any) {
  return fields.every(field => bootstrap.scope[field] === play.memoryScope[field]) && bootstrap.playRevision === play.revision;
}

/** Read the authenticated current binding only on the visible memory surface. No scope is sent as authority. */
export function useMemoryTransparencyBinding({ enabled, play, discovery, supplied }: any) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<any>(null);
  const identity = currentIdentity(play);
  const configured = discovery?.boot !== undefined && discovery?.boot !== null;
  useEffect(() => {
    if (supplied || !enabled || !configured || !identity) return;
    let live = true;
    let retire: (() => void) | undefined;
    const token = { live: true };
    const key = { discovery, identity, attempt, token };
    setResult({ ...key, status: 'loading' });
    void discoverMemoryTransparencyBinding({ boot: discovery.boot, fetchImpl: discovery.fetchImpl }).then(bootstrap => {
      if (!live) return;
      if (!bootstrap || !matches(bootstrap, play)) throw Object.assign(new Error('记忆绑定与当前会话或阅读版本不一致，请重新核对。'),
        { code: 'MEMORY_TRANSPARENCY_REPLY' });
      const options = createConfiguredMemoryTransparencyOptions({ bootstrap, fetchImpl: discovery.fetchImpl });
      retire = options.retireMemoryTransparency;
      setResult({ ...key, status: 'ready', memoryTransparency: options.memoryTransparency });
    }).catch(error => { if (live) setResult({ ...key, status: 'error', error }); });
    return () => { live = false; token.live = false; retire?.(); };
  }, [enabled, configured, discovery, identity, attempt, supplied]);

  if (supplied) return { status: 'ready', memoryTransparency: supplied };
  if (!configured || !enabled) return { status: 'absent' };
  if (!identity) return { status: 'unavailable' };
  const current = result?.token.live === true && result.discovery === discovery && result.identity === identity && result.attempt === attempt;
  return { ...(current ? result : { status: 'loading' }), retry: () => setAttempt(value => value + 1) };
}
