import { readFile } from 'node:fs/promises';

/** Build-only exact complete successor. No source mutation at runtime. */
export async function supplyStTrustedChatSource({ chatSourceSupply, readDistribution } = {}) {
  if (chatSourceSupply?.contract !== 'st-chat-source-owner-frozen@1') throw new TypeError('完整ST来源供件必须显式给定');
  if (!Array.isArray(chatSourceSupply.targets) || chatSourceSupply.targets.length !== 4
    || !Array.isArray(chatSourceSupply.distribution?.inventory) || chatSourceSupply.distribution.inventory.length !== 17
    || typeof readDistribution !== 'function') throw new TypeError('需要明确四源/17库存与只读冻结正文provider');
  const files = [], targets = chatSourceSupply.targets.map(row => ({ ...row }));
  for (const item of chatSourceSupply.distribution.inventory) {
    const body = await readDistribution(item.file);
    if (typeof body !== 'string' || Buffer.byteLength(body) !== item.bytes) throw new Error('冻结发行库存正文缺失: ' + item.file);
    files.push({ path: item.file, body });
  }
  for (const row of targets.filter(row => !row.target.endsWith('chat-source-supplier.mjs'))) {
    const file = files.find(file => file.path === 'src/native-editing/' + row.target.split('/').at(-1));
    if (!file || file.body !== row.body) throw new Error('完整执行源与发行镜像不同');
  }
  for (const name of ['transport-claim.mjs', 'trusted-terminal.mjs']) {
    const body = await readFile(new URL(name, import.meta.url), 'utf8');
    targets.push({ target: 'packages/runtime-adapters/native-editing/st-authority/' + name, body });
    files.push({ path: 'src/native-editing/' + name, body });
  }
  return { contract: 'st-trusted-chat-source@1', targets, files,
    inventory: files.map(row => ({ path: row.path, bytes: Buffer.byteLength(row.body) })),
    priorCapabilities: { ...chatSourceSupply.capabilities },
    capabilities: { ...chatSourceSupply.capabilities, privateTransportSource: true, trustedTerminalSource: true,
      actualIpcConnected: false, actualFormatter: false, actualGenerateCaller: false },
    requiredOwners: ['private same-child authenticated Request/raw-body/IPC socket claim',
      'original exact formatter and atomic saved callback', 'actual workspace→account lease owner'],
    closure: chatSourceSupply.distribution.closure, licenses: ['SillyTavern AGPL-3.0 supplied original license'],
    runtimeHooks: 0, sourceMutation: 'build-only', userCapabilityGranted: false };
}
