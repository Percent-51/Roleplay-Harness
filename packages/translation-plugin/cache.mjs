import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { createAtomicJsonFile } from '../desktop-product/batch1-02-host-support.mjs';

/** Task-required text hash; view, scope and message identity do not cause repeat billing. */
export function createTranslationCache({ dataRoot }) {
  const storage = createAtomicJsonFile({ file: join(dataRoot, 'translation-plugin/cache.json') }), pending = new Map();
  return Object.freeze({
    async translate({ text, provider, endpoint, model, sourceLanguage, targetLanguage }, send, { enabled = true, signal } = {}) {
      signal?.throwIfAborted();
      const textHash = createHash('sha256').update(text, 'utf8').digest('hex');
      if (!enabled) {
        const translated = await send();
        return { text: translated, textHash, cached: false };
      }
      const key = JSON.stringify([provider, endpoint, model ?? '', sourceLanguage, targetLanguage, textHash]);
      if (pending.has(key)) return { ...await pending.get(key), cached: true };
      const task = (async () => {
        const entry = (await storage.read())?.[key];
        signal?.throwIfAborted();
        if (entry) return { text: entry.text, textHash, cached: true };
        const translated = await send();
        await storage.change(entries => {
          signal?.throwIfAborted();
          return { value: { ...entries, [key]: { textHash, text: translated } }, result: true };
        });
        return { text: translated, textHash, cached: false };
      })();
      pending.set(key, task);
      try { return await task; } finally { pending.delete(key); }
    },
    // Called after cancellation: don't let a new grant join an old pending write.
    async drain() { await Promise.allSettled(pending.values()); },
    async stats() {
      const entries = (await storage.read()) ?? {};
      return { count: Object.keys(entries).length };
    },
    async clear() {
      return storage.change(entries => ({
        value: {},
        result: { clearedCount: Object.keys(entries ?? {}).length },
      }));
    },
  });
}
