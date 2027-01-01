'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

// 本任务独占 QA 壳；只截图用户指定的工坊 / 作品库 / 作品详情内容区。
module.exports = async function screenQa({ window, base }) {
  const evaluate = async source => {
    const result = await window.webContents.executeJavaScript(`(async()=>{try{return {ok:true,value:await (${source})};}catch(error){return {ok:false,error:error.message};}})()`, true);
    if (!result.ok) throw Error(result.error + ' while evaluating ' + source);
    return result.value;
  };
  const wait = async source => {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (await evaluate(source)) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('SCREEN_QA_WAIT: ' + source);
  };
  const click = selector => evaluate(`(()=>{const n=document.querySelector(${JSON.stringify(selector)});if(!n||n.disabled)throw Error('Button unavailable');n.click();return true;})()`);
  const capture = async (name, selector) => {
    await new Promise(resolve => setTimeout(resolve, 500));
    const bounds = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.ceil(Math.max(0,r.x)),y:Math.ceil(Math.max(0,r.y)),width:Math.floor(Math.min(r.width,innerWidth-r.x)),height:Math.floor(Math.min(r.height,innerHeight-r.y))};})()`);
    const image = await window.webContents.capturePage(bounds, { stayHidden: true, stayAwake: true });
    await fs.writeFile(path.join(base, name), image.toPNG(), { flag: 'wx' });
  };
  try {
    await evaluate("(()=>{[...document.querySelectorAll('button')].find(n=>n.textContent.trim()==='先跳过'&&n.getClientRects().length)?.click();return true;})()");
    await click('.nav-btn[data-nav="works"]');
    await wait("document.querySelectorAll('.spatial-card-trigger').length>0");
    await click('[data-action="set-works-formation"][data-formation="grid"]');
    const removedSelectors = ['#works-link-banner', '#dialog-launch-card', '#dialog-install-runtime', '#btn-tool-card-ui', '#works-date-box', '#btn-clear-works-date'];
    const works = await evaluate("[...document.querySelectorAll('.spatial-card-trigger')].map(n=>({id:n.dataset.cardId,title:n.textContent.trim()}))");
    const absent = await evaluate(`Object.fromEntries(${JSON.stringify(removedSelectors)}.map(s=>[s,!document.querySelector(s)]))`);
    if (Object.values(absent).some(value => !value)) throw Error('Dead UI still present');
    if (works.some(row => row.title.includes('安装验收旅人'))) throw Error('Test fixture entered ordinary library');
    await capture('作品库-改后.png', '#view-works');

    await click('.nav-btn[data-nav="workshop"]');
    await click('[data-action="select-workshop-page"][data-page="coop"]');
    await wait("!!document.querySelector('[data-region=conversation-agent]')");
    const workshop = await evaluate("({badge:!!document.querySelector('.od-workshop-boundary-badge'),longContext:!!document.querySelector('.od-workshop-context-text'),mainConversation:!!document.querySelector('[data-region=conversation-agent]'),compatibility:document.querySelector('[data-region=workshop-author-compatibility]')?.outerHTML,foldOpen:document.querySelector('[data-region=workshop-author-compatibility]')?.open,cacheUnknown:document.querySelector('#view-workshop').innerText.includes('缓存命中率'),rail:!document.querySelector('#workshop-card-rail').hidden,tabs:!document.querySelector('#workshop-subtabs').hidden})");
    if (workshop.badge || workshop.longContext || workshop.foldOpen || workshop.cacheUnknown || !workshop.rail || !workshop.tabs) throw Error('Workshop simplification failed');
    await capture('工坊-改后.png', '#view-workshop');
    await click('[data-action="ws-rail-new-card"]');
    await wait("!!document.querySelector('[data-region=workshop-card-create]')");
    await click('.nav-btn[data-nav="workshop"]');
    await click('[data-action="ws-rail-select-card"]');
    await wait("!!document.querySelector('[aria-label=改卡方式]')");
    const modes = await evaluate("[...document.querySelectorAll('[aria-label=改卡方式] button')].map(n=>n.textContent.trim())");
    await click('.nav-btn[data-nav="workshop"]');
    await click('[data-action="select-workshop-page"][data-page="import"]');
    await wait("!!document.querySelector('[data-region=workshop-card-import]')");

    await click('.nav-btn[data-nav="works"]');
    const target = works.find(row => JSON.parse(row.id)[0] === 'cooperative-rp-runtime');
    if (!target) throw Error('No Living-World detail target');
    await click(`.spatial-card-trigger[data-card-id='${target.id}']`);
    await wait("!!document.querySelector('#works-inspect-panel [data-action=work-details-more]')");
    await click('#works-inspect-panel [data-action="work-details-more"]');
    await wait("!!document.querySelector('[role=menu]')&&!document.querySelector('[role=menu] [role=status]')");
    const more = await evaluate("document.querySelector('#works-inspect-panel .inspect-panel-corner-tools').outerHTML");
    await fs.writeFile(path.join(base, 'DETAILS-MORE-DOM.html'), more, { flag: 'wx' });
    await capture('作品详情更多-改后.png', '#view-works');
    await fs.writeFile(path.join(base, 'SCREEN-READBACK.json'), JSON.stringify({ works, absent, workshop, modes, detailWork: target,
      screenshots: ['作品库-改后.png', '工坊-改后.png', '作品详情更多-改后.png'], createMounted: true, importMounted: true, realModelCalls: 0 }, null, 2), { flag: 'wx' });
  } finally { window.close(); }
};
