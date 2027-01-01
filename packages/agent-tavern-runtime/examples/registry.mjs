import { lanternInnPack } from './lantern-inn-pack.mjs';
import { midnightLinePack } from './midnight-line-pack.mjs';
import { failure } from '../protocol.mjs';

export const examplePacks = Object.freeze([lanternInnPack, midnightLinePack]);
export function listExamplePacks() {
  return examplePacks.map(({ id, title, version }) => ({ id, title, version }));
}
export function getExamplePack(id) {
  const pack = examplePacks.find(row => row.id === id);
  if (!pack) throw failure('EXAMPLE_NOT_FOUND', '示例作品ID不存在', { id });
  return pack;
}
