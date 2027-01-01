import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { QUICK_START_KEY, QUICK_START_STEPS, readQuickStartProgress, advanceQuickStartProgress,
  shouldOpenQuickStart, projectQuickStartModelConfigured, quickStartPlayHint } from '../first-launch-guide.mjs';

const repo = new URL('../../../../', import.meta.url);
const require = createRequire(new URL('../dsh-product/runtime/package.json', repo));
const fixtures = createRequire(new URL('analysis/multi-runtime-20261115/dsh-tavern/distribution/source/dsh-tavern-c8f31d62689092646517cb05955101e0bad2fb69/tavern-plugin/package.json', repo));
const { build } = createRequire(new URL('packages/client/creator-panel/package.json', repo))('esbuild');
const compiled = await build({ entryPoints: [fileURLToPath(new URL('../QuickStartGuide.tsx', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  external: ['react', 'react/jsx-runtime'], loader: { '.css': 'text' }, logLevel: 'silent' });
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, module, module.exports);
const React = require('react'), { JSDOM } = fixtures('jsdom');
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const memory = (raw = null) => { let value = raw; return { getItem: () => value, setItem: (_key, next) => { value = next; } }; };

async function ui(input = {}) {
  const dom = new JSDOM('<button id="browse">浏览作品库</button><div id="mount"></div>', { url: 'https://guide.fixture.invalid/' });
  const saved = new Map();
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  const root = require('react-dom/client').createRoot(document.getElementById('mount'));
  let props = { storage: memory(), modelConfigured: false, inSettings: true, navigate: () => true, onImport: () => true, ...input };
  const render = async changes => React.act(async () => {
    props = { ...props, ...changes }; root.render(React.createElement(module.exports.QuickStartGuide, props)); await tick();
  });
  await render();
  return { doc: dom.window.document, win: dom.window, render, props,
    button: text => [...document.querySelectorAll('button')].find(node => node.textContent === text),
    primary: () => document.querySelector('.rph-guide-actions .btn-primary'),
    dialog: () => document.querySelector('[role=dialog]'),
    click: async node => { assert.ok(node); await React.act(async () => { node.click(); await tick(); }); },
    close: async () => { await React.act(async () => root.unmount()); dom.window.close();
      for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } },
  };
}

test('公开事实投影：已保存但待应用、原认证、缺模型/密钥与未知分开，不检查真实模型', () => {
  const selection = { provider: 'api', model: 'main' };
  const defaultState = { selection, default: { state: 'saved', selection }, native: { state: 'pending-application' } };
  const provider = { id: 'api', active: true, keyState: 'configured', configurationStatus: 'addressed' };
  const facts = { providers: [provider], defaultState };
  assert.equal(projectQuickStartModelConfigured(facts), true);
  assert.equal(projectQuickStartModelConfigured({ ...facts, providers: [{ ...provider, keyState: 'managed', configurationStatus: 'original-account-auth' }] }), true);
  assert.equal(projectQuickStartModelConfigured({ ...facts, providers: [{ ...provider, keyState: 'unconfigured' }] }), false);
  assert.equal(projectQuickStartModelConfigured({ ...facts, providers: [{ ...provider, keyState: 'unknown' }] }), undefined);
  assert.equal(projectQuickStartModelConfigured({ ...facts, providers: [{ ...provider, error: '原设置离线' }] }), undefined);
  assert.equal(projectQuickStartModelConfigured({ providers: [provider], catalog: { defaultRoute: null } }), false);
  assert.equal(projectQuickStartModelConfigured({ providers: [provider] }), undefined);
  assert.equal(projectQuickStartModelConfigured({ ...facts, defaultState: { ...defaultState, default: { state: 'unknown' } } }), undefined);
  assert.equal(projectQuickStartModelConfigured(), undefined);
  assert.match(quickStartPlayHint(false), /先配置主模型再开始游玩/);
  assert.equal(quickStartPlayHint(true), null); assert.equal(quickStartPlayHint(undefined), null);
});

test('进度沿用原 key；旧 dismissed 不再弹，坏记录保原错误，不持久任何业务内容', () => {
  const fresh = readQuickStartProgress(memory()).progress;
  assert.equal(shouldOpenQuickStart(fresh, false), true);
  assert.equal(shouldOpenQuickStart(fresh, true), false); assert.equal(shouldOpenQuickStart(fresh, undefined), false);
  assert.equal(shouldOpenQuickStart(readQuickStartProgress(memory('dismissed')).progress, false), false);
  const next = advanceQuickStartProgress(fresh, { modelConfigured: true }); assert.equal(next.step, 1);
  assert.equal(advanceQuickStartProgress(next, { cardImported: true }).step, 2);
  assert.equal(advanceQuickStartProgress(next, { modelConfigured: false }), next);
  for (const raw of ['invalid', '{"version":2,"step":99}', JSON.stringify({ ...fresh, step: -1 })]) {
    const result = readQuickStartProgress(memory(raw)); assert.ok(result.error); assert.equal(result.progress.step, 0);
  }
  assert.equal(QUICK_START_KEY, 'rph:quick-start:0.2@1');
  assert.deepEqual(QUICK_START_STEPS.map(row => row.target), ['settings', 'import', 'works']);
});

test('三条直达动作各走一次；目的页收起引导，模型保存/导入回执推进，导航从不锁住', async () => {
  const routes = [], storage = memory(), view = await ui({ storage, navigate: target => { routes.push(target); return true; },
    onImport: trigger => { assert.equal(trigger.tagName, 'BUTTON'); routes.push('import'); return true; } });
  try {
    assert.equal(view.dialog().getAttribute('aria-modal'), 'false');
    let browsing = 0; view.doc.getElementById('browse').onclick = () => browsing++;
    await view.click(view.doc.getElementById('browse')); assert.equal(browsing, 1);
    assert.match(view.dialog().textContent, /填接口地址 \+ Key \+ 选主模型/);
    await view.click(view.primary()); assert.equal(view.dialog(), null);
    await view.render({ modelConfigured: true }); assert.ok(view.button('继续引导 · 第 2 步'));
    await view.click(view.button('再看看引导')); assert.match(view.dialog().textContent, /支持 PNG \/ JSON \/ CHARX/);
    await view.click(view.primary()); assert.equal(view.dialog(), null);
    await view.render({ cardImported: true }); await view.click(view.button('继续引导 · 第 3 步'));
    assert.match(view.dialog().textContent, /打开作品 → 开始游玩/);
    await view.click(view.primary()); await view.click(view.button('再看看引导')); await view.click(view.button('完成引导'));
    assert.deepEqual(routes, ['settings', 'import', 'works']); assert.equal(view.dialog(), null);
    assert.deepEqual(JSON.parse(storage.getItem(QUICK_START_KEY)), { version: 2, step: 2, dismissed: true, completed: true });
    assert.doesNotMatch(view.doc.body.textContent, /runtimeId|modelPorts|槽位|底座/);
  } finally { await view.close(); }
});

test('本次 Key 提醒仅 process 模式第一步正文显示，未声明及第二/三步不显示', async () => {
  const storage = memory(), view = await ui({ storage, credentialRetention: 'process' });
  const body = () => view.dialog().querySelector('h2').nextElementSibling.textContent;
  try {
    assert.equal(body(), '填接口地址 + Key + 选主模型。 Key 只在本次运行有效，重启后需要再填一次。');
    await view.render({ credentialRetention: undefined });
    assert.equal(body(), '填接口地址 + Key + 选主模型。');
    await view.render({ credentialRetention: 'process' });
    await view.click(view.button('下一步'));
    assert.equal(body(), '支持 PNG / JSON / CHARX，导入时可选运行系统。');
    await view.click(view.button('下一步'));
    assert.equal(body(), '打开作品 → 开始游玩。');
    assert.doesNotMatch(view.dialog().textContent, /Key 只在本次运行有效/);
    assert.deepEqual(Object.keys(JSON.parse(storage.getItem(QUICK_START_KEY))).sort(), ['completed', 'dismissed', 'step', 'version']);
  } finally { await view.close(); }
});

test('第二步跳过，冷开不弹，再看续上；配置完成的冷开用户从第二步手动看', async () => {
  const storage = memory(); let view = await ui({ storage });
  try { await view.click(view.button('下一步')); await view.click(view.button('先跳过')); } finally { await view.close(); }
  view = await ui({ storage });
  try {
    assert.equal(view.dialog(), null); await view.click(view.button('再看看引导'));
    assert.match(view.dialog().querySelector('h2').textContent, /导入一张卡/);
  } finally { await view.close(); }
  view = await ui({ storage: memory(), modelConfigured: true });
  try {
    assert.equal(view.dialog(), null); await view.click(view.button('再看看引导'));
    assert.equal(view.dialog().querySelector('h2').textContent, '导入一张卡');
  } finally { await view.close(); }
});

test('配置未知不弹，首次确认未配置才弹；已配置用户后来状态改变不重新弹', async () => {
  const view = await ui({ modelConfigured: undefined });
  try { assert.equal(view.dialog(), null); await view.render({ modelConfigured: false }); assert.ok(view.dialog()); }
  finally { await view.close(); }
  const existing = await ui({ modelConfigured: true });
  try { await existing.render({ modelConfigured: false }); assert.equal(existing.dialog(), null); }
  finally { await existing.close(); }
  const legacy = await ui({ storage: memory('dismissed'), modelConfigured: false });
  try { assert.equal(legacy.dialog(), null); await legacy.click(legacy.button('再看看引导')); assert.ok(legacy.dialog()); }
  finally { await legacy.close(); }
});

test('存储拒写、Escape 与帮助 token 可继续，隐藏宿主不显示浮层/续看入口', async () => {
  const view = await ui({ storage: { getItem: () => null, setItem: () => { throw new Error('quota'); } } });
  try {
    await view.click(view.button('下一步'));
    await React.act(async () => { view.dialog().dispatchEvent(new view.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await tick(); });
    assert.equal(view.dialog(), null); assert.match(view.doc.querySelector('[role=status]').textContent, /未能保存/);
    await view.render({ reopenToken: 1 }); assert.equal(view.dialog().querySelector('h2').textContent, '导入一张卡');
    await view.render({ visible: false }); assert.equal(view.dialog(), null); assert.equal(view.button('再看看引导'), undefined);
    await view.render({ visible: true }); assert.equal(view.dialog().querySelector('h2').textContent, '导入一张卡');
    await view.click(view.primary()); await view.render({ visible: false }); assert.equal(view.doc.querySelector('.rph-guide-resume'), null);
  } finally { await view.close(); }
});

test('缺导入挂载时明确不可点，不将 import 偷换成作品库或非法导航页', async () => {
  let calls = 0; const view = await ui({ onImport: undefined, navigate: () => { calls++; } });
  try {
    await view.click(view.button('下一步')); assert.equal(view.primary().disabled, true);
    assert.match(view.doc.querySelector('[role=status]').textContent, /导入入口还未接通/);
    await view.click(view.primary()); assert.equal(calls, 0); await view.click(view.button('先跳过')); assert.equal(view.dialog(), null);
  } finally { await view.close(); }
});

test('直达动作单次派发，等待期间可跳过；迟到成功/失败不重开或覆盖重开的步骤', async () => {
  for (const rejection of [false, true]) {
    const gate = deferred(); let calls = 0;
    const view = await ui({ navigate: () => { calls++; return gate.promise; } });
    try {
      const button = view.primary(); await React.act(async () => { button.click(); button.click(); await tick(); });
      assert.equal(calls, 1); await view.click(view.button('先跳过')); await view.click(view.button('再看看引导'));
      await view.click(view.button('下一步'));
      await React.act(async () => { rejection ? gate.reject(new Error('迟到原始错误')) : gate.resolve(true); await tick(); });
      assert.equal(view.dialog().querySelector('h2').textContent, '导入一张卡');
      assert.equal(view.doc.querySelector('[role=alert]'), null); assert.equal(view.doc.querySelector('.rph-guide-resume'), null);
    } finally { await view.close(); }
  }
});

test('直达拒绝/原始错误保留当前引导，不自动重发，用户仍可跳过', async () => {
  for (const error of [null, new Error('原导入入口未就绪')]) {
    let calls = 0; const view = await ui({ onImport: () => { calls++; if (error) throw error; return false; } });
    try {
      await view.click(view.button('下一步')); await view.click(view.primary()); assert.equal(calls, 1);
      assert.ok(view.dialog()); assert.match(view.doc.querySelector('[role=alert]').textContent, error ? /原导入入口未就绪/ : /页面还未打开/);
      await view.click(view.button('先跳过')); assert.equal(view.dialog(), null);
    } finally { await view.close(); }
  }
});

test('实际 CSS text 随组件挂入：步骤层级与 44px 控件、窄屏边界，无遮罩/焦点圈套', async () => {
  const view = await ui();
  try {
    assert.equal(view.win.getComputedStyle(view.doc.querySelector('.rph-guide-steps')).display, 'grid');
    assert.equal(view.win.getComputedStyle(view.primary()).minHeight, '44px');
    assert.equal(view.win.getComputedStyle(view.dialog()).boxSizing, 'border-box');
    const css = [...view.doc.querySelectorAll('style')].map(node => node.textContent).join('\n');
    assert.match(css, /@media \(max-width: 540px\)/); assert.match(css, /calc\(100vw - 32px\)/);
    assert.equal(view.doc.querySelector('[inert]'), null); assert.equal(view.doc.querySelector('[aria-modal=true]'), null);
    const current = view.doc.querySelector('[aria-current=step]'); assert.match(current.textContent, /配置模型/);
    await view.click(view.button('下一步')); assert.match(view.doc.querySelector('[aria-current=step]').textContent, /导入一张卡/);
  } finally { await view.close(); }
});
