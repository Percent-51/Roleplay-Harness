'use strict';
// This isolated world owns heartbeat IPC. Third-party main-world code cannot acknowledge probes.
const { ipcRenderer } = require('electron');
const leaseId = process.argv.find(value => value.startsWith('--rph-author-lease='))?.slice('--rph-author-lease='.length);
const token = process.argv.find(value => value.startsWith('--rph-author-token='))?.slice('--rph-author-token='.length);
if (!leaseId || !token) throw Error('author panel: approved lease missing');
// The isolated world, not a card message, vouches for one user action.
let clicked = false, ready = false, draftPort;
window.addEventListener('click', event => {
  if (event.isTrusted && document.visibilityState === 'visible') clicked = true;
}, true);
window.addEventListener('pagehide', () => { clicked = false; draftPort?.close(); });
ipcRenderer.on('rph-author:ping', (_event, sequence) => ipcRenderer.send('rph-author:pong', leaseId, sequence));
ipcRenderer.on('rph-author:input', (_event, packet) => {
  if (packet?.token !== token) return;
  // rph:theme-mode 与浏览器共用文档内的接收器，不向页面暴露 IPC 或执行样式脚本。
  window.postMessage(packet, '*');
});
window.addEventListener('message', event => {
  const data = event.data;
  if (event.source !== window || data?.token !== token || !['st.author-panel', 'st.panel-size',
    'original-ui:error', 'original-ui:command', 'original-ui:storage', 'original-ui:draft'].includes(data.type)) return;
  if (data.type === 'st.author-panel') {
    if (data.kind === 'fixed-draft') return; // Never accept a page's own assertion of a trusted click.
    if (data.kind === 'ready') ready = true;
    if (data.kind === 'fixed-picker') {
      event.stopImmediatePropagation();
      if (ready || draftPort || !event.isTrusted || event.ports.length !== 1) return;
      draftPort = event.ports[0];
      draftPort.onmessage = ({ data: item }) => {
        if (!ready || document.visibilityState !== 'visible' || !navigator.userActivation?.isActive ||
            item?.kind !== 'result' && !(clicked && ['choice', 'history', 'interaction', 'cancel', 'footer-state'].includes(item?.kind))) return;
        clicked = false;
        ipcRenderer.send('rph-author:output', leaseId, { type: 'st.author-panel', token, kind: 'fixed-draft', item });
      };
      return;
    }
  }
  if (data.type === 'st.author-panel' && data.kind === 'api' && (['setChatMessages', 'triggerSlash'].includes(data.method) ||
      data.method === 'replaceVariables' && data.args?.[1]?.type === 'chat')) {
    data.openingClick = clicked && navigator.userActivation?.isActive === true;
    clicked = false;
  }
  ipcRenderer.send('rph-author:output', leaseId, data);
});
