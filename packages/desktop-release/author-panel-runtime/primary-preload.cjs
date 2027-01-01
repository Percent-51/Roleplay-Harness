'use strict';
const { contextBridge, ipcRenderer } = require('electron');
// Only the main document can report its own one-shot startup state. No page API.
if (typeof process !== 'undefined' && process.isMainFrame && process.argv.includes('--rph-opening')) {
  const report = () => {
    const state = document.documentElement?.dataset.rphStartupState;
    if (state !== 'ready' && state !== 'failed') return;
    window.removeEventListener('rph:startup-state', report);
    document.removeEventListener('DOMContentLoaded', report);
    ipcRenderer.send('rph:startup-state', state);
  };
  window.addEventListener('rph:startup-state', report);
  document.addEventListener('DOMContentLoaded', report, { once: true });
  report();
}
const listeners = new Set();
ipcRenderer.on('rph-author:surface', (_event, packet) => {
  for (const listener of listeners) listener(packet);
});
contextBridge.exposeInMainWorld('roleplayAuthorPanels', Object.freeze({
  setThemeBackground: color => ipcRenderer.send('rph:shell-theme', color),
  create: input => ipcRenderer.invoke('rph-author:create', input),
  deliver: (leaseId, packet) => ipcRenderer.invoke('rph-author:deliver', leaseId, packet),
  release: leaseId => ipcRenderer.invoke('rph-author:release', leaseId),
  subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
}));

const request = method => async input => {
  try { return await ipcRenderer.invoke('rph-candidate:request', method, input); }
  catch {
    const executionId = input?.executionId;
    return { ok: false, error: { code: 'WORKSHOP_TRIAL_UNRESOLVED', ...(executionId && { executionId }) } };
  }
};
contextBridge.exposeInMainWorld('roleplayCandidateTrials', Object.freeze({
  preview: request('preview'), requestRun: request('requestRun'), read: request('read'),
  stop: request('stop'), discard: request('discard'),
}));
