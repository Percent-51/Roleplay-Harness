import { useEffect, useRef, useState } from 'react';
import { projectQuickStartModelConfigured } from './first-launch-guide.mjs';

/** Read public configuration through existing ports; no generation, discovery, save, or apply. */
export function useFirstLaunchGuide({ enabled, settings, application }: any) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<any>(null);
  const latest = useRef({ settings, application, attempt });
  latest.current = { settings, application, attempt };
  useEffect(() => {
    if (!enabled || typeof settings?.read !== 'function') return;
    let current = true;
    const source = { settings, application, attempt };
    const accept = (value: any) => {
      if (current && latest.current.settings === settings && latest.current.application === application
        && latest.current.attempt === attempt) setResult({ ...source, ...value });
    };
    void (async () => {
      try {
        const readDefault = application?.readDefault ?? settings.readDefault;
        const defaultOwner = application?.readDefault ? application : settings;
        const [configuration, selection] = await Promise.all([
          settings.read({ reason: 'automatic' }),
          typeof readDefault === 'function' ? readDefault.call(defaultOwner)
            : typeof settings.readCatalog === 'function' ? settings.readCatalog() : undefined,
        ]);
        if (configuration?.ok !== true || selection?.ok === false) {
          const failure = configuration?.ok !== true ? configuration : selection;
          accept({ error: failure?.error?.message ?? failure?.message ?? '模型配置尚未读回，请到设置重新读取。' });
          return;
        }
        const defaultState = typeof readDefault === 'function' ? selection?.value : undefined;
        const catalog = typeof readDefault === 'function' ? undefined : selection?.value;
        const providers = configuration.value.providers;
        const modelConfigured = projectQuickStartModelConfigured({ providers, defaultState, catalog });
        const providerId = (defaultState?.default?.selection ?? defaultState?.selection ?? catalog?.defaultRoute)?.provider;
        const provider = providers.find((row: any) => row.id === providerId) ?? providers.find((row: any) => row.active)
          ?? providers[0];
        accept({ modelConfigured, credentialRetention: provider?.credentialRetention === 'process' ? 'process' : undefined });
      } catch (error) {
        accept({ error: error instanceof Error ? error.message : String(error) });
      }
    })();
    return () => { current = false; };
  }, [enabled, settings, application, attempt]);
  const current = enabled && result?.settings === settings && result?.application === application && result?.attempt === attempt;
  return { modelConfigured: current ? result.modelConfigured : undefined,
    credentialRetention: current ? result.credentialRetention : undefined,
    error: current ? result.error : undefined,
    refresh: () => setAttempt(value => value + 1) };
}
