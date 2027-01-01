// Living-World 通用标准作品包本地客户端试玩台（零第三方依赖）：
// - 全宽客户端聊天页（SSE 实时流式打字机 + 阶段进度提示 + SQLite 持久化 + 全局预设切换 + 轮回重置）
// - 作品原生 UI 挂载（支持 floating 悬浮球浮窗、side 可折叠侧边抽屉，以及单文件 htmlFile / 多文件 entryFile）
// - 四口 v1：存档与回执、声明动作、独立辅助模型、剧情与屏幕投影
// 启动示例：
//   node packages/cooperative-rp-runtime/work-package/ui-preview-server.mjs --work waterworld --mode live --model anzhiyu/deepseek-v4.1-flash-1017 --port 4321

import http from 'node:http';
import { openSqlite, sqliteFilename } from '../../storage-port/sqlite-file.mjs';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  compileLwWork,
  BUILTIN_LW_PRESETS,
  normalizeLwPreset,
} from '../team-engine/index.mjs';
import { initialState, migrateState } from '../works/packages/yunyang/ui/app/engine/state.js';
import { ensureDaily, fallbackTasks, applyDailyTasks } from '../works/packages/yunyang/ui/app/engine/daily.js';
import { claimWishReward } from '../works/packages/yunyang/ui/app/engine/wishes.js';
import { checkBusinessData } from '../works/packages/yunyang/ui/app/lw-save-store.js';
import { settleOps } from '../works/packages/yunyang/ui/app/engine/ops.js';
import { createLwPackageHostAdapter } from './desktop-host-adapter.mjs';
import { randomUUID } from 'node:crypto';
import { createMagpieTeamBackend } from '../team-engine/magpie-backend.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGES_DIR = resolve(HERE, '../works/packages');

const WORKS = {
  waterworld: resolve(PACKAGES_DIR, 'waterworld/work.json'),
  yunyang: resolve(PACKAGES_DIR, 'yunyang/work.json'),
  apocalypse: resolve(PACKAGES_DIR, 'apocalypse/work.json'),
};

