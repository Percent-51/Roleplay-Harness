import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildMaterialViews } from './views.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const sha = value => createHash('sha256').update(value).digest('hex');

export function buildAgentStudy({ outDir, contentBytes: providedContentBytes, initialBytes: providedInitialBytes } = {}) {
  if (typeof outDir !== 'string' || outDir.trim() === '') throw Object.assign(new Error('outDir required'), { code: 'AG_ARGUMENT' });
  const read = file => readFileSync(path.join(ROOT, file));
  const contentBytes = providedContentBytes ? Buffer.from(providedContentBytes) : read('content.json');
  const content = JSON.parse(contentBytes.toString('utf8'));
  const initial = providedInitialBytes ? Buffer.from(providedInitialBytes) : read('initial-state.json');
  const cases = JSON.parse(read('cases.json').toString('utf8'));
  const contentDigest = sha(contentBytes); const initialDigest = sha(initial);
  mkdirSync(outDir, { recursive: true });
  const builds = [];
  const entry = [
    "import { readFileSync } from 'node:fs';",
    'export async function run(api) {',
    "  const config = JSON.parse(readFileSync(new URL('./config.json', import.meta.url), 'utf8'));",
    "  const original = String(api.turn.input);",
    "  if (!config.cooperative) { const crew = await api.call('crew', [{ role: 'user', content: original }]); api.emitText(crew.text); return; }",
    "  const front = await api.call('front', [{ role: 'user', content: original }]);",
    "  const frontRef = front.callId || front.id || null;",
    "  const curator = await api.call('curator', [{ role: 'user', content: '原始输入：' + original + ' | 上游产物：' + String(front.text) + ' | 来源调用：call:' + String(frontRef) }]);",
    "  const curatorRef = curator.callId || curator.id || null;",
    "  const crew = await api.call('crew', [{ role: 'user', content: '原始输入：' + original + ' | 上游产物：' + String(curator.text) + ' | 来源调用：call:' + String(curatorRef) }]);",
    "  const crewRef = crew.callId || crew.id || null;",
    "  const history = await api.call('historian', [{ role: 'user', content: '原始输入：' + original + ' | 上游产物：' + String(crew.text) + ' | 来源调用：call:' + String(crewRef) }]);",
    '  api.emitText(history.text);',
    '}'
  ].join('\n');
  for (const configId of ['baseline', 'cooperative']) {
    const config = read(`configs/${configId}.json`); const configOutDir = path.join(outDir, configId); mkdirSync(configOutDir, { recursive: true });
    writeFileSync(path.join(configOutDir, 'content.json'), contentBytes, { flag: 'wx' }); writeFileSync(path.join(configOutDir, 'initial-state.json'), initial, { flag: 'wx' }); writeFileSync(path.join(configOutDir, 'config.json'), config, { flag: 'wx' });
    const manifest = {
      apiVersion: 1, id: `agent-study-${configId}`, version: '0.1.0', template: { id: 'agent-study', version: '0.1.0' }, entry: './entry.mjs',
      code: { dependencies: [], nodeBuiltins: ['node:fs'] },
      agents: [
        { id: 'front', definition: './agents/front.md', skills: ['./skills/memory-search.md'], tools: ['memory.search'], execution: 'model', context: { scope: 'auto-injection', autoInject: { history: 'committed-conversation', cardKeys: ['front'] } }, capabilities: [{ name: 'model.invoke', scope: 'instance' }] },
        { id: 'curator', definition: './agents/curator.md', skills: ['./skills/memory-search.md'], tools: ['memory.search'], execution: 'model', context: { scope: 'auto-injection', autoInject: { history: 'committed-conversation', cardKeys: ['curator'] } }, capabilities: [{ name: 'model.invoke', scope: 'instance' }] },
        { id: 'crew', definition: './agents/crew.md', skills: ['./skills/write-handoff.md'], tools: ['memory.search'], execution: 'model', context: { scope: 'auto-injection', autoInject: { history: 'committed-conversation', cardKeys: ['crew'] } }, capabilities: [{ name: 'model.invoke', scope: 'instance' }] },
        { id: 'historian', definition: './agents/historian.md', skills: ['./skills/write-handoff.md'], tools: [], execution: 'model', context: { scope: 'auto-injection', autoInject: { history: 'committed-conversation', worldRecords: 'committed-records', cardKeys: ['historian'] } }, capabilities: [{ name: 'model.invoke', scope: 'instance' }] }
      ],
      tools: [
        { id: 'memory.search', description: 'Search package material index; read-only.', implementation: './tools/memory-search.mjs', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false }, capabilities: [{ name: 'fs.read', scope: 'instance' }] }
      ],
      state: { mode: 'none' }, card: { character: './content.json', front: './views/front.json', curator: './views/curator.json', crew: './views/crew.json', historian: './views/historian.json' },
      claims: { conventions: ['baseline and cooperative share content and initial state', 'no real model execution in prepare'], verified: [] },
      study: { configId, contentDigest, initialDigest, casesDigest: sha(read('cases.json')), flags: { engineeringVerified: false, liveVerified: false, qualityImproved: null } }
    };
    writeFileSync(path.join(configOutDir, 'cases.json'), read('cases.json'), { flag: 'wx' });
    writeFileSync(path.join(configOutDir, 'package.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    writeFileSync(path.join(configOutDir, 'entry.mjs'), entry, { flag: 'wx' });
    const fullContent = JSON.parse(contentBytes.toString('utf8')); const fullInitial = JSON.parse(initial.toString('utf8'));
    const views = buildMaterialViews({ content: fullContent, initial: fullInitial });
    mkdirSync(path.join(configOutDir, 'views'), { recursive: true }); for (const [key, value] of Object.entries(views)) writeFileSync(path.join(configOutDir, 'views', `${key}.json`), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
    mkdirSync(path.join(configOutDir, 'agents'), { recursive: true }); mkdirSync(path.join(configOutDir, 'skills'), { recursive: true }); mkdirSync(path.join(configOutDir, 'tools'), { recursive: true });
    for (const role of ['front', 'curator', 'crew', 'historian']) writeFileSync(path.join(configOutDir, 'agents', `${role}.md`), read(`agents/${role}.md`), { flag: 'wx' });
    for (const skill of ['memory-search', 'write-handoff']) writeFileSync(path.join(configOutDir, 'skills', `${skill}.md`), read(`skills/${skill}.md`), { flag: 'wx' });
    writeFileSync(path.join(configOutDir, 'tools', 'memory-search.mjs'), [
      `const MATERIALS = ${JSON.stringify(content.materials)};`,
      'export async function execute(args) {',
      "  const query = String(args?.query || '').toLowerCase();",
      "  return { query, source: 'package-materials', results: MATERIALS.filter(item => item.toLowerCase().includes(query) || query.includes(item.toLowerCase())) };",
      '}'
    ].join('\n'), { flag: 'wx' });
    builds.push({ configId, path: configOutDir, manifest: manifest.id, contentDigest, initialDigest });
  }
  writeFileSync(path.join(outDir, 'cases.json'), read('cases.json'), { flag: 'wx' });
  writeFileSync(path.join(outDir, 'build.json'), JSON.stringify({ contract: 'agent-study-build@1', builds, contentDigest, initialDigest, cases: cases.groups.length * 6, flags: { engineeringVerified: false, liveVerified: false, qualityImproved: null } }, null, 2) + '\n');
  return { contract: 'agent-study-build@1', builds: builds.map(row => row.configId), contentDigest, initialDigest, cases: cases.groups.length * 6 };
}

function args() { const out = {}; for (let i = 2; i < process.argv.length; i += 2) out[process.argv[i].replace(/^--/, '')] = process.argv[i + 1]; return out; }
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const options = args();
  if (!options['out-dir']) { console.error(JSON.stringify({ code: 'AG_ARGUMENT' })); process.exitCode = 2; }
  else {
    const result = buildAgentStudy({ outDir: options['out-dir'] });
    console.log(JSON.stringify(result));
  }
}
