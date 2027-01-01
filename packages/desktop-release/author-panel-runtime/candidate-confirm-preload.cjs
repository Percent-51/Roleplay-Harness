'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// This window never receives the ordinary author panel or request bridge.
let reading, readyButton, decided = false;
function decide(choice) {
  if (decided) return;
  decided = true;
  ipcRenderer.send('rph-candidate:click', choice);
}
async function read() {
  try {
    const offer = await ipcRenderer.invoke('rph-candidate:offer');
    const button = document.getElementById('candidate-confirm-run');
    if (!offer?.available || !offer.executionId || !button?.disabled || button.tagName !== 'BUTTON')
      throw Error('WORKSHOP_TRIAL_STALE');
    // Freeze the whole offer, including long prompt lists and nested review groups.
    const pending = [offer];
    while (pending.length) {
      const item = pending.pop();
      if (Object.isFrozen(item)) continue;
      Object.freeze(item);
      for (const value of Object.values(item)) if (value && typeof value === 'object') pending.push(value);
    }
    readyButton = button;
    return offer;
  } catch (error) { decide('cancel'); throw error; }
}
contextBridge.exposeInMainWorld('roleplayCandidateConfirmation', Object.freeze({ readOffer: () => reading ??= read() }));
window.addEventListener('click', event => {
  if (!event.isTrusted || decided || window !== window.top || document.visibilityState !== 'visible') return;
  const button = event.target?.closest?.('button');
  if (!button || button.matches(':disabled') || button !== document.getElementById(button.id)) return;
  if (button.id === 'candidate-confirm-cancel') decide('cancel');
  if (button.id === 'candidate-confirm-run' && button === readyButton) decide('run');
}, true);
