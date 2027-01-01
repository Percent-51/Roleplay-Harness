import { createOriginalCheckpointMain } from '../desktop-release/checkpoint-main/factory.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });
let provider;
/** 唯一可信main供应者；不创建store/realm或从HTTP快照拼checkpoint。 */
export function installDesktop02CheckpointMainProvider(factory) {
  if (provider || typeof factory !== 'function') throw fail('DESKTOP_02_CHECKPOINT_PROVIDER', '只接受一个原checkpoint factory。');
  provider = factory;
}
export function createDesktop02CheckpointMainConsumer({ checkpointMain }) {
  if (typeof checkpointMain?.beforeProductStop !== 'function' || typeof checkpointMain?.readCommittedAssociations !== 'function'
    || typeof checkpointMain?.partitions?.trackedSession?.fromPartition !== 'function')
    throw fail('DESKTOP_02_CHECKPOINT_REQUIRED', '需要原checkpoint/committed reader/tracked Session owner。');
  return checkpointMain;
}
export async function resolveDesktop02CheckpointMain(input, { required = false } = {}) {
  const factory = provider ?? (required ? createOriginalCheckpointMain : undefined);
  if (!factory) return undefined;
  return createDesktop02CheckpointMainConsumer({ checkpointMain: await factory(input) });
}
