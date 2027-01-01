import { readFileSync } from 'node:fs';
export async function run(api) {
  const config = JSON.parse(readFileSync(new URL('./config.json', import.meta.url), 'utf8'));
  const original = String(api.turn.input);
  if (!config.cooperative) { const crew = await api.call('crew', [{ role: 'user', content: original }]); api.emitText(crew.text); return; }
  const front = await api.call('front', [{ role: 'user', content: original }]);
  const frontRef = front.callId || front.id || null;
  const curator = await api.call('curator', [{ role: 'user', content: '原始输入：' + original + ' | 上游产物：' + String(front.text) + ' | 来源调用：call:' + String(frontRef) }]);
  const curatorRef = curator.callId || curator.id || null;
  const crew = await api.call('crew', [{ role: 'user', content: '原始输入：' + original + ' | 上游产物：' + String(curator.text) + ' | 来源调用：call:' + String(curatorRef) }]);
  const crewRef = crew.callId || crew.id || null;
  const history = await api.call('historian', [{ role: 'user', content: '原始输入：' + original + ' | 上游产物：' + String(crew.text) + ' | 来源调用：call:' + String(crewRef) }]);
  api.emitText(history.text);
}