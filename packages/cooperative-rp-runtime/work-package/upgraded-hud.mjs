// SPDX-License-Identifier: AGPL-3.0
// Keep the original inline output byte-stable: it is the migration signature.
const inlineConnection = `  window.addEventListener('message',function(ev){
    var d=ev&&ev.data;
    if(!d||typeof d!=='object')return;
    if(d.type==='lw:frame')renderFrame(d.frame||d.payload&&d.payload.frame);
  });
  try{parent.postMessage({type:'lw:ready'},'*');}catch(e){}`;
const stageConnection = `  let serial = 0;
  async function refreshHud(){
    const ticket = ++serial;
    try {
      const view = await client.panel.read();
      if (serial === ticket) renderFrame(view);
    } catch {
      if (serial === ticket) document.getElementById('hud-loc').textContent = '档案仪暂时不可用';
    }
  }
  if (client.getCapabilities().panel && client.getCapabilities().presentation) {
    client.subscribe(event => { if (event.type === 'frame.updated') refreshHud(); });
    refreshHud();
  } else document.getElementById('hud-loc').textContent = '未授权读取面板';`;

export function buildUpgradedLwHudTemplate(title, ledgerFields, stage = false) {
  const safeTitle = String(title || '活世界档案仪').replace(/[<>&"]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]));
  return {
    id: 'lw-upgraded-hud',
    title: `${title || '活世界'} · 档案仪`,
    placement: 'side',
    html: `<div class="lw-hud">
  <header class="lw-hud-head">
    <strong id="hud-title">${safeTitle} · 活世界档案仪</strong>
    <span id="hud-loc" class="lw-pill">初始现场</span>
  </header>
  <section class="lw-card">
    <h2>核心账本</h2>
    <div id="hud-ledger" class="lw-grid"><span class="lw-muted">等待连接当前存档…</span></div>
  </section>
  <section class="lw-card">
    <h2>在场与人物状态</h2>
    <div id="hud-chars" class="lw-list"><span class="lw-muted">暂无人物记录</span></div>
  </section>
  <section class="lw-card">
    <h2>局势时钟</h2>
    <div id="hud-clocks" class="lw-list"><span class="lw-muted">暂无时钟</span></div>
  </section>
</div>`,
    css: `:root{--bg:#f3f6fa;--card:#ffffff;--text:#182438;--muted:#5d7291;--line:rgba(28,42,64,0.12);--accent:#2b7de9;color-scheme:light}
:root[data-host-theme="dark"],:root[data-rph-theme-mode="dark"]{--bg:#0d131d;--card:#151e2e;--text:#e6edf8;--muted:#97aac2;--line:rgba(148,184,224,0.18);--accent:#38bdf8;color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;padding:0;min-height:100%;background:var(--bg);color:var(--text);font:13.5px/1.55 "PingFang SC","Microsoft YaHei UI",system-ui,sans-serif}
.lw-hud{padding:12px;display:flex;flex-direction:column;gap:10px}
.lw-hud-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-radius:10px;background:var(--card);border:1px solid var(--line)}
.lw-pill{font-size:12px;padding:2px 8px;border-radius:999px;background:color-mix(in srgb,var(--accent) 14%,transparent);color:var(--accent);font-weight:600}
.lw-card{padding:11px 12px;border-radius:10px;background:var(--card);border:1px solid var(--line);display:flex;flex-direction:column;gap:8px}
.lw-card h2{margin:0;font-size:12.5px;color:var(--muted);font-weight:600;letter-spacing:.04em}
.lw-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.lw-stat{padding:7px 9px;border-radius:8px;border:1px solid var(--line);display:flex;justify-content:space-between;gap:6px}
.lw-list{display:flex;flex-direction:column;gap:6px}
.lw-row{display:flex;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:8px;border:1px solid var(--line)}
.lw-muted{color:var(--muted);font-size:12px}`,
    script: `(function(){
  var labels=${JSON.stringify(Object.fromEntries(Object.entries(ledgerFields).map(([key, field]) => [key, field.label]))).replace(/</g, '\\u003c')};
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];});}
  function renderFrame(frame){
    if(!frame||typeof frame!=='object')return;
    var loc=document.getElementById('hud-loc');
    if(loc)loc.textContent=(frame.location&&frame.location.name)||'初始现场';
    var ledgerEl=document.getElementById('hud-ledger');
    if(ledgerEl){
      var entries=Object.entries(frame.projection||frame.ledger||{});
      ledgerEl.innerHTML=entries.length?entries.map(function(kv){return '<div class="lw-stat"><span>'+esc(labels[kv[0]]||kv[0])+'</span><strong>'+esc(kv[1])+'</strong></div>';}).join(''):'<span class="lw-muted">暂无账本条目</span>';
    }
    var charsEl=document.getElementById('hud-chars');
    if(charsEl){
      var chars=Object.values(frame.characters||{});
      charsEl.innerHTML=chars.length?chars.map(function(c){return '<div class="lw-row"><span>'+esc(c.name||c.id)+'</span><span class="lw-muted">'+esc(c.attitudeStage||c.condition||'在场')+'</span></div>';}).join(''):'<span class="lw-muted">暂无人物记录</span>';
    }
    var clocksEl=document.getElementById('hud-clocks');
    if(clocksEl){
      var clocks=Array.isArray(frame.clocks)?frame.clocks:Object.values(frame.clocks||{});
      clocksEl.innerHTML=clocks.length?clocks.map(function(c){return '<div class="lw-row"><span>'+esc(c.title||c.id)+'</span><strong>'+esc((c.value||0)+' / '+(c.segments||6))+'</strong></div>';}).join(''):'<span class="lw-muted">暂无时钟</span>';
    }
  }
${stage ? stageConnection : inlineConnection}
})();`,
  };
}
