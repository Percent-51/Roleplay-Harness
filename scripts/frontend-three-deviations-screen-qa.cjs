'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

/** Runs only in the newly owned r11 Electron shell; captures web contents, never OS chrome. */
module.exports = async function screenQa({ window, base, dataRoot }) {
  const evaluate = async source => {
    const result = await window.webContents.executeJavaScript(`(async()=>{try{return {ok:true,value:await (${source})};}catch(error){return {ok:false,error:error.message};}})()`, true);
    if (!result.ok) throw Error(result.error + ' while evaluating ' + source);
    return result.value;
  };
  const wait = async source => {
    const end = Date.now() + 15000;
    while (Date.now() < end) { if (await evaluate(source)) return; await new Promise(resolve => setTimeout(resolve, 100)); }
    throw Error('SCREEN_QA_WAIT: ' + source);
  };
  const click = selector => evaluate(`(()=>{const n=document.querySelector(${JSON.stringify(selector)});if(!n||n.disabled)throw Error('Button unavailable');n.click();return true;})()`);
  const capture = async (name, selector) => {
    const bounds = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.ceil(Math.max(0,r.x)),y:Math.ceil(Math.max(0,r.y)),width:Math.floor(r.width),height:Math.floor(r.height)};})()`);
    const image = await window.webContents.capturePage(bounds, { stayHidden: true, stayAwake: true });
    await fs.writeFile(path.join(base, name), image.toPNG(), { flag: 'wx' });
  };
  const works = () => evaluate("[...document.querySelectorAll('.spatial-card-trigger')].map(n=>({id:n.dataset.cardId,title:n.textContent.trim()}))");
  try {
  await evaluate("(()=>{const skip=[...document.querySelectorAll('button')].find(n=>n.textContent.trim()==='先跳过'&&n.getClientRects().length);skip?.click();return true;})()");
  const verifiedPass = process.env.RPH_FRONTEND_SCREEN_VERIFIED === 'rework';
  if (verifiedPass) {
    const isolationFile = path.join(dataRoot, 'rph-0.2/test-work-isolation.json');
    await fs.copyFile(isolationFile, path.join(base, 'before/TEST-ISOLATION-BEFORE-SCREEN-REWORK.json'));
    await fs.writeFile(isolationFile, JSON.stringify({ schema: 'rph-test-work-isolation@1', works: [] }));
    await window.webContents.reload(); await wait("!!document.querySelector('.nav-btn[data-nav=works]')");
  }
  const resume = !verifiedPass && await fs.access(path.join(base, '作品库列表-清理后.png')).then(() => true, () => false);
  let before, after;
  if (!resume) {
  await click('.nav-btn[data-nav="works"]');
  await wait("document.querySelectorAll('.spatial-card-trigger').length>7");
  await click('[data-action="set-works-formation"][data-formation="grid"]');
  before = await works();
  if (before.filter(row => row.title.includes('安装验收旅人')).length !== 7) throw Error('Expected seven retained installer fixtures');
  await new Promise(resolve => setTimeout(resolve, 400));
  await capture(verifiedPass ? '作品库列表-清理前-隔离复现-最终候选.png' : '作品库列表-清理前-隔离复现.png', '#view-works');
  const original = JSON.parse(await fs.readFile(path.join(base, 'ISOLATION.json'), 'utf8'));
  await fs.writeFile(path.join(dataRoot, 'rph-0.2/test-work-isolation.json'), JSON.stringify({ schema: original.schema, works: original.works }), verifiedPass ? {} : { flag: 'wx' });
  await window.webContents.reload();
  await wait("!!document.querySelector('.nav-btn[data-nav=works]')");
  await click('.nav-btn[data-nav="works"]');
  await wait("document.querySelectorAll('.spatial-card-trigger').length>0 && ![...document.querySelectorAll('.spatial-card-trigger')].some(n=>n.textContent.includes('安装验收旅人'))");
  await click('[data-action="set-works-formation"][data-formation="grid"]');
  after = await works();
  await new Promise(resolve => setTimeout(resolve, 400));
  await capture(verifiedPass ? '作品库列表-清理后-最终候选.png' : '作品库列表-清理后.png', '#view-works');
  } else {
    await click('.nav-btn[data-nav="works"]'); await wait("document.querySelectorAll('.spatial-card-trigger').length>0");
    after = await works();
    before = JSON.parse(await fs.readFile(path.join(base, 'ISOLATION.json'), 'utf8')).works.map(row => ({ id: JSON.stringify([row.runtimeId, row.workId]), title: row.title }));
  }
  const original = JSON.parse(await fs.readFile(path.join(base, 'ISOLATION.json'), 'utf8'));
  await click('.nav-btn[data-nav="workshop"]');
  await click('[data-action="select-workshop-page"][data-page="coop"]');
  await wait("!document.querySelector('#workshop-card-rail').hidden && !document.querySelector('#workshop-subtabs').hidden");
  const workbench = await evaluate("({home:!!document.querySelector('[data-region=workshop-home]'),rail:!document.querySelector('#workshop-card-rail').hidden,tabs:!document.querySelector('#workshop-subtabs').hidden,entries:[...document.querySelectorAll('[data-workbench-entry]')].map(n=>n.textContent.trim()),placeholderImages:document.querySelectorAll('.rph-inline-work-cover img').length,forbiddenCoverText:document.querySelector('#view-workshop').innerText.includes('默认封面未加载')})");
  if (workbench.home || !workbench.rail || !workbench.tabs || workbench.entries.length || workbench.forbiddenCoverText) throw Error('Workbench contract failed');
  await new Promise(resolve => setTimeout(resolve, 400));
  await capture(verifiedPass ? '工坊页-清理后-原型按键接线-最终候选.png' : '工坊页-清理后-直达系统工作台.png', '#view-workshop');
  await click('[data-action="ws-rail-new-card"]');
  await wait("!!document.querySelector('[data-region=workshop-card-create] textarea')");
  const createMounted = await evaluate("!document.querySelector('#workshop-card-rail').hidden && !document.querySelector('#workshop-subtabs').hidden");
  await click('.nav-btn[data-nav="workshop"]');
  await click('[data-action="ws-rail-select-card"]');
  await wait("!!document.querySelector('[aria-label=改卡方式]')");
  const editModes = await evaluate("[...document.querySelectorAll('[aria-label=改卡方式] button')].map(n=>n.textContent.trim())");
  await click('.nav-btn[data-nav="workshop"]');
  await click('[data-action="select-workshop-page"][data-page="import"]');
  await wait("!!document.querySelector('[data-region=workshop-card-import]')");
  await click('.nav-btn[data-nav="workshop"]');
  const report = { before, after, isolatedReproduction: true, removed: original.works.map(row => row.workId), workbench, createMounted, editModes,
    importMounted: true, screenshots: ['作品库列表-清理前-隔离复现.png', '作品库列表-清理后.png', '工坊页-清理后-直达系统工作台.png'], realModelCalls: 0 };
  if (verifiedPass) report.screenshots = ['作品库列表-清理前-隔离复现-最终候选.png', '作品库列表-清理后-最终候选.png', '工坊页-清理后-原型按键接线-最终候选.png'];
  await fs.writeFile(path.join(base, verifiedPass ? 'SCREEN-READBACK-FINAL-CANDIDATE.json' : 'SCREEN-READBACK.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  } finally {
    const original = JSON.parse(await fs.readFile(path.join(base, 'ISOLATION.json'), 'utf8'));
    await fs.writeFile(path.join(dataRoot, 'rph-0.2/test-work-isolation.json'), JSON.stringify({ schema: original.schema, works: original.works }));
    window.close();
  }
};