const DEFAULT_PRESET_BY_WORK = {
  waterworld: 'lw-cinematic-adventure',
  yunyang: 'lw-balanced',
  apocalypse: 'lw-hardcore-realism',
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function createDemoMockBackend(work) {
  return {
    async call({ role, messages }) {
      if (role === 'assist') return { text: '本地辅助模型演示：' + messages.at(-1).content };
      const last = JSON.parse(messages[messages.length - 1].content || '{}');
      if (role === 'host') {
        const present = (last.present ?? []).map(p => p.id ?? p).slice(0, 1);
        return {
          text: JSON.stringify({
            tier: 'standard',
            intentSummary: String(last.playerInput ?? '').slice(0, 60),
            targetActorIds: present,
            estimatedMinutes: 8,
          }),
        };
      }
      if (role === 'arbiter') {
        const act = last.actionCandidate;
        const ok = act ? act.ok !== false : true;
        return {
          text: JSON.stringify({
            outcome: ok ? 'succeed' : 'blocked',
            ruling: act
              ? (ok ? act.receipt : act.reason)
              : `（本地演示回执）已收到你的行动与面板回传：${String(last.playerInput ?? '').slice(0, 80)}`,
            advanceMinutes: 10,
            approveAction: ok,
          }),
        };
      }
      if (role === 'actor') {
        return {
          text: JSON.stringify({
            stance: 'neutral',
            innerThought: '本地 0 成本 UI 演示模式',
            spoken: '好，我听到了，按眼下的情况先这么办吧。',
            action: '抬眼看你一下，继续忙手里的事',
          }),
        };
      }
      return {
        text: JSON.stringify({
          note: `本地预览记录：${String(last.playerInput ?? '').slice(0, 50)}`,
        }),
      };
    },
    async *stream({ messages }) {
      const last = JSON.parse(messages[messages.length - 1].content || '{}');
      const parts = [];
      if (last.appliedAction?.receipt) parts.push(`【硬账回执】${last.appliedAction.receipt}`);
      if (last.blockedAction?.reason) parts.push(`【前置拦截】${last.blockedAction.reason}`);
      if (last.uiReport) parts.push(`【已承接面板回传】\n${typeof last.uiReport === 'string' ? last.uiReport : (last.uiReport.summary || JSON.stringify(last.uiReport).slice(0, 200))}`);
      parts.push(`（本地 0 模型 UI 试玩模式 · ${work.manifest.title}）你位于「${last.locationId}」，本轮交互已按标准三通道落盘，面板数值已同步刷新。`);
      const full = parts.join('\n\n');
      for (let i = 0; i < full.length; i += 24) {
        yield { type: 'delta', text: full.slice(i, i + 24) };
      }
      yield { type: 'finish', finishReason: 'stop' };
    },
  };
}

export function buildTemplateSrcdoc(template) {
  const safeCss = String(template?.css ?? '').replace(/<\/style/gi, '<\\/style');
  const safeJs = String(template?.script ?? '').replace(/<\/script/gi, '<\\/script');
  const rawHtml = String(template?.html ?? '');
  if (/^\s*<!doctype\s+html|^\s*<html[\s>]/i.test(rawHtml)) {
    let out = rawHtml;
    if (safeCss.trim()) out = out.replace(/<\/head>/i, `<style>${safeCss}</style>\n</head>`);
    if (safeJs.trim()) out = out.replace(/<\/body>/i, `<script>${safeJs}</script>\n</body>`);
    return out;
  }
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${String(template?.title ?? 'LW Panel').replace(/</g, '&lt;')}</title>
<style>${safeCss}</style>
</head>
<body>
${rawHtml}
<script>${safeJs}</script>
</body>
</html>`;
}

function renderHostHtml({ workKey, openingId, presetId, mode, model, openings, panelSrc, panelTitle, placement, panelWidth }) {
  const openingOpts = openings.map(o => `<option value="${o.id}" ${o.id === openingId ? 'selected' : ''}>${o.label}</option>`).join('');
  const presetOpts = BUILTIN_LW_PRESETS.map(p => `<option value="${p.id}" ${p.id === presetId ? 'selected' : ''}>${p.name}</option>`).join('');
  const isFloating = placement === 'floating';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>Living-World 客户端预览 · ${panelTitle}</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; background: #0f172a; color: #e2e8f0; overflow: hidden; }
  .shell { position: relative; display: flex; height: 100vh; width: 100vw; }
  .chat-col { flex: 1; min-width: 0; display: flex; flex-direction: column; background: #0f172a; }
  .topbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 9px 14px; background: #1e293b; border-bottom: 1px solid rgba(148,163,184,0.2); font-size: 12.5px; }
  .topbar-controls { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .topbar select { background: #0f172a; color: #e2e8f0; border: 1px solid rgba(148,163,184,0.3); border-radius: 7px; padding: 4px 8px; max-width: 170px; font-size: 12px; }
  .top-btn { padding: 4px 10px; border-radius: 7px; border: 1px solid rgba(148,163,184,0.32); background: rgba(15,23,42,0.7); color: #cbd5e1; font-size: 12px; cursor: pointer; white-space: nowrap; }
  .top-btn.is-primary { border-color: rgba(56,189,248,0.45); background: rgba(56,189,248,0.14); color: #bae6fd; font-weight: 600; }
  .mode-pill { padding: 2px 7px; border-radius: 999px; font-size: 11px; background: ${mode === 'live' ? 'rgba(52,211,153,0.16)' : 'rgba(148,163,184,0.16)'}; color: ${mode === 'live' ? '#6ee7b7' : '#94a3b8'}; }
  .story { flex: 1; overflow-y: auto; padding: 18px 22px; display: flex; flex-direction: column; gap: 12px; max-width: 920px; width: 100%; margin: 0 auto; scrollbar-width: thin; scrollbar-color: rgba(148,163,184,0.35) transparent; }
  .story::-webkit-scrollbar { width: 7px; }
  .story::-webkit-scrollbar-track { background: transparent; }
  .story::-webkit-scrollbar-thumb { background: rgba(148,163,184,0.32); border-radius: 999px; }
  .msg { max-width: 86%; padding: 11px 15px; border-radius: 13px; line-height: 1.72; white-space: pre-wrap; font-size: 14px; }
  .msg.user { align-self: flex-end; background: #1d4ed8; color: #eff6ff; }
  .msg.ai { align-self: flex-start; background: #1e293b; border: 1px solid rgba(148,163,184,0.2); color: #f1f5f9; }
  .msg.sys { align-self: center; background: rgba(56,189,248,0.1); border: 1px solid rgba(56,189,248,0.25); color: #bae6fd; font-size: 12px; padding: 6px 12px; }
  .status-bar { max-width: 920px; width: 100%; margin: 0 auto; padding: 4px 22px 0; font-size: 12px; color: #7dd3fc; min-height: 20px; }
  .pending-strip { max-width: 920px; width: 100%; margin: 0 auto; padding: 4px 22px 0; font-size: 12px; color: #f9a8d4; }
  .composer-wrap { border-top: 1px solid rgba(148,163,184,0.2); background: #1e293b; padding: 10px 16px; }
  .composer { display: flex; gap: 8px; max-width: 920px; margin: 0 auto; }
  .composer input { flex: 1; min-width: 0; padding: 10px 13px; border-radius: 10px; border: 1px solid rgba(148,163,184,0.3); background: #0f172a; color: #f8fafc; font-size: 14px; }
  .composer button { flex-shrink: 0; padding: 10px 18px; border-radius: 10px; border: none; background: #38bdf8; color: #0f172a; font-weight: 700; cursor: pointer; white-space: nowrap; }
  .composer button:disabled { opacity: 0.5; cursor: not-allowed; }

  .side-drawer { width: min(${panelWidth}px, 52vw); flex-shrink: 0; border-left: 1px solid rgba(148,163,184,0.22); background: #020617; display: flex; flex-direction: column; transition: width 0.2s ease, opacity 0.2s ease; }
  .side-drawer.is-collapsed { width: 0; border-left: none; overflow: hidden; opacity: 0; pointer-events: none; }
  .side-drawer iframe { flex: 1; width: 100%; border: none; }
  @media (max-width: 860px) {
    .side-drawer { position: fixed; top: 48px; right: 0; bottom: 0; width: min(${panelWidth}px, 94vw); z-index: 30; box-shadow: -12px 0 36px rgba(0,0,0,0.55); }
    .side-drawer.is-collapsed { width: 0; }
  }

  .float-shell {
    position: fixed;
    top: 52px;
    right: 86px;
    bottom: 68px;
    width: 372px;
    z-index: 40;
    transition: transform 0.2s ease, opacity 0.2s ease;
    transform-origin: bottom right;
  }
  .float-shell.is-hidden {
    opacity: 0;
    transform: translateY(18px) scale(0.95);
    pointer-events: none;
  }
  .float-shell iframe { width: 100%; height: 100%; border: none; background: transparent; }
  .float-ball {
    position: fixed;
    right: 22px;
    bottom: 74px;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    border: 2px solid rgba(255,255,255,0.28);
    background: linear-gradient(135deg, #f497b6, #d95f85);
    color: #fff;
    font-size: 24px;
    display: grid;
    place-items: center;
    cursor: pointer;
    box-shadow: 0 10px 26px rgba(217, 95, 133, 0.42);
    z-index: 45;
  }
  .float-ball:hover { transform: scale(1.05); }
  .float-badge {
    position: absolute;
    top: -4px;
    right: -4px;
    min-width: 20px;
    height: 20px;
    padding: 0 5px;
    border-radius: 999px;
    background: #ef4444;
    color: #fff;
    font-size: 11px;
    font-weight: 700;
    display: grid;
    place-items: center;
  }
  .float-badge[hidden] { display: none; }
</style>
</head>
<body>
<div class="shell">
  <section class="chat-col">
    <div class="topbar">
      <div style="display:flex;align-items:center;gap:8px">
        <strong>Living-World 客户端</strong>
        <span class="mode-pill">${mode === 'live' ? `实机 · ${model}` : '本地预览'}</span>
      </div>
      <div class="topbar-controls">
        <select id="workSel" title="切换作品">
          <option value="waterworld" ${workKey === 'waterworld' ? 'selected' : ''}>疯狂水世界</option>
          <option value="yunyang" ${workKey === 'yunyang' ? 'selected' : ''}>云养·同城十六人</option>
        </select>
        ${openings.length > 1 ? `<select id="openingSel" title="切换开局">${openingOpts}</select>` : ''}
        <select id="presetSel" title="全局预设">${presetOpts}</select>
        <button class="top-btn" id="rebirthBtn" type="button" title="重置并进入下一周目">轮回重开</button>
        <button class="top-btn is-primary" id="panelToggleBtn" type="button">${isFloating ? '📱 打开/收起手机' : '⚓ 收起/展开面板'}</button>
      </div>
    </div>
    <div class="story" id="story"></div>
    <div class="status-bar" id="statusBar"></div>
    <div class="pending-strip" id="pendingStrip" hidden></div>
    <div class="composer-wrap">
      <form class="composer" id="form">
        <input id="input" type="text" placeholder="在客户端聊天框输入你的行动或对话（面板中暂存的台账会自动随本轮带入引擎）…" />
        <button type="submit" id="sendBtn">发送</button>
      </form>
    </div>
  </section>

  ${isFloating
    ? `<div class="float-shell is-hidden" id="floatShell">
         <iframe sandbox="allow-scripts allow-downloads" id="panelFrame" src="${panelSrc}" title="${panelTitle}" allowtransparency="true"></iframe>
       </div>
       <button class="float-ball" id="floatBall" type="button" title="打开/收起云养手机" aria-label="打开/收起云养手机">
         <span>📱</span>
         <span class="float-badge" id="floatBadge" hidden>0</span>
       </button>`
    : `<aside class="side-drawer" id="sideDrawer">
         <iframe sandbox="allow-scripts allow-downloads" id="panelFrame" src="${panelSrc}" title="${panelTitle}"></iframe>
       </aside>`}
</div>
<script>
  const story = document.getElementById('story');
  const frameEl = document.getElementById('panelFrame');
  const sendBtn = document.getElementById('sendBtn');
  const inputEl = document.getElementById('input');
  const statusBar = document.getElementById('statusBar');
  const pendingStrip = document.getElementById('pendingStrip');
  const floatShell = document.getElementById('floatShell');
  const floatBall = document.getElementById('floatBall');
  const floatBadge = document.getElementById('floatBadge');
  const sideDrawer = document.getElementById('sideDrawer');
  const panelToggleBtn = document.getElementById('panelToggleBtn');
  let turnBusy = false;
  let lastFrame = null;

  function togglePanel() {
    if (floatShell) floatShell.classList.toggle('is-hidden');
    else if (sideDrawer) sideDrawer.classList.toggle('is-collapsed');
  }
  panelToggleBtn?.addEventListener('click', togglePanel);
  floatBall?.addEventListener('click', togglePanel);

  function addMsg(role, text) {
    const div = document.createElement('div');
    div.className = 'msg ' + role;
    div.textContent = text;
    story.appendChild(div);
    story.scrollTop = story.scrollHeight;
    return div;
  }

  function setStatus(txt) {
    if (statusBar) statusBar.textContent = txt || '';
  }

  function updatePendingIndicator(frame) {
    const opsCount = Array.isArray(frame?.uiState?.queuedOps) ? frame.uiState.queuedOps.length : 0;
    const hasPending = opsCount > 0 || Boolean(frame?.pendingUiReport);
    if (floatBadge) {
      floatBadge.textContent = String(opsCount || 1);
      floatBadge.hidden = !hasPending;
    }
    if (pendingStrip) {
      if (hasPending) {
        pendingStrip.textContent = opsCount > 0
          ? '📋 手机已 0 模型暂存 ' + opsCount + ' 项操作，在下方聊天框发送下一句话时将自动随本轮带入引擎。'
          : '📋 面板已有静默暂存的待回传状态，将在下一回合自动带入引擎。';
        pendingStrip.hidden = false;
      } else {
        pendingStrip.hidden = true;
      }
    }
  }

  function pushFrame(frame) {
    lastFrame = frame;
    updatePendingIndicator(frame);
    frameEl.contentWindow?.postMessage({ type: 'lw:frame', frame, hostCapabilities: { immediateAction: true, llmAssist: true, ack: true } }, '*');
  }

  function broadcastBusy(busy) {
    frameEl.contentWindow?.postMessage({ type: 'lw:busy', busy: Boolean(busy) }, '*');
  }

  async function refreshFrame(rebuildHistory = true) {
    const res = await fetch('/api/frame');
    const data = await res.json();
    if (rebuildHistory) {
      story.innerHTML = '';
      if (data.openingSummary) addMsg('ai', data.openingSummary);
      for (const h of data.history || []) {
        if (h.inputText) addMsg('user', h.inputText);
        if (h.narrativeText) addMsg('ai', h.narrativeText);
      }
    }
    pushFrame(data.frame);
  }

  async function runTurn(payload) {
    if (turnBusy) return;
    turnBusy = true;
    sendBtn.disabled = true;
    broadcastBusy(true);
    setStatus('⏳ 主持分诊与判官/演员协作中…');
    try {
      let displayInput = payload.inputText || '';
      if (!displayInput && payload.uiAction?.actionId) {
        const matched = (lastFrame?.actions || []).find(a => a.id === payload.uiAction.actionId);
        displayInput = matched ? ('我尝试执行「' + matched.title + '」') : ('执行动作：' + payload.uiAction.actionId);
      }
      if (displayInput) addMsg('user', displayInput);
      const aiMsgEl = addMsg('ai', '');
      let sawDelta = false;
      const res = await fetch('/api/play-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, fromPanel: true, binding: lastFrame?.binding }),
      });
      if (!res.ok || !res.body) {
        const errTxt = await res.text().catch(() => String(res.status));
        aiMsgEl.textContent = '【错误】' + errTxt;
        setStatus('');
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\\n');
        buf = lines.pop() ?? '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const evt = JSON.parse(line.slice(5).trim());
          if (evt.type === 'stage') {
            setStatus('⏳ ' + evt.label);
          } else if (evt.type === 'delta') {
            if (!sawDelta) {
              sawDelta = true;
              setStatus('✍️ 主笔流式成文中…');
            }
            aiMsgEl.textContent += evt.text;
            story.scrollTop = story.scrollHeight;
          } else if (evt.type === 'replaced') {
            aiMsgEl.textContent = evt.text;
          } else if (evt.type === 'foreground_done') {
            if (evt.text) aiMsgEl.textContent = evt.text;
            if (evt.frame) pushFrame(evt.frame);
            setStatus('✓ 正文落盘，后台场记同步中…');
          } else if (evt.type === 'chronicler_done') {
            if (evt.frame) pushFrame(evt.frame);
            setStatus('');
          } else if (evt.type === 'error') {
            aiMsgEl.textContent = (aiMsgEl.textContent ? aiMsgEl.textContent + '\\n\\n' : '') + '【错误】' + evt.error;
            setStatus('');
          }
        }
      }
    } finally {
      turnBusy = false;
      sendBtn.disabled = false;
      broadcastBusy(false);
    }
  }

  frameEl.addEventListener('load', () => refreshFrame(true));

  window.addEventListener('message', async evt => {
    if (evt.source !== frameEl.contentWindow) return;
    const msg = evt.data;
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'lw:ready') { await refreshFrame(false); return; }
    const routes = { 'lw:saveUiState': ['/api/save-ui', 'lw:saveUiStateResult'],
      'lw:runImmediateAction': ['/api/immediate-action', 'lw:actionResult'],
      'lw:llmAssist': ['/api/llm-assist', 'lw:llmAssistResult'], 'lw:llmCancel': ['/api/llm-cancel', 'lw:llmCancelResult'] };
    if (routes[msg.type]) {
      const [url, resultType] = routes[msg.type];
      const payload = { ...msg.payload, binding: lastFrame?.binding, fromPanel: true };
      if (!payload.requestId) return;
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const data = await res.json();
        frameEl.contentWindow?.postMessage({ type: resultType, ...data, requestId: payload.requestId }, '*');
        if (data.frame) pushFrame(data.frame);
      } catch (error) {
        frameEl.contentWindow?.postMessage({ type: resultType, requestId: payload.requestId, ok: false, error: { message: error.message } }, '*');
      }
    } else if (msg.type === 'lw:triggerAction') {
      await runTurn({ uiAction: { actionId: msg.payload?.actionId, input: msg.payload?.input }, inputText: msg.payload?.inputText || '' });
    } else if (msg.type === 'lw:commitTurn') {
      await runTurn({ inputText: msg.payload?.inputText || '', uiCommit: msg.payload?.uiCommit, uiAction: msg.payload?.uiAction });
    } else if (msg.type === 'lw:rebirth') {
      const res = await fetch('/api/rebirth', { method: 'POST' });
      const data = await res.json();
      if (data.ok) await refreshFrame(true);
    } else if (msg.type === 'lw:switchOpening' && msg.payload?.openingId) {
      navigateWith({ opening: msg.payload.openingId });
    }
  });

  document.getElementById('form').addEventListener('submit', async e => {
    e.preventDefault();
    const txt = inputEl.value.trim();
    if (!txt || turnBusy) return;
    inputEl.value = '';
    await runTurn({
      inputText: txt,
      uiCommit: { uiStatePatch: { queuedOps: [], pendingSummaries: [], pendingSensoryNotices: [] } },
    });
  });

  document.getElementById('rebirthBtn')?.addEventListener('click', async () => {
    if (turnBusy) return;
    const res = await fetch('/api/rebirth', { method: 'POST' });
    const data = await res.json();
    if (data.ok) {
      await refreshFrame(true);
      addMsg('sys', '已开启第 ' + data.cycle + ' 周目（轮回重置完成）。');
    }
  });

  function navigateWith(patch) {
    const params = new URLSearchParams(location.search);
    const work = patch.work ?? document.getElementById('workSel').value;
    params.set('work', work);
    if (patch.opening !== undefined) {
      if (patch.opening) params.set('opening', patch.opening);
      else params.delete('opening');
    }
    if (patch.preset !== undefined) {
      if (patch.preset) params.set('preset', patch.preset);
      else params.delete('preset');
    }
    location.href = '/?' + params.toString();
  }

  document.getElementById('workSel').addEventListener('change', e => navigateWith({ work: e.target.value, opening: '' }));
  document.getElementById('openingSel')?.addEventListener('change', e => navigateWith({ opening: e.target.value }));
  document.getElementById('presetSel')?.addEventListener('change', e => navigateWith({ preset: e.target.value }));
</script>
</body>
</html>`;
}

export function createUiPreviewServer({
  workKey = 'waterworld',
  openingId = null,
  presetId = null,
  mode = 'mock',
  model = 'anzhiyu/deepseek-v4.1-flash-1017',
  dbDir = null,
} = {}) {
  let active = null;

  function bootSession(nextWorkKey, nextOpeningId = null, nextPresetId = null) {
    if (active?.host) active.host.close();
    const key = WORKS[nextWorkKey] ? nextWorkKey : 'waterworld';
    const work = compileLwWork(WORKS[key], nextOpeningId ? { openingId: nextOpeningId } : {});
    const effPresetId = nextPresetId || DEFAULT_PRESET_BY_WORK[key] || 'lw-balanced';
    const basePreset = BUILTIN_LW_PRESETS.find(p => p.id === effPresetId) || BUILTIN_LW_PRESETS[0];
    const preset = normalizeLwPreset({
      ...basePreset,
      tuning: { ...basePreset.tuning, jsonObjectMode: true },
    });
    const backend = mode === 'live'
      ? createMagpieTeamBackend({ model, maxConcurrency: 2, requestTimeoutMs: 120_000, streamIdleTimeoutMs: 60_000 })
      : createDemoMockBackend(work);
    // 沿用旧试玩台的存档：生成事务一致的 SQLite 快照，原文件仍可恢复。
    if (dbDir) {
      const legacyFile = join(dbDir, key + '-' + work.opening.id + '.sqlite');
      const standardDir = join(dbDir, 'native', 'lw-packages', work.manifest.id);
      const standardFile = join(standardDir, 'main--' + work.opening.id + '.sqlite');
      if (existsSync(legacyFile) && !existsSync(standardFile)) {
        mkdirSync(standardDir, { recursive: true });
        const legacy = openSqlite(legacyFile, { readOnly: true });
        try { legacy.prepare('VACUUM INTO ?').run(sqliteFilename(standardFile)); } finally { legacy.close(); }
      }
    }
    const host = createLwPackageHostAdapter({ workSource: WORKS[key], openingId: work.opening.id,
      dataRoot: dbDir, backend, readActivePreset: () => preset });
    active = { workKey: key, openingId: work.opening.id, presetId: basePreset.id, work, host, mountId: randomUUID() };
    return active;
  }

  bootSession(workKey, openingId, presetId);

  const readBody = req => new Promise((resolveBody, rejectBody) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      try { resolveBody(raw ? JSON.parse(raw) : {}); } catch (err) { rejectBody(err); }
    });
    req.on('error', rejectBody);
  });

  function readFrame() {
    const snap = active.host.snapshot();
    const latestNarrative = snap.messages.findLast(message => message.role === 'assistant' && message.turnNumber > 0)?.text || '';
    return { ...snap.lwFrame, latestNarrative, uiRevision: snap.lwFrame.binding.uiRevision, hostCapabilities: { immediateAction: true, llmAssist: true, ack: true },
      binding: { ...snap.lwFrame.binding, workId: snap.workId, sessionId: snap.sessionId, openingId: snap.opening.id, branchId: snap.branchId, mountId: active.mountId } };
  }
  function assertBinding(body) {
    const binding = readFrame().binding;
    if (body.binding && ['workId', 'sessionId', 'openingId', 'branchId', 'mountId'].some(key => body.binding[key] !== binding[key])) {
      throw Object.assign(new Error('存档绑定已改变，请以最新面板状态为准'), { code: 'UI_BINDING_STALE' });
    }
  }
  function untrustedReport(report) {
    if (!report || typeof report !== 'object') return report;
    if (Array.isArray(report)) return report.map(untrustedReport);
    return Object.fromEntries(Object.entries(report).filter(([key]) => key !== 'actorSensoryNotices')
      .map(([key, value]) => [key, untrustedReport(value)]));
  }
  function panelTurnCommit(body) {
    if (!body.fromPanel || !body.uiCommit) return body.uiCommit;
    if (body.uiCommit.ledgerDelta || body.uiCommit.ledgerSet) {
      throw Object.assign(new Error('面板不能在剧情提交中直接改账，请使用声明动作'), { code: 'ACTION_FORBIDDEN' });
    }
    checkBusinessData(body.uiCommit.uiStatePatch);
    checkBusinessData(body.uiCommit.uiStateReplace);
    return { ...body.uiCommit, report: untrustedReport(body.uiCommit.report) };
  }
  function panelSavePayload(body) {
    checkBusinessData(body.patch);
    if (!body.fromPanel) return body; // 直接 HTTP 调用是本地开发者的受信入口。
    const report = body.pendingReport;
    const payload = { ...body, pendingReport: untrustedReport(report) };
    if (active.workKey !== 'yunyang') {
      if (body.ledgerChanges) throw Object.assign(new Error('该面板不能直接修改硬账，请使用声明动作'), { code: 'ACTION_FORBIDDEN' });
      return payload;
    }
    const ops = report?.source === 'yunyang_phone_os' ? report.ops : null;
    const wish = report?.source === 'yunyang_phone_wish';
    if (!Array.isArray(ops) && !wish) {
      if (body.ledgerChanges) throw Object.assign(new Error('缺少可核对的手机操作，请使用声明动作'), { code: 'ACTION_FORBIDDEN' });
      return payload;
    }
    const frame = readFrame();
    const stored = frame.uiState.phoneStorage?.yy_state;
    const state = migrateState(stored ? JSON.parse(stored) : initialState(frame.hardLedger.opening_id));
    const fields = { action_points: 'action_points', wealth_points: 'wealth_points', stamina: 'stamina', app_affinity: 'affinity', app_trust: 'trust' };
    for (const [ledger, field] of Object.entries(fields)) state[field] = frame.hardLedger[ledger];
    for (const [ledger, dim] of Object.entries({ dim_de: '德', dim_zhi: '智', dim_ti: '体', dim_mei: '美', dim_lao: '劳' })) state.dims[dim] = frame.hardLedger[ledger];
    const day = Math.floor(frame.time / 1440);
    const date = new Date(2026, 7, 5 + day);
    state.current_date = state.story_date = (date.getMonth() + 1) + '-' + String(date.getDate()).padStart(2, '0');
    state.current_time = String(Math.floor(frame.time % 1440 / 60)).padStart(2, '0') + ':' + String(frame.time % 60).padStart(2, '0');
    for (const key of ['daily', 'gift_log', 'current_outfit', 'touch_today', 'trust_day']) {
      if (frame.uiState[key] != null) state[key] = structuredClone(frame.uiState[key]);
    }
    ensureDaily(state);
    if (!state.daily?.tasks?.length) applyDailyTasks(state, fallbackTasks(state));
    const before = structuredClone(state);
    let results;
    if (wish) {
      const result = claimWishReward(state, report.wishId, report.stage);
      if (!result.ok) throw Object.assign(new Error(result.message), { code: 'PHONE_WISH_REJECTED' });
      results = [];
    } else results = settleOps(state, ops);
    const delta = {};
    for (const [ledger, field] of Object.entries(fields)) {
      const diff = Math.round(state[field] - before[field]); if (diff) delta[ledger] = diff;
    }
    for (const [ledger, dim] of Object.entries({ dim_de: '德', dim_zhi: '智', dim_ti: '体', dim_mei: '美', dim_lao: '劳' })) {
      const diff = Math.round(state.dims[dim] - before.dims[dim]); if (diff) delta[ledger] = diff;
    }
    if (JSON.stringify(Object.entries(delta).sort()) !== JSON.stringify(Object.entries(body.ledgerChanges?.delta || {}).sort()) || body.ledgerChanges?.set) {
      throw Object.assign(new Error('手机操作结算与当前存档不一致，请等待最新状态同步'), { code: 'PHONE_SETTLEMENT_CONFLICT' });
    }
    const textByType = {
      touch: '你刚才忽然感觉身上某处像被人轻触了一下，回头看四周却并没有人朝你伸手，心里一阵莫名发紧。',
      gift: '你手边刚才不知怎么多出了一件来历不明的小物件，四周没人承认放过它，你完全不知道是谁留下的。',
      mind: '你脑海里刚才忽然极其清晰地响起一句陌生的低语，可周围根本没有人在对你说话，你一时分不清是不是幻听。',
      wardrobe: '你低头猛地发现自己身上的穿着竟和片刻前不一样了，完全想不起什么时候换过，心里一阵发毛。',
    };
    payload.pendingReport.actorSensoryNotices = results.filter(r => r.status !== 'rejected' && textByType[r.op?.type])
      .map(r => ({ targetActorIds: ['heroine_' + state.heroine_id], text: textByType[r.op.type] }));
    payload.ledgerChanges = Object.keys(delta).length ? { delta } : null;
    payload.patch = { ...body.patch };
    for (const key of ['daily', 'gift_log', 'current_outfit', 'touch_today', 'trust_day']) payload.patch[key] = state[key] ?? null;
    return payload;
  }
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/') {
        const qWork = url.searchParams.get('work');
        const qOpen = url.searchParams.get('opening');
        const qPreset = url.searchParams.get('preset');
        const wantWork = qWork && WORKS[qWork] ? qWork : active.workKey;
        const wantOpen = qOpen || (wantWork === active.workKey ? active.openingId : null);
        const wantPreset = qPreset || (wantWork === active.workKey ? active.presetId : DEFAULT_PRESET_BY_WORK[wantWork]);
        if (wantWork !== active.workKey || (wantOpen && wantOpen !== active.openingId) || wantPreset !== active.presetId) {
          bootSession(wantWork, wantOpen, wantPreset);
        }
        const tpl = active.work.ui?.templates?.[0];
        const panelSrc = tpl?.entryFile
          ? `/api/work-assets/${tpl.entryFile.replace(/^\/+/, '')}`
          : '/api/panel';
        const panelWidth = active.workKey === 'waterworld' ? 540 : 420;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderHostHtml({
          workKey: active.workKey,
          openingId: active.openingId,
          presetId: active.presetId,
          mode,
          model,
          openings: active.work.openings,
          panelSrc,
          panelTitle: tpl?.title || active.work.manifest.title,
          placement: tpl?.placement || 'side',
          panelWidth,
        }));
        return;
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/work-assets/')) {
        const workBaseDir = dirname(WORKS[active.workKey]);
        const rel = decodeURIComponent(url.pathname.slice('/api/work-assets/'.length));
        const target = resolve(workBaseDir, rel);
        if (!target.startsWith(workBaseDir + sep) || !existsSync(target) || !statSync(target).isFile()) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        const mime = MIME_TYPES[extname(target).toLowerCase()] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': mime, 'Access-Control-Allow-Origin': '*' });
        res.end(readFileSync(target));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/panel') {
        const tpl = active.work.ui?.templates?.[0];
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(tpl ? buildTemplateSrcdoc(tpl) : '<html><body>该作品暂未配置 UI 模板</body></html>');
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/frame') {
        const snap = active.host.snapshot();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          openingSummary: active.work.opening.playerOpening || active.work.opening.summary,
          history: snap.messages.filter(m => m.role === 'assistant' || m.role === 'user').map(m => m.role === 'user' ? { inputText: m.text } : { narrativeText: m.text }),
          frame: readFrame(),
        }));
        return;
      }
      if (req.method === 'POST' && ['/api/immediate-action', '/api/llm-assist', '/api/llm-cancel'].includes(url.pathname)) {
        const body = await readBody(req);
        const binding = active;
        assertBinding(body);
        const result = url.pathname === '/api/immediate-action' ? binding.host.executeImmediateAction(body)
          : url.pathname === '/api/llm-assist' ? await binding.host.assistLlm(body) : binding.host.cancelAssistLlm(body);
        if (binding !== active) throw Object.assign(new Error('存档绑定已改变，旧结果已取消'), { code: 'ASSIST_LLM_STALE' });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ...result, ok: true, requestId: body.requestId ?? result.requestId, frame: readFrame() }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/save-ui') {
        const body = await readBody(req);
        assertBinding(body);
        const saved = await active.host.action({ actionId: 'lw:saveUiState', payload: panelSavePayload(body) });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, uiRevision: saved.uiRevision, ledgerChanges: saved.ledgerChanges, receiptId: saved.receiptId, requestId: body.requestId, frame: readFrame() }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/rebirth') {
        const rb = await active.host.action({ actionId: 'lw:rebirth' });
        active.mountId = randomUUID();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, cycle: rb.cycle, frame: readFrame() }));
        return;
      }
      if (req.method === 'POST' && (url.pathname === '/api/play' || url.pathname === '/api/turn')) {
        const body = await readBody(req);
        const turn = await active.host.send({
          text: body.inputText || '',
          ...(body.uiAction ? { uiAction: body.uiAction } : {}),
          ...(body.uiCommit ? { uiCommit: panelTurnCommit(body) } : {}),
        });
        await turn.chronicler;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, text: turn.text, frame: readFrame() }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/play-stream') {
        const body = await readBody(req);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        const emit = obj => {
          if (!res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`);
        };
        try {
          const turn = await active.host.send({
            text: body.inputText || '',
            ...(body.uiAction ? { uiAction: body.uiAction } : {}),
            ...(body.uiCommit ? { uiCommit: panelTurnCommit(body) } : {}),
            onDelta: ({ text }) => emit({ type: 'delta', text }),
            onEvent: evt => {
              if (evt?.type === 'resolved') emit({ type: 'stage', label: '主持分诊中…' });
              else if (evt?.type === 'host.done') emit({ type: 'stage', label: '判官裁决与演员入戏中…' });
              else if (evt?.type === 'arbiter.done') emit({ type: 'stage', label: '在场人物独立入戏中…' });
              else if (evt?.type === 'actors.done') emit({ type: 'stage', label: '主笔流式成文中…' });
              else if (evt?.type === 'narrative.replaced') emit({ type: 'replaced', text: evt.text });
            },
          });
          emit({ type: 'foreground_done', text: turn.text, frame: readFrame() });
          await turn.chronicler;
          emit({ type: 'chronicler_done', frame: readFrame() });
        } catch (err) {
          emit({ type: 'error', error: String(err?.message ?? err) });
        } finally {
          if (!res.writableEnded) res.end();
        }
        return;
      }
      res.writeHead(404);
      res.end('Not Found');
    } catch (err) {
      const conflict = /CONFLICT|STALE/.test(err.code || '');
      res.writeHead(conflict ? 409 : 400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: { code: err.code || 'PREVIEW_REQUEST_FAILED', message: String(err.message || err) }, frame: readFrame() }));
    }
  });

  server.on('close', () => {
    active?.host?.close();
  });
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const getArg = (flag, fallback) => {
    const idx = args.indexOf(flag);
    return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
  };
  const port = Number(getArg('--port', '4321'));
  const workKey = getArg('--work', 'waterworld');
  const openingId = getArg('--opening', null);
  const presetId = getArg('--preset', null);
  const mode = getArg('--mode', 'mock');
  const model = getArg('--model', 'anzhiyu/deepseek-v4.1-flash-1017');
  const dbDir = getArg('--dbDir', null);
  if (args.includes('--fresh') && dbDir) {
    try { rmSync(dbDir, { recursive: true, force: true }); } catch { /* noop */ }
  }
  const srv = createUiPreviewServer({ workKey, openingId, presetId, mode, model, dbDir });
  srv.listen(port, '127.0.0.1', () => {
    console.log(`Living-World 客户端预览已就绪：http://127.0.0.1:${port}/?work=${workKey}${openingId ? `&opening=${openingId}` : ''}（模式：${mode}${dbDir ? `，存档目录：${dbDir}` : ''}）`);
  });
}
