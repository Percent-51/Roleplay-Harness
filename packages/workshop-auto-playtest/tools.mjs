import { assessTrialAudit, createTrialUrlGuard } from './guard.mjs';
import { createDomAuditScript } from './dom-audit.mjs';

function pageAction({ action, selector, framePath = [], text, sendSelector }) {
  let doc = document;
  for (const frameSelector of framePath) {
    const frame = doc.querySelector(frameSelector);
    if (!frame?.contentDocument) return { ok: false, code: 'TRIAL_ELEMENT_NOT_FOUND', message: `未找到可读取的试玩子框架：${frameSelector}` };
    doc = frame.contentDocument;
  }
  const el = doc.querySelector(selector);
  if (!el) return { ok: false, code: 'TRIAL_ELEMENT_NOT_FOUND', message: `未找到试玩元素：${selector}` };
  if (el.disabled) return { ok: false, code: 'TRIAL_ELEMENT_DISABLED', message: '试玩控件当前不可操作' };
  if (action === 'click') {
    if (typeof el.click !== 'function') return { ok: false, code: 'TRIAL_ELEMENT_INVALID', message: '该元素不支持点击' };
    el.click();
    return { ok: true, selector, framePath };
  }
  const win = doc.defaultView;
  const send = sendSelector ? doc.querySelector(sendSelector) : null;
  if (sendSelector && !send) return { ok: false, code: 'TRIAL_ELEMENT_NOT_FOUND', message: `未找到试玩发送按钮：${sendSelector}` };
  if (send?.disabled) return { ok: false, code: 'TRIAL_ELEMENT_DISABLED', message: '试玩发送按钮当前不可操作' };
  if (!['INPUT', 'TEXTAREA'].includes(el.tagName) && !el.isContentEditable) {
    return { ok: false, code: 'TRIAL_ELEMENT_INVALID', message: '请选择输入框、文本区域或可编辑元素' };
  }
  el.focus();
  if (el.isContentEditable) el.textContent = text;
  else {
    const prototype = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(el, text);
  }
  el.dispatchEvent(new win.Event('input', { bubbles: true }));
  el.dispatchEvent(new win.Event('change', { bubbles: true }));
  if (send) send.click();
  else if (el.form) el.form.requestSubmit();
  else {
    el.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    el.dispatchEvent(new win.KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
  }
  return { ok: true, selector, framePath, sent: true };
}

function actionScript(input) {
  return `(${pageAction.toString()})(${JSON.stringify(input)})`;
}

// 子文档内能命中不代表宿主没有盖住它。仅把采样坐标带回外层，不执行子页提供的代码。
function frameHits(selector, points) {
  const frame = document.querySelector(selector);
  if (!frame?.clientWidth || !frame.clientHeight) return null;
  const box = frame.getBoundingClientRect();
  return points.map(({ x, y }) => {
    const left = box.left + (frame.clientLeft + x) * box.width / frame.offsetWidth;
    const top = box.top + (frame.clientTop + y) * box.height / frame.offsetHeight;
    return document.elementFromPoint(left, top) === frame;
  });
}

async function inspectFrame(driver, current, audit, { selector, profile }) {
  if (!driver.evaluateFrame || !audit.issues.some(row => row.type === 'frame-not-audited')) return;
  const child = await driver.evaluateFrame(selector, createDomAuditScript(profile ?? {}));
  await current();
  if (!child?.ok || !child.documents?.length) return;
  const points = child.hitPoints.map(({ x, y }) => ({ x, y }));
  const hits = await driver.evaluate(`(${frameHits.toString()})(${JSON.stringify(selector)},${JSON.stringify(points)})`);
  await current();
  if (!hits) return;
  audit.issues = audit.issues.filter(row => row.type !== 'frame-not-audited');
  for (const key of ['documents', 'semantics', 'issues', 'hitPoints']) {
    for (const row of child[key]) audit[key].push({ ...row, framePath: [selector, ...(row.framePath ?? [])] });
  }
  hits.forEach((hit, i) => {
    if (!hit) audit.issues.push({ ...child.hitPoints[i], type: 'frame-target-occluded', framePath: [selector] });
  });
}

export function createWorkshopAutoPlaytestTools({ driver, allowedOrigin, visionBridge, maxSteps = 20, auditProfile }) {
  const guard = createTrialUrlGuard({ allowedOrigin });
  if (!Number.isSafeInteger(maxSteps) || maxSteps < 1) throw new TypeError('maxSteps 必须是正整数');
  for (const method of ['setUrlGuard', 'open', 'getUrl', 'evaluate', 'capturePage', 'getConsoleMessages', 'dispose']) {
    if (typeof driver?.[method] !== 'function') throw new TypeError(`试玩驱动缺少 ${method}()`);
  }
  driver.setUrlGuard(guard);
  let steps = 0, closing = false, closed = false, tail = Promise.resolve(), disposal, releasePromise;
  const failure = error => ({ ok: false, code: error.code ?? 'TRIAL_DRIVER_ERROR', message: error.message ?? String(error), recoverableTool: true });
  const current = async () => guard.assert(await driver.getUrl());
  const run = (handler, input, context) => {
    if (closing) return Promise.resolve(failure({ code: 'TRIAL_CLOSED', message: '试玩浏览器已关闭' }));
    const task = tail.then(async () => {
      try {
        if (closing || closed) return failure({ code: 'TRIAL_CLOSED', message: '试玩浏览器已关闭' });
        if (steps >= maxSteps) return failure({ code: 'TRIAL_STEP_LIMIT', message: `试玩已达到 ${maxSteps} 步上限，请结束本次试玩` });
        steps++;
        const result = await handler(input, context);
        return result?.ok === false ? { ...result, recoverableTool: true } : result;
      } catch (error) { return failure(error); }
    });
    tail = task.then(() => undefined);
    return task;
  };
  const release = () => {
    releasePromise ??= Promise.resolve().then(async () => {
      try { await driver.dispose(); } finally { closed = true; }
    });
    return releasePromise;
  };
  const dispose = () => {
    if (!disposal) {
      closing = true;
      disposal = release();
    }
    return disposal;
  };
  const definition = (description, properties, required, handler, close = false) => {
    const fn = close
      ? (input = {}, context) => Promise.resolve(handler(input, context)).catch(failure)
      : (input = {}, context) => run(handler, input, context);
    return Object.assign(fn, { description, parameters: { type: 'object', properties, required, additionalProperties: false } });
  };
  const string = { type: 'string' }, framePath = { type: 'array', items: string };
  const act = action => async input => {
    if (typeof input.selector !== 'string' || !input.selector || input.framePath !== undefined
      && (!Array.isArray(input.framePath) || input.framePath.some(value => typeof value !== 'string'))) {
      return failure({ code: 'TRIAL_INPUT_INVALID', message: '请提供元素 selector 和可选的 framePath 字符串数组' });
    }
    if (action === 'send' && (typeof input.text !== 'string' || input.sendSelector !== undefined && typeof input.sendSelector !== 'string')) {
      return failure({ code: 'TRIAL_INPUT_INVALID', message: '请提供测试文本和可选的发送按钮 selector' });
    }
    await current();
    const result = await driver.evaluate(actionScript({ ...input, action }), { userGesture: true });
    await current();
    return result;
  };
  const tools = Object.freeze({
    trial_browser_open: definition('打开本轮授权的本机隔离试玩页。', { url: string }, ['url'], async ({ url }) => {
      const target = guard.assert(url);
      await driver.open(target);
      return { ok: true, url: await current() };
    }),
    trial_browser_audit: definition('只读采集试玩语义、布局缺陷与控制台错误。', {}, [], async () => {
      await current();
      const audit = await driver.evaluate(createDomAuditScript(auditProfile));
      await current();
      if (auditProfile?.frame) await inspectFrame(driver, current, audit, auditProfile.frame);
      const consoleMessages = await driver.getConsoleMessages();
      if (auditProfile) return assessTrialAudit(audit, consoleMessages, await driver.getPageErrors?.());
      return { ...audit, consoleMessages, consoleErrors: consoleMessages.filter(row => row.level === 'error' || row.level === 3) };
    }),
    trial_browser_click: definition('点击卡内按钮或开场白切换控件。', { selector: string, framePath }, ['selector'], act('click')),
    trial_browser_type_and_send: definition('填写并发送一个测试轮次。', { selector: string, text: string, sendSelector: string, framePath }, ['selector', 'text'], act('send')),
    trial_browser_screenshot_inspect: definition('截取当前试玩页面，可选调用辅助视觉模型体检。', { prompt: string, inspect: { type: 'boolean', default: true } }, [], async ({ prompt, inspect = true, signal } = {}, context) => {
      await current();
      const bytes = await driver.capturePage();
      await current();
      const effectiveSignal = context?.signal ?? signal;
      const screenshot = { ok: true, mimeType: 'image/png', byteLength: Buffer.byteLength(bytes) };
      if (inspect && visionBridge) {
        screenshot.analysis = await visionBridge.analyzeImage({ bytes, mimeType: 'image/png', purpose: 'workshop-ui-audit', prompt, signal: effectiveSignal });
      }
      return screenshot;
    }),
    trial_browser_close: definition('关闭试玩窗口并释放本次驱动。', {}, [], async () => {
      await dispose();
      return { ok: true, closed: true };
    }, true),
  });
  return Object.freeze({ tools, dispose, get steps() { return steps; } });
}
