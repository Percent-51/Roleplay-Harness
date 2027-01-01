import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createStShellHost02 } from '../../desktop-product/rph-0.2-st-shell-host.mjs';
import { compileStShellCard } from '../../compatibility/st-shell-session.mjs';
import { createAtomicJsonFile } from '../../desktop-product/batch1-02-host-support.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });
export async function createSingleCardServer({ dataRoot, port = 0, log = line => console.log(line), model } = {}) {
  dataRoot = await realpath(dataRoot);
  const catalog = createAtomicJsonFile({ file: join(dataRoot, 'single-card.json') });
  const events = [];
  let view = null, modelCalls = 0;
  const record = (step, details = {}) => {
    const event = { step, nodePid: process.pid, ...details };
    events.push(event); log('STEP ' + JSON.stringify(event));
  };
  const original = async ({ workId }) => {
    const row = await catalog.read();
    if (!row || workId !== row.workId) throw fail('CARD_NOT_IMPORTED', '请先导入这张卡');
    return { card: row.card, cardRevision: 'import-1' };
  };
  const host = await createStShellHost02({ playMode: true, dataRoot, workspaceId: 'android-single-card', originals: original,
    cardUiFor: () => ({ iframe: false }),
    model: { async generate(request) {
      modelCalls++;
      const card = (await catalog.read()).card;
      const name = (card.data ?? card.character ?? card).name;
      record('MOCK_REQUEST', { modelCalls, request: { messages: request.messages, worldbook: request.worldbook, userText: request.userText } });
      return model ? model.generate(request) : { text: `${name}（Mock）：收到“${request.userText}”。我们继续在渡口等船。` };
    } } });
  const input = async () => {
    const row = await catalog.read();
    if (!row?.sessionId) throw fail('SESSION_NOT_OPEN', '请先开局');
    return { workId: row.workId, sessionId: row.sessionId };
  };
  const state = async () => {
    const row = await catalog.read();
    return { imported: !!row, name: row ? (row.card.data ?? row.card.character ?? row.card).name : null,
      view, modelCalls, nodePid: process.pid, events };
  };
  const savedRow = async identity => JSON.parse(await readFile(join(dataRoot, 'native/st-shell-sessions', identity.sessionId + '.json'), 'utf8'));
  const signature = value => ({ workId: value.workId, sessionId: value.sessionId, branchId: value.branchId,
    revision: value.revision, messages: value.messages, state: value.stShellState.snapshot.state });
  const initial = await catalog.read();
  if (initial?.sessionId) {
    view = await host.open({ workId: initial.workId, sessionId: initial.sessionId });
    record('COLD_RESUME', { ...signature(view), modelCalls });
  }
  const page = await readFile(new URL('./page.html', import.meta.url));
  const server = createServer(async (request, response) => {
    const send = (value, status = 200) => {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify(value));
    };
    try {
      const path = new URL(request.url, 'http://localhost').pathname;
      if (request.method === 'GET' && path === '/') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); response.end(page); return;
      }
      if (request.method === 'GET' && path === '/state') { send(await state()); return; }
      if (request.method !== 'POST') { send({ message: '没有这个入口' }, 404); return; }
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      if (path === '/import') {
        const compiled = compileStShellCard({ input: bytes });
        await catalog.change(current => {
          if (current) throw fail('CARD_ALREADY_IMPORTED', '已有一张卡，不能覆盖');
          // ST 保存以 avatar .png 文件名作作品身份；原导入字节单独保留。
          return { value: { workId: 'single-card.png', card: compiled.original, sourceBase64: bytes.toString('base64') } };
        });
        record('IMPORT', { name: compiled.card.data.name, bytes: bytes.length, family: compiled.family });
      } else if (path === '/open') {
        const row = await catalog.read();
        if (!row) throw fail('CARD_NOT_IMPORTED', '请先导入一张卡');
        if (row.sessionId) throw fail('SESSION_ALREADY_OPEN', '已有会话，请继续原会话');
        view = await host.open({ workId: row.workId, sessionId: undefined });
        await catalog.change(current => ({ value: { ...current, sessionId: view.sessionId } }));
        record('OPEN', signature(view));
      } else if (path === '/send') {
        const body = JSON.parse(bytes.toString('utf8'));
        if (typeof body.text !== 'string' || !body.text.trim()) throw fail('EMPTY_MESSAGE', '请输入一句话');
        view = await host.send({ ...await input(), text: body.text, requestId: randomUUID() });
        record('MOCK_SEND', { ...signature(view), modelCalls });
      } else if (path === '/save') {
        const identity = await input(), before = signature(view);
        const receipt = await host.closeSession(identity);
        view = await host.open(identity);
        if (!isDeepStrictEqual(before, signature(view))) throw fail('SAVE_READBACK_CHANGED', '保存读回内容不一致');
        record('SAVE', { ...signature(view), receipt, nativeFormat: (await savedRow(identity)).format });
      } else { send({ message: '没有这个入口' }, 404); return; }
      send(await state());
    } catch (error) {
      log('ERROR ' + JSON.stringify({ code: error.code, message: error.message, stack: error.stack }));
      send({ code: error.code ?? 'SINGLE_CARD_ERROR', message: error.message }, 400);
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}/`;
  log(`NODE_VERSION ${process.version} platform=${process.platform} arch=${process.arch} pid=${process.pid}`);
  log('READY ' + url);
  return { url, state, async close() { await new Promise(resolve => server.close(resolve)); await host.close(); } };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const service = await createSingleCardServer({ dataRoot: process.argv[2] });
  process.on('SIGTERM', async () => { await service.close(); process.exit(0); });
}
