import { createCreatorPanel } from '/creator-ui/panel.mjs';
import { createCreatorClient } from './creator-client.mjs';

(() => {
  'use strict';
  const token = document.querySelector('meta[name="author-token"]')?.content ?? '';
  const root = document.getElementById('creator-panel');
  if (!root || token === '') {
    if (root) root.textContent = '无法加载制作面板：缺少固定入口配置。';
    return;
  }
  try {
    const client = createCreatorClient({ fetchImpl: (input, init) => fetch(input, init), token });
    const panel = createCreatorPanel(root, { client });
    window.__CREATOR_PANEL__ = panel;
    window.addEventListener('pagehide', () => { try { panel.dispose(); } catch { /* page is going away */ } });
  } catch (error) {
    root.textContent = '无法加载制作面板：' + (error?.code ?? 'PANEL_ERROR');
  }
})();
