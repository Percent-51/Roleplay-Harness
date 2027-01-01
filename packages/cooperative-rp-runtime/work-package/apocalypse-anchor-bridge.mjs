// SPDX-License-Identifier: AGPL-3.0
// Served as bridge.js only on the bundled dossier's anchor lease.
import { createBridge as originalBridge } from './original-bridge.js';

export function createBridge({ onFrame, onStatus }) {
  return originalBridge({ onStatus, onFrame(view, capabilities, changed) {
    const { player, anchor } = view;
    if (!player || !anchor) throw new Error('未取得当前档案身份');
    const uiState = { activeTab:'body', draftNote:'', themeLock:false, themeChoice:'calm', fontSize:'normal',
      mapFilter:'all', ...view.uiState };
    // The original renderer expects these containers. They are view-only:
    // never claim a health reading or write a synthetic fact into the world.
    const aiState = { body_status:{}, body_aftereffects:[], visible_infection:'未记录', ...view.aiState };
    onFrame({ ...view, uiState, aiState }, capabilities, changed);
    document.querySelector('.masthead small').textContent = `${player.name} · ${player.actorId === null ? '外来者' : '本人视角'}`;
    document.getElementById('countdown').textContent = view.location.name;
    document.getElementById('assist-review').hidden = !capabilities.llmAssist;
    document.getElementById('rebirth').hidden = !capabilities.rebirth;
    if (!view.aiState.body_status) document.getElementById('body-slots').textContent = '暂无体感记录';
  } });
}
