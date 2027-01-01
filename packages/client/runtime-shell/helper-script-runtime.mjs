import { mountOriginalCardUi } from './original-card-ui.mjs';
import { visualUiScopeKey } from './cooperative-visual-ui.mjs';

/** One owner per play scope/card version. Message publication never reloads modules. */
export function createOriginalHelperRuntime({ document, target, play, networkAuthorization, onDiagnostic, onExecution, dispatch }) {
  const scopeKey = visualUiScopeKey(play.memoryScope), mounts = new Map();
  let closed = false;
  const reconcile = async (next, authorization) => {
    if (closed) return;
    if (visualUiScopeKey(next.memoryScope) !== scopeKey) throw Error('Helper 脚本不能跨会话更新');
    const scripts = next.originalUi?.helperScripts ?? [];
    const signature = declaration => JSON.stringify([declaration.html, declaration.css, declaration.script, authorization?.revision ?? 0]);
    for (const [id, mounted] of mounts) {
      const declaration = scripts.find(row => row.id === id);
      if (!declaration || signature(declaration) !== mounted.signature) {
        await mounted.binding.close(); mounted.target.remove(); mounts.delete(id);
      }
    }
    for (const declaration of scripts) {
      const existing = mounts.get(declaration.id);
      if (existing) { await existing.binding.publish(next); continue; }
      const element = document.createElement('div'); element.hidden = true;
      element.dataset.originalHelperScript = declaration.id; target.append(element);
      const binding = await mountOriginalCardUi({ document, target: element, value: { scope: next.memoryScope, templates: [declaration] },
        play: next, networkAuthorization: authorization, dispatch: dispatch ?? (() => { throw Error('Helper 宿主写入入口未接入'); }),
        scriptIdentity: { scriptId: declaration.id }, onDiagnostic, onExecution });
      if (closed) { await binding.close(); element.remove(); return; }
      mounts.set(declaration.id, { binding, target: element, signature: signature(declaration) });
    }
  };
  let pending = reconcile(play, networkAuthorization);
  return { ready: pending, publish(next, authorization = networkAuthorization) {
    pending = pending.then(() => reconcile(next, authorization)); return pending;
  }, async close() {
    closed = true;
    try { await pending; } finally {
      await Promise.all([...mounts.values()].map(async mounted => { await mounted.binding.close(); mounted.target.remove(); }));
      mounts.clear();
    }
  } };
}
