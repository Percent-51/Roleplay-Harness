// Offline measurement, not a new runtime injection policy or a provider-cache claim.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { buildStWorldbookPrompt, selectStWorldbook } from './index.mjs';

const bytes = text => new TextEncoder().encode(text);
const wire = messages => messages.map(({ role, content }) => `[${role}]\n${content}\n[/message]\n`).join('');
function commonPrefix(a, b) {
  const left = bytes(a), right = bytes(b); let count = 0;
  while (count < Math.min(left.length, right.length) && left[count] === right[count]) count++;
  return count;
}

export function compareWorldbookPrefixes(card) {
  const data = card.data ?? card;
  const book = data.character_book;
  const inputs = ['检查灵魂小船的船只升级材料，并打捞一块普通漂木。', '查看荒岛与淡水，用黑麦硬饼补充体力。'];
  const chat = [
    [{ role: 'user', content: inputs[0] }],
    [{ role: 'user', content: inputs[0] }, { role: 'assistant', content: '你把木板系紧，继续向岸边观察。' }, { role: 'user', content: inputs[1] }],
  ];
  const character = ['description', 'personality', 'scenario', 'mes_example'].filter(key => data[key]).map(key => ({ role: 'system', content: data[key] }));
  const beforeCharacter = [{ role: 'system', content: data.system_prompt }];
  const selected = chat.map(history => selectStWorldbook(book, history, { scanDepth: 1 }));
  const constants = selected[0].filter(row => row.constant);
  const stableCore = wire([...beforeCharacter, ...constants.filter(row => row.placement === 'before_char').map(({ role, content }) => ({ role, content })),
    ...character, ...constants.filter(row => row.placement === 'after_char').map(({ role, content }) => ({ role, content }))]);
  const staticBytes = bytes(stableCore).length;
  const native = chat.map(history => wire(buildStWorldbookPrompt({ book, history, scanDepth: 1, context: { beforeCharacter, character } }).messages));
  // A candidate layout only: selected nonconstants are in the dynamic tail. No production code switches to it.
  const layered = selected.map((entries, index) => stableCore + wire([
    ...entries.filter(row => !row.constant).map(({ role, content }) => ({ role, content })), ...chat[index],
  ]));
  // The original 730-book has no at-depth entries. This clearly labelled derived case tests the proposed conflict.
  const depthBook = { ...book, entries: book.entries.map(row => row.constant ? row : { ...row, extensions: { ...row.extensions, position: 4, depth: 4 } }) };
  const depthNative = chat.map(history => wire(buildStWorldbookPrompt({ book: depthBook, history, scanDepth: 1, context: { beforeCharacter, character } }).messages));
  const row = (label, requests) => ({ label, requestBytes: requests.map(text => bytes(text).length),
    commonPrefixBytes: commonPrefix(requests[0], requests[1]),
    unchangedStaticCoreBytes: Math.min(staticBytes, commonPrefix(requests[0], requests[1])),
    staticCoreBytes: staticBytes,
    staticCoreStability: Math.min(staticBytes, commonPrefix(requests[0], requests[1])) / staticBytes });
  return { metric: 'UTF-8 role/content offline serialization; not tokens or provider cache hits',
    scanDepth: 1, inputs, originalEntries: book.entries.length, originalAtDepthEntries: book.entries.filter(row => row.extensions?.position === 4 || row.position === 'at_depth').length,
    selectedEntryIds: selected.map(entries => entries.map(row => row.id)), constants: constants.length,
    cases: [row('original-author-placement', native), row('candidate-layered-tail', layered), row('derived-depth4-not-original-card', depthNative)] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = JSON.parse(await readFile(new URL('../../../works/waterworld/st/card.json', import.meta.url), 'utf8'));
  console.log(JSON.stringify(compareWorldbookPrefixes(input), null, 2));
}
